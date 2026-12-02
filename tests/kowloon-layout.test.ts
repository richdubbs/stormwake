/**
 * KOWLOON DELUGE as a ride: the geometry of the main loop and the numbers landmarks.ts shares with everyone.
 *
 * Invariants only (no golden snapshots): the ride bar (lap length, open share, the one set-piece straight, turns, climbs and
 * drops), a closed loop whose three free straights stay long enough, sorted envelope keys, every sector boundary and stack
 * within 2 m of the geometry it names, the named set pieces, and the spots kept clear for the hidden routes.
 */
import { describe, expect, it } from 'vitest';
import { createKowloonLayout, SET_PIECES } from '../src/tracks/layouts/kowloon';
import {
  CATASTROPHE, KOWLOON_LAP_M, KOWLOON_RIDES, KOWLOON_STACKS, kowloonWorldAt, RAMP_SPOTS, SECRET_SPOTS,
} from '../src/tracks/layouts/kowloon/landmarks';
import {
  buildKowloonMain, buildKowloonPath, kowloonEnvelopeKeys, kowloonSOfD, KOWLOON_SEGMENTS,
} from '../src/tracks/layouts/kowloon/main';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { createTrackSample } from '../src/core/types';
import { barSummary, expectRideBar } from './support/rideBar';

/** How far a written landmark may sit from the geometry it names, m. */
const PIN_M = 2;

