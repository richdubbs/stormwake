// Drives the REAL menus with the keyboard from the title screen into a race and holds the throttle.
export default async function ({ page, log }) {
  const out = process.env.PLAY_OUT || 'artifacts/play';
  await page.waitForFunction('window.__ready === true && window.__sw', null, { timeout: 240000 });
  const state = () => page.evaluate('window.__sw.state()');
  const shot = (n) => page.screenshot({ path: `${out}/keys-${n}.png` });
  await page.waitForTimeout(1500);
  for (let i = 0; i < 14; i++) {
    const st = await state();
    log(`step ${i}: state ${st}`);
    await shot(String(i).padStart(2, '0') + '-' + st);
    if (st === 'race') break;
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2500);
  }
  // wait for the countdown to end, then hold the throttle and steer a bit
  for (let i = 0; i < 40; i++) {
    const snap = await page.evaluate('window.__sw.snapshot()');
    if (snap.phase === 'racing') break;
    await page.waitForTimeout(3000);
  }
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(5000);
    log('holding W: ' + JSON.stringify(await page.evaluate('window.__sw.snapshot()')));
  }
  await shot('99-driving');
  await page.keyboard.up('KeyW');
}
