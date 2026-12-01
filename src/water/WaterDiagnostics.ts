/**
 * Proof that the drawn macro surface is the one boats float on. The vertex shader's own node
 * builder (macroSurfaceNode, plus tripSwellNode on the music-reactive course) is evaluated in a compute
 * pass on real ribbon vertex data, read back and compared with WaterField.sample() on the CPU. The bass
 * ripple is left out: it is only drawn. Debug / test harness only.
 */
import * as THREE from 'three/webgpu';
import { createTrackCursor, createTrackSample, createWaterSample } from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';
import type { WaterField } from './AnalyticalWaves';
import { macroSurfaceNode } from './MasterWaterShader';
import { tripSwellNode } from './TripWaterStyle';
import type { WaterSystem } from './WaterSystem';
import { Fn, instanceIndex, storage, vec4 } from './tsl';

export interface HeightVerification {
  samples: number;
  /** |GPU - CPU| over all samples, metres. */
  maxError: number;
  rmsError: number;
  p99Error: number;
  /** Samples where the CPU wake contribution exceeds 5 cm, and the worst error among them. */
  wakeSamples: number;
  wakeMaxError: number;
  maxWakeHeight: number;
  eventSamples: number;
  eventMaxError: number;
  maxEventHeight: number;
  /** Linear-interpolation error of the full-resolution mesh at triangle centroids, metres. */
  meshInterpolation: { samples: number; rms: number; p99: number; max: number };
}

interface Candidate {
  ribbon: number;
  vertex: number;
  priority: number;
}

export async function verifyMacroHeights(
  water: WaterSystem, renderer: THREE.WebGPURenderer, spline: TrackSpline, field: WaterField,
  time: number, count = 6000,
): Promise<HeightVerification> {
  const data = water.macroData;
  data.pack(field, time);
  const macro = water.macroNodes();
  macro.sync();

  // Gather corridor vertices, favouring those where wakes and events are actually active.
  const scratch = createTrackSample();
  const strong: Candidate[] = [];
  const plain: Candidate[] = [];
  for (let r = 0; r < water.ribbonData.length; r++) {
    const ribbon = water.ribbonData[r]!;
    const total = ribbon.position.length / 3;
    for (let v = 0; v < total; v += 7) {
      if (ribbon.covered[v] || ribbon.base[v * 4 + 3]! < 0.9999) continue;
      const s = ribbon.geo[v * 4]!;
      const u = ribbon.geo[v * 4 + 1]!;
      spline.sampleAt(ribbon.branch, s, 0, scratch);
      if (Math.abs(u) > scratch.halfWidth) continue;
      const x = ribbon.position[v * 3]!;
      const y = ribbon.position[v * 3 + 1]!;
      const z = ribbon.position[v * 3 + 2]!;
      const wake = Math.abs(field.wakeHeight(x, y, z, time));
      const event = Math.abs(field.eventHeight(x, y, z, time));
      const candidate = { ribbon: r, vertex: v, priority: wake + event };
      if (wake > 0.05 || event > 0.05) strong.push(candidate);
      else plain.push(candidate);
    }
  }
  const picked: Candidate[] = [];
  const takeEvenly = (list: Candidate[], n: number): void => {
    if (list.length === 0 || n <= 0) return;
    const stride = Math.max(1, list.length / n);
    for (let i = 0; i < list.length && n > 0; i += stride, n--) picked.push(list[Math.floor(i)]!);
  };
  takeEvenly(strong, Math.min(strong.length, Math.floor(count * 0.6)));
  takeEvenly(plain, count - picked.length);

  const n = picked.length;
  const input = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const { ribbon, vertex } = picked[i]!;
    const d = water.ribbonData[ribbon]!;
    input[i * 4] = d.position[vertex * 3]!;
    input[i * 4 + 1] = d.position[vertex * 3 + 1]!;
    input[i * 4 + 2] = d.position[vertex * 3 + 2]!;
    input[i * 4 + 3] = d.wave[vertex * 4]!;
  }
  const inAttr = new THREE.StorageBufferAttribute(input, 4);
  const trip = water.tripWater;
  let tripAttr: THREE.StorageBufferAttribute | null = null;
  if (trip) {
    trip.update(time);
    const values = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const { ribbon, vertex } = picked[i]!;
      values.set(water.ribbonData[ribbon]!.trip!.subarray(vertex * 4, vertex * 4 + 4), i * 4);
    }
    tripAttr = new THREE.StorageBufferAttribute(values, 4);
  }
  const tripBuf = tripAttr ? storage(tripAttr, 'vec4', n).toReadOnly() : null;
  const outAttr = new THREE.StorageBufferAttribute(new Float32Array(n * 4), 4);
  const inBuf = storage(inAttr, 'vec4', n).toReadOnly();
  const outBuf = storage(outAttr, 'vec4', n);
  const kernel = Fn(() => {
    const p = inBuf.element(instanceIndex).toVar();
    const surface = macroSurfaceNode(macro, p.xz, p.y, p.w);
    const height = p.y.add(surface.offset);
    const drawn = trip && tripBuf ? height.add(tripSwellNode(trip, tripBuf.element(instanceIndex))) : height;
    outBuf.element(instanceIndex).assign(vec4(drawn, surface.wake.x, surface.events.x, surface.swell.y));
  })().compute(n, [64]);
  kernel.setName('water.verifyHeights');
  await renderer.computeAsync(kernel);
  const result = new Float32Array(await renderer.getArrayBufferAsync(outAttr));

  const cursor = createTrackCursor();
  const sample = createWaterSample();
  const errors: number[] = [];
  let sumSq = 0;
  let wakeSamples = 0;
  let wakeMax = 0;
  let wakeHeightMax = 0;
  let eventSamples = 0;
  let eventMax = 0;
  let eventHeightMax = 0;
  const cpuHeight = (ribbonIndex: number, x: number, y: number, z: number, s: number): number => {
    const branch = water.ribbonData[ribbonIndex]!.branch;
    cursor.branch = branch;
    cursor.s = s;
    cursor.mainS = spline.mainSAt(branch, s);
    return field.sample(x, y, z, time, cursor, sample).height;
  };
  for (let i = 0; i < n; i++) {
    const { ribbon, vertex } = picked[i]!;
    const d = water.ribbonData[ribbon]!;
    const x = input[i * 4]!;
    const y = input[i * 4 + 1]!;
    const z = input[i * 4 + 2]!;
    const cpu = cpuHeight(ribbon, x, y, z, d.geo[vertex * 4]!);
    const error = Math.abs(result[i * 4]! - cpu);
    errors.push(error);
    sumSq += error * error;
    const wake = field.wakeHeight(x, y, z, time);
    const event = field.eventHeight(x, y, z, time);
    if (Math.abs(wake) > 0.05) {
      wakeSamples++;
      wakeMax = Math.max(wakeMax, error);
      wakeHeightMax = Math.max(wakeHeightMax, Math.abs(wake));
    }
    if (Math.abs(event) > 0.05) {
      eventSamples++;
      eventMax = Math.max(eventMax, error);
      eventHeightMax = Math.max(eventHeightMax, Math.abs(event));
    }
  }
  errors.sort((a, b) => a - b);
  inAttr.dispose();
  tripAttr?.dispose();
  outAttr.dispose();
  kernel.dispose();

  return {
    samples: n,
    maxError: errors[n - 1] ?? 0,
    rmsError: Math.sqrt(sumSq / Math.max(1, n)),
    p99Error: errors[Math.floor(n * 0.99)] ?? 0,
    wakeSamples, wakeMaxError: wakeMax, maxWakeHeight: wakeHeightMax,
    eventSamples, eventMaxError: eventMax, maxEventHeight: eventHeightMax,
    meshInterpolation: meshInterpolationError(water, spline, picked, cpuHeight),
  };
}

