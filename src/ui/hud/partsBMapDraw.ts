/**
 * Canvas 2D drawing for the minimap: the static course layer (drawn once per race / resize), the player
 * chevron sprite and the small marker shapes. No per-frame code lives here except the tiny `drawDot`s the
 * dynamic layer calls when it actually redraws.
 *
 * Hidden routes (BranchDef.secret) are NOT on the plate until the profile has found them: the static layer takes the
 * found ones as `found` (FoundSecrets) and draws those dashed; everything else about a hidden route, its hazards
 * included, is left out. `secretHidden` is the one test for the caller's own marks (ring beads) to ask too.
 */
import { createTrackSample } from '../../core/types';
import type { EventMode, TrackLayout } from '../../core/types';
import type { TrackSpline } from '../../tracks/TrackSpline';
import {
  fitBounds, growBounds, hazardShown, newBounds, plateX, plateY, sampleStride, type Bounds, type PlateFit,
} from './partsBLogic';

export const MAP_CYAN = '#19e3ff';
export const MAP_AMBER = '#ffb21a';
export const MAP_CRIMSON = '#ff2a4b';
/** A hidden route the profile has found: pale lilac, dashed (long dash, dot) so it reads apart from the amber shortcuts. */
export const MAP_SECRET = '#c9a7ff';
const MAP_SECRET_CORE = '#f6edff';

const scratch = createTrackSample();

/**
 * The hidden routes this profile has found, for the minimap: branch indices (layout.branches order) and/or secret ids
 * (SecretDef.id, the stable id the save keeps). Either form names a route; a route is found when either one is listed.
 */
export type FoundSecrets = ReadonlySet<number | string> | readonly (number | string)[];

function listed(found: FoundSecrets, key: number | string): boolean {
  return 'has' in found ? found.has(key) : found.includes(key);
}

/** Is branch `b` a hidden route (it carries a SecretDef)? The main loop never is. */
export function isSecretBranch(layout: TrackLayout, b: number): boolean {
  return b > 0 && layout.branches[b]?.secret !== undefined;
}

/**
 * True when branch `b` is a hidden route that has NOT been found: nothing of it may be drawn (neither its line nor the
 * hazards and rings that stand on it, which would give it away). False for every ordinary branch and for a found secret.
 */
export function secretHidden(layout: TrackLayout, b: number, found?: FoundSecrets | null): boolean {
  if (!isSecretBranch(layout, b)) return false;
  if (!found) return true;
  return !(listed(found, b) || listed(found, layout.branches[b]!.secret!.id));
}

/**
 * Bounds of every branch (so shortcuts that leave the main loop still fit). Hidden routes count too, found or not: the
 * fit is made once per race and the dynamic layer is placed with it, so it must not move when a secret turns up.
 */
export function courseBounds(spline: TrackSpline): Bounds {
  const b = newBounds();
  for (let i = 0; i < spline.branchCount; i++) {
    const nodes = spline.samples(i);
    for (let k = 0; k < nodes.length; k++) growBounds(b, nodes[k]!.x, nodes[k]!.z);
  }
  return b;
}

function tracePath(spline: TrackSpline, branch: number, fit: PlateFit, minPx: number): Path2D {
  const nodes = spline.samples(branch);
  const info = spline.branchInfo(branch);
  const stride = sampleStride(nodes.length, info.length, fit.scale, minPx);
  const path = new Path2D();
  for (let i = 0; i < nodes.length; i += stride) {
    const n = nodes[i]!;
    if (i === 0) path.moveTo(plateX(fit, n.x), plateY(fit, n.z));
    else path.lineTo(plateX(fit, n.x), plateY(fit, n.z));
  }
  const last = nodes[nodes.length - 1]!;
  if (info.closed) path.closePath();
  else path.lineTo(plateX(fit, last.x), plateY(fit, last.z));
  return path;
}

/** Plate-space position (lateral offset applied) of a point on a branch. Writes into `out` [x, y]. */
export function plateOf(spline: TrackSpline, fit: PlateFit, branch: number, s: number, u: number, out: Float32Array, o: number): void {
  const q = spline.sampleAt(branch, s, u, scratch);
  out[o] = plateX(fit, q.cx + q.rx * u);
  out[o + 1] = plateY(fit, q.cz + q.rz * u);
}

export interface StaticMapInput {
  spline: TrackSpline;
  layout: TrackLayout;
  mode: EventMode;
  fit: PlateFit;
  width: number;
  height: number;
  /** 1 at index i = hazard i (layout.hazards order) already detonated: not drawn. */
  dead: Uint8Array | null;
  /** Hazard diamond colour and its glow; default crimson. */
  hazard?: { fill: string; glow: string };
  /**
   * The hidden routes found so far (see FoundSecrets). Absent or empty: every hidden route stays off the plate. A found
   * one is drawn dashed in MAP_SECRET. Redraw the static layer when it grows.
   */
  found?: FoundSecrets | null;
}

