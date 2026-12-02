/**
 * Pure, DOM-free logic behind the "A" HUD parts (PositionPanel, CheckpointClock, CalloutFeed, StartSequence).
 * Everything here is unit-tested in tests/uiHudA.test.ts (reward banners: tests/uiHudRewards.test.ts) and
 * allocation-free on the per-frame paths.
 */
import type { EventBus, GameEvent, GameEventType } from '../../core/EventBus';
import { SECRET_TOTALS, type SettingsStore } from '../../core/SettingsStore';
import type { TrackLayout } from '../../core/types';
import { FADE_FRACTION, SNAP_WINDOW } from '../../game/StartRhythm';

// ───────────────────────────── time formatting ─────────────────────────────

const PAD2: string[] = Array.from({ length: 60 }, (_, i) => (i < 10 ? `0${i}` : String(i)));
const PAD3: string[] = Array.from({ length: 1000 }, (_, i) => (i < 10 ? `00${i}` : i < 100 ? `0${i}` : String(i)));

/** Whole milliseconds of a time in seconds, truncated like a stopwatch (never rounds up). Invalid or negative -> 0. */
export function toMs(seconds: number): number {
  if (!(seconds > 0) || seconds > 1e9) return 0;
  return Math.floor(seconds * 1000 + 1e-6);
}

/** "m:ss.mmm" for a millisecond count: byte-identical to kit fmtTime(s, 3) but with no intermediate allocations. */
export function fmtClockMs(ms: number): string {
  const total = ms > 0 ? ms : 0;
  const s = (total / 1000) | 0;
  const m = (s / 60) | 0;
  return `${m}:${PAD2[s - m * 60]}.${PAD3[total - s * 1000]}`;
}

/** Tenths of a second, truncated (24.83 -> 248). Invalid or negative -> 0. */
export function toDeci(seconds: number): number {
  if (!(seconds > 0) || seconds > 1e8) return 0;
  return Math.floor(seconds * 10 + 1e-6);
}

/** 248 -> "24.8". */
export function fmtDeci(ds: number): string {
  const d = ds > 0 ? ds : 0;
  const whole = (d / 10) | 0;
  return `${whole}.${d - whole * 10}`;
}

// ───────────────────────────── position / lap ─────────────────────────────

export type PositionTrend = 'gain' | 'loss' | 'same';

/** Compare two race positions. `prev <= 0` means "unknown yet" and never counts as a change. */
export function positionTrend(prev: number, next: number): PositionTrend {
  if (!(prev > 0) || !(next > 0) || prev === next) return 'same';
  return next < prev ? 'gain' : 'loss';
}

/** 1/2/3 for the podium places (metallic badge), 0 for everything else. */
export function medalOf(position: number): 0 | 1 | 2 | 3 {
  return position === 1 ? 1 : position === 2 ? 2 : position === 3 ? 3 : 0;
}

/** Position clamped to something displayable: 1..max(1, racerCount). */
export function clampPosition(position: number, racerCount: number): number {
  const max = racerCount >= 1 ? racerCount | 0 : 1;
  const p = position | 0;
  return p < 1 ? 1 : p > max ? max : p;
}

/** The lap number to display: 1..lapCount (the sim may report lapCount + 1 at the flag). */
export function clampLap(lap: number, lapCount: number): number {
  const max = lapCount >= 1 ? lapCount | 0 : 1;
  const l = lap | 0;
  return l < 1 ? 1 : l > max ? max : l;
}

// ───────────────────────────── checkpoint clock ─────────────────────────────

export const URGENT_BELOW = 6;

export function isUrgent(t: number): boolean { return t >= 0 && t < URGENT_BELOW; }

/** Whole-second index shown by the clock (floor of the remaining seconds). */
export function wholeSecond(t: number): number { return t > 0 ? Math.floor(t) : 0; }

/**
 * True when the clock just counted down across a whole second while under the urgent threshold.
 * `prevWhole` is the previous whole second, or -1 when unknown (first frame, clock re-enabled).
 * Bonus time (the clock jumping up) never ticks.
 */
export function shouldTick(prevWhole: number, t: number): boolean {
  if (!isUrgent(t) || prevWhole < 0) return false;
  return wholeSecond(t) < prevWhole;
}

