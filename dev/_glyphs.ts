import { BOATS, CHAMPION_GOLD } from '../src/boats/boatCatalog';
import { createHullGlyph, GLYPH_CSS } from '../src/ui/art/boatGlyphs';
const st = document.createElement('style'); st.textContent = GLYPH_CSS + `.sw-root{--a:1}`; document.head.appendChild(st);
const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);
const li = Number(params.get('l') ?? '0');
const bp = params.get('bp') === '1';
const bright = params.get('bright') === '1';
const gold = params.get('gold') === '1';
const row = document.createElement('div'); row.className = 'row'; app.appendChild(row);
for (const b of BOATS) {
  const c = document.createElement('div'); c.className = 'c' + (bright ? ' bright' : '');
  const g = createHullGlyph(b.hull, { blueprint: bp });
  g.setLivery(gold ? CHAMPION_GOLD : b.liveries[li]!, gold);
  if (params.get('muted') === '1') g.setMuted(true);
  c.appendChild(g.el);
  const t = document.createElement('div'); t.textContent = b.name + ' / ' + b.hull; c.appendChild(t);
  row.appendChild(c);
}
;(window as unknown as Record<string, unknown>).__ready = true;
