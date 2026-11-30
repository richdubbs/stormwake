/**
 * Stand-in world for the VFX preview: a sky, an ocean mirroring WaterField, simple boats with real
 * IBoatVisual anchors, buoys, a quay wall and a cliff waterfall, plus scripted fake driving.
 * None of this ships; the real water, boats and scenery come from other packages.
 */
import * as THREE from 'three/webgpu';
import * as tsl from 'three/tsl';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';
import { BOATS } from '../src/boats/boatCatalog';
import { createBoatState } from '../src/core/state';
import { createWaterSample, KT, type BoatState, type EnvironmentSpec, type MistVolume, type WaterOptics } from '../src/core/types';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import type { IBoatVisual } from '../src/core/contracts';
import { clamp, createRng, DEG, smoothstep, wrapAngle } from '../src/core/math';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T = tsl as unknown as Record<string, any>;

export interface TrackLook {
  env: EnvironmentSpec;
  water: WaterOptics;
}

export function trackLook(storm: boolean): TrackLook {
  const entry = TRACK_BY_ID[storm ? 'ironvale' : 'solaris'];
  return { env: entry.environment, water: entry.optics };
}

export function sunDirectionOf(env: EnvironmentSpec): THREE.Vector3 {
  return new THREE.Vector3().setFromSphericalCoords(1, (90 - env.sunElevationDeg) * DEG, env.sunAzimuthDeg * DEG);
}

/**
 * The test course flattened, so the stand-in ocean grid matches the sampler exactly. `level` raises
 * the whole course, e.g. to the +72 m of the Ironvale upper reservoir.
 */
export function createFlatCourse(storm: boolean, level = 0): { spline: TrackSpline; water: WaterField } {
  const layout = createTestLayout();
  for (const branch of layout.branches) {
    for (const p of branch.points) {
      p.y = level;
      p.bank = 0;
      p.waves = 1;
      p.slope = 0;
    }
  }
  const spline = new TrackSpline([layout.branches[0]!]);
  const waves = storm ? { ...TEST_WAVES, windSpeed: 20, swellAmp: 1.2, chopAmp: 0.55, choppiness: 1.4 } : TEST_WAVES;
  return { spline, water: new WaterField(spline, waves) };
}

// ───────────────────────── sky ─────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;

function makeSky(look: TrackLook, sunDir: THREE.Vector3): (dir: N) => N {
  const { vec3, vec2, float, mix, pow, saturate, dot, max, smoothstep: ss, uniform, mx_fractal_noise_float } = T;
  const storm = look.env.storm;
  const L = uniform(sunDir);
  const sunColor = uniform(new THREE.Color(look.env.sunColor));
  const horizon = uniform(new THREE.Color(storm ? '#34465a' : '#b9dcf0'));
  const zenith = uniform(new THREE.Color(storm ? '#0d1521' : '#2a72c9'));
  return (dir: N) => {
    const up = max(dir.y, 0);
    let color = mix(horizon, zenith, pow(up, storm ? 0.55 : 0.42));
    if (storm) {
      const plane = vec2(dir.x, dir.z).div(up.add(0.18));
      const clouds = mx_fractal_noise_float(vec3(plane.mul(1.15), 0.5), 5, 2.1, 0.55);
      color = mix(color, uniform(new THREE.Color('#52657a')), ss(0.0, 0.75, clouds).mul(0.85));
      color = mix(color, uniform(new THREE.Color('#080d16')), ss(0.05, -0.55, clouds).mul(0.8));
    } else {
      const toSun = saturate(dot(dir, L));
      color = color.add(sunColor.mul(pow(toSun, 900).mul(30).add(pow(toSun, 18).mul(0.35)).add(pow(toSun, 3).mul(0.08))));
      const plane = vec2(dir.x, dir.z).div(up.add(0.12));
      const clouds = mx_fractal_noise_float(vec3(plane.mul(0.75), 3.1), 4, 2.2, 0.55);
      color = mix(color, uniform(new THREE.Color('#ffffff')).mul(0.95), ss(0.12, 0.7, clouds).mul(0.55).mul(ss(0.02, 0.2, up)));
    }
    return mix(horizon.mul(float(storm ? 0.9 : 1.02)), color, ss(-0.01, 0.06, dir.y));
  };
}

