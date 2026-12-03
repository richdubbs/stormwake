/**
 * THE CAPSIZED FREIGHTER, hove over in the flooded dock beside the Freighter Deck (left of main s 3566 to 3852) with her keel toward
 * the race: from the channel she is one tall hull out of the water, red anti-fouled bottom with its keel, bilge keel and anodes, the
 * turn of the bilge, a white boot top and dark topsides with lit portholes, the name and a bower anchor on her raked bow, draft marks,
 * and at the stern her bronze propeller and rudder clear of the water. Her deck leans away behind: hatches, cargo, cranes, and the
 * white accommodation block, bridge wings, masts and funnel standing up over the sheer line. Floodlights on the quay and a cold rim
 * of lamps along her upper edge give her the silhouette in the rain.
 *
 * Everything of her stands behind the quay line: the channel is never entered.
 */
import * as THREE from 'three/webgpu';
import { aimSpot, type BuildContext, type SceneryModule } from '../kit/types';
import { leanAt, L, staticDraw, type Draw, type P3, type PaintName } from './city/draw';
import { CONTAINER_PAINTS, at, container, face, frame, lamp, lampMast, member, part, railing, truss, type Glow } from './city/models';
import { PAL, edgeAt, pointAt, type EdgePoint } from './kit';
import { KOW_RATES } from './patterns';

/** The freighter lies along these distances (the course runs straight there). */
export const FREIGHTER = { s0: 3566, s1: 3852, length: 232, half: 14.5, depth: 15 } as const;
/** Heel of the deck away from the channel (the keel comes toward it), radians; the lift of the stern; and her size. */
const HEEL = 0.74;
const TRIM = -0.03;
const SIZE = 1.12;
/** Beam factor and bow rake at a station z (interpolated). */
function shapeAt(z: number): { beam: number; rake: number } {
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const a = STATIONS[i]!; const b = STATIONS[i + 1]!;
    if (z <= a.z && z >= b.z) { const k = (a.z - z) / (a.z - b.z); return { beam: a.beam + (b.beam - a.beam) * k, rake: a.rake + (b.rake - a.rake) * k }; }
  }
  return { beam: 1, rake: 0 };
}

interface Station { z: number; beam: number; keel: number; rake: number }
const STATIONS: readonly Station[] = [
  // the counter stern, carried out over the rudder
  { z: 130, beam: 0.28, keel: 11.4, rake: 0 }, { z: 123, beam: 0.43, keel: 10.2, rake: 0 },
  { z: 116, beam: 0.56, keel: 8.2, rake: 0 }, { z: 110, beam: 0.78, keel: 5.2, rake: 0 }, { z: 100, beam: 0.91, keel: 1.9, rake: 0 }, { z: 86, beam: 0.99, keel: 0.3, rake: 0 },
  { z: 60, beam: 1, keel: 0, rake: 0 }, { z: 20, beam: 1, keel: 0, rake: 0 }, { z: -30, beam: 1, keel: 0, rake: 0 }, { z: -70, beam: 1, keel: 0, rake: 0 },
  { z: -88, beam: 0.88, keel: 0, rake: 0.1 }, { z: -100, beam: 0.62, keel: 0.1, rake: 0.3 }, { z: -108, beam: 0.34, keel: 0.5, rake: 0.5 }, { z: -113, beam: 0.04, keel: 1.4, rake: 0.7 },
];

