/**
 * The hanging barge groans until the Lap-2 trigger (spec 6, Solaris sector 3): real course layouts and the real
 * simulation's catastrophe state drive the scheduler that AudioFrameBuilder owns.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { AudioFrameBuilder, BARGE_CREAK_GAIN, BARGE_CREAK_RANGE } from '../src/app/AudioFrameBuilder';
import type { World } from '../src/app/World';
import type { AudioSystem } from '../src/audio/AudioEngine';
import type { ISimulation } from '../src/core/contracts';
import { activeRms } from '../src/audio/SfxBank';
import { SFX_META } from '../src/audio/sfx/meta';
import { SFX_RECIPES } from '../src/audio/sfx/catalog';
import type { SfxId } from '../src/audio/sfx/types';
import type { PlayableTrackId } from '../src/core/types';
import { createRig } from '../src/physics/testing';
import { getTrackLayout } from '../src/tracks/layouts';
import { createRampPose } from '../src/tracks/ramps';

const DT = 1 / 60;
const AMBIENCE = { tunnel: 0, waterfall: 0 };

interface Heard { id: SfxId; x: number; y: number; z: number; gain: number; at: number }

/** A race on a real course: the audio frame builder with the camera as listener, as the app runs it. */
function race(track: PlayableTrackId) {
  const layout = getTrackLayout(track);
  const rig = createRig({ layout, boats: ['valkyrie'] });
  const course = { layout, spline: rig.spline };
  const builder = new AudioFrameBuilder();
  const camera = new THREE.PerspectiveCamera();
  const heard: Heard[] = [];
  let clock = 0;
  const sink = {
    playSfxAt: (id: SfxId, x: number, y: number, z: number, gain = 1): boolean => {
      heard.push({ id, x, y, z, gain, at: clock });
      return true;
    },
  };
  /** `seconds` of rendered frames with the camera held at (x, y, z); paused frames pass dt = 0. */
  const listen = (seconds: number, x: number, y: number, z: number, paused = false): void => {
    camera.position.set(x, y, z);
    camera.updateMatrixWorld();
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      builder.build(DT, camera, rig.boats, true, AMBIENCE, 0);
      builder.creakSetPieces(paused ? 0 : DT, course, rig.sim.world.catastrophes, sink);
      clock += DT;
    }
  };
  return { layout, rig, course, heard, listen };
}

/** Where the barge hangs: 30 m (the spec's plunge) above the pose it lodges in. */
function bargePose(r: ReturnType<typeof race>): { x: number; y: number; z: number } {
  const def = r.layout.ramps.find((q) => q.kind === 'barge')!;
  return createRampPose(def, r.rig.spline);
}

describe('the hanging barge groans on Lap 1', () => {
  it('creaks from the hanging barge, soon after coming within earshot and then at uneven intervals', () => {
    const r = race('solaris');
    const p = bargePose(r);
    r.listen(30, p.x + 60, 4, p.z + 40);
    expect(r.heard.length).toBeGreaterThanOrEqual(5);
    expect(r.heard[0]!.at).toBeLessThan(1);
    const gaps = r.heard.slice(1).map((h, i) => h.at - r.heard[i]!.at);
    for (const g of gaps) { expect(g).toBeGreaterThan(3); expect(g).toBeLessThan(6); }
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(0.3);
    for (const h of r.heard) {
      expect(h.id).toBe('barge_creak');
      expect(h.gain).toBe(BARGE_CREAK_GAIN);
      expect(Math.hypot(h.x - p.x, h.z - p.z)).toBeLessThan(1);
      expect(h.y - p.y).toBeGreaterThan(30); // up in the air with the barge, not at the splashdown on the water
      expect(h.y - p.y).toBeLessThan(45);
    }
  });

  it('is silent out of earshot and while paused', () => {
    const r = race('solaris');
    const p = bargePose(r);
    r.listen(20, p.x + BARGE_CREAK_RANGE + 30, 4, p.z);
    expect(r.heard.length).toBe(0);
    r.listen(20, p.x + 50, 4, p.z, true);
    expect(r.heard.length).toBe(0);
    r.listen(1, p.x + 50, 4, p.z);
    expect(r.heard.length).toBe(1);
  });

  it('the racing line passes within earshot on Lap 1', () => {
    const r = race('solaris');
    const p = bargePose(r);
    const near = r.layout.branches[0]!.points.filter((q) => Math.hypot(q.x - p.x, q.y - p.y - 35, q.z - p.z) < BARGE_CREAK_RANGE);
    expect(near.length).toBeGreaterThan(2);
  });

  it('stops for good from the Lap-2 trigger on, through the fall and the aftermath', () => {
    const r = race('solaris');
    const p = bargePose(r);
    const cat = r.layout.catastrophes.find((c) => c.kind === 'barge')!;
    r.listen(2, p.x + 50, 4, p.z);
    const before = r.heard.length;
    expect(before).toBeGreaterThan(0);
    r.rig.sim.setLeaderProgress(cat.triggerLap - 1, cat.triggerS + 10); // passing underneath on Lap 1: still hanging
    expect(r.rig.sim.world.catastrophes[0]!.phase).toBe(0);
    r.rig.sim.setLeaderProgress(cat.triggerLap, cat.triggerS + 1);
    expect(r.rig.sim.world.catastrophes[0]!.phase).toBe(1);
    r.listen(15, p.x + 50, 4, p.z);
    r.rig.run(Math.ceil((cat.impactDelay + 0.5) * 120));
    expect(r.rig.sim.world.catastrophes[0]!.phase).toBe(2);
    r.listen(15, p.x + 50, 4, p.z);
    expect(r.heard.length).toBe(before);
  });

  it('a course without a hanging barge never creaks (Ironvale: the rail bridge)', () => {
    const r = race('ironvale');
    const cat = r.layout.catastrophes[0]!;
    r.listen(20, cat.x, cat.y + 5, cat.z);
    expect(r.heard.length).toBe(0);
  });

  it('takes the app\'s own objects as they are: the loaded World, the session\'s world state and the AudioSystem', () => {
    // Compile-time check (npm run typecheck) of the one call the race frame makes.
    const wire = (b: AudioFrameBuilder, dt: number, world: World, session: ISimulation, audio: AudioSystem): void =>
      b.creakSetPieces(dt, world, session.world.catastrophes, audio);
    expect(wire).toBeTypeOf('function');
  });

  it('sits under the Lap-2 trigger groan in the mix, at every distance', { timeout: 60000 }, () => {
    const level = (id: SfxId): number => {
      const s = SFX_RECIPES[id].render(48000);
      return activeRms(s.channels, s.sampleRate) * SFX_META[id].gain;
    };
    const creak = level('barge_creak') * BARGE_CREAK_GAIN;
    const trigger = level('bridge_shriek') * 0.55; // what the event router plays for the barge at the trigger
    expect(creak).toBeLessThan(trigger);
    expect(creak).toBeGreaterThan(trigger * 0.5); // modest, but there to be heard
    expect(SFX_META.barge_creak.ref).toBeLessThan(SFX_META.bridge_shriek.ref); // and it falls off sooner
  });
});
