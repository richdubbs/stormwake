/**
 * Neon booster dressing (the jet climb): big pointed hoops with forward arrows, one every
 * NEON_PATTERNS.boosterHoops.periodM, plus continuous light rails along both channel edges.
 *
 * Pattern rule: the hoop spacing comes from the registered PatternSpec; the rails are continuous. Hoop spans stay
 * NEON_CLEARANCE_M above every channel; posts and rails stay outside all channels (left out where one is in the way,
 * e.g. at a side-branch mouth). Nothing moves. All static, merged into the kit.
 */
import * as THREE from 'three/webgpu';
import type { BoosterDef } from '../../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { ChannelIndex, NEON, NEON_PATTERNS, NEON_RAINBOW, planArch, type Vec3 } from './neonKit';

const RAIL_STEP = 4;
const RAIL_OFFSET = 1.4;
const RAIL_LIFT = 0.7;
const HOOP_RISE = 7;

/** Spans s of the hoops of one booster. */
export function boosterHoopStations(def: Pick<BoosterDef, 's0' | 's1'>): number[] {
  const period = NEON_PATTERNS.boosterHoops.periodM;
  const out: number[] = [];
  for (let s = def.s0 + 8; s <= def.s1 - 4; s += period) out.push(s);
  return out;
}

function hoop(ctx: BuildContext, index: ChannelIndex, branch: number, s: number, colour: string): void {
  const plan = planArch(ctx, index, branch, s, { margin: 2.6, postRadius: 1, depth: 2 });
  const { lf, frame, xl, xr, deck } = plan;
  const mid = (xl + xr) / 2;
  const half = (xr - xl) / 2;
  const glow = ctx.kit.emissive(colour, 3.4, frame.x, frame.z);
  // pointed arc above the deck
  const n = 20;
  const point = (i: number): Vec3 => {
    const t = (i / n) * 2 - 1;
    return [mid + t * half, deck + HOOP_RISE * (1 - Math.abs(t) ** 1.6), 0];
  };
  for (let i = 0; i < n; i++) lf.strut(glow, point(i), point(i + 1), 0.42);
  const posts: Array<[number, number, boolean]> = [[xl, plan.baseL, plan.postL], [xr, plan.baseR, plan.postR]];
  for (const [x, base, present] of posts) {
    if (!present) continue;
    ctx.kit.surface('carbon', frame.x, frame.z).box(lf.xf(x, (base - 1.5 + deck) / 2, 0, 0.7, deck - base + 1.5, 0.7));
    lf.strut(glow, [x, base + 0.4, 0.42], [x, deck, 0.42], 0.16);
    // a ">" pointing down the course (local -Z) on each post
    const arrow = ctx.kit.emissive(NEON.cyan, 2.4, frame.x, frame.z);
    lf.strut(arrow, [x, base + 8.8, 2.6], [x, base + 7, -0.4], 0.34);
    lf.strut(arrow, [x, base + 5.2, 2.6], [x, base + 7, -0.4], 0.34);
  }
}

function rails(ctx: BuildContext, index: ChannelIndex, def: BoosterDef): void {
  const n = Math.max(1, Math.ceil((def.s1 - def.s0) / RAIL_STEP));
  const a: TrackFrame = ctx.frame(def.branch, def.s0, 0, 0, {} as TrackFrame);
  const prev = new THREE.Vector3();
  const here = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const forward = new THREE.Vector3(1, 0, 0);
  for (const sign of [-1, 1] as const) {
    let have = false;
    for (let i = 0; i <= n; i++) {
      const s = def.s0 + ((def.s1 - def.s0) * i) / n;
      ctx.frame(def.branch, s, 0, 0, a);
      const u = sign * (a.halfWidth + RAIL_OFFSET);
      ctx.frame(def.branch, s, u, RAIL_LIFT, a);
      here.set(a.x, a.y, a.z);
      // inside some channel's water (own edge excluded by the margin): break the rail there
      const clear = !index.intrudes(a.x, a.z, a.y - 0.3, a.y + 0.3, 0.6);
      if (have && clear) {
        dir.subVectors(here, prev);
        const len = dir.length();
        if (len > 0.1) {
          quat.setFromUnitVectors(forward, dir.divideScalar(len));
          m.compose(mid.addVectors(prev, here).multiplyScalar(0.5), quat, scale.set(len + 0.05, 0.22, 0.22));
          ctx.kit.emissive(NEON.teal, 2.8, a.x, a.z).box(m);
        }
      }
      have = clear;
      prev.copy(here);
    }
  }
}

export const buildNeonBoosters: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.boosters;
  if (defs.length === 0) return;
  const index = new ChannelIndex(ctx.spline);
  for (const def of defs) {
    if (def.s1 - def.s0 < 8) continue;
    boosterHoopStations(def).forEach((s, i) => hoop(ctx, index, def.branch, s, NEON_RAINBOW[i % NEON_RAINBOW.length]!));
    rails(ctx, index, def);
  }
  const part: DynamicPart = { update() {}, dispose() {} };
  ctx.addDynamic(part);
};
