/**
 * Arm-to-confirm button for the online screens (leave, kick): the first press arms it for 3 s and swaps the label,
 * a second press (not a double tap) acts. Moving the highlight away disarms it.
 */
import { ArmGate } from '../art/titleLogic';
import { button, type ButtonOpts } from '../kit/controls';
import { TextCell, el, retrigger } from '../kit/dom';
import { navHandlers, navigable } from '../kit/nav';
import type { UIContext } from '../types';

export const ARM_BUTTON_MS = 3000;

export const ARM_BUTTON_CSS = /* css */ `
.sw-btn.sw-arm.is-armed { --edge: #ffe19a; color: #fff; }
.sw-btn.sw-arm.is-armed::before { background: linear-gradient(180deg, #d4153a, #7d0a22); }
.sw-arm__bar { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: #fff; transform-origin: 0 50%; transform: scaleX(0); pointer-events: none; }
.sw-arm.is-armed .sw-arm__bar { animation: sw-arm-run ${ARM_BUTTON_MS}ms linear forwards; }
@keyframes sw-arm-run { from { transform: scaleX(1); } to { transform: scaleX(0); } }
`;

export interface ArmButton {
  readonly el: HTMLButtonElement;
  /** One press: arms, or confirms when already armed. */
  press(): void;
  isArmed(): boolean;
  disarm(): void;
}

export function createArmButton(
  ctx: UIContext, label: string, armedLabel: string, onConfirm: () => void,
  o: Pick<ButtonOpts, 'variant' | 'size' | 'label'> = {},
): ArmButton {
  ctx.addStyle('arm-button', ARM_BUTTON_CSS);
  const gate = new ArmGate(ARM_BUTTON_MS, 350);
  const text = new TextCell(label);
  let timer = 0;
  let armed = false;
  const disarm = (): void => {
    gate.disarm();
    window.clearTimeout(timer);
    armed = false;
    text.set(label);
    b.classList.remove('is-armed');
  };
  const press = (): void => {
    const result = gate.press(performance.now());
    if (result === 'arm') {
      armed = true;
      text.set(armedLabel);
      retrigger(b, 'is-armed');
      window.clearTimeout(timer);
      timer = window.setTimeout(disarm, ARM_BUTTON_MS);
    } else if (result === 'confirm') {
      disarm();
      onConfirm();
    }
  };
  const b = button(
    el('span', { style: 'display:contents' }, el('span', {}, text.node), el('span', { class: 'sw-arm__bar' })),
    { ...o, onClick: press }, ctx.sound);
  b.classList.add('sw-arm');
  navigable(b, { ...navHandlers(b), blur: disarm });
  return { el: b, press, isArmed: () => armed, disarm };
}
