/**
 * Visual check for the chase camera rig (src/camera). Plain Three.js scene: water ribbon from the test
 * track, grey hard walls, a box boat, a few box rivals, driven by a scripted boat that follows the spline.
 *
 *   node scripts/smoke.mjs dev/uiCamera.html --no-webgpu --wait-for "window.__ready === true" \
 *        --eval "window.__scenario('air')" --out artifacts/cam-air.png
 *
 * window.__scenario(name) places the boat, simulates a few seconds at 60 Hz and freezes the frame:
 *   chase close bow carve air hop chute lookback wall overdrive podium
 * Live mode (default): the boat laps the track, the camera mode cycles every 8 s.
 * Keys: C cycle camera, L hold look-back, J jump, O overdrive, X slam, A aegis hit, R snap, Space freeze.
 */
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createBoatState } from '../src/core/state';
import { BOATS } from '../src/boats/boatCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout } from '../src/tracks/testTrack';
import { createChaseCameraRig } from '../src/camera/ChaseCameraRig';
import { clamp, wrap } from '../src/core/math';
import { KT, createTrackSample, type WaterSampler } from '../src/core/types';

declare global {
  interface Window {
    __ready?: boolean;
    __scenario?: (name: string) => unknown;
    __state?: () => unknown;
  }
}

const layout = createTestLayout();
const spline = new TrackSpline(layout.branches);
const spec = BOATS[0]!;
const bus = new EventBus();
const camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, 0.1, 4000);
const rig = createChaseCameraRig(camera, bus);
const boat = createBoatState(0, spec);

// ───────────────────────────── scene ─────────────────────────────

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9ec8e8);
scene.fog = new THREE.Fog(0x9ec8e8, 250, 2200);
scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x2f4a3d, 1.6));
const sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
sun.position.set(-120, 220, 80);
scene.add(sun);

const mat = (color: number, rough = 0.6, metal = 0): THREE.Material =>
  new THREE.MeshStandardNodeMaterial({ color, roughness: rough, metalness: metal });
const matDouble = (color: number): THREE.Material => {
  const m = new THREE.MeshStandardNodeMaterial({ color, roughness: 0.9, metalness: 0 });
  m.side = THREE.DoubleSide;
  return m;
};

// Land / sea floor far below the ribbons.
const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), mat(0x35564a, 1));
ground.rotation.x = -Math.PI / 2;
ground.position.set(-150, -3, -300);
scene.add(ground);

