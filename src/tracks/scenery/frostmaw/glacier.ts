/**
 * Calving Glacier (s 1256-1491): a hanging wall of serac on the outside face of the corner, the tell that it will let go, the
 * collapse into tumbling blocks, the tidal splash and the icebergs it leaves behind.
 *
 *  - The face round it: broken glacier columns of very different width, height and tilt packed against the wall (the course's
 *    stratified glacier ice, snow on every ledge of them), with a few clear blue pinnacles and clusters of hanging fangs.
 *  - The shelf: some forty broken blocks of serac 90 m long, 36 m tall and 24 m deep standing 50 m over the water (the layout's
 *    splash point sets where): an overhang of uneven courses with a ragged foot and a broken crown, snow on its tops, and a long
 *    blue fracture line where it is parting from the glacier.
 *  - The tell, laps 1 and 2 (world.leaderLap 1 and 2 until the trigger): the fracture glows (a slow 14 s breath, brighter as the
 *    lap-2 leader nears the trigger point), the shelf creaks (a slow sway of a fraction of a degree) and ice falls from the face
 *    into the water at a rate that rises with the tell. No flashing, no sudden change: every gain is a smooth function of progress.
 *  - The collapse: world.catastrophes['calving']. Phase 1 (impactDelay seconds): the shelf slides out and falls, its blocks
 *    parting and turning as it goes; it lands at the splash point exactly at impact (free-fall distance over the layout's
 *    impactDelay). Phase 2: the tidal splash (glacierFx), the blocks plunge and are gone, and five icebergs (the layout's
 *    catastrophe-gated obstacles) stand in the corner from then on.
 * Nothing here hard-codes the berg or splash positions: the layout's obstacles and catastrophe define them.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../core/contracts';
import { T, type Node } from '../../../rendering/vfx/tsl';
import { FROST_CATASTROPHE } from '../../layouts/frostmaw/landmarks';
import { FloatSet } from '../dynamic/floating';
import { newUniform } from '../ironvale/gorgeFx';
import { GeoBuilder } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { segment } from './fjord';
import { buildSplash } from './glacierFx';
import { PAL, Owned, TAU, clamp01, mainFrame, scaled, shared, smooth01, worldMesh } from './kit';
import { lantern } from './lantern';
import { foamPadMaterial, namePaintIndex, paintIndex, seracMaterial } from './materials';
import { PadBatch, waterAt } from './gameplay/curtains';
import { lamp, wallPoint } from './props';
import { floeSlab, icicleAt, shard } from './shapes';
import { sharedOf } from './secrets/kit';
import { openings } from './terrainStyle';

const SHELF = { length: 90, height: 36, depth: 24, over: 50, face: 14 } as const;
/** Slide of the shelf toward the water while it falls (m) and its topple angle at impact (rad). */
const FALL = { slide: 20, pitch: 0.5 } as const;

/** Fastest the cracks' glow and the shelf lamp change (per second): the tell and the collapse are ramps, never steps. */
export const GLOW_SLEW_PER_S = 1.0;
export const LAMP_SLEW_PER_S = 0.6;
const slew = (cur: number, target: number, max: number): number => cur + Math.max(-max, Math.min(max, target - cur));

export interface GlacierStats { shelfLength: number; bergs: number; crackSegments: number }
let last: GlacierStats = { shelfLength: SHELF.length, bergs: 0, crackSegments: 0 };
export const glacierStats = (): GlacierStats => last;

/** One block of the shelf: where it stands in the shelf's frame, how it sits, and how it flies apart. */
interface Block { x: number; y: number; z: number; w: number; h: number; d: number; /** quarter turns of the one block shape */ turn: number; yaw: number; lean: number; roll: number; delay: number; vx: number; vz: number; vy: number; rx: number; rz: number }

/**
 * The overhang as broken courses of serac of very different sizes, each course standing further out than the one below (so the
 * face hangs), a ragged undercut foot, a heavy mass behind set into the wall and a broken crown.
 */
