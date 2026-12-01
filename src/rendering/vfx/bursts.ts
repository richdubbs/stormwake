/**
 * One-shot effects. burst() only records a request in a fixed slot; the next update() expands it
 * into emit commands (some effects keep emitting for a fraction of a second).
 */
import * as THREE from 'three/webgpu';
import { clamp, lerp, saturate } from '../../core/math';
import type { VFXBurstKind } from '../../core/contracts';
import type { EmitSinks } from './boatEmitters';
import {
  COLOR_AMBER, COLOR_FIRE, COLOR_NEON, COLOR_NEUTRAL, COLOR_SPARK, COLOR_WOOD_DUST, DebrisKind, GlowKind, MistKind,
  Shape, SprayKind, type QualityBudget,
} from './constants';
import { applyPlane, createWaterPlane, type WaterPlane, type WaterProbe } from './waterPlane';

/**
 * 'softExplosion' and 'foamColumn' are the music-reactive course's replacements for 'explosion' and 'geyser'
 * (setCourseSoftFx): no flame, no red, no orange sparks, and a low water column.
 */
export type BurstType = VFXBurstKind | 'geyser' | 'softExplosion' | 'foamColumn';

/** Glow of a soft explosion beside a normal one. */
export const SOFT_GLOW = 0.6;

const MAX_BURSTS = 48;
/** A water impact this close to the surface is snapped onto it. Everything else stays where asked. */
const SURFACE_SNAP = 4;
const MAX_INHERIT = 55;
/** Frames a new burst waits for room in this frame's buffers before it spawns whatever fits. */
const MAX_WAIT = 30;
/** Beyond this, minor splashes and sparks are not worth any particles. */
const CULL_DISTANCE = 650;

/**
 * Room a burst needs on its first frame: commands per pool [spray, mist, glow, debris], then spray
 * particles at the ultra budget and a strong intensity.
 */
const NEEDS: Readonly<Record<BurstType, readonly [number, number, number, number, number]>> = {
  splash: [3, 2, 0, 0, 800],
  crown: [3, 2, 0, 0, 2100],
  spray: [1, 1, 0, 0, 450],
  sparks: [0, 0, 2, 0, 0],
  embers: [0, 0, 2, 0, 0],
  mist: [0, 1, 0, 0, 0],
  wood: [1, 1, 0, 2, 340],
  debris: [0, 1, 1, 2, 0],
  explosion: [3, 4, 3, 2, 2800],
  geyser: [2, 2, 0, 0, 2400],
  softExplosion: [3, 2, 2, 2, 2100],
  foamColumn: [3, 1, 0, 0, 1200],
};

const finite = (v: number): number => (Number.isFinite(v) ? v : 0);

class Burst {
  active = false;
  kind: BurstType = 'splash';
  readonly position = new THREE.Vector3();
  /** Direction and, when longer than a few m/s, a velocity to inherit. */
  readonly direction = new THREE.Vector3();
  intensity = 1;
  color = -1;
  age = 0;
  started = false;
  waited = 0;
  /** Distance level of detail 0..1, fixed when the burst starts. */
  lod = 1;
  duration = 0;
  readonly plane: WaterPlane = createWaterPlane();
}

export class BurstQueue {
  private readonly slots = Array.from({ length: MAX_BURSTS }, () => new Burst());
  private next = 0;
  private readonly velocity = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private budget!: QualityBudget;
  /** Level of detail of the burst being expanded. */
  private lod = 1;
  /** Reduce Flashing on the soft course: soft explosions get no flash and a weaker glow. */
  private reduceFlash = false;

  setBudget(budget: QualityBudget): void {
    this.budget = budget;
  }

  setReduceFlash(on: boolean): void {
    this.reduceFlash = on;
  }

  clear(): void {
    for (const b of this.slots) b.active = false;
  }

