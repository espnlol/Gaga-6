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
