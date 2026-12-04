/**
 * The two shared gameplay sets the course only re-tunes: the pickups' gold beacon shafts (the shared 320 m shafts read as laser
 * wires across the aurora; here they are short and soft), and the gauntlet's hazards, which get ice-crusted bodies with a warm
 * rim so they stand out on the black water. Positions, sizes and behaviour are the shared ones.
 */
import * as THREE from 'three/webgpu';
import { buildHazards } from '../../dynamic/hazards';
import { buildPickups } from '../../dynamic/pickups';
import type { FxLibrary } from '../../kit/fx';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { hazardFrostMaterial } from '../materials';

/** The beacon shaft of a gold canister on this course: height (m), intensity. */
export const GOLD_SHAFT = { height: 46, intensity: 1.25 } as const;

export const buildFrostPickups: SceneryModule = (ctx) => {
  const fx = new Proxy(ctx.fx, {
    get(target, prop) {
      if (prop === 'beam') {
        return (o: Parameters<FxLibrary['beam']>[0]) => target.beam({ ...o, height: GOLD_SHAFT.height, intensity: GOLD_SHAFT.intensity, radiusBottom: 0.8, radiusTop: 1.5, flicker: 0.05 });
      }
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  const proxied: BuildContext = { ...ctx, fx };
  buildPickups(proxied);
};

export const buildFrostHazards: SceneryModule = (ctx) => {
  const before = ctx.root.children.length;
  buildHazards(ctx);
  const made: THREE.Material[] = [];
  const looks: Record<string, string> = { 'hazards:mines': '#8c4a2c', 'hazards:drums': '#c0392b', 'hazards:debris': '#8a6846' };
  for (const child of ctx.root.children.slice(before)) {
    const colour = looks[child.name];
    if (!colour) continue;
    const m = hazardFrostMaterial(ctx.fx.time, colour);
    made.push(m);
    (child as THREE.InstancedMesh).material = m;
  }
  if (made.length > 0) {
    const part: DynamicPart = { update() { /* the rim breathes on the shared clock */ }, dispose() { for (const m of made) m.dispose(); } };
    ctx.addDynamic(part);
  }
};