/**
 * Tracks the whole-second boundary of the checkpoint clock and says when a tick (visual pop + audible `tick`)
 * is due: once per whole second under the urgent threshold, never on the first frame after reset / re-enable,
 * never when bonus time pushes the clock up.
 */
export class ClockTicker {
  private whole = -1;

  /** Feed the current clock value; returns true when a tick is due. */
  feed(t: number): boolean {
    const due = shouldTick(this.whole, t);
    this.whole = wholeSecond(t);
    return due;
  }

  reset(): void { this.whole = -1; }
}

/** "+15.0s" (the big part of the banner); empty when the checkpoint granted no time. */
export function extendedBonusText(bonus: number): string {
  return bonus > 0 ? `+${bonus.toFixed(1)}s` : '';
}

/** "+15.0s EXTENDED!" (or "CHECKPOINT!" when no time was granted). */
export function extendedText(bonus: number): string {
  return bonus > 0 ? `${extendedBonusText(bonus)} EXTENDED!` : 'CHECKPOINT!';
}

export const TIMEOUT_TEXT = 'TIME EXTENDED FAIL — RACE OVER!';

/** Events carry boat = -1 when unspecified; the player is boat 0. */
export function isPlayerBoat(boat: number): boolean { return boat === 0 || boat === -1; }

// ───────────────────────────── start sequence ─────────────────────────────

/** A countdown beat is assumed to last one second until one has been measured. */
export const BEAT_SEC = 1;
export const SWEET_SEC = 0.18;
export const GO_HOLD_SEC = 0.6;
export const RESULT_SEC = 1.0;
/** The measured beat length is clamped to this range (seconds). */
export const MIN_BEAT_SEC = 0.4;
export const MAX_BEAT_SEC = 2;
/** Resolution of the `--t` custom property (written only when the step changes). */
export const T_STEPS = 120;

/** Fraction of the beat (0..1) at which the emerald window opens. */
export function sweetStart(beatSec = BEAT_SEC, windowSec = SWEET_SEC): number {
  const w = windowSec / beatSec;
  return w >= 1 ? 0 : w <= 0 ? 1 : 1 - w;
}

export function inSweetSpot(t: number, beatSec = BEAT_SEC, windowSec = SWEET_SEC): boolean {
  return t + 1e-9 >= sweetStart(beatSec, windowSec);
}

/**
 * Where the gauge draws its window on a beat, as beat fractions. The sim judges each pedal snap around the
 * moment the numeral starts to fade (StartRhythm.FADE_AT +- SNAP_WINDOW). Only after the last snap, on beat 1,
 * does the window move to the end of the beat: that is the Boost-tap alternative on GO.
 */
export function windowFrom(beat: number, t: number, beatSec = BEAT_SEC): number {
  if (isBoostWindow(beat, t, beatSec)) return sweetStart(beatSec);
  return Math.max(0, FADE_FRACTION - SNAP_WINDOW / beatSec);
}

export function windowTo(beat: number, t: number, beatSec = BEAT_SEC): number {
  return isBoostWindow(beat, t, beatSec) ? 1 : Math.min(1, FADE_FRACTION + SNAP_WINDOW / beatSec);
}

function isBoostWindow(beat: number, t: number, beatSec: number): boolean {
  return beat === 1 && t > FADE_FRACTION + SNAP_WINDOW / beatSec;
}

export function inWindow(beat: number, t: number, beatSec = BEAT_SEC): boolean {
  return t + 1e-9 >= windowFrom(beat, t, beatSec) && t - 1e-9 <= windowTo(beat, t, beatSec);
}

/** The pedal the beat's window asks you to snap to: throttle on 3, brake on 2, throttle on 1. */
export function beatPedal(beat: number): 'brake' | 'throttle' {
  return beat === 2 ? 'brake' : 'throttle';
}

export interface RingArc {
  /** SVG stroke-dasharray for a ring drawn with pathLength="100", starting at 12 o'clock and running clockwise. */
  dashArray: string;
  /** SVG stroke-dashoffset for the same ring. */
  dashOffset: number;
  /** Start / sweep of the arc in degrees clockwise from 12 o'clock. */
  startDeg: number;
  sweepDeg: number;
}

