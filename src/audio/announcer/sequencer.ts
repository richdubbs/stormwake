/**
 * Phoneme script -> Klatt parameter frames. Handles segment timing (plosive closure / burst /
 * aspiration), formant hold-and-glide coarticulation, voicing / aspiration / frication envelopes
 * (sums of linear trapezoids so neighbouring segments crossfade), velar pinch, devoiced sonorant
 * onsets after voiceless obstruents, anticipatory nasalisation and the F0 contour.
 */
import {
  NP, P_F0, P_AV, P_AH, P_AF, P_FMOD, P_OQ, P_TL, P_F1, P_B1, P_FNP, P_FNZ, P_BNP, P_BNZ, P_PF, P_PB, P_PA,
  defaultFrame,
} from './klatt';
import { PHONEMES, F4, F5, B4, B5, type PhonemeDef, type NoiseBand } from './phonemes';

export const FRAME_MS = 2;

export interface SegSpec {
  /** Phoneme symbol (key of PHONEMES). */
  ph: string;
  /** ms. Plosives / affricates: the closure only (burst + aspiration are appended). */
  dur: number;
  /** 0 unstressed, 1 secondary, 2 primary. */
  stress?: 0 | 1 | 2;
  /**
   * F0 target in Hz: one number (at the centre), [start, end] across the segment, or [start, peak, end]
   * with the peak 35 % into the segment (a delayed pitch-accent peak: a lower onset also reads as a
   * voiced stop before the vowel).
   */
  f0?: number | readonly [number, number] | readonly [number, number, number];
  /** Level multiplier for this segment (voicing and noise). */
  amp?: number;
  /** Plosive aspiration / affricate frication length (ms); overrides the context default. */
  asp?: number;
  /** Burst level multiplier (0 = unreleased). */
  rel?: number;
  /** Release-noise (burst + frication) length in ms; overrides the phoneme default. */
  burst?: number;
  /** Devoiced onset length in ms for sonorants after voiceless obstruents (overrides default). */
  dv?: number;
  /** Final voicing fall-off length in ms (default 10). */
  tail?: number;
  /** Override the F1..F3 target (Hz), e.g. a fronted /u/ after a coronal. */
  f?: readonly [number, number, number];
}

export interface CompileOptions {
  /** Multiply every F0 target. */
  f0Scale?: number;
  /** Scale every formant (vocal-tract length). */
  formantScale?: number;
  /** Silence before the first segment and after the last (ms). */
  leadMs?: number;
  tailMs?: number;
}

export interface ItemInfo {
  ph: string;
  t0: number;
  /** Plosive: release instant. Others: t0 + dur. */
  tRel: number;
  tBurstEnd: number;
  t1: number;
  stress: number;
}

export interface Compiled {
  frames: Float32Array;
  nFrames: number;
  frameSec: number;
  totalMs: number;
  items: ItemInfo[];
}

interface Item {
  s: SegSpec;
  d: PhonemeDef;
  stress: 0 | 1 | 2;
  t0: number; tRel: number; tBe: number; t1: number;
  asp: number; burstMs: number; rel: number; dv: number;
  f: number[]; b: number[]; f2?: number[]; b2?: number[];
  fnp: number; fnz: number; bnp: number; bnz: number;
  prev?: Item; next?: Item;
  amp: number;
  /** velar burst / locus */
  loc2?: number; loc3?: number;
}

// ───────────────────────────── helpers ─────────────────────────────
const dbLin = (db: number): number => Math.pow(10, db / 20);
const isVowelish = (d: PhonemeDef): boolean => d.cls === 'vowel' || d.cls === 'diph';
const isSonorant = (d: PhonemeDef): boolean => isVowelish(d) || d.cls === 'nasal' || d.cls === 'glide' || d.cls === 'liquid';
const isObstruentClosure = (d: PhonemeDef): boolean => d.cls === 'stop' || d.cls === 'affr';

/** Does the segment keep the vocal folds vibrating right up to its end? */
const voicedAtEnd = (it: Item): boolean => it.d.voiced;

const STRESS_GAIN = [0.62, 0.82, 1.0] as const;
const OQ_BY_STRESS = [0.62, 0.57, 0.5] as const;
const TL_BY_STRESS = [8, 4, 0] as const;

