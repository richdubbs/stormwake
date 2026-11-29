/** Continuous per-boat emitters. CPU work is per boat (at most 12), never per particle. */
import * as THREE from 'three/webgpu';
import { clamp, damp, lerp, saturate, smoothstep } from '../../core/math';
import { GRAVITY, KT, MAX_BOATS, type BoatState } from '../../core/types';
import type { IBoatVisual } from '../../core/contracts';
import type { BurstQueue } from './bursts';
import type { CommandBuffer, EmitParams } from './commands';
import {
  COLOR_NEUTRAL, COLOR_SPARK, GlowKind, MistKind, REFERENCE_SPRAY, Shape, SprayKind, BUDGETS,
  type QualityBudget,
} from './constants';
import { applyPlane, createWaterPlane, type WaterPlane, type WaterProbe } from './waterPlane';

export interface EmitSinks {
  spray: CommandBuffer;
  mist: CommandBuffer;
  glow: CommandBuffer;
  debris: CommandBuffer;
  params: EmitParams;
}

/** Spray particles per second for one boat flat out, at the ultra budget. */
const RATE_ROOSTER = 11500;
const RATE_BOIL = 2100;
const RATE_CHINE = 3500;
const RATE_WAKE_FOAM = 70;
const FULL_BOAT_DEMAND = 27000; // particles alive per full-rate boat, for budgeting

const MAX_NOZZLES = 3;
const CULL_DISTANCE = 650;
const FULL_DETAIL_DISTANCE = 24;

class BoatFx {
  active = false;
  /** True once the previous anchor positions are valid. */
  primed = false;
  readonly stern = new THREE.Vector3();
  readonly chineL = new THREE.Vector3();
  readonly chineR = new THREE.Vector3();
  readonly nozzles = Array.from({ length: MAX_NOZZLES }, () => new THREE.Vector3());
  readonly prevStern = new THREE.Vector3();
  readonly prevChineL = new THREE.Vector3();
  readonly prevChineR = new THREE.Vector3();
  readonly prevNozzles = Array.from({ length: MAX_NOZZLES }, () => new THREE.Vector3());
  readonly forward = new THREE.Vector3(0, 0, -1);
  readonly right = new THREE.Vector3(1, 0, 0);
  readonly center = new THREE.Vector3();
  readonly plane: WaterPlane = createWaterPlane();
  nozzleCount = 2;
  /** 1 while the hull is in the water; fades quickly after launch so the tail does not snap off. */
  wet = 1;
  overdriveWas = false;
  lod = 1;
  distance = 0;
  /** Fractional-particle accumulators. */
  readonly acc = new Float64Array(16);
  glowString = '';
}

/** Accumulator slots. */
const Acc = {
  Rooster: 0, Boil: 1, ChineL: 2, ChineR: 3, Foam: 4, TailMist: 5, ChineMist: 6, Vapour: 7, Drip: 8, Ember: 9,
  Flare: 10, Spark: 11, Flash: 12, Smoke: 13,
} as const;

export class BoatEmitters {
  private readonly boats = Array.from({ length: MAX_BOATS }, () => new BoatFx());
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();

  private budget: QualityBudget = BUDGETS.high;

  setBudget(budget: QualityBudget): void {
    this.budget = budget;
  }

  reset(): void {
    for (const fx of this.boats) {
      fx.primed = false;
      fx.wet = 1;
      fx.acc.fill(0);
    }
  }

  resetBoat(id: number): void {
    const fx = this.boats[id];
    if (fx) fx.primed = false;
  }

  /** Glow colour string last seen for a boat slot, so colours are parsed only when they change. */
  glowChanged(slot: number, color: string): boolean {
    const fx = this.boats[slot];
    if (!fx || fx.glowString === color) return false;
    fx.glowString = color;
    return true;
  }

