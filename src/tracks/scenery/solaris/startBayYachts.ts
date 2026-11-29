/**
 * Start Bay: anchored luxury yachts rocking on the swell.
 *
 * Three lofted designs (a three-deck motor yacht, a raked flybridge cruiser, a sloop with a carbon mast) are built
 * once with `GeoBuilder` (lofted hull `grid`s with tumblehome and flare, teak deck + seams, glass bands, railings,
 * radar arch, tender davit, anchor chain...) and drawn as `InstancedMesh`es: one mesh per (design, material), so every
 * yacht of a design shares the draw call. Each yacht's matrix is recomposed every frame from sinusoidal heave, roll and
 * pitch with its own phase and period (pre-allocated scratch only: no allocation in update).
 *
 * Yachts sit OUTSIDE the racing channel (|u| > halfWidth + 6) on the marina side and a couple on the cliff side.
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, PartBounds } from '../kit/types';
import { Env, Frame, Keep, facade, lerp, quad, smooth, strut, TAU } from './startBayCommon';

type PartName = 'hull' | 'deck' | 'glass' | 'trim' | 'accent';
const PART_KIND: Record<PartName, MaterialKind> = {
  hull: 'yachtWhite', deck: 'timber', glass: 'glass', trim: 'titanium', accent: 'yachtWhite',
};
/** `trim` (rails, masts, rigging, davits) is the SAME builder as the hull: white painted, no metallic black, one mesh fewer. */
const PARTS: readonly PartName[] = ['hull', 'deck', 'glass', 'accent'];

type Parts = Record<PartName, GeoBuilder>;
const newParts = (): Parts => {
  const hull = new GeoBuilder();
  return { hull, deck: new GeoBuilder(), glass: new GeoBuilder(), trim: hull, accent: new GeoBuilder() };
};

interface HullSpec {
  L: number; B: number; D: number; F: number;
  sternW: number; bowFull: number; tumble: number; pSup: number;
  sheerBow: number; sheerStern: number; rake: number; stations: number;
}

interface HullInfo {
  /** Deck height at world z (hull-local). */
  deckAt(z: number): number;
  /** Half width of the deck edge at z. */
  edgeAt(z: number): number;
  /** Deck edge polyline (x>0 side): [x, y, z] by station, stern -> bow. */
  edge: number[][];
}

