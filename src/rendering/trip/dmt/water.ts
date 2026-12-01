/**
 * The DMT water surface: one call that drives the water's colour, glow and normals.
 *
 * THE WATER IS FULL OF HOLES INTO ANOTHER PLACE. On a honeycomb of pools:
 *   the flower    a pattern blooms in a ring round each pool (chrysanthemum and sunflower of eyes by turns),
 *                 pouring outward from its middle for ever
 *   the well      the middle of every pool opens into a funnel that really goes DOWN: each pixel's view ray is
 *                 bent into the water and cast against a cone, so the jewelled walls, their rings of petals and
 *                 eyes and the burning point at the bottom move with true parallax as you race over them
 *   the figure    a cymatic flower, drawn as burning gold sand lines, whose shape follows the music
 *   the current   between the pools a second pattern flows (a quasicrystal star web), and where three pools meet
 *                 sits a small rosette: flowers at two scales, wells inside flowers
 * Everything is looked up through the wave slope, so it swims like liquid. Far away, where no pattern can be
 * resolved, every pool is still a flower: petalled rings pouring out round a dark mouth with a bright heart.
 *
 * HEIGHT. Two exact fields in world metres: travelling seven-fold quasicrystal ripples everywhere, and the cymatic
 * flower in each pool. Both have analytic gradients, so the normals match the figures you see, reshape with them
 * and swell on every beat.
 *
 * It adds no texture, sampler or material uniform. Height needs no derivatives, so dmtWaterHeightNode may also
 * displace vertices. Visual only: the physics water must not follow it.
 */
import { T, type Node } from '../../vfx/tsl';
import { TAU, bands, hexCell, hexEdge, line, resolve, settle, tri, type DmtDetail } from './core';
import { dmtColorNode, dmtGlowNode } from './palette';
import { dmtLook, dmtSignalNode, dmtSlantPixelNode, type DmtLookOptions } from './mapping';
import { dmtChladniField, dmtCrystalField, type DmtPatternId } from './patterns';
import type { DmtUniforms } from './uniforms';

/** Distance between pool centres, m. */
export const DMT_POOL_SPACING_M = 23;
/** Metres per unit of the cymatic plate inside a pool. */
export const DMT_PLATE_M = 5.6;
/** Wavelength of the quasicrystal ripples, m. */
export const DMT_RIPPLE_M = 6.2;
/** Rest amplitudes, m; each beat adds up to as much again, and the bass more. */
export const DMT_RIPPLE_HEIGHT_M = 0.035;
export const DMT_CYMATIC_HEIGHT_M = 0.06;

/** Radius of a pool's petal rim and of the mouth of its well, m. */
const RIM_M = DMT_POOL_SPACING_M * 0.435;
const MOUTH_M = RIM_M * 0.54;
/** Depth of the funnel's point below its mouth, in mouth radii. */
const WELL_DEPTH = 2.3;
/** Share of the view ray's sideways part that survives under water (real water keeps 0.75). */
const WELL_BEND = 0.46;
/** Jewel cells round a well, and rings of cells per natural-log unit of its radius. */
const WELL_CELLS = 10;
const WELL_RINGS = 3.4;

interface WaterFields {
  height: Node;
  slope: Node; // vec2 (dh/dx, dh/dz)
  cymatic: Node; // vec3 (F, dF/dp) of the pool figure
  ripple: Node; // vec3 (F, dF/dq) of the quasicrystal
  pool: Node; // vec2 metres from the pool centre
  centre: Node; // vec2 pool centre, m
  radius: Node; // m from the pool centre
  inPool: Node; // 1 in a pool, 0 at the honeycomb walls
}

