/**
 * SOLARIS COVE landmark checks (spec section 6, track 1). The generic acceptance suite
 * (tests/tracks-layout.test.ts) covers structure; these pin the spec's numbers and the hand-authored
 * geometry: sector elevations, the +45 m reconciliation, the Grotto, the Inner Temple Run, the Barge Drop,
 * ballistic flights over the crest and the barge ramp, landmarks and structures.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import {
  SOLARIS_LANDMARKS, SOLARIS_LAP_M, SOLARIS_SECTORS, SOLARIS_STRUCTURES, buildMainPath, createSolarisLayout,
} from '../src/tracks/layouts/solaris';
import { createRig } from '../src/physics/testing';
import { createRampPose } from '../src/tracks/ramps';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { findChannelOverlaps } from '../src/water/WaterMeshBuilder';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTrackCursor, createTrackSample, KT, type TrackLayout } from '../src/core/types';
import { wrapDelta } from '../src/core/math';

const layout: TrackLayout = createSolarisLayout();
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;
const q = createTrackSample();

const yAt = (s: number, branch = 0, u = 0): number => spline.sampleAt(branch, s, u, q).cy;
const stats = (from: number, to: number, f: (s: number) => number): { min: number; max: number; argMax: number } => {
  let min = Infinity;
  let max = -Infinity;
  let argMax = from;
  for (let s = from; s <= to; s += 2) {
    const v = f(s);
    if (v < min) min = v;
    if (v > max) { max = v; argMax = s; }
  }
  return { min, max, argMax };
};

/** Ballistic flight (gravity only) until the hull reaches the water under it. */
function fly(
  x: number, y: number, z: number, vx: number, vy: number, vz: number, branch: number, s: number,
): { t: number; sample: ReturnType<typeof createTrackSample>; x: number; y: number; z: number } {
  const cursor = createTrackCursor();
  cursor.branch = branch;
  cursor.s = s;
  cursor.mainS = spline.mainSAt(branch, s);
  const out = createTrackSample();
  let t = 0;
  const dt = 1 / 120;
  let airborne = false;
  while (t < 9) {
    t += dt;
    x += vx * dt; y += vy * dt; z += vz * dt; vy -= 9.81 * dt;
    spline.project(x, y, z, cursor, out);
    if (!airborne && y > out.y + 1) airborne = true;
    if (airborne && y <= out.y + 0.3) break;
  }
  return { t, sample: out, x, y, z };
}

/** Launch off a ramp lip at `kt` along its incline. */
function launch(rampIndex: number, kt: number): ReturnType<typeof fly> {
  const def = layout.ramps[rampIndex]!;
  const pose = createRampPose(def, spline);
  const v = kt * KT;
  const theta = Math.atan2(def.height, def.length);
  const lipX = pose.x + pose.fx * def.length * 0.5;
  const lipZ = pose.z + pose.fz * def.length * 0.5;
  const lipY = pose.y + def.height;
  return fly(lipX, lipY, lipZ, pose.fx * v * Math.cos(theta), v * Math.sin(theta), pose.fz * v * Math.cos(theta), def.branch, def.s);
}

