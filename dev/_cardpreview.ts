import { TrackCardArt, CARD_W, CARD_H } from '../src/ui/art/trackCards';
import type { TrackId } from '../src/core/types';
const q = new URLSearchParams(location.search);
const only = q.get('only');
const scale = Number(q.get('scale') ?? '2');
const t = Number(q.get('t') ?? '2.3');
const ids: TrackId[] = ['solaris', 'ironvale', 'frostmaw', 'kowloon', 'caldera'];
const grid = document.getElementById('grid')!;
for (const id of ids) {
  if (only && only !== id) continue;
  const art = new TrackCardArt(id);
  art.paint(scale);
  art.tick(t);
  const d = document.createElement('div');
  d.className = 'c';
  d.style.width = `${CARD_W * scale}px`;
  d.style.height = `${CARD_H * scale}px`;
  if (art.sky) d.appendChild(art.sky);
  d.appendChild(art.art);
  d.appendChild(art.fx);
  grid.appendChild(d);
}
(window as unknown as { __ready: boolean }).__ready = true;
