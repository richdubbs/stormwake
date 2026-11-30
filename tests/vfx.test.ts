/**
 * CPU side of the VFX package: budgets, ring-buffer command allocation, the water plane handed to
 * the GPU, boat emitters, bursts and sprite atlases. The compute kernels themselves are verified on
 * a real GPU by dev/vfxVerify.mjs.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { createBoatState } from '../src/core/state';
import { createWaterSample, KT, type BoatState, type WaterSampler } from '../src/core/types';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';
import { BoatEmitters, type EmitSinks } from '../src/rendering/vfx/boatEmitters';
import { BurstQueue } from '../src/rendering/vfx/bursts';
import { CommandBuffer, EmitParams } from '../src/rendering/vfx/commands';
import {
  BUDGETS, COMMAND_VEC4S, DebrisKind, GlowKind, MAX_COMMANDS, MistKind, SprayKind,
} from '../src/rendering/vfx/constants';
import { createSpriteAtlases } from '../src/rendering/vfx/textures';
import { createSharedUniforms } from '../src/rendering/vfx/uniforms';
import { createWaterPlane, WaterProbe } from '../src/rendering/vfx/waterPlane';

const layout = createTestLayout();
const spline = new TrackSpline(layout.branches);
const field = new WaterField(spline, TEST_WAVES);

const flatWater: WaterSampler = {
  sample(_x, _y, _z, _t, _cursor, out) {
    out.height = 0;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.wake = 0;
    return out;
  },
};

function makeSinks(quality: keyof typeof BUDGETS = 'ultra'): EmitSinks {
  const b = BUDGETS[quality];
  return {
    spray: new CommandBuffer(MAX_COMMANDS.spray, b.spray),
    mist: new CommandBuffer(MAX_COMMANDS.mist, b.mist),
    glow: new CommandBuffer(MAX_COMMANDS.glow, b.glow),
    debris: new CommandBuffer(MAX_COMMANDS.debris, b.debris),
    params: new EmitParams(),
  };
}

const begin = (s: EmitSinks): void => {
  s.spray.begin();
  s.mist.begin();
  s.glow.begin();
  s.debris.begin();
};

interface Command {
  p0: THREE.Vector4;
  p1: THREE.Vector4;
  kind: number;
  count: number;
  cumulativeEnd: number;
}

function commandsOf(buffer: CommandBuffer): Command[] {
  return Array.from({ length: buffer.count }, (_, i) => {
    const o = i * COMMAND_VEC4S;
    const v = buffer.vectors;
    return {
      p0: v[o]!, p1: v[o + 1]!, kind: v[o + 3]!.w % 16, count: v[o + 1]!.w, cumulativeEnd: v[o]!.w,
    };
  });
}

function boatAt(id: number, x: number, z: number, speedKt: number): BoatState {
  const boat = createBoatState(id, BOATS[0]!);
  boat.position.set(x, 0, z);
  boat.speed = speedKt * KT;
  boat.velocity.set(0, 0, -boat.speed);
  boat.throttle = 1;
  return boat;
}

/** Drive boats straight toward -Z for `frames` frames and total the particles per command kind. */
function drive(
  boats: BoatState[], frames: number, camera = new THREE.Vector3(0, 3, 12), sinks = makeSinks(),
  setup?: (frame: number) => void,
) {
  const emitters = new BoatEmitters();
  emitters.setBudget(BUDGETS.ultra);
  const probe = new WaterProbe(createSharedUniforms());
  const perBoat = new Map<number, number>();
  const sprayByKind = new Map<number, number>();
  const mistByKind = new Map<number, number>();
  let spray = 0;
  let glow = 0;
  let worstSegment = 0;
  const dt = 1 / 60;
  for (let f = 0; f < frames; f++) {
    for (const boat of boats) boat.position.z -= boat.speed * dt;
    camera.z -= boats[0]!.speed * dt;
    setup?.(f);
    probe.bind(flatWater, f * dt);
    begin(sinks);
    emitters.update(dt, camera, boats, [], probe, sinks);
    for (const c of commandsOf(sinks.spray)) {
      sprayByKind.set(c.kind, (sprayByKind.get(c.kind) ?? 0) + c.count);
      worstSegment = Math.max(worstSegment, Math.hypot(c.p1.x - c.p0.x, c.p1.z - c.p0.z));
    }
    for (let i = 0; i < sinks.spray.count; i++) {
      const color = Math.floor(sinks.spray.vectors[i * COMMAND_VEC4S + 3]!.w / 16);
      perBoat.set(color, (perBoat.get(color) ?? 0) + sinks.spray.vectors[i * COMMAND_VEC4S + 1]!.w);
    }
    for (const c of commandsOf(sinks.mist)) mistByKind.set(c.kind, (mistByKind.get(c.kind) ?? 0) + c.count);
    spray += sinks.spray.total;
    glow += sinks.glow.total;
  }
  return { spray, glow, perBoat, sprayByKind, mistByKind, worstSegment, emitters, sinks, probe };
}

