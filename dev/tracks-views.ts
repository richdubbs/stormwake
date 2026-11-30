/**
 * Camera view resolution for the tracks harness.
 *
 *   overview                      high plan view of every branch (north = -Z up the screen); &tilt=<deg> / &alt=1 tilt it
 *   s:<mainS>                     chase camera behind/above the main line (&back=40 &up=12 &side=0 &look=60 &lookUp=1.5)
 *   b:<branch>:<s>                same on a branch (index or name fragment)
 *   lm:<name>                     landmark from the layout's *_LANDMARKS export (&dist=90 standoff)
 *   sector:<name|index>           sector start looking along it; &alt=1 side/high angle, &alt=2 plan view
 *   flyover                       runtime.flyover(&t=<seconds>)
 *   cam:x,y,z,tx,ty,tz            explicit camera
 */
import * as THREE from 'three/webgpu';
import type { TrackLayout, TrackSample } from '../src/core/types';
import { createTrackSample } from '../src/core/types';
import type { TrackSpline } from '../src/tracks/TrackSpline';
import { findByName, type LandmarkInfo, type SectorInfo } from './tracks-data';

export interface ViewCtx {
  spline: TrackSpline;
  layout: TrackLayout;
  sectors: readonly SectorInfo[];
  landmarks: readonly LandmarkInfo[];
  aspect: number;
  flyover: ((t: number, position: THREE.Vector3, target: THREE.Vector3) => void) | null;
}

export interface ViewParams {
  back: number; up: number; side: number; look: number; lookUp: number; dist: number;
  alt: number; tilt: number; t: number; fov: number;
}

export interface ResolvedView {
  position: THREE.Vector3;
  target: THREE.Vector3;
  upVec: THREE.Vector3;
  fov: number;
  label: string;
  kind: 'overview' | 'chase' | 'landmark' | 'sector' | 'flyover' | 'cam';
  /** Branch / s of the camera's anchor (for the HUD); s < 0 when not applicable. */
  branch: number;
  s: number;
}

const tmp = createTrackSample();
const UP = new THREE.Vector3(0, 1, 0);

/** Surface point at (branch, s, u); linearly extrapolates along the tangent past the ends of open branches. */
export function surfacePoint(spline: TrackSpline, branch: number, s: number, u: number, out: THREE.Vector3): THREE.Vector3 {
  const info = spline.branchInfo(branch);
  let ss = s;
  let over = 0;
  if (!info.closed) {
    if (s < 0) { over = s; ss = 0; } else if (s > info.length) { over = s - info.length; ss = info.length; }
  }
  const q: TrackSample = spline.sampleAt(branch, ss, u, tmp);
  out.set(q.cx + q.rx * u, q.y, q.cz + q.rz * u);
  if (over !== 0) out.addScaledVector(scratchT.set(q.tx, q.ty, q.tz), over);
  return out;
}
const scratchT = new THREE.Vector3();

export function resolveBranch(spline: TrackSpline, key: string): number {
  if (/^\d+$/.test(key)) return Math.min(spline.branchCount - 1, Number(key));
  const k = key.toLowerCase();
  for (let b = 0; b < spline.branchCount; b++) {
    if (spline.branchInfo(b).name.toLowerCase().includes(k)) return b;
  }
  return 0;
}

/** Bounding box over every branch sample (x, z) and the y range. */
export function trackBounds(spline: TrackSpline): { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number } {
  const b = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, minY: Infinity, maxY: -Infinity };
  for (let br = 0; br < spline.branchCount; br++) {
    for (const n of spline.samples(br)) {
      const w = n.w;
      b.minX = Math.min(b.minX, n.x - w); b.maxX = Math.max(b.maxX, n.x + w);
      b.minZ = Math.min(b.minZ, n.z - w); b.maxZ = Math.max(b.maxZ, n.z + w);
      b.minY = Math.min(b.minY, n.y); b.maxY = Math.max(b.maxY, n.y);
    }
  }
  return b;
}

