#!/usr/bin/env node
/**
 * KOWLOON DELUGE, the checks that need a real GPU. NO GPU WAS AVAILABLE where the scenery was built: THIS SCRIPT HAS NEVER BEEN RUN.
 * Every number the CPU tests prove is in tests/kowloon-*.test.ts; what the course LOOKS like is not, and this script is how to find out.
 *
 *   node dev/kowloon-gpu-check.mjs                    # the station sheet (76 chase views) + a luminance report
 *   node dev/kowloon-gpu-check.mjs --game             # the real game: the autopilot, sampled screenshots, luminance steps
 *   node dev/kowloon-gpu-check.mjs --list             # print the stations and exit (needs nothing)
 *   node dev/kowloon-gpu-check.mjs --only monorail    # only the stations whose name contains "monorail"
 *   node dev/kowloon-gpu-check.mjs --help             # this text
 *
 * Flags: --out <dir> (default artifacts/kowloon-gpu)  --size 1280x720  --quality high|ultra|medium|low (default high)
 *        --no-webgpu (WebGL2 fallback: checks that the harness runs; the numbers are then NOT evidence)  --headed
 *        --timeout <ms> (default 3000000)  --laps <n> (--game: laps to drive, default 3 so that the monorail collapses)
 *        --game-seconds <s> (--game: stop after this long whatever the lap, default 420)
 *
 * WHAT THE STATION SHEET DOES (dev/tracks-full.html through dev/tracks-full-shots.mjs, track=kowloon):
 *   - the game's chase camera (12 m behind, 5 m above, looking 60 m ahead) every 120 m of the main line, one at every checkpoint, one
 *     at each set piece (boulevard, concourse, freighter deck, torrent, monorail) and the monorail collapse in five frames:
 *     the tell on lap 1, the span falling at 10 / 40 / 80 percent of the 2.7 s fall (cat=0&catT=...) and the wreck on lap 2.
 *   - it reads the harness's own per-shot report (mean luminance, share of black / white / magenta pixels) and checks
 *       * no station is mostly black (> 25 %), mostly white (> 25 %) or has magenta (a missing material, > 0.5 %);
 *       * every station is at least 0.80 of the mean luminance of the main-loop stations (the "not a dark box" rule: the concourse
 *         hall and the market arcade are the stations most at risk);
 *       * the page logged no console error while it rendered.
 *   - it writes <out>/index.html, a contact sheet of every PNG, and <out>/kowloon-gpu-report.json. LOOK AT THE SHEET: numbers do not
 *     tell you whether the water is visible, the boat is visible, the next 150 m of route are visible through the fog and rain, the
 *     edge posts and lane arrows read, or whether anything is drawn over the screen. The questions for every picture:
 *       1. Can you see the water, the boat and the next 150 m of the route?  2. Do the neon edge posts and the lit arrows mark
 *       both edges and every corner?  3. Is anything drawn over the screen (a filter, a vignette, a tint, a text warning)?
 *   - the harness's own text HUD is switched off (hud=0) so it cannot disturb the luminance.
 *   - this harness draws a STAND-IN sea; the real black-obsidian water look and its reflections are in --game.
 *
 * --game (index.html?debug, the real game, the real water and post chain):
 *   starts the course with the autopilot, samples the page every ~250 ms for --laps laps (or --game-seconds), saves a screenshot
 *   every 30 s and at named stations (game-at-<mainS>.png), and reports per sample the mean luminance, the largest luminance step
 *   between neighbouring samples and the number of >= 10 % steps in any one second. This is a COARSE check (a screenshot loop at
 *   4 Hz cannot see a 3 Hz flash); it catches a flash slow enough to sample and a screen that goes dark or white. Storm lightning is
 *   the shared WeatherLightning director: its strokes are the one known strobe-rate source (tests/kowloon-flash.test.ts measures
 *   them); judge them on a video capture, not here. A proper flash analysis (Harding / PEAT) needs a video capture of the lap.
 *
 * Exit: 0 all checks held, 1 a check failed, 2 the harness failed.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

if (has('help') || has('h') || argv.includes('-h')) {
  const src = (await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8');
  const head = src.slice(src.indexOf('/**'), src.indexOf('*/') + 2);
  console.log(head.split('\n').map((l) => l.replace(/^\s?\*\/?\s?/, '').replace(/^\/\*\*\s?/, '')).join('\n').trim());
  process.exit(0);
}

