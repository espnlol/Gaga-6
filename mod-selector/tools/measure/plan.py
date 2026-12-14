"""Builds the work lists for the measuring scripts (see tools/measure_parts.md).

  python3 tools/measure/plan.py configs <models-manifest.zip> <workdir>   -> <workdir>/list.json (every stock config GLB)
  python3 tools/measure/plan.py cover   <workdir>                         -> <workdir>/plan.json (fewest configs holding every part)
  python3 tools/measure/plan.py audit   <workdir> <models-manifest.zip>   -> <workdir>/audit/plan.json (parts + config 0 per vehicle)
  python3 tools/measure/plan.py positions <workdir>                       -> tools/inputs/part_positions.json
"""
import collections, io, json, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
parts = json.load(open(ROOT / 'data' / 'parts.json'))

def manifest(zip_path):
    with zipfile.ZipFile(zip_path) as z:
        return [json.loads(l) for l in io.TextIOWrapper(z.open('models.jsonl'), encoding='utf-8')]

def configs(zip_path):
    return [{'model': r['source']['model'], 'n': r['source']['config'], 'url': r['glb'], 'bytes': r['bytes']}
            for r in manifest(zip_path) if r['page_kind'] == 'vehicle' and r['glb'] and '/vehicle_config/' in r['glb']
            and r['source'].get('model') in parts['vehicles']]

cmd, work = sys.argv[1], Path(sys.argv[2])
if cmd == 'configs':
    work = Path(sys.argv[3]); work.mkdir(parents=True, exist_ok=True)
    json.dump(configs(sys.argv[2]), open(work / 'list.json', 'w'))
elif cmd == 'cover':
    scan = json.load(open(work / 'scan.json')); lst = {f"{c['model']}/{c['n']}": c for c in json.load(open(work / 'list.json'))}
    need = {k for v in parts['vehicles'].values() for r in v for k in r[5]}
    cov = collections.defaultdict(set)
    for cfg, keys in scan.items():
        for k in keys:
            if k in need: cov[k].add(cfg)
    rem, chosen = set(cov), []
    while rem:
        best = max(scan, key=lambda c: len(set(scan[c]) & rem))
        chosen.append(lst[best]); rem -= set(scan[best])
    json.dump({'chosen': chosen, 'cov': {k: sorted(v) for k, v in cov.items()}}, open(work / 'plan.json', 'w'))
    print(len(cov), 'part files in', len(chosen), 'configs')
elif cmd == 'audit':
    plan = json.load(open(work / 'plan.json')); cov = set(plan['cov'])
    items = [{'gm': gm, 'key': k, 'rule': r[1], 'name': r[2] or r[3]} for gm, v in parts['vehicles'].items() for r in v for k in r[5] if k in cov]
    url0 = {c['model']: c['url'] for c in configs(sys.argv[3]) if c['n'] == 0}
    (work / 'audit').mkdir(exist_ok=True)
    json.dump({'items': items, 'models': {g: url0.get(g) for g in sorted({i['gm'] for i in items})}}, open(work / 'audit' / 'plan.json', 'w'))
elif cmd == 'positions':
    T = {}
    for f in sorted(work.glob('truth*.json')):
        for k, v in json.load(open(f)).items():
            if k != '_done' and k not in T: T[k] = v
    out = {k: {'cfg': v['cfg'], 'rel': [round(v['c'][i] - v['chassis'][i], 4) for i in range(3)], 'size': v['s']}
           for k, v in sorted(T.items()) if v.get('chassis')}
    json.dump({'_about': 'Centre of each mod part relative to the chassis bone (metres, vehicle frame: -z front, -x left) and its size, '
               'measured where the game places it in the named stock configuration (LeonidaPedia vehicle_config/<model>/<n>.glb). '
               'See tools/measure_parts.md.', **out}, open(ROOT / 'tools' / 'inputs' / 'part_positions.json', 'w'), separators=(',', ':'))
    print(len(out), 'positions written')
