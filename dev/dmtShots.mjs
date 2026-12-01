#!/usr/bin/env node
/**
 * Headless screenshots and timings of dev/dmt.html. Starts its own Vite server bound to 127.0.0.1 on a free port,
 * drives real Chrome with WebGPU (WebGL2 with ?webgl=1), and exits non-zero on any shader or page error.
 *
 *   node dev/dmtShots.mjs --out <folder> --shots <file.json> [--cache <vite cache folder>]
 *   node dev/dmtShots.mjs --out <folder> --shot "gallery:view=gallery:6" [--size 1920x1080]
 *   node dev/dmtShots.mjs --out <folder> --bench
 *   node dev/dmtShots.mjs --out <folder> --flash "name:query:seconds"   rendered no-strobing probe
 *
 * A shot is "name:query:seconds": the page loads ?query, runs that many seconds of music at 60 steps a second
 * and saves <name>.png.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const flags = (name) => argv.flatMap((v, i) => (v === `--${name}` ? [argv[i + 1]] : []));
const has = (name) => argv.includes(`--${name}`);

const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(flag('out', join(tmpdir(), 'dmt-shots')));
const cacheDir = resolve(flag('cache', join(tmpdir(), 'dmt-vite-cache')));
const [width, height] = flag('size', '1600x900').split('x').map(Number);
const timeout = Number(flag('timeout', '240000'));
mkdirSync(out, { recursive: true });

const shots = flag('shots')
  ? JSON.parse(readFileSync(resolve(flag('shots')), 'utf8'))
  : flags('shot').map((text) => {
    const [name, query, seconds] = text.split(':');
    return { name, query, seconds: Number(seconds ?? 6) };
  });

const watchdog = setTimeout(() => {
  console.error(`TIMEOUT after ${timeout} ms`);
  process.exit(2);
}, timeout);

const server = await createServer({
  root, configFile: false, logLevel: 'error', cacheDir,
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  optimizeDeps: { include: ['three/webgpu', 'three/tsl'] },
});
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}`;

const browser = await chromium.launch({
  headless: !has('headed'),
  channel: 'chrome',
  args: [
    '--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11',
    '--enable-webgpu-developer-features', '--enable-dawn-features=allow_unsafe_apis',
    '--disable-background-timer-throttling', '--force-high-performance-gpu',
  ],
});

let failed = false;
async function open(query, size) {
  const page = await browser.newPage({ viewport: size });
  const problems = [];
  page.on('console', (m) => {
    const text = m.text();
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${text.slice(0, 2500)}`);
    else if (text.startsWith('[dmt]')) console.log(text);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.stack || e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) problems.push(`http ${r.status()} ${r.url()}`); });
  await page.route('**/favicon.ico', (r) => r.fulfill({ status: 204, body: '' }));
  await page.goto(`${base}/dev/dmt.html?${query}`, { waitUntil: 'load', timeout: 200000 });
  await page.waitForFunction('window.__ready === true || window.__failed !== undefined', null, { timeout: 150000, polling: 200 })
    .catch((e) => problems.push(`wait: ${e.message}`));
  const failure = await page.evaluate('window.__failed');
  if (failure) problems.push(`failed: ${failure}`);
  return { page, problems };
}

function report(name, problems) {
  const unique = [...new Set(problems)];
  console.log(`${name}: ${unique.length} problems`);
  for (const p of unique.slice(0, 8)) console.log(`   ${p}`);
  if (unique.length) failed = true;
}

try {
  for (const shot of shots) {
    const started = Date.now();
    const size = shot.size ? { width: shot.size[0], height: shot.size[1] } : { width, height };
    const { page, problems } = await open(shot.query, size);
    if (!problems.some((p) => p.startsWith('failed') || p.startsWith('wait'))) {
      const info = await page.evaluate((seconds) => window.__dmt.advance(seconds), shot.seconds ?? 6);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.screenshot({ path: join(out, `${shot.name}.png`) });
      console.log(`${shot.name}.png ${JSON.stringify(info)} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    }
    report(shot.name, problems);
    await page.close();
  }
  for (const text of flags('flash')) {
    const [name, query, seconds] = text.split(':');
    const { page, problems } = await open(query, { width: 1920, height: 1080 });
    const result = await page.evaluate((s) => window.__dmt.flash(s), Number(seconds ?? 8));
    console.log(`flash ${name} ${JSON.stringify(result)}`);
    writeFileSync(join(out, `flash-${name}.json`), JSON.stringify(result, null, 1));
    report(`flash ${name}`, problems);
    await page.close();
  }
  if (has('bench')) {
    const query = flag('bench-query', 'view=bench');
    const { page, problems } = await open(query, { width: 1280, height: 720 });
    const result = await page.evaluate(() => window.__dmt.bench());
    console.log(JSON.stringify(result, null, 1));
    writeFileSync(join(out, flag('bench-name', 'bench.json')), JSON.stringify(result, null, 1));
    report('bench', problems);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
  clearTimeout(watchdog);
}
process.exit(failed ? 1 : 0);
