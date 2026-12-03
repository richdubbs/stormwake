/**
 * KOWLOON'S OWN WATER CURTAINS (opt-in from ../../dynamic/curtains.ts). The shared curtain is one even sheet across the whole
 * channel, which in the rain reads as a floating white screen and whites out the view when driven through. Here the same width is
 * a row of separate ragged pours with dark gaps between them, the faintest over the racing line, each falling from a real source
 * (./../curtainRigs: a burst water main, a ruptured ballast pipe, overflowing awnings, a storm drain), bright only at the spout
 * and where it strikes the water. Position, width and the sounds are the layout's.
 */
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, distance, float, mix, mx_noise_float, positionWorld, smoothstep, step, uv, vec3 } from 'three/tsl';
import type { CurtainDef } from '../../../../core/types';
import type { BuildContext } from '../../kit/types';
import { LFrame, type Owned, type RibbonBatch } from '../../dynamic/propGeo';
import { leanAt } from '../city/draw';

export interface Pour { x: number; width: number; opacity: number }

/** The pours of a curtain of width W: lateral offsets from its centre, widths and strengths. Deterministic. */
export function pourPlan(W: number, index: number): Pour[] {
  const out: Pour[] = [];
  const n = Math.max(5, Math.round(W / 4.6));
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n - 0.5) * (W - 1.2) + Math.sin(i * 7.3 + index * 2.1) * 0.7;
    const middle = Math.abs(x) < W * 0.2;
    const width = middle ? 0.9 + 0.3 * Math.abs(Math.sin(i * 3.1)) : 1.5 + 1.4 * Math.abs(Math.sin(i * 5.7 + index));
    out.push({ x, width, opacity: middle ? 0.24 : 0.46 });
  }
  return out;
}

/**
 * The pours a curtain of the layout actually shows. The ballast main by the capsized freighter has burst only on the side away
 * from her: its third nearest the ship runs dry, so that the stern, rudder and propeller are seen from the race line.
 */
export function curtainPours(def: CurtainDef, index: number): Pour[] {
  const all = pourPlan(def.width, index);
  return def.branch === 0 && def.s > 3560 && def.s < 3620 ? all.filter((p) => p.x > -def.width * 0.2) : all;
}

/**
 * Falling water of the pours: streaks that run down the sheet, soft ragged edges, bright where it leaves the spout and where it
 * strikes, and clearing away within a boat's length so that driving through never whites out the view. One material per curtain
 * module; the shared fx clock drives it (the same steady downward drift as every other fall of the game: nothing blinks).
 */
export function pourMaterial(ctx: BuildContext): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  m.name = 'kowloon:pour';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type N = any;
  const t: N = ctx.fx.time as unknown as N;
  const u: N = uv();
  const a: N = attribute('aPour', 'vec4'); // width m, height m, strength, seed
  const across: N = u.x.mul(a.x);
  const down: N = float(1).sub(u.y).mul(a.y);
  const n1: N = mx_noise_float(vec3(across.mul(2.3).add(a.w), down.mul(0.34).sub(t.mul(2.4)), a.w));
  const n2: N = mx_noise_float(vec3(across.mul(7.1).add(a.w.mul(3.1)), down.mul(0.9).sub(t.mul(5.2)), a.w.add(4.0)));
  const streak: N = (smoothstep as N)(-0.18, 0.62, n1.mul(0.7).add(n2.mul(0.45)));
  const ragged: N = u.x.sub(0.5).abs().mul(2).add(n2.mul(0.26));
  const edge: N = (smoothstep as N)(0.42, 1.0, ragged).oneMinus();
  const spout: N = (smoothstep as N)(0.86, 1.0, u.y);
  const strike: N = (smoothstep as N)(0.0, 0.16, u.y).oneMinus();
  const near: N = (smoothstep as N)(3.0, 17.0, distance(positionWorld, cameraPosition));
  // the foot dissolves into the froth and spray below: the sheet never ends in a ruled line, whatever the waves do under it
  const foot: N = (smoothstep as N)(0.02, 0.13, u.y.add(n1.mul(0.035))).mul(0.82).add(0.18);
  const sheet: N = edge.mul(streak.mul(0.86).add(0.14).add(spout.mul(0.35)).add(strike.mul(0.3))).mul(foot);
  // where it strikes: churned foam lying on the water (a ragged patch with no outline) and a low crown of spray thrown up
  const kind: N = attribute('aKind', 'float');
  const froth: N = mx_noise_float(vec3(across.mul(1.9).add(a.w), u.y.mul(a.y).mul(1.9), t.mul(1.5).add(a.w)));
  const patch: N = (smoothstep as N)(0.22, 1.0, u.sub(0.5).length().mul(2).add(froth.mul(0.55))).oneMinus().mul(froth.mul(0.6).add(0.55));
  const drops: N = mx_noise_float(vec3(across.mul(5.3).add(a.w), u.y.mul(a.y).mul(4.2).sub(t.mul(3.1)), a.w.add(7.0)));
  const crown: N = float(1).sub(u.y).pow(1.7).mul((smoothstep as N)(0.35, 1.0, u.x.sub(0.5).abs().mul(2).add(drops.mul(0.5))).oneMinus()).mul((smoothstep as N)(-0.2, 0.7, drops));
  const splash: N = (mix as N)(patch, crown, (step as N)(1.5, kind));
  const foam: N = (step as N)(0.5, kind);
  m.colorNode = (mix as N)((mix as N)(vec3(0.34, 0.5, 0.68), vec3(0.86, 0.95, 1.0), streak.mul(0.55).add(spout.mul(0.6)).add(strike.mul(0.55))), vec3(0.72, 0.86, 0.98), foam);
  m.opacityNode = (mix as N)(sheet, splash, foam).mul(a.z).mul(near.mul(0.9).add(0.1));
  return m;
}

