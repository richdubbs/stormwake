/**
 * The shared GPU view of a TripFrame. ONE instance, created by App and handed to the water, scenery, sky and VFX
 * of Synesthesia Rapids (a builder given none creates its own, which stays neutral). It is neutral from
 * construction, so the one-time environment (PMREM) capture never sees all-zero zone weights or glow.
 *
 * NO-STROBE RULES for every material that reads these (see core/flashSafety.ts). Raw live audio can jump many
 * times a second, so it must never switch brightness:
 *  - Course water and sky materials must NOT use uBeatImpulse. For beat reactions use uSparkSeed (re-hash sparkle
 *    position and hue at constant coverage and energy) and uRippleKick (ripple phase and sharpness, energy
 *    compensated). No course material may ever turn uBeatImpulse into brightness.
 *  - The water VERTEX shader must NOT use uBands: it is a uniform array, and that stage already uses all 12
 *    uniform buffers. Add no uniformArray, buffer() or new uniform group there; the scalar uniforms are fine.
 *  - uBass, uMids, uHighs and uBands may drive geometry, position, phase and hue, never a brightness term.
 *    Brightness pulses come from uGlow and uPulse: emissive * uGlow * (1 + uPulse * WORLD_PULSE_SHARE), the gentle
 *    share of courseDmt. Never raise uPulse above that share.
 *  - uSongBeat may swell geometry and size once per beat (flashSafety.beatSwellCurve), never large-area brightness.
 *  - tests/synesthesia-flash.test.ts scans course material sources. A geometry-only use that it flags is
 *    allow-listed by ending that line with the comment `// flash-safe: geometry`.
 */
import * as THREE from 'three/webgpu';
import {
  GLOW_SWING, MAX_PULSE, REDUCE_EXPOSURE_PEAK, REDUCE_GLOW_SWING,
} from '../../core/flashSafety';
import { clamp, saturate } from '../../core/math';
import { TRIP_BAND_COUNT, createTripFrame, type TripFrame } from '../../core/trip';
import { T, type Node } from '../vfx/tsl';
import type { DmtDetail } from './dmt/core';
import { DmtUniforms } from './dmt/uniforms';
import { createTripCourse, type TripCourse } from './TripCourse';

const unit = (v: number): number => (Number.isFinite(v) ? saturate(v) : 0);
const real = (v: number): number => (Number.isFinite(v) ? v : 0);

export class TripUniforms {
  readonly uBass: Node = T.uniform(0);
  readonly uMids: Node = T.uniform(0);
  readonly uHighs: Node = T.uniform(0);
  readonly uBeatImpulse: Node = T.uniform(0);
  /** 32 floats; read with uBands.element(i). Not for the water vertex shader. */
  readonly uBands: Node = T.uniformArray(new Array<number>(TRIP_BAND_COUNT).fill(0), 'float');
  readonly uSparkSeed: Node = T.uniform(0);
  readonly uRippleKick: Node = T.uniform(0);
  readonly uPulse: Node = T.uniform(0);
  readonly uGlow: Node = T.uniform(1);
  /** Hue rotation angle, radians. */
  readonly uHue: Node = T.uniform(0);
  readonly uIntensity: Node = T.uniform(1);
  readonly uBoost: Node = T.uniform(0);
  readonly uSongBeat: Node = T.uniform(0);
  /** Zone weights (melt, mobius, cathedral, ego). */
  readonly uZone: Node = T.uniform(new THREE.Vector4(1, 0, 0, 0));
  /** 1 while Reduce Flashing is on, else 0. */
  readonly uReduce: Node = T.uniform(0);

  /**
   * The DMT pattern uniforms every course surface shares (written by the TripDirector from the DMT drive). Its
   * pulse, dmt.c.x, is THE beat swell of the course materials: colour, glow, scale and geometry all ride it.
   * They are scalars and vec4s in the object group: no new uniform buffer, texture or sampler.
   */
  readonly dmt = new DmtUniforms();
  /** The CPU record the director, the course guide, the wakes, the sky, the water and the scenery share. */
  readonly course: TripCourse = createTripCourse();
  /** World (x, z) of the giant mandala on the far sea, under the sky river. Set by the course scenery. */
  readonly seaCentre = new THREE.Vector2(0, 0);
  /** 1 at touchdown after the superjump, decaying: the splashdown mandala blooms on it. */
  readonly uSplash: Node = T.uniform(0);
  /** 0..1 while The Drop lands: a face looks out of the rose window. */
  readonly uDrop: Node = T.uniform(0);
  /** Pattern detail of materials built from now on. The scenery builder sets it from the quality preset. */
  detail: DmtDetail = typeof navigator !== 'undefined' && !(navigator as { gpu?: unknown }).gpu ? 'low' : 'high';

  constructor() {
    this.write(createTripFrame());
  }

  /** Copy a frame in place. Brightness values are clamped again here. Allocates nothing. */
  write(frame: Readonly<TripFrame>): void {
    this.uBass.value = unit(frame.bass);
    this.uMids.value = unit(frame.mids);
    this.uHighs.value = unit(frame.highs);
    this.uBeatImpulse.value = unit(frame.beatImpulse);
    const bands = this.uBands.array as number[];
    for (let i = 0; i < TRIP_BAND_COUNT; i++) bands[i] = unit(frame.bands[i]!);
    this.uSparkSeed.value = real(frame.sparkSeed);
    this.uRippleKick.value = unit(frame.rippleKick);

    const effects = frame.effects;
    const reduce = frame.reduce;
    const swing = reduce ? REDUCE_GLOW_SWING : GLOW_SWING;
    this.uPulse.value = clamp(real(effects.pulse), 0, reduce ? REDUCE_EXPOSURE_PEAK : MAX_PULSE);
    this.uGlow.value = Number.isFinite(effects.glow) ? clamp(effects.glow, 1 - swing, 1 + swing) : 1;
    this.uHue.value = real(effects.hueRad);
    this.uIntensity.value = unit(frame.intensity);
    this.uBoost.value = unit(frame.boost);
    this.uSongBeat.value = real(frame.songBeat);

    const zone = this.uZone.value as THREE.Vector4;
    zone.set(unit(frame.zone[0]), unit(frame.zone[1]), unit(frame.zone[2]), unit(frame.zone[3]));
    if (zone.x + zone.y + zone.z + zone.w <= 0) zone.set(1, 0, 0, 0);
    this.uReduce.value = reduce ? 1 : 0;
  }

  /** Back to the construction values. */
  reset(): void {
    this.write(createTripFrame());
  }
}
