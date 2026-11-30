/**
 * THE LIFT EXIT / FINAL RUN (spline s 4600 -> 4680): where the round vortex conduit becomes the vaulted Upper Intake start tunnel
 * (+72 m) the boats scream through before the finish gantry (startGantry.ts owns the gantry itself).
 *
 *   lip         a heavy concrete lip ring thickening the portal, with a hazard-stripe ring on its face
 *   signage     an illuminated "UPPER INTAKE" board on a wall-to-wall truss gantry hung high above the lane, with chasing
 *               chevrons, an altitude plate (+72) and amber lamp heads
 *   lamps       cyan reveal ring and a ring of amber / cyan lamps around the portal
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import type { OutflowReg } from './outflowReg';
import { Pose, Section, blockText } from './outflowKit';

export function buildFinal(ctx: BuildContext, _reg: OutflowReg): void {
  const shell = ctx.terrain.tunnels.find((t) => t.def.kind === 'intake' && t.def.branch === 0 && t.def.s0 > 4000);
  if (!shell) return;
  const sec = new Section(ctx, shell);
  const s0 = shell.def.s0;
  const K = (kind: Parameters<typeof ctx.kit.surface>[0], cast = true) => ctx.kit.surface(kind, sec.x, sec.z, cast);
  const E = (c: string, i: number) => ctx.kit.emissive(c, i, sec.x, sec.z);

  // portal lip: a low-relief concrete band hugging the vault (nothing may stand in the final run's cross-section), a hazard
  // stripe ring on its face and a cyan reveal; the "heavy" look comes from width and contrast, not from protrusion
  sec.fill(s0 + 1.8);
  sec.band(K('concrete'), 0, 1, 3.4, 0.0, 0.32, 22);
  sec.fill(s0 + 0.15);
  const n = 28;
  for (let i = 0; i < n; i++) {
    sec.band(K(i % 2 ? 'rubber' : 'hazard', false), 0.02 + (0.96 * i) / n, 0.02 + (0.96 * (i + 1)) / n, 0.9, 0.03, 0, 1);
  }
  sec.fill(s0 + 3.7);
  sec.band(E('#00F0FF', 3.4), 0.02, 0.98, 0.18, 0.4, 0, 22);

  // lamp ring: flush emissive lamps along the lip
  const p = new THREE.Vector3();
  const nn = new THREE.Vector3();
  for (let i = 1; i < 13; i++) {
    sec.fill(s0 + 3.7);
    sec.at(i / 13, p, nn);
    p.addScaledVector(nn, 0.3);
    ctx.kit.emissive(i % 2 ? '#ff9b26' : '#00F0FF', i % 2 ? 6 : 3.4, p.x, p.z).boxAt(p.x, p.y, p.z, 0.4, 0.4, 0.4);
  }

  // signage gantry in the conduit just before the exit (the intake agent dresses the tunnel side of this portal): truss from
  // wall to wall at ~16.5 m above the water, board hanging below it, facing the boats climbing out of the lift
  const vshell = ctx.terrain.tunnels.find((t) => t.def.kind === 'vortex' && t.def.branch === 0);
  if (!vshell) return;
  const vs = new Section(ctx, vshell);
  const sg = vshell.def.s1 - 30;
  vs.fill(sg);
  const fl = vs.fracAtHeight(-1, 16.5);
  const fr = vs.fracAtHeight(1, 16.5);
  if (fl < 0 || fr < 0) return;
  const pl = new THREE.Vector3();
  const pr = new THREE.Vector3();
  vs.at(fl, pl, nn);
  vs.at(fr, pr, nn);
  const f = ctx.frame(0, sg, 0, 0);
  const mid = pl.clone().add(pr).multiplyScalar(0.5);
  const span = pl.distanceTo(pr);
  const G = new Pose(ctx, mid.x, mid.y, mid.z, f.yaw);
  const steel = G.surf('paintedSteel');
  const dark = G.surf('darkConcrete');
  const rust = G.surf('rustSteel', false);
  const cyan = G.emi('cyan');
  const amber = G.emi('amber');
  const half = span / 2;
  // top and bottom chords with zig-zag bracing
  const nb = Math.max(8, Math.round(span / 3));
  for (let i = 0; i < nb; i++) {
    const x0 = -half + (span * i) / nb;
    const x1 = -half + (span * (i + 1)) / nb;
    G.beam(steel, [x0, 1.1, 0], [x1, 1.1, 0], 0.35);
    G.beam(steel, [x0, -1.1, 0], [x1, -1.1, 0], 0.35);
    G.beam(rust, [x0, i % 2 ? -1.1 : 1.1, 0], [x1, i % 2 ? 1.1 : -1.1, 0], 0.22);
  }
  for (const sx of [-1, 1]) G.box(dark, sx * (half - 0.3), 0, 0, 1.4, 3.2, 1.4);
  // board: dark plate with block lettering and a cyan frame, hung on rods
  const bw = Math.min(span - 9, 31);
  const cell = bw / 72;
  G.box(dark, 0, -4.4, 0.35, bw, 6.4, 0.7);
  G.box(cyan, 0, -4.4 + 3.4, 0.74, bw, 0.22, 0.12);
  G.box(cyan, 0, -4.4 - 3.4, 0.74, bw, 0.22, 0.12);
  blockText(G, cyan, 'UPPER INTAKE', 0, -4.2, 0.78, cell, 0.3);
  for (const x of [-bw * 0.4, 0, bw * 0.4]) G.beam(rust, [x, 1.0, 0.1], [x, -1.4, 0.3], 0.14);
  // altitude plates and amber lamp heads either side of the board
  for (const sx of [-1, 1]) {
    const cx = sx * (bw / 2 + 3.5);
    G.box(dark, cx, -4.4, 0.35, 3.8, 6.4, 0.7);
    blockText(G, amber, '+72', cx, -4.2, 0.78, 0.3, 0.3);
    G.box(amber, sx * (half - 1.5), -0.5, 0.8, 0.8, 0.5, 0.5);
  }
  const lp = G.pt(0, -8.5, 3, new THREE.Vector3());
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#2fe8ff', intensity: 700, distance: 50 });
  ctx.lights.add({ x: lp.x, y: lp.y + 5, z: lp.z - 20, color: '#ffa030', intensity: 600, distance: 50 });
}