/** Call inside an Fn. footprint 0 gives the unfiltered fields (vertex stage). */
function waterFields(xz: Node, footprint: Node, u: DmtUniforms): WaterFields {
  const flow = u.a.x;
  const spin = u.a.z;
  const order = u.a.w;
  const morph = u.b.x;
  const pulse = u.c.x;
  const bass = u.c.y;

  const cell = hexCell(xz.div(DMT_POOL_SPACING_M)).toVar();
  const pool = cell.xy.mul(DMT_POOL_SPACING_M).toVar();
  const centre = cell.zw.mul(DMT_POOL_SPACING_M).toVar();
  const radius = T.length(pool).toVar();
  const half = DMT_POOL_SPACING_M * 0.5;
  // the figure dies away before the honeycomb wall, so the surface stays continuous from pool to pool
  const t = T.clamp(radius.sub(half * 0.52).div(half * 0.46), 0, 1).toVar();
  const inPool = T.float(1).sub(t.mul(t).mul(T.float(3).sub(t.mul(2)))).toVar();
  const fade = t.mul(T.float(1).sub(t)).mul(-6 / (half * 0.46));

  const petalled = T.sin(morph.mul(0.62).add(centre.x.mul(0.07)).add(centre.y.mul(0.05))).mul(0.5).add(0.5);
  const shape = T.vec4(u.b.y, u.b.z, order, T.smoothstep(0.1, 0.9, petalled));
  const phase = T.mod(flow.mul(TAU * 0.25), TAU);
  // the flower swells on every beat
  const stretch = T.float(1).sub(pulse.mul(0.07)).div(DMT_PLATE_M).toVar();
  const cymatic = dmtChladniField(pool.mul(stretch), shape, phase).toVar();
  const ripple = dmtCrystalField(
    xz.div(DMT_RIPPLE_M), T.float(7), phase.negate().add(pulse.mul(0.7)), spin.mul(0.1),
  ).toVar();

  const swell = pulse.mul(0.9).add(bass.mul(0.5)).add(1);
  const cymaticAmp = swell.mul(DMT_CYMATIC_HEIGHT_M)
    .mul(resolve(1.4, footprint, 2.5, 7)).toVar();
  const rippleAmp = swell.mul(DMT_RIPPLE_HEIGHT_M)
    .mul(resolve(DMT_RIPPLE_M * 0.5, footprint, 2.5, 7)).toVar();
  const height = cymatic.x.mul(inPool).mul(cymaticAmp).add(ripple.x.mul(rippleAmp));
  const radial = pool.div(T.max(radius, 1e-3));
  const slope = cymatic.yz.mul(stretch).mul(inPool).add(radial.mul(cymatic.x.mul(fade))).mul(cymaticAmp)
    .add(ripple.yz.div(DMT_RIPPLE_M).mul(rippleAmp));
  return { height, slope, cymatic, ripple, pool, centre, radius, inPool };
}

/** The height alone, m, safe in a vertex shader. */
export function dmtWaterHeightNode(xz: Node, u: DmtUniforms): Node {
  return T.Fn(() => waterFields(T.vec2(xz).toVar(), T.float(0), u).height)();
}

/**
 * The inside of a well: vec4 signal on the wall of a cone. `hit` is where the bent view ray strikes it (metres from
 * the axis, in the water plane), `mouth` its radius at the surface, `px` one pixel in metres at the hit.
 */
