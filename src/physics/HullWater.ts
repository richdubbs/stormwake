/**
 * Fast water query for the hull probes. Equivalent to WaterField.sample() but organised around one boat:
 * the track projection is done once per boat per tick and every probe reuses it (first-order extrapolation of
 * the spline surface), the Gerstner swell is evaluated once per probe from a shared horizontal-displacement
 * estimate, and Kelvin wakes are linearised around the hull centre. On a beat course the travelling kick swell
 * (main branch only) joins the UNDAMPED base channel, so wave damping never touches it. Allocation free.
 */
import { clamp } from '../core/math';
import { swellScale, type WaterField } from '../water/AnalyticalWaves';
import type { RampPose } from '../tracks/ramps';
import { rampFootRunOn, rampSurfaceHeight } from '../tracks/ramps';
import type { BoatDyn } from './internal';

const NO_RAMP = -1e9;

export class HullWater {
  // ── Results of probe() ──
  yBase = 0; // spline base surface at the probe
  yDyn = 0; // swell + wake + event offset (what wave damping acts on)
  yRamp = NO_RAMP; // ramp top surface at the probe, NO_RAMP when none
  rampHit = -1; // index of the ramp yRamp belongs to (stale while yRamp is NO_RAMP)
  /** Surface slope components: normal = normalize(sx, 1, sz). Ramp slopes are in rampSx/rampSz. */
  sx = 0; sz = 0;
  rampSx = 0; rampSz = 0;

  // ── Boat-level cache (prepare) ──
  private cx = 0; private cz = 0;
  private thx = 0; private thz = -1; // horizontal track tangent
  private rtx = 1; private rtz = 0; // horizontal track right
  private u0 = 0; private uc0 = 0; private hw = 30; private bankTan = 0; private gradAlong = 0;
  private baseY = 0;
  private scale = 1; private dispX = 0; private dispZ = 0;
  private sy0 = 0; private snx0 = 0; private snz0 = 0;
  private keep = 1; // fraction of swell slope kept after wave damping
  private flat = false;
  wakeH = 0; wgx = 0; wgz = 0; // Kelvin-wake height at the hull centre and its gradient (read by wake-jump logic)
  private events = false;
  // Beat swell: on only on the main branch of a beat course.
  private beat = false;
  private beatMainS = 0; // main-line distance of the hull centre
  private beatPerM = 1; // main-line metres per horizontal metre along the track
  private beatSlope = 0; // horizontal gradient of the beat swell along the track at the hull centre
  private readonly near = new Int32Array(8);
  private readonly wakeFlip = new Uint8Array(16);
  private readonly wakeAge = new Uint8Array(16);
  private readonly wakeCache = new Float64Array(16 * 5);
  private nearCount = 0;
  // Boat-centre results.
  centreYDyn = 0;

  constructor(
    private readonly water: WaterField,
    private readonly ramps: readonly RampPose[],
    private readonly rampActive: (index: number) => boolean,
    /** TrackLayout.rampLaunch === 'planar': every deck's plane runs on, below the water, behind its foot. */
    private readonly planar = false,
  ) {}

  /** Drop cached per-boat state (after a teleport). */
  forget(id: number): void {
    this.wakeAge[id] = 3;
    this.wakeFlip[id] = 0;
    for (let k = 0; k < 5; k++) this.wakeCache[id * 5 + k] = 0;
  }

