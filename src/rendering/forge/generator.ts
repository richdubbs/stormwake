/**
 * Bakes every texture set on the GPU with render-to-texture (works on WebGPU and the WebGL2 fallback).
 *
 * Per set: recipe pass -> float scratch pair, then one shared "resolve" pass that derives the normal and
 * ambient occlusion from the height field and writes the final RGBA8 pair (mip-mapped). Utility passes
 * share the scratch targets and are copied into the layers of one array texture.
 *
 * All recipe pipelines are precompiled together through one Scene so the browser builds them in
 * parallel. QuadMesh is deliberately not used: it swaps the material's vertex node at draw time, which
 * makes precompiled pipelines miss and compiles every shader twice.
 *
 * The caller's renderer state survives the whole bake, including frames it renders while pipelines
 * are still compiling (see compileOffscreen).
 */
import * as THREE from 'three/webgpu';
import {
  Fn, array, dot, float, int, max, mix, normalize, property, texture, uniform, uv, vec2, vec3, vec4,
  vertexIndex, mrt, clamp,
} from 'three/tsl';
import type { QualityPreset } from '../../core/types';
import {
  COMPILE_ORDER, SETS, SET_NAMES, UTILITY_LAYER_COUNT, UTILITY_PASSES, anisotropyFor, textureSizeFor, utilitySizeFor,
  type SetName, type SurfaceSetDef, type UtilityPassName,
} from './sets';

export interface ForgedSet {
  readonly name: SetName;
  readonly size: number;
  readonly tile: number;
  readonly albedo: THREE.Texture; // rgb colour, a roughness
  readonly packed: THREE.Texture; // rg normal, b ao, a metalness
  readonly target: THREE.RenderTarget;
}

export interface ForgeTargets {
  sets: Map<SetName, ForgedSet>;
  /** One array texture holding every utility layer. */
  utility: THREE.RenderTarget;
}

export interface ForgeTimings {
  totalMs: number;
  compileMs: number;
  submitMs: number;
  gpuDrainMs: number;
  sets: number;
}

function configureMap(t: THREE.Texture, colorSpace: string, anisotropy: number): void {
  t.colorSpace = colorSpace;
  t.type = THREE.UnsignedByteType;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
}

/** Final targets exist as soon as this returns, so materials can be created before baking finishes. */
export function createForgeTargets(quality: QualityPreset): ForgeTargets {
  const sets = new Map<SetName, ForgedSet>();
  const anisotropy = anisotropyFor(quality);
  for (const name of SET_NAMES) {
    const size = textureSizeFor(name, quality);
    const target = new THREE.RenderTarget(size, size, { count: 2, depthBuffer: false });
    const [albedo, packed] = target.textures;
    albedo.name = 'forgeAlbedo';
    packed.name = 'forgePacked';
    configureMap(albedo, THREE.SRGBColorSpace, anisotropy);
    configureMap(packed, THREE.NoColorSpace, anisotropy);
    sets.set(name, { name, size, tile: SETS[name].tile, albedo, packed, target });
  }
  const size = utilitySizeFor(quality);
  const utility = new THREE.RenderTarget(size, size, { depth: UTILITY_LAYER_COUNT, depthBuffer: false });
  utility.texture.name = 'forgeUtility';
  // r187 only sets this flag from setSize(), not from the constructor.
  utility.texture.isArrayTexture = true;
  configureMap(utility.texture, THREE.NoColorSpace, anisotropy);
  return { sets, utility };
}

function createScratch(size: number): THREE.RenderTarget {
  const rt = new THREE.RenderTarget(size, size, { count: 2, depthBuffer: false, type: THREE.HalfFloatType });
  rt.textures[0].name = 'forgeSurfA';
  rt.textures[1].name = 'forgeSurfB';
  for (const t of rt.textures) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
  }
  return rt;
}

function fullscreenGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, -1, 0, 1, 2, 1], 2));
  return g;
}

function passMaterial(): THREE.NodeMaterial {
  const m = new THREE.NodeMaterial();
  m.vertexNode = vec4(
    array([float(-1), float(-1), float(3)]).element(vertexIndex),
    array([float(3), float(-1), float(-1)]).element(vertexIndex),
    0.0,
    1.0,
  );
  m.depthTest = false;
  m.depthWrite = false;
  m.fog = false;
  m.lights = false;
  m.toneMapped = false;
  return m;
}

