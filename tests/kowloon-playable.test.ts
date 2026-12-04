/**
 * KOWLOON DELUGE is playable end to end, and its crests, drops and ramps hold up on the real physics (Phase C of the course's job;
 * the shared files tests/tracks-playable.test.ts and tests/tracks-gameplay.test.ts already run every course through the
 * generic checks, this file pins what only Kowloon has).
 *
 *  1. MODES. Arcade (3 laps), slalom and gauntlet (1 lap) with the player's boat on the same AI as the rivals. Arcade finishes inside
 *     the checkpoint clock and the lap-3 monorail collapse really goes off; the one-lap modes never arm it. The AI does not take
 *     gold alone in either solo mode (the medals are a bar above its lap), and the pars are ordered.
 *  2. THE RIDE'S PHYSICS. One boat, a scripted pilot that holds a lane, Overdrive on from 110 kt: the 28 m Metro Torrent drop, the
 *     escalator and knot crests, the container lid, the freighter leap and the fallen monorail (collapse armed) are driven at 60,
 *     110 and 150 kt on two wave phases by a valkyrie and a spectre. Nothing resets, nothing stalls, no flight lands nose first
 *     and no flight lasts over 4.5 s.
 *  3. THE FREIGHTER LEAP IS A REAL FLIGHT. From the ramp's centre line every speed flies at least 2 s, lands clean, and passes through
 *     the three aerial rings and the gold pod that hang over the leap (a ring counts when the hull crosses its disc inside its
 *     radius, the way game/RingTracker does). No obstacle stands in the approach of any ramp (the first version of the freighter
 *     deck had a barge across it: every boat that took the ramp hit the barge at 150 kt and lost half its speed).
 *
 * Nothing here pins a time to the second: every bound is an invariant with room around the measured value.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import {
  FIXED_DT, KT, createBoatInput, createTrackSample, type BoatId, type BoatInput, type BoatState, type EventMode,
} from '../src/core/types';
import { createRaceSession } from '../src/game/RaceSession';
import { defaultRaceConfig } from '../src/game/config';
import { createRig } from '../src/physics/testing';
import { PICKUP_GRAB_LATERAL, PICKUP_GRAB_VERTICAL } from '../src/physics/tuning';
import { createKowloonLayout } from '../src/tracks/layouts/kowloon';
import { CATASTROPHE, KOWLOON_RIDES } from '../src/tracks/layouts/kowloon/landmarks';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { WaterField } from '../src/water/AnalyticalWaves';

// ───────────────────────────── 1. the modes ─────────────────────────────

interface Run { phase: string; lap: number; finish: number; minClock: number; catastrophePhase: number; finite: boolean }

function playMode(mode: EventMode, boat: BoatId, seed: number): Run {
  const layout = createKowloonLayout();
  const spline = new TrackSpline(layout.branches);
  const water = new WaterField(spline, TRACK_BY_ID.kowloon.waves);
  const cfg = defaultRaceConfig('kowloon', mode, boat, 0);
  cfg.seed = seed;
  const session = createRaceSession(cfg, { layout, spline, water, bus: new EventBus() });
  const driver = createAIDirector({ sim: session.sim, layout, spline });
  driver.addRacer(session.player, 'apexCarver', cfg.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: cfg.laps, time: 0 };
  let minClock = 999;
  let catastrophePhase = 0;
  let finite = true;
  for (let tick = 0; tick < Math.round(420 / FIXED_DT) && session.phase !== 'finished' && session.phase !== 'failed'; tick++) {
    for (const c of session.sim.world.catastrophes) catastrophePhase = Math.max(catastrophePhase, c.phase);
    info.racing = session.phase === 'racing';
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    if (session.phase === 'racing' && session.hud.checkpointTime < minClock) minClock = session.hud.checkpointTime;
    if (tick % 60 === 0 && !Number.isFinite(session.player.position.x + session.player.position.y + session.player.position.z)) finite = false;
  }
  driver.dispose();
  return { phase: session.phase, lap: session.hud.lap, finish: session.progress[0]!.finishTime, minClock, catastrophePhase, finite };
}

describe('kowloon: the three modes are playable end to end', () => {
  const par = createKowloonLayout().par;

  it('has ordered pars: gold under silver under bronze, the race par a little over three minutes', () => {
    for (const trio of [par.slalom, par.gauntlet]) {
      expect(trio[0]).toBeLessThan(trio[1]);
      expect(trio[1]).toBeLessThan(trio[2]);
    }
    expect(par.race).toBeGreaterThan(180);
    expect(par.race).toBeLessThan(240);
    expect(par.slalom[0]).toBeGreaterThan(60);
    expect(par.gauntlet[0]).toBeGreaterThan(par.slalom[0] - 1);
  });

  it('arcade: 12 boats, 3 laps, finishes inside the checkpoint clock and the lap-3 monorail collapse goes off', () => {
    const r = playMode('arcade', 'valkyrie', 101);
    expect(r.finite).toBe(true);
    expect(r.phase).toBe('finished');
    expect(r.lap).toBe(3);
    expect(r.minClock, 'closest the clock came to timing out').toBeGreaterThan(3);
    expect(r.catastrophePhase, 'monorail collapse reached its impact').toBeGreaterThan(0);
    // the AI drives the player's boat at the pace of the field, a fair way off gold
    expect(r.finish).toBeGreaterThan(par.race);
  }, 180_000);

  for (const mode of ['slalom', 'gauntlet'] as const) {
    it(`${mode}: a one-lap run finishes, never arms the lap-3 collapse, and the AI does not take gold`, () => {
      const r = playMode(mode, 'valkyrie', 101);
      expect(r.finite).toBe(true);
      expect(r.phase).toBe('finished');
      expect(r.catastrophePhase).toBe(0);
      expect(r.finish, `${mode} finish`).toBeGreaterThan(par[mode][0]);
    }, 120_000);
  }
});

// ───────────────────────────── 2. the ride's physics ─────────────────────────────

const UP = new THREE.Vector3(0, 1, 0);
const steerTo = (b: BoatState, yaw: number): number =>
  Math.max(-1, Math.min(1, Math.atan2(Math.sin(b.yaw - yaw), Math.cos(b.yaw - yaw)) * 2.5));

interface Window { id: string; s0: number; s1: number; u: number; collapse?: boolean }
const WINDOWS: readonly Window[] = [
  { id: 'Metro Torrent (the 28 m drop)', s0: 900, s1: 1360, u: 0 },
  { id: 'the slab into the torrent', s0: 900, s1: 1100, u: -4.5 },
  { id: 'the railcar hop', s0: 1400, s1: 1520, u: -6 },
  { id: 'escalator crest', s0: 1760, s1: 1990, u: 0 },
  { id: 'knot descent', s0: 2330, s1: 2500, u: 0 },
  { id: 'container lid', s0: 3310, s1: 3430, u: 2 },
  { id: 'freighter leap', s0: 3560, s1: 4020, u: 14 },
  { id: 'crane yard climb', s0: 4000, s1: 4200, u: 0 },
  { id: 'fallen monorail (lap 3)', s0: 4700, s1: 4900, u: 0, collapse: true },
];

interface Flown { resets: number; slowS: number; worstGrade: number; longestAirS: number; done: boolean; walls: number }

/** A scripted pilot that holds `lane` from `s0` to `s1`, flat out (Overdrive held when `boost`), starting at `kt` after `phase` s of waves. */
function fly(w: Window, boat: BoatId, kt: number, boost: boolean, phase: number): Flown {
  const layout = createKowloonLayout();
  const rig = createRig({ layout, waves: TRACK_BY_ID.kowloon.waves, boats: [boat] });
  const b = rig.boats[0]!;
  if (w.collapse) {
    const c = rig.sim.world.catastrophes.find((x) => x.id === CATASTROPHE.id)!;
    c.phase = 2;
    c.triggeredAt = 0;
    c.impactAt = 0;
  }
  b.frozen = true;
  rig.run(Math.round(phase / FIXED_DT));
  b.frozen = false;
  b.cursor.branch = 0;
  b.cursor.s = w.s0;
  b.cursor.mainS = w.s0;
  rig.sim.resetBoat(b, kt);
  const q = rig.spline.sampleAt(0, w.s0, w.u, createTrackSample());
  b.position.set(q.cx + q.rx * w.u, q.y + 0.3, q.cz + q.rz * w.u);
  const yaw = Math.atan2(-q.tx, -q.tz);
  b.quaternion.setFromAxisAngle(UP, yaw);
  b.velocity.set(-Math.sin(yaw) * kt * KT, 0, -Math.cos(yaw) * kt * KT);
  const out: Flown = { resets: 0, slowS: 0, worstGrade: 0, longestAirS: 0, done: false, walls: 0 };
  rig.bus.on('reset', () => { out.resets++; });
  rig.bus.on('collide:wall', () => { out.walls++; });
  rig.bus.on('land', (e) => { out.worstGrade = Math.max(out.worstGrade, e.value); });
  let slow = 0;
  for (let tick = 0; tick < 120 * 40 && !out.done && out.resets === 0; tick++) {
    const a = rig.spline.sampleAt(0, b.sample.s + 18, w.u, createTrackSample());
    const lookYaw = Math.atan2(-(a.cx + a.rx * w.u - b.position.x), -(a.cz + a.rz * w.u - b.position.z));
    const inp = rig.inputs[0]!;
    inp.throttle = 1;
    inp.boost = boost;
    inp.steer = steerTo(b, lookYaw);
    rig.run(1);
    out.longestAirS = Math.max(out.longestAirS, b.airTime);
    if (b.speed < 8 * KT) { slow += FIXED_DT; out.slowS = Math.max(out.slowS, slow); } else slow = 0;
    out.done = b.sample.mainS > w.s1;
  }
  return out;
}

