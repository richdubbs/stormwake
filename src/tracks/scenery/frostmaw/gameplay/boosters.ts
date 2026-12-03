/**
 * FROSTMAW FJORD boosters: meltwater currents instead of nozzles and pipes. Along each stretch a faint sheet of lighter water
 * carries broad soft arrowheads downstream ('frostmaw:currentSheet'), with thin broken foam streaks drawn out over it and
 * slanting in toward the middle ('frostmaw:current'); leaning ice fins with small lamps line both banks, and the open-air
 * 'penstock' of the cascade is marked by lit ice stakes on its banks, with nothing overhead.
 */
import * as THREE from 'three/webgpu';
import type { BoosterDef } from '../../../../core/types';
import { LFrame } from '../../dynamic/propGeo';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { PAL, PATTERNS, Owned, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { currentMaterial } from '../materials';
import { shard } from '../shapes';
import { KitOut } from './out';
import { lite } from './truss';

class Strips {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly kind: number[] = [];
  private readonly idx: number[] = [];
  /** A ribbon through `pts` (world), half width vector `sides` at each point; `us` = metres along the current per point. */
  add(pts: THREE.Vector3[], sides: THREE.Vector3[], us: number[], kind: number): void {
    const base = this.pos.length / 3;
    pts.forEach((p, i) => {
      const s = sides[i]!;
      this.pos.push(p.x - s.x, p.y - s.y, p.z - s.z, p.x + s.x, p.y + s.y, p.z + s.z);
      this.uv.push(us[i]!, 0, us[i]!, 1);
      this.kind.push(kind, kind);
    });
    for (let i = 0; i + 1 < pts.length; i++) { const a = base + i * 2; this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  get empty(): boolean { return this.idx.length === 0; }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function current(ctx: BuildContext, def: BoosterDef, i: number, strips: Strips): void {
  const rnd = ctx.rng(`frost:current:${i}`);
  const frame = (s: number, u: number, h: number): THREE.Vector3 => {
    const f = ctx.frame(def.branch, s, u, h);
    return new THREE.Vector3(f.x, f.y, f.z);
  };
  const across = (s: number, w: number): THREE.Vector3 => {
    const f = ctx.frame(def.branch, s, 0, 0);
    return new THREE.Vector3(f.rx * w, 0, f.rz * w);
  };
  // thin broken streaks of foam drawn out down the current, each drawing a little toward the middle as it runs
  const streak = (s0: number, len: number, u0: number, u1: number, w: number, h: number, kind: number, wobble: number): void => {
    const pts: THREE.Vector3[] = []; const sides: THREE.Vector3[] = []; const us: number[] = [];
    for (let j = 0; j <= 9; j++) {
      const t = j / 9;
      const sj = s0 + len * t;
      const hw = ctx.frame(def.branch, sj, 0, 0).halfWidth;
      pts.push(frame(sj, (u0 + (u1 - u0) * t) * hw + Math.sin(sj * 0.47 + wobble) * 0.55 + Math.sin(sj * 1.13 + wobble * 2.3) * 0.22, h));
      // thin at the tail, fullest two thirds of the way down, closing again at the head, ragged in between
      sides.push(across(sj, (w / 2) * Math.max(0.05, Math.sin(Math.PI * Math.pow(t, 1.5)) * (0.78 + 0.34 * Math.sin(sj * 1.9 + wobble)))));
      us.push(sj);
    }
    strips.add(pts, sides, us, kind);
  };
  const lanes = [-0.72, -0.55, -0.37, -0.21, -0.07, 0.1, 0.26, 0.41, 0.58, 0.75];
  lanes.forEach((lane, k) => {
    for (let s = def.s0 + rnd() * 13; s < def.s1 - 9; s += 13 + rnd() * 16) {
      const len = Math.min(def.s1 - s, 7 + rnd() * 12);
      const u = lane + (rnd() - 0.5) * 0.09;
      streak(s, len, u, u * (0.84 + rnd() * 0.1), 0.55 + rnd() * rnd() * 1.15, 0.12 + (k % 4) * 0.011, 0, k + s);
    }
  });
  // the pull of the current: slim lines slanting in from each side in turn, never meeting in a solid arrow head
  const p = PATTERNS.current;
  for (let s = def.s0 + 10, k = 0; s < def.s1 - 12; s += p.periodM / 2, k++) {
    const sd = k % 2 === 0 ? -1 : 1;
    const from = sd * (0.56 + rnd() * 0.18);
    streak(s + rnd() * 3, 9 + rnd() * 4, from, sd * (0.1 + rnd() * 0.12), 0.8 + rnd() * 0.45, 0.17, 1, k * 1.7);
  }
}

/** Height of the current's sheet over the still water, m: enough that the small swell rarely stands through it. */
const SHEET_LIFT = 0.24;

/**
 * The body of the current under its streaks: a faint sheet of lighter meltwater over the middle of the channel, closing to
 * points at both ends of the stretch, on which broad soft arrowheads slide downstream (the material draws them), so a booster
 * reads as a booster from a long way off while the water stays visible through it.
 */
function sheet(ctx: BuildContext, def: BoosterDef, strips: Strips): void {
  const n = Math.max(6, Math.ceil((def.s1 - def.s0) / 4));
  const pts: THREE.Vector3[] = []; const sides: THREE.Vector3[] = []; const us: number[] = [];
  for (let j = 0; j <= n; j++) {
    const s = def.s0 + ((def.s1 - def.s0) * j) / n;
    const f = ctx.frame(def.branch, s, 0, SHEET_LIFT);
    const end = Math.min(1, (s - def.s0) / 16, (def.s1 - s) / 16);
    const half = f.halfWidth * 0.52 * Math.max(0.03, Math.sqrt(Math.max(0, end)));
    const at = ctx.frame(def.branch, s, half, SHEET_LIFT); // (the corner's bank lifts one edge over the other)
    pts.push(new THREE.Vector3(f.x, f.y, f.z));
    sides.push(new THREE.Vector3(at.x - f.x, at.y - f.y, at.z - f.z));
    us.push(s);
  }
  strips.add(pts, sides, us, 2);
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
      // a fin of ice leaning down the current
      shard(out.ice(at.y), F.m(0, -0.7, 0, 0.42, 1, 1.35, sd * 0.16, -0.46), 0.85, 0.24, h + 0.8, 5, rnd, 0.2);
      shard(out.ice(at.y), F.m(sd * 0.3, -0.7, 1.4, 0.4, 1, 1.1, sd * 0.1, -0.34), 0.62, 0.2, h * 0.55 + 0.7, 5, rnd, 0.22);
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
  const strips = new Strips();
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
