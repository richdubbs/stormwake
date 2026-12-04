/**
 * Azure Sea-Arches: cascading cliffside waterfalls. Each fall is a rock "slab" (lofted face with a gully, stepped
 * ledges, side buttresses and a lid that runs back into the clifftop) PLUS the animated fx.waterfall sheet in front of
 * it, a foam collar on the water, a mist column (+ ctx.mist, ctx.waterfalls) and optional rainbow halos placed against
 * the sun. The slab is our own geometry, so the sheet always hugs real rock whatever the generic terrain does.
 */
import * as THREE from 'three/webgpu';
import { attribute, mx_noise_float, positionWorld, smoothstep, vec3 } from 'three/tsl';
import { fbm3 } from '../kit/noise';
import { strata, strataRecess } from './seaArchesRock';
import { fallWaterMaterial, type FallRow } from './plungeWater';
import { clampN, emitFacing, lerp, sstep, type SeaState } from './seaArchesCommon';

export interface FallSpec {
  id: string;
  /** Foot of the rock face at the waterline (world x, z) and unit horizontal direction the fall faces (to the lagoon). */
  x: number; z: number; dx: number; dz: number;
  width: number;
  /** Height of the lip above the water (m). */
  height: number;
  steps?: number;
  bow?: number;
  /** Metres from the foot back to where the lid meets the clifftop. */
  lid: number;
  seed: number;
  /** Lateral extent of the buttress shoulders each side of the gully (default 16 + 0.35 W). */
  side?: number;
  /** Rainbow halos: radius of the main arc (0 = none). */
  rainbow?: number;
  foam?: number;
}

/** Shared foam material: white water over the shallows, alpha from the per-vertex fade carried in aWaterY. */
export function createFoamMaterial(st: SeaState): THREE.Material {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'seaArches-foam';
  const t = st.ctx.fx.time as unknown as THREE.Node<'float'>;
  const p = positionWorld;
  const n1 = mx_noise_float(vec3(p.x.mul(0.8), p.z.mul(0.8), t.mul(0.55)));
  const n2 = mx_noise_float(vec3(p.x.mul(2.7), p.z.mul(2.7), t.mul(1.2).add(4.0)));
  const f = n1.mul(0.6).add(n2.mul(0.4)).mul(0.5).add(0.5);
  const fade = attribute('aWaterY', 'float');
  m.colorNode = vec3(0.95, 0.99, 1.0);
  m.opacityNode = smoothstep(0.3, 0.68, f).mul(fade).mul(0.92);
  st.owned.mat(m);
  st.foamMat = m;
  return m;
}

const PO = { x: 0, z: 0 };

/** Distance (m) in front of the rock foot where a fall's sheet meets the water. */
export const FALL_GAP = 3.4;

