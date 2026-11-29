/**
 * Grotto Vault: god-rays. For every skylight in the cave roof:
 *   - a soft fx.beam shaft from the roof hole down to the water, a brighter core and (merged across skylights) thin
 *     streak shafts; all leaning the same way, away from the sun (Solaris sun: azimuth 145, elevation 26 deg, steepened
 *     to LEAN so the shaft still lands inside the 30 m wide lane: a true 26 deg shaft would hit the far wall)
 *   - a bright pool of light + halo as additive discs just above the water
 *   - drifting dust motes inside the shaft (billboards animated in the vertex stage from the shared time)
 *   - a point light below the hole and a light-catching mist volume
 * plus a small cloud of golden motes rising around the Apex Gold Core (branch s 300) so the pickup glints in the dark.
 */
import * as THREE from 'three/webgpu';
import { aimSpot } from '../kit/types'; // sector:lights
import type { GrottoCtx } from './grotto';
import { buildMotes, GLOW_HALO, GLOW_POOL, type MoteSpec } from './grottoGlow';
import { bake } from './grottoKit';

const DEG = Math.PI / 180;
/** Solaris catalog sun (trackCatalog.ts): used only for the lean DIRECTION. */
const SUN_AZ = 145 * DEG;
/** How far the shafts lean from vertical (the sun itself is 64 deg from vertical). */
const LEAN = 11 * DEG;

const _Y = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

/** An 8-sided shaft of the same radii as an fx.beam geometry (fx keeps and disposes the original). Only feeds `bake`. */
function streakGeometry(src: THREE.CylinderGeometry, len: number): THREE.BufferGeometry {
  const p = src.parameters;
  const g = new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, len, 8, 1, true);
  g.translate(0, len / 2, 0);
  return g;
}

