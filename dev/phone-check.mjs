#!/usr/bin/env node
/**
 * Phone check: opens the real game with `?touch=1&debug`, walks the menus by tap only, starts a race, presses the
 * on-screen controls with real touch events (several fingers at once) and logs the BoatInput the simulation receives.
 * It also reports the frame rate it saw. The frame rate is only REPORTED here: no pass or fail, no threshold.
 *
 * Three ways to run it:
 *
 *   1. A desktop Chrome with a GPU, emulating a phone (touch events, a phone viewport):
 *        node dev/phone-check.mjs --headed
 *   2. A real phone, over USB (Android Chrome, USB debugging on; the phone must reach the dev server, so use adb reverse):
 *        adb forward tcp:9222 localabstract:chrome_devtools_remote
 *        adb reverse tcp:5173 tcp:5173         (the script starts its own server on a fixed port with --port 5173)
 *        node dev/phone-check.mjs --cdp http://127.0.0.1:9222 --port 5173 --passive
 *      `--passive` taps the menus but leaves the driving to you: it only logs what the game receives while you play.
 *      On iPhone there is no DevTools protocol for Safari: open the page by hand (docs/phone.md) and use the on-screen
 *      numbers of ?debug instead.
 *   3. Headless, no GPU (what the CI-less cloud machine can do; software WebGL2, so the frame rate means nothing):
 *        node dev/phone-check.mjs --headless --webgl
 *
 * Flags: --url <base>    use a server that is already running (default: start Vite here; --dist serves ./dist instead)
 *        --dist          serve the built page (npm run build first) instead of the dev server
 *        --port <n>      port of the server this script starts (default: any free one)
 *        --size WxH      emulated viewport, default 844x390 (ignored with --cdp)   --portrait: 390x844
 *        --headed | --headless   default headed        --webgl  add &webgl=1 (the WebGL2 fallback)
 *        --cdp <url>     attach to a running Chrome (a phone) instead of launching one
 *        --passive       do not press the controls, only log the input while a person plays (--seconds, default 30)
 *        --out <dir>     screenshots and report.json (default artifacts/phone-check)
 *        --timeout <ms>  whole run, default 600000
 * Exit code: 0 when every automatic check passed (always 0 with --passive), 1 when a check failed, 2 on a harness error.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer, preview } from 'vite';
import { chromium } from 'playwright-core';

const argv = process.argv.slice(2);
const has = (n) => argv.includes(`--${n}`);
const flag = (n, d = null) => { const i = argv.indexOf(`--${n}`); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : d; };
const portrait = has('portrait');
const [W, H] = (flag('size', portrait ? '390x844' : '844x390')).split('x').map(Number);
const out = resolve(flag('out', 'artifacts/phone-check'));
const passive = has('passive');
const seconds = Number(flag('seconds', '30'));
const timeout = Number(flag('timeout', '600000'));
const cdpUrl = flag('cdp');
const headless = has('headless') && !has('headed');
mkdirSync(out, { recursive: true });

const watchdog = setTimeout(() => { console.error(`PHONE CHECK TIMEOUT after ${timeout} ms`); process.exit(2); }, timeout);
const T0 = Date.now();
const log = (...a) => console.log(`[phone-check +${((Date.now() - T0) / 1000).toFixed(0)}s]`, ...a);
const report = { checks: [], fps: null, input: [], notes: [] };
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

let server;
let browser;
let code = 0;
try {
  // ── the page ───────────────────────────────────────────────────────────────────
  let base = flag('url');
  if (!base) {
    const port = Number(flag('port', '0'));
    if (has('dist')) {
      server = await preview({ preview: { port, host: true, strictPort: port !== 0 } });
      base = (server.resolvedUrls.local[0] ?? server.resolvedUrls.network[0]).replace(/\/$/, '');
    } else {
      server = await createServer({
        logLevel: 'error', cacheDir: `node_modules/.vite-phone-check-${process.pid}`,
        server: { port, host: true, strictPort: port !== 0, hmr: false },
      });
      await server.listen();
      base = (server.resolvedUrls.local[0] ?? server.resolvedUrls.network[0]).replace(/\/$/, '');
    }
  }
  base = base.replace(/\/$/, '');
  const query = `touch=1&debug=1${has('webgl') ? '&webgl=1' : ''}`;
  const url = `${base}/?${query}`;
  log('page', url);

  // ── the browser ────────────────────────────────────────────────────────────────
  let ctx;
  let page;
  if (cdpUrl) {
    browser = await chromium.connectOverCDP(cdpUrl);
    ctx = browser.contexts()[0] ?? await browser.newContext();
    page = await ctx.newPage();
    report.notes.push('attached to a running Chrome over CDP (real device)');
  } else {
    const gpu = headless && has('webgl') ? [] : ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist'];
    const launch = { headless, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', ...gpu] };
    if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
    browser = await chromium.launch(launch);
    ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page = await ctx.newPage();
  }
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('window.__sw !== undefined', null, { timeout: 240000 });
  // A software renderer can take minutes per frame: a screenshot waits for one, so give it time and never let a
  // missing picture end the run.
  const shot = (n) => page.screenshot({ path: `${out}/${n}.png`, timeout: 300000 }).catch((e) => { log('screenshot skipped', n, String(e.message).split('\n')[0]); });
  const state = () => page.evaluate('window.__sw.state()');
  const screen = () => page.evaluate('window.__sw.app.ui.screen');
  await page.waitForTimeout(1500);

  // ── frame rate: counted in the page, reported only ─────────────────────────────
  await page.evaluate(() => {
    const f = { frames: 0, t0: performance.now(), last: performance.now(), worst: 0, series: [] };
    window.__fps = f;
    const loop = (now) => {
      f.frames++;
      f.worst = Math.max(f.worst, now - f.last);
      f.last = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });

  // ── in-page helpers ────────────────────────────────────────────────────────────
  const visibleRect = (sel) => page.evaluate((s) => {
    for (const e of document.querySelectorAll(s)) {
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      let ok = true;
      for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden' || n.hasAttribute('hidden') || Number(cs.opacity) < 0.05) { ok = false; break; }
      }
      if (ok) return { x: r.left, y: r.top, w: r.width, h: r.height };
    }
    return null;
  }, sel);
  const centre = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const pageMetrics = () => page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
    scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight,
    scrollY: window.scrollY, scrollX: window.scrollX, zoom: window.visualViewport ? window.visualViewport.scale : 1,
    touch: document.querySelector('.sw-root')?.getAttribute('data-input'), layout: document.querySelector('.sw-root')?.getAttribute('data-layout'),
  }));
  const primaryButton = () => page.evaluate(() => {
    const vis = (e) => {
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden' || n.hasAttribute('hidden') || Number(cs.opacity) < 0.05) return null;
      }
      return r;
    };
    const all = [...document.querySelectorAll('#ui .sw-btn')].filter((e) => !e.hasAttribute('data-locked') && !e.classList.contains('sw-gear') && e.getAttribute('aria-label') !== 'Back');
    const roles = [...document.querySelectorAll('#ui [role="button"]')];
    const e = all.filter((b) => b.classList.contains('sw-btn--primary')).find(vis) ?? all.find(vis) ?? roles.find(vis);
    if (!e) return null;
    const r = vis(e);
    return { text: e.textContent.trim().replace(/\s+/g, ' '), x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });

  // ── multi-finger touch through the DevTools protocol (real touch events) ───────
  const cdp = await ctx.newCDPSession(page);
  const fingers = new Map();
  const send = (type) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: [...fingers].map(([id, p]) => ({ id, x: p.x, y: p.y })),
  });
  const down = async (id, x, y) => { fingers.set(id, { x, y }); await send('touchStart'); };
  const move = async (id, x, y) => { fingers.set(id, { x, y }); await send('touchMove'); };
  // touchEnd lists the points that END (the others stay down), unlike touchStart / touchMove which list every active point
  const up = async (id) => {
    const p = fingers.get(id);
    if (!p) return;
    fingers.delete(id);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ id, x: p.x, y: p.y }] });
  };
  const releaseAll = async () => { for (const id of [...fingers.keys()]) await up(id); };
  const tap = async (x, y) => { await down(99, x, y); await page.waitForTimeout(60); await up(99); };

  // ── menus by tap only ──────────────────────────────────────────────────────────
  log('menus, by tap only');
  await shot('01-title');
  const walked = [];
  for (let i = 0; i < 16; i++) {
    const st = await state();
    if (st === 'race') break;
    const btn = await primaryButton();
    walked.push(`${st}:${btn ? btn.text : '(none)'}`);
    if (!btn) { await page.waitForTimeout(1500); continue; }
    await shot(`02-menu-${String(i).padStart(2, '0')}-${st}`);
    await tap(btn.x, btn.y);
    await page.waitForTimeout(2500);
  }
  log('walked', walked.join(' > '));
  report.notes.push(`menu steps: ${walked.join(' > ')}`);
  const inRace = (await state()) === 'race';
  check('menus reach a race by tap only', inRace, walked.length + ' taps');
  if (!inRace) throw new Error('never reached the race');

  // ── wait for the green light ───────────────────────────────────────────────────
  for (let i = 0; i < 80; i++) {
    const snap = await page.evaluate('window.__sw.snapshot()');
    if (snap.phase === 'racing') break;
    await page.waitForTimeout(1500);
  }
  await page.waitForTimeout(800);
  await shot('03-race');

  const boat = () => page.evaluate(() => {
    const b = window.__sw.app.input.boat;
    return { throttle: b.throttle, brake: b.brake, steer: b.steer, pitch: b.pitch, boost: b.boost, jump: b.jump, reset: b.reset };
  });
  // Wait `ms`, and at least `frames` rendered frames (the steering smooths per frame, and a software renderer
  // here runs a frame every few seconds), then read the input the simulation holds.
  const settle = async (ms = 900, frames = 8, maxMs = 150000) => {
    await page.waitForTimeout(ms);
    const f0 = await page.evaluate(() => window.__fps.frames);
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs && (await page.evaluate(() => window.__fps.frames)) - f0 < frames) await page.waitForTimeout(250);
    return boat();
  };
  const r3 = (n) => Number(n.toFixed(3));

  if (passive) {
    // ── a person drives: only log ────────────────────────────────────────────────
    log(`passive: drive for ${seconds} s, the input the game receives is logged below`);
    let prev = '';
    const t0 = Date.now();
    while (Date.now() - t0 < seconds * 1000) {
      const b = await boat();
      const line = `throttle ${r3(b.throttle)} brake ${r3(b.brake)} steer ${r3(b.steer)} pitch ${r3(b.pitch)} boost ${b.boost ? 1 : 0} jump ${b.jump ? 1 : 0}`;
      if (line !== prev) { console.log(`  t=${((Date.now() - t0) / 1000).toFixed(1)}s  ${line}`); report.input.push({ t: (Date.now() - t0) / 1000, ...b }); prev = line; }
      await page.waitForTimeout(100);
    }
  } else {
    // ── controls appear ──────────────────────────────────────────────────────────
    log('controls');
    const pill = await visibleRect('.tc-pill');
    const boostR = await visibleRect('.tc-boost .tc-face');
    const jumpR = await visibleRect('.tc-jump .tc-face');
    const brakeR = await visibleRect('.tc-brake .tc-face');
    const pauseR = await visibleRect('.tc-pause .tc-face');
    check('steering bar, BOOST, JUMP, BRAKE and PAUSE are on screen', pill && boostR && jumpR && brakeR && pauseR);
    if (!(pill && boostR && jumpR && brakeR && pauseR)) throw new Error('controls missing');
    const m0 = await pageMetrics();
    check('the page is in touch mode', m0.touch === 'touch', `data-input=${m0.touch} layout=${m0.layout}`);
    check('no horizontal or vertical page overflow', m0.scrollW <= m0.clientW && m0.scrollH <= m0.clientH, `${m0.scrollW}x${m0.scrollH} in ${m0.clientW}x${m0.clientH}`);

    // ── touches change the input the sim receives ────────────────────────────────
    const idle = await settle(600);
    report.input.push({ step: 'idle', ...idle });
    check('auto throttle holds the gas with no finger down', idle.throttle > 0.9, `throttle ${r3(idle.throttle)}`);
    check('nothing else is pressed with no finger down', idle.brake < 0.05 && !idle.boost && !idle.jump && Math.abs(idle.steer) < 0.05);

    const cy = pill.y + pill.h / 2;
    await down(1, pill.x + pill.w * 0.95, cy);
    const right = await settle();
    report.input.push({ step: 'steer right end', ...right });
    check('a finger at the right end of the bar steers hard', Math.abs(right.steer) > 0.6, `steer ${r3(right.steer)}`);
    await move(1, pill.x + pill.w * 0.05, cy);
    const left = await settle();
    report.input.push({ step: 'steer left end', ...left });
    check('sliding to the left end flips the steering', Math.abs(left.steer) > 0.6 && Math.sign(left.steer) === -Math.sign(right.steer), `steer ${r3(left.steer)}`);
    await move(1, pill.x + pill.w * 0.5, cy);
    const mid = await settle(1500);
    check('the middle of the bar is the dead zone', Math.abs(mid.steer) < 0.15, `steer ${r3(mid.steer)}`);

    const c = centre(boostR);
    await down(2, c.x, c.y);
    const boosting = await settle(500);
    report.input.push({ step: 'steer + boost (two fingers)', ...boosting });
    check('a second finger on BOOST sets boost while the first keeps steering', boosting.boost === true, `boost ${boosting.boost}`);
    await up(2);
    const unboost = await settle(500);
    check('lifting BOOST clears it', unboost.boost === false);

    const cj = centre(jumpR);
    await down(3, cj.x, cj.y);
    const jumping = await settle(500);
    report.input.push({ step: 'jump held', ...jumping });
    check('holding JUMP sets jump', jumping.jump === true);
    await up(3);

    const cb = centre(brakeR);
    await down(4, cb.x, cb.y);
    const braking = await settle(500);
    report.input.push({ step: 'brake held', ...braking });
    check('holding BRAKE sets brake', braking.brake > 0.5, `brake ${r3(braking.brake)}`);
    await up(4);

    await releaseAll();
    const after = await settle(1500);
    report.input.push({ step: 'all released', ...after });
    check('lifting every finger centres the steering and clears the buttons', Math.abs(after.steer) < 0.1 && !after.boost && !after.jump && after.brake < 0.05, `steer ${r3(after.steer)}`);

    const m1 = await pageMetrics();
    check('no page scroll, no zoom after all that touching', m1.scrollY === 0 && m1.scrollX === 0 && m1.zoom === 1, `scroll ${m1.scrollX},${m1.scrollY} zoom ${m1.zoom}`);
    await shot('04-race-controls');

    // ── pause and back ───────────────────────────────────────────────────────────
    const cp = centre(pauseR);
    await tap(cp.x, cp.y);
    await page.waitForTimeout(1200);
    const sc = await screen();
    check('the PAUSE button opens the pause menu', sc === 'pause', `screen=${sc}`);
    await shot('05-pause');
    const resume = await primaryButton();
    if (resume) await tap(resume.x, resume.y);
    await page.waitForTimeout(1200);
    const sc2 = await screen();
    check('RESUME by tap returns to the race', sc2 === 'hud', `screen=${sc2}`);
  }

  // ── frame rate: reported only ──────────────────────────────────────────────────
  const f = await page.evaluate(() => ({ frames: window.__fps.frames, ms: performance.now() - window.__fps.t0, worst: window.__fps.worst }));
  report.fps = { average: Number((f.frames / (f.ms / 1000)).toFixed(1)), worstFrameMs: Math.round(f.worst), frames: f.frames, seconds: Number((f.ms / 1000).toFixed(1)) };
  log(`frame rate seen (REPORTED ONLY, no threshold): average ${report.fps.average} fps, worst frame ${report.fps.worstFrameMs} ms over ${report.fps.seconds} s`);
  if (cdpUrl === null && headless) log('headless software rendering: that number says nothing about a phone');

  const uniq = [...new Set(errors)];
  log(`console errors: ${uniq.length}`);
  for (const e of uniq.slice(0, 10)) console.log('  E:', e.slice(0, 300));
  report.errors = uniq;
  if (!passive && report.checks.some((c) => !c.ok)) code = 1;
} catch (e) {
  console.error('PHONE CHECK HARNESS FAILURE:', e.message);
  report.notes.push(`harness failure: ${e.message}`);
  code = 2;
} finally {
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
  const failed = report.checks.filter((c) => !c.ok).length;
  console.log(`[phone-check] ${report.checks.length - failed}/${report.checks.length} checks passed; report ${out}/report.json`);
  await browser?.close().catch(() => {});
  await server?.close().catch(() => {});
  clearTimeout(watchdog);
  process.exit(code);
}
