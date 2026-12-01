/**
 * Ironvale Spillway landmark checks (spec section 6, track 2). The shared acceptance suite
 * (tests/tracks-layout.test.ts) covers generic validity; this file pins the track-specific numbers.
 */
import { describe, expect, it } from 'vitest';
import {
  IRONVALE_BRANCH, IRONVALE_LANDMARKS, IRONVALE_SECTORS, IRONVALE_STRUCTURES, PLAN, SPEC, createIronvaleLayout,
} from '../src/tracks/layouts/ironvale';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTrackSample, type TrackSample } from '../src/core/types';
import { wrapDelta } from '../src/core/math';
import { FIXED_DT, createBoatInput } from '../src/core/types';
import { createRig } from '../src/physics/testing';
import { RING_PASS, RingTracker } from '../src/game/RingTracker';
import type { BoatId } from '../src/core/types';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import * as THREE from 'three/webgpu';

const layout = createIronvaleLayout();
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;
const q = createTrackSample();
const at = (s: number, u = 0, branch = 0): TrackSample => ({ ...spline.sampleAt(branch, s, u, createTrackSample()) });
const KT = 0.514444;
const B = IRONVALE_BRANCH;

describe('ironvale: main loop geometry and vertical profile', () => {
  it('is a 4,680 m loop that closes in position, heading and height at the start line', () => {
    expect(Math.abs(L - 4680) / 4680).toBeLessThan(0.01);
    const a = at(0);
    expect(Math.hypot(a.cx, a.cz)).toBeLessThan(0.01); // start line at the world origin
    expect(a.tz).toBeLessThan(-0.999); // heading -Z
    const b = at(L - 0.01);
    expect(Math.hypot(a.cx - b.cx, a.cz - b.cz)).toBeLessThan(0.1);
    expect(Math.abs(a.cy - b.cy)).toBeLessThan(0.1);
    expect(a.tx * b.tx + a.tz * b.tz).toBeGreaterThan(0.9999); // matching heading across the seam
    expect(a.cy).toBeCloseTo(72, 1);
  });

  it('holds +72 m through the tunnel and reservoir, drops to ~4 m by 2280 and 0 m by 3520, and lifts back to +72', () => {
    for (const s of [0, 92, 240, 480, 700, 1000, 1300, 1400]) expect(at(s).cy, `s=${s}`).toBeGreaterThan(71.9);
    expect(at(2280).cy).toBeGreaterThan(3.7);
    expect(at(2280).cy).toBeLessThan(4.3);
    expect(Math.abs(at(3520).cy)).toBeLessThan(0.3);
    expect(Math.abs(at(3700).cy)).toBeLessThan(0.3);
    expect(at(IRONVALE_SECTORS.vortexLift!.s1 + 5).cy).toBeGreaterThan(71.5);
    expect(at(L - 0.5).cy).toBeCloseTo(72, 0);
  });

  it('keeps the spillway at <= 0.55 gradient, reaching a 26 degree plunge and a 68 m total drop', () => {
    const nodes = spline.samples(0);
    let maxG = 0;
    let maxGs = 0;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1]!;
      const b = nodes[i]!;
      const g = (a.y - b.y) / Math.hypot(b.x - a.x, b.z - a.z);
      if (g > maxG) { maxG = g; maxGs = b.s; }
    }
    expect(maxG).toBeGreaterThan(0.45); // tan(26 deg) = 0.488
    expect(maxG).toBeLessThan(0.55);
    expect(maxGs).toBeGreaterThan(1420);
    expect(maxGs).toBeLessThan(2280);
    const drop = at(1420).cy - at(2280).cy;
    expect(drop).toBeGreaterThan(67.5);
    expect(drop).toBeLessThan(68.5);
    // Steep reaches carry the whitewater override.
    const plungeA = IRONVALE_STRUCTURES.spillway.plungeA;
    expect(at((plungeA.s0 + plungeA.s1) / 2).slope).toBeGreaterThan(0.99);
    const plungeB = IRONVALE_STRUCTURES.spillway.plungeB;
    expect(at((plungeB.s0 + plungeB.s1) / 2).slope).toBeGreaterThan(0.9);
    const t1 = IRONVALE_STRUCTURES.spillway.terraceT1;
    expect(at((t1.s0 + t1.s1) / 2).slope).toBeGreaterThan(0.5); // baffle terrace stays foamy
    expect(at(1000).slope).toBeLessThan(0.05);
  });

  it('describes the sector map from the brief and tiles the whole lap', () => {
    const names = ['startTunnel', 'upperReservoir', 'megaSpillway', 'ironGorge', 'outflowRapids', 'vortexLift', 'finalRun'];
    let end = 0;
    for (const n of names) {
      const sec = IRONVALE_SECTORS[n]!;
      expect(sec.s0, n).toBeCloseTo(end, 0);
      expect(sec.s1).toBeGreaterThan(sec.s0);
      end = sec.s1;
    }
    expect(end).toBeCloseTo(L, 0);
    expect(IRONVALE_SECTORS.startTunnel).toEqual({ s0: 0, s1: 480 });
    expect(IRONVALE_SECTORS.upperReservoir).toEqual({ s0: 480, s1: 1420 });
    expect(IRONVALE_SECTORS.megaSpillway).toEqual({ s0: 1420, s1: 2280 });
    expect(IRONVALE_SECTORS.ironGorge).toEqual({ s0: 2280, s1: 3520 });
    // Sector 4: rapids start at 3520 and the lift starts near 3875-3950 (brief: ~3950).
    expect(IRONVALE_SECTORS.vortexLift!.s0).toBeGreaterThan(3850);
    expect(IRONVALE_SECTORS.vortexLift!.s0).toBeLessThan(3960);
    expect(IRONVALE_SECTORS.vortexLift!.s1).toBeGreaterThan(4540);
    expect(IRONVALE_SECTORS.vortexLift!.s1).toBeLessThan(4605);
    // The loop is laid out clockwise with one left-hand curl: exactly one planar self-crossing (the lift).
    expect(PLAN.vortexDeg).toBeGreaterThan(360);
  });

  it('gives the tunnel, spillway, canyon, rapids and lift their channel character', () => {
    const tunnel = at(240);
    expect(tunnel.halfWidth).toBeCloseTo(24, 0); // 48 m wide
    expect(tunnel.wall).toBe('hard');
    expect(tunnel.waves).toBeLessThan(0.4); // glassy inside
    expect(at(1000).waves).toBeGreaterThan(1.5);
    expect(at(1000).waves).toBeLessThanOrEqual(1.7);
    expect(at(1000).wall).toBe('soft'); // open reservoir middle
    expect(Math.hypot(at(1700).flowX, at(1700).flowZ)).toBeGreaterThan(14); // chute ~15 m/s
    expect(Math.hypot(at(2600).flowX, at(2600).flowZ)).toBeGreaterThan(3); // gorge ~4
    expect(Math.hypot(at(3650).flowX, at(3650).flowZ)).toBeGreaterThan(7); // rapids ~8
    expect(at(3650).waves).toBeGreaterThan(1.3);
    expect(at(4200).wall).toBe('hard');
    expect(Math.hypot(at(4200).flowX, at(4200).flowZ)).toBeGreaterThan(11); // lift ~12
    for (const s of [1500, 1700, 2600, 3100, 3650, 4200]) expect(at(s).wall, `s=${s}`).toBe('hard');
    for (const b of layout.branches) for (const p of b.points) expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(35);
  });
});

