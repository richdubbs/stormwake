/**
 * STORMWAKE input: keyboard + gamepad -> BoatInput / FrameActions / UI nav edges / haptics.
 *
 * FRAME CONTRACT (the game loop must follow it)
 *   poll(dt, airborne)  once per rendered frame, BEFORE the fixed steps
 *   ...0..N fixed 120 Hz steps all read the same `boat` object...
 *   endFrame(stepsRun)  after the steps; no argument = steps ran, endFrame(0) = none ran
 *
 * BINDINGS (KeyboardEvent.code, layout independent)
 *   drive context
 *     Throttle  W / ArrowUp                 pad RT(7) analog, x^1.25
 *     Brake     S / ArrowDown               pad LT(6) analog, linear
 *     Steer     A D / ArrowLeft ArrowRight  pad left stick X, dpad L/R; deadzone .08, |x|^1.65, 45 ms smoothing
 *     Air pitch W S / ArrowUp ArrowDown     pad left stick Y, dpad U/D (only while `airborne`); bow up = +1
 *               These keys are also throttle and brake: one already down when `airborne` rises only drives. It trims
 *               the pitch once it is pressed again. The pad has its own pitch axis and is not filtered.
 *     Overdrive Shift(L/R) / J / ControlRight   pad RB(5) / B(1)           -> boat.boost (held)
 *     Surge Vault Space / K                 pad A(0)                       -> boat.jump (held)
 *     Reset     R                           pad Y(3) / Back(8)             -> boat.reset (edge, sticky)
 *     Camera    C                           pad LB(4)                      -> actions.cameraToggle (edge)
 *     Look back V / Q                       pad R3(11)                     -> actions.lookBack (held)
 *     Pause     Escape / P                  pad Start(9)                   -> actions.pause (edge)
 *   menu + photo context (nav edges, auto-repeat 400 ms then 90 ms on arrows and tabs)
 *     up/down/left/right  W A S D, arrows         pad dpad, left stick (0.55 on / 0.40 off)
 *     confirm Enter NumpadEnter Space             pad A     | start Enter NumpadEnter (emitted after confirm)  pad Start
 *                                                           |       P (start only, never confirm: P resumes a paused race)
 *     back Escape Backspace                       pad B
 *     tabLeft Shift+Tab Q [                       pad LB    | tabRight Tab E ]                                 pad RB
 *     morph T                                     pad X / Y
 *   photo context also fills `look` (yaw/pitch/zoom, -1..1): arrows or WASD, Q Z / E X, pad right stick, LT/RT.
 *     setLookEnabled(false) pins `look` at exactly 0 (nav edges keep flowing) while a UI panel owns those keys;
 *     lookEnabled defaults to true and is restored when the context changes away from 'photo'.
 *   touch (src/ui/touch): an optional TouchSource (setTouchSource) is merged into the same BoatInput: the larger
 *     magnitude wins per axis (steer goes through steerCurve and the same 45 ms smoothing as a stick), boost/jump are OR-ed,
 *     its one-shots become actions.pause / actions.cameraToggle / boat.reset, and its hold is actions.lookBack.
 *
 * WHY IT IS SHAPED THIS WAY
 *  - Keys are latched at the event, not sampled. A 5 ms tap between two polls is shown for the whole next frame.
 *    The latch is held until endFrame(n > 0); endFrame(0) carries the sim-facing latches to the next frame.
 *  - Brake tap -> boost/jump inside ONE poll interval would hand the simulation "brake and boost" in one step. The
 *    manager shows the brake for that frame and defers the boost/jump press by one frame, so the sim sees the brake
 *    before the press. A tap is detected from event order (a sequence counter), the 180 ms window from event stamps.
 *  - Digital throttle has no artificial latency: the first poll that sees a press already outputs
 *    KEY_THROTTLE_INITIAL (0.5 linear, 0.42 after the curve), full power follows within ~25 ms, release falls over
 *    50 ms. Analog triggers go straight through the x^1.25 curve. A digital brake is instantly 1.
 *  - `edges` (additive) holds the latest throttle/brake press+release and boost press timestamps, in ms on the clock
 *    of KeyboardEvent.timeStamp (-Infinity until the first). Keys stamp them at event time, the pad at poll time
 *    (Gamepad.timestamp when present), so the Simulation can judge the Super Start with sub-frame precision. They are
 *    the true times even when a boost press is deferred a frame behind a brake tap. Per control, not per key (a second
 *    key for a held control stamps nothing); keys already down when 'drive' starts are stamped at that moment.
 *  - `boat.reset` is set on the press edge and is NOT cleared here: the Simulation clears it after consuming. It is
 *    only zeroed when the context leaves 'drive', on focus loss, or when the manager is disposed.
 *  - Gamepad buttons have no events, so they are sampled once per poll (a pad tap shorter than a frame is invisible).
 *  - Contexts: the manager starts in 'menu'. Keys the UI consumed (nav) are ignored by 'drive' until released, so
 *    the Space that confirms a menu does not become a jump when the race begins; keys already held across a pause
 *    (drive -> menu -> drive) stay held. actions.pause exists only in 'drive' (Escape is nav 'back' in menus).
 *  - `actions` one-shots (cameraToggle, pause, anyPressed, nav) belong to the rendered frame: endFrame() always
 *    clears them, even for endFrame(0), because their consumers run once per frame right after poll().
 *    Call poll() exactly once per frame; a skipped endFrame cannot replay nav edges (poll clears them first).
 *  - Ctrl/Meta/Alt chords are left to the browser. While ControlRight (boost) is down its Ctrl flag does not block
 *    other keys. Pressing Meta/Cmd releases everything (macOS drops the key-up of other keys while Cmd is held).
 *    Text fields (input/textarea/contentEditable) keep their keys. A key that was pressed inside one stays ignored
 *    until it is released: Enter or Escape leaves the field, and its auto-repeat must not then press a menu button.
 *  - O (settings) and G (graphics switch) belong to the UI: they never count as actions.anyPressed.
 *  - Allocation: no objects, arrays, closures or strings are created in poll/endFrame/event handlers in steady
 *    state. Per-frame doubles live in the `st` object because V8 boxes doubles written to closure variables.
 */
import type { IInputManager } from './contracts';
import type { EventBus } from './EventBus';
import { damp, saturate } from './math';
import { createBoatInput, KT, type BoatInput, type BoatState, type FrameActions, type UINav } from './types';

// ───────────────────────────── tuning constants ─────────────────────────────

/** Sign of BoatInput.pitch for "bow UP" (W / ArrowUp / stick up while airborne). Flip here if the sim disagrees. */
export const AIR_PITCH_UP_SIGN = 1;
export const THROTTLE_EXPONENT = 1.25;
export const STEER_DEADZONE = 0.08;
export const STEER_EXPONENT = 1.65;
export const BRAKE_DEADZONE = 0.04;
export const TRIGGER_DEADZONE = 0.03;
/** Time constant of the steer / pitch smoothing, seconds. */
export const AXIS_SMOOTH_TAU = 0.045;
/**
 * Digital throttle: a press jumps straight to KEY_THROTTLE_INITIAL (linear, before the x^1.25 curve) on the first
 * poll that sees it, then rises at 1/KEY_THROTTLE_RISE_S per second (0 -> 1 in 50 ms, so full power ~25 ms later);
 * a release falls over KEY_THROTTLE_FALL_S. The jump keeps the Super Start free of artificial latency.
 */