  /** Call after the boat's TrackSample was refreshed for this tick. */
  prepare(d: BoatDyn, t: number, flat: boolean, eventsActive: boolean): void {
    const s = d.state;
    const q = s.sample;
    const p = s.position;
    this.cx = p.x;
    this.cz = p.z;
    const th = Math.sqrt(q.tx * q.tx + q.tz * q.tz) || 1;
    this.thx = q.tx / th;
    this.thz = q.tz / th;
    this.gradAlong = q.ty / th;
    this.rtx = q.rx;
    this.rtz = q.rz;
    this.hw = q.halfWidth;
    this.bankTan = q.bankTan;
    this.u0 = q.u;
    this.uc0 = clamp(q.u, -q.halfWidth, q.halfWidth);
    this.baseY = q.y;
    this.keep = 1 - 0.85 * d.spec.waveDamping;
    this.flat = flat;
    this.events = eventsActive;

    // Swell: invert the horizontal Gerstner displacement at the hull centre (same as WaterField.swellAt).
    const w = this.water;
    this.scale = swellScale(q.waves, q.slope);
    let x0 = p.x;
    let z0 = p.z;
    for (let i = 0; i < 2; i++) {
      const dd = w.displacement(x0, z0, t, this.scale);
      x0 = p.x - dd.x;
      z0 = p.z - dd.z;
    }
    const f = w.displacement(x0, z0, t, this.scale);
    this.dispX = p.x - x0;
    this.dispZ = p.z - z0;
    this.sy0 = f.y;
    this.snx0 = f.nx / f.ny;
    this.snz0 = f.nz / f.ny;

    // Wake: height at the centre plus a linearised gradient. The Kelvin query is the most expensive thing in
    // the tick, so each boat evaluates it on alternate ticks (staggered by id) and extrapolates the other.
    const id = d.id;
    this.wakeFlip[id] = this.wakeFlip[id]! ^ 1;
    if (this.wakeFlip[id] === (id & 1) || this.wakeAge[id]! > 2) {
      let h0 = 0;
      let gx = 0;
      let gz = 0;
      const wh = w.wakeHeight(p.x, p.y, p.z, t, id);
      if (wh > 0.01 || wh < -0.01) {
        h0 = wh;
        const E = 0.8;
        gx = (w.wakeHeight(p.x + E, p.y, p.z, t, id) - wh) / E;
        gz = (w.wakeHeight(p.x, p.y, p.z + E, t, id) - wh) / E;
      }
      this.wakeCache[id * 5] = h0;
      this.wakeCache[id * 5 + 1] = gx;
      this.wakeCache[id * 5 + 2] = gz;
      this.wakeCache[id * 5 + 3] = p.x;
      this.wakeCache[id * 5 + 4] = p.z;
      this.wakeAge[id] = 0;
    } else {
      this.wakeAge[id] = this.wakeAge[id]! + 1;
    }
    {
      const k = id * 5;
      const gx = this.wakeCache[k + 1]!;
      const gz = this.wakeCache[k + 2]!;
      this.wakeH = this.wakeCache[k]! + gx * (p.x - this.wakeCache[k + 3]!) + gz * (p.z - this.wakeCache[k + 4]!);
      this.wgx = gx;
      this.wgz = gz;
      if (this.wakeH > 1.6) this.wakeH = 1.6;
      else if (this.wakeH < -0.8) this.wakeH = -0.8;
    }

    // Near ramps.
    this.nearCount = 0;
    const vx = s.velocity.x;
    const vz = s.velocity.z;
    const vsp = Math.sqrt(vx * vx + vz * vz);
    for (let i = 0; i < this.ramps.length && this.nearCount < 8; i++) {
      const rp = this.ramps[i]!;
      const reach = rp.def.length * 0.5 + rp.def.width * 0.5 + d.hull.length + (this.planar ? rampFootRunOn(rp) : 0);
      const dx = p.x - rp.x;
      const dz = p.z - rp.z;
      if (dx * dx + dz * dz >= reach * reach || !this.rampActive(i)) continue;
      // A ramp is only a ramp for a boat coming up it: from the side or behind it is ignored (no launcher).
      if (vsp > 4 && (vx * rp.fx + vz * rp.fz) / vsp < 0.5) continue;
      this.near[this.nearCount++] = i;
    }
    this.centreYDyn = this.sy0 + this.wakeH + (eventsActive ? w.eventHeight(p.x, p.y, p.z, t) : 0);

    this.beat = w.beatSwellField !== null && q.branch === 0;
    if (this.beat) {
      this.beatMainS = q.mainS;
      this.beatPerM = 1 / th;
      const kick = w.beatSwellAt(q.mainS, t);
      // Part of the surface the hull rides, so part of the hug reference too.
      this.centreYDyn += kick.h;
      this.beatSlope = kick.dhds * this.beatPerM;
    }
  }

