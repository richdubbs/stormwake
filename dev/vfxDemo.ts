/**
 * VFX preview and test harness: dev/vfx.html?quality=ultra
 *
 * quality=ultra|high|medium|low   env=solaris|storm        cam=chase|close|bow|side|hero|rear|top|pack|burst|mist
 * boats=N (default 7)             kt=150                   od=1 (Overdrive)   drift=1|-1   wall=1   air=1
 * rain=0..1                       mist=1|0                 novisual=1 (derive anchors from BoatState)
 * burst=<kind>[&bi=1][&bage=0.35] events=1 (drive bursts through the EventBus)
 * warp=4 (seconds simulated before first frame)            freeze=1 (hold that frame for screenshots)
 * mrt=game|plain|blend|1          view=normal|emissive|metalrough|depthfree   ao=1
 * aa=1                            webgl=1 (WebGL2 fallback)                   ui=0   vfx=0 (hide effects)
 * compile=1 (compileAsync before the first update, as a loading screen would)
 * clearing=0..1 (see-through over the player boat)   elevate=72 (raise the whole course)
 * scale=0.6..1.25 (scene pass resolution scale)
 * pipeline=1 (render through the game's real RendererPipeline instead of the stand-in post graph)
 * light=1 (VFX light scale; by default 1 in pipeline mode and dimmed to match the stand-in stage)
 */
import * as THREE from 'three/webgpu';
import * as tsl from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { createVFXSystem, type BurstType } from '../src/rendering/GPUVFXSystem';
import { createSpriteAtlases } from '../src/rendering/vfx/textures';
import { EventBus } from '../src/core/EventBus';
import { KT, type QualityPreset } from '../src/core/types';
import { buildStage, createFlatCourse, FakeRace, trackLook } from './vfxStage';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const T = tsl as unknown as Record<string, any>;

// Harness hooks for scripts/smoke.mjs. Not declared on the global Window type: other packages'
// preview pages use the same names with their own shapes.
const hooks = window as unknown as {
  __ready?: boolean;
  __stats?: Record<string, unknown>;
  __vfx?: ReturnType<typeof createVFXSystem>;
  __api?: Record<string, unknown>;
};

const params = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = params.get(name);
  return v === null || v === '' ? fallback : Number(v);
};
const flag = (name: string): boolean => params.get(name) === '1';

const quality = (params.get('quality') ?? 'ultra') as QualityPreset;
const storm = params.get('env') === 'storm';
const cameraName = params.get('cam') ?? 'chase';
const warp = num('warp', 4);
const freeze = flag('freeze');
const burstKind = params.get('burst') as BurstType | null;
const burstAge = num('bage', 0.35);
const burstIntensity = num('bi', 1);
const mrtMode = params.get('mrt');
const debugView = params.get('view');
const showVfx = params.get('vfx') !== '0';

/** ?atlas=1 shows the sprite atlases (coverage over a dark background, then normal xy). */
function showAtlases(renderer: THREE.WebGPURenderer): void {
  const { texture, uv, vec3, vec4, mix, vec2 } = T;
  const atlases = createSpriteAtlases();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-2, 2, 1, -1, 0, 10);
  camera.position.z = 5;
  [atlases.water, atlases.puff].forEach((map, row) => {
    for (let column = 0; column < 2; column++) {
      const material = new THREE.MeshBasicNodeMaterial();
      const sample = texture(map, uv());
      material.colorNode = column === 0
        ? vec4(mix(vec3(0.01, 0.04, 0.09), vec3(1), sample.r), 1)
        : vec4(vec3(vec2(sample.g, sample.b), sample.a), 1);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.98), material);
      mesh.scale.x = 0.62;
      mesh.position.set(-1.3 + column * 1.15 + 0.2, 0.5 - row, 0);
      scene.add(mesh);
    }
  });
  renderer.setAnimationLoop(() => {
    renderer.render(scene, camera);
    hooks.__ready = true;
  });
}

