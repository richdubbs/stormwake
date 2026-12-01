/** Adversarial cases found in review: pile-ups, exact burst positions, slopes and stacked water. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS } from '../src/boats/boatCatalog';
import { createBoatState } from '../src/core/state';
import { createWaterSample, KT, type BoatState, type WaterSampler } from '../src/core/types';
import { createTestLayout, TEST_WAVES } from '../src/tracks/testTrack';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';
import { EventBus } from '../src/core/EventBus';
import { BoatEmitters, type EmitSinks } from '../src/rendering/vfx/boatEmitters';
import { bindVFXEvents, geyserIntensity } from '../src/rendering/vfx/events';
import { BurstQueue } from '../src/rendering/vfx/bursts';
import { CommandBuffer, EmitParams } from '../src/rendering/vfx/commands';
import {
  BUDGETS, budgetFor, COLOR_NEUTRAL, COMMAND_VEC4S, MAX_COMMANDS, type QualityBudget,
} from '../src/rendering/vfx/constants';
import { createSharedUniforms } from '../src/rendering/vfx/uniforms';
import { createWaterPlane, WaterProbe } from '../src/rendering/vfx/waterPlane';

function sampler(height: (x: number, y: number, z: number) => number): WaterSampler {
  return {
    sample(x, y, z, _t, _cursor, out) {
      out.height = height(x, y, z);
      out.nx = 0;
      out.ny = 1;
      out.nz = 0;
      out.slope = 0;
      out.wake = 0;
      return out;
    },
  };
}

function makeSinks(budget: QualityBudget = BUDGETS.ultra): EmitSinks {
  return {
    spray: new CommandBuffer(MAX_COMMANDS.spray, budget.spray),
    mist: new CommandBuffer(MAX_COMMANDS.mist, budget.mist),
    glow: new CommandBuffer(MAX_COMMANDS.glow, budget.glow),
    debris: new CommandBuffer(MAX_COMMANDS.debris, budget.debris),
    params: new EmitParams(),
  };
}

const begin = (s: EmitSinks): void => {
  s.spray.begin();
  s.mist.begin();
  s.glow.begin();
  s.debris.begin();
};

/** Command k of a buffer: spawn point, particle count, colour slot and floor plane. */
function command(buffer: CommandBuffer, k: number) {
  const o = k * COMMAND_VEC4S;
  const v = buffer.vectors;
  const floor = v[o + 7]!;
  return {
    x: v[o + 1]!.x, y: v[o + 1]!.y, z: v[o + 1]!.z, count: v[o + 1]!.w, slot: Math.floor(v[o + 3]!.w / 16),
    floorAt: (x: number, z: number) => floor.x + floor.y * x + floor.z * z,
  };
}

function queueFor(water: WaterSampler, budget: QualityBudget = BUDGETS.ultra) {
  const queue = new BurstQueue();
  queue.setBudget(budget);
  const probe = new WaterProbe(createSharedUniforms());
  probe.bind(water, 0);
  return { queue, probe, sinks: makeSinks(budget) };
}

function boatAt(id: number, x: number, z: number): BoatState {
  const boat = createBoatState(id, BOATS[id % BOATS.length]!);
  boat.isPlayer = id === 0;
  boat.position.set(x, 0, z);
  boat.speed = 165 * KT;
  boat.velocity.set(0, 0, -boat.speed);
  boat.throttle = 1;
  return boat;
}

