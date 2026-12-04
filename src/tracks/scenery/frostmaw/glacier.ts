/**
 * Calving Glacier (s 1256-1491): a hanging wall of serac on the outside face of the corner, the tell that it will let go, the
 * collapse into tumbling blocks, the tidal splash and the icebergs it leaves behind.
 *
 *  - The face round it: broken glacier columns of very different width, height and tilt packed against the wall (the course's
 *    stratified glacier ice, snow on every ledge of them), with a few clear blue pinnacles and clusters of hanging fangs.
 *  - The shelf (shelf.ts): one buttress of serac 90 m long, 36 m tall and 24 m deep standing 50 m over the water (the layout's
 *    splash point sets where): hanging columns and crevices with a ragged foot and a broken crown, snow on its tops, and a long
 *    blue fracture line where it is parting from the glacier.
 *  - The tell, laps 1 and 2 (world.leaderLap 1 and 2 until the trigger): the fracture glows (a slow 14 s breath, brighter as the
 *    lap-2 leader nears the trigger point), the shelf creaks (a slow sway of a fraction of a degree) and ice falls from the face
 *    into the water at a rate that rises with the tell. No flashing, no sudden change: every gain is a smooth function of progress.
 *  - The collapse: world.catastrophes['calving']. Phase 1 (impactDelay seconds): the shelf slides out and falls, breaking into
 *    great ragged slabs that turn as they go, splinters bursting from the breaks and a plume of snow with them; it lands at the
 *    splash point exactly at impact (free-fall distance over the layout's
 *    impactDelay). Phase 2: the tidal splash (glacierFx), the slabs plunge and are gone, and five icebergs (the layout's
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
import { buildPlume, buildSplash } from './glacierFx';
import { PAL, Owned, TAU, clamp01, mainFrame, scaled, shared, smooth01, worldMesh } from './kit';
import { lantern } from './lantern';
import { foamPadMaterial, namePaintIndex, paintIndex, seracMaterial } from './materials';
import { PadBatch, waterAt } from './gameplay/curtains';
import { lamp, wallPoint } from './props';
import { SHELF, fracture, shelfBody, shelfForm, splinters, type ShelfForm } from './shelf';
import { floeSlab, icicleAt, shard } from './shapes';
import { sharedOf } from './secrets/kit';
import { openings } from './terrainStyle';

/** Slide of the shelf toward the water while it falls (m) and its topple angle at impact (rad). */
const FALL = { slide: 20, pitch: 0.5 } as const;

/** Fastest the cracks' glow and the shelf lamp change (per second): the tell and the collapse are ramps, never steps. */
export const GLOW_SLEW_PER_S = 1.0;
export const LAMP_SLEW_PER_S = 0.6;
const slew = (cur: number, target: number, max: number): number => cur + Math.max(-max, Math.min(max, target - cur));

export interface GlacierStats { shelfLength: number; bergs: number; crackSegments: number }
let last: GlacierStats = { shelfLength: SHELF.length, bergs: 0, crackSegments: 0 };
export const glacierStats = (): GlacierStats => last;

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
function crackGeometry(form: ShelfForm, rnd: () => number): { geo: THREE.BufferGeometry; segments: number } {
  const g = new GeoBuilder();
  let n = 0;
  const L = SHELF.length; const H = SHELF.height;
  const run = (pts: ReadonlyArray<readonly [number, number]>, r: number): void => {
    let prev: [number, number, number] | null = null;
    for (const [x, y] of pts) {
      if (y < form.foot(x) + 0.5 || y > form.head(x) - 0.5) { prev = null; continue; }
      const z = form.depth(x, y) + 0.3;
      if (prev && Math.abs(prev[2] - z) < 4.5) { segment(g, prev[0], prev[1], prev[2], x, y, z, r * (0.45 + rnd() * 0.8)); n++; }
      prev = [x, y, z];
    }
  };
  const main: Array<[number, number]> = [];
  for (let x = -L / 2 + 4; x < L / 2 - 4; x += 1.2 + rnd() * 1.3) main.push([x, fracture(x) + (rnd() - 0.5) * 0.7]);
  run(main, 0.42);
  for (const k of [1, form.cuts.length - 2]) {
    const end: Array<[number, number]> = [];
    for (let y = 2; y < H * 0.98; y += 1.4 + rnd() * 1.5) end.push([form.cuts[k]!(y) + (rnd() - 0.5) * 0.8, y]);
    run(end, 0.25);
  }
  for (let i = 3; i + 2 < main.length; i += 4 + Math.floor(rnd() * 4)) {
    const [x, y] = main[i]!;
    const up = rnd() < 0.5 ? -1 : 1;
    run([[x, y], [x + (rnd() - 0.5) * 2.5, y + up * (2 + rnd() * 2)], [x + (rnd() - 0.5) * 5, y + up * (4.5 + rnd() * 3)]], 0.17);
  }
  return { geo: g.build(false), segments: n };
}

