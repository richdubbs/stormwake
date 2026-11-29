/**
 * Corsair helper: faceted fighter canopy (smoked glass panes, carbon frame, glowing dash, helmeted pilot)
 * and the opaque dorsal fairing behind it. The canopy base follows the cockpit plateau of the hull.
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import type { CraftBuilder } from '../kit/craftBuilder';
import { capsuleZ, ellipsoid, pillow, torusZ } from '../kit/shapes';
import { Facets, bar, type P3 } from './corsair.facet';
import { deckY, secAt } from './corsair.hull';

interface CSec { z: number; wb: number; wm: number; hm: number; wt: number; ht: number }

/** glass sections (base half width, shoulder, top) bow -> stern; widths are fractions of the plateau half width. */
const GLASS: ReadonlyArray<CSec> = [
  { z: -2.98, wb: 0.06, wm: 0.05, hm: 0.015, wt: 0.03, ht: 0.03 },
  { z: -2.40, wb: 0.80, wm: 0.72, hm: 0.15, wt: 0.34, ht: 0.30 },
  { z: -1.62, wb: 0.96, wm: 0.84, hm: 0.32, wt: 0.42, ht: 0.64 },
  { z: -0.80, wb: 0.98, wm: 0.80, hm: 0.29, wt: 0.36, ht: 0.59 },
  { z: -0.05, wb: 0.86, wm: 0.58, hm: 0.16, wt: 0.17, ht: 0.30 },
];
/** opaque dorsal fairing continuing the glass roofline back into the deck. */
const FAIR: ReadonlyArray<CSec> = [
  GLASS[GLASS.length - 1],
  { z: 0.95, wb: 0.66, wm: 0.42, hm: 0.09, wt: 0.10, ht: 0.15 },
  { z: 2.05, wb: 0.40, wm: 0.26, hm: 0.03, wt: 0.05, ht: 0.03 },
];

const SINK = 0.012;

function ringOf(s: CSec): P3[] {
  const sec = secAt(s.z);
  const wb = Math.max(0.01, s.wb * sec.sx);
  const yb = deckY(wb, s.z) - SINK;
  const wm = Math.max(0.01, s.wm * sec.sx);
  const wt = Math.max(0.006, s.wt * sec.sx);
  return [
    [-wb, yb, s.z], [-wm, yb + s.hm, s.z], [-wt, yb + s.ht, s.z],
    [wt, yb + s.ht, s.z], [wm, yb + s.hm, s.z], [wb, yb, s.z],
  ];
}

/** Flat quads between consecutive rings for the given bands (0 = lower left sill ... 4 = lower right sill); `shrink` pulls the pane toward the cabin axis. */
function skin(f: Facets, secs: ReadonlyArray<CSec>, bands: ReadonlyArray<number> = [0, 1, 2, 3, 4], shrink = 1): P3[][] {
  const rings = secs.map(ringOf);
  const pull = (p: P3, z: number): P3 => {
    if (shrink === 1) return p;
    const cy = deckY(0, z) + 0.12;
    return [p[0] * shrink, cy + (p[1] - cy) * shrink, p[2]];
  };
  for (let i = 0; i < rings.length - 1; i++) {
    for (const k of bands) {
      const quad: P3[] = [pull(rings[i][k], secs[i].z), pull(rings[i][k + 1], secs[i].z), pull(rings[i + 1][k + 1], secs[i + 1].z), pull(rings[i + 1][k], secs[i + 1].z)];
      const zc = (secs[i].z + secs[i + 1].z) * 0.5;
      const inside: P3 = [0, deckY(0, zc) + 0.02, zc];
      f.poly(quad, inside);
    }
  }
  return rings;
}