function addRibbon(branch: number, waterColor: number): void {
  const nodes = spline.samples(branch);
  const closed = spline.branchInfo(branch).closed;
  const n = nodes.length + (closed ? 1 : 0);
  const pos: number[] = [];
  const wallPos: number[] = [];
  const lineIdx: number[] = [];
  const idx: number[] = [];
  const lines: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = nodes[i % nodes.length]!;
    const lx = a.x - a.rx * a.w;
    const lz = a.z - a.rz * a.w;
    const rx = a.x + a.rx * a.w;
    const rz = a.z + a.rz * a.w;
    const yl = a.y - a.bankTan * a.w;
    const yr = a.y + a.bankTan * a.w;
    pos.push(lx, yl, lz, rx, yr, rz);
    // walls: left outer, left top, right outer, right top
    if (a.wall === 'hard') wallPos.push(lx, yl - 4, lz, lx, yl + 7, lz, rx, yr - 4, rz, rx, yr + 7, rz);
    else wallPos.push(lx, yl - 4, lz, lx, yl + 0.6, lz, rx, yr - 4, rz, rx, yr + 0.6, rz);
    if (i > 0) {
      const b = (i - 1) * 2;
      const c = i * 2;
      idx.push(b, b + 1, c, c, b + 1, c + 1);
      const w = (i - 1) * 4;
      const v = i * 4;
      lineIdx.push(w, w + 1, v, v, w + 1, v + 1, w + 2, w + 3, v + 2, v + 2, w + 3, v + 3);
    }
    if (i % 8 === 0) {
      const t = 0.5;
      lines.push(lx, yl + 0.04, lz - t, rx, yr + 0.04, rz - t, lx, yl + 0.04, lz + t, rx, yr + 0.04, rz + t);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const ribbon = new THREE.Mesh(g, matDouble(waterColor));
  scene.add(ribbon);

  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  wg.setIndex(lineIdx);
  wg.computeVertexNormals();
  scene.add(new THREE.Mesh(wg, matDouble(0x8d939c)));

  // White cross lines every ~24 m: scale and speed cues.
  const lg = new THREE.BufferGeometry();
  const lp: number[] = [];
  const li: number[] = [];
  for (let k = 0; k < lines.length; k += 12) {
    for (let j = 0; j < 12; j++) lp.push(lines[k + j]!);
    const b = (k / 12) * 4;
    li.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  lg.setIndex(li);
  lg.computeVertexNormals();
  scene.add(new THREE.Mesh(lg, matDouble(0xf2f6fa)));
}
addRibbon(0, 0x1f78c8);
addRibbon(1, 0x2aa7a0);

function makeBoatMesh(hull: number, accent: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(spec.beam, 0.9, spec.length), mat(hull, 0.35, 0.3));
  body.position.y = 0.15;
  g.add(body);
  const bow = new THREE.Mesh(new THREE.BoxGeometry(spec.beam * 0.55, 0.6, spec.length * 0.25), mat(hull, 0.35, 0.3));
  bow.position.set(0, 0.35, -spec.length * 0.55);
  g.add(bow);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(spec.beam * 0.6, 0.55, spec.length * 0.28), mat(0x101820, 0.1, 0.6));
  canopy.position.set(0, 0.85, -spec.length * 0.08);
  g.add(canopy);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.8, 1.4), mat(accent, 0.4, 0.2));
  fin.position.set(0, 1.0, spec.length * 0.36);
  g.add(fin);
  return g;
}
const playerMesh = makeBoatMesh(0xf08a24, 0x00e5ff);
scene.add(playerMesh);
const rivals: Array<{ mesh: THREE.Group; ds: number; u: number }> = [
  { mesh: makeBoatMesh(0x2f7ad8, 0xffffff), ds: -26, u: -7 },
  { mesh: makeBoatMesh(0xc02438, 0xffd000), ds: -40, u: 6 },
  { mesh: makeBoatMesh(0x3aa05a, 0xffffff), ds: -66, u: -2 },
  { mesh: makeBoatMesh(0xe8d03a, 0x000000), ds: 38, u: 5 },
];
for (const r of rivals) scene.add(r.mesh);

// ───────────────────────────── simulation (scripted) ─────────────────────────────

const trackQ = createTrackSample();
const length = spline.mainLength;

const water: WaterSampler = {
  sample(x, y, z, t, _c, out) {
    spline.project(x, y, z, null, trackQ);
    out.height = trackQ.y + 0.18 * Math.sin(0.35 * x + 0.21 * z - 1.9 * t);
    out.ny = 1;
    return out;
  },
};

const sim = {
  t: 0,
  s: 100,
  u: 0,
  speed: 70,
  weave: 0, // amplitude of the scripted steering weave, -1..1
  uTarget: 0,
  uRate: 8, // m/s lateral slew toward uTarget
  airStart: -1,
  airDur: 0,
  airHeight: 0,
  frozen: false,
  live: true,
  autoCycle: true,
  boat: 0,
};
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const tmpPos = new THREE.Vector3();

function yawAt(s: number): number {
  const q = spline.sampleAt(0, wrap(s, length), 0, trackQ);
  return Math.atan2(-q.tx, -q.tz);
}

