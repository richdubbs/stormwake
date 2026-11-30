/**
 * Livery atlas layout. SHARED CONTRACT between the canvas painter (liveryPainter.ts) and the TSL
 * projection in boatMaterials.ts. Do not change the numbers without changing both sides.
 *
 * The atlas is a W x H canvas (2048x1024 'hero', 1024x512 'rival'; everything below is normalised so
 * the painter must work for either size). It holds THREE panels, each a flat orthographic projection
 * of the hull in its REST pose (stowed morph, origin amidships, bow = -Z, +X starboard, +Y up):
 *
 *   TOP        rows [0, 0.375)      looking DOWN the -Y axis.
 *                                   canvas x  <->  z : bow (z = -L/2) at x = 0, stern (z = +L/2) at x = W
 *                                   canvas y  <->  x : port (x = -halfW) at y = 0, starboard (x = +halfW) at y = bottom
 *   STARBOARD  rows [0.375, 0.6875) looking at the starboard flank from +X.
 *                                   canvas x  <->  z : STERN at x = 0, BOW at x = W  (bow is on the right)
 *                                   canvas y  <->  y : yTop at the top row, yBottom at the bottom row
 *   PORT       rows [0.6875, 1)     looking at the port flank from -X.
 *                                   canvas x  <->  z : BOW at x = 0, STERN at x = W  (bow is on the left)
 *                                   canvas y  <->  y : same as starboard
 *
 * Because each flank panel is drawn the way a viewer standing on that side would see it, text and race
 * numbers read left-to-right on both sides and the painter can use the same layout code for both.
 *
 * Extents (per craft): L = spec.length, halfW = max(spec.beam / 2, 0.5) * LIVERY_HALF_BEAM_PAD,
 * y range is the global [LIVERY_Y_BOTTOM, LIVERY_Y_TOP].
 */

export const LIVERY_Y_TOP = 1.1;
export const LIVERY_Y_BOTTOM = -0.7;
export const LIVERY_HALF_BEAM_PAD = 1.0;

export const ATLAS_TOP_Y0 = 0;
export const ATLAS_TOP_H = 0.375;
export const ATLAS_STBD_Y0 = 0.375;
export const ATLAS_SIDE_H = 0.3125;
export const ATLAS_PORT_Y0 = 0.6875;

export type AtlasPanelId = 'top' | 'starboard' | 'port';

export interface AtlasExtents {
  length: number;
  halfWidth: number;
  yTop: number;
  yBottom: number;
}

export interface AtlasPanelRect {
  id: AtlasPanelId;
  /** Normalised vertical start / height inside the atlas (x always spans the full width). */
  y0: number;
  h: number;
}

export const ATLAS_PANELS: Readonly<Record<AtlasPanelId, AtlasPanelRect>> = {
  top: { id: 'top', y0: ATLAS_TOP_Y0, h: ATLAS_TOP_H },
  starboard: { id: 'starboard', y0: ATLAS_STBD_Y0, h: ATLAS_SIDE_H },
  port: { id: 'port', y0: ATLAS_PORT_Y0, h: ATLAS_SIDE_H },
};

export function atlasExtents(length: number, beam: number): AtlasExtents {
  return {
    length,
    halfWidth: Math.max(beam * 0.5, 0.5) * LIVERY_HALF_BEAM_PAD,
    yTop: LIVERY_Y_TOP,
    yBottom: LIVERY_Y_BOTTOM,
  };
}

/**
 * Map a rest-pose hull point to normalised atlas coordinates (u right, v DOWN, both 0..1 over the whole
 * atlas). This is the CPU twin of the TSL projection; the painter uses it to place decals so they land
 * exactly where the shader samples.
 */
export function atlasUV(
  panel: AtlasPanelId, x: number, y: number, z: number, e: AtlasExtents,
  out: { u: number; v: number },
): { u: number; v: number } {
  const r = ATLAS_PANELS[panel];
  const f = (z + e.length * 0.5) / e.length; // 0 bow .. 1 stern
  if (panel === 'top') {
    out.u = f;
    out.v = r.y0 + r.h * ((x + e.halfWidth) / (2 * e.halfWidth));
  } else {
    out.u = panel === 'starboard' ? 1 - f : f;
    out.v = r.y0 + r.h * ((e.yTop - y) / (e.yTop - e.yBottom));
  }
  return out;
}