export function buildCabin(c: CraftBuilder): { baseY: number } {
  // ── opaque sill band (dark skin) + double-layer smoked glass over shoulders and roof ──
  const sill = new Facets();
  const gRings = skin(sill, GLASS, [0, 4]);
  c.add('paint', sill.geometry(), { code: PaintCode.PRIMARY });
  const glass = new Facets();
  skin(glass, GLASS, [1, 2, 3]);
  skin(glass, GLASS, [1, 2, 3], 0.955);
  c.add('glass', glass.geometry());

  // ── opaque dorsal fairing ──
  const fair = new Facets();
  const fRings = skin(fair, FAIR);
  // blunt closing face at the tail end of the fairing (tiny), keeps the mesh watertight
  fair.poly(fRings[fRings.length - 1], [0, deckY(0, 1.5) + 0.05, 1.5]);
  c.add('paint', fair.geometry(), { code: PaintCode.LIVERY });
  if (c.hero) {
    // hero: thin panel-seam bars across the dorsal fairing
    const fs = new Facets();
    const lerpP = (a: P3, b: P3, u: number): P3 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
    for (let i = 0; i < fRings.length - 1; i++) {
      for (let k = 0; k < 6; k++) {
        const u = (k + 0.5) / 6;
        const r = fRings[i].map((p, j) => lerpP(p, fRings[i + 1][j], u));
        for (let j = 1; j < 5; j++) {
          const a = r[j], b = r[j + 1];
          bar(fs, [a[0], a[1] + 0.006, a[2]], [b[0], b[1] + 0.006, b[2]], 0.005, 0.004);
        }
      }
    }
    c.add('trim', fs.geometry(), { code: TrimCode.GUNMETAL });
  }

  // ── frame: flat carbon bars along the pane creases + two hoops (thin, faceted) ──
  const frame = new Facets();
  const rail = new Facets();
  const edgeBars = (k: number, f: Facets, w: number, h: number): void => {
    for (let i = 0; i < gRings.length - 1; i++) bar(f, gRings[i][k], gRings[i + 1][k], w, h);
  };
  edgeBars(0, rail, 0.02, 0.014);
  edgeBars(5, rail, 0.02, 0.014);
  edgeBars(1, frame, 0.011, 0.009);
  edgeBars(4, frame, 0.011, 0.009);
  edgeBars(2, frame, 0.009, 0.007);
  edgeBars(3, frame, 0.009, 0.007);
  const hoopIdx = c.hero ? [1, 2, 3] : [2, 3];
  for (const idx of hoopIdx) {
    const rg = gRings[idx];
    const arc: P3[] = rg.map((p) => [p[0] * 1.012, p[1] + 0.008, p[2]] as P3);
    for (let i = 0; i < arc.length - 1; i++) bar(frame, arc[i], arc[i + 1], 0.011, 0.009);
  }
  c.add('trim', frame.geometry(), { code: TrimCode.CARBON });
  c.add('trim', rail.geometry(), { code: TrimCode.GUNMETAL });
  // windscreen brow: a faceted visor lip across the nose of the glass
  const brow = new Facets();
  const g1 = gRings[1];
  const bw = Math.abs(g1[2][0]) + 0.05;
  const by = g1[2][1];
  const bz = GLASS[1].z;
  brow.solid(
    [[-bw, by - 0.03, bz - 0.12], [bw, by - 0.03, bz - 0.12], [bw * 0.55, by - 0.03, bz + 0.1], [-bw * 0.55, by - 0.03, bz + 0.1]],
    [[-bw * 0.8, by + 0.03, bz - 0.06], [bw * 0.8, by + 0.03, bz - 0.06], [bw * 0.4, by + 0.03, bz + 0.1], [-bw * 0.4, by + 0.03, bz + 0.1]],
    false, true,
  );
  c.add('trim', brow.geometry(), { code: TrimCode.GUNMETAL });

  // ── interior: seat tub, dash, yoke, pilot (below the roofline so the glass tint reads) ──
  const cy = deckY(0, -1.6);
  const cx = 0;
  const dashZ = -2.12;
  c.add('trim', pillow(0.62, 0.05, 1.5, 0.9, 3, { pos: [cx, cy + 0.02, -1.5] }), { code: TrimCode.MATTE });
  c.add('trim', ellipsoid(0.27, 0.085, 0.2, c.seg(10, 8), { pos: [cx, cy + 0.13, dashZ], rot: [0.3, 0, 0] }), { code: TrimCode.CARBON });
  c.add('emissive', pillow(0.26, 0.012, 0.13, 0.6, 2, { pos: [cx, cy + 0.178, dashZ + 0.03], rot: [0.3, 0, 0] }), { code: EmissiveCode.DASH });
  for (const sx of [-1, 1]) {
    c.add('emissive', pillow(0.075, 0.012, 0.085, 0.6, 2, { pos: [cx + sx * 0.18, cy + 0.165, dashZ + 0.05], rot: [0.3, 0, 0] }), { code: EmissiveCode.DASH });
  }
  c.add('trim', torusZ(0.09, 0.013, 5, c.seg(14, 10), { pos: [cx, cy + 0.22, dashZ + 0.24], rot: [-0.7, 0, 0] }), { code: TrimCode.MATTE });
  const pz = -1.5;
  const py = cy - 0.1; // pilot sits low in the tub
  c.add('trim', ellipsoid(0.2, 0.16, 0.27, c.seg(10, 8), { pos: [cx, py + 0.12, pz + 0.22], rot: [-0.25, 0, 0] }), { code: TrimCode.CARBON });
  c.add('trim', ellipsoid(0.15, 0.21, 0.12, c.seg(12, 8), { pos: [cx, py + 0.26, pz + 0.1], rot: [0.18, 0, 0] }), { code: TrimCode.SUIT });
  c.add('trim', ellipsoid(0.21, 0.065, 0.085, c.seg(10, 8), { pos: [cx, py + 0.4, pz + 0.08] }), { code: TrimCode.SUIT });
  for (const sx of [-1, 1]) {
    c.add('trim', capsuleZ(0.04, 0.4, 6, { pos: [cx + sx * 0.17, py + 0.33, pz - 0.1], rot: [-0.5, sx * 0.1, 0] }), { code: TrimCode.SUIT });
  }
  c.add('paint', ellipsoid(0.1, 0.115, 0.12, c.seg(14, 10), { pos: [cx, py + 0.52, pz + 0.05] }), { code: PaintCode.ACCENT });
  c.add('trim', ellipsoid(0.082, 0.042, 0.082, c.seg(10, 8), { pos: [cx, py + 0.52, pz - 0.033] }), { code: TrimCode.VISOR });
  if (c.hero) {
    // hero cockpit dressing: side consoles with switch rows, seat back + headrest plate, HUD combiner frame
    const cons = new Facets();
    for (const sx of [-1, 1]) {
      bar(cons, [sx * 0.26, cy + 0.075, -2.0], [sx * 0.26, cy + 0.06, -1.25], 0.035, 0.03);
      for (let k = 0; k < 6; k++) bar(cons, [sx * 0.26, cy + 0.118, -1.95 + k * 0.11], [sx * 0.26, cy + 0.118, -1.9 + k * 0.11], 0.02, 0.006);
    }
    bar(cons, [-0.2, cy + 0.3, dashZ + 0.12], [0.2, cy + 0.3, dashZ + 0.12], 0.008, 0.006);
    bar(cons, [-0.2, cy + 0.22, dashZ + 0.12], [-0.2, cy + 0.3, dashZ + 0.12], 0.006, 0.006);
    bar(cons, [0.2, cy + 0.22, dashZ + 0.12], [0.2, cy + 0.3, dashZ + 0.12], 0.006, 0.006);
    bar(cons, [-0.2, cy + 0.34, pz + 0.52], [0.2, cy + 0.34, pz + 0.52], 0.02, 0.1);
    c.add('trim', cons.geometry(), { code: TrimCode.MATTE });
  }
  return { baseY: cy };
}

