/**
 * Ring Slalom plasma rings (spec 2.7; tube radius is 0.07 x ring radius, ~0.35 m for a 5 m ring): 28-36 floating / aerial rings, visible only in 'slalom' mode.
 *
 * Draw calls: one InstancedMesh each for the HDR plasma tubes, the shimmering inner discs and (for aerial
 * rings) the light stalks, all driven by per-instance colour. Ring plane normal = the track tangent.
 * Index i of layout.rings is the ring index of bus 'ring:pass' / 'ring:miss' (other = index):
 *   pass -> green-white flash, pop, then shrink-fade away;   miss -> dim crimson (stays);
 * everything resets on bus 'race:start' and whenever setMode('slalom') is called.
 */
import * as THREE from 'three/webgpu';
import { atan, attribute, clamp, float, length, mix, positionGeometry, positionView, pow, sin, smoothstep, vec3 } from 'three/tsl';
import { smoothstepRev } from '../kit/fxImpl';
import type { GameMode } from '../../../core/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import { Owner, addPhaseAttribute, createInstanced, dist2, frameQuat, holoTubeMaterial, phaseOf, timeNode } from './gameplayKit';

const CULL = 650;
const WHITE = new THREE.Color(1, 1, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const PASS_SECONDS = 1.0;

const IDLE = new THREE.Color(0.0, 0.85, 1.0);
const PASSED = new THREE.Color(0.55, 1.0, 0.65);
const MISSED = new THREE.Color(0.55, 0.03, 0.06);

function buildTubeGeometry(unitTube: number, detail = 1): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // sector:budget: full tessellation on ultra/high, 44 x 8 on medium, 32 x 6 on low
  const seg = detail >= 0.85 ? 64 : detail >= 0.6 ? 44 : 32;
  const tube = detail >= 0.85 ? 10 : detail >= 0.6 ? 8 : 6;
  g.torus(xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0), 1, unitTube, seg, tube);
  return g.build(false);
}

function buildStalkGeometry(): THREE.BufferGeometry {
  // two crossed vertical quads, y 0..1
  const g = new THREE.BufferGeometry();
  const w = 0.5;
  const pos = [-w, 0, 0, w, 0, 0, w, 1, 0, -w, 1, 0, 0, 0, -w, 0, 0, w, 0, 1, w, 0, 1, -w];
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return g;
}