// ───────────────────────── water ─────────────────────────

export interface StageWater {
  mesh: THREE.Mesh;
  update(time: number, camera: THREE.Camera): void;
}

function makeWater(
  look: TrackLook, field: WaterField, sunDir: THREE.Vector3, sky: (dir: N) => N, level: number,
): StageWater {
  const {
    vec2, vec3, vec4, float, mix, pow, saturate, dot, min, sin, cos, normalize, reflect, length, abs,
    smoothstep: ss, uniform, uniformArray, positionGeometry, cameraPosition, Fn, Loop, mx_noise_float,
    varyingProperty,
  } = T;
  const waveA = field.waves.map((w) => new THREE.Vector4(w.dirX, w.dirZ, w.k, w.omega));
  const waveB = field.waves.map((w) => new THREE.Vector4(w.amplitude, w.steepness, w.phase, 0));
  const uA = uniformArray(waveA, 'vec4');
  const uB = uniformArray(waveB, 'vec4');
  const uTime = uniform(0);
  const uOffset = uniform(new THREE.Vector2());
  const L = uniform(sunDir);
  const storm = look.env.storm;
  const deep = uniform(new THREE.Color(look.water.deepColor));
  const shallow = uniform(new THREE.Color(look.water.shallowColor));
  const sss = uniform(new THREE.Color(look.water.sssColor));
  const sunColor = uniform(new THREE.Color(look.env.sunColor).multiplyScalar(look.env.sunIntensity));
  const ambient = uniform(new THREE.Color(look.env.ambientColor).multiplyScalar(look.env.ambientIntensity));
  const fogColor = uniform(new THREE.Color(look.env.fogColor));
  const fog = uniform(new THREE.Vector2(look.env.fogNear, look.env.fogFar));

  const vNormal = varyingProperty('vec3', 'vWaterNormal');
  const vWorld = varyingProperty('vec3', 'vWaterWorld');

  const material = new THREE.NodeMaterial();
  material.positionNode = Fn(() => {
    const rest = positionGeometry.xz.add(uOffset).toVar();
    const p = vec3(rest.x, level, rest.y).toVar();
    const n = vec3(0, 1, 0).toVar();
    Loop(waveA.length, ({ i }: { i: N }) => {
      const a = uA.element(i);
      const b = uB.element(i);
      const theta = a.z.mul(a.x.mul(rest.x).add(a.y.mul(rest.y))).sub(a.w.mul(uTime)).add(b.z);
      const s = sin(theta);
      const c = cos(theta);
      p.x.subAssign(b.y.mul(b.x).mul(a.x).mul(s));
      p.z.subAssign(b.y.mul(b.x).mul(a.y).mul(s));
      p.y.addAssign(b.x.mul(c));
      n.x.addAssign(a.z.mul(b.x).mul(a.x).mul(s));
      n.z.addAssign(a.z.mul(b.x).mul(a.y).mul(s));
      n.y.subAssign(b.y.mul(a.z).mul(b.x).mul(c));
    });
    vNormal.assign(n);
    vWorld.assign(p);
    return p;
  })();

  material.colorNode = Fn(() => {
    const world = vWorld;
    const toEye = cameraPosition.sub(world);
    const distance = length(toEye);
    const V = toEye.div(distance);
    const detail = float(1).sub(ss(40, 260, distance));
    const q = world.xz;
    const e = float(0.12);
    const ripple = (p: N): N => mx_noise_float(vec3(p.mul(0.9).add(vec2(uTime.mul(1.3), uTime.mul(0.4))), 0)).mul(0.55)
      .add(mx_noise_float(vec3(p.mul(2.4).sub(vec2(uTime.mul(0.9), uTime.mul(1.7))), 4)).mul(0.22));
    const h0 = ripple(q);
    const gx = ripple(q.add(vec2(e, 0))).sub(h0).div(e);
    const gz = ripple(q.add(vec2(0, e))).sub(h0).div(e);
    const N0 = normalize(vNormal);
    const normal = normalize(vec3(N0.x.sub(gx.mul(0.16).mul(detail)), N0.y, N0.z.sub(gz.mul(0.16).mul(detail))));
    const fresnel = pow(float(1).sub(saturate(dot(normal, V))), 5).mul(0.98).add(0.02);
    const R = reflect(V.negate(), normal).toVar();
    R.y.assign(abs(R.y));
    const reflected = sky(normalize(R));
    const lit = ambient.mul(0.75).add(sunColor.mul(saturate(dot(normal, L)).mul(0.12)));
    const crest = ss(-0.1, 1.15, world.y.sub(level));
    const body = mix(deep, shallow, crest.mul(0.22).add(0.035)).mul(lit.add(0.12));
    const scatter = sss.mul(pow(saturate(dot(V, L.negate().add(normal.mul(0.45)))), 4).mul(crest).mul(look.water.sssIntensity * 0.8));
    const half = normalize(V.add(L));
    const glint = sunColor.mul(pow(saturate(dot(normal, half)), 600).mul(7).add(pow(saturate(dot(normal, half)), 80).mul(0.12)))
      .mul(storm ? 0.25 : 1);
    const color = mix(body.add(scatter), reflected, min(fresnel, 0.9)).add(glint).toVar();
    const foamNoise = mx_noise_float(vec3(q.mul(1.7), uTime.mul(0.35))).mul(0.5).add(0.5);
    const foam = ss(0.55, 1.05, world.y.sub(level).add(foamNoise.mul(0.55).sub(0.25))).mul(ss(0.35, 0.8, foamNoise)).mul(storm ? 0.8 : 0.45);
    color.assign(mix(color, uniform(new THREE.Color(look.water.foamColor)).mul(ambient.mul(0.55).add(sunColor.mul(0.14))), foam));
    color.assign(mix(color, fogColor, ss(fog.x, fog.y, distance)));
    return vec4(color, 1);
  })();

  // A dense patch around the camera inside a coarse apron reaching the horizon.
  const geometry = buildOceanGrid();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = 'stage.water';
  const look3 = new THREE.Vector3();
  return {
    mesh,
    update(time: number, camera: THREE.Camera): void {
      uTime.value = time;
      camera.getWorldDirection(look3);
      const step = 1.5;
      (uOffset.value as THREE.Vector2).set(
        Math.round((camera.position.x + look3.x * 90) / step) * step,
        Math.round((camera.position.z + look3.z * 90) / step) * step,
      );
    },
  };
}