export const KEY_THROTTLE_INITIAL = 0.5;
export const KEY_THROTTLE_RISE_S = 0.05;
export const KEY_THROTTLE_FALL_S = 0.05;
/** Analog trigger levels that count as a throttle/brake press (with hysteresis) for the `edges` stamps. */
export const PAD_EDGE_ON = 0.3;
export const PAD_EDGE_OFF = 0.15;
/** Brake release followed by a boost/jump press inside this window is the Dive-and-Vault combo. */
export const COMBO_WINDOW_MS = 180;
export const NAV_REPEAT_DELAY_S = 0.4;
export const NAV_REPEAT_INTERVAL_S = 0.09;
export const STICK_NAV_ON = 0.55;
export const STICK_NAV_OFF = 0.4;
/** KeyboardEvent.code values the UI itself handles: they are not "any key". */
const UI_HOTKEYS: ReadonlySet<string> = new Set(['KeyO', 'KeyG']);
const LOOK_SMOOTH_TAU = 0.05;
const LOOK_DEADZONE = 0.1;
const MAX_POLL_DT = 0.25;
const PAD_BTN = 20;
const PAD_AXES = 6;
const SCAN_IDLE_S = 0.5;

// ───────────────────────────── pure helpers (unit tested) ─────────────────────────────

/** Deadzone with rescale: 0 inside, continuous from 0 outside, 1 at |x| = 1. */
export function rescaleDeadzone(x: number, deadzone: number): number {
  const a = x < 0 ? -x : x;
  if (a <= deadzone) return 0;
  const t = (a - deadzone) / (1 - deadzone);
  const r = t > 1 ? 1 : t;
  return x < 0 ? -r : r;
}
/** x in 0..1 -> x^1.25. */
export const throttleCurve = (x: number): number => Math.pow(saturate(x), THROTTLE_EXPONENT);
/** Linear 0..1 with a small deadzone. */
export const brakeCurve = (x: number): number => saturate(rescaleDeadzone(saturate(x), BRAKE_DEADZONE));
/** Deadzone 0.08 (rescaled) then sign(x)|x|^1.65. */
export function steerCurve(x: number): number {
  const r = rescaleDeadzone(x, STEER_DEADZONE);
  return r < 0 ? -Math.pow(-r, STEER_EXPONENT) : Math.pow(r, STEER_EXPONENT);
}
/** Air pitch uses the steering curve family. */
export const pitchCurve = steerCurve;
/** Frame-rate independent exponential smoothing (no overshoot). dt <= 0 leaves the value alone. */
export function smoothAxis(current: number, target: number, dt: number, tau: number = AXIS_SMOOTH_TAU): number {
  if (!(dt > 0)) return current;
  const r = damp(current, target, 1 / tau, dt);
  return target === 0 && r > -1e-4 && r < 1e-4 ? 0 : r;
}
/** Linear ramp toward target, `riseS` seconds for 0 -> 1 going up, `fallS` going down. */
export function rampToward(current: number, target: number, dt: number, riseS: number, fallS: number): number {
  if (target > current) {
    const n = current + dt / riseS;
    return n > target ? target : n;
  }
  const n = current - dt / fallS;
  return n < target ? target : n;
}
/** Keyboard + pad merge: the value with the larger magnitude wins, sign included. */
export const mergeMaxMagnitude = (a: number, b: number): number => (Math.abs(b) > Math.abs(a) ? b : a);

// ───────────────────────────── binding tables ─────────────────────────────

const CTL = {
  Throttle: 0, Brake: 1, Left: 2, Right: 3, PitchUp: 4, PitchDown: 5, Boost: 6, Jump: 7,
  Reset: 8, Camera: 9, Look: 10, Pause: 11,
} as const;
const CTL_COUNT = 12;
const bit = (n: number): number => 1 << n;
const B_THR = bit(CTL.Throttle), B_BRAKE = bit(CTL.Brake), B_LEFT = bit(CTL.Left), B_RIGHT = bit(CTL.Right);
const B_PUP = bit(CTL.PitchUp), B_PDN = bit(CTL.PitchDown), B_BOOST = bit(CTL.Boost), B_JUMP = bit(CTL.Jump);
const PITCH_MASK = B_PUP | B_PDN;
const B_RESET = bit(CTL.Reset), B_CAM = bit(CTL.Camera), B_LOOK = bit(CTL.Look), B_PAUSE = bit(CTL.Pause);
/** Latches the simulation reads per step; endFrame(0) carries these to the next frame. */
const CARRY_MASK = B_THR | B_BRAKE | B_LEFT | B_RIGHT | B_PUP | B_PDN | B_BOOST | B_JUMP;

const NV = { up: 0, down: 1, left: 2, right: 3, confirm: 4, back: 5, start: 6, tabLeft: 7, tabRight: 8, morph: 9 } as const;
const NAV_NAMES: readonly UINav[] = [
  'up', 'down', 'left', 'right', 'confirm', 'back', 'start', 'tabLeft', 'tabRight', 'morph',
];
const NAV_COUNT = 10;
const NB_UP = bit(NV.up), NB_DOWN = bit(NV.down), NB_LEFT = bit(NV.left), NB_RIGHT = bit(NV.right);
const NB_TABL = bit(NV.tabLeft), NB_TABR = bit(NV.tabRight);
const NAV_REPEAT_MASK = NB_UP | NB_DOWN | NB_LEFT | NB_RIGHT | NB_TABL | NB_TABR;

const DRIVE_BINDINGS: ReadonlyArray<readonly [number, readonly string[]]> = [
  [CTL.Throttle, ['KeyW', 'ArrowUp']], [CTL.Brake, ['KeyS', 'ArrowDown']],
  [CTL.Left, ['KeyA', 'ArrowLeft']], [CTL.Right, ['KeyD', 'ArrowRight']],
  [CTL.PitchUp, ['KeyW', 'ArrowUp']], [CTL.PitchDown, ['KeyS', 'ArrowDown']],
  [CTL.Boost, ['ShiftLeft', 'ShiftRight', 'KeyJ', 'ControlRight']], [CTL.Jump, ['Space', 'KeyK']],
  [CTL.Reset, ['KeyR']], [CTL.Camera, ['KeyC']], [CTL.Look, ['KeyV', 'KeyQ']], [CTL.Pause, ['Escape', 'KeyP']],
];
const NAV_BINDINGS: ReadonlyArray<readonly [number, readonly string[]]> = [
  [NV.up, ['KeyW', 'ArrowUp']], [NV.down, ['KeyS', 'ArrowDown']], [NV.left, ['KeyA', 'ArrowLeft']],
  [NV.right, ['KeyD', 'ArrowRight']], [NV.confirm, ['Enter', 'NumpadEnter', 'Space']],
  [NV.back, ['Escape', 'Backspace']], [NV.start, ['Enter', 'NumpadEnter', 'KeyP']],
  [NV.tabLeft, ['KeyQ', 'BracketLeft']], [NV.tabRight, ['KeyE', 'BracketRight']], [NV.morph, ['KeyT']],
  // Tab is resolved at press time (Shift+Tab = tabLeft); see SLOT_TAB.
];
/** Photo orbit. Positive yaw = right input, positive pitch = up input, positive zoom = dolly OUT. */
const LOOK_BINDINGS: ReadonlyArray<readonly [0 | 1 | 2, number, readonly string[]]> = [
  [0, 1, ['ArrowRight', 'KeyD']], [0, -1, ['ArrowLeft', 'KeyA']],
  [1, 1, ['ArrowUp', 'KeyW']], [1, -1, ['ArrowDown', 'KeyS']],
  [2, 1, ['KeyE', 'KeyX']], [2, -1, ['KeyQ', 'KeyZ']],
];