describe('solaris: lap and sector map', () => {
  it('is a 4150 m closed lap that starts at the origin heading -Z and joins smoothly', () => {
    expect(layout.id).toBe('solaris');
    expect(SOLARIS_LAP_M).toBeCloseTo(L, -1);
    expect(Math.abs(L - 4150) / 4150).toBeLessThan(0.01);
    spline.sampleAt(0, 0, 0, q);
    expect(Math.hypot(q.cx, q.cz)).toBeLessThan(0.01);
    expect(q.tz).toBeLessThan(-0.999);
    // The seam: the last and first nodes are consecutive samples of a smooth straight.
    const a = spline.sampleAt(0, L - 6, 0, createTrackSample());
    const b = spline.sampleAt(0, 6, 0, createTrackSample());
    expect(Math.hypot(a.cx - b.cx, a.cz - b.cz)).toBeLessThan(12.5);
    expect(a.tx * b.tx + a.tz * b.tz).toBeGreaterThan(0.9999);
    expect(a.halfWidth).toBeCloseTo(b.halfWidth, 0);
  });

  it('closes the plan exactly (position and heading) and is deterministic data', () => {
    const { stations } = buildMainPath();
    const a = stations[0]!;
    const z = stations[stations.length - 1]!;
    expect(Math.hypot(z.x - a.x, z.z - a.z)).toBeLessThan(0.01);
    expect(Math.abs(z.heading - a.heading - 2 * Math.PI)).toBeLessThan(1e-4);
    expect(JSON.stringify(createSolarisLayout())).toBe(JSON.stringify(layout));
    const bad: string[] = [];
    const walk = (v: unknown, path: string): void => {
      if (typeof v === 'number' && !Number.isFinite(v)) bad.push(path);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    walk(layout, 'layout');
    expect(bad).toEqual([]);
  });

  it('has a 95 m start runway, a narrowing harbor mouth and cliffs/villas on the port side only', () => {
    expect(spline.sampleAt(0, 40, 0, q).halfWidth).toBeCloseTo(47.5, 1);
    expect(spline.sampleAt(0, 280, 0, q).halfWidth).toBeGreaterThanOrEqual(46);
    expect(spline.sampleAt(0, 420, 0, q).halfWidth).toBeLessThanOrEqual(35); // 68 m harbor mouth, twin pillars at u +-30
    expect(layout.startS).toBeGreaterThanOrEqual(70);
    expect(layout.startS).toBeLessThanOrEqual(110);
    const villas = SOLARIS_LANDMARKS.villaCliffs!;
    expect(villas.u!).toBeLessThan(-spline.sampleAt(0, villas.s, 0, q).halfWidth); // port (left) side, outside the channel
    expect(SOLARIS_LANDMARKS.marinaDocks!.u!).toBeGreaterThan(0);
  });

  it('keeps the sectors and their elevations: 0, +8 hump in the colonnade, 0 lagoon, +18 at 3150', () => {
    for (const s of [0, 200, 420]) expect(Math.abs(yAt(s))).toBeLessThan(0.25);
    const hump = stats(420, 1280, yAt);
    expect(hump.max).toBeGreaterThan(7.6);
    expect(hump.max).toBeLessThan(8.4);
    expect(hump.argMax).toBeGreaterThan(740);
    expect(hump.argMax).toBeLessThan(1060);
    expect(yAt(560)).toBeGreaterThan(1);
    expect(yAt(560)).toBeLessThan(5);
    expect(Math.abs(yAt(1280))).toBeLessThan(0.4);
    const lagoon = stats(1290, 2690, yAt);
    expect(Math.max(Math.abs(lagoon.min), Math.abs(lagoon.max))).toBeLessThan(0.3);
    expect(Math.abs(yAt(2700))).toBeLessThan(0.3);
    expect(yAt(3150)).toBeGreaterThan(17.5);
    expect(yAt(3150)).toBeLessThan(18.5);
  });

  it('reconciles +18 -> +45: monotone climb, 45 m crest at 3507-3563, then 45 -> 0 by the pool', () => {
    let last = -1;
    for (let s = 2700; s <= 3563; s += 2) {
      const y = yAt(s);
      expect(y).toBeGreaterThanOrEqual(last - 0.02);
      last = y;
    }
    const crest = stats(3300, 3600, yAt);
    expect(crest.max).toBeGreaterThan(44.7);
    expect(crest.max).toBeLessThan(45.3);
    expect(yAt(3507)).toBeGreaterThan(44.5);
    expect(yAt(3563)).toBeGreaterThan(44.5);
    expect(yAt(3300)).toBeGreaterThan(24);
    expect(yAt(3300)).toBeLessThan(32);
    expect(Math.abs(yAt(3810))).toBeLessThan(0.6);
    for (const s of [3820, 3900, 4000, 4100, 4150]) expect(Math.abs(yAt(s))).toBeLessThan(0.3);
  });

  it('cuts five 9 m steps into the plunge with a bounded steep gradient and slope 1 on the drops', () => {
    let last = Infinity;
    let maxGrad = 0;
    let steepRun = 0;
    const nodes = spline.samples(0);
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1]!;
      const b = nodes[i]!;
      if (a.s < 3560 || b.s > 3806) continue;
      const g = (a.y - b.y) / Math.hypot(b.x - a.x, b.z - a.z);
      expect(b.y).toBeLessThanOrEqual(last + 0.3); // never climbs back up inside the plunge (spline ripple only)
      last = b.y;
      maxGrad = Math.max(maxGrad, g);
      if (g > 0.4) steepRun++;
      if (g > 0.4) expect(b.slope).toBeGreaterThan(0.85);
    }
    expect(maxGrad).toBeGreaterThan(0.55);
    expect(maxGrad).toBeLessThan(1.1);
    expect(steepRun).toBeGreaterThan(12);
    // Slope override only on the plunge; elsewhere it stays the derived (here ~0) value.
    for (const s of [100, 800, 1600, 2400, 2900, 3300, 3550, 3900, 4100]) {
      expect(spline.sampleAt(0, s, 0, q).slope).toBeLessThan(0.1);
    }
    // 45 m of drop over ~240 m: terraces at 36, 27, 18, 9
    for (const [s, lo, hi] of [[3575, 44.5, 45.5], [3622, 35.5, 37.5], [3668, 26, 28], [3725, 17, 19], [3770, 8, 10]] as const) {
      expect(yAt(s)).toBeGreaterThan(lo);
      expect(yAt(s)).toBeLessThan(hi);
    }
  });

  it('uses 4 m shallows in the colonnade, 1.7x swells in the outer bay, a current only in the aqueduct', () => {
    for (const s of [500, 800, 1100]) expect(spline.sampleAt(0, s, 0, q).depth).toBeLessThan(5);
    expect(spline.sampleAt(0, 1800, 0, q).depth).toBeGreaterThan(20);
    const wv = stats(1500, 2000, (s) => spline.sampleAt(0, s, 0, q).waves);
    expect(wv.max).toBeGreaterThan(1.65);
    expect(wv.max).toBeLessThanOrEqual(1.75);
    expect(spline.sampleAt(0, 200, 0, q).waves).toBeLessThan(0.8);
    for (const s of [100, 800, 1800, 2400]) expect(Math.hypot(spline.sampleAt(0, s, 0, q).flowX, q.flowZ)).toBeLessThan(0.01);
    expect(Math.hypot(spline.sampleAt(0, 2900, 0, q).flowX, q.flowZ)).toBeGreaterThan(3);
    expect(Math.hypot(spline.sampleAt(0, 3350, 0, q).flowX, q.flowZ)).toBeGreaterThan(2);
    // wall kinds: soft buoys in the shallows, open only in the lagoon, hard stone in the aqueduct
    expect(spline.sampleAt(0, 700, 0, q).wall).toBe('soft');
    expect(spline.sampleAt(0, 1800, 0, q).wall).toBe('open');
    expect(spline.sampleAt(0, 3000, 0, q).wall).toBe('hard');
    expect(spline.sampleAt(0, 3300, 0, q).wall).toBe('hard');
    layout.branches[0]!.points.forEach((p) => expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(35));
    // the lagoon and harbor basin are flat water
    for (const s of [1500, 1800, 2100, 2400]) expect(Math.abs(spline.sampleAt(0, s, 0, q).bankTan)).toBeLessThan(0.01);
  });
});

describe('solaris: checkpoints, clock, par', () => {
  it('has the spec checkpoints and a fair clock (finish bonus applied at the end of each lap)', () => {
    const cps = layout.checkpoints;
    const cp1 = cps.find((c) => c.s === 1250)!;
    const cp2 = cps.find((c) => c.s === 3100)!;
    expect(cp1).toMatchObject({ bonus: 15, name: 'Solar Arch' });
    expect(cp2).toMatchObject({ bonus: 16, name: 'Aqueduct Gate' });
    expect(cps[0]!.s).toBe(0);
    expect(layout.initialCountdown).toBeGreaterThanOrEqual(26);
    // Spec: "e.g. 28.0s". 34 s because the first gate is 1250 m from a standing start and the pack is dense (headless AI races
    // reach it with 6.8-11 s to spare at 34 s but only 2-5 s at 28 s).
    expect(layout.initialCountdown).toBeLessThanOrEqual(36);
    // Drive 3 laps at 80 % of the slowest base speed (132 kt), visiting checkpoints in lap order
    // (the finish line s = 0 is the LAST gate of each lap).
    const v = 0.8 * 132 * KT;
    const gates = [...cps].map((c) => ({ ...c, pos: c.s === 0 ? L : c.s })).sort((a, b) => a.pos - b.pos);
    let clock = layout.initialCountdown;
    let at = layout.startS;
    let minSlack = Infinity;
    for (let lap = 0; lap < 3; lap++) {
      for (const g of gates) {
        const target = lap * L + g.pos;
        if (target <= at) continue;
        clock -= (target - at) / v;
        minSlack = Math.min(minSlack, clock);
        expect(clock, `${g.name} lap ${lap + 1}`).toBeGreaterThan(0);
        clock += g.bonus;
        at = target;
      }
    }
    expect(minSlack).toBeGreaterThan(1.5);
    expect(minSlack).toBeLessThan(18);
    // no gap between gates larger than the clock could ever cover for an 80 % driver with the best bonus
    let prev = gates[gates.length - 1]!.pos - L;
    for (const g of gates) {
      expect((g.pos - prev) / v).toBeLessThan(layout.initialCountdown + 12);
      prev = g.pos;
    }
  });

  it('has medal pars: 2:35 race, one-lap slalom and gauntlet', () => {
    expect(layout.par.race).toBe(155);
    expect(layout.par.slalom).toEqual([58, 64, 72]);
    expect(layout.par.gauntlet).toEqual([60, 67, 76]);
    // a clean 3-lap race at ~160 kt average beats par; the slalom lap at ~150 kt average earns silver
    expect(L * 3 / (160 * KT)).toBeLessThan(layout.par.race + 1);
  });
});