describe('ironvale: vortex lift', () => {
  const v0 = IRONVALE_SECTORS.vortexLift!.s0;
  const v1 = IRONVALE_SECTORS.vortexLift!.s1;
  const nodes = spline.samples(0).filter((n) => n.s >= v0 && n.s <= v1);

  it('rises a full 72 m in 1.25 turns at a plan radius of ~92 m with the axis to the left', () => {
    expect(at(v0).cy).toBeLessThan(1.5);
    expect(at(v1).cy).toBeGreaterThan(71.5);
    let minR = Infinity;
    let maxR = 0;
    for (let i = 0; i + 8 < nodes.length; i++) {
      const a = nodes[i]!;
      const m = nodes[i + 4]!;
      const c = nodes[i + 8]!;
      if (a.s < v0 + 60 || c.s > v1 - 60) continue; // skip the straight-in / straight-out blends
      const h1 = Math.atan2(m.x - a.x, m.z - a.z);
      const h2 = Math.atan2(c.x - m.x, c.z - m.z);
      let dh = h2 - h1;
      if (dh > Math.PI) dh -= 2 * Math.PI;
      if (dh < -Math.PI) dh += 2 * Math.PI;
      const arc = Math.hypot(m.x - a.x, m.z - a.z) / 2 + Math.hypot(c.x - m.x, c.z - m.z) / 2;
      expect(dh, 'left-hand (counter-clockwise) spiral').toBeGreaterThan(0);
      const r = arc / dh;
      minR = Math.min(minR, r);
      maxR = Math.max(maxR, r);
    }
    expect(minR).toBeGreaterThan(85);
    expect(maxR).toBeLessThan(100);
    const silo = IRONVALE_STRUCTURES.vortexSilo;
    for (const n of nodes) {
      if (n.s < v0 + 40 || n.s > v1 - 40) continue;
      expect(Math.abs(Math.hypot(n.x - silo.centreX, n.z - silo.centreZ) - silo.radius)).toBeLessThan(3);
    }
    expect(silo.turns).toBeCloseTo(1.25, 2);
  });

  it('climbs at a drivable 10-12 % gradient with a banked, shallow, hard-walled conduit', () => {
    let maxUp = 0;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1]!;
      const b = nodes[i]!;
      maxUp = Math.max(maxUp, (b.y - a.y) / Math.hypot(b.x - a.x, b.z - a.z));
    }
    expect(maxUp).toBeGreaterThan(0.08);
    expect(maxUp).toBeLessThan(0.16);
    const mid = at((v0 + v1) / 2);
    expect(Math.atan(mid.bankTan) / (Math.PI / 180)).toBeGreaterThan(20); // banked into the turn
    expect(Math.atan(mid.bankTan) / (Math.PI / 180)).toBeLessThanOrEqual(35);
    expect(mid.depth).toBeLessThan(8);
    expect(mid.wall).toBe('hard');
    expect(mid.halfWidth).toBeGreaterThan(18);
  });

  it('stacks consecutive turns far more than 12 m apart wherever they overlap in plan', () => {
    let minDy = Infinity;
    let pairs = 0;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        if (b.s - a.s < 160) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) > a.w + b.w) continue;
        pairs++;
        minDy = Math.min(minDy, Math.abs(a.y - b.y));
      }
    }
    expect(pairs).toBeGreaterThan(10); // the spiral really does overlap itself
    expect(minDy).toBeGreaterThanOrEqual(12);
    expect(minDy).toBeGreaterThan(40);
  });

  it('has a vortex booster and a vortex tunnel over the whole lift, and joins the start tunnel at +72', () => {
    const booster = layout.boosters.find((b) => b.kind === 'vortex')!;
    expect(booster.branch).toBe(0);
    expect(booster.s0).toBeLessThan(v0 + 60);
    expect(booster.s1).toBeGreaterThan(v1 - 40);
    expect(booster.accel).toBeGreaterThan(4);
    const tunnel = layout.tunnels.find((t) => t.kind === 'vortex')!;
    expect(tunnel.branch).toBe(0);
    expect(tunnel.s0).toBeLessThanOrEqual(v0 + 0.5);
    expect(tunnel.s1).toBeGreaterThanOrEqual(v1 - 0.5);
    // Final run: straight, level, centred on the start tunnel axis.
    for (const s of [v1 + 30, v1 + 60, L - 5]) {
      const n = at(s);
      expect(n.cy).toBeGreaterThan(71.9);
      expect(Math.abs(n.cx)).toBeLessThan(1);
      expect(n.tz).toBeLessThan(-0.99);
    }
  });
});