/** One longitudinal strip of the hull between two profile rows given per station as [x, y]. */
function strip(draw: Draw, m: THREE.Matrix4, paint: PaintName, rows: ReadonlyArray<(t: Station) => [number, number]>, outward: -1 | 1): void {
  const n = STATIONS.length; const c = rows.length;
  const pts = new Float32Array(n * c * 3);
  const uvs = new Float32Array(n * c * 2);
  for (let i = 0; i < n; i++) {
    const t = STATIONS[i]!;
    let acc = 0; let last: [number, number] | null = null;
    for (let j = 0; j < c; j++) {
      const p = rows[j]!(t);
      if (last) acc += Math.hypot(p[0] - last[0], p[1] - last[1]);
      last = p;
      const z = t.z - t.rake * Math.max(0, p[1] - 1) * 0.62;
      pts.set([p[0], p[1], z], (i * c + j) * 3);
      uvs.set([z, p[1] + acc * 0.2], (i * c + j) * 2);
    }
  }
  // outward test amidships: (col direction) x (row direction) against the side the strip faces
  const i = 7; const P = (a: number, b: number): number[] => [pts[(a * c + b) * 3]!, pts[(a * c + b) * 3 + 1]!, pts[(a * c + b) * 3 + 2]!];
  const o = P(i, 0); const q = P(i, c - 1); const r = P(i + 1, 0);
  const e = [q[0]! - o[0]!, q[1]! - o[1]!, q[2]! - o[2]!]; const f = [r[0]! - o[0]!, r[1]! - o[1]!, r[2]! - o[2]!];
  const nx = e[1]! * f[2]! - e[2]! * f[1]!; const ny = e[2]! * f[0]! - e[0]! * f[2]!;
  const flip = nx * outward + ny * -0.25 < 0;
  const centre = at(m, 0, 8, 0);
  const g = draw.at(L.hull, paint, centre[0], centre[2]);
  g.grid(n, c, pts, { flip }, m);
  const raw = g.raw();
  raw.uv.set(uvs, (raw.vertices - n * c) * 2);
}

