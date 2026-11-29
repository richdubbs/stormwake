#!/usr/bin/env node
/**
 * Browser smoke test. Starts its own Vite server on a free port, loads one page in
 * Chrome, collects console errors, optionally runs JS and takes a screenshot, then
 * exits. Safe to run from several agents at once. Always bounded by --timeout.
 *
 *   node scripts/smoke.mjs /index.html --out artifacts/title.png --wait 4000
 *   node scripts/smoke.mjs /dev/water.html --eval "window.__stats" --wait-for "window.__ready === true"
 *
 * Flags: --out <png>  --wait <ms>  --wait-for <js>  --eval <js>  --steps <file.mjs>
 *        --size 1920x1080  --timeout <ms, default 90000>  --headed  --no-webgpu
 * --steps: module whose default export is async ({ page, log }) => {...} (keys, clicks, shots).
 * Exit code: 0 clean, 1 page errors, 2 harness failure or timeout.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);
// Git Bash rewrites a leading "/" into a Windows path, so accept paths with or without it.
const rawPath = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'index.html';
const path = '/' + rawPath.replace(/^.*?(?=(?:dev\/|index\.html))/, '').replace(/^\/+/, '');
const timeout = Number(flag('timeout', '90000'));
const [width, height] = flag('size', '1280x720').split('x').map(Number);

const watchdog = setTimeout(() => {
  console.error(`SMOKE TIMEOUT after ${timeout}ms`);
  process.exit(2);
}, timeout);

const errors = [];
const warnings = [];
let server;
let browser;
let code = 0;
try {
  server = await createServer({ logLevel: 'error', server: { port: 0, strictPort: false, hmr: false } });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');

  const gpuArgs = has('no-webgpu')
    ? []
    : ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist',
       ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--enable-features=Vulkan'])];
  const launch = {
    headless: !has('headed'),
    args: [...gpuArgs, '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  else launch.channel = 'chrome';
  browser = await chromium.launch(launch).catch(async () => {
    delete launch.channel; // fall back to a Playwright-managed Chromium (cloud machines)
    return chromium.launch(launch);
  });

  const page = await browser.newPage({ viewport: { width, height } });
  page.setDefaultTimeout(timeout - 10000);
  await page.route('**/favicon.ico', (r) => r.fulfill({ status: 204, body: '' }));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') errors.push(t);
    else if (m.type() === 'warning') warnings.push(t);
    else if (/^\[(smoke|boot|world)\]/.test(t)) console.log(t);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.stack || e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`));

  await page.goto(base + path, { waitUntil: 'load' });
  const waitFor = flag('wait-for');
  if (waitFor) await page.waitForFunction(waitFor, null, { timeout: timeout - 15000, polling: 100 });
  await page.waitForTimeout(Number(flag('wait', '1000')));

  const steps = flag('steps');
  if (steps) {
    const mod = await import(pathToFileURL(resolve(steps)).href);
    await mod.default({ page, log: (...a) => console.log('[step]', ...a) });
  }
  const expr = flag('eval');
  if (expr) console.log('EVAL', JSON.stringify(await page.evaluate(expr), null, 1));
  const out = flag('out');
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    await page.screenshot({ path: resolve(out) });
    console.log('SCREENSHOT', resolve(out));
  }
} catch (e) {
  console.error('SMOKE HARNESS FAILURE:', e.message);
  code = 2;
} finally {
  const uniq = (a) => [...new Set(a)];
  console.log(`ERRORS ${errors.length}`);
  for (const e of uniq(errors).slice(0, 25)) console.log('  E:', e.slice(0, 1500));
  console.log(`WARNINGS ${warnings.length}`);
  for (const w of uniq(warnings).slice(0, 12)) console.log('  W:', w.slice(0, 400));
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
  clearTimeout(watchdog);
  process.exit(code || (errors.length ? 1 : 0));
}
