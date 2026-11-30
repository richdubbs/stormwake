/**
 * INSIDE THE LIFT (vortex conduit shell, s 3874 -> 4600): structural and technical dressing hung on the terrain shell
 * (ctx.terrain.tunnels[].outline) and interleaved with the booster module's neon ring ribs (read from layout.boosters,
 * same spacing formula: rings at s0 + 3 + k * pitch; this module works at the mid points, pitch / 2 away).
 *
 *   helical ribs       steel half-hoops whose open side wanders left and right from rib to rib (a coiled spiral)
 *   crown tube lights  cyan tubes between the ribs, low side tubes alternating
 *   floor numerals     "+0 ... +72" plates on the lower walls every 6 m of climb
 *   chevrons           pulse-strip arrowheads chasing forward along both walls (one ribbon mesh)
 *   turbine windows    port windows with bezels; the pane shader shows a spinning turbine hall behind the glass
 *   technical runs     cable trays, pipe runs with clamps, manifold boxes with pressure gauges
 *   vapour             faint mist volumes along the lower walls (ctx.mist) and a few fx.mist columns
 *   sky-slot           a storm-glow skylight in the crown near the top with a light shaft and a lightning-flicker light
 * Nothing here intrudes into the lane: every element hugs the shell within 0.8 m (the chevrons / ribs / tubes) or sits
 * on the lower walls beyond the half width.
 */
import * as THREE from 'three/webgpu';
import { float, hash, floor, mix, pow, saturate, vec3 } from 'three/tsl';
import type { MaterialKind } from '../../../core/contracts';
import type { BuildContext } from '../kit/types';
import { RibbonBatch, strut } from '../dynamic/propGeo';
import { timeNode } from '../dynamic/gameplayKit';
import type { OutflowReg } from './outflowReg';
import { GLOW, HALF_PI, Section, blockText, dens, wallPose, type GlowKey } from './outflowKit';
import { PANE_ASPECT } from './outflowFx';

const IDENTITY = new THREE.Matrix4();

