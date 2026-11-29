/**
 * 2D viewer for the procedural livery atlases (no WebGPU needed). Query params:
 *   boat=all|<boatId>   livery=0|1|2|gold|all   view=raw|metric|both   debug=1   detail=hero|rival
 *   cols=<n>  crop=x,y,w,h (atlas pixels; raw view only, shows that region magnified)
 * "raw" is the atlas exactly as uploaded (anisotropically stretched per panel); "metric" redraws each panel at a
 * uniform scale the way a viewer sees the hull: top = plan view with the BOW UP and starboard on the right,
 * starboard flank with the bow on the right, port flank with the bow on the left.
 */
import { BOATS } from '../src/boats/boatCatalog';
import { LIVERY_STYLES } from '../src/boats/materials/liveryStyles';
import { atlasExtents, ATLAS_PANELS } from '../src/boats/materials/liveryAtlas';
import { paintAtlasDebug, paintLiveryAtlas } from '../src/boats/materials/liveryPainter';
import type { BoatSpec } from '../src/core/types';

const q = new URLSearchParams(location.search);
const boatQ = q.get('boat') ?? 'all';
const livQ = q.get('livery') ?? '0';
const view = q.get('view') ?? 'raw';
const debug = q.get('debug') === '1';
const detail = q.get('detail') === 'rival' ? 'rival' : 'hero';
const W = detail === 'hero' ? 2048 : 1024;
const H = W / 2;
const crop = q.get('crop')?.split(',').map(Number);

const grid = document.getElementById('grid')!;
const boats: readonly BoatSpec[] = boatQ === 'all' ? BOATS : BOATS.filter((b) => b.id === boatQ);
const livs: Array<number | 'gold'> = livQ === 'all' ? [0, 1, 2, 'gold'] : livQ === 'gold' ? ['gold'] : [Number(livQ)];
const cols = Number(q.get('cols') ?? (boats.length > 1 && livs.length === 1 ? 3 : livs.length > 1 ? 2 : 1));
grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;

const stats: Array<{ id: string; livery: string; ms: number }> = [];

function paintAtlas(spec: BoatSpec, li: number | 'gold'): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d')!;
  const t0 = performance.now();
  paintLiveryAtlas(ctx, W, H, spec, spec.liveries[li === 'gold' ? 0 : li], li === 'gold', LIVERY_STYLES[spec.id]);
  stats.push({ id: spec.id, livery: String(li), ms: Math.round(performance.now() - t0) });
  if (debug) paintAtlasDebug(ctx, W, H, spec);
  return cv;
}

function metricView(atlas: HTMLCanvasElement, spec: BoatSpec, s = 80): HTMLCanvasElement {
  const e = atlasExtents(spec.length, spec.beam);
  const topW = 2 * e.halfWidth * s, topH = e.length * s, sideW = e.length * s, sideH = (e.yTop - e.yBottom) * s;
  const pad = 14;
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(topW + pad * 3 + sideW); cv.height = Math.ceil(Math.max(topH, sideH * 2 + pad) + pad * 2);
  const c = cv.getContext('2d')!;
  c.fillStyle = '#0c0d11'; c.fillRect(0, 0, cv.width, cv.height);
  const T = ATLAS_PANELS.top, S = ATLAS_PANELS.starboard, P = ATLAS_PANELS.port;
  const th = T.h * H, sh = S.h * H;
  // top: transpose so bow is up and starboard is on the right (a true plan view)
  c.save();
  c.setTransform(0, topH / W, topW / th, 0, pad, pad);
  c.drawImage(atlas, 0, T.y0 * H, W, th, 0, 0, W, th);
  c.restore();
  c.drawImage(atlas, 0, S.y0 * H, W, sh, pad * 2 + topW, pad, sideW, sideH);
  c.drawImage(atlas, 0, P.y0 * H, W, sh, pad * 2 + topW, pad * 2 + sideH, sideW, sideH);
  c.fillStyle = '#9aa3b5'; c.font = '11px system-ui';
  c.fillText('TOP (bow up)', pad, pad - 3);
  c.fillText('STARBOARD (bow right)', pad * 2 + topW, pad - 3);
  c.fillText('PORT (bow left)', pad * 2 + topW, pad * 2 + sideH - 3 + 0);
  return cv;
}

function cropView(atlas: HTMLCanvasElement, r: number[]): HTMLCanvasElement {
  const cw = Number(q.get('cw') ?? 2100);
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = Math.round((cw * r[3]) / r[2]);
  const c = cv.getContext('2d')!;
  c.imageSmoothingEnabled = true;
  c.drawImage(atlas, r[0], r[1], r[2], r[3], 0, 0, cv.width, cv.height);
  return cv;
}

function add(spec: BoatSpec, li: number | 'gold', cvs: HTMLCanvasElement[]): void {
  const fig = document.createElement('figure');
  const cap = document.createElement('figcaption');
  const lv = spec.liveries[li === 'gold' ? 0 : li];
  cap.innerHTML = `<b>${spec.name}</b> #${spec.raceNumber} &middot; ${li === 'gold' ? 'Champion Gold' : `${li}: ${lv.name}`} &middot; ${LIVERY_STYLES[spec.id].kind} &middot; L ${spec.length} B ${spec.beam}`;
  fig.appendChild(cap);
  for (const cv of cvs) fig.appendChild(cv);
  grid.appendChild(fig);
}

for (const spec of boats) {
  for (const li of livs) {
    const atlas = paintAtlas(spec, li);
    const out: HTMLCanvasElement[] = [];
    if (crop && crop.length === 4) out.push(cropView(atlas, crop));
    else if (view === 'raw') out.push(atlas);
    else if (view === 'metric') out.push(metricView(atlas, spec));
    else { out.push(atlas); out.push(metricView(atlas, spec)); }
    add(spec, li, out);
  }
}

const w = window as unknown as { __ready: boolean; __stats: typeof stats };
w.__stats = stats;
w.__ready = true;
