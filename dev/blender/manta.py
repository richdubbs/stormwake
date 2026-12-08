"""
The MANTA: a STORMWAKE boat made entirely in Blender. 8.0 m long, 3.4 m beam; the wingtips fold up into twin fins
in Overdrive.

  blender --background --factory-startup --python-exit-code 1 --python dev/blender/manta.py -- [--blend]

Writes artifacts/blender/manta/manta.obj and manta.rig.json (and manta.blend with --blend).
"""
import math
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bpy  # noqa: E402

import stormwake_blender as sw  # noqa: E402
import manta_body as body  # noqa: E402
import manta_fit as fit  # noqa: E402

OUT = os.path.abspath(os.path.join(HERE, "..", "..", "artifacts", "blender", "manta"))
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def rig_parts():
    p0, p1 = body.hinge_line()
    wings = []
    for name, s in (("wingR", 1), ("wingL", -1)):
        a = (s * p0.x, p0.y, p0.z)
        c = (s * p1.x, p1.y, p1.z)
        # the axis runs aft on the starboard side and forward on the port side, so both tips lift
        d = tuple(a[i] - c[i] for i in range(3)) if s > 0 else tuple(c[i] - a[i] for i in range(3))
        ln = math.sqrt(sum(v * v for v in d))
        # the tips also reach out as they rise, for taller fins
        wings.append(dict(name=name, pivot=a, axis=tuple(v / ln for v in d), angle=body.FOLD, scale=(1.17, 1.0, 1.0),
                          window=(0.1, 1.0), ease="smooth"))
    return wings + fit.intake_parts() + fit.stern_parts() + [fit.tail_part()]


def main():
    sw.clear_scene()
    body.build()
    fit.build()
    os.makedirs(OUT, exist_ok=True)
    parts = rig_parts()
    moving = {p["name"] for p in parts} | {"root"}
    for o in bpy.context.scene.objects:
        m = sw.NAME.match(o.name)
        if not m or m.group(3) not in moving:
            raise RuntimeError(f"object {o.name!r} has a bad name or an unknown rig part")
    sw.export_boat(os.path.join(OUT, "manta.obj"), max_triangles=65000)
    sw.write_rig(
        os.path.join(OUT, "manta.rig.json"), parts, fit.nozzle_anchors(),
        stern=(0.0, -3.55, 0.0),
        chine_l=(-body.H_XC(2.0) - 0.02, 2.0, 0.02),
        chine_r=(body.H_XC(2.0) + 0.02, 2.0, 0.02),
        cockpit=(0.0, 1.9, body.deck_z(0, 1.9) + 0.9),
        led_bar=dict(at=(0.0, -3.452, 0.52), width=0.86, height=0.045),
    )
    if "--blend" in ARGS:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "manta.blend"), compress=True)


main()
