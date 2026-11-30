/**
 * Terrain-only viewer: builds just the generic channel terrain (+ tunnel shells) with flat materials, a stand-in
 * water ribbon and sky from the tracks harness helpers. For terrain QA without the sector modules.
 *   dev/tracks-terrain.html?track=ironvale&quality=high&view=s:1800&back=60&up=25&look=120&lookUp=2&fog=1
 * Accepts every camera parameter of dev/tracks.html (view, back, up, side, look, lookUp, fov, ...).
 */
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { loadMeta } from './tracks-data';
import { createEnvironment } from './tracks-env';
import { createParams, parseQuery } from './tracks-params';
import { resolveView } from './tracks-views';
import { createStandInWater } from './tracks-water';

const W = window as unknown as Record<string, unknown>;
W.__ready = false;
const params = parseQuery(location.search, createParams());
const hud = document.getElementById('hud') as HTMLPreElement;

async function boot(): Promise<void> {
  const renderer = new THREE.WebGPURenderer({ antialias: false });
  renderer.setSize(innerWidth, innerHeight);
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 9000);
  const id = params.track;
  const entry = TRACK_BY_ID[id];
  const layout = getTrackLayout(id);
  const spline = new TrackSpline(layout.branches);
  const env = createEnvironment({
    scene, renderer, env: entry.environment, optics: entry.optics, ambientBoost: params.amb >= 0 ? params.amb : entry.environment.storm ? 3.5 : 2,
    shadows: params.shadows, exposure: params.exp,
  });
  const water = createStandInWater({ spline, optics: entry.optics, id, alpha: params.waterAlpha, ribbon: params.water, sea: params.sea });
  scene.add(water.group);
  const parts = createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: params.quality, bus: new EventBus() });
  const t0 = performance.now();
  const info = buildChannelTerrain(parts.ctx);
  const stats = parts.kit.flush(parts.root);
  scene.add(parts.root);
  const meta = loadMeta(id);
  const view = resolveView(params.view, {
    spline, layout, sectors: meta.sectors, landmarks: meta.landmarks, aspect: innerWidth / innerHeight, flyover: null,
  }, {
    back: params.back, up: params.up, side: params.side, look: params.look, lookUp: params.lookUp, dist: params.dist, alt: params.alt,
    tilt: params.tilt, t: params.t, fov: params.fov,
  });
  camera.fov = view.fov;
  camera.near = params.near;
  camera.far = Math.max(params.far, view.position.distanceTo(view.target) * 2.6);
  camera.up.copy(view.upVec);
  camera.position.copy(view.position);
  camera.lookAt(view.target);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  env.setFog(params.fog >= 0 ? params.fog : view.kind === 'overview' ? 0 : 1);
  env.update(camera, view.target, camera.far);
  for (let i = 0; i < 3; i++) renderer.render(scene, camera);
  hud.textContent = `${id} ${params.quality} view ${params.view}  tris ${stats.triangles} meshes ${stats.meshes} build ${(performance.now() - t0).toFixed(0)} ms  patches ${info.patches}`;
  W.__ready = true;
  console.log(`[smoke] terrain ready ${hud.textContent}`);
}
boot().catch((e: unknown) => { console.error(e); W.__ready = true; });
