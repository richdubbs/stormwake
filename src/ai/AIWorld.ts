/**
 * Static course knowledge the AI queries each tick: hazards, obstacles, destructibles, pickups, ramps, gates and
 * branch mouths, all pre-resolved to world coordinates once at construction.
 */
import { clamp } from '../core/math';
import { createTrackSample, GRAVITY, type TrackLayout, type TrackSample } from '../core/types';
import type { WorldState } from '../core/contracts';
import { gateIsOpenAt } from '../physics/world/gates';
import { createRampPose, type RampPose } from '../tracks/ramps';
import type { TrackSpline } from '../tracks/TrackSpline';

/** Kinds of things that can block a probe. */
export const enum Thr {
  Rival = 0,
  Hazard = 1,
  Obstacle = 2,
  Destructible = 3,
  Gate = 4,
  Ramp = 5,
  Zone = 6,
}

export interface BranchMouth {
  branch: number;
  entryMainS: number;
  exitMainS: number;
  kind: 'main' | 'alt' | 'shortcut';
  requiresBoost: boolean;
  risk: number;
  length: number;
  /** Entry point (first spline point) in world space. */
  ex: number; ey: number; ez: number;
  /** Horizontal unit tangent at the entry and its right vector. */
  etx: number; etz: number; erx: number; erz: number;
  /** Surface height at the entry minus the main surface height beside it (raised > 0). */
  rise: number;
  /** Lateral offset of the exit relative to the main centre-line at exitMainS. */
  exitU: number;
  /** Main-line length between entry and exit minus branch length (positive = branch is shorter). */
  gain: number;
  /** Index of a gate on the mouth, or -1. */
  gate: number;
  /** Ramp (index into RampPose list) that leads to the entry, or -1. */
  ramp: number;
  /** Ramp launch apex estimate, m (0 when no ramp). */
  rampApex: number;
  /** Index of the catastrophe that opens the route, or -1. */
  cat: number;
  /** A hidden route (BranchDef.secret). False on every route of every older course. */
  secret: boolean;
  /**
   * May a rival plan this route (roll the dice at its mouth, run up to it)? True for every ordinary route and for a
   * secret that says `ai: 'hunter'` and leaves the main loop itself. False for a secret that says `ai: 'never'` (the
   * default) and for ANY route off a route (`secret.parent` not the main loop): rivals plan from the main loop only.
   */
  aiTakes: boolean;
}

/**
 * The AI's policy for hidden routes, one answer per branch (see SecretDef in core/types.ts). Pure: it reads the layout
 * only, so tests and tools can ask it without building a whole AIWorld.
 *  - `secret`:  the branch carries a SecretDef;
 *  - `aiTakes`: rivals may plan it (see BranchMouth.aiTakes);
 *  - `hunter`:  it says `ai: 'hunter'` (rivals use its doorway too: TrackSpline.doorwayOpen(rival)).
 */
export function secretPolicy(layout: TrackLayout, branch: number): { secret: boolean; aiTakes: boolean; hunter: boolean } {
  const sec = layout.branches[branch]?.secret;
  if (!sec) return { secret: false, aiTakes: true, hunter: false };
  const hunter = sec.ai === 'hunter';
  const offMain = (sec.parent ?? 0) !== 0;
  return { secret: true, aiTakes: hunter && !offMain, hunter };
}