describe('budgets', () => {
  it('simulated pools add up to the spec particle counts', () => {
    const total = (q: keyof typeof BUDGETS) => {
      const b = BUDGETS[q];
      return b.spray + b.mist + b.glow + b.debris;
    };
    expect(total('ultra')).toBe(130000);
    expect(total('high')).toBe(80000);
    expect(total('medium')).toBe(40000);
    expect(total('low')).toBe(15000);
  });

  it('command uniforms stay under the 16 KB WebGL2 uniform block limit', () => {
    for (const max of Object.values(MAX_COMMANDS)) expect(max * COMMAND_VEC4S * 16).toBeLessThanOrEqual(16384);
  });
});

describe('CommandBuffer', () => {
  it('gives each frame a contiguous ring window and wraps around the pool', () => {
    const buffer = new CommandBuffer(8, 1000);
    const p = new EmitParams();
    let expectedStart = 0;
    for (let frame = 0; frame < 20; frame++) {
      buffer.begin();
      buffer.push(p, 70);
      buffer.push(p, 33);
      buffer.end(frame, 0);
      expect(buffer.start).toBe(expectedStart);
      expect(buffer.total).toBe(103);
      expect(commandsOf(buffer).map((c) => c.cumulativeEnd)).toEqual([70, 103]);
      expectedStart = (expectedStart + 103) % 1000;
    }
  });

  it('caps one frame to a fraction of the ring and the number of commands', () => {
    const buffer = new CommandBuffer(2, 1000);
    const p = new EmitParams();
    buffer.begin();
    expect(buffer.push(p, 5000)).toBe(300);
    expect(buffer.push(p, 10)).toBe(0);
    expect(buffer.total).toBe(300);
    buffer.begin();
    buffer.push(p, 1);
    buffer.push(p, 1);
    expect(buffer.push(p, 1)).toBe(0);
    expect(buffer.dropped).toBeGreaterThan(0);
  });

  it('keeps simulating a little past the longest particle life so every slot drains', () => {
    const buffer = new CommandBuffer(4, 1000);
    const p = new EmitParams();
    p.lifeMax = 2;
    buffer.begin();
    buffer.push(p, 10);
    buffer.end(5, 1);
    expect(buffer.aliveUntil).toBeGreaterThan(8);
  });
});

describe('water plane for the GPU', () => {
  it('plane plus the one-iteration swell matches WaterField to a few centimetres', () => {
    const probe = new WaterProbe(createSharedUniforms());
    probe.bind(field, 12.5);
    const plane = createWaterPlane();
    const sample = createWaterSample();
    let worst = 0;
    for (let i = 0; i < 60; i++) {
      const x = -3 + (i % 7);
      const z = -20 - i * 1.3;
      probe.probe(x, 0, z, null, -1, 0, 0, 1, 0, plane);
      expect(plane.height).toBeCloseTo(field.sample(x, 0, z, 12.5, null, sample).height, 6);
      // 6 m away the same plane + swell must still follow the surface.
      const x2 = x + 4;
      const z2 = z - 4.5;
      const predicted = plane.a + plane.gx * x2 + plane.gz * z2 + probe.swell(x2, z2, plane.scale);
      worst = Math.max(worst, Math.abs(predicted - field.sample(x2, 0, z2, 12.5, null, sample).height));
    }
    expect(worst).toBeLessThan(0.15);
  });

  it('falls back to a flat plane for a sampler without Gerstner waves', () => {
    const probe = new WaterProbe(createSharedUniforms());
    probe.bind(flatWater, 0);
    const plane = probe.probe(10, 2, 10, null, -1, 0, 0, 1, 0, createWaterPlane());
    expect(plane.scale).toBe(0);
    expect(plane.a).toBe(0);
  });
});

