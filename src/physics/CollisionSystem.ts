/**
 * Collisions of the headless simulation: channel walls, obstacle cylinders, barge-ramp sides, closed gates and
 * boat-boat contacts.
 * Arcade rules (spec 3.4): a hull is deflected along whatever it hits, never stopped dead, and never leaves the
 * channel. Aegis hulls (Overdrive armour) lose 80% less speed and smash rivals aside. Allocation free.
 *
 * A cylinder moored so close to a wall that a hull cannot pass between them gets a wedge-shaped deflector: on a bare
 * circle the rear wall-side quarter pushes the hull into the wall, the wall pushes it back, and it stops dead.
 */
import { clamp, saturate } from '../core/math';
import { MAX_BOATS, createTrackSample, type TrackSample } from '../core/types';
import type { BoatDyn, SimContext } from './internal';
import { AEGIS_SMASH_REFUND, WALL_SCRUB } from './tuning';
import { boxContact, contact } from './world/boxes';
import {
  BOAT_REACH, BowGuide, calibrateScrub, emit, hullHi, hullLo, limitAegisLoss, resolveContact, spin, surfaceOffset,
  type ContactProfile,
} from './world/common';
import { GATE_PASSABLE } from './world/gates';
import { solidRampDefs, type WorldPoses } from './world/poses';

// ───────────── Contact profiles ─────────────
const HARD_WALL: ContactProfile = {
  restitution: 0.3, scrub: calibrateScrub(0.3, WALL_SCRUB), maxScrub: 0.4, keep: 0.55, yaw: 1, angleScaled: true,
};
const SOFT_WALL: ContactProfile = {
  restitution: 0.1, scrub: calibrateScrub(0.1, 0.05), maxScrub: 0.2, keep: 0.8, yaw: 0.5, angleScaled: true,
};
const OPEN_WALL: ContactProfile = {
  restitution: 0.1, scrub: calibrateScrub(0.1, 0.03), maxScrub: 0.15, keep: 0.85, yaw: 0.4, angleScaled: true,
};
const OBSTACLE: ContactProfile = {
  restitution: 0.25, scrub: calibrateScrub(0.25, WALL_SCRUB), maxScrub: 0.4, keep: 0.55, yaw: 1, angleScaled: true,
};
const GATE: ContactProfile = {
  restitution: 0.2, scrub: 0.35, maxScrub: 0.35, keep: 0, yaw: 0.4, angleScaled: false,
};

const HARD_MARGIN = 0.3; // m: a hard wall's face sits this far inside the channel edge
const OPEN_MARGIN = 40; // m: invisible containment beyond an open channel edge
const WALL_EVENT_GAP = 0.15; // s between collide:wall events while scraping
const WALL_CONTACT = 0.25; // s of BoatState.wallContact after a touch
const ARMOR_SCRUB_CUT = 0.04; // per armour point
const IMPACT_SPEED = 35; // m/s that counts as impact 1.0

/** Lateral distance from the centreline at which the wall pass stops a hull. */
function wallBound(q: TrackSample): number {
  if (q.wall === 'hard') return q.halfWidth - HARD_MARGIN;
  return q.wall === 'soft' ? q.halfWidth : q.halfWidth + OPEN_MARGIN;
}

// Cylinder-against-wall deflector: a flat face that leaves the cylinder on its channel side and runs upstream to the wall.
const DEFLECT_SIN = Math.SQRT1_2; // the face stands at 45 degrees to the wall
const DEFLECT_COS = Math.SQRT1_2;
const SQUEEZE_SLACK = 0.6; // m: a hull fits past a cylinder when the gap to the wall exceeds 2 radii plus this
const DEFLECT_BEHIND_WALL = 4; // m the face carries on past the wall line, so a widening wall opens no crack
const DEFLECT_MAX_PUSH = 0.75; // m per tick: a hull caught inside (a catastrophe landing on it) eases out
const AXIS_SAMPLES = 5; // points along the hull axis tested against the deflector

// Solid ramp sides (world/poses.ts solidRampDefs: the barge ramps and the taller wedges of a 'planar' course). A side
// stops a hull only where the deck stands this far above it, so a hull can still drive up the low end, ride the deck
// and drop off any edge.
const RAMP_FACE_STEP = 1.6; // m, coming up the ramp: the depth at which the hull probes stop seeing the deck
const RAMP_FACE_STEP_ACROSS = 0.8; // m, crossing it: the hull solver then ignores the deck, so nothing holds the hull up
// A side with less open water than this between it and the wall stays open: the corridor along the lodged barge ends in
// its wreckage, so a solid outboard side would turn it into a dead end that stops boats.
const RAMP_FACE_MIN_ROOM = 12; // m
// Nothing lies wrecked beside the ramps of a 'planar' course, and 8 m of water lets a hull through.
const RAMP_FACE_MIN_ROOM_PLANAR = 8; // m
const RAMP_FACE_MAX_PUSH = 0.5; // m per tick