describe('kowloon: crests, drops and ramps on the real physics (scripted pilot, Overdrive from 110 kt)', () => {
  for (const w of WINDOWS) {
    it(`${w.id}: valkyrie and spectre at 60, 110 and 150 kt never reset, stall or land nose first`, () => {
      const bad: string[] = [];
      for (const boat of ['valkyrie', 'spectre'] as const) {
        for (const [kt, boost] of [[60, false], [110, true], [150, true]] as const) {
          for (const phase of [0, 1.7]) {
            const f = fly(w, boat, kt, boost, phase);
            const tag = `${boat} ${kt} kt${boost ? ' OD' : ''} phase ${phase}`;
            if (!f.done) bad.push(`${tag}: never reached s ${w.s1}`);
            if (f.resets > 0) bad.push(`${tag}: reset`);
            if (f.slowS > 1.5) bad.push(`${tag}: ${f.slowS.toFixed(1)} s under 8 kt`);
            if (f.worstGrade >= 2) bad.push(`${tag}: landed nose first`);
            if (f.longestAirS > 4.5) bad.push(`${tag}: ${f.longestAirS.toFixed(1)} s in the air`);
          }
        }
      }
      expect(bad).toEqual([]);
    }, 240_000);
  }
});

// ───────────────────────────── 3. the freighter leap ─────────────────────────────

