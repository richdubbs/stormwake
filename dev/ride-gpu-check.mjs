#!/usr/bin/env node
/**
 * The Synesthesia ride, the checks that need a real GPU (docs/tracks/ride-handoff/CLOUD-REPORT.md lists them).
 *
 * No GPU was available where the ride was built, so these were never run. Run them on a machine with one:
 *
 *   node dev/ride-gpu-check.mjs                    # AC-20: the station sheet (about 95 stations) + luminance report
 *   node dev/ride-gpu-check.mjs --game             # AC-21 / AC-22 in the real game: the autopilot lap, sampled screenshots
 *   node dev/ride-gpu-check.mjs --list             # print the stations and exit (needs nothing)
 *   node dev/ride-gpu-check.mjs --only rabbit      # only the stations whose name contains "rabbit"
 *
 * Flags: --out <dir> (default artifacts/ride-gpu)  --size 1280x720  --quality high|ultra|medium|low (default high)
 *        --no-webgpu (WebGL2 fallback: checks that the harness runs; the numbers are then NOT evidence)  --headed
 *        --timeout <ms> (default 3000000)
 *
 * WHAT IT DOES (station sheet, dev/tracks-full.html through dev/tracks-full-shots.mjs):
 *   - a chase view (12 m behind, 5 m above, looking 60 m ahead: the game's own chase camera) every 120 m of the main line (41),
 *     five along each of the nine routes (10/30/50/70/90 %), and one at each doorway (9). The Organ Pipes and the Lotus Crown
 *     are shown on lap 2 (their catastrophe has landed).
 *   - it reads the harness's own per-shot report (mean luminance, share of black / white / magenta pixels) and checks
 *       * every route station is at least 0.90 of the mean luminance of the main-river stations (the "interior is not a
 *         dark box" rule, AC-20);
 *       * no station is mostly black (> 25 %), has magenta (a missing material, > 0.5 %), or is mostly white (> 25 %);
 *       * the page logged no console error while it rendered.
 *   - it writes <out>/index.html, a contact sheet of every PNG, and <out>/ride-gpu-report.json. LOOK AT THE SHEET: the numbers
 *     do not tell you whether the water is visible, the boat is visible, or 150 m of course is visible ahead (AC-20 asks for
 *     all three in every station), and they cannot tell an overlay from scenery.
 *   - the harness's own text HUD is switched off (hud=0) so it cannot disturb the luminance.
 *   - this harness draws a STAND-IN sea (flat, bobbing), not the trip water; the real water look (the Melt Drop's foam
 *     #ff4fd8, the flume, the route water) is in --game.
 *
 * --game (index.html?debug, the real game, the real trip water and post chain):
 *   starts the course with the autopilot, samples the page every ~250 ms for one lap or --game-seconds (default 330), saves a
 *   screenshot every 30 s and at named stations (game-at-<mainS>.png; 640 is the foot of the Melt Drop: look at the foam), and reports per sample the mean luminance, the largest luminance step
 *   between neighbouring samples and the number of >= 10 % steps in any one second. This is a COARSE check (a screenshot
 *   loop at 4 Hz cannot see a 3 Hz flash); it catches a flash that is slow enough to sample and a screen that goes dark or
 *   white. A proper flash analysis (Harding / PEAT) needs a video capture of the lap.
 *
 * Exit: 0 all checks held, 1 a check failed, 2 the harness failed.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);
const out = resolve(flag('out', 'artifacts/ride-gpu'));
const size = flag('size', '1280x720');
const quality = flag('quality', 'high');
const timeout = flag('timeout', '3000000');
const only = (flag('only', '') ?? '').toLowerCase();

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** The routes of the layout (src/tracks/layouts/ride/routes.ts): branch index, name, length (m), doorway window on its parent. */
const ROUTES = [
  { i: 1, name: 'The Rabbit Hole', len: 472.9, door: [455, 540], lap: 1 },
  { i: 2, name: 'The Lava Lamp Grotto', len: 321.4, door: [660, 745], lap: 1 },
  { i: 3, name: 'The Third Eye', len: 404.5, door: [2270, 2385], lap: 1 },
  { i: 4, name: 'The Mobius Underside', len: 480.2, door: [1826, 1922], lap: 1 },
  { i: 5, name: 'The Heart Chamber', len: 254.0, door: [2742, 2832], lap: 1 },
  { i: 6, name: 'The Pearl', len: 266.2, door: null, lap: 1 }, // a child of the Heart Chamber: its doorway is in E (48-118)
  { i: 7, name: 'The Mirror World', len: 643.4, door: [3000, 3065], lap: 1 },
  { i: 8, name: 'The Organ Pipes', len: 357.9, door: [2950, 3000], lap: 2 },
  { i: 9, name: 'The Lotus Crown', len: 330.2, door: [90, 140], lap: 2 },
];
const MAIN_LEN = 4865.6;
const CHASE = 'back=12&up=5&look=60';

