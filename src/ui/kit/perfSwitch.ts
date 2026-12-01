/**
 * The HIGH QUALITY / HIGH PERFORMANCE switch shown on the title, course select, craft select and pause screens.
 * It only writes settings.quality ('extreme' or 'high'); the app applies the preset when the settings change.
 * A preset picked in the settings drawer (ULTRA, MEDIUM, LOW) lights neither side and reads CUSTOM.
 *
 * Mouse: click a side. Keyboard / pad: it is one navigable; Left picks HIGH QUALITY, Right HIGH PERFORMANCE, Enter / A
 * flips. A press toward the side that is already lit passes on to the screen, so focus is never trapped. UIRoot
 * also flips it on the G key on the screens that show it.
 */
import {
  PERFORMANCE_MODES, PERFORMANCE_MODE_LABELS, highQualityDescription, modeForPreset, presetForMode,
  togglePerformanceMode, type PerformanceMode,
} from '../../core/quality';
import type { QualityPreset } from '../../core/types';
import type { UIContext } from '../types';
import { Disposer, TextCell, el } from './dom';
import { navigable, type NavHandlers } from './nav';

/** KeyboardEvent.code of the hotkey (InputManager does not treat it as "any key" on the title screen). */
export const PERF_HOTKEY = 'KeyG';

export interface PerfSwitchView {
  /** The lit side; null for a custom preset. */
  readonly mode: PerformanceMode | null;
  /** Small heading: "GRAPHICS", or "CUSTOM: ULTRA" when neither side is lit. */
  readonly heading: string;
  readonly caption: string;
}

const CUSTOM_NAMES: Readonly<Record<QualityPreset, string>> = {
  extreme: 'EXTREME', ultra: 'ULTRA', high: 'HIGH', medium: 'MEDIUM', low: 'LOW',
};

export function perfSwitchView(quality: QualityPreset): PerfSwitchView {
  const mode = modeForPreset(quality);
  if (mode === null) {
    return {
      mode, heading: `CUSTOM: ${CUSTOM_NAMES[quality] ?? 'OTHER'}`,
      caption: 'A detailed preset from Settings is on. Pick a side to switch.',
    };
  }
  return {
    mode, heading: 'GRAPHICS',
    caption: mode === 'quality'
      ? `${highQualityDescription()} Lasts until you close the game.`
      : 'Lighter and faster. The game starts here every launch.',
  };
}

export const PERF_SWITCH_CSS = /* css */ `
.sw-perf { display: flex; align-items: center; gap: 8px; padding: 3px 5px 3px 12px; pointer-events: auto; cursor: pointer; white-space: nowrap; z-index: 3;
  background: linear-gradient(160deg, rgba(14,26,40,.94), rgba(5,10,17,.9)); border: 1.5px solid rgba(130,225,255,.55); transition: border-color .15s, box-shadow .15s; }
.sw-perf.is-focus { border-color: #fff; box-shadow: 0 0 0 1.5px #fff, 0 0 18px var(--sw-cyan-glow); }
.sw-perf__head { display: flex; align-items: center; gap: 7px; }
.sw-perf__title { font-size: 13px; font-weight: 800; letter-spacing: .16em; text-transform: uppercase; color: var(--sw-dim); }
.sw-perf.is-custom .sw-perf__title { color: var(--sw-amber); letter-spacing: .08em; }
.sw-perf__head .sw-key { margin: 0; height: 22px; min-width: 22px; }
.sw-perf__opts { display: flex; gap: 4px; }
.sw-perf__opt { height: 28px; padding: 0 13px; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 15px; font-weight: 800; letter-spacing: .07em;
  text-transform: uppercase; color: #cfe6f4; background: rgba(120,170,200,.16); clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%); transition: background .14s, color .14s; }
.sw-perf__opt:hover { background: rgba(120,200,230,.34); color: #fff; }
.sw-perf__opt[data-mode="quality"][aria-checked="true"] { color: #1d1200; background: linear-gradient(180deg, #ffe08a, #ffb21a); }
.sw-perf__opt[data-mode="performance"][aria-checked="true"] { color: #031820; background: linear-gradient(180deg, #9ff7ff, #19c3e0); }
.sw-perf__cap { position: absolute; left: 50%; top: 100%; transform: translateX(-50%); margin-top: 5px; padding: 2px 12px; font-style: normal; font-weight: 600; font-size: 13px; letter-spacing: .02em;
  font-stretch: normal; font-variation-settings: normal; color: var(--sw-ink); background: rgba(3,9,16,.82); pointer-events: none; opacity: 0; transition: opacity .15s; }
.sw-perf.is-focus .sw-perf__cap, .sw-perf:hover .sw-perf__cap, .sw-perf--open .sw-perf__cap { opacity: 1; }
.sw-perf--right .sw-perf__cap { left: auto; right: 0; transform: none; }
/* pause menu: heading above two equal halves, no caption */
.sw-perf--stack { flex-direction: column; align-items: stretch; gap: 5px; padding: 6px 6px 7px; }
.sw-perf--stack .sw-perf__head { justify-content: space-between; padding: 0 6px; }
.sw-perf--stack .sw-perf__opts { display: grid; grid-template-columns: 1fr 1.25fr; }
.sw-perf--stack .sw-perf__opt { padding: 0 4px; font-size: 14px; letter-spacing: .04em; }
.sw-perf--stack .sw-perf__cap { display: none; }
`;

