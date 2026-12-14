#!/usr/bin/env python3
"""Build data/parts.json: the 3D mod-part models each registerable vehicle can show in the viewer.

Inputs (both from LeonidaPedia, https://leonidapedia.wiki/downloads):
  --manifest  the "3D models and animations: the manifest" zip (gta6-data-models-manifest.zip)
  --mods      vehicle_mods.jsonl from the "Vehicles: menu catalog, handling and mods" pack

Each part model is matched to its shop item by the game's model-name hash (joaat), which gives the
in-game menu name, the menu category and the catalog price. Parts with no shop item keep their file
name and are flagged, never given an invented name.

Run:  python3 tools/build_parts.py --manifest models-manifest.zip --mods vehicle_mods.jsonl
"""
import argparse, collections, io, json, re, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

def joaat(s):
    h = 0
    for c in s.lower().encode():
        h = (h + c) & 0xffffffff; h = (h + (h << 10)) & 0xffffffff; h ^= h >> 6
    h = (h + (h << 3)) & 0xffffffff; h ^= h >> 11; return (h + (h << 15)) & 0xffffffff

# Game menu category hash -> this site's category id (from the shop items' own categories).
HASH_CAT = {
    '0xB46AF632': 'roof', '0x5CDD495F': 'roof', '0x387F59C4': 'roof', '0xC3570C9D': 'roof',
    '0x2F8805AC': 'rim-style', '0x9A003BD4': 'bash-bars', '0xF45D7091': 'bash-bars', '0xC960637C': 'bash-bars',
    '0x87BD310C': 'spoiler', '0xCF144B0C': 'spoiler', '0xE53E9017': 'spoiler',
    '0xF18C8BF9': 'exhaust', '0xE2B321F8': 'hood', '0xE6C31522': 'front-bumper', '0x16513903': 'front-bumper',
    '0xEEE5E56D': 'rear-bumper', '0x283ADBF6': 'towing', '0x887D350A': 'rear-bed', '0xCE3C6463': 'rear-bed',
    '0xA622966B': 'rear-bed', '0xE0AE768D': 'steering-wheel', '0x63E5615D': 'accessories',
    '0xAE012E1D': 'accessories', '0xB4968B29': 'accessories', '0xC74E6DD3': 'accessories', '0xEC810F9A': 'accessories',
    '0xD70C135D': 'lights', '0x38DF8E55': 'lights', '0x577E49EB': 'bike-sprocket',
    '0x08E64A60': 'bike-front-mudguards', '0x580CE8C0': 'bike-rear-mudguards', '0xBFFF7F24': 'bike-gas-cap',
    '0xCD8E2E96': 'roll-cage', '0x6C58F3B5': 'bike-sump-guards', '0x86AE8ABD': 'bike-forks',
    '0x9B2FB6BF': 'bike-plate-position', '0xC619BDFF': 'bike-seats', '0xA7DC3D83': 'bike-windshield',
    '0x6E3AC525': 'bike-handlebars', '0x6946D5BA': 'bike-sissy-bar', '0xCBD37E6C': 'plaque',
    '0xFEB2531A': 'bike-rear-accessories', '0x087AEEFA': 'side-skirts', '0x0F2D2B30': 'bike-rear-fairing',
    '0xC7F4E818': 'bike-front-fairing', '0xF126A8A8': 'snorkel',
    '0xA3B41016': None, '0x67D18E29': None,  # Intakes, Induction: performance parts, not shown
}
SKIP = re.compile(r'(^|_)(dmg|damage|pol|police|siren|searchlight|sign|overlay|opaque|window|boat|trailers?|adboard|whiplight|taxi|partition|\w*dirt)(_|$)')
PERF = re.compile(r'(^|_)(intakes?|induction|blower|turbo|supercharger|engine|strut|strutbrace)(_|$)')