  push(
    kind: BurstType, x: number, y: number, z: number, intensity: number,
    dx: number, dy: number, dz: number, color = -1,
  ): void {
    // Round-robin over the fixed slots: under extreme load the oldest request is replaced.
    let slot: Burst | undefined;
    for (let k = 0; k < MAX_BURSTS; k++) {
      const candidate = this.slots[(this.next + k) % MAX_BURSTS]!;
      if (!candidate.active) {
        slot = candidate;
        this.next = (this.next + k + 1) % MAX_BURSTS;
        break;
      }
    }
    if (!slot) {
      slot = this.slots[this.next]!;
      this.next = (this.next + 1) % MAX_BURSTS;
    }
    if (!Number.isFinite(x + y + z)) return;
    slot.active = true;
    slot.started = false;
    slot.waited = 0;
    slot.lod = 1;
    slot.kind = kind;
    slot.position.set(x, y, z);
    slot.direction.set(finite(dx), finite(dy), finite(dz));
    slot.intensity = clamp(Number.isFinite(intensity) ? intensity : 1, 0, 3);
    slot.color = color;
    slot.age = 0;
    slot.duration = kind === 'explosion' ? 1.15 : kind === 'geyser' ? 0.75 : kind === 'crown' ? 0.12
      : kind === 'softExplosion' ? 0.34 : kind === 'foamColumn' ? 0.6 : 0;
  }

  update(dt: number, water: WaterProbe, sinks: EmitSinks, camera: THREE.Vector3 | null = null): void {
    // From the oldest slot, so that bursts held back by a pile-up go out roughly in order.
    const from = this.next;
    for (let k = 0; k < MAX_BURSTS; k++) {
      const burst = this.slots[(from + k) % MAX_BURSTS]!;
      if (!burst.active) continue;
      const first = !burst.started;
      if (first) {
        const lod = this.detail(burst, camera);
        if (lod <= 0) {
          burst.active = false;
          continue;
        }
        // A first frame that does not fit is held back: spawning it now would lose whole parts of
        // the effect, because the buffers are fixed and the first frame is never asked for again.
        if (burst.waited < MAX_WAIT && !this.fits(burst.kind, lod, sinks)) {
          burst.waited++;
          continue;
        }
        burst.lod = lod;
        burst.started = true;
        water.probeBurst(burst.position.x, burst.position.y + 0.5, burst.position.z, burst.plane);
        const impact = burst.kind === 'splash' || burst.kind === 'crown' || burst.kind === 'geyser' ||
          burst.kind === 'explosion' || burst.kind === 'softExplosion' || burst.kind === 'foamColumn';
        if (impact && Math.abs(burst.position.y - burst.plane.height) < SURFACE_SNAP) {
          burst.position.y = burst.plane.height + 0.06;
        }
      }
      const previousAge = burst.age;
      burst.age += dt;
      this.lod = burst.lod;
      this.expand(burst, first, previousAge, sinks);
      if (burst.age >= burst.duration) burst.active = false;
    }
  }

  /** Share of the full particle count for a burst at this distance; 0 to skip it. */
  private detail(burst: Burst, camera: THREE.Vector3 | null): number {
    if (!camera) return 1;
    const distance = Math.max(1, burst.position.distanceTo(camera));
    // Set pieces are landmarks seen from across the course.
    if (burst.kind === 'geyser' || burst.kind === 'foamColumn') return clamp(240 / distance, 0.5, 1);
    if (burst.kind === 'explosion' || burst.kind === 'softExplosion') return clamp(170 / distance, 0.4, 1);
    const minor = burst.kind === 'splash' || burst.kind === 'spray' || burst.kind === 'sparks' ||
      burst.kind === 'embers';
    if (minor && distance > CULL_DISTANCE) return 0;
    return clamp(70 / distance, 0.15, 1);
  }

  private fits(kind: BurstType, lod: number, sinks: EmitSinks): boolean {
    const need = NEEDS[kind];
    const particles = need[4] * this.budget.sprayBurst * lod;
    // An untouched buffer always counts as room, so a burst larger than the per-frame cap still goes.
    return sinks.spray.freeCommands >= need[0] && sinks.mist.freeCommands >= need[1] &&
      sinks.glow.freeCommands >= need[2] && sinks.debris.freeCommands >= need[3] &&
      (sinks.spray.freeParticles >= particles || sinks.spray.total === 0);
  }

  /** An ultra-quality particle count scaled to the active budget and the burst's distance. */
  private scaled(count: number): number {
    return Math.max(1, Math.round(count * this.budget.burstScale * this.lod));
  }

  /** The same for pushes into the spray pool (foam included), which HIGH QUALITY draws finer and doubled. */
  private scaledSpray(count: number): number {
    return Math.max(1, Math.round(count * this.budget.sprayBurst * this.lod));
  }

  /** Share of a sustained emission that falls in this frame, over [0, span] seconds of the burst. */
  private share(burst: Burst, previousAge: number, from: number, span: number): number {
    const a = saturate((previousAge - from) / span);
    const b = saturate((burst.age - from) / span);
    return b - a;
  }

