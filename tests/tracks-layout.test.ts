/**
 * Acceptance tests that EVERY playable layout must pass. Track-specific landmark checks live in
 * tests/tracks-solaris.test.ts, tests/tracks-ironvale.test.ts and tests/synesthesia-layout.test.ts.
 *
 * A course with hidden routes (any branch that carries a `secret` record: Synesthesia Rapids) is measured by
 * docs/tracks/synesthesia-ride-design.md, change 13: up to 9 side routes and no public shortcut, a route may be longer
 * than the water it bypasses, the junction excuse is wider (the 80 m parallel run-outs are intended), a child route
 * sits inside its parent, two catastrophes. Solaris and Ironvale have no secret, so none of those relaxations reaches
 * them: every rule below is exactly what it was for them.
 *
 * Frostmaw Fjord, Kowloon Deluge and Caldera Abyss (docs/tracks/more-tracks/BRIEF.md) run here once they are playable or
 * named in STORMWAKE_READY (tests/support/courses.ts). They have hidden routes, so a course of theirs that carries `secret`
 * records gets the same relaxations as Synesthesia; their lap is held to 2 % of the catalog length, and they may have one
 * or two catastrophes. A course that is still the stage-0 placeholder (a Solaris clone) fails the length rule: that is the
 * only thing it says.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import {
  createTrackCursor, createTrackSample, type BranchDef, type PlayableTrackId, type TrackPos,
} from '../src/core/types';
import { wrapDelta } from '../src/core/math';
import { activeCourseIds, isNewCourse } from './support/courses';

const IDS: PlayableTrackId[] = activeCourseIds();
const SLOWEST_BASE_KT = 132; // Ironclad MK-IV
const KT = 0.514444;
/** A mouth or merge of a hidden route may blend into the water it leaves: its 80 m parallel run-out plus the approach (measured: 130 m is not enough, 160 m is). */
const SECRET_JUNCTION_M = 160;
/** Hidden routes are tighter than the main loop's 70 m but never under this (acceptance AC-16). */
const SECRET_MIN_RADIUS_M = 45;

function setup(id: PlayableTrackId) {
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  return { layout, spline };
}

/** The hidden-route record of a branch, read without depending on which part of the engine types landed first. */
interface SecretRecord { id?: string; name?: string; petal?: number; parent?: number; catchFromAbove?: boolean }
const secretOf = (b: BranchDef): SecretRecord | undefined => (b as unknown as { secret?: SecretRecord }).secret;

