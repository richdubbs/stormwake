/**
 * Toroidal, boat-centred shallow water simulation (spec 4.2 C): [h, u, v, foam] on a 512 or 256
 * grid over a 160 m window around the focus boat.
 *
 * Toroidal addressing: the cell with world index (wi, wj) always lives at (wi mod N, wj mod N), so
 * the render texture is sampled with a repeat sampler at worldXZ / 160 and nothing is ever copied
 * when the window moves. A texel whose world index changed since last frame (the leading edge) is
 * cleared before use.
 *
 * Per frame: inject (hulls, jets, splash rings, edge clearing) -> 4 substeps -> resolve (foam
 * advection + gradients into an rgba16f texture). State is full float32 in ping-pong storage
 * buffers; only the resolved output is half float.
 *
 * Stability: forward-backward (symplectic) integration at CFL <= 0.15, velocity and height damping,
 * a little height diffusion against grid noise, an absorbing sponge at the window edge (so the
 * torus never leaks waves from one side to the other) and hard clamps on every channel.
 */
import * as THREE from 'three/webgpu';
import { MAX_BOATS, type BoatState } from '../core/types';
import { clamp } from '../core/math';
import {
  Fn, If, Loop, abs, clamp as tclamp, dot, exp, float, floor, fract, instanceIndex, int,
  length, max, min, mix, saturate, sign, sin, smoothstep, sqrt, storage, textureStore, uint,
  uniform, uniformArray, uvec2, vec2, vec4, type Node,
} from './tsl';

export const SWE_WINDOW = 160;
export const SWE_SUBSTEPS = 4;
export const MAX_SWE_IMPULSES = 16;
const MAX_FRAME_DT = 1 / 30;
const DEPTH = 3.2; // effective water depth: wave speed sqrt(g H) = 5.6 m/s
const G = 9.81;
const H_LIMIT = 1.4;
const U_LIMIT = 7;

export interface SweStats {
  maxAbsHeight: number;
  maxAbsVelocity: number;
  maxFoam: number;
  rmsHeight: number;
  /** 99.9th percentile of |height|, m (the solver's own units, before any shading gain). */
  p999Height: number;
  finite: boolean;
}

const v4Array = (n: number): THREE.Vector4[] => Array.from({ length: n }, () => new THREE.Vector4());

export class ToroidalSWECompute {
  readonly size: number;
  readonly cellSize: number;
  /** rgba16f: (height m, dh/dx, dh/dz, foam 0..1.5). */
  readonly texture: THREE.StorageTexture;
  /** World XZ of the current window centre. */
  readonly center = new THREE.Vector2();

  private readonly boatA = v4Array(MAX_BOATS); // cur x, z, prev x, z
  private readonly boatB = v4Array(MAX_BOATS); // forward x, z, half length, half beam
  private readonly boatC = v4Array(MAX_BOATS); // speed, strength, throttle, 0
  private readonly impulses = v4Array(MAX_SWE_IMPULSES); // x, z, radius, strength
  private readonly lastX = new Float64Array(MAX_BOATS);
  private readonly lastZ = new Float64Array(MAX_BOATS);
  private readonly lastSeen = new Float64Array(MAX_BOATS).fill(-1e9);
  private pending = 0;
  private parity = 0;
  private needsReset = true;
  private readonly forward = new THREE.Vector3();

  private readonly uOrigin = uniform(new THREE.Vector2(), 'ivec2');
  private readonly uPrevOrigin = uniform(new THREE.Vector2(), 'ivec2');
  private readonly uReset = uniform(1, 'int');
  private readonly uDt = uniform(1 / 60);
  private readonly uSubDt = uniform(1 / 240);
  private readonly uTime = uniform(0);
  private readonly uBoatCount = uniform(0, 'int');
  private readonly uImpulseCount = uniform(0, 'int');

  private readonly frames: Node[][] = [];
  private readonly nodes: Node[] = [];
  private readonly buffers: THREE.StorageBufferAttribute[] = [];
  private readonly stateAttr: THREE.StorageBufferAttribute;
  private readonly foamAttr: THREE.StorageBufferAttribute[] = [];

