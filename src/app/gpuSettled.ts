/**
 * WebGL2 only. The driver goes on compiling after a course's compile() has returned, and nothing more is drawn until
 * it has finished (measured: over 20 s for a new course). This waits for it with a fence, polled without blocking, so
 * the wait stays behind the loading screen instead of freezing the start line.
 */

/** Long enough for the slowest compile seen; past it the load carries on rather than hang. */
export const SETTLE_LIMIT_MS = 90000;
const POLL_MS = 50;

/** The calls used of a WebGL2RenderingContext. */
export type FenceContext = Pick<WebGL2RenderingContext,
  'fenceSync' | 'flush' | 'getSyncParameter' | 'deleteSync' | 'isContextLost'
  | 'SYNC_GPU_COMMANDS_COMPLETE' | 'SYNC_STATUS' | 'SIGNALED'>;

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Resolves once the GPU has worked through everything issued so far. At once without a context (WebGPU). */
export async function gpuSettled(gl: FenceContext | null | undefined, limitMs = SETTLE_LIMIT_MS): Promise<void> {
  const fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!gl || !fence) return;
  gl.flush();
  const until = Date.now() + limitMs;
  try {
    while (!gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && Date.now() < until) {
      await pause(POLL_MS);
    }
  } finally {
    gl.deleteSync(fence);
  }
}
