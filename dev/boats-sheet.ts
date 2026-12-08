/**
 * Contact sheet: every craft (BOATS order, 3 per row by default) in ONE canvas over the studio water.
 * dev/boats-sheet.html?morph=<0..1.12>&view=<three4|side|top|front|rear>&livery=<0..3>&detail=hero|rival&od=0|1&cols=3
 *
 * Extra parameters: fuel, wet, throttle, speed, spin (deg, all boats), bloom, anim (all boats oscillate in unison),
 * zoom, fov (16: narrower than the single studio's 32 so that near and far rows are close to the same scale), t (fixed sim time),
 * overlay (header chip), labels (name tags), spacing (metres, overrides the automatic grid),
 * res, exposure, backend=auto|webgl|webgpu.
 * The grid is aligned to the SCREEN of the chosen view (first roster entry top-left, reading order = roster order) while
 * every craft keeps its normal orientation (bow = -Z), so each cell shows the same angle as dev/boats.html would.
 *
 * Automation: window.__sheet = { ready, set(params), params, stats(), visuals }, window.__ready = true after the first frames.
 */
import * as THREE from 'three/webgpu';
import { createBoatVisual } from '../src/boats/BoatMeshBuilder';
import { BOATS } from '../src/boats/boatCatalog';
import type { BoatClass } from '../src/core/types';
import type { IBoatVisual } from '../src/core/contracts';
import {
  DEG, SHEET_VIEWS, MorphSpring, boatStats, boxCorners, clampNum, createStage, makeFrame, makeHud, makePoints,
  measureFitBox, parseView, placeCamera, readBackend, readFlag, readNumber, waitFrames,
} from './boats-stage';
import type { BoatStats, FrameInfo, ViewName } from './boats-stage';

export interface SheetParams {
  morph: number;
  view: ViewName;
  livery: number;
  detail: 'hero' | 'rival';
  od: 0 | 1 | null;
  cols: number;
  fuel: number;
  wet: number;
  throttle: number | null;
  speed: number;
  spin: number;
  bloom: boolean;
  anim: boolean;
  time: number | null;
  overlay: boolean;
  labels: boolean;
  zoom: number;
  /** metres between neighbouring craft; null = automatic from the longest hull */
  spacing: number | null;
  res: number;
  exposure: number;
}

export interface SheetStats extends FrameInfo {
  frames: number;
  /** One pass over every visible craft (the sheet draws them twice per frame: mirror + main). */
  boats: BoatStats;
  perBoat: Record<string, BoatStats>;
}

export interface SheetApi {
  ready: Promise<void>;
  set(params: Partial<SheetParams>): Promise<void>;
  readonly params: SheetParams;
  stats(): SheetStats;
  readonly visuals: readonly (IBoatVisual | null)[];
  readonly camera: THREE.PerspectiveCamera;
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGPURenderer;
}

declare global {
  interface Window { __sheet?: SheetApi; __ready?: boolean }
}

const q = new URLSearchParams(location.search);

const params: SheetParams = {
  morph: readNumber(q, 'morph', 0, 0, 1.12),
  view: parseView(q.get('view'), 'three4'),
  livery: Math.round(readNumber(q, 'livery', 0, 0, 3)),
  detail: q.get('detail') === 'rival' ? 'rival' : 'hero',
  od: q.has('od') ? (readFlag(q, 'od', false) ? 1 : 0) : null,
  cols: Math.round(readNumber(q, 'cols', 3, 1, 9)),
  fuel: readNumber(q, 'fuel', 0.7, 0, 1),
  wet: readNumber(q, 'wet', 0.3, 0, 1),
  throttle: q.has('throttle') ? readNumber(q, 'throttle', 0.5, 0, 1) : null,
  speed: readNumber(q, 'speed', 0.6, 0, 1),
  spin: readNumber(q, 'spin', 0, -3600, 3600),
  bloom: readFlag(q, 'bloom', true),
  anim: readFlag(q, 'anim', false),
  time: q.has('t') ? readNumber(q, 't', 0, 0, 1e6) : null,
  overlay: readFlag(q, 'overlay', true),
  labels: readFlag(q, 'labels', true),
  zoom: readNumber(q, 'zoom', 1, 0.2, 5),
  spacing: q.has('spacing') ? readNumber(q, 'spacing', 15, 3, 80) : null,
  res: readNumber(q, 'res', 1, 0.25, 2),
  exposure: readNumber(q, 'exposure', 1, 0.2, 3),
};

