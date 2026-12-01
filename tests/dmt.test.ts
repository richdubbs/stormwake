/**
 * The DMT pattern library (src/rendering/trip/dmt).
 *
 * Its one rule is the owner's: pulsing is fine, strobing is not. The first half checks that rule on the CPU, with
 * hostile input. These are numeric checks of the signals that drive the shaders; they cannot see rendered frames.
 *
 * The second half builds every shader to WGSL and GLSL with three's own node builders on a renderer that is never
 * initialised, so a wrong API call or a broken graph fails here. That is NOT a GPU compile: the real one is
 * `node dev/dmtShots.mjs` in headless Chrome.
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { float, positionWorld, uv, vec3, vec4 } from 'three/tsl';
import { songBeatAt } from '../src/core/beatClock';
import { createRng } from '../src/core/math';
import { mostFlashesPerSecond } from '../dev/dmtFlash';
import { DmtDrive, createDmtAudio, type DmtAudio, type DmtState } from '../src/rendering/trip/dmt/drive';
import {
  dmtDomeNode, dmtUVNode, dmtWakeNode, dmtWorldNode,
} from '../src/rendering/trip/dmt/mapping';
import {
  DMT_ATTACK_S, DMT_MAX_FLOW_RATE, DMT_MAX_HUE_RATE, DMT_MAX_MORPH_RATE, DMT_MAX_PULSE_HZ, DMT_MAX_PULSE_SLOPE,
  DMT_MAX_SPIN_RATE, DMT_MAX_SYMMETRY_RATE, DMT_MAX_ZOOM_RATE, DmtPulse, dmtBeatStride, smoother,
  type DmtBeatInput,
} from '../src/rendering/trip/dmt/noStrobe';
import { DMT_PATTERNS, DMT_PATTERN_IDS } from '../src/rendering/trip/dmt/patterns';
import { DMT_HYPER_CENTRE, DMT_HYPER_PERIOD, DMT_HYPER_RADIUS } from '../src/rendering/trip/dmt/patterns/hyperbolic';
import { dmtSeedBasis } from '../src/rendering/trip/dmt/patterns/phyllotaxis';
import { dmtSkyNode } from '../src/rendering/trip/dmt/sky';
import { DmtUniforms } from '../src/rendering/trip/dmt/uniforms';
import { dmtWaterHeightNode, dmtWaterNode } from '../src/rendering/trip/dmt/water';

// ───────────────────────────── the no-strobing rule ─────────────────────────────

interface Run {
  values: number[];
  /** Times at which a swell started. */
  onsets: number[];
  /** Largest change between two frames, per second. */
  steepest: number;
}

function runPulse(hz: number, seconds: number, input: (t: number) => DmtBeatInput): Run {
  const pulse = new DmtPulse();
  const run: Run = { values: [], onsets: [], steepest: 0 };
  const dt = 1 / hz;
  let previous = 0;
  let counted = 0;
  for (let i = 1; i <= Math.round(seconds * hz); i++) {
    const value = pulse.update(dt, input(i * dt));
    if (pulse.onsets !== counted) {
      counted = pulse.onsets;
      run.onsets.push(i * dt);
    }
    run.steepest = Math.max(run.steepest, Math.abs(value - previous) / dt);
    previous = value;
    run.values.push(value);
  }
  return run;
}

/** Most onsets inside any window of one second. */
function mostPerSecond(onsets: number[]): number {
  let most = 0;
  for (let i = 0; i < onsets.length; i++) {
    let n = 0;
    while (i + n < onsets.length && onsets[i + n]! - onsets[i]! < 1 - 1e-6) n++;
    most = Math.max(most, n);
  }
  return most;
}

const clockAt = (bpm: number) => (t: number): DmtBeatInput => ({ songBeat: (t * bpm) / 60, bpm, beat: 0 });

