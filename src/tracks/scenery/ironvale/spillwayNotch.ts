/**
 * The dam notch (main s 1346..1418): the two tall walls the boats pass between on the way into the spillway were bare
 * concrete from the waterline to the crest road. This hangs real dam architecture on them: stepped buttress pilasters,
 * gallery ledges with rails and lit control windows, drain outlets pouring back into the reservoir with the rust they
 * have bled, flood lamps on corbels and slit windows up the pier faces. Everything is flat to the wall (<= 0.55 m) and
 * stays outside the channel edge, so the drivable water is unchanged.
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import { xf, type GeoBuilder } from '../kit/GeoBuilder';
import { spillRows } from '../solaris/plungeWater';
import { CREST_Y, EMI, PLATEAU, type Sw } from './spillwayKit';
import { PIER } from './spillwayDam';

const BUTTRESS = [1350, 1362.4, 1374.8, 1387.2, 1399.6, 1412];
const NUMERAL_S = PIER.s0 + (PIER.s1 - PIER.s0) * 0.55;

interface Face {
  /** world position at spline distance s, `proud` metres out from the wall face, `y` metres above the water */
  at(s: number, proud: number, y: number): [number, number, number];
  /** a box standing on the wall: `len` along it, from height y0 to y1, `proud` m out from the face (plus a hidden root) */
  slab(kind: MaterialKind, s: number, len: number, y0: number, y1: number, proud: number, cast?: boolean): void;
  /** a single quad facing the channel, for anything flat on the wall (two triangles instead of a box) */
  plate(kind: MaterialKind, s: number, len: number, y0: number, y1: number, proud: number): void;
  glow(c: readonly [string, number], s: number, len: number, y0: number, y1: number, proud: number): void;
  tangent(s: number): [number, number];
  inward(s: number): [number, number];
}

function face(sw: Sw, side: 1 | -1): Face {
  const { ctx, prof } = sw;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  /** lining below the pier base, the pier face itself above it */
  const plane = (y: number): number => (prof.water(1380) + y < PLATEAU - 0.3 ? 0.55 : 0.45);
  const tangent = (s: number): [number, number] => {
    prof.p(s - 3, side * (prof.hw(s - 3) + 0.5), 0, a);
    prof.p(s + 3, side * (prof.hw(s + 3) + 0.5), 0, b);
    const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [(b.x - a.x) / l, (b.z - a.z) / l];
  };
  const inward = (s: number): [number, number] => {
    const [tx, tz] = tangent(s);
    const toCentre = (prof.x(s) - a.x) * tz - (prof.z(s) - a.z) * tx;
    return toCentre >= 0 ? [tz, -tx] : [-tz, tx];
  };
  const at = (s: number, proud: number, y: number): [number, number, number] => {
    prof.p(s, side * (prof.hw(s) + plane(y)), y, a);
    const [nx, nz] = inward(s);
    return [a.x + nx * proud, prof.water(s) + y, a.z + nz * proud];
  };
  const box = (g: (x: number, z: number) => GeoBuilder, s: number, len: number, y0: number, y1: number, proud: number): void => {
    const [tx, tz] = tangent(s);
    const root = 0.35;
    const p = at(s, (proud - root) / 2, (y0 + y1) / 2);
    g(p[0], p[2]).box(xf(p[0], p[1], p[2], proud + root, y1 - y0, len, Math.atan2(tx, tz)));
  };
  const quad = (g: (x: number, z: number) => GeoBuilder, s: number, len: number, y0: number, y1: number, proud: number): void => {
    const [tx, tz] = tangent(s);
    const [nx, nz] = inward(s);
    const p0 = at(s - len / 2, proud, y0);
    const p1 = at(s + len / 2, proud, y0);
    const p2 = at(s - len / 2, proud, y1);
    const p3 = at(s + len / 2, proud, y1);
    g(p0[0], p0[2]).grid(2, 2, [...p0, ...p1, ...p2, ...p3], { flip: -tz * nx + tx * nz < 0 });
  };
  return {
    at, tangent, inward,
    slab(kind, s, len, y0, y1, proud, cast = false) { box((x, z) => ctx.kit.surface(kind, x, z, cast), s, len, y0, y1, proud); },
    plate(kind, s, len, y0, y1, proud) { quad((x, z) => ctx.kit.surface(kind, x, z, false), s, len, y0, y1, proud); },
    glow(c, s, len, y0, y1, proud) { quad((x, z) => ctx.kit.emissive(c[0], c[1], x, z), s, len, y0, y1, proud); },
  };
}

