// Fast-forwards autopilot races on both tracks (sim only) and reports progress, lap times and phase.
export default async function ({ page, log }) {
  await page.waitForFunction('window.__ready === true && window.__sw', null, { timeout: 240000 });
  for (const track of (process.env.PLAY_TRACKS || 'solaris,ironvale').split(',')) {
    const mode = process.env.PLAY_MODE || 'arcade';
    const t0 = Date.now();
    await page.evaluate(`window.__sw.race('${track}', '${mode}', 'valkyrie', true)`);
    log(`${track}/${mode} loaded in ${Date.now() - t0} ms`);
    let phase = 'countdown';
    for (let i = 0; i < 40 && phase !== 'finished' && phase !== 'failed'; i++) {
      phase = await page.evaluate('window.__sw.fastForward(15)');
      const s = await page.evaluate('window.__sw.snapshot()');
      log(`${track} t=${s.time} ${phase} lap ${s.lap} pos ${s.position} ${s.speedKt}kt mainS ${s.mainS} br ${s.branch} clock ${s.clock} finite ${s.finite}`);
    }
    log(`${track} END phase=${phase}`);
  }
}
