/**
 * Before / after look check for the budget pass (scripts/smoke.mjs `--steps` module).
 *
 * For each track it builds the runtime twice at the same quality: first WITHOUT the budget pass
 * (`window.__tracksBudget = { enabled: false }`: kit chunks per module anchor, no culling, no palettes, the pre-budget
 * look) and then with it, renders the same views with the same cameras and writes one montage per view
 * `<dir>/<track>-<nn>-<view>.png` = [ before | after | amplified difference ] plus a table of difference statistics.
 * Differences inside the fog distance should be zero or tiny (far-field palette tint, folded shadow flags); anything
 * big is a regression (missing or popping geometry).
 *
 *   node scripts/smoke.mjs "dev/tracks.html" --no-webgpu --size 640x360 --wait-for "window.__ready === true" \
 *     --steps dev/tracks-budget-shots.mjs --timeout 900000
 *
 * Environment variables (all optional):
 *   TRACK_BSHOTS_TRACKS   solaris,ironvale        TRACK_BSHOTS_QUALITY  high (or ultra|medium|low)
 *   TRACK_BSHOTS_N        chase views per track (default 10, evenly spaced along the main line)
 *   TRACK_BSHOTS_VIEW     chase parameters (default "back=12&up=5&look=60")
 *   TRACK_BSHOTS_EXTRA    extra views, ";"-separated (default "overview&alt=1;s:<mid>&back=40&up=25&look=120")
 *   TRACK_BSHOTS_DIR      output directory (default artifacts/tracks/budget/shots)
 *   TRACK_BSHOTS_PARAMS   query-style extras for the whole run (e.g. "mode=slalom&lap=2")
 *   TRACK_BSHOTS_FRAMES   frames rendered per view (default 10: the light pool cross-fades over ~0.25 s)
 *   TRACK_BSHOTS_BUDGET   JSON of BudgetConfig overrides for the AFTER variant (e.g. {"merge":false})
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const env = process.env;
const list = (v, d) => (v ?? d).split(',').map((s) => s.trim()).filter(Boolean);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** Runs IN THE PAGE (Playwright serialises it): [before | after | amplified difference] montage and difference statistics. */
async function montage([beforeB64, afterB64]) {
  const load = (b64) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:image/png;base64,' + b64; });
  const [a, b] = await Promise.all([load(beforeB64), load(afterB64)]);
  const w = a.width, h = a.height;
  const c = document.createElement('canvas'); c.width = w * 3; c.height = h;
  const g = c.getContext('2d');
  g.drawImage(a, 0, 0); g.drawImage(b, w, 0);
  const ca = document.createElement('canvas'); ca.width = w; ca.height = h;
  const ga = ca.getContext('2d'); ga.drawImage(a, 0, 0); const da = ga.getImageData(0, 0, w, h);
  const cb = document.createElement('canvas'); cb.width = w; cb.height = h;
  const gb = cb.getContext('2d'); gb.drawImage(b, 0, 0); const db = gb.getImageData(0, 0, w, h);
  const out = g.createImageData(w, h);
  let sum = 0, big = 0, bigger = 0;
  for (let i = 0; i < da.data.length; i += 4) {
    const d = (Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2])) / 3;
    sum += d; if (d > 12) big++; if (d > 40) bigger++;
    const v = Math.min(255, d * 6);
    out.data[i] = v; out.data[i + 1] = v; out.data[i + 2] = v; out.data[i + 3] = 255;
  }
  g.putImageData(out, w * 2, 0);
  const n = w * h;
  return { png: c.toDataURL('image/png').split(',')[1], mean: sum / n, pct12: (100 * big) / n, pct40: (100 * bigger) / n };
}

export default async function run({ page, log }) {
  const dir = resolve(env.TRACK_BSHOTS_DIR ?? 'artifacts/tracks/budget/shots');
  mkdirSync(dir, { recursive: true });
  const tracks = list(env.TRACK_BSHOTS_TRACKS, 'solaris,ironvale');
  const quality = env.TRACK_BSHOTS_QUALITY ?? 'high';
  const N = Number(env.TRACK_BSHOTS_N ?? '10');
  const chase = env.TRACK_BSHOTS_VIEW ?? 'back=12&up=5&look=60';
  const extras = Object.fromEntries(new URLSearchParams(env.TRACK_BSHOTS_PARAMS ?? ''));
  const rows = [];

  const rebuild = async (track, budget) => {
    await page.evaluate((b) => { window.__tracksBudget = b; }, budget);
    // REBUILD keys only rebuild when their value changes: dance through another quality
    await page.evaluate(([t, q, x]) => window.__setParams({ ...x, track: t, quality: q === 'low' ? 'medium' : 'low' }), [track, quality, extras]);
    await page.evaluate(([t, q, x]) => window.__setParams({ ...x, track: t, quality: q }), [track, quality, extras]);
  };

  for (const track of tracks) {
    await rebuild(track, { enabled: false });
    const info = await page.evaluate(() => window.__info());
    const L = info.mainLength;
    const views = [];
    for (let i = 0; i < N; i++) views.push(`s:${Math.round(((i + 0.5) / N) * L)}&${chase}`);
    const extra = (env.TRACK_BSHOTS_EXTRA ?? `overview&alt=1;s:${Math.round(L * 0.5)}&back=40&up=25&look=120`).split(';').map((s) => s.trim()).filter(Boolean);
    views.push(...extra);

    const shots = { before: [], after: [] };
    for (const variant of ['before', 'after']) {
      if (variant === 'after') await rebuild(track, JSON.parse(env.TRACK_BSHOTS_BUDGET ?? '{}'));
      for (const v of views) {
        await page.evaluate((s) => window.__setView(s), v);
        const st = await page.evaluate((n) => window.__frame(n), Number(env.TRACK_BSHOTS_FRAMES ?? '10'));
        const buf = await page.screenshot({ type: 'png' });
        shots[variant].push({ png: buf.toString('base64'), draws: st.sceneryDrawCalls, tris: st.triangles });
      }
    }
    for (let i = 0; i < views.length; i++) {
      const res = await page.evaluate(montage, [shots.before[i].png, shots.after[i].png]);
      const name = `${track}-${String(i).padStart(2, '0')}-${slug(views[i].split('&')[0])}.png`;
      writeFileSync(resolve(dir, name), Buffer.from(res.png, 'base64'));
      const row = {
        track, view: views[i], file: name, meanDiff: Number(res.mean.toFixed(2)), pct12: Number(res.pct12.toFixed(2)), pct40: Number(res.pct40.toFixed(2)),
        drawsBefore: shots.before[i].draws, drawsAfter: shots.after[i].draws,
      };
      rows.push(row);
      log(`${name}  mean diff ${row.meanDiff}  px>12 ${row.pct12}%  px>40 ${row.pct40}%  draws ${row.drawsBefore} -> ${row.drawsAfter}`);
    }
  }
  writeFileSync(resolve(dir, 'diff-summary.json'), JSON.stringify(rows, null, 1));
  await page.evaluate(() => { window.__tracksBudget = undefined; });
}