export class AIWorld {
  // Hazards / obstacles / destructibles share a flat layout: x, z, radius, source index.
  readonly hazX: Float64Array;
  readonly hazZ: Float64Array;
  readonly hazAlways: Uint8Array;
  readonly hazBranch: Int16Array;
  readonly hazS: Float64Array;
  readonly hazU: Float64Array;
  readonly obsX: Float64Array;
  readonly obsZ: Float64Array;
  readonly obsR: Float64Array;
  readonly obsCat: Int16Array;
  readonly obsBranch: Int16Array;
  readonly obsS: Float64Array;
  readonly obsU: Float64Array;
  readonly desX: Float64Array;
  readonly desZ: Float64Array;
  readonly desR: Float64Array;
  readonly desBranch: Int16Array;
  readonly desS: Float64Array;
  readonly desU: Float64Array;
  readonly gateX: Float64Array;
  readonly gateZ: Float64Array;
  readonly gateR: Float64Array;
  readonly gateBranch: Int16Array;
  readonly gateS: Float64Array;
  readonly gateU: Float64Array;
  readonly rampBranch: Int16Array;
  readonly rampS: Float64Array;
  readonly rampU: Float64Array;
  readonly pickX: Float64Array;
  readonly pickZ: Float64Array;
  readonly pickY: Float64Array;
  readonly pickBranch: Int16Array;
  readonly pickS: Float64Array;
  readonly pickU: Float64Array;
  readonly pickValue: Float64Array; // fuel seconds it is worth to the AI
  readonly ramps: RampPose[];
  readonly rampR: Float64Array; // circle that encloses the wedge
  readonly rampCat: Int16Array;
  /**
   * Per ramp: 1 when it is the feeder ramp of a hidden route that rivals must never take (SecretDef.feederRamps of a
   * secret whose `ai` is not 'hunter'). The Racer treats such a ramp as an unusable block: its line goes round it, it
   * never aims at it and never launches off it, so no rival is thrown onto the ledge behind it. All zero on a course
   * without secrets.
   */
  readonly rampBarred: Uint8Array;
  /** At least one ramp is barred (rampBarred): the Racer keeps its steering target off it (Racer.keepOffRamps). */
  readonly hasBarredRamps: boolean;
  /** The course has at least one hidden route. Everything secret-specific in the AI is behind this. */
  readonly hasSecrets: boolean;
  readonly mouths: BranchMouth[] = [];
  readonly catX: Float64Array;
  readonly catZ: Float64Array;