let resolveReady!: () => void;
let rejectReady!: (e: unknown) => void;
const ready = new Promise<void>((res, rej) => { resolveReady = res; rejectReady = rej; });
ready.catch(() => { /* reported through console.error */ });

const visuals: (IBoatVisual | null)[] = BOATS.map(() => null);
let frames = 0;
let lastInfo: FrameInfo = { drawCalls: 0, triangles: 0, frameCalls: 0, backend: 'webgl2', bloomActive: false };

const api: SheetApi = {
  ready,
  set: (p) => setParams(p),
  params,
  stats() {
    const perBoat: Record<string, BoatStats> = {};
    const sum: BoatStats = { meshes: 0, drawCalls: 0, triangles: 0, materials: 0, objects: 0 };
    BOATS.forEach((b, i) => {
      const s = boatStats(visuals[i]?.root);
      perBoat[b.id] = s;
      sum.meshes += s.meshes; sum.drawCalls += s.drawCalls; sum.triangles += s.triangles;
      sum.materials += s.materials; sum.objects += s.objects;
    });
    return { ...lastInfo, frames, boats: sum, perBoat };
  },
  get visuals() { return visuals; },
  get camera() { return stage.camera; },
  get scene() { return stage.scene; },
  get renderer() { return stage.renderer; },
};
window.__sheet = api;

type Stage = Awaited<ReturnType<typeof createStage>>;
let stage: Stage;

const frame = makeFrame();
const spring = new MorphSpring(readNumber(q, 'omega', 28, 5, 80), readNumber(q, 'zeta', 0.45, 0.1, 2), readNumber(q, 'period', 1.6, 0.3, 10));
const target = new THREE.Vector3(0, 0.3, 0);
const fitBoxes = BOATS.map(() => ({ hw: 1.6, hh: 1.6, hl: 4.5 }));
const cellPoints = makePoints(BOATS.length * 8);
const projTmp = new THREE.Vector3();
/** Screen-space bookkeeping per craft (px): label centre x, top / bottom of the hull box. */
const scrX = BOATS.map(() => 0);
const scrTop = BOATS.map(() => 0);
const scrBottom = BOATS.map(() => 0);
/** Grid stretch factors found by the label-overlap feedback (stay 1 when the labels already fit). */
let colScale = 1;
let rowScale = 1;
let scaleKey = '';
let simTime = 0;
let lastReal = performance.now() / 1000;
let hud: HTMLDivElement;
let hudText = '';
let labelLayer: HTMLDivElement;
const labelEls: HTMLDivElement[] = [];
let labelsVisible = true;

const CLASS_COLOR: Record<BoatClass, string> = { novice: '#7ee8a8', pro: '#ffc766', expert: '#ff7385' };

function currentMorph(): number { return params.anim ? spring.x : params.morph; }
function currentOd(): boolean {
  if (params.od !== null) return params.od === 1;
  return params.anim ? spring.target > 0.5 : currentMorph() > 0.5;
}

function feedAll(dt: number, time: number): void {
  const od = currentOd();
  frame.dt = dt;
  frame.time = time;
  frame.morph = currentMorph();
  frame.overdrive = od;
  frame.fuel01 = params.fuel;
  frame.wetness = params.wet;
  frame.steer = 0;
  frame.throttle = params.throttle ?? (od ? 1 : 0.5);
  frame.airborne = false;
  frame.speed01 = params.speed;
  for (const v of visuals) v?.update(frame);
}

function settle(): void {
  const t0 = params.time ?? simTime;
  for (let i = 0; i < 40; i++) feedAll(1 / 60, Math.max(0, t0 - (39 - i) / 60)); // ends exactly at t0 so time never runs backwards
}

function disposeAll(): void {
  for (let i = 0; i < visuals.length; i++) {
    const v = visuals[i];
    if (!v) continue;
    stage.scene.remove(v.root);
    try { v.dispose(); } catch (e) { console.error(`visual.dispose() threw for ${BOATS[i].id}:`, e); }
    visuals[i] = null;
  }
}