/** Draw the whole static layer. `g` is a context of a canvas sized width*ps x height*ps. */
export function drawStaticMap(g: CanvasRenderingContext2D, ps: number, a: StaticMapInput): void {
  const { spline, layout, mode, fit, width: W, height: H, dead } = a;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, Math.ceil(W * ps), Math.ceil(H * ps));
  g.setTransform(ps, 0, 0, ps, 0, 0);
  g.lineJoin = 'round';
  g.lineCap = 'round';

  drawGrid(g, W, H);

  const glow = (blur: number, color: string): void => { g.shadowColor = color; g.shadowBlur = blur * ps; };
  const noGlow = (): void => { g.shadowColor = 'transparent'; g.shadowBlur = 0; };
  const dash = (...v: number[]): void => { g.setLineDash(v); };

  // A hidden route that has not been found is not on the plate at all: no path is even traced for it.
  const paths: Array<Path2D | null> = [];
  for (let b = 0; b < spline.branchCount; b++) {
    paths.push(secretHidden(layout, b, a.found) ? null : tracePath(spline, b, fit, 1.4));
  }

  // alt routes: thinner solid lines, drawn first so the main ribbon sits on top where they merge
  for (let b = 1; b < spline.branchCount; b++) {
    if (spline.branchInfo(b).kind !== 'alt' || isSecretBranch(layout, b)) continue;
    const p = paths[b]!;
    g.strokeStyle = 'rgba(3,10,18,.85)'; g.lineWidth = 4.4; g.stroke(p);
    g.strokeStyle = 'rgba(140,215,240,.85)'; g.lineWidth = 2; g.stroke(p);
  }

  // shortcuts: amber dashed with a dark casing so they read against the cyan ribbon and bright water
  for (let b = 1; b < spline.branchCount; b++) {
    if (spline.branchInfo(b).kind !== 'shortcut' || isSecretBranch(layout, b)) continue;
    const p = paths[b]!;
    glow(9, 'rgba(255,178,26,.95)');
    g.strokeStyle = 'rgba(255,178,26,.28)'; g.lineWidth = 6; g.stroke(p);
    noGlow();
    g.strokeStyle = 'rgba(3,10,18,.78)'; g.lineWidth = 4.6; g.stroke(p);
    dash(5.5, 4);
    g.lineCap = 'butt';
    g.strokeStyle = MAP_AMBER; g.lineWidth = 2.6; g.stroke(p);
    g.strokeStyle = '#fff1c4'; g.lineWidth = 1; g.stroke(p);
    dash();
    g.lineCap = 'round';
  }

  // hidden routes the profile has found: dashed (long dash, dot) lilac with a dark casing, whatever their kind
  for (let b = 1; b < spline.branchCount; b++) {
    const p = paths[b];
    if (!p || !isSecretBranch(layout, b)) continue;
    glow(8, 'rgba(201,167,255,.9)');
    g.strokeStyle = 'rgba(201,167,255,.24)'; g.lineWidth = 5.4; g.stroke(p);
    noGlow();
    g.strokeStyle = 'rgba(3,10,18,.78)'; g.lineWidth = 4.2; g.stroke(p);
    dash(6.5, 3, 1.4, 3);
    g.lineCap = 'butt';
    g.strokeStyle = MAP_SECRET; g.lineWidth = 2.4; g.stroke(p);
    g.strokeStyle = MAP_SECRET_CORE; g.lineWidth = 0.9; g.stroke(p);
    dash();
    g.lineCap = 'round';
  }

  // main circuit: bloom, dark casing, body, hot core
  const main = paths[0]!;
  glow(14, 'rgba(25,227,255,.95)');
  g.strokeStyle = 'rgba(25,227,255,.30)'; g.lineWidth = 8; g.stroke(main);
  noGlow();
  g.strokeStyle = 'rgba(3,10,18,.92)'; g.lineWidth = 6.6; g.stroke(main);
  g.strokeStyle = MAP_CYAN; g.lineWidth = 4; g.stroke(main);
  g.strokeStyle = '#e4fdff'; g.lineWidth = 1.3; g.stroke(main);

  // checkpoint ticks (only the arcade mode runs the checkpoint clock)
  if (mode === 'arcade') {
    for (const cp of layout.checkpoints) drawTick(g, spline, fit, cp.s, 10, 1.9, '#eaf6ff', 'rgba(3,10,18,.85)');
  }

  drawStartLine(g, spline, fit);

  // static hazards: always-on ones in every mode, everything in the Gauntlet
  for (let i = 0; i < layout.hazards.length; i++) {
    const h = layout.hazards[i]!;
    if (!hazardShown(h.always, mode, dead, i)) continue;
    if (secretHidden(layout, h.branch, a.found)) continue; // a diamond out in the blue would give the route away
    const q = spline.sampleAt(h.branch, h.s, h.u, scratch);
    drawDiamond(g, plateX(fit, q.cx + q.rx * h.u), plateY(fit, q.cz + q.rz * h.u), 3.6, a.hazard);
  }
}

