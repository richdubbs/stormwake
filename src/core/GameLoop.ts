import { FIXED_DT, MAX_FRAME_TIME } from './types';

/** Fixed 120 Hz simulation with an interpolated render pass. */
export class GameLoop {
  paused = false;
  timeScale = 1;
  private accumulator = 0;
  private last = 0;
  private handle = 0;
  private running = false;

  constructor(
    private readonly fixed: (dt: number) => void,
    private readonly render: (alpha: number, frameDt: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      this.handle = requestAnimationFrame(tick);
      const frameDt = Math.max(0, (now - this.last) / 1000);
      this.last = now;
      this.advance(frameDt);
    };
    this.handle = requestAnimationFrame(tick);
  }

  /** Public so tests and photo mode can drive the loop manually. */
  advance(frameDt: number): void {
    const dt = Math.min(frameDt, MAX_FRAME_TIME);
    if (!this.paused) {
      this.accumulator += dt * this.timeScale;
      while (this.accumulator >= FIXED_DT) {
        this.fixed(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }
    }
    this.render(this.accumulator / FIXED_DT, dt);
  }

  reset(): void {
    this.accumulator = 0;
    this.last = performance.now();
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.handle);
  }
}
