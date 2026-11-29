/**
 * The Inner Temple Run (branch 1): a narrow, straight line through ruins, now on an open shelf (wall 'soft'). Both banks are
 * lined by a narrow stepped marble quay (it also retains the raised water). Standing on it: square colonnade piers (full,
 * snapped, one lying beside the lane), each with a pennant pole, bracketed lanterns, votive tables, amphorae and rubble;
 * corbel stones flank the scaffold bridge (the destructible and the Crimson core are built elsewhere); a pair of tall piers at
 * s 350 carries a fallen colonnade shaft across the lane >= 12 m above the water. Small arches span the lane (broken crowns,
 * cantilevered arms, an intact sanctum gate over the core with a hanging lantern). Islets beside the lane hold votive offerings,
 * trees and the aedicula that shrines the Crimson core. The lane itself stays clear: nothing leaves the banks except overhead.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import type { ClothPlacement } from '../kit/fx';
import { buildArch, type ArchSpec } from './colonnadeArches';
import { entablature, lyingShaft, squarePier, standingColumn } from './colonnadeColumns';
import { cypress, olive } from './colonnadeFlora';
import { buildIslet } from './colonnadeIslets';
import { LF, type Shared, TAU, rod, rr } from './colonnadeKit';
import { QUAY_FLOOR, buildQuayShape, type Quay, type QuayStation } from './colonnadeQuay';
import { addLight, amphora, brazier, fire, lantern, plinth, rubble, statue, votive } from './colonnadeProps';
import { spotAt } from './colonnadeSeabed';

const V = new THREE.Vector3();

/** The generic terrain walls this branch in as a 60 m gorge (wall 'hard'): the ruins are arches that spring from the cliffs. */
const B_ARCHES: readonly ArchSpec[] = [
  { branch: 1, s: 78, spring: 11.5, rise: 6.5, depth: 3.4, ring: 1.6, pier: 1.8, variant: 'crown', gap: 0.5, columns: false, ivy: true, statues: null, pads: false },
  { branch: 1, s: 140, spring: 12, rise: 7, depth: 3.6, ring: 1.7, pier: 1.9, variant: 'oneSide', keep: -1, gap: 0.55, columns: false, ivy: true, statues: null, pads: false },
  { branch: 1, s: 262, spring: 12.5, rise: 7, depth: 3.8, ring: 1.8, pier: 1.9, variant: 'intact', columns: false, ivy: false, statues: null, pads: false },
  { branch: 1, s: 322, spring: 11.5, rise: 6.5, depth: 3.4, ring: 1.6, pier: 1.8, variant: 'stubs', columns: false, ivy: true, statues: null, pads: false },
  { branch: 1, s: 384, spring: 12, rise: 7, depth: 3.6, ring: 1.7, pier: 1.9, variant: 'intact', columns: false, ivy: true, statues: null, pads: false },
  { branch: 1, s: 438, spring: 11.5, rise: 6, depth: 3.2, ring: 1.5, pier: 1.8, variant: 'arm', keep: 1, gap: 0.5, columns: false, ivy: false, statues: null, pads: false },
];

interface PierSpec { s: number; side: 1 | -1 | 0; state: 'full' | 'broken' | 'fallen'; w: number; h: number; forced?: boolean; corbels?: boolean }

const PIERS: readonly PierSpec[] = [
  { s: 52, side: 1, state: 'full', w: 1.8, h: 10 },
  { s: 112, side: -1, state: 'full', w: 1.8, h: 11.5 },
  { s: 180, side: 1, state: 'broken', w: 1.9, h: 11 },
  { s: 214, side: 0, state: 'full', w: 2.1, h: 10.5, forced: true, corbels: true },
  { s: 248, side: -1, state: 'full', w: 1.8, h: 9.5 },
  { s: 288, side: 1, state: 'fallen', w: 1.9, h: 8.5 },
  { s: 350, side: 0, state: 'full', w: 2.2, h: 12.5, forced: true },
  { s: 418, side: -1, state: 'broken', w: 1.8, h: 10 },
];