describe('ironvale: floodgate sluice #4 and the penstock shortcut', () => {
  const pen = spline.branchInfo(B.penstock);
  const gate = layout.gates[0]!;

  it('has one 14 s gate at the mouth of the shortcut branch', () => {
    expect(layout.gates).toHaveLength(1);
    expect(gate.id).toBe('sluice4');
    expect(gate.period).toBe(14);
    expect(gate.openFraction).toBeGreaterThan(0.4);
    expect(gate.openFraction).toBeLessThan(0.6);
    expect(gate.branch).toBe(B.penstock);
    expect(gate.s).toBeLessThan(20);
    expect(layout.branches[B.penstock]!.kind).toBe('shortcut');
    expect(layout.branches[B.penstock]!.requiresBoost).toBe(true);
    expect(pen.entryMainS).toBe(SPEC.sluiceS);
    expect(pen.entryMainS).toBe(1840);
  });

  it('sits on a raised mouth half way down the spillway and ends past the lower canyon hairpin', () => {
    const mouth = at(12, 0, B.penstock);
    const below = spline.project(mouth.cx, 0, mouth.cz, null, createTrackSample());
    expect(mouth.cy - below.y).toBeGreaterThan(7.5); // must Surge Vault up into it (within the 9-14 m vault apex)
    expect(mouth.cy - below.y).toBeLessThan(9.1); // 8.5 m at the lip of the mouth, 9 m 12 m on; within vault reach of every class (novice 10.6 m)
    const nozzle = at(pen.length, 0, B.penstock);
    const gorge = IRONVALE_SECTORS.ironGorge!;
    const nozzleMain = spline.project(nozzle.cx, nozzle.cy, nozzle.cz, null, createTrackSample());
    expect(nozzleMain.mainS).toBeGreaterThan(3134); // past the W->N corner (the hairpin) that ends at the N-leg
    expect(nozzleMain.mainS).toBeLessThan(gorge.s1);
    expect(pen.exitMainS).toBeGreaterThan(3134);
    expect(nozzle.cy - below.y).toBeLessThan(mouth.cy - below.y); // it drops on the way
  });

  it('saves about 5.1 s at ~150 kt including the booster, and well over 120 m of distance', () => {
    const mainSpan = pen.exitMainS - pen.entryMainS;
    expect(mainSpan - pen.length).toBeGreaterThanOrEqual(120);
    const booster = layout.boosters.find((b) => b.kind === 'penstock')!;
    expect(booster.branch).toBe(B.penstock);
    // Boat at 150 kt (77.2 m/s) through the pipe with the booster, then ~86 m of nozzle flight, versus the
    // same water on the main line at 77.2 m/s (the generic suite uses 78 m/s).
    const v0 = 150 * KT;
    let v = v0;
    let x = 0;
    let t = 0;
    const dt = 0.001;
    while (x < pen.length) {
      if (x >= booster.s0 && x < booster.s1) v = Math.min(v + booster.accel * dt, booster.maxKt * KT);
      else v = Math.max(v0, v - 9 * KT * dt);
      x += v * dt;
      t += dt;
    }
    t += 86 / v;
    const landingMainS = 3260; // where the shared ballistic exit lands on the N-leg
    const tMain = (landingMainS - pen.entryMainS) / v0;
    expect(tMain - t).toBeGreaterThan(4.4);
    expect(tMain - t).toBeLessThan(6);
  });

  it('is a steel penstock with curtains, a booster and the gold cores', () => {
    const tunnel = layout.tunnels.find((tn) => tn.kind === 'penstock')!;
    expect(tunnel.branch).toBe(B.penstock);
    expect(tunnel.s0).toBeLessThan(20);
    expect(tunnel.s1).toBeGreaterThan(pen.length - 1);
    expect(layout.curtains.some((c) => c.branch === B.penstock && c.s < 30)).toBe(true);
    const golds = layout.pickups.filter((p) => p.kind === 'gold');
    expect(golds.filter((p) => p.branch === B.penstock).length).toBeGreaterThanOrEqual(2);
    // Gold perched above the spillway crest on the main line.
    expect(golds.some((p) => p.branch === 0 && p.s > 1380 && p.s < 1440 && (p.h ?? 0) >= 8)).toBe(true);
    const nozzleGold = golds.filter((p) => p.branch === B.penstock).reduce((a, b) => (a.s > b.s ? a : b));
    expect(nozzleGold.s).toBeGreaterThan(pen.length - 30);
  });

  it('has two alt lines that are shorter than the water they cut off', () => {
    expect(layout.branches).toHaveLength(4);
    expect(layout.branches.slice(1).filter((b) => b.kind === 'alt')).toHaveLength(2);
    for (const b of [B.lane, B.flume]) {
      const info = spline.branchInfo(b);
      const span = ((info.exitMainS - info.entryMainS) % L + L) % L;
      expect(info.length, layout.branches[b]!.name).toBeLessThan(span - 40);
      expect(info.risk).toBeGreaterThan(0.2);
    }
    expect(spline.branchInfo(B.lane).entryMainS).toBeGreaterThan(480);
    expect(spline.branchInfo(B.lane).exitMainS).toBeLessThan(1420);
    expect(spline.branchInfo(B.flume).entryMainS).toBeGreaterThan(2280);
    expect(spline.branchInfo(B.flume).exitMainS).toBeLessThan(3520);
  });
});

describe('ironvale: arcade clock, checkpoints and pars', () => {
  it('uses the spec checkpoints and bonuses', () => {
    const cps = layout.checkpoints;
    expect(cps.find((c) => c.s === 0)!.bonus).toBeGreaterThanOrEqual(12);
    expect(cps.find((c) => c.s === 1380)).toMatchObject({ bonus: 16, name: 'Spillway Lip Gantry' });
    expect(cps.find((c) => c.s === 3480)).toMatchObject({ bonus: 16, name: 'Canyon Steel Arch' });
    expect(layout.initialCountdown).toBe(28);
    expect(layout.startS).toBeGreaterThan(70);
    expect(layout.startS).toBeLessThan(110);
    expect(layout.startS).toBeLessThan(480); // grid sits inside the intake tunnel
  });

  it('never times out a driver averaging 80 % of the slowest base speed over 3 laps, with 1.5-18 s of slack', () => {
    // Same procedure as the shared suite, with the finish line (s = 0) processed at the END of each lap.
    const v = 0.8 * 132 * KT;
    const order = [...layout.checkpoints].sort((a, b) => (a.s === 0 ? L : a.s) - (b.s === 0 ? L : b.s));
    let clock = layout.initialCountdown;
    let pos = layout.startS;
    let minSlack = Infinity;
    for (let lap = 0; lap < 3; lap++) {
      for (const c of order) {
        let target = lap * L + (c.s === 0 ? L : c.s);
        if (lap === 0 && c.s !== 0 && c.s < layout.startS) target += L;
        if (target <= pos) continue;
        clock -= (target - pos) / v;
        minSlack = Math.min(minSlack, clock);
        expect(clock, `${c.name} lap ${lap + 1}`).toBeGreaterThan(0);
        clock += c.bonus;
        pos = target;
      }
    }
    expect(minSlack).toBeGreaterThan(1.5);
    expect(minSlack).toBeLessThan(18);
  });

  it('has the catalogue par and ordered medal pars', () => {
    expect(layout.par.race).toBe(170);
    expect(layout.par.slalom).toEqual([62, 69, 78]);
    expect(layout.par.gauntlet).toEqual([66, 74, 84]);
  });
});

describe('ironvale: lap-2 rail bridge collapse', () => {
  const cat = layout.catastrophes[0]!;
  const bridge = IRONVALE_STRUCTURES.bridge;
  const tangent = at(2780);

  it('is armed on lap 2, ~100 m before the bridge, with a 7 m upstream bore and a splash ring', () => {
    expect(layout.catastrophes).toHaveLength(1);
    expect(cat.kind).toBe('bridge');
    expect(cat.triggerLap).toBe(2);
    expect(cat.triggerS).toBeGreaterThanOrEqual(2450);
    expect(cat.triggerS).toBeLessThanOrEqual(2600);
    expect(cat.impactDelay).toBeGreaterThanOrEqual(2.5);
    expect(cat.impactDelay).toBeLessThanOrEqual(3);
    // Leader at 85 m/s passes triggerS, the deck lands impactDelay later: ~100 m short of the bridge.
    const leaderAtImpact = cat.triggerS + 85 * cat.impactDelay;
    expect(SPEC.bridgeS - leaderAtImpact).toBeGreaterThan(70);
    expect(SPEC.bridgeS - leaderAtImpact).toBeLessThan(130);
    expect(cat.waves).toHaveLength(2);
    const bore = cat.waves.find((w) => w.shape === 'bore')!;
    const ring = cat.waves.find((w) => w.shape === 'ring')!;
    expect(bore.amplitude).toBeCloseTo(7, 1);
    // Travels upstream: opposite to the direction of racing at the bridge.
    expect(bore.dirX * tangent.tx + bore.dirZ * tangent.tz).toBeLessThan(-0.98);
    expect(Math.hypot(bore.dirX, bore.dirZ)).toBeCloseTo(1, 3);
    expect(Math.abs(bore.halfSpan - tangent.halfWidth) / tangent.halfWidth).toBeLessThan(0.15);
    expect(ring.amplitude).toBeGreaterThanOrEqual(3);
    expect(ring.amplitude).toBeLessThanOrEqual(4);
  });

  it('splashes down in the canyon river under the bridge deck, along the canyon direction', () => {
    expect(Math.hypot(cat.x - tangent.cx, cat.z - tangent.cz)).toBeLessThan(0.5);
    expect(Math.abs(cat.y - tangent.cy)).toBeLessThan(0.3);
    expect(cat.dirX * tangent.tx + cat.dirZ * tangent.tz).toBeGreaterThan(0.99);
    expect(bridge.span).toBe(120);
    expect(bridge.s).toBe(2780);
    expect(Math.hypot(bridge.endA.x - bridge.endB.x, bridge.endA.z - bridge.endB.z)).toBeCloseTo(120, 0);
    expect(bridge.deckY).toBeGreaterThan(tangent.cy + 15);
    expect(bridge.canyonHalfWidth).toBeLessThan(60); // the 120 m deck spans the whole canyon with seating
    for (const w of cat.waves) {
      expect(Math.hypot(w.x - cat.x, w.z - cat.z)).toBeLessThan(1);
      expect(Math.abs(w.baseY - cat.y)).toBeLessThan(0.5);
    }
  });

  it('gates the wreck and the railcar deck on that catastrophe', () => {
    const wreck = layout.obstacles.find((o) => o.kind === 'wreck')!;
    expect(wreck.catastrophe).toBe(cat.id);
    expect(Math.abs(wreck.s - 2780)).toBeLessThan(40);
    expect(wreck.u).toBeLessThan(0); // the tilted LEFT arch
    const railcar = layout.ramps.find((r) => r.kind === 'railcar')!;
    expect(railcar.catastrophe).toBe(cat.id);
    expect(Math.abs(railcar.s - 2780)).toBeLessThan(60);
    // Everything else exists from the start of the race.
    expect(layout.obstacles.filter((o) => o.catastrophe)).toHaveLength(1);
    expect(layout.ramps.filter((r) => r.catastrophe)).toHaveLength(1);
    expect(layout.obstacles.filter((o) => o.kind === 'pier' && o.s === 2780)).toHaveLength(2); // the pylons
  });
});