/**
 * Where the glacier's wall stands behind the shelf, in the shelf's frame (z toward the water, 0 at the anchor): sampled up and
 * along the wall's own face and read back by (x, y).
 */
function glacierWall(
  ctx: BuildContext, s0: number, side: 1 | -1, anchor: { x: number; y: number; z: number }, yaw: number, water: number,
): (x: number, y: number) => number {
  const cs = Math.cos(yaw); const sn = Math.sin(yaw);
  const levels: Array<{ y: number; run: Array<{ x: number; z: number }> }> = [];
  for (let h = 22; h <= 102; h += 8) {
    const run: Array<{ x: number; z: number }> = [];
    for (let d = -66; d <= 66; d += 6) {
      const w = wallPoint(ctx, s0 + d, side, h);
      if (!w) continue;
      const dx = w.x - anchor.x; const dz = w.z - anchor.z;
      run.push({ x: dx * cs - dz * sn, z: dx * sn + dz * cs });
    }
    run.sort((a, b) => a.x - b.x);
    if (run.length > 1) levels.push({ y: water + h - anchor.y, run });
  }
  const along = (run: ReadonlyArray<{ x: number; z: number }>, x: number): number => {
    let i = 1;
    while (i + 1 < run.length && run[i]!.x < x) i++;
    const a = run[i - 1]!; const b = run[i]!;
    return a.z + (b.z - a.z) * clamp01((x - a.x) / Math.max(1e-3, b.x - a.x));
  };
  return (x, y) => {
    if (levels.length === 0) return 0;
    let i = 1;
    while (i + 1 < levels.length && levels[i]!.y < y) i++;
    const a = levels[Math.max(0, i - 1)]!; const b = levels[Math.min(levels.length - 1, i)]!;
    const k = clamp01((y - a.y) / Math.max(1e-3, b.y - a.y));
    return along(a.run, x) * (1 - k) + along(b.run, x) * k;
  };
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
    const high = H * (0.34 + rnd() * 0.36);
    shard(g, at(Math.cos(a) * d, -3, Math.sin(a) * d, Math.sin(a) * 0.14, -Math.cos(a) * 0.14),
      R * (0.34 + rnd() * 0.14), R * 0.16, high + 3, 8, rnd, 0.2, 4);
    // a slab broken off level on its head, tipped: snow lies on it, and the peak is no crystal point
    floeSlab(g, at(Math.cos(a) * (d + 0.1 * high), high - 0.5, Math.sin(a) * (d + 0.1 * high), (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.5), R * (0.18 + rnd() * 0.1), 0.35 + rnd() * 0.4, 8, rnd);
  }
  // snowed shelves standing out of the main peak at no one height, cutting its upright facets across
  for (let i = 0; i < 6; i++) {
    const a = i * 2.2 + rnd() * 1.1;
    const t = 0.1 + i * 0.12 + rnd() * 0.06;
    const d = R * (0.62 - t * 0.5);
    floeSlab(g, at(-R * 0.12 + Math.cos(a) * d, H * t, R * 0.06 + Math.sin(a) * d, (rnd() - 0.5) * 0.36, (rnd() - 0.5) * 0.36), R * (0.2 + rnd() * 0.14), 0.35 + rnd() * 0.45, 8, rnd);
  }
  // the keel, seen glowing through the water
  shard(g, new THREE.Matrix4().compose(new THREE.Vector3(0, -0.6, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)), new THREE.Vector3(1, 1, 1)),
    R * 0.9, R * 0.4, 6, 9, rnd, 0.2, 2);
  return g.build(true);
}

/**
 * The light spilling from the fracture: a broad soft band along it that only shows once the tell is well up, so that on the second
 * lap the break is seen from far down the reach and not only as a thread of light close under it.
 */