export function kowloonCurtain(ctx: BuildContext, def: CurtainDef, i: number, owned: Owned, _foam: RibbonBatch): void {
  const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
  const H = def.height;
  const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
  const p = new THREE.Vector3();
  const pos: number[] = []; const uvs: number[] = []; const info: number[] = []; const kinds: number[] = []; const idx: number[] = [];
  curtainPours(def, i).forEach((pour, k) => {
    // a ribbon that leaves the spout narrow, spreads and bows forward as it falls
    const rows = 10;
    const base = pos.length / 3;
    const top = H * 0.985;
    for (let r = 0; r <= rows; r++) {
      const f = r / rows; // 0 at the foot, 1 at the spout
      const w = pour.width * (1.42 - 0.55 * f);
      const bow = (1 - f) * (1 - f) * (0.5 + 0.35 * (k % 3));
      const sway = Math.sin(f * 5.1 + k * 2.3) * 0.12 * (1 - f);
      for (const e of [-0.5, 0.5]) {
        F.point(pour.x + sway + e * w, -0.7 + (top + 0.6) * f, Math.sin(k * 4.4) * 0.35 + bow, p);
        pos.push(p.x, p.y, p.z);
        uvs.push(e + 0.5, f);
        info.push(w, H, pour.opacity * 1.55, k * 7.7 + i);
        kinds.push(0);
      }
    }
    for (let r = 0; r < rows; r++) { const b = base + r * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    // where it strikes: a patch of foam on the water (kind 1) and a crown of spray standing in it (kind 2)
    const hw = pour.width * 0.8 + 0.7;
    const at = 0.2 * (k % 2) + 0.6;
    const card = (kind: number, w: number, h: number, corner: (cx: number, cy: number) => readonly [number, number, number]): void => {
      const b = pos.length / 3;
      for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const [lx, ly, lz] = corner(cx, cy);
        F.point(lx, ly, lz, p);
        pos.push(p.x, p.y, p.z); uvs.push(cx, cy); info.push(w, h, pour.opacity * 1.5, k * 3.9 + i + kind); kinds.push(kind);
      }
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    };
    card(1, hw * 2, 4.2, (cx, cy) => [pour.x + (cx - 0.5) * hw * 2, 0.13, at + (0.5 - cy) * 4.2]);
    card(2, hw * 1.5, 1.5, (cx, cy) => [pour.x + (cx - 0.5) * hw * 1.5, -0.05 + cy * 1.5, at + 0.1]);
    // a lit lip at the spout
    F.point(pour.x, H - 0.06, 0.12, p);
    leanAt(ctx.kit.emissive('#bfe6ff', 1.9, p.x, p.z), p.x, p.y, p.z, pour.width + 0.12, 0.1, 0.16, fr.yaw);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aPour', new THREE.Float32BufferAttribute(info, 4));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const material = owned.material(pourMaterial(ctx));
  const sheet = new THREE.Mesh(geo, material);
  sheet.name = `curtain:${i}`;
  sheet.renderOrder = 4;
  owned.object(sheet, ctx.root);
  F.point(0, 0, 1.4, p);
  const mist = ctx.fx.mist({ radius: Math.max(3, def.width * 0.14), height: 2.2, density: 0.22, tint: '#8fa8c8', nearFade: 20 });
  mist.position.copy(p);
  owned.object(mist, ctx.root);
  ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: Math.max(8, def.width * 0.42), height: 3.0, density: 0.18 });
  ctx.waterfalls.push({ x: fr.x, y: fr.y + H / 2, z: fr.z, radius: Math.min(90, 2.5 * H), kind: 'waterfall' });
}