export function buildFall(st: SeaState, f: FallSpec, rng: () => number): void {
  const ctx = st.ctx;
  const q = ctx.q;
  const H = f.height;
  const W = f.width;
  const n = Math.max(1, Math.round(f.steps ?? 1));
  const panelH = H / n;
  const ledge = n > 1 ? Math.min(3.5, panelH * 0.55) : 0;
  const bow = f.bow ?? 0;
  const bowAt = (fall: number): number => bow * (fall / H) * (fall / H);
  const sheetZ = (fall: number): number => {
    const k = Math.min(n - 1, Math.floor(fall / panelH));
    return k * ledge + bowAt(fall) - (k > 0 ? bowAt(k * panelH) : 0);
  };
  const gap0 = FALL_GAP;
  const gapAt = (y: number): number => lerp(gap0, 0.9, sstep(0, H * 0.45, y));
  const zs0 = sheetZ(H);
  const zf0 = zs0 - gap0;

  // frame: foot P0, outward n, lateral X = (dz, -dx)
  const nxw = f.dx; const nzw = f.dz;
  const lxw = f.dz; const lzw = -f.dx;

  // profile rows (z, y) from the water to the lip, then the lid
  const prof: Array<{ z: number; y: number; face: boolean }> = [];
  const rowStep = 3.6 + (1 - q.detail) * 2;
  const zAt = (y: number, panel: number): number => {
    const fall = clampN(H - y, panel * panelH + 0.01, (panel + 1) * panelH - 0.01);
    return sheetZ(fall) - gapAt(y) - zf0;
  };
  prof.push({ z: zAt(0, n - 1) + 1.5, y: -3.5, face: true });
  for (let p = n - 1; p >= 0; p--) {
    // ledge floors sit 0.4 m under the water strip between panels: equal y, different z = a horizontal step
    const yLo = p === n - 1 ? 0 : H - (p + 1) * panelH - 0.4;
    const yHi = p === 0 ? H - 0.3 : H - p * panelH - 0.4;
    const m = Math.max(1, Math.ceil((yHi - yLo) / rowStep));
    for (let i = 0; i <= m; i++) {
      const y = lerp(yLo, yHi, i / m);
      prof.push({ z: zAt(y, p), y, face: true });
    }
  }
  const lipZ = prof[prof.length - 1]!.z;
  const lipY = prof[prof.length - 1]!.y;
  const lidN = Math.max(3, Math.round(f.lid / 7));
  for (let i = 1; i <= lidN; i++) {
    const d = (i / lidN) * f.lid;
    prof.push({ z: lipZ - d, y: lipY + 0.14 * d + 0.1, face: false });
  }
  const rows = prof.length;

  const side = f.side ?? 16 + W * 0.35;
  const Wc = W + 2 * side;
  const cols = Math.max(9, Math.round((Wc / 4.4) * q.detail) + 2);
  const pts = new Float32Array(rows * cols * 3);
  const bedH = 6.2;
  const tail = f.lid + 6;
  for (let i = 0; i < rows; i++) {
    const pr = prof[i]!;
    for (let j = 0; j < cols; j++) {
      const X = (j / (cols - 1) - 0.5) * Wc;
      const ax = Math.abs(X);
      const gully = 1 - sstep(W / 2 + 1, W / 2 + 7, ax);
      const out = 1 - gully;
      const yAbs = pr.y;
      let z = pr.z;
      if (pr.face) {
        strata(X * 0.7 + f.seed * 5, yAbs, f.seed * 3, f.seed, bedH);
        const nz = (fbm3(X * 0.07 + f.seed, yAbs * 0.05, f.seed * 2.1, 3) - 0.5) * 2;
        z += -2.3 * (0.4 + 0.6 * out) * strataRecess() + nz * 1.4 * (0.5 + 0.5 * out);
        z += out * (2.4 + 2.2 * (fbm3(X * 0.05, yAbs * 0.04, f.seed + 9, 2) - 0.5)) * sstep(2, 14, yAbs);
        z -= gully * 1.3;
      } else {
        z += (fbm3(X * 0.06 + f.seed, pr.z * 0.1, 7.7, 2) - 0.5) * 2;
      }
      z -= sstep(Wc / 2 - 12, Wc / 2, ax) * tail;
      let y = pr.y;
      if (!pr.face) y -= gully * 0.9 * sstep(0, 6, f.lid);
      const k = (i * cols + j) * 3;
      let wx = f.x + lxw * X + nxw * z;
      let wz = f.z + lzw * X + nzw * z;
      if (st.cave.pushOut(wx, y, wz, PO)) { wx = PO.x; wz = PO.z; } // buried tails must not reach into the Grotto
      // the bed (ledges + bow + buttress outset reach ~11 m lane-ward of the foot) must never cross the channel edge
      if (y < 30 && st.lane.pushOut(wx, wz, 0.8, PO)) { wx = PO.x; wz = PO.z; }
      pts[k] = wx;
      pts[k + 1] = y;
      pts[k + 2] = wz;
    }
  }
  st.occupied.push({ x: f.x - nxw * f.lid * 0.5, z: f.z - nzw * f.lid * 0.5, r: Math.max(Wc * 0.5, f.lid * 0.75) });
  const b = st.rock(f.x, f.z);
  emitFacing(b, pts, rows, cols, 3, nxw, 0.2, nzw, undefined, (r, c) => st.cave.cutsQuad(pts, cols, r, c));

  // scatter spots on the buttress shoulders and the lid edges
  for (let i = 1; i < rows; i += 2) {
    const pr = prof[i]!;
    if (!pr.face || pr.y < 4) continue;
    for (const sgn of [-1, 1]) {
      if (rng() > 0.55) continue;
      const X = sgn * (W / 2 + 4 + rng() * 5);
      const z = pr.z + 2.2;
      st.spots.ledges.push({
        x: f.x + lxw * X + nxw * z, y: pr.y, z: f.z + lzw * X + nzw * z, nx: nxw, ny: 0.1, nz: nzw,
      });
    }
  }
  for (let i = 0; i < 5; i++) {
    const X = (rng() < 0.5 ? -1 : 1) * (W / 2 + 3 + rng() * (side - 6));
    const d = rng() * f.lid * 0.9;
    st.spots.tops.push({
      x: f.x + lxw * X + nxw * (lipZ - d), y: lipY + 0.14 * d, z: f.z + lzw * X + nzw * (lipZ - d), nx: 0, ny: 1, nz: 0,
    });
  }

  // the animated water: layered veils (back + front + foam strands) that follow the stepped profile, widen toward the
  // base, bulge toward the viewer and have ragged edges (plungeWater.ts: one merged mesh + one TSL material for all falls)
  {
    const rows: FallRow[] = [];
    const zTop = -zf0;
    const worldAt = (fall: number, zExtra: number): [number, number, number] => {
      const zz = zTop + sheetZ(fall) + zExtra;
      return [f.x + nxw * zz, H - fall, f.z + nzw * zz];
    };
    const addRow = (fall: number, foam: number, flat: boolean): void => {
      const [x, y, z] = worldAt(fall, 0);
      const dz = (2 * bow * fall) / (H * H); // slope of the bow (z outward per metre of fall)
      const tl = Math.hypot(flat ? 1 : dz, flat ? 0.12 : 1);
      rows.push({
        x, y, z, tx: ((flat ? 1 : dz) * nxw) / tl, ty: -(flat ? 0.12 : 1) / tl, tz: ((flat ? 1 : dz) * nzw) / tl,
        w: W * 0.5 * (1 - 0.1 * (fall / H)), foam,
      });
    };
    const perPanel = Math.max(2, Math.ceil(panelH / 7));
    for (let p = 0; p < n; p++) {
      for (let i = 0; i <= perPanel; i++) {
        const fall = p * panelH + (i / perPanel) * panelH;
        const last = p === n - 1 && i === perPanel;
        addRow(Math.min(H, fall), last ? 1 : i === perPanel && p < n - 1 ? 0.7 : p === 0 && i === 0 ? 0.15 : 0.12 + 0.35 * (fall / H), false);
        if (i === perPanel && p < n - 1) {
          // the water runs out along the ledge before dropping again
          for (let k = 1; k <= 2; k++) {
            const [x, y, z] = worldAt(fall, (k / 3) * ledge);
            rows.push({
              x, y: y - 0.2, z, tx: nxw, ty: -0.12, tz: nzw, w: W * 0.5 * (1 - 0.1 * (fall / H)) * (1 + 0.06 * k), foam: 0.75,
            });
          }
        }
      }
    }
    st.water.fall(rows, lxw, lzw, [nxw, 0, nzw], 0.32 + 0.1 * (W / 25), q.detail, q.detail > 0.6 ? 3 : 2);
  }

  // plunge point, foam collar, mist, audio, rainbow
  const pz = gap0; // the sheet enters the water gap0 in front of the foot
  const px = f.x + nxw * pz; const pzw = f.z + nzw * pz;
  st.falls.push({ x: px, y: 0, z: pzw, dx: nxw, dz: nzw, width: W, height: H });
  buildFoamCollar(st, px, pzw, nxw, nzw, W, f.seed);
  const mr = Math.max(5, W * 0.46);
  const mh = clampN(H * 0.36, 8, 34);
  const mist = ctx.fx.mist({ radius: mr, height: mh, density: 0.85 });
  mist.position.set(px + nxw * 2.2, 0.2, pzw + nzw * 2.2);
  mist.name = `seaArches:mist:${f.id}`;
  st.owned.obj(mist, ctx.root);
  ctx.mist.push({ x: px + nxw * 2.2, y: 0, z: pzw + nzw * 2.2, radius: Math.max(9, W * 0.8), height: clampN(H * 0.4, 10, 36), density: 0.85 });
  ctx.waterfalls.push({ x: px, y: H * 0.4, z: pzw, radius: Math.min(110, 2.6 * H + 20), kind: 'waterfall' });

  if (f.rainbow && f.rainbow > 0) buildRainbow(st, px, pzw, nxw, nzw, f.rainbow, f.rainbow >= 20);
}

