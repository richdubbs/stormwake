/**
 * Eyes emerging from the geometry.
 *
 * A honeycomb of contour lines slowly sharpens into eyes: around every cell centre the rings morph from the
 * honeycomb's hexagons at the walls to an almond at the lids, so the whole field is one continuous piece of
 * geometry. As a wave passes, the lids part and an eye is there, watching the middle of the pattern, with lashes,
 * a brow of light and a smaller eye inside its pupil; as it moves on, the eye closes back into the tiling.
 *
 * Medallions open across the field, folding it into wheels of ever smaller eyes.
 *
 * p: one unit is one cell.
 */
import { T } from '../../../vfx/tsl';
import { TAU, bands, cellHash, dmtFn, hexCell, hexEdge, line, perDetail, resolve, rot, settle, tri } from '../core';
import { almond, paintEye } from './eye';
import { medallion } from './medallion';

export const dmtEyes = perDetail((detail) => dmtFn(`dmtEyes_${detail}`, (plane, pixel, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const morph = b.x;
  const pulse = c.x;

  // medallions: places where the eyes fold into wheels of ever smaller eyes
  const fold = medallion(plane, pixel, a, b, c, 3.6, 1.35);
  const p = fold.p;
  const px = fold.px.toVar();

  const cell = hexCell(p).toVar();
  const centre = cell.zw.toVar();
  const key = T.floor(centre.mul(T.vec2(2, 1.1547)).add(0.5)).toVar();
  const seed = cellHash(key, 3).toVar();
  const spread = T.length(centre).toVar();

  // the opening is a slow wave from the middle: never a blink
  const wave = T.sin(morph.mul(1.05).add(seed.mul(1.4)).sub(spread.mul(0.85)));
  const open = T.clamp(wave.mul(0.5).add(0.72), 0.24, 1).toVar();

  const tilt = seed.sub(0.5).mul(0.42).add(T.sin(morph.mul(0.37).add(seed.mul(TAU))).mul(0.1));
  const grow = pulse.mul(0.05).add(1);
  const local = rot(cell.xy.div(grow), tilt).toVar();
  const width = 0.39;
  const height = open.mul(0.205).add(pulse.mul(0.012));
  const sd = almond(local, width, height).toVar();
  const wall = hexEdge(cell.xy).toVar();

  // ── the ground: rings that are hexagons at the walls and almonds at the lids ──
  const outer = T.max(sd, 0);
  const field = outer.div(outer.add(T.max(wall, 0)).add(1e-4)).toVar();
  const contour = field.mul(0.34).toVar();
  const nest = bands(contour, 0.042, 0.006, 0.0048, px, flow.mul(-0.5));
  const hue = seed.mul(0.18).add(spread.mul(0.07)).add(nest.index.mul(0.113)).sub(flow.mul(0.1)).toVar();
  const body = nest.relief.mul(T.mod(nest.index, 2).mul(0.45).add(0.55)).toVar();
  const filament = nest.thread.mul(0.5).toVar();
  const ink = nest.seam.toVar();
  // the honeycomb walls
  filament.assign(T.max(filament, line(wall, pulse.mul(0.006).add(0.007), px)));
  ink.assign(T.max(ink, line(T.abs(wall.sub(0.017)), 0.007, px)));

  // lashes and lid petals
  const around = T.atan(local.y.mul(1.9), local.x).toVar();
  const lashZone = T.smoothstep(0.1, 0.03, sd).mul(T.step(0, sd));
  const lashWave = tri(around.mul(46 / TAU).add(sd.mul(5)));
  const lashes = line(lashWave.mul(TAU / 46).mul(T.length(local)), 0.0045, px).mul(lashZone);
  filament.assign(T.max(filament, lashes));
  const crown = sd.sub(T.abs(T.cos(around.mul(11))).mul(0.034).add(0.082));
  filament.assign(T.max(filament, line(T.abs(crown), 0.0055, px)));
  ink.assign(T.max(ink, line(T.abs(crown.sub(0.016)), 0.008, px)));

  // the brow: three arcs of light above the eye
  const brow = T.length(local.sub(T.vec2(0, -0.27))).sub(0.575);
  const browMask = T.smoothstep(0.34, 0.2, T.abs(local.x)).mul(T.step(0.1, local.y));
  filament.assign(T.max(filament, line(T.abs(brow), 0.0085, px).mul(browMask)));
  ink.assign(T.max(ink, line(T.abs(brow.sub(0.019)), 0.009, px).mul(browMask)));

  // ── the eye ──
  const towardMiddle = centre.negate().div(spread.add(1.4)).mul(0.1);
  const wander = T.vec2(
    T.sin(flow.mul(TAU * 0.075).add(seed.mul(17))), T.cos(flow.mul(TAU * 0.05).add(seed.mul(29))),
  ).mul(0.018);
  const gaze = rot(towardMiddle.add(wander), tilt).toVar();
  paintEye({ hue, body, filament, ink }, {
    p: local, sd, gaze, iris: 0.158, hue: seed.mul(0.35).add(spread.mul(0.07)).sub(flow.mul(0.1)),
    flow, spin, pulse, px,
  });

  if (detail === 'high') {
    // hair-fine rays binding the cells together
    const rays = T.abs(T.fract(T.atan(cell.y, cell.x).mul(72 / TAU)).sub(0.5)).mul(T.length(cell.xy)).mul(TAU / 72);
    const mask = T.smoothstep(0.35, 0.65, field).mul(resolve(0.03, px, 2.5, 6));
    filament.assign(T.max(filament, line(rays, 0.0021, px).mul(mask).mul(0.55)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  return fold.frame(settle(spread.mul(0.07).sub(flow.mul(0.1)), signal, resolve(1, px, 7, 22)));
}));
