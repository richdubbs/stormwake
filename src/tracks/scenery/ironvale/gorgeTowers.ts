/**
 * Steel lattice truss towers (60-90 m) on both canyon rims with insulator strings, sagging power cables across the
 * canyon and along the rim, and red aircraft warning lights that blink (emissive pulse via BlinkerBatch + registered
 * pulsing lights). Towers stand on the REAL rim terrain (ctx.ground probes at the four footings).
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import { xf } from '../kit/GeoBuilder';
import { KitSink, LFrame } from '../dynamic/propGeo';
import { type BlinkerBatch, blinkPulse, type Canyon, lerp, member, sagLine, tubePath, zoneX, ZONE_Z } from './gorgeCommon';

interface TowerSite {
  s: number;
  side: -1 | 1;
  /** World base position (x, y of the footing plane, z), canyon yaw, height. */
  x: number; y: number; z: number; yaw: number; H: number;
  /** Attachment points of the arms facing the canyon, world coordinates (for the cables), top-first. */
  tips: THREE.Vector3[];
  apex: THREE.Vector3;
}

export interface TowerHandles {
  towers: ReadonlyArray<{ x: number; y: number; z: number; H: number; side: -1 | 1; s: number }>;
}

/** One transmission pylon in its local frame (origin on the footing plane centre, +X lateral across the canyon). */
function buildTower(
  _ctx: BuildContext, sink: KitSink, F: LFrame, H: number, facing: -1 | 1, rnd: () => number, out: { tips: THREE.Vector3[]; apex: THREE.Vector3 },
): void {
  const steel = sink.surface('paintedSteel');
  const dark = sink.surface('darkConcrete');
  const hazard = sink.surface('hazard');
  const carbon = sink.surface('carbon');
  const wb = 5.4 + H * 0.045; // half-ish: base half width
  const wt = 1.35 + H * 0.008; // top-of-body half width
  const yBody = H * 0.7;
  const panelH = H > 75 ? 11 : 9.5;
  const nP = Math.max(4, Math.round(yBody / panelH));
  const post = 0.42 + H * 0.003;
  const B = F.base;
  const half = (y: number): number => (y <= yBody ? lerp(wb, wt, y / yBody) : wt);
  const corners: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  // tapering body: corner posts, ring frames, V bracing
  for (let i = 0; i < nP; i++) {
    const ya = (i / nP) * yBody;
    const yb = ((i + 1) / nP) * yBody;
    for (let c = 0; c < 4; c++) {
      const [sx, sz] = corners[c]!;
      const [nx, nz] = corners[(c + 1) % 4]!;
      member(steel, B, sx * half(ya), ya, sz * half(ya), sx * half(yb), yb, sz * half(yb), post, post, sx, 0, sz);
      member(steel, B, sx * half(yb), yb, sz * half(yb), nx * half(yb), yb, nz * half(yb), post * 0.6, post * 0.6);
      const flip = (i + c) % 2 === 0;
      const a0 = flip ? [sx, sz] : [nx, nz];
      const b0 = flip ? [nx, nz] : [sx, sz];
      member(steel, B, a0[0]! * half(ya), ya, a0[1]! * half(ya), b0[0]! * half(yb), yb, b0[1]! * half(yb), post * 0.55, post * 0.55);
    }
  }
  // waist and upper shaft (straight, with horizontals every ~6 m up to the crown)
  const yCrown = H * 0.92;
  for (let c = 0; c < 4; c++) {
    const [sx, sz] = corners[c]!;
    member(steel, B, sx * wt, yBody, sz * wt, sx * wt * 0.82, yCrown, sz * wt * 0.82, post * 0.9, post * 0.9, sx, 0, sz);
  }
  for (let y = yBody + 6; y < yCrown; y += 11) {
    const w = lerp(wt, wt * 0.82, (y - yBody) / (yCrown - yBody));
    for (let c = 0; c < 4; c++) {
      const [sx, sz] = corners[c]!;
      const [nx, nz] = corners[(c + 1) % 4]!;
      member(steel, B, sx * w, y, sz * w, nx * w, y, nz * w, post * 0.5, post * 0.5);
    }
  }
  // crown peak with the earth-wire sheave and the warning mast
  member(steel, B, -wt * 0.82, yCrown, 0, 0, H, 0, post * 0.7, post * 0.7);
  member(steel, B, wt * 0.82, yCrown, 0, 0, H, 0, post * 0.7, post * 0.7);
  hazard.box(F.m(0, H - 1.3, 0, 0.55, 2.0, 0.55));
  out.apex.set(0, H + 0.6, 0).applyMatrix4(B);
  // three cross-arms per tower (truss triangles in two planes), insulator strings on the canyon-facing side
  const levels: Array<{ y: number; len: number }> = [{ y: H * 0.8, len: 6.4 + H * 0.05 }, { y: H * 0.64, len: 8.4 + H * 0.06 }];
  out.tips.length = 0;
  for (const lv of levels) {
    for (const sx of [-1, 1]) {
      const wr = half(lv.y) * 0.94;
      member(steel, B, sx * wr, lv.y + 1.1, 0, sx * (wr + lv.len), lv.y + 0.4, 0, post * 0.8, post * 0.8, 0, 0, 1);
      member(steel, B, sx * wr, lv.y - 1.4, 0, sx * (wr + lv.len), lv.y, 0, post * 0.7, post * 0.7, 0, 0, 1);
      member(steel, B, sx * wr, lv.y - 1.4, 0, sx * (wr + lv.len * 0.5), lv.y + 0.75, 0, post * 0.5, post * 0.5, 0, 0, 1);
      if (sx === facing) {
        const tip = new THREE.Vector3(sx * (wr + lv.len), lv.y - 2.9, 0).applyMatrix4(B);
        out.tips.push(tip);
        // insulator string: grey cap, two ceramic discs, clamp
        const ix = sx * (wr + lv.len);
        for (let d = 0; d < 2; d++) carbon.cyl(F.m(ix, lv.y - 0.6 - d * 0.8, 0), 0.34 - d * 0.03, 0.3, 0.2, 6, 'both');
        carbon.cyl(F.m(ix, lv.y - 0.4, 0), 0.07, 0.07, 2.4, 4, 'none');
      }
    }
  }
  // footings: pads with anchor plates
  for (const [sx, sz] of corners) {
    dark.box(F.m(sx * wb, -0.2, sz * wb, 1.6, 0.8, 1.6));
  }
  // aviation-orange paint bands on the crown
  hazard.box(F.m(0, H * 0.9, 0, wt * 1.8, 1.0, wt * 1.8));
  void rnd;
  void xf;
}

