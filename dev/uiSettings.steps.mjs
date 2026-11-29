/**
 * Settings drawer scripted checks for scripts/smoke.mjs --steps.
 *
 *   node scripts/smoke.mjs 'dev/ui.html?screen=track&still=1' --no-webgpu --size 1280x720 \
 *     --wait-for "window.__ready === true" --wait 600 --steps dev/uiSettings.steps.mjs
 *
 * SETTINGS_STEPS=shots  only screenshots of the four pages (artifacts/settings-<page>-<WxH>.png)
 * SETTINGS_STEPS=keys   only the keyboard / pointer / sync assertions
 * (default)             both, shots first so they show factory values.
 * Optional: SETTINGS_BACKDROP=track-ironvale to shoot over the dark storm backdrop,
 *           SETTINGS_INPUT=pad to shoot with gamepad glyph hints (data-input="pad").
 * Exits non-zero (throws) when an assertion fails.
 */
const mode = process.env.SETTINGS_STEPS ?? 'all';
const backdrop = process.env.SETTINGS_BACKDROP ?? 'track';
const input = process.env.SETTINGS_INPUT ?? 'kb';
const PAGES = ['graphics', 'audio', 'gameplay', 'controls'];

const sleep = (page, ms) => page.waitForTimeout(ms);
/** Wait for n rendered frames (headless software rendering at 1080p can be slow; the input manager polls once per frame). */
const frames = (page, n) => page.evaluate((k) => new Promise((res) => { let i = 0; const f = () => (++i >= k ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
/** Wait until every finite CSS animation/transition has finished (slow software rendering can stretch them). */
const settled = (page) => page.evaluate(() => Promise.race([
  Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))),
  new Promise((r) => setTimeout(r, 2500)),
]));
/** Press a key and give the input manager's per-frame poll time to turn it into a nav edge. */
const press = async (page, key) => { await page.keyboard.press(key); await frames(page, 4); };
const isOpen = (page) => page.evaluate(() => document.querySelector('.sw-drawer')?.dataset.open === 'true');
const store = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__settings.settings)));
const activeTab = (page) => page.evaluate(() => document.querySelector('.sw-set__tab[aria-selected="true"]')?.dataset.tab);
const focusedText = (page) => page.evaluate(() => {
  const f = document.querySelector('.sw-drawer .is-focus');
  return f ? (f.querySelector('.sw-row__name, .sw-set__act')?.textContent ?? f.textContent).trim().toUpperCase().slice(0, 40) : null;
});

function check(log, cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log('ok  ', msg);
}

async function shots({ page, log }) {
  const vp = page.viewportSize();
  const tag = `${vp.width}x${vp.height}`;
  await page.evaluate((b) => window.__show(b), backdrop);
  await sleep(page, 500);
  await page.click('.sw-gear');
  await page.mouse.move(240, 420); // park the pointer on the dim area so no row shows a hover state
  await sleep(page, 900);
  check(log, await isOpen(page), 'gear click opens the drawer');
  for (let i = 0; i < PAGES.length; i++) {
    if (i > 0) { await page.evaluate(() => window.__nav('tabRight')); await sleep(page, 700); }
    // Controls page: focus a mid-list row so the feel strip and the scroll fades are exercised too.
    if (PAGES[i] === 'controls') {
      for (let k = 0; k < 5; k++) { await page.evaluate(() => window.__nav('down')); await sleep(page, 120); }
      await sleep(page, 600);
    }
    if (input === 'pad') await page.evaluate(() => { document.querySelector('.sw-root').dataset.input = 'pad'; });
    const file = `artifacts/settings-${PAGES[i]}-${tag}${backdrop === 'track' ? '' : '-dark'}${input === 'pad' ? '-pad' : ''}.png`;
    await page.screenshot({ path: file });
    log('shot', file);
    if (PAGES[i] === 'controls') {
      // run focus to the end of the list so the PHOTO MODE section is on screen
      for (let k = 0; k < 24; k++) { await page.evaluate(() => window.__nav('down')); await sleep(page, 40); }
      await sleep(page, 400);
      const photo = file.replace('-controls-', '-controls-photo-');
      await page.screenshot({ path: photo });
      log('shot', photo);
    }
  }
}

