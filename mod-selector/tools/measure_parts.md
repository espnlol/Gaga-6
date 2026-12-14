# Measuring where mod parts go

The LeonidaPedia part files (`vehicle_part/<key>.glb`) are centred on themselves, so they don't say where a part sits
on the car. The game's **stock configurations** (`vehicle_config/<model>/<n>.glb`, 2,468 of them for the vehicles
here) do: each one is a vehicle with a set of mod parts fitted exactly as the game fits them. The parts inside are
named after the part file (`elegy_diffuser_01_hi/...`), so they work as ground truth.

## What came out of it

- `tools/inputs/part_positions.json`: 1,119 part files found in a stock configuration, with their centre relative to
  the chassis bone. `tools/build_parts.py` copies these into `data/parts.json` (`pos`), and the site places them
  **exactly**. Positions are kept relative to the chassis because every configuration file is recentred on its own
  bounds (the Elegy's chassis sits at four different heights across its files).
- The audit showed the part files' own root offset is measured from the **bone the part hangs on**
  (`exhaust_pipe_break`, `mod_attach_exhaust_lr/rr`, `mod_bed_attach`, `wing_lf`, `handlebars_mod_attach`, `bumper_f`,
  `bullbar_attach`...), not always from the chassis. `PartRig.attachBone()` in `js/parts.js` encodes which one, as
  matched against the measured parts. Parts with no reliable bone (plain truck rear bumpers) use a fitting rule.
- `RULE_FIX` in `js/parts.js`: the typical leftover error of each fitting rule against the measured parts.

## How accurate the placement is

Measured on 1,119 parts across 130 vehicles (config 0 of each), with the exact table switched off so the other two
methods are tested against the game's own positions:

| Method | Parts | Before this audit | After |
| --- | ---: | --- | --- |
| Part file's own offset | 475 | 118 of 493 within 5 cm, median error 1.45 m | 452 within 5 cm, median 0 |
| Fitting rule | 538 | median error 0.147 m | 169 within 5 cm, 348 within 15 cm, median 0.089 m |
| No rule (shown beside the car) | 106 | | |

In the site, the 1,119 measured parts use their measured position, so they are exact. The table is for the other
~6,200 part files, which still rely on the file's offset or a fitting rule. Weakest rules: fender (median 0.41 m),
exhaust (0.36 m; most exhausts have an offset instead), snorkel, bullbar and mirror (0.2-0.3 m).

## Re-running it

Needs Node 18+, Python 3 and Playwright with Chromium. `<work>` is any scratch folder; `<site>` is a copy of the
mod-selector folder served on port 8771 (`python3 -m http.server 8771`) with `<site>/cfgtmp` pointing at
`<work>/tmp`.

```bash
python3 tools/measure/plan.py configs models-manifest.zip <work>   # every stock configuration of our vehicles
node tools/measure/scan.mjs <work>                                  # reads only each file's glTF header (~0.6 MB each)
python3 tools/measure/plan.py cover <work>                          # fewest configurations that hold every part (~392)
node tools/measure/extract.cjs <work> 9999 --shard=0/3 --out=truthA.json   # also 1/3 -> truthB, 2/3 -> truthC
python3 tools/measure/plan.py positions <work>                      # -> tools/inputs/part_positions.json
```

To check placement accuracy, download each audited vehicle's config 0 to `<site>/models/<model>.glb` and the audited
parts to `<site>/models/parts/<model>/`, then:

```bash
python3 tools/measure/plan.py audit <work> models-manifest.zip
node tools/measure/audit.cjs <work>/audit tools/inputs/part_positions.json all 0/1 audit.json
python3 tools/measure/report.py <work>/audit/audit.json            # error per rule; add a rule name to list its worst parts
```

The extract and audit scripts skip textures (positions only) and delete each configuration after measuring it.
