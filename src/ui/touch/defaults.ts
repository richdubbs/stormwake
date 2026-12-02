/**
 * Performance defaults for phones and tablets. Pure. Nothing here is a benchmark: the game cannot be measured on a
 * phone from a cloud container, so the defaults are deliberately cautious and the player can raise them.
 *
 * Applied once per profile (the `phoneDefaults` mark in the save), and only to what the player has not chosen:
 * a saved 'low' or 'medium' quality and a resolution scale other than 1 are kept as they are.
 */
import type { QualityPreset } from '../../core/types';
import { classifyDevice, type DeviceClass, type TouchEnv } from './detect';

export type PhoneQuality = 'low' | 'medium';

/** Resolution scale per class and preset. The renderer already caps the pixel ratio at 1.5 before this applies. */
export const PHONE_RESOLUTION_SCALE: Readonly<Record<PhoneQuality, number>> = Object.freeze({ low: 0.75, medium: 0.85 });
export const TABLET_RESOLUTION_SCALE = 0.9;

/**
 * The preset a phone starts on. 'medium' only where the browser itself reports a strong device (Chrome's deviceMemory of
 * 6 GB or more and 8 or more cores); everything else, including every iPhone (Safari reports neither), starts on 'low'.
 */
export function phoneQuality(env: TouchEnv): PhoneQuality {
  return env.deviceMemory >= 6 && env.cores >= 8 ? 'medium' : 'low';
}

export interface PhoneDefaultsInput {
  quality: QualityPreset;
  resolutionScale: number;
  phoneDefaults: boolean;
}

export interface PhoneDefaultsPatch {
  quality?: QualityPreset;
  resolutionScale?: number;
  phoneDefaults: true;
}

/**
 * What to change on the first launch on a phone or tablet, or null (a desktop, or already done). The mark is set even
 * when nothing else changes, so a player who later picks HIGH on a phone is not overruled on the next launch.
 */
export function phoneDefaultsPatch(
  current: PhoneDefaultsInput, env: TouchEnv, cls: DeviceClass = classifyDevice(env),
): PhoneDefaultsPatch | null {
  if (cls === 'desktop' || current.phoneDefaults) return null;
  const patch: PhoneDefaultsPatch = { phoneDefaults: true };
  const untouchedQuality = current.quality !== 'low' && current.quality !== 'medium';
  const quality: PhoneQuality = cls === 'phone' ? phoneQuality(env) : 'medium';
  if (untouchedQuality) patch.quality = quality;
  const used: PhoneQuality = untouchedQuality ? quality : current.quality as PhoneQuality;
  if (current.resolutionScale === 1) patch.resolutionScale = cls === 'phone' ? PHONE_RESOLUTION_SCALE[used] : TABLET_RESOLUTION_SCALE;
  return patch;
}
