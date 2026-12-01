/**
 * GPU cost of the DMT library at 1920 x 1080, from WebGPU timestamp queries: dev/dmt.html?view=bench, then
 * window.__dmt.bench() (node dev/dmtShots.mjs --bench). Each figure is the median of many single frames.
 * "full screen" means every pixel runs that shader once, so scale it by the share of the screen it covers.
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../src/rendering/vfx/tsl';
import type { DmtDetail } from '../src/rendering/trip/dmt/core';
import { DMT_PATTERN_IDS, type DmtPatternId } from '../src/rendering/trip/dmt/patterns';
import type { DmtUniforms } from '../src/rendering/trip/dmt/uniforms';
import type { DmtDrive } from '../src/rendering/trip/dmt/drive';
import { buildCourse } from './dmtScene';

const WIDTH = 1920;
const HEIGHT = 1080;

export interface BenchContext {
  renderer: THREE.WebGPURenderer;
  uniforms: DmtUniforms;
  drive: DmtDrive;
  /** One step of stand-in music. */
  step: (dt: number) => void;
  patternColor: (id: DmtPatternId, aspect: Node, frame: number, level: DmtDetail) => Node;
  frameOf: (id: DmtPatternId) => number;
}

const round = (v: number): number => Math.round(v * 100) / 100;

export async function runBench(ctx: BenchContext): Promise<Record<string, unknown>> {
  const { renderer, uniforms, step } = ctx;
  const backend = renderer.backend as unknown as {
    trackTimestamp?: boolean; isWebGPUBackend?: boolean;
    device?: { adapterInfo?: Record<string, string>; queue: { onSubmittedWorkDone(): Promise<void> } };
  };
  if (!backend.isWebGPUBackend || !backend.trackTimestamp) {
    return { error: 'WebGPU timestamp queries are not available here' };
  }
  const info = backend.device?.adapterInfo;
  for (let i = 0; i < 360; i++) step(1 / 60);

  /** Median GPU ms of `frame`, which may hold several passes. */
  const measure = async (frame: () => void, count = 24, warm = 6): Promise<number> => {
    const samples: number[] = [];
    for (let i = 0; i < count + warm; i++) {
      step(1 / 60);
      frame();
      const ms = await renderer.resolveTimestampsAsync('render');
      if (i >= warm && typeof ms === 'number') samples.push(ms);
    }
    samples.sort((a, b) => a - b);
    return samples.length ? round(samples[Math.floor(samples.length / 2)]!) : Number.NaN;
  };

  /**
   * Cross-check without idle gaps (an idle GPU drops its clocks): many frames queued back to back, then wait for
   * the queue. Wall clock per frame, so it includes CPU submission and is an upper bound on the GPU cost.
   */
  const throughput = async (frame: () => void, count = 240): Promise<number> => {
    for (let i = 0; i < 20; i++) frame();
    await backend.device!.queue.onSubmittedWorkDone();
    const from = performance.now();
    for (let i = 0; i < count; i++) {
      step(1 / 60);
      frame();
    }
    await backend.device!.queue.onSubmittedWorkDone();
    const ms = (performance.now() - from) / count;
    await renderer.resolveTimestampsAsync('render');
    return round(ms);
  };
  const busy: Record<string, number> = {};

  const target = new THREE.RenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType, depthBuffer: false });
  const quadFor = (color: Node): THREE.QuadMesh => {
    const material = new THREE.NodeMaterial();
    material.fragmentNode = T.vec4(color, 1);
    material.depthTest = false;
    material.depthWrite = false;
    return new THREE.QuadMesh(material);
  };
  const drawInto = (quad: THREE.QuadMesh) => (): void => {
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(null);
  };

  const baseline = await measure(drawInto(quadFor(T.vec3(T.uv(), 0.5))));
  const patterns: Record<string, { high: number; low: number }> = {};
  const aspect = T.uniform(WIDTH / HEIGHT);
  for (const id of DMT_PATTERN_IDS) {
    const result = { high: 0, low: 0 };
    for (const level of ['high', 'low'] as const) {
      const quad = quadFor(ctx.patternColor(id, aspect, ctx.frameOf(id), level));
      result[level] = await measure(drawInto(quad));
      (quad.material as THREE.Material).dispose();
    }
    patterns[id] = result;
    console.log(`[dmt] ${id}: high ${result.high} ms, low ${result.low} ms`);
  }

  const surfaces: Record<string, number> = {};
  for (const level of ['high', 'low'] as const) {
    const course = buildCourse(uniforms, level);
    course.camera.aspect = WIDTH / HEIGHT;
    course.camera.updateProjectionMatrix();
    const sceneTarget = new THREE.RenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType, samples: 4 });
    const draw = (): void => {
      renderer.setRenderTarget(sceneTarget);
      renderer.render(course.scene, course.camera);
      renderer.setRenderTarget(null);
    };
    const travel = (): void => course.update(220, ctx.drive.out.pulse, 6);

    // water filling the whole screen (includes its displaced vertices)
    course.props.visible = false;
    course.sky.visible = false;
    surfaces[`water full screen (${level})`] = await measure(() => {
      travel();
      course.camera.position.y = 30;
      course.camera.lookAt(course.camera.position.x, 0, course.camera.position.z - 22);
      course.camera.updateMatrixWorld();
      draw();
    });

    // sky filling the whole screen
    course.water.visible = false;
    course.sky.visible = true;
    surfaces[`sky full screen (${level})`] = await measure(() => {
      travel();
      course.camera.lookAt(course.camera.position.x, course.camera.position.y + 14, course.camera.position.z - 40);
      course.camera.updateMatrixWorld();
      draw();
    });

    course.props.visible = true;
    course.water.visible = true;
    surfaces[`stand-in race scene, 4x MSAA (${level})`] = await measure(() => {
      travel();
      draw();
    });
    busy[`stand-in race scene, 4x MSAA (${level})`] = await throughput(() => {
      travel();
      draw();
    });

    sceneTarget.dispose();
  }

  // CPU: the drive and the uniform write, per frame
  const started = performance.now();
  for (let i = 0; i < 20000; i++) step(1 / 60);
  const cpuUs = round(((performance.now() - started) / 20000) * 1000);

  target.dispose();
  return {
    resolution: `${WIDTH}x${HEIGHT}`,
    adapter: info ? `${info.vendor} ${info.architecture} ${info.description ?? ''}`.trim() : 'unknown',
    emptyFullScreenPassMs: baseline,
    patternFullScreenMs: patterns,
    surfacesMs: surfaces,
    busyQueueMsPerFrame: busy,
    cpuDriveAndUniformsUsPerFrame: cpuUs,
  };
}
