/**
 * Interaction + layout checks for the results / podium screen (keyboard driven, asserts on window.__actions).
 *
 *   node scripts/smoke.mjs 'dev/ui.html?screen=results&still=1' --no-webgpu --wait-for "window.__ready === true" \
 *        --steps dev/uiResults.steps.mjs [--size 1920x1080]
 *   RS_SHOTS=artifacts/res-steps node scripts/smoke.mjs ...   (also writes a few screenshots with that prefix)
 *
 * Throws on the first failed assertion (smoke reports it as a harness failure, exit code 2).
 */
const ok = (cond, msg) => { if (!cond) throw new Error(`ASSERT: ${msg}`); };

export default async ({ page, log }) => {
  const shots = process.env.RS_SHOTS || '';
  const settle = (ms = 1900) => page.waitForTimeout(ms);
  const clearLog = () => page.evaluate(() => { window.__actions.length = 0; });
  const acts = () => page.evaluate(() => window.__actions.filter((a) => !a.startsWith('uiSound')));
  // Enter emits 'confirm' then 'start' (InputManager); the screen the action navigates to may react to that 'start'.
  // So assert on the FIRST action only wherever an action leaves the results screen.
  const first = async () => (await acts())[0] ?? null;
  // park the mouse on empty water first: a pointer resting on a button would steal the default focus (hover = focus)
  const show = async (name) => { await page.mouse.move(600, 300); await page.evaluate((n) => window.__show(n), name); await clearLog(); await settle(); };
  const focused = () => page.evaluate(() => document.querySelector('.rs .sw-btn.is-focus')?.textContent?.replace(/\s+/g, ' ').trim() ?? null);
  const labels = () => page.evaluate(() => [...document.querySelectorAll('.rs .rs-actions .sw-btn')].map((b) => b.dataset.action));
  const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(160); };
  const armed = () => page.evaluate(() => document.querySelector('.rs .sw-btn.is-armed') !== null);

  // ── 1. race: layout facts ──────────────────────────────────────────────────────
  await show('results');
  ok((await focused()) === 'RACE AGAIN', `default focus is RACE AGAIN (got ${await focused()})`);
  ok(JSON.stringify(await labels()) === '["raceAgain","nextTrack","changeCraft"]', 'three race buttons in order');
  const facts = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.rs .rs-row')];
    const k = document.querySelector('.sw-stage').getBoundingClientRect().width / document.querySelector('.sw-stage').offsetWidth;
    const stageH = document.querySelector('.sw-stage').offsetHeight;
    const rowH = rows.map((r) => r.getBoundingClientRect().height / k);
    const rect = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left / k, t: b.top / k, r: b.right / k, b: b.bottom / k }; };
    const panels = ['.rs-head', '.rs-card', '.rs-table', '.rs-sum', '.rs-champ', '.rs-reward', '.rs-actions', '.rs-hints', '.rs-photo']
      .map((s) => [s, rect(s)]).filter(([, r]) => r);
    const stageW = document.querySelector('.sw-stage').offsetWidth;
    return {
      rows: rows.length, you: document.querySelectorAll('.rs .rs-row.is-you').length, rowH, stageW, stageH, panels,
      tableScroll: (() => { const t = document.querySelector('.rs-table'); return t.scrollHeight > t.clientHeight + 1; })(),
      stamp: document.querySelectorAll('.rs .rs-stamp').length,
    };
  });
  ok(facts.rows === 12, `12 standings rows (got ${facts.rows})`);
  ok(facts.you === 1, 'exactly one player row');
  ok(Math.max(...facts.rowH) <= 34.5, `row height <= 34px (max ${Math.max(...facts.rowH).toFixed(1)})`);
  ok(!facts.tableScroll, 'table does not scroll');
  ok(facts.stamp === 1, 'one medal stamp');
  const hit = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
  const gear = { l: facts.stageW - 100, r: facts.stageW, t: 0, b: 70 };
  const centre = { l: facts.stageW * 0.36, r: facts.stageW * 0.52, t: facts.stageH * 0.2, b: facts.stageH * 0.8 };
  for (const [sel, r] of facts.panels) {
    ok(!hit({ l: r.l, r: r.r, t: r.t, b: r.b }, gear), `${sel} keeps the top-right 100x70 corner free`);
    ok(!hit({ l: r.l, r: r.r, t: r.t, b: r.b }, centre), `${sel} keeps the screen centre clear`);
    ok(r.b <= facts.stageH - 8 && r.r <= facts.stageW && r.l >= 0, `${sel} inside the stage`);
  }
  log('layout ok', JSON.stringify(facts.panels.map(([s, r]) => [s, Math.round(r.l), Math.round(r.t), Math.round(r.r), Math.round(r.b)])));

  // entry choreography: every finite, non-decorative animation finishes within ~1.6 s (measured right after show())
  const timing = await page.evaluate((n) => {
    window.__show(n);
    let max = 0; let who = '';
    for (const a of document.getAnimations()) {
      const t = a.effect?.getComputedTiming();
      const target = a.effect?.target;
      if (!t || !target || !target.closest?.('.rs')) continue;
      if (t.iterations !== 1 || target.closest('.rs-confetti, .rs-reward__rays')) continue; // idle loops and confetti are decoration, not entrance
      const end = t.delay + t.duration * t.iterations;
      if (end > max) { max = end; who = `${a.animationName} @ ${String(target.className?.baseVal ?? target.className)}`; }
    }
    return { max, who };
  }, 'results-champ-won');
  ok(timing.max > 800, `entry animations are measurable (${Math.round(timing.max)}ms)`);
  ok(timing.max <= 1650, `entry choreography ends by 1.65s (longest ${Math.round(timing.max)}ms: ${timing.who})`);
  log('choreography ms', Math.round(timing.max), timing.who);
  await show('results');
  if (shots) await page.screenshot({ path: `${shots}-race.png` });

  // ── 2. race: keyboard navigation and actions ───────────────────────────────────
  await press('ArrowRight');
  ok((await focused()) === 'NEXT TRACK', `ArrowRight -> NEXT TRACK (got ${await focused()})`);
  await press('ArrowRight');
  ok((await focused()) === 'CHANGE CRAFT', 'ArrowRight -> CHANGE CRAFT');
  await press('ArrowLeft'); await press('ArrowLeft');
  ok((await focused()) === 'RACE AGAIN', 'ArrowLeft x2 -> RACE AGAIN');
  await press('Enter');
  ok((await first()) === 'raceAgain()', `Enter on RACE AGAIN fires raceAgain (got ${JSON.stringify(await acts())})`);

  await show('results');
  await press('ArrowRight'); await press('Enter');
  ok((await first()) === 'nextTrack()', `NEXT TRACK fires nextTrack (got ${JSON.stringify(await acts())})`);
  await show('results');
  await press('ArrowRight'); await press('ArrowRight'); await press('Enter');
  ok((await first()) === 'changeCraft()', `CHANGE CRAFT fires changeCraft (got ${JSON.stringify(await acts())})`);

  // one click, one action. After the first fire the screen is committed: NOTHING else may fire until the next
  // show(), not even a different button (RACE AGAIN then NEXT TRACK while the game is still rebuilding the track).
  await show('results');
  await page.evaluate(() => { const b = document.querySelector('.rs .sw-btn--primary'); b.click(); b.click(); });
  const dbl = (await acts()).filter((a) => a === 'raceAgain()').length;
  ok(dbl === 1, `double click fires once (got ${dbl})`);
  await show('results');
  await page.evaluate(() => { const [a, b] = document.querySelectorAll('.rs .rs-actions .sw-btn'); a.click(); b.click(); });
  ok(JSON.stringify(await acts()) === '["raceAgain()"]', `RACE AGAIN then NEXT TRACK: only the first fires (got ${JSON.stringify(await acts())})`);
  ok(await page.evaluate(() => document.querySelector('.rs').classList.contains('is-committed') && document.querySelector('.rs').getAttribute('aria-busy') === 'true'), 'committed state is marked busy');
  await show('results');
  ok(await page.evaluate(() => !document.querySelector('.rs').classList.contains('is-committed')), 'show() clears the committed state');

  // mouse works too
  await show('results');
  await page.click('.rs .rs-act:nth-child(2) .sw-btn');
  ok((await acts()).includes('nextTrack()'), 'mouse click on NEXT TRACK');

  // ── 3. championship in progress: Continue + arming Abandon ────────────────────
  await show('results-champ');
  ok(JSON.stringify(await labels()) === '["continueChampionship","abandonChampionship"]', 'championship buttons (no race-again row)');
  ok((await focused()) === 'CONTINUE', 'championship default focus is CONTINUE');
  const champFacts = await page.evaluate(() => ({
    rows: document.querySelectorAll('.rs .rs-crow').length,
    first: document.querySelector('.rs-crow .rs-crow__name')?.textContent,
    mine: document.querySelector('.rs-crow.is-you .rs-crow__rank')?.textContent,
    round: document.querySelector('.rs-champ__round h2')?.textContent,
  }));
  ok(champFacts.rows === 8 && champFacts.mine === '2' && champFacts.round === 'ROUND 3 / 6', `championship table (${JSON.stringify(champFacts)})`);
  await press('Enter');
  ok((await first()) === 'continueChampionship()', 'CONTINUE fires continueChampionship');

  await show('results-champ');
  await press('ArrowRight');
  ok(/^ABANDON CHAMPIONSHIP/.test((await focused()) ?? ''), `focus on abandon (got ${await focused()})`);
  // arm, then a double tap within a few ms: must stay armed and must NOT abandon
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  ok(await armed(), 'first press arms (CONFIRM?) and an immediate double tap keeps it armed');
  ok(!(await acts()).includes('abandonChampionship()'), 'double tap never abandons');
  const shownText = await page.evaluate(() => document.querySelector('.rs .sw-btn.is-armed').innerText.replace(/\s+/g, ' ').trim());
  ok(shownText === 'CONFIRM?', `armed button reads CONFIRM? (got "${shownText}")`);
  if (shots) await page.screenshot({ path: `${shots}-armed.png` });
  await page.waitForTimeout(3300);
  ok(!(await armed()), 'arming lapses after ~3 s');
  ok(!(await acts()).includes('abandonChampionship()'), 'a lapsed arm never abandons');
  await press('Enter'); // re-arm
  ok(await armed(), 're-arms after lapsing');
  await press('ArrowLeft');
  ok(!(await armed()), 'moving focus away disarms');
  await press('ArrowRight'); await press('Enter');
  ok(await armed(), 'armed again');
  await page.waitForTimeout(400);
  await press('Enter');
  const ab = (await acts()).filter((a) => a === 'abandonChampionship()').length;
  ok(ab === 1, `second press confirms: abandonChampionship fired once (got ${ab})`);

  // ── 4. championship complete: won + unlock ─────────────────────────────────────
  await show('results-champ-won');
  ok(JSON.stringify(await labels()) === '["continueChampionship"]', 'complete championship has only CONTINUE');
  const won = await page.evaluate(() => ({
    reward: document.querySelector('.rs-reward')?.className,
    head: document.querySelector('.rs-champrow__t')?.textContent,
    unlock: document.querySelector('.rs-unlock__t')?.textContent,
    sub: document.querySelector('.rs-unlock__s')?.textContent,
    mine: document.querySelector('.rs-crow.is-you .rs-crow__rank')?.textContent,
    rowsH: Math.max(...[...document.querySelectorAll('.rs .rs-row')].map((r) => r.getBoundingClientRect().height / (document.querySelector('.sw-stage').getBoundingClientRect().width / document.querySelector('.sw-stage').offsetWidth))),
    bottoms: ['.rs-champ', '.rs-reward', '.rs-actions'].map((s) => { const k = document.querySelector('.sw-stage').getBoundingClientRect().width / document.querySelector('.sw-stage').offsetWidth; const b = document.querySelector(s).getBoundingClientRect(); return [s, b.top / k, b.bottom / k]; }),
  }));
  ok(won.reward.includes('is-champion'), 'champion reward panel');
  ok(won.head === 'CHAMPION', 'CHAMPION headline');
  ok(won.unlock === 'APEX PHANTOM UNLOCKED' && won.sub.includes('IRIDESCENT GOLD CHAMPION LIVERY'), `unlock notice text (${won.unlock} / ${won.sub})`);
  ok(won.mine === '1', 'winner is ranked first');
  ok(won.rowsH <= 34.5, 'row height <= 34px in championship layout');
  const rewardBox = won.bottoms.find(([s]) => s === '.rs-reward');
  const actionsBox = won.bottoms.find(([s]) => s === '.rs-actions');
  ok(rewardBox[2] <= actionsBox[1] - 4, `reward panel clears the buttons (${rewardBox[2].toFixed(0)} vs ${actionsBox[1].toFixed(0)})`);
  if (shots) await page.screenshot({ path: `${shots}-champ-won.png` });
  await press('Enter');
  ok((await first()) === 'continueChampionship()', 'CONTINUE after the final round');

  // ── 5. the other states ────────────────────────────────────────────────────────
  await show('results-failed');
  const failed = await page.evaluate(() => ({
    kind: document.querySelector('.rs')?.dataset.kind, h1: document.querySelector('.rs-h1')?.textContent,
    pos: document.querySelector('.rs-pos__num')?.textContent, dnf: document.querySelectorAll('.rs-row.is-dnf').length,
    stamp: document.querySelectorAll('.rs-stamp').length,
  }));
  ok(failed.kind === 'failed' && failed.h1 === 'TIME EXTENDED FAIL — RACE OVER!', 'failed header');
  ok(failed.pos === 'DNF' && failed.dnf === 1 && failed.stamp === 0, 'failed: DNF position, one DNF row, no medal');

  await show('results-photo');
  ok(await page.evaluate(() => document.querySelector('.rs-photo__t')?.textContent === 'PHOTO FINISH'), 'photo finish banner');

  await show('results-slalom');
  const slalom = await page.evaluate(() => ({
    h1: document.querySelector('.rs-h1')?.textContent, table: document.querySelectorAll('.rs-table').length,
    text: document.querySelector('.rs-sum')?.textContent ?? '', stamp: document.querySelectorAll('.rs-stamp').length,
    pips: document.querySelectorAll('.rs-gauge i').length, miss: document.querySelectorAll('.rs-gauge i.is-miss').length,
  }));
  ok(slalom.h1 === 'RING SLALOM COMPLETE' && slalom.table === 0, 'slalom: header and no table');
  ok(slalom.text.includes('+5.0s') && slalom.text.includes('28 / 30') && slalom.text.includes('NEW BEST'), `slalom summary (${slalom.text})`);
  ok(!slalom.text.includes('MEDAL'), 'slalom: the medal is not repeated in the summary');
  ok(slalom.pips === 30 && slalom.miss === 2 && slalom.stamp === 1, 'slalom: ring gauge and medal stamp');
  const once = await page.evaluate(() => {
    const all = document.querySelector('.rs').textContent;
    const count = (w) => all.split(w).length - 1;
    return { finalTime: count('FINAL TIME'), silver: count('SILVER'), medalText: document.querySelector('.rs-solo__medal')?.textContent };
  });
  ok(once.finalTime === 1 && once.silver === 1 && once.medalText === 'SILVER', `solo: final time and medal each shown once (${JSON.stringify(once)})`);
  if (shots) await page.screenshot({ path: `${shots}-slalom.png` });

  await show('results-p5');
  ok(await page.evaluate(() => document.querySelectorAll('.rs-stamp').length === 0 && document.querySelector('.rs-nomedal') !== null), 'no medal for 5th');

  // ── 6. legibility on a dark and a blown-out backdrop ──────────────────────────
  await show('results');
  await page.evaluate(() => { document.querySelector('#app canvas').style.filter = 'brightness(.3) saturate(.5)'; });
  if (shots) await page.screenshot({ path: `${shots}-dark.png` });
  await page.evaluate(() => { document.querySelector('#app canvas').style.filter = 'brightness(1.9) saturate(.4)'; });
  if (shots) await page.screenshot({ path: `${shots}-bright.png` });
  await page.evaluate(() => { document.querySelector('#app canvas').style.filter = ''; });

  // ── 7. re-show / hide / dispose are clean ─────────────────────────────────────
  await show('results-champ');
  await press('ArrowRight'); await press('Enter'); // armed, timer running
  await page.evaluate(() => window.__show('title')); // hide() while armed must clear the timer
  await page.waitForTimeout(3300);
  await page.evaluate(() => window.__ui.dispose());
  log('all results checks passed');
};
