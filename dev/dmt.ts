/**
 * DMT pattern library preview: dev/dmt.html. The library paints things in the world; it has no screen layer.
 *
 *   view=race      the stand-in course from the racing camera
 *   view=gallery   every pattern in a grid (ids=a,b,c for a subset)
 *   view=water     the mock water plane from above (height=<m>, ahead=<m> to the point looked at, lookx=<m>)
 *   view=sky       the sky dome (lookx, looky)
 *   view=surfaces  walls, arches, creatures and boats from the side
 *   view=pattern&p=mandala       one pattern full screen (frame=<units> to zoom)
 *   view=bench     GPU timings at 1920 x 1080 (node dev/dmtShots.mjs --bench)
 *   window.__dmt.flash(s)  rendered no-strobing probe of the current view (node dev/dmtShots.mjs --flash "name:query:s")
 * Common: webgl=1 (WebGL2 fallback), detail=low, intensity=1, boost=0, speed=38, start=0, ui=0,
 *         hide=sky,water,props (leave parts of the course out)
 */
import * as THREE from 'three/webgpu';
import { songBeatAt, kickEnvelope } from '../src/core/beatClock';
import { T, type Node } from '../src/rendering/vfx/tsl';
import { DmtDrive, createDmtAudio } from '../src/rendering/trip/dmt/drive';
import { DmtUniforms } from '../src/rendering/trip/dmt/uniforms';
import { DMT_PATTERNS, DMT_PATTERN_IDS, type DmtPatternId } from '../src/rendering/trip/dmt/patterns';
import { dmtDisplayNode } from '../src/rendering/trip/dmt/palette';
import { dmtPaintSignal, dmtPixelNode, dmtSignalNode } from '../src/rendering/trip/dmt/mapping';
import type { DmtDetail } from '../src/rendering/trip/dmt/core';
import { buildCourse, displayQuad } from './dmtScene';
import { runBench } from './dmtBench';
import { runFlashProbe } from './dmtFlash';

const hooks = window as unknown as { __ready?: boolean; __failed?: string; __dmt?: Record<string, unknown> };
const params = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = params.get(name);
  return v === null || v === '' ? fallback : Number(v);
};

const detail: DmtDetail = params.get('detail') === 'low' || params.get('webgl') === '1' ? 'low' : 'high';

export interface View {
  /** Draw the current state to the canvas. dt is the visual time since the last draw. */
  render(dt: number): void;
  resize(width: number, height: number): void;
}

export interface Stage {
  renderer: THREE.WebGPURenderer;
  uniforms: DmtUniforms;
  drive: DmtDrive;
  detail: DmtDetail;
  /** Visual and music time, s. */
  clock: { t: number };
}

const drive = new DmtDrive();
const uniforms = new DmtUniforms();
const audio = createDmtAudio();
const clock = { t: 0 };
audio.intensity = num('intensity', 1);
const boost = num('boost', 0);

/** One step of stand-in music: the game's 150 BPM clock with plausible band levels. */
function step(dt: number): void {
  clock.t += dt;
  const t = clock.t;
  audio.songBeat = songBeatAt(t);
  audio.bpm = 150;
  const kick = kickEnvelope(t);
  audio.beat = kick > 0.8 ? 1 : 0;
  audio.bass = 0.3 + 0.6 * kick;
  audio.mids = 0.5 + 0.32 * Math.sin(t * 0.83) + 0.14 * Math.sin(t * 3.1);
  audio.highs = 0.45 + 0.3 * Math.sin(t * 1.9 + 2) + 0.2 * Math.sin(t * 5.3);
  audio.boost = boost;
  uniforms.write(drive.update(dt, audio));
}

function quadFor(colorNode: Node): THREE.QuadMesh {
  const material = new THREE.MeshBasicNodeMaterial();
  material.fragmentNode = T.vec4(colorNode, 1);
  material.depthTest = false;
  material.depthWrite = false;
  return new THREE.QuadMesh(material);
}

/** A pattern filling the current viewport; `aspect` is the viewport's width over height. */
export function patternColor(id: DmtPatternId, aspect: Node, frame: Node | number, level: DmtDetail): Node {
  return T.Fn(() => {
    // on a full-screen quad uv.y runs DOWN: patterns are y up
    const p = T.uv().sub(0.5).mul(T.vec2(aspect, -1)).mul(2).mul(frame).toVar();
    const px = dmtPixelNode(p).toVar();
    const paint = dmtPaintSignal(dmtSignalNode(id, p, px, uniforms, level), uniforms);
    return dmtDisplayNode(paint.color.add(paint.glow.mul(0.1)));
  })();
}

