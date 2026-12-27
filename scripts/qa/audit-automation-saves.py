#!/usr/bin/env python3
"""Read-only conservation oracle for the paid desktop/touch automation replay."""
import argparse
import hashlib
import json
from pathlib import Path


def decode(value, refs=None):
    refs = {} if refs is None else refs
    if not isinstance(value, dict):
        return value
    if "ref" in value:
        return refs[value["ref"]]
    if value.get("v") in ("undefined", "null"):
        return None
    if "o" in value:
        result = {}
        if "id" in value:
            refs[value["id"]] = result
        for entry in value["o"]:
            result[entry["k"]] = decode(entry["v"], refs)
        return result
    if "a" in value:
        result = []
        if "id" in value:
            refs[value["id"]] = result
        result.extend(decode(entry, refs) for entry in value["a"])
        return result
    raise ValueError("Unsupported saved building value")


def database(save, name, store):
    db = next(db for db in save["origins"][0]["indexedDB"] if db["name"] == name)
    rows = next(s["records"] for s in db["stores"] if s["name"] == store)
    return [(r.get("key"), decode(r["valueEncoded"]) if "valueEncoded" in r else r["value"])
            for r in rows]


def inventory(save):
    local = {r["name"]: r["value"] for r in save["origins"][0]["localStorage"]}
    rows = dict(database(save, "game-inventory", "player-inventories"))
    player = local["terraform_together_player_id"]
    items = [{key: item.get(key) for key in ("id", "quantity", "stackId", "position")}
             for item in rows[player]]
    items.sort(key=lambda item: item["stackId"])
    return local, rows, player, items