function buildOceanGrid(): THREE.BufferGeometry {
  const axis: number[] = [];
  for (let x = -180; x <= 180; x += 1.5) axis.push(x);
  let step = 1.5;
  let x = 180;
  while (x < 4200) {
    step *= 1.18;
    x += step;
    axis.push(x);
    axis.unshift(-x);
  }
  const n = axis.length;
  const positions = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) positions.set([axis[i]!, 0, axis[j]!], (j * n + i) * 3);
  }
  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], k);
      k += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

// ───────────────────────── boats ─────────────────────────

export interface StageBoat extends IBoatVisual {
  setOverdrive(on: boolean): void;
}

function hullGeometry(length: number, beam: number): THREE.BufferGeometry {
  const sections = 14;
  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= sections; i++) {
    const t = i / sections;
    const z = (t - 0.5) * length;
    const taper = Math.min(1, Math.pow(t / 0.55, 0.6));
    const w = beam * 0.5 * Math.max(0.04, taper);
    const keel = -0.42 + 0.32 * Math.pow(1 - Math.min(1, t / 0.4), 2);
    const sheer = 0.5 + 0.16 * Math.pow(1 - t, 2);
    rings.push([
      new THREE.Vector3(0, keel, z),
      new THREE.Vector3(w * 0.92, -0.08, z),
      new THREE.Vector3(w, 0.28, z),
      new THREE.Vector3(w * 0.74, sheer, z),
      new THREE.Vector3(0, sheer + 0.1, z),
      new THREE.Vector3(-w * 0.74, sheer, z),
      new THREE.Vector3(-w, 0.28, z),
      new THREE.Vector3(-w * 0.92, -0.08, z),
    ]);
  }
  const out: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void => {
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < sections; i++) {
    for (let j = 0; j < 8; j++) {
      const a = rings[i]![j]!;
      const b = rings[i]![(j + 1) % 8]!;
      const c = rings[i + 1]![j]!;
      const d = rings[i + 1]![(j + 1) % 8]!;
      tri(a, c, b);
      tri(b, c, d);
    }
  }
  const stern = rings[sections]!;
  for (let j = 1; j < 7; j++) tri(stern[0]!, stern[j + 1]!, stern[j]!);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createStageBoat(state: BoatState): StageBoat {
  const spec = state.spec;
  const livery = spec.liveries[state.liveryIndex]!;
  const root = new THREE.Group();
  const paint = new THREE.MeshStandardNodeMaterial({
    color: livery.primary, metalness: livery.metalness * 0.6, roughness: Math.max(0.18, livery.roughness), side: THREE.DoubleSide,
  });
  const trim = new THREE.MeshStandardNodeMaterial({ color: livery.secondary, metalness: 0.5, roughness: 0.3 });
  const glass = new THREE.MeshStandardNodeMaterial({ color: '#0a1118', metalness: 0.9, roughness: 0.08 });
  const hull = new THREE.Mesh(hullGeometry(spec.length, spec.beam), paint);
  root.add(hull);
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 12), glass);
  canopy.scale.set(spec.beam * 0.42, 0.62, spec.length * 0.26);
  canopy.position.set(0, 0.62, spec.length * 0.04);
  root.add(canopy);
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 1.1), trim);
    fin.position.set(side * spec.beam * 0.36, 0.9, spec.length * 0.4);
    fin.rotation.x = -0.35;
    root.add(fin);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, spec.length * 0.62), trim);
    stripe.position.set(side * spec.beam * 0.27, 0.63, spec.length * 0.12);
    root.add(stripe);
  }
  const wing = new THREE.Mesh(new THREE.BoxGeometry(spec.beam * 0.82, 0.08, 0.6), trim);
  wing.position.set(0, 1.18, spec.length * 0.46);
  root.add(wing);

  const nozzleGlow = new THREE.MeshStandardNodeMaterial({
    color: '#15171a', metalness: 0.8, roughness: 0.35, emissive: new THREE.Color(livery.glow), emissiveIntensity: 0.2,
  });
  const anchor = (x: number, y: number, z: number): THREE.Object3D => {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    root.add(o);
    return o;
  };
  const half = spec.length / 2;
  const nozzles = [-1, 1].map((side) => {
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, 0.5, 20, 1, true), paint);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(side * spec.beam * 0.2, 0.34, half + 0.08);
    root.add(tube);
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.17, 20), nozzleGlow);
    core.position.set(side * spec.beam * 0.2, 0.34, half + 0.2);
    root.add(core);
    return anchor(side * spec.beam * 0.2, 0.34, half + 0.36);
  });

  return {
    root,
    spec,
    nozzles,
    sternAnchor: anchor(0, 0.02, half + 0.05),
    chineLeft: anchor(-spec.beam * 0.5, 0.02, half * 0.2),
    chineRight: anchor(spec.beam * 0.5, 0.02, half * 0.2),
    cockpitAnchor: anchor(0, 1.2, 0),
    update(): void {},
    setLivery(): void {},
    setOverdrive(on: boolean): void {
      nozzleGlow.emissiveIntensity = on ? 7 : 0.25;
    },
    dispose(): void {
      root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      paint.dispose();
      trim.dispose();
      glass.dispose();
      nozzleGlow.dispose();
    },
  };
}