export function buildLift(ctx: BuildContext, reg: OutflowReg): void {
  const shell = ctx.terrain.tunnels.find((t) => t.def.kind === 'vortex' && t.def.branch === 0);
  if (!shell) return;
  const rnd = ctx.rng('outflow:lift');
  const sec = new Section(ctx, shell);
  const boost = ctx.layout.boosters.find((b) => b.kind === 'vortex');
  const s0 = boost ? boost.s0 : shell.def.s0 + 40;
  const s1 = boost ? boost.s1 : shell.def.s1 - 20;
  // same pitch rule as dynamic/boosters.ts (ring ribs): step 12 m thinned on lower presets
  const thin = 1 / Math.sqrt(Math.max(0.35, ctx.q.density));
  const margin = 3;
  const len = s1 - s0 - margin * 2;
  const n = Math.max(1, Math.floor((len) / (12 * thin)));
  const pitch = len / n;
  const ringS = (k: number): number => s0 + margin + k * pitch;

  const K = (kind: MaterialKind, cast = true) => ctx.kit.surface(kind, sec.x, sec.z, cast);
  const E = (key: GlowKey) => ctx.kit.emissive(GLOW[key][0], GLOW[key][1], sec.x, sec.z);
  const p = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const q = new THREE.Vector3();
  const chev = new RibbonBatch();
  const pulse = ctx.fx.pulseStrip('#00F0FF', 2.0, 2.6);
  const pulseAmber = ctx.fx.pulseStrip('#ff9b26', 1.6, 2.4);
  const chevAmber = new RibbonBatch();

  // altitude markers: s where the centre line first reaches each multiple of 6 m
  const markerAt = new Map<number, number>();
  for (let m = 0; m <= 12; m++) {
    const target = m * 6;
    let best = Infinity;
    let bk = 0;
    for (let k = 0; k < n; k++) {
      const cs = ringS(k) + pitch * 0.25;
      const d = Math.abs(ctx.frame(0, cs, 0, 0).cy - target);
      if (d < best) { best = d; bk = k; }
    }
    markerAt.set(bk, m * 6);
  }

  const skip = Math.max(1, Math.round(1 / ctx.q.density));
  const ribCount = n;
  for (let k = 0; k < ribCount; k++) {
    const sr = ringS(k);
    const sm = sr + pitch * 0.5;
    // ───── helical rib at the mid point ─────
    sec.fill(sm);
    const wander = 0.5 + 0.5 * Math.sin(k * 0.42);
    const f0 = 0.13 + 0.2 * wander;
    const f1 = f0 + 0.54;
    const ribM = ctx.q.quality === 'low' ? 8 : 12;
    // irregular rhythm: some ribs are missing or lose their crest light so the climb does not repeat at constant spacing
    const hk = ((k * 0.618034 + 0.31) % 1);
    if (hk > 0.14) {
      sec.band(K(k % 2 ? 'rustSteel' : 'paintedSteel'), f0, f1, 0.9, 0.04, 0.36, ribM);
      if (hk < 0.78) sec.band(E('cyanSoft'), f0 + 0.02, f1 - 0.02, 0.1, 0.42, 0, ribM);
    }

    // ───── crown tube light between ring and rib (a low side tube on alternate steps) ─────
    for (const [ds, f, len2] of [[0.22, 0.5, 3.8], [0.8, k % 4 === 1 ? 0.2 : 0.8, 3.0]] as const) {
      if (ds > 0.5 && (k % 2 || k % skip)) continue;
      sec.fill(sr + pitch * ds);
      sec.at(f, p, nn);
      p.addScaledVector(nn, 0.28);
      strut(E('cyan'), IDENTITY, p.x - sec.tx * len2 * 0.5, p.y - sec.ty * len2 * 0.5, p.z - sec.tz * len2 * 0.5, p.x + sec.tx * len2 * 0.5, p.y + sec.ty * len2 * 0.5, p.z + sec.tz * len2 * 0.5, 0.2);
    }

    // ───── technical runs on the lower walls (every step) ─────
    sec.fill(sr + pitch * 0.5);
    for (const side of k % skip ? [] : ([-1, 1] as const)) {
      const fa = sec.fracAtHeight(side, 1.9);
      const fb = sec.fracAtHeight(side, 3.1);
      if (fa < 0 || fb < 0) continue;
      // cable tray: flat rubber bundle with a ridge; pipe: steel ridge a little higher
      sec.band(K('rubber', false), fa - 0.005, fa + 0.005, pitch - 1.4, 0.06, 0.34, 2);
      sec.band(K(side < 0 ? 'rustSteel' : 'paintedSteel', false), fb - 0.004, fb + 0.004, pitch - 1.0, 0.06, 0.3, 2);
      // a clamp plate every other step
      if (k % 2 === 0) {
        const wp = wallPose(ctx, sec, (fa + fb) / 2, 0, 0.2, side > 0);
        wp.box(K('titanium', false), 0, 0, 0, 0.32, (fb - fa) * sec.total + 1.0, 0.22);
      }
    }

    // ───── pressure gauges and manifolds (every 4th step, alternating sides) ─────
    if (k % (4 * skip) === 1 % (4 * skip)) {
      const side: -1 | 1 = k % 8 === 1 ? -1 : 1;
      const fh = sec.fracAtHeight(side, 4.8);
      if (fh >= 0) {
        const wp = wallPose(ctx, sec, fh, pitch * 0.18, 0, side > 0);
        wp.box(K('paintedSteel'), 0, 0, 0.3, 1.6, 2.6, 0.6);
        for (const gx of [-0.4, 0.4]) {
          wp.cyl(K('titanium', false), gx, 0.5, 0.6, 0.46, 0.46, 0.16, 12, 'both', 0, HALF_PI, 0);
          wp.cyl(E('cyanSoft'), gx, 0.5, 0.7, 0.34, 0.34, 0.06, 12, 'both', 0, HALF_PI, 0);
        }
        wp.pipe(K('paintedSteel', false), [0, -1.2, 0.3], [0, 1.4, 0.3], 0.18, 0.18, 8);
        wp.cyl(K('hazard', false), 0, -0.7, 0.62, 0.24, 0.24, 0.1, 10, 'both', 0, HALF_PI, 0);
      }
    }

    // ───── altitude numeral plates ─────
    const mk = markerAt.get(k);
    if (mk !== undefined) {
      // alternate walls: +0 left, +6 right, +12 left ...
      for (const side of [mk / 6 % 2 ? 1 : -1] as const) {
        sec.fill(sr + pitch * 0.5);
        const fh = sec.fracAtHeight(side, 5.4);
        if (fh < 0) continue;
        const wp = wallPose(ctx, sec, fh, 0, 0.06, side > 0);
        const text = mk === 0 ? '+0' : `+${mk}`;
        const cell = 0.36;
        const w = text.length * 6 * cell + 1.1;
        wp.box(K('darkConcrete'), 0, 0, 0.08, w, 3.5, 0.2);
        wp.box(E('cyanSoft'), 0, 1.78, 0.2, w + 0.2, 0.12, 0.12);
        wp.box(E('cyanSoft'), 0, -1.78, 0.2, w + 0.2, 0.12, 0.12);
        blockText(wp, E('cyan'), text, 0, 0, 0.22, cell, 0.12);
      }
    }

    // ───── chasing chevrons (pulse strips), alternating sides ─────
    if (k % skip === 0) {
      sec.fill(sr + pitch * 0.5);
      const side: -1 | 1 = Math.floor(k / skip) % 2 ? 1 : -1;
      const fc = sec.fracAtHeight(side, 8.6);
      if (fc >= 0) {
        for (let c = 0; c < 2; c++) {
          const off = (c - 0.5) * 2.2;
          const wp = wallPose(ctx, sec, fc, off, 0.14, side > 0);
          // arrowhead pointing forward along the track: tip at +X for the left wall, -X for the right (wallPose flips)
          const pts = new Float32Array(9);
          const sides = new Float32Array(9);
          const fwd = side > 0 ? -1 : 1;
          const tip: [number, number] = [1.5 * fwd, 0];
          const tails: Array<[number, number]> = [[-1.5 * fwd, 2.1], [-1.5 * fwd, -2.1]];
          const path: Array<[number, number]> = [tails[0]!, tip, tails[1]!];
          for (let i = 0; i < 3; i++) {
            wp.pt(path[i]![0], path[i]![1], 0, q);
            pts[i * 3] = q.x; pts[i * 3 + 1] = q.y; pts[i * 3 + 2] = q.z;
          }
          for (let i = 0; i < 3; i++) {
            const a = Math.max(0, i - 1); const b = Math.min(2, i + 1);
            const dx = pts[b * 3]! - pts[a * 3]!; const dy = pts[b * 3 + 1]! - pts[a * 3 + 1]!; const dz = pts[b * 3 + 2]! - pts[a * 3 + 2]!;
            nn.set(0, 0, 1).transformDirection(wp.base);
            const sv = new THREE.Vector3(dx, dy, dz).cross(nn).normalize().multiplyScalar(0.5);
            sides[i * 3] = sv.x; sides[i * 3 + 1] = sv.y; sides[i * 3 + 2] = sv.z;
          }
          (c === 0 ? chev : chevAmber).add(pts, sides, 1 / 12, (sr + pitch * 0.5) / 12 + c * 0.09);
        }
      }
    }

    // ───── port windows with turbine panes (every other step, alternating sides) ─────
    if (k % (2 * skip) === 0) {
      const side: -1 | 1 = (k / (2 * skip)) % 2 ? 1 : -1;
      sec.fill(sr + pitch * 0.5);
      const fh = sec.fracAtHeight(side, 9.2);
      if (fh >= 0) {
        const wp = wallPose(ctx, sec, fh, -pitch * 0.12, 0.05, side > 0);
        const w = 4.64;
        const h = w / PANE_ASPECT;
        const bez = K('paintedSteel');
        const m = 0.5;
        wp.box(bez, 0, h / 2 + m / 2, 0.22, w + 2 * m, m, 0.5);
        wp.box(bez, 0, -h / 2 - m / 2, 0.22, w + 2 * m, m, 0.5);
        wp.box(bez, -w / 2 - m / 2, 0, 0.22, m, h, 0.5);
        wp.box(bez, w / 2 + m / 2, 0, 0.22, m, h, 0.5);
        wp.box(E('cyanSoft'), 0, h / 2 + 0.05, 0.42, w, 0.1, 0.1);
        wp.box(E('cyanSoft'), 0, -h / 2 - 0.05, 0.42, w, 0.1, 0.1);
        reg.panes.add(wp.m(0, 0, 0.1), w, rnd());
      }
    }

    // ───── vapour: mist volumes along the low walls ─────
    if (k % 3 === 2) {
      sec.fill(sr);
      const side: -1 | 1 = k % 2 ? 1 : -1;
      const fv = sec.fracAtHeight(side, 0.8);
      if (fv >= 0) {
        sec.at(fv, p, nn);
        ctx.mist.push({ x: p.x + nn.x * 2, y: p.y + 0.5, z: p.z + nn.z * 2, radius: 5.5, height: 7, density: 0.28 });
      }
    }
  }

  // chevron meshes
  for (const [batch, mat, name] of [[chev, pulse, 'outflow:chevrons'], [chevAmber, pulseAmber, 'outflow:chevronsAmber']] as const) {
    const g = batch.build();
    if (!g) continue;
    reg.owner.geo(g);
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = name;
    mesh.renderOrder = 2;
    mesh.userData['nonSolid'] = true;
    reg.owner.obj(mesh, ctx.root);
  }

  // cyan glow lights along the climb (the pool lights the nearest few)
  const nl = dens(ctx, 14, 5);
  for (let i = 0; i < nl; i++) {
    const s = s0 + ((s1 - s0) * (i + 0.5)) / nl;
    const f = ctx.frame(0, s, 0, 0);
    ctx.lights.add({ x: f.x, y: f.y + 8, z: f.z, color: '#00f0ff', intensity: 620, distance: 44, pulse: (t) => 0.92 + 0.08 * Math.sin(t * 2.1 + i * 1.3) });
  }

  skySlot(ctx, reg, sec, shell.def.s1);
  flowStreaks(ctx, reg, shell.def.s0, shell.def.s1, rnd);
}