  /** Whether a hull climbing ramp i is let off the surface hug (RampDef.hugOff). */
  hugOff(i: number): boolean {
    return this.ramps[i]?.def.hugOff === true;
  }

  /** The ceiling on the upward speed of a flight off ramp i, m/s (RampDef.launchMaxVy; Infinity without one). */
  launchMaxVy(i: number): number {
    return this.ramps[i]?.def.launchMaxVy ?? Infinity;
  }

  /** Whether (x, z) lies within the width of ramp i, wherever it is along the ramp. */
  overRampWidth(i: number, x: number, z: number): boolean {
    const rp = this.ramps[i];
    return rp !== undefined && Math.abs((x - rp.x) * rp.rx + (z - rp.z) * rp.rz) <= rp.def.width / 2;
  }

  /** Hull-centre surface normal slope components (damped), for attitude alignment. */
  centreSlope(): void {
    const q = this.bankTan;
    const hwOk = Math.abs(this.u0) < this.hw ? q : 0;
    this.sx = this.snx0 * this.keep - (this.thx * this.gradAlong + this.rtx * hwOk) - this.wgx;
    this.sz = this.snz0 * this.keep - (this.thz * this.gradAlong + this.rtz * hwOk) - this.wgz;
    if (this.beat) {
      this.sx -= this.thx * this.beatSlope;
      this.sz -= this.thz * this.beatSlope;
    }
  }

  probe(px: number, py: number, pz: number, t: number): void {
    const dx = px - this.cx;
    const dz = pz - this.cz;
    const along = dx * this.thx + dz * this.thz;
    const lat = dx * this.rtx + dz * this.rtz;
    const uP = this.u0 + lat;
    const uc = clamp(uP, -this.hw, this.hw);
    const bt = uP > -this.hw && uP < this.hw ? this.bankTan : 0;
    this.yBase = this.baseY + (uc - this.uc0) * this.bankTan + along * this.gradAlong;

    let sy: number;
    let snx: number;
    let snz: number;
    if (this.flat) {
      sy = this.sy0;
      snx = this.snx0;
      snz = this.snz0;
    } else {
      const w = this.water.displacement(px - this.dispX, pz - this.dispZ, t, this.scale);
      sy = w.y;
      snx = w.nx / w.ny;
      snz = w.nz / w.ny;
    }
    let dyn = sy;
    if (this.wakeH !== 0) dyn += clamp(this.wakeH + this.wgx * dx + this.wgz * dz, -0.8, 1.6);
    if (this.events) dyn += this.water.eventHeight(px, py, pz, t);
    this.yDyn = dyn;
    this.sx = snx * this.keep - (this.thx * this.gradAlong + this.rtx * bt) - this.wgx;
    this.sz = snz * this.keep - (this.thz * this.gradAlong + this.rtz * bt) - this.wgz;
    if (this.beat) {
      const kick = this.water.beatSwellAt(this.beatMainS + along * this.beatPerM, t);
      this.yBase += kick.h;
      const grad = kick.dhds * this.beatPerM;
      this.sx -= this.thx * grad;
      this.sz -= this.thz * grad;
    }

    let best = NO_RAMP;
    for (let k = 0; k < this.nearCount; k++) {
      const rp = this.ramps[this.near[k]!]!;
      const hgt = rampSurfaceHeight(rp, px, pz, this.planar ? rampFootRunOn(rp) : 0);
      // A probe far inside the wedge came in from the side or behind: the ramp is not a launcher from there.
      if (hgt > best && hgt - py < 1.6) {
        best = hgt;
        this.rampHit = this.near[k]!;
        const slope = rp.height / rp.def.length; // live lip height: bass ramps move
        this.rampSx = -slope * rp.fx;
        this.rampSz = -slope * rp.fz;
      }
    }
    this.yRamp = best;
  }
}