async function main(): Promise<void> {
  // Integration check against the real post graph. Loaded on demand: it belongs to another package.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pipeline: any = null;
  const pipelineBus = new EventBus();
  if (flag('pipeline')) {
    const module = await import('../src/rendering/RendererPipeline');
    pipeline = await module.createRendererPipeline(document.body, {
      quality, resolutionScale: num('scale', 1), bus: pipelineBus, forceWebGL: flag('webgl'),
    });
  }
  const renderer: THREE.WebGPURenderer = pipeline
    ? pipeline.renderer
    : new THREE.WebGPURenderer({ antialias: flag('aa'), forceWebGL: flag('webgl') });
  if (!pipeline) {
    renderer.setPixelRatio(1);
    renderer.setSize(innerWidth, innerHeight);
    document.body.appendChild(renderer.domElement);
    await renderer.init();
  }
  const backend = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  if (flag('atlas')) {
    document.getElementById('panel')!.style.display = 'none';
    showAtlases(renderer);
    return;
  }

  const look = trackLook(storm);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = look.env.exposure * 1.12;

  const level = num('elevate', 0);
  const course = createFlatCourse(storm, level);
  const stage = buildStage(look, course.water, course.spline, level);
  const scene = stage.scene;
  const camera = new THREE.PerspectiveCamera(66, innerWidth / innerHeight, 0.25, 9000);

  const speed = num('kt', 152);
  const race = new FakeRace(course.spline, course.water, {
    count: Math.max(0, Math.min(12, num('boats', 7))),
    knots: speed,
    overdrive: flag('od'),
    jumpAt: flag('air') ? warp : -1,
    drift: num('drift', 0),
    wall: flag('wall'),
  });
  for (const boat of race.boats) scene.add(boat.root);

  if (pipeline) {
    // The pipeline brings its own sky, sun and fog.
    scene.backgroundNode = null;
    scene.fog = null;
    for (const light of scene.children.filter((o) => (o as THREE.Light).isLight)) scene.remove(light);
    pipeline.applyEnvironment(scene, look.env);
  }

  const t0 = performance.now();
  const vfx = createVFXSystem(renderer, quality);
  const createMs = performance.now() - t0;
  hooks.__vfx = vfx;
  vfx.setEnvironment(look.env);
  vfx.setFoamTint(look.water.foamColor);
  // The stand-in stage is lit well below the real pipeline; ?light= overrides for calibration.
  vfx.setLightScale(num('light', pipeline ? 1 : storm ? 0.89 : 0.645));
  vfx.setRain(num('rain', look.env.rain));
  vfx.setChaseClearing(num('clearing', 1));
  if (params.get('mist') !== '0') vfx.setMistVolumes(stage.mistVolumes);
  if (showVfx) scene.add(vfx.group);
  const t1 = performance.now();
  await vfx.init();
  const initMs = performance.now() - t1;

  const bus = new EventBus();
  if (flag('events')) vfx.bindEventBus(bus);

  const visuals = flag('novisual') ? race.states.map(() => undefined) : race.boats;
  if (flag('novisual')) for (const b of race.boats) b.root.visible = true;

  // ───────── camera rigs ─────────
  const eye = new THREE.Vector3();
  const target = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const burstPoint = new THREE.Vector3(2, level, -330);
  let cameraMode = cameraName;
  const placeCamera = (): void => {
    const boat = race.states[0];
    let fov = 66;
    if (cameraMode === 'burst' || (!boat && cameraMode !== 'mist')) {
      const distance = num('dist', 34);
      eye.set(burstPoint.x + distance * 0.8, level + distance * 0.24, burstPoint.z + distance * 0.62);
      target.set(burstPoint.x, level + num('lookh', 5), burstPoint.z);
      fov = 55;
    } else if (cameraMode === 'mist') {
      eye.set(8, level + 7, -222);
      target.set(-40, level + 7, -264);
      fov = 55;
    } else {
      forward.set(-Math.sin(boat.yaw), 0, -Math.cos(boat.yaw));
      right.set(-forward.z, 0, forward.x);
      const base = boat.position;
      const half = boat.spec.length / 2;
      const at = (out: THREE.Vector3, f: number, r: number, u: number): THREE.Vector3 =>
        out.set(base.x + forward.x * f + right.x * r, base.y + u, base.z + forward.z * f + right.z * r);
      const speed01 = Math.min(1, boat.speed / (boat.spec.baseKt * KT));
      switch (cameraMode) {
        case 'close':
          at(eye, -half - 6, 0, 2.1);
          at(target, 9, 0, 0.9);
          fov = 72 + speed01 * 4 + (boat.overdrive ? 10 : 0);
          break;
        case 'bow':
          at(eye, 0.6, 0, 1.55);
          at(target, 20, 0, 1.0);
          fov = 76 + (boat.overdrive ? 10 : 0);
          break;
        case 'side':
          at(eye, -9, 27, 4.6);
          at(target, -11, 0, 3.2);
          fov = 54;
          break;
        case 'hero':
          at(eye, 13.5, 10.5, 2.5);
          at(target, -4, 0, 2.0);
          fov = 52;
          break;
        case 'rear':
          at(eye, -42, 15, 11);
          at(target, -6, 0, 3.4);
          fov = 55;
          break;
        case 'top':
          at(eye, -34, 6, 46);
          at(target, -13, 0, 0);
          fov = 50;
          break;
        case 'pack':
          at(eye, -24, -6, 7);
          at(target, 25, 2, 1);
          fov = 68;
          break;
        default:
          at(eye, -half - 8.2, 0, 2.9);
          at(target, 8, 0, 1.15);
          fov = 66 + speed01 * 10 + (boat.overdrive ? 13 : 0);
      }
    }
    if (params.has('fov')) fov = num('fov', fov);
    camera.position.copy(eye);
    camera.lookAt(target);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
  };

  // ───────── post graph: direct or MRT ─────────
  let post: THREE.RenderPipeline | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mrtScenePass: any = null;
  if (!pipeline && (mrtMode || debugView || flag('ao'))) {
    const { pass, mrt, output, emissive, normalView, metalness, roughness, vec2, vec3, vec4 } = T;
    const scenePass = pass(scene, camera);
    let targets;
    if (mrtMode === 'game') {
      // Same blend setup as rendering/PostEffectsTSL.createSceneMRT().
      targets = mrt({
        output,
        emissive: vec4(emissive, output.a),
        normal: vec4(normalView, output.a),
        metalrough: vec4(metalness, roughness, 0, output.a),
      });
      for (const name of ['emissive', 'normal', 'metalrough']) {
        targets.setBlendMode(name, new THREE.BlendMode(THREE.MaterialBlending));
      }
    } else {
      // The contract exactly as written.
      targets = mrt({ output, emissive, normal: normalView, metalrough: vec2(metalness, roughness) });
      if (mrtMode === 'blend') {
        for (const name of ['emissive', 'normal', 'metalrough']) {
          targets.setBlendMode(name, new THREE.BlendMode(THREE.NormalBlending));
        }
      }
    }
    scenePass.setMRT(targets);
    // ?scale=0.6..1.25 mimics the game's dynamic resolution slider.
    if (params.has('scale')) scenePass.setResolutionScale(num('scale', 1));
    mrtScenePass = scenePass;
    const color = scenePass.getTextureNode('output');
    post = new THREE.RenderPipeline(renderer);
    if (debugView === 'normal') {
      const n = scenePass.getTextureNode('normal').xyz;
      post.outputNode = vec4(n.normalize().mul(0.5).add(0.5), 1);
      renderer.toneMapping = THREE.NoToneMapping;
    } else if (debugView === 'emissive') {
      post.outputNode = vec4(scenePass.getTextureNode('emissive').xyz.mul(0.35), 1);
    } else if (debugView === 'metalrough') {
      const mr = scenePass.getTextureNode('metalrough');
      post.outputNode = vec4(mr.x, mr.y, 0, 1);
      renderer.toneMapping = THREE.NoToneMapping;
    } else {
      let hdr = color;
      if (flag('ao')) {
        const aoPass = ao(scenePass.getTextureNode('depth'), scenePass.getTextureNode('normal'), camera);
        aoPass.resolutionScale = 0.5;
        aoPass.radius.value = 2.2;
        const occlusion = aoPass.getTextureNode().x;
        hdr = flag('aoonly') ? vec4(vec3(occlusion), 1) : vec4(color.rgb.mul(occlusion), color.a);
      }
      // Like the game pipeline: bloom the colour plus an extra contribution from the emissive target.
      const emissiveBuffer = scenePass.getTextureNode('emissive');
      const bloomInput = vec4(color.rgb.min(vec3(14)).add(emissiveBuffer.rgb.min(vec3(14)).mul(0.5)), 1);
      const glow = bloom(bloomInput, look.env.bloom.strength, look.env.bloom.radius, look.env.bloom.threshold);
      post.outputNode = flag('aoonly') ? hdr : hdr.add(glow);
    }
  }
  if (pipeline) pipeline.setView(scene, camera);
  const draw = (): void => {
    stage.water.update(simTime, camera);
    if (pipeline) {
      pipeline.update(1 / 60, simTime, race.states[0]?.position ?? burstPoint);
      pipeline.render();
    } else if (post) post.render();
    else renderer.render(scene, camera);
  };

  // ───────── simulation ─────────
  let simTime = 0;
  const STEP = 1 / 60;
  let burstFired = false;
  const fireBurst = (kind: BurstType, intensity = burstIntensity): void => {
    const boat = race.states[0];
    let x = burstPoint.x;
    let y = burstPoint.y;
    let z = burstPoint.z;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    if (cameraMode !== 'burst' && boat) {
      const fx = -Math.sin(boat.yaw);
      const fz = -Math.cos(boat.yaw);
      const ahead = kind === 'sparks' || kind === 'embers' || kind === 'spray' ? 1 : num('ahead', 26);
      x = boat.position.x + fx * ahead - fz * num('side', 3.5);
      z = boat.position.z + fz * ahead + fx * num('side', 3.5);
      y = kind === 'sparks' || kind === 'embers' ? boat.position.y + 0.8 : level;
    }
    if (kind === 'sparks') {
      dx = -0.4;
      dy = 0.5;
      dz = 0.8;
    }
    if (kind === 'wood' || kind === 'debris') {
      dx = 0.1;
      dy = 0.7;
      dz = -0.6;
    }
    if (kind === 'spray') {
      dx = 0.7;
      dy = 0.7;
      dz = 0;
    }
    vfx.burst(kind, x, y, z, intensity, dx, dy, dz);
  };

  const step = (dt: number): void => {
    simTime += dt;
    race.update(simTime);
    placeCamera();
    if (burstKind && !burstFired && simTime >= warp - burstAge) {
      burstFired = true;
      fireBurst(burstKind);
    }
    if (flag('events') && Math.floor(simTime * 2) !== Math.floor((simTime - dt) * 2) && race.states[0]) {
      // Exercise the event wiring with a rotating selection of gameplay events.
      const which = Math.floor(simTime * 2) % 6;
      const p0 = race.states[0].position;
      const where = { x: p0.x + 4, y: p0.y, z: p0.z - 22 };
      if (which === 0) bus.emit('slam', 0, 0.8, where);
      if (which === 1) bus.emit('land', 0, 0, where, 1.2);
      if (which === 2) bus.emit('collide:wall', 0, 0.8, where);
      if (which === 3) bus.emit('break', 0, 1, where, 0, 2);
      if (which === 4) bus.emit('pickup', 0, 1, where, 0, 1);
      if (which === 5) bus.emit('explode', 0, 8, where, 0, 1);
    }
    vfx.setFlash(storm && simTime % 7 > 6.9 ? num('flash', 0) : num('flash', 0));
    vfx.update(dt, simTime, camera, race.states, visuals, course.water);
  };

  if (flag('compile')) {
    // What the game's loading screen does: compile every pipeline before the first update().
    placeCamera();
    const started = performance.now();
    if (mrtScenePass) await mrtScenePass.compileAsync(renderer);
    else await renderer.compileAsync(scene, camera);
    console.log(`[smoke] compileAsync ${Math.round(performance.now() - started)} ms`);
  }

  const warmStart = performance.now();
  const steps = Math.round(warp / STEP);
  for (let i = 0; i < steps; i++) {
    step(STEP);
    // Render a few early frames so pipelines compile the way they would in the game.
    if (i < 3) draw();
    if (i % 40 === 39) await new Promise((r) => requestAnimationFrame(r));
  }
  const warmMs = performance.now() - warmStart;
  if (steps === 0) {
    race.update(0);
    placeCamera();
  }

  // ───────── UI ─────────
  const panel = document.getElementById('panel')!;
  const stats = document.getElementById('stats')!;
  if (params.get('ui') === '0') panel.style.display = 'none';
  const buttons = document.getElementById('buttons')!;
  const addButton = (label: string, action: () => void): void => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = action;
    buttons.appendChild(b);
  };
  const kinds: BurstType[] = ['splash', 'crown', 'spray', 'sparks', 'explosion', 'debris', 'wood', 'mist', 'embers', 'geyser'];
  for (const kind of kinds) addButton(kind, () => fireBurst(kind));
  for (const mode of ['chase', 'close', 'bow', 'side', 'hero', 'rear', 'top', 'pack', 'burst', 'mist']) {
    addButton(`cam:${mode}`, () => {
      cameraMode = mode;
    });
  }
  let rainOn = num('rain', look.env.rain) > 0;
  addButton('rain', () => {
    rainOn = !rainOn;
    vfx.setRain(rainOn ? 1 : 0);
  });
  for (const q of ['ultra', 'high', 'medium', 'low'] as QualityPreset[]) addButton(q, () => vfx.setQuality(q));

  let frames = 0;
  let frozen = freeze;
  let last = performance.now();
  let fps = 0;
  hooks.__api = {
    step: (seconds: number) => {
      for (let i = 0; i < Math.round(seconds / STEP); i++) step(STEP);
    },
    burst: fireBurst,
    setCamera: (mode: string) => {
      cameraMode = mode;
      placeCamera();
    },
    setFrozen: (v: boolean) => {
      frozen = v;
    },
    renderer,
    race,
    water: course.water,
    level,
    camera,
    scene,
    THREE,
    tsl: T,
    /** A second system, wired like the first, for create/dispose leak checks. */
    createVfx: async () => {
      const extra = createVFXSystem(renderer, quality);
      extra.setEnvironment(look.env);
      extra.setMistVolumes(stage.mistVolumes);
      scene.add(extra.group);
      await extra.init();
      return extra;
    },
    time: () => simTime,
  };

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const real = Math.min(0.05, (now - last) / 1000);
    last = now;
    fps += (1 / Math.max(real, 1e-3) - fps) * 0.05;
    if (!frozen) {
      if (simTime > 11) simTime = 1; // stay on the straight
      step(real);
    }
    renderer.info.autoReset = false;
    renderer.info.reset();
    draw();
    frames++;
    const info = vfx.stats();
    hooks.__stats = {
      backend,
      ...info,
      sceneDrawCalls: renderer.info.render.drawCalls,
      createMs: Math.round(createMs),
      initMs: Math.round(initMs),
      warmMs: Math.round(warmMs),
      fps: Math.round(fps),
      simTime: Number(simTime.toFixed(2)),
    };
    if (frames % 10 === 1) {
      stats.textContent = `${backend}  ${quality}  capacity ${info.capacity}\nspawned/frame ${info.spawned}  commands ${info.commands}  dropped ${info.dropped}\n` +
        `vfx draws ${info.drawCalls}  total draws ${renderer.info.render.drawCalls}\nfps ${Math.round(fps)} (shared GPU: not meaningful)`;
    }
    if (frames === 4) hooks.__ready = true;
  });
}

main().catch((error) => {
  console.error(String((error as Error).stack ?? error));
});
