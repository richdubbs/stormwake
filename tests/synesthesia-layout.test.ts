/**
 * SYNESTHESIA RAPIDS layout. Part 1 applies the same acceptance rules as tests/tracks-layout.test.ts (keep the two
 * in step). Part 2 holds the course's own static rules. Part 3 flies the set pieces and races the AI headlessly, on
 * the real beat physics (travelling swell, stepping bass ramps, bar-locked Drop, soft landing zones).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createAIDirector } from '../src/ai/AIDirector';
import { EventBus } from '../src/core/EventBus';
import { DEG, wrap, wrapAngle, wrapDelta } from '../src/core/math';
import {
  FIXED_DT, createBoatInput, createTrackCursor, createTrackSample, type BoatId, type BoatInput, type BoatState,
  type EventMode, type RampDef, type TrackLayout, type TrackPos,
} from '../src/core/types';
import { createRaceSession, type RaceSession } from '../src/game/RaceSession';
import { RING_TOLERANCE } from '../src/game/RingTracker';
import { defaultRaceConfig } from '../src/game/config';
import { createRig, type Rig } from '../src/physics/testing';
import { PICKUP_GRAB_VERTICAL } from '../src/physics/tuning';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createRampPose } from '../src/tracks/ramps';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import {
  SYNESTHESIA_ARCHES, SYNESTHESIA_LANDMARKS, SYNESTHESIA_LAP_M, SYNESTHESIA_MANDALAS, SYNESTHESIA_MARKS_S,
  SYNESTHESIA_MIN_CLEAR_HEIGHT, SYNESTHESIA_OMIT_RANGES, SYNESTHESIA_TUBE, SYNESTHESIA_WAVES,
  BEAT_SWELL_CALM_S, buildSynesthesiaMainPath, createSynesthesiaLayout, synesthesiaEnvelopeKeys, type SynesthesiaMark,
  type SynesthesiaRampDef,
} from '../src/tracks/layouts/synesthesia';
import { WaterField } from '../src/water/AnalyticalWaves';
import { findChannelOverlaps, seaLevelOf } from '../src/water/WaterMeshBuilder';

const SLOWEST_BASE_KT = 132; // Ironclad MK-IV
const KT = 0.514444;
const ALL_HULLS: readonly BoatId[] = [
  'ironclad', 'valkyrie', 'sunrunner', 'barracuda', 'trident', 'corsair', 'kraken', 'spectre', 'phantom',
];

const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const L = spline.mainLength;

const meta = TRACK_BY_ID.synesthesia;

// ═════════════════════════ 1. the acceptance rules of tests/tracks-layout.test.ts ═════════════════════════

describe('synesthesia layout: shared acceptance rules', () => {
  const tmp = createTrackSample();

  it('builds splines with sane length and metadata', () => {
    expect(layout.id).toBe('synesthesia');
    expect(layout.laps).toBe(3);
    expect(layout.branches[0]!.closed).toBe(true);
    expect(layout.branches[0]!.kind).toBe('main');
    expect(Math.abs(spline.mainLength - meta.lengthM) / meta.lengthM).toBeLessThan(0.03);
    expect(layout.startS).toBeGreaterThan(40);
    expect(layout.startS).toBeLessThan(200);
    expect(layout.initialCountdown).toBeGreaterThanOrEqual(24);
    expect(layout.initialCountdown).toBeLessThanOrEqual(40);
    // 2-4 branching or shortcut splines (spec 7.1), at least one real shortcut and one alternate line.
    const extra = layout.branches.slice(1);
    expect(extra.length).toBeGreaterThanOrEqual(3);
    expect(extra.length).toBeLessThanOrEqual(5);
    expect(extra.some((b) => b.kind === 'shortcut')).toBe(true);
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
      const minR = b === 0 ? 70 : 40;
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
      check('ramp', i, o, (o.width / 2) * Math.cos(yaw) + (o.length / 2) * Math.sin(yaw));
    });
    expect(bad).toEqual([]);
  });

  it('never lets unrelated channels overlap at the same height', () => {
    const MIN_SEP = 12; // stacked turns and unrelated channels
    const RELATED_SEP = 4.5; // a shortcut above/below the main stretch it bypasses
    const JUNCTION = 70; // the mouth and the landing may blend into the main channel
    const mainLen = spline.mainLength;
    const infos = Array.from({ length: spline.branchCount }, (_, b) => spline.branchInfo(b));
    const nodes = Array.from({ length: spline.branchCount }, (_, b) => spline.samples(b));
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
              if (ds >= 160 && dy < MIN_SEP) {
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
        // Allowed only where an alt line shares the water at the same level.
        const alt = layout.branches[b]!;
        if (alt.kind !== 'alt') bad.push(`s=${s}: switched to branch ${b} (${alt.name})`);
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
      // Overlap with the main line right at the mouth is fine; losing the branch half way is not.
      expect(off).toBeLessThan(len * 0.12);
    }
  });

  describe('shortcuts', () => {
    const SPEED = 78; // m/s, ~150 kt
    layout.branches.forEach((br, b) => {
      if (b === 0) return;
      const info = spline.branchInfo(b);

      it(`branch ${b} "${br.name}" is enterable and exits onto the main line`, () => {
        const mainSpan = ((info.exitMainS - info.entryMainS) % spline.mainLength + spline.mainLength) % spline.mainLength;
        expect(mainSpan).toBeGreaterThan(100);
        expect(mainSpan).toBeLessThan(1500);
        // It must actually be shorter than the water it bypasses.
        expect(info.length).toBeLessThan(mainSpan - (br.kind === 'shortcut' ? 120 : 15));

        // ENTRY: a boat on the branch surface just inside the mouth belongs to the branch...
        const mouth = spline.positionAt(b, 12, 0, 0.5, new THREE.Vector3());
        const cur = { branch: 0, s: info.entryMainS, mainS: info.entryMainS };
        const into = spline.project(mouth.x, mouth.y, mouth.z, cur, createTrackSample());
        expect(into.branch).toBe(b);
        // ...and for a raised mouth, a boat on the lagoon below it is not on the branch.
        const q = spline.sampleAt(b, 12, 0, createTrackSample());
        const probe = new THREE.Vector3(q.cx, q.cy, q.cz);
        const below = spline.project(probe.x, 0, probe.z, null, createTrackSample());
        const mouthLift = q.cy - below.y;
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
        expect(land.branch).toBe(0);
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
    expect(layout.catastrophes.length).toBe(1);
    for (const r of layout.ramps) if (r.catastrophe) expect(catIds).toContain(r.catastrophe);
    for (const o of layout.obstacles) if (o.catastrophe) expect(catIds).toContain(o.catastrophe);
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
      expect(c.triggerLap).toBe(2);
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
    const [m, s] = meta.parTime.split(':').map(Number);
    expect(layout.par.race).toBe(m! * 60 + s!);
    for (const arr of [layout.par.slalom, layout.par.gauntlet]) {
      expect(arr[0]).toBeLessThan(arr[1]);
      expect(arr[1]).toBeLessThan(arr[2]);
      expect(arr[0]).toBeGreaterThan(35);
      expect(arr[2]).toBeLessThan(120);
    }
  });
});

// ═════════════════════════ 2. this course's own static rules ═════════════════════════

/** Plan radius at every main node, measured over a chord of +-6 nodes. */
function mainRadius(i: number): number {
  const nodes = spline.samples(0);
  const n = nodes.length;
  const m = nodes[i]!;
  const a = nodes[(i - 6 + n) % n]!;
  const c = nodes[(i + 6) % n]!;
  let dh = Math.abs(Math.atan2(c.x - m.x, c.z - m.z) - Math.atan2(m.x - a.x, m.z - a.z));
  if (dh > Math.PI) dh = 2 * Math.PI - dh;
  const arc = (Math.hypot(m.x - a.x, m.z - a.z) + Math.hypot(c.x - m.x, c.z - m.z)) / 2;
  return dh > 1e-4 ? arc / dh : Infinity;
}

