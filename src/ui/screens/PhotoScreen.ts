/**
 * Photo mode UI. The 3D scene IS the photograph, so the screen is nearly empty: a viewfinder frame, a
 * mode label, a compact controls panel on the right edge and a hint bar.
 *
 * Two input modes (shown in the hint bar):
 *  - 'camera' (default): the main loop moves the camera from the analog input; our onNav SWALLOWS
 *    directional navs so focus never wanders; confirm = capture; mouse drag orbits, wheel zooms.
 *  - 'panel' (T / pad X,Y): directional nav walks the controls, left/right adjust sliders, confirm
 *    activates; 'back' returns to camera mode first (a second 'back' exits, via UIRoot).
 * HIDE UI (H or button) fades everything but the shutter feedback for a clean view.
 */
import { ActivationGate, PHOTO_DEFAULTS, PHOTO_RANGES, dragToOrbit, pinchToZoom, wheelToZoom } from '../art/titleLogic';
import { button, hint, hintBar, icon, sliderRow, toggleRow, type SliderApi, type ToggleApi } from '../kit/controls';
import { Disposer, TextCell, el, retrigger } from '../kit/dom';
import type { PhotoParams } from '../../core/types';
import type { PhotoScreen, UIContext } from '../types';

const ICON_CAMERA = 'M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4zM9 2 7.2 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.2L15 2zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z';
const ICON_CHECK = 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z';

/** Keys that drive the camera or the shutter: they must NOT bring a hidden UI back. */
const CAMERA_KEYS: ReadonlySet<string> = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyE', 'KeyZ', 'KeyX',
  'Enter', 'NumpadEnter', 'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
  'MetaLeft', 'MetaRight', 'Escape', 'Backspace',
]);