/** First pass of a surface set or a utility pass: both write the float scratch pair. */
function recipeMaterial(name: SetName | UtilityPassName): THREE.NodeMaterial {
  const material = passMaterial();
  material.name = `forge:${name}`;
  const second = property('vec4', 'forgeSecond');
  const first = Fn(() => {
    const st = uv();
    if (name === 'wetPass' || name === 'causticPass') {
      const p = UTILITY_PASSES[name].recipe(st);
      second.assign(p.b ?? vec4(0));
      return p.a;
    }
    const s = (SETS[name] as SurfaceSetDef).recipe(st);
    second.assign(vec4(s.height, s.metal ?? float(0), s.ao ?? float(1), 1));
    return vec4(max(s.albedo, vec3(0)), s.rough);
  })();
  material.fragmentNode = mrt({ forgeSurfA: first, forgeSurfB: second });
  return material;
}

/** The shared second pass. Texture nodes and uniforms are repointed per set; the pipeline is reused. */
function createResolvePass(placeholder: THREE.RenderTarget) {
  const texA = texture(placeholder.textures[0]);
  const texB = texture(placeholder.textures[1]);
  const texel = uniform(1 / 1024);
  const slopeScale = uniform(1); // relief / (8 * texel size in metres), for the Sobel kernel
  const reliefOverTile = uniform(0.01);
  const aoStrength = uniform(1);
  const cavity = uniform(0.25);

  const packedOut = property('vec4', 'forgeResolved');
  const colourOut = Fn(() => {
    const st = uv();
    const a = texA.sample(st).level(int(0)).toVar();
    const b = texB.sample(st).level(int(0)).toVar();
    const h = (ox: number, oy: number) => texB.sample(st.add(vec2(ox, oy).mul(texel))).level(int(0)).x;
    // Sobel gradient of the height field.
    const tl = h(-1, 1).toVar();
    const tr = h(1, 1).toVar();
    const bl = h(-1, -1).toVar();
    const br = h(1, -1).toVar();
    const dx = tr.add(h(1, 0).mul(2)).add(br).sub(tl.add(h(-1, 0).mul(2)).add(bl));
    const dy = tl.add(h(0, 1).mul(2)).add(tr).sub(bl.add(h(0, -1).mul(2)).add(br));
    const n = normalize(vec3(dx.mul(slopeScale).negate(), dy.mul(slopeScale).negate(), 1.0)).toVar();

    // Horizon-style occlusion: how steeply do neighbours at three radii rise above this texel?
    const occ = float(0).toVar();
    const radii = [0.0045, 0.014, 0.036];
    radii.forEach((r, ri) => {
      for (let k = 0; k < 8; k++) {
        const ang = ((k + ri * 0.33) / 8) * Math.PI * 2;
        const off = vec2(Math.cos(ang) * r, Math.sin(ang) * r);
        const rise = texB.sample(st.add(off)).level(int(0)).x.sub(b.x);
        const slope = max(rise.mul(reliefOverTile).div(r), 0);
        occ.addAssign(slope.div(slope.add(0.75)));
      }
    });
    const ao = clamp(float(1).sub(occ.div(24).mul(aoStrength).mul(1.6)), 0, 1).mul(b.z).toVar();

    const surfacePacked = vec4(dot(n, vec3(1, 0, 0)).mul(0.5).add(0.5), n.y.mul(0.5).add(0.5), ao, b.y);
    packedOut.assign(surfacePacked);
    return vec4(a.rgb.mul(mix(float(1), ao, cavity)), a.a);
  })();

  const material = passMaterial();
  material.name = 'forge:resolve';
  material.fragmentNode = mrt({ forgeAlbedo: colourOut, forgePacked: packedOut });
  return { material, texA, texB, texel, slopeScale, reliefOverTile, aoStrength, cavity };
}

/** Copies one scratch texture into a layer of the utility array. */
function createLayerCopyPass(placeholder: THREE.RenderTarget) {
  const source = texture(placeholder.textures[0]);
  const material = passMaterial();
  material.name = 'forge:layerCopy';
  material.fragmentNode = source.sample(uv()).level(int(0));
  return { material, source };
}

type DeviceBackend = { device?: GPUDevice };

interface PreCompileHooks {
  _beginPreCompile?: (this: THREE.WebGPURenderer, state: object) => void;
  _finishPreCompile?: (this: THREE.WebGPURenderer) => void;
  _precompilationState?: object | null;
}

