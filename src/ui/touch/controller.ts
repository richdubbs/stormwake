/**
 * TouchController: turns pointer positions into the driving input. Pure state machine, no DOM: the widgets feed it
 * pointer events (any object with a pointerId and clientX/clientY) and the InputManager reads it as a TouchSource.
 *
 *   steering   a finger in the steer zone sets `steer` from its x (linear -1..1, centre of the slider = 0) and `pitch`
 *              from how far it is above or below the slider (used only while airborne). The InputManager applies the
 *              keyboard's steering curve (dead zone .08, |x|^1.65) and its 45 ms smoothing on top.
 *   buttons    BOOST, JUMP (Surge Vault), BRAKE and (manual throttle only) THROTTLE are holds. Each is owned by one
 *              finger. A held finger that slides onto a neighbouring hold button moves the hold there (a thumb can roll
 *              from BOOST to JUMP without lifting); one that drifts far from its button lets go.
 *   taps       PAUSE fires when the finger lifts on the button; CAMERA taps cycle the camera, a hold of
 *              LOOK_BACK_HOLD_S looks back instead; RESET needs a RESET_HOLD_S hold (no accidental resets).
 *   throttle   automatic by default: full, except while BRAKE is held. With auto throttle off the THROTTLE button holds it.
 *   latches    a press shorter than one frame is still reported for one poll (like a key latch in the InputManager), and a
 *              BOOST/JUMP press that arrives in the same frame as a BRAKE release is shown one frame later, so the
 *              simulation sees the brake first (the Dive-and-Vault order the keyboard path keeps too).
 */
import type { TouchSource } from '../../core/InputManager';
import { clamp } from '../../core/math';
import {
  HIT_SLOP_RADII, HOLD_RELEASE_RADII, LOOK_BACK_HOLD_S, PITCH_DEADZONE, RESET_HOLD_S, STEER_REACH,
} from './config';
import { pointInRect, type Circle, type TouchLayout } from './layout';

export type ControlId = 'steer' | 'boost' | 'jump' | 'brake' | 'throttle' | 'pause' | 'camera' | 'reset';
export type HoldId = 'boost' | 'jump' | 'brake' | 'throttle';
export const HOLD_IDS: readonly HoldId[] = ['boost', 'jump', 'brake', 'throttle'];
const BUTTON_IDS: readonly ControlId[] = ['boost', 'jump', 'brake', 'throttle', 'pause', 'camera', 'reset'];

export interface PointerLike { pointerId: number; clientX: number; clientY: number }

interface Entry {
  control: ControlId | null;
  /** Seconds since this finger took its control (poll time). */
  age: number;
}

const isHold = (id: ControlId | null): id is HoldId => id === 'boost' || id === 'jump' || id === 'brake' || id === 'throttle';

export interface TouchControllerOptions {
  autoThrottle: boolean;
  /** Steering and pitch come from the tilt feed; the slider ignores fingers. */
  tilt: boolean;
}

export class TouchController implements TouchSource {
  private layout: TouchLayout | null = null;
  private auto: boolean;
  private tiltOn: boolean;
  private readonly pointers = new Map<number, Entry>();

  // slider
  private sliderPointer = -1;
  private sliderX = 0;
  private sliderY = 0;
  private tiltSteer = 0;
  private tiltPitch = 0;

  // holds: the pointer that owns each, plus the one-frame latches
  private readonly owner: Record<HoldId, number> = { boost: -1, jump: -1, brake: -1, throttle: -1 };
  private readonly latch: Record<HoldId, boolean> = { boost: false, jump: false, brake: false, throttle: false };
  private readonly fresh: Record<HoldId, boolean> = { boost: false, jump: false, brake: false, throttle: false };
  private readonly hide: Record<HoldId, boolean> = { boost: false, jump: false, brake: false, throttle: false };
  private readonly pressSeq: Record<HoldId, number> = { boost: 0, jump: 0, brake: 0, throttle: 0 };
  private brakeReleaseSeq = 0;
  private seq = 0;
  private lastPollSeq = 0;

  // taps and long presses
  private pauseOwner = -1;
  private cameraOwner = -1;
  private cameraHeld = 0; // seconds
  private lookBackOn = false;
  private resetOwner = -1;
  private resetHeld = 0;
  private resetFired = false;
  private pauseFlag = false;
  private cameraFlag = false;
  private resetFlag = false;

