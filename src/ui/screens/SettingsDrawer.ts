// STUB written by the lead so the shell compiles. The owning agent replaces this whole file; keep the
// exported factory name and the SettingsDrawer interface from ../types.
import { el } from '../kit/dom';
import type { UIContext, SettingsDrawer } from '../types';

export function createSettingsDrawer(_ctx: UIContext): SettingsDrawer {
  const root = el('div', { class: 'sw-screen' }, el('div', { class: 'sw-h1', style: 'position:absolute;left:60px;top:60px', text: 'SettingsDrawer (stub)' }));
  return { el: root, open() {}, close() {}, isOpen: false, hide() {}, dispose() { root.remove(); } };
}