  private anchors(fx: BoatFx, boat: BoatState, visual: IBoatVisual | undefined): void {
    const spec = boat.spec;
    if (visual) {
      visual.sternAnchor.getWorldPosition(fx.stern);
      visual.chineLeft.getWorldPosition(fx.chineL);
      visual.chineRight.getWorldPosition(fx.chineR);
      const count = Math.min(MAX_NOZZLES, visual.nozzles.length);
      for (let i = 0; i < count; i++) visual.nozzles[i]!.getWorldPosition(fx.nozzles[i]!);
      fx.nozzleCount = count;
      visual.root.updateWorldMatrix(true, false);
      visual.root.matrixWorld.decompose(this.position, this.quaternion, this.scale);
      fx.center.copy(this.position);
    } else {
      this.quaternion.copy(boat.quaternion);
      fx.center.copy(boat.position);
      const half = spec.length * 0.5;
      this.place(fx.stern, fx, 0, 0.02, half * 0.98);
      this.place(fx.chineL, fx, -spec.beam * 0.5, 0.05, half * 0.22);
      this.place(fx.chineR, fx, spec.beam * 0.5, 0.05, half * 0.22);
      this.place(fx.nozzles[0]!, fx, -spec.beam * 0.2, 0.48, half * 1.02);
      this.place(fx.nozzles[1]!, fx, spec.beam * 0.2, 0.48, half * 1.02);
      fx.nozzleCount = 2;
    }
    // Spray leaves along the horizontal heading so pitch and roll do not tip the plumes over.
    fx.forward.set(0, 0, -1).applyQuaternion(this.quaternion);
    fx.forward.y = 0;
    if (fx.forward.lengthSq() < 1e-4) fx.forward.set(0, 0, -1);
    fx.forward.normalize();
    fx.right.set(-fx.forward.z, 0, fx.forward.x);
  }

  private place(out: THREE.Vector3, fx: BoatFx, x: number, y: number, z: number): void {
    out.set(x, y, z).applyQuaternion(this.quaternion).add(fx.center);
  }

  private savePrevious(fx: BoatFx): void {
    fx.prevStern.copy(fx.stern);
    fx.prevChineL.copy(fx.chineL);
    fx.prevChineR.copy(fx.chineR);
    for (let i = 0; i < MAX_NOZZLES; i++) fx.prevNozzles[i]!.copy(fx.nozzles[i]!);
  }

  private take(fx: BoatFx, index: number, rate: number, dt: number): number {
    const total = fx.acc[index]! + rate * dt;
    const n = Math.floor(total);
    fx.acc[index] = total - n;
    return n;
  }

  /**
   * `oneShots` is expanded between the player's emitters and the rivals'. The buffers are finite:
   * in a pile-up the player's own tail must never drop out, and impacts matter more than a rival's.
   */
  update(
    dt: number, camera: THREE.Vector3, boats: readonly BoatState[],
    visuals: readonly (IBoatVisual | undefined)[], water: WaterProbe, sinks: EmitSinks,
    oneShots: BurstQueue | null = null,
  ): void {
    const count = Math.min(boats.length, MAX_BOATS);

    // Pass 1: anchors, distance LOD and total demand, so the pool is never oversubscribed.
    let playerDemand = 0;
    let rivalDemand = 0;
    for (let i = 0; i < MAX_BOATS; i++) {
      const fx = this.boats[i]!;
      const boat = i < count ? boats[i]! : undefined;
      if (!boat) {
        fx.active = false;
        fx.primed = false;
        continue;
      }
      this.anchors(fx, boat, visuals[i]);
      fx.distance = fx.stern.distanceTo(camera);
      fx.active = fx.distance < CULL_DISTANCE;
      if (!fx.active) {
        fx.primed = false;
        continue;
      }
      fx.lod = fx.distance < FULL_DETAIL_DISTANCE
        ? 1 : clamp(Math.pow(FULL_DETAIL_DISTANCE / fx.distance, 1.15), 0.05, 1);
      if (boat.isPlayer) fx.lod = 1;
      const demand = FULL_BOAT_DEMAND * fx.lod * saturate(boat.speed / 60);
      if (boat.isPlayer) playerDemand += demand;
      else rivalDemand += demand;
    }
    // Keep a quarter of the ring free for splash bursts.
    const available = REFERENCE_SPRAY * 0.76;
    const playerScale = playerDemand > 0 ? Math.min(1, (available * 0.5) / playerDemand) : 1;
    const rivalScale = rivalDemand > 0
      ? clamp((available - playerDemand * playerScale) / rivalDemand, 0.08, 1) : 1;

    for (let i = 0; i < count; i++) {
      if (boats[i]!.isPlayer) this.emitFrom(dt, i, boats[i]!, water, sinks, playerScale);
    }
    oneShots?.update(dt, water, sinks, camera);
    for (let i = 0; i < count; i++) {
      if (!boats[i]!.isPlayer) this.emitFrom(dt, i, boats[i]!, water, sinks, rivalScale);
    }
  }