export function buildNotch(sw: Sw): void {
  const { ctx, prof } = sw;
  const rnd = ctx.rng('spillway:notch');
  const dens = ctx.q.density;
  const full = dens >= 0.7;
  const lite = dens < 0.45; // low keeps the big forms and the lights, and drops the small trim
  const water = prof.water(1380);
  const pierBase = PLATEAU - water;
  const top = CREST_Y - 2.5 - water;

  for (const side of [1, -1] as const) {
    const W = face(sw, side);

    // ---- buttress pilasters: wet dark foot, concrete shaft, corbel at the pier base, slimmer shaft to the cornice ----------------
    for (const s of BUTTRESS) {
      W.slab('darkConcrete', s, 3.1, -1.5, 2.4, 0.5, true);
      if (!lite) W.slab('rustSteel', s, 3.15, 2.4, 2.9, 0.52);
      W.slab('concrete', s, 2.3, 2.9, pierBase - 1.2, 0.42, true);
      W.slab('concrete', s, 3.4, pierBase - 1.2, pierBase + 0.9, 0.62, true);
      W.slab('concrete', s, 1.8, pierBase + 0.9, top, 0.5, true);
      // wet shadow gaps either side so the shafts stand off the wall in flat storm light
      if (!lite) for (const d of [-1.45, 1.45]) W.plate('darkConcrete', s + d, 0.4, 2.9, pierBase - 1.2, 0.07);
      if (!lite) W.slab('darkConcrete', s, 2.4, top - 1.2, top, 0.66);
      // sodium flood on the corbel, throwing down the shaft
      if (!lite) W.slab('paintedSteel', s, 1.2, pierBase - 2.2, pierBase - 1.5, 0.85);
      W.glow(EMI.amber, s, 0.9, pierBase - 2.5, pierBase - 2.2, 0.87);
    }

    // ---- per bay between pilasters ----------------------------------------------------------------------------------------------
    for (let i = 0; i + 1 < BUTTRESS.length; i++) {
      const sa = BUTTRESS[i]! + 1.4;
      const sb = BUTTRESS[i + 1]! - 1.4;
      const sm = (sa + sb) / 2;
      const len = sb - sa;

      // the pier numeral (painted by the dam) keeps its bay clear above the pier base
      const numeralBay = sa < NUMERAL_S && sb > NUMERAL_S;

      // two galleries: ledge, recess band, window row, handrail
      for (const [g, y] of [[0, 13], [1, pierBase + 12]] as const) {
        if (g === 1 && numeralBay) continue;
        W.slab('concrete', sm, len + 0.5, y - 0.55, y, 0.55, true);
        W.plate('carbon', sm, len, y, y + 2.7, 0.06);
        if (!lite) W.slab('concrete', sm, len + 0.5, y + 2.7, y + 3.15, 0.35);
        const panes = full ? 5 : 3;
        for (let k = 0; k < panes; k++) {
          const s = sa + ((k + 0.5) / panes) * len;
          const w = (len / panes) * 0.62;
          if (rnd() < 0.24) W.plate('paintedSteel', s, w, y + 0.9, y + 2.3, 0.11);
          else W.glow(rnd() < 0.2 ? EMI.flood : EMI.amber, s, w, y + 1.05, y + 2.2, 0.11);
          if (full) W.plate('paintedSteel', s + w * 0.74, 0.22, y, y + 2.7, 0.14);
        }
        if (lite) continue;
        W.slab(g === 0 ? 'hazard' : 'paintedSteel', sm, len, y + 1.0, y + 1.1, 0.54);
        const posts = full ? 5 : 3;
        for (let k = 0; k <= posts; k++) W.plate('paintedSteel', sa + (k / posts) * len, 0.12, y, y + 1.05, 0.57);
      }

      // drain outlet under the lower gallery: collar, dark bore, the stain it bleeds; every other one is running
      const sd = sa + len * (0.3 + 0.4 * rnd());
      const yd = 6.6 + rnd() * 2.4;
      W.slab('rustSteel', sd, 1.7, yd - 0.85, yd + 0.85, 0.3);
      W.slab('carbon', sd, 1.1, yd - 0.55, yd + 0.55, 0.34);
      if (!lite) W.slab('paintedSteel', sd, 2.1, yd + 0.85, yd + 1.1, 0.42);
      W.plate('rustSteel', sd, 1.2, yd - 3.4, yd - 0.85, 0.06);
      W.plate('rustSteel', sd + 0.15, 0.55, 0.2, yd - 3.4, 0.065);
      if ((i + (side > 0 ? 0 : 1)) % 2 === 0) {
        const m = W.at(sd, 0.3, yd - 0.45);
        const [nx, nz] = W.inward(sd);
        const [tx, tz] = W.tangent(sd);
        const drop = yd - 0.5;
        const rows = spillRows(m[0], m[1], m[2], nx, nz, drop, 0.3 / Math.sqrt((2 * drop) / 9.81), 0.8, full ? 8 : 5);
        sw.water.fall(rows, tx, tz, [nx, 0.2, nz], 0.55, 0.5, 0);
        sw.patches.patch(m[0] + nx * 0.8, prof.water(sd) + 0.2, m[2] + nz * 0.8, nx, nz, 2.0, sd * 0.13);
      }

      // pour courses and the long rain stains that run off both ledges
      for (const y of lite ? [19.5, pierBase + 23] : [19.5, 24, pierBase + 5.5, pierBase + 23, pierBase + 31]) W.plate('darkConcrete', sm, len + 0.4, y, y + 0.24, 0.08);
      for (let k = 0; k < (full ? 3 : 1); k++) {
        const s = sa + rnd() * len;
        const upper = k === 1;
        const y1 = upper ? pierBase + 11.4 : 12.4;
        W.plate(k === 2 ? 'rustSteel' : 'darkConcrete', s, 0.25 + rnd() * 0.5, y1 - 3 - rnd() * (upper ? 7 : 6), y1, 0.055 + k * 0.006);
      }
      // slit windows high on the pier face
      for (const y of [pierBase + 19, pierBase + 27]) {
        if (numeralBay && y < pierBase + 22) continue;
        for (let k = 0; k < (full ? 3 : 2); k++) {
          const s = sa + ((k + 0.5) / (full ? 3 : 2)) * len;
          W.plate('paintedSteel', s, 0.95, y - 0.25, y + 2.75, 0.11);
          if (rnd() < 0.62) W.glow(EMI.amber, s, 0.42, y, y + 2.5, 0.15);
          else W.plate('carbon', s, 0.42, y, y + 2.5, 0.15);
        }
      }
    }
    // marker lamps just above the water so the route edge reads at speed
    for (let s = PIER.s0 + 10; s < 1418; s += full ? 6.2 : 12.4) {
      if (BUTTRESS.some((b) => Math.abs(b - s) < 2.2)) continue;
      W.glow(EMI.amber, s, 1.3, 3.2, 3.5, 0.11);
      if (!lite) W.slab('rustSteel', s, 1.6, 3.5, 3.66, 0.2);
    }
  }
}
