#!/usr/bin/env node
/**
 * FROSTMAW FJORD scenery, the checks that need a real GPU.
 *
 * Run this on a machine with a GPU, then LOOK AT THE SHEET: the numbers cannot tell you that the water edge is readable, that
 * the next 150 m of route is visible, or that nothing is drawn over the screen. The thresholds below are PROVISIONAL guesses
 * for a dark polar-twilight course, not calibrated values.
 *
 *   node dev/frostmaw-gpu-check.mjs                    # the station sheet (about 90 stations) + luminance report
 *   node dev/frostmaw-gpu-check.mjs --game             # two laps of the real game on the autopilot (lap 2 has the calving)
 *   node dev/frostmaw-gpu-check.mjs --list             # print the stations and exit (needs nothing)
 *   node dev/frostmaw-gpu-check.mjs --only calving     # only the stations whose name contains "calving"
 *   node dev/frostmaw-gpu-check.mjs --help             # this text
 *
 * Options:
 *   --out <dir>          where the PNGs, index.html and the JSON report go (default artifacts/frostmaw-gpu)
 *   --size 1280x720      the capture size
 *   --quality <preset>   ultra | high | medium | low (default high). Run medium and low too: they drop the buoys, buoy lamps, crowd
 *                        and motes, and carry fewer lights.
 *   --only <text>        keep the stations whose name contains this text (station sheet only)
 *   --black-max <0..1>   a station with a larger share of black pixels is a problem (default 0.55, provisional)
 *   --min-luma <0..1>    a station with a lower mean luminance is a problem (default 0.025, provisional)
 *   --game               play the real game instead of the station sheet
 *   --game-seconds <s>   how long to play at most (default 420; a lap is about 85 s on the autopilot)
 *   --no-webgpu          WebGL2 fallback: checks that the harness runs; the numbers are then NOT evidence
 *   --headed             show the browser
 *   --timeout <ms>       the harness's own timeout (default 3000000)
 *
 * WHAT THE STATION SHEET DOES (dev/tracks-full.html through dev/tracks-full-shots.mjs, the real forge materials, pipeline and water):
 *   - a chase view (12 m behind, 5 m above, looking 60 m ahead: the game's own chase camera) every 120 m of the main line (41)
 *   - four chase views over the icebreaker's bow-wave ramp (s 2225-2242) and one before it: a problem when one of them is more
 *     than 1.6 x as bright as the one before, or over 6 percent white (a washed-out screen)
 *   - the sector views: harbor, shelf, gorge, glacier, terraces, strait, cavern, bay, cascade and home glide, and the set pieces
 *     (the icebreaker from the bow and from the beam, the cavern's skylights, the terrace drops, the waterfall, the floe jump)
 *   - the calving in order: the tell on lap 1, the tell at the end of lap 2, the fall at 40 / 80 percent, the splash 2 / 5 / 8 s
 *     after the impact, and the aftermath with the five icebergs standing (lap 2)
 *   - one view at every secret doorway mouth, two inside each hidden route, and the flank's way out after the calving
 *   - it reads the harness's own per-shot report (mean luminance, share of black / white / magenta pixels) and flags
 *       * a station whose mean luminance is under --min-luma, or whose black share is over --black-max (the water is black-cobalt
 *         by design, so this is a coarse "is the lighting there at all" check, not a visibility proof);
 *       * a station with white over 25 percent, or with magenta pixels (a custom TSL material that did not compile: the aurora,
 *         the ice, the foam ribbon, the crack material and the splash are the candidates);
 *       * the page logging a console error while it rendered (smoke.mjs exits 1).
 *   - it writes <out>/index.html (a contact sheet of every PNG) and <out>/frostmaw-gpu-report.json. The harness's text HUD is off
 *     (hud=0) so it cannot disturb the luminance.
 *   - WHAT TO LOOK FOR ON THE SHEET, station by station: the water's edge is lit on both sides (cyan lantern posts, wall lamps,
 *     glowing buoys), an amber blaze board stands before every corner, the next 150 m of route can be seen, nothing is darker than
 *     the cliffs around it near the route, no screen overlay, tint or warning text anywhere, the aurora is a slow curtain in the sky
 *     (a world-space mesh, not a screen filter), the Voronoi cracks of the ice read as fractures, and the shelf's cracks glow
 *     brighter in the lap-2 tell than in the lap-1 tell.
 *   - this harness draws the real water but not the game's HUD, boats or post trip effects; --game is where the game's own
 *     chain is used.
 *
 * --game (index.html?debug, the real game):
 *   starts the course with the autopilot and samples the page every ~250 ms until the leader starts lap 3 or --game-seconds,
 *   saves a screenshot every 30 s and at named stations of each lap (game-lap<N>-at-<mainS>.png), and reports per sample the mean
 *   luminance, the largest luminance step between neighbouring samples and the number of >= 10 percent steps in any one second.
 *   This is a COARSE check (a screenshot loop at 4 Hz cannot see a 3 Hz flash); it catches a flash slow enough to sample and a
 *   screen that goes dark or white. A proper flash analysis (Harding / PEAT) needs a video capture of the two laps, with
 *   attention on the calving's splash (lap 2, s 1390) and on the aurora.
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

if (has('help') || has('h') || argv.includes('-h')) {
  const src = readFileSync(new URL(import.meta.url), 'utf8');
  const end = src.indexOf(' */');
  const text = src.slice(src.indexOf('/**') + 3, end).split('\n').map((l) => l.replace(/^ \* ?/, '')).join('\n').trim();
  console.log(text);
  process.exit(0);
}