/** Lofted hull: a smooth shell (yachtWhite), the teak deck with seams (timber/trim) and a transom plate. Bow is -Z. */
function buildHull(p: HullSpec, P: Parts, stripeA: boolean): HullInfo {
  const N = p.stations;
  const Kb = 4;
  const Kt = 4;
  const M = Kb + 1 + Kt; // half-section points keel..deck edge
  const cols = 2 * M - 1;
  const pts = new Float32Array(N * cols * 3);
  const deckPts = new Float32Array(N * 3 * 3);
  const edge: number[][] = [];
  const zs: number[] = [];
  const widthAt = (t: number): number => {
    const w = t < 0.5 ? lerp(p.sternW, 1, smooth(0, 0.55, t)) : Math.pow(Math.max(0, 1 - Math.pow((t - 0.5) / 0.5, p.bowFull)), 0.7);
    return Math.max(0.03, w) * (p.B / 2);
  };
  const freeboard = (t: number): number =>
    p.F * (1 + p.sheerBow * Math.pow(smooth(0.35, 1, t), 1.6) + p.sheerStern * Math.pow(smooth(0.25, 0, t), 1.5));
  const draft = (t: number): number => p.D * (1 - 0.55 * smooth(0.55, 1, t)) * (1 - 0.18 * smooth(0.3, 0, t));
  const tumbleAt = (t: number): number => p.tumble * (1 - 1.8 * smooth(0.55, 0.95, t));

  for (let i = 0; i < N; i++) {
    const t = 0.5 - 0.5 * Math.cos((i / (N - 1)) * Math.PI);
    const w = widthAt(t);
    const Fh = freeboard(t);
    const D = draft(t);
    const tum = tumbleAt(t);
    const z0 = p.L / 2 - t * p.L;
    const half: number[][] = [];
    for (let k = 0; k <= Kb; k++) {
      const th = (k / Kb) * (Math.PI / 2);
      const x = Math.max(0.05 * w, w * Math.pow(Math.sin(th), 2 / p.pSup));
      const y = -D * Math.pow(Math.cos(th), 2 / p.pSup);
      half.push([x, y]);
    }
    for (let k = 1; k <= Kt; k++) {
      const f = k / Kt;
      half.push([w * (1 - tum * Math.pow(f, 1.6)), Fh * f]);
    }
    for (let c = 0; c < cols; c++) {
      const hp = c < M ? half[M - 1 - c]! : half[c - (M - 1)]!;
      const sx = c < M - 1 ? -1 : 1;
      const frac = (hp[1] + D) / (D + Fh);
      const zr = z0 - p.rake * frac * frac * Math.pow(t, 3);
      const o = (i * cols + c) * 3;
      pts[o] = sx * hp[0]; pts[o + 1] = hp[1]; pts[o + 2] = zr;
    }
    const xe = half[M - 1]![0];
    const zr = z0 - p.rake * Math.pow(t, 3);
    const o = i * 9;
    deckPts[o] = -xe; deckPts[o + 1] = Fh; deckPts[o + 2] = zr;
    deckPts[o + 3] = 0; deckPts[o + 4] = Fh + 0.07 * xe; deckPts[o + 5] = zr;
    deckPts[o + 6] = xe; deckPts[o + 7] = Fh; deckPts[o + 8] = zr;
    edge.push([xe, Fh, zr]);
    zs.push(zr);
  }
  P.hull.grid(N, cols, pts, { flip: true });
  P.deck.grid(N, 3, deckPts);
  // transom plate (faces aft): fan of the stern section towards its centre
  const tp = new Float32Array(2 * cols * 3);
  const cy = (pts[(M - 1) * 3 + 1]! + pts[(cols - 1) * 3 + 1]!) * 0.5 * 0.4;
  for (let c = 0; c < cols; c++) {
    tp[c * 3] = pts[c * 3]!; tp[c * 3 + 1] = pts[c * 3 + 1]!; tp[c * 3 + 2] = pts[c * 3 + 2]!;
    tp[(cols + c) * 3] = 0; tp[(cols + c) * 3 + 1] = cy; tp[(cols + c) * 3 + 2] = pts[c * 3 + 2]!;
  }
  P.hull.grid(2, cols, tp);

  // deck seams: dark caulking lines along the teak (3 per side) + a white margin plank / waterway strip
  for (const sx of [-1, 1]) {
    for (const fr of [0.25, 0.5, 0.75]) {
      const sp = new Float32Array(N * 2 * 3);
      for (let i = 0; i < N; i++) {
        const xe = edge[i]![0];
        const x = sx * xe * fr;
        const y = edge[i]![1] + 0.07 * xe * (1 - fr) + 0.012;
        const z = edge[i]![2];
        sp[i * 6] = x - 0.014; sp[i * 6 + 1] = y; sp[i * 6 + 2] = z;
        sp[i * 6 + 3] = x + 0.014; sp[i * 6 + 4] = y; sp[i * 6 + 5] = z;
      }
      P.trim.grid(N, 2, sp, { flip: true });
    }
    const wp = new Float32Array(N * 2 * 3);
    for (let i = 0; i < N; i++) {
      const xe = edge[i]![0];
      wp[i * 6] = sx * xe; wp[i * 6 + 1] = edge[i]![1] + 0.02; wp[i * 6 + 2] = edge[i]![2];
      wp[i * 6 + 3] = sx * (xe - 0.35); wp[i * 6 + 4] = edge[i]![1] + 0.02; wp[i * 6 + 5] = edge[i]![2];
    }
    P.hull.grid(N, 2, wp, { flip: sx > 0 });
    // stripe band on the topsides (tinted accent): between half-section points 6 and 7
    const sb = new Float32Array(N * 2 * 3);
    const j0 = sx < 0 ? M - 1 - 6 : M - 1 + 6;
    const j1 = sx < 0 ? M - 1 - 7 : M - 1 + 7;
    for (let i = 0; i < N; i++) {
      const a = (i * cols + j0) * 3;
      const b = (i * cols + j1) * 3;
      const off = 0.018 * sx;
      sb[i * 6] = pts[a]! + off; sb[i * 6 + 1] = pts[a + 1]!; sb[i * 6 + 2] = pts[a + 2]!;
      sb[i * 6 + 3] = pts[b]! + off; sb[i * 6 + 4] = pts[b + 1]!; sb[i * 6 + 5] = pts[b + 2]!;
    }
    if (stripeA) P.accent.grid(N, 2, sb, { flip: true });
  }

  const idxAt = (z: number): number => {
    let best = 0;
    for (let i = 1; i < N; i++) if (Math.abs(zs[i]! - z) < Math.abs(zs[best]! - z)) best = i;
    return best;
  };
  return {
    deckAt: (z) => edge[idxAt(z)]![1],
    edgeAt: (z) => edge[idxAt(z)]![0],
    edge,
  };
}