describe('pile-ups', () => {
  it('forty simultaneous crowns are spread over frames instead of being dropped', () => {
    for (const budget of [BUDGETS.ultra, BUDGETS.low]) {
      const { queue, probe, sinks } = queueFor(sampler(() => 0), budget);
      for (let i = 0; i < 40; i++) queue.push('crown', i * 20, 0, 0, 1, 0, 0, 0);
      const perCrown = Math.round(2000 * budget.burstScale);
      const reached = new Set<number>();
      for (let frame = 0; frame < 60; frame++) {
        begin(sinks);
        queue.update(1 / 60, probe, sinks);
        for (let k = 0; k < sinks.spray.count; k++) {
          const c = command(sinks.spray, k);
          if (c.count > perCrown * 0.2) reached.add(Math.round(c.x / 20));
        }
      }
      expect(reached.size).toBe(40);
    }
  });

  it('a pile-up never starves the player rooster tail', () => {
    const emitters = new BoatEmitters();
    emitters.setBudget(BUDGETS.ultra);
    const { queue, probe, sinks } = queueFor(sampler(() => 0));
    const boats = Array.from({ length: 12 }, (_, i) => boatAt(i, (i % 4) * 8, -i * 7));
    const camera = new THREE.Vector3(0, 3, 12);
    for (let frame = 0; frame < 8; frame++) {
      for (const b of boats) b.position.z -= b.speed / 60;
      if (frame === 4) for (let i = 0; i < 48; i++) queue.push('crown', i, 0, -40, 1.5, 0, 0, 0);
      begin(sinks);
      emitters.update(1 / 60, camera, boats, [], probe, sinks, queue);
      if (frame < 2) continue;
      let player = 0;
      let bursts = 0;
      // Bursts use the neutral colour slot, the player emitters slot 0.
      for (let k = 0; k < sinks.spray.count; k++) {
        const c = command(sinks.spray, k);
        if (c.slot === 0) player += c.count;
        if (c.slot === COLOR_NEUTRAL) bursts += c.count;
      }
      expect(player, `frame ${frame}`).toBeGreaterThan(150);
      if (frame === 4) expect(bursts).toBeGreaterThan(4000);
    }
  });
});

describe('HIGH QUALITY under load', () => {
  it('drops no more commands than Ultra with twelve boats boosting through a pile-up', () => {
    const run = (budget: QualityBudget) => {
      const emitters = new BoatEmitters();
      emitters.setBudget(budget);
      const { queue, probe, sinks } = queueFor(sampler(() => 0), budget);
      queue.setBudget(budget);
      const boats = Array.from({ length: 12 }, (_, i) => boatAt(i, (i % 4) * 8, -i * 7));
      for (const b of boats) {
        b.overdrive = true;
        b.morph = 1;
        b.steer = b.id % 2 ? 0.8 : -0.8;
      }
      const camera = new THREE.Vector3(0, 3, 12);
      let spawned = 0;
      for (let frame = 0; frame < 240; frame++) {
        for (const b of boats) b.position.z -= b.speed / 60;
        camera.z -= boats[0]!.speed / 60;
        if (frame % 40 === 5) {
          for (let i = 0; i < 16; i++) {
            queue.push(i % 3 === 0 ? 'explosion' : 'crown', i * 3, 0, camera.z - 30 - i, 1.5, 0, 0, 0);
          }
        }
        begin(sinks);
        emitters.update(1 / 60, camera, boats, [], probe, sinks, queue);
        spawned += sinks.spray.total;
      }
      const buffers = [sinks.spray, sinks.mist, sinks.glow, sinks.debris];
      return { dropped: buffers.map((b) => b.dropped), spawned };
    };
    const ultra = run(BUDGETS.ultra);
    const extreme = run(budgetFor('extreme', true));
    for (let i = 0; i < 4; i++) expect(extreme.dropped[i], `pool ${i}`).toBeLessThanOrEqual(ultra.dropped[i]!);
    expect(extreme.spawned).toBeGreaterThan(ultra.spawned * 1.8);
    expect(extreme.spawned).toBeLessThan(ultra.spawned * 2.2);
  });
});

