/**
 * Calving Glacier (s 1256-1491): a 90 m sapphire shelf of columnar ice on the outside face of the corner, the tell that it will
 * let go, the collapse, the tidal splash and the icebergs it leaves behind.
 *
 *  - The shelf: a fractured sapphire block 90 m long, 36 m tall and 24 m deep standing 50 m over the water on the glacier face
 *    (the layout's splash point sets where). Its front is a jittered facet grid with a Voronoi crack network (exact edges).
 *  - The tell, laps 1 and 2 (world.leaderLap 1 and 2 until the trigger): the cracks glow (a slow 14 s breath, brighter as the lap-2
 *    leader nears the trigger point), the shelf creaks (a slow sway of a fraction of a degree) and ice falls from the face into the
 *    water at a rate that rises with the tell. No flashing, no sudden change: every gain is a smooth function of progress.
 *  - The collapse: world.catastrophes['calving']. Phase 1 (impactDelay seconds): the shelf slides out and topples; it lands at the
 *    splash point exactly at impact (free-fall distance over the layout's impactDelay). Phase 2: the tidal splash (glacierFx),
 *    the shelf plunges and is gone, and five icebergs (the layout's catastrophe-gated obstacles) stand in the corner from then on.
 * Nothing here hard-codes the berg or splash positions: the layout's obstacles and catastrophe define them.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../core/contracts';
import { FROST_CATASTROPHE } from '../../layouts/frostmaw/landmarks';
import { FloatSet } from '../dynamic/floating';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { segment, voronoiEdges } from './fjord';
import { newUniform } from '../ironvale/gorgeFx';
import { buildSplash } from './glacierFx';
import { PAL, Owned, TAU, clamp01, mainFrame, scaled, shared, smooth01, worldMesh } from './kit';
import { crystal, icicle, lamp, wallPoint } from './props';
import { T, type Node } from '../../../rendering/vfx/tsl';

const SHELF = { length: 90, height: 36, depth: 24, over: 50, face: 14 } as const;
/** Slide of the shelf toward the water while it falls (m) and its topple angle at impact (rad). */
const FALL = { slide: 20, pitch: 0.72 } as const;

/** Fastest the cracks' glow and the shelf lamp change (per second): the tell and the collapse are ramps, never steps. */
export const GLOW_SLEW_PER_S = 1.0;
export const LAMP_SLEW_PER_S = 0.6;
const slew = (cur: number, target: number, max: number): number => cur + Math.max(-max, Math.min(max, target - cur));

export interface GlacierStats { shelfLength: number; bergs: number; crackSegments: number }
let last: GlacierStats = { shelfLength: SHELF.length, bergs: 0, crackSegments: 0 };
export const glacierStats = (): GlacierStats => last;

/** Rough facets of the shelf front: always at or beyond the core's face (never inside it). */
const facet = (x: number, y: number): number => 0.3 + 0.8 * (0.5 + 0.5 * Math.sin(x * 0.31 + y * 0.2)) + 0.6 * (0.5 + 0.5 * Math.sin(x * 0.77 - y * 0.5 + 1.3));

function shelfGeometry(rnd: () => number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const L = SHELF.length; const H = SHELF.height; const D = SHELF.depth; const F = SHELF.face;
  g.box(xf(0, H / 2, F - D / 2, L, H, D));
  const cols = 31; const rows = 9;
  const pts = new Float32Array(rows * cols * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = -L / 2 + (c / (cols - 1)) * L;
      const y = (r / (rows - 1)) * H;
      const k = (r * cols + c) * 3;
      pts[k] = x; pts[k + 1] = y; pts[k + 2] = F + 0.05 + facet(x, y);
    }
  }
  g.grid(rows, cols, pts, {});
  // serac spires on top and a few shoulders at the base
  for (let i = 0; i < 9; i++) {
    const x = -L / 2 + 4 + (i / 8) * (L - 8) + (rnd() - 0.5) * 3;
    crystal(g, x, H - 1, F - 6 - rnd() * 6, 2 + rnd() * 2.6, 8 + rnd() * 10, (rnd() - 0.5), 0.6 + rnd(), 0.05 + rnd() * 0.18, 6);
  }
  return g.build(false);
}