/** Rail along the deck edge: a top rail + mid rail ribbon (double sided) and sparse posts. */
function railing(P: Parts, info: HullInfo, zFrom: number, zTo: number, inset: number, h: number, postEvery: number): void {
  const E = info.edge.filter((e, i) => i % 2 === 0 && e[2] <= Math.max(zFrom, zTo) + 1e-3 && e[2] >= Math.min(zFrom, zTo) - 1e-3);
  if (E.length < 2) return;
  for (const sx of [-1, 1]) {
    for (const hh of [h, h * 0.5]) {
      const rp = new Float32Array(E.length * 2 * 3);
      E.forEach((e, i) => {
        const x = sx * Math.max(0.1, e[0] - inset);
        rp[i * 6] = x; rp[i * 6 + 1] = e[1] + hh - 0.035; rp[i * 6 + 2] = e[2];
        rp[i * 6 + 3] = x; rp[i * 6 + 4] = e[1] + hh + 0.035; rp[i * 6 + 5] = e[2];
      });
      P.trim.grid(E.length, 2, rp, { flip: sx > 0 });
      if (hh === h) P.trim.grid(E.length, 2, rp, { flip: sx < 0 });
    }
    let acc = postEvery;
    let prev: number[] | null = null;
    const G = new Frame();
    for (const e of E) {
      if (prev) acc += Math.hypot(e[2] - prev[2], e[0] - prev[0]);
      if (acc >= postEvery) {
        acc = 0;
        P.trim.cyl(G.m(sx * Math.max(0.1, e[0] - inset), e[1], e[2]), 0.03, 0.03, h, 3, 'none');
      }
      prev = e;
    }
  }
}

const IDF = new Frame();

/** Side-profile prism (profile in forward/up, extruded across the beam), base on y0. */
function hullBlock(g: GeoBuilder, zAft: number, zFore: number, y0: number, width: number, height: number, rakeFore: number, cx = 0): void {
  // prism local x = forward distance (toward -Z after a +90 degree yaw), y = up, z = across
  const L = zAft - zFore;
  const poly = [0, 0, L, 0, L - rakeFore * 0.2, height * 0.55, L - rakeFore, height, 0.1 * L, height, 0, height * 0.94];
  g.prism(IDF.m(cx, y0, zAft, 1, 1, 1, Math.PI / 2), poly, width);
}

function windows(P: Parts, zAft: number, zFore: number, y: number, h: number, xHalf: number, n: number): void {
  const len = (zAft - zFore - 2.4) / n;
  for (let i = 0; i < n; i++) {
    const zc = zAft - 1.2 - len * (i + 0.5);
    for (const sx of [-1, 1]) facade(P.glass, null, sx, 0, sx * xHalf, y + h / 2, zc, len * 0.82, h, 0.025);
  }
}

function windscreen(P: Parts, zBase: number, zTop: number, y0: number, y1: number, xHalf: number): void {
  quad(P.glass, null, xHalf, y0, zBase, -xHalf, y0, zBase, -xHalf, y1, zTop, xHalf, y1, zTop);
}