// ───────────────────────────── sky-slot ─────────────────────────────

function skySlot(ctx: BuildContext, reg: OutflowReg, sec: Section, sEnd: number): void {
  const sSlot = sEnd - 64;
  sec.fill(sSlot);
  const K = (kind: MaterialKind) => ctx.kit.surface(kind, sec.x, sec.z);
  const slotLen = 14;
  const slotW = 3.2;
  // lightning-flickering storm glow panel
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.name = 'outflow:skySlot';
  const t = timeNode(ctx.fx.time);
  const slot = floor(t.mul(5.0));
  const bolt = pow(hash(slot.mul(1.37)), float(10));
  const slow = pow(hash(floor(t.mul(0.7)).mul(2.3)), float(3));
  mat.colorNode = mix(vec3(0.35, 0.5, 1.0), vec3(1.0, 1.0, 1.05), saturate(bolt.mul(1.3).add(slow.mul(0.3)))).mul(mix(float(2.1), float(5.0), bolt));
  reg.owner.mat(mat);
  const g = ctx.kit.custom(mat, sec.x, sec.z);
  const total = sec.total;
  sec.band(g, 0.5 - (slotW / total) / 2, 0.5 + (slotW / total) / 2, slotLen, 0.1, 0, 4);
  // steel frame around the slot, cross bars and cable hangers
  for (const side of [-1, 1]) {
    const f = 0.5 + side * (slotW / total) * 0.62;
    sec.band(K('paintedSteel'), f - 0.006, f + 0.006, slotLen + 1.6, 0.05, 0.5, 2);
  }
  for (const along of [-1, 1]) {
    const wp = wallPose(ctx, sec, 0.5, along * (slotLen / 2 + 0.6), 0.1);
    wp.box(K('paintedSteel'), 0, 0, 0.3, slotW + 2.2, 0.8, 0.6);
  }
  // light shaft down into the conduit and a flickering white-blue light
  const p = new THREE.Vector3();
  const nn = new THREE.Vector3();
  sec.at(0.5, p, nn);
  const beam = ctx.fx.beam({ radiusBottom: 1.6, radiusTop: 6.5, height: 19, color: '#9fc4ff', intensity: 1.4, flicker: 0.5 });
  beam.position.copy(p);
  beam.rotation.x = Math.PI;
  beam.userData['nonSolid'] = true;
  reg.owner.obj(beam, ctx.root);
  ctx.lights.add({
    x: p.x, y: p.y - 4, z: p.z, color: '#a9c8ff', intensity: 1400, distance: 60,
    pulse: (tm) => 0.55 + 0.25 * Math.sin(tm * 1.1) + (Math.sin(tm * 7.3) > 0.93 ? 1.6 : 0),
  });
}