const out = resolve(flag('out', 'artifacts/frostmaw-gpu'));
const size = flag('size', '1280x720');
const quality = flag('quality', 'high');
const timeout = flag('timeout', '3000000');
const only = (flag('only', '') ?? '').toLowerCase();
const blackMax = Number(flag('black-max', '0.55'));
const minLuma = Number(flag('min-luma', '0.025'));

if (!['ultra', 'high', 'medium', 'low', 'extreme'].includes(quality)) {
  console.error(`--quality must be ultra, high, medium or low (got "${quality}")`);
  process.exit(2);
}
if (!/^\d+x\d+$/.test(size)) {
  console.error(`--size must look like 1280x720 (got "${size}")`);
  process.exit(2);
}

const CHASE = 'back=12&up=5&look=60';
/** The bow-wave ramp's luminance check: no frame over the lip may be much brighter than the frame before the ramp. */
const WAVE_RAMP = { ref: 2160, at: [2225, 2236, 2239, 2242], maxRatio: 1.6, maxWhite: 0.06 };
/** Lap length of the main loop (m): src/tracks/layouts/frostmaw/landmarks.ts FROST_LAP_M. */
const MAIN_LEN = 4858;

/**
 * [name, view spec, kind]. The grammar is dev/tracks-README.md's: `s:<mainS>` is a chase camera on the main line; extras after '&'
 * apply to that shot only. `lap=2` puts every catastrophe in its aftermath; `cat=0&catPhase=P&catT=T` forces catastrophe 0
 * (the calving, the layout's only one) into phase P (0 waiting, 1 falling at fraction T of its fall, 2 landed); with catPhase 2 the
 * harness places the impact 40 s before `time` or, for a `time` under 40, `time` seconds ago, so `time=5` is a splash 5 s old.
 * `lap=2&cat=0&catPhase=0` is lap 2 with the calving still waiting: the tell at its strongest as the view's s nears 1120.
 */