/** Find the rim plateau on one side and a firm tower base on it. */
function findSite(ctx: BuildContext, canyon: Canyon, s: number, side: -1 | 1, H: number, setback: number): TowerSite | null {
  const c = canyon.centre(s);
  const g = ctx.ground;
  const probe = (u: number): number => g.heightAt(c.cx + c.rx * side * u, c.cz + c.rz * side * u);
  const plateau = probe(c.halfWidth + 85);
  if (plateau < c.cy + 60) return null;
  const rimU = canyon.wallU(s, side, plateau - 2.5);
  if (Number.isNaN(rimU)) return null;
  const u = rimU + setback;
  const wb = 5.4 + H * 0.045;
  let yMin = Infinity;
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]] as const) {
    // footings in the local frame: X lateral (= u direction * side), Z along the canyon
    const x = c.cx + c.rx * side * (u + dx * wb) + c.tx * dz * wb;
    const z = c.cz + c.rz * side * (u + dx * wb) + c.tz * dz * wb;
    const h = g.heightAt(x, z);
    if (h < c.cy + 40) return null;
    yMin = Math.min(yMin, h);
  }
  return {
    s, side, x: c.cx + c.rx * side * u, z: c.cz + c.rz * side * u, y: yMin - 0.6, yaw: c.yaw, H, tips: [], apex: new THREE.Vector3(),
  };
}