  constructor(readonly layout: TrackLayout, readonly spline: TrackSpline) {
    const tmp = createTrackSample();
    const place = (branch: number, s: number, u: number, out: { x: number; z: number; y: number }): void => {
      spline.sampleAt(branch, s, u, tmp);
      out.x = tmp.cx + tmp.rx * u;
      out.z = tmp.cz + tmp.rz * u;
      out.y = tmp.y;
    };
    const p = { x: 0, y: 0, z: 0 };

    const hz = layout.hazards;
    this.hazX = new Float64Array(hz.length);
    this.hazZ = new Float64Array(hz.length);
    this.hazAlways = new Uint8Array(hz.length);
    this.hazBranch = new Int16Array(hz.length);
    this.hazS = new Float64Array(hz.length);
    this.hazU = new Float64Array(hz.length);
    hz.forEach((h, i) => {
      place(h.branch, h.s, h.u, p);
      this.hazX[i] = p.x;
      this.hazZ[i] = p.z;
      this.hazAlways[i] = h.always ? 1 : 0;
      this.hazBranch[i] = h.branch;
      this.hazS[i] = h.s;
      this.hazU[i] = h.u;
    });

    const ob = layout.obstacles;
    this.obsX = new Float64Array(ob.length);
    this.obsZ = new Float64Array(ob.length);
    this.obsR = new Float64Array(ob.length);
    this.obsCat = new Int16Array(ob.length);
    this.obsBranch = new Int16Array(ob.length);
    this.obsS = new Float64Array(ob.length);
    this.obsU = new Float64Array(ob.length);
    ob.forEach((o, i) => {
      place(o.branch, o.s, o.u, p);
      this.obsX[i] = p.x;
      this.obsZ[i] = p.z;
      this.obsR[i] = o.radius;
      this.obsCat[i] = this.catIndex(o.catastrophe);
      this.obsBranch[i] = o.branch;
      this.obsS[i] = o.s;
      this.obsU[i] = o.u;
    });

    const de = layout.destructibles;
    this.desX = new Float64Array(de.length);
    this.desZ = new Float64Array(de.length);
    this.desR = new Float64Array(de.length);
    this.desBranch = new Int16Array(de.length);
    this.desS = new Float64Array(de.length);
    this.desU = new Float64Array(de.length);
    de.forEach((d, i) => {
      place(d.branch, d.s, d.u, p);
      this.desX[i] = p.x;
      this.desZ[i] = p.z;
      this.desR[i] = Math.max(d.width, d.depth) * 0.5;
      this.desBranch[i] = d.branch;
      this.desS[i] = d.s;
      this.desU[i] = d.u;
    });

    const ga = layout.gates;
    this.gateX = new Float64Array(ga.length);
    this.gateZ = new Float64Array(ga.length);
    this.gateR = new Float64Array(ga.length);
    this.gateBranch = new Int16Array(ga.length);
    this.gateS = new Float64Array(ga.length);
    this.gateU = new Float64Array(ga.length);
    ga.forEach((g, i) => {
      place(g.branch, g.s, g.u, p);
      this.gateX[i] = p.x;
      this.gateZ[i] = p.z;
      this.gateR[i] = g.width * 0.5;
      this.gateBranch[i] = g.branch;
      this.gateS[i] = g.s;
      this.gateU[i] = g.u;
    });

    const pk = layout.pickups;
    this.pickX = new Float64Array(pk.length);
    this.pickZ = new Float64Array(pk.length);
    this.pickY = new Float64Array(pk.length);
    this.pickBranch = new Int16Array(pk.length);
    this.pickS = new Float64Array(pk.length);
    this.pickU = new Float64Array(pk.length);
    this.pickValue = new Float64Array(pk.length);
    pk.forEach((k, i) => {
      place(k.branch, k.s, k.u, p);
      this.pickX[i] = p.x;
      this.pickZ[i] = p.z;
      this.pickY[i] = k.h ?? 1.1;
      this.pickBranch[i] = k.branch;
      this.pickS[i] = k.s;
      this.pickU[i] = k.u;
      this.pickValue[i] = k.kind === 'blue' ? 4 : k.kind === 'crimson' ? 9 : 14;
    });

    this.ramps = layout.ramps.map((r) => createRampPose(r, spline));
    this.rampR = new Float64Array(this.ramps.length);
    this.rampCat = new Int16Array(this.ramps.length);
    this.rampBranch = new Int16Array(this.ramps.length);
    this.rampS = new Float64Array(this.ramps.length);
    this.rampU = new Float64Array(this.ramps.length);
    this.ramps.forEach((r, i) => {
      this.rampR[i] = Math.hypot(r.def.width * 0.5, r.def.length * 0.5);
      this.rampCat[i] = this.catIndex(r.def.catastrophe);
      this.rampBranch[i] = r.def.branch;
      this.rampS[i] = r.def.s;
      this.rampU[i] = r.def.u;
    });

    // Hidden routes: which ramps the rivals must keep off (a 'hunter' route may use its own feeder).
    this.rampBarred = new Uint8Array(this.ramps.length);
    let secrets = false;
    layout.branches.forEach((def, b) => {
      if (!def.secret) return;
      secrets = true;
      if (secretPolicy(layout, b).hunter) return;
      for (const i of def.secret.feederRamps ?? []) {
        if (Number.isInteger(i) && i >= 0 && i < this.rampBarred.length) this.rampBarred[i] = 1;
      }
    });
    this.hasSecrets = secrets;
    this.hasBarredRamps = this.rampBarred.some((v) => v === 1);

    const cs = layout.catastrophes;
    this.catX = new Float64Array(cs.length);
    this.catZ = new Float64Array(cs.length);
    cs.forEach((c, i) => {
      this.catX[i] = c.x;
      this.catZ[i] = c.z;
    });

    for (let b = 1; b < spline.branchCount; b++) this.mouths.push(this.buildMouth(b, tmp));
  }

  private catIndex(id: string | undefined): number {
    return id === undefined ? -1 : this.layout.catastrophes.findIndex((c) => c.id === id);
  }

