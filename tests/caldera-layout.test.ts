/**
 * CALDERA ABYSS: the geometry of the main loop and the landmarks every other agent anchors on. Invariants only (ranges, counts,
 * relations); no exact traces. The bar items 1 to 5 come from tests/support/rideBar.ts; the shared rules (corners, objects inside the
 * channel, checkpoints, pickups) are tests/tracks-layout.test.ts, run with STORMWAKE_READY=caldera.
 */
import { describe, expect, it } from 'vitest';
import { createTrackSample } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createCalderaLayout, SET_PIECES as ASSEMBLED_SET_PIECES } from '../src/tracks/layouts/caldera';
import {
  CALDERA_LAP_M, CALDERA_LIP_S, CALDERA_START_S, CATASTROPHE, SECRET_SPOTS, SECTORS, SET_PIECES, STRETCHES, calderaS, calderaWorld,
} from '../src/tracks/layouts/caldera/landmarks';
import { buildCalderaMain, buildCalderaPath, calderaEnvelopeKeys } from '../src/tracks/layouts/caldera/main';
import { SECRET_COUNT } from '../src/tracks/layouts/caldera/meta';
import { RAMP_INDEX } from '../src/tracks/layouts/caldera/items';
import { CALDERA_ROUTE_BRANCH, OBSIDIAN_SLAB, type CalderaRouteKey } from '../src/tracks/layouts/caldera/routes';
import { createRampPose } from '../src/tracks/ramps';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { barSummary, expectRideBar, measureBar, SET_PIECE_STRAIGHT_MAX_M } from './support/rideBar';

const layout = createCalderaLayout();
const spline = new TrackSpline(layout.branches);
const q = createTrackSample();

describe('caldera main loop: the ride bar', () => {
  it('holds items 1 to 5: length, openness, one set-piece straight, twelve turns, real relief', () => {
    const m = expectRideBar(layout, TRACK_BY_ID.caldera.lengthM, { straightSetPiece: 'Magma Falls Leap' });
    // The summary is what the job report quotes.
    console.log(barSummary(m));
    expect(m.laps).toBe(3);
    // The only near-straight is the Leap's, and it is not longer than the set-piece allowance with a margin for the next edit.
    expect(m.longestStraightM).toBeLessThanOrEqual(SET_PIECE_STRAIGHT_MAX_M - 30);
    const nearStraight = m.nearStraights[0];
    if (nearStraight) {
      // it runs through the finish line (the plateau and the grid are one straight) and ends at the first bend of the sweep
      const leap = SET_PIECES.find((p) => p.id === 'magmaFallsLeap')!;
      expect(nearStraight.s).toBeGreaterThanOrEqual(leap.s0 - 400);
    }
  });

  it('is varied: many turns of different sizes, both directions, and a real spread of heights', () => {
    const m = measureBar(layout);
    expect(m.turnCount).toBeGreaterThanOrEqual(14);
    expect(m.turns.some((t) => t.dir === 'left') && m.turns.some((t) => t.dir === 'right')).toBe(true);
    expect(m.turns.some((t) => t.headingDeg >= 180)).toBe(true); // the sweep and the whirlpool
    expect(m.reliefM).toBeGreaterThanOrEqual(40);
    expect(m.climbCount).toBeGreaterThanOrEqual(2);
    expect(m.dropCount).toBeGreaterThanOrEqual(2);
    // no stretch is flat for long: the water height changes by 8 m or more somewhere in every 1500 m window
    const step = 25;
    const ys: number[] = [];
    for (let s = 0; s < spline.mainLength; s += step) ys.push(spline.sampleAt(0, s, 0, q).y);
    const win = Math.round(1500 / step);
    for (let i = 0; i < ys.length; i++) {
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < win; k++) { const y = ys[(i + k) % ys.length]!; lo = Math.min(lo, y); hi = Math.max(hi, y); }
      if (hi - lo < 8) {
        // two stretches are flat on purpose: the opening (the grid, the sweep and the first bay at sea level) and the whirlpool basin
        // (level water, because the current, the width and the waves carry that stretch); nothing else may stay flat
        const start = i * step;
        const opening = start < 900 || start >= STRETCHES.leapFace.s1 - 100;
        const basin = start >= STRETCHES.cavernDeepDrop.s0 + 100 && start + 1500 <= SECTORS.basaltArchGauntlet.s0 + 300;
        expect(opening || basin, `a flat 1500 m window starting at s ${start}`).toBe(true);
      }
    }
  });
});