  constructor(size: 512 | 256) {
    this.size = size;
    this.cellSize = SWE_WINDOW / size;
    const cells = size * size;

    const tex = new THREE.StorageTexture(size, size);
    tex.name = 'water.swe';
    tex.type = THREE.HalfFloatType;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    this.texture = tex;

    const attr = (itemSize: number): THREE.StorageBufferAttribute => {
      const a = new THREE.StorageBufferAttribute(new Float32Array(cells * itemSize), itemSize);
      this.buffers.push(a);
      return a;
    };
    const aAttr = attr(4);
    const bAttr = attr(4);
    const fAttr = attr(4);
    const foam0 = attr(1);
    const foam1 = attr(1);
    this.stateAttr = aAttr;
    this.foamAttr.push(foam0, foam1);

    const uBoatA = uniformArray(this.boatA, 'vec4');
    const uBoatB = uniformArray(this.boatB, 'vec4');
    const uBoatC = uniformArray(this.boatC, 'vec4');
    const uImpulses = uniformArray(this.impulses, 'vec4');

    const N = int(size);
    const dx = this.cellSize;
    const wrapInt = (v: Node): Node => v.mod(N).add(N).mod(N);
    const cellI = (): Node => int(instanceIndex.mod(uint(size)));
    const cellJ = (): Node => int(instanceIndex.div(uint(size)));
    const index = (i: Node, j: Node): Node => uint(j.mul(N).add(i));

    // ── Inject: edge clearing, hull pressure, jets, foam sources, splash rings ──
    const inject = (foamIndex: number): Node => {
      const state = storage(aAttr, 'vec4', cells);
      const forcing = storage(fAttr, 'vec4', cells);
      const foamRead = storage(this.foamAttr[foamIndex]!, 'float', cells);
      const node = Fn(() => {
        const i = cellI().toVar();
        const j = cellJ().toVar();
        const wi = this.uOrigin.x.add(wrapInt(i.sub(this.uOrigin.x))).toVar();
        const wj = this.uOrigin.y.add(wrapInt(j.sub(this.uOrigin.y))).toVar();
        const pwi = this.uPrevOrigin.x.add(wrapInt(i.sub(this.uPrevOrigin.x)));
        const pwj = this.uPrevOrigin.y.add(wrapInt(j.sub(this.uPrevOrigin.y)));
        const fresh = wi.notEqual(pwi).or(wj.notEqual(pwj)).or(this.uReset.equal(int(1)));
        const s = vec4(state.element(instanceIndex)).toVar();
        If(fresh, () => {
          s.assign(vec4(0));
          foamRead.element(instanceIndex).assign(float(0));
        });
        const p = vec2(float(wi).add(0.5), float(wj).add(0.5)).mul(dx).toVar();
        const pressure = float(0).toVar();
        const jet = vec2(0).toVar();
        const foamSrc = float(0).toVar();

        Loop({ start: int(0), end: this.uBoatCount, type: 'int', name: 'bi' }, ({ bi }: Node) => {
          const A = uBoatA.element(bi).toVar();
          const B = uBoatB.element(bi).toVar();
          const rel = p.sub(A.xy).toVar();
          const sweep = A.zw.sub(A.xy).toVar();
          const reach = length(sweep).add(B.z).add(11).toVar();
          If(dot(rel, rel).lessThan(reach.mul(reach)), () => {
            const C = uBoatC.element(bi).toVar();
            const len2 = dot(sweep, sweep).toVar();
            // Sweep the hull along the distance travelled this frame: no dotted wakes.
            const t = tclamp(dot(rel, sweep).div(max(len2, 1e-4)), 0, 1).toVar();
            const d = rel.sub(sweep.mul(t)).toVar();
            const fwd = B.xy;
            const right = vec2(fwd.y.negate(), fwd.x);
            const along = dot(d, fwd).toVar();
            const side = dot(d, right).toVar();
            const na = along.div(B.z).toVar();
            const nb = side.div(B.w).toVar();
            const speed = C.x;
            const strength = C.y;
            const planing = saturate(speed.div(40)).toVar();
            const hull = saturate(float(1).sub(na.mul(na))).mul(exp(nb.mul(nb).mul(-1.1))).toVar();
            pressure.addAssign(hull.mul(strength).mul(float(0.14).add(planing.mul(0.2))));

            // Chine spray: water thrown sideways off the aft half of the running surface.
            const aft = smoothstep(0.45, -0.25, na).mul(smoothstep(-1.45, -0.95, na)).toVar();
            const cq = abs(side).sub(B.w.mul(0.98)).div(0.5);
            const chine = exp(cq.mul(cq).negate()).mul(aft).toVar();
            jet.addAssign(right.mul(sign(side)).mul(chine).mul(speed.mul(0.2)).mul(strength));

            // Stern jet: a turbulent, foaming slug of water pushed aft.
            const behind = along.negate().sub(B.z.mul(0.82)).toVar();
            const tq = side.div(B.w.mul(0.6));
            const thruster = smoothstep(-0.2, 0.7, behind).mul(exp(max(behind, 0).div(-2.8)))
              .mul(exp(tq.mul(tq).negate())).toVar();
            // A boat held on the grid at full throttle keeps pushing at one spot, so the jet only
            // reaches full force once the hull is moving away from its own wash.
            const moving = saturate(speed.div(14));
            const push = C.z.mul(moving.mul(7.5).add(2.2)).add(speed.mul(0.09)).mul(strength);
            jet.subAssign(fwd.mul(thruster).mul(push));
            const cellNoise = fract(sin(
              float(wi).mul(12.9898).add(float(wj).mul(78.233))
                .add(floor(this.uTime.mul(37)).mul(3.17)),
            ).mul(43758.5453)).sub(0.5).toVar();
            s.x.addAssign(cellNoise.mul(thruster).mul(C.z.mul(0.7).add(0.15))
              .mul(saturate(speed.div(12))).mul(this.uDt).mul(2.2));

            // Foam ribbons: creamy centre wash plus two thin chine lines.
            const wq = side.div(B.w.mul(0.78).add(max(behind, 0).mul(0.09)));
            const wash = exp(wq.mul(wq).negate()).mul(smoothstep(0.2, -0.75, na))
              .mul(exp(max(behind, 0).div(-5.5)));
            const lace = chine.mul(1.15).add(hull.mul(smoothstep(0.55, 0.95, abs(nb))).mul(0.7));
            foamSrc.addAssign(wash.mul(2.3).add(lace.mul(2.1)).add(thruster.mul(2.4).mul(C.z))
              .mul(saturate(speed.sub(3).div(18))).mul(strength));
          });
        });

        Loop({ start: int(0), end: this.uImpulseCount, type: 'int', name: 'qi' }, ({ qi }: Node) => {
          const imp = uImpulses.element(qi).toVar();
          const rel = p.sub(imp.xy).toVar();
          const radius = max(imp.z, 0.4).toVar();
          const reach = radius.mul(2.3);
          If(dot(rel, rel).lessThan(reach.mul(reach)), () => {
            const q = length(rel).div(radius).toVar();
            // Crater with a raised rim; the solver turns it into an expanding ring.
            const rim = q.sub(1.05).div(0.32);
            const pit = q.div(0.62);
            const shape = exp(rim.mul(rim).negate()).mul(0.75).sub(exp(pit.mul(pit).negate()));
            s.x.addAssign(shape.mul(imp.w));
            foamRead.element(instanceIndex).addAssign(
              saturate(abs(imp.w).mul(1.7)).mul(exp(q.mul(q).mul(-0.75))),
            );
          });
        });

        s.x.assign(tclamp(s.x, -H_LIMIT, H_LIMIT));
        state.element(instanceIndex).assign(s);
        forcing.element(instanceIndex).assign(vec4(pressure, jet.x, jet.y, foamSrc));
      })().compute(cells, [64]);
      node.setName(`water.swe.inject${foamIndex}`);
      return node;
    };

    // ── Substep: forward-backward shallow water on a staggered grid ─────
    const substep = (
      from: THREE.StorageBufferAttribute, to: THREE.StorageBufferAttribute, name: string,
    ): Node => {
      const src = storage(from, 'vec4', cells).toReadOnly();
      const dst = storage(to, 'vec4', cells);
      const forcing = storage(fAttr, 'vec4', cells).toReadOnly();
      const node = Fn(() => {
        const i = cellI().toVar();
        const j = cellJ().toVar();
        const ip = i.add(int(1)).mod(N).toVar();
        const im = i.add(N).sub(int(1)).mod(N).toVar();
        const jp = j.add(int(1)).mod(N).toVar();
        const jm = j.add(N).sub(int(1)).mod(N).toVar();
        const c = src.element(instanceIndex).toVar();
        const xp = src.element(index(ip, j)).toVar();
        const xm = src.element(index(im, j)).toVar();
        const zp = src.element(index(i, jp)).toVar();
        const zm = src.element(index(i, jm)).toVar();
        const xpzm = src.element(index(ip, jm)).toVar();
        const zpxm = src.element(index(im, jp)).toVar();
        const dt = this.uSubDt;
        const k = dt.mul(DEPTH / dx).toVar();
        // u lives on the +x face, v on the +z face (x = h, y = u, z = v).
        const hc = c.x.sub(k.mul(c.y.sub(xm.y).add(c.z.sub(zm.z)))).toVar();
        const hxp = xp.x.sub(k.mul(xp.y.sub(c.y).add(xp.z.sub(xpzm.z))));
        const hzp = zp.x.sub(k.mul(zp.y.sub(zpxm.y).add(zp.z.sub(c.z))));
        const fc = forcing.element(instanceIndex).toVar();
        const pxp = forcing.element(index(ip, j)).x;
        const pzp = forcing.element(index(i, jp)).x;
        const gk = dt.mul(G / dx).toVar();
        const headC = hc.add(fc.x).toVar();
        const damp = exp(dt.mul(-0.7)).toVar();
        const u = c.y.sub(gk.mul(hxp.add(pxp).sub(headC))).mul(damp).add(fc.y.mul(dt)).toVar();
        const v = c.z.sub(gk.mul(hzp.add(pzp).sub(headC))).mul(damp).add(fc.z.mul(dt)).toVar();
        // A little diffusion removes checkerboard noise without eating the wake. It and the sponge
        // are rates per second (tuned at 240 substeps/s), so wakes look alike at any frame rate.
        const perStep = dt.mul(240).toVar();
        const avg = xp.x.add(xm.x).add(zp.x).add(zm.x).mul(0.25);
        const h = hc.add(avg.sub(c.x).mul(min(perStep.mul(0.014), 0.2))).mul(exp(dt.mul(-0.32))).toVar();
        // Absorbing sponge along the window border.
        const li = wrapInt(i.sub(this.uOrigin.x));
        const lj = wrapInt(j.sub(this.uOrigin.y));
        const edge = min(min(li, N.sub(int(1)).sub(li)), min(lj, N.sub(int(1)).sub(lj)));
        const absorbed = float(1).sub(saturate(float(edge).div(size / 22)));
        const sponge = exp(absorbed.mul(perStep).mul(Math.log(0.86))).toVar();
        dst.element(instanceIndex).assign(vec4(
          tclamp(h.mul(sponge), -H_LIMIT, H_LIMIT),
          tclamp(u.mul(sponge), -U_LIMIT, U_LIMIT),
          tclamp(v.mul(sponge), -U_LIMIT, U_LIMIT),
          float(0),
        ));
      })().compute(cells, [64]);
      node.setName(name);
      return node;
    };

    // ── Resolve: advect foam, write height + gradient + foam texture ────
    const resolve = (foamIndex: number): Node => {
      const state = storage(aAttr, 'vec4', cells).toReadOnly();
      const forcing = storage(fAttr, 'vec4', cells).toReadOnly();
      const foamRead = storage(this.foamAttr[foamIndex]!, 'float', cells).toReadOnly();
      const foamWrite = storage(this.foamAttr[1 - foamIndex]!, 'float', cells);
      const node = Fn(() => {
        const i = cellI().toVar();
        const j = cellJ().toVar();
        const ip = i.add(int(1)).mod(N).toVar();
        const im = i.add(N).sub(int(1)).mod(N).toVar();
        const jp = j.add(int(1)).mod(N).toVar();
        const jm = j.add(N).sub(int(1)).mod(N).toVar();
        const c = state.element(instanceIndex).toVar();
        const xp = state.element(index(ip, j)).x;
        const xm = state.element(index(im, j)).x;
        const zp = state.element(index(i, jp)).x;
        const zm = state.element(index(i, jm)).x;
        // Semi-Lagrangian foam advection with the simulated flow.
        const move = vec2(c.y, c.z).mul(this.uDt.div(dx)).toVar();
        const bx = float(i).sub(move.x).add(float(size)).toVar();
        const bz = float(j).sub(move.y).add(float(size)).toVar();
        const x0 = int(floor(bx)).mod(N).toVar();
        const z0 = int(floor(bz)).mod(N).toVar();
        const x1 = x0.add(int(1)).mod(N);
        const z1 = z0.add(int(1)).mod(N);
        const fx = fract(bx);
        const fz = fract(bz);
        const advected = mix(
          mix(foamRead.element(index(x0, z0)), foamRead.element(index(x1, z0)), fx),
          mix(foamRead.element(index(x0, z1)), foamRead.element(index(x1, z1)), fx),
          fz,
        );
        // Strongly sheared or fast water aerates on its own.
        const churn = saturate(sqrt(c.y.mul(c.y).add(c.z.mul(c.z))).sub(1.5).mul(0.35));
        const src = forcing.element(instanceIndex).w.add(churn.mul(0.9));
        const foam = tclamp(advected.mul(exp(this.uDt.mul(-0.55))).add(src.mul(this.uDt)), 0, 1.25).toVar();
        foamWrite.element(instanceIndex).assign(foam);
        const inv = float(1 / (2 * dx));
        textureStore(tex, uvec2(uint(i), uint(j)), vec4(
          c.x, xp.sub(xm).mul(inv), zp.sub(zm).mul(inv), foam,
        ));
      })().compute(cells, [64]);
      node.setName(`water.swe.resolve${foamIndex}`);
      return node;
    };

    const ab = substep(aAttr, bAttr, 'water.swe.stepAB');
    const ba = substep(bAttr, aAttr, 'water.swe.stepBA');
    for (let p = 0; p < 2; p++) {
      const inj = inject(p);
      const res = resolve(p);
      this.nodes.push(inj, res);
      const steps: Node[] = [];
      for (let s = 0; s < SWE_SUBSTEPS; s += 2) steps.push(ab, ba);
      this.frames.push([inj, ...steps, res]);
    }
    this.nodes.push(ab, ba);
  }