function layoutBlocks(rnd: () => number): Block[] {
  const out: Block[] = [];
  const L = SHELF.length; const H = SHELF.height; const F = SHELF.face;
  const block = (x: number, y: number, z: number, w: number, h: number, d: number, tilt = 1): void => {
    out.push({
      x, y, z, w, h, d, turn: Math.floor(rnd() * 4), yaw: (rnd() - 0.5) * 0.85 * tilt, lean: (rnd() - 0.5) * 0.2 * tilt, roll: (rnd() - 0.5) * 0.3 * tilt,
      delay: rnd() * 0.34, vx: (rnd() - 0.5) * 9 + x * 0.07, vz: 2 + rnd() * 11, vy: -rnd() * 9, rx: (rnd() - 0.3) * 1.9, rz: (rnd() - 0.5) * 1.5,
    });
  };
  // the mass behind, set into the face
  for (let i = 0; i < 7; i++) block(-L / 2 + 7 + i * ((L - 14) / 6), -1 + rnd() * 5, F - 13 - rnd() * 3, 15 + rnd() * 5, H * (0.66 + rnd() * 0.26), 11, 0.3);
  // the face hangs as broken columns of very unequal width: each stands from its own ragged foot to its own broken head in two or
  // three lumps of unequal height, the upper ones thrust further out, some columns far proud of their neighbours
  let x = -L / 2 + rnd() * 3;
  while (x < L / 2 - 3) {
    const w = 3.4 + rnd() * rnd() * 11.5;
    const mid = 1 - Math.abs((x + w / 2) / (L / 2));
    const foot = -7 + rnd() * 15 - mid * 4.5;
    const head = H * (0.74 + rnd() * 0.34) + mid * 5;
    const proud = (rnd() - 0.5) * 5.6;
    const parts = w > 9 || rnd() < 0.55 ? 3 : 2;
    let y = foot;
    for (let k = 0; k < parts; k++) {
      const h = k === parts - 1 ? head - y : (head - y) * ((0.7 + rnd() * 0.7) / (parts - k));
      const out0 = F - 9.2 + (k / Math.max(1, parts - 1)) * 4.4 + proud * (0.5 + rnd() * 0.7) - (k === parts - 1 && rnd() < 0.4 ? 4 : 0);
      block(x + w / 2 + (rnd() - 0.5) * 2.2, y, out0, w * (1.04 + rnd() * 0.3), h * 1.14, 6 + rnd() * 5 + w * 0.2, k === 0 ? 1.1 : 0.8);
      y += h;
    }
    // a lump perched on the broken head
    if (rnd() < 0.4) block(x + w / 2 + (rnd() - 0.5) * 3, head - 2, F - 10 + rnd() * 3, 2.4 + rnd() * 4, 4 + rnd() * 8, 3 + rnd() * 4, 1.4);
    x += w * (0.76 + rnd() * 0.3);
  }
  return out;
}

/**
 * A broken block of serac filling roughly x, z in -0.5..0.5 and y in 0..1: its edges knocked off, its faces uneven and flat,
 * with its own colours baked on (blue ice in uneven tones, darker underneath) and snow on whatever faces up.
 */
