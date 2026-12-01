/**
 * The course events the WORLD reacts to. Nothing here touches the screen.
 *
 *   immersion   the superjump's free flight: the sky opens into one chrysanthemum over the whole dome. It lets go
 *               about a second before touchdown
 *   splash      1 at touchdown after the superjump, decaying: the splashdown mandala on the water blooms
 *   drop        0..1 while The Drop lands: a face looks out of the rose window
 *
 * Pure and allocation free per frame. Every value eases; nothing switches.
 */
import { clamp, smoothstep, wrap } from '../../core/math';

/** The superjump can only happen between the lip and the end of the splashdown (it may carry over the line). */
export const JUMP_WINDOW = { s0: 4598, s1: 5200 } as const;
/** A flight predicted shorter than this is a hop, not the superjump. */
export const JUMP_MIN_AIR_S = 1.5;
/** The sky starts to close again this long before the predicted touchdown. */
export const REBIRTH_LEAD_S = 1.15;
/** The free-flight sky never lasts longer than this, whatever the prediction says. */
export const IMMERSION_CAP_S = 4.2;
const IMMERSE_UP_S = 0.6;
const IMMERSE_DOWN_S = 0.8;
export const SPLASH_S = 2;

/** A rise, hold and fall, 0..1, smooth at every joint. */
export function eventEnvelope(age: number, rise: number, hold: number, fall: number): number {
  if (!(age >= 0)) return 0;
  if (age < rise) return smoothstep(0, rise, age);
  if (age < rise + hold) return 1;
  return 1 - smoothstep(rise + hold, rise + hold + fall, age);
}

export interface StageInput {
  mainS: number;
  lapLength: number;
  /** The followed boat's flight. */
  airborne: boolean;
  airTime: number;
  /** Predicted seconds to touchdown; Infinity when unknown. */
  impactIn: number;
}

export function createStageInput(): StageInput {
  return { mainS: 0, lapLength: 5164, airborne: false, airTime: 0, impactIn: Infinity };
}

const slew = (value: number, target: number, step: number): number => value + clamp(target - value, -step, step);

export class TripStage {
  immersion = 0;
  splash = 0;
  drop = 0;
  /** True during the superjump flight. */
  jumping = false;

  private dropAge = -1;
  private wasAir = false;
  private jumpAge = 0;

  /** The Drop hit the water. */
  dropHit(): void {
    this.dropAge = 0;
  }

  reset(): void {
    this.immersion = 0;
    this.splash = 0;
    this.drop = 0;
    this.jumping = false;
    this.dropAge = -1;
    this.wasAir = false;
    this.jumpAge = 0;
  }

  update(dt: number, input: Readonly<StageInput>): void {
    if (!(dt > 0)) return;
    const step = Math.min(dt, 0.1);

    // ── the superjump ──
    const s = wrap(input.mainS, input.lapLength);
    const inWindow = s >= JUMP_WINDOW.s0 || s <= JUMP_WINDOW.s1 - input.lapLength;
    const long = Number.isFinite(input.impactIn)
      ? input.airTime + input.impactIn > JUMP_MIN_AIR_S : input.airTime > 0.35;
    const flying = input.airborne && inWindow && (this.jumping || long);
    if (flying) {
      this.jumping = true;
      this.jumpAge += step;
    }
    const immersed = flying && input.airTime > 0.08 && this.jumpAge < IMMERSION_CAP_S
      && !(input.impactIn <= REBIRTH_LEAD_S);
    this.immersion = slew(this.immersion, immersed ? 1 : 0, step / (immersed ? IMMERSE_UP_S : IMMERSE_DOWN_S));
    if (this.wasAir && !flying && this.jumping) {
      this.splash = 1;
      this.jumping = false;
      this.jumpAge = 0;
    }
    this.wasAir = flying;
    this.splash = Math.max(0, this.splash - step / SPLASH_S);

    // ── The Drop ──
    if (this.dropAge >= 0) this.dropAge += step;
    this.drop = this.dropAge >= 0 ? eventEnvelope(this.dropAge, 0.2, 0.55, 0.7) : 0;
  }
}