function stationAt(q: Quay, s: number): QuayStation | null {
  let best: QuayStation | null = null;
  for (const st of q.stations) if (!best || Math.abs(st.s - s) < Math.abs(best.s - s)) best = st;
  return best && Math.abs(best.s - s) < 8 && best.dMax >= 6.4 ? best : null;
}

const D_PIER = 5.6;

export function buildInnerRun(sh: Shared): void {
  const { ctx, out } = sh;
  const rnd = ctx.rng('colonnade:inner');
  const detail = sh.detail;
  const info = ctx.spline.branchInfo(1);
  B_ARCHES.forEach((spec, i) => buildArch(sh, spec, ctx.rng(`colonnade:barch:${i}`), 300 + i * 11));

  const quays = {
    '-1': buildQuayShape(sh, -1, 30, info.length - 20, 40, { branch: 1, maxD: 8.6, step: 6 }),
    '1': buildQuayShape(sh, 1, 30, info.length - 20, 41, { branch: 1, maxD: 8.6, step: 6 }),
  } as Record<string, Quay>;

  const br = out.surf('bronze');
  const cloth: ClothPlacement[] = [];
  const palettes: Array<[string, string]> = [['#1fb8c9', '#f1d36b'], ['#c4412f', '#f4e9c8'], ['#f1d36b', '#1b6f8f']];
  const caps: Array<{ side: 1 | -1; x: number; y: number; z: number; yaw: number; s: number }> = [];
  let k = 0;
  for (const spec of PIERS) {
    const sides: Array<1 | -1> = spec.side === 0 ? [-1, 1] : [spec.side];
    for (const side of sides) {
      const st = stationAt(quays[String(side)]!, spec.s);
      if (!st) continue;
      const u = side * (st.hw + D_PIER);
      const x = st.cx + st.rx * u;
      const z = st.cz + st.rz * u;
      if (!sh.occ.free(x, z, 1.4)) continue;
      const y0 = st.we + QUAY_FLOOR;
      const F = new LF(x, y0, z, st.yaw);
      sh.occ.add(x, z, 2.4);
      let topH = spec.h;
      if (spec.state === 'full') squarePier(out, F, spec.w, spec.h, 60 + k, 0);
      else if (spec.state === 'broken') {
        const miss = rr(rnd, 0.35, 0.55);
        squarePier(out, F, spec.w, spec.h, 60 + k, miss);
        topH = spec.h * (1 - miss);
      } else {
        // toppled beside the lane, parallel to it, on the quay floor
        squarePier(out, new LF(x, y0 + spec.w * 0.66, z + st.rz * 0, st.yaw, Math.PI / 2, 0), spec.w, Math.min(spec.h, 8.2), 60 + k, 0.1);
        topH = 0;
        // the cap block that came down with it
        out.surf('marble').box(F.m(0, 0.4, 3.0, spec.w * 1.5, 0.45, spec.w * 1.5, 0.3));
      }
      if (topH > 0) caps.push({ side, x, y: y0 + topH, z, yaw: st.yaw, s: st.s });
      // lantern on a bracket reaching toward the lane (stays outside the channel edge), pennant pole on the cap
      if (topH > 6) {
        const yb = y0 + Math.min(5.4, topH - 2.6);
        rod(br, F.base, 0, yb, 0, -side * 2.9, yb, 0, 0.05, 0.04, 5);
        lantern(out, F.child(-side * 2.9, yb - 0.1, 0), detail);
        if (k % 2 === 0) {
          F.point(-side * 2.9, yb - 0.9, 0, V);
          addLight(sh, V.x, V.y, V.z, '#ffc870', 230, 26, k * 1.9);
        }
        if (spec.state === 'full') {
          const poleTop = y0 + topH + 4.0;
          rod(br, F.base, 0, topH + 0.7, 0, 0, poleTop - y0, 0, 0.06, 0.04, 5);
          const pal = palettes[k % palettes.length]!;
          cloth.push({
            x, y: poleTop, z, yaw: Math.atan2(-st.rz * side, st.rx * side), width: 1.9, height: 3.4, colorA: pal[0], colorB: pal[1],
            stripes: 4, flutter: 0.9, phase: k * 1.3,
          });
        }
      }
      // corbels flanking the scaffold bridge: stone brackets reaching toward the lane edge at 5.3 m
      if (spec.corbels && topH > 8) {
        const lime = out.surf('limestone');
        lime.box(F.m(-side * 1.9, 5.3, 0, 1.9, 0.5, 1.5));
        lime.box(F.m(-side * 1.6, 4.85, 0, 1.2, 0.5, 1.2));
      }
      // votive offerings, amphorae and rubble on the quay floor beside the pier
      if (k % 3 === 0) votive(out, F.child(-side * 0.2, 0, 2.6, side > 0 ? Math.PI / 2 : -Math.PI / 2), rnd, detail);
      else if (k % 3 === 1) for (let a = 0; a < 2; a++) amphora(out, F.child(side * 0.4 + a * 0.4, 0.22, -2.2 + a * 0.5, rnd() * 3, Math.PI / 2, 0), detail);
      else rubble(out, F.child(0, 0, 2.4), rnd, 1.3, Math.round(3 * sh.density) + 2, 'marble');
      k++;
    }
  }

  // fallen colonnade shaft bridging the lane: two ragged halves, each resting on a tall pier, wedged together mid-lane
  const left = caps.find((c) => c.side < 0 && Math.abs(c.s - 350) < 8);
  const right = caps.find((c) => c.side > 0 && Math.abs(c.s - 350) < 8);
  if (left && right) {
    const R = 1.1;
    const yL = left.y + 0.78 + R * 0.95;
    const yR = right.y + 0.78 + R * 0.95;
    const mx = (left.x + right.x) / 2;
    const mz = (left.z + right.z) / 2;
    const yM = Math.min(yL, yR) - 1.3;
    const half = (c: { x: number; z: number }, yEnd: number, off: number): void => {
      const dx = mx - c.x;
      const dz = mz - c.z;
      const hl = Math.hypot(dx, dz) - off;
      const pitch = Math.atan2(yEnd - yM, hl);
      const F = new LF(c.x, yEnd, c.z, Math.atan2(dx, dz), pitch, 0);
      lyingShaft(out, F, R, 0, 0, 0.3, Math.hypot(hl, yEnd - yM) - 0.2, 770 + Math.round(off * 10), detail, { ragged: true, taperFrom: off > 0 ? 0.5 : 0, taperTo: off > 0 ? 1 : 0.5 });
    };
    half(left, yL, 0);
    half(right, yR, 1.0);
  }

  // islets beside the lane: votive offerings, trees and the aedicula that shrines the Crimson core
  const smp = createTrackSample();
  const spots: Array<{ s: number; side: 1 | -1; kind: 'votive' | 'shrine' | 'grove' | 'rubble' }> = [
    { s: 100, side: -1, kind: 'votive' }, { s: 262, side: 1, kind: 'shrine' }, { s: 196, side: -1, kind: 'grove' }, { s: 404, side: 1, kind: 'rubble' },
  ];
  spots.forEach((sp, i) => {
    if (sh.lite && i % 2 === 1 && sp.kind !== 'shrine') return;
    const f = ctx.frame(1, sp.s, 0, 0);
    ctx.spline.sampleAt(1, sp.s, 0, smp);
    const u = sp.side * (smp.halfWidth + (sp.kind === 'shrine' ? 18 : 16));
    const x = f.cx + f.rx * u;
    const z = f.cz + f.rz * u;
    const big = sp.kind === 'shrine';
    const top = smp.cy + 1.0;
    const isl = buildIslet(sh, {
      x, z, yaw: f.yaw, rx: big ? 6 : 4.6, rz: big ? 7.5 : 6.2, top, water: smp.cy, seed: 620 + i, margin: 1.6, topMat: 'limestone',
      slopeMat: 'sand', plateau: 0.78, res: 0.7, small: true,
    });
    if (!isl) return;
    sh.occ.add(x, z, 6);
    const F = new LF(x, top, z, f.yaw);
    if (sp.kind === 'shrine') {
      const mar = out.surf('marble');
      mar.box(F.m(0, 0.25, 0, 7, 0.7, 8.4));
      // the aedicula faces the lane (-side): columns on the lane side, statue behind
      const fl = -sp.side;
      for (const dz of [-2.4, 2.4]) standingColumn(out, F.child(fl * 1.6, 0.6, dz), { R: 0.62, H: 6.4, seed: 640, full: false }, detail);
      entablature(out, F.child(fl * 1.6, 7.0, 0, Math.PI / 2), 4.4, 0.55, detail);
      mar.prism(F.m(fl * 1.6, 8.6, 0, 1, 1, 1, Math.PI / 2), [-2.7, 0, 2.7, 0, 0, 1.5], 1.4);
      plinth(out, F.child(-fl * 0.6, 0.6, 0), 1.3, 1.0);
      statue(out, F.child(-fl * 0.6, 1.6, 0, fl * Math.PI / 2), 2.8, 'robed', rnd, detail);
      for (const dz of [-3.4, 3.4]) {
        brazier(out, F.child(fl * 3.0, 0.6, dz), { scale: 1.0, glow: 4.2 }, detail);
        if (dz < 0) { F.point(fl * 3.0, 0, dz, V); fire(sh, V.x, top + 0.6 + 1.2, V.z, 1.0, true, i); }
      }
    } else if (sp.kind === 'votive') {
      votive(out, F.child(0, 0, 0, rnd() * TAU), rnd, detail);
      for (let a = 0; a < 2; a++) amphora(out, F.child(1.5 + a * 0.45, 0.22, 0.8 + a * 0.3, rnd() * 3, Math.PI / 2, 0), detail);
      cypress(out, F.child(-2.0, -0.1, -1.6), rr(rnd, 8, 11), rnd, detail);
    } else if (sp.kind === 'grove') {
      olive(out, F.child(0.8, -0.1, 0.6, rnd() * TAU), 1.1, rnd, detail, 880);
      cypress(out, F.child(-1.8, -0.1, -1.8), rr(rnd, 9, 12), rnd, detail);
      votive(out, F.child(2.0, 0, -1.6, 1.2), rnd, detail);
    } else {
      rubble(out, F, rnd, 2.8, Math.round(6 * sh.density) + 2, 'marble');
      for (let a = 0; a < 3; a++) amphora(out, F.child(-1.4 + a * 0.5, 0.22, 1.2 + (a % 2) * 0.4, rnd() * 3, Math.PI / 2, 0), detail);
      cypress(out, F.child(1.6, -0.1, -1.6), rr(rnd, 8, 11), rnd, detail);
    }
  });

  if (cloth.length > 0) {
    const mesh = ctx.fx.clothBatch(cloth);
    mesh.userData['nonSolid'] = true;
    ctx.root.add(mesh);
    sh.disposers.push(() => { mesh.removeFromParent(); mesh.geometry.dispose(); });
  }

  // drowned relics on the lane floor (capped 1.6 m under the water): glowing braziers and amphorae
  for (let i = 0; i < 4; i++) {
    const sp = spotAt(sh, 1, rr(rnd, 60, 440), rr(rnd, -7, 7));
    if (!sp || sp.cap < 1.4) continue;
    if (i % 2 === 0) {
      brazier(out, new LF(sp.x, sp.y, sp.z, rnd() * TAU), { scale: Math.min(0.95, sp.cap / 1.35), glow: 7.5 }, detail);
      addLight(sh, sp.x, sp.y + 1.2, sp.z, '#ff9440', 300, 18, i * 2.1);
    } else for (let a = 0; a < 3; a++) amphora(out, new LF(sp.x + a * 0.6, sp.y + 0.22, sp.z + (a % 2) * 0.5, rnd() * 3, Math.PI / 2, 0), detail);
  }
}