export function stations() {
  const list = [];
  for (let s = 0; s <= 4800; s += 120) list.push({ name: `main-${String(s).padStart(4, '0')}`, spec: `s:${s}&${CHASE}`, kind: 'main' });

  const sector = (name, s, extra = '') => list.push({ name: `sector-${name}`, spec: `s:${s}&back=30&up=14&look=120${extra}`, kind: 'sector' });
  sector('harbor-mouth', 40);
  sector('harbor-ship', 172, '&side=18'); // (30 m back of 150 the camera stood inside a harbour gantry)
  sector('shelf-climb', 540);
  sector('blue-gorge', 790);
  sector('gorge-drip', 940);
  sector('glacier-face', 1262, '&side=-10&look=160');
  sector('terrace-steps', 1500);
  sector('icebreaker-strait', 2020);
  sector('cavern-mouth', 2470, '&up=6&look=80');
  list.push({ name: 'sector-bay', spec: 's:3175&back=14&up=7&look=120', kind: 'sector' }); // low and near: the cavern's roof and lip are just behind
  sector('cascade', 3770);
  sector('home-glide', 4350);

  const piece = (name, spec) => list.push({ name: `piece-${name}`, spec, kind: 'piece' });
  piece('icebreaker-bow', 's:2195&back=34&up=10&look=110');
  piece('icebreaker-beam', 's:2290&back=40&up=16&side=22&look=60');
  piece('icebreaker-stern', 's:2395&back=26&up=8&look=70');
  piece('bow-wave-ramp', 's:2170&back=18&up=5&look=70');
  piece('stern-wake-ramp', 's:2345&back=18&up=5&look=70');
  piece('brash-field', 's:2085&back=26&up=8&look=90');
  for (const s of [2540, 2680, 2800, 2930, 3060]) piece(`cavern-${s}`, `s:${s}&back=14&up=3&look=60`);
  piece('terrace-drop-1', 's:1590&back=24&up=10&look=100');
  piece('terrace-drop-2', 's:1760&back=24&up=10&look=100');
  piece('meltwater-fall', 's:4040&back=30&up=10&look=80');
  piece('cascade-hairpin', 's:3920&back=30&up=14&look=80');
  piece('skerry-hop', 's:3585&back=26&up=6&look=70');
  piece('floe-jump', 's:4650&back=40&up=6&look=70');
  piece('home-straight', 's:4760&back=14&up=5&look=140');
  piece('overview', 'overview');

  const calving = (name, spec) => list.push({ name: `calving-${name}`, spec, kind: 'calving' });
  const FACE = 'back=60&up=26&look=130';
  calving('tell-lap1', `s:1290&${FACE}`);
  calving('tell-lap2-early', `s:640&back=20&up=30&look=700&lap=2&cat=0&catPhase=0`);
  calving('tell-lap2-late', `s:1110&back=40&up=28&look=300&lap=2&cat=0&catPhase=0`);
  calving('tell-lap2-corner', `s:1290&${FACE}&lap=2&cat=0&catPhase=0`);
  calving('fall-40', `s:1290&${FACE}&cat=0&catPhase=1&catT=0.4`);
  calving('fall-80', `s:1290&${FACE}&cat=0&catPhase=1&catT=0.8`);
  for (const t of [1, 2, 5, 8]) calving(`splash-${t}s`, `s:1330&back=70&up=24&look=100&cat=0&catPhase=2&time=${t}`);
  calving('aftermath-bergs', `s:1330&back=50&up=14&look=90&lap=2`);
  calving('aftermath-corner', `s:1400&${CHASE}&lap=2`);
  calving('aftermath-wayout', `s:1440&back=14&up=6&look=50&lap=2&cat=0&catPhase=2&time=20`);

  // inside the hidden routes, a chase view at two places of each (the calving flank only exists from lap 2)
  const AFTER = '&lap=2&cat=0&catPhase=2&time=20';
  const rooms = [
    ['drydock', 1, [60, 130], ''], ['flank', 2, [90, 230], AFTER], ['crevasse', 3, [150, 300], ''],
    ['vault', 4, [190, 300], ''], ['veil', 5, [30, 200], ''],
  ];
  for (const [name, branch, at, extra] of rooms) {
    for (const s of at) list.push({ name: `room-${name}-${s}`, spec: `b:${branch}:${s}&back=14&up=4&look=40${extra}`, kind: 'room' });
  }

  // the doorways of the hidden routes: look at the main loop where each one opens
  const doors = [
    ['drydock', 225], ['flank', 1296], ['crevasse', 1937], ['vault', 3285], ['veil', 3825],
  ];
  for (const [name, s] of doors) list.push({ name: `door-${name}`, spec: `s:${s}&back=40&up=10&look=70`, kind: 'door' });

  // over the icebreaker's bow-wave ramp: the chase camera passes within a metre of the lip here, and crest foam, spray or a
  // lantern put that close washes the whole screen out. The reference station stands before the ramp.
  for (const s of [WAVE_RAMP.ref, ...WAVE_RAMP.at]) list.push({ name: `waveramp-${s}`, spec: `s:${s}&${CHASE}`, kind: 'waveramp' });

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
    child.on('error', () => done(2));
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
    'scripts/smoke.mjs', `dev/tracks-full.html?track=frostmaw&quality=${quality}`,
    '--size', size, '--wait-for', 'window.__ready === true', '--steps', 'dev/tracks-full-shots.mjs', '--timeout', timeout,
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], { FULL_SHOTS_VIEWS: views, FULL_SHOTS_TRACKS: 'frostmaw', FULL_SHOTS_DIR: out, FULL_SHOTS_PARAMS: 'hud=0' }, (l) => lines.push(l));

  const rows = [];
  const re = /^frostmaw-(\S+)\s+\d+ ms\s+draws (\d+)\s+tris (\d+)\s+luma ([\d.]+)\s+black ([\d.]+)\s+white ([\d.]+)/;
  for (const l of lines) {
    const m = re.exec(l.replace(/^\[[^\]]*\]\s*/, '').trim());
    if (m) rows.push({ name: m[1], draws: +m[2], tris: +m[3], luma: +m[4], black: +m[5], white: +m[6] });
  }
  const magenta = new Set();
  for (const l of lines) {
    const m = /frostmaw-(\S+).*MAGENTA/.exec(l);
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
    if (r.name !== 'piece-overview') { // the plan view is a map, not a place to be lit
      if (r.luma < minLuma) problems.push(`${r.name}: mean luminance ${r.luma} under ${minLuma}`);
      if (r.black > blackMax) problems.push(`${r.name}: ${Math.round(r.black * 100)} % black (over ${Math.round(blackMax * 100)} %)`);
    }
    if (r.white > 0.25) problems.push(`${r.name}: ${Math.round(r.white * 100)} % white`);
    if (magenta.has(r.name)) problems.push(`${r.name}: magenta pixels (a material did not compile)`);
  }
  // the bow-wave ramp must not wash the screen out
  const waveRef = rows.find((r) => r.name === `waveramp-${WAVE_RAMP.ref}`);
  for (const s of WAVE_RAMP.at) {
    const r = rows.find((x) => x.name === `waveramp-${s}`);
    if (!r) continue;
    if (waveRef && r.luma > waveRef.luma * WAVE_RAMP.maxRatio) problems.push(`${r.name}: mean luminance ${r.luma} over ${WAVE_RAMP.maxRatio} x the frame before the ramp (${waveRef.luma}): something close to the camera washes the screen out`);
    if (r.white > WAVE_RAMP.maxWhite) problems.push(`${r.name}: ${Math.round(r.white * 100)} % white over the bow-wave ramp`);
  }
  // the calving: the splash and the lap-2 tell should not be darker than the lap-1 tell by a lot (a dark frame there is a bug)
  const lumaOf = (n) => rows.find((r) => r.name === n)?.luma;
  const tell1 = lumaOf('calving-tell-lap1'); const tell2 = lumaOf('calving-tell-lap2-corner');
  if (tell1 !== undefined && tell2 !== undefined && tell2 < tell1 * 0.8) problems.push(`calving-tell-lap2-corner is darker than the lap-1 tell (${tell2} vs ${tell1}): the tell should glow MORE on lap 2`);
  const report = {
    at: new Date().toISOString(), mode: has('no-webgpu') ? 'WebGL fallback (NOT evidence)' : 'WebGPU', quality, stations: list.length,
    thresholds: { blackMax, minLuma, provisional: true }, mainMeanLuma: Number(mainMean.toFixed(4)), problems, rows,
  };
  writeFileSync(resolve(out, 'frostmaw-gpu-report.json'), JSON.stringify(report, null, 1));
  const cells = list.map((s) => {
    const r = rows.find((x) => x.name === s.name);
    const png = `frostmaw-${s.name}.png`;
    return `<figure><img src="${png}" loading="lazy" width="320"><figcaption>${s.name}<br>${r ? `luma ${r.luma} (${r.ratio ?? '?'} of main) black ${r.black}` : 'no data'}</figcaption></figure>`;
  });
  writeFileSync(resolve(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Frostmaw Fjord, station sheet</title>
<style>body{font:13px system-ui;background:#111;color:#ddd;margin:12px}main{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:320px}img{display:block}</style>
<h1>Station sheet (${report.mode}, ${quality})</h1><p>Look at every picture: is the water's edge lit on both sides, is an amber blaze up before each corner, can you see 150 m of route, is anything drawn over the screen (it must not be), is there any warning text (there must not be)?</p>
<p>${problems.length ? '<b>PROBLEMS</b><br>' + problems.join('<br>') : 'no numeric problems'}</p><main>${cells.join('')}</main>`);
  console.log(`\nstations ${list.length}, reported ${rows.length}, main mean luma ${mainMean.toFixed(4)}, mode ${report.mode}`);
  if (problems.length) console.log('PROBLEMS\n  - ' + problems.join('\n  - '));
  else console.log('no numeric problems (now look at the sheet)');
  console.log(`sheet ${relative(process.cwd(), resolve(out, 'index.html'))}`);
  return problems.length ? (code === 0 ? 1 : 2) : 0;
}

async function game() {
  const steps = resolve(out, 'frostmaw-gpu-game-steps.mjs');
  mkdirSync(out, { recursive: true });
  const seconds = Number(flag('game-seconds', '420'));
  writeFileSync(steps, `
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const out = ${JSON.stringify(out)};
const SECONDS = ${seconds};
export default async function run({ page, log }) {
  await page.waitForFunction(() => window.__sw, null, { timeout: 120000 });
  await page.evaluate(() => window.__sw.quality(${JSON.stringify(quality)}));
  await page.evaluate(() => window.__sw.race('frostmaw', 'arcade', 'valkyrie', true));
  const meanLuma = (b64) => page.evaluate(async (data) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 160, 90);
    const d = g.getImageData(0, 0, 160, 90).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  }, b64);
  // named stations (main s) of each lap: the harbor ship, the gorge, the glacier face (the tell on lap 1 and 2, the splash after it
  // on lap 2), the terraces, the icebreaker, the cavern, the bay, the waterfall, the floe jump
  const MARKS = [150, 940, 1180, 1300, 1390, 1650, 2290, 2800, 3300, 4040, 4690]; const doneMarks = new Set();
  const samples = []; const t0 = Date.now(); let lastShot = -1e9; let phase = '';
  while ((Date.now() - t0) / 1000 < SECONDS + 40) {
    const snap = await page.evaluate(() => window.__sw.snapshot());
    const t = (Date.now() - t0) / 1000;
    const shot = await page.screenshot({ type: 'png' });
    const luma = await meanLuma(shot.toString('base64'));
    samples.push({ t: Number(t.toFixed(2)), luma: Number(luma.toFixed(4)), mainS: snap.mainS, branch: snap.branch, lap: snap.lap, phase: snap.phase, kt: snap.speedKt });
    for (const m of MARKS) {
      const key = snap.lap + ':' + m;
      if (!doneMarks.has(key) && snap.branch === 0 && snap.mainS >= m && snap.mainS < m + 150) {
        doneMarks.add(key);
        writeFileSync(resolve(out, 'game-lap' + snap.lap + '-at-' + String(m).padStart(4, '0') + '.png'), shot);
      }
    }
    if (t - lastShot >= 30) { lastShot = t; writeFileSync(resolve(out, 'game-' + String(Math.round(t)).padStart(4, '0') + 's-lap' + snap.lap + '-main' + snap.mainS + '.png'), shot); }
    if (snap.phase !== phase) { phase = snap.phase; log('phase ' + phase + ' at ' + t.toFixed(1) + ' s'); }
    if (snap.phase === 'finished' || snap.lap >= 3) break; // two laps: the lap counter is 1-based and goes to 3 at the second line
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
  const dark = samples.filter((s) => s.luma < 0.02).length; const white = samples.filter((s) => s.luma > 0.92).length;
  const report = { samples: samples.length, worstStep: Number(worst.toFixed(3)), worstStepAt: at, stepsOver10PercentInOneSecond: perSecond, darkSamples: dark, whiteSamples: white, series: samples };
  writeFileSync(resolve(out, 'frostmaw-gpu-game.json'), JSON.stringify(report, null, 1));
  log('game: ' + samples.length + ' samples, worst luminance step ' + worst.toFixed(3) + ' at ' + at + ' s, >=10% steps in one second: ' + perSecond + ', dark ' + dark + ', white ' + white);
  if (perSecond > 3 || dark > samples.length * 0.2 || white > samples.length * 0.2) { log('GAME CHECK FAILED: see frostmaw-gpu-game.json'); process.exitCode = 1; }
}
`);
  const code = await run('node', [
    'scripts/smoke.mjs', 'index.html?debug', '--size', size, '--steps', steps, '--timeout', String(Number(timeout)),
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], {});
  console.log(`\ngame check exit ${code}; report ${relative(process.cwd(), resolve(out, 'frostmaw-gpu-game.json'))}`);
  console.log('Also look at the game-*.png shots: the water edge is lit on both sides, nothing is drawn over the screen, no warning text,');
  console.log(`the lap-2 calving at s 1390 (a splash, then five icebergs); the lap length is about ${MAIN_LEN} m.`);
  return code;
}

if (has('list')) {
  const list = stations();
  for (const s of list) console.log(`${s.name.padEnd(34)} ${s.spec}`);
  console.log(`${list.length} stations`);
  process.exit(0);
}
if (!existsSync('scripts/smoke.mjs')) {
  console.error('run this from the repository root');
  process.exit(2);
}
process.exit(await (has('game') ? game() : stationSheet()));