describe('solaris: Inner Temple Run (branch 1)', () => {
  const b = layout.branches[1]!;
  const info = spline.branchInfo(1);
  it('is a narrower, shorter, water-level alt line on the inside of the Colonnade bend', () => {
    expect(b.name).toBe('Inner Temple Run');
    expect(b.kind).toBe('alt');
    expect(b.requiresBoost ?? false).toBe(false);
    const span = info.exitMainS - info.entryMainS;
    expect(info.length).toBeLessThan(span - 30);
    expect(span).toBeLessThan(700);
    expect(info.entryMainS).toBeGreaterThan(400);
    expect(info.exitMainS).toBeLessThan(1000);
    // narrower than the main channel everywhere beyond the first few metres, and at its level
    for (let s = 60; s < info.length - 40; s += 25) {
      const a = spline.sampleAt(1, s, 0, createTrackSample());
      const m = spline.project(a.cx, a.y, a.cz, null, createTrackSample());
      expect(a.halfWidth).toBeLessThan(m.branch === 0 ? m.halfWidth * 0.6 : 20);
      const mainAtSameS = spline.sampleAt(0, a.mainS, 0, createTrackSample());
      expect(Math.abs(a.cy - mainAtSameS.cy)).toBeLessThan(1.6);
    }
    // it leans left of the main line (u < 0) by its middle
    const mid = spline.sampleAt(1, info.length * 0.5, 0, createTrackSample());
    const mm = spline.project(mid.cx, mid.cy, mid.cz, null, createTrackSample());
    expect(mm.u === 0 || mm.branch !== 0 || mm.u < 0).toBe(true);
  });

  it('guards a Crimson core (+9) behind a destructible wooden scaffold bridge', () => {
    const scaffold = layout.destructibles.find((d) => d.branch === 1 && d.kind === 'scaffold')!;
    expect(scaffold).toBeDefined();
    expect(scaffold.s).toBeGreaterThan(60);
    expect(scaffold.s).toBeLessThan(info.length - 60);
    const crimson = layout.pickups.find((p) => p.branch === 1 && p.kind === 'crimson')!;
    expect(crimson).toBeDefined();
    expect(crimson.s - scaffold.s).toBeGreaterThan(20);
    expect(crimson.s - scaffold.s).toBeLessThan(80);
    expect(layout.obstacles.filter((o) => o.branch === 1).length).toBeGreaterThanOrEqual(3);
    expect(SOLARIS_LANDMARKS.innerTempleBridge!.branch).toBe(1);
  });
});

describe('solaris: Grotto Vault (branch 2)', () => {
  const b = layout.branches[2]!;
  const info = spline.branchInfo(2);
  it('is a boost-only shortcut with its mouth +7.5 m above the lagoon around main s 1460', () => {
    expect(b.name).toBe('Grotto Vault');
    expect(b.kind).toBe('shortcut');
    expect(b.requiresBoost).toBe(true);
    expect(info.entryMainS).toBeGreaterThan(1430);
    expect(info.entryMainS).toBeLessThan(1480);
    const mouth = spline.sampleAt(2, 12, 0, createTrackSample());
    expect(mouth.cy).toBeGreaterThan(7.3);
    expect(mouth.cy).toBeLessThan(7.7);
    const lagoon = spline.project(mouth.cx, 0, mouth.cz, null, createTrackSample());
    expect(lagoon.branch).toBe(0);
    expect(Math.abs(lagoon.y)).toBeLessThan(0.3);
    expect(lagoon.u).toBeLessThan(0); // inside LEFT wall
    expect(Math.abs(lagoon.u)).toBeGreaterThan(lagoon.halfWidth * 0.8);
    expect(mouth.cy - lagoon.y).toBeGreaterThan(7);
  });

  it('exits through a chute about 14 m above the main bay and lands back on the main line', () => {
    const end = spline.sampleAt(2, info.length, 0, createTrackSample());
    expect(end.cy).toBeGreaterThan(13.5);
    expect(end.cy).toBeLessThan(14.5);
    for (const kt of [140, 160, 190]) {
      const v = kt * KT;
      const r = fly(end.cx, end.cy + 0.5, end.cz, end.tx * v, Math.max(-4, end.ty * v), end.tz * v, 2, info.length);
      expect(r.sample.branch).toBe(0);
      expect(Math.abs(r.sample.u)).toBeLessThan(r.sample.halfWidth * 0.9);
      expect(Math.abs(wrapDelta(r.sample.mainS, info.exitMainS, L))).toBeLessThan(120);
      expect(r.t).toBeGreaterThan(1.5);
      expect(r.t).toBeLessThan(3.2);
    }
  });

  it('is straight, shorter, with 25 m waterfall curtain, cave tunnel, Apex Gold, reef ramp and 3+ s saving', () => {
    // straight: heading change along the cave line before the chute is tiny
    const a = spline.sampleAt(2, 40, 0, createTrackSample());
    const c = spline.sampleAt(2, 360, 0, createTrackSample());
    expect((a.tx * c.tx + a.tz * c.tz) / (Math.hypot(a.tx, a.tz) * Math.hypot(c.tx, c.tz))).toBeGreaterThan(0.9999);
    const curtain = layout.curtains.find((k) => k.branch === 2)!;
    expect(curtain.height).toBe(25);
    expect(curtain.s).toBeLessThan(30);
    const tun = layout.tunnels.find((t) => t.branch === 2)!;
    expect(tun.kind).toBe('cave');
    expect(tun.s0).toBeLessThan(30);
    expect(tun.s1).toBeGreaterThan(info.length - 120);
    expect(layout.pickups.some((p) => p.branch === 2 && p.kind === 'gold')).toBe(true);
    const reef = layout.ramps.find((r) => r.kind === 'reef')!;
    expect(reef.branch).toBe(0);
    expect(reef.yawDeg!).toBeLessThan(0); // slanted toward the left (cave) wall
    expect(reef.u).toBeLessThan(-30); // on the left edge of the channel, under the inside-left cliff
    expect(Math.abs(reef.s - info.entryMainS)).toBeLessThan(80);
    expect(reef.height).toBeLessThan(3.2); // a low lip: the speed gate (see below), not a ramp that always reaches the cave
    // Speed gate (harness = ballistic flight off the lip, 5 kt steps): the landing branch flips from 0 (main bay, the
    // boat overshoots/undershoots the +7.5 m mouth) to 2 (inside the cave, near its centre line) between about 135 and
    // 150 kt and stays there up to 190 kt.
    const idx = layout.ramps.indexOf(reef);
    let flip = -1;
    for (let kt = 90; kt <= 195; kt += 5) {
      const f = launch(idx, kt);
      const inside = f.sample.branch === 2 && Math.abs(f.sample.u) < f.sample.halfWidth * 0.8;
      if (inside && flip < 0) flip = kt;
      if (flip >= 0) expect(inside, `${kt} kt after the gate at ${flip} kt`).toBe(true);
      if (flip < 0) expect(f.sample.branch, `${kt} kt is below the gate`).toBe(0);
    }
    expect(flip).toBeGreaterThanOrEqual(130);
    expect(flip).toBeLessThanOrEqual(150);
    // Distance saved by the cut (the spec's ~4.2 s adds the drift speed loss on the main arcs and the 1.2 s of
    // flight at each end): metres of main line replaced, converted at 150 kt. Measured end to end in the real
    // physics this is 1.6-2.0 s at equal speed and 3.4-6 s against the AI's main-line pace (see the doc).
    const metresSaved = info.exitMainS - info.entryMainS - info.length;
    expect(metresSaved).toBeGreaterThan(190);
    expect(metresSaved).toBeLessThan(330);
    expect(metresSaved / (150 * KT)).toBeGreaterThan(2.5);
    expect(metresSaved / (150 * KT)).toBeLessThan(4.6);
  });
});

