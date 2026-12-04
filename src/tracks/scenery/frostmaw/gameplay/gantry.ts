/**
 * FROSTMAW FJORD start / finish and start lights. The finish: two painted harbor-steel lattice masts on stone piers carrying a
 * deep box girder with snow on it, a lit chequered finish board, lanterns, signal flags and two soft floodlights. The start
 * lights: a slim painted truss just ahead of the front grid row with a dark navy lamp housing, five domed ribbed lenses facing the
 * boats, each deep under its own hood.
 *
 * Bus (as the shared gantry): 'countdown' 3, 2, 1 lights two, four and five red lamps, 0 turns all green for 2.5 s;
 * 'race:start', 'race:over' as shared. On 'finish' and 'lap' the finish board swells brighter once and eases back (no strobe).
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { createInstanced, Owner } from '../../dynamic/gameplayKit';
import { LFrame } from '../../dynamic/propGeo';
import { xf } from '../../kit/GeoBuilder';
import type { ClothPlacement } from '../../kit/fx';
import type { DynamicPart, SceneryModule } from '../../kit/types';
import { newUniform } from '../../ironvale/gorgeFx';
import { PAL, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { boulder, icicleAt } from '../shapes';
import { KitOut } from './out';
import { girder, lite, mast, member, type At } from './truss';

const GO_SECONDS = 2.5;
/** Radius of a start lamp's lens (m). */
const LENS_R = 1.04;

function boardMaterial(swell: { value: number }, cols: number, rows: number): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:finishBoard';
  m.side = THREE.DoubleSide;
  const uv: Node = T.uv();
  const cell: Node = T.floor(uv.x.mul(cols)).add(T.floor(uv.y.mul(rows))).mod(2);
  const k: Node = swell as unknown as Node;
  const inset: Node = T.smoothstep(0.0, 0.06, T.min(T.fract(uv.x.mul(cols)), T.fract(uv.y.mul(rows))));
  m.colorNode = T.mix(T.vec3(0.02, 0.05, 0.09), T.vec3(0.78, 0.92, 1.0), cell.mul(inset)).mul(k.mul(0.9).add(1.0));
  return m;
}

