#!/usr/bin/env node
/**
 * Performance benchmark for the spec 11.2 budgets. Serves the production build (run
 * `npm run build` first), races on autopilot at 1920x1080 with the frame limiter off,
 * and samples frame times, draw calls and triangles at several points around each track.
 *
 *   node scripts/bench.mjs [--quality ultra,medium] [--tracks solaris,ironvale]
 *                          [--points 8] [--seconds 3] [--out bench.json] [--shots <dir>]
 *
 * Run it on an otherwise idle GPU: anything else drawing at the same time skews the numbers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const qualities = flag('quality', 'ultra,medium').split(',');
const tracks = flag('tracks', 'solaris,ironvale').split(',');
const points = Number(flag('points', '8'));
const seconds = Number(flag('seconds', '3'));
const outFile = flag('out', '');
const shotDir = flag('shots', '');

const server = await preview({ logLevel: 'error', preview: { port: 0, strictPort: false } });
const base = server.resolvedUrls.local[0];
const launch = {
  headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11',
    '--disable-gpu-vsync', '--disable-frame-rate-limit', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling'],
};
if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
else launch.channel = 'chrome';
const browser = await chromium.launch(launch);

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
const round = (v, d = 1) => Number(v.toFixed(d));
const results = [];

try {
  for (const quality of qualities) {
    for (const track of tracks) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      await page.addInitScript((q) => {
        localStorage.setItem('stormwake.save.v1', JSON.stringify({ settings: { quality: q } }));
      }, quality);
      const errors = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      const ready = page.waitForEvent('console', {
        predicate: (m) => m.text().includes('[boot] ready'), timeout: 180000,
      });
      let backendLine = '';
      page.on('console', (m) => { if (m.text().includes('[boot] renderer')) backendLine = m.text(); });
      await page.goto(`${base}?debug`);
      await ready;
      const loadStart = Date.now();
      await page.evaluate((t) => window.__sw.race(t, 'arcade', 'valkyrie', true), track);
      const raceLoadMs = Date.now() - loadStart;
      await page.waitForTimeout(6000); // countdown and the packed start

      const samples = [];
      let finite = true;
      for (let i = 0; i < points; i++) {
        if (i > 0) {
          // spread the sample points over about three laps
          await page.evaluate((s) => window.__sw.fastForward(s), 150 / points);
          await page.waitForTimeout(1200);
        }
        const sample = await page.evaluate((ms) => new Promise((done) => {
          const frames = [];
          const draws = [];
          const tris = [];
          const cpu = [];
          let last = 0;
          const start = performance.now();
          const tick = (now) => {
            if (last) frames.push(now - last);
            last = now;
            const s = window.__sw.stats();
            draws.push(s.drawCalls);
            tris.push(s.triangles);
            cpu.push(s.cpuSimMs);
            if (now - start < ms) requestAnimationFrame(tick);
            else done({ frames, draws, tris, cpu, snap: window.__sw.snapshot() });
          };
          requestAnimationFrame(tick);
        }), seconds * 1000);
        finite = finite && sample.snap.finite !== false;
        samples.push(sample);
        if (shotDir) {
          mkdirSync(resolve(shotDir), { recursive: true });
          await page.screenshot({ path: join(resolve(shotDir), `${quality}-${track}-${i}.png`) });
        }
      }

      const sortedAll = (key) => samples.flatMap((s) => s[key]).sort((a, b) => a - b);
      const frames = sortedAll('frames');
      const draws = sortedAll('draws');
      const tris = sortedAll('tris');
      const cpu = sortedAll('cpu');
      const worstPointMs = Math.max(...samples.map((s) => {
        const f = [...s.frames].sort((a, b) => a - b);
        return pct(f, 0.5);
      }));
      const result = {
        quality, track, backend: backendLine.replace(/^.*renderer \((\w+)\).*$/, '$1'),
        raceLoadMs,
        frameMsMedian: round(pct(frames, 0.5), 2),
        frameMsP95: round(pct(frames, 0.95), 2),
        frameMsP99: round(pct(frames, 0.99), 2),
        fpsMedian: round(1000 / pct(frames, 0.5)),
        fps1pctLow: round(1000 / pct(frames, 0.99)),
        worstPointMedianMs: round(worstPointMs, 2),
        drawCallsMedian: pct(draws, 0.5),
        drawCallsP95: pct(draws, 0.95),
        drawCallsMax: draws[draws.length - 1],
        trianglesMedian: pct(tris, 0.5),
        trianglesMax: tris[tris.length - 1],
        cpuSimMsMedian: round(pct(cpu, 0.5), 2),
        cpuSimMsP95: round(pct(cpu, 0.95), 2),
        physicsFinite: finite,
        errors: [...new Set(errors)].slice(0, 10),
      };
      results.push(result);
      console.log(JSON.stringify(result));
      await page.close();
    }
  }
} finally {
  await browser.close();
  await new Promise((done) => server.httpServer.close(done));
}

if (outFile) {
  mkdirSync(dirname(resolve(outFile)), { recursive: true });
  writeFileSync(resolve(outFile), JSON.stringify(results, null, 2));
}
process.exit(results.some((r) => r.errors.length || !r.physicsFinite) ? 1 : 0);
