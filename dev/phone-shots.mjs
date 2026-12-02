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
 *        --page ui|ui-net  which harness (ui-net: the online screens)
 *        --audit  also list tap targets under 44 CSS px, and, on the hud-* screens, HUD parts that overlap a touch widget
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
const audit = argv.includes('--audit');
/** dev/ui.html (default) or dev/ui-net.html (--page ui-net: join, lobby-guest, netmenu, overlay, results-guest ...) */
const page_ = flag('page', 'ui');

/** Runs in the page: small tap targets and HUD / touch-widget overlaps, in CSS px. */
const AUDIT = () => {
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return null;
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || n.hasAttribute('hidden') || Number(cs.opacity) < 0.05) return null;
    }
    if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return null;
    return r;
  };
  const name = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
  const interactive = 'button, [role="button"], [role="tab"], [role="option"], [role="switch"], [role="radio"], [role="slider"], input, .sw-btn, .sw-row, .sw-set__tab, .sw-seg__opt';
  const small = [];
  for (const e of document.querySelectorAll(interactive)) {
    if (getComputedStyle(e).pointerEvents === 'none') continue;
    if (e.getAttribute('role') === 'switch' && e.closest('.sw-row')) continue; // a click anywhere on the row flips it
    const r = visible(e);
    if (!r) continue;
    if (Math.min(r.width, r.height) < 43.5) small.push(`${name(e)} ${r.width.toFixed(0)}x${r.height.toFixed(0)} @${r.left.toFixed(0)},${r.top.toFixed(0)}`);
  }
  const hudSel = '.hA-pos, .hA-cc, .hb-mp, .hb-mm, .hb-sg, .hA-cf, .hA-ss__stack, .hb-sg__chips, .tr-mph, .tr-hud__audio, .tr-zone.is-on';
  const tcSel = '.tc-pill, .tc-face, .tc-turn';
  // a full-width container (the clock, the callout feed) counts as the union of what it shows
  const content = (e) => {
    const r = visible(e);
    if (!r || r.width < innerWidth * 0.5) return r;
    let u = null;
    for (const c of e.children) {
      const cr = visible(c);
      if (cr) u = u ? { left: Math.min(u.left, cr.left), top: Math.min(u.top, cr.top), right: Math.max(u.right, cr.right), bottom: Math.max(u.bottom, cr.bottom) } : cr;
    }
    return u;
  };
  const hud = [...document.querySelectorAll(hudSel)].map((e) => [name(e), content(e)]).filter(([, r]) => r);
  const tc = [...document.querySelectorAll(tcSel)].map((e) => [name(e), visible(e)]).filter(([, r]) => r);
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const overlaps = [];
  for (const [hn, hr] of hud) for (const [tn, tr] of tc) if (hit(hr, tr)) overlaps.push(`${hn} x ${tn}`);
  // the Synesthesia MPH face (.tr-mph) is drawn over the standard dial on purpose, on every screen size
  const same = (a, b) => (a.startsWith('div.hb-sg') && b.startsWith('div.tr-mph')) || (b.startsWith('div.hb-sg') && a.startsWith('div.tr-mph'));
  for (let i = 0; i < hud.length; i++) for (let j = i + 1; j < hud.length; j++) if (!same(hud[i][0], hud[j][0]) && hit(hud[i][1], hud[j][1])) overlaps.push(`${hud[i][0]} x ${hud[j][0]}`);
  const rects = {};
  for (const [n, r] of [...hud, ...tc]) rects[n] = [r.left, r.top, r.right, r.bottom].map(Math.round).join(',');
  return { small, overlaps, rects };
};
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
    await page.goto(`${base}/dev/${page_}.html?screen=${s}&still=1${query}`, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true');
    await page.waitForTimeout(Number(flag('wait', '900')));
    const file = `${out}/${s}-${w}x${h}.png`;
    await page.screenshot({ path: file });
    const ov = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
      scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight,
    }));
    console.log(s, JSON.stringify(ov), file);
    if (audit) {
      const a = await page.evaluate(AUDIT);
      console.log(`  tap targets under 44 px: ${a.small.length}`);
      for (const t of a.small.slice(0, 40)) console.log(`    ${t}`);
      if (s.startsWith('hud-') || s.startsWith('trip-')) {
        console.log(`  HUD overlaps: ${a.overlaps.length ? a.overlaps.join('; ') : 'none'}`);
        console.log(`  rects (l,t,r,b): ${JSON.stringify(a.rects)}`);
      }
    }
  }
  console.log('console errors', errors.length, errors.slice(0, 3));
  if (errors.length) code = 1;
} finally {
  await browser.close();
  await server.close();
}
process.exit(code);