/** Radar arch with a dome, mast and antennas. */
function radarArch(P: Parts, y: number, z: number, xHalf: number, height: number): void {
  const G = new Frame();
  strut(P.trim, null, -xHalf, y, z, -xHalf, y + height, z - 0.2, 0.09);
  strut(P.trim, null, xHalf, y, z, xHalf, y + height, z - 0.2, 0.09);
  P.trim.box(G.m(0, y + height, z - 0.2, xHalf * 2 + 0.2, 0.12, 0.22));
  P.hull.sphere(G.m(0, y + height + 0.32, z - 0.2, 0.46, 0.34, 0.46), 8, 5, 0, Math.PI * 0.62);
  P.trim.cyl(G.m(-xHalf * 0.5, y + height, z - 0.2), 0.03, 0.02, 1.6, 4, 'none');
  P.trim.cyl(G.m(xHalf * 0.55, y + height, z - 0.2), 0.03, 0.02, 1.1, 4, 'none');
  P.trim.cyl(G.m(0, y + height + 0.6, z - 0.2), 0.045, 0.02, 1.9, 3, 'none');
}

/** RIB tender: tubes + hull + console, centred at (x, y, z), pointing -Z. */
function tender(P: Parts, x: number, y: number, z: number, scale: number, yaw = 0): void {
  const G = new Frame();
  P.hull.sphere(G.m(x, y + 0.34 * scale, z, 0.62 * scale, 0.26 * scale, 2.2 * scale, yaw), 8, 5);
  P.accent.box(G.m(x, y + 0.2 * scale, z, 0.9 * scale, 0.12 * scale, 3.6 * scale, yaw));
  P.trim.box(G.m(x, y + 0.7 * scale, z + 0.2 * scale, 0.5 * scale, 0.42 * scale, 0.5 * scale, yaw));
}

/** Aft davit + tender. */
function davit(P: Parts, yDeck: number, z: number, xHalf: number): void {
  strut(P.trim, null, -xHalf, yDeck, z, -xHalf, yDeck + 2.2, z, 0.13);
  strut(P.trim, null, -xHalf, yDeck + 2.2, z, -xHalf + 1.8, yDeck + 2.0, z, 0.1);
  strut(P.trim, null, -xHalf + 1.55, yDeck + 2.0, z, -xHalf + 1.55, yDeck + 1.35, z, 0.03);
  tender(P, -xHalf + 1.55, yDeck + 0.7, z, 1.0, Math.PI / 2);
}

/** Anchor chain: from the bow down into the sea ahead of the boat (hull-local coordinates). */
function anchorChain(P: Parts, zBow: number, y: number): void {
  strut(P.trim, null, 0.12, y, zBow - 0.2, 0.2, 0.1, zBow - 5, 0.05);
  strut(P.trim, null, 0.2, 0.1, zBow - 5, 0.3, -2.4, zBow - 10, 0.05);
  strut(P.trim, null, 0.3, -2.4, zBow - 10, 0.35, -4.0, zBow - 13, 0.05);
}

// ───────────────────────────── design A: three-deck motor yacht ─────────────────────────────