// ───────────────────────────── the spillway ring chain, flown ─────────────────────────────

describe('ironvale: the spillway rings can be threaded in one run', () => {
  /** What a player can reasonably do between the dam approach and the foot of the first terrace. */
  interface Input { vault?: [atS: number, hold: number]; crestKt?: number }
  const INPUTS: readonly Input[] = [{}, { vault: [1405, 0.2] }, { crestKt: 90 }];
  const FROM = 1300;
  /** From the ring before the crest to the last one on the first terrace (the next, aerial one is a fresh launch). */
  const chain = layout.rings.filter((r) => r.s >= 1345 && r.s <= 1860).map((r) => r.s);

  /** One real-physics run down the chute, steering from ring to ring: the ring distances RingTracker counts as passed. */
  function flyChain(boat: BoatId, kt: number, wait: number, input: Input): Set<number> {
    const lay = createIronvaleLayout();
    const rig = createRig({ layout: lay, waves: TRACK_BY_ID.ironvale.waves, boats: [boat] });
    const b = rig.boats[0]!;
    b.frozen = true;
    rig.run(Math.round(wait / FIXED_DT));
    b.frozen = false;
    b.cursor.branch = 0;
    b.cursor.s = FROM;
    b.cursor.mainS = FROM;
    rig.sim.resetBoat(b, kt);
    rig.sim.grantFuel(b, 12);
    const tracker = new RingTracker(lay, rig.spline, 1);
    tracker.begin(FROM);
    const lane = (s: number): number => {
      let prevS = FROM;
      let prevU = 0;
      for (const r of lay.rings) {
        if (r.s <= FROM) continue;
        if (s <= r.s) return prevU + (r.u - prevU) * Math.max(0, (s - prevS) / (r.s - prevS));
        prevS = r.s;
        prevU = r.u;
      }
      return prevU;
    };
    const passed = new Set<number>();
    const target = createTrackSample();
    let held = 0;
    let px = b.position.x;
    let py = b.position.y;
    let pz = b.position.z;
    for (let tick = 0; tick < 120 * 14 && b.sample.s < 1945; tick++) {
      const s = b.sample.s;
      const look = 18 + b.speed * 0.35;
      const u = lane(s + look);
      rig.spline.sampleAt(0, s + look, u, target);
      const inp = rig.inputs[0]!;
      const yaw = Math.atan2(-(target.cx + target.rx * u - b.position.x), -(target.cz + target.rz * u - b.position.z));
      inp.steer = Math.max(-1, Math.min(1, Math.atan2(Math.sin(b.yaw - yaw), Math.cos(b.yaw - yaw)) * 2.5));
      const want = input.crestKt !== undefined && s > 1340 && s < 1480 ? input.crestKt : kt;
      if (kt >= 165 && want === kt) {
        inp.throttle = 1;
        inp.brake = 0;
        inp.boost = true;
      } else {
        const err = want * KT - b.speed;
        inp.throttle = Math.max(0, Math.min(1, 0.5 + err * 0.5));
        inp.brake = err < -3 ? Math.min(1, (-err - 3) / 4) : 0;
        inp.boost = false;
      }
      inp.jump = input.vault !== undefined && s >= input.vault[0] && held < input.vault[1];
      if (inp.jump) held += FIXED_DT;
      rig.run(1);
      tracker.update(px, py, pz, b.position.x, b.position.y, b.position.z, b.sample.branch, b.sample.mainS, false);
      for (let k = 0; k < tracker.resolved; k++) {
        if (tracker.kind[k] === RING_PASS) passed.add(lay.rings[tracker.ringIndex[k]!]!.s);
      }
      px = b.position.x;
      py = b.position.y;
      pz = b.position.z;
    }
    return passed;
  }

  for (const kt of [100, 130, 170]) {
    it(`at ${kt} kt no ring of the chain is a forced miss, and a good run takes nearly all of them`, () => {
      expect(chain.length).toBeGreaterThanOrEqual(6);
      const reachable = new Map<number, number>(chain.map((s) => [s, 0]));
      let runs = 0;
      let best = 0;
      for (const boat of ['valkyrie', 'barracuda', 'spectre', 'kraken'] as const) {
        for (let phase = 0; phase < 3; phase++) {
          const got = INPUTS.map((input) => flyChain(boat, kt, phase * 0.93, input));
          runs++;
          best += Math.max(...got.map((set) => chain.filter((s) => set.has(s)).length));
          for (const s of chain) if (got.some((set) => set.has(s))) reachable.set(s, reachable.get(s)! + 1);
        }
      }
      for (const s of chain) expect(reachable.get(s)! / runs, `ring s ${s}: share of craft and waves that can thread it`).toBeGreaterThanOrEqual(0.6);
      expect(best / runs, 'rings threaded by the best single run').toBeGreaterThanOrEqual(chain.length - 1);
    }, 120_000);
  }
});

