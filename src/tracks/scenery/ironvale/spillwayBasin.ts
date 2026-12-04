/**
 * Flume crossings and the boiling STILLING BASIN: floodlit steel-truss gantry catwalks and a service road bridge that
 * span the chute between the wall caps, flow-aeration slots at the plunge toes, spray-blasted wet bands, the basin
 * end sill piers, and the mist: tall rolling fx.mist columns plus very large VFX mist volumes over both plunge toes
 * and the basin, animated white-water boil ribbons on the plunge toes, registered audio sources.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { EMI, lerp, post, strut, type Sw } from './spillwayKit';
import { wallTop } from './spillwayChute';

interface BridgeDef { s: number; kind: 'road' | 'catwalk'; panels: number }

const BRIDGES: readonly BridgeDef[] = [
  { s: 1590, kind: 'road', panels: 22 },
  { s: 1752, kind: 'catwalk', panels: 18 },
  { s: 1990, kind: 'catwalk', panels: 18 },
  { s: 2140, kind: 'catwalk', panels: 18 },
];

export function buildBasin(sw: Sw): void {
  buildBridges(sw);
  buildEndSill(sw);
  buildAeration(sw);
  buildBoil(sw);
}

function buildBridges(sw: Sw): void {
  const { ctx, prof } = sw;
  const tmp = new THREE.Vector3();
  for (const b of BRIDGES) {
    if (ctx.q.density < 0.6 && b.s === 2140) continue;
    const s = b.s;
    const hw = prof.hw(s);
    const y = Math.min(wallTop(sw, s, 1), wallTop(sw, s, -1)) + 0.0;
    prof.p(s, hw + 0.3, 0, tmp);
    const z = tmp.z;
    // where the overhanging penstock fills the west end of the flume, the crossing lands on the pipe's flank instead of
    // running through it (a truss inside the shortcut would be a thing boats drive through)
    const xa = Math.max(tmp.x, pipeFlank(sw, z, y));
    prof.p(s, -(hw + 0.3), 0, tmp);
    const xb = tmp.x;
    const span = Math.abs(xa - xb);
    const xm = (xa + xb) / 2;
    const steel = (): GeoBuilder => ctx.kit.surface('paintedSteel', xm, z);
    const rust = (): GeoBuilder => ctx.kit.surface('rustSteel', xm, z);
    const conc = (): GeoBuilder => ctx.kit.surface('concrete', xm, z);
    const hazard = (): GeoBuilder => ctx.kit.surface('hazard', xm, z, false);
    const flood = (): GeoBuilder => ctx.kit.emissive(EMI.flood[0], EMI.flood[1], xm, z);
    const amber = (): GeoBuilder => ctx.kit.emissive(EMI.amber[0], EMI.amber[1], xm, z);
    const road = b.kind === 'road';
    const depth = road ? 5.5 : 3.6;
    const half = road ? 9.5 : 3.2; // truss spacing half (z)
    const panels = Math.max(10, Math.round(b.panels * ctx.q.detail));
    // bearings on the wall caps
    for (const x of [xa, xb]) {
      const sgn = x === xa ? 1 : -1;
      conc().boxAt(x + sgn * 2.4, y + 0.6, z, 5.2, 1.2, half * 2 + 3);
      steel().boxAt(x + sgn * 0.4, y + 1.6, z, 1.4, 0.8, half * 2 + 1);
    }
    // two trusses (warren pattern with verticals), chords, deck, cross beams, rails
    for (const sgn of [-1, 1]) {
      const zz = z + sgn * half;
      const bot = y + 1.8;
      const top = bot + depth;
      strut(steel(), xb, bot, zz, xa, bot, zz, road ? 0.9 : 0.55, road ? 0.9 : 0.55);
      strut(steel(), xb, top, zz, xa, top, zz, road ? 1.0 : 0.6, road ? 1.0 : 0.6);
      for (let i = 0; i <= panels; i++) {
        const x0 = lerp(xb, xa, i / panels);
        strut(steel(), x0, bot, zz, x0, top, zz, 0.34);
        if (i < panels) {
          const x1 = lerp(xb, xa, (i + 1) / panels);
          if (i % 2 === 0) strut(steel(), x0, bot, zz, x1, top, zz, 0.3);
          else strut(steel(), x0, top, zz, x1, bot, zz, 0.3);
        }
      }
      // handrail along the deck edge
      strut(steel(), xb, bot + 1.15, zz + sgn * -0.0, xa, bot + 1.15, zz, 0.08);
    }
    // deck plate with hazard edge stripes and cross beams every 2 panels
    // (steel plate, not dark concrete: from the boats below the old deck read as one black slab across the sky)
    steel().box(xf(xm, y + 1.65, z, span + 0.4, 0.3, half * 2 + 0.6));
    // the underside: two plate girders along the span and diagonal wind bracing between the cross beams
    for (const sgn of [-1, 1]) strut(rust(), xb, y + 1.28, z + sgn * half * 0.42, xa, y + 1.28, z + sgn * half * 0.42, 0.32, 0.46);
    for (let i = 1; i + 2 < panels; i += 2) {
      const x0 = lerp(xb, xa, i / panels);
      const x1 = lerp(xb, xa, (i + 2) / panels);
      const flipZ = (i >> 1) % 2 === 0 ? 1 : -1;
      strut(rust(), x0, y + 1.38, z - half * flipZ, x1, y + 1.38, z + half * flipZ, 0.2);
    }
    for (const sgn of [-1, 1]) hazard().box(xf(xm, y + 1.82, z + sgn * (half - 0.45), span, 0.04, 0.5));
    for (let i = 1; i < panels; i += 2) {
      const x0 = lerp(xb, xa, i / panels);
      strut(rust(), x0, y + 1.45, z - half, x0, y + 1.45, z + half, 0.4);
    }
    // top bracing between the two trusses at the top chord
    for (let i = 0; i <= panels; i += 3) {
      const x0 = lerp(xb, xa, i / panels);
      strut(steel(), x0, y + 1.8 + depth, z - half, x0, y + 1.8 + depth, z + half, 0.3);
    }
    // floodlight bank under the deck: rows of lamp housings aimed down the chute (emissive faces)
    const nL = Math.max(4, Math.round((road ? 12 : 8) * ctx.q.density));
    for (let i = 0; i < nL; i++) {
      const x0 = lerp(xb, xa, (i + 0.5) / nL);
      steel().boxAt(x0, y + 1.1, z, 1.3, 0.5, 1.8);
      flood().boxAt(x0, y + 0.8, z + 0.3, 1.0, 0.1, 1.2);
    }
    // central beacon mast for road bridge / warning light for catwalks
    if (road) {
      for (let i = 0; i <= panels; i += 2) {
        const x0 = lerp(xb, xa, i / panels);
        post(steel(), x0, y + 1.8 + depth, z + half, y + 1.8 + depth + 1.4, 0.2);
        post(steel(), x0, y + 1.8 + depth, z - half, y + 1.8 + depth + 1.4, 0.2);
      }
      // service road surface markings
      hazard().box(xf(xm, y + 1.84, z, span, 0.03, 0.3));
      amber().boxAt(xm, y + 1.8 + depth + 1.5, z + half, span, 0.14, 0.14);
    } else {
      amber().boxAt(xm, y + 1.8 + depth + 0.3, z, 0.6, 0.6, 0.6);
    }
    // sector:lights: the under-deck lamp becomes a SpotLight straight down at the basin water
    ctx.lights.add({
      x: xm, y: y - 1, z, color: '#ffe6b8', intensity: road ? 2600 : 1700, distance: road ? 100 : 80,
      spot: { dx: 0, dy: -1, dz: 0, angle: road ? 0.55 : 0.65, penumbra: 0.5 }, volumetric: 0.8,
    });
  }
}

/** Flow-aeration slots at the plunge toes: dark grated recesses and stepped deflector ledges on both walls. */
function buildAeration(sw: Sw): void {
  const { ctx, prof } = sw;
  const tmp = new THREE.Vector3();
  const sets: Array<[number, number]> = [[1496, 1514], [1850, 1866]];
  for (const side of [1, -1] as const) {
    for (const [s0, s1] of sets) {
      const n = 6;
      for (let i = 0; i <= n; i++) {
        const s = lerp(s0, s1, i / n);
        const w = prof.water(s);
        const hw = prof.hw(s);
        if (side === 1 && s > 1841 && s < 1968) continue;
        prof.p(s, side * (hw + 0.36), 0, tmp);
        ctx.kit.surface('carbon', tmp.x, tmp.z, false).boxAt(tmp.x, w + 1.2 + (i % 2) * 1.5, tmp.z, 0.06, 0.9, 1.6);
        ctx.kit.surface('hazard', tmp.x, tmp.z, false).boxAt(tmp.x, w + 0.55, tmp.z, 0.07, 0.3, 1.9);
      }
    }
  }
}