function haloGeometry(form: ShelfForm): THREE.BufferGeometry {
  const pos: number[] = []; const across: number[] = []; const idx: number[] = [];
  const L = SHELF.length; const rows = [[-6.5, 0], [-2.2, 0.55], [0, 1], [2.2, 0.55], [6.5, 0]] as const;
  const n = 44;
  for (let i = 0; i <= n; i++) {
    const u = i / n; const x = -L / 2 + 6 + u * (L - 12);
    const ends = Math.pow(Math.sin(Math.PI * u), 0.5);
    for (const [dy, a] of rows) {
      const y = fracture(x) + dy * (0.7 + 0.3 * Math.sin(x * 0.43));
      pos.push(x, y, Math.max(form.depth(x, y), form.depth(x, fracture(x)) - 1) + 0.75);
      across.push(a * ends);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let k = 0; k + 1 < rows.length; k++) {
      const a = i * rows.length + k; const b = a + rows.length;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aGlow', new THREE.Float32BufferAttribute(across, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

function haloMaterial(gain: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'frostmaw:crackHalo';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.forceSinglePass = true;
  const c = new THREE.Color(PAL.veinGlow);
  const up: Node = T.saturate((gain as unknown as Node).sub(0.8).div(2.1));
  const a: Node = T.attribute('aGlow', 'float');
  m.colorNode = T.vec3(c.r, c.g, c.b).mul(0.85);
  m.opacityNode = a.mul(a).mul(up).mul(0.72);
  return m;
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

  // ── the shelf (a dynamic group): its body, the splinters hidden in it and the fissures along its breaks
  const anchor = wallPoint(ctx, s0, side, SHELF.over);
  const water = mainFrame(ctx, s0, 0, 0).cy;
  const shelf = new THREE.Group();
  shelf.name = 'frostmaw:shelf';
  const gain = newUniform(0.3);
  let crackSegments = 0;
  let toward = { x: 0, z: 1 };
  let tangent = { x: 1, z: 0 };
  let yaw = 0;
  let poseShelf: ((apart: number, after: number) => void) | null = null;
  let plume: ReturnType<typeof buildPlume> | null = null;
  let cracks: THREE.Mesh | null = null;
  if (anchor) {
    toward = { x: anchor.nx, z: anchor.nz };
    yaw = Math.atan2(anchor.nx, anchor.nz);
    tangent = { x: -Math.sin(anchor.yaw), z: -Math.cos(anchor.yaw) };
    // the buttress itself, in great slabs that fit until it falls
    const form = shelfForm(rnd, glacierWall(ctx, s0, side, anchor, yaw, water));
    const slabs = shelfBody(form, rnd, ctx.q.detail > 0.9 ? 2.2 : 3.5);
    const body = new THREE.Mesh(owned.own(slabs.geo), owned.own(seracMaterial('frostmaw:serac', true)));
    body.name = 'frostmaw:shelfBody';
    body.userData.noMerge = true;
    body.frustumCulled = false;
    body.castShadow = ctx.q.castShadow;
    // the splinters that burst from its breaks, hidden inside it until then
    const bits = splinters(form, ctx.rng('glacier:splinters'), scaled(ctx, 70, 22));
    const bitMesh = new THREE.InstancedMesh(owned.own(seracGeometry(ctx.rng('glacier:splinter'))), owned.own(seracMaterial('frostmaw:seracSplinter')), bits.length);
    bitMesh.name = 'frostmaw:shelfSplinters';
    bitMesh.userData.noMerge = true;
    bitMesh.frustumCulled = false;
    bitMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const m4 = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const e = new THREE.Euler(); const sc = new THREE.Vector3();
    for (let i = 0; i < bits.length; i++) {
      const b = bits[i]!;
      bitMesh.setMatrixAt(i, m4.compose(p.set(b.x, b.y, b.z - b.size), q.identity(), sc.setScalar(b.size)));
    }
    poseShelf = (apart: number, after: number): void => {
      slabs.pose(apart, after);
      for (let i = 0; i < bits.length; i++) {
        const b = bits[i]!;
        const k = clamp01((apart - b.delay) / (1 - b.delay));
        const go = k + after * 0.8;
        e.set(b.spin * go, b.spin * go * 0.6, i);
        const s = k <= 0 ? 0.001 : b.size * smooth01(k * 5);
        p.set(b.x + b.vx * go, b.y + b.vy * go * go, b.z + b.vz * go);
        bitMesh.setMatrixAt(i, m4.compose(p, q.setFromEuler(e), sc.set(s, s * 0.8, s * 1.15)));
      }
      bitMesh.instanceMatrix.needsUpdate = true;
    };
    const cr = crackGeometry(form, rnd);
    crackSegments = cr.segments;
    cracks = new THREE.Mesh(owned.own(cr.geo), owned.own(crackMaterial(gain)));
    cracks.name = 'frostmaw:shelfCracks';
    cracks.userData.noMerge = true;
    cracks.frustumCulled = false;
    const halo = new THREE.Mesh(owned.own(haloGeometry(form)), owned.own(haloMaterial(gain)));
    halo.name = 'frostmaw:shelfHalo';
    halo.userData.noMerge = true;
    halo.userData.nonSolid = true;
    halo.frustumCulled = false;
    halo.renderOrder = 4;
    cracks.add(halo);
    shelf.add(body, bitMesh, cracks);
    // the snow thrown off the breaks as it goes, riding with the fall
    const dust = ctx.rng('glacier:plume');
    plume = buildPlume(ctx, owned, shelf, Array.from({ length: scaled(ctx, 72, 26) }, () => {
      const x = (dust() - 0.5) * (SHELF.length - 12);
      const y = fracture(x) + (dust() - 0.6) * 9;
      return { x, y, z: form.depth(x, y) + 0.5 };
    }));
    shelf.position.set(anchor.x, anchor.y, anchor.z);
    shelf.rotation.set(0, yaw, 0, 'YXZ');
    owned.add(ctx.root, shelf);
  }

  // a cyan work-light of the shelf (the tell lights the corner), steady apart from the slow breath
  const lampState = { k: 0.42 };
  if (anchor) {
    // well out from the face: close to, a lamp this strong burns a white spot into the nearest block
    const lx = anchor.x + toward.x * (SHELF.face + 19); const lz = anchor.z + toward.z * (SHELF.face + 19);
    lamp(ctx, lx, anchor.y + SHELF.height * 0.5, lz, PAL.iceGlow, 1250, 120, rnd, {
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
  // (a cold light: a warm one burned an orange smear into every block of ice that fell past it)
  lamp(ctx, splashAt.x, splashAt.y + 18, splashAt.z, PAL.iceGlow, 760, 130, rnd, { pulse: () => splash.glow.value * 0.9, volumetric: 0.4 });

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
    // the beacon fired into it: an amber lantern bedded at the crown, only its head standing out of the ice
    const frame = new GeoBuilder();
    frame.waterY = paintIndex('rubber');
    const glow = new GeoBuilder();
    const top = o.height - 0.15;
    lantern({ frame, glow }, 0, top, 0, 0.27);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * TAU + 0.4;
      const foot = new THREE.Vector3(Math.cos(a) * 0.75, top - 1.5, Math.sin(a) * 0.75);
      const dir = new THREE.Vector3(0, top - 0.34, 0).sub(foot);
      const len = dir.length();
      frame.box(new THREE.Matrix4().compose(
        foot.clone().addScaledVector(dir, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
        new THREE.Vector3(0.1, len, 0.1),
      ));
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
    // (faint: strong, its amber turned the clear ice under it a mossy tan)
    lamp(ctx, f.x, f.y + top + 1.5, f.z, PAL.blaze, 85, 34, rnd, { pulse: () => gate.on, volumetric: 0.3 });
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
  let posed = -1;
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
      // (the first lap is only a hint; as the second lap's leader nears the trigger the fracture burns several times brighter)
      const gainTarget = mode === 0 ? 0.5 + 0.4 * tell + 2.2 * smooth01((tell - 0.22) / 0.62) * (0.8 + 0.2 * breath)
        : mode === 1 ? 3 + 0.4 * smooth01(tau / 0.5) : 0.4 * (1 - smooth01(tImp / 3));
      const lampTarget = mode === 0 ? 0.35 + 0.5 * tell * (0.7 + 0.3 * breath) : mode === 1 ? 0.9 : 0.3;
      const step = Math.min(dt, 0.1);
      gain.value = slew(gain.value, gainTarget, step * GLOW_SLEW_PER_S);
      lampState.k = slew(lampState.k, lampTarget, step * LAMP_SLEW_PER_S);

      // the shelf
      plume?.update(mode === 0 ? 0 : tau, mode === 1 ? 1 : mode === 2 ? 1 - smooth01(tImp / 1.5) : 0);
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
        if (poseShelf && visible && Math.abs(key - posed) > 1e-4) { poseShelf(apart, after); posed = key; }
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