// Boat-boat.
const PAIR_VERTICAL = 1.8;
const PAIR_RESTITUTION = 0.35;
const PAIR_FRICTION = 0.2;
const PAIR_SLOP = 0.01;
const PAIR_PUSH = 0.9; // share of the penetration removed per tick
const FROZEN_MIN_CLOSING = 2; // m/s: grid boats only react to real hits
const SMASH_MIN_CLOSING = 6; // m/s
const SMASH_FULL_CLOSING = 25; // m/s of closing speed that gives a full-strength smash
const SMASH_SIDE_SPEED = 14; // m/s
const SMASH_SPEED_LOSS = 0.35;
const SMASH_SPIN = 2; // rad/s
const COLLIDE_EVENT_GAP = 0.2;
const AEGIS_EVENT_GAP = 0.6;
const SPIN_FROM_CONTACT = 0.5;
const MAX_CONTACT_SPIN = 3;
/** A remote bump of this speed change counts as impact 1.0: the dv an equal-mass pair gets at IMPACT_SPEED closing. */
const BUMP_IMPACT_DV = (IMPACT_SPEED * (1 + PAIR_RESTITUTION)) / 2;

// Closest points found by segSeg().
let segAx = 0;
let segAz = 0;
let segBx = 0;
let segBz = 0;

/** Closest points between 2D segments p1 + s d1 and p2 + t d2; returns the squared distance. */
function segSeg(
  p1x: number, p1z: number, d1x: number, d1z: number, p2x: number, p2z: number, d2x: number, d2z: number,
): number {
  const EPS = 1e-9;
  const rx = p1x - p2x;
  const rz = p1z - p2z;
  const a = d1x * d1x + d1z * d1z;
  const e = d2x * d2x + d2z * d2z;
  const f = d2x * rx + d2z * rz;
  let s: number;
  let t: number;
  if (a <= EPS && e <= EPS) {
    s = 0;
    t = 0;
  } else if (a <= EPS) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1z * rz;
    if (e <= EPS) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1z * d2z;
      const denom = a * e - b * b;
      s = denom > EPS ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  segAx = p1x + d1x * s;
  segAz = p1z + d1z * s;
  segBx = p2x + d2x * t;
  segBz = p2z + d2z * t;
  const dx = segAx - segBx;
  const dz = segAz - segBz;
  return dx * dx + dz * dz;
}

export interface CollisionSystem {
  /** Obstacles and closed gates (before the wall pass). */
  solids(b: BoatDyn): void;
  /** Channel walls: the last word on where a boat may be. */
  walls(b: BoatDyn, dt: number): void;
  /** Boat-boat contacts. */
  pairs(dt: number): void;
  /** Positional wall containment only, after the pair pushes. */
  contain(): void;
  // ── multiplayer (all ids are boat ids; times are sim seconds) ──
  applySmash(attacker: number, victim: number, k: number, side: 1 | -1, rx: number, rz: number): boolean;
  applyBump(boat: number, other: number, dvx: number, dvz: number, dyaw: number): void;
  lastContactAt(a: number, b: number): number;
  lastAegisAt(a: number, b: number): number;
  muteContact(a: number, b: number, until: number): void;
}

/** Index of an unordered boat pair. */
const pairIndex = (a: number, b: number): number => (a < b ? a * MAX_BOATS + b : b * MAX_BOATS + a);