function buildAll(): void {
  disposeAll();
  const gold = params.livery === 3;
  BOATS.forEach((spec, i) => {
    try {
      const v = createBoatVisual(spec, { livery: gold ? 0 : params.livery, gold, detail: params.detail });
      visuals[i] = v;
      stage.scene.add(v.root);
      fitBoxes[i] = measureFitBox(v);
    } catch (e) {
      console.error(`createBoatVisual(${spec.id}) threw:`, e);
      visuals[i] = null;
      fitBoxes[i] = { hw: spec.beam * 0.6, hh: spec.length * 0.2, hl: spec.length * 0.52 };
    }
  });
  settle();
}

async function compile(): Promise<void> {
  try {
    await Promise.race([
      stage.renderer.compileAsync(stage.scene, stage.camera),
      new Promise<void>((r) => setTimeout(r, 30000)),
    ]);
  } catch (e) {
    console.error('compileAsync failed:', e);
  }
}

async function setParams(p: Partial<SheetParams>): Promise<void> {
  await ready;
  const prev = { ...params };
  if (p.morph !== undefined) params.morph = clampNum(p.morph, 0, 1.12, params.morph);
  if (p.view !== undefined) params.view = parseView(p.view, params.view);
  if (p.livery !== undefined) params.livery = Math.round(clampNum(p.livery, 0, 3, params.livery));
  if (p.detail !== undefined) params.detail = p.detail === 'rival' ? 'rival' : 'hero';
  if (p.od !== undefined) params.od = p.od === null ? null : (Number(p.od) ? 1 : 0);
  if (p.cols !== undefined) params.cols = Math.round(clampNum(p.cols, 1, 9, params.cols));
  if (p.fuel !== undefined) params.fuel = clampNum(p.fuel, 0, 1, params.fuel);
  if (p.wet !== undefined) params.wet = clampNum(p.wet, 0, 1, params.wet);
  if (p.throttle !== undefined) params.throttle = p.throttle === null ? null : clampNum(p.throttle, 0, 1, 0.5);
  if (p.speed !== undefined) params.speed = clampNum(p.speed, 0, 1, params.speed);
  if (p.spin !== undefined) params.spin = clampNum(p.spin, -3600, 3600, params.spin);
  if (p.bloom !== undefined) params.bloom = !!p.bloom;
  if (p.anim !== undefined) params.anim = !!p.anim;
  if (p.time !== undefined) params.time = p.time === null ? null : clampNum(p.time, 0, 1e6, 0);
  if (p.overlay !== undefined) params.overlay = !!p.overlay;
  if (p.labels !== undefined) params.labels = !!p.labels;
  if (p.zoom !== undefined) params.zoom = clampNum(p.zoom, 0.2, 5, params.zoom);
  if (p.spacing !== undefined) params.spacing = p.spacing === null ? null : clampNum(p.spacing, 3, 80, 15);
  if (p.exposure !== undefined) params.exposure = clampNum(p.exposure, 0.2, 3, params.exposure);
  if (p.res !== undefined) params.res = clampNum(p.res, 0.25, 2, params.res);

  if (params.bloom !== prev.bloom) stage.setBloom(params.bloom);
  if (params.exposure !== prev.exposure) stage.setExposure(params.exposure);
  if (params.res !== prev.res) stage.setRes(params.res);
  if (params.anim && !prev.anim) spring.reset(params.morph);
  if (!params.anim && prev.anim) spring.x = params.morph;

  const rebuild = params.livery !== prev.livery || params.detail !== prev.detail;
  if (rebuild) { buildAll(); await compile(); } else settle();
  converge(12);
  await waitFrames(() => frames, 3);
}