describe('solaris: Barge Drop and Breakwater Leap (branch 3)', () => {
  const info = spline.branchInfo(3);
  const cat = layout.catastrophes[0]!;
  it('has exactly one lap-2 barge catastrophe with a 5.5 m radial wave at the harbor splashdown', () => {
    expect(layout.catastrophes).toHaveLength(1);
    expect(cat.id).toBe('barge-drop');
    expect(cat.kind).toBe('barge');
    expect(cat.triggerLap).toBe(2);
    expect(cat.impactDelay).toBeGreaterThan(2);
    expect(cat.impactDelay).toBeLessThan(3.2);
    const hit = spline.project(cat.x, cat.y + 0.2, cat.z, null, createTrackSample());
    expect(hit.branch).toBe(0);
    expect(hit.mainS).toBeGreaterThan(2250);
    expect(hit.mainS).toBeLessThan(2450);
    expect(Math.abs(hit.u)).toBeLessThan(hit.halfWidth * 0.6);
    expect(hit.u).toBeGreaterThan(0); // right-hand channel
    expect(Math.abs(cat.y - hit.y)).toBeLessThan(0.3);
    const big = cat.waves[0]!;
    expect(big.shape).toBe('ring');
    expect(big.amplitude).toBeCloseTo(5.5, 5);
    expect(big.speed).toBeGreaterThan(20);
    expect(big.halfSpan).toBeGreaterThan(200);
    expect(big.baseY).toBeCloseTo(hit.y, 0);
    expect(Math.hypot(big.x - cat.x, big.z - cat.z)).toBeLessThan(0.5);
    expect(cat.waves.length).toBeGreaterThanOrEqual(2);
    expect(cat.waves[1]!.amplitude).toBeLessThan(big.amplitude);
    // the pack (150 kt) is 20-100 m short of the splashdown when it lands
    const reach = cat.triggerS + 150 * KT * cat.impactDelay;
    expect(hit.mainS - reach).toBeGreaterThan(15);
    expect(hit.mainS - reach).toBeLessThan(110);
  });

  it('links the mega-ramp and wreckage to the catastrophe', () => {
    const bargeRamp = layout.ramps.find((r) => r.kind === 'barge')!;
    expect(bargeRamp.catastrophe).toBe(cat.id);
    expect(layout.ramps.filter((r) => r.catastrophe).length).toBe(1);
    expect(layout.obstacles.filter((o) => o.catastrophe === cat.id).length).toBeGreaterThanOrEqual(2);
    expect(layout.obstacles.some((o) => o.catastrophe && (o.kind === 'wreck' || o.kind === 'barge'))).toBe(true);
    expect(layout.obstacles.filter((o) => !o.catastrophe).length).toBeGreaterThanOrEqual(8);
    // Lap-1 set dressing: crane obstacles, archway pylons, dry-dock piers
    expect(layout.obstacles.some((o) => o.kind === 'crane')).toBe(true);
    expect(layout.obstacles.filter((o) => o.kind === 'pier').length).toBeGreaterThanOrEqual(2);
  });

  it('launches off the barge ramp over the breakwater onto the elevated canal lip at 140-190 kt', () => {
    const b = layout.branches[3]!;
    expect(b.name).toBe('Breakwater Leap');
    expect(b.kind).toBe('shortcut');
    const idx = layout.ramps.findIndex((r) => r.kind === 'barge');
    // the ramp's heading matches the first leg of the branch (within 6 degrees)
    const pose = createRampPose(layout.ramps[idx]!, spline);
    const a = spline.sampleAt(3, 20, 0, createTrackSample());
    const dot = pose.fx * a.tx + pose.fz * a.tz;
    expect(dot / Math.hypot(a.tx, a.tz)).toBeGreaterThan(Math.cos((6 * Math.PI) / 180));
    for (const kt of [140, 165, 190]) {
      const r = launch(idx, kt);
      expect(r.t).toBeGreaterThan(3);
      expect(r.sample.branch).toBe(3);
      expect(r.sample.s).toBeGreaterThan(215);
      expect(r.sample.s).toBeLessThan(info.length - 30);
      expect(Math.abs(r.sample.u)).toBeLessThan(r.sample.halfWidth * 0.8);
      expect(r.sample.y).toBeGreaterThan(12);
    }
    // canal lip at +15, merging into the aqueduct sluice level
    expect(yAt(300, 3)).toBeGreaterThan(14.2);
    expect(yAt(120, 3)).toBeLessThan(10); // phantom-water guard: the ghost stays under the flight path
    expect(yAt(300, 3)).toBeLessThan(16.5);
    const end = spline.sampleAt(3, info.length, 0, createTrackSample());
    // the flume end hangs 4.5-8 m above the sluice (a real stacked sheet, see tests/tracks-water) over its channel
    const sluiceThere = spline.project(end.cx, end.cy - 6, end.cz, null, createTrackSample());
    expect(sluiceThere.branch).toBe(0);
    expect(end.cy - sluiceThere.y).toBeGreaterThan(4.5);
    expect(end.cy - sluiceThere.y).toBeLessThan(8);
    expect(Math.abs(sluiceThere.u)).toBeLessThan(sluiceThere.halfWidth);
    expect(layout.pickups.some((p) => p.branch === 3 && p.kind === 'gold')).toBe(true);
    const saved = (info.exitMainS - info.entryMainS - info.length) / (150 * KT);
    expect(saved).toBeGreaterThan(2.2);
    expect(saved).toBeLessThan(4.5);
    // jets on the flume replace the skipped sluice stage
    expect(layout.boosters.some((bo) => bo.branch === 3 && bo.kind === 'jet')).toBe(true);
  });
});