  /** Every compute kernel this uses, for pipeline warm-up (WaterSystem.warmup). Not a dispatch order. */
  get computeNodes(): readonly Node[] {
    return this.nodes;
  }

  /** Queue a splash ring (landing, explosion, catastrophe). Applied on the next update. */
  addImpulse(x: number, z: number, radius: number, strength: number): void {
    if (!Number.isFinite(x + z + radius + strength) || strength === 0) return;
    let slot = this.pending;
    if (slot >= MAX_SWE_IMPULSES) {
      // Full: replace the weakest queued splash.
      slot = 0;
      for (let i = 1; i < MAX_SWE_IMPULSES; i++) {
        if (Math.abs(this.impulses[i]!.w) < Math.abs(this.impulses[slot]!.w)) slot = i;
      }
      if (Math.abs(this.impulses[slot]!.w) >= Math.abs(strength)) return;
    } else {
      this.pending++;
    }
    this.impulses[slot]!.set(x, z, clamp(radius, 0.5, 30), clamp(strength, -1.2, 1.2));
  }

  /** Forget all waves (track restart). */
  reset(): void {
    this.needsReset = true;
    this.pending = 0;
    this.lastSeen.fill(-1e9);
  }

  private packBoats(time: number, dt: number, boats: readonly BoatState[]): number {
    let n = 0;
    const half = SWE_WINDOW / 2 + 8;
    for (let i = 0; i < boats.length && n < MAX_BOATS; i++) {
      const boat = boats[i]!;
      const id = boat.id;
      if (id < 0 || id >= MAX_BOATS) continue;
      const x = boat.position.x;
      const z = boat.position.z;
      // A single non-finite hull would spread through the grid and never leave it.
      if (!Number.isFinite(x + z + boat.speed + boat.throttle + boat.immersion)) continue;
      let px = this.lastX[id]!;
      let pz = this.lastZ[id]!;
      const seen = this.lastSeen[id]!;
      const maxStep = Math.max(4, boat.speed * dt * 3);
      if (time - seen > 0.2 || Math.hypot(x - px, z - pz) > maxStep) {
        px = x;
        pz = z;
      }
      this.lastX[id] = x;
      this.lastZ[id] = z;
      this.lastSeen[id] = time;
      if (boat.airborne || boat.immersion < 0.05) continue;
      if (Math.abs(x - this.center.x) > half || Math.abs(z - this.center.y) > half) continue;
      this.forward.set(0, 0, -1).applyQuaternion(boat.quaternion);
      let fx = this.forward.x;
      let fz = this.forward.z;
      const l = Math.hypot(fx, fz);
      if (!(l >= 1e-4)) continue;
      fx /= l;
      fz /= l;
      const strength = clamp(Math.sqrt(boat.spec.mass / 2200), 0.65, 1.35) *
        clamp(boat.immersion * 1.8, 0, 1);
      this.boatA[n]!.set(x, z, px, pz);
      this.boatB[n]!.set(fx, fz, boat.spec.length * 0.5, boat.spec.beam * 0.5);
      this.boatC[n]!.set(Math.max(0, boat.speed), strength, clamp(boat.throttle, 0, 1.3), 0);
      n++;
    }
    return n;
  }

