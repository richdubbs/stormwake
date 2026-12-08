import { describe, expect, it } from 'vitest';
import { BOATS, CHAMPION_GOLD } from '../src/boats/boatCatalog';
import { LIVERY_STYLES } from '../src/boats/materials/liveryStyles';
import { ATLAS_PANELS, atlasExtents, atlasUV, type AtlasPanelId } from '../src/boats/materials/liveryAtlas';
import {
  getLiveryTexture, liveryPanelMatrix, liveryReadingMatrix, liveryTextureCount, paintLiveryAtlas,
  releaseLiveryTexture, type PainterCtx,
} from '../src/boats/materials/liveryPainter';
import type { BoatSpec } from '../src/core/types';

// ───────────────────────── recording mock 2D context with CTM tracking ─────────────────────────

type M = [number, number, number, number, number, number];
interface TextCall { kind: 'fill' | 'stroke'; text: string; ctm: M }
interface Mock {
  ctx: PainterCtx;
  log: string[];
  texts: TextCall[];
  nonFinite: string[];
}

const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function makeMock(): Mock {
  const log: string[] = [];
  const texts: TextCall[] = [];
  const nonFinite: string[] = [];
  const props: Record<string, unknown> = {};
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  let gradients = 0;
  const fmt = (a: unknown): string => {
    if (typeof a === 'number') { if (!Number.isFinite(a)) nonFinite.push(String(a)); return a.toFixed(5); }
    if (typeof a === 'object' && a !== null) return (a as { id?: string }).id ?? '[obj]';
    return String(a);
  };
  const gradient = (kind: string, args: unknown[]): unknown => {
    const id = `${kind}#${gradients++}`;
    log.push(`${id}(${args.map(fmt).join(',')})`);
    return { id, addColorStop: (o: number, c: string) => { log.push(`${id}.stop(${fmt(o)},${c})`); } };
  };
  const methods: Record<string, (...a: unknown[]) => unknown> = {
    save: () => { stack.push([...ctm] as M); },
    restore: () => { ctm = stack.pop() ?? ctm; },
    setTransform: (...a) => { ctm = a.slice(0, 6) as M; },
    transform: (...a) => { ctm = mul(ctm, a.slice(0, 6) as M); },
    translate: (x, y) => { ctm = mul(ctm, [1, 0, 0, 1, x as number, y as number]); },
    scale: (x, y) => { ctm = mul(ctm, [x as number, 0, 0, y as number, 0, 0]); },
    rotate: (t) => { const c = Math.cos(t as number), s = Math.sin(t as number); ctm = mul(ctm, [c, s, -s, c, 0, 0]); },
    measureText: (s) => ({ width: (s as string).length * 58 }),
    createLinearGradient: (...a) => gradient('lin', a),
    createRadialGradient: (...a) => gradient('rad', a),
    fillText: (s, ...r) => { texts.push({ kind: 'fill', text: s as string, ctm: [...ctm] as M }); void r; },
    strokeText: (s, ...r) => { texts.push({ kind: 'stroke', text: s as string, ctm: [...ctm] as M }); void r; },
  };
  const ctx = new Proxy({}, {
    get(_t, name: string) {
      if (name in props) return props[name];
      const special = methods[name];
      return (...args: unknown[]): unknown => {
        log.push(`${name}(${args.map(fmt).join(',')})`);
        return special ? special(...args) : undefined;
      };
    },
    set(_t, name: string, value: unknown) {
      props[name] = value;
      log.push(`${name}=${fmt(value)}`);
      return true;
    },
  }) as unknown as PainterCtx;
  return { ctx, log, texts, nonFinite };
}

const W = 2048, H = 1024;
const paint = (spec: BoatSpec, li: number, gold: boolean): Mock => {
  const m = makeMock();
  paintLiveryAtlas(m.ctx, W, H, spec, spec.liveries[li], gold, LIVERY_STYLES[spec.id]);
  return m;
};
const joined = (m: Mock, kind: 'fill' | 'stroke'): string => m.texts.filter((t) => t.kind === kind).map((t) => t.text).join('');

// ───────────────────────── (1) textures: headless, shared, ref-counted ─────────────────────────