export function createCollisionSystem(ctx: SimContext, poses: WorldPoses): CollisionSystem {
  const world = ctx.world;
  const spline = ctx.spline;
  const hasDoorways = spline.hasDoorways;
  const hidden = ctx.projector.hidden; // routes that do not exist yet: their doorway stays shut
  const obs = poses.obstacles;
  const gates = poses.gates;
  const ramps = poses.solidRamps;
  const guide = new BowGuide();
  const nextWallEvent = new Float64Array(MAX_BOATS);
  const lastCollide = new Float64Array(MAX_BOATS * MAX_BOATS).fill(-1e9);
  const lastAegis = new Float64Array(MAX_BOATS * MAX_BOATS).fill(-1e9);
  // Network races: when a pair last traded an impulse here, and until when its contacts are muted (a remote bump).
  const lastContact = new Float64Array(MAX_BOATS * MAX_BOATS).fill(-Infinity);
  const mutedUntil = new Float64Array(MAX_BOATS * MAX_BOATS).fill(-Infinity);

  // Deflector frame of every cylinder: gap to the nearer wall, along-track unit (t) and unit toward that wall (w).
  const gap = new Float64Array(obs.n);
  const defTx = new Float64Array(obs.n);
  const defTz = new Float64Array(obs.n);
  const defWx = new Float64Array(obs.n);
  const defWz = new Float64Array(obs.n);
  const defReach = new Float64Array(obs.n);
  {
    const q = createTrackSample();
    ctx.layout.obstacles.forEach((o, i) => {
      ctx.spline.sampleAt(o.branch, o.s, o.u, q);
      const side = o.u >= 0 ? 1 : -1;
      gap[i] = wallBound(q) - (Math.abs(o.u) + o.radius);
      const th = Math.sqrt(q.tx * q.tx + q.tz * q.tz) || 1;
      defTx[i] = q.tx / th;
      defTz[i] = q.tz / th;
      defWx[i] = side * q.rx;
      defWz[i] = side * q.rz;
      const lMax = o.radius + Math.max(0, gap[i]!) + DEFLECT_BEHIND_WALL;
      const aMax = (o.radius + lMax * DEFLECT_COS) / DEFLECT_SIN;
      defReach[i] = Math.max(obs.reach[i]!, Math.sqrt(aMax * aMax + lMax * lMax) + BOAT_REACH);
    });
  }

  // Which sides of each solid ramp are solid: bit 1 = the ramp's right side, bit 2 = its left side.
  const solidSides = new Uint8Array(ramps.n);
  {
    const q = createTrackSample();
    const tall = solidRampDefs(ctx.layout);
    const minRoom = ctx.layout.rampLaunch === 'planar' ? RAMP_FACE_MIN_ROOM_PLANAR : RAMP_FACE_MIN_ROOM;
    tall.forEach((def, i) => {
      for (const side of [1, -1]) {
        let room = Infinity;
        for (const end of [-1, 1]) {
          const x = ramps.x[i]! + ramps.fx[i]! * end * ramps.hLength[i]! + ramps.rx[i]! * side * ramps.hWidth[i]!;
          const z = ramps.z[i]! + ramps.fz[i]! * end * ramps.hLength[i]! + ramps.rz[i]! * side * ramps.hWidth[i]!;
          ctx.spline.sampleAt(def.branch, def.s + end * ramps.hLength[i]!, 0, q);
          const u = (x - q.cx) * q.rx + (z - q.cz) * q.rz;
          const outward = side * (ramps.rx[i]! * q.rx + ramps.rz[i]! * q.rz) >= 0 ? 1 : -1;
          room = Math.min(room, wallBound(q) - outward * u);
        }
        if (room >= minRoom) solidSides[i]! |= side > 0 ? 1 : 2;
      }
    });
  }

  // Deepest point found by deflectorContact(): depth, normal x, normal z (a typed array so the stores never box).
  const deep = new Float64Array(3);
  let deepOnFace = false;

  /**
   * Hull capsule against cylinder i plus its deflector (the cylinder and, upstream of it, everything between the face
   * and the wall). Fills `deep`; deepOnFace is true when that point is on the flat face.
   * (cx, cz) runs from the cylinder's centre to the closest point of the hull axis.
   */
  function deflectorContact(b: BoatDyn, i: number, cx: number, cz: number): void {
    const p = b.state.position;
    const ox = obs.x[i]!;
    const oz = obs.z[i]!;
    const r = obs.radius[i]!;
    const R = b.hull.radius;
    const hs = b.hull.halfSpan;
    const tx = defTx[i]!;
    const tz = defTz[i]!;
    const wx = defWx[i]!;
    const wz = defWz[i]!;
    const lMax = r + Math.max(0, gap[i]!) + DEFLECT_BEHIND_WALL;
    deep[0] = 0;
    for (let k = 0; k <= AXIS_SAMPLES; k++) {
      let dx = cx;
      let dz = cz;
      if (k < AXIS_SAMPLES) {
        const off = (k / (AXIS_SAMPLES - 1) - 0.5) * 2 * hs;
        dx = p.x + b.fx * off - ox;
        dz = p.z + b.fz * off - oz;
      }
      const a = dx * tx + dz * tz; // < 0 upstream of the centre
      const l = dx * wx + dz * wz; // > 0 toward the wall
      const face = a < 0 && l < lMax && l * DEFLECT_SIN - a * DEFLECT_COS > 0;
      const len = Math.sqrt(dx * dx + dz * dz);
      const pen = R - (face ? -a * DEFLECT_SIN - l * DEFLECT_COS - r : len - r);
      if (pen <= deep[0]!) continue;
      deep[0] = pen;
      deepOnFace = face;
      if (face) {
        deep[1] = -tx * DEFLECT_SIN - wx * DEFLECT_COS;
        deep[2] = -tz * DEFLECT_SIN - wz * DEFLECT_COS;
      } else {
        deep[1] = len > 1e-3 ? dx / len : -wx;
        deep[2] = len > 1e-3 ? dz / len : -wz;
      }
    }
  }

  function wallHit(b: BoatDyn, impact: number, x: number, y: number, z: number): void {
    const s = b.state;
    const fresh = s.wallContact <= 0;
    s.wallContact = WALL_CONTACT;
    if (!fresh && ctx.time < nextWallEvent[b.id]!) return;
    nextWallEvent[b.id] = ctx.time + WALL_EVENT_GAP;
    // A pure scrape has no normal speed; give it a small impact so sparks still fly.
    const slide = 0.2 * saturate(s.speed / 60);
    emit(ctx, 'collide:wall', b.id, Math.max(saturate(impact / IMPACT_SPEED), slide), x, y, z);
  }

  function obstaclePass(b: BoatDyn): void {
    const n = obs.n;
    if (n === 0) return;
    const s = b.state;
    const p = s.position;
    const hs = b.hull.halfSpan;
    const R = b.hull.radius;
    const scrubMul = 1 - ARMOR_SCRUB_CUT * b.spec.armor;
    let lo = NaN;
    let hi = 0;
    let dyn = 0;
    for (let i = 0; i < n; i++) {
      const squeeze = gap[i]! < 2 * R + SQUEEZE_SLACK; // this hull cannot get past on the wall side
      const reach = squeeze ? defReach[i]! : obs.reach[i]!;
      const ox = obs.x[i]!;
      const oz = obs.z[i]!;
      const ddx = p.x - ox;
      if (ddx > reach || ddx < -reach) continue;
      const ddz = p.z - oz;
      if (ddz > reach || ddz < -reach) continue;
      const c = obs.catastrophe[i]!;
      if (c !== -1 && (c < 0 || world.catastrophes[c]!.phase !== 2)) continue;
      // closest point of the hull axis to the cylinder's centre
      const ax = p.x - b.fx * hs;
      const az = p.z - b.fz * hs;
      const ex = 2 * b.fx * hs;
      const ez = 2 * b.fz * hs;
      const e2 = ex * ex + ez * ez;
      const t = e2 > 1e-6 ? clamp(((ox - ax) * ex + (oz - az) * ez) / e2, 0, 1) : 0.5;
      const dx = ax + ex * t - ox;
      const dz = az + ez * t - oz;
      const rr = R + obs.radius[i]!;
      const d2 = dx * dx + dz * dz;
      if (squeeze) {
        deflectorContact(b, i, dx, dz);
        if (deep[0]! <= 0) continue;
      } else if (d2 >= rr * rr) continue;
      if (lo !== lo) {
        lo = hullLo(b);
        hi = hullHi(b);
        dyn = surfaceOffset(b);
      }
      const base = obs.y[i]! + dyn;
      if (hi < base - 0.5 || lo > base + obs.height[i]!) continue;
      if (squeeze) {
        const push = deepOnFace ? Math.min(deep[0]!, DEFLECT_MAX_PUSH) : deep[0]!;
        const sx = deep[1]!;
        const sz = deep[2]!;
        p.x += sx * push;
        p.z += sz * push;
        const hit = resolveContact(b, sx, sz, OBSTACLE, scrubMul, guide);
        wallHit(b, hit, p.x - sx * R, p.y, p.z - sz * R);
        continue;
      }
      let nx: number;
      let nz: number;
      let d = Math.sqrt(d2);
      if (d > 1e-3) {
        nx = dx / d;
        nz = dz / d;
      } else {
        // the cylinder's axis lies on the hull axis: leave sideways
        nx = -b.fz;
        nz = b.fx;
        const nl = Math.sqrt(nx * nx + nz * nz) || 1;
        nx /= nl;
        nz /= nl;
        d = 0;
      }
      const pen = rr - d;
      p.x += nx * pen;
      p.z += nz * pen;
      const impact = resolveContact(b, nx, nz, OBSTACLE, scrubMul, guide);
      wallHit(b, impact, ox + nx * obs.radius[i]!, p.y, oz + nz * obs.radius[i]!);
    }
  }

  /**
   * Sides of the solid ramps. Only a hull whose centre is beside the footprint is stopped (the top surface is the hull
   * solver's business, so a boat on the deck can still drop off), and it is pushed back out along that side's normal.
   */
  function rampSidePass(b: BoatDyn): void {
    const n = ramps.n;
    const s = b.state;
    const p = s.position;
    const v = s.velocity;
    const R = b.hull.radius;
    const hs = b.hull.halfSpan;
    for (let i = 0; i < n; i++) {
      const reach = ramps.reach[i]!;
      const dx = p.x - ramps.x[i]!;
      if (dx > reach || dx < -reach) continue;
      const dz = p.z - ramps.z[i]!;
      if (dz > reach || dz < -reach) continue;
      const cat = ramps.catastrophe[i]!;
      if (cat !== -1 && (cat < 0 || world.catastrophes[cat]!.phase !== 2)) continue;
      const base = ramps.y[i]!;
      if (p.y < base - 4) continue; // a channel far below
      const rx = ramps.rx[i]!;
      const rz = ramps.rz[i]!;
      const hw = ramps.hWidth[i]!;
      const across = dx * rx + dz * rz;
      const side = across > hw ? 1 : across < -hw ? -1 : 0;
      if (side === 0 || (solidSides[i]! & (side > 0 ? 1 : 2)) === 0) continue;
      const fx = ramps.fx[i]!;
      const fz = ramps.fz[i]!;
      const hl = ramps.hLength[i]!;
      // The deck rises from the low end: for this hull it is a wall from `tallFrom` up to the lip.
      const climbing = v.x * fx + v.z * fz >= 0.5 * Math.sqrt(v.x * v.x + v.z * v.z);
      const step = climbing ? RAMP_FACE_STEP : RAMP_FACE_STEP_ACROSS;
      const tallFrom = ((p.y + step - base) / ramps.height[i]!) * 2 * hl - hl;
      if (tallFrom >= hl) continue;
      let depth = 0;
      for (let k = 0; k < AXIS_SAMPLES; k++) {
        const off = (k / (AXIS_SAMPLES - 1) - 0.5) * 2 * hs;
        const ax = dx + b.fx * off;
        const az = dz + b.fz * off;
        const a = ax * fx + az * fz;
        if (a < tallFrom || a > hl) continue;
        const d = hw + R - side * (ax * rx + az * rz);
        if (d > depth) depth = d;
      }
      if (depth <= 0) continue;
      const nx = side * rx;
      const nz = side * rz;
      const push = Math.min(depth, RAMP_FACE_MAX_PUSH);
      p.x += nx * push;
      p.z += nz * push;
      const hit = resolveContact(b, nx, nz, OBSTACLE, 1 - ARMOR_SCRUB_CUT * b.spec.armor, guide);
      wallHit(b, hit, p.x - nx * R, p.y, p.z - nz * R);
    }
  }

  function gatePass(b: BoatDyn): void {
    const n = gates.n;
    if (n === 0) return;
    const p = b.state.position;
    let lo = NaN;
    let hi = 0;
    let dyn = 0;
    for (let i = 0; i < n; i++) {
      if (world.gateOpen[i]! >= GATE_PASSABLE) continue;
      const r = gates.reach[i]!;
      const dx = p.x - gates.x[i]!;
      if (dx > r || dx < -r) continue;
      const dz = p.z - gates.z[i]!;
      if (dz > r || dz < -r) continue;
      if (lo !== lo) {
        lo = hullLo(b);
        hi = hullHi(b);
        dyn = surfaceOffset(b);
      }
      const base = gates.y[i]! + dyn;
      if (hi < base - 0.5 || lo > base + gates.height[i]!) continue;
      const depth = boxContact(b, gates, i);
      if (depth <= 0) continue;
      p.x += contact.nx * depth;
      p.z += contact.nz * depth;
      const impact = resolveContact(b, contact.nx, contact.nz, GATE, 1, guide);
      wallHit(b, impact, contact.x, p.y, contact.z);
    }
  }

  /** Penetration of the hull's extent across the track beyond the wall line (0 = inside). Fills the outputs. */
  let wallNx = 0;
  let wallNz = 0;
  let wallExt = 0;
  let wallSide = 1;
  let wallKind: ContactProfile = HARD_WALL;
  function wallPenetration(b: BoatDyn): number {
    const s = b.state;
    const q = s.sample;
    const p = s.position;
    const u = (p.x - q.cx) * q.rx + (p.z - q.cz) * q.rz;
    wallExt = Math.abs(b.fx * q.rx + b.fz * q.rz) * b.hull.length * 0.5
      + Math.abs(b.rx * q.rx + b.rz * q.rz) * b.hull.beam * 0.5;
    const bound = wallBound(q);
    wallKind = q.wall === 'hard' ? HARD_WALL : q.wall === 'soft' ? SOFT_WALL : OPEN_WALL;
    wallSide = u >= 0 ? 1 : -1;
    wallNx = -wallSide * q.rx;
    wallNz = -wallSide * q.rz;
    const pen = wallSide * u + wallExt - bound;
    // A doorway (BranchDef.doorway): a window in a hard or soft wall that lets a hull out, on its own side only,
    // into the footprint of the route it opens into. Anywhere else, on the opposite wall, and for a rival (AI) hull
    // unless the secret is a `hunter` one, the wall stays solid.
    if (pen > 0 && hasDoorways && q.wall !== 'open'
      && spline.doorwayOpen(q.branch, q.s, wallSide, p.x, p.y, p.z, hidden, !b.state.isPlayer || b.state.aiDriven === true)) {
      return 0;
    }
    return pen;
  }

  function wallPass(b: BoatDyn, dt: number): void {
    const s = b.state;
    if (s.frozen) return;
    guide.apply(b, dt);
    const pen = wallPenetration(b);
    if (pen <= 0) return;
    const p = s.position;
    p.x += wallNx * pen;
    p.z += wallNz * pen;
    const impact = resolveContact(b, wallNx, wallNz, wallKind, 1, guide);
    wallHit(b, impact, p.x - wallNx * wallExt, p.y, p.z - wallNz * wallExt);
  }

  function boatPair(i: number, j: number, A: BoatDyn, B: BoatDyn): void {
    const sA = A.state;
    const sB = B.state;
    const pA = sA.position;
    const pB = sB.position;
    const hsA = A.hull.halfSpan;
    const hsB = B.hull.halfSpan;
    const d2 = segSeg(
      pA.x - A.fx * hsA, pA.z - A.fz * hsA, 2 * A.fx * hsA, 2 * A.fz * hsA,
      pB.x - B.fx * hsB, pB.z - B.fz * hsB, 2 * B.fx * hsB, 2 * B.fz * hsB,
    );
    const rr = A.hull.radius + B.hull.radius;
    if (d2 >= rr * rr) return;
    const cxA = segAx;
    const czA = segAz;
    const cxB = segBx;
    const czB = segBz;
    let nx = cxB - cxA;
    let nz = czB - czA;
    let dist = Math.sqrt(d2);
    if (dist > 1e-3) {
      nx /= dist;
      nz /= dist;
    } else {
      nx = pB.x - pA.x;
      nz = pB.z - pA.z;
      dist = Math.sqrt(nx * nx + nz * nz);
      if (dist > 1e-3) {
        nx /= dist;
        nz /= dist;
      } else {
        nx = -A.fz;
        nz = A.fx;
      }
      dist = 0;
    }
    const frozenA = sA.frozen;
    const frozenB = sB.frozen;
    const iA = frozenA ? 0 : 1 / A.effMass;
    const iB = frozenB ? 0 : 1 / B.effMass;
    const iSum = iA + iB;
    if (iSum === 0) return;

    // Positional correction, split by inverse mass.
    const pen = Math.max(0, rr - dist - PAIR_SLOP) * PAIR_PUSH;
    pA.x -= nx * pen * (iA / iSum);
    pA.z -= nz * pen * (iA / iSum);
    pB.x += nx * pen * (iB / iSum);
    pB.z += nz * pen * (iB / iSum);

    const vA = sA.velocity;
    const vB = sB.velocity;
    const closing = -((vB.x - vA.x) * nx + (vB.z - vA.z) * nz);
    if (closing <= 0.3) return;
    if ((frozenA || frozenB) && closing < FROZEN_MIN_CLOSING) return;

    // Who is ramming whom: exactly one Aegis hull pushing harder into the other.
    const push = vA.x * nx + vA.z * nz + (vB.x * nx + vB.z * nz); // > 0: A drives into B harder than B into A
    const aegisA = sA.aegis;
    const aegisB = sB.aegis;
    const attacker = aegisA === aegisB ? null : aegisA ? (push > 0 ? A : null) : push < 0 ? B : null;
    const preAx = vA.x;
    const preAz = vA.z;
    const preBx = vB.x;
    const preBz = vB.z;
    const speedA = Math.sqrt(preAx * preAx + preAz * preAz);
    const speedB = Math.sqrt(preBx * preBx + preBz * preBz);

    lastContact[i * MAX_BOATS + j] = ctx.time;
    const jn = ((1 + PAIR_RESTITUTION) * closing) / iSum;
    vA.x -= nx * jn * iA;
    vA.z -= nz * jn * iA;
    vB.x += nx * jn * iB;
    vB.z += nz * jn * iB;

    // a little tangential friction
    const tx = -nz;
    const tz = nx;
    const vt = (vB.x - vA.x) * tx + (vB.z - vA.z) * tz;
    const jt = clamp(vt / iSum, -PAIR_FRICTION * jn, PAIR_FRICTION * jn);
    vA.x += tx * jt * iA;
    vA.z += tz * jt * iA;
    vB.x -= tx * jt * iB;
    vB.z -= tz * jt * iB;

    // yaw kicks from the off-centre contact
    const mx = (cxA + cxB) * 0.5;
    const mz = (czA + czB) * 0.5;
    contactSpin(A, mx, mz, -nx * jn, -nz * jn, iA);
    contactSpin(B, mx, mz, nx * jn, nz * jn, iB);

    if (aegisA) limitAegisLoss(A, speedA);
    if (aegisB) limitAegisLoss(B, speedB);

    const impact = saturate(closing / IMPACT_SPEED);
    const pair = i * MAX_BOATS + j;
    const now = ctx.time;
    const py = (pA.y + pB.y) * 0.5;
    if (now - lastCollide[pair]! >= COLLIDE_EVENT_GAP) {
      lastCollide[pair] = now;
      emit(ctx, 'collide:boat', A.id, impact, mx, py, mz, B.id);
    }

    if (attacker !== null && closing >= SMASH_MIN_CLOSING && now - lastAegis[pair]! >= AEGIS_EVENT_GAP) {
      lastAegis[pair] = now;
      if (attacker === A) aegisSmash(A, B, preBx, preBz, closing, impact, mx, py, mz);
      else aegisSmash(B, A, preAx, preAz, closing, impact, mx, py, mz);
    }
  }

  /** Yaw spin of a hull from impulse (jx,jz) (kg m/s) at world point (px,pz), softened for arcade feel. */
  function contactSpin(b: BoatDyn, px: number, pz: number, jx: number, jz: number, invMass: number): void {
    if (invMass === 0) return;
    const rx = px - b.state.position.x;
    const rz = pz - b.state.position.z;
    const torque = rz * jx - rx * jz;
    // effective inertia grows with the effective mass (Aegis hulls), like the linear response
    const w = (torque * invMass * b.hull.mass * SPIN_FROM_CONTACT) / b.hull.inertiaYaw;
    spin(b, 0, clamp(w, -MAX_CONTACT_SPIN, MAX_CONTACT_SPIN), 0);
  }

  /** The victim loses forward speed from what it had before the hit and is blasted sideways of the attacker. */
  function aegisSmash(
    att: BoatDyn, vic: BoatDyn, preVx: number, preVz: number, closing: number, impact: number,
    x: number, y: number, z: number,
  ): void {
    const k = saturate(closing / SMASH_FULL_CLOSING);
    const hl = Math.sqrt(att.rx * att.rx + att.rz * att.rz) || 1;
    const rx = att.rx / hl;
    const rz = att.rz / hl;
    const dx = vic.state.position.x - att.state.position.x;
    const dz = vic.state.position.z - att.state.position.z;
    const side = dx * rx + dz * rz >= 0 ? 1 : -1;
    smashVictim(vic, preVx, preVz, k, side, rx, rz);
    ctx.giveFuel(att, AEGIS_SMASH_REFUND, false);
    emit(ctx, 'aegis', att.id, impact, x, y, z, vic.id);
  }

  /** The victim's half of an Aegis smash, from its velocity before the hit. */
  function smashVictim(
    vic: BoatDyn, preVx: number, preVz: number, k: number, side: number, rx: number, rz: number,
  ): void {
    const keep = 1 - SMASH_SPEED_LOSS * k;
    const v = vic.state.velocity;
    v.x = preVx * keep + rx * side * SMASH_SIDE_SPEED * k;
    v.z = preVz * keep + rz * side * SMASH_SIDE_SPEED * k;
    spin(vic, 0, side * SMASH_SPIN * k, 0);
  }

  /** The midpoint between two boats, where a contact reported by another machine is drawn and heard. */
  function emitBetween(type: 'aegis' | 'collide:boat', a: BoatDyn, b: BoatDyn, impact: number): void {
    const pa = a.state.position;
    const pb = b.state.position;
    emit(ctx, type, a.id, impact, (pa.x + pb.x) * 0.5, (pa.y + pb.y) * 0.5, (pa.z + pb.z) * 0.5, b.id);
  }

  return {
    solids(b) {
      if (b.state.frozen) return;
      obstaclePass(b);
      rampSidePass(b);
      gatePass(b);
    },
    walls: wallPass,
    pairs() {
      const boats = ctx.dyns;
      const n = boats.length;
      for (let i = 0; i < n - 1; i++) {
        const A = boats[i]!;
        const pA = A.state.position;
        const reachA = A.hull.radius + A.hull.halfSpan;
        for (let j = i + 1; j < n; j++) {
          const B = boats[j]!;
          if (A.state.frozen && B.state.frozen) continue;
          // Network races: a contact between two remote boats is resolved by their owners, and ghosts touch nothing.
          if (A.ghost || B.ghost || (A.external !== null && B.external !== null)) continue;
          if (mutedUntil[i * MAX_BOATS + j]! > ctx.time) continue;
          const pB = B.state.position;
          const reach = reachA + B.hull.radius + B.hull.halfSpan;
          const dx = pB.x - pA.x;
          if (dx > reach || dx < -reach) continue;
          const dz = pB.z - pA.z;
          if (dz > reach || dz < -reach) continue;
          const dy = pB.y - pA.y;
          if (dy >= PAIR_VERTICAL || dy <= -PAIR_VERTICAL) continue;
          boatPair(i, j, A, B);
        }
      }
    },
    contain() {
      const boats = ctx.dyns;
      for (let i = 0; i < boats.length; i++) {
        const b = boats[i]!;
        // A remote boat's walls are its owner's business. On a tight bend of a wide channel a point has two possible
        // cross-sections, and containing a proxy against the other one threw it 22 m sideways.
        if (b.state.frozen || b.external !== null) continue;
        const pen = wallPenetration(b);
        if (pen > 0) {
          b.state.position.x += wallNx * pen;
          b.state.position.z += wallNz * pen;
        }
      }
    },
    applySmash(attacker, victim, k, side, rx, rz) {
      const att = ctx.dyns[attacker];
      const vic = ctx.dyns[victim];
      if (!att || !vic || attacker === victim) return false;
      if (vic.external !== null || vic.ghost || vic.state.frozen) return false;
      const pair = pairIndex(attacker, victim);
      if (ctx.time - lastAegis[pair]! < AEGIS_EVENT_GAP) return false; // this sim already felt it
      lastAegis[pair] = ctx.time;
      lastContact[pair] = ctx.time;
      const strength = saturate(k);
      vic.refreshBasis();
      const v = vic.state.velocity;
      smashVictim(vic, v.x, v.z, strength, side, rx, rz);
      const impact = saturate((strength * SMASH_FULL_CLOSING) / IMPACT_SPEED);
      const pa = att.state.position;
      const pv = vic.state.position;
      emit(ctx, 'aegis', attacker, impact, (pa.x + pv.x) * 0.5, (pa.y + pv.y) * 0.5, (pa.z + pv.z) * 0.5, victim);
      return true;
    },
    applyBump(boat, other, dvx, dvz, dyaw) {
      const b = ctx.dyns[boat];
      const o = ctx.dyns[other];
      if (!b || !o || boat === other || b.external !== null || b.state.frozen) return;
      lastContact[pairIndex(boat, other)] = ctx.time;
      b.refreshBasis();
      b.state.velocity.x += dvx;
      b.state.velocity.z += dvz;
      spin(b, 0, dyaw, 0);
      emitBetween('collide:boat', b, o, saturate(Math.sqrt(dvx * dvx + dvz * dvz) / BUMP_IMPACT_DV));
    },
    lastContactAt: (a, b) => lastContact[pairIndex(a, b)] ?? -Infinity,
    lastAegisAt: (a, b) => {
      const at = lastAegis[pairIndex(a, b)] ?? -1e9;
      return at <= -1e9 ? -Infinity : at;
    },
    muteContact(a, b, until) {
      mutedUntil[pairIndex(a, b)] = until;
    },
  };
}