describe('solaris: aqueduct, crest launch and plunge flight', () => {
  it('has jet boosters on both aqueduct stages', () => {
    const jets = layout.boosters.filter((bo) => bo.branch === 0 && bo.kind === 'jet');
    expect(jets.length).toBe(2);
    expect(jets.some((j) => j.s0 >= 2700 && j.s1 <= 3150 && j.maxKt >= 140)).toBe(true);
    expect(jets.some((j) => j.s0 >= 3150 && j.s1 <= 3563 && j.maxKt >= 140)).toBe(true);
    // jets never push past what the R 172-175 arcs they run through can corner (~140 kt at 20 m/s^2)
    for (const j of jets) expect(j.maxKt).toBeLessThanOrEqual(155);
  });

  it('gives ~4 s of air over the 45 m drop at 150-210 kt and lands in the pool/cove, inside the channel', () => {
    const idx = layout.ramps.findIndex((r) => r.kind === 'stone');
    const def = layout.ramps[idx]!;
    expect(def.s + def.length / 2).toBeGreaterThan(3550);
    expect(def.s + def.length / 2).toBeLessThan(3575);
    for (const kt of [150, 180, 210]) {
      const r = launch(idx, kt);
      expect(r.t, `${kt} kt`).toBeGreaterThan(3.6);
      expect(r.t, `${kt} kt`).toBeLessThan(5.4);
      expect(r.sample.branch).toBe(0);
      expect(r.sample.mainS).toBeGreaterThan(3802);
      expect(r.sample.mainS).toBeLessThan(L - 20);
      expect(Math.abs(r.sample.u)).toBeLessThan(r.sample.halfWidth * 0.95);
      expect(Math.abs(r.sample.y)).toBeLessThan(0.5);
    }
    const spec = launch(idx, 165);
    expect(spec.t).toBeGreaterThan(3.9);
    expect(spec.t).toBeLessThan(4.7);
  });

  it('threads the aerial rings and the Apex Gold through the plunge flight (165 kt path)', () => {
    const idx = layout.ramps.findIndex((r) => r.kind === 'stone');
    const def = layout.ramps[idx]!;
    const pose = createRampPose(def, spline);
    const v = 165 * KT;
    const theta = Math.atan2(def.height, def.length);
    const lipX = pose.x + pose.fx * def.length * 0.5;
    const lipZ = pose.z + pose.fz * def.length * 0.5;
    const lipY = pose.y + def.height;
    const flightAt = (t: number): THREE.Vector3 =>
      new THREE.Vector3(
        lipX + pose.fx * v * Math.cos(theta) * t, lipY + v * Math.sin(theta) * t - 4.905 * t * t,
        lipZ + pose.fz * v * Math.cos(theta) * t,
      );
    const targets = [
      ...layout.rings.filter((r) => r.s > 3560 && r.s < 3860 && r.h > 10),
      ...layout.pickups.filter((p) => p.s > 3560 && p.s < 3760 && (p.h ?? 0) > 8),
    ];
    expect(targets.length).toBeGreaterThanOrEqual(4);
    for (const tg of targets) {
      const p = spline.positionAt(tg.branch, tg.s, tg.u, tg.h ?? 0, new THREE.Vector3());
      let best = Infinity;
      for (let t = 0; t < 5; t += 0.02) best = Math.min(best, flightAt(t).distanceTo(p));
      const radius = 'radius' in tg ? (tg as { radius: number }).radius : 4.5;
      expect(best, `target at s=${tg.s}`).toBeLessThan(radius + 1.5);
    }
  });
});