describe('kowloon: the freighter leap is a flight with things in it', () => {
  const layout = createKowloonLayout();
  const spline = new TrackSpline(layout.branches);

  it('has no obstacle across the approach or the face of any ramp (45 m before the ramp to its lip, 1.2 m for a hull)', () => {
    const bad: string[] = [];
    layout.ramps.forEach((r, i) => {
      if (r.branch !== 0) return;
      for (const o of layout.obstacles) {
        if (o.branch !== 0) continue;
        if (o.catastrophe && o.catastrophe !== r.catastrophe) continue;
        if (o.s < r.s - r.length / 2 - 45 || o.s > r.s + r.length / 2) continue;
        const gap = Math.abs(o.u - r.u) - o.radius - r.width / 2;
        if (gap < 1.2) bad.push(`${o.kind}@${o.s}/u${o.u} against ramp ${i} (${r.kind}@${r.s}/u${r.u}): gap ${gap.toFixed(1)} m`);
      }
    });
    expect(bad).toEqual([]);
  });

  it('flies at least 2 s, lands clean and passes the three aerial rings and the gold pod from the ramp centre at 60, 110 and 150 kt', () => {
    const ramp = layout.ramps.find((r) => r.kind === 'barge')!;
    const rings = layout.rings.filter((r) => r.h >= 6 && r.s > ramp.s && r.s < ramp.s + 180);
    const gold = layout.pickups.find((p) => p.kind === 'gold' && (p.h ?? 0) > 10)!;
    expect(rings.length).toBe(3);
    const bad: string[] = [];
    const centre = new THREE.Vector3();
    const prev = new THREE.Vector3();
    for (const [kt, boost] of [[60, false], [110, true], [150, true]] as const) {
      const rig = createRig({ layout, waves: TRACK_BY_ID.kowloon.waves, boats: ['valkyrie'] });
      const b = rig.boats[0]!;
      b.frozen = false;
      b.cursor.branch = 0;
      b.cursor.s = 3560;
      b.cursor.mainS = 3560;
      rig.sim.resetBoat(b, kt);
      const q = rig.spline.sampleAt(0, 3560, ramp.u, createTrackSample());
      b.position.set(q.cx + q.rx * ramp.u, q.y + 0.3, q.cz + q.rz * ramp.u);
      const yaw = Math.atan2(-q.tx, -q.tz);
      b.quaternion.setFromAxisAngle(UP, yaw);
      b.velocity.set(-Math.sin(yaw) * kt * KT, 0, -Math.cos(yaw) * kt * KT);
      const gate = rings.map((r) => {
        rig.spline.positionAt(0, r.s, r.u, r.h, centre);
        const t = rig.spline.sampleAt(0, r.s, r.u, createTrackSample());
        const l = Math.hypot(t.tx, t.ty, t.tz) || 1;
        return { r, c: centre.clone(), n: new THREE.Vector3(t.tx / l, t.ty / l, t.tz / l), passed: false };
      });
      const pod = rig.spline.positionAt(0, gold.s, gold.u, gold.h ?? 0.8, new THREE.Vector3());
      let podHit = false;
      let air = 0;
      let grade = 0;
      let resets = 0;
      rig.bus.on('land', (e) => { grade = Math.max(grade, e.value); });
      rig.bus.on('reset', () => { resets++; });
      for (let tick = 0; tick < 120 * 30 && b.sample.mainS < 4000; tick++) {
        prev.copy(b.position);
        const a = rig.spline.sampleAt(0, b.sample.s + 18, ramp.u, createTrackSample());
        const lookYaw = Math.atan2(-(a.cx + a.rx * ramp.u - b.position.x), -(a.cz + a.rz * ramp.u - b.position.z));
        const inp = rig.inputs[0]!;
        inp.throttle = 1;
        inp.boost = boost;
        inp.steer = steerTo(b, lookYaw);
        rig.run(1);
        air = Math.max(air, b.airTime);
        // the grab zone of physics/world/pickups: a cylinder, 3.8 m across the water and 4.5 m up or down
        if (Math.hypot(b.position.x - pod.x, b.position.z - pod.z) < PICKUP_GRAB_LATERAL && Math.abs(b.position.y - pod.y) < PICKUP_GRAB_VERTICAL) podHit = true;
        for (const g of gate) {
          const d0 = prev.clone().sub(g.c).dot(g.n);
          const d1 = b.position.clone().sub(g.c).dot(g.n);
          if (d0 < 0 && d1 >= 0) {
            const k = d0 / (d0 - d1);
            const hit = prev.clone().lerp(b.position, k);
            if (hit.distanceTo(g.c) <= g.r.radius) g.passed = true;
          }
        }
      }
      const tag = `${kt} kt${boost ? ' OD' : ''}`;
      if (air < 2) bad.push(`${tag}: only ${air.toFixed(1)} s in the air`);
      if (grade > 0) bad.push(`${tag}: landing grade ${grade}`);
      if (resets > 0) bad.push(`${tag}: reset`);
      for (const g of gate) if (!g.passed) bad.push(`${tag}: missed the ring at s ${g.r.s} (h ${g.r.h}, u ${g.r.u})`);
      if (!podHit) bad.push(`${tag}: missed the gold pod at s ${gold.s} (h ${gold.h}, u ${gold.u})`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('names the leap and the torrent among its rides, so the scenery has the places to dress', () => {
    const ids = KOWLOON_RIDES.map((r) => r.id);
    expect(ids).toContain('metroTorrent');
    expect(ids).toContain('leapBasin');
    expect(spline.mainLength).toBeGreaterThan(5000);
  });
});
