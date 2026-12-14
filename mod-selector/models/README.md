# 3D models

The selector shows each vehicle as a GLB from the **LeonidaPedia 3D model library**. The models are
extracted game assets, so they are **not included in this repository**. Download them yourself from
LeonidaPedia and unzip them here.

| Pack (LeonidaPedia) | Size | What it holds |
|---|---|---|
| `gta6-models-vehicles-cars.zip` | 636 MB | 143 cars in stock configuration, one folder per class |
| `gta6-models-vehicles-bikes.zip` | 71 MB | 28 bikes, ATVs and bicycles |
| `gta6-models-vehicles-standout.zip` | 62 MB | 16 standout vehicles |

Download page: <https://leonidapedia.wiki/downloads/3d-models>

## Install

Unzip each pack **into this folder**, keeping the pack's own folders:

```
models/
  Muscle Cars/Vapid Dominator (dominator).glb
  Coupes/'90 Annis Elegy (elegy).glb
  Bikes/Maibatsu Sanchez (sanchez).glb
  Fine Art/Acid Youga (yougaxl).glb
  ...
```

`data/models.json` already points every vehicle at the exact path inside the pack, so nothing else
needs changing. The file names come from reading each ZIP's file list on 13 Dec 2026.

## How a vehicle finds its model

For each vehicle the viewer tries, in order:

1. `file`: the path inside the LeonidaPedia pack, e.g. `models/Muscle Cars/Vapid Dominator (dominator).glb`
2. `alt`: `models/<game model name>.glb`, e.g. `models/dominator.glb`, for when you drop single files in
3. a **placeholder**: a neon-outlined stand-in shaped by class (car, SUV/pickup, sports car, motorcycle, ATV),
   with a note under the viewer saying which file is missing

Standouts: only 16 standouts have their own GLB in the standout pack. The other standouts map to their
base vehicle's model (status `base-model-fallback` in `data/models.json`), so you see the right shape
without the standout's livery.

## Use another model

Edit `data/models.json`:

```json
"standout-annis-yago-s-elegy": {
  "file": "models/my-models/yagos-elegy.glb",
  "alt": "models/elegy.glb",
  "status": "custom"
}
```

Any glTF 2.0 binary works. The viewer supports meshopt-compressed geometry and WebP textures
(what LeonidaPedia exports), centres the model on the turntable and frames the camera to its size.
The models are shown in their stock configuration only; parts you pick in the tabs are not swapped onto the model.

## Mod-part models (bumpers, spoilers, rims...)

LeonidaPedia also hosts every vehicle part as its own GLB (listed in its model manifest, not as a pack).
`tools/get_parts.mjs` fetches the cosmetic ones for the registerable vehicles, plus the shared rim and tyre library.
Run it from the mod-selector folder with Node 18+:

    node tools/get_parts.mjs --dry              # what it would fetch: about 7,900 files, 1.65 GB
    node tools/get_parts.mjs                    # fetch them all
    node tools/get_parts.mjs --vehicle elegy    # one vehicle (game model name) plus the rim and tyre library
    node tools/get_parts.mjs --no-wheels        # skip the rim and tyre library

Parts land in `models/parts/<game model>/`, rims and tyres in `models/parts/_wheels/`, and
`models/parts/have.json` tells the site what is on disk. Re-running skips finished files and moves files saved by the
earlier version of the script (`models/parts/<model>/<Category>/`) into the new layout.
Performance parts, damage states, police/taxi kit and wear overlays are skipped.

### How the site shows them on the car

`data/parts.json` (built by `tools/build_parts.py`) groups the part files into menu items. Where a part's model hash
matches an item in the game's shop data, the item has its in-game menu name, category and price (3,455 of 6,385 items);
the rest show their file name, marked "(file name)". Aircraft, bicycle, train and spare wheels are left out; motorcycle
and quad wheels are offered only for bikes and ATVs.

The part files are centred on themselves, so where a part sat on the car is mostly lost. `js/parts.js` places each one
and the card says which way it was done:

- **Exact position:** where it is known exactly. 1,119 part files appear in one of LeonidaPedia's stock vehicle
  configurations (`vehicle_config/<model>/<n>.glb`), which hold the parts where the game puts them; their positions,
  measured against the chassis bone, are in `data/parts.json` (`pos`). For other parts, many files (exhausts, roof racks,
  aerials, rear bash bars, plate mounts) still carry an offset from the bone they attach to (`chassis`, an exhaust mount,
  the pickup bed, a wing or the front bumper), and `js/parts.js` works out that bone from the file name.
  See `tools/measure_parts.md` for how this was measured and checked.
- **Approximate position:** a placement rule per part type, measured against the car's own skeleton and the stock
  bodywork skinned to each bone (front bumper, bonnet, boot, roof, sills, wheels...), with a small per-type correction
  measured against the exact positions above. The stock part it replaces is hidden. Expect these to be close, not perfect.
- **Replaces the stock rims/tyres:** the car file names its stock wheel meshes; the new rim or tyre is turned to the
  axle and scaled to the stock wheel size.
- **Position unknown:** no rule fits, so the part is shown on the floor beside the car.