function designA(): { P: Parts; L: number; B: number } {
  const P = newParts();
  const spec: HullSpec = {
    L: 36, B: 8.0, D: 2.1, F: 2.5, sternW: 0.84, bowFull: 2.15, tumble: 0.13, pSup: 2.3,
    sheerBow: 0.2, sheerStern: 0.06, rake: 1.5, stations: 13,
  };
  const info = buildHull(spec, P, true);
  const G = new Frame();
  const yD = info.deckAt(2) - 0.05;
  // lower salon (main deck house)
  hullBlock(P.hull, 9.5, -8, yD, 5.7, 2.55, 2.6);
  windows(P, 9.5, -8, yD + 0.75, 1.15, 2.86, 6);
  windscreen(P, -8 + 0.0, -5.6, yD + 1.35, yD + 2.5, 2.8);
  // door aft + steps
  facade(P.glass, null, 0, 1, 0, yD + 1.1, 9.52, 1.8, 2.0, 0.02);
  // upper deck
  const y2 = yD + 2.55;
  hullBlock(P.hull, 7.2, -4.6, y2, 4.9, 2.35, 2.2);
  windows(P, 7.2, -4.6, y2 + 0.7, 1.1, 2.46, 5);
  windscreen(P, -4.6, -2.5, y2 + 1.2, y2 + 2.3, 2.4);
  P.hull.box(G.m(0, y2 + 2.42, 1.2, 5.6, 0.16, 12.4));
  // sun deck over the aft cockpit: slab on posts + awning (tinted accent)
  P.accent.box(G.m(0, y2 + 0.02, 11.0, 5.3, 0.06, 4.6));
  for (const sx of [-1, 1]) for (const z of [8.8, 13]) strut(P.trim, null, sx * 2.5, yD, z, sx * 2.5, y2, z, 0.1);
  P.hull.box(G.m(0, y2 + 0.15, 11.0, 5.8, 0.18, 5.2));
  // flybridge with open helm, hard top and radar arch
  const y3 = y2 + 2.5;
  P.hull.box(G.m(0, y3 - 0.06, 1.0, 4.2, 0.14, 7.0));
  P.hull.box(G.m(0, y3 + 0.18, -1.6, 3.6, 0.5, 1.6));
  P.glass.box(G.m(0, y3 + 0.7, -2.5, 3.5, 0.5, 0.05, 0, -0.45, 0));
  for (const sx of [-1, 1]) for (const z of [-2.4, 3.8]) strut(P.trim, null, sx * 1.7, y3, z, sx * 1.7, y3 + 2.15, z, 0.07);
  P.hull.box(G.m(0, y3 + 2.2, 0.7, 4.0, 0.14, 7.0));
  P.accent.box(G.m(0, y3 + 2.3, 0.7, 3.5, 0.04, 6.3));
  radarArch(P, y3 + 2.25, 2.3, 1.5, 2.6);
  for (let k = 0; k < 3; k++) P.accent.box(G.m(0, y3 + 0.18, 2.2 + k * 0.75, 1.4, 0.34, 0.55));
  // foredeck: sunpad, windlass, jacuzzi
  P.accent.box(G.m(0, info.deckAt(-12) + 0.18, -12, 3.0, 0.3, 3.6));
  P.trim.cyl(G.m(0, info.deckAt(-14.6), -14.6), 0.34, 0.3, 0.38, 8, 'both');
  P.trim.cyl(G.m(1.1, info.deckAt(-10), -10), 0.8, 0.8, 0.5, 10, 'both');
  // stern: swim platform + steps, davit with tender, aft rail
  P.deck.box(G.m(0, 0.25, 19.0, 6.2, 0.14, 2.0));
  P.trim.box(G.m(0, 0.12, 18.05, 6.2, 0.2, 0.12));
  for (const sx of [-1, 1]) strut(P.trim, null, sx * 2.5, 0.2, 19.8, sx * 2.5, info.deckAt(16) + 0.5, 17.6, 0.06);
  davit(P, info.deckAt(14), 14.0, 3.0);
  railing(P, info, 17.4, -13.6, 0.1, 0.95, 3.6);
  // aft rail across the transom + bow pulpit
  for (const hh of [0.95, 0.5]) P.trim.box(G.m(0, info.deckAt(17) + hh, 17.4, 6.4, 0.05, 0.05));
  P.trim.box(G.m(0, info.deckAt(-14.5) + 0.95, -14.4, 1.0, 0.05, 0.05));
  // deck chairs + table on the aft cockpit
  P.accent.box(G.m(0, info.deckAt(12) + 0.4, 12.4, 1.6, 0.12, 1.2));
  P.trim.cyl(G.m(0, info.deckAt(12), 12.4), 0.08, 0.08, 0.4, 5, 'none');
  anchorChain(P, -spec.L / 2 - 0.6, info.deckAt(-16) - 0.9);
  return { P, L: spec.L, B: spec.B };
}

// ───────────────────────────── design B: raked flybridge cruiser ─────────────────────────────