describe('boat emitters', () => {
  it('a fast boat pours out rooster tail, chine sheets and wake foam', () => {
    const run = drive([boatAt(0, 0, 0, 150)], 60);
    expect(run.sprayByKind.get(SprayKind.JetMix)!).toBeGreaterThan(5000);
    expect(run.sprayByKind.get(SprayKind.SheetMix)!).toBeGreaterThan(2500);
    expect(run.sprayByKind.get(SprayKind.Foam)!).toBeGreaterThan(20);
    expect(run.mistByKind.get(MistKind.Mist)!).toBeGreaterThan(20);
    expect(run.spray).toBeLessThan(BUDGETS.ultra.spray * 0.6);
  });

  it('commands stay continuous at 110 m/s and a teleport never smears across the course', () => {
    const boat = boatAt(0, 0, 0, 214);
    const camera = new THREE.Vector3(0, 3, 12);
    const run = drive([boat], 40, camera, makeSinks(), (frame) => {
      if (frame === 20) {
        boat.position.x += 250; // reset / respawn
        camera.x += 250;
      }
    });
    // One frame of travel (1.8 m) at most, never the 250 m jump.
    expect(run.worstSegment).toBeLessThan(2.5);
    expect(run.worstSegment).toBeGreaterThan(1.5);
  });

  it('the tail thins to vapour once the boat is airborne', () => {
    const boat = boatAt(0, 0, 0, 160);
    boat.airborne = true;
    boat.airTime = 0.8;
    const run = drive([boat], 60);
    expect(run.sprayByKind.get(SprayKind.JetMix) ?? 0).toBeLessThan(800);
    expect(run.sprayByKind.get(SprayKind.SheetMix) ?? 0).toBeLessThan(400);
    expect(run.mistByKind.get(MistKind.Vapour)!).toBeGreaterThan(60);
  });

  it('banked drifts throw a bigger wall on the outside of the turn', () => {
    const side = (steer: number) => {
      const boat = boatAt(0, 0, 0, 150);
      boat.steer = steer;
      const sinks = makeSinks();
      drive([boat], 30, new THREE.Vector3(0, 3, 12), sinks);
      let left = 0;
      let right = 0;
      for (let i = 0; i < sinks.spray.count; i++) {
        const o = i * COMMAND_VEC4S;
        if (sinks.spray.vectors[o + 3]!.w % 16 !== SprayKind.SheetMix) continue;
        // ax is the side direction: -x is port when heading -Z.
        if (sinks.spray.vectors[o + 3]!.x < 0) left += sinks.spray.vectors[o + 1]!.w;
        else right += sinks.spray.vectors[o + 1]!.w;
      }
      return { left, right };
    };
    const rightTurn = side(1);
    expect(rightTurn.left).toBeGreaterThan(rightTurn.right * 2);
    const straight = side(0);
    expect(Math.abs(straight.left - straight.right)).toBeLessThan(straight.left * 0.15 + 2);
  });

  it('twelve boats stay within the spray ring, with the player given the most', () => {
    const boats = Array.from({ length: 12 }, (_, i) => boatAt(i, (i % 4) * 9 - 14, i === 0 ? 0 : -i * 9, 165));
    const run = drive(boats, 90);
    const perSecond = run.spray / 1.5;
    // With roughly 1.3 s average life the live count must fit inside the pool.
    expect(perSecond * 1.3).toBeLessThan(BUDGETS.ultra.spray);
    for (let i = 1; i < 12; i++) expect(run.perBoat.get(0)!).toBeGreaterThan(run.perBoat.get(i) ?? 0);
  });

  it('culls boats far from the camera', () => {
    const far = boatAt(1, 0, -900, 150);
    far.isPlayer = false;
    const run = drive([boatAt(0, 0, 0, 0), far], 20);
    expect(run.perBoat.get(1) ?? 0).toBe(0);
  });

  it('only Overdrive boats emit plasma, and wall contact throws sparks', () => {
    const calm = drive([boatAt(0, 0, 0, 150)], 20);
    expect(calm.glow).toBe(0);
    const boost = boatAt(0, 0, 0, 180);
    boost.overdrive = true;
    expect(drive([boost], 20).glow).toBeGreaterThan(60);
    const scrape = boatAt(0, 0, 0, 120);
    scrape.wallContact = 0.2;
    const sinks = makeSinks();
    drive([scrape], 20, new THREE.Vector3(0, 3, 12), sinks);
    expect(commandsOf(sinks.glow).some((c) => c.kind === GlowKind.Spark)).toBe(true);
  });
});