function buildFoamCollar(st: SeaState, px: number, pz: number, nx: number, nz: number, W: number, seed: number): void {
  const ctx = st.ctx;
  const kit = st.kit;
  const foam = st.foamMat;
  if (!foam) return;
  const b = kit.customTerrain(foam, px, pz);
  const arcN = Math.max(12, Math.round(22 * ctx.q.detail));
  const radN = 4;
  const R0 = 1.0;
  const R1 = clampN(W * 0.45 + 3, 7, 14);
  const pts = new Float32Array((radN + 1) * (arcN + 1) * 3);
  const fade = new Float32Array((radN + 1) * (arcN + 1));
  const a0 = Math.atan2(nz, nx);
  for (let r = 0; r <= radN; r++) {
    for (let a = 0; a <= arcN; a++) {
      const ang = a0 + ((a / arcN) - 0.5) * Math.PI * 1.55;
      const wob = 1 + 0.25 * (fbm3(Math.cos(ang) * 2 + seed, r * 0.7, Math.sin(ang) * 2, 2) - 0.5) * 2;
      const rr = lerp(R0, R1, r / radN) * wob;
      const ddx = Math.cos(ang) * rr;
      const ddz = Math.sin(ang) * rr;
      // foam is a decal on the water: never spill into the channel (bisect the pull-back toward the plunge point)
      let fk = 1;
      if (st.lane.clearance(px + ddx, pz + ddz) < 0.5) {
        let lo = 0; let hi = 1;
        for (let it = 0; it < 10; it++) {
          const mid = (lo + hi) / 2;
          if (st.lane.clearance(px + ddx * mid, pz + ddz * mid) >= 0.5) lo = mid; else hi = mid;
        }
        fk = lo;
      }
      const vx = px + ddx * fk;
      const vz = pz + ddz * fk;
      const k = (r * (arcN + 1) + a) * 3;
      pts[k] = vx;
      pts[k + 1] = 0.14 + r * 0.004;
      pts[k + 2] = vz;
      const radial = Math.sin(Math.PI * clampN(r / radN, 0, 1)) * 0.85 + (r === 0 ? 0.25 : 0);
      const angular = Math.sin(Math.PI * (a / arcN));
      fade[r * (arcN + 1) + a] = clampN(radial * (0.25 + 0.75 * Math.sqrt(angular)), 0, 1);
    }
  }
  b.waterY = 1;
  emitFacing(b, pts, radN + 1, arcN + 1, 2, 0, 1, 0, fade);
}