/** Grid placement in the SCREEN frame of the current view: positions the craft and fills `cellPoints` for framing + labels. */
function layout(): void {
  const view = SHEET_VIEWS[params.view];
  const az = view.az * DEG;
  const top = view.el >= 89;
  const fx = top ? Math.sin(az) : -Math.sin(az);
  const fz = top ? -Math.cos(az) : Math.cos(az);
  const rx = -fz;
  const rz = fx;
  let lmax = 0;
  let bmax = 0;
  for (const b of BOATS) { lmax = Math.max(lmax, b.length); bmax = Math.max(bmax, b.beam); }
  const colStep = params.spacing ?? (colScale * (1.5 * lmax * Math.abs(Math.sin(az)) + 2.2 * bmax * Math.abs(Math.cos(az))));
  const rowStep = params.spacing ?? (rowScale * ((top ? 1.55 : 1.9) * lmax * Math.abs(Math.cos(az)) + 2.6 * bmax * Math.abs(Math.sin(az))));
  const cols = Math.min(params.cols, BOATS.length);
  const rows = Math.ceil(BOATS.length / cols);
  const yaw = params.spin * DEG;
  BOATS.forEach((_, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const u = (c - (cols - 1) / 2) * colStep;
    const d = ((rows - 1) / 2 - r) * rowStep;
    const x = rx * u + fx * d;
    const z = rz * u + fz * d;
    const fb = fitBoxes[i];
    boxCorners(cellPoints, i * 8, fb.hw, -0.15, fb.hh, fb.hl, yaw, x, z);
    const v = visuals[i];
    if (v) { v.root.position.set(x, 0, z); v.root.rotation.y = yaw; }
  });
  // the shared "studio pool" under the fleet
  stage.water.uPool.value = Math.max(11, Math.hypot(colStep * (cols - 1), rowStep * (rows - 1)) * 0.5 + 8);
}

function placeSheetCamera(): void {
  placeCamera(stage.camera, {
    target, points: cellPoints, view: SHEET_VIEWS[params.view], orbit: 0, userEl: 0, sweep: false,
    zoom: params.zoom, fillX: 0.94, fillY: 0.94, autoCenter: true, bottomPad: params.labels ? (2 * 46) / window.innerHeight : 0,
  });
}