/** The emerald window on the ring: the last `windowSec` of the beat, ending exactly at 12 o'clock. */
export function sweetArc(beatSec = BEAT_SEC, windowSec = SWEET_SEC): RingArc {
  const a = sweetStart(beatSec, windowSec);
  const dash = (1 - a) * 100;
  return {
    dashArray: `${+dash.toFixed(3)} ${+(200 - dash).toFixed(3)}`,
    dashOffset: -a * 100,
    startDeg: a * 360,
    sweepDeg: (1 - a) * 360,
  };
}

/** The draining sweep at beat fraction t: it starts full and the head crosses the window at the very end. */
export function sweepArc(t: number): RingArc {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  const dash = (1 - c) * 100;
  return { dashArray: `${+dash.toFixed(3)} 200`, dashOffset: -c * 100, startDeg: c * 360, sweepDeg: (1 - c) * 360 };
}

/**
 * HudModel does not say how long a countdown beat lasts, so measure it: accumulate dt while `countdown` holds a
 * value and divide by how far `countdownT` advanced. Until a beat has been measured it is BEAT_SEC (1 s). The
 * estimate is refined once half a beat has been seen and again when the beat ends, and clamped to 0.4..2 s.
 */
export class BeatClock {
  /** Current best estimate of one beat in seconds. */
  beatSec = BEAT_SEC;
  /** True once at least one beat has been measured. */
  measured = false;
  private beat = -2;
  private firstT = 0;
  private lastT = 0;
  private elapsed = 0;
  private refined = false;

  /** Feed one frame while counting (beat >= 0). Returns true when the estimate changed. */
  feed(beat: number, t: number, dt: number): boolean {
    if (beat !== this.beat) {
      const changed = this.beat >= 0 && beat >= 0 ? this.estimate() : false;
      this.beat = beat;
      this.firstT = t;
      this.lastT = t;
      this.elapsed = 0;
      this.refined = false;
      return changed;
    }
    this.elapsed += dt;
    this.lastT = t;
    if (!this.refined && t - this.firstT >= 0.5) {
      this.refined = true;
      return this.estimate();
    }
    return false;
  }

  /** Forget the beat in progress (countdown ended or restarted). The measured length is kept: it is a property of the game. */
  reset(): void {
    this.beat = -2;
    this.firstT = this.lastT = this.elapsed = 0;
    this.refined = false;
  }

  private estimate(): boolean {
    const span = this.lastT - this.firstT;
    if (span < 0.45 || !(this.elapsed > 0)) return false;
    const est = Math.min(MAX_BEAT_SEC, Math.max(MIN_BEAT_SEC, this.elapsed / span));
    const changed = !this.measured || Math.abs(est - this.beatSec) > 0.004;
    this.beatSec = est;
    this.measured = true;
    return changed;
  }
}

export type SnapAction = 'brake' | 'throttle';

/** The window marks the moment to snap TO the opposite pedal: brake now -> throttle at the end of the beat. 'none' -> boost tap. */
export function snapAction(expect: StartExpect): SnapAction {
  return expect === 'throttle' ? 'brake' : 'throttle';
}

export function countdownLabel(n: number): string {
  return n >= 1 ? String(n | 0) : n === 0 ? 'GO!' : '';
}

export type StartExpect = 'brake' | 'throttle' | 'none';

export function startPrompt(expect: StartExpect): string {
  return expect === 'brake' ? 'HOLD BRAKE' : expect === 'throttle' ? 'THROTTLE!' : 'BOOST TAP ON GO';
}

/** Banner for the `superstart` event: value 0 none | 1 good | 2 super, fuel = seconds granted. */
export function superStartText(rating: number, fuel: number): string {
  if (rating >= 2) return fuel > 0 ? `SUPER START! +${fuel.toFixed(1)}s` : 'SUPER START!';
  if (rating === 1) return fuel > 0 ? `GOOD START +${fuel.toFixed(1)}s` : 'GOOD START';
  return 'MISSED START';
}

/** Clamp to 0..1; NaN becomes 0. */
export function clamp01(v: number): number { return v > 0 ? (v < 1 ? v : 1) : 0; }

