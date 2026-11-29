/**
 * Verification script for the "B" HUD parts (Minimap, SpeedGauge, EdgeFx, ModePanel).
 *
 *   HUDB=shots  node scripts/smoke.mjs dev/ui.html --no-webgpu --steps dev/uiHudB.steps.mjs
 *   HUDB=events ...   ring:pass / ring:miss / pickup / catastrophe / collide:wall mid-animation screenshots
 *   HUDB=perf   ...   ms per updateHUD call, DOM mutations + canvas redraws over 300 unchanged frames
 *   (default: all; also HUDB=resize|trace)  Output PNGs: artifacts/hudb-*.png
 *
 * The harness loop is frozen (rAF stubbed) before scripted model updates so it cannot fight the script;
 * CSS animations are paused at fixed times through the Web Animations API for deterministic mid-animation shots.
 */
const SCENARIOS = ['racing', 'overdrive', 'overspeed', 'slipstream', 'airborne', 'slalom', 'gauntlet'];
const SIZES = ['1280x720', '1920x1080'];

export default async function steps({ page, log }) {
  const what = (process.env.HUDB || 'all').split(',');
  const want = (k) => (what.includes('all') && k !== 'resize' && k !== 'trace') || what.includes(k);
  const base = new URL(page.url()).origin;
  const open = async (scenario, size) => {
    const [w, h] = size.split('x').map(Number);
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${base}/dev/ui.html?screen=hud-${scenario}&still=1`, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true');
    await page.waitForTimeout(700);
  };

  if (want('shots')) {
    for (const size of SIZES) {
      for (const s of SCENARIOS) {
        await open(s, size);
        await page.screenshot({ path: `artifacts/hudb-${s}-${size}.png` });
        log('shot', s, size);
      }
    }
  }

  // ---- shared: freeze the harness and drive our own model ----------------------------------------------
  const prepare = async (scenario, tweak) => {
    await open(scenario, '1920x1080');
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
    await page.waitForTimeout(120);
    await page.evaluate(async ({ scenario, tweak }) => {
      const { createHudModel } = await import('/src/core/state.ts');
      const fx = await import('/src/ui/fixtures.ts');
      const course = fx.fakeCourse();
      const m = createHudModel();
      fx.applyHudScenario(m, scenario, 0, course.spline);
      // eslint-disable-next-line no-new-func
      new Function('m', tweak)(m);
      window.__hb = { m, course, mode: fx.hudScenarioMode(scenario), upd: (dt = 0.016) => window.__ui.updateHUD(m, dt) };
      window.__ui.showHUD(course.layout, course.spline, window.__hb.mode);
      window.__hb.upd(0);
    }, { scenario, tweak });
  };
  const freeze = (ms) => page.evaluate((t) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; } }, ms);
  const thaw = () => page.evaluate(() => { for (const a of document.getAnimations()) a.play(); });
  const emit = (args) => page.evaluate((a) => window.__bus.emit(...a), args);
  const upd = (fn) => page.evaluate(`(${fn.toString()})(window.__hb.m); window.__hb.upd()`);
  const shot = async (name, clip) => {
    await page.screenshot({ path: `artifacts/hudb-${name}.png`, ...(clip ? { clip } : {}) });
    log('shot', name);
  };

  if (want('events')) {
    // slalom: pass -> pop, then miss -> penalty flash + floater + crimson edge
    await prepare('slalom', 'm.totalTime = 49.6; m.penaltyTime = 0; m.ringsPassed = 11; m.ringCombo = 5; m.fuel = 8.2;');
    await upd((m) => { m.ringsPassed = 12; m.ringCombo = 6; });
    await emit(['ring:pass', 0, 6, null, 0, 11]);
    await page.waitForTimeout(60);
    await freeze(110);
    await shot('ev-slalom-pass', { x: 560, y: 30, width: 800, height: 210 });
    await thaw();
    await page.waitForTimeout(500);
    await upd((m) => { m.ringCombo = 0; m.penaltyTime = 2.5; m.totalTime = 53.1; });
    await emit(['ring:miss', 0, 0, null, 0, 12]);
    await page.waitForTimeout(60);
    await freeze(140);
    await shot('ev-slalom-miss');
    await shot('ev-slalom-miss-top', { x: 560, y: 30, width: 800, height: 210 });
    await thaw();
    await page.waitForTimeout(1200);
    await upd((m) => { m.ringsPassed = 15; m.ringCombo = 3; m.penaltyTime = 5; m.totalTime = 60.4; });
    await emit(['ring:miss', 0, 0, null, 0, 13]);
    await page.waitForTimeout(1200);
    await upd((m) => { m.ringsPassed = 21; m.ringCombo = 11; m.totalTime = 63.2; });
    await shot('ev-slalom-hot-combo', { x: 560, y: 30, width: 800, height: 210 });

    // gauntlet: on pace for silver, a penalty chip
    await prepare('gauntlet', 'm.totalTime = 64.3; m.penaltyTime = 0;');
    await upd((m) => { m.penaltyTime = 2.5; m.totalTime = 64.7; });
    await shot('ev-gauntlet-silver', { x: 560, y: 30, width: 800, height: 210 });

    // pickups: blue, crimson, gold (edge flash + bar flash)
    await prepare('racing', 'm.fuel = 6.2; m.speedKt = 150;');
    for (const [k, name] of [[0, 'blue'], [1, 'crimson'], [2, 'gold']]) {
      await emit(['pickup', 0, k, null, 0, 3]);
      await upd((m) => { m.fuel = Math.min(12, m.fuel + 3); });
      await page.waitForTimeout(40);
      await freeze(90);
      await shot(`ev-pickup-${name}`);
      await thaw();
      await page.waitForTimeout(800);
    }
    // wall scrape + hyper surge + air chip
    await upd((m) => { m.hyperSurge = 2.5; m.fuel = 12; m.airborne = true; m.airTime = 1.2; });
    await emit(['collide:wall', 0, 0.9]);
    await page.waitForTimeout(40);
    await freeze(60);
    await shot('ev-wall-hyper');
    await thaw();

    // slipstream at full intensity
    await upd((m) => { m.hyperSurge = 0; m.airborne = false; m.slipstream = 1; });
    await page.waitForTimeout(250);
    await shot('ev-slipstream-full');

    // catastrophe: warning ring, then impact (minimap only needs the corner)
    await prepare('racing', '');
    await emit(['catastrophe', -1, 0, { x: -150, y: 0, z: -640 }, 0, 0, 'Barge Drop']);
    await page.waitForTimeout(60);
    await freeze(230);
    await shot('ev-catastrophe-warn', { x: 1520, y: 30, width: 400, height: 350 });
    await thaw();
    await emit(['catastrophe', -1, 1, { x: -150, y: 0, z: -640 }, 0, 0, 'Barge Drop']);
    await page.waitForTimeout(60);
    await freeze(150);
    await shot('ev-catastrophe-hit', { x: 1520, y: 30, width: 400, height: 350 });
    await thaw();
  }

  if (want('trace')) {
    // Main-thread rendering cost of CSS animations: CDP trace of a quiet 2.5 s window per state (harness loop frozen,
    // model unchanged, so what is measured is purely the cost of the running animations).
    const cdp = await page.context().newCDPSession(page);
    const NAMES = new Set(['UpdateLayoutTree', 'RecalculateStyles', 'Layout', 'PrePaint', 'Paint', 'UpdateLayer', 'Commit']);
    const traceWindow = async (ms) => {
      const events = [];
      const onData = (d) => events.push(...d.value);
      cdp.on('Tracing.dataCollected', onData);
      const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
      await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' });
      await page.waitForTimeout(ms);
      await cdp.send('Tracing.end');
      await done;
      cdp.off('Tracing.dataCollected', onData);
      const sum = {};
      for (const e of events) if (e.ph === 'X' && NAMES.has(e.name)) sum[e.name] = (sum[e.name] || 0) + (e.dur || 0) / 1000;
      const total = Object.values(sum).reduce((a, b) => a + b, 0);
      return { totalMs: +total.toFixed(1), UpdateLayoutTree: +((sum.UpdateLayoutTree || 0) + (sum.RecalculateStyles || 0)).toFixed(1), Paint: +((sum.Paint || 0) + (sum.PrePaint || 0)).toFixed(1), Layout: +(sum.Layout || 0).toFixed(1) };
    };
    // [scenario, label, one-time tweak, per-tick drive (runs every 16 ms with m, t)]
    const driveRacing = 'm.speedKt = 130 + 40 * Math.sin(t * 0.9); m.fuel = 6 + 4 * Math.sin(t * 0.7); m.rpm01 = 0.6 + 0.3 * Math.sin(t * 1.9);';
    const states = [
      ['racing', 'baseline: static model, no effects', '', ''],
      ['racing', 'driving: speed/fuel/rpm changing, no slipstream', '', driveRacing],
      ['racing', 'slipstream varying only (model otherwise static)', '', 'm.slipstream = 0.5 + 0.5 * Math.sin(t * 1.3);'],
      ['racing', 'driving + slipstream varying 0..1', '', `${driveRacing} m.slipstream = 0.5 + 0.5 * Math.sin(t * 1.3);`],
      ['racing', 'slipstream pinned at 1 (static)', 'm.slipstream = 1;', ''],
      ['overspeed', 'overspeed (digits+arcs+bolts+heat), static', '', ''],
      ['overdrive', 'overdrive (chip + bar burn), static', '', ''],
      ['racing', 'hyper+airborne, static', 'm.hyperSurge = 2; m.airborne = true; m.airTime = 1.1; m.fuel = 12;', ''],
      ['slalom', 'slalom combo x12 (heat 4), static', 'm.ringCombo = 12; m.totalTime = 40; m.penaltyTime = 0;', ''],
    ];
    const res = {};
    const only = process.env.HUDB_TRACE_ONLY;
    for (const [scenario, label, tweak, drive] of states) {
      if (only && !label.includes(only)) continue;
      await prepare(scenario, tweak);
      if (drive) {
        await page.evaluate((d) => {
          const t0 = performance.now();
          // eslint-disable-next-line no-new-func
          const f = new Function('m', 't', d);
          window.__drive = setInterval(() => { f(window.__hb.m, (performance.now() - t0) / 1000); window.__hb.upd(0.016); }, 16);
        }, drive);
      }
      await page.waitForTimeout(400);
      res[label] = await traceWindow(2500);
      await page.evaluate(() => clearInterval(window.__drive));
    }
    log('TRACE (ms of main-thread style/layout/paint per 2.5 s)', JSON.stringify(res, null, 1));
  }

  if (want('resize')) {
    // 1280x720 -> 1920x1080 -> 3840x2160 without reloading: canvases must be re-rendered at the new pixel scale
    await open('racing', '1280x720');
    const probe = () => page.evaluate(async () => {
      const st = (await import('/src/ui/hud/partsBLogic.ts')).hudBStats;
      const cv = document.querySelectorAll('.hb-mm__cv');
      return { staticRenders: st.minimapStatic, canvasPx: cv[0].width, canvasCss: cv[0].getBoundingClientRect().width };
    });
    log('resize@1280', JSON.stringify(await probe()));
    for (const size of ['1920x1080', '3840x2160']) {
      const [w, h] = size.split('x').map(Number);
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(500);
      log('resize@' + size, JSON.stringify(await probe()));
      await page.screenshot({ path: `artifacts/hudb-resize-${size}.png`, clip: { x: w - w * 0.2, y: 0, width: w * 0.2, height: h * 0.36 } });
    }
  }

  if (want('perf')) {
    await open('racing', '1920x1080');
    await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
    await page.waitForTimeout(150);
    const res = await page.evaluate(async () => {
      const { createHudModel } = await import('/src/core/state.ts');
      const { createTrackSample } = await import('/src/core/types.ts');
      const fx = await import('/src/ui/fixtures.ts');
      const stats = (await import('/src/ui/hud/partsBLogic.ts')).hudBStats;
      const out = {};
      const course = fx.fakeCourse();
      const hud = document.querySelector('.sw-hud');
      const names = ['EdgeFx', 'PositionPanel', 'CheckpointClock', 'Minimap', 'ModePanel', 'SpeedGauge', 'CalloutFeed', 'StartSequence'];

      for (const [scenario, mode] of [['racing', 'arcade'], ['slalom', 'slalom']]) {
        const m = createHudModel();
        fx.applyHudScenario(m, scenario, 0, course.spline);
        window.__ui.showHUD(course.layout, course.spline, mode);
        window.__ui.updateHUD(m, 0);

        // 1) unchanged model, 300 frames: DOM mutations per part + canvas calls + redraw counters
        const counts = names.map(() => 0);
        const observers = [...hud.children].map((c, i) => {
          const mo = new MutationObserver((recs) => { counts[i] += recs.length; });
          mo.observe(c, { attributes: true, childList: true, characterData: true, subtree: true });
          return mo;
        });
        let canvasCalls = 0;
        const proto = CanvasRenderingContext2D.prototype;
        const wrapped = ['clearRect', 'fillRect', 'stroke', 'fill', 'drawImage', 'arc'].map((k) => {
          const orig = proto[k];
          proto[k] = function (...a) { canvasCalls++; return orig.apply(this, a); };
          return [k, orig];
        });
        const dyn0 = stats.minimapDynamic;
        const ring0 = stats.minimapRings;
        const sta0 = stats.minimapStatic;
        for (let i = 0; i < 300; i++) window.__ui.updateHUD(m, 0.0069);
        await new Promise((r) => setTimeout(r, 50)); // let observers flush
        const flush = observers.map((o) => o.takeRecords().length);
        observers.forEach((o) => o.disconnect());
        for (const [k, orig] of wrapped) proto[k] = orig;
        out[`${scenario}.unchanged300`] = {
          mutationsPerPart: Object.fromEntries(names.map((n, i) => [n, counts[i] + flush[i]])),
          canvasCalls, minimapDynamicRedraws: stats.minimapDynamic - dyn0, minimapRingRedraws: stats.minimapRings - ring0, minimapStaticRenders: stats.minimapStatic - sta0,
        };

        // 2) continuously changing model: speed, fuel, rpm, rivals, player, slipstream, combos, time
        const N = 5000;
        const spl = course.spline;
        const q = createTrackSample();
        const step = (i) => {
          const t = i * 0.0069;
          m.speedKt = 120 + 90 * Math.abs(Math.sin(t * 0.7));
          m.overspeed = m.speedKt > m.baseKt;
          m.fuel = 6 + 6 * Math.sin(t * 0.9) * Math.sin(t * 0.9);
          m.rpm01 = 0.5 + 0.5 * Math.sin(t * 2.1);
          m.slipstream = 0.5 + 0.5 * Math.sin(t * 1.3);
          m.totalTime = 50 + t;
          m.lapTime = 20 + t;
          m.checkpointTime = 24 - (t % 20);
          m.ringCombo = Math.floor(t) % 12;
          m.ringsPassed = Math.floor(t * 2) % 30;
          m.penaltyTime = (Math.floor(t * 0.3) % 4) * 2.5;
          const s0 = (520 + t * 90) % spl.mainLength;
          spl.sampleAt(0, s0, 0, q);
          m.playerX = q.cx; m.playerZ = q.cz; m.playerYaw = Math.atan2(-q.tx, -q.tz);
          for (let r = 0; r < m.rivals.length; r++) {
            const rv = m.rivals[r];
            rv.active = true;
            const p = spl.sampleAt(0, s0 + (r - 5) * 38 + Math.sin(t + r) * 6, 0, q);
            rv.x = p.cx + p.rx * ((r % 3) - 1) * 10;
            rv.z = p.cz + p.rz * ((r % 3) - 1) * 10;
          }
        };
        // warm-up (JIT + first-run DOM creation), then measure
        for (let i = 0; i < 500; i++) { step(i); window.__ui.updateHUD(m, 0.0069); }
        {
          // control: the observers do fire when the model changes (60 frames)
          const c2 = names.map(() => 0);
          const obs2 = [...hud.children].map((c, i) => {
            const mo = new MutationObserver((recs) => { c2[i] += recs.length; });
            mo.observe(c, { attributes: true, childList: true, characterData: true, subtree: true });
            return mo;
          });
          for (let i = 0; i < 60; i++) { step(i + 480); window.__ui.updateHUD(m, 0.0069); }
          await new Promise((r) => setTimeout(r, 50));
          obs2.forEach((o, i) => { c2[i] += o.takeRecords().length; o.disconnect(); });
          out[`${scenario}.changing60.mutationsPerPart`] = Object.fromEntries(names.map((n, i) => [n, c2[i]]));
        }
        const dyn1 = stats.minimapDynamic;
        let t0 = performance.now();
        for (let i = 0; i < N; i++) { step(i + 500); window.__ui.updateHUD(m, 0.0069); }
        const jsMs = performance.now() - t0;
        const dynRedraws = stats.minimapDynamic - dyn1;
        // step() cost alone (model synthesis), so it can be subtracted
        t0 = performance.now();
        for (let i = 0; i < N; i++) step(i + 500);
        const stepMs = performance.now() - t0;
        // same loop with a forced style+layout after every update: worst case "one full frame of invalidation"
        t0 = performance.now();
        for (let i = 0; i < N; i++) { step(i + 500); window.__ui.updateHUD(m, 0.0069); void hud.getBoundingClientRect(); }
        const layoutMs = performance.now() - t0;
        out[`${scenario}.changing${N}`] = {
          msPerUpdateCall: +((jsMs - stepMs) / N).toFixed(4),
          msPerUpdateCallInclModelSynth: +(jsMs / N).toFixed(4),
          msPerCallWithForcedLayout: +((layoutMs - stepMs) / N).toFixed(4),
          minimapDynamicRedrawsPer5000Frames: dynRedraws,
        };
      }
      // 3) per-part cost of the four B parts alone (fake context, detached host), same changing model
      {
        const { EventBus } = await import('/src/core/EventBus.ts');
        const mk = {
          Minimap: (await import('/src/ui/hud/Minimap.ts')).createMinimap,
          SpeedGauge: (await import('/src/ui/hud/SpeedGauge.ts')).createSpeedGauge,
          EdgeFx: (await import('/src/ui/hud/EdgeFx.ts')).createEdgeFx,
          ModePanel: (await import('/src/ui/hud/ModePanel.ts')).createModePanel,
        };
        const host = document.createElement('div');
        host.className = 'sw-root';
        document.body.appendChild(host);
        const fctx = {
          bus: new EventBus(), actions: {}, settings: {}, pixelScale: () => 1.5, onResize: () => () => {}, sound() {}, openSettings() {},
          frame: () => () => {}, addStyle() {}, stageSize: () => ({ width: 1280, height: 720 }),
        };
        const m = createHudModel();
        fx.applyHudScenario(m, 'slalom', 0, course.spline);
        const q = createTrackSample();
        const N = 5000;
        const step = (i) => {
          const t = i * 0.0069;
          m.speedKt = 120 + 90 * Math.abs(Math.sin(t * 0.7)); m.overspeed = m.speedKt > m.baseKt;
          m.fuel = 6 + 6 * Math.sin(t * 0.9) * Math.sin(t * 0.9); m.rpm01 = 0.5 + 0.5 * Math.sin(t * 2.1);
          m.slipstream = 0.5 + 0.5 * Math.sin(t * 1.3); m.totalTime = 50 + t;
          m.ringCombo = Math.floor(t) % 12; m.ringsPassed = Math.floor(t * 2) % 30; m.penaltyTime = (Math.floor(t * 0.3) % 4) * 2.5;
          course.spline.sampleAt(0, (520 + t * 90) % course.spline.mainLength, 0, q);
          m.playerX = q.cx; m.playerZ = q.cz; m.playerYaw = Math.atan2(-q.tx, -q.tz);
          for (let r = 0; r < m.rivals.length; r++) {
            const rv = m.rivals[r]; rv.active = true;
            course.spline.sampleAt(0, (520 + t * 90) + (r - 5) * 38 + Math.sin(t + r) * 6, 0, q);
            rv.x = q.cx + q.rx * ((r % 3) - 1) * 10; rv.z = q.cz + q.rz * ((r % 3) - 1) * 10;
          }
        };
        let t0 = performance.now();
        for (let i = 0; i < N; i++) step(i);
        const base = performance.now() - t0;
        const per = {};
        for (const [name, make] of Object.entries(mk)) {
          const part = make(fctx);
          host.appendChild(part.el);
          part.start(course.layout, course.spline, 'slalom');
          for (let i = 0; i < 500; i++) { step(i); part.update(m, 0.0069); }
          t0 = performance.now();
          for (let i = 0; i < N; i++) { step(i + 500); part.update(m, 0.0069); }
          per[name] = +(((performance.now() - t0) - base) / N).toFixed(4);
          part.dispose();
        }
        host.remove();
        out['perPartMsPerUpdate(slalom,changing)'] = per;
      }
      return out;
    });
    log('PERF', JSON.stringify(res, null, 1));
  }
}
