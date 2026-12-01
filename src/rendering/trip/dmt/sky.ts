/**
 * The DMT sky dome: three geometries folded into one heaven.
 *
 *   portal   an endlessly blooming flower of geometry hangs ahead, turning from chrysanthemum to fractal wheel
 *            to tunnel; its rim is a breathing ring of petals
 *   vault    over everything, a hyperbolic tessellation (or any pattern) in a zenith projection: infinite tiles
 *            crowding into a burning circle high in the sky
 *   watchers all round the horizon, a frieze of eyes opens and closes out of its own contour lines
 * with glowing seams where the layers meet and rays of light breathing out of the portal on every beat.
 *
 * Each layer is evaluated only where it shows, so a pixel costs one pattern, two on a seam.
 */
import { T, type Node } from '../../vfx/tsl';
import { TAU, line, type DmtDetail } from './core';
import { dmtColorNode, dmtGlowNode } from './palette';
import {
  dmtDomeCoords, dmtDomePixelNode, dmtLook, dmtMorphSignal, dmtSignalNode, type DmtLookOptions,
} from './mapping';
import type { DmtPatternId } from './patterns';
import type { DmtUniforms } from './uniforms';

export interface DmtSkyOptions extends DmtLookOptions {
  uniforms: DmtUniforms;
  /** Unit view direction, world space (y up). */
  dir: Node;
  /** Radians per pixel. Omit to measure it here (then call from uniform control flow). */
  pixel?: Node;
  detail?: DmtDetail;
  /** Direction the portal hangs in. A node, so it may follow the course. */
  axis?: Node;
  /** Angular radius of the portal, radians. */
  portalRadius?: number;
  /** Pattern units across the vault: smaller means bigger tiles. */
  vaultScale?: number;
  /** The patterns the portal journeys through. */
  portal?: readonly [DmtPatternId, DmtPatternId];
  vault?: DmtPatternId;
  watchers?: DmtPatternId;
}

export interface DmtSky {
  color: Node;
  glow: Node;
}

/** Eyes round the horizon; whole, so the frieze has no seam. */
const WATCHERS = 22;

export function dmtSkyNode(options: DmtSkyOptions): DmtSky {
  const u = options.uniforms;
  const detail = options.detail ?? 'high';
  const portalPair = options.portal ?? (['mandala', 'fractal'] as const);
  const vaultId: DmtPatternId = options.vault ?? 'hyperbolic';
  const watcherId: DmtPatternId = options.watchers ?? 'eyes';
  const portalRadius = options.portalRadius ?? 0.62;
  const measured = options.pixel ?? dmtDomePixelNode(options.dir);

  const signal: Node = T.Fn(() => {
    const dir = T.normalize(options.dir).toVar();
    const pixel = T.float(measured).toVar();
    const flow = u.a.x;
    const spin = u.a.z;
    const order = u.a.w;
    const morph = u.b.x;
    const pulse = u.c.x;

    const axis = options.axis ?? T.vec3(0, 0.3, -1);
    const polar = dmtDomeCoords(dir, axis).toVar();
    const away = T.length(polar).toVar();
    const bearing = T.atan(polar.y, polar.x).toVar();
    const elevation = T.asin(T.clamp(dir.y, -1, 1)).toVar();
    const azimuth = T.atan(dir.x, dir.z.negate()).toVar();

    // the rim of the portal: petals that count the fold order and swell on the beat
    const scallop = T.cos(T.abs(bearing).mul(order.mul(2)).add(T.sin(spin).mul(4))).mul(0.035);
    const rim = away.sub(scallop.add(portalRadius).add(pulse.mul(0.045))).toVar();
    const frieze = elevation.sub(T.cos(azimuth.mul(WATCHERS)).mul(0.012).add(0.292).add(pulse.mul(0.008))).toVar();

    const out = T.vec4(0.5, 0.48, 0.1, 0.18).toVar();
    T.If(rim.lessThan(0), () => {
      const scale = 1.2 / portalRadius;
      const p = polar.mul(scale).toVar();
      const px = pixel.mul(scale).toVar();
      if (detail === 'low') {
        out.assign(dmtSignalNode(portalPair[0], p, px, u, detail));
        return;
      }
      // chrysanthemum and fractal wheel take turns, one consuming the other
      const turn = T.fract(morph.mul(0.045));
      const t = T.smoothstep(0.38, 0.5, turn).sub(T.smoothstep(0.88, 1, turn)).toVar();
      T.If(t.lessThan(0.001), () => {
        out.assign(dmtSignalNode(portalPair[0], p, px, u, detail));
      }).ElseIf(t.greaterThan(0.999), () => {
        out.assign(dmtSignalNode(portalPair[1], p, px, u, detail));
      }).Else(() => {
        const first = dmtSignalNode(portalPair[0], p, px, u, detail).toVar();
        const second = dmtSignalNode(portalPair[1], p, px, u, detail).toVar();
        out.assign(dmtMorphSignal(first, second, t, p, px, u));
      });
    }).ElseIf(frieze.lessThan(0), () => {
      const toUnits = WATCHERS / TAU;
      const p = T.vec2(azimuth.mul(toUnits).add(0.5), elevation.sub(0.135).mul(toUnits).mul(0.96)).toVar();
      const watching = dmtSignalNode(watcherId, p, pixel.mul(toUnits), u, detail).toVar();
      watching.x.addAssign(0.18);
      out.assign(watching);
    }).Else(() => {
      // zenith projection: the horizon is a circle of radius 1
      const lift = T.max(dir.y, -0.35).add(1);
      const zenith = dir.xz.div(lift);
      const scale = options.vaultScale ?? 1.55;
      const p = zenith.mul(scale).toVar();
      const px = pixel.mul(scale).div(lift).toVar();
      const vault = dmtSignalNode(vaultId, p, px, u, detail).toVar();
      vault.x.addAssign(0.33);
      out.assign(vault);
    });

    // ── seams of light between the three heavens ──
    const seamWidth = pulse.mul(0.003).add(0.0045);
    const portalSeam = line(T.abs(rim), seamWidth, pixel);
    const portalDark = line(T.abs(rim.sub(0.016)), 0.007, pixel);
    const portalThread = line(T.abs(rim.sub(0.031)), 0.0022, pixel);
    out.z.assign(T.max(out.z, T.max(portalSeam, portalThread)));
    out.w.assign(T.max(out.w.mul(T.float(1).sub(portalSeam)), portalDark));
    const friezeSeam = line(T.abs(frieze), seamWidth, pixel).mul(T.step(0, rim));
    out.z.assign(T.max(out.z, friezeSeam));
    out.w.assign(T.max(out.w, line(T.abs(frieze.sub(0.015)), 0.006, pixel).mul(T.step(0.03, rim))));
    out.x.assign(T.mix(out.x, bearing.div(TAU).mul(2).add(flow.mul(0.15)), portalSeam));

    // ── rays breathing out of the portal ──
    const rays = T.abs(T.fract(bearing.mul(48 / TAU).add(T.sin(away.mul(9).sub(flow.mul(2))).mul(0.18))).sub(0.5))
      .mul(away).mul(TAU / 48);
    const reach = T.smoothstep(0.42, 0.04, rim).mul(T.step(0.035, rim)).mul(T.step(0.02, frieze));
    const travelling = T.fract(away.mul(5).sub(flow));
    out.z.assign(T.max(out.z, line(rays, 0.0021, pixel).mul(reach).mul(travelling.mul(0.7).add(0.2))));
    return out;
  })().toVar();

  const look = dmtLook(u, options);
  return { color: dmtColorNode(signal, look), glow: dmtGlowNode(signal, look) };
}
