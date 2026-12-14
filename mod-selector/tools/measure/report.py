import json, sys, collections, math
rows = json.load(open(sys.argv[1]))
def err(r):
    if not r['c']: return None
    return [r['c'][i] - r['tc'][i] for i in range(3)]
def sz(r): return r['s'] and max(abs(r['s'][i] - r['ts'][i]) for i in range(3))
by = collections.defaultdict(list)
for r in rows:
    e = err(r)
    by[(r['mode'], r['rule'] if r['mode'] == 'rule' else r['placed'])].append((math.dist(r['c'], r['tc']) if e else None, e, r))
print(f"{'mode':5} {'rule/placed':13} {'n':>4} {'median':>7} {'p90':>6} {'<5cm':>5} {'<15cm':>6}  sizeMismatch>2cm")
for (mode, k), v in sorted(by.items()):
    d = sorted(x[0] for x in v if x[0] is not None)
    if not d: print(mode, k, len(v), 'no placement'); continue
    med = d[len(d)//2]; p90 = d[int(len(d)*0.9)]
    sm = sum(1 for x in v if x[2]['s'] and sz(x[2]) > 0.02)
    print(f"{mode:5} {str(k):13} {len(v):4} {med:7.3f} {p90:6.3f} {sum(x<0.05 for x in d):5} {sum(x<0.15 for x in d):6}  {sm}")
if len(sys.argv) > 2:
    want = sys.argv[2]
    for (mode, k), v in by.items():
        if mode == 'rule' and k == want:
            for d, e, r in sorted(v, key=lambda x: -(x[0] or 9))[:int(sys.argv[3]) if len(sys.argv) > 3 else 12]:
                print(f"{r['key']:45} d={d if d is None else round(d,3)} err={[round(x,3) for x in e] if e else None} size={[round(x,2) for x in r['s']] if r['s'] else None} truthsize={[round(x,2) for x in r['ts']]}")
