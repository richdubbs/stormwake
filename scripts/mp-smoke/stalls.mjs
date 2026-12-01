/**
 * When a message is late, something stood still: a game page, this test (which runs the proxies) or the host server.
 * These watch the last two; each page keeps its own record (browser.mjs). Without them a freeze on a busy PC looks
 * exactly like a network fault.
 */
const BEAT_MS = 250;
/** Shorter pauses are ordinary: a garbage collection, a frame that compiled a shader. */
export const STALL_MS = 1000;

export function watchStalls({ serverPort }) {
  const harness = [];
  const server = [];
  const note = (list, ms) => {
    list.push({ at: Date.now(), ms: Math.round(ms) });
    if (list.length > 200) list.shift();
  };

  let last = performance.now();
  const beat = setInterval(() => {
    const now = performance.now();
    if (now - last - BEAT_MS > STALL_MS) note(harness, now - last - BEAT_MS);
    last = now;
  }, BEAT_MS);

  // The host server answers any plain request at once (426, no content), so a slow answer means it is not running.
  let asking = false;
  const probe = setInterval(async () => {
    if (asking) return;
    asking = true;
    const sent = performance.now();
    try {
      const response = await fetch(`http://127.0.0.1:${serverPort}/`, { signal: AbortSignal.timeout(30_000) });
      await response.arrayBuffer();
      if (performance.now() - sent > STALL_MS) note(server, performance.now() - sent);
    } catch {
      // The server is gone or closing; the stages say so themselves.
    } finally {
      asking = false;
    }
  }, 2 * BEAT_MS);

  return {
    harness,
    server,
    stop() {
      clearInterval(beat);
      clearInterval(probe);
    },
  };
}

const worst = (list, since) => list.filter((s) => s.at >= since).reduce((max, s) => Math.max(max, s.ms), 0);

/** "host page 8.6 s, host server 2.1 s", or '' when nothing stood still since `since`. */
export function describeStalls(sources, since) {
  return Object.entries(sources)
    .map(([name, list]) => [name, worst(list ?? [], since)])
    .filter(([, ms]) => ms > 0)
    .map(([name, ms]) => `${name} ${(ms / 1000).toFixed(1)} s`)
    .join(', ');
}