export function buildRays(G: GrottoCtx): void {
  const { ctx, own, cave, glow, uTime } = G;
  const rnd = ctx.rng('grotto:rays');
  const sky = ctx.terrain.skylights.filter((k) => k.tunnel === cave.shell.index);
  const awayX = -Math.sin(SUN_AZ);
  const awayZ = Math.cos(SUN_AZ);
  const motes: MoteSpec[] = [];
  const streaks: THREE.Mesh[] = [];
  const bodies: THREE.Mesh[] = [];
  const cores: THREE.Mesh[] = [];
  const dirs = new THREE.Vector3();

  for (const k of sky) {
    // nearest cave station: water level and the way along the cave
    let best = cave.s0;
    let bd = Infinity;
    for (let s = cave.s0; s <= cave.s1; s += 2) {
      const f = ctx.frame(cave.branch, s, 0, 0);
      const d = Math.hypot(f.cx - k.x, f.cz - k.z);
      if (d < bd) { bd = d; best = s; }
    }
    const f = ctx.frame(cave.branch, best, 0, 0);
    const water = f.y;
    const topY = k.yRoof + 0.4;
    const H = topY - water;
    const off = H * Math.tan(LEAN);
    const bx = k.x + awayX * off;
    const bz = k.z + awayZ * off;
    const by = water + 0.02;
    dirs.set(k.x - bx, topY - by, k.z - bz);
    const L = dirs.length();
    dirs.multiplyScalar(1 / L);
    _q.setFromUnitVectors(_Y, dirs);

    const r = k.radius;
    const place = (mesh: THREE.Mesh, ox = 0, oz = 0): THREE.Mesh => {
      mesh.position.set(bx + ox, by, bz + oz);
      mesh.quaternion.copy(_q);
      mesh.userData['nonSolid'] = true;
      return mesh;
    };
    // wide soft body + hotter core
    bodies.push(place(ctx.fx.beam({ radiusBottom: r * 1.2, radiusTop: r * 0.96, height: L, color: '#ffeec2', intensity: 1.15, flicker: 0.1 })));
    cores.push(place(ctx.fx.beam({ radiusBottom: r * 0.6, radiusTop: r * 0.5, height: L, color: '#fff7de', intensity: 1.5, flicker: 0.16 })));
    // streaks (merged below): thin shafts around the main one, slightly different lean and length
    const ns = Math.max(2, Math.round(3 * ctx.q.density));
    for (let i = 0; i < ns; i++) {
      const a = rnd() * Math.PI * 2;
      const rr = r * (0.5 + rnd() * 0.7);
      const len = L * (0.7 + rnd() * 0.3);
      const sx = bx + Math.cos(a) * rr;
      const sz = bz + Math.sin(a) * rr;
      const m = ctx.fx.beam({ radiusBottom: 0.45 + rnd() * 0.35, radiusTop: 0.35, height: len, color: '#ffeec8', intensity: 0.9, flicker: 0.2 });
      // cheap 8-sided shaft with the same uv layout as fx.beam (uv.y: 0 at the base, 1 at the top), the fx material is shared
      m.geometry = streakGeometry(m.geometry as THREE.CylinderGeometry, len);
      m.position.set(sx, by, sz);
      m.quaternion.copy(_q);
      streaks.push(m);
    }

    // pool of light on the water + halo (additive discs 7 cm above the surface)
    glow.disc(bx, water + 0.07, bz, f.tx, f.tz, r * 2.1, r * 1.7, GLOW_POOL, '#fff0c4', 2.3);
    glow.disc(bx, water + 0.06, bz, f.tx, f.tz, r * 4.2, r * 3.4, GLOW_HALO, '#ffe6a8', 0.55);
    glow.disc(bx, water + 0.05, bz, f.tx, f.tz, r * 1.1, r * 0.9, GLOW_POOL, '#ffffff', 1.4);

    motes.push({
      ax: bx, ay: by, az: bz, dx: k.x - bx, dy: topY - by, dz: k.z - bz, radius: r * 0.95,
      count: Math.round(80 * ctx.q.density), size: [0.05, 0.14], color: '#ffe8b4', speed: 0.007,
    });

    ctx.lights.add({ x: bx, y: water + 5, z: bz, color: '#fff0cc', intensity: 650, distance: 40 });
    // sector:lights: the god-ray itself, a narrow SpotLight in the roof hole along the fx shaft's lean (down and away
    // from the sun). Half angle = the shaft radius over the drop (8-12 deg); ~1800 cd puts E ~ 2 on the pool.
    ctx.lights.add({
      x: k.x, y: topY, z: k.z, color: '#fff0cc', intensity: 1800, distance: Math.max(40, H + 15),
      spot: aimSpot(k.x, topY, k.z, bx, by, bz, Math.min(0.3, Math.max(0.14, Math.atan((r * 1.25) / H))), 0.5),
      volumetric: 1,
    });
    ctx.mist.push({ x: bx, y: water, z: bz, radius: r * 3.4, height: 8, density: 0.3 });
  }

  // golden glints around the Apex Gold Core (branch s 300)
  const core = ctx.layout.pickups.find((p) => p.branch === cave.branch && p.kind === 'gold');
  if (core) {
    const f = ctx.frame(cave.branch, core.s, core.u, 0);
    motes.push({
      ax: f.x, ay: f.y + 0.3, az: f.z, dx: 0, dy: 7, dz: 0, radius: 2.4, count: Math.round(46 * ctx.q.density),
      size: [0.05, 0.12], color: '#ffd35a', speed: 0.03,
    });
  }

  // beams of one kind share an fx material: merge them (both skylights) into one draw each
  for (const [name, group] of [['grotto-beams', bodies], ['grotto-cores', cores], ['grotto-streaks', streaks]] as const) {
    const g = bake(group);
    if (!g) continue;
    const mesh = new THREE.Mesh(g, group[0]!.material);
    mesh.name = name;
    mesh.renderOrder = 4;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData['nonSolid'] = true;
    own.mesh(mesh, ctx.root);
  }

  const mo = buildMotes(motes, ctx.rng('grotto:motes'), uTime);
  if (mo) {
    own.material(mo.material);
    own.mesh(mo.mesh, ctx.root);
  }
}
