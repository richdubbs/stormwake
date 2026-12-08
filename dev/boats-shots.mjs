#!/usr/bin/env node
/**
 * Batch screenshots of the boat studio. Starts Vite ONCE, launches Chrome ONCE, opens the studio page ONCE and then
 * loops over every combination through window.__studio.set() (or window.__sheet.set() with --sheet), so many shots are cheap.
 *
 *   node dev/boats-shots.mjs --boat valkyrie,ironclad --morph 0,1 --views side,three4,front,rear,top --out artifacts/boats
 *   node dev/boats-shots.mjs --boat all --morph 0,1 --views three4
 *   node dev/boats-shots.mjs --sheet --morph 0,1 --views three4,top
 *
 * Flags (lists are comma separated):
 *   --boat <ids|all>     default all                     --morph <list>       default 0,1  (0..1.12)
 *   --views <list>       default three4  (front side rear top three4; --view is an alias)
 *   --livery <list>      default 0  (3 = iridescent gold champion)
 *   --detail hero|rival  default hero                    --od 0|1             default automatic (morph > 0.5)
 *   --size 1280x720      viewport                        --out <dir>          default artifacts/boats
 *   --sheet              use dev/boats-sheet.html: ONE image per morph/view (every craft on a grid)
 *   --webgpu             use the real WebGPU backend (needs a GPU; the default is the WebGL2 fallback, because WebGPU
 *                        canvases cannot be captured inside the cloud container)
 *   --time <s|live>      fixed simulation time for reproducible shots (default 2.0; "live" = running clock)
 *   --fuel --wet --throttle --speed --spin --zoom --exposure --res --cols --spacing <n>   forwarded to the studio
 *   --bloom 0|1          default 1        --no-overlay   hide the corner text / sheet header
 *   --aa 0|1             MSAA (default 1; 0 is about 1.5x faster under software rendering)    --refl <0.2..1>  mirror resolution (default 0.6)
 *   --timeout <ms>       whole run (default 180 s + 15 s per shot, 40 s per sheet)   --shot-timeout <ms>  per shot (default 90000)
 *   --headed             show the browser                --help
 * File names: <boat>_m<morph>_L<livery>_<view>.png   |   sheet_m<morph>_<view>.png  (plus _L<n> when livery != 0)
 * Exit code: 0 clean, 1 page console errors / failed shots, 2 harness failure or timeout.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log('See the header of dev/boats-shots.mjs for the flags.\n' +
    'Example: node dev/boats-shots.mjs --boat valkyrie,trident --morph 0,1 --views side,three4 --out artifacts/studio-test');
  process.exit(0);
}
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);
const list = (name, fallback, alias) => {
  const v = flag(name) ?? (alias ? flag(alias) : null) ?? fallback;
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
};
const numFlag = (name) => {
  const v = flag(name);
  if (v === null) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) { console.error(`bad --${name} value: ${v}`); process.exit(2); }
  return n;
};

const BOAT_IDS = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'manta'];
const VIEWS = ['front', 'side', 'rear', 'top', 'three4'];
const sheet = has('sheet');
const boatArg = list('boat', 'all');
const boats = boatArg.includes('all') ? BOAT_IDS : boatArg;
const morphs = list('morph', '0,1').map(Number);
const views = list('views', 'three4', 'view');
const liveries = list('livery', '0').map(Number);
const detail = flag('detail', 'hero');
const [width, height] = flag('size', '1280x720').split('x').map(Number);
const outDir = resolve(flag('out', 'artifacts/boats'));
const shotTimeout = Number(flag('shot-timeout', '90000'));
const webgpu = has('webgpu');

for (const b of boats) if (!BOAT_IDS.includes(b)) { console.error(`unknown boat "${b}" (valid: ${BOAT_IDS.join(', ')})`); process.exit(2); }
for (const v of views) if (!VIEWS.includes(v)) { console.error(`unknown view "${v}" (valid: ${VIEWS.join(', ')})`); process.exit(2); }
if (morphs.some((m) => !Number.isFinite(m) || m < 0 || m > 1.12)) { console.error('--morph values must be numbers in 0..1.12'); process.exit(2); }
if (liveries.some((l) => !Number.isInteger(l) || l < 0 || l > 3)) { console.error('--livery values must be 0..3'); process.exit(2); }
if (!(width > 0 && height > 0)) { console.error('--size must look like 1280x720'); process.exit(2); }

if (!process.env.CHROME_PATH) {
  const guess = '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
  if (existsSync(guess)) process.env.CHROME_PATH = guess;
}

const fmt = (n) => String(Number(n));
const timeFlag = flag('time', '2');
const fixedTime = timeFlag === 'live' ? null : Number(timeFlag);

/** Parameters forwarded to every set() call (everything that is not boat / morph / livery / view). */
const common = { turntable: false, anim: false, time: fixedTime, detail };
const odFlag = flag('od');
common.od = odFlag === null ? null : (Number(odFlag) ? 1 : 0);
for (const k of ['fuel', 'wet', 'throttle', 'speed', 'spin', 'zoom', 'exposure', 'res', 'cols', 'spacing']) {
  const v = numFlag(k);
  if (v !== undefined) common[k] = v;
}
const bloomFlag = flag('bloom');
common.bloom = bloomFlag === null ? !has('no-bloom') : Boolean(Number(bloomFlag));
common.overlay = !has('no-overlay');

