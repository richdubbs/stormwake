/*
 * Numeric GPU checks for the forge. Results land in window.__stats.
 *
 *   dev/materials-probe.html            (?webgl=1 forces the WebGL2 backend)
 *
 * 1. Normal orientation. A synthetic dome height field is baked through the REAL generator (it replaces
 *    the 'rubber' recipe for this page only). Each case renders a face, finds the dome by its bright
 *    albedo and reads world positions, so nothing here relies on the projection code under test: around
 *    the dome the world-space normal must lean AWAY from its centre, on every axis, for Mesh,
 *    InstancedMesh, BatchedMesh, mirrored and non-uniformly scaled objects.
 * 2. Wet band and caustics placement against aWaterY, at sea level, on elevated water and far from
 *    the origin.
 * 3. Renderer state while a bake is in flight, and two bakes overlapping.
 * 4. Prop textures ride with their object: move an instance, a batch slot or a mesh together with the
 *    camera and the albedo image must not change.
 * 5. Two-sided kinds are lit correctly from behind.
 */
import * as THREE from 'three/webgpu';
import { cameraViewMatrix, float, length, positionWorld, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import { createForgeMaterialLibrary, type ForgeMaterialLibrary } from '../src/rendering/ProceduralPBRForge';
import { SETS, type SurfaceSetDef } from '../src/rendering/forge/sets';
import type { V2 } from '../src/rendering/forge/noise';

const params = new URLSearchParams(location.search);
const w = window as unknown as { __ready?: boolean; __stats?: unknown };
const SIZE = 384;

// ── 1. Replace one surface recipe with an analytic dome. ──
const probeSet = SETS.rubber as unknown as { -readonly [K in keyof SurfaceSetDef]: SurfaceSetDef[K] };
probeSet.tile = 2;
probeSet.relief = 0.14;
probeSet.ao = 0;
probeSet.cavity = 0;
probeSet.recipe = (st: V2) => {
  const d = length(st.sub(vec2(0.5))).div(0.22);
  const height = smoothstep(0, 1, d).oneMinus();
  const dot = smoothstep(0.34, 0.4, d).oneMinus();
  return { albedo: vec3(dot.mul(0.85).add(0.02)), rough: float(0.8), height };
};

interface Pixels { data: Float32Array; stride: number }

async function renderFloat(
  renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.RenderTarget,
): Promise<Pixels> {
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, 0);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, SIZE, SIZE);
  return { data: raw as unknown as Float32Array, stride: 4 };
}

/** Debug material that writes node values straight into a float target. */
function probeMaterial(node: unknown, side: THREE.Side): THREE.NodeMaterial {
  const m = new THREE.NodeMaterial();
  m.fragmentNode = node as THREE.Node<'vec4'>;
  m.side = side;
  m.fog = false;
  m.toneMapped = false;
  return m;
}

type ObjectKind = 'mesh' | 'instanced' | 'batched' | 'mirrored' | 'scaled' | 'terrain' | 'skinned';

const AXES: Record<string, [number, number, number]> = {
  '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1],
  '+x+z': [0.8, 0, 0.6], '-x+y': [-0.6, 0.8, 0], '-z+y': [0, 0.7071, -0.7071],
};

