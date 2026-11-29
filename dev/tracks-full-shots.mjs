/**
 * Multi-shot script for scripts/smoke.mjs --steps, for dev/tracks-full.html (the full-stack harness: forge materials +
 * real pipeline + real water). Cycles a preset or custom list of views in ONE page load: window.__setView(view) +
 * window.__frame(n), saves <dir>/<track>-<name>.png, prints per-shot draw calls / triangles / mean luminance / black
 * and magenta fractions (a cheap "is it black or pink" check), logs every NEW console error, and can dump the scene audit.
 *
 *   # the QA set (Solaris start bay ... plunge + cove; Ironvale tunnel ... vortex lift) on both tracks
 *   FULL_SHOTS_TRACKS=solaris,ironvale node scripts/smoke.mjs "dev/tracks-full.html?quality=high" --no-webgpu \
 *     --size 960x540 --wait-for "window.__ready === true" --steps dev/tracks-full-shots.mjs --timeout 3000000
 *
 *   # custom views ("name=spec" or just spec, separated by ';'), spec extras after '&' apply to that shot only
 *   FULL_SHOTS_VIEWS="arch=lm:giantArch;wreck=lm:railBridgeWreck&lap=2" FULL_SHOTS_TRACKS=solaris ...
 *
 * Environment variables (all optional):
 *   FULL_SHOTS_PRESET   qa (default: landmark / sector views, see QA below) | chase (gameplay cameras, see CHASE) | all (both)
 *                       | sectors (overview + one view per sector) | audit (no shots)
 *   FULL_SHOTS_VIEWS    custom list (overrides the preset)
 *   FULL_SHOTS_TRACKS   comma-separated (solaris,ironvale). Default: the track in the page URL
 *   FULL_SHOTS_PARAMS   query-style extras applied to the whole run (e.g. "lap=2&time=90&quality=medium")
 *   FULL_SHOTS_FRAMES   frames rendered per shot (default 1)
 *   FULL_SHOTS_DIR      output directory (default artifacts/tracks/full)
 *   FULL_SHOTS_AUDIT    "1": write <dir>/<track>-audit.json and print its summary
 *   FULL_SHOTS_ONLY     substring filter on the shot name (e.g. "grotto")
 * Exit status is that of smoke.mjs (a console error in the page makes it 1).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const env = process.env;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** [name, view spec]. Specs name sectors / landmarks of the layouts (dev/tracks-README.md has the grammar). */
export const QA = {
  solaris: [
    ['overview', 'overview'],
    ['startbay', 'sector:startBay'],
    ['startbay-grid', 'cam:0,3.2,28,0,2,-60'],
    ['marina-alt', 'lm:marinaDocks&alt=1'],
    ['colonnade', 'sector:sunkenColonnade'],
    ['colonnade-arches', 'lm:templeArches'],
    ['colonnade-ruins-low', 'lm:colonnadeRuins&dist=40'],
    ['seaarches', 'sector:azureSeaArches'],
    ['seaarches-giant', 'lm:giantArch'],
    ['seaarches-lagoon', 'lm:seaArchLagoon'],
    ['grotto-mouth', 'lm:grottoMouth'],
    ['grotto-mouth-alt', 'lm:grottoMouth&alt=1'],
    // the landmark cameras of the cave sit OUTSIDE the rock: the interior needs chase cameras on the Grotto branch (index 2)
    ['grotto-in-mouth', 'b:2:20&back=30&up=5&look=60'],
    ['grotto-in-cave', 'b:2:300&back=14&up=3&look=60'],
    ['grotto-in-exit', 'b:2:480&back=14&up=3&look=60'],
    ['harbor-lap1', 'sector:bronzeColossusHarbor'],
    ['harbor-colossus-lap1', 'lm:colossusArch'],
    ['harbor-lap2', 'sector:bronzeColossusHarbor&lap=2'],
    ['harbor-barge-lap2', 'lm:bargeImpact&lap=2'],
    ['harbor-ramp-lap2', 'lm:bargeRamp&lap=2&alt=1'],
    ['aqueduct', 'sector:aqueductSluice'],
    ['aqueduct-start', 'lm:aqueductStart'],
    ['canal', 'sector:stoneCanal'],
    ['plunge', 'sector:steppedPlunge'],
    ['plunge-steps', 'lm:plungeSteps&alt=1'],
    ['cove', 'sector:plungePoolAndCove'],
    ['cove-pool', 'lm:plungePool'],
    ['finish', 'lm:finishGantry'],
  ],
  ironvale: [
    ['overview', 'overview'],
    ['starttunnel', 'sector:startTunnel'],
    ['tunnel-intake', 's:240&back=14&up=5&look=60'],
    ['blastdoors', 'lm:blastDoors'],
    ['reservoir', 'sector:upperReservoir'],
    ['reservoir-gantries', 'lm:reservoirGantries'],
    ['reservoir-dam', 'lm:damBody'],
    ['spillway', 'sector:megaSpillway'],
    ['spillway-crest', 'lm:spillwayCrest'],
    ['spillway-chute', 'lm:bafflesTerrace'],
    ['spillway-basin', 'lm:stillingBasin'],
    ['sluice-gate', 'lm:floodgateSluice4'],
    ['penstock', 'b:pen:200&back=14&up=3&look=60'],
    ['gorge', 'sector:ironGorge'],
    ['gorge-bridge-lap1', 'lm:railBridgeDeck'],
    ['gorge-bridge-lap2', 'lm:railBridgeDeck&lap=2'],
    ['gorge-wreck-lap2', 'lm:railBridgeWreck&lap=2'],
    ['rapids', 'sector:outflowRapids'],
    ['rapids-drums', 'lm:fuelDrumField'],
    ['vortex-base', 'lm:vortexLiftBase'],
    ['vortex-lift', 'sector:vortexLift'],
    ['finalrun', 'sector:finalRun'],
  ],
};

