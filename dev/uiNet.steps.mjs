/**
 * Scripted check of the online screens: screenshots of every screen, and real typing into the text fields (a name
 * with spaces and the letters O, G and M must not open settings, switch graphics or leave the field).
 *
 *   node scripts/smoke.mjs 'dev/ui-net.html?screen=join' --no-webgpu --size 1280x720 \
 *     --wait-for "window.__ready === true" --wait 900 --steps dev/uiNet.steps.mjs --out artifacts/uiNet-final.png
 *
 * Screenshots go to artifacts/ (or $UI_SHOTS). Any failed assertion throws.
 */
export default async ({ page, log }) => {
  const dir = process.env.UI_SHOTS || 'artifacts';
  const size = page.viewportSize();
  const shot = (name) => page.screenshot({ path: `${dir}/uiNet-${size.width}-${name}.png` });
  const check = (ok, what) => { if (!ok) throw new Error(`ASSERT FAILED: ${what}`); log(`ok ${what}`); };
  const actions = () => page.evaluate(() => [...window.__actions]);
  const show = async (name, wait = 1100) => {
    await page.evaluate((s) => { window.__actions.length = 0; window.__show(s); }, name);
    await page.waitForTimeout(wait);
  };
  const key = async (k, wait = 180) => { await page.keyboard.press(k); await page.waitForTimeout(wait); };
  const value = (field) => page.evaluate((f) => document.querySelector(`.mp-input[data-field="${f}"]`).value, field);
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute?.('data-field') ?? '');
  const drawerOpen = () => page.evaluate(() => document.querySelector('.sw-drawer')?.getAttribute('data-open') === 'true');
  const screen = () => page.evaluate(() => window.__ui.screen);
  const quality = () => page.evaluate(() => window.__settings.settings.quality);

  // ── typing ──
  await show('join', 700);
  await page.click('.mp-input[data-field="name"]');
  await page.keyboard.type('Oggy Mo Wade', { delay: 12 });
  await page.waitForTimeout(250);
  check(await value('name') === 'Oggy Mo Wade', 'a name with spaces, O, G and M types as written');
  check(!(await drawerOpen()), 'typing O does not open settings');
  check(await quality() === 'high', 'typing G does not switch graphics');
  check(await screen() === 'multiplayer' && (await actions()).length === 0, 'typing Space, W, A, D, E and Q presses nothing');
  await page.mouse.move(900, 600);
  await page.mouse.move(640, 560);
  await page.waitForTimeout(400);
  check(await focused() === 'name', 'a moving mouse does not pull focus out of the field');
  await key('Enter');
  check(await focused() === 'address', 'Enter commits the name and moves to the address');
  await page.keyboard.type('100.101.102.103', { delay: 6 });
  await key('Enter');
  check(await focused() === 'code', 'Enter moves on to the join code');
  await page.keyboard.type('abcd-123o', { delay: 8 });
  await shot('join-typed');
  await key('Enter', 400);
  const sent = (await actions()).filter((a) => a.startsWith('connect('));
  check(sent.length === 1, 'Enter in the last field connects once');
  check(sent[0].includes('"name":"Oggy Mo Wade"') && sent[0].includes('"code":"ABCD1230"') && sent[0].includes('"hostKey":""'),
    `clean join form: ${sent[0]}`);
  check(await page.evaluate(() => window.__settings.multiplayer.address === '100.101.102.103'), 'the address is remembered');
  await shot('join-connecting');
  // Escape inside a field only leaves the field
  await show('join', 700);
  await page.click('.mp-input[data-field="address"]');
  await key('Escape');
  check(await focused() === '' && await screen() === 'multiplayer', 'Escape leaves the field, not the screen');
  await key('Escape', 500);
  check(await screen() === 'trackSelect', 'a second Escape goes back');
  await shot('track-online');

  // ── three tabs: E and Q step through them and stop at the ends ──
  const tab = () => page.evaluate(() => document.querySelector('.mp-tab[aria-selected="true"]')?.textContent ?? '');
  const statusLine = () => page.evaluate(() => document.querySelector('.mp-status').textContent);
  const kicker = () => page.evaluate(() => document.querySelector('.mp-kicker').textContent);
  await show('join', 700);
  check(await page.locator('.mp-tab').count() === 3, 'there are three tabs');
  await key('q');
  check(await tab() === 'Quick race' && (await kicker()).includes('12 players'), 'Q steps to Quick race (12 players)');
  await key('q');
  check(await tab() === 'Quick race', 'Q stops at the first tab');
  await key('e');
  await key('e');
  check(await tab() === 'Host a race' && (await kicker()).includes('8 players'), 'E steps to Host (8 players)');
  await key('e');
  check(await tab() === 'Host a race', 'E stops at the last tab');

  // ── quick race: with no address it asks for one; Enter in the name finds a race ──
  await show('quick-none', 700);
  check((await statusLine()).startsWith('No lobby server is set'), 'no address: the status asks for one');
  await shot('quick-empty');
  await page.click('.mp-input[data-field="lobby"]');
  await page.keyboard.type('wss://lobby.example.com', { delay: 6 });
  check(await statusLine() === '', 'the hint goes once an address is typed');
  await key('Enter');
  check(await focused() === 'name', 'Enter moves from the lobby address to the name');
  await page.fill('.mp-input[data-field="name"]', 'Quick Pilot');
  await page.evaluate(() => { window.__actions.length = 0; });
  await key('Enter', 400);
  const found = (await actions()).filter((a) => a.startsWith('connect('));
  check(found.length === 1 && found[0].includes('"mode":"quick"') && found[0].includes('"lobby":"wss://lobby.example.com"')
    && found[0].includes('"code":""') && found[0].includes('"hostKey":""'), `clean quick form: ${found[0]}`);
  check(await page.evaluate(() => window.__settings.multiplayer.mode === 'quick'
    && window.__settings.multiplayer.lobby === 'wss://lobby.example.com'), 'the tab and the lobby address are remembered');
  check(await statusLine() === 'Looking for a room…', 'while connecting it says it is looking for a room');

  // ── an https page: join is blocked, quick race only needs wss ──
  await show('quick-https', 700);
  check((await statusLine()).includes('wss://'), 'an https page says a ws:// lobby cannot be used');
  await page.fill('.mp-input[data-field="lobby"]', 'wss://lobby.example.com');
  const locked = () => page.evaluate(() => document.querySelector('.mp-connect').hasAttribute('data-locked'));
  check(!(await locked()) && await statusLine() === '', 'with a wss:// address Find a race is open');
  await page.evaluate(() => document.activeElement?.blur());
  await key('e', 500);
  check(await locked() && (await statusLine()).includes('Hosting and joining by code'), 'Join stays blocked on https');

  // ── a lobby server's room: twelve rows fit, nothing of the host's is shown ──
  await show('lobby-quick', 900);
  const room = await page.evaluate(() => {
    const box = (css) => document.querySelector(css).getBoundingClientRect();
    const rows = [...document.querySelectorAll('.lb-row')].map((r) => r.getBoundingClientRect());
    const shown = (css) => [...document.querySelectorAll(css)].filter((n) => n.offsetParent !== null).length;
    const clipped = [...document.querySelectorAll('.lb-state')].filter((n) => n.scrollWidth > n.clientWidth + 1).length;
    return {
      rows: rows.length, lastBottom: rows.at(-1).bottom, footTop: box('.lb-foot').top, footBottom: box('.lb-foot').bottom,
      panelBottom: box('.lb-players').bottom, title: document.querySelector('.lb-title').textContent,
      count: document.querySelector('.lb-foot span').textContent, wait: document.querySelector('.lb-wait').textContent,
      waitFits: box('.lb-wait').right <= box('.lb-bar .sw-btn:not([hidden]):nth-of-type(2)').left + 1,
      start: shown('.lb-bar .sw-btn--primary'), kick: shown('.lb-kick .sw-btn'), invite: shown('.lb-invite'),
      hostTags: shown('.lb-tag--host'), side: document.querySelector('.lb-side').innerText, clipped,
      sideOverflow: document.querySelector('.lb-side .lb-pad').scrollHeight - document.querySelector('.lb-side .lb-pad').clientHeight,
    };
  });
  check(room.rows === 12 && room.lastBottom <= room.footTop + 0.5 && room.footBottom <= room.panelBottom + 0.5,
    `12 rows fit above the footer (${Math.round(room.lastBottom)} <= ${Math.round(room.footTop)})`);
  check(room.title === 'Quick race' && room.count === '12 / 12 players', `quick title and count: ${room.count}`);
  check(room.wait === 'Ready up: you are left out in 42 s' || room.wait === 'Not-ready players are left out in 42 s',
    `the status line says what the room waits for: ${room.wait}`);
  check(room.start + room.kick + room.invite + room.hostTags === 0, 'no start, kick, invite or host tag');
  check(/random course/i.test(room.side) && /picked at the start/i.test(room.side) && room.sideOverflow <= 0,
    'the side panel says the course is random, and fits');
  check(room.clipped === 0, 'no status word is clipped');
  await show('lobby-quick-3', 900);
  const gap = await page.evaluate(() => document.querySelector('.lb-banner').getBoundingClientRect().left
    - document.querySelector('.lb-title').getBoundingClientRect().right);
  check(gap >= 0, `the countdown banner starts after the QUICK RACE title (${Math.round(gap)} px)`);

  // ── pictures of every state ──
  for (const name of ['quick', 'quick-none', 'quick-busy', 'quick-error', 'quick-https', 'join', 'join-error', 'join-blocked',
    'host', 'lobby-host', 'lobby-guest', 'lobby-quick', 'lobby-quick-3', 'netmenu', 'results-host', 'results-guest',
    'results-quick', 'overlay']) {
    await show(name, name.startsWith('results') ? 2200 : 1100);
    await shot(name);
  }

  // ── lobby: keyboard reaches ready, the course rows and kick; Escape needs two presses ──
  await show('lobby-host', 800);
  await key('Enter');
  check((await actions()).includes('setReady(false)'), 'the lobby opens on READY');
  await page.evaluate(() => { window.__actions.length = 0; });
  await key('Escape', 500);
  check(await screen() === 'lobby' && !(await actions()).some((a) => a.startsWith('leaveMatch')), 'one Escape only arms LEAVE');
  await key('Escape', 500);
  check((await actions()).some((a) => a.startsWith('leaveMatch')), 'the second Escape leaves');

  // ── race menu ──
  await show('netmenu', 700);
  await key('p', 600);
  check(await screen() === 'hud' && (await actions()).includes('closeNetMenu()'), 'P closes the race menu');

  // ── guest results: REMATCH toggles ready and keeps the buttons live ──
  await show('results-guest', 2200);
  await key('Enter', 500);
  await key('Enter', 500);
  const ready = (await actions()).filter((a) => a.startsWith('setReady('));
  check(ready.join() === 'setReady(true),setReady(false)', `rematch toggles: ${ready.join()}`);
};