function seracGeometry(rnd: () => number): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1, 2, 3, 2).toNonIndexed();
  const src = box.getAttribute('position');
  const face = box.getAttribute('normal');
  const moved = new Map<string, [number, number, number]>();
  const pos = new Float32Array(src.count * 3);
  const colour = new Float32Array(src.count * 3);
  const snow = new Float32Array(src.count);
  const deep = new THREE.Color('#1a5d90'); const mid = new THREE.Color('#2e7fb2'); const pale = new THREE.Color('#8fcde8'); const white = new THREE.Color('#d3e6f7');
  const c = new THREE.Color();
  for (let i = 0; i < src.count; i++) {
    const x = src.getX(i); const y = src.getY(i); const z = src.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let m = moved.get(key);
    if (!m) {
      const edges = (Math.abs(x) > 0.49 ? 1 : 0) + (Math.abs(y) > 0.49 ? 1 : 0) + (Math.abs(z) > 0.49 ? 1 : 0);
      // corners knocked off unevenly (some hardly at all), faces cracked in or bulging
      const pull = edges >= 3 ? 0.66 + rnd() * 0.42 : edges === 2 ? 0.76 + rnd() * 0.32 : 0.82 + rnd() * 0.34;
      m = [x * pull + (rnd() - 0.5) * 0.1, y * (edges >= 2 ? 0.76 + rnd() * 0.38 : 1) + (rnd() - 0.5) * 0.14 + 0.5, z * pull + (rnd() - 0.5) * 0.1];
      moved.set(key, m);
    }
    pos.set(m, i * 3);
    // snow on whatever was the top of the block; the flanks pale toward their heads and darken toward their feet, in broad
    // columns of tone shared by neighbouring faces (a block of ice, never a patchwork)
    const top = face.getY(i) > 0.5;
    if (top) c.copy(white);
    else {
      const tone = Math.min(1, Math.max(0, m[1] * 0.74 + 0.12 + 0.14 * Math.sin(m[0] * 11 + m[2] * 13)));
      if (tone < 0.5) c.copy(deep).lerp(mid, tone / 0.5); else c.copy(mid).lerp(pale, (tone - 0.5) / 0.5);
      if (face.getY(i) < -0.5) c.multiplyScalar(0.6);
      else if (Math.abs(face.getX(i)) > 0.5) c.multiplyScalar(0.8);
    }
    colour.set([c.r, c.g, c.b], i * 3);
    snow[i] = top ? 1 : 0;
  }
  box.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  g.setAttribute('aSnow', new THREE.BufferAttribute(snow, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** The fracture line along which the shelf is parting from the glacier: one long slanting break and the two torn ends. */
function crackGeometry(blocks: readonly Block[], rnd: () => number): { geo: THREE.BufferGeometry; segments: number } {
  const g = new GeoBuilder();
  let n = 0;
  const L = SHELF.length; const H = SHELF.height; const F = SHELF.face;
  /** The foremost block face at (x, y), or NaN where there is none. */
  const surface = (x: number, y: number): number => {
    let z = Number.NaN;
    for (const b of blocks) {
      if (b.z < F - 11 || Math.abs(x - b.x) > b.w * 0.45 || y < b.y + 0.3 || y > b.y + b.h - 0.3) continue;
      const front = b.z + b.d * 0.5 * Math.cos(b.yaw) - Math.sin(b.yaw) * (x - b.x);
      if (!(front <= z)) z = front;
    }
    return z + 0.3;
  };
  const run = (pts: ReadonlyArray<readonly [number, number]>, r: number): void => {
    let prev: [number, number, number] | null = null;
    for (const [x, y] of pts) {
      const z = surface(x, y);
      if (Number.isNaN(z)) { prev = null; continue; }
      if (prev && Math.abs(prev[2] - z) < 4.5) { segment(g, prev[0], prev[1], prev[2], x, y, z, r * (0.45 + rnd() * 0.8)); n++; }
      prev = [x, y, z];
    }
  };
  const main: Array<[number, number]> = [];
  for (let x = -L / 2 + 4; x < L / 2 - 4; x += 1.5 + rnd() * 1.6) main.push([x, H * 0.47 + (x / L) * 11 + Math.sin(x * 0.19) * 2.4 + (rnd() - 0.5) * 2.6]);
  run(main, 0.27);
  for (const sd of [-1, 1] as const) {
    const end: Array<[number, number]> = [];
    for (let y = 2; y < H * 0.98; y += 1.8 + rnd() * 2) end.push([sd * (L / 2 - 9) + sd * (y / H) * 3 + (rnd() - 0.5) * 3.2, y]);
    run(end, 0.2);
  }
  for (let i = 3; i + 2 < main.length; i += 4 + Math.floor(rnd() * 4)) {
    const [x, y] = main[i]!;
    const up = rnd() < 0.5 ? -1 : 1;
    run([[x, y], [x + (rnd() - 0.5) * 2.5, y + up * (2 + rnd() * 2)], [x + (rnd() - 0.5) * 5, y + up * (4.5 + rnd() * 3)]], 0.12);
  }
  return { geo: g.build(false), segments: n };
}

/** A faceted iceberg of several peaks filling an obstacle of radius R and height H, standing on local y = 0. */
function bergGeometry(R: number, H: number, rnd: () => number, waterY: number): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.waterY = waterY;
  const at = (x: number, y: number, z: number, tx = 0, tz = 0): THREE.Matrix4 => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tx, rnd() * TAU, tz)), new THREE.Vector3(1, 1, 1),
  );
  floeSlab(g, at(0, -1.4, 0), R * 0.9, 2.5, 13, rnd);
  // (many small facets: a boat passes a few metres off these, and a face metres across read as a sheet of card)
  shard(g, at(-R * 0.12, -4, R * 0.06, 0.02, -0.04), R * 0.78, R * 0.3, H + 4, 12, rnd, 0.18, 7);
  const sat = 4;
  for (let i = 0; i < sat; i++) {
    const a = (i / sat) * TAU + rnd() * 0.7;
    const d = R * (0.46 + rnd() * 0.18);
    shard(g, at(Math.cos(a) * d, -3, Math.sin(a) * d, Math.sin(a) * 0.14, -Math.cos(a) * 0.14),
      R * (0.34 + rnd() * 0.14), R * 0.11, H * (0.34 + rnd() * 0.36) + 3, 8, rnd, 0.2, 4);
  }
  // the keel, seen glowing through the water
  shard(g, new THREE.Matrix4().compose(new THREE.Vector3(0, -0.6, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)), new THREE.Vector3(1, 1, 1)),
    R * 0.9, R * 0.4, 6, 9, rnd, 0.2, 2);
  return g.build(true);
}

