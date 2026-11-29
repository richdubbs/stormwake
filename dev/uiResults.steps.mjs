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

  // ── 5b. fit checks: no clipped text, nothing under 13px, YOU row inside its panel ──────────────
  const fitReport = () => page.evaluate(() => {
    const k = document.querySelector('.sw-stage').getBoundingClientRect().width / document.querySelector('.sw-stage').offsetWidth;
    const clipped = [];
    for (const e of document.querySelectorAll('.rs .rs-name, .rs .rs-c-craft, .rs .rs-c-lap, .rs .rs-c-time, .rs .rs-c-gap, .rs .rs-crow__pts, .rs .rs-time, .rs .rs-cmp__v, .rs .rs-new, .rs .rs-flare')) {
      if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible') clipped.push(`${e.className}:${e.textContent}:${e.scrollWidth}>${e.clientWidth}`);
    }
    const small = [];
    const walker = document.createTreeWalker(document.querySelector('.rs'), NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.trim()) continue;
      const el = n.parentElement;
      if (el.closest('svg')) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 13) small.push(`${n.data.trim().slice(0, 24)}@${fs}`);
    }
    const you = document.querySelector('.rs-row.is-you');
    const table = document.querySelector('.rs-table');
    const youGap = you && table ? (table.getBoundingClientRect().right - you.getBoundingClientRect().right) / k : 99;
    const card = document.querySelector('.rs-card')?.getBoundingClientRect();
    const badge = document.querySelector('.rs-card .rs-new')?.getBoundingClientRect();
    const cardEdge = card && badge ? (card.right - badge.right) / k : 99;
    // anything that sticks out of the card, the table or the champ panel on the right
    const overflow = [];
    for (const [sel, inner] of [['.rs-card', '.rs-card *'], ['.rs-table', '.rs-table *'], ['.rs-champ', '.rs-champ *'], ['.rs-sum', '.rs-sum *'], ['.rs-reward', '.rs-reward *']]) {
      const host = document.querySelector(sel);
      if (!host) continue;
      const hb = host.getBoundingClientRect();
      for (const e of host.querySelectorAll('*')) {
        if (e.closest('svg, .rs-confetti, .rs-reward__rays, .rs-stamp, .rs-unlock__lock')) continue;
        const b = e.getBoundingClientRect();
        if (b.width > 0 && b.right > hb.right + 0.5) overflow.push(`${sel} > ${e.className || e.tagName}:${(e.textContent || '').slice(0, 14)} +${((b.right - hb.right) / k).toFixed(1)}`);
      }
    }
    return { clipped, small, youGap, cardEdge, overflow: overflow.slice(0, 6) };
  });
  const checkFit = async (label) => {
    const f = await fitReport();
    ok(f.clipped.length === 0, `${label}: no clipped text (${f.clipped.join(' | ')})`);
    ok(f.small.length === 0, `${label}: no text under 13px (${f.small.join(' | ')})`);
    ok(f.youGap >= 3, `${label}: YOU row stays inside the table panel (gap ${f.youGap.toFixed(1)}px)`);
    ok(f.cardEdge >= 6, `${label}: NEW BEST badge stays inside the card (gap ${f.cardEdge.toFixed(1)}px)`);
    ok(f.overflow.length === 0, `${label}: nothing sticks out of its panel (${f.overflow.join(' | ')})`);
  };
  for (const name of ['results', 'results-p5', 'results-failed', 'results-photo', 'results-slalom', 'results-champ', 'results-champ-won']) {
    await show(name);
    await checkFit(name);
  }

  // hand-made data: bad position, lone boat, failed solo, 12 pilots + extras, marathon times, huge gaps
  const edge = async (label, build) => {
    await page.mouse.move(600, 300);
    await page.evaluate(async (src) => {
      const m = await import('/src/ui/fixtures.ts');
      new Function('m', 'ui', `return (${src})(m, ui)`)(m, window.__ui);
    }, build.toString());
    await settle();
    await checkFit(label);
  };
  const text = (sel) => page.evaluate((q) => document.querySelector(q)?.textContent ?? null, sel);
  const allText = () => page.evaluate(() => document.querySelector('.rs').textContent);

  await edge('NaN position', (m, ui) => { const r = m.fakeResults({ position: 5, medal: null }); r.position = NaN; ui.showResults(r, null, { newLap: false, newTotal: false }); });
  ok(!(await allText()).includes('NaN') && (await text('.rs-pos__num')) === '—', 'NaN position renders a dash, never "NaNTH"');
  await edge('lone boat', (m, ui) => { const r = m.fakeResults({ position: 1 }); r.standings = r.standings.slice(0, 1); r.config.opponents = 0; ui.showResults(r, null, { newLap: false, newTotal: true }); });
  ok((await text('.rs-of')) === 'SOLO RUN' && !(await allText()).includes('OF 1 RACERS'), 'one boat reads SOLO RUN');
  await edge('failed slalom', (m, ui) => ui.showResults(m.fakeResults({ mode: 'slalom', failed: true, medal: null }), null, { newLap: false, newTotal: false }));
  ok(await page.evaluate(() => document.querySelector('.rs-solo.is-empty .rs-nomedal') !== null && document.querySelector('.rs-sum__row--final')?.textContent.includes('DNF')), 'failed solo: roomy NO MEDAL card and a DNF time');
  await edge('position 12', (m, ui) => ui.showResults(m.fakeResults({ position: 12, medal: null }), null, { newLap: false, newTotal: false }));
  ok((await text('.rs-pos__num')) === '12' && (await text('.rs-pos__suf')) === 'TH', 'position 12 reads 12TH');
  await edge('59:59.999', (m, ui) => {
    const r = m.fakeResults({ position: 1 });
    r.totalTime = 3599.999; r.standings[0].totalTime = 3599.999; r.standings[0].bestLap = 700.5; r.bestLap = 700.5;
    r.standings[10].gap = 2659.4; r.standings[11].totalTime = 0; r.standings[11].gap = 2999.9;
    ui.showResults(r, null, { newLap: true, newTotal: true });
  });
  ok((await text('.rs-card .rs-time')) === '59:59.999', 'card keeps full precision for a 59:59.999 time');
  const marathon = await page.evaluate(() => [...document.querySelectorAll('.rs-c-gap')].map((e) => e.textContent));
  ok(marathon.includes('+44:19') && marathon.includes('~+50:00'.replace('50:00', '49:59')), `marathon gaps stay short (${marathon.join(' ')})`);
  await edge('59:59.999 champ', (m, ui) => {
    const r = m.fakeResults({ position: 1 }); r.totalTime = 3599.999; r.standings[0].totalTime = 3599.999;
    ui.showResults(r, m.fakeChampionship(), { newLap: true, newTotal: true });
  });
  await edge('16 pilots', (m, ui) => {
    const c = m.fakeChampionship();
    c.table = Array.from({ length: 16 }, (_, i) => ({ pilot: i === 14 ? 'YOU' : `PILOT${i + 1}`, points: 90 - i * 4, isPlayer: i === 14 }));
    ui.showResults(m.fakeResults({ position: 9, medal: null }), c, { newLap: false, newTotal: false });
  });
  const big = await page.evaluate(() => ({
    more: [...document.querySelectorAll('.rs-crow--more')].map((e) => e.textContent),
    mine: document.querySelector('.rs-crow.is-you .rs-crow__rank')?.textContent,
    lines: document.querySelectorAll('.rs-champ .rs-crow').length,
    bottom: document.querySelector('.rs-champ').getBoundingClientRect().bottom / (document.querySelector('.sw-stage').getBoundingClientRect().width / document.querySelector('.sw-stage').offsetWidth),
    stageH: document.querySelector('.sw-stage').offsetHeight,
  }));
  ok(big.more.length === 2 && big.more.join('|') === '… 5 more|… 1 more' && big.mine === '15' && big.lines === 12, `16-pilot table: marked gaps, real rank (${JSON.stringify(big)})`);
  ok(big.bottom <= big.stageH - 16, `16-pilot table stays on screen (bottom ${big.bottom.toFixed(0)} of ${big.stageH})`);
  await edge('12 pilots', (m, ui) => {
    const c = m.fakeChampionship();
    c.table = Array.from({ length: 12 }, (_, i) => ({ pilot: i === 0 ? 'YOU' : `PILOT${i}`, points: 90 - i * 4, isPlayer: i === 0 }));
    ui.showResults(m.fakeResults({ position: 2 }), c, { newLap: false, newTotal: false });
  });
  ok((await page.evaluate(() => document.querySelectorAll('.rs-champ .rs-crow').length)) === 12, '12-pilot championship shows all 12');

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
