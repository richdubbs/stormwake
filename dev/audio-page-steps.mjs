/**
 * Drives dev/audio.html in headless Chrome (use with scripts/smoke.mjs --steps).
 *
 *   node scripts/smoke.mjs dev/audio.html --no-webgpu --wait-for "window.__ready === true" \
 *     --steps dev/audio-page-steps.mjs --out artifacts/audio-page.png --timeout 240000
 *
 * Clicks Start, waits for audio.ready, then presses a representative button from every section (engine scripts,
 * rivals, ambience, music states, announcer cues, UI sounds, SFX at every position, events), checks the audio
 * system's own stats (no worklet errors, sounds accepted) and the level meter (non-silent output), and saves
 * artifacts/audio-page-full.png. It cannot judge how anything SOUNDS.
 *
 * Env: STEPS_FAST=1 shortens the waits. The script never throws on a failed expectation: it logs `FAIL ...` lines and
 * sets the process exit code through the final `FAILURES` line so the smoke output stays readable.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export default async function steps({ page, log }) {
  const fast = !!process.env.STEPS_FAST;
  const failures = [];
  const check = (cond, msg) => { if (!cond) { failures.push(msg); log('FAIL', msg); } else log('ok  ', msg); };
  const pause = (ms) => page.waitForTimeout(fast ? Math.min(ms, 300) : ms);
  const act = (id) => page.locator(`[data-act="${id}"]`).first();
  const click = async (id, wait = 120) => {
    const l = act(id);
    if ((await l.count()) === 0) { failures.push(`missing button ${id}`); log('FAIL', `missing control data-act=${id}`); return; }
    await l.click({ timeout: 5000 });
    await pause(wait);
  };
  const stats = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__audio.stats)));
  const S = (key) => page.evaluate((k) => window.__page.S[k], key);
  const shot = async (name, full) => {
    mkdirSync(resolve('artifacts'), { recursive: true });
    await page.screenshot({ path: resolve('artifacts', name), fullPage: !!full });
    log('screenshot', name);
  };

  // ───────── 1. Start ─────────
  check(await page.evaluate(() => window.__ready === true), 'window.__ready is set before Start');
  check(await page.evaluate(() => !!window.__audio && !!window.__bus), 'window.__audio / window.__bus exposed');
  check((await page.locator('button[data-act^="sfx:"]').count()) >= 55, 'SFX bank has a button per catalog id');
  check((await page.locator('button[data-act^="cue:"]').count()) === 18, 'announcer has 18 cue buttons');
  check((await page.locator('button[data-act^="ev:"]').count()) >= 80, 'event section has a button per event example');
  await click('start', 50);
  const ready = await page.waitForFunction(() => window.__audio.ready === true, null, { timeout: fast ? 30000 : 90000, polling: 200 }).then(() => true, () => false);
  let st = await stats();
  log('stats after Start', JSON.stringify(st));
  if (!ready) {
    log('WARN', 'audio.ready never became true (DSP modules not landed, or unlock failed): only layout / no-throw checks follow');
    log('page log head', JSON.stringify(await page.evaluate(() => window.__page.log.slice(0, 6))));
  }
  check(ready, 'audio.ready after Start');
  if (ready) {
    check(st.sampleRate > 0, `sample rate ${st.sampleRate}`);
    log('worklets', JSON.stringify(st.worklets), `bank ${st.bankSounds} sounds in ${st.bankRenderMs.toFixed(0)} ms`);
    check(st.worklets.engine && st.worklets.limiter, 'engine + limiter worklets loaded');
    check(await page.evaluate(() => window.__audio.context.state) === 'running', 'AudioContext is running');
  }
  await pause(800);
  const m0 = await page.evaluate(() => ({ ...window.__meter }));
  log('meter at idle', `peakMax ${m0.peakMax.toFixed(4)} rmsMax ${m0.rmsMax.toFixed(4)}`);
  if (ready) check(m0.peakMax > 1e-4, 'level meter sees the idle engine (non-silent output)');

  // ───────── 2. Mix ─────────
  await act('mix:master').fill('0.6');
  await act('mix:master').fill('0.8');
  await click('pause', 400);
  check((await stats()).paused === true, 'Pause toggle -> stats.paused');
  await click('pause', 400);
  check((await stats()).paused === false, 'Resume');

  // ───────── 3. Player engine ─────────
  for (const cls of ['novice', 'expert', 'pro']) {
    await act('sel:cls').selectOption(cls);
    await pause(200);
  }
  await act('ctl:rpm').fill('4500'); await act('ctl:throttle').fill('0.7'); await act('ctl:speed01').fill('0.5');
  await act('ctl:steer').fill('0.5'); await act('ctl:immersion').fill('0.8');
  await pause(300);
  check(Math.abs((await S('rpm')) - 4500) < 1, 'rpm slider drives the frame state');
  await act('chk:airborne').check(); await pause(400); await act('chk:airborne').uncheck();
  await act('chk:inWater').uncheck(); await pause(300); await act('chk:inWater').check();
  await act('ctl:rpm').fill('900'); await act('ctl:throttle').fill('0'); await act('ctl:speed01').fill('0'); await act('ctl:steer').fill('0'); await act('ctl:immersion').fill('1');

  await click('rev-sweep', fast ? 300 : 3100);
  const midRpm = await S('rpm');
  if (!fast) check(midRpm > 6000, `rev sweep midpoint rpm ${Math.round(midRpm)}`);
  await page.waitForTimeout(fast ? 6200 : 3300);
  check((await S('rpm')) < 1000, 'rev sweep returns to idle');
  let before = (await stats()).sfxPlayed;
  for (const k of [0, 1, 2]) { await click(`land-${k}`, fast ? 400 : 2900); }
  if (fast) await page.waitForTimeout(2200);
  st = await stats();
  if (ready) check(st.sfxPlayed - before >= 3, `launch/land scripts played sfx (+${st.sfxPlayed - before})`);
  await click('overdrive-pulse', 900);
  check(await S('overdrive'), 'Overdrive pulse sets overdrive');
  await click('music:race', 100);
  await pause(fast ? 300 : 1800);
  await click('slam', 300);
  await click('trigger-slam', 300);
  await page.waitForTimeout(2600);
  check(!(await S('overdrive')), 'Overdrive pulse ends');

  // ───────── 4. Rivals ─────────
  await act('sel:rivalCls').selectOption('expert');
  await click('rival-add'); await click('rival-add'); await click('rival-add');
  await pause(600);
  st = await stats();
  check((await page.locator('tbody tr:not([hidden])').count()) === 3, 'three rival rows visible');
  if (ready) check(st.rivalVoices === 3, `3 rivals voiced (stats.rivalVoices=${st.rivalVoices})`);
  await click('rival-clear', 400);
  await click('rival-passby', fast ? 300 : 3200);
  st = await stats();
  if (ready) check(st.rivalVoices >= 1, `pass-by rival is voiced (${st.rivalVoices})`);
  await pause(fast ? 300 : 3200);
  await click('rival-pack', fast ? 300 : 2000);
  st = await stats();
  log('pack', `active rival rows ${await page.locator('tbody tr:not([hidden])').count()}, voiced ${st.rivalVoices}`);
  if (ready) check(st.rivalVoices === 6, `pack of 6: engine voices ${st.rivalVoices}`);
  for (let i = 0; i < 6; i++) await click('rival-add', 30); // 12 total: slots cap at 11, the engine caps at 6 voices
  await pause(500);
  st = await stats();
  check((await page.locator('tbody tr:not([hidden])').count()) === 11, 'rival table caps at 11 rows');
  if (ready) check(st.rivalVoices <= 6, `never more than 6 rival voices (${st.rivalVoices})`);
  await shot('audio-page-rivals.png');
  await click('rival-clear', 300);

  // ───────── 5. Ambience ─────────
  await act('ctl:rain').fill('0.9'); await act('ctl:inTunnel').fill('0.8'); await act('ctl:waterfall').fill('0.7');
  await pause(fast ? 300 : 1500);
  await act('sel:waterfall-emitter').selectOption('world'); await pause(300); await act('sel:waterfall-emitter').selectOption('float');
  await act('ctl:lightning').fill('0.95');
  await click('lightning', 300);
  await act('ctl:lightning').fill('0.3');
  await click('lightning', 300);
  await click('tunnel-pass', 300); await click('waterfall-approach', 300);
  await click('stop-scripts', 400);
  check((await S('rain')) === 0 && (await S('inTunnel')) === 0, 'Stop scripts resets ambience + engine');

  // ───────── 6. Music ─────────
  for (const m of ['title', 'race', 'intense', 'final', 'results', 'off']) {
    await click(`music:${m}`, fast ? 150 : 500);
    st = await stats();
    check(st.musicState === m, `music ${m} requested (stats.musicState=${st.musicState})`);
    check(await act(`music:${m}`).evaluate((el) => el.classList.contains('on')), `music ${m} button highlighted`);
  }
  await click('music:race', 150);
  await act('chk:overdrive').first().check();
  await pause(fast ? 300 : 800);
  st = await stats();
  log('music layering', `requested ${st.musicState}, applied ${st.musicApplied}`);
  if (ready && st.worklets.music) check(st.musicApplied === 'intense', 'Overdrive lifts race to intense');
  await act('chk:overdrive').first().uncheck();
  await click('music:off', 100);

  // ───────── 7. Announcer ─────────
  const cues = ['stormwake', 'chooseCraft', 'outOfMind', 'three', 'two', 'one', 'go', 'superStart', 'overdrive', 'checkpoint', 'megaAir',
    'secretShortcut', 'aegisSmash', 'finalLap', 'firstPlace', 'photoFinish', 'newRecord', 'raceOver'];
  before = (await stats()).cuesPlayed;
  for (const c of cues.slice(0, 4)) await click(`cue:${c}`, fast ? 200 : 1300);
  for (const c of cues.slice(4)) await click(`cue:${c}`, 20); // fire the rest back to back: exercises the queue
  await pause(fast ? 500 : 4000);
  st = await stats();
  if (ready) check(st.cuesPlayed > before, `announcer played cues (+${st.cuesPlayed - before}, dropped ${st.cuesDropped}, queued ${st.cuesQueued})`);
  await click('countdown', fast ? 600 : 4300);
  await click('spam-test', fast ? 600 : 3000);
  st = await stats();
  log('spam test', `played ${st.cuesPlayed}, dropped ${st.cuesDropped}, queued ${st.cuesQueued}`);
  await act('sel:announcer-mode').selectOption('speech'); await pause(200);
  check((await page.evaluate(() => window.__audio.announcerMode)) === 'speech', 'setAnnouncerMode(speech)');
  await act('sel:announcer-mode').selectOption('synth'); await pause(200);

  // ───────── 8. UI sounds ─────────
  before = (await stats()).sfxPlayed;
  for (const k of ['move', 'select', 'back', 'lock', 'tick']) await click(`ui:${k}`, 150);
  st = await stats();
  if (ready) check(st.sfxPlayed - before >= 4, `UI sounds played (+${st.sfxPlayed - before})`);

  // ───────── 9. SFX bank ─────────
  const positions = await page.locator('[data-act="sel:sfx-pos"] option').evaluateAll((os) => os.map((o) => o.value));
  log('positions', positions.join(' | '));
  const rejectedBefore = (await stats()).sfxRejected;
  before = (await stats()).sfxPlayed;
  for (const p of positions) {
    await act('sel:sfx-pos').selectOption(p);
    for (const id of ['land_heavy', 'explosion_big', 'pickup_gold', 'klaxon_wail']) await click(`sfx:${id}`, 120);
    await pause(fast ? 100 : 400);
  }
  await act('sel:sfx-pos').selectOption(positions[0]);
  await act('ctl:sfxRate').fill('1.4'); await click('sfx:ring_chime', 100); await act('ctl:sfxRate').fill('1');
  await click('sfx:loop_rain', 100); // a bed: plays once
  st = await stats();
  if (ready) check(st.sfxPlayed - before >= 15, `SFX bank buttons played (+${st.sfxPlayed - before}, rejected +${st.sfxRejected - rejectedBefore})`);
  const allSfx = await page.locator('button[data-act^="sfx:"]').evaluateAll((bs) => bs.map((b) => b.dataset.act.slice(4)));
  log('sfx ids', `${allSfx.length} buttons`);
  // sweep EVERY button once, paced so voice limits / min gaps do not hide a missing buffer
  if (ready) {
    await st_bankComplete(page, 60000);
    const rej0 = (await stats()).sfxRejected, ok0 = (await stats()).sfxPlayed;
    await act('sel:sfx-pos').selectOption(positions[0]);
    for (const id of allSfx) { if (id === 'ir_tunnel') continue; await act(`sfx:${id}`).click(); await page.waitForTimeout(fast ? 25 : 90); }
    const s2 = await stats();
    log('every sfx once', `played +${s2.sfxPlayed - ok0}, rejected +${s2.sfxRejected - rej0} of ${allSfx.length - 1}`);
    check(s2.sfxRejected - rej0 <= 3, 'at most a few rejects when pressing every SFX button');
  }
  await pause(500);
  await click('sfx-seq-tonal', 600);
  await click('sfx-seq-stop-tonal', 200);
  await click('sfx-seq-physical', 600);
  await click('sfx-seq-stop-physical', 200);

  // ───────── 10. Events ─────────
  const evs = ['slam-0-9', 'slam-rival', 'launch', 'launch-rival', 'land-clean', 'land-heavy', 'land-nosedive', 'land-heavy-rival', 'wakejump', 'wakejump-rival',
    'megaair-38-m', 'overdrive-on', 'overdrive-off', 'vault-low-hop', 'vault-apex', 'vault-dive', 'vault-double', 'vault-emergency', 'vault-apex-rival',
    'pickup-blue', 'pickup-crimson', 'pickup-gold', 'ring-combo-1', 'ring-combo-8', 'ring-miss', 'callout-cyan', 'callout-gold', 'callout-crimson', 'callout-white',
    'wall-scrape-0-15', 'wall-soft-0-45', 'wall-hard-0-9', 'wall-hard-rival', 'boat-0-35', 'boat-0-9', 'boat-rival-vs-rival', 'aegis-smash-player-rams',
    'aegis-rival-rams-player', 'break-wood', 'break-clean-shatter', 'explode-small', 'explode-big', 'splash-5-m', 'splash-14-m-far',
    'bridge-triggered', 'bridge-impact', 'barge-triggered', 'barge-impact', 'gate-opened', 'gate-closed', 'lightning-0-95',
    'countdown-3', 'countdown-2', 'countdown-1', 'countdown-go', 'race-start', 'superstart-good', 'superstart-super', 'checkpoint', 'lap-2', 'finallap',
    'finish-1st', 'finish-4th', 'shortcut', 'timeout', 'reset', 'race-over-completed', 'race-over-failed'];
  before = (await stats()).sfxPlayed;
  const logBefore = await page.evaluate(() => window.__page.log.length);
  for (const e of evs) await click(`ev:${e}`, fast ? 60 : 160);
  st = await stats();
  if (ready) check(st.sfxPlayed - before >= 30, `events produced sound triggers (+${st.sfxPlayed - before}, rejected ${st.sfxRejected})`);
  const evLogged = (await page.evaluate(() => window.__page.log.filter((l) => / event /.test(l)).length));
  check(evLogged >= evs.length, `every event button was logged (${evLogged} event lines)`);
  await click('ev:ring-staircase-1-12-script', fast ? 400 : 2400);
  await click('ev:bridge-sequence-script', fast ? 300 : 3200);
  await click('ev:barge-sequence-script', fast ? 300 : 3200);
  void logBefore;

  // ───────── demo lap ─────────
  await click('demo', fast ? 500 : 6000);
  log('demo', `rpm ${Math.round(await S('rpm'))}`);
  await pause(fast ? 200 : 4000);
  await click('stop-scripts', 300);
  await click('music:off', 100);

  // ───────── verdict ─────────
  const m1 = await page.evaluate(() => ({ ...window.__meter }));
  st = await stats();
  log('final stats', JSON.stringify(st));
  log('meter', `peakMax ${m1.peakMax.toFixed(3)} (${(20 * Math.log10(Math.max(1e-6, m1.peakMax))).toFixed(1)} dBFS), rmsMax ${m1.rmsMax.toFixed(3)}, clip events ${m1.clips}`);
  if (ready) {
    check(st.workletErrors === 0, `no AudioWorklet processor errors (${st.workletErrors})`);
    check(m1.peakMax > 0.01, 'level meter saw real signal during the run');
    if (m1.clips > 0) log('WARN', `output exceeded 0.97 peak ${m1.clips} time(s)`);
  }
  const pageErrors = await page.evaluate(() => window.__page.log.filter((l) => / ERR /.test(l)));
  check(pageErrors.length === 0, `no page-level errors in the on-page log ${pageErrors.length ? JSON.stringify(pageErrors.slice(0, 3)) : ''}`);
  await shot('audio-page-after.png');
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('audio-page-full.png', true);
  log('FAILURES', String(failures.length), failures.join(' | '));
}

async function st_bankComplete(page, timeout) {
  await page.waitForFunction(() => window.__audio.stats.bankComplete === true, null, { timeout, polling: 250 }).catch(() => {});
}