  private buildMouth(b: number, tmp: TrackSample): BranchMouth {
    const sp = this.spline;
    const info = sp.branchInfo(b);
    const mainLen = sp.mainLength;
    sp.sampleAt(b, 0, 0, tmp);
    const ex = tmp.cx;
    const ey = tmp.cy;
    const ez = tmp.cz;
    const h = Math.hypot(tmp.tx, tmp.tz) || 1;
    const etx = tmp.tx / h;
    const etz = tmp.tz / h;
    const erx = -etz;
    const erz = etx;
    // Main surface beside the entry.
    sp.sampleAt(0, info.entryMainS, 0, tmp);
    const uE = (ex - tmp.cx) * tmp.rx + (ez - tmp.cz) * tmp.rz;
    const mainY = tmp.cy + clamp(uE, -tmp.halfWidth, tmp.halfWidth) * tmp.bankTan;
    const rise = ey - mainY;
    // Exit lateral offset.
    sp.sampleAt(b, info.length, 0, tmp);
    const xx = tmp.cx;
    const xz = tmp.cz;
    sp.sampleAt(0, info.exitMainS, 0, tmp);
    const exitU = (xx - tmp.cx) * tmp.rx + (xz - tmp.cz) * tmp.rz;
    let span = info.exitMainS - info.entryMainS;
    if (span < 0) span += mainLen;
    // Gate on the mouth.
    let gate = -1;
    this.layout.gates.forEach((g, i) => {
      if (g.branch === b && g.s < Math.max(60, info.length * 0.25) && gate < 0) gate = i;
    });
    const policy = secretPolicy(this.layout, b);
    const mouth: BranchMouth = {
      branch: b, entryMainS: info.entryMainS, exitMainS: info.exitMainS, kind: info.kind,
      requiresBoost: info.requiresBoost, risk: info.risk, length: info.length,
      ex, ey, ez, etx, etz, erx, erz, rise, exitU, gain: span - info.length, gate, ramp: -1, rampApex: 0,
      cat: this.catIndex(this.layout.branches[b]!.catastrophe),
      secret: policy.secret, aiTakes: policy.aiTakes,
    };
    // A ramp whose forward axis leads to the entry within a short distance.
    let best = Infinity;
    this.ramps.forEach((r, i) => {
      if (r.def.catastrophe || this.rampBarred[i]) return;
      const lipx = r.x + r.fx * r.def.length * 0.5;
      const lipz = r.z + r.fz * r.def.length * 0.5;
      const dx = ex - lipx;
      const dz = ez - lipz;
      const along = dx * r.fx + dz * r.fz;
      const across = dx * r.rx + dz * r.rz;
      if (along < -4 || along > 260) return;
      if (Math.abs(across) > 14 + 0.12 * Math.max(0, along)) return;
      const score = Math.abs(across) + along * 0.1;
      if (score < best) {
        best = score;
        mouth.ramp = i;
      }
    });
    if (mouth.ramp >= 0) {
      const r = this.ramps[mouth.ramp]!;
      const slope = r.def.height / r.def.length;
      mouth.rampApex = slope; // multiplied by speed^2 / 2g at use time
    }
    return mouth;
  }

  /**
   * Is the timed gate open at time t? Same phase rule as the world system: a song-locked gate (GateDef.phaseBeats) is
   * answered by the world's own gateIsOpenAt, every other gate by the index phase this file has always used.
   */
  gateOpenAt(i: number, t: number): boolean {
    const g = this.layout.gates[i]!;
    if (g.phaseBeats !== undefined) return gateIsOpenAt(g.period, g.openFraction, i, t, g.phaseBeats);
    const phase = (((t + i * g.period * 0.37) % g.period) + g.period) % g.period;
    return phase < g.openFraction * g.period;
  }

  /** Is the hazard currently armed (present)? */
  hazardActive(i: number, w: WorldState): boolean {
    return (this.hazAlways[i] === 1 || w.mode === 'gauntlet') && w.hazardReadyAt[i]! <= w.time;
  }

  /**
   * Will the route exist at time t? (The Breakwater Leap opens when the barge has landed.) While the barge is falling
   * its landing time is known, so a driver who will arrive after it may already line up; before that, never.
   */
  mouthOpenAt(m: BranchMouth, w: WorldState, t: number): boolean {
    if (m.cat < 0) return true;
    const c = w.catastrophes[m.cat]!;
    return c.phase === 2 || (c.phase === 1 && t >= c.impactAt);
  }

  obstacleActive(i: number, w: WorldState): boolean {
    const c = this.obsCat[i]!;
    return c < 0 || w.catastrophes[c]?.phase === 2;
  }

  rampActive(i: number, w: WorldState): boolean {
    const c = this.rampCat[i]!;
    return c < 0 || w.catastrophes[c]?.phase === 2;
  }

  /** Apex height (m) a ramp of slope tan(theta) launches a boat of horizontal speed v to. */
  static rampApex(slope: number, v: number): number {
    const vy = v * slope / Math.sqrt(1 + slope * slope);
    return (vy * vy) / (2 * GRAVITY);
  }
}