export interface PerfSwitchOptions {
  /** 'stack': the pause menu's two-line form. */
  layout?: 'row' | 'stack';
  /** Where focus goes from the switch. left / right run only when the press does not change the lit side. */
  nav?: Pick<NavHandlers, 'left' | 'right' | 'up' | 'down'>;
}

export interface PerfSwitch {
  readonly el: HTMLElement;
  sync(): void;
  dispose(): void;
}

export function createPerfSwitch(ctx: UIContext, o: PerfSwitchOptions = {}): PerfSwitch {
  ctx.addStyle('perf-switch', PERF_SWITCH_CSS);
  const dispose = new Disposer();
  const heading = new TextCell('');
  const caption = new TextCell('');
  const current = (): QualityPreset => ctx.settings.settings.quality;
  const write = (quality: QualityPreset): void => {
    ctx.sound('select');
    ctx.settings.update({ quality });
  };
  /** True when the press changed the preset. */
  const pick = (mode: PerformanceMode): boolean => {
    if (modeForPreset(current()) === mode) return false;
    write(presetForMode(mode));
    return true;
  };

  const options = PERFORMANCE_MODES.map((mode) => {
    const node = el('span', { class: 'sw-perf__opt', role: 'radio', data: { mode }, aria: { checked: false } },
      PERFORMANCE_MODE_LABELS[mode]);
    dispose.listen(node, 'click', (e) => { e.stopPropagation(); pick(mode); });
    return node;
  });
  const root = el('div', {
    class: `sw-perf${o.layout === 'stack' ? ' sw-perf--stack' : ''}`,
    role: 'radiogroup', aria: { label: 'Graphics: high quality or high performance' },
  },
  el('div', { class: 'sw-perf__head' },
    el('span', { class: 'sw-perf__title' }, heading.node),
    el('span', { class: 'sw-key sw-kb-only', title: 'Press G to switch' }, 'G')),
  el('div', { class: 'sw-perf__opts' }, ...options),
  el('span', { class: 'sw-perf__cap' }, caption.node));

  navigable(root, {
    left: () => (pick('quality') ? true : o.nav?.left?.() ?? false),
    right: () => (pick('performance') ? true : o.nav?.right?.() ?? false),
    confirm: () => { write(togglePerformanceMode(current())); },
    ...(o.nav?.up ? { up: o.nav.up } : {}),
    ...(o.nav?.down ? { down: o.nav.down } : {}),
  });

  const sync = (): void => {
    const view = perfSwitchView(current());
    heading.set(view.heading);
    caption.set(view.caption);
    root.classList.toggle('is-custom', view.mode === null);
    PERFORMANCE_MODES.forEach((mode, i) => options[i]!.setAttribute('aria-checked', String(mode === view.mode)));
  };
  sync();
  dispose.add(ctx.settings.onChange(sync));

  return { el: root, sync, dispose: () => { dispose.dispose(); root.remove(); } };
}
