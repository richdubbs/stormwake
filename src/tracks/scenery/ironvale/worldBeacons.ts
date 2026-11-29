/**
 * Rotating crimson floodgate alarm beacons (#FF1A2B) on posts, service catwalks and gate houses: the dam crest and
 * blast-door aprons, the sluice #4 mouth region, the gorge (bridge flanks, CP2) and the lift portals. The gates' own four
 * beacons belong to dynamic/gates.ts.
 *
 * Per beacon: static steel + an emissive lens dome (kit), a glare billboard whose pulse follows the sweep, one pooled
 * light with a double-flash pulse and TWO opposed additive fan beams that a DynamicPart spins by rewriting instance
 * matrices (no allocation per frame).
 */
import * as THREE from 'three/webgpu';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext } from '../kit/types';
import {
  BEACON_SPIN, CRIMSON, Course, HALO_BEACON, Own, TAU, concB, emCrimson, findRim, hashN, lerp, linRgb, steelB, strut,
  strut3, yawOf, type Accum, type Site, type WorldMaterials,
} from './worldKit';

type Kind = 'post' | 'house' | 'catwalk';

interface BeaconPlan {
  s: number;
  side: -1 | 1;
  kind: Kind;
  dMin?: number;
  setback?: number;
  tier: 0 | 1;
}

const PLAN: BeaconPlan[] = [
  // blast-door aprons: gate houses flank the reservoir mouth
  { s: 497, side: -1, kind: 'house', dMin: 6, setback: 2, tier: 0 }, { s: 497, side: 1, kind: 'house', dMin: 6, setback: 2, tier: 0 },
  { s: 640, side: -1, kind: 'catwalk', tier: 1 }, { s: 805, side: 1, kind: 'post', tier: 1 },
  { s: 1030, side: -1, kind: 'post', tier: 1 }, { s: 1215, side: 1, kind: 'catwalk', tier: 1 },
  // dam crest: the spillway lip gantry (CP1) sits at s 1380
  { s: 1366, side: -1, kind: 'catwalk', dMin: 5, setback: 3, tier: 0 }, { s: 1366, side: 1, kind: 'catwalk', dMin: 5, setback: 3, tier: 0 },
  { s: 1410, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 0 }, { s: 1410, side: 1, kind: 'post', dMin: 5, setback: 3, tier: 0 },
  // sluice #4 mouth region
  { s: 1806, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 0 }, { s: 1840, side: 1, kind: 'house', dMin: 5, setback: 4, tier: 0 },
  { s: 1874, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 0 }, { s: 1840, side: -1, kind: 'catwalk', dMin: 5, setback: 3, tier: 0 },
  // gorge: flank the rail bridge, then the canyon steel arch (CP2)
  { s: 2686, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 0 }, { s: 2686, side: 1, kind: 'post', dMin: 5, setback: 3, tier: 0 },
  { s: 2874, side: -1, kind: 'catwalk', dMin: 5, setback: 3, tier: 1 }, { s: 2874, side: 1, kind: 'catwalk', dMin: 5, setback: 3, tier: 1 },
  { s: 3458, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 0 }, { s: 3458, side: 1, kind: 'post', dMin: 5, setback: 3, tier: 0 },
  { s: 3502, side: -1, kind: 'house', dMin: 5, setback: 3, tier: 0 }, { s: 3502, side: 1, kind: 'catwalk', dMin: 5, setback: 3, tier: 0 },
  // rapids and the lift portals
  { s: 3610, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 1 }, { s: 3748, side: 1, kind: 'post', dMin: 5, setback: 3, tier: 1 },
  { s: 3862, side: -1, kind: 'post', dMin: 5, setback: 3, tier: 0 }, { s: 3862, side: 1, kind: 'post', dMin: 5, setback: 3, tier: 0 },
  { s: 4640, side: -1, kind: 'catwalk', dMin: 5, setback: 3, tier: 0 }, { s: 4640, side: 1, kind: 'catwalk', dMin: 5, setback: 3, tier: 0 },
];

export interface BeaconStats {
  beacons: number;
  lights: number;
  sites: Array<{ x: number; y: number; z: number; kind: Kind; s: number; side: number }>;
}

export interface BeaconSystem {
  stats: BeaconStats;
  /** Spin the fans (zero allocation). */
  update(time: number): void;
}

const FAN_LEN = 58;