  /** Anything changed that a widget should repaint. */
  onChange: (() => void) | null = null;

  constructor(opts: TouchControllerOptions) {
    this.auto = opts.autoThrottle;
    this.tiltOn = opts.tilt;
  }

  // ───────────────────────── configuration ─────────────────────────

  setLayout(layout: TouchLayout): void { this.layout = layout; }
  get currentLayout(): TouchLayout | null { return this.layout; }

  setAutoThrottle(on: boolean): void {
    if (on === this.auto) return;
    this.auto = on;
    this.dropOwner('throttle');
    this.changed();
  }
  get autoThrottle(): boolean { return this.auto; }

  setTilt(on: boolean): void {
    if (on === this.tiltOn) return;
    this.tiltOn = on;
    if (this.sliderPointer >= 0) this.endSlider(this.sliderPointer);
    this.tiltSteer = 0;
    this.tiltPitch = 0;
    this.changed();
  }
  get tiltEnabled(): boolean { return this.tiltOn; }

  /** The tilt feed (-1..1 each). Ignored while tilt is off. */
  feedTilt(steer: number, pitch: number): void {
    if (!this.tiltOn) return;
    this.tiltSteer = clamp(steer, -1, 1);
    this.tiltPitch = clamp(pitch, -1, 1);
  }

  // ───────────────────────── TouchSource ─────────────────────────

  get steer(): number {
    if (this.tiltOn) return this.tiltSteer;
    const l = this.layout;
    if (this.sliderPointer < 0 || !l) return 0;
    const half = (l.steerPill.w / 2) * STEER_REACH;
    return clamp((this.sliderX - (l.steerPill.x + l.steerPill.w / 2)) / half, -1, 1);
  }

  get pitch(): number {
    if (this.tiltOn) return this.tiltPitch;
    const l = this.layout;
    if (this.sliderPointer < 0 || !l) return 0;
    const v = clamp(((l.steerPill.y + l.steerPill.h / 2) - this.sliderY) / l.pitchRange, -1, 1);
    const a = Math.abs(v);
    if (a <= PITCH_DEADZONE) return 0;
    const r = (a - PITCH_DEADZONE) / (1 - PITCH_DEADZONE);
    return v < 0 ? -r : r;
  }

  private shown(id: HoldId): boolean {
    return (this.owner[id] >= 0 || this.latch[id]) && !this.hide[id];
  }

  get brake(): number { return this.shown('brake') ? 1 : 0; }
  get throttle(): number {
    if (this.auto) return this.shown('brake') ? 0 : 1;
    return this.shown('throttle') ? 1 : 0;
  }
  get boost(): boolean { return this.shown('boost'); }
  get jump(): boolean { return this.shown('jump'); }
  get lookBack(): boolean { return this.lookBackOn; }

  takePause(): boolean { const v = this.pauseFlag; this.pauseFlag = false; return v; }
  takeCamera(): boolean { const v = this.cameraFlag; this.cameraFlag = false; return v; }
  takeReset(): boolean { const v = this.resetFlag; this.resetFlag = false; return v; }

  poll(dt: number): void {
    const step = dt > 0 ? dt : 0;
    // latches: shown for exactly one poll
    const brakeReleasedNow = this.brakeReleaseSeq > this.lastPollSeq;
    for (const id of HOLD_IDS) {
      if (this.hide[id]) this.hide[id] = false; // the deferred press is shown now
      if (!this.fresh[id]) this.latch[id] = false;
      this.fresh[id] = false;
    }
    if (brakeReleasedNow) {
      for (const id of ['boost', 'jump'] as const) {
        if (this.pressSeq[id] > this.brakeReleaseSeq && (this.owner[id] >= 0 || this.latch[id])) {
          this.hide[id] = true; // pressed after the brake let go, in the same frame: one frame later
          this.latch[id] = true;
          this.fresh[id] = true;
        }
      }
    }
    this.lastPollSeq = this.seq;
    // long presses
    if (this.cameraOwner >= 0) {
      this.cameraHeld += step;
      if (!this.lookBackOn && this.cameraHeld >= LOOK_BACK_HOLD_S) { this.lookBackOn = true; this.changed(); }
    }
    if (this.resetOwner >= 0 && !this.resetFired) {
      this.resetHeld += step;
      if (this.resetHeld >= RESET_HOLD_S) { this.resetFired = true; this.resetFlag = true; this.changed(); }
    }
  }