// ───────────────────────────── job list ─────────────────────────────
const jobs = [];
if (sheet) {
  for (const livery of liveries) for (const morph of morphs) for (const view of views) {
    const suffix = livery !== 0 || liveries.length > 1 ? `_L${livery}` : '';
    jobs.push({ file: `sheet_m${fmt(morph)}${suffix}_${view}.png`, params: { morph, livery, view } });
  }
} else {
  for (const boat of boats) for (const livery of liveries) for (const morph of morphs) for (const view of views) {
    jobs.push({ file: `${boat}_m${fmt(morph)}_L${livery}_${view}.png`, params: { boat, morph, livery, view } });
  }
}
if (!jobs.length) { console.error('nothing to do'); process.exit(2); }
// software rendering is slow (0.3 - 1 s per frame at 720p): scale the default budget with the number of shots
const timeout = Number(flag('timeout', String(180000 + jobs.length * (sheet ? 40000 : 15000))));

// ───────────────────────────── run ─────────────────────────────
const t0 = Date.now();
const watchdog = setTimeout(() => {
  console.error(`SHOTS TIMEOUT after ${timeout} ms (${results.length}/${jobs.length} shots done)`);
  Promise.race([browser?.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(2));
}, timeout);

const errors = [];
const warnings = new Map();
const NOISE = [/GPU stall due to ReadPixels/i, /GL Driver Message/i];
const results = [];
let server;
let browser;
let code = 0;

/** Decodes the PNG in the page and measures luminance mean / spread of the scene area (HUD corner excluded) to catch black or flat frames. */
const measureFrame = (page, png) => page.evaluate(async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const w = 96;
  const h = 54;
  const g = new OffscreenCanvas(w, h).getContext('2d');
  g.drawImage(bmp, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let n = 0; let s = 0; let s2 = 0;
  for (let y = Math.floor(h * 0.2); y < h; y++) {
    for (let x = Math.floor(w * 0.25); x < w; x++) {
      const i = (y * w + x) * 4;
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      s += l; s2 += l * l; n++;
    }
  }
  const mean = s / n;
  return { mean, std: Math.sqrt(Math.max(0, s2 / n - mean * mean)) };
}, png.toString('base64'));

const withTimeout = (p, ms, what) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms)),
]);