function drive(dt: number): void {
  sim.t += dt;
  const wave = Math.sin(sim.t * 0.9) * sim.weave;
  const q0 = spline.sampleAt(0, wrap(sim.s, length), 0, trackQ);
  const lim = q0.halfWidth - 2.6;
  const uTarget = clamp(sim.uTarget + wave * lim * 0.6, -lim, lim);
  sim.u += clamp(uTarget - sim.u, -sim.uRate * dt, sim.uRate * dt);
  sim.s += sim.speed * dt;
  const s = wrap(sim.s, length);
  const q = spline.sampleAt(0, s, sim.u, trackQ);
  const yaw = Math.atan2(-q.tx, -q.tz);
  const dYaw = Math.atan2(Math.sin(yawAt(s + 3) - yawAt(s - 3)), Math.cos(yawAt(s + 3) - yawAt(s - 3)));
  const yawRate = (dYaw / 6) * sim.speed;
  const latRate = clamp((uTarget - sim.u) / 1.2, -1, 1);

  let heave = 0.12 * Math.sin(sim.t * 3.3);
  let pitch = Math.asin(clamp(q.ty, -1, 1)) + 0.04 * Math.sin(sim.t * 2.1);
  let airTime = 0;
  let airborne = false;
  let vy = q.ty * sim.speed;
  if (sim.airStart >= 0) {
    airTime = sim.t - sim.airStart;
    if (airTime < sim.airDur) {
      airborne = true;
      const x = airTime / sim.airDur;
      heave += sim.airHeight * 4 * x * (1 - x);
      vy = (sim.airHeight * 4 * (1 - 2 * x)) / sim.airDur;
      pitch += 0.3 * (1 - 2 * x);
    } else {
      bus.emit('land', 0, 1, boat.position, sim.airDur);
      sim.airStart = -1;
      airTime = 0;
    }
  }
  const steer = clamp(-yawRate / 0.5 + latRate * 0.5, -1, 1);
  const roll = -steer * 0.5;
  boat.position.set(q.cx + q.rx * sim.u, q.y + heave, q.cz + q.rz * sim.u);
  euler.set(pitch, yaw, roll, 'YXZ');
  boat.quaternion.setFromEuler(euler);
  boat.velocity.set(q.tx * sim.speed, vy, q.tz * sim.speed);
  boat.speed = sim.speed * Math.hypot(q.tx, q.tz);
  boat.forwardSpeed = sim.speed;
  boat.steer = steer;
  boat.angularVelocity.set(0, yawRate, 0);
  boat.airborne = airborne;
  boat.airTime = airTime;
  boat.yaw = yaw;
  boat.pitch = pitch;
  boat.roll = roll;
  Object.assign(boat.sample, q);
  boat.cursor.branch = 0;
  boat.cursor.s = q.s;
  boat.cursor.mainS = q.mainS;
  boat.overdrive = sim.speed > spec.baseKt * KT * 1.02;
  boat.overspeed = boat.overdrive;

  playerMesh.position.copy(boat.position);
  playerMesh.quaternion.copy(boat.quaternion);
  for (const r of rivals) {
    const rq = spline.sampleAt(0, wrap(s + r.ds, length), r.u, trackQ);
    r.mesh.position.set(rq.cx + rq.rx * r.u, rq.y + 0.1 * Math.sin(sim.t * 2 + r.ds), rq.cz + rq.rz * r.u);
    euler.set(0, Math.atan2(-rq.tx, -rq.tz), 0, 'YXZ');
    r.mesh.quaternion.setFromEuler(euler);
  }
  rig.update(dt, sim.t, boat, boat.position, boat.quaternion, spline, water);
}

function jump(height = 6, dur = 1.8): void {
  sim.airStart = sim.t;
  sim.airDur = dur;
  sim.airHeight = height;
  bus.emit('launch', 0, 12, boat.position);
}

function runFrames(n: number, dt = 1 / 60, hook?: (frame: number) => void): void {
  for (let i = 0; i < n; i++) {
    hook?.(i);
    drive(dt);
  }
}

// ───────────────────────────── scenarios ─────────────────────────────

function reset(s: number, speedKt: number, mode: number): void {
  sim.s = s;
  sim.u = 0;
  sim.uTarget = 0;
  sim.uRate = 8;
  sim.weave = 0;
  sim.speed = speedKt * KT;
  sim.airStart = -1;
  sim.t += 1;
  rig.setLookBack(false);
  if (rig.orbiting) rig.endOrbit();
  rig.setMode(mode);
  drive(1 / 60);
  rig.snap();
  drive(1 / 60);
}

