// STUB written by the lead so the shell compiles. The owning agent replaces this whole file; keep the
// exported factory name and the HudPart interface from ../types.
import { el } from '../kit/dom';
import type { HudPart, UIContext } from '../types';

export function createCheckpointClock(_ctx: UIContext): HudPart {
  const root = el('div', { style: 'position:absolute;left:0;top:0;color:#fff;font-size:12px' }, 'CheckpointClock (stub)');
  return { el: root, start() {}, update() {}, dispose() { root.remove(); } };
}