try {
  mkdirSync(outDir, { recursive: true });
  server = await createServer({ cacheDir: `node_modules/.vite-shots-${process.pid}`, logLevel: 'error', server: { port: 0, strictPort: false, hmr: false } });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');

  const args = webgpu
    ? ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist',
       ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--enable-features=Vulkan'])]
    : ['--enable-unsafe-swiftshader'];
  const launch = {
    headless: !has('headed'),
    args: [...args, '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  else launch.channel = 'chrome';
  browser = await chromium.launch(launch).catch(async () => {
    delete launch.channel; // fall back to a Playwright-managed Chromium (cloud machines)
    return chromium.launch(launch);
  });

  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(shotTimeout);
  await page.route('**/favicon.ico', (r) => r.fulfill({ status: 204, body: '' }));
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') { errors.push(t); console.log(`  [page error] ${t.slice(0, 600)}`); }
    else if (m.type() === 'warning') {
      if (!NOISE.some((re) => re.test(t))) warnings.set(t, (warnings.get(t) ?? 0) + 1);
    } else if (t.startsWith('[studio]') || t.startsWith('[sheet]')) console.log(t);
  });
  page.on('pageerror', (e) => { const t = `pageerror: ${e.stack || e.message}`; errors.push(t); console.log(`  [page error] ${t.slice(0, 600)}`); });
  page.on('requestfailed', (r) => { const t = `requestfailed: ${r.url()}`; errors.push(t); console.log(`  [page error] ${t}`); });

  const first = jobs[0].params;
  const q = new URLSearchParams({ backend: webgpu ? 'auto' : 'webgl', turntable: '0', overlay: common.overlay ? '1' : '0',
    bloom: common.bloom ? '1' : '0', view: first.view, morph: String(first.morph), livery: String(first.livery), detail });
  if (!sheet) q.set('boat', first.boat);
  if (flag('model') !== null) q.set('model', flag('model'));   // OBJ under the project, e.g. artifacts/x/boat.obj (no leading slash: Git Bash rewrites it)
  if (flag('rig') !== null) q.set('rig', flag('rig'));   // with --model: the model's own rig JSON
  if (flag('aa') !== null) q.set('aa', flag('aa'));
  if (flag('refl') !== null) q.set('refl', flag('refl'));
  if (fixedTime !== null) q.set('t', String(fixedTime));
  const pageName = sheet ? 'boats-sheet.html' : 'boats.html';
  const api = sheet ? '__sheet' : '__studio';
  const url = `${base}/dev/${pageName}?${q}`;
  console.log(`[shots] ${jobs.length} shot(s) -> ${relative(process.cwd(), outDir) || '.'}  page=${pageName}  backend=${webgpu ? 'webgpu(auto)' : 'webgl2 (forced)'}  size=${width}x${height}`);
  await page.goto(url, { waitUntil: 'load' });
  await withTimeout(page.waitForFunction('window.__ready === true', null, { timeout: shotTimeout, polling: 100 }), shotTimeout + 5000, 'first frame');
  console.log(`[shots] page ready after ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  let n = 0;
  for (const job of jobs) {
    n++;
    const errBefore = errors.length;
    const label = `${n}/${jobs.length}`;
    const tShot = Date.now();
    try {
      const p = { ...common, ...job.params };
      await withTimeout(page.evaluate(([name, params]) => window[name].set(params), [api, p]), shotTimeout, 'set()');
      // one more frame so the compositor has presented the state we just rendered
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      const path = resolve(outDir, job.file);
      const png = await withTimeout(page.screenshot({ path, type: 'png' }), shotTimeout, 'screenshot');
      const lum = await measureFrame(page, png);
      const blank = lum.std < 2 || lum.mean < 5;
      const stats = await page.evaluate((name) => window[name].stats(), api);
      const b = sheet ? stats.boats : stats.boat;
      const line = `[${label}] saved ${relative(process.cwd(), path)}  ${stats.backend}${stats.bloomActive ? '+bloom' : ''}  ` +
        `draw=${stats.drawCalls} tris=${Math.round(stats.triangles)}  craft: meshes=${b.meshes} draws=${b.drawCalls} tris=${Math.round(b.triangles)} mats=${b.materials}  lum=${lum.mean.toFixed(0)}/${lum.std.toFixed(0)}  (${((Date.now() - tShot) / 1000).toFixed(1)} s)`;
      console.log(line);
      if (blank) { console.error(`[${label}] BLANK FRAME (black or flat image): ${job.file}`); code = Math.max(code, 1); }
      results.push({ file: job.file, params: job.params, blank, lum, drawCalls: stats.drawCalls, triangles: stats.triangles, backend: stats.backend, bloom: stats.bloomActive, craft: b, perBoat: stats.perBoat ?? undefined, newErrors: errors.length - errBefore });
      if (errors.length > errBefore) code = Math.max(code, 1);
    } catch (e) {
      console.error(`[${label}] FAILED ${job.file}: ${e.message}`);
      results.push({ file: job.file, params: job.params, failed: String(e.message) });
      code = Math.max(code, 1);
      if (/timed out/.test(e.message)) { code = 2; break; } // the page is most likely wedged
    }
  }

  writeFileSync(resolve(outDir, sheet ? 'stats_sheet.json' : 'stats_boats.json'), JSON.stringify({ when: new Date().toISOString(), backend: webgpu ? 'webgpu' : 'webgl2', size: [width, height], results }, null, 1));
} catch (e) {
  console.error('SHOTS HARNESS FAILURE:', e.message);
  code = 2;
} finally {
  const uniq = [...new Set(errors)];
  console.log(`ERRORS ${errors.length}`);
  for (const e of uniq.slice(0, 25)) console.log('  E:', e.slice(0, 1500));
  console.log(`WARNINGS ${[...warnings.values()].reduce((a, b) => a + b, 0)}`);
  for (const [w, c] of [...warnings.entries()].slice(0, 12)) console.log(`  W: ${w.slice(0, 400)}${c > 1 ? `  (x${c})` : ''}`);
  const ok = results.filter((r) => !r.failed && !r.blank).length;
  console.log(`[shots] ${ok}/${jobs.length} shots saved in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${outDir}`);
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
  clearTimeout(watchdog);
  process.exit(code || (errors.length ? 1 : 0) || (ok < jobs.length ? 1 : 0));
}