function drawGrid(g: CanvasRenderingContext2D, W: number, H: number): void {
  g.save();
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(130,225,255,.07)';
  g.beginPath();
  for (let x = 0.5; x <= W; x += 24) { g.moveTo(x, 0); g.lineTo(x, H); }
  for (let y = 0.5; y <= H; y += 24) { g.moveTo(0, y); g.lineTo(W, y); }
  g.stroke();
  g.restore();
}

function drawTick(
  g: CanvasRenderingContext2D, spline: TrackSpline, fit: PlateFit, s: number, len: number, w: number,
  color: string, casing: string,
): void {
  const q = spline.sampleAt(0, s, 0, scratch);
  const x = plateX(fit, q.cx);
  const y = plateY(fit, q.cz);
  const h = Math.hypot(q.tx, q.tz) || 1;
  const nx = -q.tz / h; // perpendicular to the heading, in plate space
  const ny = q.tx / h;
  g.save();
  g.lineCap = 'butt';
  g.beginPath();
  g.moveTo(x - nx * len / 2, y - ny * len / 2);
  g.lineTo(x + nx * len / 2, y + ny * len / 2);
  g.strokeStyle = casing; g.lineWidth = w + 2.4; g.stroke();
  g.strokeStyle = color; g.lineWidth = w; g.stroke();
  g.restore();
}

/** Chequered start/finish bar across the ribbon at mainS = 0. */
function drawStartLine(g: CanvasRenderingContext2D, spline: TrackSpline, fit: PlateFit): void {
  const q = spline.sampleAt(0, 0, 0, scratch);
  const x = plateX(fit, q.cx);
  const y = plateY(fit, q.cz);
  g.save();
  g.translate(x, y);
  g.rotate(Math.atan2(q.tz, q.tx));
  const cell = 2.6;
  const rows = 4;
  g.fillStyle = 'rgba(3,10,18,.9)';
  g.fillRect(-cell - 1.2, -rows * cell / 2 - 1.2, cell * 2 + 2.4, rows * cell + 2.4);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < 2; c++) {
      g.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#0a141f';
      g.fillRect(-cell + c * cell, -rows * cell / 2 + r * cell, cell, cell);
    }
  }
  g.restore();
}

export function drawDiamond(
  g: CanvasRenderingContext2D, x: number, y: number, r: number, colour?: { fill: string; glow: string },
): void {
  g.save();
  g.beginPath();
  g.moveTo(x, y - r - 0.6);
  g.lineTo(x + r + 0.6, y);
  g.lineTo(x, y + r + 0.6);
  g.lineTo(x - r - 0.6, y);
  g.closePath();
  g.fillStyle = 'rgba(3,10,18,.9)';
  g.fill();
  g.beginPath();
  g.moveTo(x, y - r);
  g.lineTo(x + r, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r, y);
  g.closePath();
  g.fillStyle = colour?.fill ?? MAP_CRIMSON;
  g.shadowColor = colour?.glow ?? 'rgba(255,42,75,.9)';
  g.shadowBlur = 6;
  g.fill();
  g.restore();
}

/** Pre-rendered glowing player chevron (points UP). `size` in reference px; the canvas is size*ps square. */
export function makeChevronSprite(ps: number, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.ceil(size * ps);
  c.height = Math.ceil(size * ps);
  const g = c.getContext('2d');
  if (!g) return c;
  g.scale(ps, ps);
  g.translate(size / 2, size / 2);
  const path = (k: number): void => {
    g.beginPath();
    g.moveTo(0, -9.5 * k);
    g.lineTo(6.6 * k, 7.5 * k);
    g.lineTo(0, 3.6 * k);
    g.lineTo(-6.6 * k, 7.5 * k);
    g.closePath();
  };
  g.shadowColor = 'rgba(25,227,255,.95)';
  g.shadowBlur = 9 * ps;
  path(1);
  g.fillStyle = 'rgba(25,227,255,.55)';
  g.fill();
  g.shadowBlur = 0;
  path(1);
  g.lineJoin = 'round';
  g.lineWidth = 3.4;
  g.strokeStyle = 'rgba(2,8,14,.95)';
  g.stroke();
  const grad = g.createLinearGradient(0, -9.5, 0, 8);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(1, '#6ff0ff');
  path(1);
  g.fillStyle = grad;
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = '#ffffff';
  g.stroke();
  return c;
}

/** Plate-fit helper bundling bounds + fit for the whole course. */
export function fitCourse(spline: TrackSpline, w: number, h: number, pad: number): PlateFit {
  return fitBounds(courseBounds(spline), w, h, pad);
}