function scenario(name: string): unknown {
  sim.live = false;
  sim.autoCycle = false;
  const kt = spec.baseKt;
  switch (name) {
    case 'chase':
      reset(120, kt * 0.9, 0);
      runFrames(180);
      break;
    case 'close':
      reset(120, kt * 0.9, 1);
      runFrames(180);
      break;
    case 'bow':
      reset(120, kt * 0.9, 2);
      runFrames(180);
      break;
    case 'carve':
      reset(690, kt * 0.95, 0);
      runFrames(150);
      break;
    case 'air':
      reset(180, kt * 0.9, 0);
      runFrames(60);
      jump(7, 2.2);
      runFrames(110); // 1.8 s into a 2.2 s flight
      break;
    case 'hop': // a normal ~1 s jump, captured at 0.95 s of airtime (framing should be nearly full)
      reset(180, kt * 0.9, 0);
      runFrames(60);
      jump(3.5, 1.2);
      runFrames(57);
      break;
    case 'chute':
      reset(300, kt * 0.9, 0);
      runFrames(152); // ends mid-plunge (the test track drops 12 m around s = 425..450)
      break;
    case 'lookback':
      reset(200, kt * 0.9, 0);
      runFrames(120);
      rig.setLookBack(true);
      runFrames(8);
      break;
    case 'wall':
      reset(150, kt * 0.9, 0);
      sim.uTarget = 41;
      sim.uRate = 25;
      runFrames(150);
      break;
    case 'overdrive':
      reset(150, kt * 0.9, 0);
      sim.speed = spec.overdriveKt * KT;
      runFrames(240);
      // Pulse Overdrive three times in 80 ms: FOV must show ONE punch (~89 + 6.5), not a stack.
      runFrames(6, 1 / 60, (i) => { if (i % 2 === 0) bus.emit('overdrive:on', 0); });
      break;
    case 'podium': {
      reset(150, 0, 0);
      sim.speed = 0;
      runFrames(60);
      rig.startOrbit(boat.position);
      rig.orbit(0.7, 0.1, 0.1);
      for (let i = 0; i < 90; i++) rig.updateOrbit(1 / 60, boat.position, 0.3);
      break;
    }
    default:
      throw new Error(`unknown scenario ${name}`);
  }
  sim.frozen = true;
  return stateOf();
}

function stateOf(): unknown {
  const p = camera.position;
  return {
    mode: rig.mode, fov: +camera.fov.toFixed(2), trauma: +rig.trauma.toFixed(3),
    camera: [p.x, p.y, p.z].map((v) => +v.toFixed(2)),
    rel: [p.x - boat.position.x, p.y - boat.position.y, p.z - boat.position.z].map((v) => +v.toFixed(2)),
    offset: rig.springOffset.toArray().map((v) => +v.toFixed(2)),
    bank: +rig.bankDeg.toFixed(2), pitchDown: +rig.pitchDownDeg.toFixed(2), framing: +rig.framing.toFixed(2),
    speedKt: +(boat.speed / KT).toFixed(0), airTime: +boat.airTime.toFixed(2),
  };
}

// ───────────────────────────── renderer / loop ─────────────────────────────

const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
await renderer.init();

const hud = document.getElementById('hud')!;
const MODE_NAMES = ['Dynamic Arcade Chase', 'Close Action', 'Bow Waterline'];

function updateHud(): void {
  const s = stateOf() as Record<string, unknown>;
  hud.textContent = [
    `${MODE_NAMES[rig.mode]}${rig.lookingBack ? '  [LOOK BACK]' : ''}${rig.orbiting ? '  [ORBIT]' : ''}  ${renderer.backend.constructor.name}`,
    `speed ${s.speedKt} kt   fov ${s.fov}   trauma ${s.trauma}   air ${s.airTime}`,
    `arm (lat, up, aft) ${(s.offset as number[]).join(', ')}   bank ${s.bank}   pitch-down ${s.pitchDown}   framing ${s.framing}`,
  ].join('\n');
}

let last = performance.now();
let autoTimer = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (sim.live && !sim.frozen && dt > 0) {
    autoTimer += dt;
    sim.weave = 0.6;
    if (sim.autoCycle && autoTimer > 8) {
      autoTimer = 0;
      rig.cycle();
      if (rig.mode === 0) jump(5, 1.6);
    }
    drive(dt);
  }
  updateHud();
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
addEventListener('keydown', (e) => {
  sim.live = true;
  sim.autoCycle = false;
  sim.frozen = false;
  switch (e.key.toLowerCase()) {
    case 'c': rig.cycle(); break;
    case 'l': rig.setLookBack(true); break;
    case 'j': jump(); break;
    case 'o': sim.speed = spec.overdriveKt * KT; bus.emit('overdrive:on', 0); break;
    case 'x': bus.emit('slam', 0, 0.9, boat.position); break;
    case 'a': bus.emit('aegis', 0, 1, tmpPos.copy(boat.position).add(new THREE.Vector3(-2, 0.5, -3)), 0, 5); break;
    case 'r': rig.snap(); break;
    case ' ': sim.frozen = !sim.frozen; break;
    default: break;
  }
});
addEventListener('keyup', (e) => {
  if (e.key.toLowerCase() === 'l') rig.setLookBack(false);
});

drive(1 / 60);
rig.snap();
window.__scenario = scenario;
window.__state = stateOf;
window.__ready = true;
