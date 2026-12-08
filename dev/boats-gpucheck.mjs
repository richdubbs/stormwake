#!/usr/bin/env node
/**
 * Render craft through the REAL WebGPU backend (offscreen, render target + readback) and save PNGs; prints shader errors.
 *   node dev/boats-gpucheck.mjs --boat valkyrie,trident|all --morph 0,1 --views three4,side --detail hero --size 960x540 --out artifacts/gpu
 *   add --webgl to use the WebGL2 backend instead.
 *   close-ups: --spin <deg> (orbit the camera round the boat; 180 = from astern, 110..125 + three4 = rear three-quarter)
 *              --zoom <k> (distance multiplier, <1 = closer)  --look x,y,z (look-at point in boat space, default 0,0.4,0)
 *              --fov <deg>  --od 0|1 (force overdrive flag; default morph > 0.5)  --time <s>  --tag <suffix for file names>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(`--${n}`); return i >= 0 && i + 1 < argv.length && !/^--[a-z]/i.test(argv[i + 1]) ? argv[i + 1] : d; };
const ids = (flag('boat', 'valkyrie')).split(',');
const all = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'manta'];
const boats = ids.includes('all') ? all : ids;
const morphs = flag('morph', '0,1').split(',').map(Number);
const views = flag('views', 'three4').split(',');
const detail = flag('detail', 'hero');
const livery = Number(flag('livery', '0'));
const [w, h] = flag('size', '960x540').split('x').map(Number);
const out = resolve(flag('out', 'artifacts/gpu'));
const useWebGL = argv.includes('--webgl');
const spin = Number(flag('spin', '0'));
const zoom = Number(flag('zoom', '1'));
const fov = Number(flag('fov', '32'));
const look = flag('look') ? flag('look').split(',').map(Number) : undefined;
const odFlag = flag('od');
const timeFlag = flag('time');
const tag = flag('tag', '');
mkdirSync(out, { recursive: true });
if (!process.env.CHROME_PATH && process.platform === 'linux') process.env.CHROME_PATH = '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';

const watchdog = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, Number(flag('timeout', '900000')));
const server = await createServer({ logLevel: 'error', cacheDir: 'node_modules/.vite-gpucheck', server: { port: 0, hmr: false } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const args = useWebGL ? [] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--in-process-gpu', '--no-sandbox'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args });
let code = 0;
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  const logs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text().slice(0, 500)}`); });
  page.on('pageerror', (e) => { if (!/Instance dropped in popErrorScope/.test(e.message)) logs.push('[pageerror] ' + e.message.slice(0, 500)); });
  await page.goto(base + '/dev/boats-gpucheck.html');
  await page.waitForFunction('window.__ready === true', null, { timeout: 120000 });
  console.log('backend =', await page.evaluate(() => window.__check.backend));
  for (const boat of boats) for (const morph of morphs) for (const view of views) {
    const t0 = Date.now();
    const r = await page.evaluate((req) => window.__check.render(req), { boat, morph, view, detail, livery, od: odFlag === null ? morph > 0.5 : odFlag === '1', w, h, spin, zoom, fov, look, time: timeFlag === null ? undefined : Number(timeFlag) });
    const name = `${boat}_m${morph}_L${livery}_${view}${spin ? '_s' + spin : ''}${tag}${useWebGL ? '_gl' : ''}.png`;
    writeFileSync(resolve(out, name), Buffer.from(r.png.split(',')[1], 'base64'));
    console.log(`saved ${name}  draw=${r.draw}  ${((Date.now() - t0) / 1000).toFixed(1)}s` + (r.errors.length ? `  ERRORS ${r.errors.length}` : ''));
    for (const e of r.errors.slice(0, 3)) console.log('   E:', e);
  }
  const uniq = [...new Set(logs)];
  console.log('console issues:', uniq.length);
  for (const l of uniq.slice(0, 20)) console.log('  ', l);
  if (uniq.some((l) => /error/i.test(l))) code = 1;
} catch (e) { console.error('FAILED', e.message); code = 2; }
await browser.close();
await server.close();
clearTimeout(watchdog);
process.exit(code);