interface Binding {
  target: THREE.RenderTarget | null;
  face: number;
  mip: number;
  mrt: ReturnType<THREE.WebGPURenderer['getMRT']>;
}

const captureBinding = (r: THREE.WebGPURenderer): Binding => ({
  target: r.getRenderTarget(), face: r.getActiveCubeFace(), mip: r.getActiveMipmapLevel(), mrt: r.getMRT(),
});

function applyBinding(r: THREE.WebGPURenderer, b: Binding): void {
  r.setRenderTarget(b.target, b.face, b.mip);
  r.setMRT(b.mrt);
}

/**
 * compileAsync() with the caller's render target and MRT left alone.
 *
 * r187 compiles in slices and, after each one, re-binds whatever target was current when the compile
 * started. Left alone that leaks the forge's offscreen target into every frame the app draws during
 * the bake, and a bake started while another is compiling can capture it as the "caller's" target and
 * leave the renderer pointing at a disposed one: a black screen. So each slice is wrapped to put back
 * the binding it found on entry. If a three upgrade removes those hooks, the binding is still put
 * back once the compile settles.
 */
async function compileOffscreen(
  renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.RenderTarget,
): Promise<void> {
  const hooks = renderer as unknown as PreCompileHooks;
  const begin = hooks._beginPreCompile;
  const finish = hooks._finishPreCompile;
  const wrappable = typeof begin === 'function' && typeof finish === 'function';
  /** What to put back when the slice running under a given three state object ends. */
  const found = new WeakMap<object, Binding>();
  const ownBegin = Object.prototype.hasOwnProperty.call(hooks, '_beginPreCompile');
  const ownFinish = Object.prototype.hasOwnProperty.call(hooks, '_finishPreCompile');
  if (wrappable) {
    hooks._beginPreCompile = function (state) {
      found.set(state, captureBinding(this));
      begin.call(this, state);
    };
    hooks._finishPreCompile = function () {
      const state = hooks._precompilationState;
      finish.call(this);
      const binding = state ? found.get(state) : undefined;
      if (binding) applyBinding(this, binding);
    };
  }
  const caller = captureBinding(renderer);
  try {
    renderer.setMRT(null);
    renderer.setRenderTarget(target);
    // r187: compileAsync() takes the depth and stencil flags from the renderer, render() takes them from the target. On
    // the forge's depthless targets that is another pipeline on WebGPU: every precompiled one missed and the draw built
    // it a second time. The flags are read before compileAsync first yields, so they are put straight back.
    const { depth, stencil } = renderer;
    renderer.depth = target.depthBuffer;
    renderer.stencil = target.stencilBuffer;
    let done: Promise<unknown>;
    try {
      done = renderer.compileAsync(scene, camera);
    } finally {
      renderer.depth = depth;
      renderer.stencil = stencil;
    }
    // compileAsync returns from inside its first slice (still building) or between two slices.
    const running = wrappable ? hooks._precompilationState : null;
    if (running) found.set(running, caller);
    else applyBinding(renderer, caller);
    await done;
  } finally {
    if (wrappable) {
      if (ownBegin) hooks._beginPreCompile = begin;
      else delete hooks._beginPreCompile;
      if (ownFinish) hooks._finishPreCompile = finish;
      else delete hooks._finishPreCompile;
    } else {
      applyBinding(renderer, caller);
    }
  }
}

/** One bake at a time per renderer: three's incremental compile keeps its state on the renderer. */
const queues = new WeakMap<THREE.WebGPURenderer, Promise<unknown>>();

function queued<T>(renderer: THREE.WebGPURenderer, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(renderer) ?? Promise.resolve();
  const run = previous.then(work, work);
  queues.set(renderer, run.catch(() => undefined));
  return run;
}

/**
 * Renders every set into its final target. Renderer state is left as the caller had it.
 * `shouldAbort` lets a disposed library stop before touching freed targets.
 */
export function bakeSets(
  renderer: THREE.WebGPURenderer,
  targets: ForgeTargets,
  shouldAbort: () => boolean,
): Promise<ForgeTimings> {
  return queued(renderer, () => bake(renderer, targets, shouldAbort));
}

