"""Import the reference boat into Blender and export it again: the game render must look the same.
blender --background --factory-startup --python dev/blender/roundtrip_check.py -- <reference.obj> <out.obj>"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import stormwake_blender as sw  # noqa: E402

src, out = sys.argv[sys.argv.index("--") + 1:]
sw.clear_scene()
objs = sw.import_reference(os.path.abspath(src), collection_name="roundtrip")
sw.export_boat(os.path.abspath(out), objects=[o for o in objs if o.type == "MESH"])
