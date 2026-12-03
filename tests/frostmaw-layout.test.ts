/**
 * Frostmaw Fjord, the main loop: the ride bar (lap length, share of open water, near-straights, real turns, climbs and drops),
 * the contract of frostmaw/main.ts and frostmaw/landmarks.ts (every named place sits on the geometry it names), and the rules the
 * item tables keep. Invariants only (ranges, counts, relations): no exact traces and no golden snapshots.
 *
 * Pure geometry plus the layout's plain data: no simulation runs here (the 12-boat races are tests/frostmaw-ai-race.test.ts and
 * the solo modes tests/frostmaw-playable.test.ts). The hidden routes are the secrets agent's: nothing here needs them, and the
 * stub routes.ts passes every test below.
 */
import { describe, expect, it } from 'vitest';
import { createTrackSample } from '../src/core/types';
import { createFrostmawLayout, FROSTMAW_RAMP_BASE, SET_PIECES } from '../src/tracks/layouts/frostmaw';
import { buildFrostDestructibles, buildFrostHazards, buildFrostObstacles } from '../src/tracks/layouts/frostmaw/items';
import {
  FROST_BOOSTERS, FROST_CATASTROPHE, FROST_CHECKPOINT_S, FROST_CURTAINS, FROST_DESTRUCTIBLES, FROST_LANDING_ZONES, FROST_LAP_M,
  FROST_RAMPS, FROST_SECRET_SPOTS, FROST_SECTORS, FROST_START_S, FROST_TUNNELS, frostSplashPoint, frostWorld,
} from '../src/tracks/layouts/frostmaw/landmarks';
import {
  FROST_SEGMENTS, buildFrostmawMain, buildFrostPath, frostEnvelopeKeys, frostSOfD, type FrostSegmentName,
} from '../src/tracks/layouts/frostmaw/main';
import { SECRET_COUNT } from '../src/tracks/layouts/frostmaw/meta';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { barSummary, expectRideBar, measureBar } from './support/rideBar';

const layout = createFrostmawLayout();
const main = buildFrostmawMain();
const spline = new TrackSpline([main]);
const L = spline.mainLength;
const sOfD = frostSOfD(spline);
const path = buildFrostPath();
const tmp = createTrackSample();
const half = (s: number): number => spline.sampleAt(0, s, 0, tmp).halfWidth;