function labels(entries: { text: string; x: number; y: number }[]): void {
  const host = document.getElementById('labels')!;
  host.replaceChildren(...entries.map((e) => {
    const span = document.createElement('span');
    span.textContent = e.text;
    span.style.left = `${e.x}px`;
    span.style.top = `${e.y}px`;
    return span;
  }));
}

function galleryView(stage: Stage): View {
  const ids = (params.get('ids')?.split(',') as DmtPatternId[] | undefined) ?? [...DMT_PATTERN_IDS];
  const columns = ids.length <= 4 ? 2 : ids.length <= 9 ? 3 : 4;
  const rows = Math.ceil(ids.length / columns);
  const aspect = T.uniform(1);
  const quads = ids.map((id) => quadFor(patternColor(id, aspect, DMT_PATTERNS[id].frame, stage.detail)));
  let width = innerWidth;
  let height = innerHeight;
  return {
    resize(w, h) {
      width = w;
      height = h;
      aspect.value = (w / columns) / (h / rows);
      if (params.get('ui') !== '0') {
        labels(ids.map((id, i) => ({
          text: DMT_PATTERNS[id].title, x: (i % columns) * (w / columns) + 6, y: Math.floor(i / columns) * (h / rows) + 5,
        })));
      }
    },
    render() {
      const { renderer } = stage;
      const w = width / columns;
      const h = height / rows;
      renderer.autoClear = false;
      renderer.setScissorTest(true);
      quads.forEach((quad, i) => {
        const x = Math.round((i % columns) * w);
        const y = Math.round(Math.floor(i / columns) * h);
        renderer.setViewport(x, y, Math.round(w) - 2, Math.round(h) - 2);
        renderer.setScissor(x, y, Math.round(w) - 2, Math.round(h) - 2);
        quad.render(renderer);
      });
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      renderer.autoClear = true;
    },
  };
}

function patternView(stage: Stage): View {
  const id = (params.get('p') ?? 'mandala') as DmtPatternId;
  const aspect = T.uniform(1);
  const quad = quadFor(patternColor(id, aspect, num('frame', DMT_PATTERNS[id].frame), stage.detail));
  return {
    resize(w, h) {
      aspect.value = w / h;
      if (params.get('ui') !== '0') labels([{ text: DMT_PATTERNS[id].title, x: 8, y: 8 }]);
    },
    render() {
      quad.render(stage.renderer);
    },
  };
}

type CourseMode = 'race' | 'water' | 'sky' | 'surfaces';

/** The stand-in course, shown through the DMT tone curve. */
function courseView(mode: CourseMode): (stage: Stage) => View {
  return (stage) => {
    const { renderer } = stage;
    const course = buildCourse(uniforms, stage.detail);
    const sceneTarget = new THREE.RenderTarget(4, 4, {
      type: THREE.HalfFloatType, samples: params.get('webgl') === '1' ? 0 : 4,
    });
    const show = displayQuad(sceneTarget.texture);
    const speed = num('speed', 38);
    const place = (): void => {
      const state = stage.drive.out;
      course.update(num('start', 0) + stage.clock.t * speed, state.pulse, stage.clock.t);
      if (mode === 'water') {
        course.camera.position.y = num('height', 13);
        course.camera.lookAt(course.camera.position.x + num('lookx', 0), 0, course.camera.position.z - num('ahead', 34));
      } else if (mode === 'sky') {
        course.camera.lookAt(
          course.camera.position.x + num('lookx', 0), course.camera.position.y + num('looky', 22),
          course.camera.position.z - 40,
        );
      } else if (mode === 'surfaces') {
        course.camera.position.y = 11;
        course.camera.lookAt(course.camera.position.x + num('lookx', 22), 11, course.camera.position.z - 34);
      }
      course.camera.updateMatrixWorld();
    };
    course.props.visible = mode !== 'sky';
    course.water.visible = mode !== 'sky';
    // hide=sky,water,props: leave parts out, to see what each costs to compile and draw
    const hidden = (params.get('hide') ?? '').split(',');
    if (hidden.includes('sky')) course.sky.visible = false;
    if (hidden.includes('water')) course.water.visible = false;
    if (hidden.includes('props')) course.props.visible = false;
    return {
      resize(w, h) {
        sceneTarget.setSize(w, h);
        course.camera.aspect = w / h;
        course.camera.updateProjectionMatrix();
        if (params.get('ui') !== '0') labels([{ text: `stand-in course: ${mode}`, x: 8, y: 8 }]);
      },
      render() {
        place();
        renderer.setRenderTarget(sceneTarget);
        renderer.render(course.scene, course.camera);
        renderer.setRenderTarget(null);
        show.render(renderer);
      },
    };
  };
}

