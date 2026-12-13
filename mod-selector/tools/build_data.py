#!/usr/bin/env python3
"""Build data/vehicles.json, data/stat-model.json and data/models.json.

Inputs
  --lp DIR   folder holding the extracted LeonidaPedia packs
             "Vehicles: menu catalog, handling and mods" (veh/) and
             "Shops, catalogs and prices" (shops/), build 1.0.2.1.
             Downloads: https://leonidapedia.wiki/downloads/
  tools/inputs/standout_registration.json   standout Register flags (GTABase, via the guide)
  tools/inputs/model_packs.json             file lists of the LeonidaPedia GLB packs

Run:  python3 tools/build_data.py --lp /path/to/leonidapedia
Nothing is invented: a field the game data or a cited source does not give is left null
and the site shows it as "not confirmed".
"""
import argparse, json, math, os, re, unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

IN_SCOPE = {
    'Sports Cars': 'car', 'Supercars': 'car', 'Muscle Cars': 'car', 'Coupes': 'car',
    'Sedans': 'car', 'SUVs': 'car', 'Pickups': 'car', 'Off-Road Vehicles': 'car', 'Bikes': 'bike',
}
# Bikes-class entries that are not motorcycles, so out of scope (bicycles, e-scooters).
NOT_MOTORCYCLES = {
    'tribike': 'Bicycle', 'bmx': 'Bicycle', 'cruiser': 'Bicycle', 'crusher': 'Bicycle',
    'erode': 'Bicycle', 'scorcher': 'Bicycle', 'lombike': 'Rental bicycle',
    'eboost': 'Electric kick scooter', 'mobility': 'Mobility scooter',
}
ATV = {'blazer4', 'verus'}
DIRT = {'aphid', 'manchez', 'sanchez', 'cliffhanger', 'enduro'}
CHOPPER = {'zombieb', 'avarus', 'nightblade2', 'sovereign107'}
SCOOTER = {'nimbe', 'ragno'}
OUT_OF_SCOPE_SETS = {'Law & Order': 'Police vehicles', 'Pedal Power': 'Bicycles'}
TWO_WORD_MAKERS = ['Del Perro', 'Mer-Can']


def jl(path):
    with open(path, encoding='utf-8') as f:
        return [json.loads(l) for l in f if l.strip()]