describe('kowloon main loop', () => {
  const path = buildKowloonPath();
  const main = buildKowloonMain();
  const spline = new TrackSpline([main]);
  const sOfD = kowloonSOfD(spline);
  const layout = createKowloonLayout();

  it('closes: the loop ends where and how it starts, and no free straight is squeezed', () => {
    expect(Math.hypot(path.closure.dx, path.closure.dz)).toBeLessThan(0.05);
    expect(Math.abs(path.closure.dHeadingDeg)).toBeLessThan(0.01);
    for (const k of ['A', 'B', 'C'] as const) expect(path.free[k], `free straight ${k}`).toBeGreaterThan(20);
    expect(main.closed).toBe(true);
    expect(main.kind).toBe('main');
  });

  it('holds the ride bar: lap, open share, one set-piece straight, turns, climbs and drops', () => {
    const bar = expectRideBar(layout, undefined, { straightSetPiece: 'Neon Boulevard' });
    console.log(barSummary(bar));
    expect(Math.abs(bar.lengthM - TRACK_BY_ID.kowloon.lengthM) / TRACK_BY_ID.kowloon.lengthM).toBeLessThanOrEqual(0.02);
    // a margin on the limits that the bar only asks for at the edge, so a later tweak does not slip onto the line
    expect(bar.shareOver400).toBeLessThan(0.27);
    expect(bar.turnCount).toBeGreaterThanOrEqual(14);
    expect(bar.nearStraights.length).toBe(1);
    expect(bar.nearStraights[0]!.lengthM).toBeLessThan(450);
    // the one near-straight is the Neon Boulevard across the start line
    const near = bar.nearStraights[0]!;
    const sNear = near.s;
    expect(sNear > spline.mainLength - 120 || sNear < 360, `the near-straight at ${sNear.toFixed(0)} m is the boulevard`).toBe(true);
    expect(bar.climbCount + bar.dropCount).toBeGreaterThanOrEqual(4);
  });

  it('keeps the envelope keys strictly sorted (pchip divides by the spacing)', () => {
    for (const [name, keys] of Object.entries(kowloonEnvelopeKeys())) {
      for (let i = 1; i < keys.length; i++) {
        expect(keys[i]![0], `${name} key ${i}`).toBeGreaterThan(keys[i - 1]![0]);
      }
    }
  });

  it('keeps the main water wide enough for twelve boats and never steeper than the engine likes', () => {
    const tmp = createTrackSample();
    let minW = Infinity;
    let maxUp = 0;
    let maxDown = 0;
    for (let s = 5; s < spline.mainLength - 5; s += 5) {
      const q = spline.sampleAt(0, s, 0, tmp);
      minW = Math.min(minW, q.halfWidth);
      const y0 = spline.sampleAt(0, s - 5, 0, tmp).cy;
      const y1 = spline.sampleAt(0, s + 5, 0, tmp).cy;
      maxUp = Math.max(maxUp, (y1 - y0) / 10);
      maxDown = Math.min(maxDown, (y1 - y0) / 10);
    }
    expect(minW).toBeGreaterThanOrEqual(14.5);
    expect(maxUp).toBeLessThan(0.23);
    expect(maxDown).toBeGreaterThan(-0.23);
    // the lap ends level, so the start line is not a crest
    const yStart = spline.sampleAt(0, 0, 0, tmp).cy;
    const yEnd = spline.sampleAt(0, spline.mainLength - 1, 0, tmp).cy;
    expect(Math.abs(yEnd - yStart)).toBeLessThan(0.3);
  });

  it('pins the written landmarks to the geometry they name', () => {
    expect(Math.abs(spline.mainLength - KOWLOON_LAP_M)).toBeLessThan(PIN_M);
    // 16 rides, each starting where the last ends, the first at 0, the last ending at the start of the finalRun
    expect(KOWLOON_RIDES[0]!.s0).toBe(0);
    for (let i = 1; i < KOWLOON_RIDES.length; i++) expect(KOWLOON_RIDES[i]!.s0, KOWLOON_RIDES[i]!.id).toBe(KOWLOON_RIDES[i - 1]!.s1);
    const names = KOWLOON_SEGMENTS.map((s) => s.name as string);
    for (const r of KOWLOON_RIDES) {
      if (r.id === 'escalatorRise') continue; // starts 90 m inside the station arc (the climb leads the stairs), pinned below
      const from = path.marks[r.from as keyof typeof path.marks];
      const to = path.marks[r.to as keyof typeof path.marks];
      expect(names, r.id).toContain(r.from);
      expect(Math.abs(sOfD(from.d0) - r.s0), `${r.id} start`).toBeLessThan(PIN_M);
      // the hall ends where the climb begins, 90 m before the `stairs` segment (pinned below)
      if (r.id === 'floodedConcourse') continue;
      expect(Math.abs(sOfD(to.d1) - r.s1), `${r.id} end`).toBeLessThan(PIN_M);
    }
    const stairs = path.marks.stairs;
    const rise = KOWLOON_RIDES.find((r) => r.id === 'escalatorRise')!;
    expect(Math.abs(sOfD(stairs.d0 - 90) - rise.s0)).toBeLessThan(PIN_M);
    expect(Math.abs(KOWLOON_RIDES.find((r) => r.id === 'floodedConcourse')!.s1 - rise.s0)).toBeLessThan(0.01);
    const last = KOWLOON_RIDES[KOWLOON_RIDES.length - 1]!;
    expect(Math.abs(sOfD(path.marks.finalRun.d0) - last.s1)).toBeLessThan(PIN_M);
  });

  it('puts the one stack where landmarks.ts says and at least 18 m clear', () => {
    const nodes = spline.samples(0);
    const L = spline.mainLength;
    let minDy = Infinity;
    for (let i = 0; i < nodes.length; i += 2) {
      for (let j = i + 1; j < nodes.length; j += 2) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        const ds = Math.min(Math.abs(a.s - b.s), L - Math.abs(a.s - b.s));
        if (ds < 160) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) > a.w + b.w - 1) continue;
        minDy = Math.min(minDy, Math.abs(a.y - b.y));
        const stack = KOWLOON_STACKS[0]!;
        const inUpper = (s: number): boolean => s >= stack.upper[0] - 40 && s <= stack.upper[1] + 40;
        const inLower = (s: number): boolean => s >= stack.lower[0] - 40 && s <= stack.lower[1] + 40;
        expect(
          (inUpper(a.s) && inLower(b.s)) || (inUpper(b.s) && inLower(a.s)),
          `unlisted stack at s ${a.s.toFixed(0)} / ${b.s.toFixed(0)}`,
        ).toBe(true);
      }
    }
    expect(minDy).toBeGreaterThanOrEqual(18);
    expect(Math.abs(minDy - KOWLOON_STACKS[0]!.gap)).toBeLessThan(1);
  });

  it('names the signature set pieces and the lap-3 catastrophe', () => {
    const names = SET_PIECES.map((p) => p.name);
    const want = ['Neon Boulevard', 'Flooded Metro Concourse', 'Freighter Deck Jump'];
    expect(want.filter((n) => names.includes(n)).length).toBeGreaterThanOrEqual(2);
    for (const p of SET_PIECES) expect(p.what.length).toBeGreaterThan(40);
    // the Atrium Skylight is a secret, never a set piece of the main loop
    expect(names.some((n) => /atrium/i.test(n))).toBe(false);
    expect(layout.catastrophes.map((c) => c.id)).toContain(CATASTROPHE.id);
    const c = layout.catastrophes.find((x) => x.id === CATASTROPHE.id)!;
    expect(c.triggerLap).toBe(3);
    expect(c.kind).toBe('bridge');
    expect(c.triggerS).toBeLessThan(CATASTROPHE.splashS);
    // wired like the Ironvale rail bridge: ramps and obstacles that stand only after it
    expect(layout.ramps.some((r) => r.catastrophe === c.id)).toBe(true);
    expect(layout.obstacles.some((o) => o.catastrophe === c.id)).toBe(true);
    // the splash point is on the main line at the splash s
    const at = kowloonWorldAt(CATASTROPHE.splashS);
    expect(Math.hypot(c.x - at.x, c.z - at.z)).toBeLessThan(1);
    expect(RAMP_SPOTS.length).toBeLessThanOrEqual(layout.ramps.length);
  });

  it('keeps the five secret spots wide, in range and clear of every main-loop device', () => {
    const tmp = createTrackSample();
    expect(SECRET_SPOTS.map((s) => s.id)).toEqual(['atriumSkylight', 'marketAlley', 'rainCulvert', 'garageShutter', 'monorailGap']);
    for (const spot of SECRET_SPOTS) {
      expect(spot.s1 - spot.s0, spot.id).toBeGreaterThanOrEqual(50);
      let lo = Infinity;
      let hi = -Infinity;
      let yLo = Infinity;
      let yHi = -Infinity;
      for (let s = spot.s0; s <= spot.s1; s += 4) {
        const q = spline.sampleAt(0, s, 0, tmp);
        lo = Math.min(lo, q.halfWidth); hi = Math.max(hi, q.halfWidth);
        yLo = Math.min(yLo, q.cy); yHi = Math.max(yHi, q.cy);
        expect(q.wall, `${spot.id} wall at ${s}`).toBe('hard');
      }
      expect(lo, `${spot.id} min half width`).toBeGreaterThanOrEqual(spot.halfWidth[0] - 0.8);
      expect(hi, `${spot.id} max half width`).toBeLessThanOrEqual(spot.halfWidth[1] + 0.8);
      expect(lo, `${spot.id} is wide`).toBeGreaterThanOrEqual(17);
      expect(yLo, `${spot.id} y`).toBeGreaterThanOrEqual(spot.y[0] - 0.8);
      expect(yHi, `${spot.id} y`).toBeLessThanOrEqual(spot.y[1] + 0.8);
      const inside = (s: number, pad = 0): boolean => s >= spot.s0 - pad && s <= spot.s1 + pad;
      const main = (b: number): boolean => b === 0;
      const all = [
        ...layout.ramps.filter((r) => main(r.branch)).map((r) => ({ what: 'ramp', s: r.s, pad: r.length / 2 })),
        ...layout.obstacles.filter((o) => main(o.branch) && !o.catastrophe).map((o) => ({ what: 'obstacle', s: o.s, pad: o.radius })),
        ...layout.hazards.filter((h) => main(h.branch)).map((h) => ({ what: 'hazard', s: h.s, pad: 2 })),
        ...layout.destructibles.filter((d) => main(d.branch)).map((d) => ({ what: 'smashable', s: d.s, pad: d.depth / 2 })),
        ...layout.curtains.filter((c) => main(c.branch)).map((c) => ({ what: 'curtain', s: c.s, pad: 1 })),
        ...layout.rings.filter((r) => main(r.branch)).map((r) => ({ what: 'ring', s: r.s, pad: 1 })),
      ];
      const bad = all.filter((x) => inside(x.s, x.pad)).map((x) => `${x.what}@${x.s.toFixed(0)}`);
      expect(bad, `${spot.id} must stay clear`).toEqual([]);
      for (const b of layout.boosters.filter((x) => main(x.branch))) {
        expect(b.s1 < spot.s0 || b.s0 > spot.s1, `${spot.id} vs booster ${b.s0}-${b.s1}`).toBe(true);
      }
    }
  });
});
