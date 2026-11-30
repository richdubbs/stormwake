/**
 * Harness for the gameplay-object visuals only (pickups, rings, hazards, checkpoints, start gantry).
 *   ?track=solaris|ironvale  &view=pickup:N | ring:N | hazard:N | cp:N | gantry | startlights | pickups | rings
 *   &mode=arcade|slalom|gauntlet  &t=3.2  &q=ultra  &ev=countdown:1,ring-pass:2,ring-miss:3,checkpoint:0,finish
 *   &taken=0,3 (pickup indices collected)  &gone=1 (hazard indices exploded)  &dist=40 &up=8 &side=0
 */
import * as THREE from 'three/webgpu';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { EventBus } from '../src/core/EventBus';
import type { PlayableTrackId, QualityPreset, GameMode } from '../src/core/types';
import { createTestLayout } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildCheckpoints } from '../src/tracks/scenery/dynamic/checkpoints';
import { buildHazards } from '../src/tracks/scenery/dynamic/hazards';
import { buildPickups } from '../src/tracks/scenery/dynamic/pickups';
import { buildRings } from '../src/tracks/scenery/dynamic/rings';
import { buildStartGantry } from '../src/tracks/scenery/dynamic/startGantry';
import { createWorld } from './tracks-world';
import type { TrackFrame } from '../src/tracks/scenery/kit/types';

const win = window as unknown as Record<string, unknown>;
const params = new URLSearchParams(location.search);
const trackId = (params.get('track') ?? 'solaris') as PlayableTrackId;
const quality = (params.get('q') ?? 'ultra') as QualityPreset;
const mode = (params.get('mode') ?? 'arcade') as GameMode;
const T = Number(params.get('t') ?? '3.2');
const view = params.get('view') ?? 'gantry';
const list = (k: string): number[] => (params.get(k) ?? '').split(',').filter(Boolean).map(Number);

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(1);
document.body.appendChild(renderer.domElement);
await renderer.init();

const layout = params.has('real')
  ? (await import('../src/tracks/layouts')).getTrackLayout(trackId)
  : { ...createTestLayout(), id: trackId };
{
  const cps = layout.checkpoints.filter((c) => c.s > 0);
  const n0 = params.get('cp0'); const n1 = params.get('cp1');
  if (n0 && cps[0]) cps[0].name = n0;
  if (n1 && cps[1]) cps[1].name = n1;
}
const spline = new TrackSpline(layout.branches);
const bus = new EventBus();
const materials = createFlatMaterialLibrary();
const parts = createBuildContext({ layout, spline, materials, quality, bus });
const { ctx } = parts;
buildStartGantry(ctx);
buildCheckpoints(ctx);
buildPickups(ctx);
buildRings(ctx);
buildHazards(ctx);
const stats = parts.kit.flush(parts.root);

const storm = trackId === 'ironvale';
const scene = new THREE.Scene();
scene.background = new THREE.Color(storm ? '#1a2433' : '#6fb4d8');
scene.fog = new THREE.Fog(storm ? '#2a3a4a' : '#9ed6ee', storm ? 60 : 200, storm ? 700 : 1800);
scene.add(new THREE.HemisphereLight(storm ? '#4a6585' : '#bfe4ff', storm ? '#1a2024' : '#35506a', storm ? 1.3 : 0.9));
const sun = new THREE.DirectionalLight(storm ? '#9fb4d0' : '#fff0d4', storm ? 0.9 : 4.2);
sun.position.set(-40, 60, 30);
scene.add(sun);
scene.add(parts.root);

const f0: TrackFrame = ctx.frame(0, 0, 0, 0);
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(4000, 4000),
  new THREE.MeshStandardNodeMaterial({ color: storm ? '#071a21' : '#0a6a86', roughness: 0.25, metalness: 0.1 }),
);
water.rotation.x = -Math.PI / 2;
scene.add(water);

const cam = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 4000);
const world = createWorld(layout);
world.time = T;
for (const i of list('taken')) world.pickupReadyAt[i] = T + 30;
for (const i of list('gone')) world.hazardReadyAt[i] = T + 30;