def slug(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def split_maker(name):
    n = re.sub(r"^'\d\d ", '', name)
    for m in TWO_WORD_MAKERS:
        if n.startswith(m + ' '):
            return m, n[len(m) + 1:]
    parts = n.split(' ', 1)
    return (parts[0], parts[1]) if len(parts) == 2 else (None, n)


def fit(xs, ys):
    n = len(xs); mx = sum(xs) / n; my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in xs); syy = sum((y - my) ** 2 for y in ys)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    b = sxy / sxx; a = my - b * mx
    rmse = math.sqrt(sum((y - (a + b * x)) ** 2 for x, y in zip(xs, ys)) / n)
    return {'intercept': round(a, 5), 'slope': round(b, 6), 'r': round(sxy / math.sqrt(sxx * syy), 3),
            'rmse': round(rmse, 3), 'n': n}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--lp', required=True)
    a = ap.parse_args()
    V = jl(os.path.join(a.lp, 'veh', 'menu_vehicles.jsonl'))
    H = jl(os.path.join(a.lp, 'veh', 'handling.jsonl'))
    SI = [s for s in jl(os.path.join(a.lp, 'shops', 'shop_items.jsonl')) if s.get('group') == 'VEHICLE']
    reg = json.load(open(os.path.join(HERE, 'inputs', 'standout_registration.json'), encoding='utf-8'))['items']
    packs = json.load(open(os.path.join(HERE, 'inputs', 'model_packs.json'), encoding='utf-8'))['packs']
    # URL basenames carry a content hash; show the pack's download filename instead
    packs = {re.sub(r'^(models-vehicles-[a-z-]+?)-[0-9a-f]{10}\.zip$', r'gta6-\1.zip', k): v for k, v in packs.items()}

    # handling summary per menu id
    hand = {}
    for h in H:
        for cid in h.get('catalog_ids') or []:
            hand.setdefault(cid, h)

    # list price per vehicle (shop_items name match: exact, or menu name ends with it)
    price_by_name = {}
    for s in SI:
        if s.get('name') and s.get('buy_price_cash'):
            price_by_name.setdefault(s['name'], s['buy_price_cash'])

    def list_price(v):
        if v['name'] in price_by_name:
            return price_by_name[v['name']]
        _, model = split_maker(v['name'])
        yr = re.match(r"^('\d\d) ", v['name'])
        for cand in ([f"{yr.group(1)} {model}"] if yr else []) + [model]:
            if cand in price_by_name:
                return price_by_name[cand]
        return None

    # model files from the packs: "<Class>/<Name> (<model>).glb"
    pack_files = {}
    for pack, files in packs.items():
        for f in files:
            m = re.match(r'^(.*)/(.*) \(([^)]+)\)\.glb$', f)
            if m:
                pack_files.setdefault(('name', m.group(2)), (pack, f, m.group(3)))
                pack_files.setdefault(('model', m.group(3)), (pack, f, m.group(3)))

    def drivetrain(s):
        f = s.get('drive_bias_front'); r = s.get('drive_bias_rear')
        if f is None or (not f and not r):
            return None
        if f >= 0.99: return 'FWD'
        if f <= 0.01: return 'RWD'
        return 'AWD'

    vehicles, excluded = [], []
    base_by_lastword = {}
    for v in V:
        if v['standout'] or v['class'] not in IN_SCOPE:
            continue
        mid = v.get('model') or v['id']
        if mid in NOT_MOTORCYCLES:
            excluded.append({'id': v['id'], 'name': v['name'], 'reason': NOT_MOTORCYCLES[mid] + ' (not a motorcycle)'})
            continue
        maker, model_name = split_maker(v['name'])
        kind = IN_SCOPE[v['class']]
        sub = None
        if kind == 'bike':
            sub = 'ATV' if mid in ATV else 'Dirt bike' if mid in DIRT else 'Chopper' if mid in CHOPPER \
                else 'Scooter' if mid in SCOOTER else 'Sports bike'
        h = hand.get(v['id']); s = h['summary'] if h else {}
        pk = pack_files.get(('model', mid)) or pack_files.get(('name', v['name']))
        rec = {
            'id': v['id'], 'name': v['name'], 'manufacturer': maker, 'model_name': model_name,
            'class': v['class'], 'type': 'motorcycle' if kind == 'bike' and sub != 'ATV' else ('atv' if sub == 'ATV' else 'car'),
            'bike_style': sub, 'standout': False, 'description': v['description'],
            'stats': {
                'speed': v['ratings'].get('Speed'), 'acceleration': v['ratings'].get('Acceleration'),
                'asphalt': v['ratings'].get('Asphalt Handling'), 'offroad': v['ratings'].get('Off-Road Handling'),
                'strength': round(v['ratings']['Strength'], 2) if v['ratings'].get('Strength') is not None else None,
                'source': 'lp-menu',
            } if v.get('ratings') else None,
            'handling': {
                'gearbox_top_kmh': s.get('gearbox_max_speed_kmh'), 'gearbox_top_mph': s.get('gearbox_max_speed_mph'),
                'mass_kg': s.get('mass_kg'), 'peak_torque_nm': s.get('engine_torque_multiplier'),
                'peak_power_kw': (s.get('derived_peak_power') or {}).get('kw'),
                'peak_power_hp': (s.get('derived_peak_power') or {}).get('hp'),
                'gears': s.get('gears_forward'), 'drivetrain': drivetrain(s), 'electric': s.get('electric'),
                'source': 'lp-handling', 'note': 'Peak power is LeonidaPedia\'s inference from the torque curve.',
            } if h else None,
            'price': {'list_cash': list_price(v), 'source': 'lp-shops'} if list_price(v) else None,
            'unlock': {'how': v.get('unlock_by'), 'detail': v.get('how'), 'where': v.get('where')},
            'registration': {
                'status': 'expected',
                'label': 'Expected: civilian road vehicle',
                'detail': 'The game files hold no per-vehicle registration flag. Guides report that stolen civilian '
                          'vehicles can be registered at Pay \'n\' Spray (Moses from Chapter 2 for cars with no tracker); '
                          'tracker level decides when. Not individually confirmed for this vehicle.',
                'sources': ['gtabase-register', 'slashgear-register'],
            },
            'model': {
                'game_model': mid,
                'file': f"models/{pk[1]}" if pk else f"models/{mid}.glb",
                'alt': f"models/{mid}.glb",
                'pack': pk[0] if pk else None,
                'status': 'in-pack' if pk else 'not-in-pack',
            },
            'sources': ['lp-menu', 'lp-handling'] + (['lp-shops'] if list_price(v) else []),
        }
        vehicles.append(rec)
        base_by_lastword.setdefault(model_name.split()[-1].lower(), []).append(rec)

    # standouts: only those the guide records as "Register: Yes", in scope, built on an in-scope base vehicle
    st_by_name = {v['name']: v for v in V if v['standout']}
    used = set()
    for r in reg:
        if r['register'] != 'Yes':
            if r['register'] == 'No':
                excluded.append({'id': slug(r['name']), 'name': r['name'], 'reason': 'Standout recorded as Register: No (GTABase)'})
            continue
        if r['set'] in OUT_OF_SCOPE_SETS:
            excluded.append({'id': slug(r['name']), 'name': r['name'], 'reason': OUT_OF_SCOPE_SETS[r['set']]})
            continue
        gname = r['name'].replace(' (Leonida Man)', '')
        game = st_by_name.get(gname)
        if not game:
            maker, rest = split_maker(gname)
            game = st_by_name.get(rest)
            if not game:
                yr = re.sub(r"^'\d\d ", '', gname)
                game = next((st_by_name[n] for n in st_by_name if gname.endswith(n) and len(n) > 4), None)
        if not game or not game.get('ratings'):
            continue
        last = gname.split()[-1].lower()
        bases = base_by_lastword.get(last) or []
        if not bases:
            continue  # base vehicle out of scope (boat, aircraft, golf cart, utility...)
        base = bases[0]
        sid = 'standout-' + slug(gname)
        if sid in used:
            continue
        used.add(sid)
        pk = pack_files.get(('name', game['name']))
        rt = game['ratings']
        maker, model_name = split_maker(gname)
        vehicles.append({
            'id': sid, 'name': gname, 'manufacturer': maker or base['manufacturer'], 'model_name': model_name,
            'class': base['class'], 'type': base['type'], 'bike_style': base['bike_style'], 'standout': True,
            'standout_set': r['set'], 'base_vehicle': base['id'], 'description': game.get('description'),
            'stats': {'speed': rt.get('Speed'), 'acceleration': rt.get('Acceleration'), 'asphalt': rt.get('Asphalt Handling'),
                      'offroad': rt.get('Off-Road Handling'),
                      'strength': round(rt['Strength'], 2) if rt.get('Strength') is not None else None, 'source': 'lp-menu'},
            'handling': base['handling'],
            'handling_note': f"Handling figures are the base {base['name']}'s; the standout may differ.",
            'price': None,
            'unlock': {'how': game.get('unlock_by'), 'detail': game.get('how'), 'where': game.get('where')},
            'registration': {
                'status': 'confirmed', 'label': 'Registerable (confirmed)',
                'fee': r['register_fee'],
                'detail': 'Listed as "Can be registered: Yes" on its GTABase vehicle page' +
                          (f", registration ${r['register_fee']:,}." if r['register_fee'] else '.'),
                'sources': ['gtabase-vehicles'],
            },
            'model': {
                'game_model': base['model']['game_model'],
                'file': f"models/{pk[1]}" if pk else base['model']['file'],
                'alt': base['model']['alt'],
                'pack': pk[0] if pk else base['model']['pack'],
                'status': 'in-pack' if pk else 'base-model-fallback',
                'note': None if pk else f"No standout GLB in the LeonidaPedia standout pack; shows the stock {base['name']} shape.",
            },
            'warning': 'Replacing a standout\'s unique livery or signature parts can lose them permanently (reported).',
            'sources': ['lp-menu', 'gtabase-vehicles'],
        })

    vehicles.sort(key=lambda x: (x['standout'], x['class'], x['name']))

    # stat model: menu Speed vs gearbox top speed, Acceleration vs ln(power/mass); cars and bikes separately
    model = {'_about': 'Linear fits of the game menu meters against LeonidaPedia handling data. Used to ESTIMATE meter '
                       'changes from the reported per-stage effects. Not game code.', 'fits': {}}
    for group in ('car', 'bike'):
        pts = []
        for v in V:
            if v['standout'] or not v.get('ratings'):
                continue
            cls_kind = IN_SCOPE.get(v['class'])
            if group == 'car' and cls_kind != 'car' and v['class'] not in ('Vans', 'Trucks', 'Utility Vehicles'):
                continue
            if group == 'bike' and cls_kind != 'bike':
                continue
            if (v.get('model') or '') in NOT_MOTORCYCLES:
                continue
            h = hand.get(v['id'])
            if not h:
                continue
            s = h['summary']
            if not s.get('gearbox_max_speed_kmh') or not (s.get('derived_peak_power') or {}).get('kw') or not s.get('mass_kg'):
                continue
            pts.append((s['gearbox_max_speed_kmh'], math.log(s['derived_peak_power']['kw'] / s['mass_kg']), v['ratings']))
        model['fits'][group] = {
            'speed_vs_gearbox_kmh': fit([p[0] for p in pts], [p[2]['Speed'] for p in pts]),
            'accel_vs_ln_kw_per_kg': fit([p[1] for p in pts], [p[2]['Acceleration'] for p in pts]),
        }

    os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)

    def dump(name, obj):
        with open(os.path.join(ROOT, 'data', name), 'w', encoding='utf-8') as f:
            json.dump(obj, f, ensure_ascii=False, indent=1)
            f.write('\n')

    dump('vehicles.json', {
        '_about': 'Registerable-vehicle starter set. Stats are the game menu meters (0-10) from the game files; '
                  'see sources.json for every source id.',
        'generated': '2026-12-13', 'game_build': '1.0.2.1', 'count': len(vehicles), 'vehicles': vehicles})
    dump('stat-model.json', model)
    dump('models.json', {
        '_about': 'Vehicle id -> GLB path. Paths follow the LeonidaPedia stock-configuration packs, so unzipping a pack '
                  'into models/ fills them. Edit "file" to point a vehicle at any other GLB.',
        'packs': {
            'gta6-models-vehicles-cars.zip': 'https://leonidapedia.wiki/downloads/3d-models#models-vehicles-cars',
            'gta6-models-vehicles-bikes.zip': 'https://leonidapedia.wiki/downloads/3d-models#models-vehicles-bikes',
            'gta6-models-vehicles-standout.zip': 'https://leonidapedia.wiki/downloads/3d-models#models-vehicles-standout',
        },
        'map': {v['id']: {'file': v['model']['file'], 'alt': v['model']['alt'], 'status': v['model']['status']} for v in vehicles},
    })
    dump('excluded.json', {'_about': 'Vehicles left out of the selector, with the reason. Boats, aircraft, '
                                     'emergency, service, utility, vans and trucks are out of scope by class.',
                           'items': excluded})
    n_st = sum(v['standout'] for v in vehicles)
    print(f"vehicles {len(vehicles)} (base {len(vehicles) - n_st}, standouts {n_st}); excluded {len(excluded)}")
    print('in pack', sum(v['model']['status'] == 'in-pack' for v in vehicles),
          'with price', sum(bool(v['price']) for v in vehicles))
    print(json.dumps(model['fits'], indent=1))


if __name__ == '__main__':
    main()