// ───────────────────────── fake driving ─────────────────────────

export interface DriveOptions {
  count: number;
  knots: number;
  overdrive: boolean;
  /** Player jumps so that it is mid-air at this simulation time (< 0: never). */
  jumpAt: number;
  /** Player holds a banked right-hand drift (-1..1, 0: normal weaving). */
  drift: number;
  /** Player grinds along the quay wall. */
  wall: boolean;
}

export const WALL_U = 23;
const START_S = 70;
const JUMP_LENGTH = 1.9;
const JUMP_HEIGHT = 4.2;

interface Plan {
  s0: number;
  u0: number;
  weave: number;
  period: number;
  phase: number;
  speed: number;
}

export class FakeRace {
  readonly states: BoatState[] = [];
  readonly boats: StageBoat[] = [];
  private readonly plans: Plan[] = [];
  private readonly sample = createWaterSample();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();

  constructor(
    private readonly spline: TrackSpline, private readonly water: WaterField, private readonly options: DriveOptions,
  ) {
    const rng = createRng(11);
    const roster = [0, 3, 6, 1, 4, 7, 2, 5, 8, 0, 3, 6];
    const offsets: [number, number][] = [
      [0, 0], [16, -10], [34, 9], [22, 14], [52, -4], [-9, 12], [70, 13], [-18, -13], [96, -11], [44, -17], [128, 3], [-34, 2],
    ];
    for (let i = 0; i < options.count; i++) {
      const spec = BOATS[roster[i]!]!;
      const state = createBoatState(i, spec);
      state.liveryIndex = i % 3 === 2 ? 1 : 0;
      state.isPlayer = i === 0;
      this.states.push(state);
      this.boats.push(createStageBoat(state));
      const [ds, du] = offsets[i]!;
      this.plans.push({
        s0: START_S + ds,
        u0: du,
        weave: i === 0 ? 3.2 : 2 + rng() * 5,
        period: i === 0 ? 4.6 : 3 + rng() * 3.5,
        phase: i === 0 ? 0.4 : rng() * Math.PI * 2,
        speed: options.knots * KT * (i === 0 ? 1 : 0.96 + rng() * 0.07),
      });
    }
  }