describe('pulsing is fine, strobing is not', () => {
  it('has a smooth swell shape with a slow enough rise', () => {
    expect(smoother(0)).toBe(0);
    expect(smoother(1)).toBe(1);
    expect(smoother(0.5)).toBeCloseTo(0.5, 10);
    expect(DMT_ATTACK_S).toBeGreaterThanOrEqual(0.1);
    expect(DMT_MAX_PULSE_HZ).toBeLessThanOrEqual(3);
  });

  it.each([30, 60, 144])('swells once on every beat of the 150 BPM course, deeply, at %i fps', (hz) => {
    const run = runPulse(hz, 20, (t) => ({ songBeat: songBeatAt(t), bpm: 150, beat: 0 }));
    // 20 s of 150 BPM is 50 beats
    expect(run.onsets.length).toBeGreaterThanOrEqual(48);
    expect(run.onsets.length).toBeLessThanOrEqual(50);
    expect(mostPerSecond(run.onsets)).toBeLessThanOrEqual(3);
    const late = run.values.slice(hz * 2);
    expect(Math.max(...late)).toBeGreaterThan(0.93);
    expect(Math.min(...late)).toBeLessThan(0.07);
    expect(run.steepest).toBeLessThanOrEqual(DMT_MAX_PULSE_SLOPE * 1.02);
  });

  it('pulses at most once per beat, and thins the beats out above the limit', () => {
    expect(dmtBeatStride(90)).toBe(1);
    expect(dmtBeatStride(150)).toBe(1);
    expect(dmtBeatStride(180)).toBe(2);
    expect(dmtBeatStride(400)).toBe(3);
    for (const bpm of [60, 90, 128, 150, 171, 175, 200, 240, 300, 600, 999]) {
      const run = runPulse(120, 30, clockAt(bpm));
      expect(mostPerSecond(run.onsets), `${bpm} BPM`).toBeLessThanOrEqual(3);
      expect(run.onsets.length, `${bpm} BPM`).toBeLessThanOrEqual(Math.floor((30 * bpm) / 60) + 1);
    }
  });

  it('stays smooth and slow whatever a broken detector or a jumping clock does', () => {
    const rng = createRng(7);
    const hostile: ((t: number) => DmtBeatInput)[] = [
      // a detector toggling every frame: the classic strobe input
      (t) => ({ songBeat: null, bpm: 150, beat: Math.floor(t * 120) % 2 }),
      (_t) => ({ songBeat: null, bpm: 150, beat: rng() }),
      // a clock that jumps about, forwards and back
      (_t) => ({ songBeat: rng() * 1000, bpm: 150, beat: 1 }),
      (t) => ({ songBeat: Math.floor(t * 60) % 2, bpm: 999, beat: 0 }),
      (t) => ({ songBeat: Math.floor(t * 10) % 3 === 0 ? Number.NaN : t * 40, bpm: Number.NaN, beat: Number.NaN }),
    ];
    for (const input of hostile) {
      const run = runPulse(120, 20, input);
      expect(mostPerSecond(run.onsets)).toBeLessThanOrEqual(3);
      expect(run.steepest).toBeLessThanOrEqual(DMT_MAX_PULSE_SLOPE * 1.02);
      for (const v of run.values) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('the rule on the finished picture', () => {
  const wave = (hz: number, depth: number): number[] =>
    Array.from({ length: 300 }, (_, i) => 0.4 + (depth / 2) * Math.sin((i / 60) * hz * Math.PI * 2));

  it('has a rendered-frame counter that passes the beat swell and catches flicker', () => {
    expect(mostFlashesPerSecond(wave(2.5, 0.3))).toBeLessThanOrEqual(3);
    expect(mostFlashesPerSecond(wave(8, 0.3))).toBeGreaterThan(3);
    // a swing under a tenth of full brightness is not a flash, however fast
    expect(mostFlashesPerSecond(wave(8, 0.08))).toBe(0);
  });

});

describe('DmtDrive', () => {
  const DT = 1 / 60;
  const music = (audio: DmtAudio, t: number): void => {
    audio.songBeat = songBeatAt(t);
    audio.bass = 0.5 + 0.5 * Math.sin(t * 7);
    audio.mids = 0.5 + 0.5 * Math.sin(t * 3);
    audio.highs = 0.5 + 0.5 * Math.sin(t * 11);
    audio.boost = Math.floor(t / 3) % 2;
  };

  it('runs the world at full strength unless told otherwise, and drives nothing for the screen', () => {
    expect(createDmtAudio().intensity).toBe(1);
    const drive = new DmtDrive();
    const audio = createDmtAudio();
    let state: DmtState = drive.out;
    for (let i = 1; i <= 600; i++) {
      music(audio, i * DT);
      state = drive.update(DT, audio);
    }
    expect(state.intensity).toBe(1);
    const uniforms = new DmtUniforms();
    for (const key of ['trail', 'fold', 'melt', 'warp', 'chroma', 'overlay', 'edge', 'foldSides', 'foldSpin']) {
      expect(state, key).not.toHaveProperty(key);
      expect(uniforms, key).not.toHaveProperty(key);
    }
  });

  it('keeps motion inside the rate limits while the music thrashes', () => {
    const drive = new DmtDrive();
    const audio = createDmtAudio();
    const rng = createRng(3);
    let last = { ...drive.out };
    const wrapped = (a: number, b: number, period: number): number => {
      const d = Math.abs(a - b) % period;
      return Math.min(d, period - d);
    };
    for (let i = 1; i <= 3600; i++) {
      audio.songBeat = null;
      audio.beat = rng();
      audio.bass = rng();
      audio.mids = rng();
      audio.highs = rng();
      audio.boost = rng() > 0.5 ? 1 : 0;
      const now = { ...drive.update(DT, audio) };
      const limit = (rate: number): number => rate * DT * 1.001;
      expect(wrapped(now.flow, last.flow, 2520)).toBeLessThanOrEqual(limit(DMT_MAX_FLOW_RATE));
      expect(wrapped(now.zoom, last.zoom, 2520)).toBeLessThanOrEqual(limit(DMT_MAX_ZOOM_RATE));
      expect(wrapped(now.spin, last.spin, Math.PI * 80)).toBeLessThanOrEqual(limit(DMT_MAX_SPIN_RATE));
      expect(wrapped(now.hue, last.hue, 1)).toBeLessThanOrEqual(limit(DMT_MAX_HUE_RATE));
      expect(wrapped(now.morph, last.morph, 2520)).toBeLessThanOrEqual(limit(DMT_MAX_MORPH_RATE));
      expect(Math.abs(now.symmetry - last.symmetry)).toBeLessThanOrEqual(limit(DMT_MAX_SYMMETRY_RATE));
      expect(Math.abs(now.pulse - last.pulse)).toBeLessThanOrEqual(DMT_MAX_PULSE_SLOPE * DT * 1.02);
      last = now;
    }
  });

  it('survives garbage and does nothing for a zero or broken time step', () => {
    const drive = new DmtDrive();
    const uniforms = new DmtUniforms();
    const audio: DmtAudio = {
      bass: Number.NaN, mids: Infinity, highs: -Infinity, beat: Number.NaN, songBeat: Infinity, bpm: -5,
      boost: Number.NaN, intensity: Number.NaN,
    };
    for (let i = 0; i < 240; i++) uniforms.write(drive.update(i % 7 === 0 ? 5 : DT, audio));
    for (const value of Object.values(drive.out)) expect(Number.isFinite(value)).toBe(true);
    const before = { ...drive.out };
    drive.update(0, audio);
    drive.update(Number.NaN, audio);
    drive.update(-1, audio);
    expect(drive.out).toEqual(before);
    uniforms.write({ ...drive.out, flow: Number.NaN, symmetry: 99, intensity: 4, pulse: -3 });
    expect((uniforms.a.value as THREE.Vector4).toArray().every(Number.isFinite)).toBe(true);
    expect((uniforms.a.value as THREE.Vector4).w).toBe(12);
    expect(uniforms.intensity.value).toBe(1);
    expect((uniforms.c.value as THREE.Vector4).x).toBe(0);
    drive.reset();
    expect(drive.out.flow).toBe(0);
  });
});

describe('pattern geometry', () => {
  it('uses a hyperbolic edge circle that meets the disk at right angles', () => {
    expect(DMT_HYPER_CENTRE ** 2 - DMT_HYPER_RADIUS ** 2).toBeCloseTo(1, 10);
    // one translation period carries a tile centre onto its neighbour
    expect(Math.tanh(DMT_HYPER_PERIOD / 2)).toBeCloseTo(1 / DMT_HYPER_CENTRE, 10);
  });

  it('reduces the phyllotaxis lattice, with every seed number whole', () => {
    const { u, v } = dmtSeedBasis();
    const dot = u[0] * v[0] + u[1] * v[1];
    const uu = u[0] ** 2 + u[1] ** 2;
    expect(uu).toBeLessThanOrEqual(v[0] ** 2 + v[1] ** 2 + 1e-9);
    expect(Math.abs(dot) / uu).toBeLessThanOrEqual(0.5 + 1e-9);
    const step = (0.36 * 0.36 * (Math.sqrt(3) / 2)) / (Math.PI * 2);
    expect(u[0] / step).toBeCloseTo(Math.round(u[0] / step), 6);
    expect(v[0] / step).toBeCloseTo(Math.round(v[0] / step), 6);
    // the basis still spans the same lattice: its cell has the same area
    expect(Math.abs(u[0] * v[1] - u[1] * v[0])).toBeCloseTo(step * Math.PI * 2, 9);
  });

  it('registers twelve patterns', () => {
    expect(DMT_PATTERN_IDS).toHaveLength(12);
    for (const id of DMT_PATTERN_IDS) expect(DMT_PATTERNS[id].frame).toBeGreaterThan(0);
  });
});

// ───────────────────────────── shader graphs ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for the node builders. */
function stubRenderer(webgl: boolean): Any {
  const canvas = {
    style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {},
  };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

function build(material: THREE.Material, webgl: boolean): { vertex: string; fragment: string; problems: string[] } {
  const problems: string[] = [];
  const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
  const spies = [vi.spyOn(console, 'error').mockImplementation(collect),
    vi.spyOn(console, 'warn').mockImplementation(collect)];
  try {
    const renderer = stubRenderer(webgl);
    const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
    const builder = new Builder(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material), renderer);
    builder.scene = new THREE.Scene();
    builder.camera = new THREE.PerspectiveCamera();
    builder.material = material;
    builder.fogNode = null;
    builder.environmentNode = null;
    builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
    renderer._currentRenderContext = builder.renderContext;
    builder.build();
    return { vertex: builder.vertexShader, fragment: builder.fragmentShader, problems };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

const fragmentOf = (node: Any): THREE.NodeMaterial => {
  const material = new THREE.NodeMaterial();
  material.fragmentNode = node;
  return material;
};
const matches = (code: string, pattern: RegExp): number => (code.match(pattern) ?? []).length;

describe.each([['WGSL', false], ['GLSL', true]] as const)('shader graphs build (%s)', (_name, webgl) => {
  const u = new DmtUniforms();
  const detail = webgl ? 'low' as const : 'high' as const;

  it.each(DMT_PATTERN_IDS)('%s, on UVs, without textures', (id) => {
    const paint = dmtUVNode(id, uv().mul(3), u, { detail });
    const out = build(fragmentOf(vec4(paint.color.add(paint.glow), 1)), webgl);
    expect(out.problems).toEqual([]);
    expect(out.fragment.length).toBeGreaterThan(3000);
    expect(matches(out.fragment, webgl ? /uniform\s+sampler/g : /var\s+\w+\s*:\s*(texture_|sampler)/g)).toBe(0);
    if (!webgl) expect(matches(out.fragment, /var<uniform>/g)).toBeLessThanOrEqual(3);
  }, 30_000);

  it('world, dome and wake mappings', () => {
    const world = dmtWorldNode('girih', u, { detail });
    const dome = dmtDomeNode('mandala', vec3(0.2, 0.5, -0.8).normalize(), u, { detail });
    const wake = dmtWakeNode('lattice', uv().x, uv().y.mul(40), u, { width: 4, detail });
    const out = build(fragmentOf(vec4(world.color.add(dome.color).add(wake.color.mul(wake.edge)), 1)), webgl);
    expect(out.problems).toEqual([]);
  }, 30_000);

  it('the water surface, with a displaced vertex stage that needs no textures', () => {
    const water = dmtWaterNode({ uniforms: u, xz: positionWorld.xz, excite: uv().x, detail });
    const material = fragmentOf(vec4(water.color.add(water.glow).add(water.normal).add(water.height), 1));
    material.positionNode = vec3(uv().x, dmtWaterHeightNode(uv().mul(100), u), uv().y);
    const out = build(material, webgl);
    expect(out.problems).toEqual([]);
    expect(out.vertex).toContain('dmtChladniField');
    expect(out.fragment).toContain('dmtCrystalField');
    if (!webgl) {
      // the course water has little headroom: this adds no sampler and stays within a few uniform groups
      expect(matches(out.fragment, /var\s+\w+\s*:\s*(texture_|sampler)/g)).toBe(0);
      expect(matches(out.fragment, /var<uniform>/g)).toBeLessThanOrEqual(3);
      expect(matches(out.vertex, /var<uniform>/g)).toBeLessThanOrEqual(4);
    }
  }, 30_000);

  it('the water in a frame of the caller (own footprint and eye, one pool flower)', () => {
    // track coordinates: no screen derivatives are needed, and the wells lean toward the eye that is given
    const water = dmtWaterNode({
      uniforms: u, xz: uv().mul(100), footprint: float(0.04), eye: vec3(0, 5, 12), poolAlt: null, detail,
    });
    const out = build(fragmentOf(vec4(water.color.add(water.glow).add(water.slope.x), 1)), webgl);
    expect(out.problems).toEqual([]);
    expect(out.fragment).toContain('dmtMultigrid');
  }, 30_000);

  it('the sky dome', () => {
    const sky = dmtSkyNode({ uniforms: u, dir: positionWorld.normalize(), detail });
    const out = build(fragmentOf(vec4(sky.color.add(sky.glow), 1)), webgl);
    expect(out.problems).toEqual([]);
  }, 30_000);

});