function designB(): { P: Parts; L: number; B: number } {
  const P = newParts();
  const spec: HullSpec = {
    L: 23, B: 5.9, D: 1.5, F: 1.7, sternW: 0.88, bowFull: 1.9, tumble: 0.09, pSup: 2.6,
    sheerBow: 0.28, sheerStern: 0.04, rake: 1.1, stations: 11,
  };
  const info = buildHull(spec, P, true);
  const G = new Frame();
  const yD = info.deckAt(0) - 0.04;
  hullBlock(P.hull, 5.5, -5.2, yD, 4.0, 2.1, 3.4);
  windows(P, 5.5, -5.2, yD + 0.6, 0.95, 2.02, 4);
  windscreen(P, -5.2, -2.8, yD + 1.1, yD + 2.05, 1.98);
  // wrap-around aft glass doors
  facade(P.glass, null, 0, 1, 0, yD + 1.0, 5.52, 2.4, 1.6, 0.02);
  // flybridge
  const y2 = yD + 2.1;
  P.hull.box(G.m(0, y2 + 0.05, 1.3, 3.8, 0.14, 5.4));
  P.hull.box(G.m(0, y2 + 0.45, -0.6, 2.4, 0.7, 1.1));
  for (const sx of [-1, 1]) for (const z of [-1.2, 3.8]) strut(P.trim, null, sx * 1.55, y2, z, sx * 1.55, y2 + 2.0, z, 0.06);
  P.hull.box(G.m(0, y2 + 2.05, 1.3, 3.6, 0.12, 5.6));
  P.accent.box(G.m(0, y2 + 0.2, 3.0, 2.2, 0.28, 1.1));
  radarArch(P, y2 + 2.1, 2.7, 1.1, 2.0);
  // cockpit, sunpad + passerelle + tender on the foredeck
  P.accent.box(G.m(0, info.deckAt(-8.3) + 0.15, -8.2, 2.4, 0.26, 2.4));
  P.deck.box(G.m(0, 0.18, 12.6, 4.8, 0.12, 1.5));
  railing(P, info, 11.0, -9.6, 0.08, 0.85, 3.4);
  for (const hh of [0.85, 0.45]) P.trim.box(G.m(0, info.deckAt(10.8) + hh, 10.9, 4.4, 0.045, 0.045));
  // exhaust stack + mast
  P.trim.cyl(G.m(0.9, y2 + 2.15, -1.0), 0.07, 0.05, 1.7, 5, 'none');
  anchorChain(P, -spec.L / 2 - 0.4, info.deckAt(-10) - 0.8);
  return { P, L: spec.L, B: spec.B };
}

// ───────────────────────────── design C: sloop ─────────────────────────────

function designC(): { P: Parts; L: number; B: number } {
  const P = newParts();
  const spec: HullSpec = {
    L: 21, B: 5.0, D: 2.4, F: 1.15, sternW: 0.74, bowFull: 2.0, tumble: 0.06, pSup: 2.2,
    sheerBow: 0.16, sheerStern: 0.08, rake: 0.9, stations: 11,
  };
  const info = buildHull(spec, P, true);
  const G = new Frame();
  const yD = info.deckAt(0);
  // cabin trunk, hatches, dodger glass
  hullBlock(P.hull, 3.5, -3.8, yD - 0.05, 2.6, 0.7, 1.2);
  windows(P, 3.5, -3.8, yD + 0.15, 0.32, 1.32, 3);
  P.glass.box(G.m(0, yD + 0.7, 3.5, 2.2, 0.55, 0.05, 0, -0.5, 0));
  P.accent.box(G.m(0, yD + 0.6, 4.9, 2.4, 0.06, 1.6));
  for (const sx of [-1, 1]) strut(P.trim, null, sx * 1.2, yD + 0.6, 4.2, sx * 1.2, yD + 0.1, 5.6, 0.05);
  // cockpit coaming, table, wheel
  P.deck.box(G.m(0, yD + 0.1, 8.0, 2.4, 0.06, 4.8));
  P.trim.box(G.m(0, yD + 0.32, 8.2, 0.8, 0.5, 1.0));
  P.trim.cyl(G.m(0, yD + 0.05, 9.8), 0.46, 0.46, 0.04, 12, 'both');
  // carbon-look mast with spreaders, boom and furled sails
  const mastZ = -1.4;
  const mastH = 27;
  P.trim.cyl(G.m(0, yD, mastZ), 0.17, 0.08, mastH, 6, 'none');
  for (const h of [9, 16]) {
    strut(P.trim, null, -1.35, yD + h, mastZ, 1.35, yD + h, mastZ, 0.06);
  }
  strut(P.trim, null, 0, yD + 2.4, mastZ + 0.2, 0, yD + 2.4, 8.4, 0.12, 0.14);
  P.hull.cyl(G.m(0, yD + 2.4, 3.8, 1, 1, 1, 0, Math.PI / 2, 0), 0.32, 0.3, 6.0, 8, 'both'); // boom sail bag
  P.accent.cyl(G.m(0, yD + 2.7, 3.8, 1, 1, 1, 0, Math.PI / 2, 0), 0.34, 0.31, 6.2, 8, 'none');
  // standing rigging
  const bowZ = -spec.L / 2 + 0.7;
  strut(P.trim, null, 0, yD + mastH - 0.5, mastZ, 0, info.deckAt(bowZ) + 0.2, bowZ, 0.03);
  strut(P.trim, null, 0, yD + mastH - 0.5, mastZ, 0, yD + 0.3, spec.L / 2 - 0.7, 0.03);
  for (const sx of [-1, 1]) {
    strut(P.trim, null, 0, yD + mastH - 0.8, mastZ, sx * 2.1, info.deckAt(mastZ) + 0.1, mastZ, 0.028);
    strut(P.trim, null, sx * 1.35, yD + 16, mastZ, sx * 2.1, info.deckAt(mastZ) + 0.1, mastZ + 0.6, 0.026);
  }
  P.accent.cyl(G.m(0, yD + 3.5, -5.6, 1, 1, 1, 0, -0.06, 0), 0.22, 0.14, 15.5, 6, 'none'); // furled genoa
  railing(P, info, 8.2, -7.6, 0.06, 0.62, 4.0);
  P.trim.box(G.m(0, info.deckAt(-9.7) + 0.62, -9.6, 0.5, 0.04, 0.04));
  anchorChain(P, -spec.L / 2 - 0.3, info.deckAt(-9.6) - 0.5);
  return { P, L: spec.L, B: spec.B };
}