export const PHOTO_CSS = /* css */ `
.sw-photo__drag { position: absolute; inset: 0; pointer-events: auto; touch-action: none; cursor: grab; -webkit-tap-highlight-color: transparent; }
.sw-photo.is-drag .sw-photo__drag { cursor: grabbing; }
.sw-photo__ui { position: absolute; inset: 0; pointer-events: none; opacity: 1; visibility: visible; transition: opacity .28s ease, visibility 0s; }
.sw-photo[data-ui="hidden"] .sw-photo__ui { opacity: 0; visibility: hidden; transition: opacity .28s ease, visibility 0s .28s; }

/* viewfinder */
.sw-photo__corner { position: absolute; width: 44px; height: 44px; border: 0 solid rgba(255,255,255,.72); filter: drop-shadow(0 0 3px rgba(0,0,0,.7)); }
.sw-photo__corner--tl { left: 26px; top: 26px; border-width: 2px 0 0 2px; } .sw-photo__corner--tr { right: 26px; top: 26px; border-width: 2px 2px 0 0; }
.sw-photo__corner--bl { left: 26px; bottom: 26px; border-width: 0 0 2px 2px; } .sw-photo__corner--br { right: 26px; bottom: 26px; border-width: 0 2px 2px 0; }
.sw-photo__cross { position: absolute; left: 50%; top: 50%; width: 22px; height: 22px; margin: -11px 0 0 -11px; opacity: .55;
  background: linear-gradient(#fff, #fff) 50% 0 / 2px 7px no-repeat, linear-gradient(#fff, #fff) 50% 100% / 2px 7px no-repeat,
    linear-gradient(#fff, #fff) 0 50% / 7px 2px no-repeat, linear-gradient(#fff, #fff) 100% 50% / 7px 2px no-repeat; filter: drop-shadow(0 0 2px #000); }
.sw-photo__focus { position: absolute; left: 50%; top: 50%; width: 76px; height: 76px; margin: -38px 0 0 -38px; opacity: 0; transform: scale(1.5); transition: opacity .25s, transform .3s var(--sw-ease-spring);
  background:
    linear-gradient(var(--sw-amber), var(--sw-amber)) 0 0 / 16px 2px no-repeat, linear-gradient(var(--sw-amber), var(--sw-amber)) 0 0 / 2px 16px no-repeat,
    linear-gradient(var(--sw-amber), var(--sw-amber)) 100% 0 / 16px 2px no-repeat, linear-gradient(var(--sw-amber), var(--sw-amber)) 100% 0 / 2px 16px no-repeat,
    linear-gradient(var(--sw-amber), var(--sw-amber)) 0 100% / 16px 2px no-repeat, linear-gradient(var(--sw-amber), var(--sw-amber)) 0 100% / 2px 16px no-repeat,
    linear-gradient(var(--sw-amber), var(--sw-amber)) 100% 100% / 16px 2px no-repeat, linear-gradient(var(--sw-amber), var(--sw-amber)) 100% 100% / 2px 16px no-repeat;
  filter: drop-shadow(0 0 4px rgba(0,0,0,.8)); }
.sw-photo[data-dof="on"] .sw-photo__focus { opacity: .95; transform: none; }

.sw-photo__id { position: absolute; left: 62px; top: 56px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 12px rgba(0,0,0,.8); }
.sw-photo__title { display: flex; align-items: center; gap: 10px; font-size: 22px; letter-spacing: .14em; font-weight: 800; text-transform: uppercase; color: #fff; }
.sw-photo__title svg { color: var(--sw-cyan); filter: drop-shadow(0 0 6px var(--sw-cyan-glow)); }
.sw-photo__chip { transition: background .15s; }
.sw-photo[data-mode="panel"] .sw-photo__chip { background: var(--sw-amber); }

.sw-photo__side { position: absolute; right: var(--sw-safe); top: 0; bottom: 0; display: flex; align-items: center; pointer-events: none; }
.sw-photo__panel { width: 352px; }
.sw-photo__panel::before { background: linear-gradient(160deg, rgba(10,20,32,.88), rgba(4,9,15,.82)) !important; }
.sw-photo.is-in .sw-photo__panel { animation: sw-in-right .45s var(--sw-ease-out) both; }
.sw-photo__stack { display: flex; flex-direction: column; gap: 4px; padding: 14px 14px 16px; }
.sw-photo__head { display: flex; align-items: center; justify-content: space-between; padding: 0 4px 6px; }
.sw-photo__panel .sw-row { min-height: 38px; padding: 2px 10px; gap: 12px; }
.sw-photo__panel .sw-row__name { font-size: 16px; letter-spacing: .08em; }
.sw-photo__panel .sw-slider { width: 128px; }
.sw-photo__panel .sw-value { min-width: 50px; font-size: 14px; }
.sw-photo__panel .sw-row[data-off] { opacity: .72; pointer-events: none !important; cursor: default; }
.sw-photo__onoff { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 13px; letter-spacing: .04em; min-width: 30px; text-align: right; color: var(--sw-dim); font-variation-settings: normal; }
.sw-photo[data-dof="on"] .sw-photo__onoff { color: var(--sw-cyan); }
.sw-photo__btns { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 8px; }
.sw-photo__btns .sw-btn { padding: 0 6px; width: 100%; font-size: 15px; }
.sw-photo__cap { margin-top: 8px; width: 100%; gap: 12px; }
.sw-photo__cap svg { flex: none; }

/* In camera mode the keyboard focus belongs to the camera, so the panel does not show a focus cursor. */
.sw-photo[data-mode="camera"] .sw-row.is-focus { background: rgba(120,170,200,.07); }
.sw-photo[data-mode="camera"] .sw-row.is-focus:hover { background: linear-gradient(90deg, rgba(25,227,255,.30), rgba(25,227,255,.08)); }
.sw-photo[data-mode="camera"] .sw-row.is-focus:not(:hover)::before { display: none; }
.sw-photo[data-mode="camera"] .sw-btn.is-focus:not(:hover)::after { animation: none; opacity: 0; }
.sw-photo[data-mode="camera"] .sw-btn:not(.sw-btn--primary).is-focus:not(:hover) { transform: none; filter: none; --edge: var(--sw-cyan); color: var(--sw-ink); }
.sw-photo[data-mode="camera"] .sw-btn:not(.sw-btn--primary).is-focus:not(:hover)::before { background: linear-gradient(180deg, rgba(16,30,46,.94), rgba(6,12,20,.94)); }
.sw-photo[data-mode="camera"] .sw-btn--primary.is-focus:not(:hover) { transform: none; --edge: #7df4ff; color: #04202a; filter: none; }
.sw-photo[data-mode="camera"] .sw-btn--primary.is-focus:not(:hover)::before { background: linear-gradient(180deg, #5ff0ff, #14b6d6); }
.sw-photo[data-mode="camera"] .sw-photo__cap { animation: sw-photo-breathe 1.8s ease-in-out infinite alternate; }
@keyframes sw-photo-breathe { from { filter: drop-shadow(0 0 3px rgba(25,227,255,.25)); } to { filter: drop-shadow(0 0 13px rgba(25,227,255,.8)); } }

.sw-photo__hints { position: absolute; left: 84px; bottom: 34px; max-width: 1100px; padding: 10px 18px; } /* clear of the viewfinder's corner bracket */
.sw-root[data-input="touch"] .sw-photo__hints .sw-hints:not(.sw-touch-only) { display: none !important; }
.sw-photo__hints .sw-hints { flex-wrap: wrap; gap: 8px 16px; font-size: 14px; letter-spacing: .07em; color: #c4dcec; }
.sw-photo.is-in .sw-photo__hints { animation: sw-in-up .45s var(--sw-ease-out) .15s both; }

.sw-photo__hot { position: absolute; right: 0; top: 0; bottom: 0; width: 36px; pointer-events: auto; }
.sw-photo__flash { position: absolute; inset: 0; background: #fff; opacity: 0; pointer-events: none; }
.sw-photo__flash.is-on { animation: sw-photo-flash .6s ease-out both; }
@keyframes sw-photo-flash { 0% { opacity: 0; } 7% { opacity: .96; } 100% { opacity: 0; } }
.sw-photo__toast { position: absolute; left: 50%; top: 30px; display: flex; align-items: center; gap: 12px; padding: 9px 22px 9px 16px; opacity: 0; pointer-events: none; transform: translateX(-50%);
  font-size: 20px; letter-spacing: .14em; text-transform: uppercase; color: #fff; text-shadow: 0 1px 0 rgba(0,0,0,.6);
  background: linear-gradient(160deg, rgba(8,26,22,.92), rgba(4,14,14,.88)); border: 1px solid rgba(39,224,143,.55); border-left: 4px solid var(--sw-emerald);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); }
.sw-photo__toast svg { color: var(--sw-emerald); }
.sw-photo__toast.is-on { animation: sw-photo-toast 2.6s var(--sw-ease-out) .3s both; }
@keyframes sw-photo-toast { 0% { opacity: 0; transform: translate(-50%, -16px); } 9%, 82% { opacity: 1; transform: translate(-50%, 0); } 100% { opacity: 0; transform: translate(-50%, -8px); } }
.sw-photo__msg { position: absolute; left: 50%; bottom: 34px; padding: 7px 18px; white-space: nowrap; opacity: 0; pointer-events: none; transform: translateX(-50%);
  font-size: 14px; letter-spacing: .16em; text-transform: uppercase; color: #dff3ff; text-shadow: 0 1px 0 rgba(0,0,0,.8), 0 0 10px rgba(0,0,0,.9); background: rgba(2,8,14,.5); }
.sw-photo__msg.is-on { animation: sw-photo-msg 2.8s ease-out both; }
@keyframes sw-photo-msg { 0% { opacity: 0; } 10%, 70% { opacity: 1; } 100% { opacity: 0; } }
`;