// ───────────────────────────── callout feed ─────────────────────────────

/** 0 cyan | 1 gold | 2 crimson | 3 white (matches the `callout` event). */
export type CalloutStyle = 0 | 1 | 2 | 3;
/** 0 small | 1 normal | 2 big */
export type CalloutSize = 0 | 1 | 2;

export function clampStyle(v: number): CalloutStyle {
  const s = v | 0;
  return s === 1 ? 1 : s === 2 ? 2 : s === 3 ? 3 : 0;
}

/** Longest banner text drawn; the rest is cut with an ellipsis so the font never drops below its minimum. */
export const MAX_CALLOUT_CHARS = 36;

export function ellipsize(text: string, max = MAX_CALLOUT_CHARS): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Texts that StartSequence already renders from the superstart event (it is their single renderer). */
export function isSuperStartText(text: string): boolean {
  const t = text.trimStart().toUpperCase();
  return t.startsWith('SUPER START') || t.startsWith('GOOD START') || t.startsWith('MISSED START');
}

/**
 * Small fixed ring of pending events (cap entries, oldest dropped on overflow) so a burst of events costs one
 * cheap push each and the DOM work is spread over frames. No allocation after construction.
 */
export class EventRing {
  readonly texts: string[];
  readonly nums: Float32Array;
  readonly flags: Uint8Array;
  private head = 0;
  count = 0;

  constructor(readonly cap = 8) {
    this.texts = new Array<string>(cap).fill('');
    this.nums = new Float32Array(cap);
    this.flags = new Uint8Array(cap);
  }

  /** Append; returns true when the oldest entry had to be dropped. */
  push(text: string, num: number, flag: number): boolean {
    let dropped = false;
    if (this.count === this.cap) { this.head = (this.head + 1) % this.cap; this.count--; dropped = true; }
    const i = (this.head + this.count) % this.cap;
    this.texts[i] = text;
    this.nums[i] = num;
    this.flags[i] = flag;
    this.count++;
    return dropped;
  }

  /** Index of the oldest entry (read texts/nums/flags at it, then drop()), or -1 when empty. */
  oldest(): number { return this.count > 0 ? this.head : -1; }

  drop(): void {
    if (this.count === 0) return;
    this.head = (this.head + 1) % this.cap;
    this.count--;
  }

  clear(): void { this.head = 0; this.count = 0; }
}

// ───────────────────────────── reward banners ─────────────────────────────

/** The gameplay events that announce a reward in the callout feed (spec 10.2). */
export const REWARD_EVENTS = [
  'overdrive:on', 'vault', 'wakejump', 'megaair', 'land', 'aegis', 'shortcut',
] as const satisfies readonly GameEventType[];

/**
 * The four rewards that come up all the time: each has a minimum gap of its own (seconds). Between them, any two are
 * MINOR_BANNER_SPACING apart unless the newer one ranks higher, so one landing never stacks two of them. One that is
 * held back is dropped without restarting its gap.
 */
export const MINOR_BANNERS = {
  megaAir: { rank: 3, gap: 15 },
  cleanSkim: { rank: 2, gap: 15 },
  wakeJump: { rank: 1, gap: 20 },
  overdrive: { rank: 0, gap: 25 },
} as const;
export type MinorBanner = keyof typeof MINOR_BANNERS;
export const MINOR_BANNER_SPACING = 5;
/**
 * AEGIS SMASH!, SHORTCUT DISCOVERED!, DOUBLE VAULT! and FINAL LAP are rare and always show. After one of them the four
 * frequent rewards wait this long, so nothing pushes it down the stack.
 */
export const HEADLINE_QUIET = 2.5;
/** `vault` event style of a Double Vault. */
const DOUBLE_VAULT_STYLE = 3;

/**
 * A Clean Skim worth announcing: a clean landing of a flight the simulation graded. On `land`, `value` is the grade
 * (0 = clean) and `other` is the seconds of fuel the landing paid back, or -1 (the default) for a flight that was
 * not graded: chop skips and short hops also report grade 0 but earn nothing.
 */
export function isCleanSkim(grade: number, refund: number): boolean { return grade === 0 && refund >= 0; }