// ───────────────────────────── the fleet ─────────────────────────────

interface Slot {
  design: 0 | 1 | 2;
  s: number; u: number;
  yaw: number; scale: number;
  tint: number;
}

interface Yacht extends Slot {
  x: number; y: number; z: number;
  pr: number; pp: number; ph: number;
  wr: number; wp: number; wh: number;
  ar: number; ap: number; ah: number;
  idx: number;
}

const TINTS = ['#17c4e0', '#e6b422', '#1f4f9c', '#e8553d', '#17c4e0', '#e6b422'];

class YachtFleet implements DynamicPart {
  private readonly keep = new Keep();
  private readonly yachts: Yacht[];
  private readonly meshes: THREE.InstancedMesh[][] = [];
  private readonly scratch = new THREE.Matrix4();
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly eul = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scl = new THREE.Vector3();
  private readonly cx: number;
  private readonly cz: number;
  private readonly far2: number;
  /** Explicit bounds: the fleet is never governed away and is drawn from afar (a 25 m yacht still reads at 1 km). */
  readonly bounds: PartBounds;

  constructor(ctx: BuildContext, designs: Array<{ P: Parts }>, yachts: Yacht[]) {
    this.yachts = yachts;
    const counts = [0, 0, 0];
    for (const y of yachts) y.idx = counts[y.design]!++;
    let sx = 0;
    let sz = 0;
    for (const y of yachts) { sx += y.x; sz += y.z; }
    this.cx = sx / Math.max(1, yachts.length);
    this.cz = sz / Math.max(1, yachts.length);
    this.far2 = 1100 * 1100;
    const tint = new THREE.Color();
    designs.forEach((d, di) => {
      const list: THREE.InstancedMesh[] = [];
      for (const part of PARTS) {
        const b = d.P[part];
        if (b.triangleCount === 0 || counts[di]! === 0) continue;
        const geo = this.keep.geo(b.build(false));
        const mesh = new THREE.InstancedMesh(geo, ctx.materials.surface(PART_KIND[part]), counts[di]!);
        mesh.name = `startBay:yacht${di}:${part}`;
        mesh.castShadow = ctx.q.castShadow && part !== 'glass';
        mesh.receiveShadow = true;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.userData['part'] = part;
        if (part === 'accent') {
          for (const y of yachts) if (y.design === di) mesh.setColorAt(y.idx, tint.set(TINTS[y.tint % TINTS.length]!));
        }
        this.keep.obj(mesh, ctx.root);
        list.push(mesh);
      }
      this.meshes.push(list);
    });
    this.update(0, 0, null as unknown as THREE.Camera, null);
    for (const list of this.meshes) for (const m of list) {
      m.computeBoundingSphere();
      if (m.boundingSphere) m.boundingSphere.radius += 5;
    }
    let rad = 0;
    for (const y of yachts) rad = Math.max(rad, Math.hypot(y.x - this.cx, y.z - this.cz));
    const objs: THREE.Object3D[] = [];
    for (const list of this.meshes) for (const m of list) objs.push(m);
    this.bounds = { x: this.cx, y: 0, z: this.cz, radius: rad + 40, cullDist: 1100, objects: objs };
  }

