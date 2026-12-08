/**
 * Boat select: drives the real keyboard (through the harness' InputManager) and the mouse, and asserts the
 * UIActions that fired (window.__actions). Run:
 *   node scripts/smoke.mjs 'dev/ui.html?screen=boat&still=1' --no-webgpu --wait-for "window.__ready === true" --steps dev/uiBoat.steps.mjs
 * Throws (-> harness failure, exit 2) on the first failed assertion. Writes artifacts/boat-steps-*.png.
 */
const ORDER = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'manta'];

export default async ({ page, log }) => {
  let checks = 0;
  const ok = (cond, msg) => {
    checks++;
    if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
    log(`ok  ${msg}`);
  };
  const clear = () => page.evaluate(() => { window.__actions.length = 0; });
  const acts = () => page.evaluate(() => window.__actions.slice());
  const only = (list, name) => list.filter((l) => l.startsWith(`${name}(`));
  const settle = (ms = 110) => page.waitForTimeout(ms);
  const key = async (k) => { await page.keyboard.press(k, { delay: 45 }); await settle(); };
  const shot = (name) => page.screenshot({ path: `artifacts/boat-steps-${name}.png` });
  const open = async (boat, livery = 0, extra = '') => {
    await page.mouse.move(640, 250); // park the pointer in the clear centre (hover would move the focus)
    await page.evaluate(([b, l]) => window.__ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: b, livery: l }), [boat, livery]);
    await settle(480); // UIRoot swallows confirm/start and clicks for 320 ms after a screen switch
    if (extra) await page.evaluate(extra);
  };
  const focusClass = (sel) => page.evaluate((s) => !!document.querySelector(s)?.classList.contains('is-focus'), sel);
  const selectedCard = () => page.evaluate(() => [...document.querySelectorAll('.bs-card')].findIndex((c) => c.classList.contains('is-sel')));
  const odOn = () => page.evaluate(() => !!document.querySelector('.bs-od')?.classList.contains('is-on'));

  // ── 1. open: one hoverBoat for the initial craft + livery ──────────────────────────────────────────
  await clear();
  await open('valkyrie', 0);
  let a = await acts();
  ok(only(a, 'hoverBoat').length === 1 && a.includes('hoverBoat(valkyrie, 0, false)'), 'open reports hoverBoat(valkyrie, 0, false) exactly once');
  ok((await selectedCard()) === 0, 'carousel selects the initial craft');
  ok(await focusClass('.bs-car'), 'default focus is the carousel (selected craft)');
  await shot('01-open');

  // ── 2. ArrowRight x8 along the roster to the Phantom ───────────────────────────────────────────────────────
  for (let i = 1; i <= 8; i++) {
    await clear();
    await key('ArrowRight');
    a = await acts();
    const want = `hoverBoat(${ORDER[i]}, 0, false)`;
    ok(only(a, 'hoverBoat').length === 1 && a.includes(want), `ArrowRight #${i} -> ${want}`);
    ok(only(a, 'confirmBoat').length === 0 && only(a, 'previewMorph').length === 0, `ArrowRight #${i} fires no confirm / preview`);
    if (i === 3) await shot('02-sunrunner');
  }
  ok((await selectedCard()) === 8, 'ended on the Apex Phantom card');
  await shot('03-phantom-locked');

  // ── 3. locked Phantom: Enter only plays lock, never confirms ───────────────────────────────────────────
  await clear();
  await key('Enter');
  a = await acts();
  ok(only(a, 'confirmBoat').length === 0, 'Enter on locked Phantom does not call confirmBoat');
  ok(a.includes('uiSound(lock)'), 'Enter on locked Phantom plays the lock sound');
  ok(await page.evaluate(() => document.querySelector('.bs-conf')?.hasAttribute('data-locked')), 'confirm button shows the locked state');
  await clear();
  await page.click('.bs-conf');
  await settle();
  a = await acts();
  ok(only(a, 'confirmBoat').length === 0 && a.includes('uiSound(lock)'), 'clicking the locked confirm button does not confirm either');
  await key('ArrowUp'); // the click moved the focus onto the confirm button
  ok(await focusClass('.bs-car'), 'Up from the confirm button returns to the carousel');
  // the overdrive preview is still allowed on the locked craft (a tease), and switches off when moving on
  await clear();
  await key('KeyT');
  a = await acts();
  ok(a.includes('previewMorph(true)') && (await odOn()), 'T toggles the Overdrive preview ON (previewMorph(true))');
  await shot('04-phantom-morph');
  await clear();
  await key('ArrowLeft');
  a = await acts();
  const iHv = a.indexOf('hoverBoat(kraken, 0, false)');
  const iPm = a.indexOf('previewMorph(true)');
  ok(iHv >= 0 && iPm > iHv, 'paging to another craft keeps the preview on: previewMorph(true) re-emitted after hoverBoat');
  ok(await odOn(), 'toggle still shows ON for the new craft');
  ok((await page.evaluate(() => document.querySelector('.bs-morph-text')?.textContent ?? '')).startsWith('Side jet nacelles'), 'caption shows the new craft\'s spec.morph (Kraken)');
  await key('KeyT');
  ok(!(await odOn()), 'T switches it off again');

  // ── 4. wrap-around ────────────────────────────────────────────────────────────────────────────────────
  await key('ArrowRight'); // phantom
  await key('ArrowRight'); // manta
  await clear();
  await key('ArrowRight'); // wraps to valkyrie
  a = await acts();
  ok(a.includes('hoverBoat(valkyrie, 0, false)'), 'ArrowRight from the last craft wraps to the first');
  await clear();
  await key('ArrowLeft'); // wraps back to manta
  a = await acts();
  ok(a.includes('hoverBoat(manta, 0, false)'), 'ArrowLeft from the first craft wraps to the last');
  await key('ArrowRight'); // valkyrie

  // ── 5. Q / E livery ──────────────────────────────────────────────────────────────────────────────────
  await clear();
  await key('KeyQ');
  a = await acts();
  ok(only(a, 'hoverBoat').length === 1 && a.includes('hoverBoat(valkyrie, 2, false)'), 'Q cycles the livery back (wraps 0 -> 2)');
  await clear();
  await key('KeyE');
  a = await acts();
  ok(a.includes('hoverBoat(valkyrie, 0, false)'), 'E cycles the livery forward');
  await clear();
  await key('KeyE');
  a = await acts();
  ok(a.includes('hoverBoat(valkyrie, 1, false)'), 'E again -> livery 1');
  await shot('05-livery-1');
  await clear();
  await key('ArrowRight');
  a = await acts();
  ok(a.includes('hoverBoat(ironclad, 1, false)'), 'the chosen livery slot carries over to the next craft');

  // ── 6. T toggles; changing craft or leaving the screen switches it off ───────────────────────────────────
  await clear();
  await key('KeyT');
  await key('KeyT');
  a = await acts();
  ok(a.filter((l) => l.startsWith('previewMorph(')).join() === 'previewMorph(true),previewMorph(false)', 'T twice -> previewMorph(true) then previewMorph(false)');
  await key('KeyT');
  ok(await odOn(), 'preview ON');
  await clear();
  await page.evaluate(() => window.__ui.showTitle());
  await settle(200);
  a = await acts();
  ok(a.includes('previewMorph(false)'), 'hiding the screen with the preview on calls previewMorph(false)');

  // ── 7. Enter on a normal craft confirms exactly once ────────────────────────────────────────────────────
  await open('barracuda', 1);
  await key('ArrowRight'); // trident
  await key('ArrowRight'); // corsair
  await clear();
  await key('Enter');
  a = await acts();
  ok(only(a, 'confirmBoat').length === 1 && a.includes('confirmBoat(corsair, 1, false)'), 'Enter confirms the craft exactly once: confirmBoat(corsair, 1, false)');
  await settle(1800);

  // ── 8. focus zones: Up/Down + Left/Right inside the livery strip, overdrive, confirm ───────────────────
  await open('sunrunner', 0);
  await key('ArrowUp');
  ok(await focusClass('.bs-liv'), 'Up from the carousel focuses the livery strip');
  await clear();
  await key('ArrowRight');
  a = await acts();
  ok(a.includes('hoverBoat(sunrunner, 1, false)'), 'Right on the livery strip selects the next livery');
  await key('ArrowLeft');
  await key('ArrowUp');
  ok(await focusClass('.bs-od'), 'Up from the livery strip focuses the Overdrive toggle');
  await clear();
  await key('Enter');
  a = await acts();
  ok(a.includes('previewMorph(true)') && (await odOn()), 'Enter on the toggle switches the preview on');
  await shot('06-focus-od');
  await key('Enter');
  ok(!(await odOn()), 'Enter again switches it off');
  await key('ArrowDown');
  ok(await focusClass('.bs-liv'), 'Down from the toggle returns to the livery strip');
  await key('ArrowDown');
  ok(await focusClass('.bs-car'), 'Down again returns to the carousel');
  await key('ArrowDown');
  ok(await focusClass('.bs-conf'), 'Down from the carousel focuses CONFIRM CRAFT');
  await shot('07-focus-confirm');
  await clear();
  await key('Enter');
  a = await acts();
  ok(a.includes('confirmBoat(sunrunner, 0, false)') && only(a, 'confirmBoat').length === 1, 'Enter on the confirm button confirms once');
  await settle(1800);

  // ── 9. Escape = back ────────────────────────────────────────────────────────────────────────────────────
  await open('kraken', 0);
  await clear();
  await key('Escape');
  a = await acts();
  ok(a.includes('back()') && only(a, 'confirmBoat').length === 0, 'Escape calls actions.back()');

  // ── 10. unlocked: Phantom launches, gold livery is the 4th slot ────────────────────────────────────────
  await page.evaluate(() => window.__settings.unlockChampion());
  await open('phantom', 0);
  ok(await page.evaluate(() => !document.querySelector('.bs-conf')?.hasAttribute('data-locked')), 'unlocked Phantom shows a normal confirm button');
  ok(await page.evaluate(() => [...document.querySelectorAll('.bs-chipw')].filter((c) => !c.hidden).length === 4), 'gold livery chip is shown once unlocked');
  await clear();
  await key('KeyQ');
  a = await acts();
  ok(a.includes('hoverBoat(phantom, 2, true)'), 'Q from slot 0 wraps to the gold champion livery: hoverBoat(phantom, 2, true)');
  await shot('08-gold');
  await clear();
  await key('Enter');
  a = await acts();
  ok(a.includes('confirmBoat(phantom, 2, true)') && !a.some((l) => l === 'uiSound(lock)'), 'unlocked Phantom + gold confirms: confirmBoat(phantom, 2, true)');
  await settle(1800);

  // ── 11. mouse: hover only highlights; click selects, double-click confirms, buttons work ───────────────
  // opening with the pointer parked over card 01 must not override the remembered craft
  await page.mouse.move(96, 575);
  await clear();
  await page.evaluate(() => window.__ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: 'trident', livery: 1 }));
  await settle(480);
  a = await acts();
  ok(only(a, 'hoverBoat').length === 1 && a.includes('hoverBoat(trident, 1, false)'), 'opening with the pointer over card 01 keeps the remembered craft (hover does not select)');
  ok((await selectedCard()) === 4, 'selected card is still Trident');
  await open('valkyrie', 0);
  await clear();
  await page.mouse.move(250, 575, { steps: 4 }); // over card 02
  await page.mouse.move(700, 575, { steps: 6 });
  await page.hover('.bs-chipw:nth-child(3)');
  await page.mouse.move(1000, 662, { steps: 8 }); // down to CONFIRM CRAFT
  await settle(200);
  a = await acts();
  ok(only(a, 'hoverBoat').length === 0 && only(a, 'confirmBoat').length === 0, 'moving the pointer over cards, chips and down to confirm reports no hoverBoat');
  ok((await selectedCard()) === 0, 'hover left the selection on Valkyrie');
  await clear();
  await page.click('.bs-card:nth-child(4)'); // 4th card (child 1 is the selection bracket)
  await settle();
  a = await acts();
  ok(a.includes('hoverBoat(sunrunner, 0, false)'), 'clicking a card selects it (hoverBoat)');
  await clear();
  await page.click('.bs-chipw:nth-child(2)');
  await settle();
  a = await acts();
  ok(a.includes('hoverBoat(sunrunner, 1, false)'), 'clicking a livery chip selects it');
  await clear();
  await page.click('.bs-od');
  await settle();
  a = await acts();
  ok(a.includes('previewMorph(true)'), 'clicking the Overdrive button toggles the preview');
  await clear();
  await page.dblclick('.bs-card:nth-child(5)');
  await settle();
  a = await acts();
  ok(only(a, 'confirmBoat').length === 1 && a.includes('confirmBoat(barracuda, 1, false)'), 'double-click confirms the craft exactly once');
  ok(a.includes('previewMorph(false)'), 'the preview is switched off when the screen hides');
  await settle(1800);
  await open('corsair', 0);
  await clear();
  await page.click('.bs-conf');
  await settle();
  a = await acts();
  ok(a.includes('confirmBoat(corsair, 0, false)'), 'clicking CONFIRM CRAFT confirms');
  await settle(1800);
  await open('kraken', 0);
  await clear();
  await page.evaluate(() => { const c = document.querySelector('.bs-conf'); c.click(); c.click(); });
  await settle();
  a = await acts();
  ok(only(a, 'confirmBoat').length === 1, 'two activations in the same instant reach confirmBoat once');
  await settle(1800);
  await open('kraken', 0);
  await clear();
  await page.click('.bs-back');
  await settle();
  a = await acts();
  ok(a.includes('back()'), 'clicking BACK calls actions.back()');

  // ── 12. pad Start confirms (nav 'start'), once ─────────────────────────────────────────────────────────
  await open('sunrunner', 2);
  await clear();
  await page.evaluate(() => window.__nav('start'));
  await settle();
  a = await acts();
  ok(only(a, 'confirmBoat').length === 1 && a.includes('confirmBoat(sunrunner, 2, false)'), "nav 'start' (pad Start) confirms the craft");
  await settle(1800);

  // ── 13. layout: centred wrapper, text sizes, no overflow of the longest names ───────────────────────────
  await open('ironclad', 0);
  const bad = await page.evaluate(() => {
    const out = [];
    for (const n of document.querySelectorAll('.bs *')) {
      const cs = getComputedStyle(n);
      if (!n.childNodes.length || ![...n.childNodes].some((c) => c.nodeType === 3 && c.data.trim())) continue;
      if (n.closest('[hidden]') || cs.display === 'none') continue;
      const px = parseFloat(cs.fontSize);
      if (px < (n.classList.contains('bs-best') ? 12 : 13)) out.push(`${n.className || n.tagName} ${px}px`);
    }
    return out;
  });
  ok(bad.length === 0, `no visible text below 13px, BEST tag 12px (${bad.join('; ') || 'none'})`);
  const fits = await page.evaluate(() => {
    const name = document.querySelector('.bs-name');
    const box = name.parentElement.getBoundingClientRect();
    const r = name.getBoundingClientRect();
    return r.right <= box.right + 1;
  });
  ok(fits, 'IRONCLAD MK-IV fits inside the info panel');

  log(`all ${checks} checks passed`);
};