export const buildFrostStartGantry: SceneryModule = (ctx) => {
  const owner = new Owner();
  const rnd = ctx.rng('frost:gantry');

  // ── the finish gantry on the line ──
  const f = ctx.frame(0, 0, 0, 0);
  const P = Math.max(10, f.halfWidth - 1.2);
  const F = new LFrame(f.x, f.y, f.z, f.yaw);
  const at: At = (u, h, a) => F.point(u, h, a, new THREE.Vector3());
  const out = new KitOut(ctx, f.x, f.z);
  const H = 15.5;
  for (const sd of [-1, 1] as const) {
    const water = ctx.frame(0, 0, sd * (P + 2.6), 0).y - f.y;
    const pier = out.terrain('concrete', f.y + water);
    pier.cyl(F.m(sd * (P + 2.6), water - 5, 0, 1, 1, 1, Math.PI / 8), 3.9, 3.4, 6.4, 8, 'top');
    pier.cyl(F.m(sd * (P + 2.6), water + 1.4, 0, 1, 1, 1, Math.PI / 8), 3.55, 3.4, 0.45, 8, 'top');
    mast(out.paint('red'), out.paint('white'), at, sd * (P + 2.6), 0, water + 1.8, H + 2.6, 1.7, 1.15, lite(ctx.quality) ? 3 : 6);
    const top = at(sd * (P + 2.6), H + 3.7, 0);
    lantern({ frame: out.paint('steel'), glow: out.glow(PAL.blaze, 3.4) }, top.x, top.y, top.z, 0.7, f.yaw);
    ctx.lights.add({ x: top.x, y: top.y + 0.5, z: top.z, color: PAL.blaze, intensity: 300, distance: 50, pulse: slowPulse(0.1, sd) });
    for (const h of [3.6, 8.4]) {
      const p = at(sd * (P + 0.6), h, 1.9);
      lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.2) }, p.x, p.y, p.z, 0.42, f.yaw);
    }
    boulder(out.terrain('plaster', -1000), F.m(sd * (P + 4.4), water + 1.7, -1.4, 1.6, 0.5, 1.5), 60 + sd, 0.3);
  }
  girder(out.paint('yellow'), out.paint('steel'), at, -P - 2.6, P + 2.6, H, 2.4, 2.2, lite(ctx.quality) ? 9 : Math.max(12, Math.round(P / 2)));
  // the chequered board hangs on the girder's face, lit and calm
  const swell = newUniform(0);
  const bw = Math.min(26, P * 1.05);
  const board = new THREE.Mesh(owner.geo(new THREE.PlaneGeometry(bw, 2.1)), owner.mat(boardMaterial(swell, Math.round(bw / 0.7), 3)));
  board.name = 'gantry:board';
  board.position.copy(at(0, H + 1.2, 1.32));
  board.rotation.y = f.yaw;
  owner.obj(board, ctx.root);
  // short separate lamps round the board (a continuous bright rim lay on the water below as a patch of dotted glints)
  const rim = out.glow(PAL.lantern, 1.7);
  const studs = Math.round(bw / 2.6);
  for (let i = 0; i <= studs; i++) {
    const u = -bw / 2 + (bw * i) / studs;
    rim.box(F.m(u, H + 2.34, 1.34, 0.42, 0.14, 0.1));
    rim.box(F.m(u, H + 0.06, 1.34, 0.42, 0.14, 0.1));
  }
  out.paint('navy').box(F.m(0, H + 1.2, 1.22, bw + 0.7, 2.55, 0.14));
  const frost = ctx.kit.custom(shared(ctx).ice, f.x, f.z, false);
  for (let u = -P; u < P; u += 1.4 + rnd() * 2.8) {
    const p = at(u, H - 0.16, (rnd() < 0.5 ? -1 : 1) * 1.1);
    const len = 0.3 + rnd() * rnd() * 1.3;
    icicleAt(frost, p.x, p.y, p.z, 0.07 + len * 0.07, len, 4);
  }
  // signal flags between the board and the masts, floodlights under the girder
  const flags: ClothPlacement[] = [];
  for (const sd of [-1, 1] as const) {
    for (let k = 0; k < 3; k++) {
      const p = at(sd * (bw / 2 + 2.2 + k * 2.3), H + 4.3, 0);
      member(out.paint('steel'), p.x, p.y - 2, p.z, p.x, p.y + 0.15, p.z, 0.1);
      flags.push({ x: p.x, y: p.y, z: p.z, yaw: f.yaw, width: 1.2, height: 1.5, colorA: k % 2 ? '#e06a1e' : '#2b6fa8', colorB: '#dfe9f2', stripes: 3, flutter: 0.8 });
    }
    const lampAt = at(sd * P * 0.55, H - 0.55, 0);
    out.paint('steel').box(F.m(sd * P * 0.55, H - 0.4, 0, 1.5, 0.6, 1.1));
    out.glow(PAL.work, 4.5).box(F.m(sd * P * 0.55, H - 0.74, 0, 1.2, 0.12, 0.85));
    ctx.lights.add({ x: lampAt.x, y: lampAt.y - 0.4, z: lampAt.z, color: PAL.work, intensity: 900, distance: 60, spot: { dx: 0, dy: -1, dz: 0, angle: 0.55, penumbra: 0.6 }, volumetric: 0.35 });
  }
  const cloth = ctx.fx.clothBatch(flags);
  cloth.name = 'gantry:flags';
  cloth.userData.nonSolid = true;
  owner.obj(cloth, ctx.root);

  // ── the start lights just ahead of the front grid row ──
  const sf = ctx.frame(0, ctx.layout.startS + 22, 0, 0);
  const sP = Math.max(10, sf.halfWidth - 1.0);
  const S = new LFrame(sf.x, sf.y, sf.z, sf.yaw);
  const sat: At = (u, h, a) => S.point(u, h, a, new THREE.Vector3());
  const so = new KitOut(ctx, sf.x, sf.z);
  const bar = 12.6;
  for (const sd of [-1, 1] as const) {
    const water = ctx.frame(0, ctx.layout.startS + 22, sd * (sP + 1.4), 0).y - sf.cy;
    so.terrain('concrete', sf.y + water).cyl(S.m(sd * (sP + 1.4), water - 5, 0, 1, 1, 1, Math.PI / 8), 2.2, 1.9, 6, 8, 'top');
    mast(so.paint('red'), so.paint('white'), sat, sd * (sP + 1.4), 0, water + 1, bar + 2.7, 0.85, 0.6, lite(ctx.quality) ? 3 : 6);
    const p = sat(sd * (sP + 1.4), bar + 3.4, 0);
    lantern({ frame: so.paint('steel'), glow: so.glow(PAL.lantern, 3.2) }, p.x, p.y, p.z, 0.42, sf.yaw);
  }
  girder(so.paint('white'), so.paint('steel'), sat, -sP - 1.4, sP + 1.4, bar + 1.25, 1.15, 1.0, lite(ctx.quality) ? 9 : Math.max(12, Math.round(sP / 1.8)));
  const barW = 20.6;
  so.paint('navy').box(S.m(0, bar - 0.45, 0, barW, 3.1, 0.8));
  so.paint('white').box(S.m(0, bar + 1.16, 0, barW + 0.35, 0.16, 1.0));
  const under = so.glow(PAL.lantern, 1.6);
  for (let i = 0; i <= 8; i++) under.box(S.m(-barW / 2 + 0.5 + ((barW - 1) * i) / 8, bar - 2.06, 0.38, 0.4, 0.12, 0.12));
  for (const dx of [-barW / 2 + 1.3, 0, barW / 2 - 1.3]) {
    const a = sat(dx, bar + 1.1, 0);
    const b = sat(dx, bar + 1.5, 0);
    member(so.paint('steel'), a.x, a.y, a.z, b.x, b.y, b.z, 0.26);
  }

  // a shallow dome of glass: ridged in rings, hottest at its heart, falling off to the rim (uv.y runs 1 at the apex to 0 there)
  const cap = 0.62;
  const ball = LENS_R / Math.sin(cap);
  const lampGeo = owner.geo(new THREE.SphereGeometry(ball, 24, 6, 0, Math.PI * 2, 0, cap).translate(0, -ball * Math.cos(cap), 0).rotateX(Math.PI / 2));
  const lampMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lampMat.name = 'gantry:lamps';
  const out2: Node = T.float(1).sub(T.uv().y);
  const ridge: Node = T.cos(out2.mul(31)).mul(0.17).add(0.83);
  const heart: Node = T.pow(T.float(1).sub(out2), 2.2).mul(0.55).add(0.5);
  lampMat.colorNode = T.vec3(4.5).mul(ridge).mul(heart).mul(T.float(1).sub(T.pow(out2, 6).mul(0.6)));
  const lamps = createInstanced(owner, ctx.root, lampGeo, lampMat, 5, 'gantry:startLamps', true);
  lamps.castShadow = false;
  const m4 = new THREE.Matrix4();
  const centres: THREE.Vector3[] = [];
  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * 3.85;
    const wp = sat(lx, bar - 0.45, 0.56);
    centres.push(wp);
    lamps.setMatrixAt(i, xf(wp.x, wp.y, wp.z, 1, 1, 1, sf.yaw, 0, 0, m4));
    // a pale bezel, and a hood bent over each lens, deepest at the crown
    so.paint('grey').torus(S.m(lx, bar - 0.45, 0.5, 1, 1, 1, 0, Math.PI / 2), 1.2, 0.12, lite(ctx.quality) ? 12 : 18, 4);
    const leaves = lite(ctx.quality) ? 7 : 11;
    const span = Math.PI * 1.3;
    const R = 1.38;
    for (let k = 0; k < leaves; k++) {
      const t = -(span - Math.PI) / 2 + ((k + 0.5) / leaves) * span;
      const deep = 0.35 + 0.85 * Math.pow(Math.max(0, Math.sin(t)), 1.4);
      so.paint('rubber').box(S.m(lx + Math.cos(t) * R, bar - 0.45 + Math.sin(t) * R, 0.4 + deep / 2, ((span * R) / leaves) * 1.06, 0.11, deep, 0, 0, t - Math.PI / 2));
    }
  }
  lamps.instanceMatrix.needsUpdate = true;
  // the housing's ribs between the lenses
  for (let i = 0; i <= 5; i++) so.paint('grey').box(S.m((i - 2.5) * 3.85, bar - 0.45, 0.45, 0.2, 3.0, 0.16));

  // dark red glass while a lamp is out
  const OFF = new THREE.Color(0.016, 0.0035, 0.004);
  const RED = new THREE.Color(1.0, 0.02, 0.015);
  const GREEN = new THREE.Color(0.05, 1.0, 0.12);
  let redCount = 0;
  let green = 0;
  let greenT = 0;
  let dirty = true;
  const paintLamps = (): void => {
    for (let i = 0; i < 5; i++) {
      const dist = Math.abs(i - 2); // outer lamps first: 3 -> outer pair, 2 -> four, 1 -> all five
      const redOn = redCount >= (dist === 2 ? 1 : dist === 1 ? 2 : 3);
      lamps.setColorAt(i, green > 0 ? GREEN : redOn ? RED : OFF);
    }
    lamps.instanceColor!.needsUpdate = true;
    dirty = false;
  };
  paintLamps();
  let redLevel = 0;
  let greenLevel = 0;
  const lp = centres[2]!;
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ff2418', intensity: 650, distance: 55, pulse: () => redLevel });
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#30ff50', intensity: 650, distance: 55, pulse: () => greenLevel });
  owner.on(ctx.bus.on('countdown', (ev) => {
    const v = Math.round(ev.value);
    if (v >= 1 && v <= 3) { redCount = v === 3 ? 1 : v === 2 ? 2 : 3; green = 0; } else if (v === 0) { redCount = 0; green = 1; greenT = GO_SECONDS; }
    dirty = true;
  }));
  owner.on(ctx.bus.on('race:start', () => { if (green === 0) { redCount = 0; green = 1; greenT = GO_SECONDS; dirty = true; } }));
  owner.on(ctx.bus.on('race:over', () => { redCount = 0; green = 0; greenT = 0; dirty = true; }));
  let cheer = 0;
  let cheerLen = 3;
  owner.on(ctx.bus.on('finish', () => { cheer = 1; cheerLen = 3.2; }));
  owner.on(ctx.bus.on('lap', () => { cheer = 1; cheerLen = 2.0; }));

  const part: DynamicPart = {
    update(dt) {
      if (green > 0) { greenT -= dt; if (greenT <= 0) { green = 0; redCount = 0; dirty = true; } }
      if (dirty) paintLamps();
      redLevel = green > 0 ? 0 : redCount / 3;
      greenLevel = green > 0 ? 1 : 0;
      if (cheer > 0) cheer = Math.max(0, cheer - dt / cheerLen);
      // one smooth swell up and down
      swell.value = cheer <= 0 ? 0 : Math.sin(Math.PI * cheer);
    },
    dispose() { owner.dispose(); },
  };
  ctx.addDynamic(part);
};
