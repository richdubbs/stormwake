/**
 * FROSTMAW FJORD boosters: meltwater currents instead of nozzles and pipes. Along each stretch a faint sheet of lighter water
 * carries broad soft arrowheads downstream ('frostmaw:currentSheet'), and a few wide ribbons of broken foam, drawn out down
 * the flow and tapering away at both ends, ride on it ('frostmaw:current'); both are tessellated and ride the course's waves
 * (see currentMaterial), so the swell never cuts them into slivers. Leaning ice fins with small lamps line both banks, and the
 * open-air 'penstock' of the cascade is marked by lit ice stakes on its banks, with nothing overhead.
 */
import * as THREE from 'three/webgpu';
import type { BoosterDef } from '../../../../core/types';
import { createTrackSample } from '../../../../core/types';
import { swellScale } from '../../../../water/AnalyticalWaves';
import { LFrame } from '../../dynamic/propGeo';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { PAL, PATTERNS, Owned, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { currentMaterial } from '../materials';
import { floeSlab, shard } from '../shapes';
import { KitOut } from './out';
import { lite } from './truss';

/** One station of a strip of surface water: its distance down the current, centre and half width (m), and end fade. */
interface Row { s: number; u: number; half: number; fade: number }

/** Strips of foam and light lying on the water, tessellated finely enough both ways to follow the swell. */
class Strips {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly info: number[] = [];
  private readonly idx: number[] = [];
  private readonly sample = createTrackSample();
  constructor(private readonly ctx: BuildContext) {}
  /** A strip of `cols` panels across, through `rows`, at height `lift` over the still water of `branch`. */
  add(branch: number, rows: readonly Row[], cols: number, lift: number, kind: number): void {
    const base = this.pos.length / 3;
    for (const r of rows) {
      const q = this.ctx.spline.sampleAt(branch, r.s, r.u, this.sample);
      const scale = swellScale(q.waves, q.slope);
      for (let i = 0; i <= cols; i++) {
        const t = i / cols;
        const f = this.ctx.frame(branch, r.s, r.u + (t * 2 - 1) * r.half, lift);
        this.pos.push(f.x, f.y, f.z);
        this.uv.push(r.s, t);
        this.info.push(kind, r.fade, scale);
      }
    }
    for (let j = 0; j + 1 < rows.length; j++) {
      for (let i = 0; i < cols; i++) {
        const a = base + j * (cols + 1) + i; const c = a + cols + 1;
        this.idx.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
  }
  get empty(): boolean { return this.idx.length === 0; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    // (the shader lifts it with the swell: the bounds must allow for that)
    if (g.boundingSphere) g.boundingSphere.radius += 2;
    return g;
  }
}

/** Spacing of the strips' vertices along and across, m (coarser on the lighter presets). */
const grain = (ctx: BuildContext): number => (lite(ctx.quality) ? 3.2 : 2.3);

/** Lanes of the ribbons, as shares of the half width: few and wide, with clear dark water between them. */
const LANES = [-0.56, -0.19, 0.21, 0.57] as const;

function current(ctx: BuildContext, def: BoosterDef, i: number, strips: Strips): void {
  const rnd = ctx.rng(`frost:current:${i}`);
  const step = grain(ctx);
  // a ribbon of broken foam drawn out down the current, drawing a little toward the middle as it runs
  const ribbon = (s0: number, len: number, u0: number, u1: number, width: number, lift: number, wobble: number): void => {
    const n = Math.max(6, Math.ceil(len / step));
    const rows: Row[] = [];
    for (let j = 0; j <= n; j++) {
      const t = j / n;
      const s = s0 + len * t;
      const hw = ctx.frame(def.branch, s, 0, 0).halfWidth;
      const u = (u0 + (u1 - u0) * t) * hw + Math.sin(s * 0.13 + wobble) * 0.95 + Math.sin(s * 0.34 + wobble * 2.3) * 0.34;
      // thin at the tail, fullest past the middle, closing again at the head, ragged in between
      const swell = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.85))), 0.75);
      const half = (width / 2) * Math.max(0.12, swell * (0.84 + 0.22 * Math.sin(s * 0.83 + wobble * 1.7)));
      rows.push({ s, u, half, fade: Math.min(1, t / 0.28, (1 - t) / 0.2) });
    }
    strips.add(def.branch, rows, Math.max(2, Math.round(width / step) + 1), lift, 0);
  };
  LANES.forEach((lane, k) => {
    for (let s = def.s0 + 3 + rnd() * 19; s < def.s1 - 15;) {
      const len = Math.min(def.s1 - 3 - s, 18 + rnd() * 17);
      const u = lane + (rnd() - 0.5) * 0.15;
      ribbon(s, len, u, u * (0.82 + rnd() * 0.14), 2.7 + rnd() * 2.1, 0.13 + (k % 4) * 0.012, k * 7.3 + s);
      s += len + 7 + rnd() * 15;
    }
  });
}

/** Height of the current's sheet over the water, m. */
const SHEET_LIFT = 0.1;

