/**
 * Neon obstacles. Each fills the physics cylinder (radius, height): the base reaches the full radius, the shaft's flat
 * faces stay at 75% of it or more, nothing reaches past it, and the top is at `height`.
 *
 *  pylon   lotus-arch leg: flared foot, faceted shaft, pointed bud
 *  column  glass column with a flat capital
 *  other   crystal rock cluster ('rock' and every kind this course does not use)
 *
 * Static obstacles are merged into the kit (one shared crystal material + the emissive palette); an obstacle with a
 * `catastrophe` is a Group shown at phase 2.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { ObstacleDef } from '../../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { GroupSink, KitSink, LFrame, Owned, TAU, type Sink } from '../propGeo';
import { NEON, acquireNeonMaterial } from './neonKit';

interface O {
  def: ObstacleDef;
  sink: Sink;
  F: LFrame;
  crystal: THREE.Material;
  rnd: () => number;
  /** Extra depth below the surface so nothing floats. */
  depth: number;
  detail: number;
}

/** Vertical light lines along the corners of an n-sided shaft (continuous: nothing repeats along travel). */
function edgeLines(
  o: O, n: number, r0: number, y0: number, r1: number, y1: number, colours: readonly string[], turn = 0,
): void {
  const t = 0.1;
  for (let k = 0; k < n; k += 2) {
    // GeoBuilder.cyl puts its vertices at angle i / seg * TAU in the XZ plane
    const a = (k / n) * TAU - turn; // a cylinder yawed by `turn` has its corners here
    const g = o.sink.emissive(colours[(k / 2) % colours.length]!, 3.3);
    const len = Math.hypot(y1 - y0, r1 - r0);
    const pitch = Math.atan2(r1 - r0, y1 - y0);
    const rm = (r0 + r1) / 2 - t * 0.5;
    g.box(o.F.m(Math.cos(a) * rm, (y0 + y1) / 2, Math.sin(a) * rm, t, len, t, Math.PI / 2 - a, pitch, 0));
  }
}

function collar(o: O, colour: string, y: number, r: number): void {
  o.sink.emissive(colour, 3.2).torus(o.F.m(0, y, 0), r - 0.09, 0.09, Math.max(12, Math.round(22 * o.detail)), 5);
}

function pylon(o: O): void {
  const { F, sink } = o;
  const R = o.def.radius;
  const H = o.def.height;
  const body = sink.custom(o.crystal, true);
  const budBase = Math.max(2.6, H - 3.4);
  const shoulder = Math.max(budBase + 0.2, H - 1.7);
  body.cyl(F.m(0, -o.depth, 0), R, R, o.depth + 0.5, 8, 'bottom');
  body.cyl(F.m(0, 0.5, 0), R, R * 0.9, 1.6, 8, 'none');
  body.cyl(F.m(0, 2.1, 0), R * 0.9, R * 0.86, budBase - 2.1, 8, 'none');
  body.cyl(F.m(0, budBase, 0), R * 0.86, R * 0.99, shoulder - budBase, 8, 'none');
  body.cyl(F.m(0, shoulder, 0), R * 0.99, R * 0.05, H - shoulder, 8, 'top');
  edgeLines(o, 8, R * 0.9, 2.1, R * 0.86, budBase, [NEON.magenta, NEON.violet]);
  collar(o, NEON.cyan, 0.55, R);
  collar(o, NEON.magenta, budBase, R * 0.92);
}

function column(o: O): void {
  const { F, sink } = o;
  const R = o.def.radius;
  const H = o.def.height;
  const body = sink.custom(o.crystal, true);
  const cap = Math.min(0.7, H * 0.18);
  const foot = Math.min(0.5, H * 0.15);
  body.cyl(F.m(0, -o.depth, 0), R, R, o.depth + foot, 8, 'both');
  body.cyl(F.m(0, foot, 0), R * 0.86, R * 0.84, H - cap - foot, 8, 'none');
  body.cyl(F.m(0, H - cap, 0), R, R * 0.94, cap, 8, 'both');
  edgeLines(o, 8, R * 0.87, foot, R * 0.85, H - cap, [NEON.cyan, NEON.teal]);
  collar(o, NEON.teal, H - cap, R);
  collar(o, NEON.violet, foot, R);
}