export function createPhotoScreen(ctx: UIContext): PhotoScreen {
  ctx.addStyle('photo', PHOTO_CSS);
  const dispose = new Disposer();
  const live = new Disposer(); // listeners that exist only while the screen is shown
  const shutterGate = new ActivationGate(250);

  let params: PhotoParams = { ...PHOTO_DEFAULTS };
  let mode: 'camera' | 'panel' = 'camera';
  let uiHidden = false;
  let hotTimer = 0;
  const emit = (): void => ctx.actions.setPhoto({ ...params });

  // ── controls ────────────────────────────────────────────────────────────────
  const R = PHOTO_RANGES;
  const signed = (v: number): string => (v > 0 ? `+${v}°` : `${v}°`);
  const sliders: SliderApi[] = [];
  const mk = (
    name: string, r: { min: number; max: number; step: number }, key: 'fov' | 'roll' | 'focusDistance' | 'aperture' | 'exposure', fmt: (v: number) => string,
  ): HTMLElement => {
    const s = sliderRow(name, {
      ...r, value: params[key], format: fmt,
      onChange: (v) => { params = { ...params, [key]: v }; emit(); },
    }, ctx.sound);
    s.el.classList.add('sw-photo__row');
    sliders.push(s.slider);
    return s.el;
  };
  const rowFov = mk('FOV', R.fov, 'fov', (v) => `${v}°`);
  const rowRoll = mk('Roll', R.roll, 'roll', signed);
  const dof: ToggleApi = toggleRow('Depth of field', params.depthOfField, (on) => {
    params = { ...params, depthOfField: on };
    paintDof();
    emit();
  }, ctx.sound);
  const dofWord = new TextCell('OFF');
  dof.el.insertBefore(el('span', { class: 'sw-photo__onoff', aria: { hidden: 'true' } }, dofWord.node), dof.el.lastElementChild);
  const rowFocus = mk('Focus', R.focusDistance, 'focusDistance', (v) => `${v} m`);
  const rowAperture = mk('Aperture', R.aperture, 'aperture', (v) => v.toFixed(2));
  const rowExposure = mk('Exposure', R.exposure, 'exposure', (v) => `${v.toFixed(2)}x`);

  const paintDof = (): void => {
    root.dataset.dof = params.depthOfField ? 'on' : 'off';
    dofWord.set(params.depthOfField ? 'ON' : 'OFF');
    // Focus distance and aperture only mean something with depth of field on: genuinely inert while it is off
    // (skipped by keyboard/pad navigation, no pointer, no adjust), not merely dimmed.
    for (const r of [rowFocus, rowAperture]) {
      if (params.depthOfField) { r.removeAttribute('data-off'); r.removeAttribute('data-nav-skip'); r.removeAttribute('aria-disabled'); }
      else { r.setAttribute('data-off', ''); r.setAttribute('data-nav-skip', ''); r.setAttribute('aria-disabled', 'true'); }
    }
  };

  const reset = (): void => {
    params = { ...PHOTO_DEFAULTS };
    syncRows();
    emit();
  };
  const syncRows = (): void => {
    const keys = ['fov', 'roll', 'focusDistance', 'aperture', 'exposure'] as const;
    sliders.forEach((s, i) => s.set(params[keys[i]!]));
    dof.set(params.depthOfField);
    paintDof();
  };

  const flash = el('div', { class: 'sw-photo__flash' });
  const toast = el('div', { class: 'sw-photo__toast' }, icon(ICON_CHECK, 24), el('span', {}, 'Captured'));
  const msg = el('div', { class: 'sw-photo__msg' },
    el('span', { class: 'sw-no-touch' }, 'UI hidden · press H or move to the right edge to bring it back'),
    el('span', { class: 'sw-touch-only' }, 'UI hidden · tap the right edge to bring it back'));

  const capture = (): void => {
    if (!shutterGate.tryFire(performance.now())) return;
    ctx.actions.capturePhoto();
    ctx.sound('select');
    retrigger(flash, 'is-on');
    retrigger(toast, 'is-on');
  };

  const bReset = button('Reset', { size: 'sm', onClick: reset, sound: 'back' }, ctx.sound);
  const bHide = button('Hide UI', { size: 'sm', onClick: () => setHidden(true) }, ctx.sound);
  const bExit = button('Exit', { size: 'sm', onClick: () => ctx.actions.exitPhotoMode(), sound: 'back' }, ctx.sound);
  const bCapture = button(
    el('span', { style: 'display:contents' }, icon(ICON_CAMERA, 26), 'Capture'),
    { variant: 'primary', size: 'lg', onClick: capture, sound: 'tick' }, ctx.sound);
  bCapture.classList.add('sw-photo__cap');

  const chipText = new TextCell('CAMERA');
  const chip = el('span', { class: 'sw-badge sw-photo__chip' }, chipText.node);
  const panel = el('div', { class: 'sw-photo__panel sw-panel' },
    el('div', { class: 'sw-photo__stack' },
      el('div', { class: 'sw-photo__head' }, el('span', { class: 'sw-label' }, 'Camera settings'), el('span', { class: 'sw-label sw-kb-only' }, 'T · controls')),
      rowFov, rowRoll, dof.el, rowFocus, rowAperture, rowExposure,
      el('div', { class: 'sw-photo__btns' }, bReset, bHide, bExit),
      bCapture));

  // ── hint bars (one per mode) ────────────────────────────────────────────────
  const camHints = hintBar([
    { kb: 'WASD \u00B7 DRAG', pad: 'STICK', label: 'Orbit' },
    { kb: 'Q E \u00B7 WHEEL', pad: 'LT RT', label: 'Zoom' },
    { kb: 'ENTER', pad: 'A', label: 'Capture' },
    { kb: 'T', pad: 'X', label: 'Controls' },
    { kb: 'ESC', pad: 'B', label: 'Exit' },
  ]);
  camHints.appendChild(el('span', { class: 'sw-kb-only' }, el('span', { class: 'sw-key' }, 'H'), 'Hide UI'));
  const panelHints = hintBar([
    { kb: 'W S', pad: 'D-PAD', label: 'Select' },
    { kb: 'A D', pad: 'D-PAD', label: 'Adjust' },
    { kb: 'ENTER', pad: 'A', label: 'Activate' },
  ]);
  panelHints.appendChild(hint('T / ESC', 'X / B', 'Back to camera'));
  panelHints.hidden = true;
  // on touch the drag and the pinch are the camera; the key prompts above are hidden there (see the CSS)
  const touchHints = el('div', { class: 'sw-hints sw-touch-only' }, el('span', {}, 'Drag to orbit'), el('span', {}, 'Pinch to zoom'));
  const hints = el('div', { class: 'sw-photo__hints sw-plate' }, camHints, panelHints, touchHints);

  const title = el('div', { class: 'sw-photo__id' },
    el('div', { class: 'sw-photo__title' }, icon(ICON_CAMERA, 24), 'Photo mode'), chip);
  const frame = ['tl', 'tr', 'bl', 'br'].map((c) => el('span', { class: `sw-photo__corner sw-photo__corner--${c}` }));
  const hot = el('div', { class: 'sw-photo__hot' });
  hot.hidden = true;
  const drag = el('div', { class: 'sw-photo__drag' });
  const ui = el('div', { class: 'sw-photo__ui' }, ...frame, el('div', { class: 'sw-photo__cross' }), el('div', { class: 'sw-photo__focus' }),
    title, hints, el('div', { class: 'sw-photo__side' }, panel));
  const root = el('div', { class: 'sw-screen sw-photo', data: { mode: 'camera', ui: 'shown', dof: 'off' } }, drag, ui, hot, flash, toast, msg);

  // ── mode / visibility ───────────────────────────────────────────────────────
  const setMode = (m: 'camera' | 'panel'): void => {
    if (mode === m) return;
    mode = m;
    root.dataset.mode = m;
    chipText.set(m === 'camera' ? 'CAMERA' : 'CONTROLS');
    camHints.hidden = m !== 'camera';
    panelHints.hidden = m !== 'panel';
  };
  function setHidden(h: boolean): void {
    if (uiHidden === h) return;
    uiHidden = h;
    root.dataset.ui = h ? 'hidden' : 'shown';
    window.clearTimeout(hotTimer);
    hot.hidden = true;
    if (h) {
      setMode('camera');
      retrigger(msg, 'is-on');
      // Arm the edge strip a moment later so a pointer resting where the panel was does not undo it at once.
      hotTimer = window.setTimeout(() => { hot.hidden = !uiHidden; }, 700);
    } else {
      msg.classList.remove('is-on');
    }
  }
  dispose.listen(hot, 'pointerenter', () => setHidden(false));

  // ── pointer: orbit (drag), zoom (wheel / pinch) ─────────────────────────────
  const ptrs = new Map<number, { x: number; y: number }>();
  dispose.listen(drag, 'pointerdown', ((e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    root.classList.add('is-drag');
  }) as EventListener);
  dispose.listen(drag, 'pointermove', ((e: PointerEvent) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    if (ptrs.size === 1) {
      const o = dragToOrbit(e.clientX - p.x, e.clientY - p.y);
      if (o.yaw !== 0 || o.pitch !== 0) ctx.actions.orbitPhoto(o.yaw, o.pitch, 0);
    } else if (ptrs.size === 2) {
      let other: { x: number; y: number } | null = null;
      for (const [id, q] of ptrs) if (id !== e.pointerId) other = q;
      if (other) {
        const prev = Math.hypot(p.x - other.x, p.y - other.y);
        const next = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        const dz = pinchToZoom(prev, next);
        if (dz !== 0) ctx.actions.orbitPhoto(0, 0, dz);
      }
    }
    p.x = e.clientX; p.y = e.clientY;
  }) as EventListener);
  const release = ((e: PointerEvent) => {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) root.classList.remove('is-drag');
  }) as EventListener;
  dispose.listen(drag, 'pointerup', release);
  dispose.listen(drag, 'pointercancel', release);
  dispose.listen(drag, 'wheel', ((e: WheelEvent) => {
    e.preventDefault();
    const dz = wheelToZoom(e.deltaY, e.deltaMode);
    if (dz !== 0) ctx.actions.orbitPhoto(0, 0, dz);
  }) as EventListener, { passive: false });

  const onKey = ((e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyH') { if (!e.repeat) setHidden(!uiHidden); return; }
    if (uiHidden && !CAMERA_KEYS.has(e.code)) setHidden(false);
  }) as EventListener;

  const api: PhotoScreen = {
    el: root,
    /** True while the controls panel owns the keys (T); the game must then ignore its orbit/zoom input. */
    get panelMode(): boolean { return mode === 'panel'; },
    show() {
      ptrs.clear();
      root.classList.remove('is-drag');
      uiHidden = true; // force a clean transition to "shown"
      setHidden(false);
      mode = 'panel';
      setMode('camera');
      params = { ...PHOTO_DEFAULTS };
      syncRows();
      emit(); // the game starts photo mode with these defaults; keep both sides in step
      retrigger(root, 'is-in');
      live.dispose();
      live.listen(document, 'keydown', onKey);
    },
    hide() {
      live.dispose();
      window.clearTimeout(hotTimer);
      ptrs.clear();
      setMode('camera'); // panelMode must read false once the screen is gone
    },
    onNav(nav) {
      switch (nav) {
        case 'morph':
          setHidden(false);
          setMode(mode === 'camera' ? 'panel' : 'camera');
          ctx.sound('select');
          return true;
        case 'back':
          if (mode === 'panel') { setMode('camera'); ctx.sound('back'); return true; }
          return false;
        case 'confirm':
          if (mode === 'camera') { capture(); return true; }
          return false;
        case 'up': case 'down': case 'left': case 'right': case 'tabLeft': case 'tabRight':
          return mode === 'camera'; // the main loop moves the camera; focus must not wander
        default:
          return false;
      }
    },
    defaultFocus: () => bCapture,
    dispose() {
      window.clearTimeout(hotTimer);
      live.dispose();
      dispose.dispose();
      root.remove();
    },
  };
  return api;
}
