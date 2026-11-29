/**
 * Chase-view budget measurement for the tracks scenery (scripts/smoke.mjs `--steps` module).
 *
 * For every track it rebuilds the runtime at the requested quality, then for each lap (1 = intact, 2 = every
 * catastrophe in its aftermath) puts the camera where the game's chase camera sits (12 m behind, 5 m above the main line,
 * looking 60 m ahead: `view=s:<mainS>&back=12&up=5&look=60`) every 100 m of the main line and records, per view,
 * the renderer's own draw calls and triangles with the harness' stand-in water / sky subtracted ("scenery"), the
 * shadow-casting draws in the frustum, and a breakdown of the draws by mesh family. Prints a median / p95 / max table
 * and writes artifacts/tracks/budget-<track>[-<label>].json.
 *
 *   TRACK_BUDGET_LABEL=after node scripts/smoke.mjs "dev/tracks.html" --no-webgpu --size 640x360 \
 *     --wait-for "window.__ready === true" --steps dev/tracks-budget.mjs --timeout 3000000
 *
 * Environment variables (all optional):
 *   TRACK_BUDGET_TRACKS    comma list (default solaris,ironvale)
 *   TRACK_BUDGET_QUALITY   comma list of presets to measure (default high); e.g. "ultra,high,medium,low"
 *   TRACK_BUDGET_LAPS      comma list (default 1,2)
 *   TRACK_BUDGET_STEP      metres between samples (default 100); TRACK_BUDGET_START first sample (default 50)
 *   TRACK_BUDGET_MODE      arcade (default) | slalom | gauntlet
 *   TRACK_BUDGET_FRAMES    frames rendered per view (default 1)
 *   TRACK_BUDGET_VIEW      extra view parameters (default "back=12&up=5&look=60")
 *   TRACK_BUDGET_PARAMS    query-style extras for the whole run (e.g. "shadows=1")
 *   TRACK_BUDGET_LABEL     suffix for the json file name (before/after comparisons)
 *   TRACK_BUDGET_DIR       output directory (default artifacts/tracks)
 *   TRACK_BUDGET_MAX       cap on the number of samples per track and lap (quick runs)
 *
 * Targets (docs/tracks/SECTOR_BRIEF.md + integration): scenery draws median <= 55 and p95 <= 80 at high; triangles
 * in view <= 900k ultra, <= 350k medium. `scenery` excludes the harness' sky dome, stand-in water ribbon, sea plane and
 * the tone-map output quad.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const env = process.env;
const list = (v, d) => (v ?? d).split(',').map((s) => s.trim()).filter(Boolean);

/** Runs in the page: scenery (non harness) meshes in the frustum, shadow casters, and a family breakdown. */
const PAGE_PROBE = `(() => {
  const cam = window.__camera;
  const scene = window.__scene;
  cam.updateMatrixWorld(true);
  const pe = cam.projectionMatrix.elements;
  const ve = cam.matrixWorldInverse.elements;
  // clip = P * V
  const m = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += pe[k * 4 + r] * ve[c * 4 + k];
    m[c * 4 + r] = s;
  }
  const planes = [];
  const add = (a, b, c, d) => { const l = Math.hypot(a, b, c) || 1; planes.push([a / l, b / l, c / l, d / l]); };
  add(m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]);
  add(m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);
  add(m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]);
  add(m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);
  add(m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]);
  add(m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);
  const inView = (o) => {
    const g = o.geometry;
    if (!o.frustumCulled) return true;
    if (o.boundingSphere !== undefined && o.boundingSphere !== null) { /* InstancedMesh with an explicit sphere */ }
    if (!g.boundingSphere) g.computeBoundingSphere();
    const bs = (o.isInstancedMesh && o.boundingSphere) ? o.boundingSphere : g.boundingSphere;
    const e = o.matrixWorld.elements;
    const x = bs.center.x, y = bs.center.y, z = bs.center.z;
    const cx = e[0] * x + e[4] * y + e[8] * z + e[12];
    const cy = e[1] * x + e[5] * y + e[9] * z + e[13];
    const cz = e[2] * x + e[6] * y + e[10] * z + e[14];
    const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
    const r = bs.radius * Math.max(sx, sy, sz);
    for (let i = 0; i < 6; i++) {
      const p = planes[i];
      if (p[0] * cx + p[1] * cy + p[2] * cz + p[3] < -r) return false;
    }
    return true;
  };
  const fam = {};
  let draws = 0, tris = 0, casters = 0, casterTris = 0, transparent = 0, harnessDraws = 0, harnessTris = 0, instanced = 0;
  scene.traverseVisible((o) => {
    if (!o.isMesh) return;
    if (!o.layers.test(cam.layers)) return; // hidden by the visibility manager (layer mask 0)
    if (!inView(o)) return;
    const g = o.geometry;
    const idx = g.index;
    const count = idx ? idx.count : (g.attributes.position ? g.attributes.position.count : 0);
    const n = (count / 3) * (o.isInstancedMesh ? o.count : 1);
    const matList = Array.isArray(o.material) ? o.material : [o.material];
    // a transparent DoubleSide material is drawn twice (back faces, then front faces) unless forceSinglePass
    let mats = 0;
    for (const mm of matList) mats += (mm.transparent && mm.side === 2 && !mm.forceSinglePass) ? 2 : 1;
    if (o.name.startsWith('harness-')) { harnessDraws += 1; harnessTris += n; return; }
    draws += mats;
    tris += n * (mats / matList.length);
    if (o.isInstancedMesh) instanced++;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (mat && mat.transparent) transparent++;
    if (o.castShadow) { casters++; casterTris += n; }
    let key = (o.name || '(unnamed)').replace(/[0-9]+(\\.[0-9]+)?/g, '#').split(':').slice(0, 2).join(':');
    if (key === '(unnamed)' || key.length === 0) key = (o.parent && o.parent.name ? o.parent.name.replace(/[0-9]+/g, '#') + '>' : '') + (mat && mat.name ? mat.name : (mat ? mat.type : '?'));
    const f = fam[key] || (fam[key] = { n: 0, tris: 0 });
    f.n += mats; f.tris += Math.round(n);
  });
  return { draws, tris: Math.round(tris), casters, casterTris: Math.round(casterTris), transparent, instanced, harnessDraws, harnessTris: Math.round(harnessTris), fam };
})()`;

