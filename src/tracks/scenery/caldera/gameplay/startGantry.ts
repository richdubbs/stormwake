/**
 * CALDERA ABYSS start lights (the course's own look for the shared start gantry). The finish gate is the harbour gate of
 * ../startBasin.ts, so there is no second gantry at the line and there are no strobe hoops: only the start-light arch just ahead of
 * the front grid row, two basalt stacks with braziers at the quays, an iron girder across, and the five countdown lamps with the
 * same behaviour as every course (3, 2, 1 light two, four and five red lamps; GO turns them green for 2.5 s). Finishing a lap swells
 * the braziers once, smoothly.
 */
import * as THREE from 'three/webgpu';
import { float, length, normalView, positionGeometry, sin, smoothstep, vec3 } from 'three/tsl';
import { createInstanced, Owner } from '../../dynamic/gameplayKit';
import { xf } from '../../kit/GeoBuilder';
import type { DynamicPart, SceneryModule } from '../../kit/types';
import { cluster, pipe } from '../art/geo';
import { rock } from '../art/materials';
import { PAL } from '../common';
import { calderaFx } from '../fxKit';

const GO_SECONDS = 2.5;
const LENS_R = 0.78;
/** The start-light arch stands this far ahead of the front grid row (m) and this high over the water (m). */
export const START_ARCH_AHEAD = 22;
export const START_ARCH_H = 12;