  private pathPoint(i: number, t: number, out: THREE.Vector3): THREE.Vector3 {
    const plan = this.plans[i]!;
    let u = plan.u0 + plan.weave * Math.sin((Math.PI * 2 * t) / plan.period + plan.phase);
    let s = plan.s0 + plan.speed * t;
    if (i === 0 && this.options.wall) u = WALL_U;
    if (i === 0 && this.options.drift !== 0) {
      // A long constant-radius sweep to the right (or left).
      u = -this.options.drift * 12 + this.options.drift * 22 * smoothstep(1.2, 5.2, t);
    }
    return this.spline.positionAt(0, s, u, 0, out);
  }

  update(t: number): void {
    const h = 0.06;
    for (let i = 0; i < this.states.length; i++) {
      const state = this.states[i]!;
      const visual = this.boats[i]!;
      const plan = this.plans[i]!;
      const p = this.pathPoint(i, t, this.a);
      const before = this.pathPoint(i, t - h, this.b);
      const after = this.pathPoint(i, t + h, this.c);
      const vx = (after.x - before.x) / (2 * h);
      const vz = (after.z - before.z) / (2 * h);
      const yawNext = Math.atan2(-(after.x - p.x), -(after.z - p.z));
      const yawPrevious = Math.atan2(-(p.x - before.x), -(p.z - before.z));
      const yawRate = wrapAngle(yawNext - yawPrevious) / h;
      let yaw = Math.atan2(-vx, -vz);
      let steer = clamp(-yawRate * 2.6, -1, 1);
      if (i === 0 && this.options.drift !== 0) {
        const hold = smoothstep(1.4, 2.4, t);
        steer = this.options.drift * hold;
        // The hull points into the turn while the velocity lags behind it.
        yaw -= this.options.drift * 0.3 * hold;
      }

      let lift = 0;
      state.airborne = false;
      let jumpPitch = 0;
      const jumpStart = i === 0 && this.options.jumpAt >= 0 ? this.options.jumpAt - JUMP_LENGTH * 0.55 : i % 4 === 3 ? 1.1 + (i % 3) : -10;
      const tau = (t - jumpStart) / JUMP_LENGTH;
      if (jumpStart > 0 && tau > 0 && tau < 1) {
        state.airborne = true;
        lift = 4 * JUMP_HEIGHT * tau * (1 - tau);
        jumpPitch = 0.2 * (1 - 2 * tau);
      }
      state.airTime = state.airborne ? tau * JUMP_LENGTH : 0;

      this.water.sample(p.x, p.y, p.z, t, null, this.sample, i);
      const y = p.y + (this.sample.height - p.y) * 0.75 + 0.1 + lift;
      state.position.set(p.x, y, p.z);
      state.velocity.set(vx, 0, vz);
      state.speed = Math.hypot(vx, vz);
      state.forwardSpeed = state.speed;
      state.yaw = yaw;
      state.steer = steer;
      state.roll = -steer * 0.36;
      state.pitch = 0.075 + jumpPitch;
      state.quaternion.setFromEuler(new THREE.Euler(state.pitch, yaw, state.roll, 'YXZ'));
      state.throttle = 1;
      state.immersion = state.airborne ? 0 : 0.6;
      state.overdrive = this.options.overdrive && (i === 0 || i % 3 === 1);
      state.morph = state.overdrive ? 1 : 0;
      state.wallContact = i === 0 && this.options.wall && t > 1 ? 0.2 : 0;
      this.spline.sampleAt(0, plan.s0 + plan.speed * t, i === 0 && this.options.wall ? WALL_U : plan.u0, state.sample);
      state.prevPosition.copy(state.position);
      state.prevQuaternion.copy(state.quaternion);

      visual.root.position.copy(state.position);
      visual.root.quaternion.copy(state.quaternion);
      visual.setOverdrive(state.overdrive);
      visual.root.updateMatrixWorld(true);
    }
  }
}