export function stations() {
  const list = [];
  for (let s = 0; s <= 4800; s += 120) list.push({ name: `main-${String(s).padStart(4, '0')}`, spec: `s:${s}&${CHASE}`, kind: 'main' });
  for (const r of ROUTES) {
    for (const pct of [10, 30, 50, 70, 90]) {
      const at = Math.round((r.len * pct) / 100);
      list.push({ name: `route${r.i}-${slug(r.name)}-${pct}`, spec: `b:${r.i}:${at}&${CHASE}${r.lap === 2 ? '&lap=2' : ''}`, kind: 'route' });
    }
  }
  for (const r of ROUTES) {
    if (!r.door) {
      list.push({ name: `door${r.i}-${slug(r.name)}`, spec: `b:5:83&${CHASE}`, kind: 'door' }); // inside the Heart Chamber, at the Pearl's window
      continue;
    }
    const mid = Math.round((r.door[0] + r.door[1]) / 2);
    list.push({ name: `door${r.i}-${slug(r.name)}`, spec: `s:${mid}&${CHASE}${r.lap === 2 ? '&lap=2' : ''}`, kind: 'door' });
  }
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
    'scripts/smoke.mjs', `dev/tracks-full.html?track=synesthesia&quality=${quality}`,
    '--size', size, '--wait-for', 'window.__ready === true', '--steps', 'dev/tracks-full-shots.mjs', '--timeout', timeout,
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], { FULL_SHOTS_VIEWS: views, FULL_SHOTS_TRACKS: 'synesthesia', FULL_SHOTS_DIR: out, FULL_SHOTS_PARAMS: 'hud=0' }, (l) => lines.push(l));

  const rows = [];
  const re = /^synesthesia-(\S+)\s+\d+ ms\s+draws (\d+)\s+tris (\d+)\s+luma ([\d.]+)\s+black ([\d.]+)\s+white ([\d.]+)/;
  for (const l of lines) {
    const m = re.exec(l.replace(/^\[[^\]]*\]\s*/, '').trim());
    if (m) rows.push({ name: m[1], draws: +m[2], tris: +m[3], luma: +m[4], black: +m[5], white: +m[6] });
  }
  const magenta = new Set();
  for (const l of lines) {
    const m = /synesthesia-(\S+).*MAGENTA/.exec(l);
    if (m) magenta.add(m[1]);
  }
  const kindOf = new Map(list.map((s) => [s.name, s.kind]));
  const mainRows = rows.filter((r) => kindOf.get(r.name) === 'main');
  const mainMean = mainRows.reduce((a, r) => a + r.luma, 0) / Math.max(1, mainRows.length);
  const problems = [];
  if (code !== 0) problems.push(`smoke.mjs exited ${code} (a console error in the page, or the harness failed: see the log above)`);
  if (rows.length !== list.length) problems.push(`only ${rows.length} of ${list.length} stations reported`);
  for (const r of rows) {
    const kind = kindOf.get(r.name);
    r.ratio = mainMean > 0 ? Number((r.luma / mainMean).toFixed(3)) : null;
    if (kind !== 'main' && r.ratio !== null && r.ratio < 0.9) problems.push(`${r.name}: luminance ${r.ratio} of the main river (< 0.90)`);
    if (r.black > 0.25) problems.push(`${r.name}: ${Math.round(r.black * 100)} % black`);
    if (r.white > 0.25) problems.push(`${r.name}: ${Math.round(r.white * 100)} % white`);
    if (magenta.has(r.name)) problems.push(`${r.name}: magenta pixels (a material did not compile)`);
  }
  const report = {
    at: new Date().toISOString(), mode: has('no-webgpu') ? 'WebGL fallback (NOT evidence)' : 'WebGPU', quality, stations: list.length,
    mainMeanLuma: Number(mainMean.toFixed(4)), problems, rows,
  };
  writeFileSync(resolve(out, 'ride-gpu-report.json'), JSON.stringify(report, null, 1));
  const cells = list.map((s) => {
    const r = rows.find((x) => x.name === s.name);
    const png = `synesthesia-${s.name}.png`;
    return `<figure><img src="${png}" loading="lazy" width="320"><figcaption>${s.name}<br>${r ? `luma ${r.luma} (${r.ratio ?? '?'} of main) black ${r.black}` : 'no data'}</figcaption></figure>`;
  });
  writeFileSync(resolve(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Synesthesia ride, station sheet</title>
<style>body{font:13px system-ui;background:#111;color:#ddd;margin:12px}main{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:320px}img{display:block}</style>
<h1>Station sheet (${report.mode}, ${quality})</h1><p>Look at every picture: is the water visible, the boat visible, 150 m ahead visible, nothing drawn over the screen?</p>
<p>${problems.length ? '<b>PROBLEMS</b><br>' + problems.join('<br>') : 'no numeric problems'}</p><main>${cells.join('')}</main>`);
  console.log(`\nstations ${list.length}, reported ${rows.length}, main mean luma ${mainMean.toFixed(4)}, mode ${report.mode}`);
  if (problems.length) console.log('PROBLEMS\n  - ' + problems.join('\n  - '));
  else console.log('no numeric problems (now look at the sheet)');
  console.log(`sheet ${relative(process.cwd(), resolve(out, 'index.html'))}`);
  return problems.length ? (code === 0 ? 1 : 2) : 0;
}

async function game() {
  const steps = resolve(out, 'ride-gpu-game-steps.mjs');
  mkdirSync(out, { recursive: true });
  const seconds = Number(flag('game-seconds', '330'));
  writeFileSync(steps, `
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const out = ${JSON.stringify(out)};
const SECONDS = ${seconds};
export default async function run({ page, log }) {
  await page.waitForFunction(() => window.__sw, null, { timeout: 120000 });
  await page.evaluate(() => window.__sw.quality(${JSON.stringify(quality)}));
  await page.evaluate(() => window.__sw.race('synesthesia', 'arcade', 'valkyrie', true));
  const meanLuma = (b64) => page.evaluate(async (data) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 160, 90);
    const d = g.getImageData(0, 0, 160, 90).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  }, b64);
  // named stations (main s): the foot of the Melt Drop (foam #ff4fd8), the belly, the nave, the vortex, the lip, the splashdown
  const MARKS = [100, 600, 640, 1000, 1500, 2300, 2700, 2900, 3300, 3900, 4430, 4700]; const doneMarks = new Set();
  const samples = []; const t0 = Date.now(); let lastShot = -1e9; let phase = '';
  while ((Date.now() - t0) / 1000 < SECONDS + 40) {
    const snap = await page.evaluate(() => window.__sw.snapshot());
    const t = (Date.now() - t0) / 1000;
    const shot = await page.screenshot({ type: 'png' });
    const luma = await meanLuma(shot.toString('base64'));
    samples.push({ t: Number(t.toFixed(2)), luma: Number(luma.toFixed(4)), mainS: snap.mainS, branch: snap.branch, lap: snap.lap, phase: snap.phase, kt: snap.speedKt });
    for (const m of MARKS) if (!doneMarks.has(m) && snap.branch === 0 && snap.mainS >= m && snap.mainS < m + 150) { doneMarks.add(m); writeFileSync(resolve(out, 'game-at-' + String(m).padStart(4, '0') + '.png'), shot); }
    if (t - lastShot >= 30) { lastShot = t; writeFileSync(resolve(out, 'game-' + String(Math.round(t)).padStart(4, '0') + 's-main' + snap.mainS + '.png'), shot); }
    if (snap.phase !== phase) { phase = snap.phase; log('phase ' + phase + ' at ' + t.toFixed(1) + ' s'); }
    if (snap.phase === 'finished' || snap.lap >= 2) break; // one lap is enough: the lap counter is 1-based and goes to 2 at the line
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
  const report = { samples: samples.length, worstStep: Number(worst.toFixed(3)), worstStepAt: at, stepsOver10PercentInOneSecond: perSecond, darkSamples: dark, whiteSamples: white, trip: await page.evaluate(() => window.__sw.trip()), series: samples };
  writeFileSync(resolve(out, 'ride-gpu-game.json'), JSON.stringify(report, null, 1));
  log('game lap: ' + samples.length + ' samples, worst luminance step ' + worst.toFixed(3) + ' at ' + at + ' s, >=10% steps in one second: ' + perSecond + ', dark ' + dark + ', white ' + white);
  if (perSecond > 3 || dark > samples.length * 0.2 || white > samples.length * 0.2) { log('GAME CHECK FAILED: see ride-gpu-game.json'); process.exitCode = 1; }
}
`);
  const code = await run('node', [
    'scripts/smoke.mjs', 'index.html?debug', '--size', size, '--steps', steps, '--timeout', String(Number(timeout)),
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], {});
  console.log(`\ngame check exit ${code}; report ${relative(process.cwd(), resolve(out, 'ride-gpu-game.json'))}`);
  console.log('Also look at the game-*.png shots: the water is visible, nothing is drawn over the screen, no warning text.');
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