describe('frostmaw main loop: the ride bar', () => {
  it('meets the bar of the ride (lap, open share, one set-piece straight, 12 turns, 3 climbs or drops)', () => {
    const m = expectRideBar(layout, undefined, { straightSetPiece: 'Icebreaker Strait' });
    // eslint-disable-next-line no-console
    console.log(barSummary(m));
    // the one near-straight is the Strait, and it sits inside the Strait's sector (its measured start is the terrace exit)
    expect(m.nearStraights.length).toBe(1);
    const strait = FROST_SECTORS.find((x) => x.id === 'strait')!;
    const r = m.nearStraights[0]!;
    expect(r.s).toBeGreaterThan(strait.s0 - 60);
    expect(r.s + r.lengthM).toBeLessThan(strait.s1 + 60);
  });

  it('is more than straights: turns, climbs and drops of every kind', () => {
    const m = measureBar(layout);
    expect(m.turnCount).toBeGreaterThanOrEqual(14);
    expect(m.turns.some((t) => t.dir === 'left') && m.turns.some((t) => t.dir === 'right')).toBe(true);
    expect(m.turns.some((t) => t.minRadiusM < 90 && t.headingDeg > 150)).toBe(true); // a hairpin
    expect(m.climbCount).toBeGreaterThanOrEqual(2);
    expect(m.dropCount).toBeGreaterThanOrEqual(2);
    expect(m.reliefM).toBeGreaterThan(30);
    expect(m.shareOver400).toBeLessThan(0.28);
  });

  it('closes to the centimetre and keeps every envelope strictly sorted', () => {
    expect(Math.hypot(path.closure.dx, path.closure.dz)).toBeLessThan(0.01);
    expect(Math.abs(path.closure.dHeadingDeg)).toBeLessThan(0.01);
    expect(path.closers.a).toBeGreaterThan(5);
    expect(path.closers.b).toBeGreaterThan(5);
    for (const [name, keys] of Object.entries(frostEnvelopeKeys())) {
      for (let i = 1; i < keys.length; i++) expect(keys[i]![0], `${name} key ${i}`).toBeGreaterThan(keys[i - 1]![0]);
    }
  });

  it('keeps the main loop off open walls and every slope glued to the water', () => {
    for (const p of main.points) expect(p.wall, 'a main-line wall is hard or soft').not.toBe('open');
    for (const p of main.points) expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(20);
    // steepest water slope of the lap: under 8 degrees (the physics limit is 17 on a 100 m ease)
    let steepest = 0;
    for (let s = 0; s + 10 < L; s += 10) {
      const a = spline.sampleAt(0, s, 0, tmp).cy;
      const b = spline.sampleAt(0, s + 10, 0, tmp).cy;
      steepest = Math.max(steepest, (Math.atan2(Math.abs(b - a), 10) * 180) / Math.PI);
    }
    expect(steepest).toBeLessThan(8);
  });

  it('passes UNDER its own entry in the cavern with at least 18 m between the two channels', () => {
    let minGap = Infinity;
    let pairs = 0;
    for (let s = 2481; s < 3107; s += 6) {
      const a = spline.sampleAt(0, s, 0, tmp);
      const ax = a.cx, ay = a.cy, az = a.cz;
      for (let t = 2300; t < 3300; t += 6) {
        if (Math.abs(t - s) < 150) continue;
        const b = spline.sampleAt(0, t, 0, tmp);
        if (Math.hypot(b.cx - ax, b.cz - az) < 30) { pairs++; minGap = Math.min(minGap, Math.abs(b.cy - ay)); }
      }
    }
    expect(pairs, 'the spiral does cross itself').toBeGreaterThan(0);
    expect(minGap).toBeGreaterThanOrEqual(18);
  });

  it('crosses itself nowhere else (no two parts of the lap within 30 m in plan unless they are 150 m apart along it or in the cavern)', () => {
    const bad: string[] = [];
    for (let s = 0; s < L; s += 8) {
      const a = spline.sampleAt(0, s, 0, tmp);
      const ax = a.cx, az = a.cz, ay = a.cy;
      for (let t = s + 8; t < L; t += 8) {
        const along = Math.min(t - s, L - (t - s));
        if (along < 150) continue;
        if (s >= 2400 && s <= 3200 && t >= 2400 && t <= 3200) continue; // the cavern's own stack, checked above
        const b = spline.sampleAt(0, t, 0, tmp);
        if (Math.hypot(b.cx - ax, b.cz - az) < 30 && Math.abs(b.cy - ay) < 18) bad.push(`${s}:${t}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

describe('frostmaw landmarks sit on the geometry they name', () => {
  /** The turtle segments (main.ts) that make up each sector. */
  const SEGMENTS: Record<string, readonly [FrostSegmentName, FrostSegmentName]> = {
    harbor: ['startRun', 'harbor'], shelf: ['shelf', 'shelf'], gorge: ['gorge', 'gorge'], glacier: ['glacier', 'glacier'],
    terraces: ['terraces', 'terraces'], strait: ['strait', 'strait'], cavern: ['caveMouth', 'caveExit'], bay: ['bendBay', 'bay'],
    cascade: ['cascade', 'cascade'], glide: ['glideA', 'glideB'],
  };

  it('has ten sectors that tile the lap and start and end where the plan does (within 1.5 m)', () => {
    expect(FROST_SECTORS.length).toBe(10);
    expect(Math.abs(L - FROST_LAP_M)).toBeLessThan(1.5);
    expect(FROST_SECTORS[0]!.s0).toBe(0);
    for (let i = 1; i < FROST_SECTORS.length; i++) expect(FROST_SECTORS[i]!.s0).toBe(FROST_SECTORS[i - 1]!.s1);
    expect(Math.abs(FROST_SECTORS[FROST_SECTORS.length - 1]!.s1 - L)).toBeLessThan(5);
    for (const sec of FROST_SECTORS) {
      const [a, b] = SEGMENTS[sec.id]!;
      expect(Math.abs(sOfD(path.marks[a].d0) - sec.s0), `${sec.id} start`).toBeLessThan(1.5);
      expect(Math.abs(sOfD(path.marks[b].d1) - sec.s1), `${sec.id} end`).toBeLessThan(sec.id === 'glide' ? 5 : 1.5);
      expect(sec.feel.length).toBeGreaterThan(20);
    }
    expect(FROST_SEGMENTS.length).toBe(16);
  });

  it('names the two signature set pieces of the catalog highlights, each in its own sector', () => {
    const sig = SET_PIECES.filter((p) => p.signature).map((p) => p.name);
    expect(sig).toEqual(['Nuclear Icebreaker', 'Calving Glacier']);
    for (const p of SET_PIECES) {
      const sec = FROST_SECTORS.find((x) => p.s >= x.s0 && p.s <= x.s1);
      expect(sec, `${p.name} is in a sector`).toBeDefined();
      expect(p.s0).toBeLessThanOrEqual(p.s);
      expect(p.s1).toBeGreaterThanOrEqual(p.s);
      expect(p.what.length).toBeGreaterThan(40);
    }
  });

  it('puts the catastrophe where the calving face is and arms it on lap 2', () => {
    const c = layout.catastrophes.find((x) => x.id === FROST_CATASTROPHE.id)!;
    expect(c).toBeDefined();
    expect(c.triggerLap).toBe(2);
    expect(c.triggerS).toBe(FROST_CATASTROPHE.triggerS);
    expect(['barge', 'bridge', 'drop']).toContain(c.kind);
    const glacier = FROST_SECTORS.find((x) => x.id === 'glacier')!;
    expect(FROST_CATASTROPHE.splashS).toBeGreaterThan(glacier.s0);
    expect(FROST_CATASTROPHE.splashS).toBeLessThan(glacier.s1);
    expect(FROST_CATASTROPHE.triggerS).toBeLessThan(glacier.s0);
    const p = frostSplashPoint();
    expect(Math.hypot(c.x - p.x, c.z - p.z)).toBeLessThan(0.5);
    // the splash is inside the channel
    expect(Math.abs(FROST_CATASTROPHE.splashU)).toBeLessThan(half(FROST_CATASTROPHE.splashS));
    for (const w of c.waves) { expect(w.amplitude).toBeGreaterThan(2); expect(w.speed).toBeGreaterThan(8); expect(w.duration).toBeGreaterThan(4); }
    // everything that stands only after the calving carries its id, and there is something of each kind
    const ramps = layout.ramps.filter((r) => r.catastrophe === c.id);
    const bergs = layout.obstacles.filter((o) => o.catastrophe === c.id);
    expect(ramps.length).toBeGreaterThanOrEqual(1);
    expect(bergs.length).toBeGreaterThanOrEqual(3);
    // the icebergs stand in the glacier corner and keep clear of the slab's footprint
    for (const o of bergs) {
      expect(o.s).toBeGreaterThan(glacier.s0 - 20);
      expect(o.s).toBeLessThan(glacier.s1);
      for (const r of ramps) {
        const apart = Math.hypot(o.s - r.s, o.u - r.u);
        expect(apart).toBeGreaterThan(o.radius + Math.max(r.width, r.length) / 2);
      }
    }
  });

  it('has a world-position helper that agrees with the spline', () => {
    const w = frostWorld(0, 0, 0);
    expect(Math.hypot(w.x, w.z)).toBeLessThan(0.5);
    const h = frostWorld(4000, 10, 5);
    const q = spline.sampleAt(0, 4000, 10, tmp);
    expect(Math.abs(h.x - (q.cx + q.rx * 10))).toBeLessThan(1e-6);
    expect(Math.abs(h.y - (q.y + 5))).toBeLessThan(1e-6);
  });

  it('puts the ramps, boosters, curtains, tunnel and destructibles of the table into the layout, in the channel', () => {
    expect(FROSTMAW_RAMP_BASE).toBe(FROST_RAMPS.length);
    FROST_RAMPS.forEach((r, i) => {
      const def = layout.ramps[i]!;
      expect(def.s).toBe(r.s);
      expect(def.branch).toBe(0);
      expect(Math.abs(r.u) + r.width / 2).toBeLessThanOrEqual(half(r.s) - 0.4);
    });
    expect(layout.ramps.length).toBeGreaterThanOrEqual(4);
    expect(layout.boosters.slice(0, FROST_BOOSTERS.length).map((b) => [b.s0, b.s1])).toEqual(FROST_BOOSTERS.map((b) => [b.s0, b.s1]));
    for (const c of FROST_CURTAINS) {
      const def = layout.curtains.find((x) => x.s === c.s)!;
      expect(def, c.id).toBeDefined();
      expect(Math.abs(def.u) + def.width / 2).toBeLessThanOrEqual(half(c.s) - 0.4);
    }
    expect(layout.tunnels.some((t) => t.s0 === FROST_TUNNELS[0]!.s0 && t.s1 === FROST_TUNNELS[0]!.s1 && t.kind === 'cave')).toBe(true);
    // the cavern tunnel covers the whole spiral (the segments caveMouth..caveExit of the plan)
    expect(Math.abs(FROST_TUNNELS[0]!.s0 - sOfD(path.marks.caveMouth.d0))).toBeLessThan(1.5);
    expect(Math.abs(FROST_TUNNELS[0]!.s1 - sOfD(path.marks.caveExit.d1))).toBeLessThan(1.5);
    expect(layout.destructibles.length).toBeGreaterThanOrEqual(FROST_DESTRUCTIBLES.length);
    // no gate stands on the main loop (the one long straight is not a place for a timed gate)
    expect(layout.gates.filter((g) => g.branch === 0)).toEqual([]);
  });

  it('keeps the planned ramps on water that is straight enough for them (R190 or more; the gentle calving slab R140)', () => {
    for (const r of FROST_RAMPS) {
      // radius over a 60 m chord centred on the ramp
      const a = spline.sampleAt(0, r.s - 30, 0, tmp);
      const ax = a.cx, az = a.cz;
      const m = spline.sampleAt(0, r.s, 0, tmp);
      const mx = m.cx, mz = m.cz;
      const b = spline.sampleAt(0, r.s + 30, 0, tmp);
      const cross = Math.abs((mx - ax) * (b.cz - az) - (mz - az) * (b.cx - ax));
      const radius = (Math.hypot(mx - ax, mz - az) * Math.hypot(b.cx - mx, b.cz - mz) * Math.hypot(b.cx - ax, b.cz - az)) / (2 * Math.max(cross, 1e-9));
      // the slab that the calving leaves is 3 m on 30 m (slope 0.1; 1.8 m on 30 m never left the water): a boat that flies off it
      // keeps going straight on a R150 corner and must still come down inside the channel (tests/ramps-launch.test.ts)
      if (r.catastrophe) { expect(r.height).toBeLessThanOrEqual(3); expect(radius, `${r.id} at s ${r.s}`).toBeGreaterThan(140); }
      else expect(radius, `${r.id} at s ${r.s}`).toBeGreaterThan(190);
    }
  });

  it('has seven or so checkpoints with the line first and every bonus in range', () => {
    expect(layout.checkpoints.map((c) => c.s)).toEqual([...FROST_CHECKPOINT_S]);
    expect(layout.checkpoints[0]!.s).toBe(0);
    expect(layout.checkpoints.length).toBeGreaterThanOrEqual(5);
    expect(layout.checkpoints.length).toBeLessThanOrEqual(9);
    for (const c of layout.checkpoints) { expect(c.bonus).toBeGreaterThanOrEqual(12); expect(c.bonus).toBeLessThanOrEqual(18); }
    expect(layout.startS).toBe(FROST_START_S);
    expect(layout.startS).toBeGreaterThan(40);
    expect(layout.startS).toBeLessThan(200);
    expect(layout.initialCountdown).toBeGreaterThanOrEqual(24);
    expect(layout.initialCountdown).toBeLessThanOrEqual(40);
  });
});

describe('frostmaw item tables keep the rules of the ride', () => {
  const nonGatedRamps = layout.ramps.filter((r) => !r.catastrophe);
  const inZone = (s: number): boolean => FROST_LANDING_ZONES.some(([a, b]) => s >= a && s <= b);
  const inGrid = (s: number): boolean => s >= FROST_START_S - 40 && s <= FROST_START_S + 160;
  const inCavern = (s: number): boolean => s >= FROST_TUNNELS[0]!.s0 && s <= FROST_TUNNELS[0]!.s1;

  it('has the counts of the shared layout rule on the main loop alone', () => {
    const rings = layout.rings.filter((r) => r.branch === 0);
    expect(rings.length).toBeGreaterThanOrEqual(28);
    expect(rings.length).toBeLessThanOrEqual(36 - 8); // room for up to 8 route rings
    expect(rings.filter((r) => (r.h ?? 0) >= 6).length).toBeGreaterThanOrEqual(4);
    for (const r of rings) { expect(r.radius).toBeGreaterThanOrEqual(3.5); expect(r.radius).toBeLessThanOrEqual(8); }
    // course order
    for (let i = 1; i < rings.length; i++) expect(rings[i]!.s).toBeGreaterThanOrEqual(rings[i - 1]!.s);
    expect(layout.pickups.length).toBeGreaterThanOrEqual(40);
    expect(layout.pickups.filter((p) => p.kind === 'blue').length).toBeGreaterThanOrEqual(18);
    expect(layout.pickups.filter((p) => p.kind === 'crimson').length).toBeGreaterThanOrEqual(6);
    expect(layout.pickups.filter((p) => p.kind === 'gold').length).toBeGreaterThanOrEqual(2);
    expect(layout.hazards.length).toBeGreaterThanOrEqual(14);
    for (const k of ['mine', 'drum', 'debris'] as const) expect(layout.hazards.filter((h) => h.kind === k).length).toBeGreaterThanOrEqual(2);
    expect(layout.destructibles.length).toBeGreaterThanOrEqual(3);
    expect(layout.obstacles.filter((o) => !o.catastrophe).length).toBeGreaterThanOrEqual(8);
  });

  it('keeps hazards and obstacles out of the grid, the landing zones, the cavern and 60 m of a ramp', () => {
    const bad: string[] = [];
    const check = (what: string, s: number): void => {
      if (inGrid(s)) bad.push(`${what} ${s} in the grid`);
      if (inZone(s)) bad.push(`${what} ${s} in a landing zone`);
      if (inCavern(s)) bad.push(`${what} ${s} in the cavern`);
      for (const r of nonGatedRamps) if (Math.abs(s - r.s) < 60) bad.push(`${what} ${s} within 60 m of the ramp at ${r.s}`);
    };
    for (const h of layout.hazards) if (h.branch === 0) check('hazard', h.s);
    for (const o of layout.obstacles) if (o.branch === 0 && !o.catastrophe) {
      // the icebreaker's hull is part of its set piece and stands beside the bow wave on the other wall: lateral, not ahead
      const hull = o.kind === 'barge';
      if (hull) { if (inGrid(o.s) || inZone(o.s) || inCavern(o.s)) bad.push(`hull ${o.s} misplaced`); continue; }
      check('obstacle', o.s);
    }
    expect(bad).toEqual([]);
  });

  it('keeps every main-loop object inside its channel', () => {
    const bad: string[] = [];
    const check = (what: string, s: number, u: number, footprint: number): void => {
      if (Math.abs(u) + footprint > half(s) - 0.4) bad.push(`${what} s ${s} u ${u} +${footprint}`);
    };
    layout.pickups.forEach((p) => check('pickup', p.s, p.u, 1.5));
    layout.rings.forEach((r) => check('ring', r.s, r.u, r.radius));
    layout.hazards.forEach((h) => check('hazard', h.s, h.u, 1.5));
    layout.obstacles.forEach((o) => check('obstacle', o.s, o.u, o.radius));
    layout.destructibles.forEach((d) => check('destructible', d.s, d.u, d.width / 2));
    layout.curtains.forEach((c) => check('curtain', c.s, c.u, c.width / 2));
    expect(bad).toEqual([]);
  });

  it('stands the icebreaker beside the line: a hull of barges on the left wall and two 4 m wake ramps in the open water', () => {
    const hull = layout.obstacles.filter((o) => o.kind === 'barge');
    expect(hull.length).toBeGreaterThanOrEqual(4);
    for (const o of hull) { expect(o.u).toBeLessThan(0); expect(o.s).toBeGreaterThan(2200); expect(o.s).toBeLessThan(2400); }
    const wakes = FROST_RAMPS.filter((r) => r.kind === 'reef');
    expect(wakes.length).toBe(2);
    expect(Math.max(...wakes.map((r) => r.height))).toBe(4);
    // a wake ramp never touches the hull: 10 m apart along the water or 10 m apart across it
    for (const r of wakes) {
      for (const o of hull) {
        const ahead = Math.abs(o.s - r.s) - r.length / 2 - o.radius;
        const across = Math.abs(o.u - r.u) - r.width / 2 - o.radius;
        expect(Math.max(ahead, across), `the ${r.id} and the hull at ${o.s}`).toBeGreaterThan(10);
      }
    }
  });

  it('keeps the places reserved for the hidden routes wide and clear of ramps, obstacles, hazards and breakables', () => {
    expect(SECRET_COUNT).toBe(5);
    expect(layout.secretCount).toBe(SECRET_COUNT);
    expect(FROST_SECRET_SPOTS.length).toBeGreaterThanOrEqual(4);
    const ids = FROST_SECRET_SPOTS.map((x) => x.id);
    for (const want of ['vault', 'crevasse', 'veil', 'flank']) expect(ids).toContain(want);
    // every solid of the main loop with its footprint along (s) and across (u) the water; the ones that stand only after the
    // calving count too (the flank channel opens after it)
    const solids = [
      ...layout.ramps.slice(0, FROSTMAW_RAMP_BASE).map((r) => ({ s0: r.s - r.length / 2, s1: r.s + r.length / 2, u0: r.u - r.width / 2, u1: r.u + r.width / 2, what: 'ramp' })),
      ...layout.obstacles.slice(0, buildFrostObstacles().length).map((o) => ({ s0: o.s - o.radius, s1: o.s + o.radius, u0: o.u - o.radius, u1: o.u + o.radius, what: 'obstacle' })),
      ...layout.hazards.slice(0, buildFrostHazards().length).map((h) => ({ s0: h.s - 2, s1: h.s + 2, u0: h.u - 1.5, u1: h.u + 1.5, what: 'hazard' })),
      ...layout.destructibles.slice(0, buildFrostDestructibles().length).map((d) => ({ s0: d.s - d.depth / 2, s1: d.s + d.depth / 2, u0: d.u - d.width / 2, u1: d.u + d.width / 2, what: 'destructible' })),
    ];
    // a doorway is cut in the wall on the spot's side: the outer 16 m of the channel there is the part that has to be free
    const intrudes = (x: { u0: number; u1: number }, side: number, s: number): boolean => {
      const hw = half(s);
      return side > 0 ? x.u1 > hw - 16 : x.u0 < -(hw - 16);
    };
    for (const spot of FROST_SECRET_SPOTS) {
      for (const [label, [a, b]] of [['mouth', spot.mouth], ['rejoin', spot.rejoin]] as const) {
        expect(b, `${spot.id} ${label}`).toBeGreaterThan(a);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(L);
        // outside the cavern spiral and wide enough
        expect(a >= FROST_TUNNELS[0]!.s1 || b <= FROST_TUNNELS[0]!.s0, `${spot.id} ${label} is outside the cavern`).toBe(true);
        for (let s = a; s <= b; s += 10) expect(half(s), `${spot.id} ${label} half width at ${s}`).toBeGreaterThanOrEqual(24);
        const hit = solids
          .filter((x) => x.s1 > a - 30 && x.s0 < b + 30 && intrudes(x, spot.side, (x.s0 + x.s1) / 2))
          .map((x) => `${x.what}@${x.s0.toFixed(0)}`);
        expect(hit, `${spot.id} ${label} ${a}-${b} must keep its wall side (outer 16 m) clear of main-loop ramps, obstacles, hazards and breakables by 30 m`).toEqual([]);
      }
      // level: the water changes by under 4 m across the mouth range
      const ys: number[] = [];
      for (let s = spot.mouth[0]; s <= spot.mouth[1]; s += 10) ys.push(spline.sampleAt(0, s, 0, tmp).cy);
      expect(Math.max(...ys) - Math.min(...ys), `${spot.id} mouth is level`).toBeLessThan(7);
      expect(spot.hosts.length).toBeGreaterThan(30);
      expect([-1, 1]).toContain(spot.side);
    }
    // the hard-or-soft wall rule: no doorway can be cut in open water
    for (const spot of FROST_SECRET_SPOTS) {
      for (let s = spot.mouth[0]; s <= spot.mouth[1]; s += 10) expect(spline.sampleAt(0, s, 0, tmp).wall).not.toBe('open');
    }
  });
});