const pct = (sorted, p) => {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
};
const summarize = (vals) => {
  const s = [...vals].sort((a, b) => a - b);
  return { median: pct(s, 0.5), p95: pct(s, 0.95), max: s[s.length - 1] ?? 0, min: s[0] ?? 0, mean: s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : 0 };
};

export default async function run({ page, log }) {
  const dir = resolve(env.TRACK_BUDGET_DIR ?? 'artifacts/tracks');
  mkdirSync(dir, { recursive: true });
  const tracks = list(env.TRACK_BUDGET_TRACKS, 'solaris,ironvale');
  const qualities = list(env.TRACK_BUDGET_QUALITY, 'high');
  const laps = list(env.TRACK_BUDGET_LAPS, '1,2').map(Number);
  const stepM = Number(env.TRACK_BUDGET_STEP ?? '100');
  const start = Number(env.TRACK_BUDGET_START ?? '50');
  const mode = env.TRACK_BUDGET_MODE ?? 'arcade';
  const frames = Number(env.TRACK_BUDGET_FRAMES ?? '1');
  const viewExtra = env.TRACK_BUDGET_VIEW ?? 'back=12&up=5&look=60';
  const maxN = Number(env.TRACK_BUDGET_MAX ?? '0');
  const label = env.TRACK_BUDGET_LABEL ? `-${env.TRACK_BUDGET_LABEL}` : '';
  const extras = Object.fromEntries(new URLSearchParams(env.TRACK_BUDGET_PARAMS ?? ''));

  const summary = [];
  for (const track of tracks) {
    const runs = [];
    for (const quality of qualities) {
      await page.evaluate(([t, q, x, md]) => window.__setParams({ ...x, track: t, quality: q, mode: md, lap: 1 }), [track, quality, extras, mode]);
      const info = await page.evaluate(() => window.__info());
      const L = info.mainLength;
      for (const lap of laps) {
        await page.evaluate((l) => window.__setParams({ lap: l }), lap);
        const rows = [];
        for (let s = start; s < L - 20; s += stepM) {
          if (maxN > 0 && rows.length >= maxN) break;
          const t0 = Date.now();
          await page.evaluate((v) => window.__setView(v), `s:${s}&${viewExtra}`);
          const st = await page.evaluate((n) => window.__frame(n), frames);
          const probe = await page.evaluate(PAGE_PROBE);
          rows.push({
            s, ms: Date.now() - t0,
            draws: st.sceneryDrawCalls, drawsAll: st.drawCalls, tris: st.triangles - probe.harnessTris,
            probeDraws: probe.draws, probeTris: probe.tris, casters: probe.casters, casterTris: probe.casterTris,
            transparent: probe.transparent, instanced: probe.instanced, meshes: st.meshes, fam: probe.fam,
          });
        }
        const draws = summarize(rows.map((r) => r.draws));
        const tris = summarize(rows.map((r) => r.tris));
        const casters = summarize(rows.map((r) => r.casters));
        const sum = { track, quality, lap, mode, samples: rows.length, draws, tris, casters, meshesTotal: rows[0]?.meshes ?? 0 };
        summary.push(sum);
        runs.push({ ...sum, rows });
        const worst = rows.reduce((a, r) => (r.draws > a.draws ? r : a), rows[0]);
        log(`${track} ${quality} lap${lap} n=${rows.length}  draws med ${draws.median} p95 ${draws.p95} max ${draws.max}  tris med ${tris.median} p95 ${tris.p95} max ${tris.max}  casters med ${casters.median} max ${casters.max}  (worst s=${worst?.s})`);
      }
    }
    writeFileSync(resolve(dir, `budget-${track}${label}.json`), JSON.stringify({ track, label: env.TRACK_BUDGET_LABEL ?? '', runs }, null, 1));
  }

  // Final table
  log('');
  log('track     quality lap | draws med  p95  max | tris med      p95       max       | shadow casters med max');
  for (const s of summary) {
    log(`${s.track.padEnd(9)} ${s.quality.padEnd(7)} ${String(s.lap).padStart(3)} | ${String(s.draws.median).padStart(9)} ${String(s.draws.p95).padStart(4)} ${String(s.draws.max).padStart(4)} | ${String(s.tris.median).padStart(11)} ${String(s.tris.p95).padStart(9)} ${String(s.tris.max).padStart(9)} | ${String(s.casters.median).padStart(10)} ${String(s.casters.max).padStart(4)}`);
  }
}
