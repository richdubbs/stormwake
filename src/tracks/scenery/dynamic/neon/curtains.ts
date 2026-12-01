/**
 * Neon curtain = the sky-whale's jaws: a wireframe portal over a layout.curtains entry. NO water sheet, no foam, no
 * mist and no waterfall ambience (the app should also skip the lens drench on this course).
 *
 * The upper jaw (a front arc, teeth, and a skull arc JAW_DEPTH_M behind it joined by long lines) stays
 * NEON_CLEARANCE_M above every channel. A lower jaw and an eye are added on a side only where a clear spot exists
 * outside all channels (the mouth opens off a wide lagoon, where a post would otherwise stand in open water).
 * All static, merged into the kit.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { ChannelIndex, NEON, acquireNeonMaterial, planArch, type ArchPlan, type Vec3 } from './neonKit';

/** The skull arc sits this far down the branch: one long structure, not a run of closely spaced ribs. */
export const JAW_DEPTH_M = 52;
const SEGMENTS = 22;
const CROWN_RISE = 10;
const LIP = 3.2; // how far the arc ends sit above the deck, room for teeth

/** Points of an upper-jaw arc in the plan's local frame: from the left corner over the crown to the right. */
function arc(plan: ArchPlan, rise: number): Vec3[] {
  const mid = (plan.xl + plan.xr) / 2;
  const half = (plan.xr - plan.xl) / 2;
  const out: Vec3[] = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    const a = Math.PI * (1 - i / SEGMENTS);
    out.push([mid + Math.cos(a) * half, plan.deck + LIP + Math.sin(a) * rise, 0]);
  }
  return out;
}

export const buildNeonCurtains: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.curtains;
  if (defs.length === 0) return;
  const crystal = acquireNeonMaterial(ctx, 'crystal');
  const index = new ChannelIndex(ctx.spline);

  for (const def of defs) {
    const opts = { margin: 3, postRadius: 1.4, depth: 4, minHalfSpan: Math.abs(def.u) + def.width / 2 + 1 };
    const front = planArch(ctx, index, def.branch, def.s, opts);
    const rearS = Math.min(def.s + JAW_DEPTH_M, ctx.spline.length(def.branch));
    const rear = planArch(ctx, index, def.branch, rearS, opts);
    const { frame, lf } = front;
    const wire = (colour: string, intensity: number) => ctx.kit.emissive(colour, intensity, frame.x, frame.z);
    const bone = ctx.kit.custom(crystal.material, frame.x, frame.z);

    const jaw = arc(front, CROWN_RISE);
    const skull = arc(rear, CROWN_RISE * 0.7);
    const brow = jaw.map((p, i): Vec3 => [p[0], p[1] + 1.4 + Math.sin((Math.PI * i) / SEGMENTS) * 3.5, p[2]]);
    for (let i = 0; i < SEGMENTS; i++) {
      lf.strut(wire(NEON.cyan, 3.6), jaw[i]!, jaw[i + 1]!, 0.65);
      lf.strut(wire(NEON.magenta, 3.3), brow[i]!, brow[i + 1]!, 0.38);
      rear.lf.strut(ctx.kit.emissive(NEON.violet, 1.8, rear.frame.x, rear.frame.z), skull[i]!, skull[i + 1]!, 0.35);
      if (i % 3 === 0) lf.strut(wire(NEON.violet, 2.2), jaw[i]!, brow[i + 1]!, 0.18);
    }
    // long lines from the jaw back to the skull (continuous along travel)
    const b = new THREE.Vector3();
    const inverse = lf.base.clone().invert();
    for (let i = 0; i <= SEGMENTS; i += SEGMENTS / 11) {
      const r = skull[i]!;
      rear.lf.world(r[0], r[1], r[2], b).applyMatrix4(inverse); // the skull point in the front arc's space
      lf.strut(wire(NEON.teal, 1.7), jaw[i]!, [b.x, b.y, b.z], 0.2);
    }
    // baleen teeth: short, with tips above the deck
    for (let i = 1; i < SEGMENTS; i += 2) {
      const p = jaw[i]!;
      const len = Math.min(2.8, p[1] - front.deck - 0.5);
      if (len < 0.6) continue;
      bone.cyl(lf.xf(p[0], p[1] - 0.25, 0, 1, 1, 1, 0, Math.PI, 0), 0.5, 0.03, len, 5, 'bottom');
    }

    // lower jaw and eye on each side that has a clear spot
    const sides: Array<[number, number, number, boolean]> = [
      [-1, front.xl, front.baseL, front.postL],
      [1, front.xr, front.baseR, front.postR],
    ];
    for (const [sign, x, base, clear] of sides) {
      if (!clear) continue;
      bone.cyl(lf.xf(x + sign * 0.8, base - 1.8, 0), 2.1, 2.1, 2.4, 6, 'both');
      const top = front.deck + LIP;
      const point = (t: number, lean: number, z: number): Vec3 => [
        x + sign * (Math.sin(Math.PI * t) * lean + (1 - t) * 0.8), base + 0.5 + (top - base - 0.5) * t, z,
      ];
      for (let i = 0; i < 10; i++) {
        lf.strut(wire(NEON.cyan, 2.4), point(i / 10, 4.5, 0), point((i + 1) / 10, 4.5, 0), 0.6);
        lf.strut(wire(NEON.magenta, 2), point(i / 10, 7.5, -3), point((i + 1) / 10, 7.5, -3), 0.3);
      }
      const ex = x + sign * 5.5;
      const ey = base + 13;
      wire(NEON.gold, 2.2).torus(lf.xf(ex, ey, 0, 1, 1, 1, 0, Math.PI / 2, 0), 1.7, 0.22, 24, 6);
      wire(NEON.cyan, 2.4).sphere(lf.xf(ex, ey, 0, 0.7, 0.7, 0.7), 10, 7);
      lf.strut(wire(NEON.violet, 1.8), point(0.5, 4.5, 0), [ex, ey, 0], 0.2);
    }
  }

  const part: DynamicPart = {
    update() {},
    dispose() {
      crystal.release();
    },
  };
  ctx.addDynamic(part);
};