/** The bench draws only into off-screen targets; the canvas just says so. */
function benchView(): View {
  return {
    resize() {
      labels([{ text: 'GPU bench: call window.__dmt.bench()', x: 8, y: 8 }]);
    },
    render() {},
  };
}

const VIEWS: Record<string, (stage: Stage) => View | Promise<View>> = {
  bench: benchView,
  race: courseView('race'),
  gallery: galleryView,
  water: courseView('water'),
  sky: courseView('sky'),
  surfaces: courseView('surfaces'),
  pattern: patternView,
};

function panel(current: string): void {
  const host = document.getElementById('panel')!;
  if (params.get('ui') === '0') {
    host.style.display = 'none';
    return;
  }
  const link = (text: string, change: Record<string, string>, pressed: boolean): HTMLButtonElement => {
    const button = document.createElement('button');
    button.textContent = text;
    button.setAttribute('aria-pressed', String(pressed));
    button.onclick = () => {
      const next = new URLSearchParams(location.search);
      for (const [k, v] of Object.entries(change)) next.set(k, v);
      location.search = next.toString();
    };
    return button;
  };
  const buttons = Object.keys(VIEWS).filter((v) => v !== 'pattern' && v !== 'bench')
    .map((v) => link(v, { view: v }, v === current));
  const select = document.createElement('select');
  select.append(new Option('one pattern…', ''));
  for (const id of DMT_PATTERN_IDS) select.append(new Option(DMT_PATTERNS[id].title, id, false, params.get('p') === id));
  select.onchange = () => {
    const next = new URLSearchParams(location.search);
    next.set('view', 'pattern');
    next.set('p', select.value);
    location.search = next.toString();
  };
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '1';
  slider.step = '0.01';
  slider.value = String(audio.intensity);
  slider.oninput = () => {
    audio.intensity = Number(slider.value);
  };
  const caption = document.createElement('label');
  caption.append('Trip Intensity', slider);
  const stats = document.createElement('span');
  stats.id = 'stats';
  host.replaceChildren(...buttons, select, caption, stats);
}

async function main(): Promise<void> {
  const renderer = new THREE.WebGPURenderer({
    antialias: false, forceWebGL: params.get('webgl') === '1',
    trackTimestamp: params.get('view') === 'bench',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NoToneMapping;
  document.body.prepend(renderer.domElement);
  await renderer.init();
  const stage: Stage = { renderer, uniforms, drive, detail, clock };
  const name = params.get('view') ?? 'race';
  const make = VIEWS[name] ?? galleryView;
  step(1 / 60);
  const view = await make(stage);
  panel(name);
  view.resize(innerWidth, innerHeight);
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    view.resize(innerWidth, innerHeight);
  });

  const backend = (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
  let live = true;

  const advance = async (seconds: number): Promise<Record<string, unknown>> => {
    live = false;
    const dt = 1 / 60;
    const steps = Math.round(seconds * 60);
    for (let i = 0; i < steps; i++) step(dt);
    view.render(dt);
    await new Promise((done) => requestAnimationFrame(done));
    return { backend, t: Number(clock.t.toFixed(3)), pulse: Number(drive.out.pulse.toFixed(2)) };
  };

  const bench = (): Promise<Record<string, unknown>> => {
    live = false;
    return runBench({
      renderer, uniforms, drive, step, patternColor,
      frameOf: (id) => DMT_PATTERNS[id].frame,
    });
  };
  const flash = (seconds: number): Promise<Record<string, unknown>> => {
    live = false;
    return runFlashProbe(renderer.domElement, () => {
      step(1 / 60);
      view.render(1 / 60);
    }, seconds);
  };
  const api: Record<string, unknown> = { advance, bench, flash, backend };
  hooks.__dmt = api;

  // compile before reporting ready, so a shader error shows up as a problem and not as a black frame
  view.render(1 / 60);
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  hooks.__ready = true;

  let last = performance.now();
  let frames = 0;
  let since = last;
  renderer.setAnimationLoop(() => {
    if (!live) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    step(dt);
    view.render(dt);
    frames++;
    if (now - since > 500) {
      const stats = document.getElementById('stats');
      if (stats) stats.textContent = `${backend}  ${((frames * 1000) / (now - since)).toFixed(0)} fps  ${detail}`;
      frames = 0;
      since = now;
    }
  });
}

main().catch((error: unknown) => {
  hooks.__failed = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
  console.error(error);
});