describe('solaris: items', () => {
  it('places the spec pickup lines', () => {
    const blue = layout.pickups.filter((p) => p.kind === 'blue');
    expect(layout.pickups.length).toBeGreaterThanOrEqual(40);
    expect(blue.length).toBeGreaterThanOrEqual(18);
    expect(layout.pickups.filter((p) => p.kind === 'crimson').length).toBeGreaterThanOrEqual(6);
    expect(layout.pickups.filter((p) => p.kind === 'gold').length).toBeGreaterThanOrEqual(3);
    // three alternating Blue cells down the start corridor
    const start = blue.filter((p) => p.branch === 0 && p.s > layout.startS && p.s < 300).sort((a, b) => a.s - b.s);
    expect(start.length).toBeGreaterThanOrEqual(3);
    expect(Math.sign(start[0]!.u)).toBe(-Math.sign(start[1]!.u));
    expect(Math.sign(start[1]!.u)).toBe(-Math.sign(start[2]!.u));
    // two Blue cells on the colonnade main channel
    expect(blue.filter((p) => p.branch === 0 && p.s > 420 && p.s < 800).length).toBeGreaterThanOrEqual(2);
    // Crimson cores hanging over both floating ramps; Apex Gold above the waterfall crest
    const ramps = layout.ramps.filter((r) => r.kind === 'wood');
    expect(ramps).toHaveLength(2);
    for (const r of ramps) {
      expect(layout.pickups.some((p) => p.kind === 'crimson' && (p.h ?? 0) >= 5 && p.s > r.s && p.s < r.s + 110)).toBe(true);
      // two cores per ramp, stacked: 5 m for the skimming flights, 14 m for the 9-17 m flights; the +-4.5 m magnet windows touch
      const cores = layout.pickups.filter((p) => p.kind === 'crimson' && p.s > r.s && p.s < r.s + 110).sort((a, b) => (a.h ?? 0) - (b.h ?? 0));
      expect(cores).toHaveLength(2);
      expect(cores[0]!.h).toBeGreaterThanOrEqual(4.9); // a boat on the water (dy >= 4.5) can not grab the low core
      expect(cores[0]!.h).toBeLessThanOrEqual(5.5);
      expect((cores[1]!.h ?? 0) - (cores[0]!.h ?? 0)).toBeGreaterThanOrEqual(9);
      expect((cores[1]!.h ?? 0) - (cores[0]!.h ?? 0)).toBeLessThanOrEqual(9.5);
      expect(cores[1]!.u).toBe(cores[0]!.u);
      expect(cores[1]!.s).toBe(cores[0]!.s);
    }
    expect(layout.pickups.some((p) => p.kind === 'gold' && p.branch === 0 && p.s > 3563 && p.s < 3700 && (p.h ?? 0) > 6)).toBe(true);
    // Crimson behind the canal masonry gate
    const gate = layout.destructibles.find((d) => d.kind === 'masonry')!;
    expect(layout.pickups.some((p) => p.kind === 'crimson' && p.s > gate.s && p.s < gate.s + 40)).toBe(true);
  });

  it('fills the modes: 28-36 rings (aerial >= 5), 14+ hazards of all kinds, destructibles, no always-on hazards', () => {
    expect(layout.rings.length).toBeGreaterThanOrEqual(28);
    expect(layout.rings.length).toBeLessThanOrEqual(36);
    expect(layout.rings.filter((r) => r.h >= 6).length).toBeGreaterThanOrEqual(5);
    expect(layout.rings.every((r) => r.branch === 0)).toBe(true);
    for (let i = 1; i < layout.rings.length; i++) expect(layout.rings[i]!.s).toBeGreaterThan(layout.rings[i - 1]!.s);
    expect(layout.rings[0]!.s).toBeGreaterThan(layout.startS);
    for (const r of layout.rings) {
      expect(r.radius).toBeGreaterThanOrEqual(4);
      expect(r.radius).toBeLessThanOrEqual(7);
    }
    expect(layout.hazards.length).toBeGreaterThanOrEqual(14);
    expect(layout.hazards.some((h) => h.always)).toBe(false);
    for (const k of ['mine', 'drum', 'debris'] as const) expect(layout.hazards.filter((h) => h.kind === k).length).toBeGreaterThanOrEqual(2);
    for (const h of layout.hazards.filter((x) => x.branch === 0)) expect(h.s < layout.startS - 40 || h.s > layout.startS + 160).toBe(true);
    const kinds = new Set(layout.destructibles.map((d) => d.kind));
    for (const k of ['scaffold', 'pier', 'raft', 'masonry']) expect(kinds.has(k as never)).toBe(true);
    expect(layout.ramps.some((r) => r.kind === 'wood')).toBe(true);
    expect(layout.ramps.some((r) => r.kind === 'reef')).toBe(true);
    expect(layout.ramps.some((r) => r.kind === 'barge')).toBe(true);
    expect(layout.ramps.some((r) => r.kind === 'stone')).toBe(true);
    expect(layout.gates.length).toBe(0);
    expect(layout.curtains.length).toBeGreaterThanOrEqual(2);
  });
});

describe('solaris: floating ramps', () => {
  it('land the boat back inside the lagoon at 110-190 kt and carry the Crimson cores in magnet range', () => {
    const woods = layout.ramps.map((r, i) => ({ r, i })).filter((x) => x.r.kind === 'wood');
    expect(woods).toHaveLength(2);
    for (const { r, i } of woods) {
      const crimson = layout.pickups.find((p) => p.kind === 'crimson' && p.s > r.s && p.s < r.s + 110)!;
      const target = spline.positionAt(crimson.branch, crimson.s, crimson.u, crimson.h ?? 0, new THREE.Vector3());
      const def = r;
      const pose = createRampPose(def, spline);
      const theta = Math.atan2(def.height, def.length);
      for (const kt of [110, 130, 150, 170, 190]) {
        const f = launch(i, kt);
        expect(f.sample.branch, `${kt} kt`).toBe(0);
        expect(Math.abs(f.sample.u), `${kt} kt`).toBeLessThan(f.sample.halfWidth * 0.6);
        expect(f.t).toBeGreaterThan(1.5);
        expect(f.t).toBeLessThan(2.8);
        // closest approach of the ballistic path to the core: 3.8 m lateral / 4.5 m vertical magnet
        const v = kt * KT;
        let lat = Infinity;
        let vert = Infinity;
        let best = Infinity;
        for (let t = 0; t < 1.4; t += 0.01) {
          const x = pose.x + pose.fx * (def.length / 2 + v * Math.cos(theta) * t);
          const z = pose.z + pose.fz * (def.length / 2 + v * Math.cos(theta) * t);
          const y = pose.y + def.height + v * Math.sin(theta) * t - 4.905 * t * t;
          const d = Math.hypot(x - target.x, z - target.z) + Math.abs(y - target.y);
          if (d < best) { best = d; lat = Math.hypot(x - target.x, z - target.z); vert = Math.abs(y - target.y); }
        }
        expect(lat, `${kt} kt lateral`).toBeLessThan(3.8);
        expect(vert, `${kt} kt vertical`).toBeLessThan(4.5);
      }
    }
  });
});

