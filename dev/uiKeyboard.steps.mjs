// Drive the whole menu flow with the REAL keyboard (InputManager menu context -> ui.navigate) and assert the
// UIActions that fire. Run:
//   node scripts/smoke.mjs 'dev/ui.html?still=1' --no-webgpu --wait-for "window.__ready === true" --steps dev/uiKeyboard.steps.mjs
export default async function run({ page, log }) {
  const fails = [];
  const press = async (k, wait = 140) => { await page.keyboard.press(k); await page.waitForTimeout(wait); };
  const actions = () => page.evaluate(() => window.__actions.slice());
  const screen = () => page.evaluate(() => window.__ui.screen);
  const expect = (cond, msg) => { if (!cond) { fails.push(msg); log('FAIL', msg); } else log('ok  ', msg); };
  const has = (list, prefix) => list.some((l) => l.startsWith(prefix));

  await page.evaluate(() => window.__show('title'));
  await page.waitForTimeout(500);
  expect((await screen()) === 'title', 'title shown');
  await press('Enter', 400);
  let a = await actions();
  expect(a.filter((l) => l.startsWith('start(')).length === 1, 'Enter on title calls start() exactly once (InputManager emits confirm AND start)');
  expect((await screen()) === 'trackSelect', 'harness moved to track select');

  // tabs with E / Q, carousel with arrows
  await press('KeyE');
  await press('KeyE');
  await press('KeyQ');
  await press('ArrowRight');
  a = await actions();
  expect(has(a, 'hoverTrack(ironvale'), 'ArrowRight hovers Ironvale');
  await press('ArrowRight');
  await press('Enter');
  a = await actions();
  expect(!has(a, 'confirmTrack(frostmaw'), 'locked Frostmaw cannot be confirmed');
  await press('ArrowLeft');
  await press('Enter', 400);
  a = await actions();
  expect(has(a, 'confirmTrack(ironvale'), 'Enter confirms playable Ironvale');
  expect((await screen()) === 'boatSelect', 'boat select shown');

  // boat select: roster, livery, morph preview, locked Phantom, confirm
  for (let i = 0; i < 3; i++) await press('ArrowRight', 90);
  await press('KeyE');
  await press('KeyT');
  a = await actions();
  expect(has(a, 'previewMorph(true'), 'T toggles Overdrive preview on');
  for (let i = 0; i < 5; i++) await press('ArrowRight', 90);
  await press('Enter');
  a = await actions();
  expect(!has(a, 'confirmBoat(phantom'), 'locked Apex Phantom cannot be confirmed');
  await press('ArrowLeft');
  await press('Enter', 600);
  a = await actions();
  expect(has(a, 'confirmBoat('), 'Enter confirms a craft');
  await page.waitForTimeout(1800);
  expect((await screen()) === 'hud', 'loading finished into the HUD');

  // pause, settings, resume
  await press('Escape', 300);
  expect((await screen()) === 'pause', 'Esc pauses');
  await press('KeyO', 500);
  expect(await page.evaluate(() => document.querySelector('.sw-drawer')?.dataset.open === 'true'), 'O opens settings');
  await press('Escape', 500);
  expect(await page.evaluate(() => document.querySelector('.sw-drawer')?.dataset.open !== 'true'), 'Esc closes settings');
  expect((await screen()) === 'pause', 'still paused after closing settings');
  await press('Escape', 300);
  a = await actions();
  expect(has(a, 'resume('), 'Esc on pause resumes');

  if (fails.length) throw new Error(`${fails.length} keyboard-flow check(s) failed:\n  ${fails.join('\n  ')}`);
}