// camera target from the view string
const target = new THREE.Vector3();
let tangent: TrackFrame = ctx.frame(0, 0, 0, 0);
const pick = (kind: string, idx: number): void => {
  const d =
    kind === 'pickup' ? layout.pickups[idx]!
      : kind === 'ring' ? layout.rings[idx]!
        : layout.hazards[idx]!;
  const h = kind === 'ring' ? (d as { h: number }).h : (d as { h?: number }).h ?? 1;
  tangent = ctx.frame(d.branch, d.s, d.u, h, tangent);
};
const [kind, arg] = view.split(':');
let defaultDist = 30;
let defaultUp = 7;
if (kind === 'pickup' || kind === 'ring' || kind === 'hazard') {
  pick(kind, Number(arg ?? 0));
  defaultDist = kind === 'ring' ? 40 : 9;
  defaultUp = kind === 'ring' ? 4 : 2.5;
} else if (kind === 'cp') {
  const cps = layout.checkpoints.filter((c) => c.s > 0);
  const c = cps[Number(arg ?? 0)]!;
  tangent = ctx.frame(0, c.s, 0, 8, tangent);
  defaultDist = 70; defaultUp = 12;
} else if (kind === 'startlights') {
  tangent = ctx.frame(0, layout.startS, 0, 6, tangent);
  defaultDist = 55; defaultUp = 8;
} else if (kind === 'pickups') {
  const p = layout.pickups[0]!;
  tangent = ctx.frame(p.branch, p.s + 20, p.u, 2, tangent);
  defaultDist = 60; defaultUp = 8;
} else if (kind === 'rings') {
  const p = layout.rings[0]!;
  tangent = ctx.frame(p.branch, p.s + 60, 0, 4, tangent);
  defaultDist = 130; defaultUp = 18;
} else if (kind === 'back') {
  tangent = ctx.frame(0, 0, 0, 8, tangent);
  defaultDist = -90; defaultUp = 16;
} else {
  tangent = ctx.frame(0, 0, 0, 8, tangent);
  defaultDist = 120; defaultUp = 22;
}
const dist = Number(params.get('dist') ?? defaultDist);
const up = Number(params.get('up') ?? defaultUp);
const side = Number(params.get('side') ?? 0);
target.set(tangent.x, tangent.y, tangent.z);
cam.position.set(
  tangent.x - tangent.tx * dist + tangent.rx * side,
  tangent.y + up,
  tangent.z - tangent.tz * dist + tangent.rz * side,
);
cam.lookAt(target);
water.position.y = ctx.frame(0, 0, 0, 0, f0).cy;
if (view !== 'gantry' && view !== 'back') water.position.y = tangent.cy;

for (const d of parts.dynamics) d.setMode?.(mode);

// events
const evs = (params.get('ev') ?? '').split(',').filter(Boolean);
for (const e of evs) {
  const [name, a] = e.split(':');
  const v = Number(a ?? 0);
  if (name === 'countdown') bus.emit('countdown', -1, v);
  else if (name === 'ring-pass') bus.emit('ring:pass', 0, 1, null, 0, v);
  else if (name === 'ring-miss') bus.emit('ring:miss', 0, 0, null, 0, v);
  else if (name === 'checkpoint') {
    const c = layout.checkpoints.filter((k) => k.s > 0)[v]!;
    const fr = ctx.frame(0, c.s, 0, 5);
    bus.emit('checkpoint', 0, c.bonus, fr, 0, -1, c.name);
  } else if (name === 'finish') bus.emit('finish', 0, 1);
  else if (name === 'lap') bus.emit('lap', 0, 2);
}

// frames: a few updates so state settles (dt 0.05)
const dt = 0.05;
const steps = Math.max(1, Math.round(Number(params.get('steps') ?? '12')));
for (let i = 0; i < steps; i++) {
  const time = T - (steps - 1 - i) * dt;
  world.time = time;
  parts.fx.update(time, cam);
  parts.lights.update(dt, time, cam);
  for (const d of parts.dynamics) d.update(dt, time, cam, params.has('noworld') ? null : world);
  if (i === 0) for (const e of evs) void e;
}
for (let i = 0; i < 3; i++) await renderer.renderAsync(scene, cam);

const info = {
  backend: renderer.backend.constructor.name,
  calls: renderer.info.render.calls,
  triangles: renderer.info.render.triangles,
  kit: stats,
  dynamics: parts.dynamics.length,
  lights: parts.lights.count,
  pickups: layout.pickups.length, rings: layout.rings.length, hazards: layout.hazards.length,
  checkpoints: layout.checkpoints.length,
};
win.__info = info;
console.log('[smoke]', JSON.stringify(info));
win.__ready = true;