interface Tables {
  slotOf: Map<string, number>;
  count: number;
  ctl: Uint16Array;
  nav: Uint16Array;
  look: [Int8Array, Int8Array, Int8Array];
  lookAny: Uint8Array;
}
const TABLES: Tables = (() => {
  const slotOf = new Map<string, number>();
  const slot = (code: string): number => {
    let s = slotOf.get(code);
    if (s === undefined) slotOf.set(code, (s = slotOf.size));
    return s;
  };
  for (const [, codes] of DRIVE_BINDINGS) for (const c of codes) slot(c);
  for (const [, codes] of NAV_BINDINGS) for (const c of codes) slot(c);
  for (const [, , codes] of LOOK_BINDINGS) for (const c of codes) slot(c);
  slot('Tab');
  const count = slotOf.size;
  const ctl = new Uint16Array(count), nav = new Uint16Array(count), lookAny = new Uint8Array(count);
  const look: [Int8Array, Int8Array, Int8Array] = [new Int8Array(count), new Int8Array(count), new Int8Array(count)];
  for (const [c, codes] of DRIVE_BINDINGS) for (const k of codes) ctl[slot(k)]! |= bit(c);
  for (const [n, codes] of NAV_BINDINGS) for (const k of codes) nav[slot(k)]! |= bit(n);
  for (const [axis, sign, codes] of LOOK_BINDINGS) {
    for (const k of codes) {
      look[axis][slot(k)] = sign;
      lookAny[slot(k)] = 1;
    }
  }
  return { slotOf, count, ctl, nav, look, lookAny };
})();
const NK = TABLES.count;
const SLOT_TAB = TABLES.slotOf.get('Tab')!;
const SLOT_CTRL_RIGHT = TABLES.slotOf.get('ControlRight')!;

// ───────────────────────────── structural types (so tests can inject fakes) ─────────────────────────────

interface PadButton { readonly pressed?: boolean; readonly value?: number }
interface RumbleParams { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number }
interface RumbleActuator { playEffect?(type: string, params: RumbleParams): unknown; reset?(): unknown }
interface PulseActuator { pulse?(value: number, ms: number): unknown }
interface PadLike {
  readonly connected?: boolean;
  readonly mapping?: string;
  readonly timestamp?: number;
  readonly buttons: ArrayLike<PadButton>;
  readonly axes: ArrayLike<number>;
  readonly vibrationActuator?: RumbleActuator | null;
  readonly hapticActuators?: ArrayLike<PulseActuator>;
}
interface PadSource { getGamepads?: () => ArrayLike<PadLike | null> | null }
type Listener = (e: Event) => void;
interface ListenTarget {
  addEventListener(type: string, fn: Listener, capture?: boolean): void;
  removeEventListener(type: string, fn: Listener, capture?: boolean): void;
}
interface MinimalTarget extends ListenTarget {
  readonly navigator?: PadSource;
  readonly document?: Partial<ListenTarget> & { readonly hidden?: boolean; readonly visibilityState?: string };
}

export type InputContext = 'drive' | 'menu' | 'photo';
export interface InputLook { yaw: number; pitch: number; zoom: number }
export interface InputManagerOptions {
  /** Clock in ms used when an event carries no timeStamp. Defaults to performance.now(). */
  now?: () => number;
}
/**
 * Timestamps (ms, the clock of KeyboardEvent.timeStamp / performance.now()) of the latest press/release edges, -Infinity
 * until one happens. Written from key events at event time and from the pad at poll time (Gamepad.timestamp when
 * the browser provides it), so the Simulation can judge the Super Start with sub-frame precision. They are the true
 * event times: a boost press deferred one frame behind a brake release still carries its real timestamp.
 */
export interface InputEdges {
  throttlePressAt: number;
  throttleReleaseAt: number;
  brakePressAt: number;
  brakeReleaseAt: number;
  boostPressAt: number;
}
/**
 * What the on-screen touch controls offer the manager (implemented by src/ui/touch/controller.ts). Plain values, no
 * DOM. `steer` and `pitch` are LINEAR -1..1 (the manager applies steerCurve, like a pad stick); `pitch` > 0 is bow up
 * and is used only while airborne. A press shorter than one frame must still be reported once: the source latches it.
 */
export interface TouchSource {
  /** Once per rendered frame, before the values are read (long-press timers, latches). */
  poll(dt: number): void;
  readonly steer: number;
  readonly pitch: number;
  readonly throttle: number;
  readonly brake: number;
  readonly boost: boolean;
  readonly jump: boolean;
  readonly lookBack: boolean;
  /** One-shot requests: reading clears them. */
  takeReset(): boolean;
  takeCamera(): boolean;
  takePause(): boolean;
  /** Let go of everything (focus loss, the race stopped, a menu opened). */
  releaseAll(): void;
}

/** IInputManager plus additive members. endFrame's optional argument is compatible with the interface. */
export interface InputManager extends IInputManager {
  /** Merge an on-screen touch source into the drive input (null removes it). */
  setTouchSource(source: TouchSource | null): void;
  /** Latest press/release stamps for throttle, brake and boost. Mutated in place, never replaced. */
  readonly edges: Readonly<InputEdges>;
  /** Photo-mode orbit rates, -1..1 per second. Mutated in place; all zero outside 'photo'. */
  readonly look: Readonly<InputLook>;
  readonly context: InputContext;
  /** False while the UI owns the photo-mode keys (e.g. its settings panel is open): `look` stays exactly 0. */
  readonly lookEnabled: boolean;
  /** Pin `look` at 0 (false) or let it follow the orbit keys/stick (true, the default). Nav edges are unaffected.
   *  Restored to true when the context changes away from 'photo'. */
  setLookEnabled(on: boolean): void;
  /** stepsRun omitted or > 0: the frame was consumed. 0: no fixed step ran, keep the sim-facing latches. */
  endFrame(stepsRun?: number): void;
  /** Release every key, latch and pending request and zero the boat input (what a focus loss does). */
  releaseAll(): void;
}

const defaultNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const NOOP = (): void => undefined;

/** Whether a key event's target types text: such keys belong to the field, not to the game or the menus. */
export function isTextEntry(target: unknown): boolean {
  if (target === null || typeof target !== 'object') return false;
  const el = target as { tagName?: string; type?: string; isContentEditable?: boolean };
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const ty = (el.type ?? 'text').toLowerCase();
    return !(ty === 'button' || ty === 'checkbox' || ty === 'radio' || ty === 'range' || ty === 'submit'
      || ty === 'reset' || ty === 'image' || ty === 'file' || ty === 'color');
  }
  return el.isContentEditable === true;
}

function swallow(result: unknown): void {
  if (result !== null && typeof result === 'object' && typeof (result as Promise<unknown>).catch === 'function') {
    (result as Promise<unknown>).catch(NOOP);
  }
}

// ───────────────────────────── haptic constants (spec 8.3) ─────────────────────────────

const PULSE_SLOTS = 8;
const HAPTIC_MIN_GAP_S = 1 / 15;
const HAPTIC_URGENT_GAP_S = 0.04;
const HAPTIC_REFRESH_S = 0.1;
const HAPTIC_EFFECT_MS = 160;
const HAPTIC_MIN_EFFECT_MS = 30;
const WATER_WEAK_MIN = 0.08;
const WATER_WEAK_MAX = 0.28;
const THRUM_STRONG = 0.3;
const THRUM_WEAK = 0.45;