/** "CLEAN SKIM +0.5s" with what was really paid (hundredths), or "CLEAN SKIM!" when nothing was. */
export function cleanSkimText(refund: number): string {
  const r = Math.round(refund * 100) / 100;
  return r > 0 ? `CLEAN SKIM +${r}s` : 'CLEAN SKIM!';
}

export interface Banner { readonly text: string; readonly style: CalloutStyle }

const banner = (text: string, style: CalloutStyle): Banner => ({ text, style });

/**
 * Turns the player's reward events into banners. Only boat 0 counts (for `aegis`, `boat` is the attacker, so being
 * rammed shows nothing). `now` is any clock in seconds that only runs while the race does.
 */
export class RewardBanners {
  /** When each frequent reward last showed, by rank. */
  private readonly shownAt = new Float64Array(4).fill(Number.NEGATIVE_INFINITY);
  private minorAt = Number.NEGATIVE_INFINITY;
  private minorRank = 0;
  private quietUntil = Number.NEGATIVE_INFINITY;

  from(e: Readonly<GameEvent>, now: number): Banner | null {
    if (e.boat !== 0) return null;
    switch (e.type) {
      case 'overdrive:on': return this.minor('overdrive', now) ? banner('OVERDRIVE!', 0) : null;
      case 'wakejump': return this.minor('wakeJump', now) ? banner('WAKE JUMP!', 3) : null;
      case 'megaair': return this.minor('megaAir', now) ? banner(`MEGA AIR — ${Math.round(e.value)}m!`, 1) : null;
      case 'land':
        return isCleanSkim(e.value, e.other) && this.minor('cleanSkim', now) ? banner(cleanSkimText(e.other), 0) : null;
      case 'vault': return e.value === DOUBLE_VAULT_STYLE ? this.major('DOUBLE VAULT!', 3, now) : null;
      case 'aegis': return this.major('AEGIS SMASH!', 2, now);
      case 'shortcut': return this.major('SHORTCUT DISCOVERED!', 1, now);
      default: return null;
    }
  }

  /** A banner that matters more is going up: the frequent rewards wait `quiet` seconds (Infinity: until reset). */
  headline(now: number, quiet = HEADLINE_QUIET): void {
    this.quietUntil = Math.max(this.quietUntil, now + quiet);
  }

  reset(): void {
    this.shownAt.fill(Number.NEGATIVE_INFINITY);
    this.minorAt = Number.NEGATIVE_INFINITY;
    this.minorRank = 0;
    this.quietUntil = Number.NEGATIVE_INFINITY;
  }

  private major(text: string, style: CalloutStyle, now: number): Banner {
    this.headline(now);
    return banner(text, style);
  }

  private minor(kind: MinorBanner, now: number): boolean {
    const { rank, gap } = MINOR_BANNERS[kind];
    if (now < this.quietUntil || now - this.shownAt[rank]! < gap) return false;
    if (now - this.minorAt < MINOR_BANNER_SPACING && rank <= this.minorRank) return false;
    this.shownAt[rank] = now;
    this.minorAt = now;
    this.minorRank = rank;
    return true;
  }
}

/** "LAP 2" for the lap event, or '' when it must not show (single lap, the final lap, or nonsense). */
export function lapBannerText(newLap: number, lapCount: number): string {
  const lap = newLap | 0;
  if (lapCount <= 1 || lap < 2 || lap >= lapCount) return '';
  return `LAP ${lap}`;
}

/**
 * Remembers the last few banner texts so a callout and a derived event for the same thing (the sim's own
 * 'FINAL LAP' callout plus the finallap event) show once. Fixed ring, no allocation beyond the upper-cased key.
 */
export class CalloutDedup {
  private readonly texts: string[];
  private readonly times: number[];
  private head = 0;

  constructor(readonly windowSec = 1, size = 8) {
    this.texts = new Array<string>(size).fill('');
    this.times = new Array<number>(size).fill(Number.NEGATIVE_INFINITY);
  }