  private prepare(burst: Burst, sinks: EmitSinks, color = COLOR_NEUTRAL): EmitSinks['params'] {
    const p = sinks.params.reset();
    applyPlane(burst.plane, p);
    p.p0.copy(burst.position);
    p.p1.copy(burst.position);
    p.color = burst.color >= 0 ? burst.color : color;
    return p;
  }

  private expand(burst: Burst, first: boolean, previousAge: number, sinks: EmitSinks): void {
    const I = burst.intensity;
    // Fewer, farther particles are drawn a little bigger to keep the silhouette.
    const size = this.budget.sizeBoost * Math.pow(this.lod, -0.25);
    const length = burst.direction.length();
    // A long direction vector doubles as the velocity of whatever caused the effect.
    const velocity = this.velocity.set(0, 0, 0);
    if (length > 4) velocity.copy(burst.direction).multiplyScalar(Math.min(1, MAX_INHERIT / length));
    const axis = this.axis.set(0, 1, 0);
    if (length > 1e-3) axis.copy(burst.direction).divideScalar(length);

    switch (burst.kind) {
      case 'splash':
      case 'crown': {
        const big = burst.kind === 'crown';
        const droplets = big ? lerp(900, 2000, saturate(I - 0.2)) : lerp(170, 720, saturate(I));
        const reach = big ? 1.3 + 1.7 * I : 0.7 + 1.1 * I;
        if (first) {
          const p = this.prepare(burst, sinks);
          p.vel.copy(velocity).multiplyScalar(0.4);
          p.vel.y = 0;
          p.shape = Shape.Ring;
          p.kind = SprayKind.CrownMix;
          p.radius = reach;
          p.speedA = (big ? 6 : 3.6) + (big ? 6.5 : 4.4) * I;
          p.speedB = (big ? 7.5 : 4.4) + (big ? 8.5 : 6) * I;
          p.jitter = 1.3;
          p.sizeMin = (0.3 + 0.12 * I) * size;
          p.sizeMax = (0.78 + 0.42 * I) * size;
          p.lifeMin = 0.55;
          p.lifeMax = 1.15 + 0.62 * Math.min(I, 1.6);
          sinks.spray.push(p, this.scaledSpray(droplets * 0.7));

          p.shape = Shape.Column;
          p.radius = reach * 0.55;
          p.speedA = 2;
          p.speedB = (big ? 9 : 6) + (big ? 9 : 5) * I;
          p.lifeMax = 1.35 + 0.65 * Math.min(I, 1.6);
          sinks.spray.push(p, this.scaledSpray(droplets * 0.3));

          p.shape = Shape.Puff;
          p.kind = MistKind.Mist;
          p.radius = reach * 1.15;
          p.speedA = 3.2 + 2.6 * I;
          p.speedB = 3.5 + 2 * I;
          p.jitter = 1;
          p.sizeMin = 0.9 + 0.35 * I;
          p.sizeMax = 2 + 1.1 * I;
          p.lifeMin = 0.8;
          p.lifeMax = 2.2;
          sinks.mist.push(p, this.scaled(lerp(8, big ? 44 : 20, saturate(I))));

          p.shape = Shape.Ring;
          p.radius = reach;
          p.speedA = 7 + 4 * I;
          p.speedB = 1.4;
          p.sizeMin = 0.9;
          p.sizeMax = 2.1;
          p.lifeMin = 0.55;
          p.lifeMax = 1.35;
          sinks.mist.push(p, this.scaled(10 + 14 * I));

          p.shape = Shape.Puff;
          p.kind = SprayKind.Foam;
          p.vel.set(0, 0, 0);
          p.radius = reach * 1.7;
          p.speedA = 3;
          p.speedB = 0;
          p.sizeMin = 0.9 * size;
          p.sizeMax = 2.4 * size;
          p.lifeMin = 1.1;
          p.lifeMax = 2.3;
          sinks.spray.push(p, this.scaledSpray(18 + 26 * I));
        }
        break;
      }

      case 'spray': {
        if (!first) break;
        const p = this.prepare(burst, sinks);
        p.vel.copy(velocity).multiplyScalar(0.35);
        p.ay.copy(axis);
        p.shape = Shape.Cone;
        p.kind = SprayKind.CrownMix;
        p.jitter = 0.45;
        p.radius = 0.5 + 0.4 * I;
        p.speedA = 4 + 3 * I;
        p.speedB = 10 + 9 * I;
        p.sizeMin = 0.22 * size;
        p.sizeMax = 0.62 * size;
        p.lifeMin = 0.4;
        p.lifeMax = 1.15;
        sinks.spray.push(p, this.scaledSpray(lerp(100, 440, saturate(I))));
        p.kind = MistKind.Mist;
        p.sizeMin = 0.7;
        p.sizeMax = 1.7;
        p.speedA = 3;
        p.speedB = 8;
        p.lifeMin = 0.5;
        p.lifeMax = 1.4;
        sinks.mist.push(p, this.scaled(4 + 8 * I));
        break;
      }

      case 'sparks': {
        if (!first) break;
        const p = this.prepare(burst, sinks, COLOR_SPARK);
        p.vel.copy(velocity).multiplyScalar(0.45);
        p.ay.copy(axis);
        p.ay.y += 0.35;
        p.ay.normalize();
        p.shape = Shape.Cone;
        p.kind = GlowKind.Spark;
        p.jitter = 0.85;
        p.radius = 0.35;
        p.speedA = 5;
        p.speedB = 17 + 9 * I;
        p.sizeMin = 0.048;
        p.sizeMax = 0.105;
        p.lifeMin = 0.22;
        p.lifeMax = 0.85;
        sinks.glow.push(p, this.scaled(lerp(45, 190, saturate(I))));
        p.shape = Shape.Puff;
        p.kind = GlowKind.Flash;
        p.speedA = 0;
        p.speedB = 0;
        p.jitter = 0;
        p.radius = 0.2;
        p.sizeMin = 0.9 + I;
        p.sizeMax = 1.4 + I;
        p.lifeMin = 0.07;
        p.lifeMax = 0.12;
        sinks.glow.push(p, 2);
        break;
      }

      case 'embers': {
        if (!first) break;
        const p = this.prepare(burst, sinks, COLOR_AMBER);
        p.vel.copy(velocity).multiplyScalar(0.6);
        p.shape = Shape.Sphere;
        p.kind = GlowKind.Ember;
        p.radius = 0.7;
        p.speedA = 2;
        p.speedB = 7 + 4 * I;
        p.jitter = 1;
        p.sizeMin = 0.06;
        p.sizeMax = 0.19;
        p.lifeMin = 0.3;
        p.lifeMax = 1.15;
        sinks.glow.push(p, this.scaled(lerp(30, 150, saturate(I))));
        p.shape = Shape.Puff;
        p.kind = GlowKind.Flash;
        p.speedA = 0;
        p.speedB = 0;
        p.jitter = 0;
        p.radius = 0.2;
        p.sizeMin = 1 + I;
        p.sizeMax = 1.6 + I;
        p.lifeMin = 0.09;
        p.lifeMax = 0.15;
        sinks.glow.push(p, 1);
        break;
      }

      case 'mist': {
        if (!first) break;
        const p = this.prepare(burst, sinks);
        p.vel.copy(velocity).multiplyScalar(0.4);
        p.shape = Shape.Puff;
        p.kind = MistKind.Mist;
        p.radius = 1.6 + 2.2 * I;
        p.speedA = 2.2;
        p.speedB = 2;
        p.jitter = 0.8;
        p.sizeMin = 1.4;
        p.sizeMax = 3.6;
        p.lifeMin = 1.1;
        p.lifeMax = 3;
        sinks.mist.push(p, this.scaled(lerp(14, 62, saturate(I))));
        break;
      }

      case 'wood':
      case 'debris': {
        if (!first) break;
        const wood = burst.kind === 'wood';
        const p = this.prepare(burst, sinks);
        p.vel.copy(velocity).multiplyScalar(0.5);
        p.ay.copy(axis);
        p.ay.y += 0.55;
        p.ay.normalize();
        p.shape = Shape.Cone;
        p.kind = wood ? DebrisKind.Wood : DebrisKind.Metal;
        p.jitter = 0.95;
        p.radius = 1 + I;
        p.speedA = 5;
        p.speedB = 14 + 6 * I;
        p.sizeMin = 0.38;
        p.sizeMax = 1.25;
        p.lifeMin = 2.2;
        p.lifeMax = 4.6;
        sinks.debris.push(p, this.scaled(lerp(26, wood ? 120 : 80, saturate(I))));
        // A cloud of small splinters around the big pieces.
        p.sizeMin = 0.12;
        p.sizeMax = 0.4;
        p.speedB = 19 + 6 * I;
        p.lifeMin = 1.1;
        p.lifeMax = 2.4;
        sinks.debris.push(p, this.scaled(lerp(40, 150, saturate(I))));

        p.shape = Shape.Puff;
        p.kind = wood ? MistKind.Dust : MistKind.Smoke;
        p.color = wood ? COLOR_WOOD_DUST : COLOR_NEUTRAL;
        p.radius = 1.2 + I;
        p.speedA = 3.5;
        p.speedB = 2;
        p.sizeMin = 0.7;
        p.sizeMax = 2;
        p.lifeMin = 0.6;
        p.lifeMax = 1.6;
        sinks.mist.push(p, this.scaled(wood ? 8 + 12 * I : 6 + 6 * I));

        if (wood) {
          p.shape = Shape.Ring;
          p.kind = SprayKind.CrownMix;
          p.color = COLOR_NEUTRAL;
          p.radius = 1 + I;
          p.speedA = 4;
          p.speedB = 6 + 3 * I;
          p.sizeMin = 0.22 * size;
          p.sizeMax = 0.6 * size;
          p.lifeMin = 0.45;
          p.lifeMax = 1.1;
          sinks.spray.push(p, this.scaledSpray(80 + 160 * I));
        } else {
          p.shape = Shape.Sphere;
          p.kind = GlowKind.Spark;
          p.color = COLOR_SPARK;
          p.speedA = 6;
          p.speedB = 20;
          p.sizeMin = 0.04;
          p.sizeMax = 0.08;
          p.lifeMin = 0.25;
          p.lifeMax = 0.9;
          sinks.glow.push(p, this.scaled(20 + 40 * I));
        }
        break;
      }

      case 'explosion':
        this.explosion(burst, first, previousAge, sinks);
        break;

      case 'geyser':
        this.geyser(burst, first, previousAge, sinks);
        break;

      case 'softExplosion':
        this.softExplosion(burst, first, previousAge, sinks);
        break;

      case 'foamColumn':
        this.foamColumn(burst, first, previousAge, sinks);
        break;
    }
  }

