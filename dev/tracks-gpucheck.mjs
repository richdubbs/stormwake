/**
 * Offscreen WebGPU check of the tracks scenery. Usage:
 *   CHROME_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome node dev/tracks-gpucheck.mjs --track solaris --s 300,1500,3300 [--quality high] [--webgl] [--out artifacts/gpu]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const flag = (n, d = null) => { const i = argv.indexOf(`--${n}`); return i >= 0 && i + 1 < argv.length && !/^--[a-z]/i.test(argv[i + 1]) ? argv[i + 1] : d; };
const tracks = (flag('track', 'solaris')).split(',');
const stations = (flag('s', '300')).split(',').map(Number);
const quality = flag('quality', 'high');
const out = flag('out', 'artifacts/gpu');
mkdirSync(out, { recursive: true });
const server = await createServer({ logLevel: 'error', server: { port: 0, hmr: false }, cacheDir: `node_modules/.vite-gpucheck-${process.pid}` });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const args = argv.includes('--webgl') ? [] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--in-process-gpu', '--no-sandbox'];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message.slice(0, 300)));
let code = 0;
try {
  await page.goto(`${base}/dev/tracks-gpucheck.html`, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true', null, { timeout: 300000 });
  console.log('backend', await page.evaluate('window.__check.backend'));
  for (const track of tracks) {
    for (const s of stations) {
      const t0 = Date.now();
      const r = await page.evaluate(`window.__check.render(${JSON.stringify({ track, s, quality })})`);
      const file = `${out}/${track}-${s}-${r.backend}.png`;
      writeFileSync(file, Buffer.from(r.png.split(',')[1], 'base64'));
      const uniq = [...new Set(r.errors)];
      console.log(`${track} s=${s}: draws ${r.draw} tris ${r.tris} errors ${uniq.length} ${Date.now() - t0} ms -> ${file}`);
      for (const e of uniq.slice(0, 6)) console.log('   E:', e.slice(0, 400));
      if (uniq.length) code = 1;
    }
  }
} catch (e) { console.error('HARNESS FAILURE', e.message); code = 2; }
console.log('pageErrors', [...new Set(pageErrors)].slice(0, 5));
await browser.close();
await server.close();
process.exit(code);