/** Builds a 4 m square facing `axis`, as the requested object type. */
function faceObject(kind: ObjectKind, axis: THREE.Vector3, material: THREE.Material): THREE.Object3D {
  const quad = new THREE.PlaneGeometry(4, 4, 8, 8);
  quad.deleteAttribute('uv');
  const orient = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
  if (kind === 'skinned') {
    // Deforming meshes take a different projection path; their lighting must be right too.
    quad.applyQuaternion(orient);
    const count = quad.getAttribute('position').count;
    quad.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
    quad.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
    const bone = new THREE.Bone();
    const skinned = new THREE.SkinnedMesh(quad, material);
    skinned.add(bone);
    skinned.bind(new THREE.Skeleton([bone]));
    skinned.frustumCulled = false;
    return skinned;
  }
  if (kind === 'terrain' || kind === 'mesh') {
    quad.applyQuaternion(orient);
    quad.setAttribute('aWaterY', new THREE.BufferAttribute(new Float32Array(quad.getAttribute('position').count).fill(-1000), 1));
    return new THREE.Mesh(quad, material);
  }
  if (kind === 'mirrored') {
    // Pre-mirror the geometry, then mirror it back through a negative scale.
    const local = quad.clone().applyQuaternion(orient);
    local.applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
    const index = local.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i);
      index.setX(i, index.getX(i + 1));
      index.setX(i + 1, a);
    }
    const m = new THREE.Mesh(local, material);
    m.scale.x = -1;
    return m;
  }
  if (kind === 'scaled') {
    // A tiny square blown up by a non-uniform scale: the normal must survive the inverse-transpose.
    const local = new THREE.PlaneGeometry(1, 1, 8, 8);
    local.deleteAttribute('uv');
    const m = new THREE.Mesh(local, material);
    m.quaternion.copy(orient);
    m.scale.set(4, 4, 0.37);
    return m;
  }
  const dummy = new THREE.Object3D();
  dummy.quaternion.copy(orient);
  const unit = new THREE.PlaneGeometry(2, 2, 8, 8);
  unit.deleteAttribute('uv');
  dummy.scale.set(2, 2, 0.6);
  dummy.updateMatrix();
  if (kind === 'instanced') {
    const inst = new THREE.InstancedMesh(unit, material, 1);
    inst.setMatrixAt(0, dummy.matrix);
    return inst;
  }
  const batch = new THREE.BatchedMesh(1, unit.getAttribute('position').count, unit.index!.count, material);
  batch.setMatrixAt(batch.addInstance(batch.addGeometry(unit)), dummy.matrix);
  return batch;
}

async function normalChecks(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): Promise<Record<string, unknown>> {
  const target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.FloatType });
  const failures: string[] = [];
  let cases = 0;
  let weakest = Infinity;
  let weakestAt = '';
  const kinds: ObjectKind[] = ['mesh', 'instanced', 'batched', 'mirrored', 'scaled', 'terrain', 'skinned'];
  for (const kind of kinds) {
    for (const [name, a] of Object.entries(AXES)) {
      const axis = new THREE.Vector3(...a).normalize();
      const source = (kind === 'terrain' ? lib.terrain('rubber') : lib.surface('rubber')) as THREE.MeshStandardNodeMaterial;
      const normalWorldNode = (source.normalNode as THREE.Node<'vec3'>).transformNormalByInverseViewMatrix(cameraViewMatrix);
      const albedo = (source.colorNode as unknown as THREE.Node<'vec3'>).x;
      const camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 20);
      const up = Math.abs(axis.y) > 0.99 ? new THREE.Vector3(0, 0, -axis.y) : new THREE.Vector3(0, 1, 0);
      camera.position.copy(axis).multiplyScalar(6);
      camera.up.copy(up);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const screenUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);

      const read = async (node: unknown): Promise<Float32Array> => {
        const scene = new THREE.Scene();
        const material = probeMaterial(node, THREE.FrontSide);
        const object = faceObject(kind, axis, material);
        scene.add(object);
        const px = await renderFloat(renderer, scene, camera, target);
        material.dispose();
        return px.data.slice() as Float32Array;
      };
      const normals = await read(vec4(normalWorldNode, albedo));
      const positions = await read(vec4(positionWorld, 1.0));

      // The dome centre nearest the face centre, from bright pixels.
      const bright: THREE.Vector3[] = [];
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (positions[i * 4 + 3] > 0.5 && normals[i * 4 + 3] > 0.45) bright.push(new THREE.Vector3(positions[i * 4], positions[i * 4 + 1], positions[i * 4 + 2]));
      }
      cases++;
      if (bright.length < 20) {
        failures.push(`${kind} ${name}: dome not found (${bright.length} px)`);
        continue;
      }
      const seed = bright.reduce((best, p) => (p.lengthSq() < best.lengthSq() ? p : best), bright[0]);
      const centre = new THREE.Vector3();
      let n = 0;
      for (let pass = 0; pass < 4; pass++) {
        const about = pass === 0 ? seed.clone() : centre.clone();
        centre.set(0, 0, 0);
        n = 0;
        for (const p of bright) if (p.distanceTo(about) < 0.3) { centre.add(p); n++; }
        centre.divideScalar(n);
      }
      // Mean normal in a small disc on each flank of the dome.
      const flank = (dir: THREE.Vector3): THREE.Vector3 => {
        // Projected onto the face, so that 45-degree faces sample in-plane.
        const at = dir.clone().addScaledVector(axis, -dir.dot(axis)).normalize().multiplyScalar(0.23).add(centre);
        const sum = new THREE.Vector3();
        for (let i = 0; i < SIZE * SIZE; i++) {
          const dx = positions[i * 4] - at.x, dy = positions[i * 4 + 1] - at.y, dz = positions[i * 4 + 2] - at.z;
          if (positions[i * 4 + 3] > 0.5 && dx * dx + dy * dy + dz * dz < 0.0025) {
            sum.x += normals[i * 4];
            sum.y += normals[i * 4 + 1];
            sum.z += normals[i * 4 + 2];
          }
        }
        return sum.normalize();
      };
      for (const [label, dir] of [['right', right], ['left', right.clone().negate()], ['up', screenUp], ['down', screenUp.clone().negate()]] as const) {
        const normal = flank(dir);
        const tangent = dir.clone().addScaledVector(axis, -dir.dot(axis)).normalize();
        const lean = normal.dot(tangent);
        const facing = normal.dot(axis);
        // Triplanar blends of two planes dilute the dome, so oblique faces only need a clear lean.
        const need = name.length > 2 ? 0.04 : 0.12;
        if (!(lean > need && facing > 0.5)) failures.push(`${kind} ${name} ${label}: lean ${lean.toFixed(3)} facing ${facing.toFixed(3)}`);
        if (name.length === 2 && lean < weakest) {
          weakest = lean;
          weakestAt = `${kind} ${name} ${label}`;
        }
      }
    }
  }
  target.dispose();
  return { cases, failures: failures.slice(0, 40), failureCount: failures.length, weakestAxisLean: +weakest.toFixed(3), weakestAt };
}