function chase(
  ctx: ViewCtx, vp: ViewParams, branch: number, s: number, look: number, out: ResolvedView,
  back = vp.back, up = vp.up,
): void {
  surfacePoint(ctx.spline, branch, s - back, vp.side, out.position);
  out.position.y += up;
  surfacePoint(ctx.spline, branch, s + look, 0, out.target);
  out.target.y += vp.lookUp;
  out.branch = branch;
  out.s = s;
}

function planView(ctx: ViewCtx, vp: ViewParams, cx: number, cz: number, ex: number, ez: number, ytop: number, tiltDeg: number, out: ResolvedView): void {
  const fov = out.fov;
  const tf = Math.tan((fov * Math.PI) / 360);
  const halfH = Math.max(ez / 2, ex / 2 / ctx.aspect) * 1.08;
  const height = halfH / tf;
  const tilt = (tiltDeg * Math.PI) / 180;
  out.target.set(cx, ytop, cz);
  // Tilt toward +Z (looking back at the start from behind): camera sits +Z of the target.
  out.position.set(cx, ytop + height * Math.cos(tilt), cz + height * Math.sin(tilt));
  if (tilt < 0.01) out.upVec.set(0, 0, -1);
  else out.upVec.copy(UP);
  out.kind = 'overview';
  void vp;
}

