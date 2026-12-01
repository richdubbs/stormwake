/**
 * A rendered check of the no-strobing rule: window.__dmt.flash(seconds) (node dev/dmtShots.mjs --flash).
 *
 * Every frame of the preview (60 a second of music) is read back and reduced to relative luminance in 16 x 9
 * blocks and over the whole frame. Following the general flash definition of WCAG 2.3.1 (from memory), a
 * transition is a change of at least 0.1 in relative luminance with the darker side below 0.8, and a flash is a
 * pair of opposing transitions. The rule allows at most 3 in any one second.
 *
 * This is a screening measurement of this preview, NOT a certification: it has no red-flash test, no spatial
 * pattern test, and it judges the stand-in course, not the finished game.
 */
const WIDTH = 384;
const HEIGHT = 216;
const COLUMNS = 16;
const ROWS = 9;
const FPS = 60;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
});

/** Most flashes (pairs of opposing transitions) inside any window of one second. */
export function mostFlashesPerSecond(series: ArrayLike<number>, fps = FPS): number {
  const transitions: number[] = [];
  let low = series[0] ?? 0;
  let high = low;
  let direction = 0;
  for (let i = 1; i < series.length; i++) {
    const v = series[i]!;
    low = Math.min(low, v);
    high = Math.max(high, v);
    if (direction <= 0 && v - low >= 0.1 && low < 0.8) {
      transitions.push(i);
      direction = 1;
      high = v;
      low = v;
    } else if (direction >= 0 && high - v >= 0.1 && v < 0.8) {
      transitions.push(i);
      direction = -1;
      high = v;
      low = v;
    }
  }
  let most = 0;
  for (let i = 0; i < transitions.length; i++) {
    let n = 0;
    while (i + n < transitions.length && transitions[i + n]! - transitions[i]! < fps) n++;
    most = Math.max(most, Math.floor(n / 2));
  }
  return most;
}

export async function runFlashProbe(
  source: HTMLCanvasElement, frame: () => void, seconds: number,
): Promise<Record<string, unknown>> {
  const surface = new OffscreenCanvas(WIDTH, HEIGHT);
  const context = surface.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  for (let i = 0; i < 90; i++) {
    frame();
    if (i % 6 === 5) await new Promise((done) => requestAnimationFrame(done));
  }
  const frames = Math.round(seconds * FPS);
  const blocks = Array.from({ length: COLUMNS * ROWS }, () => new Float32Array(frames));
  const whole = new Float32Array(frames);
  const blockPixels = (WIDTH / COLUMNS) * (HEIGHT / ROWS);
  for (let f = 0; f < frames; f++) {
    frame();
    // read in the same task as the draw, while the canvas still holds this frame
    context.drawImage(source, 0, 0, WIDTH, HEIGHT);
    const data = context.getImageData(0, 0, WIDTH, HEIGHT).data;
    for (let y = 0; y < HEIGHT; y++) {
      const row = Math.floor((y * ROWS) / HEIGHT);
      for (let x = 0; x < WIDTH; x++) {
        const i = (y * WIDTH + x) * 4;
        const luminance = 0.2126 * LINEAR[data[i]!]! + 0.7152 * LINEAR[data[i + 1]!]!
          + 0.0722 * LINEAR[data[i + 2]!]!;
        blocks[row * COLUMNS + Math.floor((x * COLUMNS) / WIDTH)]![f]! += luminance / blockPixels;
        whole[f]! += luminance / (WIDTH * HEIGHT);
      }
    }
    if (f % 4 === 3) await new Promise((done) => requestAnimationFrame(done));
  }
  const counts = blocks.map((series) => mostFlashesPerSecond(series));
  const worstAt = counts.indexOf(Math.max(...counts));
  let step = 0;
  for (let f = 1; f < frames; f++) step = Math.max(step, Math.abs(whole[f]! - whole[f - 1]!));
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  return {
    seconds,
    wholeFrame: {
      meanLuminanceMin: round(Math.min(...whole)),
      meanLuminanceMax: round(Math.max(...whole)),
      largestStepBetweenFrames: round(step),
      mostFlashesInOneSecond: mostFlashesPerSecond(whole),
    },
    blocks: {
      count: counts.length,
      mostFlashesInOneSecond: Math.max(...counts),
      blocksOverThree: counts.filter((c) => c > 3).length,
      worstBlock: { column: worstAt % COLUMNS, row: Math.floor(worstAt / COLUMNS) },
      // per cent, one value a frame
      worstSeries: Array.from(blocks[worstAt]!, (v) => Math.round(v * 100)).join(' '),
    },
  };
}