async function bake(
  renderer: THREE.WebGPURenderer,
  targets: ForgeTargets,
  shouldAbort: () => boolean,
): Promise<ForgeTimings> {
  const aborted: ForgeTimings = { totalMs: 0, compileMs: 0, submitMs: 0, gpuDrainMs: 0, sets: 0 };
  if (shouldAbort()) return aborted;
  const t0 = performance.now();
  const geometry = fullscreenGeometry();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const recipeScene = new THREE.Scene();
  const resolveScene = new THREE.Scene();
  const copyScene = new THREE.Scene();
  const scratch = new Map<number, THREE.RenderTarget>();
  const scratchFor = (size: number) => {
    let s = scratch.get(size);
    if (!s) scratch.set(size, (s = createScratch(size)));
    return s;
  };
  const fullscreen = (scene: THREE.Scene, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };

  // Pipelines are built in creation order.
  const jobs = COMPILE_ORDER.map((name) => {
    const mesh = fullscreen(recipeScene, recipeMaterial(name));
    if (name === 'wetPass' || name === 'causticPass') {
      return { mesh, pass: UTILITY_PASSES[name], set: null, scratch: scratchFor(targets.utility.width) };
    }
    const set = targets.sets.get(name);
    if (!set) throw new Error(`forge: missing target for "${name}"`);
    return { mesh, pass: null, set, scratch: scratchFor(set.size) };
  });
  // A tiny stand-in lets the later passes compile without sampling a target they render into.
  const placeholder = createScratch(4);
  const resolve = createResolvePass(placeholder);
  fullscreen(resolveScene, resolve.material);
  const copy = createLayerCopyPass(placeholder);
  fullscreen(copyScene, copy.material);

  /** Runs a synchronous block under neutral renderer state and puts the caller's state back. */
  const isolated = <T>(work: () => T): T => {
    const saved = THREE.RendererUtils.resetRendererState(renderer, {} as never);
    try {
      return work();
    } finally {
      THREE.RendererUtils.restoreRendererState(renderer, saved);
    }
  };
  const precompile = (scene: THREE.Scene, target: THREE.RenderTarget) =>
    compileOffscreen(renderer, scene, camera, target);

  try {
    await precompile(recipeScene, jobs[0].scratch);
    if (shouldAbort()) return aborted;
    await precompile(resolveScene, jobs[0].set!.target);
    if (shouldAbort()) return aborted;
    await precompile(copyScene, targets.utility);
    if (shouldAbort()) return aborted;
    const compileMs = performance.now() - t0;

    // ── Draw. ──
    const tDraw = performance.now();
    isolated(() => {
      for (const job of jobs) job.mesh.visible = false;
      for (const job of jobs) {
        job.mesh.visible = true;
        renderer.setRenderTarget(job.scratch);
        renderer.render(recipeScene, camera);
        job.mesh.visible = false;

        if (job.pass) {
          for (const [source, layer] of [[0, job.pass.a], [1, job.pass.b]] as const) {
            if (layer === undefined) continue;
            copy.source.value = job.scratch.textures[source];
            renderer.setRenderTarget(targets.utility, layer);
            renderer.render(copyScene, camera);
          }
          continue;
        }
        const set = job.set!;
        const def: SurfaceSetDef = SETS[set.name];
        resolve.texA.value = job.scratch.textures[0];
        resolve.texB.value = job.scratch.textures[1];
        resolve.texel.value = 1 / set.size;
        resolve.slopeScale.value = (def.relief * set.size) / (8 * def.tile);
        resolve.reliefOverTile.value = def.relief / def.tile;
        resolve.aoStrength.value = def.ao;
        resolve.cavity.value = def.cavity;
        renderer.setRenderTarget(set.target);
        renderer.render(resolveScene, camera);
      }
    });
    const submitMs = performance.now() - tDraw;

    const tDrain = performance.now();
    const device = (renderer.backend as unknown as DeviceBackend).device;
    if (device) await device.queue.onSubmittedWorkDone();
    const gpuDrainMs = performance.now() - tDrain;

    return { totalMs: performance.now() - t0, compileMs, submitMs, gpuDrainMs, sets: targets.sets.size };
  } finally {
    for (const job of jobs) (job.mesh.material as THREE.Material).dispose();
    resolve.material.dispose();
    copy.material.dispose();
    geometry.dispose();
    placeholder.dispose();
    for (const s of scratch.values()) s.dispose();
  }
}