  private explosion(burst: Burst, first: boolean, previousAge: number, sinks: EmitSinks): void {
    const s = 0.5 + 0.55 * Math.min(burst.intensity, 2);
    const size = this.budget.sizeBoost * Math.pow(this.lod, -0.25);
    if (first) {
      let p = this.prepare(burst, sinks, COLOR_FIRE);
      p.p0.y += 1.6;
      p.p1.y += 1.6;
      p.shape = Shape.Puff;
      p.kind = GlowKind.Flash;
      p.radius = 0.6;
      p.sizeMin = 4.5 * s;
      p.sizeMax = 7 * s;
      p.lifeMin = 0.1;
      p.lifeMax = 0.18;
      sinks.glow.push(p, 2);

      // Fireball.
      p.p0.y -= 0.4;
      p.p1.y -= 0.4;
      p.shape = Shape.Sphere;
      p.kind = MistKind.Fire;
      p.glow = 1;
      p.radius = 2.6 * s;
      p.speedA = 4;
      p.speedB = 23 * s;
      p.jitter = 2.6;
      p.sizeMin = 2.5 * s;
      p.sizeMax = 5.2 * s;
      p.lifeMin = 0.7;
      p.lifeMax = 1.6;
      sinks.mist.push(p, this.scaled(76 * s));
      p.shape = Shape.Column;
      p.radius = 1.8 * s;
      p.speedA = 4;
      p.speedB = 25 * s;
      p.lifeMin = 0.85;
      p.lifeMax = 1.75;
      sinks.mist.push(p, this.scaled(44 * s));

      // Burning fragments and hot sparks.
      p = this.prepare(burst, sinks, COLOR_SPARK);
      p.p0.y += 0.8;
      p.p1.y += 0.8;
      p.shape = Shape.Sphere;
      p.kind = GlowKind.Spark;
      p.radius = 1;
      p.speedA = 9;
      p.speedB = 34 * s;
      p.jitter = 2;
      p.sizeMin = 0.055;
      p.sizeMax = 0.13;
      p.lifeMin = 0.45;
      p.lifeMax = 1.5;
      sinks.glow.push(p, this.scaled(190 * s));

      p = this.prepare(burst, sinks, COLOR_FIRE);
      p.p0.y += 0.5;
      p.p1.y += 0.5;
      p.shape = Shape.Sphere;
      p.kind = DebrisKind.Metal;
      p.radius = 1.4;
      p.speedA = 8;
      p.speedB = 24 * s;
      p.jitter = 2;
      p.sizeMin = 0.25;
      p.sizeMax = 1.0;
      p.lifeMin = 2.2;
      p.lifeMax = 4.8;
      sinks.debris.push(p, this.scaled(44 * s));
      p.color = COLOR_NEUTRAL;
      p.kind = DebrisKind.Wood;
      sinks.debris.push(p, this.scaled(30 * s));

      // Crown thrown out across the surface.
      p = this.prepare(burst, sinks);
      p.shape = Shape.Ring;
      p.kind = SprayKind.CrownMix;
      p.radius = 2 * s;
      p.speedA = 13 * s;
      p.speedB = 9 * s;
      p.jitter = 1.6;
      p.sizeMin = 0.35 * size;
      p.sizeMax = 1.05 * size;
      p.lifeMin = 0.6;
      p.lifeMax = 1.7;
      sinks.spray.push(p, this.scaledSpray(650 * s));

      p.kind = MistKind.Mist;
      p.radius = 2 * s;
      p.speedA = 14 * s;
      p.speedB = 2;
      p.sizeMin = 1.8;
      p.sizeMax = 3.8;
      p.lifeMin = 0.9;
      p.lifeMax = 2.2;
      sinks.mist.push(p, this.scaled(34 * s));

      p.shape = Shape.Puff;
      p.kind = SprayKind.Foam;
      p.radius = 5 * s;
      p.speedA = 5;
      p.speedB = 0;
      p.sizeMin = 1.6 * size;
      p.sizeMax = 3.6 * size;
      p.lifeMin = 1.4;
      p.lifeMax = 2.3;
      sinks.spray.push(p, this.scaledSpray(70 * s));
    }

    // Water column: most of it in the first tenth of a second, then a collapsing root.
    const column = (first ? 0.55 : 0) + 0.45 * this.share(burst, previousAge, 0, 0.34);
    if (column > 0) {
      const fade = 1 - saturate(previousAge / 0.36) * 0.4;
      const p = this.prepare(burst, sinks);
      p.shape = Shape.Column;
      p.kind = SprayKind.CrownMix;
      p.radius = 1.5 * s;
      p.speedA = 2.6;
      p.speedB = 35 * s * fade;
      p.jitter = 1.5;
      p.sizeMin = 0.5 * size;
      p.sizeMax = 1.4 * size;
      p.lifeMin = 1.0;
      p.lifeMax = 3.1;
      sinks.spray.push(p, this.scaledSpray(2400 * s * column));
    }

    // Embers drifting out of the fireball.
    const embers = this.share(burst, previousAge, 0.04, 0.5);
    if (embers > 0) {
      const p = this.prepare(burst, sinks, COLOR_FIRE);
      p.p0.y += 3;
      p.p1.y += 3;
      p.shape = Shape.Sphere;
      p.kind = GlowKind.Ember;
      p.radius = 3 * s;
      p.speedA = 2;
      p.speedB = 11;
      p.jitter = 1;
      p.sizeMin = 0.08;
      p.sizeMax = 0.24;
      p.lifeMin = 0.6;
      p.lifeMax = 1.9;
      sinks.glow.push(p, Math.round(this.scaled(90 * s) * embers));
    }

    // Black smoke rolls up out of the fire.
    const smoke = this.share(burst, previousAge, 0.08, 1.05);
    if (smoke > 0) {
      const p = this.prepare(burst, sinks);
      // The source climbs while it emits, leaving a column that billows outward at the top.
      const rise = 2 + burst.age * 7;
      p.p0.y += Math.max(1.5, rise - 3);
      p.p1.y += rise + 1;
      p.shape = Shape.Puff;
      p.kind = MistKind.Smoke;
      p.radius = (2.8 + burst.age * 2.6) * s;
      p.speedA = 4.5;
      p.speedB = 9.5 * s;
      p.jitter = 0.8;
      p.sizeMin = 1.4 * s;
      p.sizeMax = 3.9 * s;
      p.lifeMin = 1.9;
      p.lifeMax = 4;
      sinks.mist.push(p, Math.max(1, Math.round(this.scaled(78 * s) * smoke)));
    }
  }

