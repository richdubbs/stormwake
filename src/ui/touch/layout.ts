/**
 * Layout maths of the phone UI. Pure: numbers in, numbers out, so it is tested without a browser.
 *
 *   stageProfile   how the 2D UI stage is scaled and placed (standard 1280x720 fit, or the compact phone references)
 *   touchLayout    where the on-screen driving controls sit, in real CSS px inside the safe area
 *
 * The stage is scaled with transform: scale(k), so a reference px is k CSS px. The touch controls are NOT part of the
 * stage: they are placed in CSS px so that a tap target is never smaller than MIN_TARGET_PX whatever the screen is.
 */
import { MIN_TARGET_PX } from './config';

export interface Insets { top: number; right: number; bottom: number; left: number }
export const ZERO_INSETS: Insets = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
export interface Rect { x: number; y: number; w: number; h: number }
export interface Circle { cx: number; cy: number; r: number }

// ───────────────────────────── the 2D UI stage ─────────────────────────────

export type LayoutKind = 'standard' | 'compact-landscape' | 'compact-portrait';
export type Orientation = 'landscape' | 'portrait';

/** A viewport whose short side is below this (CSS px) gets the compact phone layout: every phone, in either orientation. */
export const COMPACT_SHORT_SIDE = 560;
export const REF_STANDARD = Object.freeze({ w: 1280, h: 720 });
/** The compact references: the stage is never smaller than this many reference px. */
export const REF_COMPACT_LANDSCAPE = Object.freeze({ w: 960, h: 540 });
export const REF_COMPACT_PORTRAIT = Object.freeze({ w: 540, h: 900 });