export const buildCalderaStartGantry: SceneryModule = (ctx) => {
  calderaFx(ctx);
  const owner = new Owner();
  const s = ctx.layout.startS + START_ARCH_AHEAD;
  const f = { ...ctx.frame(0, s, 0, 0) };
  const rnd = ctx.rng('caldera:startArch');
  const P = f.halfWidth + 3.4;
  const H = START_ARCH_H;
  const base = new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z);
  const v = new THREE.Vector3();
  const world = (x: number, y: number, z = 0): [number, number, number] => { v.set(x, y, z).applyMatrix4(base); return [v.x, v.y, v.z]; };
  const braziers = { mul: 1, swell: 0 };
  for (const side of [-1, 1] as const) {
    const p = world(side * P, 0);
    const e = ctx.frame(0, s, side * f.halfWidth, 0);
    const foot = Math.min(e.y - 6, ctx.ground.heightAt(p[0], p[2]) - 1);
    const g = rock(ctx, 'basalt', p[0], p[2], e.y, ctx.q.castShadow);
    cluster(g, p[0], foot, p[2], 2.5, e.y - foot + H + 3.2, rnd, { col: 0.8, taper: 0.82, jitter: 0.07 });
    const iron = ctx.kit.surface('rustSteel', p[0], p[2], false);
    iron.cylAt(p[0], e.y + H + 3, p[2], 0.7, 2.05, 1.3, 9, 'bottom');
    iron.cylAt(p[0], e.y + H + 4.3, p[2], 2.15, 2.26, 0.26, 9, 'none');
    ctx.kit.emissive(PAL.core, 3.2, p[0], p[2]).sphere(xf(p[0], e.y + H + 4.35, p[2], 1.35, 1.05, 1.35), 8, 4);
    const lp = world(side * (P - 3), H + 5);
    ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: PAL.core, intensity: 460, distance: 50, pulse: () => braziers.mul });
  }
  // the girder: two iron chords and zigzags from stack to stack
  const iron = ctx.kit.surface('rustSteel', f.x, f.z);
  const span = P - 1.6;
  const chord = (y: number, z: number): void => { const a = world(-span, y, z); const b = world(span, y, z); pipe(iron, a[0], a[1], a[2], b[0], b[1], b[2], 0.26, 7); };
  for (const z of [-0.7, 0.7]) { chord(H + 1.1, z); chord(H + 3, z); }
  const bays = Math.round((span * 2) / 3.4);
  for (let i = 0; i <= bays; i++) {
    const x = -span + (i / bays) * span * 2;
    for (const z of [-0.7, 0.7]) {
      const a = world(x, H + 1.1, z);
      const b = world(x, H + 3, z);
      pipe(iron, a[0], a[1], a[2], b[0], b[1], b[2], 0.12, 4);
      if (i < bays) {
        const c = world(x + (span * 2) / bays, i % 2 ? H + 1.1 : H + 3, z);
        const d = i % 2 ? b : a;
        pipe(iron, d[0], d[1], d[2], c[0], c[1], c[2], 0.1, 4);
      }
    }
  }
  // the lamp bar: a dark iron-bound slab of glass hung under the girder, lamps facing the boats (+Z)
  const slab = rock(ctx, 'obsidian', f.x, f.z);
  const barW = 19.6;
  slab.box(new THREE.Matrix4().multiplyMatrices(base, xf(0, H - 0.75, 0, barW, 3.2, 0.8)));
  for (const y of [H - 2.45, H + 0.95]) iron.box(new THREE.Matrix4().multiplyMatrices(base, xf(0, y, 0, barW + 0.7, 0.3, 1.05)));
  for (const x of [-barW / 2 + 1, -3, 3, barW / 2 - 1]) {
    const a = world(x, H + 1.05);
    const b = world(x, H + 1.4);
    pipe(iron, a[0], a[1], a[2], b[0], b[1], b[2], 0.18, 5);
  }
  // domed glass lenses: a bright heart, the stepped rings of a signal lens and a darker rim, so a lamp reads as a lamp up close
  const lampGeo = owner.geo(new THREE.SphereGeometry(LENS_R, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(1, 1, 0.45));
  const lampMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lampMat.name = 'gantry:lamps';
  const r = length(positionGeometry.xy).div(LENS_R);
  const rings = sin(r.mul(25)).mul(0.09).add(0.91);
  const heart = smoothstep(0.05, 0.75, r).oneMinus().mul(0.55).add(0.62);
  const rim = smoothstep(0.8, 1.0, r).mul(0.72).oneMinus();
  lampMat.colorNode = vec3(3.5).mul(heart).mul(rings).mul(rim).mul(normalView.z.abs().mul(0.35).add(float(0.65)));
  const lamps = createInstanced(owner, ctx.root, lampGeo, lampMat, 5, 'gantry:startLamps', true);
  lamps.castShadow = false;
  const lampAt: Array<[number, number, number]> = [];
  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * 3.75;
    const p = world(lx, H - 0.75, 0.46);
    lampAt.push(p);
    lamps.setMatrixAt(i, xf(p[0], p[1], p[2], 1, 1, 1, f.yaw));
    // the bezel, the deep hood round it and the visor over the top
    iron.torus(new THREE.Matrix4().multiplyMatrices(base, xf(lx, H - 0.75, 0.52, 1, 1, 1, 0, Math.PI / 2)), LENS_R + 0.13, 0.15, 20, 6);
    iron.torus(new THREE.Matrix4().multiplyMatrices(base, xf(lx, H - 0.75, 0.82, 1, 1, 1, 0, Math.PI / 2)), LENS_R + 0.42, 0.12, 20, 5);
    for (let k = 0; k <= 6; k++) {
      const a = Math.PI * (0.1 + (k / 6) * 0.8);
      const vx = lx + Math.cos(a) * (LENS_R + 0.42);
      const vy = H - 0.75 + Math.sin(a) * (LENS_R + 0.42);
      iron.box(new THREE.Matrix4().multiplyMatrices(base, xf(vx, vy, 1.05, 0.5, 0.1, 0.95, 0, 0, a - Math.PI / 2)));
    }
  }
  lamps.instanceMatrix.needsUpdate = true;

  const OFF = new THREE.Color(0.028, 0.007, 0.006);
  const RED = new THREE.Color(1.0, 0.02, 0.015);
  const GREEN = new THREE.Color(0.05, 1.0, 0.12);
  let redCount = 0;
  let green = 0;
  let greenT = 0;
  let dirty = true;
  const paint = (): void => {
    for (let i = 0; i < 5; i++) {
      const dist = Math.abs(i - 2); // outer lamps first: 3 -> outer pair, 2 -> four, 1 -> all five
      const on = redCount >= (dist === 2 ? 1 : dist === 1 ? 2 : 3);
      lamps.setColorAt(i, green > 0 ? GREEN : on ? RED : OFF);
    }
    lamps.instanceColor!.needsUpdate = true;
    dirty = false;
  };
  paint();
  let redLevel = 0;
  let greenLevel = 0;
  const lp = lampAt[2]!;
  ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: '#ff2418', intensity: 650, distance: 55, pulse: () => redLevel });
  ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: '#30ff50', intensity: 650, distance: 55, pulse: () => greenLevel });
  owner.on(ctx.bus.on('countdown', (ev) => {
    const n = Math.round(ev.value);
    if (n >= 1 && n <= 3) { redCount = n === 3 ? 1 : n === 2 ? 2 : 3; green = 0; } else if (n === 0) { redCount = 0; green = 1; greenT = GO_SECONDS; }
    dirty = true;
  }));
  owner.on(ctx.bus.on('race:start', () => { if (green === 0) { redCount = 0; green = 1; greenT = GO_SECONDS; dirty = true; } }));
  owner.on(ctx.bus.on('race:over', () => { redCount = 0; green = 0; greenT = 0; dirty = true; }));
  owner.on(ctx.bus.on('finish', () => { braziers.swell = 1; }));
  owner.on(ctx.bus.on('lap', () => { braziers.swell = 1; }));
  const part: DynamicPart = {
    update(dt) {
      if (green > 0) { greenT -= dt; if (greenT <= 0) { green = 0; redCount = 0; dirty = true; } }
      if (dirty) paint();
      redLevel = green > 0 ? 0 : redCount / 3;
      greenLevel = green > 0 ? 1 : 0;
      // one smooth swell over two and a half seconds
      if (braziers.swell > 0) braziers.swell = Math.max(0, braziers.swell - dt / 2.5);
      braziers.mul = 1 + 0.9 * Math.sin(Math.PI * (1 - braziers.swell)) * (braziers.swell > 0 ? 1 : 0);
    },
    dispose() { owner.dispose(); },
  };
  ctx.addDynamic(part);
};