describe('caldera main loop: the plan', () => {
  it('closes to a hundredth of a metre and a hundredth of a degree, and the spline lap is the plan plus the climb', () => {
    const p = buildCalderaPath();
    expect(Math.abs(p.closure.dx)).toBeLessThan(0.01);
    expect(Math.abs(p.closure.dz)).toBeLessThan(0.01);
    expect(Math.abs(p.closure.dHeadingDeg)).toBeLessThan(0.01);
    expect(p.solved.fz).toBeGreaterThan(5);
    expect(p.solved.fx).toBeGreaterThan(20);
    expect(spline.mainLength).toBeGreaterThanOrEqual(p.lapPlanar);
    expect(spline.mainLength).toBeLessThan(p.lapPlanar + 40);
    expect(CALDERA_LAP_M).toBeCloseTo(spline.mainLength, 0);
  });

  it('keeps every envelope strictly sorted (a repeated key divides by zero in the monotone cubic)', () => {
    for (const [name, keys] of Object.entries(calderaEnvelopeKeys())) {
      for (let i = 1; i < keys.length; i++) expect(keys[i]![0], `${name} key ${i}`).toBeGreaterThan(keys[i - 1]![0]);
    }
  });

  it('is a closed main branch of finite points with a sane width, bank and spacing', () => {
    const main = buildCalderaMain();
    expect(main.kind).toBe('main');
    expect(main.closed).toBe(true);
    for (const p of main.points) {
      for (const v of [p.x, p.y, p.z, p.w]) expect(Number.isFinite(v)).toBe(true);
      expect(p.w).toBeGreaterThanOrEqual(14);
      expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(28);
    }
    for (let i = 0; i < main.points.length; i++) {
      const a = main.points[i]!, b = main.points[(i + 1) % main.points.length]!;
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      expect(d, `control point ${i} spacing`).toBeGreaterThan(5);
      expect(d, `control point ${i} spacing`).toBeLessThan(45);
    }
  });

  it('never runs two parts of the lap within 60 m of each other (width included) unless they are neighbours', () => {
    const pts: { s: number; x: number; z: number; w: number }[] = [];
    for (let s = 0; s < spline.mainLength; s += 10) {
      spline.sampleAt(0, s, 0, q);
      pts.push({ s, x: q.cx, z: q.cz, w: q.halfWidth });
    }
    let min = Infinity;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        let ds = Math.abs(pts[j]!.s - pts[i]!.s);
        ds = Math.min(ds, spline.mainLength - ds);
        if (ds < 300) continue;
        min = Math.min(min, Math.hypot(pts[i]!.x - pts[j]!.x, pts[i]!.z - pts[j]!.z) - pts[i]!.w - pts[j]!.w);
      }
    }
    expect(min).toBeGreaterThan(60);
  });
});