describe('synesthesia layout: course rules', () => {
  const sea = seaLevelOf(spline);

  it('closes exactly, keeps its envelope keys strictly sorted and matches the published distances', () => {
    const { closure, marks, stations } = buildSynesthesiaMainPath();
    expect(Math.hypot(closure.dx, closure.dz)).toBeLessThan(0.01);
    expect(Math.abs(closure.dHeadingDeg)).toBeLessThan(0.01);
    for (const [name, keys] of Object.entries(synesthesiaEnvelopeKeys())) {
      for (let i = 1; i < keys.length; i++) {
        expect(keys[i]![0], `${name} key ${i}`).toBeGreaterThan(keys[i - 1]![0]);
      }
    }
    expect(Math.abs(L - SYNESTHESIA_LAP_M)).toBeLessThan(1);
    // each published mark is the spline distance of the node at that turtle station
    for (const [name, d] of Object.entries(marks) as [SynesthesiaMark, number][]) {
      if (name === 'end') continue;
      const station = stations.find((st) => st.d >= d - 1e-6)!;
      let best = Infinity;
      let s = 0;
      for (const node of spline.samples(0)) {
        const dist = Math.hypot(node.x - station.x, node.z - station.z);
        if (dist < best) { best = dist; s = node.s; }
      }
      expect(Math.abs(s - SYNESTHESIA_MARKS_S[name]), name).toBeLessThan(2.5);
    }
  });

  it('has the planned branches: lengths, distance saved and no height-crossing water sheets', () => {
    expect(layout.branches.map((b) => b.name)).toEqual(
      ['Synesthesia Lap', 'Lotus Slipstream', 'Whale Throat', 'Mirror Aisle'],
    );
    const plan: [number, number, number][] = [[1, 738, 80], [2, 522, 143], [3, 729, 76]];
    for (const [b, length, saved] of plan) {
      const info = spline.branchInfo(b);
      expect(Math.abs(info.length - length)).toBeLessThan(3);
      expect(Math.abs(wrap(info.exitMainS - info.entryMainS, L) - info.length - saved)).toBeLessThan(4);
    }
    expect(layout.branches[2]!.requiresBoost).toBe(true);
    expect(findChannelOverlaps(spline)).toEqual([]);
  });

  it('keeps bank within what the corner radius allows and never dips a banked edge under the sea', () => {
    const nodes = spline.samples(0);
    const bad: string[] = [];
    let lowest = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const bank = Math.abs(Math.atan(node.bankTan)) / DEG;
      const radius = mainRadius(i);
      const limit = radius > 1500 ? 35 : radius >= 210 ? 30 : radius >= 150 ? 20 : 15;
      if (bank > limit + 0.05 || bank > 40) bad.push(`s=${node.s.toFixed(0)} R=${radius.toFixed(0)} bank=${bank.toFixed(1)}`);
      if (bank > 1) lowest = Math.min(lowest, node.y - Math.abs(node.bankTan) * node.w - sea);
    }
    expect(bad.slice(0, 10)).toEqual([]);
    expect(lowest).toBeGreaterThan(0.2);
  });

  it('RAISED-WATER RULE: no water more than 6 m above the sea has an open edge', () => {
    const bad: string[] = [];
    for (let b = 0; b < spline.branchCount; b++) {
      for (const node of spline.samples(b)) {
        if (node.wall === 'open' && node.y > sea + 6) bad.push(`b${b} s=${node.s.toFixed(0)} y=${node.y.toFixed(1)}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('starts both alternate lines at an open main edge', () => {
    for (const b of [1, 3]) {
      const first = spline.samples(b)[0]!;
      const main = spline.sampleAt(0, spline.branchInfo(b).entryMainS, 0, createTrackSample());
      const u = (first.x - main.cx) * main.rx + (first.z - main.cz) * main.rz;
      expect(u).toBeLessThan(0); // both leave to the left
      expect(Math.abs(u) - main.halfWidth).toBeLessThan(first.w); // the two sheets touch
      expect(main.wall).toBe('open');
    }
  });

  it('lets a driver line up on either alternate line from well inside the main channel', () => {
    // Drivers steer onto the backward extension of the route's first tangent. Leaving parallel to the main edge, that
    // line ran along (or past) the left wall for 100 m and more before the mouth.
    for (const b of [1, 3]) {
      const first = spline.sampleAt(b, 0, 0, createTrackSample());
      const h = Math.hypot(first.tx, first.tz);
      const q = createTrackSample();
      for (const back of [30, 60]) {
        const x = first.cx - (first.tx / h) * back;
        const z = first.cz - (first.tz / h) * back;
        const cursor = createTrackCursor();
        cursor.branch = 0;
        cursor.s = cursor.mainS = spline.branchInfo(b).entryMainS - back;
        spline.project(x, first.cy, z, cursor, q);
        expect(q.branch, `branch ${b}, ${back} m short`).toBe(0);
        expect(q.halfWidth - Math.abs(q.u), `branch ${b}, ${back} m short`).toBeGreaterThan(5);
      }
    }
  });

  it('has the planned items, in the planned numbers', () => {
    const kinds = (k: string) => layout.pickups.filter((p) => p.kind === k).length;
    expect([layout.pickups.length, kinds('blue'), kinds('crimson'), kinds('gold')]).toEqual([47, 34, 10, 3]);
    expect(layout.rings.length).toBe(33);
    expect(layout.rings.every((r) => r.branch === 0)).toBe(true);
    for (const k of ['mine', 'drum', 'debris'] as const) {
      expect(layout.hazards.filter((h) => h.kind === k).length).toBe(7);
    }
    expect(layout.hazards.some((h) => h.always)).toBe(false);
    expect(layout.obstacles.length).toBe(14);
    expect(layout.destructibles.length).toBe(5);
    expect(layout.ramps.map((r) => [r.s, r.u, r.height, r.kind])).toEqual(
      [[958, 3, 3.6, 'wood'], [1732, -44, 3.4, 'reef'], [3590, 2, 3.6, 'wood'], [4612, 0, 2.4, 'stone']],
    );
    expect(layout.checkpoints.map((c) => c.s)).toEqual([0, 720, 1460, 2220, 2960, 3720, 4420]);
    expect(layout.par).toEqual({ race: 170, slalom: [64, 71, 79], gauntlet: [65, 73, 82] });
    expect(layout.gates).toEqual([]);
  });

  it('keeps the two bass ramps on one schedule, on the main line, under the solid-side limit', () => {
    const ramps: SynesthesiaRampDef[] = layout.ramps;
    const beat = ramps.filter((r) => r.beat);
    expect(beat.map((r) => r.s)).toEqual([958, 3590]);
    for (const r of beat) {
      expect(r.branch).toBe(0);
      expect(r.beat).toEqual({ rest: 1.2, offsetBeats: 0 });
      expect(r.height).toBeGreaterThan(r.beat!.rest);
      // at least 350 m of straight water after the lip: the plan heading barely changes
      const lip = r.s + r.length / 2;
      const a = spline.sampleAt(0, lip, 0, createTrackSample());
      const heading = Math.atan2(a.tx, a.tz);
      for (let d = 10; d <= 350; d += 10) {
        const q = spline.sampleAt(0, lip + d, 0, createTrackSample());
        expect(Math.abs(wrapAngle(Math.atan2(q.tx, q.tz) - heading)) / DEG, `ramp s${r.s} +${d}`).toBeLessThan(1);
      }
    }
    for (const r of ramps) {
      expect(r.height).toBeLessThan(5);
      for (const t of layout.tunnels) {
        expect(r.branch === t.branch && r.s + r.length / 2 > t.s0 && r.s - r.length / 2 < t.s1).toBe(false);
      }
    }
    // each call returns fresh ramp data
    const other = createSynesthesiaLayout();
    expect(other.ramps[0]).not.toBe(layout.ramps[0]);
    expect(other.ramps[0]!.beat).not.toBe(ramps[0]!.beat);
  });

  it('flattens the beat swell from the vortex exit over the Ego Lip, so the superjump never depends on the music', () => {
    const water = new WaterField(spline, SYNESTHESIA_WAVES);
    expect(water.beatSwellField!.joints.slice(-BEAT_SWELL_CALM_S.length)).toEqual(BEAT_SWELL_CALM_S);
    let climb = 0;
    let lip = 0;
    let elsewhere = 0;
    for (let t = 4; t < 10.4; t += 0.05) {
      for (let at = 4180; at <= 4690; at += 3) {
        const h = Math.abs(water.beatSwellAt(at, t).h);
        if (at >= 4540) lip = Math.max(lip, h);
        else climb = Math.max(climb, h);
      }
      elsewhere = Math.max(elsewhere, Math.abs(water.beatSwellAt(1200, t).h));
    }
    expect(lip).toBe(0);
    expect(climb).toBeLessThan(0.12);
    expect(elsewhere).toBeGreaterThan(0.25);
  });

  it('puts The Drop beside the nave, outside the channel, with rings centred on it', () => {
    const drop = layout.catastrophes[0]!;
    expect(drop.id).toBe('the-drop');
    expect(drop.kind).toBe('drop');
    expect([drop.triggerLap, drop.triggerS, drop.impactDelay]).toEqual([2, 2960, 2]);
    const q = spline.sampleAt(0, 3470, 0, createTrackSample());
    expect(Math.hypot(drop.x - (q.cx + q.rx * 40), drop.z - (q.cz + q.rz * 40))).toBeLessThan(0.5);
    expect(Math.abs(drop.y - q.cy)).toBeLessThan(0.2);
    expect(q.halfWidth).toBeLessThan(30); // so the splash point at u +40 is well outside the channel
    for (const w of drop.waves) expect([w.shape, w.x, w.z, w.baseY]).toEqual(['ring', drop.x, drop.z, drop.y]);
  });

  it('declares zones, portals and soft landing zones that fit the course', () => {
    const { trip, landingZones } = layout;
    expect(trip.zones.map((z) => [z.s0, z.key])).toEqual(
      [[0, 'melt'], [1300, 'mobius'], [2720, 'cathedral'], [4330, 'ego']],
    );
    trip.zones.forEach((z, i) => {
      const next = i + 1 < trip.zones.length ? trip.zones[i + 1]!.s0 : L;
      expect(next - z.s0).toBeGreaterThan(trip.blendM);
    });
    expect(trip.portals.length).toBe(4);
    for (const p of trip.portals) {
      const q = spline.sampleAt(p.branch, p.s, 0, createTrackSample());
      expect(p.s).toBeLessThan(spline.length(p.branch));
      expect(Math.abs(p.u) + p.radius).toBeLessThanOrEqual(q.halfWidth + 0.5);
    }
    expect(landingZones).toEqual([
      { branch: 0, s0: 4700, s1: 5164, heavyFall: 38, toleranceBonusDeg: 8 },
      { branch: 0, s0: 0, s1: 260, heavyFall: 40, toleranceBonusDeg: 8 },
    ]);
    for (const o of layout.obstacles) {
      for (const z of landingZones) expect(o.branch === z.branch && o.s >= z.s0 && o.s <= z.s1).toBe(false);
    }
  });

  it('gives scenery anchors that agree with the layout', () => {
    for (const arch of SYNESTHESIA_ARCHES) {
      const legs = layout.obstacles.filter((o) => o.branch === arch.branch && o.s === arch.s && o.kind === 'pylon');
      expect(legs.map((o) => o.u).sort((a, b) => a - b)).toEqual([-arch.legU, arch.legU]);
      expect(arch.crownH).toBeGreaterThanOrEqual(SYNESTHESIA_MIN_CLEAR_HEIGHT);
    }
    // The vortex shell stays 24 m or more above the banked water at every s and u.
    const tube = SYNESTHESIA_TUBE;
    expect(layout.tunnels[0]).toMatchObject({ branch: tube.branch, s0: tube.s0, s1: tube.s1, kind: 'vortex' });
    let least = Infinity;
    for (let s = tube.s0; s <= tube.s1; s += 3) {
      const q = spline.sampleAt(tube.branch, s, 0, createTrackSample());
      expect(q.halfWidth).toBeLessThan(tube.radius);
      for (let k = -10; k <= 10; k++) {
        const u = (q.halfWidth * k) / 10;
        const ceiling = tube.axisHeight + Math.sqrt(tube.radius ** 2 - u * u);
        least = Math.min(least, ceiling - u * q.bankTan);
      }
    }
    expect(least).toBeGreaterThanOrEqual(SYNESTHESIA_MIN_CLEAR_HEIGHT);
    for (const m of SYNESTHESIA_MANDALAS) {
      expect(m.radius).toBeGreaterThanOrEqual(28);
      expect(m.radius).toBeLessThanOrEqual(34);
      expect(m.innerClear).toBeGreaterThanOrEqual(26);
    }
    for (const range of SYNESTHESIA_OMIT_RANGES) expect(range.s0).toBeLessThan(range.s1);
    for (const [name, mark] of Object.entries(SYNESTHESIA_LANDMARKS)) {
      expect(layout.branches[mark.branch], name).toBeDefined();
      expect(mark.s, name).toBeLessThanOrEqual(spline.length(mark.branch));
    }
  });
});

// ═════════════════════════ 3. headless flights and races (current physics and AI) ═════════════════════════

const quietLayout = (ramps: RampDef[]): TrackLayout => (
  { ...createSynesthesiaLayout(), ramps, hazards: [], obstacles: [], destructibles: [], catastrophes: [] }
);
/** A private copy of a ramp frozen at `height`, with no beat schedule. */
const frozen = (index: number, height = layout.ramps[index]!.height): SynesthesiaRampDef => (
  { ...layout.ramps[index]!, height, beat: undefined }
);
const allStatic = (): RampDef[] => [0, 1, 2, 3].map((i) => frozen(i));

interface Pilot {
  rig: Rig;
  boat: BoatState;
  input: BoatInput;
  /**
   * One tick. 'ai' steers with the game AI, 'line' holds the main centre line, 'coast' leaves the helm centred.
   * `adjust` may change the input after the helm has written it.
   */
  tick(helm: 'ai' | 'line' | 'coast', adjust?: (input: BoatInput) => void): void;
}

/** `wait` ticks pass before the boat is placed, so it arrives at another point of the music. */
function pilot(course: TrackLayout, hull: BoatId, fromS: number, kt: number, boost: boolean, wait = 0): Pilot {
  const rig = createRig({ layout: course, waves: SYNESTHESIA_WAVES, boats: [hull] });
  const boat = rig.boats[0]!;
  boat.frozen = true;
  rig.run(wait);
  boat.frozen = false;
  boat.cursor.branch = 0;
  boat.cursor.s = fromS;
  boat.cursor.mainS = fromS;
  rig.sim.resetBoat(boat, kt);
  const ai = createAIDirector({ sim: rig.sim, layout: course, spline: rig.spline });
  ai.addRacer(boat, 'apexCarver', 11);
  const progress = [{
    boat: 0, lap: 1, distance: fromS, lapTime: 0, lapTimes: [] as number[], bestLap: 0, totalTime: 0, position: 1,
    finished: false, finishTime: 0, nextCheckpoint: 0,
  }];
  const info = { progress, playerId: 0, racing: true, lapCount: 3, time: 0 };
  const input = rig.inputs[0]!;
  const target = createTrackSample();
  let lastS = fromS;
  let first = true;
  return {
    rig, boat, input,
    tick(helm, adjust) {
      // On the first tick the boat's sample is still stale, so keep the placement distance.
      const s = first ? lastS : boat.sample.mainS;
      first = false;
      progress[0]!.distance += wrapDelta(s, lastS, rig.spline.mainLength);
      lastS = s;
      info.time = rig.sim.time;
      if (helm === 'ai') ai.update(rig.inputs, FIXED_DT, info);
      else {
        input.throttle = 1;
        input.pitch = 0;
        input.jump = false;
        input.steer = 0;
        if (helm === 'line') {
          rig.spline.sampleAt(0, boat.cursor.mainS + 40, 0, target);
          const want = Math.atan2(-(target.cx - boat.position.x), -(target.cz - boat.position.z));
          input.steer = Math.max(-1, Math.min(1, -wrapAngle(want - boat.yaw) * 4));
        }
      }
      input.boost = boost;
      boat.fuel = boost ? 12 : 0;
      adjust?.(input);
      rig.run(1);
    },
  };
}

interface Flight {
  past: number; // m from the lip to the touchdown, along the main line
  s: number;
  air: number;
  clear: number;
  fall: number; // m/s downward just before touchdown
  edge: number; // |u| - halfWidth at touchdown (negative = inside the channel)
}

/** Drive until the flight off the lip at `lipS` touches down, or null if the boat never takes off. */
function fly(p: Pilot, lipS: number, seconds = 22): Flight | null {
  const length = p.rig.spline.mainLength;
  const b = p.boat;
  let flying = false;
  let air = 0;
  let clear = 0;
  for (let i = 0; i < seconds / FIXED_DT; i++) {
    const vy = b.velocity.y;
    p.tick('ai');
    const from = wrapDelta(b.sample.mainS, lipS, length);
    // a skip off the chop just short of the lip is not the ramp's flight
    if (flying && !b.airborne && air < 1 && from < 0) {
      flying = false;
      air = 0;
      clear = 0;
    }
    if (!flying && b.airborne && from > -25 && from < 30) flying = true;
    if (!flying) continue;
    air += FIXED_DT;
    clear = Math.max(clear, b.position.y - b.sample.y);
    if (!b.airborne && air > 0.15) {
      return {
        past: wrap(b.sample.mainS - lipS, length), s: b.sample.mainS, air, clear, fall: -vy,
        edge: Math.abs(b.sample.u) - b.sample.halfWidth,
      };
    }
  }
  return null;
}

const EGO_LIP = 4628;

describe('synesthesia layout: flights', () => {
  it('flies the superjump with all nine hulls, with and without Overdrive, into the soft landing zones', () => {
    const course = quietLayout(allStatic());
    for (const hull of ALL_HULLS) {
      for (const boost of [false, true]) {
        // approach from the vortex, through the swell, at four different points of the music
        for (const wait of [0, 113, 322, 561]) {
          const tag = `${hull}${boost ? ' + overdrive' : ''} after ${wait} ticks`;
          const f = fly(pilot(course, hull, 3700, boost ? 170 : 120, boost, wait), EGO_LIP);
          expect(f, tag).not.toBeNull();
          expect(f!.air, tag).toBeGreaterThan(4.4);
          expect(f!.air, tag).toBeLessThan(5.2);
          expect(f!.clear, tag).toBeGreaterThan(50);
          expect(f!.clear, tag).toBeLessThan(66);
          expect(f!.past, tag).toBeGreaterThanOrEqual(250);
          // The fastest case lands a few metres before the line, so "before the line" is deliberately not required.
          expect(f!.s > 4700 || f!.s <= 40, `${tag} lands at s${f!.s.toFixed(0)}`).toBe(true);
          expect(layout.landingZones.some((z) => f!.s >= z.s0 && f!.s <= z.s1), `${tag} lands at s${f!.s.toFixed(0)}`).toBe(true);
          expect(f!.fall, tag).toBeLessThan(38);
          expect(f!.edge, tag).toBeLessThan(-1);
        }
      }
    }
  }, 120_000);

  it('threads all four aerial rings from a centred launch, from the lowest arc to the highest', () => {
    const course = quietLayout(allStatic());
    const aerial = course.rings.filter((r) => r.h >= 6);
    expect(aerial.length).toBe(4);
    const centres = aerial.map((r) => spline.positionAt(0, r.s, r.u, r.h, new THREE.Vector3()));
    const normals = aerial.map((r) => {
      const q = spline.sampleAt(0, r.s, r.u, createTrackSample());
      return new THREE.Vector3(q.tx, q.ty, q.tz).normalize();
    });
    for (const hull of ALL_HULLS) {
      for (const boost of [false, true]) {
        const p = pilot(course, hull, 4360, boost ? 165 : 120, boost);
        const through = new Set<number>();
        const before = new THREE.Vector3();
        for (let i = 0; i < 14 / FIXED_DT && through.size < aerial.length; i++) {
          before.copy(p.boat.position);
          p.tick(p.boat.airborne && p.boat.sample.mainS > 4600 ? 'coast' : 'line');
          aerial.forEach((ring, k) => {
            if (Math.abs(p.boat.sample.mainS - ring.s) > 40) return;
            const d0 = before.clone().sub(centres[k]!).dot(normals[k]!);
            const d1 = p.boat.position.clone().sub(centres[k]!).dot(normals[k]!);
            if (d0 >= 0 || d1 < 0) return;
            const hit = before.clone().lerp(p.boat.position, d0 / (d0 - d1));
            if (hit.distanceTo(centres[k]!) <= ring.radius + RING_TOLERANCE) through.add(k);
          });
        }
        expect(through.size, `${hull}${boost ? ' + overdrive' : ''}`).toBe(4);
      }
    }
  }, 60_000);

  it('still lands inside the channel when the lip is left up to 10 degrees off axis', () => {
    const course = quietLayout(allStatic());
    const turn = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const deg of [-10, -5, 5, 10]) {
      for (const [hull, boost] of [['ironclad', false], ['kraken', true], ['phantom', true]] as [BoatId, boolean][]) {
        const p = pilot(course, hull, 4210, boost ? 170 : 120, boost);
        let thrown = false;
        let air = 0;
        let edge: number | null = null;
        for (let i = 0; i < 22 / FIXED_DT && edge === null; i++) {
          p.tick(thrown ? 'coast' : 'ai');
          const b = p.boat;
          if (!thrown && b.airborne && wrapDelta(b.sample.mainS, EGO_LIP - 8, L) >= 0 && b.sample.mainS < 4670 &&
            b.position.y - b.sample.y > 1) {
            thrown = true;
            turn.setFromAxisAngle(up, -deg * DEG);
            b.velocity.applyQuaternion(turn);
            b.quaternion.premultiply(turn);
          } else if (thrown) {
            air += FIXED_DT;
            if (!b.airborne && air > 0.15) edge = Math.abs(b.sample.u) - b.sample.halfWidth;
          }
        }
        expect(edge, `${hull} ${deg} deg`).not.toBeNull();
        expect(edge!, `${hull} ${deg} deg`).toBeLessThan(0);
      }
    }
  }, 60_000);

  it('only offers the h 7 pods after a bass ramp when the ramp is raised', () => {
    for (const [index, podS] of [[0, 1040], [2, 3670]] as const) {
      const pod = layout.pickups.find((p) => p.branch === 0 && p.s === podS)!;
      expect(pod.h).toBe(7);
      const ramp = layout.ramps[index]!;
      for (const hull of ALL_HULLS) {
        for (const boost of [false, true]) {
          for (const raised of [false, true]) {
            const height = raised ? ramp.height : 1.2;
            const p = pilot(quietLayout([frozen(index, height)]), hull, ramp.s - 260, boost ? 170 : 125, boost);
            let clear = NaN;
            for (let i = 0; i < 12 / FIXED_DT && Number.isNaN(clear); i++) {
              p.tick('ai');
              if (p.boat.sample.mainS >= podS) clear = p.boat.position.y - p.boat.sample.y;
            }
            const reachable = Math.abs(clear - 7) <= PICKUP_GRAB_VERTICAL;
            expect(reachable, `s${podS} ${hull} boost=${boost} lip ${height} clear ${clear.toFixed(1)}`).toBe(raised);
          }
        }
      }
    }
  }, 60_000);

  it('lands every phase of the stepped bass ramps on their straight run-out', () => {
    for (const index of [0, 2]) {
      const source = layout.ramps[index]!;
      const lip = source.s + source.length / 2;
      for (const [hull, boost] of [['barracuda', false], ['ironclad', false], ['spectre', true], ['phantom', true]] as [BoatId, boolean][]) {
        for (let offsetBeats = 0; offsetBeats < 16; offsetBeats++) {
          const def: SynesthesiaRampDef = { ...source, beat: { rest: source.beat!.rest, offsetBeats } };
          const p = pilot(quietLayout([def]), hull, source.s - 260, boost ? 170 : 125, boost);
          let airborneWallHits = 0;
          p.rig.bus.on('collide:wall', () => { if (p.boat.airborne) airborneWallHits++; });
          const f = fly(p, lip, 12);
          const tag = `ramp s${source.s} ${hull} phase ${offsetBeats}`;
          expect(f, tag).not.toBeNull();
          expect(f!.past, tag).toBeLessThan(350);
          expect(f!.air, tag).toBeLessThan(3.6);
          expect(f!.clear, tag).toBeLessThan(16);
          expect(f!.edge, tag).toBeLessThan(0);
          expect(p.boat.tumble, tag).toBeLessThanOrEqual(0);
          expect(airborneWallHits, tag).toBe(0);
        }
      }
    }
  }, 120_000);

  it('keeps a Surge Vault off the Organ ramp inside the vortex shell', () => {
    let closest = Infinity;
    let launched = 0;
    let runs = 0;
    const q = createTrackSample();
    for (const hull of ['ironclad', 'barracuda', 'kraken', 'phantom'] as BoatId[]) {
      for (const boost of [false, true]) {
        for (const lead of [40, 28, 18, 8, 2, -4]) {
          const p = pilot(quietLayout([frozen(2)]), hull, 3330, boost ? 170 : 120, boost);
          let vaulted = false;
          p.rig.bus.on('vault', () => { vaulted = true; launched++; });
          const b = p.boat;
          runs++;
          for (let i = 0; i < 12 / FIXED_DT; i++) {
            p.tick('ai', (input) => {
              // hold the vault button over a stretch before the lip; letting go launches
              const d = wrapDelta(b.sample.mainS, 3605 - lead, L);
              input.jump = !vaulted && d >= 0 && d < 22;
              if (!boost) b.fuel = 3; // a vault needs a little fuel
            });
            const s = b.sample.mainS;
            if (b.cursor.branch === 0 && b.airborne && s >= SYNESTHESIA_TUBE.s0 && s <= SYNESTHESIA_TUBE.s1) {
              spline.sampleAt(0, s, 0, q);
              const fromAxis = Math.hypot(b.sample.u, b.position.y - q.cy - SYNESTHESIA_TUBE.axisHeight);
              closest = Math.min(closest, SYNESTHESIA_TUBE.radius - fromAxis);
            }
            if (s > SYNESTHESIA_TUBE.s1) break;
          }
        }
      }
    }
    expect(launched).toBeGreaterThan(runs * 0.75); // the sweep really did vault
    expect(closest).toBeLessThan(Infinity); // and some of those arcs reached the tube in the air
    expect(closest).toBeGreaterThan(5);
  }, 60_000);

  it('gets every hull into the Whale Throat over the Breach ramp from 125 to 190 kt', () => {
    const course = quietLayout([frozen(1)]);
    for (const hull of ALL_HULLS) {
      for (const kt of [125, 155, 190]) {
        const rig = createRig({ layout: course, waves: SYNESTHESIA_WAVES, boats: [hull] });
        const b = rig.boats[0]!;
        const pose = createRampPose(course.ramps[0]!, rig.spline);
        const back = 44;
        const q = rig.spline.sampleAt(0, 1732 - back, -44, createTrackSample());
        b.cursor.branch = 0;
        b.cursor.s = q.s;
        b.cursor.mainS = q.mainS;
        rig.sim.resetBoat(b, kt);
        b.position.set(pose.x - pose.fx * back, q.y + 0.2, pose.z - pose.fz * back);
        const input = rig.inputs[0]!;
        const t = createTrackSample();
        let inside = 0;
        for (let i = 0; i < 6 / FIXED_DT && inside <= 1.2; i++) {
          input.throttle = b.speed / KT < kt ? 1 : 0.4;
          input.boost = kt > 150;
          b.fuel = kt > 150 ? 12 : 0;
          // straight up the ramp axis, then down the Throat centre line
          let tx: number;
          let tz: number;
          if (b.cursor.branch === 2) {
            rig.spline.sampleAt(2, b.cursor.s + 60, 0, t);
            tx = t.cx;
            tz = t.cz;
          } else {
            const along = (b.position.x - pose.x) * pose.fx + (b.position.z - pose.z) * pose.fz;
            tx = pose.x + pose.fx * (along + 45);
            tz = pose.z + pose.fz * (along + 45);
          }
          const want = Math.atan2(-(tx - b.position.x), -(tz - b.position.z));
          input.steer = Math.max(-1, Math.min(1, -wrapAngle(want - b.yaw) * 4));
          rig.run(1);
          if (b.cursor.branch === 2) inside += FIXED_DT;
        }
        expect(inside, `${hull} at ${kt} kt`).toBeGreaterThan(1.2);
      }
    }
  }, 60_000);
});

interface RaceResult {
  phase: string;
  lap: number;
  finite: boolean;
  minClock: number;
  catastrophePhase: number;
  routes: number[]; // times any boat took branch i
  finished: number; // boats that crossed the line
  resets: string[]; // who, where (branch:s) and when
  walls: number; // collide:wall events of the whole field (a scrape repeats every 0.15 s)
  shortM: number; // the furthest any boat still racing at the end had left to go, m
  time: number; // the player boat's total time, penalties included
}

function race(mode: EventMode, hull: BoatId, seed?: number): RaceResult {
  const course = createSynesthesiaLayout();
  const line = new TrackSpline(course.branches);
  const water = new WaterField(line, SYNESTHESIA_WAVES);
  const base = defaultRaceConfig(course.id, mode, hull, 0);
  const config = seed === undefined ? base : { ...base, seed };
  const bus = new EventBus();
  // the concrete class: resultsFinal says when the rivals have finished too
  const session = createRaceSession(config, { layout: course, spline: line, water, bus }) as RaceSession;
  const driver = createAIDirector({ sim: session.sim, layout: course, spline: line });
  driver.addRacer(session.player, 'apexCarver', config.seed ^ 0x51ed);
  const inputs: BoatInput[] = Array.from({ length: 12 }, () => createBoatInput());
  const result: RaceResult = {
    phase: '', lap: 0, finite: true, minClock: 999, catastrophePhase: 0, routes: course.branches.map(() => 0),
    finished: 0, resets: [], walls: 0, shortM: 0, time: 0,
  };
  bus.on('collide:wall', () => { result.walls++; });
  bus.on('reset', (e) => {
    const c = session.sim.boats[e.boat]!.cursor;
    result.resets.push(`boat ${e.boat} at ${c.branch}:${c.s.toFixed(0)} t${session.sim.time.toFixed(0)}`);
  });
  session.begin();
  const info = { progress: session.progress, playerId: 0, racing: false, lapCount: config.laps, time: 0 };
  const dwell = new Float64Array(12);
  const on = new Int8Array(12);
  for (let tick = 0; tick < 420 / FIXED_DT && session.phase !== 'failed'; tick++) {
    if (session.phase === 'finished' && session.resultsFinal) break;
    info.racing = session.phase === 'racing' || (session.phase === 'finished' && !session.resultsFinal);
    info.time = session.sim.time;
    driver.update(inputs, FIXED_DT, info);
    session.fixedStep(inputs[0]!, FIXED_DT);
    for (const c of session.sim.world.catastrophes) result.catastrophePhase = Math.max(result.catastrophePhase, c.phase);
    if (session.phase === 'racing') result.minClock = Math.min(result.minClock, session.hud.checkpointTime);
    session.sim.boats.forEach((b, i) => {
      const branch = b.cursor.branch;
      if (branch !== on[i]) { on[i] = branch; dwell[i] = 0; }
      if (branch > 0 && !b.finished) {
        const was = dwell[i]!;
        dwell[i] = was + FIXED_DT;
        if (was <= 0.6 && dwell[i]! > 0.6) result.routes[branch]!++;
      }
      if (tick % 60 === 0 && !Number.isFinite(b.position.x + b.position.y + b.position.z + b.speed)) result.finite = false;
    });
  }
  result.phase = session.phase;
  result.lap = session.hud.lap;
  result.finished = session.progress.filter((p) => p.finished).length;
  result.time = session.progress[0]!.finishTime;
  for (const p of session.progress.slice(0, session.sim.boats.length)) {
    if (!p.finished) result.shortM = Math.max(result.shortM, config.laps * line.mainLength - p.distance);
  }
  driver.dispose();
  session.dispose();
  return result;
}

describe('synesthesia layout: AI races', () => {
  let throat = 0;
  const resets: string[] = [];
  const grid: readonly [BoatId, number][] = [
    ['valkyrie', 1], ['kraken', 2], ['barracuda', 3], ['ironclad', 4], ['spectre', 5], ['phantom', 6],
  ];
  for (const [hull, seed] of grid) {
    it(`finishes seeded 12-boat arcade race ${seed} (${hull}) inside the checkpoint clock, using the side routes`, () => {
      const r = race('arcade', hull, seed);
      expect(r.finite).toBe(true);
      expect(r.phase).toBe('finished');
      expect(r.lap).toBe(3);
      // a slow rival can still be on its last lap when results close, 40 s after the player; a stuck one cannot
      expect(r.finished).toBeGreaterThanOrEqual(11);
      expect(r.shortM).toBeLessThan(900);
      expect(r.minClock).toBeGreaterThan(3);
      // 12 boats used to hit the walls 430-660 times a race; since the retune it is about 150-300
      expect(r.walls).toBeLessThan(400);
      expect(r.catastrophePhase).toBe(2);
      expect(r.routes[1]).toBeGreaterThanOrEqual(10); // Lotus Slipstream
      expect(r.routes[3]).toBeGreaterThanOrEqual(10); // Mirror Aisle
      throat += r.routes[2]!;
      resets.push(...r.resets);
    }, 180_000);
  }

  it('sends rivals down the Whale Throat and needs at most 3 resets across those six races', () => {
    expect(throat).toBeGreaterThanOrEqual(1);
    expect(resets.length, resets.join(', ')).toBeLessThanOrEqual(3);
  });

  for (const mode of ['slalom', 'gauntlet'] as const) {
    it(`finishes a one-lap ${mode} run with every craft, without arming The Drop`, () => {
      for (const hull of ALL_HULLS) {
        const r = race(mode, hull);
        expect(r.finite, hull).toBe(true);
        expect(r.phase, hull).toBe('finished');
        expect(r.catastrophePhase, hull).toBe(0);
        expect(r.resets, hull).toEqual([]);
        // hazards cost time without ring penalties, so every craft the AI drives must reach bronze
        if (mode === 'gauntlet') expect(r.time, hull).toBeLessThanOrEqual(layout.par.gauntlet[2]);
      }
    }, 180_000);
  }
});