describe('ironvale: gauntlet hazards, rings and set pieces', () => {
  it('makes every rapids fuel drum live in every mode, and drums exist only in the rapids', () => {
    const drums = layout.hazards.filter((h) => h.kind === 'drum');
    expect(drums.length).toBeGreaterThanOrEqual(6);
    const rapids = IRONVALE_SECTORS.outflowRapids!;
    for (const d of drums) {
      expect(d.always, `drum s=${d.s}`).toBe(true);
      expect(d.s).toBeGreaterThanOrEqual(rapids.s0);
      expect(d.s).toBeLessThanOrEqual(rapids.s1);
    }
    for (const h of layout.hazards.filter((x) => x.kind !== 'drum')) expect(h.always).toBeFalsy();
    expect(layout.hazards.filter((h) => h.kind === 'mine').length).toBeGreaterThanOrEqual(4);
    expect(layout.hazards.filter((h) => h.kind === 'debris').length).toBeGreaterThanOrEqual(3);
    for (const h of layout.hazards.filter((x) => x.branch === 0)) expect(h.s > layout.startS + 160 || h.s < layout.startS - 40).toBe(true);
  });

  it('threads 28-36 rings with aerial ones on the barge jump, plunges and the lift', () => {
    expect(layout.rings.length).toBeGreaterThanOrEqual(28);
    expect(layout.rings.length).toBeLessThanOrEqual(36);
    const aerial = layout.rings.filter((r) => r.h >= 6);
    expect(aerial.length).toBeGreaterThanOrEqual(6);
    const vortex = IRONVALE_SECTORS.vortexLift!;
    expect(aerial.filter((r) => r.s >= vortex.s0 && r.s <= vortex.s1).length).toBeGreaterThanOrEqual(3);
    expect(aerial.some((r) => r.s > 1500 && r.s < 1600)).toBe(true); // plunge A
    expect(aerial.some((r) => Math.abs(r.s - 1252) < 20)).toBe(true); // barge jump
    for (const r of layout.rings) {
      expect(r.radius).toBeGreaterThanOrEqual(4);
      expect(r.radius).toBeLessThanOrEqual(7);
    }
  });

  it('builds the twin barge ramps over the debris boom with the crimson core under the crane hook', () => {
    const barges = layout.ramps.filter((r) => r.kind === 'barge');
    expect(barges).toHaveLength(2);
    const [left, right] = [...barges].sort((a, b) => a.u - b.u) as [typeof barges[0], typeof barges[0]];
    expect(left.u).toBeLessThan(-20);
    expect(right.u).toBeGreaterThan(20);
    expect(left.yawDeg).toBeGreaterThan(0); // angled toward the centre line
    expect(right.yawDeg).toBeLessThan(0);
    expect(left.s).toBe(right.s);
    // The debris boom: collidable rafts bank to bank at s ~1228 except one 10-12 m gap on the centre line.
    const boom = layout.destructibles.filter((d) => d.kind === 'raft' && Math.abs(d.s - 1228) < 5);
    expect(boom.length).toBeGreaterThanOrEqual(6);
    const hwBoom = at(1228).halfWidth;
    const spans = boom.map((d) => [d.u - d.width / 2, d.u + d.width / 2] as const).sort((a, b) => a[0] - b[0]);
    const gaps: Array<[number, number]> = [];
    let edge = -hwBoom;
    for (const [lo, hi] of spans) {
      if (lo - edge > 0.5) gaps.push([edge, lo]);
      edge = Math.max(edge, hi);
    }
    if (hwBoom - edge > 0.5) gaps.push([edge, hwBoom]);
    const inner = gaps.filter(([lo, hi]) => hi - lo > 2 && lo > -hwBoom + 1 && hi < hwBoom - 1);
    expect(inner).toHaveLength(1);
    expect(inner[0]![1] - inner[0]![0]).toBeGreaterThanOrEqual(10);
    expect(inner[0]![1] - inner[0]![0]).toBeLessThanOrEqual(12);
    expect(Math.abs((inner[0]![0] + inner[0]![1]) / 2)).toBeLessThan(1);
    // The barge ramps sit one ramp length upstream of the boom, so a vault from either one clears it.
    expect(boom[0]!.s - left.s).toBeGreaterThan(20);
    expect(boom[0]!.s - left.s).toBeLessThan(60);
    expect(layout.hazards.some((h) => h.kind === 'debris' && Math.abs(h.s - 1228) < 15)).toBe(true);
    const hook = layout.pickups.find((p) => p.kind === 'crimson' && Math.abs(p.s - 1248) < 5)!;
    expect(hook.u).toBeGreaterThan(20); // right-hand barge line
    expect(hook.h ?? 0).toBeGreaterThanOrEqual(7);
    const crane = IRONVALE_LANDMARKS.craneHook!;
    expect(crane.u).toBeGreaterThan(20);
    expect(layout.obstacles.filter((o) => o.kind === 'crane').length).toBeGreaterThanOrEqual(5);
    expect(layout.obstacles.filter((o) => o.kind === 'pylon').length).toBeGreaterThanOrEqual(4);
  });

  it('lines the spillway with baffle blocks on the edges and jump ramps down the spine', () => {
    const spine = layout.ramps.filter((r) => r.kind === 'baffle');
    const t1 = IRONVALE_STRUCTURES.spillway.terraceT1;
    expect(spine.length).toBeGreaterThanOrEqual(3);
    for (const r of spine) {
      expect(Math.abs(r.u)).toBeLessThanOrEqual(12); // spine: kept left of the sluice ledge
      expect(r.s).toBeGreaterThan(t1.s0);
      expect(r.s).toBeLessThan(t1.s1);
    }
    const blocks = layout.obstacles.filter((o) => o.kind === 'baffle');
    expect(blocks.length).toBeGreaterThanOrEqual(8);
    for (const o of blocks) expect(Math.abs(o.u)).toBeGreaterThan(25); // edges only, centre spine stays open
    expect(layout.ramps.map((r) => r.kind)).toEqual(expect.arrayContaining(['barge', 'baffle', 'railcar', 'stone', 'wood', 'reef']));
  });

  it('fills the intake tunnel with curtains and covers it with the intake tunnel kind', () => {
    const intake = layout.tunnels.find((t) => t.kind === 'intake' && t.s0 === 0)!;
    expect(intake.branch).toBe(0);
    expect(intake.s1).toBe(480);
    expect(intake.height).toBe(28);
    expect(layout.curtains.filter((c) => c.branch === 0 && c.s < 480).length).toBeGreaterThanOrEqual(3);
    expect(layout.destructibles.length).toBeGreaterThanOrEqual(3);
  });
});