describe('burst placement', () => {
  it('only water impacts snap to the surface; breaks, sparks and mist stay where they were asked', () => {
    for (const kind of ['wood', 'debris', 'mist', 'spray', 'sparks', 'embers'] as const) {
      const { queue, probe, sinks } = queueFor(sampler(() => 0));
      queue.push(kind, 5, 2.6, -7, 1, 0, 0, 0);
      begin(sinks);
      queue.update(1 / 60, probe, sinks);
      const buffer = [sinks.debris, sinks.mist, sinks.spray, sinks.glow].find((b) => b.count > 0)!;
      expect(command(buffer, 0).y, kind).toBeCloseTo(2.6, 5);
    }
    for (const kind of ['splash', 'crown'] as const) {
      const { queue, probe, sinks } = queueFor(sampler(() => 0));
      queue.push(kind, 5, 1.4, -7, 1, 0, 0, 0);
      begin(sinks);
      queue.update(1 / 60, probe, sinks);
      expect(command(sinks.spray, 0).y, kind).toBeLessThan(0.2);
    }
  });

  it('on a 26 degree spillway the floor under a crown follows the slope', () => {
    const grade = Math.tan((26 * Math.PI) / 180);
    const height = (x: number, z: number) => 40 + z * grade - x * 0.02;
    const { queue, probe, sinks } = queueFor(sampler((x, _y, z) => height(x, z)));
    queue.push('crown', 3, height(3, -100), -100, 1, 0, 0, 0);
    begin(sinks);
    queue.update(1 / 60, probe, sinks);
    const c = command(sinks.spray, 0);
    for (const [dx, dz] of [[0, -8], [0, 8], [8, 0]]) {
      const x = 3 + dx!;
      const z = -100 + dz!;
      expect(c.floorAt(x, z)).toBeCloseTo(height(x, z), 1);
    }
  });

  it('stacked water: the +72 m channel and the one below it each get their own floor', () => {
    // Like TrackSpline.project, this sampler picks the channel from the query height.
    const stacked = sampler((_x, y) => (y > 36 ? 72 : 0));
    for (const level of [72, 0]) {
      const { queue, probe, sinks } = queueFor(stacked);
      queue.push('crown', 10, level + 0.3, -50, 1, 0, 0, 0);
      begin(sinks);
      queue.update(1 / 60, probe, sinks);
      const c = command(sinks.spray, 0);
      expect(c.y).toBeCloseTo(level + 0.06, 5);
      expect(c.floorAt(14, -46)).toBeCloseTo(level, 5);
    }
  });

  it('a step in the water (channel edge or lip) never tilts the floor', () => {
    const { queue, probe, sinks } = queueFor(sampler((x) => (x > 11 ? -30 : 0)));
    queue.push('crown', 10, 0, 0, 1, 0, 0, 0);
    begin(sinks);
    queue.update(1 / 60, probe, sinks);
    expect(command(sinks.spray, 0).floorAt(4, 4)).toBeCloseTo(0, 5);
  });

  it('non-finite direction or intensity cannot poison a command', () => {
    const { queue, probe, sinks } = queueFor(sampler(() => 0));
    queue.push('wood', 0, 0, 0, Number.NaN, Number.POSITIVE_INFINITY, 0, 0);
    queue.push('spray', 0, 0, 0, 1, 0, Number.NEGATIVE_INFINITY, Number.NaN);
    begin(sinks);
    queue.update(1 / 60, probe, sinks);
    for (const buffer of [sinks.spray, sinks.mist, sinks.glow, sinks.debris]) {
      for (let i = 0; i < buffer.count * COMMAND_VEC4S; i++) {
        const v = buffer.vectors[i]!;
        expect(Number.isFinite(v.x + v.y + v.z + v.w)).toBe(true);
      }
    }
    expect(sinks.debris.total).toBeGreaterThan(0);
  });

  it('distant splashes cost less than near ones, while explosions keep their size', () => {
    const near = new THREE.Vector3(0, 3, 20);
    const far = new THREE.Vector3(0, 3, 420);
    const total = (kind: 'splash' | 'explosion', camera: THREE.Vector3) => {
      const { queue, probe, sinks } = queueFor(sampler(() => 0));
      queue.push(kind, 0, 0, 0, 1, 0, 0, 0);
      begin(sinks);
      queue.update(1 / 60, probe, sinks, camera);
      return sinks.spray.total;
    };
    expect(total('splash', far)).toBeLessThan(total('splash', near) * 0.4);
    expect(total('explosion', far)).toBeGreaterThan(total('explosion', near) * 0.3);
  });
});

