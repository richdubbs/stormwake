/**
 * Several screenshots from one browser session, for scripts/smoke.mjs --steps.
 * The page must be loaded with freeze=1. VFX_SHOTS is a JSON array; each entry may have:
 *   name (required), burst, bi (intensity), age (seconds simulated after it), cam, clear (default
 *   true), step (seconds to simulate before the burst), eval (JS run first), out dir is artifacts/.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export default async function shots({ page, log }) {
  const list = JSON.parse(process.env.VFX_SHOTS ?? '[]');
  mkdirSync(resolve('artifacts'), { recursive: true });
  for (const shot of list) {
    const info = await page.evaluate(async (s) => {
      const api = window.__api;
      if (s.eval) await (0, eval)(s.eval);
      if (s.cam) api.setCamera(s.cam);
      if (s.clear !== false) window.__vfx.clear();
      if (s.step) api.step(s.step);
      if (s.burst) {
        api.step(1 / 60);
        api.burst(s.burst, s.bi ?? 1);
      }
      if (s.age) api.step(s.age);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await new Promise((r) => setTimeout(r, 120));
      return window.__stats;
    }, shot);
    const path = resolve('artifacts', `${shot.name}.png`);
    await page.screenshot({ path });
    log(shot.name, `vfxDraws=${info.drawCalls}`, `dropped=${info.dropped}`);
  }
}