function crackMaterial(gain: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:cracks';
  const c = new THREE.Color(PAL.veinGlow);
  const k: Node = gain as unknown as Node;
  m.colorNode = T.vec3(c.r, c.g, c.b).mul(k);
  return m;
}

/** The broken columns, pinnacles and fangs of the face round the shelf (static). */
function face(ctx: BuildContext, rnd: () => number, s0: number, side: 1 | -1): void {
  const mats = shared(ctx);
  const from = s0 - 116; const to = s0 + 102;
  const doorway = (s: number, pad: number): boolean => openings().some((m) => m.side === side && s > m.s0 - pad && s < m.s1 + pad);
  const column = (s: number, base: number, r: number, h: number, d: number, clear: boolean): void => {
    const f0 = mainFrame(ctx, s, 0, 0);
    const f = mainFrame(ctx, s, side * (f0.halfWidth + d), 0);
    const g = clear ? ctx.kit.custom(mats.sapphire, f.x, f.z, false) : ctx.kit.terrain('yachtWhite', f.x, f.z);
    g.waterY = f0.cy;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(f.x, base, f.z), new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.17, rnd() * TAU, (rnd() - 0.5) * 0.17)), new THREE.Vector3(1, 1, 1),
    );
    const top = r * (0.44 + rnd() * 0.3);
    // never in a hidden route's water (the Calving Flank runs just behind this face): the draw above is kept either way
    if (sharedOf(ctx).clear.blockedColumn(f.x, f.z, base, base + h, r * 1.45 + 1.2, 0, s)) { shard(scratch, m, r, top, h, 7, rnd, 0.22, 4); scratch.clear(); return; }
    shard(g, m, r, top, h, 7, rnd, 0.22, 4);
  };
  const scratch = new GeoBuilder();
  // in knots with gaps between them, never a rank of even pipes
  for (let s = from; s < to; s += rnd() < 0.45 ? 3.4 + rnd() * 2.2 : 8.5 + rnd() * 9) {
    if (Math.abs(s - s0) < SHELF.length / 2 + 4 || doorway(s, 9)) continue;
    const w = wallPoint(ctx, s, side, 2);
    if (!w) continue;
    const water = mainFrame(ctx, s, 0, 0).cy;
    const r = 3.2 + rnd() * 3.4;
    column(s, water - 3, r, 26 + rnd() * rnd() * 74 + r * 3, Math.max(w.d + r * 0.22, r * 1.24 + 0.3), false);
    const low = ctx.q.quality === 'low' || ctx.q.quality === 'medium';
    if (rnd() < 0.42 && !low) {
      const rr = 1.4 + rnd() * 1.5;
      column(s + 3, water - 2, rr, 8 + rnd() * 17, rr * 1.3 + 0.35, true);
    }
    // a second tier standing on the upper face
    if (rnd() < (low ? 0.3 : 0.62)) {
      const h = 30 + rnd() * 24;
      const high = wallPoint(ctx, s + 2, side, h);
      if (high) column(s + 2, water + h - 12, 2.6 + rnd() * 3, 22 + rnd() * 34, high.d + 1.4, false);
    }
  }
  // under the overhang: broken columns rooted in the water that reach up toward it, so it hangs from the face and not in front
  // of it (they stay as the scar after the calving)
  for (let s = s0 - SHELF.length / 2 + 2; s < s0 + SHELF.length / 2; s += 5 + rnd() * 9) {
    if (doorway(s, 9)) continue;
    const w = wallPoint(ctx, s, side, 2);
    if (!w) continue;
    const r = 2.1 + rnd() * 3.2;
    column(s, mainFrame(ctx, s, 0, 0).cy - 3, r, 17 + rnd() * rnd() * 30, Math.max(w.d + r * 0.3, r * 1.24 + 0.3), false);
  }
  const fangs = scaled(ctx, 26, 7);
  for (let i = 0; i < fangs; i++) {
    const s = from + 10 + rnd() * (to - from - 20);
    const w = wallPoint(ctx, s, side, 52 + rnd() * 24);
    if (!w) continue;
    const g = ctx.kit.custom(mats.sapphire, w.x, w.z, false);
    const count = 2 + Math.floor(rnd() * 4);
    for (let k = 0; k < count; k++) {
      const len = 3 + rnd() * rnd() * 17;
      icicleAt(g, w.x + w.nx * (0.7 + rnd()) + (rnd() - 0.5) * 3.4, w.y + 0.5, w.z + w.nz * (0.7 + rnd()) + (rnd() - 0.5) * 3.4, 0.3 + len * 0.085, len, 5);
    }
  }
}