export function buildBeacons(ctx: BuildContext, course: Course, acc: Accum, mats: WorldMaterials, own: Own): BeaconSystem {
  const rng = ctx.rng('ironvale:beacons');
  const keep = Math.max(0, (ctx.q.density - 0.25) / 0.75);
  const stats: BeaconStats = { beacons: 0, lights: 0, sites: [] };
  const px: number[] = [];
  const py: number[] = [];
  const pz: number[] = [];
  const phase: number[] = [];
  const spin: number[] = [];
  let nth = 0;
  for (const plan of PLAN) {
    nth++;
    if (plan.tier === 1 && hashN(nth * 17 + 5) > keep) continue;
    const site = findRim(ctx, course, plan.s, plan.side, { dMin: plan.dMin ?? 6, setback: plan.setback ?? 3, minRise: 8, reach: 0.8 });
    if (!site || site.relief > 4) continue;
    // reduced presets: the railed gallery becomes a plain post
    const head = buildUnit(ctx, plan.kind === 'catwalk' && ctx.q.density < 0.75 ? 'post' : plan.kind, site, rng);
    acc.taken.push({ x: site.x, z: site.z, r: 7 });
    const ph = rng();
    const sp = BEACON_SPIN * lerp(0.85, 1.2, rng());
    px.push(head.x); py.push(head.y); pz.push(head.z); phase.push(ph); spin.push(sp);
    acc.halos.add(head.x, head.y, head.z, 5.5, ph, HALO_BEACON, sp, ...linRgb(CRIMSON, 2.2));
    const ph2 = ph * TAU;
    ctx.lights.add({
      x: head.x, y: head.y + 0.4, z: head.z, color: CRIMSON, intensity: 720, distance: 62, volumetric: 0.6, // sector:lights
      pulse: (t: number) => {
        const k = Math.abs(Math.sin(t * sp * 0.5 + ph2));
        return 0.14 + 0.86 * k * k * k;
      },
    });
    stats.beacons++;
    stats.lights++;
    stats.sites.push({ x: head.x, y: head.y, z: head.z, kind: plan.kind, s: plan.s, side: plan.side });
  }

  // two opposed fan beams per beacon, one instanced mesh
  const n = px.length;
  const fanGeo = own.geo(makeFanGeometry(n * 4));
  const fan = new THREE.InstancedMesh(fanGeo, mats.fanBeam, Math.max(1, n * 4));
  fan.name = 'ironvale:beaconFans';
  fan.count = n * 4;
  fan.frustumCulled = false;
  fan.castShadow = false;
  fan.receiveShadow = false;
  fan.renderOrder = 5;
  fan.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const m = new THREE.Matrix4();
  const write = (t: number): void => {
    for (let i = 0; i < n; i++) {
      const th = t * spin[i]! + phase[i]! * TAU;
      // two opposed beams, each with a wider, dimmer ghost trailing the sweep so the beam smears like light in rain
      fan.setMatrixAt(i * 4, xf(px[i]!, py[i]!, pz[i]!, 1, 1, 1, th, -0.04, 0, m));
      fan.setMatrixAt(i * 4 + 1, xf(px[i]!, py[i]!, pz[i]!, 1.35, 1.6, 1.15, th - 0.2, -0.04, 0, m));
      fan.setMatrixAt(i * 4 + 2, xf(px[i]!, py[i]!, pz[i]!, 1, 1, 1, th + Math.PI, -0.04, 0, m));
      fan.setMatrixAt(i * 4 + 3, xf(px[i]!, py[i]!, pz[i]!, 1.35, 1.6, 1.15, th + Math.PI - 0.2, -0.04, 0, m));
    }
    fan.instanceMatrix.needsUpdate = true;
  };
  write(0);
  own.add(fan, ctx.root);

  return { stats, update: (time: number) => { if (n > 0) write(time % 7200); } };
}

/** Flattened cone along local -Z (base at the origin), per-instance phase attribute for the beam shader. */
function makeFanGeometry(instances: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(5.4, 0.3, FAN_LEN, 6, 1, true);
  g.translate(0, FAN_LEN / 2, 0);
  g.rotateX(-Math.PI / 2);
  g.scale(1, 0.34, 1);
  const ph = new Float32Array(Math.max(1, instances));
  for (let i = 0; i < ph.length; i++) ph[i] = hashN(i * 3 + 1) * 6.283;
  g.setAttribute('aBeam', new THREE.InstancedBufferAttribute(ph, 1));
  // per-instance strength: the sharp beam is 1, its trailing ghost 0.35
  const fanK = new Float32Array(ph.length);
  for (let i = 0; i < fanK.length; i++) fanK[i] = i % 2 === 0 ? 1 : 0.35;
  g.setAttribute('aFan', new THREE.InstancedBufferAttribute(fanK, 1));
  g.computeBoundingSphere();
  return g;
}