async function keys({ page, log }) {
  await page.evaluate(() => window.__show('track'));
  await sleep(page, 500);
  const before = await store(page);

  // open with O
  await press(page, 'KeyO');
  await sleep(page, 700);
  check(log, await isOpen(page), 'O opens the drawer');
  check(log, (await activeTab(page)) === 'graphics', 'opens on GRAPHICS');
  check(log, (await focusedText(page))?.startsWith('QUALITY'), `focus lands on the quality row (${await focusedText(page)})`);

  // preset: Right = next lower preset, Left = back
  await press(page, 'ArrowRight'); await sleep(page, 150);
  let s = await store(page);
  check(log, s.quality === 'medium', `ArrowRight cycles HIGH -> MEDIUM (quality=${s.quality})`);
  const desc = await page.evaluate(() => document.querySelector('.sw-set__specdesc')?.textContent);
  check(log, desc === '2-cascade FFT, 256×256 SWE, Bloom + 40k particles, 1024 CSM', `live description follows (${desc})`);
  await press(page, 'ArrowLeft'); await sleep(page, 150);
  await press(page, 'ArrowLeft'); await sleep(page, 150);
  s = await store(page);
  check(log, s.quality === 'ultra', `ArrowLeft x2 -> ULTRA (quality=${s.quality})`);
  await press(page, 'Enter'); await sleep(page, 150);
  s = await store(page);
  check(log, s.quality === 'high', `Enter cycles ULTRA -> HIGH (quality=${s.quality})`);

  // resolution slider: Down, then Left x3 (1.00 -> 0.85) and Right back
  await press(page, 'ArrowDown'); await sleep(page, 150);
  check(log, (await focusedText(page))?.startsWith('RESOLUTION'), `ArrowDown focuses the resolution row (${await focusedText(page)})`);
  for (let i = 0; i < 3; i++) { await press(page, 'ArrowLeft'); await sleep(page, 140); } // >1 frame apart: the input manager latches one nav edge per frame
  s = await store(page);
  check(log, Math.abs(s.resolutionScale - 0.85) < 1e-9, `resolution scale 0.85 (${s.resolutionScale})`);
  const readout = await page.evaluate(() => document.querySelector('.sw-set__row--sliderstack .sw-value')?.textContent);
  check(log, readout === '0.85x', `readout shows 0.85x (${readout})`);
  await press(page, 'ArrowRight'); await sleep(page, 140);
  s = await store(page);
  check(log, Math.abs(s.resolutionScale - 0.9) < 1e-9, `ArrowRight steps to 0.90 (${s.resolutionScale})`);

  // telemetry toggle with Enter
  await press(page, 'ArrowDown'); await sleep(page, 150);
  await press(page, 'Enter'); await sleep(page, 100);
  s = await store(page);
  check(log, s.showTelemetry === true && s.showTelemetry !== before.showTelemetry, 'Enter toggles FPS telemetry on');

  // Q/E tabs (bumpers) with focus following to the first row
  await press(page, 'KeyE'); await sleep(page, 450);
  check(log, (await activeTab(page)) === 'audio', 'E -> AUDIO');
  check(log, (await focusedText(page))?.startsWith('MASTER'), `focus on the Master slider (${await focusedText(page)})`);
  await press(page, 'ArrowLeft'); await sleep(page, 80);
  s = await store(page);
  check(log, Math.abs(s.volumes.master - 0.75) < 1e-9, `Master 80% -> 75% (${s.volumes.master})`);
  check(log, ['master', 'sfx', 'engine', 'music', 'announcer'].every((k) => typeof s.volumes[k] === 'number'), 'volumes stays a full AudioMix');
  await press(page, 'ArrowDown'); await sleep(page, 100);
  await press(page, 'ArrowRight'); await sleep(page, 80);
  s = await store(page);
  check(log, Math.abs(s.volumes.sfx - 0.85) < 1e-9, `SFX 80% -> 85% (${s.volumes.sfx})`);

  await press(page, 'KeyE'); await sleep(page, 450);
  check(log, (await activeTab(page)) === 'gameplay', 'E -> GAMEPLAY');
  await press(page, 'Enter'); await sleep(page, 100);
  s = await store(page);
  check(log, s.checkpointTimer === false, 'Enter toggles the checkpoint timer off');
  await press(page, 'ArrowDown'); await sleep(page, 100);
  await press(page, 'ArrowDown'); await sleep(page, 100);
  check(log, (await focusedText(page))?.startsWith('CAMERA'), `focus on the camera row (${await focusedText(page)})`);
  await press(page, 'ArrowRight'); await sleep(page, 100);
  s = await store(page);
  check(log, s.cameraMode === 1, `Camera CLOSE = cameraMode 1 (${s.cameraMode})`);
  await press(page, 'ArrowRight'); await sleep(page, 100);
  s = await store(page);
  check(log, s.cameraMode === 2, `Camera BOW = cameraMode 2 (${s.cameraMode})`);

  // reset: first press arms, second press restores defaults; arming also expires
  await press(page, 'ArrowDown'); await sleep(page, 100);
  await press(page, 'Enter'); await sleep(page, 150);
  check(log, await page.evaluate(() => document.querySelector('.sw-set__reset')?.dataset.armed === 'true'), 'first press arms the reset button');
  s = await store(page);
  check(log, s.cameraMode === 2, 'arming alone changes nothing');
  await sleep(page, 3300);
  check(log, await page.evaluate(() => document.querySelector('.sw-set__reset')?.dataset.armed !== 'true'), 'arming expires after ~3 s');
  // double tap: arm, then a second confirm 60 ms later must be ignored (still armed, nothing reset)
  const armed = () => page.evaluate(() => document.querySelector('.sw-set__reset')?.dataset.armed === 'true');
  await page.evaluate(() => window.__nav('confirm'));
  await sleep(page, 60);
  await page.evaluate(() => window.__nav('confirm'));
  await sleep(page, 40);
  s = await store(page);
  check(log, (await armed()) && s.cameraMode === 2 && s.checkpointTimer === false, 'a double tap (60 ms) neither confirms nor disarms');
  await sleep(page, 450);
  await page.evaluate(() => window.__nav('confirm'));
  await sleep(page, 200);
  s = await store(page);
  check(log, s.cameraMode === 0 && s.checkpointTimer === true && s.quality === 'high' && s.resolutionScale === 1
    && s.showTelemetry === false && Math.abs(s.volumes.master - 0.8) < 1e-9, 'a deliberate second press restores factory defaults');
  check(log, !(await armed()), 'the button disarms after restoring');

  // external change re-syncs the open drawer
  await page.evaluate(() => window.__settings.update({ quality: 'low', volumes: { master: 0.3, sfx: 0.8, engine: 0.7, music: 0.55, announcer: 0.9 } }));
  await sleep(page, 150);
  const synced = await page.evaluate(() => ({
    preset: document.querySelector('.sw-set__specname')?.textContent,
    checked: document.querySelector('.sw-drawer .sw-seg__opt[aria-checked="true"]')?.textContent,
  }));
  check(log, synced.preset === 'LOW' && synced.checked === 'LOW', `drawer follows external quality change (${synced.preset})`);
  await press(page, 'KeyQ'); await sleep(page, 450);
  await press(page, 'KeyQ'); await sleep(page, 450);
  const masterReadout = await page.evaluate(() => document.querySelector('.sw-set__row--slider .sw-value')?.textContent);
  check(log, (await activeTab(page)) === 'graphics' && masterReadout === '30%', `Q x2 back to GRAPHICS and Master reads 30% (${masterReadout})`);

  // controls page: rows are navigable and scroll into view
  await press(page, 'KeyQ'); await sleep(page, 450);
  check(log, (await activeTab(page)) === 'controls', 'Q from GRAPHICS wraps to CONTROLS');
  for (let i = 0; i < 12; i++) { await press(page, 'ArrowDown'); await sleep(page, 140); }
  await sleep(page, 600);
  const vis = await page.evaluate(() => {
    const f = document.querySelector('.sw-set__bind.is-focus');
    const l = document.querySelector('.sw-set__list');
    if (!f || !l) return null;
    const a = f.getBoundingClientRect(); const b = l.getBoundingClientRect();
    return { top: a.top >= b.top - 1, bottom: a.bottom <= b.bottom + 1, scrolled: l.scrollTop > 0, name: f.querySelector('.sw-set__act')?.textContent };
  });
  check(log, vis && vis.top && vis.bottom && vis.scrolled, `focused controls row stays visible while navigating (${vis?.name})`);
  const feel = await page.evaluate(() => document.querySelector('.sw-set__feeltext')?.textContent ?? '');
  check(log, feel.length > 10, `feel strip shows a note (${feel.slice(0, 50)})`);

  // hold ArrowDown / ArrowUp through the WHOLE list: every row exactly once, in order, never the tab bar
  await press(page, 'KeyE'); await sleep(page, 400);
  await press(page, 'KeyQ'); await sleep(page, 500); await settled(page);
  const names = await page.evaluate(() => [...document.querySelectorAll('.sw-set__bind')].map((n) => n.querySelector('.sw-set__act').textContent.trim()));
  check(log, names.length >= 22, `controls list has ${names.length} rows (drive + menu + photo)`);
  check(log, (await focusedText(page)) === names[0].toUpperCase(), `focus starts on the first row (${await focusedText(page)})`);
  await page.evaluate(() => {
    const nameOf = (n) => (n.classList.contains('sw-set__tab') ? `TAB:${n.dataset.tab}` : (n.querySelector('.sw-set__act, .sw-row__name')?.textContent ?? n.className).trim());
    window.__focusLog = [];
    window.__mo?.disconnect();
    window.__mo = new MutationObserver((recs) => {
      const seen = new Map();
      recs.forEach((r) => { const a = seen.get(r.target) ?? []; a.push(r); seen.set(r.target, a); });
      for (const r of recs) {
        const grp = seen.get(r.target); const k = grp.indexOf(r);
        const next = k + 1 < grp.length ? grp[k + 1].oldValue : r.target.getAttribute('class');
        if (r.target.hasAttribute('data-nav') && !(r.oldValue ?? '').split(' ').includes('is-focus') && (next ?? '').split(' ').includes('is-focus')) window.__focusLog.push(nameOf(r.target));
      }
    });
    window.__mo.observe(document.querySelector('.sw-drawer'), { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  });
  await page.keyboard.down('ArrowDown');
  await page.waitForFunction((last) => window.__focusLog.at(-1) === last, names.at(-1), { timeout: 15000, polling: 50 });
  await sleep(page, 350); // keep holding past the end: must stay on the last row
  await page.keyboard.up('ArrowDown');
  const down = await page.evaluate(() => window.__focusLog.slice());
  check(log, JSON.stringify(down) === JSON.stringify(names.slice(1)), `held ArrowDown visits every row once, in order (${down.length}/${names.length - 1}, tail ${down.at(-1)})`);
  const scrolledTo = await page.evaluate(() => document.querySelector('.sw-set__list').scrollTop);
  check(log, scrolledTo > 0, `the list scrolled with the focus (scrollTop ${Math.round(scrolledTo)})`);
  await page.evaluate(() => { window.__focusLog.length = 0; });
  await page.keyboard.down('ArrowUp');
  await page.waitForFunction((first) => window.__focusLog.includes(first), names[0], { timeout: 15000, polling: 50 });
  await page.keyboard.up('ArrowUp');
  const up = await page.evaluate(() => window.__focusLog.slice());
  const wantUp = names.slice(0, -1).reverse();
  check(log, JSON.stringify(up.slice(0, wantUp.length)) === JSON.stringify(wantUp), `held ArrowUp visits every row once, in reverse (${up.length} moves)`);
  check(log, up.slice(wantUp.length).every((n) => n.startsWith('TAB:') || n === ''), `after the first row, Up leaves the list only through the tab bar (${up.slice(wantUp.length).join(',') || 'stopped on the first row'})`);
  await page.evaluate(() => window.__mo.disconnect());

  // mouse: click a tab, drag a slider, click an option
  await page.click('.sw-set__tab[data-tab="audio"]'); await sleep(page, 300); await settled(page);
  check(log, (await activeTab(page)) === 'audio', 'clicking the AUDIO tab switches page');
  const track = await page.locator('.sw-set__row--slider .sw-slider__track').nth(2).boundingBox(); // Engine
  await page.mouse.move(track.x + track.width * 0.1, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.6, track.y + track.height / 2, { steps: 6 });
  await page.mouse.up();
  await sleep(page, 100);
  s = await store(page);
  check(log, Math.abs(s.volumes.engine - 0.6) < 0.051, `dragging the Engine slider sets ~60% (${s.volumes.engine})`);
  await page.click('.sw-set__tab[data-tab="graphics"]'); await sleep(page, 500);
  await page.click('.sw-drawer .sw-seg__opt >> text=ULTRA'); await sleep(page, 100);
  s = await store(page);
  check(log, s.quality === 'ultra', 'clicking an ULTRA segment sets the preset');

  // no text under 13 px anywhere in the drawer (all four pages are in the DOM)
  const small = await page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.querySelector('.sw-drawer'), NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const t = walker.currentNode;
      if (!t.data.trim()) continue;
      const fs = parseFloat(getComputedStyle(t.parentElement).fontSize);
      if (fs < 13) out.push(`${t.parentElement.className}:${fs}px:${t.data.trim().slice(0, 16)}`);
    }
    return out;
  });
  check(log, small.length === 0, `no text below 13px in the drawer${small.length ? ` (${small.slice(0, 4).join(' | ')})` : ''}`);

  // Escape closes; the X button and a click outside close as well
  await press(page, 'Escape'); await sleep(page, 600);
  check(log, !(await isOpen(page)), 'Escape closes the drawer');
  await press(page, 'KeyO'); await sleep(page, 600);
  check(log, (await isOpen(page)) && (await activeTab(page)) === 'graphics', 'reopens on GRAPHICS');

  // quick close -> reopen (and open -> close -> reopen -> close): ends in the right state, never stuck half-hidden
  await page.evaluate(() => window.__nav('back'));
  await sleep(page, 90);
  await page.keyboard.press('KeyO');
  await sleep(page, 700); await settled(page);
  const reopened = await page.evaluate(() => { const d = document.querySelector('.sw-drawer'); return { open: d.dataset.open, hidden: d.hidden, x: new DOMMatrix(getComputedStyle(d).transform).m41 }; });
  check(log, reopened.open === 'true' && !reopened.hidden && Math.abs(reopened.x) < 1, `close then reopen within 90 ms leaves the drawer fully open (${JSON.stringify(reopened)})`);
  await page.evaluate(() => window.__nav('back'));
  await sleep(page, 90);
  await page.keyboard.press('KeyO');
  await sleep(page, 90);
  await page.evaluate(() => window.__nav('back'));
  await sleep(page, 800); await settled(page);
  const closed = await page.evaluate(() => { const d = document.querySelector('.sw-drawer'); return { open: d.dataset.open, hidden: d.hidden }; });
  check(log, closed.open === 'false' && closed.hidden === true, `close, open, close in quick succession ends closed and hidden (${JSON.stringify(closed)})`);
  await page.keyboard.press('KeyO'); await sleep(page, 700);
  check(log, await isOpen(page), 'opens again after the rapid sequence');
  await page.click('.sw-set__close'); await sleep(page, 600);
  check(log, !(await isOpen(page)), 'the X button closes the drawer');
  await press(page, 'KeyO'); await sleep(page, 600);
  await page.mouse.click(200, 300); await sleep(page, 600);
  check(log, !(await isOpen(page)), 'clicking outside the panel closes the drawer');
  const hidden = await page.evaluate(() => document.querySelector('.sw-drawer')?.hidden);
  check(log, hidden === true, 'closed drawer is hidden (not focusable / navigable)');
}

export default async function run(ctx) {
  if (mode === 'all' || mode === 'shots') await shots(ctx);
  if (mode === 'all' || mode === 'keys') await keys(ctx);
}
