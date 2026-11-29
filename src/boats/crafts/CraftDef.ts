import type { CraftBuilder } from '../kit/craftBuilder';

/** One craft = one build function that fills the CraftBuilder (hull, parts, rig, anchors, plumes). */
export interface CraftDef {
  build(c: CraftBuilder): void;
}