function wellSignal(hit: Node, mouth: Node, px: Node, u: DmtUniforms, tint: Node, detail: DmtDetail): Node {
  const flow = u.a.x;
  const spin = u.a.z;
  const morph = u.b.x;
  const pulse = u.c.x;

  const rho = T.max(T.length(hit), mouth.mul(0.012)).toVar();
  const depth = T.clamp(T.float(1).sub(rho.div(mouth)), 0, 1).toVar();
  // log-polar cells on the cone: square at every depth, so the rings of petals recede for ever. They sink.
  const cv = T.log(rho.div(mouth)).mul(WELL_RINGS).add(flow.mul(0.5)).add(pulse.mul(0.22)).toVar();
  // the walls twist into a spiral and back; spin wraps in whole cells
  const cu = T.atan(hit.y, hit.x).mul(WELL_CELLS / TAU)
    .add(cv.mul(T.sin(morph.mul(0.31)).mul(0.42)))
    .add(spin.mul(WELL_CELLS / (4 * Math.PI))).toVar();
  const ring = T.floor(cv).toVar();
  const fv = cv.sub(ring).sub(0.5).toVar();
  const cu2 = cu.add(T.mod(ring, 2).mul(0.5)).toVar();
  const fu = cu2.sub(T.floor(cu2)).sub(0.5).toVar();
  const cpx = px.div(rho).mul(WELL_CELLS / TAU).toVar();

  // a pointed petal in every cell, cut into nested jewels
  const petal = T.length(T.vec2(T.abs(fu).add(0.27), fv)).sub(0.585).sub(pulse.mul(0.035)).toVar();
  const inside = T.step(petal, 0).toVar();
  const nest = bands(petal, 0.092, 0.015, 0.012, cpx, flow.mul(0.5));
  const hue = ring.mul(0.1415).add(inside.mul(0.43)).add(nest.index.mul(0.097)).add(tint).toVar();
  const body = nest.relief.mul(inside.mul(0.35).add(0.65)).toVar();
  const filament = T.max(nest.thread.mul(0.6), line(T.abs(petal), pulse.mul(0.016).add(0.022), cpx)).toVar();
  const ink = T.max(nest.seam, line(T.abs(petal.sub(0.046)), 0.022, cpx)).toVar();

  // jewel beads where four cells meet
  const corner = T.vec2(T.float(0.5).sub(T.abs(fu)), T.float(0.5).sub(T.abs(fv))).toVar();
  const bead = T.length(corner).toVar();
  const beadR = pulse.mul(0.05).add(0.19);
  const inBead = T.step(bead, beadR).toVar();
  const beadRings = bands(bead, 0.058, 0.01, 0.009, cpx, flow.negate());
  hue.assign(T.mix(hue, ring.mul(0.1415).add(0.68).add(beadRings.index.mul(0.17)).add(tint), inBead));
  body.assign(T.mix(body, beadRings.relief, inBead));
  ink.assign(T.mix(ink, beadRings.seam, inBead));
  filament.assign(T.max(T.mix(filament, beadRings.thread, inBead), line(T.abs(bead.sub(beadR)), 0.018, cpx)));

  // every third ring the petals are eyes, all watching you
  const watching = T.step(T.mod(ring, 3), 0.5).toVar();
  const lid = T.abs(fv).add(fu.mul(fu).mul(2.1)).sub(pulse.mul(0.03).add(0.19)).toVar();
  const inEye = T.step(lid, 0).mul(watching).toVar();
  const gaze = T.length(T.vec2(fu, fv)).toVar();
  const irisR = pulse.mul(0.018).add(0.145);
  const iris = bands(gaze, 0.036, 0.006, 0.0055, cpx, flow);
  hue.assign(T.mix(hue, T.mix(ring.mul(0.1415).add(0.12).add(fu), iris.index.mul(0.21).add(0.55), T.step(gaze, irisR)).add(tint), inEye));
  body.assign(T.mix(body, T.mix(T.float(0.92).sub(T.abs(fv)), iris.relief, T.step(gaze, irisR)), inEye));
  ink.assign(T.mix(ink, T.max(iris.seam.mul(T.step(gaze, irisR)), T.step(gaze, pulse.mul(0.014).add(0.055))), inEye));
  filament.assign(T.mix(filament, line(T.abs(gaze.sub(irisR)), 0.014, cpx), inEye));
  filament.assign(T.max(filament, line(T.abs(lid), 0.02, cpx).mul(watching)));
  ink.assign(T.max(ink, line(T.abs(lid.sub(0.042)), 0.022, cpx).mul(watching)));
  filament.assign(T.max(filament, line(T.length(T.vec2(fu.sub(0.035), fv.sub(0.035))), 0.024, cpx).mul(inEye)));

  // A ledge between rings: a broad black step with a burning edge. Seen down the funnel these are the nested
  // rings that shrink away for ever, which is what makes the water look bottomless.
  const ledge = T.float(0.5).sub(T.abs(fv)).toVar();
  const ledgeBlack = line(ledge, 0.085, cpx).toVar();
  const ledgeLight = line(T.abs(ledge.sub(0.12)), pulse.mul(0.012).add(0.025), cpx).toVar();
  ink.assign(T.max(ink, ledgeBlack));
  filament.assign(T.max(filament.mul(T.float(1).sub(ledgeBlack)), ledgeLight));
  // each tread is lit from below and falls into shadow under the step above it
  body.mulAssign(T.smoothstep(-0.5, 0.35, fv).mul(0.5).add(0.5));
  body.mulAssign(T.mod(ring, 2).mul(0.24).add(0.76));

  if (detail === 'high') {
    // lace between the petals
    const lace = tri(T.abs(fu).add(fv).mul(6)).mul(2);
    const laced = T.smoothstep(0.82, 0.97, lace).mul(resolve(1 / 6, cpx, 2.4, 6)).mul(T.float(1).sub(inside))
      .mul(T.float(1).sub(inBead));
    filament.assign(T.max(filament, laced.mul(0.75)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  const out = settle(ring.mul(0.1415).add(0.3).add(tint), signal, resolve(1, cpx, 4.5, 12)).toVar();
  // deeper is stranger: hues slide, the walls sink into dusk, and the point of the funnel burns
  out.x.addAssign(depth.mul(0.6));
  out.y.mulAssign(T.float(1).sub(T.smoothstep(0.3, 0.74, depth).mul(0.42)));
  // ... then rings of light climb out of the heart of the funnel, and the heart itself burns
  const heart = T.smoothstep(0.74, 0.93, depth).toVar();
  const rising = tri(depth.mul(11).add(flow.mul(0.5))).mul(2);
  const risingSharp = resolve(0.09, px.div(mouth), 2.2, 5);
  out.x.assign(T.mix(out.x, tint.add(depth.mul(1.9)).sub(flow.mul(0.1)), heart));
  out.y.assign(T.mix(out.y, T.mix(0.8, rising.mul(0.55).add(0.45), risingSharp), heart));
  out.z.assign(T.max(out.z.mul(T.float(1).sub(heart)), T.smoothstep(0.9, 0.99, depth).mul(pulse.mul(0.4).add(0.7))));
  out.w.mulAssign(T.float(1).sub(heart));
  // the lip shades the top of the wall, which is what makes the surface sit above the depth
  const lip = T.smoothstep(0.0, 0.2, depth);
  out.y.mulAssign(lip.mul(0.72).add(0.28));
  out.z.mulAssign(lip.mul(0.6).add(0.4));
  return out;
}

export interface DmtWaterOptions extends DmtLookOptions {
  uniforms: DmtUniforms;
  /** World xz of the surface point, m. */
  xz: Node;
  /** Metres per pixel. Omit to measure it here (then call from uniform control flow). */
  footprint?: Node;
  /**
   * vec3 from the surface point to the camera, m, as (along xz.x, up, along xz.y). Default: world space. Give it
   * when `xz` is some other frame (such as track coordinates), or the wells will lean the wrong way.
   */
  eye?: Node;
  detail?: DmtDetail;
  /** Pattern blooming round the wells. */
  pool?: DmtPatternId;
  /** Every third pool blooms with this one instead (high detail only; null for none). */
  poolAlt?: DmtPatternId | null;
  /** Pattern flowing between the pools. */
  weave?: DmtPatternId;
  /** Metres per unit of the weave pattern. */
  weaveMetres?: number;
  /** 0..1 wake, splash or ripple-simulation foam: it excites the water into rainbow rings. */
  excite?: Node;
}

export interface DmtWaterSurface {
  /** Linear HDR light of the surface itself. Mix the reflection over it with the water's Fresnel. */
  color: Node;
  /** The share that should bloom: add to the emissive target. */
  glow: Node;
  /** vec2 (dh/dx, dh/dz): add to the water's slope, or use `normal`. */
  slope: Node;
  /** World-space unit normal of the DMT waves alone. */
  normal: Node;
  /** m */
  height: Node;
  /** The composed signal, for callers that want their own colouring. */
  signal: Node;
}

export function dmtWaterNode(options: DmtWaterOptions): DmtWaterSurface {
  const u = options.uniforms;
  const detail = options.detail ?? 'high';
  const poolId: DmtPatternId = options.pool ?? 'mandala';
  const altId: DmtPatternId | null = options.poolAlt === undefined
    ? (detail === 'high' ? 'phyllotaxis' : null)
    : options.poolAlt;
  const weaveId: DmtPatternId = options.weave ?? 'quasicrystal';
  const weaveMetres = options.weaveMetres ?? 2.6;
  const measured = options.footprint ?? dmtSlantPixelNode(options.xz);
  const toEye = options.eye ?? T.cameraPosition.sub(T.positionWorld);

  const packed: Node = T.Fn(() => {
    const xz = T.vec2(options.xz).toVar();
    const footprint = T.float(measured).toVar();
    const flow = u.a.x;
    const spin = u.a.z;
    const order = u.a.w;
    const pulse = u.c.x;
    const fields = waterFields(xz, footprint, u);
    const slope = fields.slope.toVar();

    // ── everything is seen through the waves: the picture swims ──
    const swim = slope.mul(0.85).toVar();
    const local = fields.pool.add(swim).toVar();
    const radius = T.length(local).toVar();
    const angle = T.atan(local.y, local.x).toVar();
    const around = T.abs(angle).toVar();

    // the petal rim of the pool and the scalloped lip of the well, both swelling hard on the beat
    const rim = T.float(RIM_M)
      .add(T.cos(around.mul(order.mul(2)).add(T.sin(spin).mul(3))).mul(0.42))
      .add(pulse.mul(0.62)).toVar();
    const edge = radius.sub(rim).toVar();
    const mouth = T.float(MOUTH_M)
      .add(T.abs(T.cos(around.mul(order).sub(T.sin(spin.mul(0.7)).mul(2.2)))).mul(0.55))
      .add(pulse.mul(0.5)).toVar();
    const lip = radius.sub(mouth).toVar();

    const column = T.floor(fields.centre.x.div(DMT_POOL_SPACING_M)
      .sub(fields.centre.y.div(DMT_POOL_SPACING_M * 1.7320508)).add(0.5));
    const row = T.floor(fields.centre.y.div(DMT_POOL_SPACING_M * 0.8660254).add(0.5));
    const kind = T.mod(column.sub(row).add(300), 3).toVar();
    const hueOfPool = T.fract(fields.centre.x.mul(0.0317).add(fields.centre.y.mul(0.0473))).toVar();

    // ── the well: bend the view ray into the water and find where it strikes the funnel ──
    const eyeVector = T.vec3(toEye).toVar();
    const eyeDistance = T.max(T.length(eyeVector), 0.5).toVar();
    const incoming = eyeVector.div(eyeDistance).toVar();
    // Snell, and then some: water shrinks the sideways part of the ray, and shrinking it further than real water
    // does lets even the grazing view from a boat look far down the funnel. The waves bend it a little more.
    const sideways = incoming.xz.mul(-WELL_BEND).add(slope.mul(0.14)).toVar();
    const downward = T.sqrt(T.max(T.float(1).sub(T.dot(sideways, sideways)), 0.05)).toVar();
    const narrow = downward.div(WELL_DEPTH).toVar(); // metres of radius lost per metre of ray
    const qa = T.dot(sideways, sideways).sub(narrow.mul(narrow));
    const qb = T.dot(local, sideways).add(mouth.mul(narrow)).mul(2).toVar();
    const qc = T.min(T.dot(local, local).sub(mouth.mul(mouth)), -1e-3).toVar();
    const root = T.sqrt(T.max(qb.mul(qb).sub(qa.mul(qc).mul(4)), 0));
    const travel = T.clamp(qc.mul(2).div(T.min(qb.negate().sub(root), -1e-4)), 0, 120).toVar();
    const hit = local.add(sideways.mul(travel)).toVar();
    const hitPixel = footprint.mul(travel.div(eyeDistance).add(1)).mul(1.1).toVar();

    // ── the surface between the wells ──
    const signal = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    const flowerUnit = RIM_M / 1.95;
    const flowerAt = local.mul(T.float(1).sub(pulse.mul(0.07))).div(flowerUnit).toVar();
    const flowerPixel = footprint.div(flowerUnit);
    T.If(lip.lessThan(0), () => {
      signal.assign(wellSignal(hit, mouth, hitPixel, u, hueOfPool, detail));
    }).ElseIf(edge.lessThan(0), () => {
      const bloom = T.vec4(signal).toVar();
      if (altId === null) {
        bloom.assign(dmtSignalNode(poolId, flowerAt, flowerPixel, u, detail));
      } else {
        T.If(kind.lessThan(0.5), () => {
          bloom.assign(dmtSignalNode(altId, flowerAt, flowerPixel, u, detail));
        }).Else(() => {
          bloom.assign(dmtSignalNode(poolId, flowerAt, flowerPixel, u, detail));
        });
      }
      bloom.x.addAssign(hueOfPool);
      signal.assign(bloom);
    }).Else(() => {
      // swimming gently: bent hard, the straight lines of the web would stop reading as geometry
      const p = xz.add(swim.mul(0.55)).div(weaveMetres).add(T.vec2(0, flow.mul(0.35)));
      const woven = dmtSignalNode(weaveId, p, footprint.div(weaveMetres), u, detail).toVar();
      woven.x.addAssign(0.12);
      // the current runs deeper than the flowers: dark jewel facets under a neon web, so the pools stand out of it
      woven.y.mulAssign(0.66);
      signal.assign(woven);

      // where three pools meet, a small turning rosette: flowers at two scales
      const sixth = Math.PI / 3;
      const toward = T.floor(T.atan(fields.pool.y, fields.pool.x).div(sixth)).mul(sixth).add(sixth / 2).toVar();
      const rel = local.sub(T.vec2(T.cos(toward), T.sin(toward)).mul(DMT_POOL_SPACING_M / Math.sqrt(3))).toVar();
      const rv = T.length(rel).toVar();
      const bearing = T.atan(rel.y, rel.x).toVar();
      const small = rv.sub(T.abs(T.cos(bearing.mul(6).add(spin.mul(6)))).mul(0.55).add(2.15).add(pulse.mul(0.3))).toVar();
      const inSmall = T.step(small, 0).toVar();
      const rings = bands(small, 0.46, 0.075, 0.062, footprint, flow.negate());
      const spokes = line(
        tri(bearing.mul(24 / TAU).sub(spin.mul(24 / TAU)).add(0.5)).mul(rv).mul(TAU / 24), 0.045, footprint,
      ).mul(T.step(0.6, rv));
      const jewel = T.vec4(
        hueOfPool.add(0.5).add(rings.index.mul(0.17)), rings.relief,
        T.max(rings.thread, spokes), rings.seam,
      ).toVar();
      jewel.y.assign(T.mix(jewel.y, 1, T.step(rv, pulse.mul(0.1).add(0.34))));
      jewel.w.assign(T.max(jewel.w, line(T.abs(rv.sub(pulse.mul(0.1).add(0.5))), 0.11, footprint)));
      signal.assign(T.vec4(
        T.select(inSmall.greaterThan(0.5), jewel.x, signal.x), T.mix(signal.y, jewel.y, inSmall),
        T.mix(signal.z, jewel.z, inSmall), T.mix(signal.w, jewel.w, inSmall),
      ));
      signal.z.assign(T.max(signal.z, line(T.abs(small), 0.09, footprint)));
      signal.w.assign(T.max(signal.w, line(T.abs(small.sub(0.22)), 0.13, footprint)));
    });

    // ── cymatic figure: flowers of burning sand drawn on the skin of the water ──
    const stretch = T.float(1).sub(pulse.mul(0.07)).div(DMT_PLATE_M);
    const value = fields.cymatic.x;
    const steep = T.max(T.length(fields.cymatic.yz).mul(stretch), 0.24).toVar();
    const still = T.abs(value).div(steep).toVar(); // m
    // the sand lies on the flower and thins to a veil over the mouth, so the depth shows through
    const overMouth = T.step(lip, 0).toVar();
    const dune = fields.inPool.mul(T.step(edge, 0)).mul(resolve(1.4, footprint, 3, 9))
      .mul(T.float(1).sub(overMouth.mul(T.smoothstep(0.1, -1.8, lip)).mul(0.85))).toVar();
    const width = pulse.mul(0.065).add(0.07).mul(T.float(1).sub(overMouth.mul(0.55)));
    const sand = line(still, width, footprint).mul(dune).toVar();
    const gutter = line(T.abs(still.sub(width.add(0.085))), 0.065, footprint).mul(dune)
      .mul(T.float(1).sub(overMouth));
    signal.w.assign(T.max(signal.w.mul(T.float(1).sub(sand)), gutter));
    signal.z.mulAssign(T.float(1).sub(sand));
    const sandLight = sand.mul(T.float(1).sub(T.smoothstep(0.05, 0.3, footprint))).toVar();

    // ── lip of the well, rim of the pool, honeycomb walls ──
    const lipBright = line(T.abs(lip.sub(0.14)), pulse.mul(0.09).add(0.15), footprint);
    const lipDark = T.max(
      line(T.abs(lip.add(0.2)), 0.22, footprint), line(T.abs(lip.sub(0.58)), 0.24, footprint),
    );
    const lipThread = line(T.abs(lip.sub(0.93)), 0.075, footprint);
    const rimLine = line(T.abs(edge), pulse.mul(0.1).add(0.16), footprint);
    const rimDark = line(T.abs(edge.sub(0.42)), 0.27, footprint);
    const rimThread = line(T.abs(edge.sub(0.8)), 0.085, footprint);
    const wallDistance = hexEdge(fields.pool.div(DMT_POOL_SPACING_M)).mul(DMT_POOL_SPACING_M);
    const wallLine = line(wallDistance, pulse.mul(0.05).add(0.07), footprint);
    signal.w.assign(T.max(signal.w, T.max(lipDark, rimDark)));
    signal.z.assign(T.max(signal.z, T.max(T.max(lipBright, lipThread), T.max(rimLine, T.max(rimThread, wallLine)))));
    signal.w.mulAssign(T.float(1).sub(T.max(lipBright, rimLine)));
    signal.x.assign(T.mix(signal.x, angle.div(TAU).mul(3).add(hueOfPool).add(flow.mul(0.1)), lipBright));

    // ── distance: where the fine patterns have faded every pool is still a flower round a deep mouth ──
    const far = T.smoothstep(0.048, 0.15, footprint).toVar();
    const spacing = T.max(footprint.mul(13), 1.9).toVar();
    const scallop = T.cos(around.mul(order)).mul(0.62);
    const rings = fields.radius.add(scallop).div(spacing).sub(flow.mul(0.7)).toVar();
    const ringPhase = T.fract(rings).sub(0.5).mul(2);
    const ringBody = T.sqrt(T.max(T.float(1).sub(ringPhase.mul(ringPhase)), 0));
    const haze = T.smoothstep(1.1, 3.4, footprint).toVar();
    const farMouth = T.smoothstep(0.5, -0.5, lip.div(T.max(footprint.mul(3), 1))).toVar();
    const farHeart = T.smoothstep(MOUTH_M * 0.55, 0.0, fields.radius);
    const farLines = T.max(
      line(T.abs(lip), 0.34, footprint), T.max(line(T.abs(edge), 0.4, footprint), wallLine),
    );
    const farMoats = T.max(
      line(T.abs(lip.add(0.82)), 0.4, footprint), line(T.abs(edge.sub(0.98)), 0.52, footprint),
    );
    const outside = T.smoothstep(-0.5, 0.5, edge);
    const farSignal = T.vec4(
      hueOfPool.add(T.floor(rings).mul(0.137)).add(T.step(rim, fields.radius).mul(0.4)).add(farMouth.mul(0.45)),
      T.mix(
        // bold figure and ground, so the road ahead reads: bright flowers, deep mouths with burning hearts, and
        // dusk between them
        T.mix(
          ringBody.mul(0.7).add(0.3).mul(outside.mul(-0.56).add(1)),
          ringBody.mul(0.34).add(0.03).add(farHeart.mul(0.97)), farMouth,
        ),
        0.48, haze,
      ),
      T.max(
        line(T.abs(T.fract(rings).sub(0.5)), 0.08, footprint.div(spacing)).mul(T.float(1).sub(haze)),
        farLines.mul(T.float(1).sub(haze.mul(0.6))),
      ),
      T.max(line(T.min(T.fract(rings), T.float(1).sub(T.fract(rings))), 0.15, footprint.div(spacing)), farMoats)
        .mul(T.float(1).sub(haze)),
    );
    signal.assign(T.vec4(
      T.select(far.greaterThan(0.5), farSignal.x, signal.x),
      T.mix(signal.y, farSignal.y, far),
      T.mix(signal.z, farSignal.z, far),
      T.mix(signal.w, farSignal.w, far),
    ));

    // ── wakes and splashes excite the surface ──
    if (options.excite !== undefined) {
      const energy = T.clamp(options.excite, 0, 1).toVar();
      const shells = T.fract(energy.mul(7).sub(flow.mul(0.9)));
      signal.x.addAssign(energy.mul(1.3));
      signal.y.assign(T.max(signal.y, energy.mul(shells.mul(0.5).add(0.5))));
      signal.z.assign(T.max(signal.z, T.smoothstep(0.62, 0.9, shells).mul(energy)));
      signal.w.mulAssign(T.float(1).sub(energy));
    }

    return T.mat3(
      T.vec3(signal.x, signal.y, signal.z),
      T.vec3(signal.w, slope.x, slope.y),
      T.vec3(fields.height, sandLight, 0),
    );
  })().toVar();

  const first = packed.element(T.int(0));
  const second = packed.element(T.int(1));
  const signal = T.vec4(first.x, first.y, first.z, second.x).toVar();
  const slope = T.vec2(second.y, second.z).toVar();
  const third = packed.element(T.int(2));
  const height = third.x;
  const look = dmtLook(u, options);
  // the cymatic figure is drawn in pale burning gold, one colour that nothing else on the water has
  const burn = third.y.toVar();
  const gold = T.mix(T.vec3(1, 0.58, 0.06), T.vec3(1, 0.88, 0.5), u.c.x.mul(0.6).add(0.15)).mul(u.c.x.mul(1.4).add(1.1));
  return {
    color: T.mix(dmtColorNode(signal, look), gold, burn.mul(0.9)),
    glow: dmtGlowNode(signal, look).add(gold.mul(burn.mul(0.55))),
    slope,
    normal: T.normalize(T.vec3(slope.x.negate(), 1, slope.y.negate())),
    height,
    signal,
  };
}