// ───────────────────────── scenery ─────────────────────────

function rockMaterial(color: string): THREE.Material {
  const { mx_fractal_noise_float, positionWorld, uniform, mix, smoothstep: ss, float } = T;
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const n = mx_fractal_noise_float(positionWorld.mul(0.16), 4, 2.2, 0.55);
  const base = uniform(new THREE.Color(color));
  material.colorNode = mix(base.mul(0.55), base.mul(1.15), ss(float(-0.4), float(0.5), n));
  return material;
}

export interface Stage {
  scene: THREE.Scene;
  water: StageWater;
  mistVolumes: MistVolume[];
  waterfallAt: THREE.Vector3;
}

export function buildStage(look: TrackLook, field: WaterField, spline: TrackSpline, level = 0): Stage {
  const scene = new THREE.Scene();
  const sunDir = sunDirectionOf(look.env);
  const sky = makeSky(look, sunDir);
  const { normalize, positionWorld, cameraPosition } = T;
  scene.backgroundNode = sky(normalize(positionWorld.sub(cameraPosition)));
  scene.fog = new THREE.Fog(look.env.fogColor, look.env.fogNear, look.env.fogFar);

  const sun = new THREE.DirectionalLight(look.env.sunColor, look.env.sunIntensity * 0.75);
  sun.position.copy(sunDir).multiplyScalar(100);
  scene.add(sun);
  scene.add(new THREE.HemisphereLight(look.env.ambientColor, look.water.deepColor, look.env.ambientIntensity * 1.5));

  const water = makeWater(look, field, sunDir, sky, level);
  scene.add(water.mesh);

  // Buoys give the eye something to rush past.
  const buoyGeometry = new THREE.ConeGeometry(0.75, 1.9, 12);
  const orange = new THREE.MeshStandardNodeMaterial({ color: '#e2571b', roughness: 0.55 });
  const white = new THREE.MeshStandardNodeMaterial({ color: '#e8e4da', roughness: 0.55 });
  const p = new THREE.Vector3();
  for (let s = 0; s < spline.mainLength; s += 34) {
    for (const u of [-27, 30]) {
      spline.positionAt(0, s, u, 0.55, p);
      const buoy = new THREE.Mesh(buoyGeometry, Math.round(s / 34) % 2 ? orange : white);
      buoy.position.copy(p);
      scene.add(buoy);
    }
  }

  // Concrete quay for wall-scrape sparks and soft-particle intersections.
  const concrete = rockMaterial(look.env.storm ? '#6c727a' : '#b9ac95');
  const wall = new THREE.Mesh(new THREE.BoxGeometry(2, 4.4, 330), concrete);
  spline.positionAt(0, 330, WALL_U + 2.75, 0.5, p);
  wall.position.copy(p);
  scene.add(wall);

  // A cliff with a waterfall on the port side, and standing mist at its foot.
  const rock = rockMaterial(look.env.storm ? '#3d4248' : '#cbb68e');
  const rng = createRng(5);
  const boulder = new THREE.IcosahedronGeometry(1, 3);
  const position = boulder.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(position, i);
    const bump = 1 + 0.22 * Math.sin(v.x * 5.1) * Math.sin(v.y * 4.3 + 1) * Math.sin(v.z * 6.2 + 2) + 0.08 * Math.sin(v.x * 13 + v.z * 11);
    v.multiplyScalar(bump);
    position.setXYZ(i, v.x, v.y, v.z);
  }
  boulder.computeVertexNormals();
  for (let i = 0; i < 26; i++) {
    const mesh = new THREE.Mesh(boulder, rock);
    mesh.position.set(-62 - rng() * 22, level + rng() * 6, -170 - i * 8 - rng() * 6);
    mesh.scale.set(10 + rng() * 8, 12 + rng() * 22, 9 + rng() * 7);
    mesh.rotation.set(rng() * 0.5, rng() * 6, rng() * 0.5);
    scene.add(mesh);
  }
  const fallMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true });
  {
    const { uv, vec3, vec4, mx_noise_float, uniform, mix, smoothstep: ss, time } = T;
    const streaks = mx_noise_float(vec3(uv().x.mul(26), uv().y.mul(3).add(time.mul(1.6)), 0)).mul(0.5).add(0.5);
    const light = uniform(new THREE.Color(look.env.storm ? '#46566a' : '#e6f4fb'));
    fallMaterial.colorNode = vec4(mix(light.mul(0.55), light, streaks), ss(0.15, 0.75, streaks).mul(ss(0, 0.18, uv().x)).mul(ss(1, 0.82, uv().x)));
  }
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(16, 34), fallMaterial);
  fall.position.set(-43, level + 16.5, -262);
  fall.rotation.y = Math.PI / 2;
  scene.add(fall);
  const waterfallAt = new THREE.Vector3(-40, level, -262);
  const mistVolumes: MistVolume[] = [
    { x: -39, y: level, z: -262, radius: 13, height: 15, density: 0.95 },
    { x: -37, y: level, z: -250, radius: 10, height: 8, density: 0.7 },
    { x: -38, y: level, z: -277, radius: 11, height: 9, density: 0.7 },
  ];
  return { scene, water, mistVolumes, waterfallAt };
}