  /** The catastrophe-scale water wall: a barge or bridge hitting the water. */
  private geyser(burst: Burst, first: boolean, previousAge: number, sinks: EmitSinks): void {
    const s = clamp(burst.intensity, 0.5, 2.5);
    const size = this.budget.sizeBoost * Math.pow(this.lod, -0.25);
    const portion = (first ? 0.4 : 0) + 0.6 * this.share(burst, previousAge, 0, 0.6);
    if (portion <= 0) return;
    const fade = 1 - saturate(previousAge / 0.75) * 0.45;
    const p = this.prepare(burst, sinks);
    p.shape = Shape.Column;
    p.kind = SprayKind.CrownMix;
    p.radius = 7 * s;
    p.speedA = 5;
    p.speedB = (20 + 9 * s) * fade;
    p.jitter = 2.4;
    p.sizeMin = 0.9 * size;
    p.sizeMax = 2.6 * size;
    p.lifeMin = 1.4;
    p.lifeMax = 3.8;
    sinks.spray.push(p, this.scaledSpray(3600 * portion));

    p.shape = Shape.Ring;
    p.radius = 8 * s;
    p.speedA = 17;
    p.speedB = 13;
    p.lifeMin = 0.8;
    p.lifeMax = 2.1;
    sinks.spray.push(p, this.scaledSpray(1900 * portion));

    p.shape = Shape.Column;
    p.kind = MistKind.Mist;
    p.radius = 7.5 * s;
    p.speedA = 5;
    p.speedB = 17 + 7 * s;
    p.sizeMin = 3;
    p.sizeMax = 7.5;
    p.lifeMin = 1.6;
    p.lifeMax = 4;
    sinks.mist.push(p, this.scaled(110 * portion));

    p.shape = Shape.Ring;
    p.radius = 7 * s;
    p.speedA = 15;
    p.speedB = 2.5;
    sinks.mist.push(p, this.scaled(50 * portion));
  }

