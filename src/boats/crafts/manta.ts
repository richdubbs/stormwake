/**
 * 10 MANTA: a wide, flowing manta-ray lifting body whose wingtips fold up into twin fins in Overdrive. The whole boat
 * (shape, rig, nozzles and anchors) is made in Blender and packed by dev/boats-bake.mjs into ../models/manta.ts:
 *
 *   node dev/boats-bake.mjs artifacts/blender/manta/manta.obj artifacts/blender/manta/manta.rig.json src/boats/models/manta.ts
 */
import { MESH } from '../models/manta';
import { unbake } from './bakedMesh';
import type { CraftDef } from './CraftDef';
import { rigCraft } from './meshCraft';

export const mantaCraft: CraftDef = rigCraft(MESH.rig, unbake(MESH));
