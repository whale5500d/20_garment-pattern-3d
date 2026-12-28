const GarmentSimulator = (() => {
  const GRAVITY = -981;
  const CLOTH_THICKNESS = 1.0;
  let MESH_SPACING = 2.4;
  const ITERATIONS = 30;
  const TARGET_PARTICLES = 3000;
  const FRICTION_KEEP = 0.08;

  // ---------- mannequin (cm, y up, +z is the front of the body, x to the mannequin's left) ----------
  const BODY_PARTS = [
    {type: "ellipsoid", center: [0, 166, 1], radii: [8.5, 11, 10], blend: 3},
    {type: "capsule", from: [0, 145, -0.5], to: [0, 158, 0], radius: 6, blend: 3},
    {type: "capsule", from: [-14.5, 143, -1], to: [14.5, 143, -1], radius: 6.5, blend: 5},
    {type: "ellipsoid", center: [0, 128, 1.5], radii: [17.5, 15, 11.5], blend: 6},
    {type: "ellipsoid", center: [0, 108, 0], radii: [15, 11, 10], blend: 6},
    {type: "ellipsoid", center: [0, 92, -0.5], radii: [18, 11, 12], blend: 6},
    {type: "capsule", from: [19, 140, -1], to: [37, 118, -1], radius: 5.2, blend: 3},
    {type: "capsule", from: [37, 118, -1], to: [48, 96, 3], radius: 4.2, blend: 2},
    {type: "capsule", from: [-19, 140, -1], to: [-37, 118, -1], radius: 5.2, blend: 3},
    {type: "capsule", from: [-37, 118, -1], to: [-48, 96, 3], radius: 4.2, blend: 2},
    {type: "capsule", from: [9.5, 88, 0], to: [10.5, 48, 0], radius: 8, blend: 4},
    {type: "capsule", from: [10.5, 48, 0], to: [11, 8, 0], radius: 5.5, blend: 3},
    {type: "capsule", from: [-9.5, 88, 0], to: [-10.5, 48, 0], radius: 8, blend: 4},
    {type: "capsule", from: [-10.5, 48, 0], to: [-11, 8, 0], radius: 5.5, blend: 3}
  ];
  const ARM = {shoulder: [19, 140, -1], elbow: [37, 118, -1], radius: 5.2};
  const NECK = {center: [0, 148, -0.5], radius: 6};

  function smoothMinimum(first, second, blend) {
    const height = Math.max(blend - Math.abs(first - second), 0) / blend;
    return Math.min(first, second) - height * height * blend * 0.25;
  }

  function partDistance(part, x, y, z) {
    if (part.type === "ellipsoid") {
      const [centerX, centerY, centerZ] = part.center, [radiusX, radiusY, radiusZ] = part.radii;
      const scaledX = (x - centerX) / radiusX, scaledY = (y - centerY) / radiusY, scaledZ = (z - centerZ) / radiusZ;
      const first = Math.hypot(scaledX, scaledY, scaledZ);
      const second = Math.hypot(scaledX / radiusX, scaledY / radiusY, scaledZ / radiusZ);
      return second === 0 ? -Math.min(radiusX, radiusY, radiusZ) : first * (first - 1) / second;
    }
    const [fromX, fromY, fromZ] = part.from, [toX, toY, toZ] = part.to;
    const axisX = toX - fromX, axisY = toY - fromY, axisZ = toZ - fromZ;
    const pointX = x - fromX, pointY = y - fromY, pointZ = z - fromZ;
    const fraction = Math.min(Math.max((pointX * axisX + pointY * axisY + pointZ * axisZ) / (axisX * axisX + axisY * axisY + axisZ * axisZ), 0), 1);
    return Math.hypot(pointX - axisX * fraction, pointY - axisY * fraction, pointZ - axisZ * fraction) - part.radius;
  }

  for (const part of BODY_PARTS) {
    if (part.type === "ellipsoid") { part.boundCenter = part.center; part.boundRadius = Math.max(...part.radii); }
    else {
      part.boundCenter = part.from.map((value, axis) => (value + part.to[axis]) / 2);
      part.boundRadius = Math.hypot(part.to[0] - part.from[0], part.to[1] - part.from[1], part.to[2] - part.from[2]) / 2 + part.radius;
    }
  }

  function bodyDistance(x, y, z) {
    let distance = Infinity;
    for (const part of BODY_PARTS) {
      const [boundX, boundY, boundZ] = part.boundCenter;
      const lowerBound = Math.hypot(x - boundX, y - boundY, z - boundZ) - part.boundRadius;
      if (lowerBound > distance + part.blend) continue;
      const partValue = partDistance(part, x, y, z);
      distance = distance === Infinity ? partValue : smoothMinimum(distance, partValue, part.blend);
    }
    return distance;
  }

  // Sampled distance field of the mannequin, so collision is a cheap lookup.
  const FIELD = {minimum: [-60, -2, -26], spacing: 1.25, size: [97, 152, 43], values: null};
  function prepareField() {
    if (FIELD.values) return;
    const [sizeX, sizeY, sizeZ] = FIELD.size;
    FIELD.values = new Float32Array(sizeX * sizeY * sizeZ);
    let index = 0;
    for (let zIndex = 0; zIndex < sizeZ; zIndex++) for (let yIndex = 0; yIndex < sizeY; yIndex++) for (let xIndex = 0; xIndex < sizeX; xIndex++) {
      FIELD.values[index++] = bodyDistance(FIELD.minimum[0] + xIndex * FIELD.spacing, FIELD.minimum[1] + yIndex * FIELD.spacing, FIELD.minimum[2] + zIndex * FIELD.spacing);
    }
  }
  const gradientOut = [0, 0, 0];
  // returns the distance and writes the outward direction into gradientOut; Infinity when outside the field
  function fieldDistance(x, y, z) {
    const [sizeX, sizeY, sizeZ] = FIELD.size;
    const gridX = (x - FIELD.minimum[0]) / FIELD.spacing, gridY = (y - FIELD.minimum[1]) / FIELD.spacing, gridZ = (z - FIELD.minimum[2]) / FIELD.spacing;
    if (gridX < 0 || gridY < 0 || gridZ < 0 || gridX >= sizeX - 1 || gridY >= sizeY - 1 || gridZ >= sizeZ - 1) return Infinity;
    const cellX = Math.floor(gridX), cellY = Math.floor(gridY), cellZ = Math.floor(gridZ);
    const fractionX = gridX - cellX, fractionY = gridY - cellY, fractionZ = gridZ - cellZ;
    const values = FIELD.values, strideY = sizeX, strideZ = sizeX * sizeY;
    const base = cellX + cellY * strideY + cellZ * strideZ;
    const v000 = values[base], v100 = values[base + 1], v010 = values[base + strideY], v110 = values[base + 1 + strideY];
    const v001 = values[base + strideZ], v101 = values[base + 1 + strideZ], v011 = values[base + strideY + strideZ], v111 = values[base + 1 + strideY + strideZ];
    const x00 = v000 + (v100 - v000) * fractionX, x10 = v010 + (v110 - v010) * fractionX, x01 = v001 + (v101 - v001) * fractionX, x11 = v011 + (v111 - v011) * fractionX;
    const y0 = x00 + (x10 - x00) * fractionY, y1 = x01 + (x11 - x01) * fractionY;
    const distance = y0 + (y1 - y0) * fractionZ;
    const inverseY = 1 - fractionY, inverseZ = 1 - fractionZ, inverseX = 1 - fractionX;
    gradientOut[0] = ((v100 - v000) * inverseY + (v110 - v010) * fractionY) * inverseZ + ((v101 - v001) * inverseY + (v111 - v011) * fractionY) * fractionZ;
    gradientOut[1] = (x10 - x00) * inverseZ + (x11 - x01) * fractionZ;
    gradientOut[2] = y1 - y0;
    const length = Math.hypot(gradientOut[0], gradientOut[1], gradientOut[2]) || 1;
    gradientOut[0] /= length; gradientOut[1] /= length; gradientOut[2] /= length;
    void inverseX;
    return distance;
  }

  // ---------- 2D geometry helpers ----------
  function pointOnEdge(start, end, control, fraction) {
    if (!control) return [start[0] + (end[0] - start[0]) * fraction, start[1] + (end[1] - start[1]) * fraction];
    const inverse = 1 - fraction;
    return [inverse * inverse * start[0] + 2 * inverse * fraction * control[0] + fraction * fraction * end[0], inverse * inverse * start[1] + 2 * inverse * fraction * control[1] + fraction * fraction * end[1]];
  }

  function edgeLength(start, end, control) {
    let length = 0, previous = start;
    for (let step = 1; step <= 24; step++) { const point = pointOnEdge(start, end, control, step / 24); length += Math.hypot(point[0] - previous[0], point[1] - previous[1]); previous = point; }
    return length;
  }

  function reflectAcrossLine(point, lineStart, lineEnd) {
    const directionX = lineEnd[0] - lineStart[0], directionY = lineEnd[1] - lineStart[1];
    const lengthSquared = directionX * directionX + directionY * directionY || 1;
    const fraction = ((point[0] - lineStart[0]) * directionX + (point[1] - lineStart[1]) * directionY) / lengthSquared;
    const footX = lineStart[0] + directionX * fraction, footY = lineStart[1] + directionY * fraction;
    return [2 * footX - point[0], 2 * footY - point[1]];
  }

  function pointInPolygon(point, polygon) {
    let inside = false;
    for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
      const [currentX, currentY] = polygon[index], [previousX, previousY] = polygon[previous];
      if ((currentY > point[1]) !== (previousY > point[1]) && point[0] < (previousX - currentX) * (point[1] - currentY) / (previousY - currentY) + currentX) inside = !inside;
    }
    return inside;
  }

  function distanceToPolygon(point, polygon) {
    let best = Infinity;
    for (let index = 0; index < polygon.length; index++) {
      const start = polygon[index], end = polygon[(index + 1) % polygon.length];
      const segmentX = end[0] - start[0], segmentY = end[1] - start[1];
      const fraction = Math.min(Math.max(((point[0] - start[0]) * segmentX + (point[1] - start[1]) * segmentY) / (segmentX * segmentX + segmentY * segmentY || 1), 0), 1);
      best = Math.min(best, Math.hypot(point[0] - start[0] - segmentX * fraction, point[1] - start[1] - segmentY * fraction));
    }
    return best;
  }

  // Bowyer-Watson Delaunay triangulation, enough for a few thousand points per piece.
  function delaunay(points) {
    let minimumX = Infinity, minimumY = Infinity, maximumX = -Infinity, maximumY = -Infinity;
    for (const [x, y] of points) { minimumX = Math.min(minimumX, x); minimumY = Math.min(minimumY, y); maximumX = Math.max(maximumX, x); maximumY = Math.max(maximumY, y); }
    const size = Math.max(maximumX - minimumX, maximumY - minimumY) * 20 + 10;
    const middleX = (minimumX + maximumX) / 2, middleY = (minimumY + maximumY) / 2;
    const all = points.concat([[middleX - size, middleY - size], [middleX + size, middleY - size], [middleX, middleY + size]]);
    const superStart = points.length;
    const circumcircle = (first, second, third) => {
      const [ax, ay] = all[first], [bx, by] = all[second], [cx, cy] = all[third];
      const determinant = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(determinant) < 1e-12) return {x: 0, y: 0, radiusSquared: Infinity};
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / determinant;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / determinant;
      return {x: ux, y: uy, radiusSquared: (ax - ux) ** 2 + (ay - uy) ** 2};
    };
    let triangles = [{vertices: [superStart, superStart + 1, superStart + 2], circle: circumcircle(superStart, superStart + 1, superStart + 2)}];
    for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
      const [x, y] = all[pointIndex];
      const bad = [], kept = [];
      for (const triangle of triangles) ((x - triangle.circle.x) ** 2 + (y - triangle.circle.y) ** 2 < triangle.circle.radiusSquared ? bad : kept).push(triangle);
      const edgeCount = new Map();
      for (const triangle of bad) {
        const [first, second, third] = triangle.vertices;
        for (const [edgeStart, edgeEnd] of [[first, second], [second, third], [third, first]]) {
          const key = edgeStart < edgeEnd ? `${edgeStart},${edgeEnd}` : `${edgeEnd},${edgeStart}`;
          edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
        }
      }
      triangles = kept;
      for (const triangle of bad) {
        const [first, second, third] = triangle.vertices;
        for (const [edgeStart, edgeEnd] of [[first, second], [second, third], [third, first]]) {
          const key = edgeStart < edgeEnd ? `${edgeStart},${edgeEnd}` : `${edgeEnd},${edgeStart}`;
          if (edgeCount.get(key) === 1) triangles.push({vertices: [edgeStart, edgeEnd, pointIndex], circle: circumcircle(edgeStart, edgeEnd, pointIndex)});
        }
      }
    }
    return triangles.map(triangle => triangle.vertices).filter(vertices => vertices.every(index => index < superStart));
  }

  // ---------- pattern pieces to 2D meshes ----------
  function classifyPiece(piece, garmentType) {
    const text = `${piece.id || ""} ${piece.name_ko || ""}`.toLowerCase();
    if (/facing|안단|lining|안감|심지|interfacing|주머니감|pocket ?bag|pocketing/.test(text)) return "inner";
    if (/pocket|주머니|포켓|placket|플래킷|label|라벨|loop|고리|패치/.test(text)) return "other";
    if (/cape|capelet|케이프|망토|poncho|판초/.test(text)) return /back|뒤|뒷|등판|후판/.test(text) ? "cape-back" : "cape-front";
    if (/cuff|커프|소맷부리|소매단|소매 밴드/.test(text)) return "cuff";
    if (/sleeve|소매/.test(text)) return "sleeve";
    if (/collar|칼라|카라|hood|후드|neck ?band|넥밴드|목밴드/.test(text)) return "collar";
    if (/waistband|허리/.test(text)) return "waistband";
    const isBottom = /pants|trouser|바지|skirt|스커트|치마|shorts|반바지|슬랙스/.test(String(garmentType || "").toLowerCase());
    if (/back|뒤|뒷|등판|후판|후면/.test(text)) return isBottom ? "bottom-back" : "back";
    if (/front|앞|전판|전면/.test(text)) return isBottom ? "bottom-front" : "front";
    return "other";
  }

  function polygonArea(vertices) {
    let area = 0;
    for (let index = 0; index < vertices.length; index++) { const one = vertices[index], two = vertices[(index + 1) % vertices.length]; area += one[0] * two[1] - two[0] * one[1]; }
    return Math.abs(area / 2);
  }

  function buildPieceMesh(piece) {
    const vertices = piece.vertices, count = vertices.length;
    const edges = piece.edges;
    const foldIndex = edges.findIndex(edge => edge && edge.fold === true);
    const outline = [];
    const sampleEdge = (edgeIndex, side, reflect) => {
      const start = vertices[edgeIndex], end = vertices[(edgeIndex + 1) % count], control = edges[edgeIndex]?.control || null;
      const length = edgeLength(start, end, control);
      const steps = Math.max(1, Math.round(length / (MESH_SPACING * 0.85)));
      const samples = [];
      for (let step = 0; step <= steps; step++) {
        const fraction = step / steps;
        let point = pointOnEdge(start, end, control, fraction);
        if (reflect) point = reflect(point);
        samples.push({point, edge: edgeIndex, side, fraction});
      }
      return samples;
    };
    if (foldIndex >= 0) {
      const foldStart = vertices[foldIndex], foldEnd = vertices[(foldIndex + 1) % count];
      const reflect = point => reflectAcrossLine(point, foldStart, foldEnd);
      const half = [];
      for (let offset = 1; offset < count; offset++) half.push(sampleEdge((foldIndex + offset) % count, 1, null));
      const mirrored = half.slice().reverse().map(samples => samples.slice().reverse().map(sample => ({...sample, point: reflect(sample.point), side: -1})));
      for (const samples of half.concat(mirrored)) for (const sample of samples) outline.push(sample);
      return finalizeMesh(outline, {kind: "fold", foldStart, foldEnd});
    }
    for (let edgeIndex = 0; edgeIndex < count; edgeIndex++) for (const sample of sampleEdge(edgeIndex, 1, null)) outline.push(sample);
    return finalizeMesh(outline, {kind: "plain"});
  }

  function finalizeMesh(outlineSamples, frame) {
    // merge consecutive duplicates (shared corners) while keeping every edge membership
    const boundary = [];
    for (const sample of outlineSamples) {
      const last = boundary[boundary.length - 1];
      if (last && Math.hypot(last.point[0] - sample.point[0], last.point[1] - sample.point[1]) < 0.05) { last.memberships.push({edge: sample.edge, side: sample.side, fraction: sample.fraction}); continue; }
      boundary.push({point: sample.point, memberships: [{edge: sample.edge, side: sample.side, fraction: sample.fraction}]});
    }
    if (boundary.length > 1) {
      const first = boundary[0], last = boundary[boundary.length - 1];
      if (Math.hypot(first.point[0] - last.point[0], first.point[1] - last.point[1]) < 0.05) { first.memberships.push(...last.memberships); boundary.pop(); }
    }
    const polygon = boundary.map(item => item.point);
    let minimumX = Infinity, minimumY = Infinity, maximumX = -Infinity, maximumY = -Infinity;
    for (const [x, y] of polygon) { minimumX = Math.min(minimumX, x); minimumY = Math.min(minimumY, y); maximumX = Math.max(maximumX, x); maximumY = Math.max(maximumY, y); }
    const points = polygon.slice();
    const rowHeight = MESH_SPACING * Math.sqrt(3) / 2;
    let row = 0;
    for (let y = minimumY + rowHeight / 2; y < maximumY; y += rowHeight, row++) {
      for (let x = minimumX + (row % 2 ? MESH_SPACING / 2 : 0); x < maximumX; x += MESH_SPACING) {
        if (pointInPolygon([x, y], polygon) && distanceToPolygon([x, y], polygon) > MESH_SPACING * 0.55) points.push([x, y]);
      }
    }
    const triangles = delaunay(points).filter(([first, second, third]) => {
      const centroid = [(points[first][0] + points[second][0] + points[third][0]) / 3, (points[first][1] + points[second][1] + points[third][1]) / 3];
      return pointInPolygon(centroid, polygon);
    });
    const highestPoint = polygon.reduce((best, point) => point[1] < best[1] ? point : best, polygon[0]);
    return {points, triangles, boundary, frame, highestPoint, bounds: {minimumX, minimumY, maximumX, maximumY}};
  }

  // ---------- placing 2D pieces around the mannequin ----------
  function wrapTorso(mesh, role, side) {
    const {points, frame, bounds} = mesh;
    const isBack = role === "back" || role === "bottom-back" || role === "cape-back";
    const isBottom = role === "bottom-front" || role === "bottom-back";
    const layer = role === "cape-front" || role === "cape-back" ? 3.5 : 0;
    const radiusX = (isBottom ? 22 : 22.5) + layer, radiusZ = (isBottom ? 17 : 16.5) + layer;
    const topHeight = isBottom ? 111 : 151.5;
    let centerX = (bounds.minimumX + bounds.maximumX) / 2;
    let flip = 1;
    if (frame.kind === "fold") {
      centerX = (frame.foldStart[0] + frame.foldEnd[0]) / 2;
    } else if (side !== 0) {
      // the centre-front (or centre-back) edge is the side nearer the highest point of the piece (the neck point)
      const highest = mesh.highestPoint;
      const nearMinimum = Math.abs(highest[0] - bounds.minimumX) <= Math.abs(highest[0] - bounds.maximumX);
      centerX = nearMinimum ? bounds.minimumX : bounds.maximumX;
      flip = nearMinimum ? 1 : -1;
    }
    return points.map(([x, y]) => {
      let horizontal = (x - centerX) * flip;
      const angle = horizontal / ((radiusX + radiusZ) / 2) * (isBack ? -1 : 1) + (isBack ? Math.PI : 0);
      return [radiusX * Math.sin(angle) * (side < 0 ? -1 : 1), topHeight - (y - bounds.minimumY), radiusZ * Math.cos(angle)];
    });
  }

  // a cape hangs from the neck over the shoulders: lay each piece in front of (or behind) the body, neck edge on top
  function wrapCape(mesh, role, side) {
    const {points, frame, bounds} = mesh;
    const isBack = role === "cape-back";
    let centerX, flip = 1;
    if (frame.kind === "fold") centerX = (frame.foldStart[0] + frame.foldEnd[0]) / 2;
    else {
      const highest = mesh.highestPoint;
      const nearMinimum = Math.abs(highest[0] - bounds.minimumX) <= Math.abs(highest[0] - bounds.maximumX);
      centerX = nearMinimum ? bounds.minimumX : bounds.maximumX;
      flip = nearMinimum ? 1 : -1;
    }
    return points.map(([x, y]) => {
      const outward = (x - centerX) * flip;
      const down = y - bounds.minimumY;
      const depth = 19 + Math.min(Math.abs(outward), 30) * 0.12;
      return [outward * (side < 0 ? -1 : 1), 154 - down, isBack ? -depth : depth];
    });
  }

  function wrapSleeve(mesh, side, frontSign) {
    const {points, bounds} = mesh;
    const width = bounds.maximumX - bounds.minimumX;
    const radius = Math.max(width / (2 * Math.PI), ARM.radius + 2.2);
    const [shoulderX, shoulderY, shoulderZ] = ARM.shoulder, [elbowX, elbowY, elbowZ] = ARM.elbow;
    let axisX = elbowX - shoulderX, axisY = elbowY - shoulderY, axisZ = elbowZ - shoulderZ;
    const axisLength = Math.hypot(axisX, axisY, axisZ); axisX /= axisLength; axisY /= axisLength; axisZ /= axisLength;
    // "up" around the arm: perpendicular to the axis in the x-y plane, pointing up and out
    let upX = -axisY, upY = axisX; if (upY < 0) { upX = -upX; upY = -upY; }
    const centerU = (bounds.minimumX + bounds.maximumX) / 2;
    return points.map(([x, y]) => {
      const angle = (x - centerU) / radius;
      const along = (y - bounds.minimumY) - 3;
      const px = shoulderX + axisX * along + radius * (Math.cos(angle) * upX);
      const py = shoulderY + axisY * along + radius * (Math.cos(angle) * upY);
      const pz = shoulderZ + axisZ * along + radius * Math.sin(angle) * frontSign;
      return [px * (side < 0 ? -1 : 1), py, pz];
    });
  }

  function wrapCollar(mesh, side, neckAtBottom) {
    const {points, frame, bounds} = mesh;
    const height = bounds.maximumY - bounds.minimumY;
    const radius = NECK.radius + 3.2;
    const centerX = frame.kind === "fold" ? frame.foldStart[0] : (bounds.minimumX + bounds.maximumX) / 2;
    return points.map(([x, y]) => {
      const angle = (x - centerX) / radius;
      const rise = neckAtBottom ? (bounds.maximumY - y) : (y - bounds.minimumY);
      void height;
      return [radius * Math.sin(angle) * (side < 0 ? -1 : 1), 147 + rise, NECK.center[2] - radius * Math.cos(angle)];
    });
  }

  function wrapRing(mesh, center, radius, side) {
    const {points, bounds} = mesh;
    const width = bounds.maximumX - bounds.minimumX;
    const ringRadius = Math.max(radius, width / (2 * Math.PI));
    return points.map(([x, y]) => {
      const angle = (x - bounds.minimumX) / ringRadius;
      return [(center[0] + ringRadius * Math.sin(angle)) * (side < 0 ? -1 : 1), center[1] - (y - bounds.minimumY), center[2] + ringRadius * Math.cos(angle)];
    });
  }

  // ---------- building the simulation ----------
  function build(pattern) {
    const rawPieces = Array.isArray(pattern?.pieces) ? pattern.pieces : [];
    const garmentType = `${pattern?.garment?.type_en || ""} ${pattern?.garment?.type_ko || ""}`;
    const innerIds = new Set(rawPieces.filter(rawPiece => classifyPiece(rawPiece || {}, garmentType) === "inner").map(rawPiece => String(rawPiece.id)));
    const rawStitches = (Array.isArray(pattern?.stitches) ? pattern.stitches : []).filter(stitch => !innerIds.has(String(stitch?.a?.piece)) && !innerIds.has(String(stitch?.b?.piece)));
    const innerPieces = rawPieces.filter(rawPiece => innerIds.has(String(rawPiece.id))).map(rawPiece => String(rawPiece.name_ko || rawPiece.id));
    // a collar is sewn on along one long edge; that edge sits at the base of the neck
    const collarNeckAtBottom = (piece, mesh) => {
      let sewnY = 0, sewnCount = 0;
      for (const stitch of rawStitches) for (const own of [stitch?.a, stitch?.b]) {
        if (String(own?.piece) !== piece.id) continue;
        const edgeIndex = Math.trunc(Number(own.edge));
        if (!(edgeIndex >= 0 && edgeIndex < piece.vertices.length)) continue;
        sewnY += pointOnEdge(piece.vertices[edgeIndex], piece.vertices[(edgeIndex + 1) % piece.vertices.length], piece.edges[edgeIndex].control, 0.5)[1]; sewnCount++;
      }
      if (!sewnCount) return false;
      return sewnY / sewnCount > (mesh.bounds.minimumY + mesh.bounds.maximumY) / 2;
    };
    const stitchedPieceIds = new Set();
    for (const stitch of rawStitches) { stitchedPieceIds.add(String(stitch?.a?.piece)); stitchedPieceIds.add(String(stitch?.b?.piece)); }
    const roleById = new Map();
    for (const rawPiece of rawPieces) roleById.set(String(rawPiece?.id), classifyPiece(rawPiece || {}, garmentType));
    // big body pieces with names we do not recognise become the missing front or back
    const bigUnknown = rawPieces.filter(rawPiece => roleById.get(String(rawPiece?.id)) === "other" && Array.isArray(rawPiece?.vertices) && polygonArea(rawPiece.vertices.filter(point => Array.isArray(point) && point.length >= 2)) > 500)
      .sort((one, two) => polygonArea(two.vertices) - polygonArea(one.vertices));
    const isBottomGarment = /pants|trouser|바지|skirt|스커트|치마|shorts|반바지|슬랙스/.test(garmentType.toLowerCase());
    for (const rawPiece of bigUnknown) {
      const roles = [...roleById.values()];
      const frontRole = isBottomGarment ? "bottom-front" : "front", backRole = isBottomGarment ? "bottom-back" : "back";
      if (!roles.includes(frontRole)) roleById.set(String(rawPiece.id), frontRole);
      else if (!roles.includes(backRole)) roleById.set(String(rawPiece.id), backRole);
    }
    // which way round a sleeve goes: its edges sewn to the front piece face forward
    const sleeveFrontSign = (piece, mesh) => {
      const centerU = (mesh.bounds.minimumX + mesh.bounds.maximumX) / 2;
      let frontWeight = 0;
      for (const stitch of rawStitches) {
        for (const [own, other] of [[stitch?.a, stitch?.b], [stitch?.b, stitch?.a]]) {
          if (String(own?.piece) !== piece.id) continue;
          const otherRole = roleById.get(String(other?.piece));
          if (otherRole !== "front" && otherRole !== "back") continue;
          const edgeIndex = Math.trunc(Number(own.edge));
          if (!(edgeIndex >= 0 && edgeIndex < piece.vertices.length)) continue;
          const middle = pointOnEdge(piece.vertices[edgeIndex], piece.vertices[(edgeIndex + 1) % piece.vertices.length], piece.edges[edgeIndex].control, 0.5);
          frontWeight += (middle[0] - centerU) * (otherRole === "front" ? 1 : -1);
        }
      }
      return frontWeight < 0 ? -1 : 1;
    };
    // coarser cloth for big garments, so the solver stays stiff enough and fast enough
    let clothArea = 0;
    for (const rawPiece of rawPieces) {
      const id = String(rawPiece?.id);
      if (innerIds.has(id) || !stitchedPieceIds.has(id) || !Array.isArray(rawPiece?.vertices)) continue;
      const vertices = rawPiece.vertices.filter(point => Array.isArray(point) && point.length >= 2 && point.every(Number.isFinite));
      if (vertices.length < 3) continue;
      const hasFold = Array.isArray(rawPiece.edges) && rawPiece.edges.some(edge => edge && edge.fold === true);
      const copies = hasFold ? 2 : (Math.trunc(Number(rawPiece.cut_count) || 1) >= 2 || /sleeve|cuff/.test(roleById.get(id) || "") ? 2 : 1);
      clothArea += polygonArea(vertices) * copies;
    }
    MESH_SPACING = Math.max(2.4, Math.sqrt(clothArea / (0.866 * TARGET_PARTICLES)));
    const instances = [], skippedPieces = [];
    let particleCount = 0;
    const pendingPositions = [];
    for (const rawPiece of rawPieces.slice(0, 24)) {
      const vertices = (Array.isArray(rawPiece?.vertices) ? rawPiece.vertices : []).filter(point => Array.isArray(point) && point.length >= 2 && point.every(Number.isFinite)).map(point => [Number(point[0]), Number(point[1])]);
      if (vertices.length < 3) continue;
      const name = String(rawPiece.name_ko || rawPiece.id || "조각");
      if (innerIds.has(String(rawPiece.id))) continue;
      if (!stitchedPieceIds.has(String(rawPiece.id))) { skippedPieces.push(name); continue; }
      const edges = vertices.map((_, index) => {
        const edge = (Array.isArray(rawPiece.edges) ? rawPiece.edges : [])[index] || {};
        const control = Array.isArray(edge.control) && edge.control.length >= 2 && edge.control.every(Number.isFinite) ? [Number(edge.control[0]), Number(edge.control[1])] : null;
        return {control, fold: edge.fold === true};
      });
      const piece = {id: String(rawPiece.id), name, vertices, edges};
      const role = roleById.get(String(rawPiece.id)) || "other";
      const mesh = buildPieceMesh(piece);
      if (mesh.triangles.length < 2) { skippedPieces.push(name); continue; }
      const hasFold = mesh.frame.kind === "fold";
      const cutCount = Math.max(1, Math.trunc(Number(rawPiece.cut_count) || 1));
      const sides = hasFold ? [0] : (cutCount >= 2 || role === "sleeve" || role === "cuff" ? [1, -1] : [0]);
      for (const side of sides) {
        let positions;
        if (["front", "back", "bottom-front", "bottom-back"].includes(role)) positions = wrapTorso(mesh, role, side);
        else if (role === "cape-front" || role === "cape-back") positions = wrapCape(mesh, role, side);
        else if (role === "sleeve") positions = wrapSleeve(mesh, side === 0 ? 1 : side, sleeveFrontSign(piece, mesh));
        else if (role === "collar") positions = wrapCollar(mesh, side, collarNeckAtBottom(piece, mesh));
        else if (role === "cuff") positions = wrapRing(mesh, [48, 99, 3], 6.5, side === 0 ? 1 : side);
        else if (role === "waistband") positions = wrapRing(mesh, [0, 112, 0], 19, side);
        else positions = null;
        const instance = {name, pieceId: piece.id, role, side, mesh, particleOffset: particleCount, particleCount: mesh.points.length, piece};
        instances.push(instance);
        pendingPositions.push(positions);
        particleCount += mesh.points.length;
      }
    }
    // pieces with no known role go next to their first stitched partner
    instances.forEach((instance, index) => {
      if (pendingPositions[index]) return;
      const partnerStitch = rawStitches.find(stitch => String(stitch?.a?.piece) === instance.pieceId || String(stitch?.b?.piece) === instance.pieceId);
      const partnerId = partnerStitch ? String(String(partnerStitch.a.piece) === instance.pieceId ? partnerStitch.b.piece : partnerStitch.a.piece) : null;
      const partnerIndex = instances.findIndex((candidate, candidateIndex) => candidate.pieceId === partnerId && pendingPositions[candidateIndex]);
      let anchor = [0, 120, 22];
      if (partnerIndex >= 0) {
        const partnerPositions = pendingPositions[partnerIndex];
        anchor = partnerPositions.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1], sum[2] + point[2]], [0, 0, 0]).map(value => value / partnerPositions.length);
        const outward = Math.hypot(anchor[0], anchor[2]) || 1;
        anchor = [anchor[0] + anchor[0] / outward * 8, anchor[1], anchor[2] + anchor[2] / outward * 8];
      }
      const {bounds} = instance.mesh;
      pendingPositions[index] = instance.mesh.points.map(([x, y]) => [anchor[0] + (x - (bounds.minimumX + bounds.maximumX) / 2) * (instance.side < 0 ? -1 : 1), anchor[1] - (y - (bounds.minimumY + bounds.maximumY) / 2), anchor[2]]);
    });

    const positions = new Float32Array(particleCount * 3);
    instances.forEach((instance, index) => pendingPositions[index].forEach((point, pointIndex) => positions.set(point, (instance.particleOffset + pointIndex) * 3)));

    // cloth constraints: stretch along triangle edges, bending across shared edges
    const constraintFirst = [], constraintSecond = [], constraintRest = [], constraintStiffness = [];
    for (const instance of instances) {
      const {points, triangles} = instance.mesh;
      const edgeOwners = new Map();
      for (const triangle of triangles) {
        for (let corner = 0; corner < 3; corner++) {
          const first = triangle[corner], second = triangle[(corner + 1) % 3], opposite = triangle[(corner + 2) % 3];
          const key = first < second ? `${first},${second}` : `${second},${first}`;
          if (!edgeOwners.has(key)) edgeOwners.set(key, {first, second, opposites: []});
          edgeOwners.get(key).opposites.push(opposite);
        }
      }
      for (const {first, second, opposites} of edgeOwners.values()) {
        constraintFirst.push(instance.particleOffset + first); constraintSecond.push(instance.particleOffset + second);
        constraintRest.push(Math.hypot(points[first][0] - points[second][0], points[first][1] - points[second][1])); constraintStiffness.push(1);
        if (opposites.length === 2) {
          constraintFirst.push(instance.particleOffset + opposites[0]); constraintSecond.push(instance.particleOffset + opposites[1]);
          constraintRest.push(Math.hypot(points[opposites[0]][0] - points[opposites[1]][0], points[opposites[0]][1] - points[opposites[1]][1])); constraintStiffness.push(instance.role === "collar" ? 0.85 : 0.12);
        }
      }
    }

    // seams: match boundary particles of edge copies by arc fraction
    const stitchFirst = [], stitchSecond = [], stitchNumber = [];
    const edgeCopies = (pieceId, edgeIndex) => {
      const copies = [];
      for (const instance of instances) {
        if (instance.pieceId !== pieceId) continue;
        const bySide = new Map();
        instance.mesh.boundary.forEach((item, pointIndex) => {
          for (const membership of item.memberships) {
            if (membership.edge !== edgeIndex) continue;
            const copySide = instance.mesh.frame.kind === "fold" ? membership.side : (instance.side === 0 ? 1 : instance.side);
            if (!bySide.has(copySide)) bySide.set(copySide, []);
            bySide.get(copySide).push({particle: instance.particleOffset + pointIndex, fraction: membership.fraction});
          }
        });
        for (const [copySide, particles] of bySide) copies.push({instance, side: copySide, particles: particles.sort((first, second) => first.fraction - second.fraction)});
      }
      return copies;
    };
    const centroidOf = particles => {
      const sum = [0, 0, 0];
      for (const {particle} of particles) { sum[0] += positions[particle * 3]; sum[1] += positions[particle * 3 + 1]; sum[2] += positions[particle * 3 + 2]; }
      return sum.map(value => value / Math.max(particles.length, 1));
    };
    const edgeCopyLength = copy => {
      let length = 0;
      const points = copy.instance.mesh.points, offset = copy.instance.particleOffset;
      for (let index = 1; index < copy.particles.length; index++) {
        const one = points[copy.particles[index - 1].particle - offset], two = points[copy.particles[index].particle - offset];
        length += Math.hypot(one[0] - two[0], one[1] - two[1]);
      }
      return length;
    };
    const copyKey = (copy, edgeIndex) => `${copy.instance.pieceId}|${copy.instance.side}|${copy.side}|${edgeIndex}`;
    const pairs = [];
    rawStitches.forEach((stitch, stitchIndex) => {
      const firstPieceId = String(stitch?.a?.piece), secondPieceId = String(stitch?.b?.piece);
      const firstEdge = Math.trunc(Number(stitch?.a?.edge)), secondEdge = Math.trunc(Number(stitch?.b?.edge));
      const firstCopies = edgeCopies(firstPieceId, firstEdge), secondCopies = edgeCopies(secondPieceId, secondEdge);
      if (!firstCopies.length || !secondCopies.length) return;
      for (const firstCopy of firstCopies) {
        // pair each copy with the partner copy on the same side of the body, else the nearest one
        const sideOf = copy => Math.sign(centroidOf(copy.particles)[0]) || 0;
        let candidates = secondCopies.filter(copy => !(copy.instance === firstCopy.instance && copy.side === firstCopy.side && firstEdge === secondEdge));
        const sameSide = candidates.filter(copy => sideOf(copy) === sideOf(firstCopy) || sideOf(copy) === 0 || sideOf(firstCopy) === 0);
        if (sameSide.length) candidates = sameSide;
        const firstCenter = centroidOf(firstCopy.particles);
        candidates.sort((one, two) => {
          const centerOne = centroidOf(one.particles), centerTwo = centroidOf(two.particles);
          return Math.hypot(centerOne[0] - firstCenter[0], centerOne[1] - firstCenter[1], centerOne[2] - firstCenter[2]) - Math.hypot(centerTwo[0] - firstCenter[0], centerTwo[1] - firstCenter[1], centerTwo[2] - firstCenter[2]);
        });
        if (!candidates.length) continue;
        if (firstPieceId === secondPieceId && firstEdge === secondEdge) continue;
        if (firstPieceId === secondPieceId && firstCopies.length > 1 && candidates[0].instance !== firstCopy.instance) {
          const sameInstance = candidates.find(copy => copy.instance === firstCopy.instance && copy.side === firstCopy.side);
          if (sameInstance) candidates = [sameInstance];
        }
        pairs.push({number: stitchIndex + 1, first: firstCopy, second: candidates[0], firstEdge, secondEdge});
      }
    });
    // a front cut in two halves (shirt, jacket) is closed at the centre front, as if buttoned
    const closedEdges = [];
    const closureText = `${pattern?.garment?.closure || ""}`.toLowerCase();
    const neckText = `${pattern?.garment?.neckline || ""}`.toLowerCase();
    const frontLeftOpen = /오픈|open|없음|열린|열려|none/.test(closureText) && !/단추|button|지퍼|zip|브레스트|breasted|스냅|snap|후크|hook/.test(closureText);
    const standCollar = /스탠드|stand|터틀|turtle|하이넥|high ?neck|목을 감|funnel|퍼널/.test(neckText);
    for (const instance of instances) {
      if (frontLeftOpen || instance.role !== "front" || instance.side !== 1 || instance.mesh.frame.kind === "fold") continue;
      const piece = instance.piece, bounds = instance.mesh.bounds;
      const highest = instance.mesh.highestPoint;
      const centerX = Math.abs(highest[0] - bounds.minimumX) <= Math.abs(highest[0] - bounds.maximumX) ? bounds.minimumX : bounds.maximumX;
      let bestEdge = -1, bestLength = 0;
      piece.edges.forEach((edge, edgeIndex) => {
        const start = piece.vertices[edgeIndex], end = piece.vertices[(edgeIndex + 1) % piece.vertices.length];
        if (Math.abs(start[0] - centerX) > 1.5 || Math.abs(end[0] - centerX) > 1.5) return;
        const length = Math.abs(end[1] - start[1]);
        if (length > bestLength) { bestLength = length; bestEdge = edgeIndex; }
      });
      if (bestEdge < 0 || bestLength < 10) continue;
      const alreadySewn = rawStitches.some(stitch => [stitch?.a, stitch?.b].some(sideOf => String(sideOf?.piece) === piece.id && Math.trunc(Number(sideOf?.edge)) === bestEdge));
      if (alreadySewn) continue;
      const copies = edgeCopies(piece.id, bestEdge);
      const left = copies.find(copy => copy.instance.side === 1), right = copies.find(copy => copy.instance.side === -1);
      if (left && right) { pairs.push({number: rawStitches.length + 1 + closedEdges.length, first: left, second: right, firstEdge: bestEdge, secondEdge: bestEdge}); closedEdges.push(piece.name); }
    }
    // a stand collar on a closed front meets itself at the front
    if (standCollar && !frontLeftOpen) {
      for (const instance of instances) {
        if (instance.role !== "collar" || instance.mesh.frame.kind !== "fold") continue;
        const piece = instance.piece, count = piece.vertices.length;
        const foldIndex = piece.edges.findIndex(edge => edge.fold);
        const sewnIndex = [...Array(count).keys()].find(edgeIndex => rawStitches.some(stitch => [stitch?.a, stitch?.b].some(side => String(side?.piece) === piece.id && Math.trunc(Number(side?.edge)) === edgeIndex)));
        if (foldIndex < 0 || sewnIndex == null) continue;
        // the collar end is the edge opposite the fold that touches the sewn neck edge
        const endIndex = [(sewnIndex + 1) % count, (sewnIndex - 1 + count) % count].find(edgeIndex => edgeIndex !== foldIndex && !rawStitches.some(stitch => [stitch?.a, stitch?.b].some(side => String(side?.piece) === piece.id && Math.trunc(Number(side?.edge)) === edgeIndex)));
        if (endIndex == null) continue;
        const copies = edgeCopies(piece.id, endIndex);
        const left = copies.find(copy => copy.side === 1), right = copies.find(copy => copy.side === -1);
        if (left && right) { pairs.push({number: rawStitches.length + 1 + closedEdges.length, first: left, second: right, firstEdge: endIndex, secondEdge: endIndex}); closedEdges.push(piece.name); }
      }
    }
    // an edge copy sewn to several partners is shared out along its length
    const usage = new Map();
    for (const pair of pairs) {
      for (const [copy, edgeIndex, partner, partnerEdge] of [[pair.first, pair.firstEdge, pair.second, pair.secondEdge], [pair.second, pair.secondEdge, pair.first, pair.firstEdge]]) {
        const key = copyKey(copy, edgeIndex);
        if (!usage.has(key)) usage.set(key, []);
        usage.get(key).push({pair, copy, partner, partnerEdge, partnerKey: copyKey(partner, partnerEdge)});
      }
    }
    const rangeFor = new Map(), directionFor = new Map();
    // where two seams continue one another (back neck then front neck), find the ends that meet:
    // the edges next to those ends are themselves sewn together (the shoulder seam)
    const sewnTogether = (pieceOne, edgeOne, pieceTwo, edgeTwo) => rawStitches.some(stitch => {
      const a = [String(stitch?.a?.piece), Math.trunc(Number(stitch?.a?.edge))], b = [String(stitch?.b?.piece), Math.trunc(Number(stitch?.b?.edge))];
      return (a[0] === pieceOne && a[1] === edgeOne && b[0] === pieceTwo && b[1] === edgeTwo) || (b[0] === pieceOne && b[1] === edgeOne && a[0] === pieceTwo && a[1] === edgeTwo);
    });
    const junction = (pieceOne, edgeOne, pieceTwo, edgeTwo) => {
      const countOne = pieceOne.vertices.length, countTwo = pieceTwo.vertices.length;
      for (const endOne of [0, 1]) for (const endTwo of [0, 1]) {
        const nextOne = endOne === 0 ? (edgeOne - 1 + countOne) % countOne : (edgeOne + 1) % countOne;
        const nextTwo = endTwo === 0 ? (edgeTwo - 1 + countTwo) % countTwo : (edgeTwo + 1) % countTwo;
        if (sewnTogether(pieceOne.id, nextOne, pieceTwo.id, nextTwo)) return {one: endOne, two: endTwo};
      }
      return null;
    };
    for (const [key, entries] of usage) {
      if (entries.length === 1) { rangeFor.set(`${key}#${entries[0].pair.number}#${entries[0].partnerKey}`, [0, 1]); continue; }
      const copy = entries[0].copy;
      const ownLength = edgeCopyLength(copy);
      const partnerLengths = entries.map(entry => edgeCopyLength(entry.partner));
      const totalLength = partnerLengths.reduce((sum, length) => sum + length, 0) || 1;
      // layered seams (a collar and a cape both on the same neckline) each run the whole edge;
      // seams that continue one another (a collar sewn to the back neck, then the front neck) share it out
      const sequential = Math.abs(totalLength - ownLength) <= ownLength * 0.35;
      if (!sequential) { for (const entry of entries) rangeFor.set(`${key}#${entry.pair.number}#${entry.partnerKey}`, [0, 1]); continue; }
      const nearestFraction = entry => {
        const partnerCenter = centroidOf(entry.partner.particles);
        let bestFraction = 0, bestDistance = Infinity;
        for (const {particle, fraction} of copy.particles) {
          const distance = Math.hypot(positions[particle * 3] - partnerCenter[0], positions[particle * 3 + 1] - partnerCenter[1], positions[particle * 3 + 2] - partnerCenter[2]);
          if (distance < bestDistance) { bestDistance = distance; bestFraction = fraction; }
        }
        return bestFraction;
      };
      let ordered = entries.map((entry, index) => ({entry, position: nearestFraction(entry), weight: partnerLengths[index]})).sort((one, two) => one.position - two.position);
      if (ordered.length === 2) {
        // try both orders and keep the one whose pieces start closer to their share of the edge
        const costOf = order => {
          let start = 0, cost = 0;
          for (const item of order) {
            const end = start + item.weight / totalLength;
            const middle = (start + end) / 2;
            const nearest = copy.particles.reduce((best, particle) => Math.abs(particle.fraction - middle) < Math.abs(best.fraction - middle) ? particle : best, copy.particles[0]);
            const partnerCenter = centroidOf(item.entry.partner.particles);
            cost += Math.hypot(positions[nearest.particle * 3] - partnerCenter[0], positions[nearest.particle * 3 + 1] - partnerCenter[1], positions[nearest.particle * 3 + 2] - partnerCenter[2]);
            start = end;
          }
          return cost;
        };
        const swapped = [ordered[1], ordered[0]];
        if (costOf(swapped) < costOf(ordered)) ordered = swapped;
      }
      let start = 0;
      for (const item of ordered) { const end = start + item.weight / totalLength; rangeFor.set(`${key}#${item.entry.pair.number}#${item.entry.partnerKey}`, [start, end]); start = end; }
      // with two pieces in a row, the split point must land on the ends where those pieces meet
      if (ordered.length === 2) {
        const [first, second] = ordered.map(item => item.entry);
        const meet = junction(first.partner.instance.piece, first.partnerEdge, second.partner.instance.piece, second.partnerEdge);
        if (meet) {
          directionFor.set(`${key}#${first.pair.number}#${first.partnerKey}`, meet.one === 1 ? "forward" : "reversed");
          directionFor.set(`${key}#${second.pair.number}#${second.partnerKey}`, meet.two === 0 ? "forward" : "reversed");
        }
      }
    }
    const particlesInRange = (copy, range) => copy.particles.filter(item => item.fraction >= range[0] - 1e-6 && item.fraction <= range[1] + 1e-6).map(item => ({particle: item.particle, fraction: (item.fraction - range[0]) / Math.max(range[1] - range[0], 1e-6)}));
    const seamLinks = new Set();
    for (const pair of pairs) {
      const firstRange = rangeFor.get(`${copyKey(pair.first, pair.firstEdge)}#${pair.number}#${copyKey(pair.second, pair.secondEdge)}`) || [0, 1];
      const secondRange = rangeFor.get(`${copyKey(pair.second, pair.secondEdge)}#${pair.number}#${copyKey(pair.first, pair.firstEdge)}`) || [0, 1];
      const firstParticles = particlesInRange(pair.first, firstRange), secondParticles = particlesInRange(pair.second, secondRange);
      if (firstParticles.length < 2 || secondParticles.length < 2) continue;
      // choose the direction that starts closest in 3D
      const distanceBetween = (first, second) => Math.hypot(positions[first * 3] - positions[second * 3], positions[first * 3 + 1] - positions[second * 3 + 1], positions[first * 3 + 2] - positions[second * 3 + 2]);
      const nearest = (list, fraction) => list.reduce((best, item) => Math.abs(item.fraction - fraction) < Math.abs(best.fraction - fraction) ? item : best, list[0]);
      const firstKey = `${copyKey(pair.first, pair.firstEdge)}#${pair.number}#${copyKey(pair.second, pair.secondEdge)}`;
      const secondKey = `${copyKey(pair.second, pair.secondEdge)}#${pair.number}#${copyKey(pair.first, pair.firstEdge)}`;
      let knownDirection = directionFor.get(firstKey) || directionFor.get(secondKey);
      if (!knownDirection) {
        // which ends belong together, read from the pattern itself rather than from where the pieces start out
        const pieceOne = pair.first.instance.piece, pieceTwo = pair.second.instance.piece;
        const meet = pieceOne === pieceTwo && pair.firstEdge === pair.secondEdge ? null : junction(pieceOne, pair.firstEdge, pieceTwo, pair.secondEdge);
        if (meet) knownDirection = meet.one === meet.two ? "forward" : "reversed";
        else {
          const sewnEdge = (piece, edgeIndex) => rawStitches.some(stitch => [stitch?.a, stitch?.b].some(side => String(side?.piece) === piece.id && Math.trunc(Number(side?.edge)) === edgeIndex));
          const signature = (piece, edgeIndex) => {
            const count = piece.vertices.length;
            return [sewnEdge(piece, (edgeIndex - 1 + count) % count), sewnEdge(piece, (edgeIndex + 1) % count)];
          };
          const [oneStart, oneEnd] = signature(pieceOne, pair.firstEdge), [twoStart, twoEnd] = signature(pieceTwo, pair.secondEdge);
          if (oneStart !== oneEnd && twoStart !== twoEnd) knownDirection = oneStart === twoStart ? "forward" : "reversed";
        }
      }
      let reversed;
      if (knownDirection) reversed = knownDirection === "reversed";
      else {
        let sameCost = 0, reversedCost = 0;
        for (const item of firstParticles) { sameCost += distanceBetween(item.particle, nearest(secondParticles, item.fraction).particle); reversedCost += distanceBetween(item.particle, nearest(secondParticles, 1 - item.fraction).particle); }
        reversed = reversedCost < sameCost;
      }
      const link = (first, second) => {
        if (first === second) return;
        const key = first < second ? `${first},${second}` : `${second},${first}`;
        if (seamLinks.has(key)) return;
        seamLinks.add(key); stitchFirst.push(first); stitchSecond.push(second); stitchNumber.push(pair.number);
      };
      for (const item of firstParticles) link(item.particle, nearest(secondParticles, reversed ? 1 - item.fraction : item.fraction).particle);
      for (const item of secondParticles) link(nearest(firstParticles, reversed ? 1 - item.fraction : item.fraction).particle, item.particle);
    }

    // outer layers (a cape over a coat) rest on a thicker body so they stay on top of the layer under them
    const thickness = new Float32Array(particleCount).fill(CLOTH_THICKNESS);
    for (const instance of instances) if (instance.role === "cape-front" || instance.role === "cape-back") thickness.fill(CLOTH_THICKNESS + 2.2, instance.particleOffset, instance.particleOffset + instance.particleCount);
    return createSimulation({thickness, instances, positions, constraintFirst, constraintSecond, constraintRest, constraintStiffness, stitchFirst, stitchSecond, stitchNumber, skippedPieces, closedEdges, innerPieces});
  }

  function createSimulation(data) {
    prepareField();
    const count = data.positions.length / 3;
    const initial = Float32Array.from(data.positions);
    const positions = data.positions, previous = Float32Array.from(positions);
    const first = Int32Array.from(data.constraintFirst), second = Int32Array.from(data.constraintSecond), rest = Float32Array.from(data.constraintRest), stiffness = Float32Array.from(data.constraintStiffness);
    const seamFirst = Int32Array.from(data.stitchFirst), seamSecond = Int32Array.from(data.stitchSecond);
    const thickness = data.thickness;
    let elapsed = 0;

    function solveConstraints() {
      for (let index = 0; index < first.length; index++) {
        const one = first[index] * 3, two = second[index] * 3;
        const deltaX = positions[two] - positions[one], deltaY = positions[two + 1] - positions[one + 1], deltaZ = positions[two + 2] - positions[one + 2];
        const length = Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
        if (length < 1e-6) continue;
        const difference = length - rest[index];
        const strength = (difference < 0 ? 0.35 : 1) * stiffness[index] * 0.5 * difference / length;
        positions[one] += deltaX * strength; positions[one + 1] += deltaY * strength; positions[one + 2] += deltaZ * strength;
        positions[two] -= deltaX * strength; positions[two + 1] -= deltaY * strength; positions[two + 2] -= deltaZ * strength;
      }
    }

    function solveSeams(strength) {
      for (let index = 0; index < seamFirst.length; index++) {
        const one = seamFirst[index] * 3, two = seamSecond[index] * 3;
        let deltaX = positions[two] - positions[one], deltaY = positions[two + 1] - positions[one + 1], deltaZ = positions[two + 2] - positions[one + 2];
        const length = Math.sqrt(deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ);
        if (length < 1e-6) continue;
        const move = (strength >= 1 && elapsed > 1.5 ? length * 0.5 : Math.min(length * 0.5 * strength, 1.2)) / length;
        deltaX *= move; deltaY *= move; deltaZ *= move;
        positions[one] += deltaX; positions[one + 1] += deltaY; positions[one + 2] += deltaZ;
        positions[two] -= deltaX; positions[two + 1] -= deltaY; positions[two + 2] -= deltaZ;
      }
    }

    const stepStart = new Float32Array(positions.length);
    function collide(applyFriction) {
      for (let particle = 0; particle < count; particle++) {
        const index = particle * 3;
        if (positions[index + 1] < 0.5) positions[index + 1] = 0.5;
        const distance = fieldDistance(positions[index], positions[index + 1], positions[index + 2]) - thickness[particle];
        if (!(distance < 0.15)) continue;
        const normalX = gradientOut[0], normalY = gradientOut[1], normalZ = gradientOut[2];
        if (distance < 0) { positions[index] -= normalX * distance; positions[index + 1] -= normalY * distance; positions[index + 2] -= normalZ * distance; }
        if (!applyFriction) continue;
        // friction against the body: most of the sliding along the surface during this step is cancelled
        const moveX = positions[index] - stepStart[index], moveY = positions[index + 1] - stepStart[index + 1], moveZ = positions[index + 2] - stepStart[index + 2];
        const along = moveX * normalX + moveY * normalY + moveZ * normalZ;
        const slideX = moveX - along * normalX, slideY = moveY - along * normalY, slideZ = moveZ - along * normalZ;
        const cancel = 1 - FRICTION_KEEP;
        positions[index] -= slideX * cancel; positions[index + 1] -= slideY * cancel; positions[index + 2] -= slideZ * cancel;
        previous[index] = positions[index] - (positions[index] - previous[index]) * FRICTION_KEEP;
        previous[index + 1] = positions[index + 1] - (positions[index + 1] - previous[index + 1]) * FRICTION_KEEP;
        previous[index + 2] = positions[index + 2] - (positions[index + 2] - previous[index + 2]) * FRICTION_KEEP;
      }
    }

    function step(timeStep = 1 / 60) {
      const sewing = elapsed < 2.5;
      const gravity = elapsed < 1.2 ? 0 : GRAVITY * Math.min((elapsed - 1.2) / 0.8, 1);
      const damping = sewing ? 0.9 : 0.985;
      const timeSquared = timeStep * timeStep;
      stepStart.set(positions);
      for (let index = 0; index < positions.length; index += 3) {
        for (let axis = 0; axis < 3; axis++) {
          const current = positions[index + axis];
          const velocity = (current - previous[index + axis]) * damping;
          previous[index + axis] = current;
          positions[index + axis] = current + velocity + (axis === 1 ? gravity * timeSquared : 0);
        }
      }
      const seamStrength = Math.min(0.15 + elapsed * 0.6, 1);
      for (let iteration = 0; iteration < ITERATIONS; iteration++) {
        solveConstraints();
        solveSeams(seamStrength);
        if (iteration % 2 === 1) collide(false);
      }
      collide(true);
      // once sewn, seams hold: the two sides of each stitch end every step on the same spot
      if (elapsed > 1.5) solveSeams(1);
      elapsed += timeStep;
    }

    function seamGap() {
      if (!seamFirst.length) return 0;
      let total = 0;
      for (let index = 0; index < seamFirst.length; index++) {
        const one = seamFirst[index] * 3, two = seamSecond[index] * 3;
        total += Math.hypot(positions[two] - positions[one], positions[two + 1] - positions[one + 1], positions[two + 2] - positions[one + 2]);
      }
      return total / seamFirst.length;
    }

    function stretch() {
      let total = 0, counted = 0, worst = 0;
      for (let index = 0; index < first.length; index++) {
        if (stiffness[index] < 1) continue;
        const one = first[index] * 3, two = second[index] * 3;
        const ratio = Math.hypot(positions[two] - positions[one], positions[two + 1] - positions[one + 1], positions[two + 2] - positions[one + 2]) / rest[index];
        total += ratio; counted++; worst = Math.max(worst, ratio);
      }
      return {average: total / Math.max(counted, 1), worst};
    }

    function topHeight() {
      let top = -Infinity;
      for (let index = 1; index < positions.length; index += 3) if (positions[index] > top) top = positions[index];
      return top;
    }

    function reset() { positions.set(initial); previous.set(initial); elapsed = 0; }

    return {
      instances: data.instances, positions, seamFirst, seamSecond, seamNumber: Int32Array.from(data.stitchNumber), skippedPieces: data.skippedPieces, closedEdges: data.closedEdges, innerPieces: data.innerPieces,
      particleCount: count, step, reset, seamGap, stretch, topHeight, get elapsed() { return elapsed; }
    };
  }

  const FABRIC_COLORS = [
    [/올리브 ?(그레이|회색)|olive ?gr[ae]y/, "#6b6a58"], [/차콜|charcoal/, "#3c3d40"], [/네이비|navy|남색/, "#1f2a44"],
    [/카멜|camel/, "#b08a5a"], [/베이지|beige|샌드|sand/, "#cbb393"], [/카키|khaki/, "#7d7856"], [/올리브|olive/, "#626343"],
    [/아이보리|ivory|크림|cream|오프 ?화이트|off ?white/, "#e9e1cf"], [/흰|화이트|white/, "#efefec"], [/검정|검은|블랙|black/, "#232325"],
    [/버건디|burgundy|와인|wine/, "#5e1f2b"], [/브라운|brown|갈색|초콜릿/, "#5d4130"], [/빨강|빨간|레드|red/, "#a5302b"],
    [/핑크|pink|분홍/, "#d495a2"], [/노랑|노란|옐로|yellow|머스터드|mustard/, "#c9a23a"], [/초록|녹색|그린|green/, "#3d6346"],
    [/하늘|스카이|sky/, "#86a9cf"], [/파랑|파란|블루|blue|데님|denim/, "#355f93"], [/보라|퍼플|purple|라벤더|lavender/, "#6c5a8e"],
    [/그레이|회색|gr[ae]y|멜란지|melange/, "#85878a"]
  ];
  function fabricColor(pattern) {
    const text = `${pattern?.garment?.fabric || ""} ${pattern?.garment?.type_ko || ""} ${pattern?.garment?.type_en || ""}`.toLowerCase();
    for (const [rule, color] of FABRIC_COLORS) if (rule.test(text)) return color;
    return null;
  }

  return {build, BODY_PARTS, bodyDistance, prepareField, fabricColor};
})();
if (typeof module !== "undefined") module.exports = GarmentSimulator;