export function resolveView(spec: string, ctx: ViewCtx, vp: ViewParams): ResolvedView {
  const out: ResolvedView = {
    position: new THREE.Vector3(), target: new THREE.Vector3(), upVec: UP.clone(), fov: vp.fov > 0 ? vp.fov : 62,
    label: spec, kind: 'chase', branch: 0, s: -1,
  };
  const [head = 'overview', a = '', b = ''] = spec.split(':');
  const kind = head.toLowerCase();

  if (kind === 'overview') {
    if (vp.fov <= 0) out.fov = 40;
    const bb = trackBounds(ctx.spline);
    planView(ctx, vp, (bb.minX + bb.maxX) / 2, (bb.minZ + bb.maxZ) / 2, bb.maxX - bb.minX, bb.maxZ - bb.minZ,
      (bb.minY + bb.maxY) / 2, vp.tilt > 0 ? vp.tilt : vp.alt >= 1 ? 40 : 0, out);
    out.s = -1;
    return out;
  }

  if (kind === 's' || kind === 'b') {
    const branch = kind === 'b' ? resolveBranch(ctx.spline, a) : 0;
    const s = Number(kind === 'b' ? b : a);
    chase(ctx, vp, branch, Number.isFinite(s) ? s : 0, vp.look, out);
    return out;
  }

  if (kind === 'sector') {
    const sec = findByName(ctx.sectors, spec.slice(head.length + 1));
    if (!sec) {
      console.warn(`[tracks] sector "${a}" not found (known: ${ctx.sectors.map((x) => x.name).join(', ') || 'none'})`);
      return resolveView('overview', ctx, vp);
    }
    out.kind = 'sector';
    out.label = `sector:${sec.name}`;
    const len = Math.max(20, sec.s1 - sec.s0);
    const mid = (sec.s0 + sec.s1) / 2;
    if (vp.alt >= 3) {
      // high chase from far behind the sector start, looking at its middle
      chase(ctx, vp, sec.branch, sec.s0, mid - sec.s0, out, Math.min(300, Math.max(vp.back, len * 0.5)), Math.max(60, len * 0.2));
    } else if (vp.alt >= 2) {
      // plan view of the sector
      surfacePoint(ctx.spline, sec.branch, mid, 0, out.target);
      const h = Math.max(120, len * 0.9);
      out.position.set(out.target.x, out.target.y + h, out.target.z + h * 0.02);
      out.upVec.set(0, 0, -1);
      out.branch = sec.branch; out.s = mid;
    } else if (vp.alt >= 1 || vp.alt <= -1) {
      // side / high angle: right of the line (alt=1) or left (alt=-1); &side= overrides the lateral distance
      const q = ctx.spline.sampleAt(sec.branch, mid, 0, tmp);
      const sideDist = vp.side !== 0 ? vp.side : (q.halfWidth * 1.4 + Math.max(60, len * 0.25)) * (vp.alt < 0 ? -1 : 1);
      surfacePoint(ctx.spline, sec.branch, mid - len * 0.25, sideDist, out.position);
      out.position.y += Math.max(40, len * 0.12);
      surfacePoint(ctx.spline, sec.branch, mid, 0, out.target);
      out.branch = sec.branch; out.s = mid;
    } else {
      chase(ctx, vp, sec.branch, sec.s0 + 8, vp.look > 0 ? Math.max(vp.look, Math.min(len, 160)) : 100, out);
    }
    return out;
  }

  if (kind === 'lm') {
    const lm = findByName(ctx.landmarks, spec.slice(head.length + 1));
    if (!lm) {
      console.warn(`[tracks] landmark "${a}" not found (known: ${ctx.landmarks.map((x) => x.name).join(', ') || 'none'})`);
      return resolveView('overview', ctx, vp);
    }
    out.kind = 'landmark';
    out.label = `lm:${lm.name}`;
    if (lm.cam) {
      out.position.set(lm.cam.px, lm.cam.py, lm.cam.pz);
      out.target.set(lm.cam.tx, lm.cam.ty, lm.cam.tz);
      return out;
    }
    const dist = lm.dist ?? vp.dist;
    if (lm.pos) {
      out.target.set(lm.pos.x, lm.pos.y, lm.pos.z);
      // stand toward the nearest piece of track so the landmark is seen from the water (alt=1: from the far side)
      const q = ctx.spline.project(lm.pos.x, lm.pos.y, lm.pos.z, null, tmp);
      const dx = q.cx - lm.pos.x; const dz = q.cz - lm.pos.z;
      const l = Math.hypot(dx, dz) || 1;
      const flip = vp.alt >= 1 ? -1 : 1;
      const ex = (l > 4 ? dx / l : -q.tx) * flip; const ez = (l > 4 ? dz / l : -q.tz) * flip;
      out.position.set(lm.pos.x + ex * dist, lm.pos.y + dist * (vp.alt >= 1 ? 0.6 : 0.35), lm.pos.z + ez * dist);
      if (vp.alt >= 2) { out.position.set(lm.pos.x, lm.pos.y + dist * 1.6, lm.pos.z + dist * 0.02); out.upVec.set(0, 0, -1); }
      out.branch = q.branch; out.s = q.s;
    } else {
      const branch = lm.branch ?? 0;
      surfacePoint(ctx.spline, branch, lm.s, lm.u, out.target);
      out.target.y += lm.h;
      if (vp.alt >= 2) {
        // plan view straight above
        out.position.set(out.target.x, out.target.y + dist * 1.6, out.target.z + dist * 0.02);
        out.upVec.set(0, 0, -1);
      } else if (vp.alt >= 1) {
        // from AHEAD of the landmark looking back, other side, higher
        surfacePoint(ctx.spline, branch, lm.s + dist * 0.8, -(vp.side || dist * 0.25), out.position);
        out.position.y += dist * 0.5 + vp.up * 0.3;
      } else {
        // three-quarter view from the water: behind the landmark along the track, off to the side, raised
        surfacePoint(ctx.spline, branch, lm.s - dist * 0.8, vp.side || dist * 0.18, out.position);
        out.position.y += dist * 0.3 + vp.up * 0.3;
      }
      out.branch = branch; out.s = lm.s;
    }
    return out;
  }

  if (kind === 'flyover') {
    out.kind = 'flyover';
    out.label = `flyover t=${vp.t}`;
    if (ctx.flyover) ctx.flyover(vp.t, out.position, out.target);
    else return resolveView('overview', ctx, vp);
    return out;
  }

  if (kind === 'cam') {
    const n = a.split(',').map(Number);
    if (n.length >= 6 && n.every(Number.isFinite)) {
      out.position.set(n[0]!, n[1]!, n[2]!);
      out.target.set(n[3]!, n[4]!, n[5]!);
      out.kind = 'cam';
      return out;
    }
    console.warn('[tracks] cam: needs x,y,z,tx,ty,tz');
  }
  console.warn(`[tracks] unknown view "${spec}", using overview`);
  return resolveView('overview', ctx, vp);
}