export const buildRings: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.rings;
  const n = defs.length;
  if (n === 0) return;
  const owner = new Owner();
  const group = owner.obj(new THREE.Group(), ctx.root);
  group.name = 'rings';
  group.visible = false;

  const tubeGeo = owner.geo(buildTubeGeometry(0.07, ctx.q.detail));
  const discGeo = owner.geo(new THREE.CircleGeometry(1, 40));
  const stalkGeo = owner.geo(buildStalkGeometry());
  const tubePhase = addPhaseAttribute(tubeGeo, n);
  const discPhase = addPhaseAttribute(discGeo, n);

  const tubeMat = owner.mat(holoTubeMaterial(ctx.fx.time, { gain: 2.8, additive: false, dashes: 14, speed: 3.2 }));

  const discMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  discMat.side = THREE.DoubleSide;
  discMat.transparent = true;
  discMat.depthWrite = false;
  discMat.blending = THREE.AdditiveBlending;
  discMat.fog = false;
  {
    const t = timeNode(ctx.fx.time);
    const ph = attribute('aPhase', 'float');
    const rad = length(positionGeometry.xy);
    const ang = atan(positionGeometry.y, positionGeometry.x);
    const ripple = sin(rad.mul(13).sub(t.mul(3.0)).add(sin(ang.mul(3).add(t.mul(0.9))).mul(1.6)).add(ph)).mul(0.5).add(0.5);
    discMat.colorNode = vec3(1.6);
    // radial soft: the rim glows but fades to exactly zero at the edge (no hard disc outline); fades near the camera
    const rim = smoothstep(0.7, 0.9, rad).mul(smoothstepRev(1.0, 0.9, rad));
    discMat.opacityNode = clamp(float(0.04).add(ripple.mul(0.07)).add(rim.mul(0.1)), 0, 0.3)
      .mul(smoothstepRev(1.0, 0.82, rad).mul(0.6).add(0.4).mul(smoothstepRev(1.0, 0.98, rad)))
      .mul(smoothstep(2.0, 7.0, positionView.length()));
  }

  const stalkMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  stalkMat.side = THREE.DoubleSide;
  stalkMat.transparent = true;
  stalkMat.depthWrite = false;
  stalkMat.blending = THREE.AdditiveBlending;
  stalkMat.fog = false;
  {
    const t = timeNode(ctx.fx.time);
    const y = positionGeometry.y;
    const streak = sin(y.mul(40).sub(t.mul(6))).mul(0.5).add(0.5);
    stalkMat.colorNode = vec3(1.4);
    stalkMat.opacityNode = clamp(pow(y, 1.4).mul(0.32).mul(mix(float(0.55), float(1), streak)), 0, 0.5);
  }

  // placement
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const rad = new Float32Array(n);
  const stalkH = new Float32Array(n);
  const stalkY0 = new Float32Array(n);
  const phase = new Float32Array(n);
  const baseQuat: THREE.Quaternion[] = [];
  const stalkOf = new Int32Array(n).fill(-1);
  const stalkYaw = new Float32Array(n);
  let stalks = 0;
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const r = defs[i]!;
    ctx.frame(r.branch, r.s, r.u, r.h, f);
    px[i] = f.x; py[i] = f.y; pz[i] = f.z;
    rad[i] = r.radius;
    phase[i] = phaseOf(i, 5);
    baseQuat.push(frameQuat(f, new THREE.Quaternion()));
    const len = r.h - r.radius - 0.1;
    if (r.h >= 6 && len > 0.5) {
      stalkOf[i] = stalks++;
      stalkH[i] = len;
      stalkY0[i] = f.y - r.h; // water level under the ring
      stalkYaw[i] = f.yaw;
    }
  }

  const tubes = createInstanced(owner, group, tubeGeo, tubeMat, n, 'rings:tubes', true);
  const discs = createInstanced(owner, group, discGeo, discMat, n, 'rings:discs', true);
  const stalkMesh = stalks > 0 ? createInstanced(owner, group, stalkGeo, stalkMat, stalks, 'rings:stalks', true) : null;
  tubes.castShadow = false;
  // Only drawn rings are packed at the front of the instance buffers (mesh.count), so far rings and rings that
  // already faded out cost nothing. slotOf[i] = instance slot of ring i, -1 when not drawn.
  const slotOf = new Int32Array(n).fill(-1);
  tubes.userData.slotOf = slotOf;
  for (const m of [tubes, discs, stalkMesh]) if (m) m.count = 0;
  const tubeCol = tubes.instanceColor!.array as Float32Array;
  const discCol = discs.instanceColor!.array as Float32Array;
  const stalkCol = stalkMesh ? (stalkMesh.instanceColor!.array as Float32Array) : null;

  // state
  const state = new Uint8Array(n); // 0 idle, 1 passed, 2 missed
  tubes.userData.state = state;
  const age = new Float32Array(n);
  const tmpC = new THREE.Color();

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
    if (k < 0 || k >= n) return;
    if (state[k] === 1) return;
    state[k] = 2;
  }));
  owner.on(ctx.bus.on('race:start', () => reset()));

  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const q2 = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const cull2 = CULL * CULL;
  const qYaw = new THREE.Quaternion();
  let prevDrawn = 0;

  const part: DynamicPart = {
    setMode(mode: GameMode) {
      const on = mode === 'slalom';
      if (on) reset();
      group.visible = on;
    },
    update(dt, time, camera) {
      if (!group.visible) return;
      let w = 0;
      let ws = 0;
      for (let i = 0; i < n; i++) {
        const st = state[i]!;
        let a = age[i]!;
        let scale = rad[i]!;
        let drawn = dist2(camera, px[i]!, py[i]!, pz[i]!) < cull2;
        let cr = IDLE.r;
        let cg = IDLE.g;
        let cb = IDLE.b;
        let discK = 1;
        if (st === 1) {
          a += dt;
          age[i] = a;
          if (a >= PASS_SECONDS) {
            drawn = false;
          } else {
            const t = a / PASS_SECONDS;
            const pop = t < 0.12 ? 1 + (t / 0.12) * 0.35 : 1.35 * (1 - (t - 0.12) / 0.88);
            scale *= Math.max(0, pop);
            const k = (1 - t) * (1 - t) * 3.2 + 0.6; // HDR flash decaying
            tmpC.copy(PASSED).lerp(WHITE, 1 - t).multiplyScalar(k);
            cr = tmpC.r; cg = tmpC.g; cb = tmpC.b;
          }
        } else if (st === 2) {
          cr = MISSED.r; cg = MISSED.g; cb = MISSED.b;
          discK = 0.25;
        }
        if (!drawn) {
          slotOf[i] = -1;
          continue;
        }
        slotOf[i] = w;
        const ph = phase[i]!;
        const bob = st === 1 ? 0 : Math.sin(time * 1.3 + ph) * 0.14;
        pos.set(px[i]!, py[i]! + bob, pz[i]!);
        eul.set(0, 0, st === 1 ? a * 5 : Math.sin(time * 0.7 + ph) * 0.05, 'YXZ');
        q2.setFromEuler(eul);
        q.copy(baseQuat[i]!).multiply(q2);
        m4.compose(pos, q, sca.set(scale, scale, scale));
        tubes.setMatrixAt(w, m4);
        const ds = scale * 0.985;
        m4.compose(pos, q, sca.set(ds, ds, ds));
        discs.setMatrixAt(w, m4);
        tubeCol[w * 3] = cr; tubeCol[w * 3 + 1] = cg; tubeCol[w * 3 + 2] = cb;
        discCol[w * 3] = cr * discK; discCol[w * 3 + 1] = cg * discK; discCol[w * 3 + 2] = cb * discK;
        tubePhase.array[w] = ph;
        discPhase.array[w] = ph;
        w++;
        const sidx = stalkOf[i]!;
        if (sidx >= 0 && stalkMesh && stalkCol) {
          const fade = st === 1 ? Math.max(0, 1 - a / 0.4) : 1;
          if (fade > 0) {
            pos.set(px[i]!, stalkY0[i]!, pz[i]!);
            qYaw.setFromAxisAngle(Y_AXIS, stalkYaw[i]!);
            const sw = Math.max(0.0001, rad[i]! * 0.12 * fade);
            m4.compose(pos, qYaw, sca.set(sw, stalkH[i]! * fade, sw));
            stalkMesh.setMatrixAt(ws, m4);
            stalkCol[ws * 3] = cr * discK; stalkCol[ws * 3 + 1] = cg * discK; stalkCol[ws * 3 + 2] = cb * discK;
            ws++;
          }
        }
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
        discPhase.attr.needsUpdate = true;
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