  update(_dt: number, time: number, camera: THREE.Camera | null, _world: unknown): void {
    if (camera) {
      const p = camera.position;
      const dx = p.x - this.cx;
      const dz = p.z - this.cz;
      if (dx * dx + dz * dz > this.far2) return;
    }
    const m = this.scratch;
    const ys = this.yachts;
    for (let i = 0; i < ys.length; i++) {
      const y = ys[i]!;
      const roll = y.ar * Math.sin(y.wr * time + y.pr) + 0.35 * y.ar * Math.sin(y.wr * 2.3 * time + y.pr * 1.7);
      const pitch = y.ap * Math.sin(y.wp * time + y.pp);
      const heave = y.ah * Math.sin(y.wh * time + y.ph);
      this.eul.set(pitch, y.yaw, roll);
      this.quat.setFromEuler(this.eul);
      this.pos.set(y.x, y.y + heave, y.z);
      this.scl.setScalar(y.scale);
      m.compose(this.pos, this.quat, this.scl);
      const list = this.meshes[y.design]!;
      for (let k = 0; k < list.length; k++) list[k]!.setMatrixAt(y.idx, m);
    }
    for (let d = 0; d < this.meshes.length; d++) {
      const list = this.meshes[d]!;
      for (let k = 0; k < list.length; k++) list[k]!.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void { this.keep.dispose(); }
}

/** Slots: marina side (u > 0) beyond the buffer from the channel edge, plus a few under the cliff (u < 0). */
export function yachtSlots(env: Env): Slot[] {
  const rnd = env.rng('yachts');
  const raw: Array<[0 | 1 | 2, number, number]> = [
    // design, s, offset beyond the channel edge to the hull centre (negative = under the cliff, port side)
    [0, 26, 13], [1, 70, 11], [2, 226, 10], [0, 266, 14], [1, 340, 11], [1, 156, -9.5], [2, 292, -9],
    [2, 124, -9],
  ];
  const n = Math.max(5, Math.round(raw.length * Math.max(0.65, env.dens)));
  const out: Slot[] = [];
  for (const [design, s, off] of raw.slice(0, n)) {
    const side = off < 0 ? -1 : 1;
    const f = env.at(s, 0, 0);
    const half = Math.abs(off) + f.halfWidth;
    out.push({
      design, s, u: side * half, yaw: 0, scale: 0.92 + rnd() * 0.18, tint: Math.floor(rnd() * 6),
    });
  }
  return out;
}

export function buildYachts(env: Env): DynamicPart {
  const { ctx } = env;
  const rnd = env.rng('yacht-motion');
  const designs = [designA(), designB(), designC()];
  const slots = yachtSlots(env);
  const yachts: Yacht[] = slots.map((sl) => {
    const f = env.at(sl.s, sl.u, 0);
    // anchored boats swing a little off the course axis: bow toward the incoming swell (course direction)
    const yaw = f.yaw + (rnd() - 0.5) * 0.34;
    const ph = rnd() * TAU;
    return {
      ...sl, x: f.x, y: f.cy, z: f.z, yaw,
      pr: ph, pp: ph * 1.37 + 1.1, ph: ph * 0.71 + 2.3,
      wr: 0.95 + rnd() * 0.45, wp: 1.15 + rnd() * 0.4, wh: 1.35 + rnd() * 0.5,
      ar: 0.028 + rnd() * 0.02, ap: 0.012 + rnd() * 0.01, ah: 0.1 + rnd() * 0.08, idx: 0,
    };
  });
  return new YachtFleet(ctx, designs, yachts);
}