export function buildTowers(ctx: BuildContext, canyon: Canyon, blink: BlinkerBatch): TowerHandles {
  const rnd = ctx.rng('gorge:towers');
  const sink = new KitSink(ctx.kit, 0, 0);
  const sites: TowerSite[] = [];
  const pairs: Array<{ s: number; H: number }> = [
    { s: 2682, H: 84 }, { s: 2938, H: 78 }, { s: 3250, H: 86 }, { s: 2468, H: 70 },
  ];
  for (const [pi, p] of pairs.entries()) {
    if (ctx.q.density < 0.6 && pi >= 2) continue;
    for (const side of [-1, 1] as const) {
      const site = findSite(ctx, canyon, p.s, side, p.H + (side < 0 ? 0 : -6), 9 + rnd() * 7);
      if (!site) continue;
      const F = new LFrame(site.x, site.y, site.z, site.yaw);
      sink.x = zoneX(site.x);
      sink.z = ZONE_Z;
      // local +X must point ACROSS the canyon toward the other rim: right-of-travel is +X; the left rim faces +X, the right rim faces -X
      buildTower(ctx, sink, F, site.H, side < 0 ? 1 : -1, rnd, site);
      sites.push(site);
      // blinking aviation lights on the apex, mid-height on tall towers; one registered pulsing light per tower
      const ph = (sites.length * 0.173) % 1;
      blink.add(site.apex.x, site.apex.y, site.apex.z, 0.55, ph, 8);
      const mid = new THREE.Vector3(0, site.H * 0.6 + 0.8, 0).applyMatrix4(F.base);
      if (site.H > 70) blink.add(mid.x, mid.y, mid.z, 0.45, (ph + 0.5) % 1, 7);
      ctx.lights.add({
        x: site.apex.x, y: site.apex.y, z: site.apex.z, color: '#ff2a1a', intensity: 700, distance: 70,
        pulse: (t) => blinkPulse(t, 3.1, ph),
      });
    }
  }
  // power cables: across the canyon between facing arm tips, conductors and an earth wire along each rim
  const cableSink = new KitSink(ctx.kit, 0, 0);
  const cab = (a: THREE.Vector3, b: THREE.Vector3, sag: number, r: number, n: number, seg: number): void => {
    cableSink.x = zoneX((a.x + b.x) / 2);
    cableSink.z = ZONE_Z;
    tubePath(cableSink.surface('carbon'), sagLine(a.x, a.y, a.z, b.x, b.y, b.z, sag, n), r, seg);
  };
  const nSeg = Math.max(7, Math.round(11 * ctx.q.detail));
  const bySide = new Map<number, TowerSite[]>();
  for (const st of sites) {
    const l = bySide.get(st.s);
    if (l) l.push(st); else bySide.set(st.s, [st]);
  }
  for (const [, l] of bySide) {
    if (l.length < 2) continue;
    const a = l.find((t) => t.side < 0)!;
    const b = l.find((t) => t.side > 0)!;
    for (let i = 0; i < Math.min(a.tips.length, b.tips.length); i++) cab(a.tips[i]!, b.tips[i]!, 7 + i * 1.3, 0.14, nSeg, 4);
    cab(a.apex, b.apex, 5.5, 0.1, nSeg, 4);
  }
  for (const side of [-1, 1] as const) {
    const col = sites.filter((t) => t.side === side).sort((p, q) => p.s - q.s);
    for (let i = 0; i + 1 < col.length; i++) {
      const p = col[i]!;
      const q = col[i + 1]!;
      const d = Math.hypot(p.x - q.x, p.z - q.z);
      if (d > 380) continue;
      const n = Math.max(7, Math.round(10 * ctx.q.detail));
      cab(p.apex, q.apex, 6 + d * 0.025, 0.1, n, 4);
      cab(p.tips[0]!, q.tips[0]!, 5 + d * 0.03, 0.13, n, 4);
    }
  }
  return { towers: sites.map((t) => ({ x: t.x, y: t.y, z: t.z, H: t.H, side: t.side, s: t.s })) };
}