def rule_for(rest):
    """Placement rule the viewer uses when the part file carries no offset of its own."""
    r = rest
    if r.startswith('dre_'):  # the Dubsta "dre" kit: grill, arches, roof, exhausts... named after their spot
        r = r[4:]
        if r.startswith('arch'): return 'flare-f'
        if 'sparewheel' in r: return 'beside'
        return rule_for(r)
    if re.match(r'wing_(l|r)f?(_|$)', r): return 'fender'      # "wing" = front fender: trims and badges
    if 'curbfeeler' in r: return 'beside'
    if 'plate_reader' in r: return 'beside' if 'rear' in r else 'roof-lights'
    if re.match(r'arches_(l|r)f(_|$)', r): return 'flare-f'
    if re.match(r'arches', r): return 'flare-r'
    if re.match(r'body_kit_widearch', r):
        if 'wing' in r: return 'flare-f'
        if 'bumf' in r: return 'flare-bumf'
        if 'skirt' in r: return 'skirt'
        return 'flare-r'
    if re.match(r'offr_', r): return 'beside'
    if re.match(r'lights_bon', r): return 'hood-lights'
    for pat, rule in [
        (r'bumf_canards|canard', 'canard'), (r'(bumf|bumpf)_offr', 'bar-f'), (r'bumpf?_\d+_platemount', 'beside'),
        (r'(bumf|bumpf|front)(_|$)', 'bumf'), (r'splitter', 'splitter'),
        (r'bumr_offr', 'bar-r'), (r'(bumr|bumper|bumpr)(_|$)', 'bumr'), (r'diffuser', 'diffuser'),
        (r'bonnet_wind|wind_?def', 'deflector'), (r'bonnet|scoop$', 'hood'),
        (r'roof_scoop', 'roof-scoop'), (r'roof_vort', 'roof-vortex'), (r'roof_spoiler', 'roof-spoiler'),
        (r'roof_att|roofrack|roof_rack', 'roof-rack'), (r'lights_roof|roof_light', 'roof-lights'), (r'aerial', 'aerial'),
        (r'(boot_)?spoiler|spolier|^wing|whaletail', 'spoiler'),
        (r'skirt_split', 'skirt-split'), (r'skirts?(_|$)|arches|curbfeeler', 'skirt'), (r'sidestep', 'sidestep'),
        (r'exh(aust|uast)?(_|$)|exhaustpipe', 'exhaust'), (r'mirror', 'mirror'), (r'grill', 'grille'),
        (r'int_cage|_cage', 'cage'), (r'towing|towhook', 'tow-f'), (r'towbar', 'tow-r'),
        (r'bullbar', 'bullbar'), (r'skidplate', 'skidplate'), (r'snorkel', 'snorkel'),
        (r'wheeliebar', 'wheeliebar'),
    ]:
        if re.search(pat, r): return rule
    return 'beside'

def cat_for(rest, vtype):
    r = rest
    if re.match(r'(body_kit|dre_)', r) or re.match(r'grill', r): return 'trim'
    table = [
        (r'(bumf|bumr|bumpf|bumpr)_offr|bullbar|skidplate|nerfguards', 'bash-bars'),
        (r'bumf|bumpf|front|canard|splitter', 'front-bumper'), (r'bumr|bumper|diffuser', 'rear-bumper'),
        (r'bonnet|^scoop', 'hood'), (r'roof|aerial', 'roof'), (r'spoiler|spolier|^wing|whaletail', 'spoiler'),
        (r'sidestep', 'side-steps'), (r'skirt|arches|curbfeeler', 'side-skirts'), (r'exh', 'exhaust'),
        (r'mirror', 'mirrors'), (r'lights|headlight', 'lights' if vtype == 'car' else 'bike-headlights'),
        (r'tow', 'towing'), (r'snorkel', 'snorkel'), (r'^(tb|truckbed|pickup)', 'rear-bed'),
        (r'cage', 'roll-cage'), (r'stwheel', 'steering-wheel'), (r'shifter', 'shifter'), (r'plaque', 'plaque'),
        (r'seat', 'seats' if vtype == 'car' else 'bike-seats'), (r'fuel', 'bike-gas-cap'),
        (r'handguard', 'bike-handguards'), (r'handlebar', 'bike-handlebars'), (r'fork', 'bike-forks'),
        (r'fairing', 'bike-front-fairing'), (r'mudguard', 'bike-front-mudguards'), (r'sissybar', 'bike-sissy-bar'),
        (r'sprocket', 'bike-sprocket'), (r'windshield|windscreen', 'bike-windshield'), (r'sumpguard', 'bike-sump-guards'),
    ]
    for pat, c in table:
        if re.search(pat, r): return c
    return 'accessories'

WORDS = {'bumf': 'front bumper', 'bumpf': 'front bumper', 'bumr': 'rear bumper', 'histr': '', 'offr': 'off-road',
         'att': '', 'mnt': 'mounted', 'sml': 'small', 'xsml': 'extra small', 'vort': 'vortex generators',
         'tb': 'bed', 'acc': 'accessory', 'exh': 'exhaust', 'bonnet': 'hood', 'stwheel': 'steering wheel',
         'widearch': 'wide arch', 'l': '', 'r': '', 'x1': '', 'x2': '', 'x3': '', 'sprtbk': 'sport bike', 'allbk': ''}

def file_label(rest):
    out = []
    for w in rest.split('_'):
        if re.fullmatch(r'\d+[a-z]?', w): out.append('#' + w.lstrip('0') if w.strip('0') else '#0'); continue
        w = WORDS.get(w, w)
        if w: out.append(w)
    s = ' '.join(out).strip()
    return (s[:1].upper() + s[1:]) if s else rest