describe('solaris: integration with the real water and sim packages', () => {
  it('has no water sheets that cross at 0.4-4 m (alt merges flat, Leap flume stays >= 4.5 m stacked)', () => {
    expect(findChannelOverlaps(spline)).toEqual([]);
    // the alt follows the main sheet's height AND swell wherever the two corridors touch
    const alt = layout.branches[1]!;
    const mainWaves = (d: number): number => spline.sampleAt(0, d, 0, createTrackSample()).waves;
    const first = spline.sampleAt(1, 0, 0, createTrackSample());
    const last = spline.sampleAt(1, spline.length(1), 0, createTrackSample());
    expect(Math.abs(first.waves - mainWaves(first.mainS))).toBeLessThan(0.1);
    expect(Math.abs(last.waves - mainWaves(last.mainS))).toBeLessThan(0.1);
    expect(alt.points.every((p) => p.waves !== undefined)).toBe(true);
  });

  it('keeps shortcut mouths on a channel that exists and inside the main half width', () => {
    for (const b of [2, 3]) {
      const info = spline.branchInfo(b);
      const m = spline.sampleAt(b, 0, 0, createTrackSample());
      const main = spline.sampleAt(0, info.entryMainS, 0, createTrackSample());
      const u = (m.cx - main.cx) * main.rx + (m.cz - main.cz) * main.rz;
      expect(Math.abs(u), `branch ${b} mouth`).toBeLessThan(main.halfWidth - 3);
      expect(m.cy - main.cy, `branch ${b} rise`).toBeGreaterThan(3);
      expect(m.cy - main.cy, `branch ${b} rise within vault reach`).toBeLessThan(9);
    }
    expect(layout.gates).toHaveLength(0);
    expect(layout.checkpoints.filter((c) => c.s === 0)).toHaveLength(1); // finish line, paid when a lap completes
  });

  it('keeps the Inner Temple Run mouth clear of the harbor pillars and columns', () => {
    const info = spline.branchInfo(1);
    expect(info.entryMainS).toBeGreaterThan(440);
    const nodes = spline.samples(1);
    for (const o of layout.obstacles.filter((x) => x.branch === 0 && x.s > 380 && x.s < 1000)) {
      const p = spline.positionAt(0, o.s, o.u, 0, new THREE.Vector3());
      let best = Infinity;
      for (const n of nodes) best = Math.min(best, Math.hypot(n.x - p.x, n.z - p.z) - n.w - o.radius);
      expect(best, `obstacle s ${o.s} u ${o.u}`).toBeGreaterThan(2);
    }
  });

  it('leaves the Leap landing clear of the Aqueduct Gate pylons', () => {
    const info = spline.branchInfo(3);
    const end = spline.sampleAt(3, info.length, 0, createTrackSample());
    const pylons = layout.obstacles.filter((o) => o.kind === 'pylon' && o.s === 3100);
    expect(pylons).toHaveLength(2);
    const clear = Math.min(...pylons.map((o) => Math.abs(o.u) - o.radius));
    for (const kt of [140, 160, 190]) {
      const v = kt * KT;
      const r = fly(end.cx, end.cy + 0.5, end.cz, end.tx * v, Math.max(-4, end.ty * v), end.tz * v, 3, info.length);
      expect(r.sample.branch).toBe(0);
      expect(Math.abs(r.sample.u), `${kt} kt`).toBeLessThan(clear - 6);
    }
  });

  it('gates the reef ramp by speed with the real physics: nobody gets in at 110 kt, every hull does at 185 kt (lanes -52 .. -44)', () => {
    const run = (boat: 'valkyrie' | 'barracuda' | 'phantom', lane: number, kt: number): boolean => {
      const lay = createSolarisLayout();
      const rig = createRig({ layout: lay, waves: TRACK_BY_ID.solaris.waves, boats: [boat] });
      const b = rig.boats[0]!;
      b.cursor.branch = 0;
      b.cursor.s = 1342;
      b.cursor.mainS = 1342;
      rig.sim.resetBoat(b, kt);
      const q0 = spline.sampleAt(0, 1342, lane, createTrackSample());
      b.position.set(q0.cx + q0.rx * lane, q0.y + 0.15, q0.cz + q0.rz * lane);
      rig.sim.grantFuel(b, 12);
      rig.inputs[0]!.throttle = 1;
      rig.inputs[0]!.boost = true;
      for (let t = 0; t < 6 * 120; t++) {
        rig.run(1);
        if (b.sample.branch === 2 && !b.airborne && b.sample.s > 60) return Math.abs(b.sample.u) < b.sample.halfWidth;
        if (b.sample.branch === 0 && b.sample.s > 1520) return false;
      }
      return false;
    };
    for (const boat of ['valkyrie', 'barracuda', 'phantom'] as const) {
      for (const lane of [-52, -48, -44]) {
        expect(run(boat, lane, 110), `${boat} lane ${lane} 110 kt`).toBe(false);
        expect(run(boat, lane, 185), `${boat} lane ${lane} 185 kt`).toBe(true);
      }
    }
  });

  it('keeps the Surge Vault route into the Grotto open at 90-130 kt (vault 65-105 m before the mouth, real physics)', () => {
    for (const boat of ['valkyrie', 'barracuda', 'phantom'] as const) {
      for (const kt of [90, 130]) {
        const lay = createSolarisLayout();
        const rig = createRig({ layout: lay, waves: TRACK_BY_ID.solaris.waves, boats: [boat] });
        const b = rig.boats[0]!;
        b.cursor.branch = 0;
        b.cursor.s = 1342;
        b.cursor.mainS = 1342;
        rig.sim.resetBoat(b, kt);
        const q0 = spline.sampleAt(0, 1342, -56, createTrackSample());
        b.position.set(q0.cx + q0.rx * -56, q0.y + 0.15, q0.cz + q0.rz * -56);
        rig.sim.grantFuel(b, 12);
        rig.inputs[0]!.throttle = 1;
        let held = 0;
        let inCave = false;
        for (let t = 0; t < 7 * 120 && !inCave; t++) {
          const jump = b.sample.branch === 0 && b.sample.s >= 1345 && held < 0.3;
          if (jump) held += 1 / 120;
          rig.inputs[0]!.jump = jump;
          rig.run(1);
          inCave = b.sample.branch === 2 && !b.airborne && b.sample.s > 20;
          if (b.sample.branch === 0 && b.sample.s > 1520) break;
        }
        expect(inCave, `${boat} ${kt} kt vault`).toBe(true);
      }
    }
  });
});