/** Projects every craft box to the screen: label anchor (centre x), hull top and hull bottom in px. */
function projectCells(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  for (let i = 0; i < BOATS.length; i++) {
    let sx = 0;
    let minY = 1e9;
    let maxY = -1e9;
    for (let k = 0; k < 8; k++) {
      projTmp.copy(cellPoints[i * 8 + k]).project(stage.camera);
      sx += (projTmp.x * 0.5 + 0.5) * w;
      const sy = (1 - (projTmp.y * 0.5 + 0.5)) * h;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    scrX[i] = sx / 8;
    scrTop[i] = minY;
    scrBottom[i] = maxY;
  }
}

/** Grows the grid when neighbouring labels (or a label and the next row's hull) would overlap. Returns true when it changed. */
function fitLabelsToGrid(): boolean {
  if (!params.labels || params.spacing !== null) return false;
  const cols = Math.min(params.cols, BOATS.length);
  let fc = 1;
  let fr = 1;
  for (let i = 0; i < BOATS.length; i++) {
    const c = i % cols;
    if (c + 1 < cols && i + 1 < BOATS.length) {
      const dist = Math.abs(scrX[i + 1] - scrX[i]);
      const need = (labelEls[i].offsetWidth + labelEls[i + 1].offsetWidth) * 0.5 + 12;
      if (dist < need) fc = Math.max(fc, need / Math.max(dist, 1));
    }
    const below = i + cols;
    if (below < BOATS.length) {
      const dist = scrBottom[below] - scrBottom[i];
      const labelBottom = scrBottom[i] + 3 + labelEls[i].offsetHeight;
      const overlap = labelBottom + 8 - scrTop[below];
      if (overlap > 0) fr = Math.max(fr, (Math.max(dist, 1) + overlap) / Math.max(dist, 1));
    }
  }
  if (fc <= 1.004 && fr <= 1.004) return false;
  colScale = Math.min(4, colScale * fc);
  rowScale = Math.min(4, rowScale * fr);
  return true;
}

/** Layout + camera + label-fit iterations without rendering, so a screenshot taken right after set() is already stable. */
function converge(iterations: number): void {
  const key = `${params.view}|${params.cols}|${params.labels}|${params.spacing}|${window.innerWidth}x${window.innerHeight}`;
  if (key !== scaleKey) { scaleKey = key; colScale = 1; rowScale = 1; }
  for (let k = 0; k < iterations; k++) {
    layout();
    placeSheetCamera();
    projectCells();
    if (!fitLabelsToGrid()) break;
  }
}

function updateLabels(): void {
  if (labelsVisible !== params.labels) {
    labelsVisible = params.labels;
    labelLayer.style.display = labelsVisible ? 'block' : 'none';
  }
  if (!params.labels) return;
  const h = window.innerHeight;
  for (let i = 0; i < BOATS.length; i++) {
    labelEls[i].style.transform = `translate(${scrX[i].toFixed(1)}px, ${Math.min(h - 40, scrBottom[i] + 3).toFixed(1)}px) translateX(-50%)`;
  }
}

function updateHud(): void {
  hud.style.display = params.overlay ? 'block' : 'none';
  if (!params.overlay) return;
  const text =
    `CONTACT SHEET  ${BOATS.length} craft  ${params.cols} per row\n` +
    `morph ${currentMorph().toFixed(2)}  od ${currentOd() ? 1 : 0}  view ${params.view}\n` +
    `livery ${params.livery}${params.livery === 3 ? ' gold' : ''}  ${params.detail}  ${stage.backend}${lastInfo.bloomActive ? '+bloom' : ''}`;
  if (text !== hudText) { hudText = text; hud.textContent = text; }
}

let failed = false;
function tick(nowMs: number): void {
  requestAnimationFrame(tick);
  if (failed) return;
  const real = nowMs / 1000;
  const realDt = Math.min(0.05, Math.max(0, real - lastReal));
  lastReal = real;
  const fixed = params.time !== null;
  const dt = fixed ? 1 / 60 : realDt;
  simTime = fixed ? (params.time as number) : simTime + dt;
  if (params.anim) spring.step(dt);
  try {
    converge(3);
    feedAll(dt, simTime);
    stage.updateLights(target);
    lastInfo = stage.render(simTime);
    updateLabels();
    updateHud();
  } catch (e) {
    failed = true;
    console.error('sheet frame failed:', e);
    rejectReady(e);
    return;
  }
  frames++;
}

function buildLabels(): void {
  labelLayer = document.createElement('div');
  labelLayer.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:4;pointer-events:none';
  document.body.appendChild(labelLayer);
  for (const b of BOATS) {
    const el = document.createElement('div');
    el.style.cssText = [
      'position:absolute', 'left:0', 'top:0', 'will-change:transform', 'text-align:center', 'white-space:nowrap',
      'font:600 clamp(11px,1.75vh,20px)/1.15 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif', 'letter-spacing:.07em', 'color:#f2f7ff',
      'background:rgba(6,12,22,.62)', 'border:1px solid rgba(160,200,255,.22)', 'border-radius:5px', 'padding:3px 9px 4px',
      'text-shadow:0 1px 2px rgba(0,0,0,.85)',
    ].join(';');
    const name = document.createElement('div');
    name.textContent = `${String(b.roster).padStart(2, '0')}  ${b.name}`;
    const sub = document.createElement('div');
    sub.textContent = `${b.cls.toUpperCase()} · ${b.hull}`;
    sub.style.cssText = `font:600 clamp(9px,1.25vh,14px)/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.1em;color:${CLASS_COLOR[b.cls]};margin-top:1px`;
    el.append(name, sub);
    labelLayer.appendChild(el);
    labelEls.push(el);
  }
}

async function main(): Promise<void> {
  hud = makeHud();
  buildLabels();
  stage = await createStage({ container: document.body, backend: readBackend(q), res: params.res, bloom: params.bloom, exposure: params.exposure,
    aa: readFlag(q, 'aa', true), reflScale: readNumber(q, 'refl', 0.6, 0.2, 1), fov: readNumber(q, 'fov', 16, 8, 60) });
  if (params.anim) spring.reset(params.morph);
  buildAll();
  converge(12);
  await compile();
  requestAnimationFrame(tick);
  await waitFrames(() => frames, 3);
  window.__ready = true;
  resolveReady();
  console.log(`[sheet] ready backend=${stage.backend} boats=${visuals.filter(Boolean).length}/${BOATS.length} bloom=${lastInfo.bloomActive}`);
}

main().catch((e) => {
  console.error('sheet init failed:', e);
  rejectReady(e);
});