function crystalRock(o: O): void {
  const { F, sink, rnd } = o;
  const R = o.def.radius;
  const H = o.def.height;
  const body = sink.custom(o.crystal, true);
  const turn = rnd() * TAU;
  // central prism: six sides, flats at 0.95 R * cos(30 deg) = 0.82 R
  body.cyl(F.m(0, -o.depth, 0, 1, 1, 1, turn), R, R * 0.95, o.depth + H * 0.2, 6, 'bottom');
  body.cyl(F.m(0, H * 0.2, 0, 1, 1, 1, turn), R * 0.95, R * 0.88, H * 0.52, 6, 'both');
  body.cyl(F.m(0, H * 0.72, 0, 1, 1, 1, turn), R * 0.88, 0.02, H * 0.28, 6, 'none');
  for (let k = 0; k < 6; k++) {
    const a = turn + (k / 6) * TAU + rnd() * 0.4;
    const r = R * (0.17 + rnd() * 0.07);
    const d = R * 0.64;
    const h = H * (0.28 + rnd() * 0.3);
    const lean = 0.06 + rnd() * 0.05;
    const m = F.m(Math.cos(a) * d, -0.3, Math.sin(a) * d, 1, 1, 1, -a, 0, -Math.min(lean, (R * 0.1) / (h + r)));
    body.cyl(m, r, r * 0.8, h * 0.75, 5, 'none');
    body.cyl(
      F.m(Math.cos(a) * (d + Math.sin(lean) * h * 0.3), -0.3 + h * 0.75, Math.sin(a) * (d + Math.sin(lean) * h * 0.3)),
      r * 0.8, 0.02, h * 0.25, 5, 'none',
    );
  }
  edgeLines(o, 6, R * 0.95, H * 0.2, R * 0.88, H * 0.72, [NEON.violet, NEON.cyan, NEON.magenta], turn);
  collar(o, NEON.cyan, 0.2, R);
}

interface Hidden { group: THREE.Group; catastrophe: string }

export const buildNeonObstacles: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.obstacles;
  if (defs.length === 0) return;
  const owned = new Owned();
  const crystal = acquireNeonMaterial(ctx, 'crystal');
  const hidden: Hidden[] = [];

  defs.forEach((def, i) => {
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    const sink: Sink = def.catastrophe
      ? owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow))
      : new KitSink(ctx.kit, fr.x, fr.z);
    const o: O = {
      def, sink, crystal: crystal.material, rnd: ctx.rng(`obstacle:${i}`), F: new LFrame(fr.x, fr.y, fr.z, 0),
      depth: 3 + Math.max(0, def.h ?? 0), detail: ctx.q.detail,
    };
    if (def.kind === 'pylon') pylon(o);
    else if (def.kind === 'column') column(o);
    else crystalRock(o);
    if (def.catastrophe) {
      const group = (sink as GroupSink).flush(`obstacle:${i}:${def.kind}`);
      group.visible = false;
      ctx.root.add(group);
      owned.object(group);
      hidden.push({ group, catastrophe: def.catastrophe });
    }
  });

  const part: DynamicPart = {
    update(_dt, _time, _camera, world: WorldState | null) {
      for (let k = 0; k < hidden.length; k++) {
        const h = hidden[k]!;
        let visible = false;
        if (world) {
          for (let c = 0; c < world.catastrophes.length; c++) {
            const run: CatastropheRuntime = world.catastrophes[c]!;
            if (run.id === h.catastrophe) { visible = run.phase === 2; break; }
          }
        }
        if (h.group.visible !== visible) h.group.visible = visible;
      }
    },
    dispose() {
      owned.dispose();
      crystal.release();
    },
  };
  ctx.addDynamic(part);
};
