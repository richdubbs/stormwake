"""
Helpers for modelling STORMWAKE boats in Blender. Run headless, always with --factory-startup:

    blender --background --factory-startup --python your_model.py -- <args>

In your script:  sys.path.insert(0, <this folder>); import stormwake_blender as sw

Blender frame used here: bow toward +Y, starboard +X, up +Z, waterline z = 0, metres. (The game frame is bow -Z,
+X starboard, +Y up; import_reference and export_boat convert, so a game point (x, y, z) is Blender (x, -z, y).)

Every exported object is named  <group>__<CODE>__<part>[__<idle>_<peak>]  (see src/boats/crafts/meshCraft.ts).
"""
import json
import math
import re

import bpy

NAME = re.compile(r"^(paint|trim|glass|emissive)__([A-Z_]+)__([A-Za-z0-9]+)(__\d*\.?\d+_\d*\.?\d+)?(\.\d{3})?$")
CODES = {
    "paint": ["LIVERY", "PRIMARY", "SECONDARY", "ACCENT", "GLOW", "HELMET"],
    "trim": ["CARBON", "TITANIUM", "CHROME", "MATTE", "GOLD", "SUIT", "HELMET", "HAZARD", "GUNMETAL", "VISOR", "WARM_STEEL"],
    "glass": ["NONE"],
    "emissive": ["RAMP", "DASH", "HOT", "STEADY"],
}


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def game_to_blender(p):
    """A game-frame point (x, y, z) in Blender coordinates."""
    return (p[0], -p[2], p[1])


def load_rig(path):
    """The rig JSON written by dev/boats-export.mjs (points are in the GAME frame)."""
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def blender_to_game(p):
    """A Blender point or direction (x, y, z) in game coordinates."""
    return [round(p[0], 5), round(p[2], 5), round(-p[1], 5)]


def write_rig(path, parts, nozzles, stern, chine_l, chine_r, cockpit, led_bar=None):
    """
    Rig JSON for a boat made entirely in Blender (see MeshRig in src/boats/crafts/meshCraft.ts).
    Give EVERY point and axis in BLENDER coordinates; they are converted here.
      parts    [{name, parent?, pivot, axis?, angle? (radians), slide?, scale? (x,y,z), window? (t0,t1), ease?}]
               parents first; ease is smooth | out | in | linear; at most 10 moving parts, 15 parts in all
      nozzles  [{pos, part?, radius, length}]: where each exhaust flame starts (flames run aft)
      led_bar  {at, width, height?}: the 12-segment boost light bar, on the transom face
      stern    wake point on the centreline at the stern; chine_l / chine_r: spray points at the waterline edges
               about a quarter back from the bow; cockpit: bow camera, about 0.9 m above the foredeck
    """
    out_parts = []
    for p in parts:
        q = dict(p)
        for key in ("pivot", "axis", "slide"):
            if key in q:
                q[key] = blender_to_game(q[key])
        if "scale" in q:
            q["scale"] = [q["scale"][0], q["scale"][2], q["scale"][1]]
        out_parts.append(q)
    rig = {
        "parts": out_parts,
        "nozzles": [dict(n, pos=blender_to_game(n["pos"])) for n in nozzles],
        "stern": blender_to_game(stern),
        "chineL": blender_to_game(chine_l),
        "chineR": blender_to_game(chine_r),
        "cockpit": blender_to_game(cockpit),
    }
    if led_bar:
        rig["ledBar"] = dict(led_bar, at=blender_to_game(led_bar["at"]))
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rig, f, indent=1)
    print("RIG", len(out_parts), "parts,", len(nozzles), "nozzles")
    return rig


def import_reference(obj_path, collection_name="reference"):
    """Import the current boat (as the game builds it) into its own collection, for size and placement."""
    before = set(bpy.data.objects)
    bpy.ops.wm.obj_import(filepath=obj_path, forward_axis="NEGATIVE_Z", up_axis="Y")
    new = [o for o in bpy.data.objects if o not in before]
    col = bpy.data.collections.new(collection_name)
    bpy.context.scene.collection.children.link(col)
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)
    return new


def _triangles(obj, depsgraph):
    ev = obj.evaluated_get(depsgraph)
    mesh = ev.to_mesh()
    n = sum(len(p.vertices) - 2 for p in mesh.polygons)
    ev.to_mesh_clear()
    return n


def export_boat(obj_path, objects=None, max_triangles=70000):
    """
    Export the boat for the game. `objects`: the mesh objects to export (default: every mesh whose name matches the
    naming rule and is not in a collection called "reference"). Modifiers are applied and faces triangulated.
    Returns a report dict; raises on a bad name or too many triangles.
    """
    if objects is None:
        objects = [o for o in bpy.context.scene.objects if o.type == "MESH" and NAME.match(o.name)
                   and not any(c.name.startswith("reference") for c in o.users_collection)]
    if not objects:
        raise RuntimeError("nothing to export: no mesh object is named <group>__<CODE>__<part>")
    for o in objects:
        m = NAME.match(o.name)
        if not m or m.group(2) not in CODES[m.group(1)]:
            raise RuntimeError(f"bad object name for the game: {o.name}")
    depsgraph = bpy.context.evaluated_depsgraph_get()
    per_object = {o.name: _triangles(o, depsgraph) for o in objects}
    total = sum(per_object.values())
    if total > max_triangles:
        worst = sorted(per_object.items(), key=lambda kv: -kv[1])[:6]
        raise RuntimeError(f"{total} triangles, limit {max_triangles}; largest: {worst}")
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.wm.obj_export(
        filepath=obj_path, export_selected_objects=True, forward_axis="NEGATIVE_Z", up_axis="Y",
        apply_modifiers=True, export_uv=False, export_normals=True, export_materials=False,
        export_triangulated_mesh=True,
    )
    lo = [math.inf] * 3
    hi = [-math.inf] * 3
    for o in objects:
        ev = o.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        for v in mesh.vertices:
            w = o.matrix_world @ v.co
            for i in range(3):
                lo[i] = min(lo[i], w[i])
                hi[i] = max(hi[i], w[i])
        ev.to_mesh_clear()
    report = {"objects": len(objects), "triangles": total,
              "beam": hi[0] - lo[0], "length": hi[1] - lo[1], "bottom": lo[2], "top": hi[2]}
    print("EXPORT", json.dumps(report))
    return report