export interface StageProfile {
  kind: LayoutKind;
  orientation: Orientation;
  /** Scale of the stage: CSS px per reference px. */
  k: number;
  /** Stage size in reference px. */
  stageW: number;
  stageH: number;
  /** The stage's box in CSS px: the viewport minus the safe-area insets. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export function orientationOf(vw: number, vh: number): Orientation {
  return vw >= vh ? 'landscape' : 'portrait';
}

export function layoutKindOf(vw: number, vh: number): LayoutKind {
  if (Math.min(vw, vh) >= COMPACT_SHORT_SIDE) return 'standard';
  return orientationOf(vw, vh) === 'landscape' ? 'compact-landscape' : 'compact-portrait';
}

export function stageProfile(vw: number, vh: number, insets: Insets = ZERO_INSETS): StageProfile {
  const left = Math.max(0, insets.left);
  const top = Math.max(0, insets.top);
  const width = Math.max(1, vw - left - Math.max(0, insets.right));
  const height = Math.max(1, vh - top - Math.max(0, insets.bottom));
  const kind = layoutKindOf(vw, vh);
  const ref = kind === 'standard' ? REF_STANDARD : kind === 'compact-landscape' ? REF_COMPACT_LANDSCAPE : REF_COMPACT_PORTRAIT;
  // the standard stage keeps the lower bound it always had; the compact ones can go lower
  const k = Math.max(kind === 'standard' ? 0.4 : 0.25, Math.min(width / ref.w, height / ref.h));
  return {
    kind, orientation: orientationOf(vw, vh), k, stageW: width / k, stageH: height / k, left, top, width, height,
  };
}

/** A height loss below this many CSS px is a window or browser-bar change, not an on-screen keyboard. */
export const KEYBOARD_MIN_SHRINK = 100;

/**
 * True when a resize looks like the on-screen keyboard opening: a text field has focus, the width is the same and the
 * height fell by a keyboard's worth. The stage then keeps its last fit instead of rescaling to the sliver left over
 * (the browser pans the field into view by itself). A taller or wider box, or a changed width (a turn), always lays out.
 */
export function holdForKeyboard(prev: { w: number; h: number } | null, next: { w: number; h: number }, textFocused: boolean): boolean {
  if (!textFocused || prev === null) return false;
  return Math.abs(next.w - prev.w) <= 1 && prev.h - next.h >= KEYBOARD_MIN_SHRINK;
}

// ───────────────────────────── the driving controls ─────────────────────────────

export interface TouchLayout {
  portrait: boolean;
  /** Unit: 1 CSS px at the default size on a 390 px short side. */
  unit: number;
  area: Rect;
  /** The visible steering slider. */
  steerPill: Rect;
  /** The area that takes a steering finger (the pill plus room above it for the airborne pitch drag). */
  steerHit: Rect;
  /** Vertical drag distance for full pitch, CSS px. */
  pitchRange: number;
  boost: Circle;
  jump: Circle;
  brake: Circle;
  /** Only with the manual throttle. */
  throttle: Circle | null;
  pause: Circle;
  camera: Circle;
  reset: Circle;
}

export interface LayoutOpts {
  /** 0.7 .. 1.5, the player's size setting. */
  size: number;
  /** Show a THROTTLE button (auto throttle off). */
  manualThrottle: boolean;
  /** Left-handed: steering on the right, the buttons on the left. */
  mirror: boolean;
}

const MARGIN = 14;
const GAP = 9;

/** Radius that never makes the diameter smaller than the minimum tap target. */
const rad = (r: number, unit: number): number => Math.max(MIN_TARGET_PX / 2, r * unit);

export function touchLayout(vw: number, vh: number, insets: Insets, opts: LayoutOpts): TouchLayout {
  const base = Math.max(0.5, opts.size);
  // A bigger size setting must never make the widgets collide or leave the screen: step it down until they fit.
  let size = base;
  let layout = buildLayout(vw, vh, insets, opts, size);
  for (let i = 0; i < 14 && !layoutFits(layout); i++) {
    size *= 0.92;
    layout = buildLayout(vw, vh, insets, opts, size);
  }
  return layout;
}

function buildLayout(vw: number, vh: number, insets: Insets, opts: LayoutOpts, size: number): TouchLayout {
  const area: Rect = {
    x: Math.max(0, insets.left), y: Math.max(0, insets.top),
    w: Math.max(1, vw - Math.max(0, insets.left) - Math.max(0, insets.right)),
    h: Math.max(1, vh - Math.max(0, insets.top) - Math.max(0, insets.bottom)),
  };
  const portrait = vw < vh;
  const short = Math.min(vw, vh);
  const unit = size * Math.min(1.6, Math.max(0.85, short / 390));
  const m = MARGIN;
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  const mirror = opts.mirror;
  /** x of something anchored `d` px from the left edge of the (possibly mirrored) left cluster. */
  const fromLeft = (d: number, w = 0): number => (mirror ? right - d - w : area.x + d);
  const fromRight = (d: number): number => (mirror ? area.x + d : right - d);

  const rBoost = rad(46, unit), rJump = rad(38, unit), rBrake = rad(38, unit), rThr = rad(50, unit), rSmall = rad(24, unit);
  const gap = GAP * unit;

  // steering slider
  const pillH = Math.max(MIN_TARGET_PX, 76 * unit);
  const pillW = portrait ? Math.min(area.w - 2 * m, 250 * unit) : Math.min(250 * unit, area.w * 0.33);
  const pill: Rect = { x: fromLeft(m, pillW), y: bottom - m - pillH, w: pillW, h: pillH };

  // buttons
  let boost: Circle, jump: Circle, brake: Circle, throttle: Circle | null = null;
  const cornerX = fromRight(m);
  const dir = mirror ? 1 : -1; // direction away from the right (or mirrored left) edge, along x
  const clusterBottom = portrait ? pill.y - gap - 6 * unit : bottom - m;
  if (!opts.manualThrottle) {
    boost = { cx: cornerX + dir * rBoost, cy: clusterBottom - rBoost, r: rBoost };
    jump = { cx: boost.cx, cy: boost.cy - rBoost - gap - rJump, r: rJump };
    brake = { cx: boost.cx + dir * (rBoost + gap + rBrake), cy: boost.cy, r: rBrake };
  } else {
    throttle = { cx: cornerX + dir * rThr, cy: clusterBottom - rThr, r: rThr };
    boost = { cx: throttle.cx, cy: throttle.cy - rThr - gap - rBoost, r: rBoost };
    jump = { cx: boost.cx + dir * (rBoost + gap + rJump), cy: boost.cy, r: rJump };
    brake = { cx: throttle.cx + dir * (rThr + gap + rBrake), cy: throttle.cy, r: rBrake };
  }

  // small buttons: a row above the steering slider
  const smallY = pill.y - gap - rSmall;
  const smallStep = 2 * rSmall + gap;
  const sx = (i: number): number => (mirror ? right - m - rSmall - i * smallStep : area.x + m + rSmall + i * smallStep);
  const pause: Circle = { cx: sx(0), cy: smallY, r: rSmall };
  const camera: Circle = { cx: sx(1), cy: smallY, r: rSmall };
  const reset: Circle = { cx: sx(2), cy: smallY, r: rSmall };

  // the steering finger zone: the pill and the room above it, kept out of the middle of the screen
  const pitchRange = 96 * unit;
  const hitW = Math.min(area.w, Math.max(pillW + 2 * m, Math.min(area.w * 0.46, pillW + 70 * unit)));
  const hitTop = Math.max(area.y + area.h * 0.38, pill.y + pill.h / 2 - pitchRange - 10 * unit);
  const hit: Rect = {
    x: mirror ? right - hitW : area.x, y: hitTop, w: hitW, h: bottom - hitTop,
  };
  return { portrait, unit, area, steerPill: pill, steerHit: hit, pitchRange, boost, jump, brake, throttle, pause, camera, reset };
}

/** The middle of a landscape screen, where the boat and the track ahead are: no control may reach into it. */
export function centreBand(area: Rect): Rect {
  return { x: area.x + area.w * 0.36, y: area.y + area.h * 0.15, w: area.w * 0.28, h: area.h * 0.7 };
}

/** Every control inside the safe area, clear of the middle (landscape), no two buttons touching, none on the slider. */
export function layoutFits(l: TouchLayout): boolean {
  const circles: Circle[] = [l.boost, l.jump, l.brake, l.pause, l.camera, l.reset];
  if (l.throttle) circles.push(l.throttle);
  for (const c of circles) if (!rectInside(circleRect(c), l.area)) return false;
  if (!rectInside(l.steerPill, l.area)) return false;
  if (!l.portrait) {
    const band = centreBand(l.area);
    if (rectsOverlap(l.steerPill, band)) return false;
    for (const c of circles) if (rectsOverlap(circleRect(c), band)) return false;
  }
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) if (circlesOverlap(circles[i]!, circles[j]!)) return false;
    if (circleHitsRect(circles[i]!, l.steerPill)) return false;
  }
  return true;
}

// ───────────────────────────── geometry helpers (used by the tests and the controller) ─────────────────────────────

export const circleRect = (c: Circle): Rect => ({ x: c.cx - c.r, y: c.cy - c.r, w: 2 * c.r, h: 2 * c.r });

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function circlesOverlap(a: Circle, b: Circle): boolean {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) < a.r + b.r - 0.01;
}

export function circleHitsRect(c: Circle, r: Rect): boolean {
  const nx = Math.max(r.x, Math.min(c.cx, r.x + r.w));
  const ny = Math.max(r.y, Math.min(c.cy, r.y + r.h));
  return Math.hypot(c.cx - nx, c.cy - ny) < c.r - 0.01;
}

export const pointInRect = (x: number, y: number, r: Rect): boolean => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

export function rectInside(inner: Rect, outer: Rect): boolean {
  return inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01
    && inner.x + inner.w <= outer.x + outer.w + 0.01 && inner.y + inner.h <= outer.y + outer.h + 0.01;
}
