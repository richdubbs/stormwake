import { describe, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { buildStations, waterAt } from '../src/tracks/scenery/terrain/stations';
import { fillProfile, nodeCount, compress } from '../src/tracks/scenery/terrain/profile';
import { solarisStyle } from '../src/tracks/scenery/terrain/solarisStyle';
import { ironvaleStyle } from '../src/tracks/scenery/terrain/ironvaleStyle';
import { floorEdgeDepth, floorYAt } from '../src/tracks/scenery/terrain/channel';
import { makeSpec } from '../src/tracks/scenery/terrain/styleTypes';
import type { WallBlend, WallQuery } from '../src/tracks/scenery/terrain/styleTypes';

function crc32(buf: Uint8Array): number { let c: number; let crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]!) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Uint8Array): Uint8Array { const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer); dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i); out.set(data, 8); dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out; }
function writePng(path: string, w: number, h: number, rgba: Uint8Array): void {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); }
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(total); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } writeFileSync(path, out);
}
const SP = '/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad';

describe('xs', () => {
  it('plots', () => {
    const [id, mainS, uMin, uMax, yMin, yMax] = (process.env.XS ?? 'ironvale,2500,-300,300,-10,160').split(',');
    const layout = getTrackLayout(id as 'solaris' | 'ironvale');
    const spline = new TrackSpline(layout.branches);
    const style = id === 'solaris' ? solarisStyle : ironvaleStyle;
    const bs = buildStations(spline, layout, 0, 6);
    const st = bs.rows.reduce((a, b) => (Math.abs(b.s - Number(mainS)) < Math.abs(a.s - Number(mainS)) ? b : a));
    const W = 1400; const H = 700;
    const img = new Uint8Array(W * H * 4).fill(255);
    const X = (u: number): number => ((u - Number(uMin)) / (Number(uMax) - Number(uMin))) * W;
    const Y = (y: number): number => H - ((y - Number(yMin)) / (Number(yMax) - Number(yMin))) * H;
    const line = (x0: number, y0: number, x1: number, y1: number, c: [number, number, number]): void => {
      const n = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
      for (let i = 0; i <= n; i++) { const x = Math.round(x0 + ((x1 - x0) * i) / n); const y = Math.round(y0 + ((y1 - y0) * i) / n); if (x < 0 || y < 0 || x >= W || y >= H) continue; const o = (y * W + x) * 4; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; img[o + 3] = 255; }
    };
    const Ns = 9; const K = nodeCount(Ns);
    // water
    line(X(-st.hw), Y(waterAt(st, -st.hw)), X(st.hw), Y(waterAt(st, st.hw)), [0, 120, 255]);
    // floor
    const blend: WallBlend = { a: makeSpec({ type: 'rise', material: 'rock' }), b: makeSpec({ type: 'rise', material: 'rock' }), mix: 0 };
    const fl = style.floor({ branch: 0, s: st.s, mainS: st.mainS, hw: st.hw, cy: st.cy, depth: st.depth, wall: st.wall });
    const fe = floorEdgeDepth(st, fl);
    let px = X(-st.hw); let py = Y(floorYAt(st, fe, -st.hw));
    for (let j = 1; j <= 40; j++) { const u = -st.hw + (2 * st.hw * j) / 40; const x = X(u); const y = Y(floorYAt(st, fe, u)); line(px, py, x, y, [150, 120, 40]); px = x; py = y; }
    for (const side of [-1, 1] as const) {
      const yEdge = st.cy + side * st.hw * st.bankTan;
      const q: WallQuery = { branch: 0, s: st.s, mainS: st.mainS, side, hw: st.hw, cy: st.cy, yEdge, depth: st.depth, wall: st.wall, slope: st.slope, seaLevel: style.seaLevel, soft: st.wall === 'hard' ? 0 : 1, open: st.wall === 'open' ? 1 : 0 };
      delete blend.c; blend.softMix = 0;
      style.wall(q, blend);
      const d = new Float32Array(K); const h = new Float32Array(K);
      const dB = new Float32Array(K); const hB = new Float32Array(K);
      const env = { Ns, fe, ex: side * st.hw, ez: 0, ox: side, oz: 0, yEdge, cy: st.cy, s: st.s, sea: style.seaLevel, land: (x: number, z: number) => style.land(x, z, 200, 1), fill: style.fill };
      fillProfile(blend.a, env, d, h);
      if (blend.mix > 0.002) { fillProfile(blend.b, env, dB, hB); for (let k = 0; k < K; k++) { d[k] = d[k]! + (dB[k]! - d[k]!) * blend.mix; h[k] = h[k]! + (hB[k]! - h[k]!) * blend.mix; } }
      if (blend.c && (blend.softMix ?? 0) > 0.002) { fillProfile(blend.c, env, dB, hB); const sm = blend.softMix!; for (let k = 0; k < K; k++) { d[k] = d[k]! + (dB[k]! - d[k]!) * sm; h[k] = h[k]! + (hB[k]! - h[k]!) * sm; } }
      const kt = side * st.kappa; const c = kt > 1e-4 ? Math.max(12, 0.8 * (1 / kt - st.hw)) : Infinity;
      let ox = X(side * st.hw); let oy = Y(yEdge - fe);
      for (let k = 0; k < K; k++) {
        const x = X(side * (st.hw + compress(d[k]!, c))); const y = Y(yEdge + h[k]!);
        line(ox, oy, x, y, side < 0 ? [200, 30, 30] : [30, 140, 30]);
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { const xx = Math.round(x + dx); const yy = Math.round(y + dy); if (xx >= 0 && yy >= 0 && xx < W && yy < H) { const o = (yy * W + xx) * 4; img[o] = 0; img[o + 1] = 0; img[o + 2] = 0; } }
        ox = x; oy = y;
      }
      console.log(id, 'mainS', st.mainS.toFixed(0), 'side', side, 'mix', blend.mix.toFixed(2), 'types', blend.a.type, blend.b.type, 'cy', st.cy.toFixed(1), 'hw', st.hw.toFixed(1), 'wall', st.wall, 'crest d/h', d[K - 7]!.toFixed(1), h[K - 7]!.toFixed(1));
    }
    writePng(`${SP}/shots/xs_${id}_${mainS}.png`, W, H, img);
  });
});
