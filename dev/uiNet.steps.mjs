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

  // ── pictures of every state ──
  for (const name of ['join', 'join-error', 'join-blocked', 'host', 'lobby-host', 'lobby-guest', 'netmenu', 'results-host', 'results-guest', 'overlay']) {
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
