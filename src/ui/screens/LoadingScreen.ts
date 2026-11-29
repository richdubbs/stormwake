// STUB written by the lead so the shell compiles. The owning agent replaces this whole file; keep the
// exported factory name and the LoadingScreen interface from ../types.
import { el } from '../kit/dom';
import type { UIContext, LoadingScreen } from '../types';

export function createLoadingScreen(_ctx: UIContext): LoadingScreen {
  const root = el('div', { class: 'sw-screen' }, el('div', { class: 'sw-h1', style: 'position:absolute;left:60px;top:60px', text: 'LoadingScreen (stub)' }));
  return { el: root, show() {}, set() {}, hide() {}, dispose() { root.remove(); } };
}