  /** True when `text` should be shown (and records it); false for an identical text inside the window. */
  accept(text: string, now: number): boolean {
    const key = text.toUpperCase();
    for (let i = 0; i < this.texts.length; i++) {
      if (this.texts[i] === key && now - this.times[i]! <= this.windowSec) return false;
    }
    this.texts[this.head] = key;
    this.times[this.head] = now;
    this.head = (this.head + 1) % this.texts.length;
    return true;
  }

  reset(): void {
    this.texts.fill('');
    this.times.fill(Number.NEGATIVE_INFINITY);
    this.head = 0;
  }
}

/**
 * Pool bookkeeping for the callout stack. `size` pre-built nodes; at most `capacity` are visible at once
 * (rank 0 = newest on top). Older banners keep their node while they fade out, so the pool is larger than
 * the capacity. Pure numbers: the DOM layer mirrors `active` and `rank`.
 */
export class CalloutQueue {
  readonly active: Uint8Array;
  readonly rank: Int8Array;
  readonly age: Float32Array;
  readonly hold: Float32Array;
  private readonly seq: Float64Array;
  private counter = 0;

  constructor(readonly size = 6, readonly capacity = 3) {
    this.active = new Uint8Array(size);
    this.rank = new Int8Array(size);
    this.age = new Float32Array(size);
    this.hold = new Float32Array(size);
    this.seq = new Float64Array(size);
  }

  /** Claim a pool entry for a new banner that lives `holdSec` seconds. Returns its index. */
  push(holdSec: number): number {
    // Prefer the entry that has been idle the longest (lowest seq) so a still-fading node is rarely recycled.
    let idx = -1;
    for (let i = 0; i < this.size; i++) {
      if (!this.active[i] && (idx < 0 || this.seq[i]! < this.seq[idx]!)) idx = i;
    }
    if (idx < 0) { // everything is active (only possible if capacity >= size): recycle the oldest
      idx = 0;
      for (let i = 1; i < this.size; i++) if (this.seq[i]! < this.seq[idx]!) idx = i;
    }
    this.active[idx] = 1;
    this.age[idx] = 0;
    this.hold[idx] = holdSec;
    this.seq[idx] = ++this.counter;
    this.rerank();
    return idx;
  }

  /** Advance time. Returns true when any banner expired (ranks of the rest are updated). */
  tick(dt: number): boolean {
    let changed = false;
    for (let i = 0; i < this.size; i++) {
      if (!this.active[i]) continue;
      this.age[i] = this.age[i]! + dt;
      if (this.age[i]! >= this.hold[i]!) { this.active[i] = 0; changed = true; }
    }
    if (changed) this.rerank();
    return changed;
  }

  get activeCount(): number {
    let n = 0;
    for (let i = 0; i < this.size; i++) n += this.active[i]!;
    return n;
  }

  clear(): void {
    this.active.fill(0);
    this.rank.fill(0);
    this.age.fill(0);
    this.hold.fill(0);
  }

  /** rank = number of newer active banners; anything pushed past `capacity` is retired (fades out). */
  private rerank(): void {
    for (let i = 0; i < this.size; i++) {
      if (!this.active[i]) continue;
      let r = 0;
      for (let j = 0; j < this.size; j++) if (this.active[j] && this.seq[j]! > this.seq[i]!) r++;
      if (r >= this.capacity) this.active[i] = 0;
      else this.rank[i] = r;
    }
  }
}

/** Visual scale of a banner by rank (0 = newest) and the gap between stacked banners, in reference px. */
export const STACK_SCALE: readonly number[] = [1, 0.78, 0.6];
export const STACK_GAP = 2;
/** Rendered heights per CalloutSize (small / normal / big), used to stack banners without measuring the DOM. */
export const SIZE_HEIGHT: readonly number[] = [40, 57, 82];

/** Size class for an explicit callout text: FINAL LAP / FINISH are big, "LAP n" small, the rest normal. */
export function calloutSizeFor(text: string): CalloutSize {
  const t = text.toUpperCase();
  if (t === 'FINAL LAP' || t.startsWith('FINISH')) return 2;
  if (t.startsWith('LAP ')) return 0;
  return 1;
}

/** How long a banner stays before it fades (seconds). */
export function calloutHold(size: CalloutSize): number { return size === 2 ? 2.2 : size === 0 ? 1.2 : 1.5; }

