/**
 * Heap sampling of water.update(): which functions allocate, and how much per frame.
 *
 *   node scripts/smoke.mjs "dev/water-review.html?test=alloc" --wait-for "window.__ready === true" \
 *     --steps dev/water-review-alloc.mjs
 */
export default async function ({ page, log }) {
  const FRAMES = 3000;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  // Warm up so one-time allocations (pipelines, bind groups, JIT) are not counted.
  await page.evaluate(() => window.__review.updates(600));
  await cdp.send('HeapProfiler.collectGarbage');
  // Keep samples of objects that were collected again: short-lived garbage is what we are after.
  await cdp.send('HeapProfiler.startSampling', {
    samplingInterval: 512,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  const msPerFrame = await page.evaluate((n) => window.__review.updates(n), FRAMES);
  const { profile } = await cdp.send('HeapProfiler.stopSampling');

  const self = new Map();
  let total = 0;
  const walk = (node, stack) => {
    const frame = node.callFrame;
    const name = `${frame.functionName || '(anonymous)'} ${frame.url.replace(/^.*?\/\/[^/]+/, '').replace(/\?.*$/, '')}:${frame.lineNumber + 1}`;
    const path = [...stack, name];
    if (node.selfSize > 0) {
      // Attribute to the deepest water frame on the stack, so three internals roll up to our call.
      const ours = [...path].reverse().find((f) => f.includes('/src/water/'));
      const key = `${ours ? ours : '(not water)'}  <=  ${name}`;
      self.set(key, (self.get(key) ?? 0) + node.selfSize);
      total += node.selfSize;
    }
    for (const child of node.children) walk(child, path);
  };
  walk(profile.head, []);
  log(`water.update CPU ${msPerFrame.toFixed(3)} ms/frame; sampled ${(total / FRAMES).toFixed(0)} bytes/frame`);
  for (const [key, size] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 16)) {
    log(`${(size / FRAMES).toFixed(1).padStart(8)} B/frame  ${key}`);
  }
}