/** Gameplay cameras (5-8 m over the water behind the boat): what the player sees. */
export const CHASE = {
  solaris: [
    ['chase-start', 's:2&back=14&up=5&look=60'],
    ['chase-colonnade', 's:600&back=14&up=5&look=60'],
    ['chase-seaarches', 's:1500&back=14&up=5&look=60'],
    ['chase-harbor', 's:2350&back=14&up=5&look=60'],
    ['chase-harbor-lap2', 's:2350&back=14&up=5&look=60&lap=2'],
    ['chase-aqueduct', 's:2900&back=14&up=5&look=60'],
    ['chase-plunge', 's:3700&back=20&up=8&look=60'],
    ['chase-cove', 's:3950&back=14&up=5&look=60'],
  ],
  ironvale: [
    ['chase-tunnel', 's:100&back=14&up=5&look=60'],
    ['chase-tunnel-end', 's:460&back=14&up=5&look=60'],
    ['chase-reservoir', 's:1000&back=14&up=5&look=60'],
    ['chase-spillway-crest', 's:1400&back=14&up=5&look=60'],
    ['chase-chute', 's:1700&back=20&up=8&look=60'],
    ['chase-gorge', 's:2400&back=14&up=5&look=60'],
    ['chase-bridge-lap1', 's:2800&back=14&up=5&look=60'],
    ['chase-bridge-lap2', 's:2800&back=14&up=5&look=60&lap=2'],
    ['chase-rapids', 's:3600&back=14&up=5&look=60'],
    ['chase-vortex', 's:3900&back=14&up=5&look=60'],
    ['chase-final', 's:4300&back=14&up=5&look=60'],
  ],
};

function parseCustom(text) {
  return text.split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^([A-Za-z0-9_-]+)=(.+)$/.exec(s);
    return m && !/^(cam|lm|sector|s|b)$/.test(m[1]) ? [m[1], m[2]] : [slug(s.split('&')[0]), s];
  });
}

