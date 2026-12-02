#!/usr/bin/env node
/**
 * Screenshots of the DOM menus and HUD states of the UI harness (dev/ui.html) in an emulated phone: touch events, a
 * mobile viewport and the real pointer type. Starts its own Vite server and Chrome, then closes both.
 *
 *   node dev/phone-shots.mjs --size 844x390 --screens title,track,boat --out artifacts/phone
 *   node dev/phone-shots.mjs --size 390x844 --screens title,settings --query "&touch=1"
 *
 * Flags: --size WxH (default 844x390)  --screens a,b,c (UI harness names, see dev/ui.ts)  --out <dir>
 *        --query "&x=1" extra query string  --dpr 2  --wait <ms>  --desktop (no touch emulation, for comparison)
 * Prints, for each screen, the page overflow (scroll size against client size) and the number of console errors.
 * A headless software renderer says nothing about real GPU frame rate or the real feel on a phone.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const [w, h] = flag('size', '844x390').split('x').map(Number);
const screens = flag('screens', 'title').split(',');
const out = resolve(flag('out', 'artifacts/phone'));
const query = flag('query', '');
const dpr = Number(flag('dpr', '2'));
const touch = !argv.includes('--desktop');
mkdirSync(out, { recursive: true });

const server = await createServer({
  root: process.cwd(), logLevel: 'error', cacheDir: `node_modules/.vite-phone-${process.pid}`, server: { port: 0, hmr: false },
});
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const launch = { headless: true, args: ['--no-sandbox'] };
if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
const browser = await chromium.launch(launch);
let code = 0;
try {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: touch, hasTouch: touch,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  for (const s of screens) {
    await page.goto(`${base}/dev/ui.html?screen=${s}&still=1${query}`, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true');
    await page.waitForTimeout(Number(flag('wait', '900')));
    const file = `${out}/${s}-${w}x${h}.png`;
    await page.screenshot({ path: file });
    const ov = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
      scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight,
    }));
    console.log(s, JSON.stringify(ov), file);
  }
  console.log('console errors', errors.length, errors.slice(0, 3));
  if (errors.length) code = 1;
} finally {
  await browser.close();
  await server.close();
}
process.exit(code);