/** Tuning knobs (linear levels). Exported so experiments can adjust them; the shipped values are final. */
export const SEQ_TUNING = {
  /** Aspiration noise level (through the cascade) after voiceless stops. */
  aspLevel: 0.5,
  /** Noise level of devoiced sonorant onsets (e.g. the r of "track"). */
  devoiceLevel: 0.34,
};
/** Reference level for fricative/burst noise: parallel amplitude of nlevel 1. */
const NOISE_REF = 1.0;

class Env {
  readonly v: Float32Array;
  constructor(n: number) { this.v = new Float32Array(n); }
  /** Add a trapezoid: rises a->b, holds b->c, falls c->d (ms). */
  trap(a: number, b: number, c: number, d: number, level: number): void {
    if (level === 0 || d <= a) return;
    const n = this.v.length;
    const j0 = Math.max(0, Math.floor(a / FRAME_MS));
    const j1 = Math.min(n - 1, Math.ceil(d / FRAME_MS));
    for (let j = j0; j <= j1; j++) {
      const t = j * FRAME_MS;
      let s: number;
      if (t < a) s = 0;
      else if (t < b) s = (t - a) / Math.max(1e-6, b - a);
      else if (t <= c) s = 1;
      else if (t < d) s = (d - t) / Math.max(1e-6, d - c);
      else s = 0;
      this.v[j]! += level * s;
    }
  }
}

class Keys {
  t: number[] = [];
  v: number[] = [];
  add(t: number, v: number): void {
    const n = this.t.length;
    if (n > 0 && t <= this.t[n - 1]!) t = this.t[n - 1]! + 0.01;
    this.t.push(t); this.v.push(v);
  }
}

function evalKeys(k: Keys, ptr: { i: number }, t: number, dflt: number): number {
  const n = k.t.length;
  if (n === 0) return dflt;
  if (t <= k.t[0]!) return k.v[0]!;
  if (t >= k.t[n - 1]!) return k.v[n - 1]!;
  let i = ptr.i;
  while (i < n - 2 && t > k.t[i + 1]!) i++;
  while (i > 0 && t < k.t[i]!) i--;
  ptr.i = i;
  const f = (t - k.t[i]!) / (k.t[i + 1]! - k.t[i]!);
  return k.v[i]! + (k.v[i + 1]! - k.v[i]!) * f;
}

/** Cosine-eased interpolation (used for F0 contours). */
function evalKeysCos(k: Keys, ptr: { i: number }, t: number, dflt: number): number {
  const n = k.t.length;
  if (n === 0) return dflt;
  if (t <= k.t[0]!) return k.v[0]!;
  if (t >= k.t[n - 1]!) return k.v[n - 1]!;
  let i = ptr.i;
  while (i < n - 2 && t > k.t[i + 1]!) i++;
  while (i > 0 && t < k.t[i]!) i--;
  ptr.i = i;
  const f = (t - k.t[i]!) / (k.t[i + 1]! - k.t[i]!);
  const e = 0.5 - 0.5 * Math.cos(Math.PI * f);
  return k.v[i]! + (k.v[i + 1]! - k.v[i]!) * e;
}