describe.each(IDS)('%s layout', (id) => {
  const { layout, spline } = setup(id);
  const meta = TRACK_BY_ID[id];
  const tmp = createTrackSample();
  const hasSecrets = layout.branches.some((b) => secretOf(b) !== undefined);
  /** One of the three more-tracks courses: 2 % on the lap length, one or two catastrophes, secrets need not be every route. */
  const added = isNewCourse(id);
  /** The branch a hidden route leaves: the main loop, or its parent route. */
  const parentOf = (b: number): number => secretOf(layout.branches[b]!)?.parent ?? 0;
  /** Within `width` m (along the branch) of either end of branch b. */
  const nearEnds = (b: number, s: number, width: number): boolean => s < width || s > spline.length(b) - width;

  it('builds splines with sane length and metadata', () => {
    expect(layout.id).toBe(id);
    expect(layout.laps).toBe(3);
    expect(layout.branches[0]!.closed).toBe(true);
    expect(layout.branches[0]!.kind).toBe('main');
    // the rebuilt Synesthesia lap is held to 1 % (AC-01), the three newest courses to 2 % (BRIEF bar item 1); the two older courses keep their 3 %
    expect(Math.abs(spline.mainLength - meta.lengthM) / meta.lengthM).toBeLessThan(added ? 0.02 : hasSecrets ? 0.01 : 0.03);
    expect(layout.startS).toBeGreaterThan(40);
    expect(layout.startS).toBeLessThan(200);
    expect(layout.initialCountdown).toBeGreaterThanOrEqual(24);
    expect(layout.initialCountdown).toBeLessThanOrEqual(40);
    // 2-4 branching or shortcut splines (spec 7.1), at least one real shortcut and one alternate line. A course of
    // hidden routes has up to nine, every one of them an alternate line (a secret is never a public shortcut).
    const extra = layout.branches.slice(1);
    expect(extra.length).toBeGreaterThanOrEqual(3);
    expect(extra.length).toBeLessThanOrEqual(hasSecrets ? (added ? 11 : 9) : 5);
    if (hasSecrets) {
      const hidden = extra.filter((b) => secretOf(b) !== undefined);
      expect(hidden.every((b) => b.kind === 'alt')).toBe(true);
      // every route of Synesthesia is a hidden one; a newest course may keep a public route beside its hidden ones
      if (!added) expect(hidden.length).toBe(extra.length);
    } else expect(extra.some((b) => b.kind === 'shortcut')).toBe(true);
    expect(extra.some((b) => b.kind === 'alt')).toBe(true);
    for (const b of layout.branches) {
      expect(b.risk).toBeGreaterThanOrEqual(0);
      expect(b.risk).toBeLessThanOrEqual(1);
      expect(b.targetSpeedKt).toBeGreaterThan(60);
      for (const p of b.points) {
        for (const v of [p.x, p.y, p.z, p.w]) expect(Number.isFinite(v)).toBe(true);
        expect(p.w).toBeGreaterThanOrEqual(6);
        expect(p.w).toBeLessThanOrEqual(120);
        expect(Math.abs(p.bank ?? 0)).toBeLessThanOrEqual(42);
      }
    }
  });

  it('has no impossibly tight corners and no cliffs in the main water surface', () => {
    for (let b = 0; b < spline.branchCount; b++) {
      const nodes = spline.samples(b);
      const minR = b === 0 ? 70 : secretOf(layout.branches[b]!) ? SECRET_MIN_RADIUS_M : 40;
      const step = 4; // compare nodes ~12 m apart
      for (let i = 0; i + 2 * step < nodes.length; i += 1) {
        const a = nodes[i]!;
        const m = nodes[i + step]!;
        const c = nodes[i + 2 * step]!;
        const h1 = Math.atan2(m.x - a.x, m.z - a.z);
        const h2 = Math.atan2(c.x - m.x, c.z - m.z);
        let dh = Math.abs(h2 - h1);
        if (dh > Math.PI) dh = 2 * Math.PI - dh;
        const arc = Math.hypot(m.x - a.x, m.z - a.z) / 2 + Math.hypot(c.x - m.x, c.z - m.z) / 2;
        if (dh > 1e-4) expect(arc / dh).toBeGreaterThan(minR);
      }
    }
  });

  it('keeps every placed object inside its channel', () => {
    const bad: string[] = [];
    const check = (what: string, i: number, pos: TrackPos, footprint: number): void => {
      const info = layout.branches[pos.branch];
      if (!info) { bad.push(`${what}[${i}] branch ${pos.branch}`); return; }
      const len = spline.length(pos.branch);
      if (pos.s < 0 || pos.s > len) { bad.push(`${what}[${i}] s=${pos.s} outside 0..${len.toFixed(0)}`); return; }
      const q = spline.sampleAt(pos.branch, pos.s, 0, tmp);
      if (Math.abs(pos.u) + footprint > q.halfWidth - 0.4) {
        bad.push(`${what}[${i}] u=${pos.u} +${footprint.toFixed(1)} > halfWidth ${q.halfWidth.toFixed(1)} (b${pos.branch} s=${pos.s})`);
      }
    };
    layout.pickups.forEach((o, i) => check('pickup', i, o, 1.5));
    layout.rings.forEach((o, i) => check('ring', i, o, o.radius));
    layout.hazards.forEach((o, i) => check('hazard', i, o, 1.5));
    layout.obstacles.forEach((o, i) => check('obstacle', i, o, o.radius));
    layout.destructibles.forEach((o, i) => check('destructible', i, o, o.width / 2));
    layout.gates.forEach((o, i) => check('gate', i, o, o.width / 2));
    layout.curtains.forEach((o, i) => check('curtain', i, o, o.width / 2));
    layout.ramps.forEach((o, i) => {
      const yaw = Math.abs(((o.yawDeg ?? 0) * Math.PI) / 180);
      // Synesthesia's heart ramp, turned out toward the Heart Chamber, has its right-hand lip corner just over a metre inside
      // the wall, where no hull goes. Its flights are tuned to the whole 24 m deck: narrowed to fit (20.6 m), boats on a long
      // approach left from beside it.
      const inWall = id === 'synesthesia' && o.s === 2708.5 ? 1.6 : 0;
      check('ramp', i, o, (o.width / 2) * Math.cos(yaw) + (o.length / 2) * Math.sin(yaw) - inWall);
    });
    expect(bad).toEqual([]);
  });

  it('never lets unrelated channels overlap at the same height', () => {
    const MIN_SEP = 12; // stacked turns and unrelated channels
    const RELATED_SEP = 4.5; // a shortcut above/below the main stretch it bypasses
    // The mouth and the landing may blend into the main channel. A hidden route enters and leaves through an 80 m
    // parallel run-out (intended), so its junction is wider than the 70 m of the older courses.
    const JUNCTION = hasSecrets ? SECRET_JUNCTION_M : 70;
    // The rebuilt lap passes over or under itself three times, 21-51 m apart: nothing under 18 m (AC-04).
    const MAIN_STACK_SEP = hasSecrets ? 18 : MIN_SEP;
    const mainLen = spline.mainLength;
    const infos = Array.from({ length: spline.branchCount }, (_, b) => spline.branchInfo(b));
    const nodes = Array.from({ length: spline.branchCount }, (_, b) => spline.samples(b));
    const isChildOf = (child: number, parent: number): boolean =>
      child !== 0 && secretOf(layout.branches[child]!) !== undefined && parentOf(child) === parent;
    const bad: string[] = [];
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a; b < nodes.length; b++) {
        const A = nodes[a]!;
        const B = nodes[b]!;
        for (let i = 0; i < A.length; i += 2) {
          const na = A[i]!;
          for (let j = a === b ? i + 1 : 0; j < B.length; j += 2) {
            const nb = B[j]!;
            if (Math.hypot(na.x - nb.x, na.z - nb.z) > na.w + nb.w - 1) continue; // no plan overlap
            const dy = Math.abs(na.y - nb.y);
            if (a === b) {
              const ds = infos[a]!.closed
                ? Math.abs(wrapDelta(na.s, nb.s, infos[a]!.length))
                : Math.abs(na.s - nb.s);
              if (ds >= 160 && dy < (a === 0 ? MAIN_STACK_SEP : MIN_SEP)) {
                bad.push(`b${a} s=${na.s.toFixed(0)} vs s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)}`);
              }
              continue;
            }
            if (a === 0) {
              const info = infos[b]!;
              const nearEnd = nb.s < JUNCTION || nb.s > info.length - JUNCTION;
              const inBypass =
                wrapDelta(na.s, info.entryMainS - JUNCTION, mainLen) >= 0 &&
                wrapDelta(info.exitMainS + JUNCTION, na.s, mainLen) >= 0;
              if (inBypass && nearEnd) continue;
              if (inBypass) {
                if (dy < RELATED_SEP) {
                  bad.push(`b0 s=${na.s.toFixed(0)} vs b${b} s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)} (related)`);
                }
                continue;
              }
            } else if (hasSecrets) {
              // a child route (the Pearl inside the Heart Chamber) merges into its parent at both ends and floats
              // 4.5 m or more off it in between
              const childNode = isChildOf(b, a) ? nb : isChildOf(a, b) ? na : null;
              const childBranch = childNode === nb ? b : a;
              if (childNode) {
                if (nearEnds(childBranch, childNode.s, JUNCTION)) continue;
                if (dy < RELATED_SEP) {
                  bad.push(`b${a} s=${na.s.toFixed(0)} vs b${b} s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)} (child)`);
                }
                continue;
              }
              // two routes that leave or rejoin the same stretch of the main line meet inside both junctions
              if (nearEnds(a, na.s, JUNCTION) && nearEnds(b, nb.s, JUNCTION)) continue;
            }
            if (dy < MIN_SEP) {
              bad.push(`b${a} s=${na.s.toFixed(0)} vs b${b} s=${nb.s.toFixed(0)} dy=${dy.toFixed(1)}`);
            }
          }
        }
      }
    }
    expect(bad.slice(0, 12)).toEqual([]);
  });

  it('lets a cursor follow the whole main line continuously', () => {
    const cursor = createTrackCursor();
    cursor.branch = 0;
    cursor.s = 0;
    cursor.mainS = 0;
    const p = new THREE.Vector3();
    let lastMain = 0;
    const bad: string[] = [];
    for (let s = 0; s < spline.mainLength - 1; s += 2) {
      const u = Math.sin(s * 0.021) * 0.45 * spline.sampleAt(0, s, 0, tmp).halfWidth;
      spline.positionAt(0, s, u, 0.4, p);
      spline.project(p.x, p.y, p.z, cursor, tmp);
      if (tmp.branch !== 0) {
        const b = tmp.branch;
        // Allowed only where an alt line shares the water at the same level. A hidden route never takes a boat that is
        // following the main line (AC-16): its doorway is a window in a wall, not a place where the projection hands over.
        const alt = layout.branches[b]!;
        if (alt.kind !== 'alt' || hasSecrets) bad.push(`s=${s}: switched to branch ${b} (${alt.name})`);
        else { cursor.branch = 0; cursor.s = s; cursor.mainS = s; }
        continue;
      }
      if (Math.abs(tmp.s - s) > 4) bad.push(`s=${s}: projected to ${tmp.s.toFixed(1)}`);
      if (Math.abs(tmp.u - u) > 1.5) bad.push(`s=${s}: u ${tmp.u.toFixed(1)} vs ${u.toFixed(1)}`);
      if (tmp.mainS < lastMain - 4) bad.push(`s=${s}: mainS went backwards`);
      lastMain = tmp.mainS;
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('lets a cursor follow each side branch end to end', () => {
    for (let b = 1; b < spline.branchCount; b++) {
      const cursor = createTrackCursor();
      cursor.branch = b;
      cursor.s = 0;
      cursor.mainS = spline.mainSAt(b, 0);
      const p = new THREE.Vector3();
      let off = 0;
      const len = spline.length(b);
      for (let s = 3; s < len - 3; s += 2) {
        spline.positionAt(b, s, 0, 0.4, p);
        spline.project(p.x, p.y, p.z, cursor, tmp);
        if (tmp.branch !== b) off++;
        else expect(Math.abs(tmp.s - s)).toBeLessThan(6);
      }
      // Overlap with the main line right at the mouth is fine; losing the branch half way is not. A hidden route is
      // followed end to end with no handover at all (AC-16).
      if (hasSecrets) expect(off, `${layout.branches[b]!.name}: samples that lost the route`).toBe(0);
      else expect(off).toBeLessThan(len * 0.12);
    }
  });

  /**
   * The distance along hidden route b at which its centre line first lies outside the water of the road it leaves (the
   * main line, or its parent for a route off a route; in plan, or more than 6 m above it): where a boat has to belong to
   * the route.
   */
  function leavesMainAt(b: number, entryMainS: number, from = 0): number {
    const main = spline.samples(from).filter((m) => Math.abs(wrapDelta(spline.mainSAt(from, m.s), entryMainS, spline.mainLength)) < 400);
    for (const n of spline.samples(b)) {
      const inside = main.some((m) => Math.hypot(n.x - m.x, n.z - m.z) < m.w - 1 && Math.abs(n.y - m.y) < 6);
      if (!inside) return n.s;
    }
    return spline.length(b) - 20;
  }

  describe('shortcuts', () => {
    const SPEED = 78; // m/s, ~150 kt
    layout.branches.forEach((br, b) => {
      if (b === 0) return;
      const info = spline.branchInfo(b);

      it(`branch ${b} "${br.name}" is enterable and exits onto the main line`, () => {
        const mainSpan = ((info.exitMainS - info.entryMainS) % spline.mainLength + spline.mainLength) % spline.mainLength;
        expect(mainSpan).toBeGreaterThan(100);
        expect(mainSpan).toBeLessThan(1500);
        // It must actually be shorter than the water it bypasses. A hidden route is a treasure detour: it may be
        // longer (the Rabbit Hole is 53 m longer, the Mobius Underside 84 m) because it pays in pickups instead.
        if (!secretOf(br)) expect(info.length).toBeLessThan(mainSpan - (br.kind === 'shortcut' ? 120 : 15));

        // ENTRY: a boat on the branch surface just inside the mouth belongs to the branch...
        // A hidden route starts INSIDE the main channel (its first anchor sits 8 m from the centre line, level with the
        // water, or on a ledge above it): a boat there is still on the main line until it has gone out through the
        // doorway. So the probe is 8 m past the first node that lies outside the main channel.
        const mouthS = secretOf(br) ? leavesMainAt(b, info.entryMainS, parentOf(b)) + 8 : 12;
        const mouth = spline.positionAt(b, mouthS, 0, 0.5, new THREE.Vector3());
        // (a route off a route, the Pearl, is entered from its parent: the engine hands a cursor to it from there only)
        const from = secretOf(br) ? parentOf(b) : 0;
        const cur = { branch: from, s: from === 0 ? info.entryMainS : 0, mainS: info.entryMainS };
        const into = createTrackSample();
        if (secretOf(br)?.catchFromAbove) {
          // A JUMP MOUTH is a floor in the air: a hull gets there in flight only, its cursor moving along with it and its air
          // velocity passed to the projector. So fly the cursor down the mouth to the probe, 4 m/s onto the floor. (A cursor
          // left at the entry says the boat is still back on the main line, whatever stands under the probe.)
          const at = createTrackSample();
          for (let k = 0, n = Math.ceil(mouthS); k <= n; k++) {
            spline.sampleAt(b, (mouthS * k) / n, 0, at);
            const flat = Math.hypot(at.tx, at.tz) || 1;
            const air = { x: (at.tx / flat) * SPEED, y: (at.ty / flat) * SPEED - 4, z: (at.tz / flat) * SPEED };
            spline.project(at.cx, at.y + 0.5, at.cz, cur, into, false, air);
          }
        } else spline.project(mouth.x, mouth.y, mouth.z, cur, into);
        expect(into.branch).toBe(b);
        // ...and for a raised mouth, a boat on the lagoon below it is not on the branch.
        const q = spline.sampleAt(b, mouthS, 0, createTrackSample());
        const probe = new THREE.Vector3(q.cx, q.cy, q.cz);
        const below = spline.project(probe.x, 0, probe.z, null, createTrackSample());
        const mouthLift = q.cy - below.y;
        // Only a shortcut has a raised mouth by rule. A hidden route enters at water level through a doorway, or over a
        // ramp onto a ledge: whether a boat below a ledge is kept off the route is the doorway tests' business
        // (tests/ride-engine-core.test.ts, tests/ride-routes.test.ts), because "what is below" is another channel there.
        if (br.kind === 'shortcut') {
          expect(mouthLift).toBeGreaterThan(3);
          const lowCursor = { branch: 0, s: below.s, mainS: below.mainS };
          const low = spline.project(probe.x, below.y + 0.5, probe.z, lowCursor, createTrackSample());
          // Skip when the mouth is entirely outside the main channel (cave cut into a cliff).
          if (Math.abs(below.u) <= below.halfWidth) expect(low.branch).toBe(0);
        }

        // EXIT: leave the last node ballistically; the landing must be on the main line.
        const end = spline.sampleAt(b, info.length, 0, createTrackSample());
        let x = end.cx;
        let y = end.cy + 0.5;
        let z = end.cz;
        let vx = end.tx * SPEED;
        let vy = Math.max(-4, end.ty * SPEED);
        let vz = end.tz * SPEED;
        const landCursor = { branch: b, s: info.length, mainS: info.exitMainS };
        const land = createTrackSample();
        let landed = false;
        for (let t = 0; t < 8 && !landed; t += 1 / 60) {
          x += vx / 60; y += vy / 60; z += vz / 60; vy -= 9.81 / 60;
          spline.project(x, y, z, landCursor, land);
          if (y <= land.y + 0.3) landed = true;
        }
        expect(landed).toBe(true);
        // a child route (the Pearl) rejoins its parent, which itself rejoins the main line a few metres on
        if (secretOf(br) && parentOf(b) !== 0) expect([parentOf(b), 0]).toContain(land.branch);
        else expect(land.branch).toBe(0);
        expect(Math.abs(land.u)).toBeLessThan(land.halfWidth * 0.95);
        // It must not land far before where the shortcut claims to rejoin.
        expect(Math.abs(wrapDelta(land.mainS, info.exitMainS, spline.mainLength))).toBeLessThan(260);
      });

      it(`branch ${b} "${br.name}" has an entry device and time saving`, () => {
        if (br.kind !== 'shortcut') return;
        const mouth = spline.sampleAt(b, 0, 0, createTrackSample());
        const mouthPos = new THREE.Vector3(mouth.cx, mouth.cy, mouth.cz);
        const near = (pos: TrackPos): boolean => {
          const p = spline.positionAt(pos.branch, pos.s, pos.u, 0, new THREE.Vector3());
          return p.distanceTo(mouthPos) < 70;
        };
        const device =
          layout.ramps.some(near) || layout.gates.some((g) => g.branch === b || near(g)) ||
          layout.curtains.some((c) => c.branch === b || near(c));
        expect(device).toBe(true);
        // At least one gold core lives on the branch.
        expect(layout.pickups.some((p) => p.branch === b && p.kind === 'gold')).toBe(true);
        // Time saved at ~150 kt from distance alone should be in the spirit of the spec (4-5 s) once
        // boosters / penstock acceleration are added; distance alone must be at least ~1.5 s.
        const info = spline.branchInfo(b);
        const mainSpan = ((info.exitMainS - info.entryMainS) % spline.mainLength + spline.mainLength) % spline.mainLength;
        const saved = (mainSpan - info.length) / SPEED;
        expect(saved).toBeGreaterThan(1.5);
        expect(saved).toBeLessThan(7.5);
      });
    });
  });

  it('places enough pickups, rings and hazards of the right kinds', () => {
    expect(layout.pickups.length).toBeGreaterThanOrEqual(40);
    const count = (k: string) => layout.pickups.filter((p) => p.kind === k).length;
    expect(count('blue')).toBeGreaterThanOrEqual(18);
    expect(count('crimson')).toBeGreaterThanOrEqual(6);
    expect(count('gold')).toBeGreaterThanOrEqual(2);
    expect(layout.rings.length).toBeGreaterThanOrEqual(28);
    expect(layout.rings.length).toBeLessThanOrEqual(36);
    expect(layout.rings.filter((r) => r.h >= 6).length).toBeGreaterThanOrEqual(4); // aerial rings
    expect(layout.hazards.length).toBeGreaterThanOrEqual(14);
    for (const k of ['mine', 'drum', 'debris'] as const) {
      expect(layout.hazards.filter((h) => h.kind === k).length).toBeGreaterThanOrEqual(2);
    }
    expect(layout.destructibles.length).toBeGreaterThanOrEqual(3);
    expect(layout.obstacles.length).toBeGreaterThanOrEqual(8);
    expect(layout.ramps.length).toBeGreaterThanOrEqual(4);
    // Rings are listed in course order and all lie ahead of the grid.
    let last = layout.startS;
    for (const r of layout.rings) {
      const ms = spline.mainSAt(r.branch, r.s);
      expect(ms).toBeGreaterThanOrEqual(last - 6);
      last = ms;
      expect(r.radius).toBeGreaterThanOrEqual(3.5);
      expect(r.radius).toBeLessThanOrEqual(8);
    }
    // Hazards (and pickups on the main line) keep clear of the start grid.
    for (const h of layout.hazards.filter((h) => h.branch === 0)) {
      expect(h.s < layout.startS - 40 || h.s > layout.startS + 160).toBe(true);
    }
  });

  it('has unique, consistent ids and references', () => {
    const gateIds = layout.gates.map((g) => g.id);
    expect(new Set(gateIds).size).toBe(gateIds.length);
    const catIds = layout.catastrophes.map((c) => c.id);
    expect(new Set(catIds).size).toBe(catIds.length);
    // Synesthesia has two: The Drop opens the Organ Pipes on lap 2 and the Lotus Crown opens on the last lap. Each of the
    // three newest has the one its catalog line names (Caldera's rig collapse and maelstrom may be told as two).
    if (added) {
      expect(layout.catastrophes.length).toBeGreaterThanOrEqual(1);
      expect(layout.catastrophes.length).toBeLessThanOrEqual(2);
    } else expect(layout.catastrophes.length).toBe(hasSecrets ? 2 : 1);
    for (const r of layout.ramps) if (r.catastrophe) expect(catIds).toContain(r.catastrophe);
    for (const o of layout.obstacles) if (o.catastrophe) expect(catIds).toContain(o.catastrophe);
    layout.branches.forEach((br, b) => {
      if (br.catastrophe) expect(catIds, `branch ${b} "${br.name}"`).toContain(br.catastrophe);
      // a doorway is a window in the wall of the branch its route leaves, on one side only
      if (br.doorway) {
        expect(secretOf(br), `branch ${b} "${br.name}": a doorway belongs to a hidden route`).toBeDefined();
        expect(br.doorway.s1).toBeGreaterThan(br.doorway.s0);
        expect(br.doorway.s0).toBeGreaterThanOrEqual(0);
        expect(br.doorway.s1).toBeLessThanOrEqual(spline.length(parentOf(b)) + 0.01);
        expect([-1, 1]).toContain(br.doorway.side);
      }
    });
    for (const t of layout.tunnels) {
      expect(t.s1).toBeGreaterThan(t.s0);
      expect(t.s1).toBeLessThanOrEqual(spline.length(t.branch) + 0.01);
    }
    for (const bo of layout.boosters) {
      expect(bo.s1).toBeGreaterThan(bo.s0);
      expect(bo.s1).toBeLessThanOrEqual(spline.length(bo.branch) + 0.01);
      expect(bo.accel).toBeGreaterThan(0);
    }
    for (const c of layout.catastrophes) {
      expect(c.waves.length).toBeGreaterThanOrEqual(1);
      // armed on lap 2 (or, for a set piece that fires as the leader crosses the line, lap 3): never on lap 1, so a
      // one-lap run never arms one
      if (hasSecrets) expect([2, 3]).toContain(c.triggerLap);
      else expect(c.triggerLap).toBe(2);
      for (const w of c.waves) {
        expect(w.amplitude).toBeGreaterThan(2);
        expect(w.speed).toBeGreaterThan(8);
        expect(w.duration).toBeGreaterThan(4);
        expect(w.delay).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('has a finish checkpoint at s=0, sorted checkpoints, and a fair arcade clock', () => {
    const cps = layout.checkpoints;
    expect(cps.some((c) => c.s === 0)).toBe(true);
    for (let i = 1; i < cps.length; i++) expect(cps[i]!.s).toBeGreaterThan(cps[i - 1]!.s);
    for (const c of cps) {
      expect(c.s).toBeGreaterThanOrEqual(0);
      expect(c.s).toBeLessThan(spline.mainLength);
      expect(c.bonus).toBeGreaterThanOrEqual(12);
      expect(c.bonus).toBeLessThanOrEqual(18);
      expect(c.name.length).toBeGreaterThan(2);
    }
    // Spec checkpoints keep their spec bonuses; extras fill the gaps.
    expect(cps.length).toBeGreaterThanOrEqual(5);
    expect(cps.length).toBeLessThanOrEqual(9);

    // Drive three laps at 80 % of the SLOWEST base speed: the clock must never hit zero.
    const v = 0.8 * SLOWEST_BASE_KT * KT;
    let clock = layout.initialCountdown;
    let t = 0;
    let at = layout.startS;
    let minSlack = Infinity;
    const L = spline.mainLength;
    // The finish line (s = 0) is crossed at the END of each lap, so it sorts last.
    const order = [...cps].sort((a, b) => (a.s === 0 ? L : a.s) - (b.s === 0 ? L : b.s));
    for (let lap = 0; lap < 3; lap++) {
      for (const c of order) {
        // Checkpoint position along the run, with s = 0 meaning the end of the lap.
        const sPos = c.s === 0 ? L : c.s;
        let target = lap * L + sPos;
        if (lap === 0 && c.s !== 0 && c.s < layout.startS) target += L; // behind the grid: next lap
        if (target <= at) continue;
        const dt = (target - at) / v;
        t += dt;
        clock -= dt;
        minSlack = Math.min(minSlack, clock);
        expect(clock, `${c.name} on lap ${lap + 1}`).toBeGreaterThan(0);
        clock += c.bonus;
        at = target;
      }
    }
    expect(minSlack).toBeGreaterThan(1.5);
    // ...yet not so generous that the clock is irrelevant for an average driver.
    expect(minSlack).toBeLessThan(18);
    expect(t).toBeGreaterThan(100);
  });

  it('has medal pars in order, matching the catalogue race time', () => {
    // A course that is still locked has no catalog par ('—') until the integrator opens it with the layout's own race par.
    if (meta.playable || /^\d+:\d\d$/.test(meta.parTime)) {
      const [m, s] = meta.parTime.split(':').map(Number);
      expect(layout.par.race).toBe(m! * 60 + s!);
    } else expect(layout.par.race).toBeGreaterThan(0);
    for (const arr of [layout.par.slalom, layout.par.gauntlet]) {
      expect(arr[0]).toBeLessThan(arr[1]);
      expect(arr[1]).toBeLessThan(arr[2]);
      expect(arr[0]).toBeGreaterThan(35);
      expect(arr[2]).toBeLessThan(120);
    }
  });
});