export const buildFrostmawGlacier: SceneryModule = (ctx) => {
  const cat = ctx.layout.catastrophes.find((c) => c.id === FROST_CATASTROPHE.id);
  const side = 1 as const;
  const s0 = FROST_CATASTROPHE.splashS;
  const owned = new Owned();
  const rnd = ctx.rng('glacier');
  const mats = shared(ctx);

  face(ctx, rnd, s0, side);

  // ── the shelf (a dynamic group): its blocks and the fissures in their joints
  const anchor = wallPoint(ctx, s0, side, SHELF.over);
  const water = mainFrame(ctx, s0, 0, 0).cy;
  const shelf = new THREE.Group();
  shelf.name = 'frostmaw:shelf';
  const gain = newUniform(0.3);
  const blocks = layoutBlocks(rnd);
  let crackSegments = 0;
  let toward = { x: 0, z: 1 };
  let tangent = { x: 1, z: 0 };
  let yaw = 0;
  let poseBlocks: ((tau: number, after: number) => void) | null = null;
  let cracks: THREE.Mesh | null = null;
  if (anchor) {
    toward = { x: anchor.nx, z: anchor.nz };
    yaw = Math.atan2(anchor.nx, anchor.nz);
    tangent = { x: -Math.sin(anchor.yaw), z: -Math.cos(anchor.yaw) };
    const geo = owned.own(seracGeometry(rnd));
    const body = new THREE.InstancedMesh(geo, owned.own(seracMaterial()), blocks.length);
    body.name = 'frostmaw:shelfBody';
    body.userData.noMerge = true;
    body.frustumCulled = false;
    body.castShadow = ctx.q.castShadow;
    body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const m4 = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const e = new THREE.Euler(); const sc = new THREE.Vector3();
    const yawQ = new THREE.Quaternion(); const tumble = new THREE.Quaternion(); const centre = new THREE.Vector3();
    poseBlocks = (tau: number, after: number): void => {
      blocks.forEach((b, i) => {
        const k = clamp01((tau - b.delay) / (1 - b.delay));
        const k2 = k * k;
        const more = after * 0.6;
        e.set(b.lean + b.rx * (k2 + more), 0, b.roll + b.rz * (k2 + more), 'XYZ');
        tumble.setFromEuler(e);
        yawQ.setFromAxisAngle(UP, b.yaw + (b.turn * Math.PI) / 2);
        q.copy(tumble).multiply(yawQ);
        // turn each block about its middle, not its foot
        centre.set(0, b.h / 2, 0);
        p.set(b.x + b.vx * (k2 + more), b.y + b.h / 2 + b.vy * (k2 + more), b.z + b.vz * (k2 + more));
        centre.applyQuaternion(tumble);
        p.sub(centre);
        if (b.turn % 2 === 0) sc.set(b.w, b.h, b.d); else sc.set(b.d, b.h, b.w);
        body.setMatrixAt(i, m4.compose(p, q, sc));
      });
      body.instanceMatrix.needsUpdate = true;
    };
    poseBlocks(0, 0);
    // each block its own shade of the ice, so the break lines between them read
    const shade = new THREE.Color();
    blocks.forEach((_, i) => { const k = 0.74 + ((i * 0.618034) % 1) * 0.42; body.setColorAt(i, shade.setRGB(k * 0.96, k, k * 1.02)); });
    const cr = crackGeometry(blocks, rnd);
    crackSegments = cr.segments;
    cracks = new THREE.Mesh(owned.own(cr.geo), owned.own(crackMaterial(gain)));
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
    // well out from the face: close to, a lamp this strong burns a white spot into the nearest block
    const lx = anchor.x + toward.x * (SHELF.face + 19); const lz = anchor.z + toward.z * (SHELF.face + 19);
    lamp(ctx, lx, anchor.y + SHELF.height * 0.5, lz, PAL.iceGlow, 1500, 120, rnd, {
      spot: aimSpot(lx, anchor.y + SHELF.height * 0.5, lz, anchor.x, anchor.y + SHELF.height * 0.45, anchor.z, 0.55, 0.5),
      pulse: () => lampState.k, volumetric: 0.12,
    });
  }

  // ── ice that falls from the face (the tell): an instanced cloud of splinters
  const nChunks = scaled(ctx, 26, 8);
  const chunkGeo = owned.own(seracGeometry(ctx.rng('glacier:chunk')));
  const chunks = new THREE.InstancedMesh(chunkGeo, owned.own(seracMaterial('frostmaw:seracChunk')), nChunks);
  chunks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  chunks.frustumCulled = false;
  chunks.count = nChunks;
  worldMesh(ctx, owned, chunks, 'frostmaw:iceFall', { cull: 700 });
  const ch = { off: new Float32Array(nChunks), per: new Float32Array(nChunks), h0: new Float32Array(nChunks), ox: new Float32Array(nChunks), oz: new Float32Array(nChunks), size: new Float32Array(nChunks), gate: new Float32Array(nChunks) };
  for (let i = 0; i < nChunks; i++) {
    ch.off[i] = rnd() * 20; ch.per[i] = 6 + rnd() * 8; ch.h0[i] = 22 + rnd() * 30; ch.size[i] = 0.35 + rnd() * 0.9; ch.gate[i] = (i + 0.5) / nChunks;
    const along = (rnd() - 0.5) * (SHELF.length - 8);
    const out = SHELF.face + 1 + rnd() * 5;
    ch.ox[i] = tangent.x * along + toward.x * out; ch.oz[i] = tangent.z * along + toward.z * out;
  }

  // ── the splash and the icebergs
  const splashAt = cat ? { x: cat.x, y: cat.y, z: cat.z } : (() => { const f = mainFrame(ctx, s0, FROST_CATASTROPHE.splashU, 0); return { x: f.x, y: f.cy, z: f.z }; })();
  const splash = buildSplash(ctx, owned, splashAt, yaw, waterAt(ctx, 0, FROST_CATASTROPHE.splashS));
  lamp(ctx, splashAt.x, splashAt.y + 18, splashAt.z, PAL.lanternCore, 1400, 130, rnd, { pulse: () => splash.glow.value * 0.9, volumetric: 0.4 });

  const bergDefs = ctx.layout.obstacles.filter((o) => o.catastrophe === FROST_CATASTROPHE.id);
  const bergs: Array<{ group: THREE.Group; x: number; y: number; z: number; ph: number }> = [];
  const gate = { on: 0 };
  const fl = new FloatSet(ctx, Math.max(1, bergDefs.length));
  const wash = owned.own(foamPadMaterial(ctx.fx.time, 'frostmaw:bergFoam'));
  bergDefs.forEach((o, i) => {
    const f = ctx.frame(o.branch, o.s, o.u, o.h ?? 0);
    const r = ctx.rng(`berg:${i}`);
    const group = new THREE.Group();
    group.name = `frostmaw:berg${i}`;
    group.position.set(f.x, f.y, f.z);
    group.visible = false;
    const body = new THREE.Mesh(owned.own(bergGeometry(o.radius, o.height, r, f.y)), mats.clear);
    body.name = `frostmaw:bergBody${i}`;
    body.userData.noMerge = true;
    body.frustumCulled = false;
    // the beacon dropped on it: a small steel frame at the crown with an amber lantern
    const frame = new GeoBuilder();
    frame.waterY = paintIndex('yellow');
    const glow = new GeoBuilder();
    const top = o.height + 1.15;
    lantern({ frame, glow }, 0, top, 0, 0.42);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.3;
      segment(frame, Math.cos(a) * 1.0, o.height - 1.9, Math.sin(a) * 1.0, Math.cos(a) * 0.22, top - 0.5, Math.sin(a) * 0.22, 0.13);
    }
    const beaconMat = owned.own(new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(PAL.blazeHot).multiplyScalar(3) }));
    const beacon = new THREE.Mesh(owned.own(glow.build(false)), beaconMat);
    beacon.name = `frostmaw:bergBeacon${i}`;
    beacon.userData.noMerge = true;
    const mount = new THREE.Mesh(owned.own(namePaintIndex(frame.build(true), mats.atlas)), mats.atlas);
    mount.name = `frostmaw:bergFrame${i}`;
    mount.userData.noMerge = true;
    // its wash lies on the water as the corner banks it (heights from the berg's own foot)
    const water = waterAt(ctx, o.branch, o.s);
    const foot = water(f.x, f.z);
    const pads = new PadBatch();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + r();
      pads.lay((x, z) => water(f.x + x, f.z + z) - foot, 0.16 + k * 0.011, Math.cos(a) * o.radius * 0.8, Math.sin(a) * o.radius * 0.8, o.radius * 0.7, o.radius * 0.55, a);
    }
    const foam = new THREE.Mesh(owned.own(pads.build()), wash);
    foam.name = `frostmaw:bergWash${i}`;
    foam.renderOrder = 2;
    foam.userData.noMerge = true;
    group.add(body, beacon, mount, foam);
    owned.add(ctx.root, group);
    fl.set(i, o, f.x, f.y, f.z);
    bergs.push({ group, x: f.x, y: f.y, z: f.z, ph: r() * TAU });
    foam.rotation.y = -bergs[bergs.length - 1]!.ph; // the berg turns; the bank its wash lies on does not
    lamp(ctx, f.x, f.y + top + 0.8, f.z, PAL.blaze, 320, 52, rnd, { pulse: () => gate.on, volumetric: 0.3 });
    lamp(ctx, f.x, f.y + o.height * 0.5, f.z, PAL.iceGlow, 260, 36, rnd, { pulse: () => gate.on, volumetric: 0.1 });
  });
  last = { shelfLength: SHELF.length, bergs: bergs.length, crackSegments };

  // idle chunks wait (invisibly small) under the shelf, so the instance bounds the budget pass reads sit on the course
  const hideX = anchor ? anchor.x : splashAt.x; const hideY = anchor ? anchor.y - 30 : splashAt.y; const hideZ = anchor ? anchor.z : splashAt.z;
  // (at their true sizes until the first update: the budget pass judges how far a flock is worth drawing from them)
  for (let i = 0; i < nChunks; i++) chunks.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(hideX, hideY, hideZ), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1).multiplyScalar(ch.size[i]! * 1.3)));
  chunks.instanceMatrix.needsUpdate = true;

  // ── per frame
  let catIndex = cat ? ctx.layout.catastrophes.indexOf(cat) : -1;
  const eu = new THREE.Euler(); const m4 = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3();
  let acc = 1;
  let posed = 0;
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
      const gainTarget = mode === 0 ? 0.5 + 0.95 * tell * (0.65 + 0.35 * breath) : mode === 1 ? 1.1 + 1.0 * smooth01(tau / 0.5) : 0.4 * (1 - smooth01(tImp / 3));
      const lampTarget = mode === 0 ? 0.35 + 0.5 * tell * (0.7 + 0.3 * breath) : mode === 1 ? 0.9 : 0.3;
      const step = Math.min(dt, 0.1);
      gain.value = slew(gain.value, gainTarget, step * GLOW_SLEW_PER_S);
      lampState.k = slew(lampState.k, lampTarget, step * LAMP_SLEW_PER_S);

      // the shelf
      if (anchor) {
        let slide = 0; let drop = 0; let pitch = 0; let visible = true; let apart = 0; let after = 0;
        if (mode === 0) {
          pitch = 0.0026 * tell * Math.sin(time * 0.9 + 0.6) + 0.0012 * tell * Math.sin(time * 1.7);
        } else if (mode === 1) {
          slide = FALL.slide * Math.pow(tau, 1.5); drop = SHELF.over * tau * tau; pitch = FALL.pitch * Math.pow(tau, 2.2); apart = tau;
        } else {
          const k = smooth01(tImp / 1.8);
          slide = FALL.slide + 5 * k; drop = SHELF.over + 24 * k; pitch = FALL.pitch + 0.4 * k; visible = tImp < 1.9; apart = 1; after = k;
        }
        shelf.visible = visible;
        shelf.position.set(anchor.x + toward.x * slide, anchor.y - drop, anchor.z + toward.z * slide);
        shelf.rotation.set(pitch, yaw, 0, 'YXZ');
        const key = apart + after;
        if (poseBlocks && visible && Math.abs(key - posed) > 1e-4) { poseBlocks(apart, after); posed = key; }
        if (cracks) cracks.visible = apart < 0.16;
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
            sc.set(k * 1.1, k * 1.7, k * 1.2);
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

const UP = new THREE.Vector3(0, 1, 0);
