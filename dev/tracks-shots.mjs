/**
 * Multi-shot script for scripts/smoke.mjs --steps. Cycles a list of views in ONE page load, calling
 * window.__setView(view) + window.__frame(n) and saving artifacts/tracks/<track>-<view>.png, then prints a
 * per-view draw-call / triangle table and writes artifacts/tracks/<track>-budget.json.
 *
 * Usage (no GPU in this container: always --no-webgpu; the page must already have loaded the track):
 *
 *   # overview + every sector of Solaris (default view list = window.__viewList())
 *   node scripts/smoke.mjs "dev/tracks.html?track=solaris&hud=1" --no-webgpu \
 *     --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 600000
 *
 *   # both tracks in one run, side/high alternate angle for every sector too
 *   TRACK_SHOTS_TRACKS=solaris,ironvale TRACK_SHOTS_ALT=1 node scripts/smoke.mjs "dev/tracks.html" --no-webgpu \
 *     --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 900000
 *
 *   # draw-call budget only (no PNGs): prints the table, writes artifacts/tracks/<track>-budget.json
 *   TRACK_SHOTS_BUDGET=1 node scripts/smoke.mjs "dev/tracks.html?track=ironvale" --no-webgpu \
 *     --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 600000
 *
 * Environment variables (all optional):
 *   TRACK_SHOTS_VIEWS    comma- or ;-separated view specs (e.g. "overview,sector:colonnade,s:1200,b:1:100,lm:barge");
 *                        a spec may carry extras: "s:900&look=120&up=30", "overview&alt=1", "cam:0,40,60,0,0,-200"
 *                        Default: window.__viewList(): overview + one view per exported sector (or 10 spaced s: views).
 *   TRACK_SHOTS_LANDMARKS "1": also add one lm:<name> view per exported landmark to the default list
 *   TRACK_SHOTS_TRACKS   comma-separated tracks to cycle (solaris,ironvale). Default: the track in the page URL.
 *   TRACK_SHOTS_PARAMS   query-style extras applied to the whole run, e.g. "lap=2&mode=slalom&quality=medium&shadows=1"
 *   TRACK_SHOTS_ALT      "1": also shoot every sector/landmark view a second time with &alt=1 (suffix "-alt")
 *   TRACK_SHOTS_FRAMES   frames rendered per shot (default 2)
 *   TRACK_SHOTS_DIR      output directory (default artifacts/tracks)
 *   TRACK_SHOTS_BUDGET   "1": no PNGs, just the stats table (still renders each view once)
 *   TRACK_SHOTS_PNG      "1": with BUDGET, also save PNGs
 *
 * Exit status is that of smoke.mjs (page console errors make it 1). Each shot also logs any NEW console error.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const env = process.env;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export default async function run({ page, log }) {
  const dir = resolve(env.TRACK_SHOTS_DIR ?? 'artifacts/tracks');
  mkdirSync(dir, { recursive: true });
  const frames = Number(env.TRACK_SHOTS_FRAMES ?? '2');
  const budgetOnly = env.TRACK_SHOTS_BUDGET === '1';
  const savePng = !budgetOnly || env.TRACK_SHOTS_PNG === '1';
  const wantAlt = env.TRACK_SHOTS_ALT === '1';
  const extras = Object.fromEntries(new URLSearchParams(env.TRACK_SHOTS_PARAMS ?? ''));
  // views are separated by ';' or by a comma followed by a view keyword (cam:x,y,z,tx,ty,tz keeps its commas)
  const customViews = (env.TRACK_SHOTS_VIEWS ?? '')
    .split(/;|,(?=(?:overview|s:|b:|lm:|sector:|flyover|cam:))/)
    .map((s) => s.trim()).filter(Boolean);

  const current = await page.evaluate(() => window.__info().track);
  const tracks = (env.TRACK_SHOTS_TRACKS ?? current).split(',').map((s) => s.trim()).filter(Boolean);

  for (const track of tracks) {
    if (Object.keys(extras).length > 0 || track !== (await page.evaluate(() => window.__info().track))) {
      await page.evaluate(([t, x]) => window.__setParams({ ...x, track: t }), [track, extras]);
    }
    const info = await page.evaluate(() => window.__info());
    log(`${track}: stub=${info.stub} build=${info.buildMs}ms sectors=${info.sectors.length} landmarks=${info.landmarks.length}`);
    const views = customViews.length > 0 ? customViews : await page.evaluate((lm) => window.__viewList(10, lm), env.TRACK_SHOTS_LANDMARKS === '1');
    const jobs = [];
    for (const v of views) {
      jobs.push({ view: v, suffix: '' });
      if (wantAlt && /^(sector|lm):/.test(v)) jobs.push({ view: `${v}&alt=1`, suffix: '-alt' });
    }

    const rows = [];
    for (const job of jobs) {
      const t0 = Date.now();
      const errBefore = await page.evaluate(() => window.__errors.length);
      const cam = await page.evaluate((v) => window.__setView(v), job.view);
      const stats = await page.evaluate((n) => window.__frame(n), frames);
      const name = job.suffix ? `${track}-${slug(job.view.split('&')[0])}${job.suffix}` : `${track}-${slug(job.view)}`;
      if (savePng) await page.screenshot({ path: resolve(dir, `${name}.png`) });
      const newErrors = await page.evaluate((n) => window.__errors.slice(n), errBefore);
      const ms = Date.now() - t0;
      rows.push({ view: job.view, name, ms, ...stats, mainS: cam.mainS });
      log(`${name}  ${ms} ms  draws ${stats.drawCalls} (scenery ${stats.sceneryDrawCalls})  tris ${stats.triangles}  meshes ${stats.meshes}`);
      for (const e of newErrors) log(`  ! ${String(e).slice(0, 300)}`);
    }

    const worst = rows.reduce((a, r) => (r.drawCalls > a.drawCalls ? r : a), rows[0]);
    const totalMs = rows.reduce((a, r) => a + r.ms, 0);
    log(`${track}: ${rows.length} shots in ${(totalMs / 1000).toFixed(1)} s; max draws ${worst.drawCalls} at ${worst.view}; budget 120 for the WHOLE game`);
    writeFileSync(resolve(dir, `${track}-budget.json`), JSON.stringify({ track, info, rows }, null, 1));
  }
}