/** Boiling stilling basin: foam boil ribbons on the toes, tall mist columns, huge mist volumes, audio sources. */
function buildBoil(sw: Sw): void {
  const { ctx, prof } = sw;
  // foam boil across the toe of plunge B and the head of the basin, and under plunge A
  const toes: Array<{ s0: number; s1: number }> = [{ s0: 1604, s1: 1636 }, { s0: 1904, s1: 1990 }, { s0: 2095, s1: 2170 }];
  for (const t of toes) {
    const nRows = 14;
    for (let band = 0; band < 3; band++) {
      const pts = new Float32Array(nRows * 3);
      const sd = new Float32Array(nRows * 3);
      const hw = prof.hw((t.s0 + t.s1) / 2);
      const u = (band - 1) * hw * 0.5;
      for (let k = 0; k < nRows; k++) {
        const s = lerp(t.s0, t.s1, k / (nRows - 1));
        pts[k * 3] = prof.x(s) - u + Math.sin(k * 1.3 + band) * 2.0;
        pts[k * 3 + 1] = prof.water(s) + 0.22 + band * 0.015;
        pts[k * 3 + 2] = prof.z(s);
        sd[k * 3] = hw * 0.22 * (0.7 + 0.3 * Math.sin(k * 0.9 + band * 2));
        sd[k * 3 + 1] = 0;
        sd[k * 3 + 2] = 0;
      }
      sw.foam.add(pts, sd, 0.12);
    }
  }
  // tall mist columns flanking the line (never on the centre) and the big volumes
  // no fx.mist columns here: the VFX package renders the ctx.mist volumes below (hard-rimmed fx drums read as silos)
  const tmp = new THREE.Vector3();
  const vol = (s: number, radius: number, height: number, density: number): void => {
    prof.p(s, 0, 0, tmp);
    ctx.mist.push({ x: tmp.x, y: tmp.y, z: tmp.z, radius, height, density });
  };
  vol(1630, 70, 44, 0.8);
  vol(1935, 110, 58, 0.8);
  vol(2010, 100, 52, 0.8);
  vol(2100, 85, 42, 0.7);
  vol(2185, 80, 40, 0.65);
  const aud = (s: number, r: number): void => {
    prof.p(s, 0, 8, tmp);
    ctx.waterfalls.push({ x: tmp.x, y: tmp.y, z: tmp.z, radius: r, kind: 'waterfall' });
  };
  aud(1540, 160); aud(1625, 150); aud(1910, 190); aud(1990, 150);
}