const out = resolve(flag('out', 'artifacts/kowloon-gpu'));
const size = flag('size', '1280x720');
const quality = flag('quality', 'high');
const timeout = flag('timeout', '3000000');
const only = (flag('only', '') ?? '').toLowerCase();
const laps = Number(flag('laps', '3'));

const CHASE = 'back=12&up=5&look=60';
const MAIN_LEN = 5149;
/** Checkpoints of the main loop (src/tracks/layouts/kowloon/landmarks.ts). */
const CHECKPOINTS = [0, 779, 1346, 1914, 2542, 3266, 3836, 4629];
/** Set pieces and the stretches most at risk of looking dark or empty: [name, main s]. */
const PIECES = [
  ['boulevard-gantry', 5094], ['boulevard-bus-jam', 560], ['torrent-top', 1060], ['torrent-foot', 1250], ['concourse-hall', 1450],
  ['concourse-train', 1500], ['escalator', 1665], ['viaduct', 2000], ['knot', 2300], ['market-arcade', 2610], ['market-canal', 2900],
  ['harbor-yard', 3400], ['freighter-run', 3640], ['freighter-lip', 3694], ['basin', 3960], ['crane-yard', 4300], ['monorail-approach', 4690],
  ['canal-climb', 4860], ['on-ramp', 5050],
];

export function stations() {
  const list = [];
  for (let s = 0; s < MAIN_LEN; s += 120) list.push({ name: `main-${String(s).padStart(4, '0')}`, spec: `s:${s}&${CHASE}`, kind: 'main' });
  for (const s of CHECKPOINTS) list.push({ name: `checkpoint-${String(s).padStart(4, '0')}`, spec: `s:${s}&${CHASE}`, kind: 'checkpoint' });
  for (const [name, s] of PIECES) list.push({ name: `piece-${name}`, spec: `s:${s}&${CHASE}`, kind: 'piece' });
  // the collapse: the tell (lap 1), three frames of the fall (catastrophe 0 forced into phase 1 at 10 / 40 / 80 percent), the wreck (lap 2)
  list.push({ name: 'monorail-tell', spec: 's:4700&back=30&up=10&look=60', kind: 'monorail' });
  for (const t of [0.1, 0.4, 0.8]) list.push({ name: `monorail-fall-${String(Math.round(t * 100)).padStart(2, '0')}`, spec: `s:4700&back=30&up=10&look=60&cat=0&catT=${t}`, kind: 'monorail' });
  list.push({ name: 'monorail-wreck', spec: 's:4700&back=30&up=10&look=60&lap=2', kind: 'monorail' });
  list.push({ name: 'monorail-wreck-after', spec: 's:4790&back=30&up=10&look=60&lap=2', kind: 'monorail' });
  return list.filter((s) => s.name.includes(only));
}

function run(cmd, args, env, onLine) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '';
    const eat = (chunk) => {
      buf += chunk.toString();
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        process.stdout.write(line + '\n');
        onLine?.(line);
      }
    };
    child.stdout.on('data', eat);
    child.stderr.on('data', eat);
    child.on('exit', (code) => done(code ?? 2));
  });
}

