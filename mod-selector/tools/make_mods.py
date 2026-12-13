#!/usr/bin/env python3
"""Write data/mods.json: the six mod-shop tabs, their categories and options.

Category names and the option names/prices marked "game-data" come from the game's
"Mod Shop Modifications" menu tree (LeonidaPedia shops pack, build 1.0.2.1).
Prices and effects marked "reported" come from the guides in data/sources.json.
Where a source does not say, the field stays null and the site shows "not confirmed".

Availability ("where to get it") uses one of these forms:
  {"scope": "every-shop"}                 standard part; the general rule (every shop sells the
                                          standard parts) is reported, not checked part by part
  {"scope": "shops", "shops": [...]}      named shop(s), with "exclusive" true/false
  {"scope": "specialist"}                 the specialist shop for your vehicle (not named per vehicle)
  {"scope": "not-confirmed"}              no reliable source names a shop
Run: python3 tools/make_mods.py
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EVERY = {"scope": "every-shop", "status": "reported", "sources": ["outputlag", "gamertagmythras"]}
NOTC = {"scope": "not-confirmed"}
SPEC = {"scope": "specialist", "status": "reported", "sources": ["outputlag"],
        "note": "Exclusive parts for a vehicle are at the shop whose map icon shows the blue wrench for it."}
CAR, BIKE, BOTH = ["car", "atv"], ["motorcycle", "atv"], ["car", "motorcycle", "atv"]


def opt(id, name, price=None, rng=None, effect=None, status="game-data", sources=None, note=None, avail=None):
    o = {"id": id, "name": name, "price": price, "price_range": rng, "effect": effect, "status": status,
         "sources": sources or (["lp-shops"] if status == "game-data" else [])}
    if note: o["note"] = note
    if avail: o["availability"] = avail
    return o


def per_vehicle(name="Aftermarket part", note="Part names, count and prices vary by vehicle; the game data lists them per model without names.", rng=None, src=None):
    return [opt("stock", "Stock"),
            opt("fitted", name, rng=rng, status="incomplete" if not rng else "reported", sources=src or ["lp-shops"], note=note)]


def cat(id, name, path, options, avail=EVERY, applies=CAR, kind="standard", note=None, sources=None):
    c = {"id": id, "name": name, "menu_path": path, "applies_to": applies, "kind": kind,
         "availability": avail, "options": options, "sources": sources or ["lp-shops"]}
    if note: c["note"] = note
    return c


PAINT = [("Gloss", 300), ("Smooth Gloss", 375), ("Solid Matte", 450), ("Solid Satin", 500), ("Solid Metallic", 725),
         ("Premium Metallic", 800), ("Matte Metallic", 850), ("Satin Metallic", 1000), ("Pearlescent", 3700),
         ("Fine Flake Glitter", 4900), ("Medium Flake Glitter", 5150), ("Large Flake Glitter", 5400), ("Flip", 4800),
         ("Fine Flake Glitter Flip", 5900), ("Medium Flake Glitter Flip", 6150), ("Large Flake Glitter Flip", 6400),
         ("Brushed Metal", 6700), ("Chrome", 9900)]
STOCKYARD_GLITTER = {"scope": "shops", "shops": ["stockyard-speedshop"], "exclusive": False, "status": "reported",
                     "sources": ["outputlag"], "note": "One guide: Stockyard Speedshop sells fine glitter and fine glitter flip."}
RIDEOUT_GLITTER = {"scope": "not-confirmed", "candidates": ["rideout-customs"],
                   "note": "One guide says Rideout Customs \"should have\" medium/large flake glitter and glitter flip; not confirmed."}


def paint_avail(n):
    if n in ("Fine Flake Glitter", "Fine Flake Glitter Flip"): return STOCKYARD_GLITTER
    if "Flake Glitter" in n or n == "Flip": return RIDEOUT_GLITTER
    if n in ("Pearlescent", "Brushed Metal", "Chrome"): return NOTC
    return None


tabs = []

# ---------- Cosmetics ----------
cos = [
    cat("respray", "Respray (Paint Type)", "Cosmetics > Respray > Paint Type",
        [opt("stock", "Factory paint", 0)] +
        [opt(n.lower().replace(" ", "-"), n, p, avail=paint_avail(n)) for n, p in PAINT],
        note="Prices are the menu's base prices in the game data; guides report per-car respray prices from free to $742, so the in-game price may differ. Colour groups: Gloss, Matte, Metallic, Chrome, Fade, Pattern, Full Body Paint, Bad Paint. Special finishes are at specialist shops.",
        applies=BOTH),
    cat("restore-finish", "Restore Finish", "Cosmetics > Restore Finish",
        [opt("no", "Keep current paint", 0), opt("restore", "Restore original paint", None, status="reported", sources=["outputlag"],
                                                   note="Offered after a Pay 'n' Spray respray; restore after the first respray (reported).")],
        applies=BOTH),
    cat("custom-livery", "Customizable Liveries", "Cosmetics > Customizable Liveries",
        [opt("none", "No livery", 0),
         opt("twin-stripe", "Twin Stripe Livery (16-18 designs)", rng=[550, 1125], status="reported", sources=["gta6pocket"]),
         opt("other", "Other customizable livery (varies by vehicle)", status="incomplete")],
        avail={"scope": "shops", "shops": ["vice-vinyl"], "exclusive": False, "status": "reported", "sources": ["gta6pocket", "outputlag"],
               "note": "Vice Vinyl is the livery specialist with the widest range; which liveries other shops carry is not confirmed."},
        applies=BOTH),
    cat("curated-livery", "Curated Liveries", "Cosmetics > Curated Liveries",
        [opt("none", "No livery", 0),
         opt("curated-wrap", "Curated Wrap (24 options, camo and more)", rng=[2360, 2625], status="reported", sources=["gta6pocket"]),
         opt("hand-painted", "Hand-painted livery", status="reported", sources=["outputlag", "gamerant"],
             avail={"scope": "shops", "shops": ["one-eyed-willies"], "exclusive": True, "edition": "ultimate", "status": "reported", "sources": ["outputlag", "gamerant"]},
             note="Price not confirmed.")],
        avail={"scope": "shops", "shops": ["vice-vinyl"], "exclusive": False, "status": "reported", "sources": ["gta6pocket", "outputlag"]},
        applies=BOTH),
    cat("remove-livery", "Remove Livery & Stickers", "Cosmetics",
        [opt("no", "Keep", 0), opt("remove", "Remove Livery & Stickers", 50, status="reported", sources=["gta6pocket"])], applies=BOTH),
    cat("decals", "Decals", "Cosmetics > Decals (Front Window, Rear Window, Rear Bumper)",
        [opt("none", "No Stickers", 0), opt("fitted", "Sticker (choice varies)", status="incomplete")],
        note="One guide: Vice Auto Customs carries anime decals for certain cars.", applies=CAR),
    cat("plates", "Plates", "Cosmetics > Plates > Plate Style",
        [opt("stock", "Stock plate", 0)] + [opt("plate-" + s.lower(), f"{s} plate") for s in
                                           ["Standard", "Conspiracy", "Service", "School", "Interests", "Sport", "Wildlife"]],
        note="Plate Mount is a separate menu entry. Individual plate prices are not named in the data.", applies=BOTH),
    cat("underglow", "Underglow", "Cosmetics > Underglow (Front, Side, Back)",
        [opt("none", "No Underglow", 0), opt("front", "Front underglow", 250, status="reported", sources=["gta6pocket"]),
         opt("sides", "Side underglow", 500, status="reported", sources=["gta6pocket"])],
        avail={"scope": "shops", "shops": ["vice-auto-customs"], "exclusive": False, "status": "reported", "sources": ["outputlag"],
               "note": "One guide: sold at Vice Auto Customs, locked until you win the Hit 'n' Run street races. Other guides disagree on underglow, so treat as unconfirmed elsewhere."},
        kind="special", applies=CAR),
]
tabs.append({"id": "cosmetics", "name": "Cosmetics", "categories": cos})

# ---------- Bodywork ----------
BODY = [("front-bumper", "Front Bumper", "Style, Canards, Splitters, Bull Bars, Skid Plate, Tow Hook", [300, 515]),
        ("rear-bumper", "Rear Bumper", "Style, Canards, Diffuser", [390, 470]),
        ("hood", "Hood", "Style, Hood Catches", [300, 1925]),
        ("spoiler", "Spoiler", "Style, Lip", [385, 815]),
        ("side-skirts", "Side Skirts", "Style, Skirt Splitter", None),
        ("exhaust", "Exhaust", "Style, Emission Effects", [330, 845]),
        ("mirrors", "Mirrors", "Style", [105, 600]),
        ("trim", "Trim", "", [105, 600]),
        ("roof", "Roof", "Style, Spoiler, Scoop, Roof Attachments, Accessories", None),
        ("lights", "Lights", "Headlights, Front Lights, Lightbars, Fog Lights, Roof Lights, Roof Rack Lights, Rear Bed Lights", [190, 285]),
        ("windows", "Windows", "Window Tints, Windows", [190, 285]),
        ("rear-bed", "Rear Bed", "Style, Spare Wheel, Accessories", [510, 1155]),
        ("side-steps", "Side Steps", "", None),
        ("accessories", "Accessories", "Aerials, Spare Wheels, Dangles, Curb Feelers, Wheelie Bar, Drag Chute", None)]
body = []
for id, n, subs, rng in BODY:
    body.append(cat(id, n, "Bodywork > " + n + (f" ({subs})" if subs else ""),
                    per_vehicle(rng=rng, src=["gta6pocket"] if rng else None)))
body.append(cat("towing", "Towing (Winch, Tow hitch)", "Bodywork > Towing",
                [opt("stock", "None", 0), opt("winch", "Winch", rng=[1615, 1795], status="reported", sources=["gta6pocket", "gtaboss"],
                                              note="Pickups, 4x4s and some SUVs. Needed to tow ATMs in ATM robberies."),
                 opt("hitch", "Ball Hitch / Tow Charm", rng=[135, 700], status="reported", sources=["gta6pocket"])],
                avail=NOTC, kind="special"))
body.append(cat("snorkel", "Snorkel", "Bodywork > Snorkel",
                [opt("stock", "None", 0), opt("snorkel", "Snorkel", status="reported", sources=["gtaboss"], note="Lets trucks drive through deep water. Price not confirmed.")],
                avail=SPEC, kind="special"))
body.append(cat("bash-bars", "Front and rear bash bars", "Bodywork > Front Bumper / Rear Bumper",
                [opt("stock", "None", 0), opt("bash", "Bash bars (front and rear)", status="reported", sources=["gtaboss"], note="Sedans and SUVs. Price not confirmed.")],
                avail={"scope": "shops", "shops": ["one-eyed-willies"], "exclusive": False, "edition": "ultimate", "status": "reported", "sources": ["gtaboss"],
                       "note": "One guide; reinforced bumpers are also reported at a truck's own specialist shop."},
                kind="special"))
BIKE_BODY = ["Bull Bars", "Forks", "Front Fairing", "Front Lights", "Front Mudguards", "Rear Mudguards", "Gas Cap", "Handguards",
             "Handlebars", "Headlights", "Nerf Guards", "Plate Position", "Rear Accessories", "Rear Fairing", "Seats",
             "Sissy Bar", "Sump Guards", "Taillight", "Windshield"]
for n in BIKE_BODY:
    body.append(cat("bike-" + n.lower().replace(" ", "-"), n, "Bodywork > " + n, per_vehicle(), applies=BIKE,
                    avail={"scope": "motorcycle-shops", "status": "game-data", "sources": ["lp-shop-list", "lp-shops"],
                           "note": "Bike menu entry. Motorcycles are modified at the three motorcycle mod shops."}))
for n in ["Engine Material", "Body Trim", "Windshield Tints", "Sprocket"]:
    body.append(cat("bike-" + n.lower().replace(" ", "-"), n, n, per_vehicle(), applies=BIKE,
                    avail={"scope": "motorcycle-shops", "status": "game-data", "sources": ["lp-shop-list", "lp-shops"]}))
tabs.append({"id": "bodywork", "name": "Bodywork", "categories": body,
             "note": "Which bodywork parts exist depends on the vehicle. The game data lists them per model but mostly without names, so this tab records what you plan to fit."})

# ---------- Performance ----------
ENG = "Effects: each stage adds 40 N·m peak torque and 4% top speed (reported for five vehicles, same rule on each)."
perf = [
    cat("engine", "Full Engine", "Performance > Full Engine",
        [opt("stock", "Stock Engine", 0, effect={}),
         opt("stage1", "Engine Upgrade Stage 1", 900, effect={"torque_add": [40, 40], "top_pct": [4, 4]}, status="reported", sources=["gta6pocket", "mmoexp", "gameta"]),
         opt("stage2", "Engine Upgrade Stage 2", 1800, effect={"torque_add": [80, 80], "top_pct": [8, 8]}, status="reported", sources=["gta6pocket", "mmoexp", "gameta"]),
         opt("stage3", "Engine Upgrade Stage 3", 3600, effect={"torque_add": [120, 120], "top_pct": [12, 12]}, status="reported", sources=["gta6pocket", "gameta"]),
         opt("stage4", "Engine Upgrade Stage 4", 7200, effect={"torque_add": [160, 160], "top_pct": [16, 16]}, status="reported", sources=["gta6pocket", "gameta"])],
        note=ENG + " Not every vehicle offers all four stages (the Ganado lists Stage 1-2). Restoring the Stock Engine in \"Just a Scratch\" costs $100.",
        sources=["lp-shops", "gta6pocket", "gameta"], applies=BOTH),
    cat("transmission", "Transmission", "Performance > Transmission",
        [opt("stock", "Stock Transmission", 0, effect={}),
         opt("l1", "Transmission Upgrade Level 1", 600, effect={"shift_pct": [-25, -25]}, status="reported", sources=["gta6pocket", "mmoexp", "gameta"]),
         opt("l2", "Transmission Upgrade Level 2", 1500, effect={"shift_pct": [-50, -50], "top_pct": [2, 2]}, status="reported", sources=["gta6pocket", "mmoexp", "gameta"]),
         opt("l3", "Transmission Upgrade Level 3", 3700, effect={"shift_pct": [-75, -75], "top_pct": [4, 4]}, status="reported", sources=["gta6pocket", "gameta"])],
        note="Shift time -25/-50/-75%, top speed +0/+2/+4% (reported). One guide lists Level 1 at $540-600 and Level 2 at $1,350-1,500.",
        applies=BOTH),
    cat("intakes", "Intakes", "Performance > Intakes",
        [opt("stock", "Stock", 0, effect={}),
         opt("intake", "Intake / exposed air filter", rng=[630, 775], effect={"torque_add": [15, 20]}, status="reported", sources=["gameta", "everygaragestat", "gta6pocket"])],
        note="Conflict: one guide calls the exposed air filter looks-only; others report +15 to +20 N·m, and the Ganado's menu shows Speed +0.1 and Acceleration +0.1 for filters that change stats.",
        applies=BOTH),
    cat("induction", "Induction (Turbo / Supercharger)", "Performance > Induction",
        [opt("stock", "Naturally aspirated", 0, effect={}),
         opt("supercharger", "Supercharger", 4800, effect={"torque_pct": [10, 35]}, status="reported", sources=["gta6pocket", "gameta"]),
         opt("turbo", "Turbo", 5400, effect={"torque_pct": [10, 35]}, status="reported", sources=["gta6pocket", "gameta"])],
        note="Pick one (reported). Induction parts are reported at +10%, +15% or +35% torque depending on the part; which name gets which value is not confirmed, so the estimate shows the whole range.",
        applies=BOTH),
    cat("boost", "Boost", "Performance > Boost",
        [opt("none", "None", 0, effect={}),
         opt("nitrous", "Nitrous Boost", 5000, effect={"temporary": True}, status="reported", sources=["gta6pocket", "gamertagmythras", "mmoexp"],
             note="One charge, about 3 seconds; fire with LS / L3. Raises the menu meters temporarily (+0.3 Speed and Acceleration on the Ganado); not added to the estimate.")],
        applies=BOTH),
    cat("brakes", "Brakes", "Performance > Brakes (Brake Rotors, Calipers)", per_vehicle("Upgraded rotors / calipers"),
        note="Effect on the meters not confirmed. Calipers are cosmetic ($125-$1,075 with tyres, reported).", applies=BOTH),
    cat("steering", "Steering", "Performance > Steering (Steering Speed, Steering Angle)", per_vehicle("Steering upgrade"),
        note="Effect not confirmed.", applies=CAR),
    cat("strut-brace", "Strut Brace", "Performance > Strut Brace", per_vehicle("Strut brace"), note="Effect not confirmed.", applies=CAR),
]
tabs.append({"id": "performance", "name": "Performance", "categories": perf,
             "note": "There is no Suspension entry in the game's Performance menu: ride height and suspension come with Wheel Kits (Pro Builds tab). Performance parts are reported at every mod shop. One guide says engine, transmission, turbo and nitrous cost the same on every car; another says engine prices differ between cars and bikes."})

# ---------- Wheels ----------
RIMS = ["Alloy", "Disc", "Spoked", "Multispoke", "2 Piece", "Forged", "Snowflake", "Turbofan", "Stamped", "Classic", "Mag",
        "Billet", "Plain Spinner", "2 Wing Spinner", "3 Wing Spinner", "Heavy Duty", "Beadlock", "Gravel", "Custom"]
TYRES = ["Standard", "Drag", "Drift", "Lowrider", "Muscle", "Off-Road", "Performance", "Sport", "Vintage", "Racing"]
wheels = [
    cat("rim-style", "Rim Style", "Wheels > Rim Style",
        [opt("stock", "Stock rims", 0)] + [opt("rim-" + r.lower().replace(" ", "-"), r + " rims", rng=[450, 1985], status="reported", sources=["lp-shops", "gta6pocket"]) for r in RIMS],
        note="19 rim families in the game menu; each holds several designs. Price range is reported across rims.", applies=BOTH),
    cat("rim-size", "Rim Size", "Wheels > Rim Size",
        [opt("stock", "Stock size", 0)] + [opt(f"size-{i}", f"Sizing: {i}", 10 * i) for i in range(1, 28)],
        note="27 sizes in the menu data, $10 per step. Rims up to 21 inches are reported.", applies=CAR),
    cat("tyre-style", "Tire Style", "Wheels > Tire Style",
        [opt("stock", "Stock tyres", 0)] + [opt("tyre-" + t.lower(), t + " tyres") for t in TYRES],
        note="Tyre prices are not named in the data. NVSpeed Staggered tyres and calipers are reported at $125-$1,075.", applies=BOTH),
    cat("rim-colour", "Rim Colors / Color Options", "Wheels > Rim Colors, Color Options",
        [opt("stock", "Stock colour", 0), opt("custom", "Custom rim colour", status="incomplete")], applies=BOTH),
    cat("wheel-decal", "Wheel Decal", "Wheels > Decal", [opt("none", "No Stickers", 0), opt("fitted", "Tyre/wheel decal", status="incomplete")], applies=BOTH),
    cat("calipers", "Calipers (colour)", "Wheels > Calipers", [opt("stock", "Stock", 0), opt("fitted", "Coloured calipers", rng=[125, 1075], status="reported", sources=["gta6pocket"])], applies=CAR),
]
tabs.append({"id": "wheels", "name": "Wheels", "categories": wheels})

# ---------- Interior ----------
interior = [
    cat("steering-wheel", "Steering Wheel", "Interior > Steering Wheel",
        [opt("stock", "Stock", 0), opt("race-wheel", "High-End Race Wheel", 285, status="reported", sources=["gta6pocket"]),
         opt("other", "Other wheel (varies by vehicle)", status="incomplete")]),
    cat("shifter", "Shifter", "Interior > Shifter (Shifter Arms, Shifter Heads)",
        [opt("stock", "Stock", 0), opt("revolver", "Revolver Head", 135, status="reported", sources=["gta6pocket"]),
         opt("other", "Other arm/head (varies by vehicle)", status="incomplete")]),
    cat("seats", "Seats", "Interior > Seats", [opt("stock", "Stock", 0), opt("fitted", "Seat option", 100)]),
    cat("roll-cage", "Roll Cage", "Interior > Roll Cage",
        [opt("stock", "None", 0), opt("cage", "Roll cage", status="reported", sources=["gtaboss"], note="A modest Strength bump (reported); price not confirmed.")],
        note="Cars and SUVs. One guide says \"at shops like Euroform Automotive\"; not exclusive."),
    cat("upholstery", "Upholstery Material", "Interior > Upholstery Material",
        [opt("stock", "Stock", 0), opt("leather", "Leather"), opt("cloth", "Cloth"), opt("other", "Other material (3 unnamed in data)", status="incomplete")]),
    cat("upholstery-colour", "Upholstery Color / Layouts / Stitching", "Interior > Upholstery Color, Upholstery Layouts, Stitching",
        [opt("stock", "Stock", 0), opt("custom", "Custom colour or layout", status="incomplete")]),
    cat("plaque", "Plaque", "Interior > Plaque", per_vehicle("Plaque")),
    cat("interior-trim", "Trim / Layout", "Interior > Trim, Layout", per_vehicle("Trim or layout option"),
        note="Gold and rose-gold trim colours are reported at Rideout Customs (one guide); not confirmed."),
]
tabs.append({"id": "interior", "name": "Interior", "categories": interior})

out = {
    "_about": __doc__.strip().splitlines()[0],
    "availability_scopes": {
        "every-shop": "Standard part: every mod shop sells the standard parts (general rule reported by OutputLag and GamertagMythras; not checked part by part).",
        "motorcycle-shops": "One of the three motorcycle mod shops (game data): Two Wheel Fury Motorsports, Dirt Merchants, Ledford Motorcycle Workshop.",
        "shops": "Named shop(s) from the cited source.",
        "specialist": "The specialist shop for your vehicle (blue wrench on the map icon).",
        "not-confirmed": "Shop not confirmed.",
    },
    "statuses": {
        "game-data": "Read from the game files (LeonidaPedia).",
        "reported": "Reported by the cited guide(s); not in the game data.",
        "incomplete": "Exists in the game menu, but names or prices are not available.",
        "not-confirmed": "No reliable source.",
    },
    "tabs": tabs,
}
with open(os.path.join(ROOT, "data", "mods.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
    f.write("\n")
print("tabs", len(tabs), "categories", sum(len(t["categories"]) for t in tabs))
