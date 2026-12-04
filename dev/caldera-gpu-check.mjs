#!/usr/bin/env node
/**
 * CALDERA ABYSS, the checks that need a real GPU.
 *
 * Run it on a machine with a WebGPU browser (it is adapted from dev/ride-gpu-check.mjs and drives the same harness):
 *
 *   node dev/caldera-gpu-check.mjs                     # the station sheet (about 120 chase views) + luminance report
 *   node dev/caldera-gpu-check.mjs --game              # the real game: the autopilot, two laps (the rig collapses on lap 2), sampled shots
 *   node dev/caldera-gpu-check.mjs --list              # print the stations and exit (needs nothing)
 *   node dev/caldera-gpu-check.mjs --only cave         # only the stations whose name contains "cave"
 *   node dev/caldera-gpu-check.mjs --help              # this text
 *
 * Flags: --out <dir> (default artifacts/caldera-gpu)  --size 1280x720  --quality ultra|high|medium|low (default high)
 *        --no-webgpu (WebGL2 fallback: checks that the harness runs; the numbers are then NOT evidence)  --headed
 *        --timeout <ms> (default 3000000)  --game-seconds <s> (default 420)  --game-laps <n> (default 2)
 *
 * WHAT THE STATION SHEET DOES (dev/tracks-full.html through dev/tracks-full-shots.mjs, track=caldera):
 *   - a chase view (12 m behind, 5 m above, looking 60 m ahead: the game's own chase camera) every 120 m of the main line (46),
 *     the set pieces (Geyser Bay, Magma Tube Cavern, Whirlpool Slingshot, Basalt Arch Gauntlet, Magma Falls Leap), close looks at
 *     the things a player must be able to name (harbour gate, arches, geysers, curtains, barriers, portals, rig, swirl), long looks
 *     (150 m ahead: "the fog and the embers never hide the next 150 m of route"), low looks along the lit marker rows, the rig
 *     collapse (lap-1 tell, three moments of the fall, the lap-2 wreck and maelstrom), the five doorways and the inside of the five
 *     hidden routes.
 *   - it reads the harness's own per-shot report (mean luminance, which that report gives in 0..255 and this file turns into
 *     0..1; share of black / white / magenta pixels) and checks
 *       * the LUMINANCE FLOOR: no station is darker than FLOOR_LUMA, and every cave, route and set-piece station is at least
 *         ROUTE_RATIO of the mean of the open-water main-line stations (the interior of the cavern and of the hidden routes is
 *         magma-lit, never a dark box);
 *       * no station is mostly black (> 25 %), mostly white (> 25 %) or has magenta (a material that did not compile, > 0.5 %);
 *       * the page logged no console error while it rendered.
 *     FLOOR_LUMA and ROUTE_RATIO below are calibrated on the renders of art round 1 (open-water chase views about 0.18, the darkest
 *     good station, just inside a hidden route, about 0.12).
 *   - it writes <out>/index.html, a contact sheet of every PNG with what to look for under each one, and
 *     <out>/caldera-gpu-report.json. LOOK AT THE SHEET: the numbers cannot say whether the boat is readable against the orange
 *     glow, whether the lit edge markers are visible on both sides of the water, whether the ember haze hides the route 150 m ahead,
 *     or whether anything is drawn over the screen (embers are world-space particles, never a lens layer). They only catch
 *     a screen that went black, white or magenta.
 *   - the harness's own text HUD is switched off (hud=0) so it cannot disturb the luminance.
 *   - this harness draws a STAND-IN sea (flat, bobbing), not the course's real water: the boiling emerald-obsidian look is in --game.
 *
 * --game (index.html?debug, the real game, the real water and post chain, the catalog's own bloom and ember haze):
 *   starts the course with the autopilot, samples the page every ~250 ms for --game-laps laps (default 2) or --game-seconds, saves
 *   a screenshot every 30 s, at named main-line stations on every lap (game-lapL-at-<s>.png) and in a burst while the rig falls on
 *   lap 2 (game-collapse-NN.png), and reports the mean luminance per sample, the largest luminance step between neighbouring samples
 *   and the number of >= 10 % steps in any one second. This is a COARSE check (a screenshot loop at 4 Hz cannot see a 3 Hz flash):
 *   it catches a flash slow enough to sample and a screen that goes dark or white. The lava, geyser and lamp pulses are
 *   limited and measured in tests/caldera-flash.test.ts (the catalog has the lightning off); a proper flash analysis (Harding /
 *   PEAT) needs a video capture of a lap. Also look at the shots for any warning text about the visuals: there must be none.
 *
 * Exit: 0 all checks held, 1 a check failed, 2 the harness failed.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);
const out = resolve(flag('out', 'artifacts/caldera-gpu'));
const size = flag('size', '1280x720');
const quality = flag('quality', 'high');
const timeout = flag('timeout', '3000000');
const only = (flag('only', '') ?? '').toLowerCase();

/** The darkest mean luminance (0..1) a station may have, and the share of the open-water mean a cave or route station keeps. */
export const FLOOR_LUMA = 0.08;
export const ROUTE_RATIO = 0.6;

