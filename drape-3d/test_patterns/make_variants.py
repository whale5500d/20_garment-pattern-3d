import json, copy
from pathlib import Path
HERE = Path(__file__).resolve().parent
base = json.load(open(HERE.parent.parent / 'pattern-flat' / 'example_pattern.json'))
def save(name, data): json.dump(data, open(HERE / f'{name}.json','w'), ensure_ascii=False)
# 1 mirrored x: fold on the right side
v = copy.deepcopy(base)
for p in v['pieces']:
    w = max(x for x,y in p['vertices'])
    p['vertices'] = [[w-x, y] for x,y in p['vertices']]
    for e in p['edges']:
        if e.get('control'): e['control'] = [w-e['control'][0], e['control'][1]]
save('mirrored', v)
# 2 reversed vertex order (edges re-indexed)
v = copy.deepcopy(base)
mapping = {}
for p in v['pieces']:
    n = len(p['vertices'])
    verts = p['vertices']; edges = p['edges']
    newv = [verts[(n - i) % n] for i in range(n)]  # v0, v_{n-1}, ...
    # new edge k goes newv[k] -> newv[k+1] = verts[(n-k)%n] -> verts[(n-k-1)%n] which is old edge (n-k-1)%n reversed
    newe = [edges[(n-k-1) % n] for k in range(n)]
    mapping[p['id']] = {(n-k-1) % n: k for k in range(n)}
    p['vertices'] = newv; p['edges'] = newe
for s in v['stitches']:
    for side in ('a','b'):
        s[side]['edge'] = mapping[s[side]['piece']][s[side]['edge']]
save('reversed', v)
# 3 full width pieces, no fold
v = copy.deepcopy(base)
for p in v['pieces']:
    if p['id'] in ('front','back'):
        verts = p['vertices']; edges = p['edges']
        # half: v0 (center neck) ... v5 (center hem); fold edge 5. Build full: v0..v5 then mirrored v4..v1
        full = verts + [[-x, y] for x, y in reversed(verts[1:5])]
        fe = edges[:5] + [ {**e, 'control': [-e['control'][0], e['control'][1]] if e.get('control') else None, 'name_ko': e['name_ko']+' 왼'} for e in reversed(edges[:5])]
        # full polygon edges: v5->v4' is hem left (mirror of edge 4), v4'->v3' side (mirror 3), ..., v1'->v0 neck (mirror 0)
        fe = edges[:5] + [ {**edges[k], 'control': ([-edges[k]['control'][0], edges[k]['control'][1]] if edges[k].get('control') else None)} for k in (4,3,2,1,0)]
        minx = min(x for x,y in full)
        p['vertices'] = [[x-minx, y] for x,y in full]
        for e in fe:
            if e.get('control'): e['control'] = [e['control'][0]-minx, e['control'][1]]
        p['edges'] = fe
        p['cut_count'] = 1
# stitches: left copies: front edges 5..9 correspond to mirrored 4,3,2,1,0
newst = []
for s in v['stitches']:
    newst.append(s)
    a, b = s['a'], s['b']
    mir = {4:5, 3:6, 2:7, 1:8, 0:9}
    if a['piece'] in ('front','back') and b['piece'] in ('front','back'):
        newst.append({'a': {'piece': a['piece'], 'edge': mir[a['edge']]}, 'b': {'piece': b['piece'], 'edge': mir[b['edge']]}, 'label_ko': s['label_ko']})
    elif a['piece'] in ('front','back'):
        newst.append({'a': {'piece': a['piece'], 'edge': mir[a['edge']]}, 'b': b, 'label_ko': s['label_ko']})
v['stitches'] = newst
save('fullwidth', v)
# 4 different names
v = copy.deepcopy(base)
names = {'front':'앞몸판','back':'뒷몸판','sleeve':'반소매','collar':'카라'}
for p in v['pieces']:
    p['name_ko'] = names.get(p['id'], p['name_ko'])
idmap = {'front':'p1','back':'p2','sleeve':'p3','collar':'p4','placket':'p5','pocket':'p6'}
for p in v['pieces']: p['id'] = idmap[p['id']]
for s in v['stitches']:
    for side in ('a','b'): s[side]['piece'] = idmap[s[side]['piece']]
save('renamed', v)
print('ok')
