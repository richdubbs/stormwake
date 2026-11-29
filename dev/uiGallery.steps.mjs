// Screenshot every UI screen and HUD state.
//   UI_SHOTS=artifacts/ui-1080 node scripts/smoke.mjs 'dev/ui.html?still=1&unlocked=0' --no-webgpu --size 1920x1080 \
//        --wait-for "window.__ready === true" --steps dev/uiGallery.steps.mjs
// UI_ONLY=title,hud-racing limits the list. Entry animations are allowed to finish before each shot.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const SCREENS = [
  'title', 'loading', 'track', 'track-ironvale', 'track-locked', 'track-slalom', 'track-champ',
  'boat', 'boat-valkyrie', 'boat-morph', 'boat-phantom', 'pause', 'settings', 'photo',
  'results', 'results-p5', 'results-failed', 'results-photo', 'results-slalom', 'results-champ', 'results-champ-won',
  'hud-racing', 'hud-lowtime', 'hud-extended', 'hud-overdrive', 'hud-overspeed', 'hud-countdown3', 'hud-countdown2',
  'hud-countdown1', 'hud-go', 'hud-slalom', 'hud-gauntlet', 'hud-slipstream', 'hud-airborne', 'hud-finalLap', 'hud-first', 'hud-noclock',
  'notice', // last: the toast lives for 6 s and would sit over later shots
];

export default async function run({ page, log }) {
  const dir = resolve(process.env.UI_SHOTS ?? 'artifacts/ui');
  mkdirSync(dir, { recursive: true });
  const only = process.env.UI_ONLY ? process.env.UI_ONLY.split(',') : null;
  for (const name of SCREENS) {
    if (only && !only.includes(name)) continue;
    await page.evaluate((n) => window.__show(n), name);
    const settle = name.startsWith('results') ? 2400 : name.startsWith('hud-') ? 700 : name === 'title' ? 900 : 900;
    await page.waitForTimeout(settle);
    await page.screenshot({ path: `${dir}/${name}.png` });
    log('shot', name);
  }
}