  update(
    renderer: THREE.WebGPURenderer, time: number, dt: number, focus: THREE.Vector3,
    boats: readonly BoatState[],
  ): void {
    const step = Math.min(MAX_FRAME_DT, Math.max(0, dt));
    if (step < 1e-5 && !this.needsReset) return;
    const dx = this.cellSize;
    const fx = Number.isFinite(focus.x) ? focus.x : this.center.x;
    const fz = Number.isFinite(focus.z) ? focus.z : this.center.y;
    const ox = Math.floor(fx / dx) - this.size / 2;
    const oz = Math.floor(fz / dx) - this.size / 2;
    const prev = this.uPrevOrigin.value as THREE.Vector2;
    const cur = this.uOrigin.value as THREE.Vector2;
    prev.copy(cur);
    cur.set(ox, oz);
    this.uReset.value = this.needsReset ? 1 : 0;
    this.needsReset = false;
    this.center.set((ox + this.size / 2) * dx, (oz + this.size / 2) * dx);
    this.uBoatCount.value = this.packBoats(time, Math.max(step, 1 / 240), boats);
    this.uImpulseCount.value = this.pending;
    this.pending = 0;
    this.uDt.value = step;
    this.uSubDt.value = step / SWE_SUBSTEPS;
    this.uTime.value = time % 1000;
    renderer.compute(this.frames[this.parity]!);
    this.parity = 1 - this.parity;
  }

