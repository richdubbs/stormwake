/**
 * Node-side harness for AudioWorklet processor files (plain JS that registers processors via
 * `registerProcessor`). Installs the AudioWorkletGlobalScope globals, imports the file, and lets a
 * test drive `process()` in 128-frame quanta with automated k-rate params. Shared by all audio tests.
 */
export type ProcessorCtor = new (options?: { processorOptions?: unknown; numberOfInputs?: number; numberOfOutputs?: number }) => {
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
  [k: string]: unknown;
};

export interface LoadedWorklet {
  processors: Map<string, ProcessorCtor>;
  sampleRate: number;
}

export async function loadWorklet(srcRelativePath: string, sampleRate = 48000): Promise<LoadedWorklet> {
  const g = globalThis as Record<string, unknown>;
  const processors = new Map<string, ProcessorCtor>();
  g.sampleRate = sampleRate;
  g.currentFrame = 0;
  g.currentTime = 0;
  g.AudioWorkletProcessor = class { port = { postMessage() {}, onmessage: null as unknown, close() {} }; };
  g.registerProcessor = (name: string, ctor: ProcessorCtor) => { processors.set(name, ctor); };
  const loaders = import.meta.glob('../src/audio/*.js');
  const loader = loaders['../src/audio/' + srcRelativePath];
  if (!loader) throw new Error(`worklet file not found: src/audio/${srcRelativePath}`);
  await loader();
  return { processors, sampleRate };
}

export interface RunOptions {
  /** Called before every quantum with the quantum index and the time in seconds; mutate `params` here. */
  onQuantum?: (q: number, t: number, params: Record<string, number>) => void;
  /** Stereo / mono input generator for effect processors: fills `inputs[0][ch]`. */
  input?: (frameIndex: number, ch: number) => number;
  inputChannels?: number;
  outputChannels?: number;
}

/** Runs a processor for `frames` frames. Returns one Float32Array per output channel (first output). */
export function runProcessor(
  proc: { process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean },
  sampleRate: number,
  frames: number,
  params: Record<string, number>,
  opts: RunOptions = {},
): Float32Array[] {
  const g = globalThis as Record<string, unknown>;
  const Q = 128;
  const oc = opts.outputChannels ?? 1;
  const ic = opts.inputChannels ?? 0;
  const out: Float32Array[] = Array.from({ length: oc }, () => new Float32Array(frames));
  const outQ: Float32Array[] = Array.from({ length: oc }, () => new Float32Array(Q));
  const inQ: Float32Array[] = Array.from({ length: ic }, () => new Float32Array(Q));
  const pArrays: Record<string, Float32Array> = {};
  const nq = Math.ceil(frames / Q);
  for (let q = 0; q < nq; q++) {
    const t = (q * Q) / sampleRate;
    g.currentFrame = q * Q;
    g.currentTime = t;
    opts.onQuantum?.(q, t, params);
    for (const k of Object.keys(params)) (pArrays[k] ??= new Float32Array(1))[0] = params[k]!;
    if (ic && opts.input) for (let c = 0; c < ic; c++) for (let i = 0; i < Q; i++) inQ[c]![i] = opts.input(q * Q + i, c);
    for (const o of outQ) o.fill(0);
    proc.process(ic ? [inQ] : [[]], [outQ], pArrays);
    const n = Math.min(Q, frames - q * Q);
    for (let c = 0; c < oc; c++) out[c]!.set(outQ[c]!.subarray(0, n), q * Q);
  }
  return out;
}