describe('getLiveryTexture (headless)', () => {
  it('works for every boat x livery x gold x detail without a canvas', () => {
    const held: ReturnType<typeof getLiveryTexture>[] = [];
    for (const b of BOATS) {
      for (const gold of [false, true]) {
        for (const li of gold ? [0] : [0, 1, 2]) {
          for (const detail of ['hero', 'rival'] as const) {
            const t = getLiveryTexture(b, li, gold, detail);
            expect(t.userData.headless).toBe(true);
            expect(t.anisotropy).toBe(8);
            expect(t.generateMipmaps).toBe(true);
            held.push(t);
          }
        }
      }
    }
    // 10 boats x (3 + gold) x 2 details
    expect(liveryTextureCount()).toBe(10 * 4 * 2);
    for (const t of held) releaseLiveryTexture(t);
    expect(liveryTextureCount()).toBe(0);
  });

  it('shares one instance per key and ref-counts / disposes on release', () => {
    const b = BOATS[0];
    const a = getLiveryTexture(b, 1, false, 'hero');
    const a2 = getLiveryTexture(b, 1, false, 'hero');
    const other = getLiveryTexture(b, 1, false, 'rival');
    const gold = getLiveryTexture(b, 1, true, 'hero');
    expect(a2).toBe(a);
    expect(other).not.toBe(a);
    expect(gold).not.toBe(a);
    expect(liveryTextureCount()).toBe(3);
    let disposed = 0;
    a.addEventListener('dispose', () => { disposed++; });
    releaseLiveryTexture(a);
    expect(disposed).toBe(0);
    expect(liveryTextureCount()).toBe(3);
    releaseLiveryTexture(a2);
    expect(disposed).toBe(1);
    expect(liveryTextureCount()).toBe(2);
    releaseLiveryTexture(other);
    releaseLiveryTexture(gold);
    expect(liveryTextureCount()).toBe(0);
    // a fresh request after release builds a new texture
    const again = getLiveryTexture(b, 1, false, 'hero');
    expect(again).not.toBe(a);
    releaseLiveryTexture(again);
    expect(liveryTextureCount()).toBe(0);
  });

  it('headless placeholder is filled with the livery primary colour', () => {
    const b = BOATS[2];
    const t = getLiveryTexture(b, 0, false, 'rival');
    const data = (t.image as { data: Uint8Array }).data;
    const n = parseInt(b.liveries[0].primary.slice(1), 16);
    expect([data[0], data[1], data[2], data[3]]).toEqual([(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]);
    releaseLiveryTexture(t);
    const g = getLiveryTexture(b, 0, true, 'rival');
    const gn = parseInt(CHAMPION_GOLD.primary.slice(1), 16);
    expect((g.image as { data: Uint8Array }).data[0]).toBe((gn >> 16) & 255);
    releaseLiveryTexture(g);
  });
});

// ───────────────────────── (2) painter against a recording mock ─────────────────────────

describe('paintLiveryAtlas (recording mock context)', () => {
  it('has a style for every craft with sane values', () => {
    expect(Object.keys(LIVERY_STYLES).sort()).toEqual(BOATS.map((b) => b.id).sort());
    const seeds = new Set<number>();
    for (const b of BOATS) {
      const s = LIVERY_STYLES[b.id];
      seeds.add(s.seed ?? -1);
      for (const [z, y, n, len] of s.vents ?? []) {
        expect(z).toBeGreaterThan(0); expect(z).toBeLessThan(1);
        expect(y).toBeGreaterThan(-0.2); expect(y).toBeLessThan(1);
        expect(n).toBeGreaterThan(0); expect(len).toBeGreaterThan(0.1);
      }
      expect(s.numberAt!.size).toBeGreaterThan(0.2);
    }
    expect(seeds.size).toBe(BOATS.length);
  });

  for (const spec of BOATS) {
    it(`${spec.id}: draws number ${spec.raceNumber} (fill + stroke) and the craft name, all numbers finite`, () => {
      for (const [li, gold] of [[0, false], [1, false], [2, false], [0, true]] as const) {
        const m = paint(spec, li, gold);
        expect(m.nonFinite).toEqual([]);
        const numFill = m.texts.filter((t) => t.kind === 'fill' && t.text === spec.raceNumber).length;
        const numStroke = m.texts.filter((t) => t.kind === 'stroke' && t.text === spec.raceNumber).length;
        expect(numFill).toBeGreaterThanOrEqual(3); // deck + both flanks
        expect(numStroke).toBeGreaterThanOrEqual(3);
        expect(joined(m, 'fill')).toContain(spec.name);
        expect(joined(m, 'stroke')).toContain(spec.name);
        if (gold) expect(joined(m, 'fill')).toContain('CHAMPION');
      }
    });
  }

  it('is deterministic: two runs give an identical call log', () => {
    for (const spec of BOATS) {
      const a = paint(spec, 1, false), b = paint(spec, 1, false);
      expect(a.log.length).toBeGreaterThan(500);
      expect(b.log).toEqual(a.log);
      const g1 = paint(spec, 0, true), g2 = paint(spec, 0, true);
      expect(g2.log).toEqual(g1.log);
    }
  });

  it('liveries (and gold) differ through their colours but keep the layout call count', () => {
    for (const spec of BOATS) {
      const l0 = paint(spec, 0, false), l1 = paint(spec, 1, false), l2 = paint(spec, 2, false), g = paint(spec, 0, true);
      expect(l1.log).not.toEqual(l0.log);
      expect(l2.log).not.toEqual(l1.log);
      expect(g.log).not.toEqual(l0.log);
      expect(g.log.some((s) => s.includes(CHAMPION_GOLD.primary) || s.toLowerCase().includes('rgba(217,168,44'))).toBe(true);
    }
  });

  it('rival (1024x512) atlas paints too', () => {
    const m = makeMock();
    const spec = BOATS[5];
    paintLiveryAtlas(m.ctx, 1024, 512, spec, spec.liveries[0], false, LIVERY_STYLES[spec.id]);
    expect(m.nonFinite).toEqual([]);
    expect(m.texts.length).toBeGreaterThan(20);
  });

  it('hull-frame matrices agree with atlasUV (panel orientation contract)', () => {
    for (const spec of BOATS) {
      const e = atlasExtents(spec.length, spec.beam);
      for (const panel of ['top', 'starboard', 'port'] as AtlasPanelId[]) {
        const mat = liveryPanelMatrix(panel, W, H, spec);
        for (const a of [0, 1.3, e.length * 0.5, e.length]) {
          for (const v of panel === 'top' ? [-e.halfWidth, 0, 0.7 * e.halfWidth] : [e.yBottom, 0, e.yTop]) {
            const z = a - e.length / 2;
            const uv = panel === 'top' ? atlasUV(panel, v, 0.3, z, e, { u: 0, v: 0 }) : atlasUV(panel, 0, v, z, e, { u: 0, v: 0 });
            const px = mat[0] * a + mat[2] * v + mat[4], py = mat[1] * a + mat[3] * v + mat[5];
            expect(px / W).toBeCloseTo(uv.u, 9);
            expect(py / H).toBeCloseTo(uv.v, 9);
          }
        }
      }
    }
  });

  it('reading frames: flanks read left-to-right, the top panel reads upright seen from behind (up = toward bow)', () => {
    const spec = BOATS[0];
    const dirOf = (panel: AtlasPanelId): { right: [number, number]; up: [number, number] } => {
      const rm = liveryReadingMatrix(panel, 0, 0);
      const hull = liveryPanelMatrix(panel, W, H, spec);
      const full = mul(hull as M, rm as M);
      const o = apply(full, 0, 0), r = apply(full, 1, 0), d = apply(full, 0, 1);
      return { right: [r[0] - o[0], r[1] - o[1]], up: [o[0] - d[0], o[1] - d[1]] };
    };
    for (const p of ['starboard', 'port'] as const) {
      const d = dirOf(p);
      expect(d.right[0]).toBeGreaterThan(0); expect(Math.abs(d.right[1])).toBeLessThan(1e-9); // canvas right
      expect(d.up[1]).toBeLessThan(0); expect(Math.abs(d.up[0])).toBeLessThan(1e-9); // canvas up
    }
    const t = dirOf('top');
    // up (toward the bow) is canvas -x; right (toward starboard) is canvas +y
    expect(t.up[0]).toBeLessThan(0); expect(Math.abs(t.up[1])).toBeLessThan(1e-9);
    expect(t.right[1]).toBeGreaterThan(0); expect(Math.abs(t.right[0])).toBeLessThan(1e-9);
  });

  for (const spec of BOATS) {
    it(`${spec.id}: race numbers land where the shader samples them, with the right text orientation`, () => {
      const m = paint(spec, 0, false);
      const style = LIVERY_STYLES[spec.id];
      const e = atlasExtents(spec.length, spec.beam);
      const nums = m.texts.filter((t) => t.kind === 'fill' && t.text === spec.raceNumber);
      const seen: Record<AtlasPanelId, number> = { top: 0, starboard: 0, port: 0 };
      for (const t of nums) {
        const o = apply(t.ctm, 0, 0), r = apply(t.ctm, 1, 0), dn = apply(t.ctm, 0, 1);
        const v = o[1] / H;
        const panel: AtlasPanelId = v < ATLAS_PANELS.starboard.y0 ? 'top' : v < ATLAS_PANELS.port.y0 ? 'starboard' : 'port';
        seen[panel]++;
        const right = [r[0] - o[0], r[1] - o[1]], up = [o[0] - dn[0], o[1] - dn[1]];
        if (panel === 'top') {
          // number centre sits on the centreline at deckNumber.z; text right = canvas +y, text up = canvas -x (bow)
          const z = -e.length / 2 + style.deckNumber!.z * e.length;
          const uv = atlasUV('top', 0, 0.3, z, e, { u: 0, v: 0 });
          expect(o[0] / W).toBeCloseTo(uv.u, 2);
          expect(o[1] / H).toBeCloseTo(ATLAS_PANELS.top.y0 + ATLAS_PANELS.top.h / 2, 2);
          expect(right[1]).toBeGreaterThan(0); expect(Math.abs(right[0])).toBeLessThan(1e-6);
          expect(up[0]).toBeLessThan(0); expect(-up[0]).toBeGreaterThan(3 * Math.abs(up[1])); // italic shear tilts 'up' a little
        } else {
          const z = -e.length / 2 + style.numberAt!.z * e.length;
          const uv = atlasUV(panel, 0, style.numberAt!.y, z, e, { u: 0, v: 0 });
          expect(o[0] / W).toBeCloseTo(uv.u, 2);
          expect(Math.abs(o[1] / H - uv.v)).toBeLessThan(0.02);
          expect(right[0]).toBeGreaterThan(0); expect(Math.abs(right[1])).toBeLessThan(1e-6); // reads left-to-right
          expect(up[1]).toBeLessThan(0); expect(-up[1]).toBeGreaterThan(3 * Math.abs(up[0]));
        }
      }
      expect(seen.top).toBeGreaterThanOrEqual(1);
      expect(seen.starboard).toBeGreaterThanOrEqual(1);
      expect(seen.port).toBeGreaterThanOrEqual(1);
    });
  }
});

// ───────────────────────── (3) atlasUV round trip ─────────────────────────

describe('atlasUV', () => {
  it('round-trips hull points on every panel', () => {
    for (const spec of BOATS) {
      const e = atlasExtents(spec.length, spec.beam);
      for (const panel of ['top', 'starboard', 'port'] as AtlasPanelId[]) {
        const r = ATLAS_PANELS[panel];
        for (const f of [0, 0.17, 0.5, 0.83, 1]) {
          for (const g of [0, 0.31, 0.5, 1]) {
            const z = -e.length / 2 + f * e.length;
            const x = -e.halfWidth + g * 2 * e.halfWidth;
            const y = e.yTop - g * (e.yTop - e.yBottom);
            const uv = atlasUV(panel, x, y, z, e, { u: 0, v: 0 });
            expect(uv.v).toBeGreaterThanOrEqual(r.y0 - 1e-12);
            expect(uv.v).toBeLessThanOrEqual(r.y0 + r.h + 1e-12);
            // invert
            const f2 = panel === 'starboard' ? 1 - uv.u : uv.u;
            const z2 = -e.length / 2 + f2 * e.length;
            const g2 = (uv.v - r.y0) / r.h;
            expect(z2).toBeCloseTo(z, 9);
            if (panel === 'top') expect(-e.halfWidth + g2 * 2 * e.halfWidth).toBeCloseTo(x, 9);
            else expect(e.yTop - g2 * (e.yTop - e.yBottom)).toBeCloseTo(y, 9);
          }
        }
      }
    }
  });

  it('puts the bow on the right of the starboard panel and on the left of the port panel', () => {
    const e = atlasExtents(8.4, 2.6);
    const bowS = atlasUV('starboard', 1, 0.3, -4.2, e, { u: 0, v: 0 }).u;
    const bowP = atlasUV('port', -1, 0.3, -4.2, e, { u: 0, v: 0 }).u;
    expect(bowS).toBeCloseTo(1, 9);
    expect(bowP).toBeCloseTo(0, 9);
  });
});