/** The lap of the main line (src/tracks/layouts/caldera/main.ts: CALDERA_LAP_M), the cave shell, the rig and the catastrophe (landmarks.ts). */
export const LAP_M = 5440;
export const CAVE = { s0: 1825, s1: 2573 };

const CHASE = 'back=12&up=5&look=60';
const FAR = 'back=12&up=5&look=150&lookUp=2';
const LOW = 'back=30&up=3&look=150';
const WIDE = 'back=30&up=12&look=100';
const DOOR = 'back=25&up=7&look=50&fov=90';
const FALL = 'back=25&up=10&look=100';
/** The rig stands high on the island to the left: a wider lens aimed up keeps the whole derrick in frame. */
const RIG = 'back=45&up=12&look=75&lookUp=20&fov=88';

/** The five hidden routes (layouts/caldera/routes.ts): branch index, name, length (m). */
export const ROUTES = [
  { i: 1, key: 'tube', name: 'The Lava Tube', len: 298.8, lap: 1 },
  { i: 2, key: 'vent', name: 'The Sulfur Works', len: 504.3, lap: 1 },
  { i: 3, key: 'ledge', name: 'The Geyser Ledge', len: 360.2, lap: 1 },
  { i: 4, key: 'rig', name: 'The Toppled Rig', len: 418.2, lap: 2 },
  { i: 5, key: 'obsidian', name: 'The Obsidian Vault', len: 491.3, lap: 1 },
];
/** Where each doorway is on the main line (the middle of calderaSecretMouths; the ledge is a jump entrance, see the secrets layout). */
export const DOORWAYS = [
  { key: 'tube', s: 332 }, { key: 'vent', s: 1045 }, { key: 'ledge', s: 1620 }, { key: 'rig', s: 2998 }, { key: 'obsidian', s: 4467 },
];

const pad = (n) => String(n).padStart(4, '0');
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** The brief's checklist, printed at the end and written under the sheet: what a person must see in the pictures. */
export const REVIEW = [
  'nothing in any view leaves the question "what is that supposed to be?": rock reads as rock, lava as lava, steel as steel',
  'lit emissive edge markers on BOTH edges of the channel, at regular spacing, at every squeeze, drop, geyser mound and corner (main-*, markers-*)',
  'lit arrow markers before every corner (markers-arrows-*, cave-turn-*)',
  'the next 150 m of route is visible in every station: fog and embers never hide it (far-*, markers-*)',
  'the boat is readable against the orange glow (every chase view)',
  'magma underlight on the water and the rock near the route, no dark box in the cavern or the hidden routes (cave-*, secret-*)',
  'NOTHING is drawn over the screen: no filter, no vignette, no lens layer; the embers are particles in the world (every view)',
  'no warning text about the visuals anywhere',
  'rig collapse: a tell on lap 1 (rig-tell-*), the fall and the splash (rig-fall-*), the wreck and the roaring maelstrom after (rig-wreck-*, rig-maelstrom-*)',
  'finale: lava cascade, a huge readable ramp, a readable landing zone, the ocean finish gate, steam (leap-*)',
  'the five doorways read as doorways, and the inside of each hidden route is lit (door-*, secret-*)',
];