export function createInputManager(bus: EventBus, target: Window, options: InputManagerOptions = {}): InputManager {
  const tgt = target as unknown as MinimalTarget;
  const now = options.now ?? defaultNow;

  // ── public state (stable objects, mutated in place)
  const boat: BoatInput = createBoatInput();
  const nav: UINav[] = [];
  const actions: FrameActions = { cameraToggle: false, pause: false, lookBack: false, anyPressed: false, nav };
  const look: InputLook = { yaw: 0, pitch: 0, zoom: 0 };
  const edges: InputEdges = {
    throttlePressAt: -Infinity, throttleReleaseAt: -Infinity, brakePressAt: -Infinity, brakeReleaseAt: -Infinity,
    boostPressAt: -Infinity,
  };
  let ctx: InputContext = 'menu';
  let lookOn = true;
  let disposed = false;
  let touch: TouchSource | null = null;
  let touchThrOn = false, touchBrkOn = false, touchBoostOn = false; // touch press state for the edge stamps

  // ── keyboard state, indexed by key slot
  const down = new Uint8Array(NK);
  const stale = new Uint8Array(NK); // pressed in a UI context and consumed there: ignored by 'drive' until released
  const prevented = new Uint8Array(NK); // keydown was preventDefault-ed, so keyup is too
  const typed = new Uint8Array(NK); // pressed inside a text field: its auto-repeat is ignored after the field blurs
  const keyNav = new Uint16Array(NK); // nav kinds this key triggered at press time
  let heldMask = 0; // drive controls physically held (any bound key down)
  let latchMask = 0; // press edges since the last poll (plus carried / deferred ones)
  let shownMask = 0; // latches presented by the current poll
  let relMask = 0; // controls released since the last poll
  let pitchHeldOver = 0; // keyboard pitch controls already down at take-off: ignored until pressed again
  let pollAirborne = false; // `airborne` at the last drive poll (kept across pauses)
  let gateMask = 0; // boost/jump presses being deferred behind a brake release
  let gateKeep = false; // endFrame(0) ran: the gate survives the next poll
  let seq = 0;
  const pressSeq = new Float64Array(CTL_COUNT), relSeq = new Float64Array(CTL_COUNT);
  const pressT = new Float64Array(CTL_COUNT), relT = new Float64Array(CTL_COUNT);
  let anyPending = false;
  let kbNavHeld = 0;
  const navQueue = new Uint8Array(32);
  let navQueueLen = 0;
  const navTimer = new Float32Array(NAV_COUNT);
  let navFresh = 0;
  // Per-frame doubles live in one object, not in closure `let`s: V8 boxes a double on every write to a closure
  // variable (and when it crosses a non-inlined call), but updates an object's double field in place. The first
  // values are non-integers so the fields start with a double representation.
  const st = { dt: 0.5, thrRamp: 0.5, scanWait: 0.5, sinceIssue: 1.5, lastStrong: 0.5, lastWeak: 0.5 };
  st.dt = 0; st.thrRamp = 0; st.scanWait = 0; st.sinceIssue = 1; st.lastStrong = 0; st.lastWeak = 0;

  // ── gamepad state
  const padDown = new Uint8Array(PAD_BTN), padPrev = new Uint8Array(PAD_BTN), padStale = new Uint8Array(PAD_BTN);
  const padVal = new Float32Array(PAD_BTN), padAx = new Float32Array(PAD_AXES);
  let activePad: PadLike | null = null;
  let forceScan = false;
  let padAnyRise = false;
  let padNavNow = 0, padNavPrev = 0, stickMask = 0;
  let padThrOn = false, padBrkOn = false; // trigger press state for the edge stamps

  // ── haptics state
  let rumbleEnabled = true;
  const pStrong = new Float64Array(PULSE_SLOTS), pWeak = new Float64Array(PULSE_SLOTS);
  const pDur = new Float64Array(PULSE_SLOTS), pAge = new Float64Array(PULSE_SLOTS);
  const pOn = new Uint8Array(PULSE_SLOTS);
  const fx: RumbleParams = { startDelay: 0, duration: 0, weakMagnitude: 0, strongMagnitude: 0 };
  let lastSilent = true, urgent = false;
  let wasAirborne = false;
  let lastPlayer: BoatState | null = null;

  // ───────────────────────── helpers ─────────────────────────

  const zeroBoat = (): void => {
    boat.throttle = 0; boat.brake = 0; boat.steer = 0; boat.pitch = 0;
    boat.boost = false; boat.jump = false; boat.reset = false;
  };
  const zeroLook = (): void => { look.yaw = 0; look.pitch = 0; look.zoom = 0; };
  const clearActions = (): void => {
    actions.cameraToggle = false; actions.pause = false; actions.lookBack = false; actions.anyPressed = false;
    if (nav.length > 0) nav.length = 0;
  };
  const stamp = (e: KeyboardEvent): number =>
    typeof e.timeStamp === 'number' && Number.isFinite(e.timeStamp) ? e.timeStamp : now();
  const prevent = (e: Event): void => { if (typeof e.preventDefault === 'function') e.preventDefault(); };

  const queueNav = (kind: number): void => {
    if (navQueueLen < navQueue.length) navQueue[navQueueLen++] = kind;
  };
  const pressNav = (mask: number): void => {
    for (let k = 0; k < NAV_COUNT; k++) {
      const b = bit(k);
      if ((mask & b) === 0) continue;
      queueNav(k);
      if ((NAV_REPEAT_MASK & b) !== 0) { navTimer[k] = NAV_REPEAT_DELAY_S; navFresh |= b; }
    }
  };

  /** Recompute the held controls from key state; with `emit`, record press/release edges for each change. */
  const recomputeHeld = (t: number, emit: boolean): void => {
    let m = 0;
    for (let s = 0; s < NK; s++) if (down[s] === 1 && stale[s] === 0) m |= TABLES.ctl[s]!;
    const rise = m & ~heldMask, fall = heldMask & ~m;
    if ((rise | fall) !== 0) {
      if (emit) {
        for (let c = 0; c < CTL_COUNT; c++) {
          const b = bit(c);
          if ((rise & b) !== 0) { latchMask |= b; pressT[c] = t; pressSeq[c] = ++seq; }
          if ((fall & b) !== 0) { relMask |= b; relT[c] = t; relSeq[c] = ++seq; }
        }
      }
      // Keys already down when 'drive' begins count as pressed "now" (their real press happened in another context).
      const ts = emit ? t : now();
      if ((rise & B_THR) !== 0) edges.throttlePressAt = ts;
      if ((fall & B_THR) !== 0) edges.throttleReleaseAt = ts;
      if ((rise & B_BRAKE) !== 0) edges.brakePressAt = ts;
      if ((fall & B_BRAKE) !== 0) edges.brakeReleaseAt = ts;
      if ((rise & B_BOOST) !== 0) edges.boostPressAt = ts;
    }
    heldMask = m;
  };
  const recomputeKbNav = (): void => {
    let m = 0;
    for (let s = 0; s < NK; s++) m |= keyNav[s]!;
    kbNavHeld = m;
  };

  // ───────────────────────── keyboard events ─────────────────────────

  const pressKey = (slot: number, e: KeyboardEvent, t: number): void => {
    down[slot] = 1;
    if (ctx === 'drive') {
      if (e.repeat !== true) pitchHeldOver &= ~TABLES.ctl[slot]!; // a fresh press may pitch, whatever was held before
      if (TABLES.ctl[slot] !== 0) { prevent(e); prevented[slot] = 1; }
      recomputeHeld(t, true);
      return;
    }
    const nm = slot === SLOT_TAB ? (e.shiftKey ? NB_TABL : NB_TABR) : TABLES.nav[slot]!;
    if (nm !== 0) {
      keyNav[slot] = nm;
      stale[slot] = 1;
      kbNavHeld |= nm;
      pressNav(nm);
      prevent(e);
      prevented[slot] = 1;
    } else if (ctx === 'photo' && TABLES.lookAny[slot] === 1) {
      prevent(e);
      prevented[slot] = 1;
    }
  };

  const onKeyDown = (ev: Event): void => {
    if (disposed) return;
    const e = ev as KeyboardEvent;
    if (e.isComposing === true) return;
    if (isTextEntry(e.target)) {
      const s = TABLES.slotOf.get(e.code);
      if (s !== undefined) typed[s] = 1;
      return;
    }
    // macOS swallows the key-up of every other key while Cmd is down, which would leave keys stuck.
    if (e.code === 'MetaLeft' || e.code === 'MetaRight') { releaseAll(); return; }
    const slot = TABLES.slotOf.get(e.code);
    // Ctrl/Meta/Alt chords belong to the browser (Ctrl+R reloads). ControlRight is the boost key, and while it is
    // held the Ctrl flag it puts on every other key event must not block driving.
    const rightCtrl = down[SLOT_CTRL_RIGHT] === 1;
    if (e.altKey || e.metaKey || (e.ctrlKey && e.code !== 'ControlRight' && !rightCtrl)) return;
    if (slot === undefined) {
      if (!e.repeat && !UI_HOTKEYS.has(e.code)) anyPending = true;
      return;
    }
    if (typed[slot] === 1) {
      if (e.repeat) return;
      typed[slot] = 0; // a fresh press outside the field
    }
    if (e.repeat && down[slot] === 1) {
      if (prevented[slot] === 1) prevent(e);
      return;
    }
    if (!e.repeat && !UI_HOTKEYS.has(e.code)) anyPending = true;
    pressKey(slot, e, stamp(e));
  };

  const onKeyUp = (ev: Event): void => {
    if (disposed) return;
    const e = ev as KeyboardEvent;
    const slot = TABLES.slotOf.get(e.code);
    if (slot === undefined) return;
    typed[slot] = 0;
    if (down[slot] === 0) return;
    down[slot] = 0; stale[slot] = 0; keyNav[slot] = 0;
    if (prevented[slot] === 1) { prevented[slot] = 0; prevent(e); }
    if (ctx === 'drive') recomputeHeld(stamp(e), true);
    recomputeKbNav();
  };

  // ───────────────────────── focus loss ─────────────────────────

  const releaseAll = (): void => {
    if ((heldMask & (B_THR | B_BRAKE)) !== 0) {
      const ts = now();
      if ((heldMask & B_THR) !== 0) edges.throttleReleaseAt = ts;
      if ((heldMask & B_BRAKE) !== 0) edges.brakeReleaseAt = ts;
    }
    down.fill(0); stale.fill(0); prevented.fill(0); keyNav.fill(0); typed.fill(0);
    heldMask = 0; latchMask = 0; shownMask = 0; relMask = 0; gateMask = 0; gateKeep = false;
    kbNavHeld = 0; navQueueLen = 0; navFresh = 0; anyPending = false; st.thrRamp = 0;
    pitchHeldOver = 0; pollAirborne = false;
    zeroBoat();
    zeroLook();
    clearActions();
    stopHaptics();
    touch?.releaseAll();
    touchThrOn = false; touchBrkOn = false; touchBoostOn = false;
  };
  const onBlur = (): void => { if (!disposed) releaseAll(); };
  const onVisibility = (): void => {
    const d = tgt.document;
    if (!disposed && d && (d.hidden === true || d.visibilityState === 'hidden')) releaseAll();
  };
  const onPadConnected = (): void => { forceScan = true; };

  // ───────────────────────── gamepad ─────────────────────────

  const getPads = (): ArrayLike<PadLike | null> | null => {
    let src: PadSource | undefined = tgt.navigator;
    if (!src || typeof src.getGamepads !== 'function') {
      src = typeof navigator !== 'undefined' ? (navigator as unknown as PadSource) : undefined;
    }
    if (!src || typeof src.getGamepads !== 'function') return null;
    try { return src.getGamepads() ?? null; } catch { return null; }
  };
  const pickPad = (list: ArrayLike<PadLike | null>): PadLike | null => {
    let fallback: PadLike | null = null;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || p.connected === false) continue;
      if (p.mapping === 'standard') return p;
      if (fallback === null) fallback = p;
    }
    return fallback;
  };
  /** Haptics-only path: find a pad without needing poll() (rate limited while none is connected). */
  const ensurePad = (): PadLike | null => {
    if (activePad === null && (st.scanWait <= 0 || forceScan)) {
      forceScan = false;
      st.scanWait = SCAN_IDLE_S;
      const list = getPads();
      activePad = list ? pickPad(list) : null;
    }
    return activePad;
  };
  const clearPad = (): void => {
    padDown.fill(0); padStale.fill(0); padVal.fill(0); padAx.fill(0);
    padAnyRise = false; padNavNow = 0; stickMask = 0;
  };
  const readPad = (): void => {
    if (activePad === null) {
      st.scanWait -= st.dt;
      if (st.scanWait > 0 && !forceScan) { clearPad(); return; }
    }
    forceScan = false;
    st.scanWait = SCAN_IDLE_S;
    const list = getPads();
    const p = list ? pickPad(list) : null;
    activePad = p;
    if (p === null) { clearPad(); return; }
    const nb = Math.min(p.buttons.length, PAD_BTN);
    padAnyRise = false;
    for (let i = 0; i < PAD_BTN; i++) {
      const b = i < nb ? p.buttons[i] : undefined;
      const v = b ? (typeof b.value === 'number' && b.value === b.value ? b.value : b.pressed === true ? 1 : 0) : 0;
      padVal[i] = v;
      padDown[i] = b && (b.pressed === true || v > 0.5) ? 1 : 0;
      if (padDown[i] === 0) padStale[i] = 0;
      else if (padPrev[i] === 0) padAnyRise = true;
    }
    for (let i = 0; i < PAD_AXES; i++) {
      const a = p.axes[i] as number; // missing axes and NaN fail the range test and read as 0
      padAx[i] = a > -2 && a < 2 ? a : 0;
    }
    // Menu-direction mask (dpad + left stick with hysteresis) and button nav.
    const sx = padAx[0]!, sy = padAx[1]!;
    const horiz = Math.abs(sx) >= Math.abs(sy);
    let sm = 0;
    // Stick direction with hysteresis (on above 0.55 on the dominant axis, off below 0.40). Written inline: a
    // helper taking the double would box it on every call.
    if ((stickMask & NB_UP) !== 0 ? -sy > STICK_NAV_OFF : -sy > STICK_NAV_ON && !horiz) sm |= NB_UP;
    if ((stickMask & NB_DOWN) !== 0 ? sy > STICK_NAV_OFF : sy > STICK_NAV_ON && !horiz) sm |= NB_DOWN;
    if ((stickMask & NB_LEFT) !== 0 ? -sx > STICK_NAV_OFF : -sx > STICK_NAV_ON && horiz) sm |= NB_LEFT;
    if ((stickMask & NB_RIGHT) !== 0 ? sx > STICK_NAV_OFF : sx > STICK_NAV_ON && horiz) sm |= NB_RIGHT;
    stickMask = sm;
    let m = sm;
    if (padDown[12] === 1) m |= NB_UP;
    if (padDown[13] === 1) m |= NB_DOWN;
    if (padDown[14] === 1) m |= NB_LEFT;
    if (padDown[15] === 1) m |= NB_RIGHT;
    if (padDown[0] === 1) m |= bit(NV.confirm);
    if (padDown[1] === 1) m |= bit(NV.back);
    if (padDown[9] === 1) m |= bit(NV.start);
    if (padDown[4] === 1) m |= NB_TABL;
    if (padDown[5] === 1) m |= NB_TABR;
    if (padDown[2] === 1 || padDown[3] === 1) m |= bit(NV.morph);
    padNavNow = m;
  };
  const padTime = (): number => {
    const pt = activePad !== null ? activePad.timestamp : undefined;
    return typeof pt === 'number' && pt === pt ? pt : now();
  };
  const padHeld = (i: number): boolean => padDown[i] === 1 && padStale[i] === 0;
  const padRise = (i: number): boolean => padDown[i] === 1 && padPrev[i] === 0 && padStale[i] === 0;
  const PAD_UI_BUTTONS = [0, 1, 2, 3, 4, 5, 9, 12, 13, 14, 15];

  // ───────────────────────── poll ─────────────────────────

  const pollDrive = (airborne: boolean): void => {
    // Brake release then boost/jump press inside this poll interval: show the brake now, the press next frame.
    let hide = gateMask;
    if ((relMask & B_BRAKE) !== 0) {
      for (let i = 0; i < 2; i++) {
        const c = i === 0 ? CTL.Boost : CTL.Jump;
        const b = bit(c);
        if ((gateMask & b) === 0 && (shownMask & b) !== 0 && pressSeq[c]! > relSeq[CTL.Brake]!
          && pressT[c]! - relT[CTL.Brake]! <= COMBO_WINDOW_MS) {
          gateMask |= b;
          hide |= b;
        }
      }
    }
    latchMask |= hide & shownMask;
    shownMask &= ~hide;
    const lv = (heldMask & ~hide) | shownMask;

    // Throttle: a digital key ramps so the x^1.25 curve means something; a trigger is used directly. Pad terms and
    // curves are skipped while their input is exactly at rest or digital (+-1 passes through every curve
    // unchanged): it keeps this hot path free of doubles boxed by calls.
    const padOn = activePad !== null;
    const thrKey = (lv & B_THR) !== 0;
    if (thrKey && st.thrRamp < KEY_THROTTLE_INITIAL) st.thrRamp = KEY_THROTTLE_INITIAL; // instant first bite
    st.thrRamp = rampToward(st.thrRamp, thrKey ? 1 : 0, st.dt, KEY_THROTTLE_RISE_S, KEY_THROTTLE_FALL_S);
    let thr = st.thrRamp > 0 ? throttleCurve(st.thrRamp) : 0;
    let brk = (lv & B_BRAKE) !== 0 ? 1 : 0;
    if (padOn) {
      const rt = padVal[7]!, lt = padVal[6]!;
      if (rt > TRIGGER_DEADZONE) { const v = throttleCurve(rescaleDeadzone(rt, TRIGGER_DEADZONE)); if (v > thr) thr = v; }
      if (lt > BRAKE_DEADZONE) { const v = brakeCurve(lt); if (v > brk) brk = v; }
    }
    // Touch: the on-screen throttle / brake merge by magnitude like a trigger; its stamps are taken at poll time.
    const tc = touch;
    if (tc !== null) {
      tc.poll(st.dt);
      const tt = tc.throttle, tb = tc.brake;
      if (tt > 0) { const v = throttleCurve(tt); if (v > thr) thr = v; }
      if (tb > 0 && tb > brk) brk = tb;
      const on = tt > 0.5, bon = tb > 0.5;
      if (on !== touchThrOn) { touchThrOn = on; if (on) edges.throttlePressAt = now(); else edges.throttleReleaseAt = now(); }
      if (bon !== touchBrkOn) { touchBrkOn = bon; if (bon) edges.brakePressAt = now(); else edges.brakeReleaseAt = now(); }
    }
    boat.throttle = thr;
    boat.brake = brk;
    // Pad press/release stamps (sampled: frame granularity, or Gamepad.timestamp when the browser gives it).
    const rtDown = padOn && padVal[7]! > (padThrOn ? PAD_EDGE_OFF : PAD_EDGE_ON);
    if (rtDown !== padThrOn) {
      padThrOn = rtDown;
      if (rtDown) edges.throttlePressAt = padTime(); else edges.throttleReleaseAt = padTime();
    }
    const ltDown = padOn && padVal[6]! > (padBrkOn ? PAD_EDGE_OFF : PAD_EDGE_ON);
    if (ltDown !== padBrkOn) {
      padBrkOn = ltDown;
      if (ltDown) edges.brakePressAt = padTime(); else edges.brakeReleaseAt = padTime();
    }
    if (padRise(5) || padRise(1)) edges.boostPressAt = padTime();

    // Steering (also air roll-yaw): opposite keys cancel; keyboard, stick and dpad merge by magnitude.
    let steerT = ((lv & B_RIGHT) !== 0 ? 1 : 0) - ((lv & B_LEFT) !== 0 ? 1 : 0);
    if (padOn) {
      const ax = padAx[0]!;
      if (ax > STEER_DEADZONE || ax < -STEER_DEADZONE) steerT = mergeMaxMagnitude(steerT, steerCurve(ax));
      const dx = (padDown[15] === 1 ? 1 : 0) - (padDown[14] === 1 ? 1 : 0);
      if (dx !== 0) steerT = mergeMaxMagnitude(steerT, dx);
    }
    if (tc !== null) {
      const tx = tc.steer;
      if (tx !== 0) steerT = mergeMaxMagnitude(steerT, steerCurve(tx));
    }
    if (steerT !== 0 || boat.steer !== 0) boat.steer = smoothAxis(boat.steer, steerT, st.dt);

    // Pitch trim: only while airborne; W / ArrowUp / stick up = bow up (AIR_PITCH_UP_SIGN). A throttle or brake key
    // that was already down at take-off is not a pitch command: held throttle would land every jump bow-high.
    if (airborne && !pollAirborne) pitchHeldOver = heldMask & PITCH_MASK;
    pollAirborne = airborne;
    let pitchT = 0;
    if (airborne) {
      const kp = lv & ~pitchHeldOver;
      pitchT = ((kp & B_PUP) !== 0 ? 1 : 0) - ((kp & B_PDN) !== 0 ? 1 : 0);
      if (padOn) {
        const ay = -padAx[1]!;
        if (ay > STEER_DEADZONE || ay < -STEER_DEADZONE) pitchT = mergeMaxMagnitude(pitchT, pitchCurve(ay));
        const dy = (padDown[12] === 1 ? 1 : 0) - (padDown[13] === 1 ? 1 : 0);
        if (dy !== 0) pitchT = mergeMaxMagnitude(pitchT, dy);
      }
      if (tc !== null) {
        const ty = tc.pitch;
        if (ty !== 0) pitchT = mergeMaxMagnitude(pitchT, pitchCurve(ty));
      }
      pitchT *= AIR_PITCH_UP_SIGN;
    }
    if (pitchT !== 0 || boat.pitch !== 0) boat.pitch = smoothAxis(boat.pitch, pitchT, st.dt);

    const tBoost = tc !== null && tc.boost;
    if (tBoost !== touchBoostOn) { touchBoostOn = tBoost; if (tBoost) edges.boostPressAt = now(); }
    boat.boost = (lv & B_BOOST) !== 0 || padHeld(5) || padHeld(1) || tBoost;
    boat.jump = (lv & B_JUMP) !== 0 || padHeld(0) || (tc !== null && tc.jump);
    if ((shownMask & B_RESET) !== 0 || padRise(3) || padRise(8) || (tc !== null && tc.takeReset())) boat.reset = true; // sticky: the sim clears it
    actions.cameraToggle = (shownMask & B_CAM) !== 0 || padRise(4) || (tc !== null && tc.takeCamera());
    actions.pause = (shownMask & B_PAUSE) !== 0 || padRise(9) || (tc !== null && tc.takePause());
    actions.lookBack = (lv & B_LOOK) !== 0 || padHeld(11) || (tc !== null && tc.lookBack);
    zeroLook();
  };

  const pollUi = (): void => {
    zeroBoat();
    actions.cameraToggle = false; actions.pause = false; actions.lookBack = false;
    // Pad edges. Buttons that start a press here are consumed by the UI until released.
    const rise = padNavNow & ~padNavPrev;
    if (rise !== 0) pressNav(rise);
    for (let i = 0; i < PAD_UI_BUTTONS.length; i++) {
      const b = PAD_UI_BUTTONS[i]!;
      if (padDown[b] === 1 && padPrev[b] === 0) padStale[b] = 1;
    }
    // Auto-repeat for held arrows / tabs. A fresh press skips its first decrement (its press time is unknown).
    const held = (kbNavHeld | padNavNow) & NAV_REPEAT_MASK;
    navFresh &= held;
    if (held !== 0) {
      for (let k = 0; k < NAV_COUNT; k++) {
        const b = bit(k);
        if ((held & b) === 0) continue;
        if ((navFresh & b) !== 0) { navFresh &= ~b; continue; }
        navTimer[k] = navTimer[k]! - st.dt;
        if (navTimer[k]! <= 0) {
          queueNav(k);
          navTimer[k] = navTimer[k]! + NAV_REPEAT_INTERVAL_S;
          if (navTimer[k]! < 0) navTimer[k] = 0;
        }
      }
    }
    for (let i = 0; i < navQueueLen; i++) nav.push(NAV_NAMES[navQueue[i]!]!);
    navQueueLen = 0;
    // Photo orbit axes.
    let yaw = 0, pitch = 0, zoom = 0;
    if (ctx === 'photo' && lookOn) {
      let ky = 0, kp = 0, kz = 0;
      for (let s = 0; s < NK; s++) {
        if (down[s] === 0 || TABLES.lookAny[s] === 0) continue;
        ky += TABLES.look[0][s]!; kp += TABLES.look[1][s]!; kz += TABLES.look[2][s]!;
      }
      yaw = mergeMaxMagnitude(Math.max(-1, Math.min(1, ky)), rescaleDeadzone(padAx[2]!, LOOK_DEADZONE));
      pitch = mergeMaxMagnitude(Math.max(-1, Math.min(1, kp)), rescaleDeadzone(-padAx[3]!, LOOK_DEADZONE));
      zoom = mergeMaxMagnitude(Math.max(-1, Math.min(1, kz)), rescaleDeadzone(padVal[6]! - padVal[7]!, TRIGGER_DEADZONE));
    }
    look.yaw = smoothAxis(look.yaw, yaw, st.dt, LOOK_SMOOTH_TAU);
    look.pitch = smoothAxis(look.pitch, pitch, st.dt, LOOK_SMOOTH_TAU);
    look.zoom = smoothAxis(look.zoom, zoom, st.dt, LOOK_SMOOTH_TAU);
  };

  const poll = (dt: number, airborne: boolean): void => {
    if (disposed) return;
    st.dt = dt > 0 ? (dt > MAX_POLL_DT ? MAX_POLL_DT : dt) : 0;
    if (nav.length > 0) nav.length = 0; // a skipped endFrame must not replay edges
    readPad();
    if (!gateKeep) gateMask = 0; // a deferral only outlives its frame when that frame ran no sim step
    gateKeep = false;
    shownMask = latchMask;
    latchMask = 0;
    actions.anyPressed = anyPending || padAnyRise;
    anyPending = false;
    if (ctx === 'drive') pollDrive(airborne);
    else pollUi();
    for (let i = 0; i < PAD_BTN; i++) padPrev[i] = padDown[i]!;
    padNavPrev = padNavNow;
    relMask = 0;
  };

  const endFrame = (stepsRun: number = 1): void => {
    if (stepsRun <= 0) {
      latchMask |= shownMask & CARRY_MASK; // the sim has not seen this frame: show it again next frame
      gateKeep = true; // ...and keep any deferred boost/jump behind it
    }
    shownMask = 0;
    actions.cameraToggle = false; actions.pause = false; actions.anyPressed = false;
    if (nav.length > 0) nav.length = 0;
    if (ctx !== 'drive') boat.reset = false;
  };

  const setContext = (next: InputContext): void => {
    if (next === ctx) return;
    if (ctx === 'photo') lookOn = true; // whoever disabled the orbit axes was a photo-mode panel that is now gone
    if (ctx === 'drive') { touch?.releaseAll(); touchThrOn = false; touchBrkOn = false; touchBoostOn = false; }
    ctx = next;
    latchMask = 0; shownMask = 0; relMask = 0; gateMask = 0; gateKeep = false;
    navQueueLen = 0; navFresh = 0; keyNav.fill(0); kbNavHeld = 0; st.thrRamp = 0;
    zeroBoat();
    zeroLook();
    clearActions();
    if (next === 'drive') recomputeHeld(0, false); // keys already down count as held, without a press edge
  };

  // ───────────────────────── haptics (spec 8.3) ─────────────────────────

  const addPulse = (strong: number, weak: number, ms: number): void => {
    if (!rumbleEnabled || disposed) return;
    let slot = -1, best = Infinity;
    for (let i = 0; i < PULSE_SLOTS; i++) {
      if (pOn[i] === 0) { slot = i; break; }
      const remain = pDur[i]! - pAge[i]!;
      if (remain < best) { best = remain; slot = i; }
    }
    pStrong[slot] = saturate(strong); pWeak[slot] = saturate(weak);
    pDur[slot] = Math.max(0.02, ms / 1000); pAge[slot] = 0; pOn[slot] = 1;
    urgent = true;
  };
  /** Heavy burst scaled by magnitude: strong 1.0, weak 0.7, 180..320 ms. */
  const burst = (magnitude: number, floor: number): void => {
    const m = saturate(Math.max(magnitude, floor));
    if (m < 0.05) return;
    addPulse(m, 0.7 * m, 180 + 140 * m);
  };

  const waterWeak = (p: BoatState): number => {
    const base = p.spec.baseKt * KT;
    const sp = base > 0 ? saturate(p.speed / base) : 0;
    if (sp < 0.04) return 0;
    const chop = saturate(0.6 * p.wetness + 0.4 * p.immersion);
    return WATER_WEAK_MIN + (WATER_WEAK_MAX - WATER_WEAK_MIN) * sp * chop;
  };

  const issue = (strong: number, weak: number, millis: number): void => {
    const pad = activePad;
    if (pad === null) return;
    const ms = Math.round(millis);
    try {
      const act = pad.vibrationActuator;
      if (act && typeof act.playEffect === 'function') {
        // One shared params object: playEffect copies it synchronously. A new effect cancels the previous one in
        // Chrome, so every issue carries the full current mix.
        fx.duration = ms; fx.weakMagnitude = weak; fx.strongMagnitude = strong;
        swallow(act.playEffect('dual-rumble', fx));
      } else {
        const h = pad.hapticActuators?.[0];
        if (h && typeof h.pulse === 'function') swallow(h.pulse(Math.max(strong, weak), ms));
      }
    } catch { /* unsupported effect type or a pad that vanished mid-call */ }
  };

  function stopHaptics(): void {
    pOn.fill(0);
    st.lastStrong = 0; st.lastWeak = 0; lastSilent = true; urgent = false;
    const pad = activePad;
    if (pad === null) return;
    try {
      const act = pad.vibrationActuator;
      if (act && typeof act.reset === 'function') swallow(act.reset());
      else if (act && typeof act.playEffect === 'function') {
        fx.duration = HAPTIC_MIN_EFFECT_MS; fx.weakMagnitude = 0; fx.strongMagnitude = 0;
        swallow(act.playEffect('dual-rumble', fx));
      }
    } catch { /* ignore */ }
  }

  /** Mix pulses + thrum + water texture, then issue one effect if the output changed or the last one is aging. */
  const flushHaptics = (ps: BoatState | null): void => {
    if (!rumbleEnabled || disposed || ensurePad() === null) return;
    let s = 0, w = 0, ms = HAPTIC_EFFECT_MS;
    for (let i = 0; i < PULSE_SLOTS; i++) {
      if (pOn[i] === 0) continue;
      if (pStrong[i]! > s) s = pStrong[i]!;
      if (pWeak[i]! > w) w = pWeak[i]!;
      const remain = (pDur[i]! - pAge[i]!) * 1000;
      if (remain < ms) ms = remain;
    }
    if (ps !== null) {
      if (ps.overdrive) { s = Math.max(s, THRUM_STRONG); w = Math.max(w, THRUM_WEAK); }
      if (!ps.airborne && !ps.frozen && !ps.finished) w = Math.max(w, waterWeak(ps));
    }
    if (ms < HAPTIC_MIN_EFFECT_MS) ms = HAPTIC_MIN_EFFECT_MS;
    const gap = urgent ? HAPTIC_URGENT_GAP_S : HAPTIC_MIN_GAP_S;
    if (st.sinceIssue < gap) return;
    if (s < 0.005 && w < 0.005) {
      if (!lastSilent) { issue(0, 0, HAPTIC_MIN_EFFECT_MS); lastSilent = true; st.lastStrong = 0; st.lastWeak = 0; st.sinceIssue = 0; urgent = false; }
      return;
    }
    const changed = Math.abs(s - st.lastStrong) >= 0.04 || Math.abs(w - st.lastWeak) >= 0.03;
    if (!changed && lastSilent === false && st.sinceIssue < HAPTIC_REFRESH_S) return;
    issue(s, w, ms);
    st.lastStrong = s; st.lastWeak = w; lastSilent = false; st.sinceIssue = 0; urgent = false;
  };

  const updateHaptics = (dt: number, ps: BoatState | null): void => {
    if (disposed) return;
    st.dt = dt > 0 ? (dt > MAX_POLL_DT ? MAX_POLL_DT : dt) : 0;
    st.sinceIssue += st.dt;
    if (activePad === null) st.scanWait -= st.dt;
    for (let i = 0; i < PULSE_SLOTS; i++) {
      if (pOn[i] === 0) continue;
      pAge[i] = pAge[i]! + st.dt;
      if (pAge[i]! >= pDur[i]!) pOn[i] = 0;
    }
    if (ps !== null && ps.id !== 0) ps = null; // the player is always boat 0
    lastPlayer = ps;
    const air = ps !== null && ps.airborne;
    if (air !== wasAirborne) { wasAirborne = air; urgent = true; } // launch / touchdown: do not wait for the limiter
    flushHaptics(ps);
  };

  const rumble = (strong: number, weak: number, ms: number): void => {
    addPulse(strong, weak, Math.min(Math.max(ms, 20), 2000));
    flushHaptics(lastPlayer);
  };
  const setRumbleEnabled = (on: boolean): void => {
    rumbleEnabled = on;
    if (!on) stopHaptics();
  };

  // Only the player (boat id 0) is felt.
  const offs: Array<() => void> = [
    bus.on('overdrive:on', (e) => { if (e.boat === 0) { addPulse(0.85, 0.3, 140); flushHaptics(lastPlayer); } }),
    bus.on('land', (e) => {
      if (e.boat !== 0) return;
      if (e.value >= 2) burst(1, 1);
      else if (e.value >= 1) burst(0.8, 0.8);
      else addPulse(0.3, 0.35, 120);
      flushHaptics(lastPlayer);
    }),
    bus.on('slam', (e) => { if (e.boat === 0 && e.value > 0.08) { burst(e.value, 0); flushHaptics(lastPlayer); } }),
    bus.on('aegis', (e) => { if (e.boat === 0 || e.other === 0) { burst(e.value, 0.6); flushHaptics(lastPlayer); } }),
    bus.on('collide:wall', (e) => { if (e.boat === 0) { burst(e.value, 0); flushHaptics(lastPlayer); } }),
    bus.on('collide:boat', (e) => { if (e.boat === 0 || e.other === 0) { burst(e.value, 0); flushHaptics(lastPlayer); } }),
    bus.on('explode', (e) => { if (e.boat === 0) { burst(e.value / 12, 0.75); flushHaptics(lastPlayer); } }),
  ];

  // ───────────────────────── listeners ─────────────────────────

  const registered: Array<{ obj: ListenTarget; type: string; fn: Listener }> = [];
  const listen = (obj: ListenTarget | undefined, type: string, fn: Listener): void => {
    if (!obj || typeof obj.addEventListener !== 'function') return;
    obj.addEventListener(type, fn, true);
    registered.push({ obj, type, fn });
  };
  listen(tgt, 'keydown', onKeyDown);
  listen(tgt, 'keyup', onKeyUp);
  listen(tgt, 'blur', onBlur);
  listen(tgt, 'gamepadconnected', onPadConnected);
  listen(tgt.document as ListenTarget | undefined, 'visibilitychange', onVisibility);

  return {
    boat,
    actions,
    look,
    edges,
    get gamepadConnected(): boolean { return activePad !== null; },
    get context(): InputContext { return ctx; },
    get lookEnabled(): boolean { return lookOn; },
    setTouchSource(source: TouchSource | null): void {
      if (touch !== null && touch !== source) touch.releaseAll();
      touch = source;
      touchThrOn = false; touchBrkOn = false; touchBoostOn = false;
    },
    setLookEnabled(on: boolean): void {
      lookOn = on;
      if (!on) zeroLook();
    },
    poll,
    endFrame,
    setContext,
    rumble,
    updateHaptics,
    setRumbleEnabled,
    releaseAll,
    dispose(): void {
      if (disposed) return;
      stopHaptics();
      disposed = true;
      touch?.releaseAll();
      touch = null;
      for (const r of registered) r.obj.removeEventListener(r.type, r.fn, true);
      registered.length = 0;
      for (const off of offs) off();
      offs.length = 0;
      down.fill(0);
      zeroBoat();
    },
  };
}
