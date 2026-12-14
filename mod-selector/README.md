# Leonida Mod Selector

A local website for planning GTA 6 vehicle builds. It covers **registerable vehicles only**: cars, muscle,
sports, supercars, SUVs, pickups, sedans, coupes, off-roaders, motorcycles, dirt bikes and ATVs.

- **Vehicle browser:** search, plus filters for class, manufacturer and stock vs standout, with sorting by any stat.
- **3D turntable (Three.js):** orbit controls, optional auto-spin and a neon garage. Models come from LeonidaPedia (see `models/README.md`).
- **Part previews on the car:** Bodywork, Wheels and Interior cards have a "Preview on the car" picker that puts the real part model (bumpers, spoilers, hoods, roof racks, exhausts, rims, tyres...) on the 3D vehicle. Each preview says how it was placed: exact (from the game's own vehicle configurations or the part file's offset), approximate (fitted to the car's shape) or position unknown. Previews never change the build or the stats. Download the part models first with `node tools/get_parts.mjs` (see `models/README.md`).
- **Stats:**
  - The five menu meters (Speed, Acceleration, Asphalt Handling, Off-Road Handling, Strength) come straight from the game data.
  - The bars update live with an estimate as you add performance parts.
- **Mod tabs:** these follow the game's own mod-shop menu: Pro Builds, Cosmetics, Bodywork, Performance, Wheels and Interior.
- **"Where to get it":** shown on every card. A part maps to:
  - a named shop, marked **Exclusive** where it is the only one,
  - any shop, for standard parts,
  - the vehicle's specialist shop, or
  - **Shop not confirmed**.
- **Where to Install:** groups your chosen parts into shop stops, with registration steps first.
- **All 14 shops:** a directory of every shop, with area, county, specialty, edition and Pro Builds.
- **Builds:** save them in this browser (localStorage), export them as JSON and import them back.

## Run it

It must be served over HTTP, because browsers block `fetch()` of data files opened from disk:

```bash
cd mod-selector
npx serve .          # or: python3 -m http.server 8080
```

Then open the URL the command prints. VS Code's Live Server works too.

Everything is local and works offline: Three.js (r170, MIT) is vendored in `vendor/three/`, and the CSS is
hand-written. There is no Tailwind CDN, so nothing needs the network.

## Folders

```
index.html
css/main.css            neon garage theme, responsive (desktop, tablet, phone)
js/app.js               UI: browser, HUD, tabs, Where to Install, shops, receipt
js/viewer.js            Three.js turntable, GLB loading (meshopt + WebP), placeholders
js/parts.js             puts mod-part models on the loaded vehicle (exact, fitted or beside)
js/stats.js             live stat estimate
js/build.js             build state, localStorage, import/export
js/data.js              loads /data
data/vehicles.json      317 vehicles: stats, handling, price, registration, model path
data/mods.json          tabs > categories > options, with price, status, availability, sources
data/pro-builds.json    Full Kits and Wheel Kits with shops and price ranges
data/shops.json         all 14 mod shops plus the general shop rules
data/sources.json       every source id used anywhere
data/stat-model.json    the fitted meter model behind the estimates
data/models.json        vehicle id -> GLB path (edit to use your own models)
data/parts.json         mod-part models per vehicle, with menu names and prices where the shop data has them
data/excluded.json      vehicles left out, and why
models/                 put LeonidaPedia GLBs here (not included)
assets/                 logo, favicon
tools/build_data.py     rebuilds vehicles/models/stat-model from LeonidaPedia's data packs
tools/make_mods.py      rebuilds mods.json
tools/build_parts.py    rebuilds parts.json from LeonidaPedia's model manifest and vehicle_mods data
tools/measure/          measures exact part positions from the stock configurations (see tools/measure_parts.md)
tools/get_parts.mjs     downloads the part models listed in parts.json
tools/inputs/           standout registration flags and model-pack file lists
```

## Where the data comes from, and how sure it is

Every claim carries a status and source ids that resolve in `data/sources.json`.

| Status | Meaning |
|---|---|
| `game-data` | Decoded from the game files, build 1.0.2.1: LeonidaPedia's "Vehicles" and "Shops" data packs. Covers names, classes, menu ratings, handling, vehicle list prices, the mod-shop menu tree and its base option prices. |
| `reported` | Published by one or more guides (gta6pocket, OutputLag, GTABoss, Game Rant, GamertagMythras, MMOExp, everygaragestat). |
| `incomplete` | The game menu has the entry, but its names or prices are not available. |
| `not-confirmed` | No reliable source. The UI says "Shop not confirmed" or "price n/c". |

Some things are deliberately **not** guessed:

- **Which shop sells which part.** The game files do not tie menu items to shops (LeonidaPedia: "not resolved").
  - Shop assignments come only from guides, and each one names its source.
  - Standard parts follow the reported rule that every shop sells the standard parts. That rule is labelled as a general rule, not as a per-part check.
- **Registration.** The game files have no per-vehicle "can be registered" flag.
  - 159 standouts are marked **confirmed**: GTABase lists them as "Can be registered: Yes", and some with a fee.
  - The 158 stock models are civilian road vehicles, marked **expected, not individually confirmed**.
  - 22 standouts GTABase lists as "Register: No" are excluded, along with the police set, bicycles and e-scooters (see `data/excluded.json`).
- **Stat changes.** The game's per-part stat formulas are not in the data, so the estimate works as follows:
  - LeonidaPedia's handling data is fitted to the menu meters: Speed against gearbox top speed (r 0.92), and Acceleration against ln(power/mass) (r 0.98).
  - The reported per-stage effects are then pushed through that fit.
  - Engine Stage n adds 40n N·m and 4n% top speed.
  - The estimate is shown in orange, with a range, and checked against published menu readings (e.g. Ganado Stage 1: estimate +0.27/+0.26 vs reported +0.3/+0.3).
  - Handling, Strength and Pro Build effects are not modelled.

## Updating the data

```bash
# 1. Download from https://leonidapedia.wiki/downloads/game-data:
#    "Vehicles: menu catalog, handling and mods"  -> unzip to LP/veh
#    "Shops, prices and shop catalogs"            -> unzip to LP/shops
python3 tools/build_data.py --lp LP
python3 tools/make_mods.py
```

To add a reported fact, add its source to `data/sources.json` and reference the id. Never add a shop to a
part without a source.

Fan-made planning tool. Not affiliated with Rockstar Games or Take-Two. Vehicle and shop names belong to their owners.
