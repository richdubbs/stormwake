/**
 * Emit commands: the only data the CPU sends to the GPU. A command says "spawn N particles like
 * this between p0 and p1". Commands of one frame occupy consecutive slots of the pool ring buffer,
 * so the kernel finds its command from its own index (no atomics, so it also runs on WebGL2).
 */
import * as THREE from 'three/webgpu';
import { COMMAND_VEC4S } from './constants';

/**
 * Extra time a pool keeps simulating after its last particle should have expired. Without it the
 * dispatch would stop one frame early, leaving particles frozen just short of death.
 */
const DRAIN_MARGIN = 0.25;

/** Reusable description of one command. Fill it in, then CommandBuffer.push() copies it. */
export class EmitParams {
  /** Emitter position at the start and end of the frame; spawns are spread between them. */
  readonly p0 = new THREE.Vector3();
  readonly p1 = new THREE.Vector3();
  /** Velocity shared by all particles of the command (usually inherited from the boat). */
  readonly vel = new THREE.Vector3();
  /** Shape axes, meaning depends on the shape. */
  readonly ax = new THREE.Vector3(1, 0, 0);
  readonly ay = new THREE.Vector3(0, 1, 0);
  speedA = 0;
  speedB = 0;
  jitter = 0;
  radius = 0;
  /** Overdrive glow 0..1 for spray and mist, heat for fire. */
  glow = 0;
  sizeMin = 0.2;
  sizeMax = 0.4;
  lifeMin = 0.5;
  lifeMax = 1;
  shape = 0;
  kind = 0;
  color = 15;
  /** Water plane under the effect: height = floorA + floorGx*x + floorGz*z + floorScale*swell(x,z). */
  floorA = -1e5;
  floorGx = 0;
  floorGz = 0;
  floorScale = 0;

  reset(): this {
    this.p0.set(0, 0, 0);
    this.p1.set(0, 0, 0);
    this.vel.set(0, 0, 0);
    this.ax.set(1, 0, 0);
    this.ay.set(0, 1, 0);
    this.speedA = 0;
    this.speedB = 0;
    this.jitter = 0;
    this.radius = 0;
    this.glow = 0;
    this.sizeMin = 0.2;
    this.sizeMax = 0.4;
    this.lifeMin = 0.5;
    this.lifeMax = 1;
    this.shape = 0;
    this.kind = 0;
    this.color = 15;
    this.floorA = -1e5;
    this.floorGx = 0;
    this.floorGz = 0;
    this.floorScale = 0;
    return this;
  }
}

export class CommandBuffer {
  readonly vectors: THREE.Vector4[];
  /** Commands written this frame. */
  count = 0;
  /** Particles spawned this frame. */
  total = 0;
  /** Commands dropped because the buffer or the per-frame particle cap was full (diagnostic). */
  dropped = 0;
  /** Ring position where this frame's spawn window starts. */
  start = 0;
  private cursor = 0;
  /** Simulation time at which every particle spawned so far is certainly dead. */
  aliveUntil = -1;
  private frameLife = 0;
  private readonly perFrameCap: number;

  constructor(readonly maxCommands: number, readonly capacity: number) {
    this.vectors = Array.from({ length: maxCommands * COMMAND_VEC4S }, () => new THREE.Vector4());
    // Never recycle more than this fraction of the ring in a single frame.
    this.perFrameCap = Math.floor(capacity * 0.3);
  }

  /** Command slots still free this frame. */
  get freeCommands(): number {
    return this.maxCommands - this.count;
  }

  /** Particles that can still be spawned this frame. */
  get freeParticles(): number {
    return this.perFrameCap - this.total;
  }

  begin(): void {
    this.count = 0;
    this.total = 0;
    this.frameLife = 0;
  }

  /** Queue `n` particles. Returns the number actually accepted. */
  push(p: EmitParams, n: number): number {
    let accepted = Math.floor(n);
    if (accepted <= 0) return 0;
    if (this.count >= this.maxCommands) {
      this.dropped++;
      return 0;
    }
    const room = this.perFrameCap - this.total;
    if (accepted > room) {
      accepted = room;
      this.dropped++;
      if (accepted <= 0) return 0;
    }
    const o = this.count * COMMAND_VEC4S;
    const v = this.vectors;
    this.total += accepted;
    v[o]!.set(p.p0.x, p.p0.y, p.p0.z, this.total);
    v[o + 1]!.set(p.p1.x, p.p1.y, p.p1.z, accepted);
    v[o + 2]!.set(p.vel.x, p.vel.y, p.vel.z, p.shape);
    v[o + 3]!.set(p.ax.x, p.ax.y, p.ax.z, p.kind + p.color * 16);
    v[o + 4]!.set(p.ay.x, p.ay.y, p.ay.z, p.speedA);
    v[o + 5]!.set(p.speedB, p.jitter, p.radius, p.glow);
    v[o + 6]!.set(p.sizeMin, p.sizeMax, p.lifeMin, p.lifeMax);
    v[o + 7]!.set(p.floorA, p.floorGx, p.floorGz, p.floorScale);
    this.count++;
    if (p.lifeMax > this.frameLife) this.frameLife = p.lifeMax;
    return accepted;
  }

  /** Fix the ring window for this frame and advance the cursor past it. */
  end(time: number, foamExtraLife: number): void {
    this.start = this.cursor;
    this.cursor = (this.cursor + this.total) % this.capacity;
    if (this.total > 0) {
      this.aliveUntil = Math.max(this.aliveUntil, time + this.frameLife + foamExtraLife + DRAIN_MARGIN);
    }
  }

  clear(): void {
    this.count = 0;
    this.total = 0;
    this.aliveUntil = -1;
  }
}
