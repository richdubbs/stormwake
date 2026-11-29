/**
 * Scripted interaction test for the track + mode select screen. Drives the REAL keyboard (menu InputManager) and the
 * mouse, asserts through window.__actions (the harness UIActions log) and saves screenshots to artifacts/.
 *
 *   node scripts/smoke.mjs 'dev/ui.html?screen=track&still=1' --no-webgpu --size 1280x720 \
 *     --wait-for "window.__ready === true" --wait 900 --steps dev/uiTrack.steps.mjs --out artifacts/uiTrack-final.png
 *
 * Any failed assertion throws (smoke exits 2 and prints the message).
 */
export default async ({ page, log }) => {
  const shot = (name) => page.screenshot({ path: `artifacts/uiTrack-${name}.png` });
  const fail = (m) => { throw new Error(`ASSERT FAILED: ${m}`); };
  const eq = (got, want, what) => {
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) fail(`${what}: got ${a}, want ${b}`);
  };
  const actions = () => page.evaluate(() => [...window.__actions]);
  const calls = async (name) => (await actions()).filter((a) => a.startsWith(`${name}(`));
  const clear = () => page.evaluate(() => { window.__actions.length = 0; });
  const key = async (k, wait = 150) => { await page.keyboard.press(k); await page.waitForTimeout(wait); };
  const open = async (screen = 'track') => {
    await clear();
    await page.evaluate((s) => window.__show(s), screen);
    await page.waitForTimeout(650);
  };
  const focus = () => page.evaluate(() => {
    const n = document.querySelector('.sw-root .is-focus');
    if (!n) return 'none';
    if (n.dataset.track) return `card:${n.dataset.track}`;
    if (n.classList.contains('ts-tab')) return `tab:${n.textContent.trim()}`;
    if (n.classList.contains('sw-btn')) return n.hasAttribute('data-locked') ? (n.classList.contains('ts-lockbtn') ? 'btn:locked' : 'btn:gear') : 'btn:launch';
    return `other:${n.className}`;
  });
  const activeTab = () => page.evaluate(() => document.querySelector('.ts-tab.is-active')?.textContent.trim() ?? 'none');
  const selected = () => page.evaluate(() => document.querySelector('.ts-card.is-sel')?.dataset.track ?? 'none');
  const shaking = (sel) => page.evaluate((q) => !!document.querySelector(q)?.classList.contains('sw-shake'), sel);

  page.setDefaultTimeout(6000);
  await page.evaluate(() => window.focus());

  // ── 1. opening: first playable card is focused and announced exactly once ──────────────
  await open('track');
  eq(await focus(), 'card:solaris', 'initial focus');
  eq(await selected(), 'solaris', 'initial selection');
  eq(await calls('hoverTrack'), ['hoverTrack(solaris)'], 'hoverTrack on open');
  eq(await activeTab(), 'ARCADE RACE', 'initial tab');
  eq(await calls('confirmTrack'), [], 'no confirm on open');
  await shot('01-open');

  // ── 2. carousel: ArrowRight x3, ArrowLeft, Enter on a locked card ──────────────────────
  await clear();
  await key('ArrowRight');
  eq(await focus(), 'card:ironvale', 'right #1');
  eq(await calls('hoverTrack'), ['hoverTrack(ironvale)'], 'hoverTrack ironvale');
  await shot('02-ironvale');
  await key('ArrowRight');
  eq(await focus(), 'card:frostmaw', 'right #2 (locked)');
  await key('ArrowRight');
  eq(await focus(), 'card:kowloon', 'right #3 (locked)');
  await key('ArrowLeft');
  eq(await focus(), 'card:frostmaw', 'left #1');
  eq(await calls('hoverTrack'), ['hoverTrack(ironvale)'], 'locked cards never call hoverTrack');
  await clear();
  await key('Enter', 120);
  const lockedActs = await actions();
  if (!lockedActs.includes('uiSound(lock)')) fail(`Enter on a locked card must play the lock sound: ${JSON.stringify(lockedActs)}`);
  eq(await calls('confirmTrack'), [], 'locked card must never confirm');
  if (!(await shaking('.ts-card[data-track=frostmaw]'))) fail('locked card did not get sw-shake');
  await shot('03-locked-confirm');
  await page.waitForTimeout(250);

  // ── 3. back to a playable card and launch ─────────────────────────────────────────────
  await key('ArrowLeft');
  eq(await focus(), 'card:ironvale', 'left to ironvale');
  await clear();
  await key('Enter', 200);
  eq(await calls('confirmTrack'), ['confirmTrack(ironvale, arcade)'], 'confirm ironvale');

  // ── 4. mode tabs via Q / E (wrap) and the mode passed to confirmTrack ─────────────────
  await open('track');
  eq(await focus(), 'card:ironvale', 'screen re-opens on the last hovered playable track');
  eq(await calls('hoverTrack'), ['hoverTrack(ironvale)'], 'hoverTrack again when re-opened');
  const order = ['RING SLALOM', 'HAZARD GAUNTLET', 'CHAMPIONSHIP', 'ARCADE RACE'];
  for (const t of order) { await key('e', 120); eq(await activeTab(), t, `E -> ${t}`); }
  await key('q', 120);
  eq(await activeTab(), 'CHAMPIONSHIP', 'Q wraps back');
  await shot('04-champ');
  await clear();
  await key('Enter', 200);
  eq(await calls('confirmTrack'), ['confirmTrack(ironvale, championship)'], 'confirm uses the active tab');

  // ── 5. vertical navigation: card -> launch button -> tabs -> back ─────────────────────
  await open('track');
  await key('ArrowUp');
  eq(await focus(), 'btn:launch', 'up from card');
  await key('ArrowUp');
  eq(await focus(), 'tab:ARCADE RACE', 'up from launch');
  await key('ArrowRight');
  eq(await focus(), 'tab:RING SLALOM', 'right on tab row');
  eq(await activeTab(), 'RING SLALOM', 'tab row right activates');
  await shot('05-tab-focus');
  await key('ArrowDown');
  eq(await focus(), 'btn:launch', 'down from tab');
  await key('ArrowDown');
  eq(await focus(), `card:${await selected()}`, 'down from launch returns to the selected card');
  await key('ArrowLeft');
  eq(await focus(), 'card:solaris', 'left to solaris');
  await key('ArrowRight');
  eq(await focus(), 'card:ironvale', 'right to ironvale');
  await key('ArrowUp');
  eq(await focus(), 'btn:launch', 'up from ironvale');
  await clear();
  await key('Enter', 200);
  eq(await calls('confirmTrack'), ['confirmTrack(ironvale, slalom)'], 'launch button confirms the selected course');

  // ── 6. the locked launch plate ────────────────────────────────────────────────────────
  await open('track-locked');
  eq(await focus(), 'card:kowloon', 'track-locked harness state (re-opens on ironvale, then right x2)');
  await key('ArrowUp');
  eq(await focus(), 'btn:locked', 'up to the locked plate');
  await clear();
  await key('Enter', 120);
  if (!(await actions()).includes('uiSound(lock)')) fail('locked plate must play lock');
  eq(await calls('confirmTrack'), [], 'locked plate never confirms');
  await shot('06-locked-plate');

  // ── 7. mouse: hover, click a locked card, click a tab, click a playable card ──────────
  await open('track');
  eq(await selected(), 'ironvale', 'screen re-opens on the last hovered playable track');
  await clear();
  await page.hover('.ts-card[data-track=solaris]');
  await page.waitForTimeout(200);
  eq(await calls('hoverTrack'), ['hoverTrack(solaris)'], 'mouse hover announces');
  eq(await selected(), 'solaris', 'mouse hover selects');
  await page.click('.ts-card[data-track=kowloon]');
  await page.waitForTimeout(150);
  eq(await calls('confirmTrack'), [], 'clicking a locked card does not confirm');
  eq(await calls('hoverTrack'), ['hoverTrack(solaris)'], 'hovering a locked card does not announce');
  eq(await selected(), 'kowloon', 'a locked card can still be selected to read its info');
  await page.click('.ts-tab:nth-of-type(3)');
  await page.waitForTimeout(150);
  eq(await activeTab(), 'HAZARD GAUNTLET', 'tab click');
  await shot('07-mouse');
  await clear();
  await page.click('.ts-card[data-track=ironvale]');
  await page.waitForTimeout(200);
  eq(await calls('confirmTrack'), ['confirmTrack(ironvale, gauntlet)'], 'click confirms a playable card');

  // ── 8. Escape goes back through the game ──────────────────────────────────────────────
  await open('track');
  await clear();
  await key('Escape', 200);
  if (!(await actions()).includes('back()')) fail(`Escape must call back(): ${JSON.stringify(await actions())}`);

  // ── 9. no locked track was ever announced; leave a clean state for the final screenshot ─
  await open('track-ironvale');
  eq(await focus(), 'card:ironvale', 'harness track-ironvale');
  log('track select steps: all assertions passed');
};
