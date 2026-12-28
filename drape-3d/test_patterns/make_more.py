import json, copy
from pathlib import Path
HERE = Path(__file__).resolve().parent
base = json.load(open(HERE.parent.parent / 'pattern-flat' / 'example_pattern.json'))
def save(name, data): json.dump(data, open(HERE / f'{name}.json','w'), ensure_ascii=False)
# shirt: front not on fold, cut 2 (centre-front opening); centre-front at x=0 or mirrored to the right
for mirror in (False, True):
    v = copy.deepcopy(base)
    for p in v['pieces']:
        if p['id'] == 'front':
            p['edges'][5]['fold'] = False
            p['cut_count'] = 2; p['mirror_pair'] = True
            p['name_ko'] = '앞판'
            if mirror:
                w = 26
                p['vertices'] = [[w-x, y] for x,y in p['vertices']]
                for e in p['edges']:
                    if e.get('control'): e['control'] = [w-e['control'][0], e['control'][1]]
    save('shirt_mirror' if mirror else 'shirt', v)
# skirt: front and back half on fold + waistband
skirt = {"garment": {"type_ko": "A라인 스커트", "type_en": "a-line skirt"},
 "pieces": [
  {"id":"sf","name_ko":"앞판","cut_count":1,"vertices":[[0,0],[21,0],[30,58],[0,58]],"edges":[{"name_ko":"허리"},{"name_ko":"옆선","control":[24,10]},{"name_ko":"밑단"},{"name_ko":"앞 중심","fold":True}]},
  {"id":"sb","name_ko":"뒤판","cut_count":1,"vertices":[[0,0],[21,0],[30,58],[0,58]],"edges":[{"name_ko":"허리"},{"name_ko":"옆선","control":[24,10]},{"name_ko":"밑단"},{"name_ko":"뒤 중심","fold":True}]},
  {"id":"wb","name_ko":"허리밴드","cut_count":1,"vertices":[[0,0],[42,0],[42,4],[0,4]],"edges":[{"name_ko":"위"},{"name_ko":"끝"},{"name_ko":"아래"},{"name_ko":"중심","fold":True}]}
 ],
 "stitches":[{"a":{"piece":"sf","edge":1},"b":{"piece":"sb","edge":1},"label_ko":"옆선"},{"a":{"piece":"wb","edge":2},"b":{"piece":"sf","edge":0},"label_ko":"앞 허리"},{"a":{"piece":"wb","edge":2},"b":{"piece":"sb","edge":0},"label_ko":"뒤 허리"}]}
save('skirt', skirt)