/**
 * Two-sided kinds seen from behind: the shading normal must still point at the camera. A missing or
 * doubled face-direction flip shows up as a negative view-space z.
 */
async function backFaceChecks(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): Promise<Record<string, number>> {
  const target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.FloatType });
  const out: Record<string, number> = {};
  for (const [label, source] of [
    ['surface canvasCyan', lib.surface('canvasCyan')], ['surface foliage', lib.surface('foliage')],
    ['terrain canvasCyan', lib.terrain('canvasCyan')], ['terrain foliage', lib.terrain('foliage')],
  ] as const) {
    for (const side of ['front', 'back'] as const) {
      const normal = (source as THREE.MeshStandardNodeMaterial).normalNode as THREE.Node<'vec3'>;
      const material = probeMaterial(vec4(normal, 1.0), THREE.DoubleSide);
      const geometry = new THREE.PlaneGeometry(4, 4, 4, 4);
      geometry.deleteAttribute('uv');
      geometry.setAttribute('aWaterY', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(-1000), 1));
      const scene = new THREE.Scene();
      scene.add(new THREE.Mesh(geometry, material));
      const camera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 0.1, 20);
      camera.position.set(0, 0, side === 'front' ? 5 : -5);
      camera.lookAt(0, 0, 0);
      const px = (await renderFloat(renderer, scene, camera, target)).data;
      let sum = 0;
      let n = 0;
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (px[i * 4 + 3] < 0.5) continue;
        sum += px[i * 4 + 2];
        n++;
      }
      out[`${label} ${side}`] = +(sum / Math.max(n, 1)).toFixed(3);
      material.dispose();
      geometry.dispose();
    }
  }
  target.dispose();
  return out;
}

/**
 * Renders a flat wall straddling the water line twice (with and without water) and reports, per height
 * above aWaterY, how far albedo and roughness moved.
 */
