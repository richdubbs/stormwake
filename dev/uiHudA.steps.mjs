/**
 * Steps for the "A" HUD parts (PositionPanel, CheckpointClock, CalloutFeed, StartSequence).
 *
 *   node scripts/smoke.mjs 'dev/ui.html?screen=hud-racing&still=1' --no-webgpu --size 1280x720 \
 *     --wait-for "window.__ready === true" --wait 700 --steps dev/uiHudA.steps.mjs --out artifacts/hudA/steps-final.png
 *
 * Emits demo events through window.__bus and screenshots mid-animation, stacks callouts, walks the start
 * sequence beat by beat, then measures per-frame cost (ms per update, DOM mutations on an unchanged model).
 * The harness model is steered through window.__ov (merged into the model on every updateHUD call).
 */
const OUT = 'artifacts/hudA';

export default async ({ page, log }) => {
  const w = page.viewportSize().width;
  const shot = async (name) => { await page.screenshot({ path: `${OUT}/steps-${name}-${w}.png` }); log('shot', name); };
  const wait = (ms) => page.waitForTimeout(ms);
  const show = async (name, ms = 420) => { await page.evaluate((n) => window.__show(n), name); await wait(ms); };
  const emit = (...args) => page.evaluate((a) => window.__bus.emit(...a), args);
  const ov = (o) => page.evaluate((o2) => { window.__ov = o2; }, o);
  const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);

  // steer the harness model: window.__ov is merged in before every HUD update
  await page.evaluate(() => {
    const ui = window.__ui;
    window.__orig = ui.updateHUD.bind(ui);
    window.__ov = null;
    ui.updateHUD = (m, dt) => {
      window.__m = m;
      if (window.__ov) Object.assign(m, window.__ov);
      window.__orig(m, dt);
    };
  });

  // ── callouts ──────────────────────────────────────────────────────────────
  await show('hud-racing', 300);
  await wait(1900); // let the demo callout fade
  await emit('callout', 0, 1, null, 0, -1, 'MEGA AIR — 118m!');
  await wait(110);
  await shot('callout-pop');
  await wait(600);
  await shot('callout-hold');
  await wait(1700);

  await emit('callout', 0, 0, null, 0, -1, 'OVERDRIVE!');
  await wait(180);
  await emit('callout', 0, 3, null, 0, -1, 'CLEAN SKIM +0.5s');
  await wait(180);
  await emit('callout', 0, 2, null, 0, -1, 'AEGIS SMASH!');
  await wait(260);
  await shot('callout-stack3');
  log('visible banners (expect 3):', await count('.hA-cb.is-on'));
  await emit('callout', 0, 1, null, 0, -1, 'SHORTCUT DISCOVERED!');
  await wait(60);
  log('visible banners right after a 4th (expect 3):', await count('.hA-cb.is-on'));
  await wait(300);
  await shot('callout-stack4');
  await wait(2300);
  log('visible banners after the hold (expect 0):', await count('.hA-cb.is-on'));

  // derived banners + de-duplication + player filter
  await emit('callout', 0, 1, null, 0, -1, 'FINAL LAP'); // the sim's own callout ...
  await emit('finallap', 0);                              // ... plus the derived event: one banner
  await emit('callout', 5, 0, null, 0, -1, 'RIVAL ONLY'); // other boats are ignored
  await wait(450);
  log('FINAL LAP + finallap + rival callout shows (expect 1):', await count('.hA-cb.is-on'));
  await shot('finallap-dedup');
  await wait(2600);
  await emit('lap', 0, 2, null, 61.2);   // LAP 2 (small, cyan): lapCount is 3
  await emit('lap', 0, 3, null, 60.1);   // the final lap is announced by finallap, not by lap
  await wait(350);
  log('LAP 2 + lap 3 shows (expect 1):', await count('.hA-cb.is-on'));
  await shot('lap2');
  await wait(1500);
  await emit('finish', 0, 1, null, 158.4);
  await emit('reset', 0);
  await wait(400);
  await shot('finish');
  await wait(3000);

  // ── checkpoint clock ──────────────────────────────────────────────────────
  await show('hud-racing', 300);
  await wait(1700);
  await emit('checkpoint', 0, 15, null, 0, -1, 'Arch One');
  await wait(90);
  await shot('ext-early');
  await wait(600);
  await shot('ext-late');
  await emit('checkpoint', 0, 12, null, 0, -1, 'Arch Two');
  await wait(200);
  await emit('checkpoint', 0, 14, null, 0, -1, 'Arch Three'); // overlapping: older ones are pushed down
  await wait(300);
  await shot('ext-overlap');
  await wait(2200);

  await show('hud-lowtime', 300);
  await ov({ checkpointTime: 6.05 });
  await wait(120);
  await ov({ checkpointTime: 5.95 });
  await wait(70);
  await shot('urgent-tick');
  await ov({ checkpointTime: 2.4 });
  await wait(1900);
  await ov({ checkpointTime: 0 });
  await emit('timeout', 0);
  await wait(450);
  await shot('timeout');
  await ov(null);

  // ── position badge ────────────────────────────────────────────────────────
  await show('hud-racing', 300);
  await wait(1800);
  await ov({ position: 4 });
  await wait(200);
  await ov({ position: 3 });
  await wait(120);
  await shot('pos-gain-bronze');
  await wait(1300);
  await ov({ position: 2 });
  await wait(1300);
  await ov({ position: 1 });
  await wait(150);
  await shot('pos-gain-gold');
  await wait(1200);
  await ov({ position: 6 });
  await wait(130);
  await shot('pos-loss');
  await wait(1200);
  await ov({ position: 10 });
  await wait(900);
  await shot('pos-10th');
  await ov({ lap: 3, bestLap: 71.003 });
  await wait(300);
  await ov(null);

  // ── start sequence, beat by beat ──────────────────────────────────────────
  await show('hud-countdown3', 300);
  const beat = async (name, o) => { await ov({ phase: 'countdown', ...o }); await wait(160); await shot(name); };
  await beat('start-pre', { countdown: -1, countdownT: 0, startExpect: 'brake' });
  await beat('start-3-early', { countdown: 3, countdownT: 0.04, startExpect: 'brake' });
  await beat('start-3-late', { countdown: 3, countdownT: 0.9, startExpect: 'throttle' });   // inside the emerald window
  await beat('start-2-mid', { countdown: 2, countdownT: 0.45, startExpect: 'throttle' });
  await beat('start-1-window', { countdown: 1, countdownT: 0.95, startExpect: 'brake' });
  await beat('start-go-early', { countdown: 0, countdownT: 0.08, startExpect: 'throttle' });
  await emit('superstart', 0, 2, null, 9);
  await wait(160);
  await shot('start-go-super');
  await ov({ phase: 'racing', countdown: -1, countdownT: 0, startExpect: 'none' });
  await wait(500);
  await shot('start-after-go-hold');
  await wait(1700);
  log('start sequence hidden after the result (expect true):', await page.evaluate(() => document.querySelector('.hA-ss').classList.contains('hA-off')));

  // the sim leaves the countdown while the numeral was still "1": GO is drawn for its own short hold
  await ov({ phase: 'countdown', countdown: 1, countdownT: 0.97, startExpect: 'brake' });
  await wait(120);
  await ov({ phase: 'racing', countdown: -1, countdownT: 0, startExpect: 'none' });
  await wait(250);
  await shot('start-go-hold');
  await wait(1300);
  log('start sequence hidden after the GO hold (expect true):', await page.evaluate(() => document.querySelector('.hA-ss').classList.contains('hA-off')));

  await ov({ phase: 'countdown', countdown: 0, countdownT: 0.2, startExpect: 'throttle' });
  await wait(100);
  await emit('superstart', 0, 1, null, 3);
  await wait(200);
  await shot('start-go-good');
  await ov({ phase: 'racing', countdown: -1 });
  await wait(2200);
  await ov({ phase: 'countdown', countdown: 0, countdownT: 0.2, startExpect: 'throttle' });
  await wait(100);
  await emit('superstart', 0, 0, null, 0);
  await wait(200);
  await shot('start-go-missed');
  await ov({ phase: 'racing', countdown: -1 });
  await wait(2200);
  await ov({ phase: 'countdown', countdown: 3, countdownT: 0.5, startExpect: 'none' });
  await wait(160);
  await shot('start-no-expect');
  await ov(null);

  // ── dark storm backdrop (IRONVALE): legibility check ─────────────────────
  await page.evaluate(() => window.__show('track-ironvale'));
  await wait(500);
  await show('hud-racing', 300);
  await wait(1800);
  await emit('callout', 0, 1, null, 0, -1, 'MEGA AIR — 118m!');
  await emit('checkpoint', 0, 15, null, 0, -1, 'Arch One');
  await wait(450);
  await shot('storm-racing');
  await show('hud-lowtime', 300);
  await wait(1800);
  await emit('callout', 0, 2, null, 0, -1, 'AEGIS SMASH!');
  await wait(350);
  await shot('storm-lowtime');
  await show('hud-first', 300);
  await wait(300);
  await shot('storm-first');
  await show('hud-countdown2', 600);
  await shot('storm-countdown');
  await show('hud-go', 800);
  await shot('storm-go');
  await show('hud-slalom', 600);
  await shot('storm-slalom');

  // ── prefers-reduced-motion: banners must still appear and stay readable ───
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await show('hud-racing', 300);
  await wait(1800);
  await emit('callout', 0, 1, null, 0, -1, 'WAKE JUMP!');
  await emit('checkpoint', 0, 15, null, 0, -1, 'Arch One');
  await wait(400);
  await shot('reduced-motion');
  log('reduced motion: visible callouts / ext banners (expect 1 / 1):', await count('.hA-cb.is-on'), await count('.hA-ext[data-s="on"]'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // ── per-frame cost ────────────────────────────────────────────────────────
  await show('hud-racing', 500);
  const perf = await page.evaluate(async () => {
    const [{ createHudModel }, fx, kitDom, A, B, C, D] = await Promise.all([
      import('/src/core/state.ts'), import('/src/ui/fixtures.ts'), import('/src/ui/kit/dom.ts'),
      import('/src/ui/hud/PositionPanel.ts'), import('/src/ui/hud/CheckpointClock.ts'),
      import('/src/ui/hud/CalloutFeed.ts'), import('/src/ui/hud/StartSequence.ts'),
    ]);
    void kitDom;
    const course = fx.fakeCourse();
    const styles = new Set();
    const ctx = {
      bus: window.__bus,
      addStyle(key, css) { if (styles.has(key)) return; styles.add(key); const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); },
      pixelScale: () => 1, onResize: () => () => {}, sound() {}, openSettings() {}, frame: () => () => {}, stageSize: () => ({ width: 1280, height: 720 }),
    };
    const host = document.createElement('div');
    host.className = 'sw-root';
    host.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;visibility:hidden;pointer-events:none';
    document.body.appendChild(host);
    const listenerCount = () => { let n = 0; for (const l of window.__bus.listeners.values()) n += l.length; return n; };
    const before = listenerCount();
    const parts = { PositionPanel: A.createPositionPanel(ctx), CheckpointClock: B.createCheckpointClock(ctx), CalloutFeed: C.createCalloutFeed(ctx), StartSequence: D.createStartSequence(ctx) };
    for (const p of Object.values(parts)) { host.appendChild(p.el); p.start(course.layout, course.spline, 'arcade'); }

    const N = 5000;
    const dt = 0.0069;
    const m = createHudModel();
    const setup = (scenario) => { fx.applyHudScenario(m, scenario, 0, course.spline); };
    const step = (i, countdown) => {
      m.lapTime += dt; m.totalTime += dt;
      m.checkpointTime = 24.8 - ((i * dt) % 20);
      m.speedKt = 150 + Math.sin(i * 0.01) * 5;
      if (i % 600 === 0) m.position = 1 + ((i / 600) | 0) % 12;
      if (countdown) { m.countdownT = (i * dt) % 1; m.countdown = 3 - ((((i * dt) | 0)) % 4); m.startExpect = m.countdown % 2 ? 'brake' : 'throttle'; }
    };
    const out = { perCall: {}, mutations: {} };
    // warm up the JIT, then take the median of 5 runs of N calls (microseconds per call)
    const time = (label, fn) => {
      for (let i = 0; i < 2000; i++) fn(i);
      const runs = [];
      for (let r = 0; r < 5; r++) { const t0 = performance.now(); for (let i = 1; i <= N; i++) fn(i); runs.push(((performance.now() - t0) / N) * 1000); }
      runs.sort((a, b) => a - b);
      out.perCall[label] = +runs[2].toFixed(2);
    };

    // changing model, racing
    setup('racing');
    for (const [name, p] of Object.entries(parts)) time(`${name} (racing, microseconds/call)`, (i) => { step(i, false); p.update(m, dt); });
    // changing model, countdown
    setup('countdown3');
    for (const [name, p] of Object.entries(parts)) time(`${name} (countdown, microseconds/call)`, (i) => { step(i, true); p.update(m, dt); });
    setup('racing');
    time('all four (racing, microseconds/call)', (i) => { step(i, false); for (const p of Object.values(parts)) p.update(m, dt); });
    setup('countdown3');
    time('all four (countdown, microseconds/call)', (i) => { step(i, true); for (const p of Object.values(parts)) p.update(m, dt); });

    // full HUD through the real UI (includes the other parts)
    const upd = window.__orig;
    const hudModel = window.__m;
    time('full HUD via ui.updateHUD (racing, microseconds/call)', (i) => {
      hudModel.lapTime += dt; hudModel.totalTime += dt; hudModel.checkpointTime = 24.8 - ((i * dt) % 20); hudModel.speedKt = 150 + Math.sin(i * 0.01) * 5;
      upd(hudModel, dt);
    });

    // DOM mutations over 300 frames of an unchanged model
    const mutationsFor = (label, scenario, targets) => {
      setup(scenario);
      for (let i = 0; i < 600; i++) for (const p of Object.values(parts)) p.update(m, dt); // settle (GO hold, result timers, fades)
      const obs = new MutationObserver(() => {});
      for (const t of targets) obs.observe(t, { subtree: true, childList: true, attributes: true, characterData: true });
      for (let i = 0; i < 300; i++) for (const p of Object.values(parts)) p.update(m, dt);
      out.mutations[label] = obs.takeRecords().length;
      obs.disconnect();
    };
    mutationsFor('four parts, racing, unchanged model', 'racing', [host]);
    mutationsFor('four parts, solo slalom, unchanged model', 'slalom', [host]);
    mutationsFor('four parts, countdown mid-beat, unchanged model', 'countdown2', [host]);
    mutationsFor('four parts, GO frozen, unchanged model', 'go', [host]);

    // full HUD, unchanged model (includes the other parts' own behaviour)
    const hud = document.querySelector('.sw-hud');
    window.__ov = null;
    fx.applyHudScenario(hudModel, 'racing', 0, course.spline);
    for (let i = 0; i < 5; i++) upd(hudModel, dt);
    const obs2 = new MutationObserver(() => {});
    obs2.observe(hud, { subtree: true, childList: true, attributes: true, characterData: true });
    for (let i = 0; i < 300; i++) upd(hudModel, dt);
    const recs = obs2.takeRecords();
    out.mutations['FULL HUD via ui.updateHUD, racing, unchanged model'] = recs.length;
    out.fullHudMutationTargets = [...new Set(recs.map((r) => (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.className?.toString?.().slice(0, 40)))].slice(0, 8);
    obs2.disconnect();

    const during = listenerCount();
    for (const p of Object.values(parts)) p.dispose();
    host.remove();
    out.busListeners = { before, during, afterDispose: listenerCount() };
    return out;
  });
  log('PERF', JSON.stringify(perf, null, 1));
};