export default async function run({ page, log }) {
  const dir = resolve(env.FULL_SHOTS_DIR ?? 'artifacts/tracks/full');
  mkdirSync(dir, { recursive: true });
  const frames = Number(env.FULL_SHOTS_FRAMES ?? '1');
  const preset = env.FULL_SHOTS_PRESET ?? 'qa';
  const extras = Object.fromEntries(new URLSearchParams(env.FULL_SHOTS_PARAMS ?? ''));
  const only = (env.FULL_SHOTS_ONLY ?? '').toLowerCase();
  const custom = env.FULL_SHOTS_VIEWS ? parseCustom(env.FULL_SHOTS_VIEWS) : null;
  const wantAudit = env.FULL_SHOTS_AUDIT === '1' || preset === 'audit';

  const current = await page.evaluate(() => window.__info().track);
  const tracks = (env.FULL_SHOTS_TRACKS ?? current).split(',').map((s) => s.trim()).filter(Boolean);
  const layer = await page.evaluate(() => window.__layer);
  const failures = await page.evaluate(() => window.__layerFailures);
  log(`layer ${layer}${failures.length ? ' DEGRADED: ' + failures.join(' // ') : ''}`);

  for (const track of tracks) {
    const needSwitch = track !== (await page.evaluate(() => window.__info().track));
    if (needSwitch || Object.keys(extras).length > 0) {
      await page.evaluate(([t, x]) => window.__setParams({ ...x, track: t }), [track, extras]);
    }
    const info = await page.evaluate(() => window.__info());
    log(`${track}: layer ${info.layer} backend ${info.backend} timings ${JSON.stringify(info.timings)} sectors ${info.sectors.length} landmarks ${info.landmarks.length}`);
    if (info.water) log(`  water ${JSON.stringify(info.water)}`);

    if (wantAudit) {
      const audit = await page.evaluate(() => window.__audit());
      writeFileSync(resolve(dir, `${track}-audit.json`), JSON.stringify(audit, null, 1));
      const kinds = Object.entries(audit.materials).sort((a, b) => b[1].tris - a[1].tris);
      log(`  audit: ${audit.totals.meshes} meshes (${audit.totals.visibleMeshes} visible), ${audit.totals.tris} tris, ${audit.totals.instances} instances; ` +
        `forge kinds ${kinds.length}; terrain meshes ${audit.terrain.meshes}, missing aWaterY ${audit.terrain.missingAWaterY.length}, ` +
        `mixed-sentinel tris ${audit.terrain.mixedTris}; non-finite ${audit.nonFinitePositions.length}; ` +
        `lights ${JSON.stringify(audit.lights)}; shadow casters ${audit.shadows.casters} receivers ${audit.shadows.receivers}`);
      for (const [name, u] of kinds) log(`    ${name.padEnd(28)} meshes ${String(u.meshes).padStart(4)} tris ${String(u.tris).padStart(8)} inst ${String(u.instances).padStart(5)} cast ${u.cast}/${u.meshes}`);
      for (const m of audit.nonForgeMaterials.slice(0, 14)) log(`    [custom] ${m.name.padEnd(26)} ${m.type} meshes ${m.meshes} tris ${m.tris} transparent ${m.transparent} emissiveNode ${m.hasEmissiveNode} fragmentNode ${m.hasFragmentNode}`);
    }
    if (preset === 'audit') continue;

    let list;
    if (custom) list = custom;
    else if (preset === 'sectors') list = (await page.evaluate(() => window.__viewList(10, false))).map((v) => [slug(v), v]);
    else if (preset === 'chase') list = CHASE[track] ?? [];
    else if (preset === 'all') list = [...(QA[track] ?? []), ...(CHASE[track] ?? [])];
    else list = QA[track] ?? [['overview', 'overview']];
    if (only) list = list.filter(([n]) => n.includes(only));

    const rows = [];
    for (const [name, spec] of list) {
      const t0 = Date.now();
      const errBefore = await page.evaluate(() => window.__errors.length);
      const warnBefore = await page.evaluate(() => window.__warnings.length);
      const cam = await page.evaluate((v) => window.__setView(v), spec);
      const stats = await page.evaluate((n) => window.__frame(n), frames);
      const file = `${track}-${name}`;
      await page.screenshot({ path: resolve(dir, `${file}.png`) });
      const newErrors = await page.evaluate((n) => window.__errors.slice(n), errBefore);
      const newWarnings = await page.evaluate((n) => window.__warnings.slice(n), warnBefore);
      const im = stats.image;
      rows.push({ name, spec, ms: Date.now() - t0, draws: stats.drawCalls, tris: stats.triangles, meshes: stats.meshes, mainS: cam.mainS, image: im });
      const flags = [];
      if (im) {
        if (im.black > 0.25) flags.push(`BLACK ${im.black}`);
        if (im.magenta > 0.005) flags.push(`MAGENTA ${im.magenta}`);
        if (im.white > 0.25) flags.push(`WHITE ${im.white}`);
        if (im.flat > 0.6) flags.push(`FLAT ${im.flat}`);
      }
      log(`${file}  ${Date.now() - t0} ms  draws ${stats.drawCalls}  tris ${stats.triangles}  luma ${im?.meanLuma}  black ${im?.black} white ${im?.white}${flags.length ? '  <<' + flags.join(' ') + '>>' : ''}`);
      for (const e of newErrors) log(`  ! ${String(e).slice(0, 400)}`);
      for (const w of newWarnings) if (!/toNonIndexed|GL Driver Message|powerPreference/.test(w)) log(`  ~ ${String(w).slice(0, 240)}`);
    }
    writeFileSync(resolve(dir, `${track}-shots.json`), JSON.stringify({ track, info, rows }, null, 1));
  }
}