async function waterChecks(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): Promise<Record<string, unknown>> {
  const target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.FloatType });
  const out: Record<string, unknown> = {};
  lib.update(3.7, new THREE.Vector3(0.4, 0.75, 0.52));
  lib.setCaustics(1, 14);
  const rigs: [string, number, [number, number]][] = [
    ['sea level', 0, [0, 0]], ['reservoir +72 m', 72, [0, 0]], ['aqueduct +18 m, 3 km out', 18, [3000, -2200]],
  ];
  for (const kind of ['darkConcrete', 'marble', 'limestone'] as const) {
    for (const [label, waterY, [ox, oz]] of rigs) {
      const source = lib.terrain(kind) as THREE.MeshStandardNodeMaterial;
      const lum = (source.colorNode as unknown as THREE.Node<'vec3'>).dot(vec3(0.2126, 0.7152, 0.0722));
      const rough = source.roughnessNode as unknown as THREE.Node<'float'>;
      // 24 m wide so noise is well sampled; 20 m tall from -16 m to +4 m about the water line.
      const camera = new THREE.OrthographicCamera(-12, 12, 4, -16, 0.1, 40);
      camera.position.set(ox, waterY, oz + 10);
      camera.updateMatrixWorld();
      const read = async (water: number): Promise<Float32Array> => {
        const g = new THREE.PlaneGeometry(24, 20, 48, 80);
        g.deleteAttribute('uv');
        g.translate(ox, waterY - 6, oz);
        g.setAttribute('aWaterY', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(water), 1));
        const scene = new THREE.Scene();
        const material = probeMaterial(vec4(lum, rough, positionWorld.y.sub(waterY), 1.0), THREE.FrontSide);
        scene.add(new THREE.Mesh(g, material));
        const px = await renderFloat(renderer, scene, camera, target);
        material.dispose();
        g.dispose();
        return px.data.slice() as Float32Array;
      };
      const wet = await read(waterY);
      const dry = await read(-1000);
      let highestAlbedo = -Infinity;
      let highestRough = -Infinity;
      const bins = new Map<string, { a: number; d: number; r: number; n: number; max: number; min: number }>();
      const binOf = (h: number): string | null =>
        h > 2.3 ? 'above 2.3' : h > 1.75 && h < 2.15 ? 'fringe 1.75..2.15' : h > 0.25 && h < 1.0 ? 'soaked 0.25..1.0'
          : h > -2 && h < -0.8 ? 'under 0.8..2' : h > -9 && h < -7 ? 'under 7..9' : h < -14.2 ? 'under 14+' : null;
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (wet[i * 4 + 3] < 0.5) continue;
        const h = wet[i * 4 + 2];
        const a = wet[i * 4], d = dry[i * 4];
        const dr = Math.abs(wet[i * 4 + 1] - dry[i * 4 + 1]);
        if (h > 0 && d > 0.005 && Math.abs(a / d - 1) > 0.02) highestAlbedo = Math.max(highestAlbedo, h);
        if (h > 0 && dr > 0.03) highestRough = Math.max(highestRough, h);
        const key = binOf(h);
        if (!key) continue;
        let b = bins.get(key);
        if (!b) bins.set(key, (b = { a: 0, d: 0, r: 0, n: 0, max: -Infinity, min: Infinity }));
        b.a += a;
        b.d += d;
        b.r += wet[i * 4 + 1];
        b.n++;
        b.max = Math.max(b.max, a / Math.max(d, 1e-4));
        b.min = Math.min(b.min, a / Math.max(d, 1e-4));
      }
      out[`${kind} @ ${label}`] = {
        highestAlbedoChange: +highestAlbedo.toFixed(2),
        highestRoughChange: +highestRough.toFixed(2),
        bins: Object.fromEntries([...bins].map(([k, b]) => [k, `albedo x${(b.a / b.d).toFixed(2)} [${b.min.toFixed(2)}..${b.max.toFixed(2)}] rough ${(b.r / b.n).toFixed(2)}`])),
      };
    }
  }
  target.dispose();
  return out;
}

/**
 * Renders a prop's albedo before and after a rigid motion of both object and camera. A texture that
 * rides with the object gives the same image; one projected in world or post-instance space does not.
 * world-space terrain() is the control: it must change.
 */
async function rigidChecks(renderer: THREE.WebGPURenderer, lib: ForgeMaterialLibrary): Promise<Record<string, unknown>> {
  const target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.FloatType });
  const motion = new THREE.Matrix4().compose(
    new THREE.Vector3(3.17, 1.31, -2.23),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.31, 0.83, 0.47)),
    new THREE.Vector3(1, 1, 1),
  );
  const out: Record<string, unknown> = {};
  for (const [label, kind, terrain] of [
    ['mesh', 'mesh', false], ['instanced', 'instanced', false], ['batched', 'batched', false], ['control terrain()', 'mesh', true],
  ] as const) {
    const source = (terrain ? lib.terrain('marble') : lib.surface('marble')) as THREE.MeshStandardNodeMaterial;
    const albedo = source.colorNode as unknown as THREE.Node<'vec3'>;
    const shot = async (moved: boolean): Promise<Float32Array> => {
      const material = probeMaterial(vec4(albedo, 1.0), THREE.DoubleSide);
      const geometry = new THREE.PlaneGeometry(2, 2, 6, 6);
      geometry.deleteAttribute('uv');
      geometry.setAttribute('aWaterY', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count).fill(-1000), 1));
      const local = new THREE.Matrix4().compose(
        new THREE.Vector3(0.2, -0.1, 0), new THREE.Quaternion(), new THREE.Vector3(1.9, 1.7, 0.6),
      );
      const world = moved ? motion.clone().multiply(local) : local;
      let object: THREE.Object3D;
      if (kind === 'mesh') {
        object = new THREE.Mesh(geometry, material);
        world.decompose(object.position, object.quaternion, object.scale);
      } else if (kind === 'instanced') {
        const inst = new THREE.InstancedMesh(geometry, material, 1);
        inst.setMatrixAt(0, world);
        inst.frustumCulled = false;
        object = inst;
      } else {
        const batch = new THREE.BatchedMesh(1, geometry.getAttribute('position').count, geometry.index!.count, material);
        batch.setMatrixAt(batch.addInstance(batch.addGeometry(geometry)), world);
        batch.frustumCulled = false;
        object = batch;
      }
      const camera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 0.1, 20);
      camera.position.set(0, 0, 6);
      camera.updateMatrixWorld();
      if (moved) camera.applyMatrix4(motion);
      camera.updateMatrixWorld();
      const scene = new THREE.Scene();
      scene.add(object);
      const px = await renderFloat(renderer, scene, camera, target);
      material.dispose();
      geometry.dispose();
      return px.data.slice() as Float32Array;
    };
    const before = await shot(false);
    const after = await shot(true);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (before[i * 4 + 3] < 0.5 || after[i * 4 + 3] < 0.5) continue;
      sum += Math.abs(before[i * 4] - after[i * 4]);
      n++;
    }
    out[label] = { pixels: n, meanAlbedoChange: +(sum / Math.max(n, 1)).toFixed(4) };
  }
  target.dispose();
  return out;
}

