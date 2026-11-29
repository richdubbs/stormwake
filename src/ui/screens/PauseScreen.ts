// STUB written by the lead so the shell compiles. The owning agent replaces this whole file; keep the
// exported factory name and the PauseScreen interface from ../types.
import { el } from '../kit/dom';
import type { UIContext, PauseScreen } from '../types';

export function createPauseScreen(_ctx: UIContext): PauseScreen {
  const root = el('div', { class: 'sw-screen' }, el('div', { class: 'sw-h1', style: 'position:absolute;left:60px;top:60px', text: 'PauseScreen (stub)' }));
  return { el: root, show() {}, hide() {}, dispose() { root.remove(); } };
}