  /**
   * The soft course's mine explosion: neon embers, tinted vapour, white water and debris. No flame (its shader
   * is red-orange), no orange sparks, no black smoke, and a smaller flash that Reduce Flashing removes.
   */
  private softExplosion(burst: Burst, first: boolean, previousAge: number, sinks: EmitSinks): void {
    const s = 0.5 + 0.55 * Math.min(burst.intensity, 2);
    const size = this.budget.sizeBoost * Math.pow(this.lod, -0.25);
    const dim = this.reduceFlash ? 0.5 : 1;
    if (first) {
      let p = this.prepare(burst, sinks, COLOR_NEON);
      p.p0.y += 1.4;
      p.p1.y += 1.4;
      p.shape = Shape.Puff;
      p.radius = 0.6;
      if (!this.reduceFlash) {
        p.kind = GlowKind.Flash;
        p.sizeMin = 4.5 * s * SOFT_GLOW;
        p.sizeMax = 7 * s * SOFT_GLOW;
        p.lifeMin = 0.14;
        p.lifeMax = 0.22;
        sinks.glow.push(p, 1);
      }

      p.shape = Shape.Sphere;
      p.kind = GlowKind.Ember;
      p.radius = 1.2 * s;
      p.speedA = 5;
      p.speedB = 22 * s;
      p.jitter = 1.6;
      p.sizeMin = 0.07;
      p.sizeMax = 0.17;
      p.lifeMin = 0.4;
      p.lifeMax = 1.25;
      sinks.glow.push(p, this.scaled(190 * s * SOFT_GLOW * dim));

      // Vapour lit from within by the course colour, where the fireball would be.
      p.kind = MistKind.Mist;
      p.glow = 0.55 * SOFT_GLOW * dim;
      p.radius = 2.4 * s;
      p.speedA = 4;
      p.speedB = 16 * s;
      p.jitter = 2;
      p.sizeMin = 1.8 * s;
      p.sizeMax = 4 * s;
      p.lifeMin = 0.7;
      p.lifeMax = 1.7;
      sinks.mist.push(p, this.scaled(46 * s));

      p = this.prepare(burst, sinks);
      p.p0.y += 0.5;
      p.p1.y += 0.5;
      p.shape = Shape.Sphere;
      p.kind = DebrisKind.Metal;
      p.radius = 1.4;
      p.speedA = 8;
      p.speedB = 22 * s;
      p.jitter = 2;
      p.sizeMin = 0.25;
      p.sizeMax = 0.95;
      p.lifeMin = 2.2;
      p.lifeMax = 4.4;
      sinks.debris.push(p, this.scaled(34 * s));
      p.kind = DebrisKind.Wood;
      sinks.debris.push(p, this.scaled(22 * s));

      p = this.prepare(burst, sinks);
      p.shape = Shape.Ring;
      p.kind = SprayKind.CrownMix;
      p.radius = 2 * s;
      p.speedA = 13 * s;
      p.speedB = 9 * s;
      p.jitter = 1.6;
      p.sizeMin = 0.35 * size;
      p.sizeMax = 1.05 * size;
      p.lifeMin = 0.6;
      p.lifeMax = 1.7;
      sinks.spray.push(p, this.scaledSpray(650 * s));

      p.kind = MistKind.Mist;
      p.speedA = 14 * s;
      p.speedB = 2;
      p.sizeMin = 1.8;
      p.sizeMax = 3.8;
      p.lifeMin = 0.9;
      p.lifeMax = 2.2;
      sinks.mist.push(p, this.scaled(30 * s));

      p.shape = Shape.Puff;
      p.kind = SprayKind.Foam;
      p.radius = 5 * s;
      p.speedA = 5;
      p.speedB = 0;
      p.sizeMin = 1.6 * size;
      p.sizeMax = 3.6 * size;
      p.lifeMin = 1.4;
      p.lifeMax = 2.3;
      sinks.spray.push(p, this.scaledSpray(60 * s));
    }

    const column = (first ? 0.55 : 0) + 0.45 * this.share(burst, previousAge, 0, 0.34);
    if (column > 0) {
      const p = this.prepare(burst, sinks);
      p.shape = Shape.Column;
      p.kind = SprayKind.CrownMix;
      p.radius = 1.5 * s;
      p.speedA = 2.6;
      p.speedB = 28 * s;
      p.jitter = 1.5;
      p.sizeMin = 0.5 * size;
      p.sizeMax = 1.3 * size;
      p.lifeMin = 0.9;
      p.lifeMax = 2.6;
      sinks.spray.push(p, this.scaledSpray(1500 * s * column));
    }
  }

