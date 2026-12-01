/**
 * Neon Ring Slalom rings, visible only in 'slalom' mode. Waiting rings swell on every beat; a pass erupts smoothly
 * to RING_PASS_PEAK over RING_PASS_ATTACK_S, blazing gold-lime, then shrinks away; a miss turns hot red; discs and
 * stalks have no moving ripples.
 *
 * Same contract as the shared builder: 'rings' group with 'rings:tubes' / 'rings:discs' / 'rings:stalks', ring index
 * from bus 'ring:pass' / 'ring:miss' (other), reset on 'race:start' and setMode('slalom'). update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { clamp, float, length, positionGeometry, positionView, pow, smoothstep, vec3 } from 'three/tsl';
import type { GameMode } from '../../../../core/types';
import { smoothstepRev } from '../../kit/fxImpl';
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { Owner, addPhaseAttribute, createInstanced, dist2, frameQuat, holoTubeMaterial, phaseOf } from '../gameplayKit';
import { NEON, beatSwellAt } from './neonKit';

export const RING_PASS_ATTACK_S = 0.12;
export const RING_PASS_PEAK = 2.1;
export const RING_PASS_SECONDS = 1.0;
/** Brightness of the pass colour at the top of the attack, relative to the idle ring. */
export const RING_PASS_GAIN = 3.2;
/** Extra size of a waiting ring at the top of a beat. */
const BEAT_RING = 0.09;
const CULL = 650;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const IDLE = new THREE.Color(NEON.cyan);
const PASSED = new THREE.Color(NEON.lime);
const MISSED = new THREE.Color(0.9, 0.02, 0.08);

function buildStalkGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const w = 0.5;
  const pos = [-w, 0, 0, w, 0, 0, w, 1, 0, -w, 1, 0, 0, 0, -w, 0, 0, w, 0, 1, w, 0, 1, -w];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return g;
}

function additive(name: string): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = name;
  m.side = THREE.DoubleSide;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  return m;
}