// ───────────────────────────── compile ─────────────────────────────
export function compileSegments(segs: readonly SegSpec[], opts: CompileOptions = {}): Compiled {
  const fScale = opts.formantScale ?? 1;
  const f0Scale = opts.f0Scale ?? 1;
  const lead = opts.leadMs ?? 10;
  const tailMs = opts.tailMs ?? 70;

  // ── 1. resolve items ──
  const items: Item[] = [];
  for (const s of segs) {
    const d = PHONEMES[s.ph];
    if (!d) throw new Error(`unknown phoneme "${s.ph}"`);
    const stress = s.stress ?? 0;
    items.push({
      s, d, stress, t0: 0, tRel: 0, tBe: 0, t1: 0, asp: 0, burstMs: 0, rel: s.rel ?? 1, dv: 0,
      f: [], b: [], fnp: 270, fnz: 270, bnp: 100, bnz: 100, amp: s.amp ?? 1,
    });
  }
  for (let i = 0; i < items.length; i++) {
    items[i]!.prev = items[i - 1];
    items[i]!.next = items[i + 1];
  }

  // context defaults: aspiration, burst release, devoiced onsets
  for (const it of items) {
    const { d, s, prev, next } = it;
    if (d.cls === 'stop') {
      let asp: number;
      const nd = next?.d;
      if (s.asp !== undefined) asp = s.asp;
      else if (d.voiced) asp = nd && isVowelish(nd) ? 12 : nd && isSonorant(nd) ? 6 : nd && nd.cls !== 'pause' ? 0 : 24;
      else if (prev?.s.ph === 's' && nd && isVowelish(nd)) asp = 14;
      else if (nd && isVowelish(nd)) asp = next!.stress >= 1 ? 52 : 28;
      else if (nd && (nd.cls === 'glide' || nd.cls === 'liquid' || nd.cls === 'nasal')) asp = 0;
      else if (nd && nd.cls !== 'pause') asp = 0;
      else asp = 30;
      it.asp = asp;
      it.burstMs = s.burst ?? d.burstMs ?? 10;
      if (s.rel === undefined && nd && isObstruentClosure(nd)) it.rel = 0.45;
    } else if (d.cls === 'affr') {
      it.asp = s.asp ?? (d.voiced ? 62 : it.next && it.next.stress >= 1 ? 82 : 66);
      it.burstMs = 4;
    }
    if (isSonorant(d)) {
      // devoiced onset after a voiceless obstruent whose own aspiration did not cover it
      if (s.dv !== undefined) it.dv = s.dv;
      else if (prev && !prev.d.voiced && prev.d.cls === 'stop' && prev.asp <= 10 && !isVowelish(d)) it.dv = d.cls === 'nasal' ? 24 : 40;
      else if (prev && !prev.d.voiced && prev.d.cls === 'fric' && !isVowelish(d)) it.dv = d.cls === 'nasal' ? 16 : 24;
    }
  }

  // ── 2. timeline ──
  let t = lead;
  for (const it of items) {
    it.t0 = t;
    if (isObstruentClosure(it.d)) {
      it.tRel = t + it.s.dur;
      it.tBe = it.tRel + it.burstMs;
      it.t1 = it.tBe + it.asp;
    } else {
      it.tRel = it.tBe = t + it.s.dur;
      it.t1 = t + it.s.dur;
    }
    t = it.t1;
  }
  const totalMs = t + tailMs;
  const nFrames = Math.ceil(totalMs / FRAME_MS) + 2;

  // ── 3. formant targets, velar pinch ──
  const nextVowel = (it: Item): Item | undefined => {
    for (let n = it.next; n; n = n.next) if (isVowelish(n.d) || n.d.cls === 'liquid' || n.d.cls === 'glide') return n;
    return undefined;
  };
  for (const it of items) {
    const d = it.d;
    let f: readonly number[] = it.s.f ?? d.f;
    let b: readonly number[] = d.b;
    if (d.cls === 'h' || d.cls === 'glottal') {
      const nv = nextVowel(it) ?? it.prev;
      if (nv) { f = nv.d.f; b = d.cls === 'h' ? [130, 160, 200] : nv.d.b; }
    }
    if (d.place === 'vel' && (d.cls === 'stop' || d.cls === 'nasal')) {
      const nv = nextVowel(it);
      const vf2 = nv ? nv.d.f[1] : 1500;
      const vf3 = nv ? nv.d.f[2] : 2500;
      const l2 = Math.min(vf3 - 320, Math.max(1350, 0.55 * vf2 + 1150));
      it.loc2 = l2; it.loc3 = vf3;
      if (d.cls === 'stop') f = [d.f[0], l2, vf3];
    }
    it.f = [f[0]! * fScale, f[1]! * fScale, f[2]! * fScale, F4 * fScale, F5 * fScale];
    it.b = [b[0]!, b[1]!, b[2]!, B4, B5];
    if (d.f2) {
      it.f2 = [d.f2[0] * fScale, d.f2[1] * fScale, d.f2[2] * fScale, F4 * fScale, F5 * fScale];
      it.b2 = [d.b2![0], d.b2![1], d.b2![2], B4, B5];
    }
    if (d.nasal) { it.fnp = d.nasal[0]; it.fnz = d.nasal[1]; it.bnp = 90; it.bnz = 160; }
  }

  // ── 4. static tracks (hold-and-glide) ──
  const NT = NP;
  const keys: (Keys | null)[] = new Array(NT).fill(null);
  const K = (p: number): Keys => (keys[p] ??= new Keys());

  const holdWindow = (it: Item): [number, number] => {
    const dur = it.t1 - it.t0;
    let tin = 0, tout = 0;
    switch (it.d.cls) {
      case 'vowel': tin = 56; tout = 56; break;
      case 'diph': tin = Math.min(46, 0.18 * dur); tout = Math.min(52, 0.22 * dur); break;
      case 'nasal': tin = 0.3 * dur; tout = 0.3 * dur; break;
      case 'glide': case 'liquid': tin = 0.25 * dur; tout = 0.28 * dur; break;
      case 'fric': tin = 0.15 * dur; tout = 0.15 * dur; break;
      default: tin = 0; tout = 0;
    }
    // after a plosive the formants start moving at the RELEASE (the aspiration noise is shaped by the
    // moving tract), arriving at the vowel target ~65 ms (velar 80 ms) after release
    const p = it.prev;
    if (p && p.d.cls === 'stop' && (isSonorant(it.d))) {
      const total = it.d.cls === 'glide' || it.d.cls === 'liquid' ? 50 : p.d.place === 'vel' ? 80 : 65;
      tin = Math.max(8, total - (it.t0 - p.tRel));
    }
    // tin/tout limited so the hold keeps at least ~20% of the segment
    const lim = 0.42 * dur;
    tin = Math.min(tin, lim); tout = Math.min(tout, lim);
    if (!it.prev) tin = 0;
    if (!it.next) tout = Math.min(tout, 0.15 * dur);
    // plosives hold their locus through the closure only
    if (it.d.cls === 'stop') return [it.t0, it.tRel];
    return [it.t0 + tin, it.t1 - tout];
  };

  const stressIdx = (it: Item): 0 | 1 | 2 => it.stress;
  const sourceShape = (it: Item): [number, number] => {
    const d = it.d;
    if (isVowelish(d)) return [OQ_BY_STRESS[stressIdx(it)], TL_BY_STRESS[stressIdx(it)]];
    switch (d.cls) {
      case 'nasal': return [0.6, 8];
      case 'glide': case 'liquid': return [0.56, 4];
      case 'fric': return d.voiced ? [0.72, 10] : [0.6, 6];
      case 'h': return [0.85, 12];
      case 'stop': return d.voiced ? [0.8, 16] : [0.6, 6];
      case 'affr': return d.voiced ? [0.8, 14] : [0.6, 6];
      default: return [0.6, 6];
    }
  };

  const pushStatic = (tA: number, tB: number, it: Item, atEnd: boolean): void => {
    const f = it.f, b = it.b;
    const useF = atEnd && it.f2 ? it.f2 : f;
    const useB = atEnd && it.b2 ? it.b2 : b;
    const tt = atEnd ? tB : tA;
    for (let r = 0; r < 5; r++) { K(P_F1 + r).add(tt, useF[r]!); K(P_B1 + r).add(tt, useB[r]!); }
    const [oq, tl] = sourceShape(it);
    K(P_OQ).add(tt, oq); K(P_TL).add(tt, tl);
    K(P_FNP).add(tt, it.fnp); K(P_FNZ).add(tt, it.fnz); K(P_BNP).add(tt, it.bnp); K(P_BNZ).add(tt, it.bnz);
  };

  // lead-in key so the first segment's targets exist from t = 0
  for (const it of items) {
    if (it.d.cls === 'pause') continue;
    const [hA, hB] = holdWindow(it);
    if (it.d.cls === 'diph') {
      const dur = it.t1 - it.t0;
      pushStatic(hA, hB, it, false);
      // glide: hold the onset target briefly, then move to the offset target
      const hOn = hA + 0.14 * dur;
      const hOff = hB - 0.06 * dur;
      const tmpA = it;
      for (let r = 0; r < 5; r++) { K(P_F1 + r).add(hOn, tmpA.f[r]!); K(P_B1 + r).add(hOn, tmpA.b[r]!); }
      for (let r = 0; r < 5; r++) { K(P_F1 + r).add(hOff, tmpA.f2![r]!); K(P_B1 + r).add(hOff, tmpA.b2![r]!); }
      pushStatic(hA, hB, it, true);
    } else {
      pushStatic(hA, hB, it, false);
      pushStatic(hA, hB, it, true);
    }
  }

  // parallel resonator shape keys (only where a noise source exists)
  const pushNoise = (tA: number, tB: number, bands: ReadonlyArray<NoiseBand>, scaleAmp = 1): void => {
    for (const tt of [tA, tB]) {
      for (let r = 0; r < 5; r++) {
        const band = bands[r];
        K(P_PF + r).add(tt, band ? band[0] : 3000);
        K(P_PB + r).add(tt, band ? band[1] : 1000);
        K(P_PA + r).add(tt, band ? dbLin(band[2]) * scaleAmp : 0);
      }
    }
  };
  for (const it of items) {
    const d = it.d;
    if (d.cls === 'fric' && d.noise) pushNoise(it.t0, it.t1, d.noise);
    else if (d.cls === 'stop' && d.noise) {
      let bands: ReadonlyArray<NoiseBand> = d.noise;
      if (d.place === 'vel' && it.loc2) bands = [[it.loc2, 650, 6], [Math.min(4200, it.loc3! + 100), 850, 2], [4400, 1800, -18]];
      pushNoise(it.tRel, it.tBe, bands);
    } else if (d.cls === 'affr' && d.noise) pushNoise(it.tRel, it.t1, d.noise);
  }

  // ── 5. envelopes ──
  const av = new Env(nFrames), ah = new Env(nFrames), af = new Env(nFrames), fm = new Env(nFrames);

  const crossWin = (a: Item, b: Item): number => (isVowelish(a.d) && isVowelish(b.d) ? 26 : 16);

  /** Voicing trapezoid for [vFrom, vTo] at `level`, with crossfades into neighbours. */
  const voicedTrap = (it: Item, vFrom: number, vTo: number, level: number, riseWithPrev: boolean, fallWithNext: boolean, tail: number): void => {
    let a: number, b: number, c: number, dd: number;
    if (riseWithPrev && it.prev) { const h = crossWin(it.prev, it) / 2; a = vFrom - h; b = vFrom + h; }
    else if (it.prev && !it.prev.d.voiced) { a = vFrom; b = vFrom + 7; }
    else { a = vFrom - 2; b = vFrom + 5; }
    if (fallWithNext && it.next) { const h = crossWin(it, it.next) / 2; c = vTo - h; dd = vTo + h; }
    else if (it.next) { c = vTo - 8; dd = vTo + 1; }
    else { c = vTo - Math.max(8, tail); dd = vTo + 2; }
    av.trap(a, b, c, dd, level);
  };

  for (const it of items) {
    const { d } = it;
    const sg = STRESS_GAIN[it.stress];
    const prevVoicedEnd = !!it.prev && voicedAtEnd(it.prev);
    const nextVoicedStart = !!it.next && it.next.d.voiced && (it.next.dv === 0);
    const tail = it.s.tail ?? 10;

    if (isSonorant(d)) {
      const level = d.av * (isVowelish(d) ? sg : 0.7 + 0.1 * it.stress) * it.amp;
      const vFrom = it.t0 + it.dv;
      voicedTrap(it, vFrom, it.t1, level, prevVoicedEnd && it.dv === 0, nextVoicedStart, tail);
      if (it.dv > 0) {
        const lvl = SEQ_TUNING.devoiceLevel * it.amp;
        ah.trap(it.t0 - 1, it.t0 + 2, it.t0 + it.dv - 6, it.t0 + it.dv + 4, lvl);
      }
    } else if (d.cls === 'fric') {
      const nl = (d.nlevel ?? 0) * NOISE_REF * it.amp * (1 + 0.1 * it.stress);
      af.trap(it.t0 - 1, it.t0 + 8, it.t1 - 6, it.t1 + 4, nl);
      if (d.voiced) {
        const level = d.av * it.amp;
        voicedTrap(it, it.t0, it.t1, level, prevVoicedEnd, nextVoicedStart, tail);
        fm.trap(it.t0, it.t0 + 6, it.t1 - 6, it.t1, 0.7);
      }
    } else if (d.cls === 'h') {
      ah.trap(it.t0 - 1, it.t0 + 6, it.t1 - 8, it.t1 + 3, 0.7 * it.amp);
    } else if (d.cls === 'stop') {
      // closure voicing
      if (d.voiced) {
        const bar = d.av * it.amp;
        const from = prevVoicedEnd ? it.t0 : Math.max(it.t0, it.tRel - 16);
        const aIn = it.prev && prevVoicedEnd ? from - 8 : from;
        av.trap(aIn, from + 6, it.tRel - 2, it.tRel + 3, bar);
        // release phase voicing (low-level, joins the next vowel)
        const relLevel = 0.3 * it.amp;
        const h = it.next ? crossWin(it, it.next) / 2 : 6;
        av.trap(it.tRel - 1, it.tRel + 3, it.t1 - h, it.t1 + h, relLevel);
      }
      // burst
      const bl = (d.nlevel ?? 0) * NOISE_REF * it.amp * it.rel * (1 + 0.12 * it.stress);
      if (it.rel > 0) af.trap(it.tRel - 0.5, it.tRel + 2, it.tRel + 2 + 0.2 * it.burstMs, it.tBe + 1, bl);
      if (d.voiced && it.rel > 0) fm.trap(it.tRel, it.tRel + 2, it.tBe - 2, it.tBe + 2, 0.5);
      // aspiration through the cascade (voiceless)
      if (!d.voiced && it.asp > 0) {
        const lvl = SEQ_TUNING.aspLevel * it.amp * (it.stress > 0 || (it.next?.stress ?? 0) > 0 ? 1 : 0.85);
        ah.trap(it.tRel + 1, it.tRel + 5, it.t1 - 4, it.t1 + 5, lvl);
      }
    } else if (d.cls === 'affr') {
      if (d.voiced) {
        const bar = d.av * it.amp;
        const from = prevVoicedEnd ? it.t0 : Math.max(it.t0, it.tRel - 16);
        av.trap(it.prev && prevVoicedEnd ? from - 8 : from, from + 6, it.tRel - 2, it.tRel + 3, bar);
        const h = it.next ? crossWin(it, it.next) / 2 : 6;
        av.trap(it.tRel + 1, it.tRel + 9, it.t1 - h, it.t1 + h, 0.32 * it.amp);
        fm.trap(it.tRel, it.tRel + 8, it.t1 - 8, it.t1, 0.6);
      }
      const nl = (d.nlevel ?? 0) * NOISE_REF * it.amp * (1 + 0.1 * it.stress);
      // burst-like initial peak then frication plateau
      af.trap(it.tRel - 0.5, it.tRel + 4, it.t1 - 12, it.t1 + 3, nl);
      af.trap(it.tRel - 0.5, it.tRel + 1.5, it.tRel + 1.5, it.tRel + 10, nl * 0.45);
    }
    // glottal stop: a short silent gap (nothing to add); the next vowel's voicing rises from silence
  }

  // ── 6. F0 contour ──
  const f0k = new Keys();
  for (const it of items) {
    const f = it.s.f0;
    if (f === undefined) continue;
    const dur = it.t1 - it.t0;
    if (typeof f === 'number') f0k.add((it.t0 + it.t1) / 2, f * f0Scale);
    else if (f.length === 3) {
      f0k.add(it.t0 + 0.05 * dur + it.dv, f[0] * f0Scale);
      f0k.add(it.t0 + 0.35 * dur + it.dv, f[1] * f0Scale);
      f0k.add(it.t1 - 0.04 * dur, f[2] * f0Scale);
    } else {
      f0k.add(it.t0 + 0.1 * dur + it.dv, f[0] * f0Scale);
      f0k.add(it.t1 - 0.04 * dur, f[1] * f0Scale);
    }
  }
  // micro-prosody: F0 jumps after voiceless obstruents and decays
  const bumps: Array<{ t: number; amp: number }> = [];
  for (const it of items) {
    if (!isSonorant(it.d) || !it.prev || it.prev.d.voiced) continue;
    const pc = it.prev.d.cls;
    if (pc === 'stop' || pc === 'affr') bumps.push({ t: it.t0 + it.dv, amp: 16 * f0Scale });
    else if (pc === 'fric') bumps.push({ t: it.t0 + it.dv, amp: 8 * f0Scale });
  }

  // ── 7. fill frames ──
  const frames = new Float32Array(nFrames * NP);
  const ptrs: { i: number }[] = Array.from({ length: NT }, () => ({ i: 0 }));
  const f0ptr = { i: 0 };
  const dflt = new Float32Array(NP);
  defaultFrame(dflt);
  for (let j = 0; j < nFrames; j++) {
    const o = j * NP;
    const tt = j * FRAME_MS;
    for (let p = 0; p < NP; p++) {
      const kk = keys[p];
      frames[o + p] = kk ? evalKeys(kk, ptrs[p]!, tt, dflt[p]!) : dflt[p]!;
    }
    let f0 = evalKeysCos(f0k, f0ptr, tt, 115 * f0Scale);
    for (const bmp of bumps) if (tt >= bmp.t) f0 += bmp.amp * Math.exp(-(tt - bmp.t) / 38);
    frames[o + P_F0] = f0;
    frames[o + P_AV] = av.v[j]!;
    frames[o + P_AH] = ah.v[j]!;
    frames[o + P_AF] = af.v[j]!;
    frames[o + P_FMOD] = Math.min(1, fm.v[j]!);
  }

  return {
    frames, nFrames, frameSec: FRAME_MS / 1000, totalMs,
    items: items.map((it): ItemInfo => ({
      ph: it.s.ph, t0: it.t0, tRel: it.tRel, tBurstEnd: it.tBe, t1: it.t1, stress: it.stress,
    })),
  };
}