  releaseAll(): void {
    this.pointers.clear();
    this.sliderPointer = -1;
    for (const id of HOLD_IDS) {
      this.owner[id] = -1; this.latch[id] = false; this.fresh[id] = false; this.hide[id] = false;
    }
    this.pauseOwner = -1;
    this.cameraOwner = -1; this.cameraHeld = 0; this.lookBackOn = false;
    this.resetOwner = -1; this.resetHeld = 0; this.resetFired = false;
    this.pauseFlag = false; this.cameraFlag = false; this.resetFlag = false;
    this.tiltSteer = 0; this.tiltPitch = 0;
    this.changed();
  }

  // ───────────────────────── widget state (for painting) ─────────────────────────

  isDown(id: ControlId): boolean {
    switch (id) {
      case 'steer': return this.sliderPointer >= 0;
      case 'boost': case 'jump': case 'brake': case 'throttle': return this.owner[id] >= 0;
      case 'pause': return this.pauseOwner >= 0;
      case 'camera': return this.cameraOwner >= 0;
      case 'reset': return this.resetOwner >= 0;
    }
  }
  /** 0..1 progress of the RESET hold. */
  get resetProgress(): number { return this.resetOwner >= 0 ? Math.min(1, this.resetHeld / RESET_HOLD_S) : 0; }
  get activePointers(): number { return this.pointers.size; }

  // ───────────────────────── pointer events ─────────────────────────

  /** Which button circle (if any) is under (x, y); the nearest centre wins. */
  buttonAt(x: number, y: number): ControlId | null {
    const l = this.layout;
    if (!l) return null;
    let best: ControlId | null = null;
    let bestD = Infinity;
    for (const id of BUTTON_IDS) {
      const c = this.circleOf(id);
      if (!c) continue;
      const d = Math.hypot(x - c.cx, y - c.cy);
      if (d <= c.r * HIT_SLOP_RADII && d < bestD) { bestD = d; best = id; }
    }
    return best;
  }

  private circleOf(id: ControlId): Circle | null {
    const l = this.layout;
    if (!l) return null;
    switch (id) {
      case 'boost': return l.boost;
      case 'jump': return l.jump;
      case 'brake': return l.brake;
      case 'throttle': return this.auto ? null : l.throttle;
      case 'pause': return l.pause;
      case 'camera': return l.camera;
      case 'reset': return l.reset;
      default: return null;
    }
  }

  /** A finger went down. Returns the control that took it, or null when it landed on nothing of ours. */
  pointerDown(p: PointerLike): ControlId | null {
    const l = this.layout;
    if (!l) return null;
    const old = this.pointers.get(p.pointerId);
    if (old) this.release(p.pointerId, old, false);
    const hit = this.buttonAt(p.clientX, p.clientY);
    if (hit) {
      const e: Entry = { control: null, age: 0 };
      this.pointers.set(p.pointerId, e);
      this.take(p.pointerId, e, hit);
      this.changed();
      return hit;
    }
    if (!this.tiltOn && pointInRect(p.clientX, p.clientY, l.steerHit)) {
      const e: Entry = { control: 'steer', age: 0 };
      this.pointers.set(p.pointerId, e);
      if (this.sliderPointer >= 0 && this.sliderPointer !== p.pointerId) this.pointers.delete(this.sliderPointer);
      this.sliderPointer = p.pointerId;
      this.sliderX = p.clientX;
      this.sliderY = p.clientY;
      this.changed();
      return 'steer';
    }
    return null;
  }

