/**
 * Grotto Vault: god-rays. For every skylight in the cave roof:
 *   - thin cyan-white light shafts (own additive material, density fading near the camera) from the roof hole down to the
 *     water: soft body, hot core and streaks, merged into ONE mesh; all leaning the same way, away from the sun (Solaris sun: azimuth 145, elevation 26 deg, steepened
 *     to LEAN so the shaft still lands inside the 30 m wide lane: a true 26 deg shaft would hit the far wall)
 *   - a bright pool of light + halo as additive discs just above the water
 *   - drifting dust motes inside the shaft (billboards animated in the vertex stage from the shared time)
 *   - a point light below the hole and a light-catching mist volume
 * plus a small cloud of golden motes rising around the Apex Gold Core (branch s 300) so the pickup glints in the dark.
 */
import * as THREE from 'three/webgpu';
import { aimSpot } from '../kit/types'; // sector:lights
import type { GrottoCtx } from './grotto';
import { buildMotes, createShaftMaterial, GLOW_HALO, GLOW_POOL, GLOW_SKY, type MoteSpec } from './grottoGlow';
import { bake } from './grottoKit';

const DEG = Math.PI / 180;
/** Solaris catalog sun (trackCatalog.ts): used only for the lean DIRECTION. */
const SUN_AZ = 145 * DEG;
/** How far the shafts lean from vertical (the sun itself is 64 deg from vertical). */
const LEAN = 11 * DEG;

const _Y = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

/** One open shaft cylinder from the water (uv.y = 0) up to the roof hole (uv.y = 1), with a baked strength. */
interface Shaft { mesh: THREE.Mesh; gain: number }
function shaft(rBottom: number, rTop: number, len: number, seg: number, x: number, y: number, z: number, gain: number): Shaft {
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, seg, 1, true);
  g.translate(0, len / 2, 0);
  const mesh = new THREE.Mesh(g);
  mesh.position.set(x, y, z);
  mesh.quaternion.copy(_q);
  return { mesh, gain };
}

export function buildRays(G: GrottoCtx): void {
  const { ctx, own, cave, glow, uTime } = G;
  const rnd = ctx.rng('grotto:rays');
  const sky = ctx.terrain.skylights.filter((k) => k.tunnel === cave.shell.index);
  const awayX = -Math.sin(SUN_AZ);
  const awayZ = Math.cos(SUN_AZ);
  const motes: MoteSpec[] = [];
  const shafts: Shaft[] = [];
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
    const seg = Math.max(6, Math.round(10 * ctx.q.detail));
    // thin cyan-white shafts: a soft body a little narrower than the hole, a hotter core and a few streaks around it
    shafts.push(shaft(r * 0.85, r * 0.68, L, seg, bx, by, bz, 0.5));
    shafts.push(shaft(r * 0.34, r * 0.27, L, seg, bx, by, bz, 0.95));
    const ns = Math.max(2, Math.round(4 * ctx.q.density));
    for (let i = 0; i < ns; i++) {
      const a = rnd() * Math.PI * 2;
      const rr = r * (0.35 + rnd() * 0.55);
      const len = L * (0.72 + rnd() * 0.28);
      shafts.push(shaft(0.22 + rnd() * 0.22, 0.16, len, 6, bx + Math.cos(a) * rr, by, bz + Math.sin(a) * rr, 0.42 + rnd() * 0.2));
    }
    // a visible disc of daylight at the clifftop opening (seen up the funnel): `mouth` is the funnel radius at the top
    const mouthR = (k.mouth ?? r * 2.4) * 0.85;
    glow.disc(k.x, k.yTop - 1.2, k.z, 1, 0, mouthR, mouthR, GLOW_SKY, '#b8e8ff', 2.6);
    glow.disc(k.x, k.yTop - 1.1, k.z, 1, 0, mouthR * 0.45, mouthR * 0.45, GLOW_SKY, '#ffffff', 1.6);

    // pool of light on the water + halo (additive discs 7 cm above the surface)
    glow.disc(bx, water + 0.07, bz, f.tx, f.tz, r * 2.1, r * 1.7, GLOW_POOL, '#d6f8ff', 2.3);
    glow.disc(bx, water + 0.06, bz, f.tx, f.tz, r * 4.4, r * 3.6, GLOW_HALO, '#7fe6ee', 0.65);
    glow.disc(bx, water + 0.05, bz, f.tx, f.tz, r * 1.1, r * 0.9, GLOW_POOL, '#ffffff', 1.4);

    motes.push({
      ax: bx, ay: by, az: bz, dx: k.x - bx, dy: topY - by, dz: k.z - bz, radius: r * 0.95,
      count: Math.round(80 * ctx.q.density), size: [0.05, 0.14], color: '#d6f3ff', speed: 0.007,
    });

    ctx.lights.add({ x: bx, y: water + 5, z: bz, color: '#fff0cc', intensity: 650, distance: 40 });
    // sector:lights: the god-ray itself, a narrow SpotLight in the roof hole along the fx shaft's lean (down and away
    // from the sun). Half angle = the shaft radius over the drop (8-12 deg); ~1800 cd puts E ~ 2 on the pool.
    ctx.lights.add({
      x: k.x, y: topY, z: k.z, color: '#fff0cc', intensity: 1800, distance: Math.max(40, H + 15),
      spot: aimSpot(k.x, topY, k.z, bx, by, bz, Math.min(0.3, Math.max(0.14, Math.atan((r * 1.25) / H))), 0.5),
      volumetric: 1,
    });
    ctx.mist.push({ x: bx, y: water, z: bz, radius: r * 3.4, height: 8, density: 0.12 });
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

  // every shaft of the cave is ONE mesh with ONE material (aGain = strength); the temporary cylinders are disposed here
  if (shafts.length > 0) {
    const g = bake(shafts.map((sh) => sh.mesh));
    if (g) {
      const gains: number[] = [];
      for (const sh of shafts) {
        const n = sh.mesh.geometry.getAttribute('position').count;
        for (let i = 0; i < n; i++) gains.push(sh.gain);
        sh.mesh.geometry.dispose();
      }
      g.setAttribute('aGain', new THREE.Float32BufferAttribute(gains, 1));
      const mesh = new THREE.Mesh(g, own.material(createShaftMaterial(uTime)));
      mesh.name = 'grotto-shafts';
      mesh.renderOrder = 4;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData['nonSolid'] = true;
      own.mesh(mesh, ctx.root);
    }
  }

  const mo = buildMotes(motes, ctx.rng('grotto:motes'), uTime);
  if (mo) {
    own.material(mo.material);
    own.mesh(mo.mesh, ctx.root);
  }
}