describe('ironvale: landmark anchors and structures for the scenery team', () => {
  const REQUIRED = [
    'startGrid', 'intakeTunnel', 'blastDoors', 'damRim', 'damBody', 'reservoirGantries', 'intakePylons', 'buoyChains',
    'bargeRampLeft', 'bargeRampRight', 'debrisBoom', 'craneHook', 'spillwayCrest', 'overflowGates', 'bafflesTerrace',
    'floodgateSluice4', 'penstockPipe', 'penstockNozzle', 'stillingBasin', 'ironGorge', 'retainingWalls', 'fuelBargesGorge',
    'trussTowers', 'railBridgeDeck', 'bridgePylonLeft', 'bridgePylonRight', 'railBridgeWreck', 'rapids', 'fuelDrumField',
    'oilBarges', 'vortexLiftBase', 'vortexLiftTop', 'spiralCentre', 'finishGantry', 'floodlightTowers',
  ];
  const SECTOR_OF: Record<string, string> = {
    startGrid: 'startTunnel', intakeTunnel: 'startTunnel', blastDoors: 'startTunnel', finishGantry: 'startTunnel',
    damRim: 'upperReservoir', reservoirGantries: 'upperReservoir', intakePylons: 'upperReservoir', buoyChains: 'upperReservoir',
    bargeRampLeft: 'upperReservoir', bargeRampRight: 'upperReservoir', debrisBoom: 'upperReservoir', craneHook: 'upperReservoir',
    damBody: 'megaSpillway', spillwayCrest: 'megaSpillway', overflowGates: 'megaSpillway', bafflesTerrace: 'megaSpillway',
    stillingBasin: 'megaSpillway',
    ironGorge: 'ironGorge', retainingWalls: 'ironGorge', fuelBargesGorge: 'ironGorge', trussTowers: 'ironGorge',
    railBridgeDeck: 'ironGorge', bridgePylonLeft: 'ironGorge', bridgePylonRight: 'ironGorge', railBridgeWreck: 'ironGorge',
    rapids: 'outflowRapids', fuelDrumField: 'outflowRapids', oilBarges: 'outflowRapids',
    vortexLiftBase: 'vortexLift', vortexLiftTop: 'vortexLift', spiralCentre: 'vortexLift',
  };

  it('exports every required anchor with a note', () => {
    for (const k of REQUIRED) {
      const l = IRONVALE_LANDMARKS[k];
      expect(l, k).toBeDefined();
      expect(l!.note.length, k).toBeGreaterThan(10);
    }
    expect(IRONVALE_LANDMARKS.spillwayCrest!.s).toBeCloseTo(1420, 0);
    expect(IRONVALE_LANDMARKS.railBridgeDeck!.s).toBe(2780);
    expect(IRONVALE_LANDMARKS.floodgateSluice4!.branch).toBe(B.penstock);
  });

  it('keeps every landmark inside its sector (main) or its branch length', () => {
    for (const [name, l] of Object.entries(IRONVALE_LANDMARKS)) {
      const len = spline.length(l.branch);
      expect(l.s, name).toBeGreaterThanOrEqual(0);
      expect(l.s, name).toBeLessThanOrEqual(len + 0.01);
      const sector = SECTOR_OF[name];
      if (sector) {
        const sec = IRONVALE_SECTORS[sector]!;
        expect(l.branch, name).toBe(0);
        expect(l.s, name).toBeGreaterThanOrEqual(sec.s0 - 0.05);
        expect(l.s, name).toBeLessThanOrEqual(sec.s1 + 0.05);
      }
    }
  });

  it('places the spiral axis 92 m to the left of the lane and matches the silo structure', () => {
    const l = IRONVALE_LANDMARKS.spiralCentre!;
    expect(l.u).toBe(-PLAN.vortexR);
    const u = l.u!;
    const n = at(l.s, u);
    const silo = IRONVALE_STRUCTURES.vortexSilo;
    expect(Math.hypot(n.cx + n.rx * u - silo.centreX, n.cz + n.rz * u - silo.centreZ)).toBeLessThan(2);
  });

  it('gives consistent world structures', () => {
    const { damArch, intakeMonolith, bridge, spillway, penstock } = IRONVALE_STRUCTURES;
    expect(damArch.height).toBe(180);
    expect(damArch.crestY).toBeGreaterThan(100);
    // The arch crown is the spillway crest.
    const crest = at(1420);
    expect(Math.hypot(damArch.centreX - crest.cx, damArch.centreZ - damArch.radius - crest.cz)).toBeLessThan(1);
    expect(spillway.x).toBeCloseTo(crest.cx, 0);
    expect(intakeMonolith.x0).toBeLessThan(0);
    expect(intakeMonolith.x1).toBeGreaterThan(0);
    expect(bridge.centre.x).toBeCloseTo(at(2780).cx, 0);
    expect(Math.abs(bridge.canyonDir.x * at(2780).tx + bridge.canyonDir.z * at(2780).tz - 1)).toBeLessThan(0.01);
    const nozzle = at(spline.length(B.penstock), 0, B.penstock);
    expect(Math.hypot(penstock.nozzle.x - nozzle.cx, penstock.nozzle.z - nozzle.cz)).toBeLessThan(0.5);
  });

  it('anchors the overflow gates where the spillway module built them and the dam at its built height', () => {
    // src/tracks/scenery/ironvale/spillwayGates.ts GATES: left wall (side -1) s 1472 / 1594, right wall (side +1) s 1506 / 1634.
    const built = { overflowGateA: [-1, 1472], overflowGateB: [-1, 1594], overflowGateC: [1, 1506], overflowGateD: [1, 1634] } as const;
    for (const [k, [side, s]] of Object.entries(built)) {
      const l = IRONVALE_LANDMARKS[k]!;
      expect(l.s, k).toBe(s);
      expect(Math.sign(l.u!), k).toBe(side);
      expect(Math.abs(l.u!), k).toBeGreaterThan(at(s).halfWidth);
      expect(Math.abs(l.u!), k).toBeLessThan(at(s).halfWidth + 12);
    }
    const dam = IRONVALE_STRUCTURES.damArch;
    expect(dam.crestY).toBe(142.5);
    expect(dam.baseY).toBe(-37.5);
    expect(dam.height).toBe(180);
    expect(dam.plateauY).toBe(100.5);
  });

  it('is stable: a fresh layout each call, equal in content', () => {
    const again = createIronvaleLayout();
    expect(again).not.toBe(layout);
    expect(again.branches[0]!.points).not.toBe(layout.branches[0]!.points);
    expect(again.branches[0]!.points[10]).toEqual(layout.branches[0]!.points[10]);
    expect(again.rings.length).toBe(layout.rings.length);
    // wrapDelta sanity so the loop-closure maths used above is the shared helper.
    expect(Math.abs(wrapDelta(0.2, L - 0.2, L))).toBeCloseTo(0.4, 5);
    void q;
  });
});