def group_key(key):
    return re.sub(r'_(l|r|lf|rf|lr|rr)(?=_|$)', '_*', key, count=1)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--manifest', required=True)
    ap.add_argument('--mods', required=True)
    ap.add_argument('--positions', default=str(ROOT / 'tools' / 'inputs' / 'part_positions.json'),
                    help='part centres measured in the game stock configurations (tools/measure_parts.md)')
    a = ap.parse_args()
    positions = json.load(open(a.positions)) if Path(a.positions).exists() else {}

    vehicles = json.load(open(ROOT / 'data' / 'vehicles.json'))['vehicles']
    vtype = {}
    for v in vehicles:
        m = (v.get('model') or {}).get('game_model')
        if m: vtype.setdefault(m, v['type'])
    models = sorted(vtype, key=len, reverse=True)

    items = collections.defaultdict(list)
    for line in open(a.mods, encoding='utf-8'):
        r = json.loads(line)
        m = r.get('model') or ''
        if m.startswith('0x'): items[int(m, 16)].append(r)

    with zipfile.ZipFile(a.manifest) as z:
        rows = [json.loads(l) for l in io.TextIOWrapper(z.open('models.jsonl'), encoding='utf-8')]
    parts = [r for r in rows if r['page_kind'] == 'model_vehicle_part']

    groups = collections.OrderedDict()
    WHEEL_DROP = {'aircraft', 'bicycle', 'train', 'metrotrain', 'spare'}
    wheels = {'rims': [], 'tyres': []}
    named = total = 0
    for p in sorted(parts, key=lambda r: r['page_key']):
        key = p['page_key']
        it = (items.get(joaat(key)) or [None])[0]
        if re.match(r'(rim|tyre)_', key):
            kind = 'rims' if key.startswith('rim_') else 'tyres'
            wtype = key.split('_')[1]
            if wtype in WHEEL_DROP: continue  # aircraft, bicycle, train and spare wheels never fit a registerable road vehicle
            fits = 'bike' if wtype in ('motorbike', 'aerocover', 'quad') else 'car'
            wheels[kind].append([key, it['name'] if it else None, wtype, it['price'] if it else None, p['bytes'], fits])
            continue
        owner = next((m for m in models if key.startswith(m + '_')), None)
        if not owner: continue
        rest = key[len(owner) + 1:]
        if SKIP.search(rest) or PERF.search(rest): continue
        hc = it['category'] if it else None
        if hc in HASH_CAT and HASH_CAT[hc] is None: continue  # performance menu item
        cat = HASH_CAT.get(hc) or cat_for(rest, vtype[owner])
        if vtype[owner] != 'car' and cat in ('seats',): cat = 'bike-seats'
        gk = group_key(key)
        g = groups.get((owner, gk))
        if not g:
            g = groups[(owner, gk)] = {'owner': owner, 'cat': cat, 'rule': rule_for(rest), 'name': None,
                                       'label': file_label(group_key(rest).replace('_*', '')), 'price': None, 'keys': [], 'bytes': 0}
        g['keys'].append(key); g['bytes'] += p['bytes']; total += 1
        if it and it.get('name') and not g['name']:
            g['name'] = it['name']; g['price'] = it.get('price'); named += 1

    out = {'_about': 'Mod-part 3D models per registerable vehicle (game model name). Each entry: '
                     '[category id, placement rule, menu name or null, label from the file name, catalog price or null, '
                     '[part model names], total bytes]. Wheels: [model name, menu name or null, wheel type, price or null, bytes, "car"|"bike"]. Menu names, categories and prices come from the shop item whose '
                     'model hash matches the part; a null name means no shop item matched and the label is only the file name. '
                     'Models are fetched by tools/get_parts.mjs from LeonidaPedia.',
           'source': 'LeonidaPedia model manifest + vehicle_mods (game build 1.0.2.1)',
           'url_base': 'https://leonidapedia.wiki/media/models/vehicle_part/',
           'vehicles': {}, 'wheels': wheels,
           '_about_pos': 'pos: part model name -> [x, y, z] of its centre relative to the chassis bone, in metres, '
                         'measured where the game places it in one of the vehicle\'s stock configurations (exact placement).',
           'pos': {}}
    for g in groups.values():
        out['vehicles'].setdefault(g['owner'], []).append([g['cat'], g['rule'], g['name'], g['label'], g['price'], g['keys'], g['bytes']])
        for k in g['keys']:
            if k in positions: out['pos'][k] = positions[k]['rel']
    (ROOT / 'data' / 'parts.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    n = sum(len(v) for v in out['vehicles'].values())
    print(f"{total} part files in {n} menu items for {len(out['vehicles'])} vehicle models; {named} items named from the game's shop data;"
          f" {len(wheels['rims'])} rims, {len(wheels['tyres'])} tyres")
    rc = collections.Counter(g['rule'] for g in groups.values())
    print('rules:', rc.most_common())
    print(f"{len(out['pos'])} part files have their exact in-game position")

if __name__ == '__main__':
    main()