describe('caldera landmarks', () => {
  it('tiles the lap with eight sectors in course order', () => {
    const sectors = Object.values(SECTORS);
    expect(sectors.length).toBe(8);
    expect(sectors[0]!.s0).toBe(0);
    for (let i = 1; i < sectors.length; i++) expect(sectors[i]!.s0, sectors[i]!.name).toBeCloseTo(sectors[i - 1]!.s1, 0);
    expect(sectors[sectors.length - 1]!.s1).toBeCloseTo(CALDERA_LAP_M, 0);
    for (const s of sectors) {
      expect(s.s1).toBeGreaterThan(s.s0);
      expect(s.feel.length).toBeGreaterThan(30);
    }
    for (const [k, v] of Object.entries(STRETCHES)) expect(v.s1, k).toBeGreaterThan(v.s0);
  });

  it('names four set pieces, exported from both files, each inside its sector', () => {
    expect(SET_PIECES.map((p) => p.id).sort()).toEqual(['geyserBay', 'magmaFallsLeap', 'magmaTubeCavern', 'whirlpoolSlingshot']);
    expect(ASSEMBLED_SET_PIECES).toBe(SET_PIECES);
    for (const p of SET_PIECES) {
      expect(p.s, p.name).toBeGreaterThanOrEqual(p.s0);
      expect(p.s, p.name).toBeLessThanOrEqual(p.s1);
      expect(p.what.length, p.name).toBeGreaterThan(40);
    }
    expect(CALDERA_LIP_S).toBeGreaterThan(SECTORS.lavaFallsApproach.s0);
    expect(CALDERA_LIP_S).toBeLessThan(CALDERA_LAP_M - 250);
  });

  it('starts the grid with a straight run, on level water, before the first bend', () => {
    expect(layout.startS).toBe(CALDERA_START_S);
    expect(layout.startS).toBeGreaterThan(40);
    expect(layout.startS).toBeLessThan(200);
    expect(SECTORS.emberSweep.s0 - layout.startS).toBeGreaterThanOrEqual(50);
    const g = calderaWorld(layout.startS);
    expect(g.y).toBeCloseTo(0, 1);
    expect(Math.abs(g.heading)).toBeLessThan(0.02); // north
  });

  it('puts the lap-2 catastrophe in the whirlpool, on lap 2, armed in the cavern mouth', () => {
    expect(layout.catastrophes.some((c) => c.id === CATASTROPHE.id && c.triggerLap === 2)).toBe(true);
    const c = layout.catastrophes.find((x) => x.id === CATASTROPHE.id)!;
    expect(c.waves.length).toBeGreaterThanOrEqual(2);
    expect(c.waves.some((w) => w.shape === 'ring')).toBe(true);
    expect(CATASTROPHE.triggerS).toBeGreaterThan(SECTORS.magmaTubeCavern.s1 - 60);
    expect(CATASTROPHE.triggerS).toBeLessThan(SECTORS.whirlpoolSlingshot.s0 + 120);
    expect(CATASTROPHE.splash.s).toBeGreaterThan(SECTORS.whirlpoolSlingshot.s0);
    expect(CATASTROPHE.splash.s).toBeLessThan(SECTORS.whirlpoolSlingshot.s1);
    // the splash point lies on the water of the whirlpool rim
    // (asked from the main loop: the rig's hidden route leaves from this very rim, so a cursor-less nearest-branch search may answer with it)
    const at = spline.project(c.x, c.y, c.z, { branch: 0, s: CATASTROPHE.splash.s, mainS: CATASTROPHE.splash.s }, createTrackSample());
    expect(at.branch).toBe(0);
    expect(Math.abs(at.s - CATASTROPHE.splash.s)).toBeLessThan(40);
    expect(Math.abs(at.u)).toBeLessThan(at.halfWidth);
  });

  it('keeps calderaWorld on the spline: the centreline, an offset and a height', () => {
    for (const s of [0, 700, 1500, 3000, 4800, CALDERA_LAP_M - 1]) {
      const w = calderaWorld(s);
      const c = spline.sampleAt(0, s, 0, createTrackSample());
      expect(w.x).toBeCloseTo(c.cx, 3);
      expect(w.z).toBeCloseTo(c.cz, 3);
      const off = calderaWorld(s, 10, 3);
      expect(Math.hypot(off.x - w.x, off.z - w.z)).toBeCloseTo(10, 1);
      expect(off.y).toBeGreaterThan(w.y + 2.5 - 10 * Math.abs(c.bankTan));
    }
    expect(calderaS('plateau', 0)).toBeGreaterThan(calderaS('gauntA', 0));
    expect(calderaS('grid', 1)).toBeCloseTo(SECTORS.emberSweep.s0, 0);
  });
});

