/**
 * Scripted interaction for the title / loading / pause / photo screens (run at the viewport you want to see):
 *
 *   node scripts/smoke.mjs 'dev/ui.html?screen=title&still=1' --no-webgpu --size 1280x720 \
 *     --wait-for "window.__ready === true" --wait 400 --steps dev/uiTitle.steps.mjs
 *
 * Writes artifacts/tw-<name>-<width>.png and logs the activation / arming / photo-action checks it makes.
 * Pass `ONLY=title|perf|loading|pause|photo` in the environment to run a single section (`perf` is opt-in: it is
 * skipped unless selected).
 */
const only = process.env.ONLY || '';

export default async ({ page, log }) => {
  const w = page.viewportSize()?.width ?? 0;
  const shot = async (name) => { await page.screenshot({ path: `artifacts/tw-${name}-${w}.png` }); log('shot', `${name}-${w}`); };
  const actions = () => page.evaluate(() => window.__actions.slice());
  const clearActions = () => page.evaluate(() => { window.__actions.length = 0; });
  const nav = async (n) => { await page.evaluate((x) => window.__nav(x), n); await page.waitForTimeout(80); };
  const run = (k) => (only ? only === k : k !== 'perf');

  if (run('title')) {
    await page.evaluate(() => window.__show('title'));
    // Sample the sweep: the first band crosses the logo ~1.25 s after show and takes ~2.2 s. Each shot logs
    // the time since show (screenshots lag by a few hundred ms), so the band position can be matched to it.
    const t0 = await page.evaluate(() => performance.now());
    const since = async () => ((await page.evaluate(() => performance.now())) - t0) / 1000;
    const sample = ['sweep1', 'sweep2', 'sweep3', 'sweep4'];
    await page.waitForTimeout(1500);
    for (const name of sample) {
      const before = await since();
      await shot(`title-${name}`);
      log(`  ${name} taken ${before.toFixed(2)}-${(await since()).toFixed(2)} s after show`);
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(3200); // past the sweep: idle
    await shot('title-idle');

    // exactly one start() per activation: click, Enter (reported as BOTH confirm and start), pad-style nav
    await clearActions();
    await page.mouse.click(Math.round(w / 2), 330);
    await page.waitForTimeout(150);
    log('click ->', JSON.stringify((await actions()).filter((a) => a === 'start()')));
    await page.evaluate(() => window.__show('title'));
    await page.waitForTimeout(700);
    await clearActions();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(250);
    log('Enter ->', JSON.stringify((await actions()).filter((a) => a === 'start()')));
    await page.evaluate(() => window.__show('title'));
    await page.waitForTimeout(700);
    await clearActions();
    await nav('confirm');
    await nav('start');
    log('confirm+start navs ->', JSON.stringify((await actions()).filter((a) => a === 'start()')));
  }

  if (run('perf')) {
    // Main-thread cost of the title while it idles + sweeps, vs the same title under reduced motion (no loop).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const get = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    for (const reduced of [true, false, true, false]) {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      await page.evaluate(() => window.__show('pause'));
      await page.waitForTimeout(400);
      await page.evaluate(() => window.__show('title'));
      await page.waitForTimeout(1000);
      const a = await get();
      await page.waitForTimeout(6500); // exactly one sweep period
      const b = await get();
      const sec = b.Timestamp - a.Timestamp;
      log(reduced ? 'reduced-motion (control)' : 'animated', `script ms/s ${(((b.ScriptDuration - a.ScriptDuration) / sec) * 1000).toFixed(1)}`,
        `task ms/s ${(((b.TaskDuration - a.TaskDuration) / sec) * 1000).toFixed(1)}`);
    }
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }

  if (run('loading')) {
    await page.evaluate(() => window.__show('loading'));
    await page.waitForTimeout(900);
    await shot('loading-62');
    await page.evaluate(() => window.__ui.showLoading(0.9, 'WARMING UP ENGINES'));
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__ui.showLoading(0.3, 'BUILDING COURSE')); // must not move backwards
    await page.waitForTimeout(300);
    log('pct after a lower value:', await page.evaluate(() => document.querySelector('.sw-load__pct')?.textContent));
    await shot('loading-90');
    await page.evaluate(() => window.__ui.showLoading(1, 'READY TO RACE'));
    await page.waitForTimeout(450);
    await shot('loading-done');
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__show('loading'));
    await page.waitForTimeout(4900); // a tip rotation has happened by now
    await shot('loading-tip2');
  }

  if (run('pause')) {
    await page.evaluate(() => window.__show('pause'));
    await page.waitForTimeout(1000);
    await shot('pause');
    await nav('down');
    await nav('down');
    await page.waitForTimeout(250);
    await shot('pause-down2');
    await nav('down');
    await nav('down'); // QUIT TO MENU
    await clearActions();
    await nav('confirm');
    await page.waitForTimeout(350);
    await shot('pause-quit-armed');
    log('after 1st quit press:', JSON.stringify(await actions()));
    await nav('confirm');
    log('after 2nd quit press:', JSON.stringify((await actions()).filter((a) => a.startsWith('quit'))));
    // arming times out
    await page.evaluate(() => window.__show('pause'));
    await page.waitForTimeout(700);
    await nav('down');
    await nav('confirm'); // arm RESTART
    await page.waitForTimeout(3300);
    log('restart label after 3.3s:', await page.evaluate(() => document.querySelectorAll('.sw-pause__label')[1]?.textContent));
  }

  if (run('photo')) {
    await page.evaluate(() => window.__show('photo'));
    await page.waitForTimeout(900);
    await clearActions();
    await shot('photo');
    await nav('left'); // swallowed in camera mode
    log('focus after a swallowed nav:', await page.evaluate(() => document.querySelector('.sw-photo .is-focus')?.textContent?.trim()));
    await nav('morph');
    await nav('up');
    await nav('up');
    await nav('right');
    await nav('right');
    await nav('right');
    await page.waitForTimeout(250);
    await shot('photo-panel');
    await nav('up'); await nav('up'); await nav('up'); await nav('confirm'); // DEPTH OF FIELD on (EXPOSURE -> APERTURE -> FOCUS -> DOF)
    await page.waitForTimeout(250);
    log('photo actions:', JSON.stringify((await actions()).slice(-4)));
    await shot('photo-panel-dof');
    await nav('back');
    log('mode after back:', await page.evaluate(() => document.querySelector('.sw-photo')?.dataset.mode));
    // mouse orbit + wheel
    await clearActions();
    await page.mouse.move(400, 300);
    await page.mouse.down();
    await page.mouse.move(450, 280, { steps: 4 });
    await page.mouse.up();
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(100);
    log('orbit:', JSON.stringify((await actions()).slice(-6)));
    // hide UI + capture
    await page.keyboard.press('h');
    await page.waitForTimeout(500);
    await shot('photo-hidden');
    await clearActions();
    await nav('confirm');
    await page.waitForTimeout(120);
    await shot('photo-flash');
    await page.waitForTimeout(700);
    await shot('photo-toast');
    log('capture actions:', JSON.stringify(await actions()));
    await page.keyboard.press('h');
    await page.waitForTimeout(400);
    log('ui after H:', await page.evaluate(() => document.querySelector('.sw-photo')?.dataset.ui));
  }
};