describe('ironvale: integration with the sim and AI rules', () => {
  const pen = spline.branchInfo(B.penstock);

  it('keeps the sluice mouth strip inside the chute half-width, within plain-vault reach', () => {
    // The strip must not poke through the main wall (a hull would be deflected by it instead of handed over).
    for (let s = 0; s <= 150; s += 10) {
      const n = at(s, 0, B.penstock);
      const m = spline.project(n.cx, n.cy - 12, n.cz, null, createTrackSample());
      const uCentre = (n.cx - m.cx) * m.rx + (n.cz - m.cz) * m.rz;
      expect(Math.abs(uCentre) + n.halfWidth, `pipe s=${s}`).toBeLessThanOrEqual(m.halfWidth - 1);
    }
    const mouth = at(0, 0, B.penstock);
    const below = spline.project(mouth.cx, 0, mouth.cz, null, createTrackSample());
    const rise = mouth.cy - below.y;
    expect(rise).toBeGreaterThan(7);
    expect(rise).toBeLessThanOrEqual(8.6); // Surge Vault apex 11.5 m x loft 0.92..1.14 (flat water)
    // 260 m of straight penstock beside the chute leaves room for the 130-225 kt flights to land.
    for (const s of [40, 120, 200, 250]) expect(Math.abs(at(s, 0, B.penstock).cx - mouth.cx), `s=${s}`).toBeLessThan(1);
  });

  it('keeps penstock bends gentle enough to hold at its booster speed', () => {
    const nodes = spline.samples(B.penstock);
    let minR = Infinity;
    for (let i = 0; i + 8 < nodes.length; i++) {
      const a = nodes[i]!;
      const m = nodes[i + 4]!;
      const c = nodes[i + 8]!;
      let dh = Math.abs(Math.atan2(c.x - m.x, c.z - m.z) - Math.atan2(m.x - a.x, m.z - a.z));
      if (dh > Math.PI) dh = 2 * Math.PI - dh;
      const arc = Math.hypot(m.x - a.x, m.z - a.z) / 2 + Math.hypot(c.x - m.x, c.z - m.z) / 2;
      if (dh > 1e-4) minR = Math.min(minR, arc / dh);
    }
    expect(minR).toBeGreaterThan(165); // authored R 250 then R 200 (booster ends before the tighter arc: ~160 kt there, 32 m/s^2)
    // The nozzle sits inside the main channel's right edge so a boat leaving it never starts outside the wall.
    const nozzle = at(pen.length, 0, B.penstock);
    const m = spline.project(nozzle.cx, nozzle.cy - 10, nozzle.cz, null, createTrackSample());
    expect(Math.abs((nozzle.cx - m.cx) * m.rx + (nozzle.cz - m.cz) * m.rz)).toBeLessThan(m.halfWidth - 5);
  });

  it('sizes the gate to the whole penstock cross-section and cycles like world.gateOpen', () => {
    const g = layout.gates[0]!;
    const hw = at(g.s, 0, B.penstock).halfWidth;
    const tunnel = layout.tunnels.find((t) => t.kind === 'penstock')!;
    expect(g.width).toBeGreaterThanOrEqual(2 * hw - 1.2); // at most 0.6 m each side: less than a hull beam
    expect(g.width / 2 + 0.4).toBeLessThanOrEqual(hw);
    expect(g.height).toBe(tunnel.height);
    // src/physics/world/gates.ts: open while (t + index * 0.37 * period) % period < openFraction * period; one gate => index 0.
    const open = (t: number): boolean => (t % g.period) < g.openFraction * g.period;
    expect(open(0)).toBe(true);
    expect(open(6.9)).toBe(true);
    expect(open(7.1)).toBe(false);
    expect(open(14.1)).toBe(true);
  });

  it('a Surge Vault from the chute at 130-225 kt lands on the penstock, and a closed gate stops a boat', () => {
    const attempt = (vKt: number, press: number, u0: number, idleSeconds: number): { onBranch: boolean; maxPipeS: number; tumbled: boolean } => {
      const lay = createIronvaleLayout();
      const rig = createRig({ layout: lay, boats: ['barracuda'], waves: TRACK_BY_ID.ironvale.waves, unfreeze: false });
      const b = rig.boats[0]!;
      const idle = createBoatInput();
      for (let t = 0; t < idleSeconds / FIXED_DT; t++) rig.sim.step([idle], FIXED_DT); // advance the gate clock
      const s0 = 1840 - press - 40;
      b.cursor.branch = 0; b.cursor.s = s0; b.cursor.mainS = s0;
      rig.sim.resetBoat(b, vKt);
      const q = createTrackSample();
      rig.spline.sampleAt(0, s0, 0, q);
      b.position.x += q.rx * u0;
      b.position.z += q.rz * u0;
      b.frozen = false;
      b.fuel = 12;
      const input = createBoatInput();
      input.throttle = 1;
      let pressedAt = -1;
      let onBranch = false;
      let maxPipeS = 0;
      let tumbled = false;
      for (let t = 0; t < 9 / FIXED_DT; t++) {
        if (pressedAt < 0 && b.cursor.branch === 0 && b.cursor.s >= 1840 - press) pressedAt = rig.sim.time;
        input.jump = pressedAt >= 0 && rig.sim.time - pressedAt < 0.27;
        rig.sim.step([input], FIXED_DT);
        if (b.sample.branch === B.penstock) {
          onBranch = true;
          maxPipeS = Math.max(maxPipeS, b.sample.s);
        }
        if (b.tumble > 0) tumbled = true;
        if (b.sample.branch === B.penstock && b.sample.s > 120) break;
      }
      return { onBranch, maxPipeS, tumbled };
    };
    for (const v of [130, 160, 190, 225]) {
      const r = attempt(v, 140, 18, 0);
      expect(r.onBranch, `${v} kt`).toBe(true);
      expect(r.maxPipeS, `${v} kt`).toBeGreaterThan(100);
      expect(r.tumbled, `${v} kt`).toBe(false);
    }
    // Gate closed (t = 7.5..14 s of the 14 s cycle): the same vault runs into it and never gets past the first 30 m.
    const shut = attempt(160, 140, 18, 8.5);
    expect(shut.onBranch).toBe(true);
    expect(shut.maxPipeS).toBeLessThan(30);
  });

  it('keeps the sluice nozzle landing zone free of obstacles and hazards (main s 3225-3305)', () => {
    // Scripted boats leave the nozzle at 120-160 kt and come down on the N-leg between s ~3215 and 3245, u -4..+24.
    for (const o of layout.obstacles.filter((x) => x.branch === 0)) expect(o.s < 3225 || o.s > 3305, `obstacle ${o.kind} s=${o.s}`).toBe(true);
    for (const h of layout.hazards.filter((x) => x.branch === 0)) expect(h.s < 3225 || h.s > 3305, `hazard ${h.kind} s=${h.s}`).toBe(true);
    for (const r of layout.ramps.filter((x) => x.branch === 0)) expect(r.s + r.length / 2 < 3225 || r.s - r.length / 2 > 3305, `ramp ${r.kind} s=${r.s}`).toBe(true);
    // The nozzle itself points within ~30 deg of the channel direction there (it was 36 deg).
    const n = at(spline.length(B.penstock) - 0.01, 0, B.penstock);
    const m = spline.project(n.cx, n.cy - 7, n.cz, null, createTrackSample());
    const dot = n.tx * m.tx + n.tz * m.tz;
    expect(Math.acos(Math.min(1, dot / Math.hypot(n.tx, n.tz) / Math.hypot(m.tx, m.tz))) * 180 / Math.PI).toBeLessThan(30);
  });

  it('does not let any ramp pose as a feeder for the sluice mouth (the vault is the way in)', () => {
    // Same association rule as AIWorld.buildMouth: a ramp whose axis leads to the mouth within 260 m and 14 + 0.12 x along.
    const mouth = at(0, 0, B.penstock);
    for (const r of layout.ramps.filter((x) => x.branch === 0 && !x.catastrophe)) {
      const q2 = at(r.s, 0, 0);
      const hx = Math.hypot(q2.tx, q2.tz);
      const ang = -(r.yawDeg ?? 0) * (Math.PI / 180);
      const bx = q2.tx / hx;
      const bz = q2.tz / hx;
      const fx = bx * Math.cos(ang) + bz * Math.sin(ang);
      const fz = -bx * Math.sin(ang) + bz * Math.cos(ang);
      const cx = q2.cx + q2.rx * r.u;
      const cz = q2.cz + q2.rz * r.u;
      const lipx = cx + fx * r.length * 0.5;
      const lipz = cz + fz * r.length * 0.5;
      const dx = mouth.cx - lipx;
      const dz = mouth.cz - lipz;
      const along = dx * fx + dz * fz;
      const across = dx * -fz + dz * fx;
      const associated = along >= -4 && along <= 260 && Math.abs(across) <= 14 + 0.12 * Math.max(0, along);
      expect(associated, `${r.kind} s=${r.s} u=${r.u}`).toBe(false);
    }
  });

  it('opens the main walls where the alt lines leave, so hulls can actually reach them', () => {
    for (const b of [B.lane, B.flume]) {
      const info = spline.branchInfo(b);
      const start = at(0, 0, b);
      const m = at(info.entryMainS);
      const uStart = (start.cx - m.cx) * m.rx + (start.cz - m.cz) * m.rz;
      // The branch strip starts outside the main half-width ...
      expect(Math.abs(uStart), layout.branches[b]!.name).toBeGreaterThan(m.halfWidth);
      // ... so the main wall there must be 'open' (contained 40 m beyond the edge) for a hull to cross over.
      for (const s of [info.entryMainS + 5, info.entryMainS + 20, info.entryMainS + 35]) {
        expect(at(s).wall, `${layout.branches[b]!.name} main wall at s=${s.toFixed(0)}`).toBe('open');
      }
      expect(at(0, 0, b).halfWidth).toBeGreaterThan(8);
    }
  });

  it('puts the barge-jump crimson core on the flight path at every speed from 130 to 210 kt', () => {
    const hook = layout.pickups.find((p) => p.kind === 'crimson' && Math.abs(p.s - 1248) < 5)!;
    const right = layout.ramps.findIndex((r) => r.kind === 'barge' && r.u > 0);
    const pos = new THREE.Vector3();
    spline.positionAt(0, hook.s, hook.u, hook.h ?? 1.1, pos);
    for (const v of [130, 150, 170, 190, 210]) {
      const lay = createIronvaleLayout();
      const rig = createRig({ layout: lay, boats: ['barracuda'], waves: TRACK_BY_ID.ironvale.waves, unfreeze: false });
      const b = rig.boats[0]!;
      const rd = lay.ramps[right]!;
      const s0 = rd.s - 140;
      b.cursor.branch = 0; b.cursor.s = s0; b.cursor.mainS = s0;
      rig.sim.resetBoat(b, v);
      const q2 = createTrackSample();
      rig.spline.sampleAt(0, s0, 0, q2);
      b.position.x += q2.rx * rd.u;
      b.position.z += q2.rz * rd.u;
      b.frozen = false;
      b.fuel = 12;
      const input = createBoatInput();
      input.throttle = 1;
      let grabbed = false;
      for (let t = 0; t < 7 / FIXED_DT && !grabbed; t++) {
        rig.sim.step([input], FIXED_DT);
        // PICKUP_GRAB_LATERAL 3.8 m / PICKUP_GRAB_VERTICAL 4.5 m
        if (Math.hypot(b.position.x - pos.x, b.position.z - pos.z) < 3.8 && Math.abs(b.position.y - pos.y) < 4.5) grabbed = true;
        if (b.sample.s > hook.s + 60) break;
      }
      expect(grabbed, `${v} kt`).toBe(true);
    }
  });
});