describe('caldera hidden-route sites', () => {
  it('lists the five kinds of the brief, each wide and level at both ends', () => {
    expect(SECRET_SPOTS.map((s) => s.id).sort()).toEqual(['geyserLedge', 'lavaTubeSkip', 'obsidianWall', 'steamVentGate', 'toppledRigSpur']);
    expect(new Set(SECRET_SPOTS.map((s) => s.kind)).size).toBe(5);
    expect(SECRET_COUNT).toBe(SECRET_SPOTS.length);
    for (const spot of SECRET_SPOTS) {
      for (const [label, r] of [['mouth', spot.mouth], ['rejoin', spot.rejoin]] as const) {
        expect(r.s1, `${spot.id} ${label}`).toBeGreaterThan(r.s0 + 40);
        expect(r.s0, `${spot.id} ${label}`).toBeGreaterThanOrEqual(0);
        expect(r.s1, `${spot.id} ${label}`).toBeLessThanOrEqual(CALDERA_LAP_M - 300); // never the finish
        let lo = Infinity, hi = -Infinity, wMin = Infinity;
        for (let s = r.s0; s <= r.s1; s += 5) {
          const c = spline.sampleAt(0, s, 0, q);
          lo = Math.min(lo, c.y); hi = Math.max(hi, c.y); wMin = Math.min(wMin, c.halfWidth);
        }
        // wide (a doorway needs 26 m of half width at the least) and level enough to build on
        expect(wMin, `${spot.id} ${label} half width`).toBeGreaterThanOrEqual(26);
        expect(hi - lo, `${spot.id} ${label} height range`).toBeLessThanOrEqual(spot.id === 'obsidianWall' ? 16 : 6);
      }
      expect(spot.hosts.length).toBeGreaterThan(80);
    }
  });

  it('keeps every main-loop ramp, obstacle, destructible and hazard off the side of a site that its route uses', () => {
    // A site holds a mouth or a rejoin on one side of the centreline (side -1 = left, +1 = right). An object whose footprint
    // reaches onto that side inside the range stands in the way. Boosters, curtains and gates push or drench the whole width
    // and are the route's own business (a curtain hides the lava tube's mouth), so they are not checked.
    const hits = (s: number, u: number, ext: number): string | null => {
      for (const spot of SECRET_SPOTS) {
        for (const r of [spot.mouth, spot.rejoin]) {
          if (s < r.s0 - 2 || s > r.s1 + 2) continue;
          const intrudes = r.side < 0 ? u - ext < -0.5 : u + ext > 0.5;
          if (intrudes) return `${spot.id} (${r.s0.toFixed(0)}-${r.s1.toFixed(0)}, side ${r.side})`;
        }
      }
      return null;
    };
    // The one exception: the Great Geyser stands over the middle of its straight, so that its flights miss the Geyser Ledge's
    // kicker on the right. It reaches past the centreline on the side of the steam-vent rejoin, and in exchange its deck has to
    // keep at least 6 m clear of the water that route comes in on.
    const clearOfRoute = (i: number, id: string): boolean => {
      const key = ({ lavaTubeSkip: 'tube', steamVentGate: 'vent', geyserLedge: 'ledge', toppledRigSpur: 'rig', obsidianWall: 'obsidian' } as const satisfies Record<string, CalderaRouteKey>)[id as 'steamVentGate'];
      const r = layout.ramps[i]!;
      const pose = createRampPose(r, spline);
      const nodes = spline.samples(CALDERA_ROUTE_BRANCH[key]);
      for (const along of [-0.5, -0.25, 0, 0.25, 0.5]) {
        for (const across of [-0.5, 0.5]) {
          const x = pose.x + pose.fx * along * r.length + pose.rx * across * r.width;
          const z = pose.z + pose.fz * along * r.length + pose.rz * across * r.width;
          if (nodes.some((n) => Math.hypot(n.x - x, n.z - z) - n.w < 6)) return false;
        }
      }
      return true;
    };
    const bad: string[] = [];
    const check = (what: string, list: readonly { branch: number; s: number; u: number }[], ext: (o: never) => number): void => {
      list.forEach((o, i) => {
        if (o.branch !== 0) return;
        const hit = hits(o.s, o.u, ext(o as never));
        if (hit && !(what === 'ramp' && i === RAMP_INDEX.greatGeyser && clearOfRoute(i, hit.split(' ')[0]!))) bad.push(`${what}[${i}] at s ${o.s} u ${o.u} stands in ${hit}`);
      });
    };
    check('ramp', layout.ramps, ((o: { width: number; length: number; yawDeg?: number }) => {
      const yaw = Math.abs(((o.yawDeg ?? 0) * Math.PI) / 180);
      return (o.width / 2) * Math.cos(yaw) + (o.length / 2) * Math.sin(yaw);
    }) as never);
    check('obstacle', layout.obstacles.filter((o) => !o.catastrophe), ((o: { radius: number }) => o.radius) as never);
    // the Obsidian Vault's own panel stands across its mouth by design (it is the hiding), so it is the one object allowed in a site
    check('destructible', layout.destructibles.filter((d) => !(d.kind === OBSIDIAN_SLAB.kind && d.depth === OBSIDIAN_SLAB.depth)), ((o: { width: number }) => o.width / 2) as never);
    check('hazard', layout.hazards, (() => 1.5) as never);
    expect(bad).toEqual([]);
  });
});