function buildRainbow(st: SeaState, px: number, pz: number, nx: number, nz: number, R: number, double: boolean): void {
  const ctx = st.ctx;
  // Rainbows form around the anti-solar point: shift the arc away from the sun, plane facing the racing line.
  const ax = -st.sun.hx; const az = -st.sun.hz;
  const yaw = Math.atan2(nx, nz);
  for (let k = 0; k < (double ? 2 : 1); k++) {
    const r = R * (k === 0 ? 1 : 1.62);
    const arc = ctx.fx.rainbowArc({ radius: r, thickness: k === 0 ? 2.6 : 3.4, intensity: k === 0 ? 0.95 : 0.5 });
    arc.position.set(px + nx * 5 + ax * R * 0.3, 1.2, pz + nz * 5 + az * R * 0.3);
    arc.rotation.y = yaw;
    arc.userData['nonSolid'] = true;
    arc.name = `seaArches:rainbow:${k}`;
    st.owned.obj(arc, ctx.root);
  }
}

/** Builds the merged fall water mesh from every fall's rows (one draw call, one material). */
export function finishFalls(st: SeaState): void {
  const geo = st.water.build();
  if (!geo) return;
  st.owned.geo(geo);
  const mat = st.owned.mat(fallWaterMaterial(st.ctx.fx.time));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'seaArches:fall:merged';
  mesh.renderOrder = 2;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData['nonSolid'] = true;
  st.owned.obj(mesh, st.ctx.root);
}