describe('bursts', () => {
  const run = (
    kind: Parameters<BurstQueue['push']>[0], intensity: number, quality: keyof typeof BUDGETS = 'ultra',
  ) => {
    const queue = new BurstQueue();
    queue.setBudget(BUDGETS[quality]);
    const probe = new WaterProbe(createSharedUniforms());
    probe.bind(flatWater, 0);
    const sinks = makeSinks(quality);
    queue.push(kind, 0, 0, 0, intensity, 0, 0, 0);
    const totals = { spray: 0, mist: 0, glow: 0, debris: 0, frames: 0 };
    const kinds = { mist: new Set<number>(), debris: new Set<number>() };
    for (let f = 0; f < 120; f++) {
      begin(sinks);
      queue.update(1 / 60, probe, sinks);
      totals.spray += sinks.spray.total;
      totals.mist += sinks.mist.total;
      totals.glow += sinks.glow.total;
      totals.debris += sinks.debris.total;
      for (const c of commandsOf(sinks.mist)) kinds.mist.add(c.kind);
      for (const c of commandsOf(sinks.debris)) kinds.debris.add(c.kind);
      if (sinks.spray.total + sinks.mist.total + sinks.glow.total + sinks.debris.total > 0) totals.frames = f + 1;
    }
    return { totals, kinds, sinks };
  };

  it('impact crowns throw 800-2000 droplets plus mist', () => {
    for (const intensity of [0.2, 0.7, 1.2, 2]) {
      const { totals } = run('crown', intensity);
      expect(totals.spray).toBeGreaterThanOrEqual(800);
      expect(totals.spray).toBeLessThanOrEqual(2100);
      expect(totals.mist).toBeGreaterThan(10);
    }
  });

  it('explosions have fire, smoke, a water column, sparks and debris sustained over about a second', () => {
    const { totals, kinds, sinks } = run('explosion', 1);
    expect(kinds.mist.has(MistKind.Fire)).toBe(true);
    expect(kinds.mist.has(MistKind.Smoke)).toBe(true);
    expect(kinds.debris.has(DebrisKind.Metal)).toBe(true);
    expect(totals.spray).toBeGreaterThan(1800);
    expect(totals.glow).toBeGreaterThan(200);
    expect(totals.frames).toBeGreaterThan(50);
    expect(sinks.spray.dropped).toBe(0);
  });

  it('every kind emits something, scales down with quality and ignores bad input', () => {
    for (const kind of ['splash', 'crown', 'spray', 'sparks', 'explosion', 'debris', 'wood', 'mist', 'embers', 'geyser'] as const) {
      const ultra = run(kind, 1).totals;
      const low = run(kind, 1, 'low').totals;
      const sum = (t: typeof ultra) => t.spray + t.mist + t.glow + t.debris;
      expect(sum(ultra), kind).toBeGreaterThan(0);
      expect(sum(low), kind).toBeLessThan(sum(ultra));
      expect(run(kind, 1, 'low').sinks.spray.dropped, kind).toBe(0);
    }
    const bad = run('explosion', 1);
    expect(bad.totals.spray).toBeGreaterThan(0);
    const queue = new BurstQueue();
    queue.setBudget(BUDGETS.ultra);
    queue.push('crown', Number.NaN, 0, 0, 1, 0, 0, 0);
    const probe = new WaterProbe(createSharedUniforms());
    probe.bind(flatWater, 0);
    const sinks = makeSinks();
    begin(sinks);
    queue.update(1 / 60, probe, sinks);
    expect(sinks.spray.total).toBe(0);
  });
});

describe('sprite atlases', () => {
  it('every tile fades to nothing before its edge, so sprites can never look square', () => {
    const atlases = createSpriteAtlases();
    for (const texture of [atlases.water, atlases.puff]) {
      const data = texture.image.data as Uint8Array;
      const size = texture.image.width;
      const tile = size / 2;
      let covered = 0;
      for (let ty = 0; ty < 2; ty++) {
        for (let tx = 0; tx < 2; tx++) {
          for (let y = 0; y < tile; y++) {
            for (let x = 0; x < tile; x++) {
              const alpha = data[((ty * tile + y) * size + tx * tile + x) * 4]!;
              if (x < 3 || y < 3 || x >= tile - 3 || y >= tile - 3) expect(alpha).toBe(0);
              else if (alpha > 128) covered++;
            }
          }
        }
      }
      expect(covered / (size * size)).toBeGreaterThan(0.02);
      texture.dispose();
    }
  });
});