  private emitFrom(
    dt: number, index: number, boat: BoatState, water: WaterProbe, sinks: EmitSinks, share: number,
  ): void {
    const fx = this.boats[index]!;
    if (!fx.active) return;
    if (fx.primed) {
      // A reset or respawn must not smear a streak of spray across the course.
      const limit = 3.5 + Math.max(boat.speed, 20) * dt * 2.5;
      if (fx.stern.distanceToSquared(fx.prevStern) > limit * limit) fx.primed = false;
    }
    if (!fx.primed) {
      this.savePrevious(fx);
      fx.primed = true;
      fx.wet = boat.airborne ? 0 : 1;
      fx.overdriveWas = boat.overdrive;
    }
    this.emitBoat(dt, boat, fx, water, sinks, share);
    this.savePrevious(fx);
  }

  private emitBoat(
    dt: number, boat: BoatState, fx: BoatFx, water: WaterProbe, sinks: EmitSinks, share: number,
  ): void {
    const p = sinks.params;
    const spec = boat.spec;
    const slot = boat.id;
    const speed = boat.speed;
    const knots = speed / KT;
    const velocity = this.velocity.copy(boat.velocity);

    const ts = boat.sample;
    const horizontal = Math.hypot(ts.tx, ts.tz) || 1;
    const alongGradient = ts.ty / horizontal;
    const gx = (ts.tx / horizontal) * alongGradient + ts.rx * ts.bankTan;
    const gz = (ts.tz / horizontal) * alongGradient + ts.rz * ts.bankTan;
    const plane = water.probe(
      fx.stern.x, fx.stern.y, fx.stern.z, boat.cursor, boat.id, gx, gz, ts.waves, ts.slope, fx.plane,
    );
    const surface = plane.height;

    fx.wet = damp(fx.wet, boat.airborne ? 0 : 1, boat.airborne ? 11 : 18, dt);
    const wet = fx.wet;

    // How much fewer particles than full detail, and how much bigger each must be to compensate.
    const qualityRate = this.budget.spray / REFERENCE_SPRAY;
    // Rival plumes are a touch lighter so the course stays readable through a pack.
    const density = fx.lod * share * (boat.isPlayer ? 1 : 0.78);
    const rate = density * qualityRate;
    // Capped tightly: a distant plume made of a few big sprites reads as popcorn.
    const sizeScale = this.budget.sizeBoost * Math.min(1.4, Math.pow(Math.max(density, 0.05), -0.16));
    const mistRate = Math.max(0.12, density) * (this.budget.mist / BUDGETS.ultra.mist);
    const glowRate = fx.lod * (this.budget.glow / BUDGETS.ultra.glow);

    const s01 = smoothstep(7, 68, speed);
    const planing = smoothstep(5, 20, speed);
    const overdrive = boat.overdrive;
    const throttle = saturate(boat.throttle);
    const steer = clamp(boat.steer, -1, 1);
    const lateralSpeed = velocity.dot(fx.right);
    const drift = saturate(Math.abs(steer) * s01 * 1.15 + Math.abs(lateralSpeed) / 16 + Math.abs(boat.roll) * 0.7 * s01 - 0.12);
    // In a right-hand turn (steer > 0) the wall of water goes to the outside: port.
    const outerSide = Math.abs(steer) > 0.06 ? (steer > 0 ? -1 : 1) : lateralSpeed > 2 ? 1 : lateralSpeed < -2 ? -1 : 0;

    // ───── rooster tail ─────
    if (wet > 0.02 && planing > 0.01) {
      const reach = saturate((knots - 22) / 175);
      const height = lerp(0.7, 15.5, Math.pow(reach, 0.85)) * (overdrive ? 1.17 : 1) * (0.75 + 0.25 * throttle) *
        (boat.isPlayer ? 1 : 0.86);
      // Launch speed that reaches the height in spite of drag.
      const crest = Math.sqrt(2 * GRAVITY * height) * 1.24;
      const apexTime = crest / GRAVITY;
      const y = clamp(fx.stern.y, surface - 0.05, surface + 0.45);

      p.reset();
      applyPlane(plane, p);
      p.p0.set(fx.prevStern.x, y + (fx.prevStern.y - fx.stern.y), fx.prevStern.z);
      p.p1.set(fx.stern.x, y, fx.stern.z);
      // The jet keeps most of the boat's speed, so it climbs steeply into a crest close behind the
      // transom instead of trailing away low.
      p.vel.copy(velocity).multiplyScalar(0.89).addScaledVector(fx.right, -steer * s01 * 10.5);
      p.ax.copy(fx.right);
      p.ay.set(0, 1, 0);
      p.shape = Shape.Jet;
      p.kind = SprayKind.JetMix;
      p.color = slot;
      p.speedA = crest * 0.3;
      p.speedB = crest;
      p.radius = spec.beam * 0.13;
      p.jitter = 1.3 + speed * 0.028;
      const body = (0.42 + 0.58 * s01) * sizeScale;
      p.sizeMin = 0.22 * body;
      p.sizeMax = 0.82 * body;
      p.lifeMin = 0.3 + apexTime * 0.3;
      p.lifeMax = 0.5 + apexTime * 0.72;
      p.glow = overdrive ? 1 : 0;
      sinks.spray.push(p, this.take(fx, Acc.Rooster,
        RATE_ROOSTER * (0.16 + 0.84 * s01) * planing * (0.45 + 0.55 * throttle) * (overdrive ? 1.18 : 1) * wet * rate, dt));

      // Dense white boil where the drive tears into the water.
      p.speedA = 1.2 + s01 * 1.5;
      p.speedB = 3.2 + s01 * 4.6;
      p.vel.copy(velocity).multiplyScalar(0.86).addScaledVector(fx.right, -steer * s01 * 3);
      p.radius = spec.beam * 0.3;
      p.jitter = 2.1;
      p.sizeMin = 0.42 * body;
      p.sizeMax = 1.05 * body;
      p.lifeMin = 0.16;
      p.lifeMax = 0.46;
      sinks.spray.push(p, this.take(fx, Acc.Boil, RATE_BOIL * planing * wet * rate, dt));

      // Mist hanging along the crest gives the tail its volume.
      p.kind = MistKind.Mist;
      p.shape = Shape.Jet;
      p.vel.copy(velocity).multiplyScalar(0.74).addScaledVector(fx.right, -steer * s01 * 7);
      p.speedA = crest * 0.18;
      p.speedB = crest * 0.82;
      p.radius = spec.beam * 0.35;
      p.jitter = 2.8;
      p.sizeMin = 0.7 * (0.5 + s01);
      p.sizeMax = 1.7 * (0.5 + s01);
      p.lifeMin = 0.75;
      p.lifeMax = 1.9;
      p.glow = overdrive ? 0.55 : 0;
      sinks.mist.push(p, this.take(fx, Acc.TailMist, 150 * s01 * wet * mistRate, dt));
    }

    // ───── chine sheets and carve walls ─────
    if (wet > 0.05 && planing > 0.01) {
      for (let side = -1; side <= 1; side += 2) {
        const outer = side === outerSide;
        const boost = outer ? 1 + drift : outerSide === 0 ? 1 : 1 - drift * 0.35;
        const current = side < 0 ? fx.chineL : fx.chineR;
        const previous = side < 0 ? fx.prevChineL : fx.prevChineR;
        const y = clamp(current.y, surface - 0.05, surface + 0.4);
        p.reset();
        applyPlane(plane, p);
        p.p0.set(previous.x, y + (previous.y - current.y), previous.z);
        p.p1.set(current.x, y, current.z);
        p.vel.copy(velocity).multiplyScalar(0.9);
        p.ax.copy(fx.right).multiplyScalar(side);
        p.ay.set(0, 1, 0);
        p.shape = Shape.Sheet;
        p.kind = SprayKind.SheetMix;
        p.color = slot;
        p.speedA = (4.8 + 8.8 * s01) * boost;
        p.speedB = (2.7 + 5.6 * s01) * (outer ? 1 + drift * 1.05 : boost);
        p.radius = 0.35;
        p.jitter = 0.75;
        const size = (0.55 + 0.45 * s01) * sizeScale * (outer ? 1 + drift * 0.3 : 1);
        p.sizeMin = 0.2 * size;
        p.sizeMax = 0.62 * size;
        p.lifeMin = 0.34;
        p.lifeMax = 0.82 + (outer ? drift * 0.45 : 0);
        p.glow = overdrive ? 0.28 : 0;
        const walls = outer ? 1 + drift * 1.5 : outerSide === 0 ? 1 : 1 - drift * 0.42;
        sinks.spray.push(p, this.take(fx, side < 0 ? Acc.ChineL : Acc.ChineR,
          RATE_CHINE * (0.12 + 0.88 * s01) * planing * walls * wet * rate, dt));

        if (outer && drift > 0.18) {
          p.kind = MistKind.Mist;
          p.speedA *= 0.78;
          p.speedB *= 0.85;
          p.jitter = 2.2;
          p.sizeMin = 0.7;
          p.sizeMax = 1.8;
          p.lifeMin = 0.6;
          p.lifeMax = 1.5;
          sinks.mist.push(p, this.take(fx, Acc.ChineMist, 70 * drift * s01 * wet * mistRate, dt));
        }
      }

      // Aerated foam left behind the transom.
      p.reset();
      applyPlane(plane, p);
      p.p0.set(fx.prevStern.x, surface, fx.prevStern.z);
      p.p1.set(fx.stern.x, surface, fx.stern.z);
      p.shape = Shape.Puff;
      p.kind = SprayKind.Foam;
      p.color = slot;
      p.radius = spec.beam * 0.55;
      p.speedA = 1.1;
      p.sizeMin = 0.6 * sizeScale;
      p.sizeMax = 1.7 * sizeScale;
      p.lifeMin = 0.9;
      p.lifeMax = 2.2;
      sinks.spray.push(p, this.take(fx, Acc.Foam, RATE_WAKE_FOAM * planing * wet * rate, dt));
    }

    // ───── airborne: the tail thins into vapour and the hull sheds water ─────
    if (boat.airborne) {
      const fresh = Math.exp(-boat.airTime * 1.5);
      p.reset();
      applyPlane(plane, p);
      p.p0.copy(fx.prevStern);
      p.p1.copy(fx.stern);
      p.vel.copy(velocity).multiplyScalar(0.55);
      p.ax.copy(fx.right);
      p.shape = Shape.Puff;
      p.kind = MistKind.Vapour;
      p.color = slot;
      p.radius = spec.beam * 0.3;
      p.speedA = 1.6;
      p.sizeMin = 0.45;
      p.sizeMax = 1.15;
      p.lifeMin = 0.4;
      p.lifeMax = 1.05;
      p.glow = overdrive ? 0.8 : 0;
      sinks.mist.push(p, this.take(fx, Acc.Vapour, (190 + 260 * fresh) * saturate(speed / 45) * mistRate, dt));

      p.kind = SprayKind.Fine;
      p.vel.copy(velocity).multiplyScalar(0.84);
      p.radius = spec.beam * 0.55;
      p.speedA = 3.2;
      p.sizeMin = 0.045;
      p.sizeMax = 0.13;
      p.lifeMin = 0.3;
      p.lifeMax = 0.9;
      p.glow = overdrive ? 0.5 : 0;
      sinks.spray.push(p, this.take(fx, Acc.Drip, (350 + 2200 * fresh) * saturate(speed / 30) * rate, dt));
    }

    // ───── Overdrive: plasma embers, nozzle flare, ignition burst ─────
    const ignited = overdrive && !fx.overdriveWas;
    fx.overdriveWas = overdrive;
    if (overdrive || boat.morph > 0.65) {
      const power = overdrive ? 1 : saturate((boat.morph - 0.65) * 2) * 0.4;
      const nozzles = boat.isPlayer || fx.lod > 0.6 ? fx.nozzleCount : 1;
      for (let n = 0; n < nozzles; n++) {
        p.reset();
        applyPlane(plane, p);
        if (nozzles === 1) {
          p.p0.copy(fx.prevNozzles[0]!).add(fx.prevNozzles[fx.nozzleCount > 1 ? 1 : 0]!).multiplyScalar(0.5);
          p.p1.copy(fx.nozzles[0]!).add(fx.nozzles[fx.nozzleCount > 1 ? 1 : 0]!).multiplyScalar(0.5);
        } else {
          p.p0.copy(fx.prevNozzles[n]!);
          p.p1.copy(fx.nozzles[n]!);
        }
        p.color = slot;
        p.vel.copy(velocity).multiplyScalar(0.9);
        p.ay.copy(fx.forward).multiplyScalar(-1);
        p.ay.y = 0.08;
        p.ay.normalize();
        p.shape = Shape.Cone;
        p.kind = GlowKind.Ember;
        p.speedA = 5;
        p.speedB = 21;
        p.jitter = 0.26;
        p.radius = 0.08;
        p.sizeMin = 0.055;
        p.sizeMax = 0.17;
        p.lifeMin = 0.16;
        p.lifeMax = 0.66;
        const emberRate = (260 / nozzles) * power * glowRate;
        sinks.glow.push(p, this.take(fx, Acc.Ember, emberRate, dt) + (ignited ? Math.ceil(22 * glowRate) : 0));

        p.kind = GlowKind.Plasma;
        p.vel.copy(velocity);
        p.speedA = 1;
        p.speedB = 7;
        p.jitter = 0.14;
        p.radius = 0.04;
        p.sizeMin = 0.34;
        p.sizeMax = 0.72;
        p.lifeMin = 0.045;
        p.lifeMax = 0.09;
        sinks.glow.push(p, this.take(fx, Acc.Flare, (240 / nozzles) * power * glowRate, dt));
      }
    }

    // ───── orange sparks while the hull grinds along a wall ─────
    if (boat.wallContact > 0 && speed > 6) {
      const side = boat.sample.u >= 0 ? 1 : -1;
      p.reset();
      applyPlane(plane, p);
      this.v.copy(fx.center).addScaledVector(fx.right, side * spec.beam * 0.52);
      this.v.y = Math.max(this.v.y + 0.28, surface + 0.2);
      this.w.copy(velocity).multiplyScalar(dt);
      p.p1.copy(this.v);
      p.p0.copy(this.v).sub(this.w);
      p.vel.copy(velocity).multiplyScalar(0.6);
      p.ay.copy(fx.forward).multiplyScalar(-0.65).addScaledVector(fx.right, -side * 0.42);
      p.ay.y = 0.55;
      p.ay.normalize();
      p.shape = Shape.Cone;
      p.kind = GlowKind.Spark;
      p.color = COLOR_SPARK;
      p.speedA = 4;
      p.speedB = 19;
      p.jitter = 0.62;
      p.radius = 0.45;
      p.sizeMin = 0.034;
      p.sizeMax = 0.078;
      p.lifeMin = 0.18;
      p.lifeMax = 0.62;
      const intensity = saturate(speed / 55);
      sinks.glow.push(p, this.take(fx, Acc.Spark, 640 * intensity * glowRate, dt));
      p.kind = GlowKind.Flash;
      p.shape = Shape.Puff;
      p.vel.copy(velocity);
      p.speedA = 0;
      p.speedB = 0;
      p.jitter = 0;
      p.radius = 0.25;
      p.sizeMin = 0.35;
      p.sizeMax = 0.8;
      p.lifeMin = 0.03;
      p.lifeMax = 0.07;
      sinks.glow.push(p, this.take(fx, Acc.Flash, 26 * intensity * glowRate, dt));
    }

    // ───── explosion tumble: a smoking, shedding wreck ─────
    if (boat.tumble > 0) {
      p.reset();
      applyPlane(plane, p);
      p.p0.copy(fx.prevStern);
      p.p1.copy(fx.stern);
      p.vel.copy(velocity).multiplyScalar(0.35);
      p.shape = Shape.Puff;
      p.kind = MistKind.Smoke;
      p.color = COLOR_NEUTRAL;
      p.radius = 0.6;
      p.speedA = 1.4;
      p.speedB = 2;
      p.sizeMin = 0.6;
      p.sizeMax = 1.5;
      p.lifeMin = 0.8;
      p.lifeMax = 2;
      sinks.mist.push(p, this.take(fx, Acc.Smoke, 38 * mistRate, dt));
    }
  }
}