// ───────────────────────────── flow streaks on the lift water ─────────────────────────────

/** Thin additive cyan dashes racing along the current, 4 cm above the banked water (one ribbon mesh, scrolling shader). */
function flowStreaks(ctx: BuildContext, reg: OutflowReg, s0: number, s1: number, rnd: () => number): void {
  const n = dens(ctx, 44, 16);
  for (let i = 0; i < n; i++) {
    const len = 12 + rnd() * 34;
    const sA = s0 + 12 + (s1 - s0 - 24 - len) * ((i + rnd() * 0.8) / n);
    const hw = ctx.frame(0, sA, 0, 0).halfWidth;
    const u = (rnd() * 2 - 1) * (hw - 3.5);
    const segs = Math.max(3, Math.round(len / 2.6));
    const pts = new Float32Array((segs + 1) * 3);
    const sides = new Float32Array((segs + 1) * 3);
    const w = 0.09 + rnd() * 0.16;
    for (let k = 0; k <= segs; k++) {
      const f = ctx.frame(0, sA + (len * k) / segs, u + Math.sin(k * 0.7 + i) * 0.5, 0.05);
      pts[k * 3] = f.x; pts[k * 3 + 1] = f.y; pts[k * 3 + 2] = f.z;
      sides[k * 3] = f.rx * w; sides[k * 3 + 1] = 0; sides[k * 3 + 2] = f.rz * w;
    }
    reg.strips.streak.add(pts, sides, 0.25, i * 1.37);
  }
}