  pointerMove(p: PointerLike): void {
    const e = this.pointers.get(p.pointerId);
    if (!e) return;
    if (e.control === 'steer') {
      this.sliderX = p.clientX;
      this.sliderY = p.clientY;
      this.changed();
      return;
    }
    const hit = this.buttonAt(p.clientX, p.clientY);
    if (e.control === null || isHold(e.control)) {
      // a hold finger rolls onto another hold button; far from where it was, it lets go
      if (hit !== null && hit !== e.control && isHold(hit)) {
        this.drop(p.pointerId, e);
        this.take(p.pointerId, e, hit);
        this.changed();
      } else if (isHold(e.control)) {
        const c = this.circleOf(e.control);
        if (c && Math.hypot(p.clientX - c.cx, p.clientY - c.cy) > c.r * HOLD_RELEASE_RADII) {
          this.drop(p.pointerId, e);
          e.control = null;
          this.changed();
        }
      }
      return;
    }
    // a tap-style button: leaving it cancels
    const c = this.circleOf(e.control);
    if (c && Math.hypot(p.clientX - c.cx, p.clientY - c.cy) > c.r * HOLD_RELEASE_RADII) {
      this.drop(p.pointerId, e);
      e.control = null;
      this.changed();
    }
  }

  pointerUp(p: PointerLike): void {
    const e = this.pointers.get(p.pointerId);
    if (!e) return;
    // taps fire on the lift, when the finger is still on the button
    const c = e.control && !isHold(e.control) && e.control !== 'steer' ? this.circleOf(e.control) : null;
    const on = c !== null && Math.hypot(p.clientX - c.cx, p.clientY - c.cy) <= c.r * HIT_SLOP_RADII;
    this.release(p.pointerId, e, on);
  }

  pointerCancel(p: PointerLike): void {
    const e = this.pointers.get(p.pointerId);
    if (e) this.release(p.pointerId, e, false);
  }

  // ───────────────────────── internals ─────────────────────────

  private take(id: number, e: Entry, control: ControlId): void {
    e.control = control;
    e.age = 0;
    if (isHold(control)) {
      const prev = this.owner[control];
      if (prev >= 0 && prev !== id) this.pointers.delete(prev); // a lost finger must not block the button forever
      this.owner[control] = id;
      this.latch[control] = true;
      this.fresh[control] = true;
      this.pressSeq[control] = ++this.seq;
    } else if (control === 'pause') {
      this.pauseOwner = id;
    } else if (control === 'camera') {
      this.cameraOwner = id; this.cameraHeld = 0; this.lookBackOn = false;
    } else if (control === 'reset') {
      this.resetOwner = id; this.resetHeld = 0; this.resetFired = false;
    }
  }

  /** Let go of what this finger holds, keeping the finger itself. */
  private drop(id: number, e: Entry): void {
    const c = e.control;
    if (c === null || c === 'steer') return;
    if (isHold(c)) {
      if (this.owner[c] === id) {
        this.owner[c] = -1;
        if (c === 'brake') this.brakeReleaseSeq = ++this.seq;
      }
    } else if (c === 'pause') {
      if (this.pauseOwner === id) this.pauseOwner = -1;
    } else if (c === 'camera') {
      if (this.cameraOwner === id) { this.cameraOwner = -1; this.lookBackOn = false; this.cameraHeld = 0; }
    } else if (c === 'reset') {
      if (this.resetOwner === id) { this.resetOwner = -1; this.resetHeld = 0; this.resetFired = false; }
    }
  }

  private release(id: number, e: Entry, tapped: boolean): void {
    const c = e.control;
    if (c === 'steer') {
      this.endSlider(id);
    } else if (c === 'pause') {
      if (tapped && this.pauseOwner === id) this.pauseFlag = true;
      this.drop(id, e);
    } else if (c === 'camera') {
      if (tapped && this.cameraOwner === id && !this.lookBackOn && this.cameraHeld < LOOK_BACK_HOLD_S) this.cameraFlag = true;
      this.drop(id, e);
    } else if (c !== null) {
      this.drop(id, e);
    }
    this.pointers.delete(id);
    this.changed();
  }

  private endSlider(id: number): void {
    if (this.sliderPointer === id) this.sliderPointer = -1;
    this.pointers.delete(id);
  }

  private dropOwner(id: HoldId): void {
    const o = this.owner[id];
    if (o < 0) return;
    this.owner[id] = -1;
    this.latch[id] = false;
    const e = this.pointers.get(o);
    if (e) e.control = null;
  }

  private changed(): void { this.onChange?.(); }
}