describe('burst floors on a real course', () => {
  const spline = new TrackSpline(createTestLayout().branches);
  const field = new WaterField(spline, TEST_WAVES);
  const sample = createWaterSample();

  /** Largest floor error around a burst, comparing GPU-style plane plus swell with WaterField. */
  function floorError(x: number, y: number, z: number, reach: number): number {
    const probe = new WaterProbe(createSharedUniforms());
    probe.bind(field, 3);
    const plane = probe.probeBurst(x, y, z, createWaterPlane());
    let worst = 0;
    for (const [dx, dz] of [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]]) {
      const px = x + dx!;
      const pz = z + dz!;
      const predicted = plane.a + plane.gx * px + plane.gz * pz + probe.swell(px, pz, plane.scale);
      worst = Math.max(worst, Math.abs(predicted - field.sample(px, y, pz, 3, null, sample).height));
    }
    return worst;
  }

  it('follows the climbing and plunging sections', () => {
    const at = new THREE.Vector3();
    // Mid-climb and mid-plunge of the main straight. A flat floor would miss by about 1.6 m here.
    for (const s of [240, 434]) {
      spline.positionAt(0, s, 0, 0.2, at);
      expect(floorError(at.x, at.y, at.z, 4), `s=${s}`).toBeLessThan(0.7);
    }
  });

  it('keeps the ledge shortcut and the channel below it apart', () => {
    const x = -276;
    const z = -300;
    const upper = field.sample(x, 6, z, 3, null, sample).height;
    const lower = field.sample(x, 0, z, 3, null, sample).height;
    expect(upper - lower).toBeGreaterThan(3);
    const probe = new WaterProbe(createSharedUniforms());
    probe.bind(field, 3);
    expect(probe.probeBurst(x, upper + 0.5, z, createWaterPlane()).height).toBeCloseTo(upper, 5);
    expect(probe.probeBurst(x, lower + 0.5, z, createWaterPlane()).height).toBeCloseTo(lower, 5);
  });
});

describe('event wiring', () => {
  it('a scripted splash raises a column of about the size it asks for', () => {
    const bus = new EventBus();
    const seen: { kind: string; intensity: number }[] = [];
    bindVFXEvents({
      boats: [],
      emit: (kind, _x, _y, _z, intensity) => seen.push({ kind, intensity }),
      resetBoatHistory: () => {},
    }, bus);
    const at = { x: 4, y: 0, z: -9 };
    bus.emit('splash', -1, 6, at);
    bus.emit('splash', -1, 20, at);
    bus.emit('splash', -1, 35, at);
    expect(seen.map((s) => s.kind)).toEqual(['crown', 'geyser', 'geyser']);
    expect(seen[1]!.intensity).toBeCloseTo(geyserIntensity(20), 6);
    expect(geyserIntensity(20)).toBeCloseTo(0.733, 2);
    expect(geyserIntensity(35)).toBeCloseTo(1.733, 2);
    expect(geyserIntensity(500)).toBe(2);
  });

  const listen = () => {
    const bus = new EventBus();
    const seen: string[] = [];
    bindVFXEvents({ boats: [], emit: (kind) => seen.push(kind), resetBoatHistory: () => {} }, bus);
    return { bus, seen };
  };

  it("a catastrophe impact throws one geyser: its 'splash' echo at the same point adds nothing", () => {
    const { bus, seen } = listen();
    const at = { x: 120, y: 2, z: -300 };
    bus.emit('catastrophe', -1, 0, at); // armed: no water yet
    bus.emit('catastrophe', -1, 1, at);
    bus.emit('splash', -1, 20, at); // the scripted echo, exactly as physics emits it
    expect(seen).toEqual(['geyser', 'mist']);
    // Only one echo is swallowed, and only at that point.
    bus.emit('splash', -1, 20, at);
    bus.emit('catastrophe', -1, 1, at);
    bus.emit('splash', -1, 20, { x: 121, y: 2, z: -300 });
    expect(seen.slice(2)).toEqual(['geyser', 'geyser', 'mist', 'geyser']);
  });

  it('a splash tagged value2 = 1 is an echo too', () => {
    const { bus, seen } = listen();
    bus.emit('splash', -1, 20, { x: 1, y: 0, z: 1 }, 1);
    expect(seen).toEqual([]);
  });
});