/** The stations of the sheet: { name, spec (a tracks-full view), kind, note }. */
export function stations() {
  const list = [];
  const add = (name, spec, kind, note) => list.push({ name, spec, kind, note });

  for (let s = 0; s < LAP_M; s += 120) {
    const inCave = s >= CAVE.s0 && s <= CAVE.s1;
    add(`main-${pad(s)}`, `s:${s}&${CHASE}`, inCave ? 'cave' : 'main', 'edge markers both sides; route 60 m ahead; boat against the glow');
  }

  // Ash Basin and the Cape Sweep
  add('set-grid', `s:60&${CHASE}`, 'set', 'the grid: lit gate, harbour and lighthouse beside the water, not on it');
  add('set-sweep-entry', `s:150&${CHASE}`, 'set', 'the first corner: lit arrows before it');

  // Geyser Bay
  add('bay-mound', `s:1000&${CHASE}`, 'set', 'the small mound: lit markers at the crest');
  add('bay-arches', `s:1250&${WIDE}`, 'set', 'sea arches spanning the channel with 34 m or more of clearance');
  add('bay-geyser-pre', `s:1430&${CHASE}`, 'set', 'the Great Geyser mound ahead: lit markers on its edges');
  add('bay-geyser', `s:1500&${WIDE}`, 'set', 'the Great Geyser: the plume swells (never flashes); jet pad readable');
  add('bay-shelf', `s:1330&${CHASE}`, 'set', 'the climb onto the lava shelf');

  // Magma Tube Cavern
  add('cave-mouth', `s:1790&${CHASE}`, 'cave', 'the cavern mouth from outside: lit rim, the glow inside');
  add('cave-in', `s:1850&${CHASE}`, 'cave', 'just inside: magma curtain, lit studs along the walls');
  add('cave-drop1', `s:1950&${FALL}`, 'cave', 'the first drop: lit markers at the brink');
  add('cave-winding', `s:2100&${CHASE}`, 'cave', 'the winding section');
  add('cave-deep', `s:2300&${FALL}`, 'cave', 'the deep drop');
  add('cave-turn-a', `s:2380&${CHASE}`, 'cave', 'a corner: lit arrow 90 m and 45 m before it');
  add('cave-turn-b', `s:2480&${CHASE}`, 'cave', 'a corner: lit arrows');
  add('cave-exit', `s:2560&${CHASE}`, 'cave', 'out of the cavern into the whirlpool basin');

  // Whirlpool Slingshot
  add('whirl-entry', `s:2640&${CHASE}`, 'set', 'the entry of the 270 degree turn: the foam bands of the current ahead');
  add('whirl-in', `s:2760&${WIDE}`, 'set', 'inside the turn: the rim lit, lace foam bands lying on the banked water');
  add('whirl-mid', `s:3221&${WIDE}`, 'set', 'the middle of the turn, lap 1: the rig standing intact');
  add('whirl-rim', `s:3810&${CHASE}`, 'set', 'the rim and the right turn out of it');
  add('whirl-exit', `s:3990&${CHASE}`, 'set', 'out of the whirlpool');

  // Basalt Arch Gauntlet
  add('gauntlet-a', `s:4060&${WIDE}`, 'set', 'the first basalt arches: 28 m or more of clearance, lit ribs');
  add('gauntlet-b', `s:4305&${WIDE}`, 'set', 'the terrace: arches, lava falls on the walls');
  add('gauntlet-c', `s:4800&${WIDE}`, 'set', 'the second climb');

  // Magma Falls Leap (the finale)
  add('leap-approach', `s:4920&${CHASE}`, 'set', 'the run-up: lava cascade ahead, the ramp readable');
  add('leap-ramp', `s:5000&${WIDE}`, 'set', 'the huge ramp: lit stripes along the lip, beacons');
  add('leap-lip', `s:5035&back=25&up=8&look=80`, 'set', 'the lip and the lava river beneath it');
  add('leap-face', `s:5100&${WIDE}`, 'set', 'the fall face and the cascade, steam');
  add('leap-foot', `s:5155&${CHASE}`, 'set', 'the foot of the fall: the landing zone starts, lit beacons');
  add('leap-landing', `s:5250&${WIDE}`, 'set', 'the landing zone: readable, level, lit');
  add('leap-gate', `s:5380&${CHASE}`, 'set', 'the ocean finish gate');
  add('leap-line', `s:5430&${CHASE}`, 'set', 'across the line and into the Ash Basin again');

  // 150 m looks: the haze must not hide the route
  for (const [name, s] of [['bay', 1500], ['cave', 2200], ['whirl', 3221], ['gauntlet', 4500], ['leap', 5042], ['sweep', 400]]) {
    add(`far-${name}`, `s:${s}&${FAR}`, name === 'cave' ? 'cave' : 'far', 'the next 150 m of route is visible through the fog and the embers');
  }

  // low looks along the lit marker rows
  add('markers-straight', `s:600&${LOW}`, 'marker', 'the lit edge posts in a row on both edges');
  add('markers-bay', `s:1100&${LOW}`, 'marker', 'posts at the mound and the S-bends');
  add('markers-cave', `s:2200&back=20&up=3&look=150`, 'cave', 'posts and studs along the cavern walls');
  add('markers-arrows-sweep', `s:70&${LOW}`, 'marker', 'arrows before the first sweep');
  add('markers-arrows-whirl', `s:2540&${LOW}`, 'marker', 'arrows before the whirlpool turn');
  add('markers-gauntlet', `s:4400&${LOW}`, 'marker', 'posts through the gauntlet');

  // the rig collapse: lap 1 tell, the fall (cat=0 forced into phase 1, catT is the fraction through the fall), lap 2 wreck
  add('rig-tell-2850', `s:2850&${RIG}`, 'rig', 'lap 1: the tell (the derrick leans, steam bursts and sparks hint at it)');
  add('rig-tell-2950', `s:2950&${RIG}`, 'rig', 'lap 1: the rig from close');
  for (const [name, t] of [['25', 0.25], ['60', 0.6], ['95', 0.95]]) {
    add(`rig-fall-${name}`, `s:2900&${RIG}&cat=0&catT=${t}`, 'rig', `the rig falling, ${name} % of the way to the splash`);
  }
  add('rig-wreck-2900', `s:2900&${RIG}&lap=2`, 'rig', 'lap 2: the wreck and the fallen derrick');
  add('rig-wreck-3000', `s:3000&${FALL}&lap=2`, 'rig', 'lap 2: the toppled rig spur open at its mouth');
  add('rig-maelstrom-3221', `s:3221&${WIDE}&lap=2`, 'rig', 'lap 2: the roaring maelstrom in the basin');
  add('rig-maelstrom-3500', `s:3500&${CHASE}&lap=2`, 'rig', 'lap 2: the rim after the collapse');

  // close looks: each of these must be nameable at a glance
  for (const [name, spec, note] of [
    ['gate', `s:5420&back=40&up=6&look=40&lookUp=6`, 'the harbour gate: column pylons, iron girder, chequer board, quays and lighthouse'],
    ['startlamps', `s:0&back=6&up=8&look=22&lookUp=3`, 'the start lights: five domed lenses in iron hoods'],
    ['slab', `s:504&back=30&up=5&look=0`, 'a breakable barrier: jagged obsidian and pumice blades with the amber warning line'],
    ['geyser', `s:1490&back=40&up=8&look=0&lookUp=10`, 'the Great Geyser: a tall white jet, falling spray, foam at its foot'],
    ['ledge', `s:1590&back=30&up=6&look=30&lookUp=4`, 'the Geyser Ledge: a raised rock channel with braziers'],
    ['portal', `s:1770&back=30&up=6&look=40&lookUp=8`, 'the cavern mouth: a broken cap of basalt columns'],
    ['curtain', `s:2290&back=35&up=5&look=5&lookUp=3`, 'a magma curtain: separate threads from a rock lintel, the way through open'],
    ['swirl', `s:3190&back=25&up=14&look=60`, 'the swirl with the glowing vent: lace foam wound round a dark throat'],
    ['arch', `s:4070&back=20&up=5&look=40&lookUp=10`, 'a basalt arch: jointed columns, strata, glowing joints'],
    ['falls', `s:4640&back=45&up=7&look=10&lookUp=6`, 'the gauntlet magma falls: pouring from a notched crest into splash pools'],
    ['face', `s:5070&back=60&up=8&look=0&lookUp=16`, 'the leap face: towers with braziers, magma falls, landing chevrons'],
  ]) add(`close-${name}`, spec, 'set', note);

  // the five doorways, and the inside of each hidden route
  for (const d of DOORWAYS) add(`door-${d.key}`, `s:${d.s}&${DOOR}`, 'secret', `the ${d.key} doorway in the wall`);
  add('door-rig-open', `s:2998&${DOOR}&lap=2`, 'secret', 'the rig doorway after the collapse (the rock plug is gone)');
  for (const r of ROUTES) {
    for (const pct of [15, 50, 85]) {
      const at = Math.round((r.len * pct) / 100);
      add(`secret-${r.key}-${pct}`, `b:${r.i}:${at}&${CHASE}${r.lap === 2 ? '&lap=2' : ''}`, 'secret', `${r.name}: lit markers, lit interior`);
    }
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
    'scripts/smoke.mjs', `dev/tracks-full.html?track=caldera&quality=${quality}`,
    '--size', size, '--wait-for', 'window.__ready === true', '--steps', 'dev/tracks-full-shots.mjs', '--timeout', timeout,
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], { FULL_SHOTS_VIEWS: views, FULL_SHOTS_TRACKS: 'caldera', FULL_SHOTS_DIR: out, FULL_SHOTS_PARAMS: 'hud=0' }, (l) => lines.push(l));

  const rows = [];
  const re = /^caldera-(\S+)\s+\d+ ms\s+draws (\d+)\s+tris (\d+)\s+luma ([\d.]+)\s+black ([\d.]+)\s+white ([\d.]+)/;
  for (const l of lines) {
    const m = re.exec(l.replace(/^\[[^\]]*\]\s*/, '').trim());
    // the harness reports the mean luminance in 0..255
    if (m) rows.push({ name: m[1], draws: +m[2], tris: +m[3], luma: Number((+m[4] / 255).toFixed(4)), black: +m[5], white: +m[6] });
  }
  const magenta = new Set();
  for (const l of lines) {
    const m = /caldera-(\S+).*MAGENTA/.exec(l);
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
    if (r.luma < FLOOR_LUMA) problems.push(`${r.name}: mean luminance ${r.luma} under the floor ${FLOOR_LUMA}`);
    if (kind !== 'main' && r.ratio !== null && r.ratio < ROUTE_RATIO) problems.push(`${r.name}: luminance ${r.ratio} of the open-water stations (< ${ROUTE_RATIO})`);
    if (r.black > 0.25) problems.push(`${r.name}: ${Math.round(r.black * 100)} % black`);
    if (r.white > 0.25) problems.push(`${r.name}: ${Math.round(r.white * 100)} % white`);
    if (magenta.has(r.name)) problems.push(`${r.name}: magenta pixels (a material did not compile)`);
  }
  const report = {
    at: new Date().toISOString(), mode: has('no-webgpu') ? 'WebGL fallback (NOT evidence)' : 'WebGPU', quality, stations: list.length,
    floorLuma: FLOOR_LUMA, routeRatio: ROUTE_RATIO, mainMeanLuma: Number(mainMean.toFixed(4)), problems, rows,
  };
  writeFileSync(resolve(out, 'caldera-gpu-report.json'), JSON.stringify(report, null, 1));
  const cells = list.map((s) => {
    const r = rows.find((x) => x.name === s.name);
    return `<figure><img src="caldera-${s.name}.png" loading="lazy" width="320"><figcaption>${s.name}<br>${r ? `luma ${r.luma} (${r.ratio ?? '?'} of open water) black ${r.black}` : 'no data'}<br><i>${s.note}</i></figcaption></figure>`;
  });
  writeFileSync(resolve(out, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Caldera Abyss, station sheet</title>
<style>body{font:13px system-ui;background:#111;color:#ddd;margin:12px}main{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:320px}img{display:block}i{color:#c9a}</style>
<h1>Station sheet (${report.mode}, ${quality})</h1>
<p>Look at every picture against the list:</p><ul>${REVIEW.map((l) => `<li>${l}</li>`).join('')}</ul>
<p>${problems.length ? '<b>PROBLEMS</b><br>' + problems.join('<br>') : 'no numeric problems'}</p><main>${cells.join('')}</main>`);
  console.log(`\nstations ${list.length}, reported ${rows.length}, open-water mean luma ${mainMean.toFixed(4)}, mode ${report.mode}`);
  if (problems.length) console.log('PROBLEMS\n  - ' + problems.join('\n  - '));
  else console.log('no numeric problems (now look at the sheet)');
  console.log('LOOK FOR\n  - ' + REVIEW.join('\n  - '));
  console.log(`sheet ${relative(process.cwd(), resolve(out, 'index.html'))}`);
  return problems.length ? (code === 0 ? 1 : 2) : 0;
}

async function game() {
  const steps = resolve(out, 'caldera-gpu-game-steps.mjs');
  mkdirSync(out, { recursive: true });
  const seconds = Number(flag('game-seconds', '420'));
  const laps = Number(flag('game-laps', '2'));
  // NOTE: the generated script avoids template literals and dollar-brace sequences on purpose (it is built inside a template literal).
  writeFileSync(steps, `
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const out = ${JSON.stringify(out)};
const SECONDS = ${seconds};
const LAPS = ${laps};
export default async function run({ page, log }) {
  await page.waitForFunction(() => window.__sw, null, { timeout: 120000 });
  await page.evaluate(() => window.__sw.quality(${JSON.stringify(quality)}));
  await page.evaluate(() => window.__sw.race('caldera', 'arcade', 'valkyrie', true));
  const meanLuma = (b64) => page.evaluate(async (data) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 160, 90);
    const d = g.getImageData(0, 0, 160, 90).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return sum / (d.length / 4);
  }, b64);
  // named main-line stations: the grid, the cape, the mound, the Great Geyser, the cavern mouth and deep drop, the rig, the whirl, the rim, the gauntlet, the lip, the landing
  const MARKS = [100, 400, 1000, 1500, 1850, 2300, 2700, 2985, 3221, 3810, 4400, 4900, 5035, 5155, 5350];
  const doneMarks = new Set(); let collapseShots = 0;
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
    // lap 2: the rig falls when the leader passes s 2614 and splashes 3 s later; keep a burst of shots while the player is near it
    if (snap.lap === 2 && snap.branch === 0 && snap.mainS >= 2600 && snap.mainS <= 3100 && collapseShots < 16) {
      collapseShots++;
      writeFileSync(resolve(out, 'game-collapse-' + String(collapseShots).padStart(2, '0') + '-s' + snap.mainS + '.png'), shot);
    }
    if (t - lastShot >= 30) { lastShot = t; writeFileSync(resolve(out, 'game-' + String(Math.round(t)).padStart(4, '0') + 's-lap' + snap.lap + '-main' + snap.mainS + '.png'), shot); }
    if (snap.phase !== phase) { phase = snap.phase; log('phase ' + phase + ' at ' + t.toFixed(1) + ' s'); }
    if (snap.phase === 'finished' || snap.lap > LAPS) break; // the lap counter is 1-based: it passes LAPS when the last wanted lap is done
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
  const dark = samples.filter((s) => s.luma < ${FLOOR_LUMA * 0.6}).length; const white = samples.filter((s) => s.luma > 0.92).length;
  const graphics = await page.evaluate(() => window.__sw.graphics());
  const report = { samples: samples.length, worstStep: Number(worst.toFixed(3)), worstStepAt: at, stepsOver10PercentInOneSecond: perSecond, darkSamples: dark, whiteSamples: white, collapseShots, graphics, series: samples };
  writeFileSync(resolve(out, 'caldera-gpu-game.json'), JSON.stringify(report, null, 1));
  log('game: ' + samples.length + ' samples, worst luminance step ' + worst.toFixed(3) + ' at ' + at + ' s, >=10% steps in one second: ' + perSecond + ', dark ' + dark + ', white ' + white + ', collapse shots ' + collapseShots);
  if (perSecond > 3 || dark > samples.length * 0.2 || white > samples.length * 0.2) { log('GAME CHECK FAILED: see caldera-gpu-game.json'); process.exitCode = 1; }
  if (collapseShots === 0) { log('NO COLLAPSE SHOTS: the player never reached s 2600 to 3100 on lap 2 (raise --game-seconds or check the laps of the course)'); process.exitCode = 1; }
}
`);
  const code = await run('node', [
    'scripts/smoke.mjs', 'index.html?debug', '--size', size, '--steps', steps, '--timeout', String(Number(timeout)),
    ...(has('no-webgpu') ? ['--no-webgpu'] : []), ...(has('headed') ? ['--headed'] : []),
  ], {});
  console.log(`\ngame check exit ${code}; report ${relative(process.cwd(), resolve(out, 'caldera-gpu-game.json'))}`);
  console.log('Also look at the game-*.png shots, especially game-collapse-*.png (the fall and the splash) and game-lap1-at-2985.png (the tell):');
  console.log('  - ' + REVIEW.join('\n  - '));
  return code;
}

const HELP = `CALDERA ABYSS GPU check (see the comment at the top of dev/caldera-gpu-check.mjs)
  node dev/caldera-gpu-check.mjs                 station sheet (about 120 chase views) and luminance report
  node dev/caldera-gpu-check.mjs --game          the real game with the autopilot for --game-laps laps (2: the rig falls on lap 2)
  node dev/caldera-gpu-check.mjs --list          print the stations and exit
  node dev/caldera-gpu-check.mjs --help          print this text and exit
options
  --only <text>          only the stations whose name contains the text (cave, rig, secret, far, markers, leap, door ...)
  --out <dir>            output directory (default artifacts/caldera-gpu)
  --size WxH             window size (default 1280x720)
  --quality <preset>     ultra | high | medium | low (default high)
  --no-webgpu            WebGL2 fallback: the harness runs, the numbers are NOT evidence
  --headed               show the browser
  --timeout <ms>         harness timeout (default 3000000)
  --game-seconds <s>     the longest the game run may last (default 420)
  --game-laps <n>        laps to drive in --game (default 2)
exit: 0 all checks held, 1 a check failed, 2 the harness failed`;

// Importing this file (the test reads stations()) runs nothing; only running it does.
const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (has('help') || has('h')) {
    console.log(HELP);
    process.exit(0);
  }
  if (has('list')) {
    const list = stations();
    for (const s of list) console.log(`${s.name.padEnd(28)} ${s.kind.padEnd(7)} ${s.spec}`);
    console.log(`${list.length} stations`);
    process.exit(0);
  }
  if (!existsSync('scripts/smoke.mjs')) {
    console.error('run this from the repository root');
    process.exit(2);
  }
  process.exit(await (has('game') ? game() : stationSheet()));
}