function crackGeometry(seeds: Array<{ x: number; y: number }>): { geo: THREE.BufferGeometry; segments: number } {
  const g = new GeoBuilder();
  let n = 0;
  const L = SHELF.length; const H = SHELF.height; const F = SHELF.face;
  const at = (px: number, py: number): [number, number, number] => [px - L / 2, py, F + 0.05 + facet(px - L / 2, py) + 0.2];
  for (const [x0, y0, x1, y1] of voronoiEdges(seeds, L, H)) {
    const pieces = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 6));
    for (let k = 0; k < pieces; k++) {
      const a = at(x0 + ((x1 - x0) * k) / pieces, y0 + ((y1 - y0) * k) / pieces);
      const b = at(x0 + ((x1 - x0) * (k + 1)) / pieces, y0 + ((y1 - y0) * (k + 1)) / pieces);
      segment(g, a[0], a[1], a[2], b[0], b[1], b[2], 0.42);
      n++;
    }
  }
  return { geo: g.build(false), segments: n };
}

function bergGeometry(R: number, H: number, rnd: () => number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  crystal(g, 0, -4, 0, R * 0.92, H * 1.35 + 4, (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4, 0.03 + rnd() * 0.07, 6);
  const sat = 4 + Math.floor(rnd() * 2);
  for (let i = 0; i < sat; i++) {
    const a = (i / sat) * TAU + rnd() * 0.5;
    const rr = R * (0.5 + rnd() * 0.25);
    crystal(g, Math.cos(a) * rr, -3, Math.sin(a) * rr, R * (0.38 + rnd() * 0.2), H * (0.45 + rnd() * 0.5) + 3, Math.cos(a), Math.sin(a), 0.1 + rnd() * 0.28, 5);
  }
  return g.build(false);
}

function crackMaterial(gain: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:cracks';
  const c = new THREE.Color(PAL.lanternCore);
  const k: Node = gain as unknown as Node;
  m.colorNode = T.vec3(c.r, c.g, c.b).mul(k);
  return m;
}

export const buildFrostmawGlacier: SceneryModule = (ctx) => {
  const cat = ctx.layout.catastrophes.find((c) => c.id === FROST_CATASTROPHE.id);
  const side = 1 as const;
  const s0 = FROST_CATASTROPHE.splashS;
  const owned = new Owned();
  const rnd = ctx.rng('glacier');
  const mats = shared(ctx);

  // ── the glacier face: tall columns of sapphire ice around the shelf, hanging fangs over the corner
  const faceFrom = s0 - 112; const faceTo = s0 + 98;
  for (let s = faceFrom; s < faceTo; s += 9 + rnd() * 3) {
    if (Math.abs(s - s0) < SHELF.length / 2 + 6) continue;
    const w = wallPoint(ctx, s, side, 2);
    if (!w) continue;
    const r = 4.5 + rnd() * 3.5;
    crystal(ctx.kit.custom(mats.sapphire, w.x, w.z, false), w.x - w.nx * 3.5, w.y - 2, w.z - w.nz * 3.5, r, 60 + rnd() * 70, w.nx, w.nz, 0.02 + rnd() * 0.05, 6);
  }
  const fangs = scaled(ctx, 34, 8);
  for (let i = 0; i < fangs; i++) {
    const s = faceFrom + 8 + rnd() * (faceTo - faceFrom - 16);
    const w = wallPoint(ctx, s, side, 52 + rnd() * 26);
    if (!w) continue;
    icicle(ctx.kit.custom(mats.sapphire, w.x, w.z, false), w.x + w.nx * 0.6, w.y, w.z + w.nz * 0.6, 0.8 + rnd() * 1.4, 9 + rnd() * 16, 6);
  }

  // ── the shelf (a dynamic group) and its cracks
  const anchor = wallPoint(ctx, s0, side, SHELF.over);
  const water = mainFrame(ctx, s0, 0, 0).cy;
  const shelf = new THREE.Group();
  shelf.name = 'frostmaw:shelf';
  const gain = newUniform(0.3);
  const seeds: Array<{ x: number; y: number }> = [];
  const nSeeds = 16;
  for (let i = 0; i < nSeeds; i++) seeds.push({ x: rnd() * SHELF.length, y: rnd() * SHELF.height });
  let crackSegments = 0;
  let toward = { x: 0, z: 1 };
  let tangent = { x: 1, z: 0 };
  let yaw = 0;
  if (anchor) {
    toward = { x: anchor.nx, z: anchor.nz };
    yaw = Math.atan2(anchor.nx, anchor.nz);
    tangent = { x: -Math.sin(anchor.yaw), z: -Math.cos(anchor.yaw) };
    const body = new THREE.Mesh(owned.own(shelfGeometry(rnd)), mats.sapphire);
    body.name = 'frostmaw:shelfBody';
    body.userData.noMerge = true;
    body.frustumCulled = false;
    const cr = crackGeometry(seeds);
    crackSegments = cr.segments;
    const cracks = new THREE.Mesh(owned.own(cr.geo), owned.own(crackMaterial(gain)));
    cracks.name = 'frostmaw:shelfCracks';
    cracks.userData.noMerge = true;
    cracks.frustumCulled = false;
    shelf.add(body, cracks);
    shelf.position.set(anchor.x, anchor.y, anchor.z);
    shelf.rotation.set(0, yaw, 0, 'YXZ');
    owned.add(ctx.root, shelf);
  }

  // a cyan work-light of the shelf (the tell lights the corner), steady apart from the slow breath
  const lampState = { k: 0.42 };
  if (anchor) {
    const lx = anchor.x + toward.x * (SHELF.face + 6); const lz = anchor.z + toward.z * (SHELF.face + 6);
    lamp(ctx, lx, anchor.y + SHELF.height * 0.5, lz, PAL.iceGlow, 1500, 120, rnd, {
      spot: aimSpot(lx, anchor.y + SHELF.height * 0.5, lz, anchor.x, anchor.y + SHELF.height * 0.45, anchor.z, 0.55, 0.5),
      pulse: () => lampState.k, volumetric: 0.6,
    });
  }

  // ── ice that falls from the face (the tell): an instanced cloud of chunks
  const nChunks = scaled(ctx, 26, 8);
  const chunkGeo = owned.own(new THREE.IcosahedronGeometry(1, 0));
  const chunks = new THREE.InstancedMesh(chunkGeo, mats.sapphire, nChunks);
  chunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  chunks.frustumCulled = false;
  chunks.count = nChunks;
  worldMesh(ctx, owned, chunks, 'frostmaw:iceFall', { cull: 700 });
  const ch = { off: new Float32Array(nChunks), per: new Float32Array(nChunks), h0: new Float32Array(nChunks), ox: new Float32Array(nChunks), oz: new Float32Array(nChunks), size: new Float32Array(nChunks), gate: new Float32Array(nChunks) };
  for (let i = 0; i < nChunks; i++) {
    ch.off[i] = rnd() * 20; ch.per[i] = 6 + rnd() * 8; ch.h0[i] = 22 + rnd() * 30; ch.size[i] = 0.5 + rnd() * 1.2; ch.gate[i] = (i + 0.5) / nChunks;
    const along = (rnd() - 0.5) * (SHELF.length - 8);
    const out = SHELF.face + 1 + rnd() * 5;
    ch.ox[i] = tangent.x * along + toward.x * out; ch.oz[i] = tangent.z * along + toward.z * out;
  }

  // ── the splash and the icebergs
  const splashAt = cat ? { x: cat.x, y: cat.y, z: cat.z } : (() => { const f = mainFrame(ctx, s0, FROST_CATASTROPHE.splashU, 0); return { x: f.x, y: f.cy, z: f.z }; })();
  const splash = buildSplash(ctx, owned, splashAt, yaw);
  lamp(ctx, splashAt.x, splashAt.y + 18, splashAt.z, PAL.lanternCore, 1400, 130, rnd, { pulse: () => splash.glow.value * 0.9, volumetric: 0.4 });

  const bergDefs = ctx.layout.obstacles.filter((o) => o.catastrophe === FROST_CATASTROPHE.id);
  const bergs: Array<{ group: THREE.Group; x: number; y: number; z: number; ph: number }> = [];
  const gate = { on: 0 };
  const fl = new FloatSet(ctx, Math.max(1, bergDefs.length));
  bergDefs.forEach((o, i) => {
    const f = ctx.frame(o.branch, o.s, o.u, o.h ?? 0);
    const r = ctx.rng(`berg:${i}`);
    const group = new THREE.Group();
    group.name = `frostmaw:berg${i}`;
    group.position.set(f.x, f.y, f.z);
    group.visible = false;
    const body = new THREE.Mesh(owned.own(bergGeometry(o.radius, o.height, r)), mats.sapphire);
    body.name = `frostmaw:bergBody${i}`;
    body.userData.noMerge = true;
    body.frustumCulled = false;
    const beaconMat = owned.own(new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(PAL.blazeHot).multiplyScalar(3) }));
    const beacon = new THREE.Mesh(owned.own(new THREE.SphereGeometry(0.5, 8, 6)), beaconMat);
    beacon.name = `frostmaw:bergBeacon${i}`;
    beacon.position.set(0, o.height * 1.28 + 0.6, 0);
    beacon.userData.noMerge = true;
    group.add(body, beacon);
    owned.add(ctx.root, group);
    fl.set(i, o, f.x, f.y, f.z);
    bergs.push({ group, x: f.x, y: f.y, z: f.z, ph: r() * TAU });
    lamp(ctx, f.x, f.y + o.height * 1.28 + 1.4, f.z, PAL.blaze, 320, 52, rnd, { pulse: () => gate.on, volumetric: 0.3 });
    lamp(ctx, f.x, f.y + o.height * 0.5, f.z, PAL.iceGlow, 260, 36, rnd, { pulse: () => gate.on, volumetric: 0.1 });
  });
  last = { shelfLength: SHELF.length, bergs: bergs.length, crackSegments };

  // idle chunks wait (invisibly small) under the shelf, so the instance bounds the budget pass reads sit on the course
  const hideX = anchor ? anchor.x : splashAt.x; const hideY = anchor ? anchor.y - 30 : splashAt.y; const hideZ = anchor ? anchor.z : splashAt.z;
  for (let i = 0; i < nChunks; i++) chunks.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(hideX, hideY, hideZ), new THREE.Quaternion(), new THREE.Vector3(0.001, 0.001, 0.001)));
  chunks.instanceMatrix.needsUpdate = true;

  // ── per frame
  let catIndex = cat ? ctx.layout.catastrophes.indexOf(cat) : -1;
  const eu = new THREE.Euler(); const m4 = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3();
  let acc = 1;
  const part: DynamicPart = {
    update(dt, time, _camera, world: WorldState | null) {
      // read the catastrophe
      let mode: 0 | 1 | 2 = 0; let tau = 0; let tImp = -1; let D = cat ? Math.max(0.5, cat.impactDelay) : 3.2;
      if (world) {
        let c: CatastropheRuntime | undefined = catIndex >= 0 ? world.catastrophes[catIndex] : undefined;
        if (!c || c.id !== FROST_CATASTROPHE.id) {
          c = undefined;
          for (let n = 0; n < world.catastrophes.length; n++) if (world.catastrophes[n]!.id === FROST_CATASTROPHE.id) { c = world.catastrophes[n]; catIndex = n; break; }
        }
        if (c && c.phase !== 0) {
          const d = c.impactAt - c.triggeredAt;
          D = d > 0.2 ? d : D;
          if (c.phase === 1) { mode = 1; tau = clamp01((world.time - c.triggeredAt) / D); } else { mode = 2; tImp = Math.max(0, world.time - c.impactAt); tau = 1; }
        }
      }
      // the tell: 0 before lap 1 / after the collapse, rising through lap 2 toward the trigger point
      let tell = 0.14;
      if (world && mode === 0) {
        if (world.leaderLap >= 2) tell = 0.3 + 0.7 * smooth01((world.leaderMainS - 500) / (FROST_CATASTROPHE.triggerS - 500));
        if (world.leaderLap >= 3) tell = 0;
      } else if (mode !== 0) tell = 0;
      const breath = 0.5 + 0.5 * Math.sin((time * TAU) / 14);
      // glow targets, slew-limited: a change of mode (the lap, the trigger, the impact) is a ramp of about a second, never a step
      const gainTarget = mode === 0 ? 0.25 + 0.55 * tell * (0.65 + 0.35 * breath) : mode === 1 ? 0.8 + 0.9 * smooth01(tau / 0.5) : 0.4 * (1 - smooth01(tImp / 3));
      const lampTarget = mode === 0 ? 0.35 + 0.5 * tell * (0.7 + 0.3 * breath) : mode === 1 ? 0.9 : 0.3;
      const step = Math.min(dt, 0.1);
      gain.value = slew(gain.value, gainTarget, step * GLOW_SLEW_PER_S);
      lampState.k = slew(lampState.k, lampTarget, step * LAMP_SLEW_PER_S);

      // the shelf
      if (anchor) {
        let slide = 0; let drop = 0; let pitch = 0; let visible = true;
        if (mode === 0) {
          pitch = 0.0026 * tell * Math.sin(time * 0.9 + 0.6) + 0.0012 * tell * Math.sin(time * 1.7);
        } else if (mode === 1) {
          slide = FALL.slide * Math.pow(tau, 1.5); drop = SHELF.over * tau * tau; pitch = FALL.pitch * Math.pow(tau, 2.2);
        } else {
          const k = smooth01(tImp / 1.8);
          slide = FALL.slide + 5 * k; drop = SHELF.over + 24 * k; pitch = FALL.pitch + 0.5 * k; visible = tImp < 1.9;
        }
        shelf.visible = visible;
        shelf.position.set(anchor.x + toward.x * slide, anchor.y - drop, anchor.z + toward.z * slide);
        shelf.rotation.set(pitch, yaw, 0, 'YXZ');
      }

      // the splash
      splash.update(mode, tImp);

      // icebergs: only after the calving
      gate.on = mode === 2 ? smooth01(tImp / 1.2) : 0;
      for (let i = 0; i < bergs.length; i++) {
        const b = bergs[i]!;
        const on = mode === 2;
        if (b.group.visible !== on) b.group.visible = on;
        if (on) {
          // they bob on the swell and roll a couple of degrees, slowly
          b.group.position.y = b.y + fl.clamped(i, time) - 1.4 * (1 - smooth01(tImp / 2.5));
          b.group.rotation.set(0.025 * Math.sin(time * 0.5 + b.ph), b.ph, 0.03 * Math.sin(time * 0.43 + b.ph * 1.7), 'YXZ');
        }
      }

      // falling ice of the tell
      acc += dt;
      if (acc < 1 / 30) return;
      acc = 0;
      const active = anchor !== null && mode === 0 ? tell : 0;
      for (let i = 0; i < nChunks; i++) {
        let on = false;
        if (anchor && active > 0 && ch.gate[i]! < active) {
          const per = ch.per[i]!;
          const tt = (time + ch.off[i]!) % per;
          const fall = Math.sqrt((2 * ch.h0[i]!) / 9.81);
          if (tt < fall) {
            on = true;
            const y = ch.h0[i]! - 4.9 * tt * tt;
            p.set(anchor.x + ch.ox[i]! + toward.x * tt * 0.6, water + y, anchor.z + ch.oz[i]! + toward.z * tt * 0.6);
            eu.set(tt * 1.7 + i, tt * 1.1, 0);
            q.setFromEuler(eu);
            const k = ch.size[i]!;
            sc.set(k, k * 0.8, k);
          }
        }
        if (!on) { p.set(hideX, hideY, hideZ); sc.set(0.001, 0.001, 0.001); q.identity(); }
        chunks.setMatrixAt(i, m4.compose(p, q, sc));
      }
      chunks.instanceMatrix.needsUpdate = true;
    },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
