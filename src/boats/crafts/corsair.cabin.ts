/**
 * Corsair helper: faceted fighter canopy (smoked glass panes, carbon frame, glowing dash, helmeted pilot)
 * and the opaque dorsal fairing behind it. The canopy base follows the cockpit plateau of the hull.
 */
import { EmissiveCode, PaintCode, TrimCode } from '../kit/codes';
import type { CraftBuilder } from '../kit/craftBuilder';
import { capsuleZ, ellipsoid, pillow, torusZ, tube } from '../kit/shapes';
import { Facets, mirrorPts, type P3 } from './corsair.facet';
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

function skin(f: Facets, secs: ReadonlyArray<CSec>): P3[][] {
  const rings = secs.map(ringOf);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let k = 0; k < 5; k++) {
      const quad: P3[] = [rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]];
      const zc = (secs[i].z + secs[i + 1].z) * 0.5;
      const inside: P3 = [0, deckY(0, zc) + 0.02, zc];
      f.poly(quad, inside);
    }
  }
  return rings;
}

export function buildCabin(c: CraftBuilder): { baseY: number } {
  // ── smoked glass panes (flat shaded) ──
  const glass = new Facets();
  const gRings = skin(glass, GLASS);
  c.add('glass', glass.geometry());

  // ── opaque dorsal fairing ──
  const fair = new Facets();
  const fRings = skin(fair, FAIR);
  // blunt closing face at the tail end of the fairing (tiny), keeps the mesh watertight
  fair.poly(fRings[fRings.length - 1], [0, deckY(0, 1.5) + 0.05, 1.5]);
  c.add('paint', fair.geometry(), { code: PaintCode.LIVERY });

  // ── frame: carbon edges along the pane creases + two hoops ──
  const rad = 0.022;
  const edge = (k: number, rings: P3[][], r = rad, code: number = TrimCode.CARBON): void => {
    const path = rings.map((rg) => rg[k]);
    c.add('trim', tube({ path, radius: r, radial: c.seg(6, 5), along: 1, capStart: true, capEnd: true }), { code });
  };
  edge(0, gRings, 0.03, TrimCode.GUNMETAL);
  edge(5, gRings, 0.03, TrimCode.GUNMETAL);
  edge(1, gRings);
  edge(4, gRings);
  edge(2, gRings, 0.018);
  edge(3, gRings, 0.018);
  for (const idx of [2, 3]) {
    const rg = gRings[idx];
    const arc: P3[] = rg.map((p) => [p[0] * 1.015, p[1] + 0.006, p[2]] as P3);
    c.add('trim', tube({ path: arc, radius: 0.024, radial: c.seg(6, 5), along: 3, capStart: true, capEnd: true }), { code: TrimCode.CARBON });
  }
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
  return { baseY: cy };
}

export { mirrorPts };