/**
 * Top offset (px) of every active banner so a stack of different-height banners never overlaps:
 * rank r sits below the scaled heights of the r newer banners. Inactive entries are left untouched.
 */
export function stackOffsets(q: CalloutQueue, heights: ArrayLike<number>, out: Float32Array): void {
  let y = 0;
  for (let r = 0; r < q.capacity; r++) {
    let idx = -1;
    for (let i = 0; i < q.size; i++) if (q.active[i] && q.rank[i] === r) { idx = i; break; }
    if (idx < 0) continue;
    out[idx] = y;
    y += heights[idx]! * (STACK_SCALE[r] ?? 0.6) + STACK_GAP;
  }
}

/** Two-slot replace-or-stack bookkeeping for the "+15.0s EXTENDED!" banners under the clock. */
export class ExtendedSlots {
  readonly on = [false, false];
  readonly old = [false, false];
  readonly age = [0, 0];
  private last = -1;

  constructor(readonly holdSec = 1.25) {}

  /** Start a banner; returns the slot to fill. The previous one (if still showing) becomes `old`. */
  push(): number {
    const slot = this.last === 0 ? 1 : 0;
    if (this.last >= 0 && this.on[this.last]) this.old[this.last] = true;
    this.on[slot] = true;
    this.old[slot] = false;
    this.age[slot] = 0;
    this.last = slot;
    return slot;
  }

  /** Returns true when a banner expired. Old banners leave sooner so the stack never lingers. */
  tick(dt: number): boolean {
    let changed = false;
    for (let i = 0; i < 2; i++) {
      if (!this.on[i]) continue;
      const a = this.age[i]! + dt;
      this.age[i] = a;
      if (a >= (this.old[i] ? this.holdSec * 0.55 : this.holdSec)) { this.on[i] = false; changed = true; }
    }
    return changed;
  }

  clear(): void {
    this.on[0] = this.on[1] = false;
    this.old[0] = this.old[1] = false;
    this.age[0] = this.age[1] = 0;
    this.last = -1;
  }
}

// ───────────────────────────── hidden routes ─────────────────────────────

/** Every callout of a find starts with this. The audio router keys on it (audio/eventRouter.ts, tested equal). */
export const SECRET_FOUND = 'SECRET FOUND';
/** Gold: a find is a prize. */
export const SECRET_CALLOUT_STYLE: CalloutStyle = 1;

/** One hidden thing to find, as the layout names it. `id` is what the save keeps; `petal` 0..9 lights the counter. */
export interface SecretInfo { id: string; name: string; petal: number }

/**
 * A find that is not a route: a pickup that counts as a discovery (the air-only gold core above the superjump arc).
 * Read from `TrackLayout.airSecret` when the course has one; `pickup` is an index into `layout.pickups`.
 */
export interface AirSecretDef extends SecretInfo { pickup: number }

/** The layout's air-only find, or null. Everything is checked: a layout is data from another file. */
export function airSecretOf(layout: Readonly<TrackLayout>): AirSecretDef | null {
  const a = (layout as { airSecret?: Partial<AirSecretDef> }).airSecret;
  if (!a || typeof a.id !== 'string' || a.id === '' || typeof a.pickup !== 'number' || !(a.pickup >= 0)) return null;
  return {
    id: a.id, name: typeof a.name === 'string' ? a.name : '', petal: typeof a.petal === 'number' ? a.petal : 0,
    pickup: a.pickup | 0,
  };
}

/** The hidden route on branch `branch`, or null (the main loop, an ordinary branch, an index out of range). */
export function secretOfBranch(layout: Readonly<TrackLayout>, branch: number): SecretInfo | null {
  const def = Number.isInteger(branch) ? layout.branches[branch] : undefined;
  const s = def?.secret;
  return s ? { id: s.id, name: s.name, petal: s.petal } : null;
}

/** Every find a layout has, in petal order: its hidden routes, then the air-only find. */
export function secretInfos(layout: Readonly<TrackLayout>): SecretInfo[] {
  const out: SecretInfo[] = [];
  for (let i = 0; i < layout.branches.length; i++) {
    const s = secretOfBranch(layout, i);
    if (s) out.push(s);
  }
  const air = airSecretOf(layout);
  if (air) out.push({ id: air.id, name: air.name, petal: air.petal });
  return out.sort((a, b) => a.petal - b.petal);
}

