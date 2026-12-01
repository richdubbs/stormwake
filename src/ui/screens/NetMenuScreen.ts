/**
 * The in-race menu of an online race (it takes the pause menu's place): RESUME, SETTINGS and LEAVE MATCH. Nothing
 * is paused; the screen says so, and the HUD keeps updating underneath. Esc / B, P or pad Start close it.
 */
import { button, hintBar } from '../kit/controls';
import { el, retrigger } from '../kit/dom';
import { ActivationGate } from '../art/titleLogic';
import type { BaseScreen, UIContext } from '../types';
import { createArmButton } from './armButton';

export const NET_MENU_CSS = /* css */ `
.nm { z-index: 4; }
.nm__dim { position: absolute; inset: 0; pointer-events: none; background: rgba(2,6,12,.34); }
.nm__card { position: absolute; left: 50%; top: 50%; width: 460px; margin: -196px 0 0 -230px; }
.nm__card::before { background: linear-gradient(160deg, rgba(10,20,32,.94), rgba(4,9,15,.91)); }
.nm.is-in .nm__card { animation: sw-in-up .3s var(--sw-ease-out) both; }
.nm__pad { display: flex; flex-direction: column; gap: 10px; padding: 20px 28px 24px; }
.nm__kicker { font-size: 13px; letter-spacing: .3em; text-transform: uppercase; color: var(--sw-cyan); }
.nm__title { margin: 2px 0 0; font-size: 46px; line-height: 1; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: #fff; text-shadow: 0 0 22px var(--sw-cyan-glow), 0 3px 0 rgba(0,0,0,.55); }
.nm__live { margin: 0 0 4px; padding: 8px 12px; font-style: normal; font-weight: 600; font-size: 15px; line-height: 1.35; font-stretch: normal; font-variation-settings: normal; color: #ffe6b0; background: rgba(255,178,26,.14); border-left: 4px solid var(--sw-amber); }
.nm__pad .sw-btn { width: 100%; }
.nm__hints { position: absolute; left: 0; right: 0; bottom: 26px; display: flex; justify-content: center; text-shadow: 0 1px 3px #000, 0 0 10px #000; }
`;

export interface NetMenuScreen extends BaseScreen { show(): void }

export function createNetMenuScreen(ctx: UIContext): NetMenuScreen {
  ctx.addStyle('net-menu', NET_MENU_CSS);
  const closeGate = new ActivationGate(450);
  const close = (): void => { if (closeGate.tryFire(performance.now())) ctx.multiplayer?.closeNetMenu(); };

  const resume = button('Resume', { variant: 'primary', size: 'lg', onClick: close }, ctx.sound);
  const settings = button('Settings', { onClick: () => ctx.openSettings() }, ctx.sound);
  const leave = createArmButton(ctx, 'Leave match', 'Confirm leave?', () => ctx.multiplayer?.leaveMatch(), { variant: 'danger' });

  const root = el('div', { class: 'sw-screen nm' },
    el('div', { class: 'nm__dim' }),
    el('div', { class: 'sw-panel nm__card' },
      el('div', { class: 'nm__pad' },
        el('div', {},
          el('div', { class: 'nm__kicker' }, 'Online race'),
          el('h1', { class: 'nm__title' }, 'Race menu')),
        el('p', { class: 'nm__live' }, 'The race keeps running while this menu is open. Your boat coasts until you resume.'),
        resume, settings, leave.el)),
    el('div', { class: 'nm__hints' }, hintBar([
      { kb: '↑ ↓', pad: 'D-PAD', label: 'Select' },
      { kb: 'ENTER', pad: 'A', label: 'Confirm' },
      { kb: 'ESC · P', pad: 'B · START', label: 'Resume' },
    ])));

  let lastConfirm = -Infinity;
  return {
    el: root,
    show() {
      leave.disarm();
      closeGate.reset();
      lastConfirm = -Infinity;
      retrigger(root, 'is-in');
    },
    hide() { leave.disarm(); },
    onNav(nav) {
      const now = performance.now();
      if (nav === 'confirm') { lastConfirm = now; return false; }
      if (nav === 'start') {
        // Enter arrives as 'confirm' + 'start'; only a lone 'start' (pad Start, P) closes the menu.
        if (now - lastConfirm < 250) return false;
        ctx.sound('back');
        close();
        return true;
      }
      // Esc / B first cancels a pending LEAVE; with nothing armed UIRoot closes the menu.
      if (nav === 'back' && leave.isArmed()) { leave.disarm(); ctx.sound('back'); return true; }
      return false;
    },
    defaultFocus: () => resume,
    dispose() { leave.disarm(); root.remove(); },
  };
}