/**
 * The body of the current under its ribbons: a faint sheet of lighter meltwater over the middle of the channel, closing to
 * points at both ends of the stretch, on which broad soft arrowheads slide downstream (the material draws them), so a booster
 * reads as a booster from a long way off while the water stays visible through it.
 */
function sheet(ctx: BuildContext, def: BoosterDef, strips: Strips): void {
  const step = grain(ctx);
  const n = Math.max(6, Math.ceil((def.s1 - def.s0) / step));
  const rows: Row[] = [];
  let widest = 0;
  for (let j = 0; j <= n; j++) {
    const s = def.s0 + ((def.s1 - def.s0) * j) / n;
    const end = Math.max(0, Math.min(1, (s - def.s0) / 16, (def.s1 - s) / 16));
    const half = ctx.frame(def.branch, s, 0, 0).halfWidth * 0.52 * Math.max(0.03, Math.sqrt(end));
    widest = Math.max(widest, half);
    rows.push({ s, u: 0, half, fade: end });
  }
  strips.add(def.branch, rows, Math.max(4, Math.round((widest * 2) / step)), SHEET_LIFT, 2);
}

function banks(ctx: BuildContext, def: BoosterDef, i: number): void {
  const rnd = ctx.rng(`frost:banks:${i}`);
  const stakes = def.kind === 'penstock';
  const step = stakes ? 13 : 17;
  let n = 0;
  for (let s = def.s0 + 6; s < def.s1 - 2; s += step) {
    for (const sd of [-1, 1] as const) {
      const f = ctx.frame(def.branch, s + (sd > 0 ? 0 : step * 0.5), 0, 0);
      const at = ctx.frame(def.branch, f.s, sd * (f.halfWidth - 0.9), 0);
      const out = new KitOut(ctx, at.x, at.z);
      const F = new LFrame(at.x, at.y, at.z, at.yaw);
      const h = stakes ? 2.6 : 2.1 + rnd() * 0.8;
      // a fin of the glacier's own blue ice leaning down the current (clear ice here read as a sheet of broken glass), a lower
      // splinter beside it and a crust of floe where the stream piles against it
      // (no water line on them: the cliffs' soaked foot is as tall as these are, and turned them black)
      shard(out.terrain('yachtWhite', -1000), F.m(0, -0.7, 0, 0.5, 1, 1.35, sd * 0.16, -0.46), 0.85, 0.2, h + 0.8, 7, rnd, 0.24, 4);
      shard(out.terrain('yachtWhite', -1000), F.m(sd * 0.3, -0.7, 1.4, 0.46, 1, 1.1, sd * 0.1, -0.34), 0.6, 0.12, h * 0.55 + 0.7, 6, rnd, 0.26, 3);
      floeSlab(out.ice(at.y), F.m(-sd * 0.1, -0.1, 0.5, 0.7, 1, 1.5, rnd() * 0.4), 0.85, 0.2, 7, rnd);
      const tip = F.point(-sd * 0.25, h * 0.86, -h * 0.34, new THREE.Vector3());
      if (stakes) out.paint('steel').cylAt(tip.x, at.y - 0.6, tip.z, 0.1, 0.07, tip.y - at.y + 0.5, 5, 'none');
      lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.2), lite: lite(ctx.quality) }, tip.x, tip.y + 0.12, tip.z, stakes ? 0.28 : 0.22, at.yaw);
      if (n % 4 === 0) ctx.lights.add({ x: tip.x, y: tip.y + 0.3, z: tip.z, color: PAL.lantern, intensity: 150, distance: 24, pulse: slowPulse(0.1, n * 0.8) });
      n++;
    }
  }
}

export const buildFrostBoosters: SceneryModule = (ctx) => {
  const defs = ctx.layout.boosters;
  if (defs.length === 0) return;
  const owned = new Owned();
  const strips = new Strips(ctx);
  defs.forEach((def, i) => {
    if (def.s1 - def.s0 < 8) return;
    sheet(ctx, def, strips);
    current(ctx, def, i, strips);
    banks(ctx, def, i);
    for (let s = def.s0 + 20; s < def.s1 - 10; s += 46) {
      const f = ctx.frame(def.branch, s, 0, 0);
      ctx.mist.push({ x: f.x, y: f.y, z: f.z, radius: 9, height: 3.5, density: 0.12 });
    }
  });
  if (!strips.empty) {
    const p = PATTERNS.current;
    const mat = owned.own(currentMaterial(ctx.fx.time, p.periodM, p.scrollMps, p.contrast, PATTERNS.currentSheet.contrast));
    const mesh = new THREE.Mesh(strips.build(), mat);
    mesh.name = 'booster-current';
    mesh.renderOrder = 2;
    mesh.userData.nonSolid = true;
    owned.add(ctx.root, mesh);
    owned.own(mesh.geometry);
  }
  const part: DynamicPart = { update() { /* the current runs on the shared clock */ }, dispose() { owned.dispose(); } };
  ctx.addDynamic(part);
};