describe('solaris: landmarks and structures', () => {
  const required = [
    'startGantry', 'marinaDocks', 'villaCliffs', 'harborMouthPillars', 'colonnadeRuins', 'templeArches',
    'innerTempleBridge', 'solarArchCheckpoint', 'giantArch', 'seaArchLagoon', 'grottoMouth', 'grottoCaveMid',
    'grottoExitChute', 'grottoSkylights', 'floatingRampA', 'floatingRampB', 'colossusArch', 'harborCraneBarge',
    'bargeImpact', 'bargeRamp', 'dryDockPiers', 'aqueductStart', 'aqueductEnd', 'canalRun', 'brokenParapet',
    'plungeCrest', 'plungeSteps', 'plungePool', 'coveSprint', 'finishGantry', 'yachtRow',
  ];
  const sectorOf: Record<string, keyof typeof SOLARIS_SECTORS> = {
    startGantry: 'startBay', marinaDocks: 'startBay', villaCliffs: 'startBay', harborMouthPillars: 'startBay',
    colonnadeRuins: 'sunkenColonnade', templeArches: 'sunkenColonnade', innerTempleBridge: 'sunkenColonnade',
    solarArchCheckpoint: 'sunkenColonnade', giantArch: 'azureSeaArches', seaArchLagoon: 'azureSeaArches',
    grottoMouth: 'azureSeaArches', grottoCaveMid: 'azureSeaArches', grottoExitChute: 'azureSeaArches',
    grottoSkylights: 'azureSeaArches', floatingRampA: 'azureSeaArches', floatingRampB: 'azureSeaArches',
    colossusArch: 'harborBasin', harborCraneBarge: 'harborBasin', bargeImpact: 'harborBasin', bargeRamp: 'harborBasin',
    dryDockPiers: 'harborBasin', aqueductStart: 'aqueductSluice', aqueductEnd: 'aqueductSluice', canalRun: 'stoneCanal',
    brokenParapet: 'stoneCanal', plungeCrest: 'steppedPlunge', plungeSteps: 'steppedPlunge', plungePool: 'plungePoolAndCove',
    coveSprint: 'plungePoolAndCove', finishGantry: 'plungePoolAndCove', yachtRow: 'plungePoolAndCove',
  };

  it('exports all required landmarks, each valid and inside its sector', () => {
    for (const name of required) expect(SOLARIS_LANDMARKS[name], name).toBeDefined();
    for (const name of required) {
      const lm = SOLARIS_LANDMARKS[name]!;
      expect(lm.branch).toBeLessThan(layout.branches.length);
      expect(lm.s).toBeGreaterThanOrEqual(0);
      expect(lm.s).toBeLessThanOrEqual(spline.length(lm.branch) + 0.01);
      expect(lm.note.length).toBeGreaterThan(10);
      const ms = spline.mainSAt(lm.branch, lm.s);
      const sec = SOLARIS_SECTORS[sectorOf[name]!];
      expect(ms, `${name} main s ${ms.toFixed(0)}`).toBeGreaterThanOrEqual(sec.s0 - 0.01);
      expect(ms, `${name} main s ${ms.toFixed(0)}`).toBeLessThanOrEqual(sec.s1 + 0.01);
    }
  });

  it('keeps the spec sector map and orders sub-ranges', () => {
    const S = SOLARIS_SECTORS;
    expect(S.startBay).toEqual({ s0: 0, s1: 420 });
    expect(S.sunkenColonnade).toEqual({ s0: 420, s1: 1280 });
    expect(S.azureSeaArches).toEqual({ s0: 1280, s1: 2250 });
    expect(S.bronzeColossusHarbor).toEqual({ s0: 2250, s1: 3150 });
    expect(S.spillwayPlunge.s0).toBe(3150);
    expect(Math.abs(S.spillwayPlunge.s1 - L)).toBeLessThan(2);
    expect(S.harborBasin.s1).toBe(S.aqueductSluice.s0);
    expect(S.aqueductSluice.s1).toBe(S.stoneCanal.s0);
    expect(S.stoneCanal.s1).toBe(S.steppedPlunge.s0);
    expect(S.steppedPlunge.s1).toBe(S.plungePoolAndCove.s0);
  });

  it('keeps the landmark anchors consistent with the placed items', () => {
    const pos = (name: string): THREE.Vector3 => {
      const lm = SOLARIS_LANDMARKS[name]!;
      return spline.positionAt(lm.branch, lm.s, lm.u ?? 0, 0, new THREE.Vector3());
    };
    const at = (branch: number, s: number, u: number): THREE.Vector3 => spline.positionAt(branch, s, u, 0, new THREE.Vector3());
    const pillars = layout.obstacles.filter((o) => o.s === 420 && o.kind === 'pylon');
    expect(pillars.length).toBe(2);
    expect(SOLARIS_LANDMARKS.harborMouthPillars!.s).toBe(420);
    const rampA = layout.ramps.filter((r) => r.kind === 'wood')[0]!;
    const rampB = layout.ramps.filter((r) => r.kind === 'wood')[1]!;
    expect(SOLARIS_LANDMARKS.floatingRampA!.s).toBe(rampA.s);
    expect(SOLARIS_LANDMARKS.floatingRampB!.s).toBe(rampB.s);
    expect(pos('bargeRamp').distanceTo(at(0, layout.ramps.find((r) => r.kind === 'barge')!.s, layout.ramps.find((r) => r.kind === 'barge')!.u))).toBeLessThan(1);
    expect(SOLARIS_LANDMARKS.plungeCrest!.s).toBeGreaterThan(layout.ramps.find((r) => r.kind === 'stone')!.s);
    expect(SOLARIS_LANDMARKS.solarArchCheckpoint!.s).toBe(layout.checkpoints.find((c) => c.name === 'Solar Arch')!.s);
    const cat = layout.catastrophes[0]!;
    expect(pos('bargeImpact').distanceTo(new THREE.Vector3(cat.x, pos('bargeImpact').y, cat.z))).toBeLessThan(1);
    // the Grotto landmarks are on branch 2, the Temple bridge on branch 1
    for (const n of ['grottoMouth', 'grottoCaveMid', 'grottoExitChute', 'grottoSkylights']) expect(SOLARIS_LANDMARKS[n]!.branch).toBe(2);
  });

  it('lists world structures that agree with the spline anchors', () => {
    const ids = SOLARIS_STRUCTURES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['giantArch', 'seaArchA', 'seaArchB', 'colossusArch', 'solarArch', 'aqueductGate', 'lowerBreakwater', 'villaCliffWall']) {
      expect(ids).toContain(id);
    }
    const giant = SOLARIS_STRUCTURES.find((s) => s.id === 'giantArch')!;
    expect(giant.span).toBeGreaterThan(60);
    expect(giant.height).toBeGreaterThanOrEqual(90);
    const anchor = spline.positionAt(0, SOLARIS_LANDMARKS.giantArch!.s, SOLARIS_LANDMARKS.giantArch!.u!, 0, new THREE.Vector3());
    expect(Math.hypot(giant.x - anchor.x, giant.z - anchor.z)).toBeLessThan(5);
    const near = (id: string, branch: number, s: number): void => {
      const st = SOLARIS_STRUCTURES.find((x) => x.id === id)!;
      const p = spline.positionAt(branch, s, 0, 0, new THREE.Vector3());
      expect(Math.hypot(st.x - p.x, st.z - p.z), id).toBeLessThan(4);
      expect(Math.abs(st.y - p.y), id).toBeLessThan(1);
    };
    near('seaArchA', 0, 1560);
    near('seaArchB', 0, 2110);
    near('colossusArch', 0, 2300);
    near('solarArch', 0, 1250);
    near('aqueductGate', 0, 3100);
    const clear = (id: string): number => SOLARIS_STRUCTURES.find((x) => x.id === id)!.span;
    // arches over the channel clear its full width
    expect(clear('seaArchA')).toBeGreaterThan(2 * spline.sampleAt(0, 1560, 0, q).halfWidth);
    expect(clear('seaArchB')).toBeGreaterThan(2 * spline.sampleAt(0, 2110, 0, q).halfWidth);
    expect(clear('colossusArch')).toBeLessThan(2 * spline.sampleAt(0, 2300, 0, q).halfWidth);
  });
});