export const buildNeonRings: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.rings;
  const n = defs.length;
  if (n === 0) return;
  const owner = new Owner();
  const group = owner.obj(new THREE.Group(), ctx.root);
  group.name = 'rings';
  group.visible = false;

  const d = ctx.q.detail;
  const tubeShape = new GeoBuilder();
  tubeShape.torus(
    xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0), 1, 0.065, d >= 0.85 ? 64 : d >= 0.6 ? 44 : 32, d >= 0.85 ? 10 : d >= 0.6 ? 8 : 6,
  );
  const tubeGeo = owner.geo(tubeShape.build(false));
  const discGeo = owner.geo(new THREE.CircleGeometry(1, 40));
  const stalkGeo = owner.geo(buildStalkGeometry());
  const tubePhase = addPhaseAttribute(tubeGeo, n);

  const tubeMat = owner.mat(holoTubeMaterial(ctx.fx.time, { gain: 3.6, additive: false, dashes: 8, speed: 2.0 }));
  const discMat = owner.mat(additive('neon:ringDisc'));
  const rad = length(positionGeometry.xy);
  discMat.colorNode = vec3(2.2);
  // steady soft rim, fading to zero at the edge and near the camera. The middle is all but clear: on the dark water a
  // filled disc read as a solid dome that hid the route and anything waiting beyond the ring
  const rim = smoothstep(0.68, 0.9, rad).mul(smoothstepRev(1.0, 0.9, rad));
  discMat.opacityNode = clamp(float(0.008).add(rim.mul(0.16)), 0, 0.2).mul(smoothstep(2.0, 7.0, positionView.length()));
  const stalkMat = owner.mat(additive('neon:ringStalk'));
  stalkMat.colorNode = vec3(2.2);
  stalkMat.opacityNode = clamp(pow(positionGeometry.y, float(1.4)).mul(0.28), 0, 0.4);

  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const radius = new Float32Array(n);
  const stalkH = new Float32Array(n);
  const stalkY0 = new Float32Array(n);
  const stalkYaw = new Float32Array(n);
  const phase = new Float32Array(n);
  const stalkOf = new Int32Array(n).fill(-1);
  const baseQuat: THREE.Quaternion[] = [];
  let stalks = 0;
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const r = defs[i]!;
    ctx.frame(r.branch, r.s, r.u, r.h, f);
    px[i] = f.x; py[i] = f.y; pz[i] = f.z;
    radius[i] = r.radius;
    phase[i] = phaseOf(i, 5);
    baseQuat.push(frameQuat(f, new THREE.Quaternion()));
    const len = r.h - r.radius - 0.1;
    if (r.h >= 6 && len > 0.5) {
      stalkOf[i] = stalks++;
      stalkH[i] = len;
      stalkY0[i] = f.y - r.h;
      stalkYaw[i] = f.yaw;
    }
  }

  const tubes = createInstanced(owner, group, tubeGeo, tubeMat, n, 'rings:tubes', true);
  const discs = createInstanced(owner, group, discGeo, discMat, n, 'rings:discs', true);
  const stalkMesh = stalks > 0 ? createInstanced(owner, group, stalkGeo, stalkMat, stalks, 'rings:stalks', true) : null;
  const slotOf = new Int32Array(n).fill(-1);
  tubes.userData.slotOf = slotOf;
  for (const m of [tubes, discs, stalkMesh]) if (m) m.count = 0;
  const tubeCol = tubes.instanceColor!.array as Float32Array;
  const discCol = discs.instanceColor!.array as Float32Array;
  const stalkCol = stalkMesh ? (stalkMesh.instanceColor!.array as Float32Array) : null;

  const state = new Uint8Array(n); // 0 idle, 1 passed, 2 missed
  tubes.userData.state = state;
  const age = new Float32Array(n);
  const reset = (): void => {
    state.fill(0);
    age.fill(0);
  };
  owner.on(ctx.bus.on('ring:pass', (e) => {
    const k = e.other;
    if (k < 0 || k >= n) return;
    state[k] = 1;
    age[k] = 0;
  }));
  owner.on(ctx.bus.on('ring:miss', (e) => {
    const k = e.other;
    if (k >= 0 && k < n && state[k] !== 1) state[k] = 2;
  }));
  owner.on(ctx.bus.on('race:start', reset));

  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const cull2 = CULL * CULL;
  const colour = new THREE.Color();
  let prevDrawn = 0;

  const part: DynamicPart = {
    setMode(mode: GameMode) {
      const on = mode === 'slalom';
      if (on) reset();
      group.visible = on;
    },
    update(dt, time, camera) {
      if (!group.visible) return;
      const beat = beatSwellAt(ctx, time);
      let w = 0;
      let ws = 0;
      for (let i = 0; i < n; i++) {
        const st = state[i]!;
        let a = age[i]!;
        let scale = radius[i]!;
        let drawn = dist2(camera, px[i]!, py[i]!, pz[i]!) < cull2;
        let discK = 1;
        colour.copy(IDLE);
        if (st === 1) {
          a += dt;
          age[i] = a;
          if (a >= RING_PASS_SECONDS) {
            drawn = false;
          } else if (a < RING_PASS_ATTACK_S) {
            const k = a / RING_PASS_ATTACK_S;
            scale *= 1 + (RING_PASS_PEAK - 1) * k;
            colour.lerp(PASSED, k).multiplyScalar(1 + (RING_PASS_GAIN - 1) * k);
          } else {
            const rest = 1 - (a - RING_PASS_ATTACK_S) / (RING_PASS_SECONDS - RING_PASS_ATTACK_S);
            scale *= RING_PASS_PEAK * rest;
            colour.copy(PASSED).multiplyScalar(1 + (RING_PASS_GAIN - 1) * rest);
          }
        } else if (st === 2) {
          colour.copy(MISSED);
          discK = 0.4;
        } else {
          scale *= 1 + BEAT_RING * beat;
        }
        slotOf[i] = -1;
        if (!drawn) continue;
        slotOf[i] = w;
        const ph = phase[i]!;
        const bob = st === 1 ? 0 : Math.sin(time * 1.3 + ph) * 0.14;
        pos.set(px[i]!, py[i]! + bob, pz[i]!);
        eul.set(0, 0, st === 1 ? a * 2 : Math.sin(time * 0.7 + ph) * 0.05, 'YXZ');
        q2.setFromEuler(eul);
        q.copy(baseQuat[i]!).multiply(q2);
        tubes.setMatrixAt(w, m4.compose(pos, q, sca.setScalar(scale)));
        discs.setMatrixAt(w, m4.compose(pos, q, sca.setScalar(scale * 0.985)));
        tubeCol[w * 3] = colour.r; tubeCol[w * 3 + 1] = colour.g; tubeCol[w * 3 + 2] = colour.b;
        discCol[w * 3] = colour.r * discK; discCol[w * 3 + 1] = colour.g * discK; discCol[w * 3 + 2] = colour.b * discK;
        tubePhase.array[w] = ph;
        w++;
        const sidx = stalkOf[i]!;
        if (sidx < 0 || !stalkMesh || !stalkCol) continue;
        const fade = st === 1 ? Math.max(0, 1 - a / 0.4) : 1;
        if (fade <= 0) continue;
        pos.set(px[i]!, stalkY0[i]!, pz[i]!);
        q.setFromAxisAngle(Y_AXIS, stalkYaw[i]!);
        const sw = Math.max(0.0001, radius[i]! * 0.12 * fade);
        stalkMesh.setMatrixAt(ws, m4.compose(pos, q, sca.set(sw, stalkH[i]! * fade, sw)));
        stalkCol[ws * 3] = colour.r * discK; stalkCol[ws * 3 + 1] = colour.g * discK; stalkCol[ws * 3 + 2] = colour.b * discK;
        ws++;
      }
      tubes.count = w;
      discs.count = w;
      tubes.visible = w > 0;
      discs.visible = w > 0;
      if (stalkMesh) { stalkMesh.count = ws; stalkMesh.visible = ws > 0; }
      if (w > 0 || prevDrawn > 0) {
        tubes.instanceMatrix.needsUpdate = true;
        discs.instanceMatrix.needsUpdate = true;
        tubes.instanceColor!.needsUpdate = true;
        discs.instanceColor!.needsUpdate = true;
        tubePhase.attr.needsUpdate = true;
        if (stalkMesh) {
          stalkMesh.instanceMatrix.needsUpdate = true;
          stalkMesh.instanceColor!.needsUpdate = true;
        }
      }
      prevDrawn = w;
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
