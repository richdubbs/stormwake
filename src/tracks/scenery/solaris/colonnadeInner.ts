/**
 * The Inner Temple Run (branch 1): a narrow, straight line through ruins. The generic terrain walls this branch in with sheer
 * cliffs that start at the channel edge, so there is no bank to stand on: the ruin is built from arches that spring out of the
 * gorge walls and span the lane >= 10 m up (broken crowns, cantilevered arms, spring stubs, intact sanctum gates with hanging
 * lanterns), pennants on bronze poles that reach out of the walls 14 m above the water, votive lanterns on wall brackets and
 * relics on the drowned lane floor (glowing braziers, amphorae). The scaffold bridge and the Crimson core are built elsewhere.
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../core/types';
import type { ClothPlacement } from '../kit/fx';
import { buildArch, type ArchSpec } from './colonnadeArches';
import { LF, type Shared, TAU, rod, rr } from './colonnadeKit';
import { addLight, amphora, brazier, lantern } from './colonnadeProps';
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

export function buildInnerRun(sh: Shared): void {
  const { ctx, out } = sh;
  const rnd = ctx.rng('colonnade:inner');
  const detail = sh.detail;
  B_ARCHES.forEach((spec, i) => buildArch(sh, spec, ctx.rng(`colonnade:barch:${i}`), 300 + i * 11));

  // pennants on bronze poles that reach out from the gorge walls 14 m above the water (cloth bottom >= 10.8 m)
  const smp = createTrackSample();
  const cloth: ClothPlacement[] = [];
  const palettes: Array<[string, string]> = [['#1fb8c9', '#f1d36b'], ['#c4412f', '#f4e9c8'], ['#f1d36b', '#1b6f8f']];
  const info = ctx.spline.branchInfo(1);
  const br = out.surf('bronze');
  let k = 0;
  for (let s = 56; s <= Math.min(info.length - 30, 450); s += 40 / Math.max(0.6, sh.density)) {
    const side: 1 | -1 = k % 2 === 0 ? -1 : 1;
    const f = ctx.frame(1, s, 0, 0);
    ctx.spline.sampleAt(1, s, 0, smp);
    const hw = smp.halfWidth;
    const yP = smp.cy + 14.2;
    const uIn = side * (hw + 2.0);
    const uOut = side * (hw - 3.4);
    const ax = f.cx + f.rx * uIn;
    const az = f.cz + f.rz * uIn;
    const bx = f.cx + f.rx * uOut;
    const bz = f.cz + f.rz * uOut;
    rod(br, new LF().base, ax, yP, az, bx, yP, bz, 0.09, 0.06, 5);
    br.sphere(new LF(bx, yP, bz).m(0, 0, 0, 0.16), 5, 3);
    const pal = palettes[k % palettes.length]!;
    cloth.push({
      x: bx, y: yP - 0.15, z: bz, yaw: Math.atan2(-f.tz, f.tx), width: 2.0, height: 3.2, colorA: pal[0], colorB: pal[1], stripes: 4,
      flutter: 0.9, phase: k * 1.3,
    });
    // a votive lantern on a short bracket on the wall face above the water (outside the channel edge)
    if (k % 2 === 1) {
      const wx = f.cx + f.rx * side * (hw + 0.45);
      const wz = f.cz + f.rz * side * (hw + 0.45);
      const yb = smp.cy + 5.6;
      const Fl = new LF(wx, yb, wz, f.yaw);
      br.box(Fl.m(0, 0.05, 0, 0.9, 0.08, 0.08));
      lantern(out, Fl.child(0, 0, 0), detail);
      Fl.point(0, -0.7, 0, V);
      addLight(sh, V.x, V.y, V.z, '#ffc870', 230, 26, k * 1.9);
    }
    k++;
  }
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
