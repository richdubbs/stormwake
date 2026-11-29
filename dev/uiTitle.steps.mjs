/**
 * Scripted interaction for the title / loading / pause / photo screens (run at the viewport you want to see):
 *
 *   node scripts/smoke.mjs 'dev/ui.html?screen=title&still=1' --no-webgpu --size 1280x720 \
 *     --wait-for "window.__ready === true" --wait 400 --steps dev/uiTitle.steps.mjs
 *
 * Writes artifacts/tw-<name>-<width>.png and logs the activation / arming / photo-action checks it makes.
 * Pass `ONLY=title|loading|pause|photo` in the environment to run a single section.
 */
const only = process.env.ONLY || '';

export default async ({ page, log }) => {
  const w = page.viewportSize()?.width ?? 0;
  const shot = async (name) => { await page.screenshot({ path: `artifacts/tw-${name}-${w}.png` }); log('shot', `${name}-${w}`); };
  const actions = () => page.evaluate(() => window.__actions.slice());
  const clearActions = () => page.evaluate(() => { window.__actions.length = 0; });
  const nav = async (n) => { await page.evaluate((x) => window.__nav(x), n); await page.waitForTimeout(80); };
  const run = (k) => !only || only === k;

  if (run('title')) {
    await page.evaluate(() => window.__show('title'));
    // two different moments of the sweep (screenshots lag the poll by a few hundred ms, hence the low thresholds)
    const at = (lo) => page.waitForFunction((x) => Number(document.querySelector('.sw-title')?.dataset.sweep) > x, lo, { timeout: 14000 });
    await at(0.27);
    await shot('title-sweepA');
    await page.waitForFunction(() => Number(document.querySelector('.sw-title')?.dataset.sweep) === -1, null, { timeout: 12000 });
    await at(0.4);
    await shot('title-sweepB');
    await page.waitForFunction(() => Number(document.querySelector('.sw-title')?.dataset.sweep) === -1, null, { timeout: 12000 });
    await page.waitForTimeout(200);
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
