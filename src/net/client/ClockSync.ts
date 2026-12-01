/**
 * Estimates the server's clock from ping round trips. The offset comes from the lowest-RTT sample of the last 20,
 * because that sample has the least room for the two directions to differ.
 *
 * Before the first race starts the offset simply follows the best sample. From the first freeze on it only slews, at
 * most 2 ms per second, so a running race clock never steps; and while frozen it does not move at all. The one
 * exception is a clock that has itself stepped (sample() says how that is told apart), which is followed at once.
 * Nothing here allocates.
 */

export const SYNC_WINDOW = 20;
export const SYNC_SLEW_PER_MS = 0.002;
/** ms beyond what the round trips allow before two samples are taken to be of different clocks. */
export const SYNC_STEP_MARGIN_MS = 250;
const RTT_SMOOTHING = 0.2;

export class ClockSync {
  private readonly rtts = new Float64Array(SYNC_WINDOW);
  private readonly offsets = new Float64Array(SYNC_WINDOW);
  private count = 0;
  private next = 0;
  private target = 0;
  private bestRtt = 0; // the round trip of the sample behind `target`
  private offset = 0;
  private rtt = 0;
  private slewing = false;
  private held = false;
  private slewedAt = NaN; // local ms up to which slewing has been applied

  /** False until a first sample: until then serverNow() means nothing. */
  get synced(): boolean { return this.count > 0; }
  get frozen(): boolean { return this.held; }
  /** Smoothed round trip, ms. 0 before the first sample. */
  get rttMs(): number { return this.rtt; }

  /** One ping: sent and received are local ms, server is the server's ms in the pong. */
  sample(sent: number, server: number, received: number): void {
    const rtt = received - sent;
    if (!Number.isFinite(rtt) || !Number.isFinite(server) || rtt < 0) return;
    const measured = server - (sent + received) / 2;
    // A sample is wrong by at most half its round trip, whatever the network does, so two that differ by more than
    // their halves together mean a clock has stepped: a restarted host counts from zero again. Everything older is
    // then worthless, and slewing 2 ms a second towards the new clock would ruin every race until the page reloaded.
    if (this.count > 0 && Math.abs(measured - this.target) > (rtt + this.bestRtt) / 2 + SYNC_STEP_MARGIN_MS) {
      this.count = 0;
      this.next = 0;
    }
    const first = this.count === 0;
    this.rtts[this.next] = rtt;
    this.offsets[this.next] = measured;
    this.next = (this.next + 1) % SYNC_WINDOW;
    if (this.count < SYNC_WINDOW) this.count++;
    let best = 0;
    for (let i = 1; i < this.count; i++) if (this.rtts[i]! < this.rtts[best]!) best = i;
    this.target = this.offsets[best]!;
    this.bestRtt = this.rtts[best]!;
    this.rtt =first ? rtt : this.rtt + (rtt - this.rtt) * RTT_SMOOTHING;
    if (first) {
      this.offset = this.target; // even while frozen: there is nothing to hold yet
      this.slewedAt = received;
    } else if (this.slewing) {
      this.slew(received);
    } else {
      this.offset = this.target;
    }
  }

  serverNow(localNow: number): number {
    if (this.slewing) this.slew(localNow);
    return localNow + this.offset;
  }

  /** Holds the offset still (true) or lets it slew again (false). The first freeze ends free stepping for good. */
  freeze(on: boolean): void {
    if (on) this.slewing = true;
    if (on === this.held) return;
    this.held = on;
    this.slewedAt = NaN; // time spent frozen earns no slew
  }

  private slew(localNow: number): void {
    if (this.held) return;
    if (localNow < this.slewedAt) return;
    if (!Number.isNaN(this.slewedAt)) {
      const most = (localNow - this.slewedAt) * SYNC_SLEW_PER_MS;
      const error = this.target - this.offset;
      this.offset += error > most ? most : error < -most ? -most : error;
    }
    this.slewedAt = localNow;
  }
}
