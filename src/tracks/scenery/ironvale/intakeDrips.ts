/**
 * Dripping vault: narrow waterfall strands (fx.waterfall geometry, three instanced families) falling from the roof
 * joints into the canal, merged foam splash rings at their feet, steam wisps (instanced fx.mist) and the mist /
 * ambience registrations for the VFX and audio packages. The four full-width curtains are built by dynamic/curtains.
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import type { Own } from './intakeKit';
import { TF } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { Run } from './intakePlan';
import { roofAt } from './intakePlan';
import { bayList } from './intakeWalls';

export interface DripRefs {
  strands: number;
  rings: number;
  wisps: number;
}

const _m = new THREE.Matrix4();

interface Family { width: number; flow: number; foam: number; items: number[] }

export function buildDrips(ctx: BuildContext, runs: Run[], mats: IntakeMats, own: Own): DripRefs {
  const rnd = ctx.rng('intake:drips');
  const dens = ctx.q.density;
  const fam: Family[] = [
    { width: 0.2, flow: 1.55, foam: 0.2, items: [] },
    { width: 0.32, flow: 1.2, foam: 0.3, items: [] },
    { width: 0.5, flow: 0.95, foam: 0.35, items: [] },
  ];
  const HEIGHT = 26;
  const rings: number[] = [];
  const curtains = ctx.layout.curtains.map((c) => c.s);
  const fm = new TF(ctx);
  const placed: number[] = [];
  let n = 0;
  for (const run of runs) {
    const bays = bayList(run);
    bays.forEach((bay, bi) => {
      if (rnd() > Math.min(1, 0.45 + dens * 0.5)) return;
      const count = rnd() < 0.3 * dens ? 2 : 1;
      for (let c = 0; c < count; c++) {
        const s = bay.a + (bay.b - bay.a) * (0.18 + rnd() * 0.64);
        // never stack with a curtain (they are seen from behind: keep 16 m before and 4 m after) and keep at most 2 per 20 m
        if (curtains.some((cs) => s > cs - 16 && s < cs + 4)) continue;
        if (placed.filter((ps) => Math.abs(ps - s) < 10).length >= 2) continue;
        placed.push(s);
        fm.set(s);
        const side = rnd() < 0.5 ? -1 : 1;
        const u = side * (9 + rnd() * 10.5);
        const roofY = fm.y + roofAt(run.shell, fm.hw, u);
        const f = fam[(bi + c + Math.floor(rnd() * 3)) % 3]!;
        const x = fm.wx(u); const z = fm.wz(u);
        f.items.push(x, roofY - 0.08, z, fm.yaw, (roofY - 0.08 - fm.y - 0.1) / HEIGHT);
        rings.push(x, fm.y + 0.14, z, 0.45 + rnd() * 0.4);
        n++;
        if (Math.abs(u) >= 17 && n % 3 === 0) ctx.mist.push({ x, y: fm.y + 0.3, z, radius: 2.2, height: 2.5, density: 0.16 });
        if (n % 5 === 0) ctx.waterfalls.push({ x, y: fm.y + 4, z, radius: 13, kind: 'waterfall' });
      }
    });
  }

  for (const f of fam) {
    if (f.items.length === 0) continue;
    const proto = ctx.fx.waterfall({ width: f.width, height: HEIGHT, steps: 1, flow: f.flow, foam: f.foam, opacity: 0.6, tint: '#cfe3ee' });
    const cnt = f.items.length / 5;
    const mesh = new THREE.InstancedMesh(proto.geometry, proto.material, cnt);
    mesh.name = 'intake:strands';
    mesh.renderOrder = proto.renderOrder;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    for (let i = 0; i < cnt; i++) {
      xf(f.items[i * 5]!, f.items[i * 5 + 1]!, f.items[i * 5 + 2]!, 1, f.items[i * 5 + 4]!, 1, f.items[i * 5 + 3]!, 0, 0, _m);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    own.obj(mesh, ctx.root);
  }

  // splash rings: merged annuli lying on the water, uv.x around, uv.y 0 (inner) .. 1 (outer)
  const seg = Math.max(8, Math.round(11 * ctx.q.detail));
  const nr = rings.length / 4;
  if (nr > 0) {
    const pos = new Float32Array(nr * (seg + 1) * 2 * 3);
    const uvs = new Float32Array(nr * (seg + 1) * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < nr; i++) {
      const x = rings[i * 4]!; const y = rings[i * 4 + 1]!; const z = rings[i * 4 + 2]!; const R = rings[i * 4 + 3]!;
      const base = i * (seg + 1) * 2;
      for (let k = 0; k <= seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        const jr = 1 + 0.12 * Math.sin(k * 2.1 + i);
        const vi = base + k * 2;
        pos.set([x + Math.cos(a) * 0.15, y, z + Math.sin(a) * 0.15], vi * 3);
        pos.set([x + Math.cos(a) * R * jr, y, z + Math.sin(a) * R * jr], (vi + 1) * 3);
        uvs.set([k / seg, 0], vi * 2);
        uvs.set([k / seg, 1], (vi + 1) * 2);
        if (k < seg) idx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
      }
    }
    const geo = own.geo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mats.foam);
    mesh.name = 'intake:splashRings';
    mesh.renderOrder = 4;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    own.obj(mesh, ctx.root);
  }

  // steam wisps: a few soft mist columns near the valve stations and the doors
  const wisps: number[] = [];
  const front = runs.find((r) => r.id === 'intake');
  if (front) {
    const spots: Array<[number, number]> = [[78, -21], [205, -21], [298, 21], [405, -21]];
    for (const [s, u] of spots) {
      fm.set(s);
      wisps.push(fm.wx(u), fm.y + 0.2, fm.wz(u));
      ctx.mist.push({ x: fm.wx(u), y: fm.y + 0.3, z: fm.wz(u), radius: 3.2, height: 5, density: 0.18 });
    }
  }
  if (wisps.length > 0) {
    const proto = ctx.fx.mist({ radius: 3.4, height: 6, density: 0.3, tint: '#cdd8de' });
    const cnt = wisps.length / 3;
    const mesh = new THREE.InstancedMesh(proto.geometry, proto.material, cnt);
    mesh.name = 'intake:wisps';
    mesh.renderOrder = proto.renderOrder;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    for (let i = 0; i < cnt; i++) {
      const sc = 0.6 + rnd() * 0.35;
      xf(wisps[i * 3]!, wisps[i * 3 + 1]!, wisps[i * 3 + 2]!, sc, sc, sc, rnd() * 6.28, 0, 0, _m);
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    own.obj(mesh, ctx.root);
  }
  return { strands: n, rings: nr, wisps: wisps.length / 3 };
}
