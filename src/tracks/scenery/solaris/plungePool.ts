/**
 * The plunge pool / MIST CAULDRON (main s 3800 - 3900): the animated churning foam disc, rock-lined banks with
 * boulders, rising soft mist columns, the very large mist volume and the roar of the fall.
 */
import * as THREE from 'three/webgpu';
import { cauldronMaterial, foamRibbonMaterial } from './plungeFx';
import { blob, edgeX, edgeY, edgeZ, groundMax, stationAt, TAU, type Sector } from './plungeKit';
import { rock } from './plungeRock';
import { shrub } from './worldFlora';
import { P, paintAt } from './worldPaint';

export const POOL_S = 3818;

export function buildPool(sec: Sector): void {
  const { ctx, owner, falls } = sec;
  const rnd = ctx.rng('plunge:pool');
  const c = stationAt(ctx, POOL_S);

  // the churning cauldron: a disc of animated foam centred where the last drop lands
  const radius = 46;
  const mat = owner.mat(cauldronMaterial(ctx.fx.time, c.x, c.z, radius));
  const disc = new THREE.Mesh(owner.geo(new THREE.CircleGeometry(radius, Math.max(24, Math.round(64 * ctx.q.detail)))), mat);
  disc.rotation.x = -Math.PI / 2;
  disc.position.set(c.x, c.y + 0.3, c.z);
  disc.name = 'plunge:cauldron';
  disc.renderOrder = 3;
  disc.castShadow = false;
  disc.receiveShadow = false;
  owner.obj(disc, ctx.root);

  // long foam streaks trailing downstream of the landing zone (fading out)
  {
    const rows = 16;
    const cols = 10;
    const pos: number[] = [];
    const uvs: number[] = [];
    const end: number[] = [];
    const idx: number[] = [];
    const s0 = POOL_S + 6;
    const s1 = POOL_S + 92;
    for (let r = 0; r <= rows; r++) {
      const s = s0 + ((s1 - s0) * r) / rows;
      const hw = ctx.frame(0, s, 0).halfWidth - 1;
      for (let k = 0; k <= cols; k++) {
        const a = k / cols;
        const p = ctx.frame(0, s, (a * 2 - 1) * hw, 0.27);
        pos.push(p.x, p.y, p.z);
        uvs.push(s - s0, a);
        end.push(Math.pow(Math.sin((r / rows) * Math.PI * 0.5 + Math.PI * 0.5), 1.3));
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let k = 0; k < cols; k++) {
        const i0 = r * (cols + 1) + k;
        idx.push(i0, i0 + cols + 1, i0 + 1, i0 + 1, i0 + cols + 1, i0 + cols + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aEnd', new THREE.Float32BufferAttribute(end, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const fm = owner.mat(foamRibbonMaterial(ctx.fx.time, 0.5, 4));
    const mesh = new THREE.Mesh(owner.geo(g), fm);
    mesh.renderOrder = 3;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.name = 'plunge:wake';
    owner.obj(mesh, ctx.root);
  }

  // rising mist columns across the pool and the very large cauldron mist volume
  const cols: Array<[number, number, number, number]> = [[-12, -2, 1.3, 1.3], [8, 4, 1.4, 1.45], [0, 24, 1.15, 1.1]];
  for (const [u, ds, sx, sy] of cols) {
    const p = ctx.frame(0, POOL_S + ds, u);
    falls.mist.push({ x: p.x, y: p.y - 0.5, z: p.z, sx, sy, sz: sx, yaw: rnd() * TAU });
  }
  ctx.mist.push({ x: c.x, y: c.y, z: c.z, radius: 62, height: 34, density: 0.95 });
  ctx.mist.push({ x: c.x, y: c.y, z: c.z, radius: 34, height: 52, density: 0.8 });
  ctx.waterfalls.push({ x: c.x, y: c.y + 6, z: c.z, radius: 260, kind: 'waterfall' });

  // rock-lined banks: boulders and wave-polished slabs along both shores, bigger near the fall
  const count = Math.round(28 * ctx.q.density);
  const painted = ctx.q.density >= 0.75;
  const anchor = ctx.frame(0, 3690, 0);
  let n = 0;
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const e4 = new THREE.Euler();
  for (let attempt = 0; attempt < count * 10 && n < count; attempt++) {
    const s = 3786 + rnd() * 110;
    const side: 1 | -1 = rnd() < 0.5 ? -1 : 1;
    const st = stationAt(ctx, s);
    const big = s < 3850 ? 1.4 : 1;
    const r = (0.9 + Math.pow(rnd(), 2) * 3.2) * big;
    const du = Math.max(0.3 + rnd() * 7, painted ? r * 1.5 + 0.2 : r * 1.3 + 0.15); // a boulder never leans into the lane
    const x = edgeX(st, side, du);
    const z = edgeZ(st, side, du);
    const g = ctx.ground.heightAt(x, z);
    const ey = edgeY(st, side);
    if (g < ey - 4 || g > ey + 16) continue;
    if (groundMax(ctx, x, z, 1.5) - g > 2.2) continue;
    // the painted blocks belong on the shore: none perched on a lip or half way up a face
    if (painted && (g > ey + 6 || [[1.8, 0], [-1.8, 0], [0, 1.8], [0, -1.8]].some(([ox, oz]) => g - ctx.ground.heightAt(x + ox!, z + oz!) > 2.5))) continue;
    const gy = Math.max(g, ey - 0.6);
    if (painted) {
      // split limestone along the shore, some with maquis on top (smooth moss domes read as green balls)
      const at = { ctx, x: anchor.x, z: anchor.z };
      rock(paintAt(ctx, P.crag, at.x, at.z), x, gy + r * 0.15, z, r * 1.05, r * 0.8, r * 0.95, rnd, rnd() * TAU, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.3);
      if (n % 4 === 0 && g > ey + 0.3) shrub(at, x, gy + r * 0.7, z, Math.min(1.1, r * 0.4), rnd);
    } else {
      m4.compose(new THREE.Vector3(x, gy + r * 0.15, z), q4.setFromEuler(e4.set(0, rnd() * TAU, 0)), new THREE.Vector3(r * 1.25, r * 0.8, r));
      blob(ctx.kit.surface('mossRock', x, z), m4, 40 + n, ctx.q.detail > 0.8 ? 9 : 7, 5, 0.32);
    }
    n++;
  }
}