/** Builds one beacon unit and returns the lens position. */
function buildUnit(ctx: BuildContext, kind: Kind, site: Site, rng: () => number): { x: number; y: number; z: number } {
  const g = steelB(ctx, site.x, site.z);
  const conc = concB(ctx, site.x, site.z);
  const yaw = yawOf(site.inX, site.inZ);
  const by = site.y;
  let hx = site.x;
  let hy: number;
  let hzz = site.z;
  const px = -site.inZ; // sideways (along the rim)
  const pz = site.inX;
  if (kind === 'house') {
    const w = 4.8;
    const d = 3.6;
    const h = 3.6;
    conc.box(xf(site.x, by + h / 2 - 0.3, site.z, w, h + 0.6, d, yaw));
    conc.box(xf(site.x, by + h + 0.2, site.z, w + 0.7, 0.4, d + 0.7, yaw));
    // steel door, louvre bank and a hazard-striped lintel on the channel face
    const fx = site.x + site.inX * (d / 2 + 0.05);
    const fz = site.z + site.inZ * (d / 2 + 0.05);
    g.box(xf(fx + px * 0.8, by + 1.1, fz + pz * 0.8, 1.2, 2.2, 0.14, yaw));
    g.box(xf(fx - px * 1.2, by + 2.0, fz - pz * 1.2, 1.1, 0.9, 0.14, yaw));
    g.box(xf(fx, by + h - 0.18, fz, w * 0.9, 0.3, 0.16, yaw));
    // service ladder on the rear wall
    const rx = site.x - site.inX * (d / 2 + 0.12);
    const rz = site.z - site.inZ * (d / 2 + 0.12);
    strut3(g, rx + px * 0.3, by, rz + pz * 0.3, rx + px * 0.3, by + h + 0.9, rz + pz * 0.3, 0.06);
    strut3(g, rx - px * 0.3, by, rz - pz * 0.3, rx - px * 0.3, by + h + 0.9, rz - pz * 0.3, 0.06);
    for (let y = by + 0.5; y < by + h + 0.6; y += 0.7) strut3(g, rx + px * 0.3, y, rz + pz * 0.3, rx - px * 0.3, y, rz - pz * 0.3, 0.04);
    const poleTop = by + h + 0.4 + 3.2;
    strut(g, site.x, by + h + 0.4, site.z, site.x, poleTop, site.z, 0.13, 0.09);
    hy = poleTop + 0.35;
  } else if (kind === 'catwalk') {
    // a railed service gallery on two concrete piers with the beacon on a mast at its outer end
    conc.box(xf(site.x, by - 0.3, site.z, 2.4, 1.2, 2.4, yaw));
    const ox = site.x + site.inX * 2.6;
    const oz = site.z + site.inZ * 2.6;
    conc.box(xf(ox, by - 0.2, oz, 1.6, 1.0, 1.6, yaw));
    g.box(xf((site.x + ox) / 2, by + 0.95, (site.z + oz) / 2, 1.6, 0.14, 4.6, yaw));
    for (const sgn of [-1, 1]) {
      const ax = (site.x + ox) / 2 + px * 0.78 * sgn;
      const az = (site.z + oz) / 2 + pz * 0.78 * sgn;
      strut3(g, ax - site.inX * 2.3, by + 1.0, az - site.inZ * 2.3, ax + site.inX * 2.3, by + 1.0, az + site.inZ * 2.3, 0.05);
      strut3(g, ax - site.inX * 2.3, by + 2.0, az - site.inZ * 2.3, ax + site.inX * 2.3, by + 2.0, az + site.inZ * 2.3, 0.05);
      for (const k of [-2.3, 0, 2.3]) strut3(g, ax + site.inX * k, by + 1.0, az + site.inZ * k, ax + site.inX * k, by + 2.0, az + site.inZ * k, 0.04);
    }
    strut(g, ox, by + 1.0, oz, ox, by + 5.6, oz, 0.12, 0.08);
    hx = ox;
    hzz = oz;
    hy = by + 5.95;
  } else {
    conc.box(xf(site.x, by - 0.3, site.z, 1.9, 1.2, 1.9, yaw));
    const hgt = 5.6 + rng() * 2.4;
    strut(g, site.x, by + 0.3, site.z, site.x, by + hgt, site.z, 0.18, 0.1);
    for (const sgn of [-1, 1]) strut3(g, site.x + px * 0.6 * sgn, by + 0.3, site.z + pz * 0.6 * sgn, site.x, by + hgt * 0.55, site.z, 0.05);
    hy = by + hgt + 0.35;
  }
  // head: drum housing, caged lens dome, cap
  g.cyl(xf(hx, hy - 0.38, hzz), 0.62, 0.55, 0.34, 6, 'bottom');
  emCrimson(ctx, hx, hzz).sphere(xf(hx, hy - 0.05, hzz, 0.5, 0.45, 0.5), 7, 2, 0, Math.PI / 2);
  g.cyl(xf(hx, hy + 0.42, hzz), 0.55, 0.14, 0.26, 6, 'top');
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + 0.4;
    strut3(g, hx + Math.cos(a) * 0.56, hy - 0.05, hzz + Math.sin(a) * 0.56, hx + Math.cos(a) * 0.2, hy + 0.42, hzz + Math.sin(a) * 0.2, 0.035);
  }
  return { x: hx, y: hy, z: hzz };
}