/** How far the flat LOD0 triangles stray from the true surface between their vertices. */
function meshInterpolationError(
  water: WaterSystem, spline: TrackSpline, picked: readonly Candidate[],
  cpuHeight: (ribbon: number, x: number, y: number, z: number, s: number) => number,
): HeightVerification['meshInterpolation'] {
  const errors: number[] = [];
  const scratch = createTrackSample();
  for (let i = 0; i < picked.length && errors.length < 1500; i += 3) {
    const { ribbon, vertex } = picked[i]!;
    const d = water.ribbonData[ribbon]!;
    const corners = [vertex, vertex + 1, vertex + d.columns];
    if (corners[2]! >= d.position.length / 3 || (vertex % d.columns) === d.columns - 1) continue;
    if (corners.some((c) => d.covered[c] || d.base[c * 4 + 3]! < 0.9999)) continue;
    let x = 0;
    let y = 0;
    let z = 0;
    let s = 0;
    let h = 0;
    let ok = true;
    for (const c of corners) {
      const cx = d.position[c * 3]!;
      const cy = d.position[c * 3 + 1]!;
      const cz = d.position[c * 3 + 2]!;
      const cs = d.geo[c * 4]!;
      spline.sampleAt(d.branch, cs, 0, scratch);
      if (Math.abs(d.geo[c * 4 + 1]!) > scratch.halfWidth) ok = false;
      x += cx / 3;
      y += cy / 3;
      z += cz / 3;
      s = cs;
      h += cpuHeight(ribbon, cx, cy, cz, cs) / 3;
    }
    if (!ok) continue;
    errors.push(Math.abs(cpuHeight(ribbon, x, y, z, s) - h));
  }
  errors.sort((a, b) => a - b);
  const m = errors.length;
  return {
    samples: m,
    rms: Math.sqrt(errors.reduce((acc, e) => acc + e * e, 0) / Math.max(1, m)),
    p99: errors[Math.floor(m * 0.99)] ?? 0,
    max: errors[m - 1] ?? 0,
  };
}