/** Watches the renderer from rAF while a bake runs, then overlaps two bakes. */
async function stateChecks(renderer: THREE.WebGPURenderer): Promise<Record<string, unknown>> {
  let frames = 0;
  let foreign = 0;
  let live = true;
  const seen = new Set<string>();
  const tick = () => {
    if (!live) return;
    frames++;
    const rt = renderer.getRenderTarget();
    if (rt !== null || renderer.getMRT() !== null) foreign++;
    seen.add(`${rt ? `${rt.textures[0].name}:${rt.width}` : 'canvas'}${renderer.getMRT() ? '+mrt' : ''}`);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const solo = createForgeMaterialLibrary(renderer, 'low');
  await solo.ready;
  live = false;
  solo.dispose();
  const single = { frames, seen: [...seen], framesWithForeignState: foreign, restored: renderer.getRenderTarget() === null && renderer.getMRT() === null };

  const a = createForgeMaterialLibrary(renderer, 'low');
  await new Promise((r) => setTimeout(r, 120));
  const b = createForgeMaterialLibrary(renderer, 'low');
  await Promise.all([a.ready, b.ready]);
  const overlap = { restored: renderer.getRenderTarget() === null && renderer.getMRT() === null };
  renderer.setRenderTarget(null);
  renderer.setMRT(null);
  a.dispose();
  b.dispose();

  // Quality switch mid-bake: dispose the first library while the second one is already baking.
  const first = createForgeMaterialLibrary(renderer, 'low');
  await new Promise((r) => setTimeout(r, 60));
  first.dispose();
  const second = createForgeMaterialLibrary(renderer, 'low');
  const errors: string[] = [];
  await Promise.all([first.ready, second.ready]).catch((e) => errors.push(String(e)));
  const switched = { restored: renderer.getRenderTarget() === null, errors };
  renderer.setRenderTarget(null);
  second.dispose();
  return { single, overlap, switched, texturesAfter: renderer.info.memory.textures };
}

async function main(): Promise<void> {
  const renderer = new THREE.WebGPURenderer({ antialias: false, forceWebGL: params.get('webgl') === '1' });
  renderer.setPixelRatio(1);
  renderer.setSize(640, 360);
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  const backend = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  const lib = createForgeMaterialLibrary(renderer, 'medium');
  await lib.ready;
  const stats: Record<string, unknown> = { backend, readyMs: lib.timings?.totalMs };
  stats.normals = await normalChecks(renderer, lib);
  stats.backFaces = await backFaceChecks(renderer, lib);
  stats.water = await waterChecks(renderer, lib);
  stats.rigid = await rigidChecks(renderer, lib);
  lib.dispose();
  if (params.get('state') !== '0') stats.state = await stateChecks(renderer);
  w.__stats = stats;
  document.getElementById('hud')!.textContent = JSON.stringify(stats, null, 1);
  w.__ready = true;
}

main().catch((e) => {
  console.error(String((e as Error).stack || e));
  w.__stats = { error: String(e) };
  w.__ready = true;
});