export const buildKowloonFreighter: SceneryModule = (ctx: BuildContext) => {
  const { kit, spline } = ctx;
  const draw = staticDraw(ctx);
  const glow: Glow = (color, intensity, x, z) => kit.emissive(color, intensity, x, z);
  const rnd = ctx.rng('kowloon:freighter');
  const B = FREIGHTER.half; const D = FREIGHTER.depth;
  const mid = (FREIGHTER.s0 + FREIGHTER.s1) / 2;
  const e = edgeAt(spline, mid, -1, 0, {} as EdgePoint);
  // her bilge stands about 12 m behind the quay edge; the frame's origin is amidships at the keel, bow along the course
  const toChannel = { x: Math.cos(e.yaw), z: -Math.sin(e.yaw) };
  const out = 27;
  const ox = e.x - toChannel.x * out; const oz = e.z - toChannel.z * out;
  const waterY = pointAt(spline, 3640, 0).y;
  const m = frame(ox, waterY + 2.6, oz, e.yaw, TRIM, HEEL).multiply(new THREE.Matrix4().makeScale(SIZE, SIZE, SIZE));

  // ── the hull ──
  for (const s of [-1, 1] as const) {
    strip(draw, m, 'shipRed', [(t) => [0, t.keel], (t) => [s * B * t.beam * 0.76, t.keel + 0.25], (t) => [s * B * t.beam * 0.95, t.keel + 1.9], (t) => [s * B * t.beam, Math.max(4.2, t.keel + 3)], (t) => [s * B * t.beam, Math.max(6.2, t.keel + 3.6)]], s);
    strip(draw, m, 'shipWhite', [(t) => [s * B * t.beam, Math.max(6.2, t.keel + 3.6)], (t) => [s * (B * t.beam + 0.06), Math.max(7.3, t.keel + 4.2)]], s);
    strip(draw, m, s > 0 ? 'shipNavy' : 'shipSlate', [(t) => [s * B * t.beam, Math.max(7.3, t.keel + 4.2)], (t) => [s * B * t.beam, D - 2.4], (t) => [s * (B * t.beam + 0.15), D + 1.15]], s);
    // rubbing strake and sheer line
    for (let i = 5; i < 10; i++) {
      const a = STATIONS[i]!; const b = STATIONS[i + 1]!;
      member(draw, m, L.plain, 'shipWhite', [s * (B * a.beam + 0.12), D - 2.4, a.z], [s * (B * b.beam + 0.12), D - 2.4, b.z], 0.4);
      member(draw, m, L.plain, 'steel', [s * (B * a.beam + 0.2), D + 1.2, a.z], [s * (B * b.beam + 0.2), D + 1.2, b.z], 0.34);
    }
    // bilge keel, and the sacrificial anodes and sea-chest gratings that give her bottom its scale
    part(draw, m, L.plain, 'shipBlack', s * (B * 0.93), 1.0, -4, 0.45, 1.7, 128, 0, 0, s * 0.8);
    for (let z = -76; z < 84; z += 14.5) {
      part(draw, m, L.plain, 'panelWhite', s * B * 0.42, 0.04, z + (s > 0 ? 0 : 6), 0.9, 0.28, 2.4);
      if (rnd() < 0.5) part(draw, m, L.shutter, 'shipBlack', s * B * 0.62, 0.12, z + 6, 2.2, 0.16, 2.8);
    }
    // portholes in two rows, most of them lit
    for (let z = -82; z < 92; z += 5.4) {
      for (const y of [D - 4.2, D - 1.2]) {
        if (rnd() < 0.36) continue;
        part(draw, m, L.plain, 'steel', s * (B + 0.12), y, z, 0.18, 1.1, 1.1, 0, 0.785);
        lamp(glow, m, rnd() < 0.8 ? PAL.sodium : PAL.cyan, rnd() < 0.7 ? 2.4 : 1.1, s * (B + 0.24), y, z, 0.1, 0.6, 0.6, 0, 0.785);
      }
    }
  }
  // transom, stem plate and the deck
  const first = STATIONS[0]!;
  face(draw, m, L.hull, 'shipNavy', [B * first.beam, first.keel + 3, first.z], [-B * first.beam, first.keel + 3, first.z], [B * first.beam, D + 1.15, first.z], [-B * first.beam, D + 1.15, first.z], [0, 0, 1], [0, 0, B * 2 * first.beam, D - first.keel - 2]);
  face(draw, m, L.hull, 'shipRed', [B * first.beam * 0.4, first.keel, first.z], [-B * first.beam * 0.4, first.keel, first.z], [B * first.beam, first.keel + 3, first.z], [-B * first.beam, first.keel + 3, first.z], [0, -0.4, 1], [0, 0, B, 3]);
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const a = STATIONS[i]!; const b = STATIONS[i + 1]!;
    const za = a.z - a.rake * (D - 1) * 0.62; const zb = b.z - b.rake * (D - 1) * 0.62;
    face(draw, m, L.deck, 'shipDeck', [-B * a.beam, D, za], [B * a.beam, D, za], [-B * b.beam, D, zb], [B * b.beam, D, zb], [0, 1, 0], [a.z, 0, b.z, B * 2]);
    // deck rails along both edges
    for (const s of [-1, 1]) railing(draw, [0, 0.5, 1].map((k) => at(m, s * (B * (a.beam + (b.beam - a.beam) * k) - 0.2), D + 1.2, za + (zb - za) * k)), 1.1, 'white', 0.16);
  }

  // ── the keel, and rudder and propeller clear of the water at the stern ──
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const p = STATIONS[i]!; const q = STATIONS[i + 1]!;
    member(draw, m, L.plain, 'rust', [0, p.keel - 0.12, p.z - p.rake * Math.max(0, p.keel - 1) * 0.62], [0, q.keel - 0.12, q.z - q.rake * Math.max(0, q.keel - 1) * 0.62], 0.85, 0.6);
  }
  /** A flat plate in the model's frame seen from both sides: corners as two edges a-b and c-d. */
  const plate = (base: THREE.Matrix4, paint: PaintName, a: P3, b: P3, c: P3, d: P3, n: P3): void => {
    for (const k of [1, -1]) {
      const off = (p: P3): P3 => [p[0] + n[0] * 0.14 * k, p[1] + n[1] * 0.14 * k, p[2] + n[2] * 0.14 * k];
      face(draw, base, L.plain, paint, off(a), off(b), off(c), off(d), [n[0] * k, n[1] * k, n[2] * k], [0, 0, 4, 4]);
    }
  };
  // the rudder: a tall blade hung under the counter on its stock, its pintles and a bright edge
  const blade: ReadonlyArray<readonly [number, number, number]> = [[1.0, 121.8, 126.6], [2.6, 121.2, 128.6], [6.4, 121.2, 129.4], [9.0, 122.0, 128.4], [10.4, 123.0, 126.8]];
  for (let i = 0; i < blade.length - 1; i++) {
    const [y0, f0, a0] = blade[i]!; const [y1, f1, a1] = blade[i + 1]!;
    plate(m, 'shipRed', [0, y0, a0], [0, y0, f0], [0, y1, a1], [0, y1, f1], [1, 0, 0]);
    member(draw, m, L.plain, 'panelWhite', [0, y0, a0], [0, y1, a1], 0.42);
    member(draw, m, L.plain, 'steel', [0, y0, f0], [0, y1, f1], 0.7);
  }
  member(draw, m, L.plain, 'panelWhite', [0, 1.0, 121.8], [0, 1.0, 126.6], 0.4);
  member(draw, m, L.plain, 'panelWhite', [0.18, 5.9, 121.3], [0.18, 5.9, 129.2], 0.2, 0.5);
  member(draw, m, L.plain, 'steel', [0, 9.6, 123.4], [0, 11.4, 123.4], 1.1);
  member(draw, m, L.plain, 'steel', [0, 1.1, 122], [0, 3.0, 106], 0.8);
  // the shaft out of her stern boss, its bracket, and the bronze screw of five broad blades
  member(draw, m, L.plain, 'steel', [0, 3.9, 102], [0, 3.9, 116.4], 1.2);
  for (const s of [-1, 1]) member(draw, m, L.plain, 'steel', [0, 3.9, 114.4], [s * 3.4, 8.4, 112], 0.55);
  const hub = at(m, 0, 3.9, 115.8);
  draw.at(L.plain, 'shipBrass', hub[0], hub[2]).cyl(new THREE.Matrix4().multiplyMatrices(m, frame(0, 3.9, 115.8, 0, Math.PI / 2)), 1.35, 0.5, 3.4, 12, 'both');
  /** Blade outline: [radius, half width]. */
  const screw: ReadonlyArray<readonly [number, number]> = [[1.0, 0.55], [2.4, 1.35], [3.9, 1.75], [5.1, 1.45], [5.8, 0.55]];
  for (let k = 0; k < 5; k++) {
    const turn = new THREE.Matrix4().multiplyMatrices(m, frame(0, 3.9, 117.4, 0, 0, (k / 5) * Math.PI * 2 + 0.31));
    for (let i = 0; i < screw.length - 1; i++) {
      const [r0, w0] = screw[i]!; const [r1, w1] = screw[i + 1]!;
      // each blade is twisted: its leading edge forward, its trailing edge aft
      plate(turn, 'shipBrass', [r0, -w0, -w0 * 0.38], [r0, w0, w0 * 0.38], [r1, -w1, -w1 * 0.26], [r1, w1, w1 * 0.26], [0, -0.35, 0.94]);
      // the worn bright edge of the blade, so that the five read apart from one another
      for (const e of [-1, 1] as const) member(draw, turn, L.plain, 'panelWhite', [r0, e * w0, e * w0 * 0.38], [r1, e * w1, e * w1 * 0.26], 0.2);
    }
    member(draw, turn, L.plain, 'panelWhite', [5.8, -0.55, -0.15], [5.8, 0.55, 0.15], 0.2);
  }

  // ── hatches, cargo and deck cranes ──
  const hatches: ReadonlyArray<readonly [number, number]> = [[50, 20], [24, 24], [-4, 24], [-32, 24], [-60, 22]];
  hatches.forEach(([z, len], i) => {
    const open = i === 1 || i === 3;
    part(draw, m, L.plain, 'shipSlate', 0, D + 0.7, z, B * 1.5, 1.4, len);
    for (const s of [-1, 1]) part(draw, m, L.hazard, 'concrete', s * B * 0.76, D + 1.42, z, 0.45, 0.12, len);
    if (open) {
      // the cover sprung: a lit hold and the lid hinged back over the side
      part(draw, m, L.plain, 'black', 0, D + 1.46, z, B * 1.32, 0.1, len - 2);
      for (let k = -1; k <= 1; k++) lamp(glow, m, PAL.amber, 1.8, k * B * 0.42, D + 1.55, z, 0.5, 0.08, len - 5);
      part(draw, m, L.corrugated, 'shipDeck', -B * 0.98, D + 4.2, z, B * 0.7, 0.55, len - 1, 0, 0, -1.1);
    } else {
      part(draw, m, L.corrugated, i % 2 ? 'shipDeck' : 'shipSlate', 0, D + 1.66, z, B * 1.4, 0.55, len - 1.2);
      // containers still lashed on this hatch
      for (let col = -3; col <= 3; col++) {
        const high = rnd() < 0.18 ? 2 : rnd() < 0.62 ? 1 : 0;
        for (let k = 0; k < high; k++) {
          const slid = rnd() < 0.2 ? 1.2 + rnd() * 2.4 : 0;
          container(draw, new THREE.Matrix4().multiplyMatrices(m, frame(col * 3.05 + slid, D + 1.95 + k * 2.65, z + (rnd() - 0.5) * (slid ? 4 : 0.6), slid ? (rnd() - 0.5) * 0.5 : 0)), CONTAINER_PAINTS[Math.floor(rnd() * 10)]!, Math.min(12.2, len - 3), rnd() * 9);
        }
      }
    }
  });
  for (const z of [37, -18, -46]) {
    draw.at(L.plain, 'shipYellow', at(m, -8, D, z)[0], at(m, -8, D, z)[2]).cyl(new THREE.Matrix4().multiplyMatrices(m, frame(-8, D, z)), 1.3, 1.0, 8, 9, 'top');
    part(draw, m, L.corrugated, 'shipYellow', -8, D + 9, z, 3, 2.2, 3);
    const tip: [number, number, number] = [7 + rnd() * 5, D + 6 + rnd() * 5, z - 14 - rnd() * 6];
    truss(draw, at(m, -8, D + 9.5, z), at(m, ...tip), 1.4, 1.2, 8, 'shipYellow', 0.22);
    member(draw, m, L.plain, 'black', [-8, D + 14, z], tip, 0.14);
    member(draw, m, L.plain, 'black', tip, [tip[0] + 1.4, D + 1.5, tip[2] + 2], 0.1);
    lamp(glow, m, PAL.sodium, 3.4, -8, D + 10.4, z, 1.1, 0.4, 1.1);
  }

  // ── the accommodation block aft: five stepped decks of windows, bridge wings, masts and the funnel ──
  const decks: ReadonlyArray<readonly [number, number, number]> = [[22, 17, 3.1], [20, 15, 2.9], [18.5, 13.5, 2.9], [17, 12, 2.9], [21, 8.5, 3.1]];
  let y = D;
  decks.forEach(([w, len, h], i) => {
    const z = 82 - i * 0.7;
    part(draw, m, L.plain, 'shipWhite', 0, y + h / 2, z, w, h, len);
    part(draw, m, L.plain, 'shipSlate', 0, y + h + 0.1, z, w + 1.6, 0.22, len + 1.4);
    for (const s of [-1, 1]) {
      face(draw, m, L.carWindows, 'cream', [s * (w / 2 + 0.04), y + 0.9, z + s * (len / 2 - 0.6)], [s * (w / 2 + 0.04), y + 0.9, z - s * (len / 2 - 0.6)], [s * (w / 2 + 0.04), y + 2.4, z + s * (len / 2 - 0.6)], [s * (w / 2 + 0.04), y + 2.4, z - s * (len / 2 - 0.6)], [s, 0, 0], [i, 0.55, i + len - 1.2, 1.7]);
      face(draw, m, L.carWindows, 'cream', [-s * (w / 2 - 0.5), y + 0.9, z + s * (len / 2 + 0.04)], [s * (w / 2 - 0.5), y + 0.9, z + s * (len / 2 + 0.04)], [-s * (w / 2 - 0.5), y + 2.4, z + s * (len / 2 + 0.04)], [s * (w / 2 - 0.5), y + 2.4, z + s * (len / 2 + 0.04)], [0, 0, s], [i + 2, 0.55, i + 1 + w, 1.7]);
      railing(draw, [0, 0.33, 0.66, 1].map((k) => at(m, s * (w / 2 + 0.7), y + h + 0.2, z - len / 2 + k * len)), 0.9, 'white', 0.11);
    }
    y += h + 0.2;
  });
  for (const s of [-1, 1]) { lamp(glow, m, s > 0 ? PAL.green : PAL.red, 4.0, s * 11.2, y - 1.4, 79.2, 0.5, 0.5, 0.5); lamp(glow, m, PAL.ice, 2.0, s * 5, y + 0.16, 79, 6, 0.1, 0.1); }
  member(draw, m, L.plain, 'shipWhite', [0, y, 79], [0, y + 11, 79], 0.6);
  for (const [h, w] of [[3, 7], [5.2, 5], [7, 3]] as const) member(draw, m, L.plain, 'shipWhite', [-w / 2, y + h, 79], [w / 2, y + h, 79], 0.24);
  part(draw, m, L.plain, 'shipWhite', 0, y + 11.3, 79, 4.4, 0.5, 0.9);
  lamp(glow, m, PAL.ice, 4.4, 0, y + 12, 79, 0.6, 0.6, 0.6);
  // a wing of the bridge carried out over the high side, so that her upper works show above the hull from the race
  part(draw, m, L.plain, 'shipWhite', B * 0.7, y - 1.5, 79.2, B * 0.9, 2.7, 4.2);
  face(draw, m, L.carWindows, 'cream', [B * 1.16, y - 2.0, 81.2], [B * 1.16, y - 2.0, 77.2], [B * 1.16, y - 0.6, 81.2], [B * 1.16, y - 0.6, 77.2], [1, 0, 0], [3, 0.55, 7, 1.7]);
  member(draw, m, L.plain, 'steel', [B * 0.95, y - 2.8, 79.2], [B * 0.3, y - 8, 79.2], 0.4);
  // the funnel with its band
  const funnel = (y0: number, y1: number, r: number, paint: PaintName): void => {
    const p = at(m, 0, y0, 98);
    draw.at(L.plain, paint, p[0], p[2]).cyl(new THREE.Matrix4().multiplyMatrices(m, new THREE.Matrix4().compose(new THREE.Vector3(0, y0, 98), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1.45))), r, r, y1 - y0, 14, 'top');
  };
  funnel(D, D + 6.6, 3.5, 'shipWhite'); funnel(D + 6.6, D + 9.4, 3.56, 'shipRed'); funnel(D + 9.4, D + 10.6, 3.5, 'shipWhite'); funnel(D + 10.6, D + 12.4, 3.52, 'shipBlack');
  for (const s of [-1, 1]) lamp(glow, m, PAL.amber, 2.8, s * 3.62, D + 8, 98, 0.12, 1.7, 3.2);
  // foremast and stays
  member(draw, m, L.plain, 'shipWhite', [0, D, -86], [0, D + 17, -86], 0.55);
  member(draw, m, L.plain, 'shipWhite', [-4, D + 12.5, -86], [4, D + 12.5, -86], 0.25);
  for (const [x, z] of [[-9, -76], [9, -76], [0, -111]] as const) member(draw, m, L.plain, 'black', [0, D + 16.4, -86], [x, D + 1, z], 0.1);
  member(draw, m, L.plain, 'black', [0, D + 16.4, -86], [0, y + 8, 79], 0.1);
  lamp(glow, m, PAL.ice, 4.4, 0, D + 17.4, -86, 0.5, 0.5, 0.5);
  // the name on her bow and the port of registry aft, draft marks fore and aft, a bower anchor at the hawse and the windlass above
  const nameBoard = (z0: number, z1: number, y0: number, h: number, cell: number): void => {
    const n = Math.max(2, Math.round((z0 - z1) / h));
    face(draw, m, L.signs, 'neonIce', [B + 0.16, y0, z0], [B + 0.16, y0, z0 - n * h], [B + 0.16, y0 + h, z0], [B + 0.16, y0 + h, z0 - n * h], [1, 0, 0], [cell, 2, cell + n, 3]);
    for (const y of [y0 - 0.35, y0 + h + 0.22]) part(draw, m, L.plain, 'shipYellow', B + 0.1, y, z0 - (n * h) / 2, 0.18, 0.16, n * h + 1);
  };
  nameBoard(-40, -68, D - 6.1, 3.5, 1);
  nameBoard(66, 52, D - 5.4, 2.2, 5);
  for (const z of [-84, 92]) {
    const x = B * shapeAt(z).beam + 0.18;
    for (let k = 0; k < 7; k++) part(draw, m, L.plain, 'shipWhite', x, 2.4 + k * 0.95 + (z < 0 ? 1 : 2.4), z, 0.16, 0.34, k % 2 ? 1.2 : 2.0);
  }
  {
    const z = -89; const sh = shapeAt(z); const y = D - 7.6; const k = 1.55;
    const ax = B * sh.beam + 1.0; const az = z - sh.rake * (y - 1) * 0.62;
    // the hawse: a pale bolster ring round a black pipe
    part(draw, m, L.plain, 'panelWhite', ax - 0.6, y + 2.5 * k, az, 0.4, 2.7 * k, 2.7 * k, 0, 0.785);
    part(draw, m, L.plain, 'black', ax - 0.42, y + 2.5 * k, az, 0.3, 1.6 * k, 1.6 * k, 0, 0.785);
    member(draw, m, L.plain, 'panelWhite', [ax, y + 2.5 * k, az], [ax + 0.4, y - 2.6 * k, az], 0.9);
    member(draw, m, L.plain, 'panelWhite', [ax + 0.1, y + 1.4 * k, az - 1.6 * k], [ax + 0.1, y + 1.4 * k, az + 1.6 * k], 0.55);
    for (const d of [-1, 1]) {
      member(draw, m, L.plain, 'panelWhite', [ax + 0.4, y - 2.6 * k, az], [ax + 0.4, y - 1.85 * k, az + d * 2.0 * k], 0.85);
      member(draw, m, L.plain, 'panelWhite', [ax + 0.4, y - 1.85 * k, az + d * 2.0 * k], [ax + 0.4, y - 0.6 * k, az + d * 1.75 * k], 1.3, 0.45);
    }
    lamp(glow, m, PAL.sodium, 3.0, ax + 0.5, y + 4.4 * k, az, 0.45, 0.45, 0.45);
  }
  part(draw, m, L.corrugated, 'grey', 0, D + 0.9, -94, 7, 1.8, 3.4);

  // ── light on her: the cold rim along the upper edge, deck lamps, quay floods ──
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const a = STATIONS[i]!; const b = STATIONS[i + 1]!;
    const za = a.z - a.rake * (D - 1) * 0.62; const zb = b.z - b.rake * (D - 1) * 0.62;
    const p = at(m, B * a.beam + 0.45, D + 1.35, za); const q = at(m, B * b.beam + 0.45, D + 1.35, zb);
    const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    leanAt(kit.emissive('#bfe0ff', 2.1, p[0], p[2]), (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2, 0.22, 0.22, len, Math.atan2(-(q[0] - p[0]), -(q[2] - p[2])), Math.atan2(q[1] - p[1], Math.hypot(q[0] - p[0], q[2] - p[2])));
    // the boot top, catching the quay light
    const r = at(m, B * a.beam + 0.3, Math.max(6.7, a.keel + 3.9), a.z); const t = at(m, B * b.beam + 0.3, Math.max(6.7, b.keel + 3.9), b.z);
    leanAt(kit.emissive(PAL.sodium, 0.9, r[0], r[2]), (r[0] + t[0]) / 2, (r[1] + t[1]) / 2, (r[2] + t[2]) / 2, 0.14, 0.14, Math.hypot(t[0] - r[0], t[2] - r[2]), Math.atan2(-(t[0] - r[0]), -(t[2] - r[2])), Math.atan2(t[1] - r[1], Math.hypot(t[0] - r[0], t[2] - r[2])));
  }
  for (let z = -78; z < 76; z += 13) {
    lamp(glow, m, PAL.ice, 3.2, -B + 1.2, D + 2.7, z, 0.55, 0.3, 0.55);
    member(draw, m, L.plain, 'steel', [-B + 1.2, D, z], [-B + 1.2, D + 2.6, z], 0.18);
  }
  for (const [s, color] of [[3592, '#cfe4ff'], [3640, '#ffe2b8'], [3688, '#cfe4ff'], [3736, '#ffe2b8']] as const) {
    const p = edgeAt(spline, s, -1, 3.2, {} as EdgePoint);
    lampMast(glow, draw, p.x, p.water - 1, p.z, 15, -toChannel.x, -toChannel.z, PAL.ice, 1.2);
    const hit = at(m, B, 6, ((mid - s) * 0.9) / SIZE);
    const lx = p.x - toChannel.x * 1.6; const lz = p.z - toChannel.z * 1.6; const ly = p.water + 14.4;
    ctx.lights.add({ x: lx, y: ly, z: lz, color, intensity: 5200, distance: 95, spot: aimSpot(lx, ly, lz, hit[0], hit[1] - 4, hit[2], 0.72, 0.5), volumetric: 0.55 });
  }
  // two low lamps off the quay that pick out the propeller and the name (open lamps, not floods: a flood here aims down)
  for (const [sAt, target, color] of [[3584, at(m, 0, 3.9, 118), '#ffd9a0'], [3792, at(m, B, D - 4.4, -56), '#e6f0ff']] as const) {
    const p = edgeAt(spline, sAt, -1, 1.4, {} as EdgePoint);
    ctx.lights.add({ x: p.x + (target[0] - p.x) * 0.45, y: p.water + 4, z: p.z + (target[2] - p.z) * 0.45, color, intensity: 1900, distance: 62, volumetric: 0 });
  }
  // and two big deck floods she still powers, washing her own upper works
  for (const z of [62, -52]) {
    // (she is heeled over: the lamp is hung above what it lights in the world, not in her own frame)
    const h = at(m, 0, D + 2, z - 8); const q = at(m, -B - 4, D + 9, z); const p = [q[0], Math.max(q[1], h[1] + 11), q[2]] as const;
    ctx.lights.add({ x: p[0], y: p[1], z: p[2], color: '#ffd9ac', intensity: 2600, distance: 70, spot: aimSpot(p[0], p[1], p[2], h[0], h[1], h[2], 0.8, 0.6), volumetric: 0 });
  }
  // a slow amber warning at the stern, over the propeller
  const wp = at(m, 0, 13, 128);
  ctx.lights.add({ x: wp[0], y: wp[1], z: wp[2], color: PAL.amber, intensity: 900, distance: 50, volumetric: 0.5, pulse: (t) => 0.75 + 0.25 * Math.sin(t * Math.PI * 2 * KOW_RATES.beaconBlinkHz) });

  // ── containers she has spilled, adrift in the dock beside her ──
  for (let i = 0; i < 16; i++) {
    const s = FREIGHTER.s0 - 6 + rnd() * (FREIGHTER.s1 - FREIGHTER.s0);
    const p = edgeAt(spline, s, -1, 4.5 + rnd() * 7, {} as EdgePoint);
    const low = Math.min(p.water, waterY) - 1.6 + rnd() * 1.1;
    container(draw, frame(p.x, low, p.z, e.yaw + (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 0.36, (rnd() - 0.5) * 0.6), CONTAINER_PAINTS[Math.floor(rnd() * 10)]!, i % 3 ? 12.2 : 6.1, rnd() * 9);
  }
};
