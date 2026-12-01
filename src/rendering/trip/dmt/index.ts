/**
 * The DMT pattern library. Visuals only: physics, game, AI and CPU water must never import it.
 *
 * Use:
 *   const uniforms = new DmtUniforms();                 // one for the whole course
 *   const drive = new DmtDrive();
 *   each frame:  uniforms.write(drive.update(renderDt, audio));
 *   materials:   dmtUVNode / dmtWorldNode / dmtDomeNode / dmtWakeNode / dmtWaterNode / dmtSkyNode
 * It paints things in the world only. It has no screen layer and no full-screen pattern helper.
 */
export {
  DMT_ATTACK_S, DMT_MAX_FLOW_RATE, DMT_MAX_HUE_RATE, DMT_MAX_MORPH_RATE, DMT_MAX_PULSE_HZ, DMT_MAX_PULSE_SLOPE,
  DMT_MAX_SPIN_RATE, DMT_MAX_SYMMETRY_RATE, DMT_MAX_ZOOM_RATE, DMT_MIN_ONSET_S, DmtPulse, dmtBeatStride, smoother,
  type DmtBeatInput,
} from './noStrobe';
export { DMT_PHRASE_ONSETS, DmtDrive, createDmtAudio, createDmtState, type DmtAudio, type DmtState } from './drive';
export { DmtUniforms } from './uniforms';
export { DMT_JEWELS, dmtColorNode, dmtDisplayNode, dmtGlowNode, dmtJewelNode, type DmtLook } from './palette';
export type { DmtDetail, DmtPatternFn } from './core';
export * from './patterns';
export {
  dmtDomeCoords, dmtDomeNode, dmtDomePixelNode, dmtLook, dmtMorphSignal, dmtPaintSignal, dmtPixelNode,
  dmtSignalNode, dmtSlantPixelNode, dmtUVNode, dmtWakeNode, dmtWorldNode,
  type DmtDomeOptions, type DmtLookOptions, type DmtPaint, type DmtPlaneOptions,
  type DmtWakeOptions, type DmtWorldOptions,
} from './mapping';
export {
  DMT_CYMATIC_HEIGHT_M, DMT_PLATE_M, DMT_POOL_SPACING_M, DMT_RIPPLE_HEIGHT_M, DMT_RIPPLE_M,
  dmtWaterHeightNode, dmtWaterNode, type DmtWaterOptions, type DmtWaterSurface,
} from './water';
export { dmtSkyNode, type DmtSky, type DmtSkyOptions } from './sky';
