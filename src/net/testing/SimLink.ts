/**
 * A pretend network link on a virtual clock, for tests: ordered and reliable like the WebSocket (TCP), with one-way
 * delay, jitter, stalls that hold up everything sent after them, and disconnects that lose what is in flight.
 */
import { createRng } from '../../core/math';

export interface SimLinkOptions {
  delayMs: number;
  /** Extra delay, uniform in [0, jitterMs]. Later messages never overtake earlier ones. */
  jitterMs?: number;
  seed?: number;
}

export class SimLink<T> {
  private readonly queue: { at: number; item: T }[] = [];
  private readonly rng: () => number;
  private lastAt = 0;
  private stalledUntil = 0;
  private open = true;

  constructor(private readonly options: SimLinkOptions) {
    this.rng = createRng(options.seed ?? 1);
  }

  /** `now` in ms. The item must not be changed after this: copy reused buffers first. */
  send(now: number, item: T): void {
    if (!this.open) return;
    const jitter = (this.options.jitterMs ?? 0) * this.rng();
    const at = Math.max(this.lastAt, this.stalledUntil, now + this.options.delayMs + jitter);
    this.lastAt = at;
    this.queue.push({ at, item });
  }

  /** Nothing arrives for `ms` from now; then the backlog arrives at once, in order. */
  stall(now: number, ms: number): void {
    this.stalledUntil = Math.max(this.stalledUntil, now + ms);
    for (const m of this.queue) m.at = Math.max(m.at, this.stalledUntil);
    this.lastAt = Math.max(this.lastAt, this.stalledUntil);
  }

  disconnect(): void {
    this.open = false;
    this.queue.length = 0;
  }

  reconnect(): void {
    this.open = true;
  }

  deliver(now: number, receive: (item: T) => void): void {
    while (this.queue.length > 0 && this.queue[0]!.at <= now) receive(this.queue.shift()!.item);
  }
}