def run(args):
    before = json.loads(Path(args.before).read_bytes())
    after = json.loads(Path(args.after).read_bytes())
    report = json.loads(Path(args.report).read_bytes())
    ids, vein = report["ids"], report["vein"]
    al, ar, aid, ai = inventory(before)
    bl, br, bid, bi = inventory(after)
    a, b = ar["terraform-production-v1"], br["terraform-production-v1"]
    checks = []

    def same(name, old, new):
        assert old == new, name
        checks.append(name)

    same("player identity", aid, bid)
    same("carried inventory and slots", ai, bi)
    same("no open construction receipts", {}, br["terraform-construction-payments-v1"])
    sites_a = {site["id"]: site for _, site in database(before, "game-buildings", "placed-structures")}
    sites_b = {site["id"]: site for _, site in database(after, "game-buildings", "placed-structures")}
    same("structure identities", sorted(sites_a), sorted(sites_b))
    for id_, site in sites_a.items():
        for key in ("blueprintId", "globalPosition", "rotation", "paidMaterials", "foundationId"):
            same(f"structure {id_}/{key}", site.get(key), sites_b[id_].get(key))
    same("ore identities", sorted(a["ore"]["deposits"]), sorted(b["ore"]["deposits"]))
    for id_, deposit in a["ore"]["deposits"].items():
        for key, value in deposit.items():
            expected = value + args.mined if key == "spent" and id_ == vein else value
            same(f"deposit {id_}/{key}", expected, b["ore"]["deposits"][id_][key])
        if id_ != vein:
            same(f"other loose ore {id_}", a["ore"]["loose"].get(id_), b["ore"]["loose"].get(id_))
    same("raw unload quest receipts", a["ore"]["delivered"].get("iron_ore", 0) + args.mined,
         b["ore"]["delivered"].get("iron_ore", 0))
    old_cuts = set()
    old_cut_records = 0
    for key, patch in a["excavation"]["patches"].items():
        restored = b["excavation"]["patches"][key]
        for field, value in patch.items():
            if field != "cuts":
                same(f"canonical patch {key}/{field}", value, restored[field])
        cuts = {cut["id"]: cut for cut in restored["cuts"]}
        for cut in patch["cuts"]:
            same(f"existing cut {cut['id']}", cut, cuts[cut["id"]])
            old_cuts.add(cut["id"])
            old_cut_records += 1
    assert b["excavation"]["removedVolume"] > a["excavation"]["removedVolume"], "No physical excavation"
    native_a = dict(database(before, "game-terrain", "terrain-chunks"))
    native_b = dict(database(after, "game-terrain", "terrain-chunks"))
    vertices = 0
    for key, chunk in native_a.items():
        restored = native_b[key]
        for field in ("chunkId", "width", "height"):
            same(f"native chunk {key}/{field}", chunk[field], restored[field])
        default_a = chunk["defaultVertexData"]["height"]
        default_b = restored["defaultVertexData"]["height"]
        same(f"default native height {key}", default_a, default_b)
        heights_a = {(v["x"], v["y"]): v.get("height", default_a) for v in chunk["vertexData"]}
        heights_b = {(v["x"], v["y"]): v.get("height", default_b) for v in restored["vertexData"]}
        for point in heights_a.keys() | heights_b.keys():
            same(f"native height {key}/{point}", heights_a.get(point, default_a), heights_b.get(point, default_b))
        vertices += len(heights_a)
    for field in ("groundSpent", "groundCapacity"):
        same(field, a[field], b[field])
    ac, bc = json.loads(al["terraform-colony-v1"]), json.loads(bl["terraform-colony-v1"])
    for field in ("spent", "stored", "waterFrame", "waterFrameBroken", "waterProduced", "waterReceipts",
                  "waterOutbox", "inlets", "residents", "settlers", "shortage"):
        same(f"water/crew {field}", ac.get(field), bc.get(field))
    for id_, unit in a["units"].items():
        if id_ not in ids.values():
            continue
        expected = dict(unit["stock"])
        if id_ == ids["processor"]:
            expected["iron_ore"] = expected.get("iron_ore", 0) + args.mined - 2 * args.batches
        if id_ == ids["storage"]:
            expected["iron"] = expected.get("iron", 0) + args.batches
        # Zero entries may be added when a resource first enters a buffer.
        actual = b["units"][id_]["stock"]
        same(f"final stock {id_}", {k: v for k, v in expected.items() if v}, {k: v for k, v in actual.items() if v})
    expected_produced = dict(a["units"][ids["miner"]]["produced"])
    expected_produced["iron_ore"] = expected_produced.get("iron_ore", 0) + args.mined
    same("all collector production counters", expected_produced, b["units"][ids["miner"]]["produced"])
    rover_a, rover_b = a["units"][ids["rover"]], b["units"][ids["rover"]]
    distance = rover_b["motion"]["odometer"] - rover_a["motion"]["odometer"]
    assert distance > 0, "No physical rover travel"
    same("empty rover cargo", None, b["units"][ids["rover"]].get("cargo"))
    same("finished processor batches", 0, b["units"][ids["processor"]]["batches"])
    expected_completed = dict(a["completed"])
    expected_completed["refine_iron_ore"] = expected_completed.get("refine_iron_ore", 0) + args.batches
    same("all completed batch counters", expected_completed, b["completed"])
    same("physical unload counter", a["hauled"] + 2 * args.mined + args.batches, b["hauled"])
    result = {"passed": True, "checks": len(checks), "oldCutsRetained": len(old_cuts), "oldCutRecordsRetained": old_cut_records,
              "originalNativeVertices": vertices, "deposits": len(a["ore"]["deposits"]),
              "structures": len(sites_a), "newRaw": args.mined, "poweredBatches": args.batches,
              "roverMetres": distance, "chargedWh": rover_b.get("chargedWh", 0) - rover_a.get("chargedWh", 0),
              "sourceSaveSha256": hashlib.sha256(Path(args.before).read_bytes()).hexdigest(),
              "finalSaveSha256": hashlib.sha256(Path(args.after).read_bytes()).hexdigest(),
              "invariants": checks}
    Path(args.out).write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({key: value for key, value in result.items() if key != "invariants"}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("before", "after", "report", "out"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--mined", type=int, required=True)
    parser.add_argument("--batches", type=int, required=True)
    run(parser.parse_args())