/** How many of the layout's finds are among the saved ids (a stale id from another build counts for nothing). */
export function foundCount(layout: Readonly<TrackLayout>, found: readonly string[]): number {
  return litPetals(layout, found).length;
}

/** The petals to light on the course's counter: those of the finds in `found`, in petal order. */
export function litPetals(layout: Readonly<TrackLayout>, found: readonly string[]): number[] {
  return secretInfos(layout).filter((info) => found.includes(info.id)).map((info) => info.petal);
}

/** How many finds the course has: what its layout says, else what the save tables say, else what it holds. */
export function secretTotal(layout: Readonly<TrackLayout>): number {
  if (layout.secretCount !== undefined) return layout.secretCount;
  const table = SECRET_TOTALS[layout.id];
  return table !== undefined ? table : secretInfos(layout).length;
}

/**
 * "SECRET FOUND 3/10  THE THIRD EYE". Fits MAX_CALLOUT_CHARS: a name that is too long loses its leading "THE", then is
 * cut. The total never reads smaller than the count.
 */
export function secretFoundText(count: number, total: number, name: string, max = MAX_CALLOUT_CHARS): string {
  const n = Math.max(0, count | 0);
  const head = `${SECRET_FOUND} ${n}/${Math.max(n, total | 0)}`;
  const upper = name.trim().toUpperCase();
  if (upper === '') return head;
  const full = `${head}  ${upper}`;
  if (full.length <= max) return full;
  return ellipsize(`${head}  ${upper.replace(/^THE\s+/, '')}`, max);
}

/** The slice of SettingsStore that discovery needs (a test stands in for it). */
export type SecretStore = Pick<SettingsStore, 'discoverSecret' | 'secretsFound' | 'beginRace'>;

/**
 * Turns the player's finds into callouts and saves them. Only boat 0 counts. A `secret` event names a branch (the
 * simulation fires it once per excursion); the layout says which route that is; the profile says whether it is new:
 * the callout appears the first time only, once per route per profile. The air-only find is a `pickup` event for the
 * layout's `airSecret.pickup`.
 */
export class SecretDiscovery {
  constructor(private readonly store: SecretStore, private readonly layout: () => Readonly<TrackLayout> | null) {}

  /** The callout text when `e` is a find that is new to the profile (already saved); null for anything else. */
  from(e: Readonly<GameEvent>): string | null {
    if (e.boat !== 0 || (e.type !== 'secret' && e.type !== 'pickup')) return null;
    const layout = this.layout();
    if (!layout) return null;
    let info: SecretInfo | null = null;
    if (e.type === 'secret') info = secretOfBranch(layout, e.other);
    else {
      const air = airSecretOf(layout);
      if (air && e.other === air.pickup) info = air;
    }
    if (!info) return null;
    if (!this.store.discoverSecret(layout.id, info.id).isNew) return null;
    return secretFoundText(foundCount(layout, this.store.secretsFound(layout.id)), secretTotal(layout), info.name);
  }

  /** GO: nothing is new this race yet. */
  raceStart(): void {
    const layout = this.layout();
    if (layout) this.store.beginRace(layout.id);
  }
}

/**
 * Listens on the game bus and posts a gold `callout` for every find that is new to the profile. `layout` says which
 * course is being raced (null: none, nothing happens). Returns the unsubscribe function. Not bound: the courses'
 * `secret` events still chime, but nothing is saved or shown.
 */
export function bindSecretDiscovery(
  bus: EventBus, store: SecretStore, layout: () => Readonly<TrackLayout> | null,
): () => void {
  const discovery = new SecretDiscovery(store, layout);
  const announce = (e: GameEvent): void => {
    const text = discovery.from(e);
    if (text !== null) bus.emit('callout', 0, SECRET_CALLOUT_STYLE, null, 0, -1, text);
  };
  const off = [bus.on('secret', announce), bus.on('pickup', announce), bus.on('race:start', () => discovery.raceStart())];
  return () => { for (const fn of off) fn(); };
}