  /**
   * The one restrained effect of The Drop on the soft course, in place of both geysers: a column well under half
   * as tall as a geyser, a low foam ring and a little tinted mist.
   */
  private foamColumn(burst: Burst, first: boolean, previousAge: number, sinks: EmitSinks): void {
    const s = clamp(burst.intensity, 0.5, 1.5);
    const size = this.budget.sizeBoost * Math.pow(this.lod, -0.25);
    if (first) {
      const p = this.prepare(burst, sinks);
      p.shape = Shape.Puff;
      p.kind = SprayKind.Foam;
      p.radius = 9 * s;
      p.speedA = 6;
      p.speedB = 0;
      p.sizeMin = 1.4 * size;
      p.sizeMax = 3.2 * size;
      p.lifeMin = 1.4;
      p.lifeMax = 2.3;
      sinks.spray.push(p, this.scaledSpray(90 * s));
    }
    const portion = (first ? 0.4 : 0) + 0.6 * this.share(burst, previousAge, 0, 0.5);
    if (portion <= 0) return;
    const p = this.prepare(burst, sinks);
    p.shape = Shape.Column;
    p.kind = SprayKind.CrownMix;
    p.radius = 4.5 * s;
    p.speedA = 3;
    p.speedB = 13 + 3 * s;
    p.jitter = 1.5;
    p.sizeMin = 0.7 * size;
    p.sizeMax = 1.9 * size;
    p.lifeMin = 1.0;
    p.lifeMax = 2.4;
    sinks.spray.push(p, this.scaledSpray(1600 * s * portion));

    p.shape = Shape.Ring;
    p.radius = 6 * s;
    p.speedA = 10;
    p.speedB = 6;
    p.lifeMin = 0.7;
    p.lifeMax = 1.6;
    sinks.spray.push(p, this.scaledSpray(600 * s * portion));

    p.shape = Shape.Column;
    p.kind = MistKind.Mist;
    p.color = COLOR_NEON;
    p.glow = this.reduceFlash ? 0.12 : 0.25;
    p.radius = 5 * s;
    p.speedA = 3;
    p.speedB = 9 + 3 * s;
    p.sizeMin = 2.2;
    p.sizeMax = 5;
    p.lifeMin = 1.2;
    p.lifeMax = 2.8;
    sinks.mist.push(p, this.scaled(48 * portion));
  }
}