describe('ironvale: item placement', () => {
  interface Item { kind: string; what: string; x: number; z: number; r: number; rect?: { fx: number; fz: number; hl: number; hw: number } }
  const items: Item[] = [];
  const pos = new THREE.Vector3();
  const place = (branch: number, s: number, u: number): THREE.Vector3 => spline.positionAt(branch, s, u, 0, pos);
  // Footprints in plan: pickups and hazards ~1.5 m, obstacles their radius, destructibles half their width, ramps their wedge.
  layout.pickups.forEach((p, i) => {
    if ((p.h ?? 0) >= 2.5) return; // floating above the water: nothing to hit
    place(p.branch, p.s, p.u);
    items.push({ kind: 'pickup', what: `pickup[${i}] ${p.kind} b${p.branch} s${p.s}`, x: pos.x, z: pos.z, r: 1.5 });
  });
  layout.hazards.forEach((h, i) => {
    place(h.branch, h.s, h.u);
    items.push({ kind: 'hazard', what: `hazard[${i}] ${h.kind} s${h.s} u${h.u}`, x: pos.x, z: pos.z, r: 1.5 });
  });
  layout.obstacles.forEach((o, i) => {
    place(o.branch, o.s, o.u);
    items.push({ kind: 'obstacle', what: `obstacle[${i}] ${o.kind} b${o.branch} s${o.s} u${o.u}`, x: pos.x, z: pos.z, r: o.radius });
  });
  layout.destructibles.forEach((d, i) => {
    place(d.branch, d.s, d.u);
    items.push({ kind: 'destructible', what: `destructible[${i}] ${d.kind} b${d.branch} s${d.s} u${d.u}`, x: pos.x, z: pos.z, r: Math.max(d.width, d.depth) / 2 });
  });
  layout.ramps.forEach((r, i) => {
    const q2 = at(r.s, r.u, r.branch);
    const hx = Math.hypot(q2.tx, q2.tz);
    const a = -(r.yawDeg ?? 0) * (Math.PI / 180);
    const bx = q2.tx / hx;
    const bz = q2.tz / hx;
    const fx = bx * Math.cos(a) + bz * Math.sin(a);
    const fz = -bx * Math.sin(a) + bz * Math.cos(a);
    place(r.branch, r.s, r.u);
    items.push({ kind: 'ramp', what: `ramp[${i}] ${r.kind} b${r.branch} s${r.s} u${r.u}`, x: pos.x, z: pos.z, r: 0, rect: { fx, fz, hl: r.length / 2, hw: r.width / 2 } });
  });

  const overlap = (a: Item, b: Item): boolean => {
    if (a.rect && b.rect) return Math.hypot(a.x - b.x, a.z - b.z) < Math.max(a.rect.hl, a.rect.hw) + Math.max(b.rect.hl, b.rect.hw);
    const [rc, c] = a.rect ? [a, b] : b.rect ? [b, a] : [null, null];
    if (rc && c) {
      const dx = c.x - rc.x;
      const dz = c.z - rc.z;
      const along = Math.abs(dx * rc.rect!.fx + dz * rc.rect!.fz);
      const across = Math.abs(dx * -rc.rect!.fz + dz * rc.rect!.fx);
      return along < rc.rect!.hl + c.r && across < rc.rect!.hw + c.r;
    }
    return Math.hypot(a.x - b.x, a.z - b.z) < a.r + b.r + 0.5;
  };

  it('keeps pickups, hazards, obstacles, destructibles and ramps of different kinds off each other', () => {
    const bad: string[] = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!;
        const b = items[j]!;
        if (a.kind === b.kind) continue; // like with like is the author's call (e.g. staggered baffle blocks)
        if (overlap(a, b)) bad.push(`${a.what}  x  ${b.what}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('does not stack two hazards or two pickups on the same spot either', () => {
    const bad: string[] = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!;
        const b = items[j]!;
        if (a.kind !== b.kind || (a.kind !== 'pickup' && a.kind !== 'hazard')) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 3) bad.push(`${a.what}  x  ${b.what}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
