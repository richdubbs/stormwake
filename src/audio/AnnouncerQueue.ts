import type { AnnouncerCue } from '../core/types';

/**
 * Priority + anti-spam scheduling for announcer cues. Pure logic: the host (AudioEngine) supplies the
 * clock and does the actual playing, so it is fully unit-testable.
 *
 * Rules
 *  - one cue at a time; a *critical* cue (countdown) interrupts whatever is speaking
 *  - otherwise a new cue waits in a short queue; the highest priority goes next, FIFO within a level
 *  - queued cues expire (a stale "CHECKPOINT!" three seconds late is wrong), the queue is tiny and
 *    drops its lowest/oldest entry on overflow
 *  - the same cue is not repeated within its cooldown, nor queued twice
 *  - a small gap separates consecutive cues
 */
export type CuePriority = 1 | 2 | 3 | 4;

export const CUE_PRIORITY: Record<AnnouncerCue, CuePriority> = {
  three: 4, two: 4, one: 4, go: 4,
  superStart: 3, finalLap: 3, firstPlace: 3, raceOver: 3, photoFinish: 3, newRecord: 3,
  stormwake: 3, chooseCraft: 3, outOfMind: 3,
  secretShortcut: 2, aegisSmash: 2, megaAir: 2, checkpoint: 2,
  overdrive: 1,
};

/** Seconds the same cue is suppressed after it started. */
export const CUE_COOLDOWN: Record<AnnouncerCue, number> = {
  three: 0.3, two: 0.3, one: 0.3, go: 0.3,
  superStart: 1.5, finalLap: 4, firstPlace: 4, raceOver: 4, photoFinish: 4, newRecord: 4,
  stormwake: 2, chooseCraft: 1.5, outOfMind: 1.5,
  secretShortcut: 2.5, aegisSmash: 2.5, megaAir: 3, checkpoint: 1.0,
  overdrive: 5,
};

/** Max seconds a cue may wait in the queue before it is discarded. */
const MAX_WAIT: Record<CuePriority, number> = { 1: 1.0, 2: 1.8, 3: 3.5, 4: 0.8 };
const MAX_QUEUE = 3;
const GAP = 0.09;

export interface AnnouncerHost {
  /** Start the cue now; returns the time (s) it will take (estimate if unknown). */
  play(cue: AnnouncerCue): number;
  /** Cut the cue that is currently playing. */
  stop(): void;
}

export class AnnouncerQueue {
  private readonly cues: AnnouncerCue[] = new Array(MAX_QUEUE);
  private readonly expire: Float64Array = new Float64Array(MAX_QUEUE);
  private readonly stamp: Float64Array = new Float64Array(MAX_QUEUE);
  private n = 0;
  private busyUntil = 0;
  private current: AnnouncerCue | null = null;
  private readonly lastStart = new Map<AnnouncerCue, number>();
  private lastEnd = -1e9;
  /** Cues played / dropped, for tests and the audition page. */
  played = 0;
  dropped = 0;

  constructor(private readonly host: AnnouncerHost) {}

  get playing(): AnnouncerCue | null { return this.current; }
  get queued(): number { return this.n; }
  /** Optional hook: called with true when speech starts and false when the queue goes idle. */
  onActive: ((active: boolean) => void) | null = null;

  request(cue: AnnouncerCue, now: number): boolean {
    const pr = CUE_PRIORITY[cue];
    const last = this.lastStart.get(cue);
    if (last !== undefined && now - last < CUE_COOLDOWN[cue]) { this.dropped++; return false; }
    if (this.current === cue && now < this.busyUntil) { this.dropped++; return false; }
    for (let i = 0; i < this.n; i++) if (this.cues[i] === cue) { this.dropped++; return false; }

    const busy = this.current !== null && now < this.busyUntil;
    if (!busy) {
      if (now >= this.lastEnd + GAP || pr === 4) { this.start(cue, now); return true; }
      // inside the inter-cue gap: queue it, update() will start it
    } else if (pr === 4 && CUE_PRIORITY[this.current!] < 4) {
      this.host.stop();
      this.start(cue, now);
      return true;
    } else if (pr === 4 && this.current !== null && CUE_PRIORITY[this.current] === 4 && this.current !== cue) {
      // e.g. "TWO" arriving while a long "THREE" is still ringing: countdown beats must stay on time
      this.host.stop();
      this.start(cue, now);
      return true;
    }
    this.enqueue(cue, pr, now);
    return true;
  }

  /** Call every frame (cheap) with the audio-clock time. */
  update(now: number): void {
    if (this.current !== null && now >= this.busyUntil) { this.current = null; this.lastEnd = this.busyUntil; }
    // drop stale entries whether or not something is speaking
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      if (now <= this.expire[i]!) {
        this.cues[w] = this.cues[i]!; this.expire[w] = this.expire[i]!; this.stamp[w] = this.stamp[i]!; w++;
      } else this.dropped++;
    }
    this.n = w;
    if (this.current !== null) return;
    if (this.n > 0 && now >= this.lastEnd + GAP) {
      let best = 0;
      for (let i = 1; i < this.n; i++) {
        const a = CUE_PRIORITY[this.cues[i]!], b = CUE_PRIORITY[this.cues[best]!];
        if (a > b || (a === b && this.stamp[i]! < this.stamp[best]!)) best = i;
      }
      const cue = this.cues[best]!;
      for (let i = best; i < this.n - 1; i++) { this.cues[i] = this.cues[i + 1]!; this.expire[i] = this.expire[i + 1]!; this.stamp[i] = this.stamp[i + 1]!; }
      this.n--;
      this.start(cue, now);
    } else if (this.n === 0 && this.active) {
      this.active = false;
      this.onActive?.(false);
    }
  }

  /** The host calls this if a cue ended earlier/later than predicted (speechSynthesis). */
  cueEnded(now: number): void {
    if (this.current !== null) { this.busyUntil = now; }
  }

  clear(): void {
    if (this.current !== null) this.host.stop();
    this.current = null;
    this.n = 0;
    this.busyUntil = 0;
    if (this.active) { this.active = false; this.onActive?.(false); }
  }

  private active = false;

  private start(cue: AnnouncerCue, now: number): void {
    const dur = this.host.play(cue);
    this.current = cue;
    this.busyUntil = now + Math.max(0.05, dur);
    this.lastStart.set(cue, now);
    this.played++;
    if (!this.active) { this.active = true; this.onActive?.(true); }
  }

  private enqueue(cue: AnnouncerCue, pr: CuePriority, now: number): void {
    if (this.n >= MAX_QUEUE) {
      // drop the lowest priority, oldest first (never drop a critical cue for a lower one)
      let worst = 0;
      for (let i = 1; i < this.n; i++) {
        const a = CUE_PRIORITY[this.cues[i]!], b = CUE_PRIORITY[this.cues[worst]!];
        if (a < b || (a === b && this.stamp[i]! < this.stamp[worst]!)) worst = i;
      }
      if (CUE_PRIORITY[this.cues[worst]!] > pr) { this.dropped++; return; }
      for (let i = worst; i < this.n - 1; i++) { this.cues[i] = this.cues[i + 1]!; this.expire[i] = this.expire[i + 1]!; this.stamp[i] = this.stamp[i + 1]!; }
      this.n--;
      this.dropped++;
    }
    this.cues[this.n] = cue;
    this.expire[this.n] = now + MAX_WAIT[pr];
    this.stamp[this.n] = now;
    this.n++;
  }
}
