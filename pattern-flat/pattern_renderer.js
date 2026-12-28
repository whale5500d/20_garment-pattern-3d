const PatternRenderer = (() => {
  const SEAM_ALLOWANCE_DEFAULT = 1;
  const PIECE_GAP = 6;
  const SHEET_MARGIN = 4;

  function escapeText(value) {
    return String(value).replace(/[&<>"']/g, character => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[character]));
  }

  function toNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function isPoint(value) {
    return Array.isArray(value) && value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1])) && Math.abs(value[0]) < 1000 && Math.abs(value[1]) < 1000;
  }

  function normalizePattern(rawPattern) {
    const pieces = [];
    for (const rawPiece of (Array.isArray(rawPattern?.pieces) ? rawPattern.pieces : []).slice(0, 24)) {
      const vertices = (Array.isArray(rawPiece?.vertices) ? rawPiece.vertices : []).filter(isPoint).slice(0, 120).map(point => [Number(point[0]), Number(point[1])]);
      if (vertices.length < 3) continue;
      const rawEdges = Array.isArray(rawPiece.edges) ? rawPiece.edges : [];
      const edges = vertices.map((_, index) => {
        const rawEdge = rawEdges[index] || {};
        return {
          name: rawEdge.name_ko == null ? "" : String(rawEdge.name_ko).slice(0, 30),
          control: isPoint(rawEdge.control) ? [Number(rawEdge.control[0]), Number(rawEdge.control[1])] : null,
          fold: rawEdge.fold === true,
          allowance: rawEdge.fold === true ? 0 : Math.min(Math.max(toNumber(rawEdge.allowance_cm, SEAM_ALLOWANCE_DEFAULT), 0), 6)
        };
      });
      const grain = Array.isArray(rawPiece.grain) && rawPiece.grain.length === 4 && rawPiece.grain.every(value => Number.isFinite(Number(value))) ? rawPiece.grain.map(Number) : null;
      const notches = (Array.isArray(rawPiece.notches) ? rawPiece.notches : []).slice(0, 40)
        .map(notch => ({edge: Math.trunc(toNumber(notch?.edge, -1)), position: Math.min(Math.max(toNumber(notch?.t, 0.5), 0), 1)}))
        .filter(notch => notch.edge >= 0 && notch.edge < vertices.length);
      const internals = (Array.isArray(rawPiece.internal) ? rawPiece.internal : []).slice(0, 40)
        .map(line => ({kind: String(line?.kind || "line"), points: (Array.isArray(line?.points) ? line.points : []).filter(isPoint).slice(0, 60).map(point => [Number(point[0]), Number(point[1])])}))
        .filter(line => line.points.length >= 2);
      pieces.push({
        id: String(rawPiece.id ?? `piece${pieces.length + 1}`).slice(0, 40),
        name: String(rawPiece.name_ko ?? rawPiece.id ?? "조각").slice(0, 30),
        cutCount: Math.min(Math.max(Math.trunc(toNumber(rawPiece.cut_count, 1)), 1), 20),
        mirrored: rawPiece.mirror_pair === true,
        inferred: rawPiece.inferred === true,
        vertices, edges, grain, notches, internals
      });
    }
    const pieceIndexById = new Map(pieces.map((piece, index) => [piece.id, index]));
    const stitches = [];
    for (const rawStitch of (Array.isArray(rawPattern?.stitches) ? rawPattern.stitches : []).slice(0, 80)) {
      const first = rawStitch?.a, second = rawStitch?.b;
      const firstPiece = pieceIndexById.get(String(first?.piece)), secondPiece = pieceIndexById.get(String(second?.piece));
      const firstEdge = Math.trunc(toNumber(first?.edge, -1)), secondEdge = Math.trunc(toNumber(second?.edge, -1));
      if (firstPiece == null || secondPiece == null) continue;
      if (firstEdge < 0 || firstEdge >= pieces[firstPiece].vertices.length || secondEdge < 0 || secondEdge >= pieces[secondPiece].vertices.length) continue;
      stitches.push({a: {piece: pieces[firstPiece].id, edge: firstEdge}, b: {piece: pieces[secondPiece].id, edge: secondEdge}, label: String(rawStitch.label_ko ?? "").slice(0, 30)});
    }
    return {pieces, stitches};
  }

  function pointOnEdge(piece, edgeIndex, position) {
    const start = piece.vertices[edgeIndex], end = piece.vertices[(edgeIndex + 1) % piece.vertices.length], control = piece.edges[edgeIndex].control;
    if (!control) return [start[0] + (end[0] - start[0]) * position, start[1] + (end[1] - start[1]) * position];
    const inverse = 1 - position;
    return [inverse * inverse * start[0] + 2 * inverse * position * control[0] + position * position * end[0], inverse * inverse * start[1] + 2 * inverse * position * control[1] + position * position * end[1]];
  }

  function sampleOutline(piece) {
    const samples = [];
    piece.edges.forEach((edge, edgeIndex) => {
      const steps = edge.control ? 16 : 1;
      for (let step = 0; step < steps; step++) samples.push({point: pointOnEdge(piece, edgeIndex, step / steps), edgeIndex});
    });
    return samples;
  }

  function signedArea(points) {
    let area = 0;
    for (let index = 0; index < points.length; index++) {
      const current = points[index], next = points[(index + 1) % points.length];
      area += current[0] * next[1] - next[0] * current[1];
    }
    return area / 2;
  }

  function outwardNormal(from, to, orientation) {
    const deltaX = to[0] - from[0], deltaY = to[1] - from[1];
    const length = Math.hypot(deltaX, deltaY) || 1;
    return orientation > 0 ? [deltaY / length, -deltaX / length] : [-deltaY / length, deltaX / length];
  }

  function cuttingOutline(piece) {
    const samples = sampleOutline(piece);
    const points = samples.map(sample => sample.point);
    const orientation = signedArea(points) > 0 ? 1 : -1;
    return samples.map((sample, index) => {
      const previous = points[(index - 1 + points.length) % points.length], current = points[index], next = points[(index + 1) % points.length];
      const previousEdge = samples[(index - 1 + samples.length) % samples.length].edgeIndex;
      const incomingAllowance = piece.edges[previousEdge].allowance, outgoingAllowance = piece.edges[sample.edgeIndex].allowance;
      const normalIn = outwardNormal(previous, current, orientation), normalOut = outwardNormal(current, next, orientation);
      if (incomingAllowance === outgoingAllowance) {
        let averageX = normalIn[0] + normalOut[0], averageY = normalIn[1] + normalOut[1];
        const averageLength = Math.hypot(averageX, averageY) || 1;
        averageX /= averageLength; averageY /= averageLength;
        const miter = Math.min(1 / Math.max(averageX * normalOut[0] + averageY * normalOut[1], 0.35), 2.5);
        return [current[0] + averageX * outgoingAllowance * miter, current[1] + averageY * outgoingAllowance * miter];
      }
      const corner = [[current[0] + normalIn[0] * incomingAllowance, current[1] + normalIn[1] * incomingAllowance], [current[0] + normalOut[0] * outgoingAllowance, current[1] + normalOut[1] * outgoingAllowance]];
      return corner;
    }).flatMap(point => Array.isArray(point[0]) ? point : [point]);
  }

  function boundingBox(points) {
    let minimumX = Infinity, minimumY = Infinity, maximumX = -Infinity, maximumY = -Infinity;
    for (const [x, y] of points) { minimumX = Math.min(minimumX, x); minimumY = Math.min(minimumY, y); maximumX = Math.max(maximumX, x); maximumY = Math.max(maximumY, y); }
    return {minimumX, minimumY, maximumX, maximumY, width: maximumX - minimumX, height: maximumY - minimumY};
  }

  function format(number) { return Number(number.toFixed(2)); }
  function polylinePath(points, close) { return points.map((point, index) => `${index ? "L" : "M"}${format(point[0])} ${format(point[1])}`).join(" ") + (close ? " Z" : ""); }

  function sewingPath(piece) {
    const vertices = piece.vertices;
    let path = `M${format(vertices[0][0])} ${format(vertices[0][1])}`;
    piece.edges.forEach((edge, edgeIndex) => {
      const end = vertices[(edgeIndex + 1) % vertices.length];
      path += edge.control ? ` Q${format(edge.control[0])} ${format(edge.control[1])} ${format(end[0])} ${format(end[1])}` : ` L${format(end[0])} ${format(end[1])}`;
    });
    return path + " Z";
  }

  function centroidInside(piece) {
    const box = boundingBox(piece.vertices);
    return [box.minimumX + box.width / 2, box.minimumY + box.height / 2];
  }

  function layoutPieces(pieces) {
    const prepared = pieces.map(piece => {
      const cutPoints = cuttingOutline(piece);
      return {piece, cutPoints, box: boundingBox(cutPoints.concat(piece.vertices))};
    });
    const widest = Math.max(0, ...prepared.map(item => item.box.width));
    const totalArea = prepared.reduce((sum, item) => sum + (item.box.width + PIECE_GAP) * (item.box.height + PIECE_GAP), 0);
    const sheetWidth = Math.max(widest + SHEET_MARGIN * 2, Math.min(220, Math.sqrt(totalArea) * 1.5), 60);
    const order = prepared.slice().sort((first, second) => second.box.height - first.box.height);
    let cursorX = SHEET_MARGIN, cursorY = SHEET_MARGIN + 6, shelfHeight = 0;
    for (const item of order) {
      if (cursorX + item.box.width > sheetWidth - SHEET_MARGIN && cursorX > SHEET_MARGIN) { cursorX = SHEET_MARGIN; cursorY += shelfHeight + PIECE_GAP; shelfHeight = 0; }
      item.offsetX = cursorX - item.box.minimumX; item.offsetY = cursorY - item.box.minimumY;
      cursorX += item.box.width + PIECE_GAP; shelfHeight = Math.max(shelfHeight, item.box.height);
    }
    return {items: prepared, sheetWidth, sheetHeight: cursorY + shelfHeight + SHEET_MARGIN + 4};
  }

  function render(pattern, options = {}) {
    const title = options.title || "";
    const {items, sheetWidth, sheetHeight} = layoutPieces(pattern.pieces);
    const stitchNumbers = new Map();
    pattern.stitches.forEach((stitch, index) => {
      for (const side of [stitch.a, stitch.b]) {
        const key = `${side.piece}#${side.edge}`;
        if (!stitchNumbers.has(key)) stitchNumbers.set(key, []);
        if (!stitchNumbers.get(key).includes(index + 1)) stitchNumbers.get(key).push(index + 1);
      }
    });
    let grid = "";
    for (let x = 0; x <= sheetWidth; x += 5) grid += `<line x1="${format(x)}" y1="0" x2="${format(x)}" y2="${format(sheetHeight)}" stroke="#dfe7ee" stroke-width="${x % 10 === 0 ? 0.08 : 0.04}"/>`;
    for (let y = 0; y <= sheetHeight; y += 5) grid += `<line x1="0" y1="${format(y)}" x2="${format(sheetWidth)}" y2="${format(y)}" stroke="#dfe7ee" stroke-width="${y % 10 === 0 ? 0.08 : 0.04}"/>`;
    let body = "";
    for (const item of items) {
      const piece = item.piece;
      let group = `<g transform="translate(${format(item.offsetX)} ${format(item.offsetY)})">`;
      group += `<path d="${polylinePath(item.cutPoints, true)}" fill="${piece.inferred ? "#f4f6f8" : "#ffffff"}" fill-opacity="0.9" stroke="${piece.inferred ? "#6b7178" : "#111111"}" stroke-width="0.22" stroke-linejoin="round"${piece.inferred ? ' stroke-dasharray="1.6 0.5"' : ""}/>`;
      group += `<path d="${sewingPath(piece)}" fill="none" stroke="#111111" stroke-width="0.12" stroke-dasharray="0.8 0.5"/>`;
      piece.edges.forEach((edge, edgeIndex) => {
        if (!edge.fold) return;
        const start = piece.vertices[edgeIndex], end = piece.vertices[(edgeIndex + 1) % piece.vertices.length];
        group += `<line x1="${format(start[0])}" y1="${format(start[1])}" x2="${format(end[0])}" y2="${format(end[1])}" stroke="#e0301e" stroke-width="0.3" stroke-dasharray="2 0.6 0.4 0.6"/>`;
        const middle = pointOnEdge(piece, edgeIndex, 0.5);
        const angle = Math.atan2(end[1] - start[1], end[0] - start[0]) * 180 / Math.PI;
        const readableAngle = angle > 90 || angle < -90 ? angle + 180 : angle;
        group += `<text x="${format(middle[0])}" y="${format(middle[1])}" transform="rotate(${format(readableAngle)} ${format(middle[0])} ${format(middle[1])}) translate(0 -0.6)" font-size="1.5" fill="#e0301e" text-anchor="middle">골선 FOLD</text>`;
      });
      for (const line of piece.internals) {
        const dashed = /placement|pocket|button|fold|pleat/.test(line.kind);
        group += `<path d="${polylinePath(line.points, false)}" fill="none" stroke="#111111" stroke-width="0.12"${dashed ? ' stroke-dasharray="0.6 0.4"' : ""}/>`;
      }
      const cutOrientation = signedArea(sampleOutline(piece).map(sample => sample.point)) > 0 ? 1 : -1;
      for (const notch of piece.notches) {
        const point = pointOnEdge(piece, notch.edge, notch.position);
        const nearby = pointOnEdge(piece, notch.edge, Math.min(notch.position + 0.01, 1));
        const before = pointOnEdge(piece, notch.edge, Math.max(notch.position - 0.01, 0));
        const normal = outwardNormal(before, nearby, cutOrientation);
        const length = Math.max(piece.edges[notch.edge].allowance, 0.6);
        group += `<line x1="${format(point[0])}" y1="${format(point[1])}" x2="${format(point[0] + normal[0] * length)}" y2="${format(point[1] + normal[1] * length)}" stroke="#111111" stroke-width="0.22"/>`;
      }
      const box = boundingBox(piece.vertices);
      const grain = piece.grain || [box.minimumX + box.width / 2, box.minimumY + box.height * 0.3, box.minimumX + box.width / 2, box.minimumY + box.height * 0.7];
      const grainAngle = Math.atan2(grain[3] - grain[1], grain[2] - grain[0]);
      const arrowHead = (x, y, angle) => `M${format(x - Math.cos(angle - 0.4) * 1.2)} ${format(y - Math.sin(angle - 0.4) * 1.2)} L${format(x)} ${format(y)} L${format(x - Math.cos(angle + 0.4) * 1.2)} ${format(y - Math.sin(angle + 0.4) * 1.2)}`;
      group += `<path d="M${format(grain[0])} ${format(grain[1])} L${format(grain[2])} ${format(grain[3])} ${arrowHead(grain[2], grain[3], grainAngle)} ${arrowHead(grain[0], grain[1], grainAngle + Math.PI)}" fill="none" stroke="#111111" stroke-width="0.16"/>`;
      const center = centroidInside(piece);
      const textX = Math.abs(center[0] - grain[0]) < 3 ? center[0] + 3.2 : center[0];
      group += `<text x="${format(textX)}" y="${format(center[1] - 1)}" font-size="2.2" font-weight="600" fill="#111111" text-anchor="middle">${escapeText(piece.name)}</text>`;
      if (piece.inferred) group += `<text x="${format(textX)}" y="${format(center[1] - 4)}" font-size="1.4" font-weight="600" fill="#6b7178" text-anchor="middle">사진에 안 보여 추정</text>`;
      const cutText = `재단 ${piece.cutCount}장${piece.edges.some(edge => edge.fold) ? " (골선)" : ""}`;
      group += `<text x="${format(textX)}" y="${format(center[1] + 1.8)}" font-size="1.5" fill="#444444" text-anchor="middle">${escapeText(cutText)}</text>`;
      group += `<text x="${format(textX)}" y="${format(center[1] + 3.8)}" font-size="1.2" fill="#666666" text-anchor="middle">${format(box.width).toFixed(1)} × ${format(box.height).toFixed(1)} cm</text>`;
      piece.edges.forEach((edge, edgeIndex) => {
        const numbers = stitchNumbers.get(`${piece.id}#${edgeIndex}`);
        if (!numbers) return;
        const middle = pointOnEdge(piece, edgeIndex, 0.5);
        const before = pointOnEdge(piece, edgeIndex, 0.45), after = pointOnEdge(piece, edgeIndex, 0.55);
        const normal = outwardNormal(before, after, cutOrientation);
        const outwardDistance = edge.allowance + 1.5;
        const labelX = middle[0] + normal[0] * outwardDistance, labelY = middle[1] + normal[1] * outwardDistance;
        const text = numbers.join(",");
        const radius = text.length > 2 ? 1.6 : 1.15;
        group += `<circle cx="${format(labelX)}" cy="${format(labelY)}" r="${radius}" fill="#e0301e"/><text x="${format(labelX)}" y="${format(labelY + 0.45)}" font-size="1.25" font-weight="600" fill="#ffffff" text-anchor="middle">${escapeText(text)}</text>`;
      });
      group += "</g>";
      body += group;
    }
    const scaleBar = `<g transform="translate(${format(SHEET_MARGIN)} ${format(sheetHeight - 2.5)})"><path d="M0 0 L10 0 M0 -0.6 L0 0.6 M10 -0.6 L10 0.6" stroke="#111111" stroke-width="0.18"/><text x="11" y="0.5" font-size="1.3" fill="#444444">10 cm</text></g>`;
    const heading = `<text x="${SHEET_MARGIN}" y="${SHEET_MARGIN + 2}" font-size="2.4" font-weight="600" fill="#111111">${escapeText(title)}</text>`;
    const fontFamily = "'IBM Plex Sans KR','Apple SD Gothic Neo','Noto Sans KR',sans-serif";
    return {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${format(sheetWidth)} ${format(sheetHeight)}" width="${format(sheetWidth * 10)}mm" height="${format(sheetHeight * 10)}mm" font-family="${fontFamily}"><rect width="${format(sheetWidth)}" height="${format(sheetHeight)}" fill="#ffffff"/>${grid}${heading}${body}${scaleBar}</svg>`,
      sheetWidth, sheetHeight
    };
  }

  function legend(pattern) {
    return pattern.stitches.map((stitch, index) => {
      const nameOf = side => {
        const piece = pattern.pieces.find(item => item.id === side.piece);
        const edgeName = piece?.edges[side.edge]?.name;
        return `${piece?.name ?? side.piece}${edgeName ? " " + edgeName : ""}`;
      };
      return {number: index + 1, label: stitch.label, first: nameOf(stitch.a), second: nameOf(stitch.b)};
    });
  }

  return {normalizePattern, render, legend, escapeText};
})();
if (typeof module !== "undefined") module.exports = PatternRenderer;