  /** Reads back the state (debug and dev page only). */
  async readStats(renderer: THREE.WebGPURenderer): Promise<SweStats> {
    const state = new Float32Array(await renderer.getArrayBufferAsync(this.stateAttr));
    const foam = new Float32Array(await renderer.getArrayBufferAsync(this.foamAttr[this.parity]!));
    let maxH = 0;
    let maxU = 0;
    let maxF = 0;
    let sum = 0;
    let finite = true;
    const cells = this.size * this.size;
    const heights = new Float32Array(cells);
    for (let i = 0; i < cells; i++) {
      const h = state[i * 4]!;
      const u = state[i * 4 + 1]!;
      const v = state[i * 4 + 2]!;
      const f = foam[i]!;
      if (!Number.isFinite(h) || !Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(f)) {
        finite = false;
        continue;
      }
      heights[i] = Math.abs(h);
      maxH = Math.max(maxH, Math.abs(h));
      maxU = Math.max(maxU, Math.abs(u), Math.abs(v));
      maxF = Math.max(maxF, f);
      sum += h * h;
    }
    heights.sort();
    return {
      maxAbsHeight: maxH, maxAbsVelocity: maxU, maxFoam: maxF,
      rmsHeight: Math.sqrt(sum / cells), p999Height: heights[Math.floor(cells * 0.999)]!, finite,
    };
  }

  dispose(): void {
    for (const n of this.nodes) n.dispose();
    this.nodes.length = 0;
    this.frames.length = 0;
    this.texture.dispose();
    for (const a of this.buffers) a.dispose();
    this.buffers.length = 0;
  }
}