/** Basin end sill: a pair of massive rounded piers with hazard bands and beacons at the foot of the stilling basin. */
function buildEndSill(sw: Sw): void {
  const { ctx, prof } = sw;
  const tmp = new THREE.Vector3();
  for (const side of [1, -1] as const) {
    for (const [s, r, h] of [[2262, 3.2, 30], [2275, 2.2, 26]] as const) {
      const hw = prof.hw(s);
      prof.p(s, side * (hw + 0.45 + r), 0, tmp);
      const y = prof.water(s);
      const x = tmp.x;
      const z = tmp.z;
      const seg = Math.max(8, Math.round(14 * ctx.q.detail));
      ctx.kit.surface('concrete', x, z).cylAt(x, y - 1.5, z, r + 0.5, r, h, seg, 'both');
      ctx.kit.surface('darkConcrete', x, z).cylAt(x, y - 1.5, z, r + 0.8, r + 0.8, 3.2, seg, 'both');
      ctx.kit.surface('concrete', x, z).cylAt(x, y + h - 2.6, z, r + 0.9, r + 0.9, 0.9, seg, 'both');
      for (let k = 0; k < 3; k++) ctx.kit.surface('hazard', x, z, false).cylAt(x, y + 3 + k * 6.5, z, r + 0.06 - k * 0.012, r + 0.04 - k * 0.012, 1.1, seg, 'none');
      ctx.kit.emissive(EMI.red[0], EMI.red[1], x, z).sphereAt(x, y + h - 1.2, z, 0.55, 0.55, 0.55, 8, 6);
    }
  }
}

/** East face (x) of the overhanging penstock at world z if the pipe reaches up to height y there, else -Infinity. */
function pipeFlank(sw: Sw, z: number, y: number): number {
  const f = sw.ctx.frame(1, 0, 0, 0);
  for (let s = 12; s <= 376; s += 2) {
    sw.ctx.frame(1, s, 0, 0, f);
    if (Math.abs(f.z - z) > 1.5) continue;
    return f.y + 14 > y + 0.8 ? f.x + f.halfWidth + 1.1 : -Infinity;
  }
  return -Infinity;
}