async function stationSheet() {
  const list = stations();
  if (list.length === 0) {
    console.error('no station matches --only');
    return 2;
  }
  mkdirSync(out, { recursive: true });
  const views = list.map((s) => `${s.name}=${s.spec}`).join(';');
  const lines = [];
  const code = await run('node', [
    'scripts/smoke.mjs', `dev/tracks-full.html?track=kowloon&quality=${quality}`,
    '--size', size, '--wait-for', 'window.__ready === true', '--steps', 'dev/tracks-full-shots.mjs', '--timeout', timeout,
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], { FULL_SHOTS_VIEWS: views, FULL_SHOTS_TRACKS: 'kowloon', FULL_SHOTS_DIR: out, FULL_SHOTS_PARAMS: 'hud=0' }, (l) => lines.push(l));

  const rows = [];
  const re = /^kowloon-(\S+)\s+\d+ ms\s+draws (\d+)\s+tris (\d+)\s+luma ([\d.]+)\s+black ([\d.]+)\s+white ([\d.]+)/;
  for (const l of lines) {
    const m = re.exec(l.replace(/^\[[^\]]*\]\s*/, '').trim());
    if (m) rows.push({ name: m[1], draws: +m[2], tris: +m[3], luma: +m[4], black: +m[5], white: +m[6] });
  }
  const magenta = new Set();
  for (const l of lines) {
    const m = /kowloon-(\S+).*MAGENTA/.exec(l);
    if (m) magenta.add(m[1]);
  }
  const kindOf = new Map(list.map((s) => [s.name, s.kind]));
  const mainRows = rows.filter((r) => kindOf.get(r.name) === 'main');
  const mainMean = mainRows.reduce((a, r) => a + r.luma, 0) / Math.max(1, mainRows.length);
  const problems = [];
  if (code !== 0) problems.push(`smoke.mjs exited ${code} (a console error in the page, or the harness failed: see the log above)`);
  if (rows.length !== list.length) problems.push(`only ${rows.length} of ${list.length} stations reported`);
  for (const r of rows) {
    r.ratio = mainMean > 0 ? Number((r.luma / mainMean).toFixed(3)) : null;
    if (r.ratio !== null && r.ratio < 0.8) problems.push(`${r.name}: luminance ${r.ratio} of the main loop (< 0.80)`);
    if (r.black > 0.25) problems.push(`${r.name}: ${Math.round(r.black * 100)} % black`);
    if (r.white > 0.25) problems.push(`${r.name}: ${Math.round(r.white * 100)} % white`);
    if (magenta.has(r.name)) problems.push(`${r.name}: magenta pixels (a material did not compile)`);
  }
  const report = {
    at: new Date().toISOString(), mode: has('no-webgpu') ? 'WebGL fallback (NOT evidence)' : 'WebGPU', quality, stations: list.length,
    mainMeanLuma: Number(mainMean.toFixed(4)), problems, rows,
  };
  writeFileSync(resolve(out, 'kowloon-gpu-report.json'), JSON.stringify(report, null, 1));
  const cells = list.map((s) => {
    const r = rows.find((x) => x.name === s.name);
    const png = `kowloon-${s.name}.png`;
    return `<figure><img src="${png}" loading="lazy" width="320"><figcaption>${s.name}<br>${r ? `luma ${r.luma} (${r.ratio ?? '?'} of main) black ${r.black}` : 'no data'}</figcaption></figure>`;
  });
  writeFileSync(resolve(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Kowloon Deluge, station sheet</title>
<style>body{font:13px system-ui;background:#111;color:#ddd;margin:12px}main{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:320px}img{display:block}</style>
<h1>Station sheet (${report.mode}, ${quality})</h1><p>Look at every picture: is the water visible, the boat visible, the next 150 m of route visible, do the neon posts and arrows mark both edges and every corner, is anything drawn over the screen?</p>
<p>${problems.length ? '<b>PROBLEMS</b><br>' + problems.join('<br>') : 'no numeric problems'}</p><main>${cells.join('')}</main>`);
  console.log(`\nstations ${list.length}, reported ${rows.length}, main mean luma ${mainMean.toFixed(4)}, mode ${report.mode}`);
  if (problems.length) console.log('PROBLEMS\n  - ' + problems.join('\n  - '));
  else console.log('no numeric problems (now look at the sheet)');
  console.log(`sheet ${relative(process.cwd(), resolve(out, 'index.html'))}`);
  return problems.length ? (code === 0 ? 1 : 2) : 0;
}

async function game() {
  const steps = resolve(out, 'kowloon-gpu-game-steps.mjs');
  mkdirSync(out, { recursive: true });
  const seconds = Number(flag('game-seconds', '420'));
  writeFileSync(steps, `
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const out = ${JSON.stringify(out)};
const SECONDS = ${seconds};
const LAPS = ${laps};
export default async function run({ page, log }) {
  await page.waitForFunction(() => window.__sw, null, { timeout: 120000 });
  await page.evaluate(() => window.__sw.quality(${JSON.stringify(quality)}));
  await page.evaluate(() => window.__sw.race('kowloon', 'arcade', 'valkyrie', true));
  const meanLuma = (b64) => page.evaluate(async (data) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 160, 90);
    const d = g.getImageData(0, 0, 160, 90).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  }, b64);
  // named stations (main s): the boulevard, the torrent foot, the concourse hall, the market arcade, the freighter lip, the basin, the monorail
  const MARKS = [100, 1250, 1450, 2610, 3694, 3960, 4440, 4700, 4800]; const doneMarks = new Set();
  const samples = []; const t0 = Date.now(); let lastShot = -1e9; let phase = '';
  while ((Date.now() - t0) / 1000 < SECONDS + 40) {
    const snap = await page.evaluate(() => window.__sw.snapshot());
    const t = (Date.now() - t0) / 1000;
    const shot = await page.screenshot({ type: 'png' });
    const luma = await meanLuma(shot.toString('base64'));
    samples.push({ t: Number(t.toFixed(2)), luma: Number(luma.toFixed(4)), mainS: snap.mainS, branch: snap.branch, lap: snap.lap, phase: snap.phase, kt: snap.speedKt });
    for (const m of MARKS) if (!doneMarks.has(m + ':' + snap.lap) && snap.branch === 0 && snap.mainS >= m && snap.mainS < m + 150) { doneMarks.add(m + ':' + snap.lap); writeFileSync(resolve(out, 'game-lap' + snap.lap + '-at-' + String(m).padStart(4, '0') + '.png'), shot); }
    if (t - lastShot >= 30) { lastShot = t; writeFileSync(resolve(out, 'game-' + String(Math.round(t)).padStart(4, '0') + 's-main' + snap.mainS + '.png'), shot); }
    if (snap.phase !== phase) { phase = snap.phase; log('phase ' + phase + ' at ' + t.toFixed(1) + ' s'); }
    if (snap.phase === 'finished' || snap.lap > LAPS) break; // the lap counter is 1-based and goes to LAPS + 1 at the finish
    await page.waitForTimeout(150);
  }
  let worst = 0; let at = 0; const steps = [];
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t; const d = Math.abs(samples[i].luma - samples[i - 1].luma);
    steps.push({ t: samples[i].t, d, dt });
    if (d > worst) { worst = d; at = samples[i].t; }
  }
  let perSecond = 0;
  for (const s of steps) { const n = steps.filter((x) => x.t >= s.t - 1 && x.t <= s.t && x.d >= 0.1).length; if (n > perSecond) perSecond = n; }
  const dark = samples.filter((s) => s.luma < 0.03).length; const white = samples.filter((s) => s.luma > 0.92).length;
  const report = { samples: samples.length, worstStep: Number(worst.toFixed(3)), worstStepAt: at, stepsOver10PercentInOneSecond: perSecond, darkSamples: dark, whiteSamples: white, series: samples };
  writeFileSync(resolve(out, 'kowloon-gpu-game.json'), JSON.stringify(report, null, 1));
  log('game: ' + samples.length + ' samples, worst luminance step ' + worst.toFixed(3) + ' at ' + at + ' s, >=10% steps in one second: ' + perSecond + ', dark ' + dark + ', white ' + white);
  if (perSecond > 3 || dark > samples.length * 0.2 || white > samples.length * 0.2) { log('GAME CHECK FAILED: see kowloon-gpu-game.json'); process.exitCode = 1; }
}
`);
  const code = await run('node', [
    'scripts/smoke.mjs', 'index.html?debug', '--size', size, '--steps', steps, '--timeout', String(Number(timeout)),
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], {});
  console.log(`\ngame check exit ${code}; report ${relative(process.cwd(), resolve(out, 'kowloon-gpu-game.json'))}`);
  console.log('Also look at the game-*.png shots: the water and the next 150 m are visible, nothing is drawn over the screen, no warning text, the monorail collapse on lap 3 (game-lap3-at-4440/4700/4800).');
  return code;
}

if (has('list')) {
  const list = stations();
  for (const s of list) console.log(`${s.name.padEnd(40)} ${s.spec}`);
  console.log(`${list.length} stations`);
  process.exit(0);
}
if (!existsSync('scripts/smoke.mjs')) {
  console.error('run this from the repository root');
  process.exit(2);
}
process.exit(await (has('game') ? game() : stationSheet()));
