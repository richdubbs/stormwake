/**
 * Settings drawer: right-edge panel with four pages (GRAPHICS | AUDIO | GAMEPLAY | CONTROLS), reachable from
 * every menu. Every change goes straight to ctx.settings.update(); the drawer re-syncs when settings change
 * elsewhere. Mouse, keyboard and gamepad all drive the same navigable rows (kit/nav.ts).
 *
 * UIRoot owns open/close bookkeeping (hidden attribute, nav scope). This module owns everything inside the
 * drawer element. Pure logic lives in ../art/settingsLogic.ts (tested), glyph chips in ../art/settingsGlyphs.ts,
 * CSS in ../art/settingsStyle.ts.
 */
import type { QualityPreset, UINav, UISound } from '../../core/types';
import { drawScale, onDrawScaleChange } from '../../rendering/drawScale';
import { SETTINGS_CSS } from '../art/settingsStyle';
import { GLYPH_CSS, keycaps, padChips } from '../art/settingsGlyphs';
import {
  CAMERA_OPTIONS, DRIVE_BINDINGS, FEEL_MAX_CHARS, MENU_BINDINGS, PHOTO_BINDINGS, QUALITY_LABELS, QUALITY_PRESETS, RES_MAX, RES_MIN, RES_STEP,
  RES_STEPS, RESET_ARM_MS, SETTINGS_TABS, VOLUME_ROWS, VOLUME_STEP, cameraKeyToMode, cameraModeToKey, cycleValue,
  defaultSettings, formatPercent, formatResolutionScale, isQualityPreset, percentToVolume, presetDescription,
  presetHint, presetTier, presetTitle, pressReset, snapResolutionScale, stepTab, supersampleNote, truncateNote,
  volumeToPercent, withVolume, type BindingRow, type CameraKey,
} from '../art/settingsLogic';
import {
  button, hintBar, icon, ICON_GEAR, segmentedRow, sliderRow, toggleRow, type SegmentedApi,
} from '../kit/controls';
import { Disposer, TextCell, el, retrigger } from '../kit/dom';
import { navHandlers, navigable } from '../kit/nav';
import { TOUCH_HELP } from '../touch/help';
import { createTouchSettingsRows } from '../touch/settingsRows';
import { createTripSettingsRows } from '../trip/settingsControls';
import type { SettingsDrawer, UIContext } from '../types';

const ICON_CLOSE = 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z';
const CLOSE_ANIM_MS = 380;

interface Page { readonly el: HTMLElement; readonly first: HTMLElement }
type FocusTarget = 'tab' | 'page' | 'none';
type Dir = 'next' | 'prev' | 'none';

export function createSettingsDrawer(ctx: UIContext): SettingsDrawer {
  ctx.addStyle('settings-glyphs', GLYPH_CSS);
  ctx.addStyle('settings', SETTINGS_CSS);
  const dis = new Disposer();
  const settings = ctx.settings;
  const sound = (k: UISound): void => ctx.sound(k);

  let isOpenNow = false;
  let active = 0;
  let hideTimer = 0;
  let armTimer = 0;
  let doneTimer = 0;
  let armedAt: number | null = null;

  // ── small builders ────────────────────────────────────────────────────────────
  const group = (label: string): HTMLElement => el('div', { class: 'sw-set__group' }, label);
  const addSub = (row: HTMLElement, text: string): void => {
    row.querySelector('.sw-row__name')?.appendChild(el('span', { class: 'sw-row__sub', text }));
  };
  const stagger = (page: HTMLElement): void => {
    Array.from(page.children).forEach((c, i) => (c as HTMLElement).style.setProperty('--i', String(i)));
  };
  /** Left/Right keep the kit's behaviour; confirm (A / Enter) cycles through the options and wraps. */
  const cycleOnConfirm = <T extends string>(api: SegmentedApi<T>, values: readonly T[], apply: (v: T) => void): void => {
    navigable(api.el, {
      ...navHandlers(api.el),
      confirm: () => { const next = cycleValue(values, api.get(), 1); api.set(next); sound('tick'); apply(next); },
    });
  };
  /** Move the nav focus (shell `ctx.focus`) with the usual move sound; no-op when `n` already has it. */
  const moveFocus = (n: HTMLElement | null): void => {
    if (!n || n.classList.contains('is-focus')) return;
    ctx.focus(n);
    sound('move');
  };
  /**
   * Deterministic Up/Down for a page: explicit index-based moves, so focus never depends on geometry (page
   * animations, scrolling, key-repeat). Up from the first row goes to the active tab; Down from the last row
   * stays put. Existing handlers (left/right/confirm/focus/blur) are kept.
   */
  const linkColumn = (rows: readonly HTMLElement[]): void => {
    rows.forEach((r, i) => {
      navigable(r, {
        ...navHandlers(r),
        up: () => { moveFocus(i === 0 ? tabs[active] ?? null : rows[i - 1] ?? null); return true; },
        down: () => { moveFocus(rows[i + 1] ?? null); return true; },
      });
    });
  };

  // ── GRAPHICS ──────────────────────────────────────────────────────────────────
  const s0 = settings.settings;
  const quality = segmentedRow<QualityPreset>(
    'Quality preset', QUALITY_PRESETS.map((p) => ({ value: p, label: QUALITY_LABELS[p] })),
    isQualityPreset(s0.quality) ? s0.quality : 'high', (v) => settings.update({ quality: v }), sound,
  );
  quality.el.classList.add('sw-set__row--stack', 'sw-set__row--quality');
  addSub(quality.el, 'Every launch starts on HIGH (high performance). Low and Medium are remembered.');
  cycleOnConfirm(quality, QUALITY_PRESETS, (v) => settings.update({ quality: v }));

  const specName = new TextCell('');
  const specDesc = new TextCell('');
  const specHint = new TextCell('');
  const pips = QUALITY_PRESETS.map(() => el('span', { class: 'sw-set__pip' }));
  const specCard = el('div', { class: 'sw-set__spec', aria: { live: 'polite' } },
    el('div', { class: 'sw-set__spechead' },
      el('span', { class: 'sw-set__specname' }, specName.node),
      el('span', { class: 'sw-set__tier', title: 'Visual fidelity' }, el('span', { class: 'sw-set__tierlabel' }, 'Fidelity'), ...pips)),
    el('p', { class: 'sw-set__specdesc' }, specDesc.node),
    el('p', { class: 'sw-set__spechint' }, specHint.node));
  let lastPreset: QualityPreset | null = null;
  const paintSpec = (p: QualityPreset): void => {
    const preset = isQualityPreset(p) ? p : 'high';
    specName.set(presetTitle(preset));
    specDesc.set(presetDescription(preset));
    specHint.set(presetHint(preset));
    const tier = presetTier(preset);
    pips.forEach((pip, i) => pip.setAttribute('data-on', String(i < tier)));
    if (lastPreset !== null && lastPreset !== preset) retrigger(specCard, 'is-flash');
    lastPreset = preset;
  };

  const res = sliderRow('Resolution scale', {
    min: RES_MIN, max: RES_MAX, step: RES_STEP, value: snapResolutionScale(s0.resolutionScale),
    format: formatResolutionScale, onChange: (v) => settings.update({ resolutionScale: v }),
  }, sound);
  res.el.classList.add('sw-set__row--sliderstack');
  res.el.style.setProperty('--seg', `${100 / RES_STEPS}%`);
  addSub(res.el, 'Lower for more FPS. Above 1.25x supersamples: sharper edges, much heavier (a new launch stops at 1.25x).');
  // Shown only while the renderer really draws larger than the number on the slider.
  const resNote = el('span', { class: 'sw-row__sub' });
  res.el.querySelector('.sw-row__name')?.appendChild(resNote);
  const paintResNote = (): void => {
    const text = supersampleNote(settings.settings.resolutionScale, drawScale());
    resNote.textContent = text;
    resNote.style.display = text === '' ? 'none' : ''; // .sw-row__sub sets display, which would beat `hidden`
  };
  // the renderer may resize after the drawer has re-synced, or with no setting changed at all (a window resize)
  dis.add(onDrawScaleChange(paintResNote));

  /** Toggle row with an ON / OFF word beside the switch and a one-line caption. */
  const makeToggle = (name: string, sub: string, value: boolean, onChange: (v: boolean) => void) => {
    const word = el('span', { class: 'sw-set__onoff' });
    const paint = (v: boolean): void => { word.textContent = v ? 'ON' : 'OFF'; word.setAttribute('data-on', String(v)); };
    const api = toggleRow(name, value, (v) => { paint(v); onChange(v); }, sound);
    addSub(api.el, sub);
    api.el.querySelector('.sw-toggle')?.before(word);
    paint(value);
    return { el: api.el, set: (v: boolean) => { api.set(v); paint(v); } };
  };
  const telemetry = makeToggle('Telemetry', 'FPS and GPU frame-time readout.', s0.showTelemetry,
    (v) => settings.update({ showTelemetry: v }));

  const trip = createTripSettingsRows(ctx);
  dis.add(() => trip.dispose());

  const gfxPage = el('section', { class: 'sw-set__page', role: 'tabpanel', data: { page: 'graphics' } },
    group('Quality'), quality.el, specCard, group('Display'), res.el, telemetry.el,
    group('Synesthesia Rapids'), trip.intensity.el, trip.reduce.el);

  // ── AUDIO ─────────────────────────────────────────────────────────────────────
  const volumeRows = VOLUME_ROWS.map(({ key, label }) => {
    const r = sliderRow(label, {
      min: 0, max: 100, step: VOLUME_STEP, value: volumeToPercent(s0.volumes[key]), format: formatPercent,
      onChange: (p) => settings.update({ volumes: withVolume(settings.settings.volumes, key, percentToVolume(p)) }),
    }, sound);
    r.el.classList.add('sw-set__row--slider');
    r.el.style.setProperty('--seg', '10%');
    return { key, ...r };
  });
  const audioPage = el('section', { class: 'sw-set__page', role: 'tabpanel', data: { page: 'audio' } },
    group('Master'), volumeRows[0]!.el, group('Mix'), ...volumeRows.slice(1).map((v) => v.el));

  // ── GAMEPLAY ──────────────────────────────────────────────────────────────────
  const timer = makeToggle('Checkpoint timer', 'ON\u00a0=\u00a0arcade clock, OFF\u00a0=\u00a0classic unlimited time.', s0.checkpointTimer,
    (v) => settings.update({ checkpointTimer: v }));
  const rumble = makeToggle('Rumble / vibration', 'Gamepad rumble and phone vibration on impacts, landings and Overdrive.', s0.rumble,
    (v) => settings.update({ rumble: v }));
  const camera = segmentedRow<CameraKey>('Camera', CAMERA_OPTIONS, cameraModeToKey(s0.cameraMode),
    (v) => settings.update({ cameraMode: cameraKeyToMode(v) }), sound);
  camera.el.classList.add('sw-set__row--stack');
  camera.el.querySelector('.sw-row__name')?.appendChild(el('span', { class: 'sw-row__sub' },
    el('span', { class: 'sw-no-touch' }, 'Starting view. Press C or LB in a race to cycle it.'),
    el('span', { class: 'sw-touch-only' }, 'Starting view. Tap CAMERA in a race to cycle it.')));
  cycleOnConfirm(camera, CAMERA_OPTIONS.map((o) => o.value), (v) => settings.update({ cameraMode: cameraKeyToMode(v) }));

  const resetLabel = el('span', {}, 'Reset to defaults');
  const armBar = el('span', { class: 'sw-set__armbar' });
  const resetBtn = button(el('span', { style: 'display:contents' }, resetLabel, armBar), {
    variant: 'danger', label: 'Reset all settings to defaults', onClick: () => onResetPress(),
  }, sound);
  resetBtn.classList.add('sw-set__reset');
  resetBtn.style.setProperty('--arm-ms', `${RESET_ARM_MS}ms`);
  const disarm = (): void => {
    window.clearTimeout(armTimer);
    armedAt = null;
    resetBtn.removeAttribute('data-armed');
    if (!resetBtn.hasAttribute('data-done')) resetLabel.textContent = 'Reset to defaults';
  };
  /** Back to the idle look (also drops a lingering "restored" flash). */
  const resetButtonState = (): void => {
    window.clearTimeout(doneTimer);
    resetBtn.removeAttribute('data-done');
    disarm();
    resetLabel.textContent = 'Reset to defaults';
  };
  const onResetPress = (): void => {
    const r = pressReset(armedAt, performance.now(), RESET_ARM_MS);
    if (r.ignored) return; // a double tap right after arming must not confirm: keep the armed state untouched
    window.clearTimeout(armTimer);
    if (r.fire) {
      disarm();
      settings.update(defaultSettings());
      resetBtn.setAttribute('data-done', 'true');
      resetLabel.textContent = 'Defaults restored';
      window.clearTimeout(doneTimer);
      doneTimer = window.setTimeout(() => { resetBtn.removeAttribute('data-done'); resetLabel.textContent = 'Reset to defaults'; }, 1500);
      return;
    }
    window.clearTimeout(doneTimer);
    resetBtn.removeAttribute('data-done');
    armedAt = r.armedAt;
    resetBtn.removeAttribute('data-armed');
    void resetBtn.offsetWidth; // restart the countdown-bar animation (once per press)
    resetBtn.setAttribute('data-armed', 'true');
    resetLabel.textContent = 'Press again to confirm';
    armTimer = window.setTimeout(disarm, RESET_ARM_MS);
  };
  navigable(resetBtn, { ...navHandlers(resetBtn), blur: () => disarm() });

  const touchRows = createTouchSettingsRows(ctx); // shown only while the player is on touch
  const gameplayPage = el('section', { class: 'sw-set__page', role: 'tabpanel', data: { page: 'gameplay' } },
    group('Race'), timer.el, rumble.el, group('View'), camera.el, ...touchRows.nodes, group('Defaults'), resetBtn,
    el('p', { class: 'sw-set__resetnote' }, 'Restores every option in this drawer. Records and unlocks are kept.'));

  // ── CONTROLS (read-only binding viewer) ───────────────────────────────────────
  const feelText = new TextCell('');
  const list = el('div', { class: 'sw-set__list' });
  const listWrap = el('div', { class: 'sw-set__listwrap sw-no-touch', data: { up: 'false', down: 'false' } }, list);
  const bindRows: HTMLElement[] = [];

  const updateFades = (): void => {
    listWrap.setAttribute('data-up', String(list.scrollTop > 2));
    listWrap.setAttribute('data-down', String(list.scrollTop + list.clientHeight < list.scrollHeight - 2));
  };
  const ensureVisible = (node: HTMLElement): void => {
    const lead = node.previousElementSibling?.classList.contains('sw-set__sect') ? 40 : 8;
    const top = node.offsetTop - lead;
    const bottom = node.offsetTop + node.offsetHeight + 8;
    let to: number | null = null;
    if (node === bindRows[0]) to = 0;
    else if (top < list.scrollTop) to = top;
    else if (bottom > list.scrollTop + list.clientHeight) to = bottom - list.clientHeight;
    // Instant, never animated: a smooth scroll restarts on every key-repeat and rows would never come into view.
    if (to !== null) list.scrollTop = Math.max(0, to);
  };
  const showFeel = (b: BindingRow): void => feelText.set(truncateNote(b.feel, FEEL_MAX_CHARS));
  const bindRow = (b: BindingRow): HTMLElement => {
    const r = el('div', { class: 'sw-row sw-set__bind', aria: { label: `${b.action}: ${b.keys.join(' ')}` } },
      el('span', { class: 'sw-set__act' }, b.action), keycaps(b.keys), padChips(b.pad));
    navigable(r, {
      focus: () => { showFeel(b); ensureVisible(r); },
      confirm: () => showFeel(b),
      left: () => true, // read-only rows: never let a sideways press jump somewhere else
      right: () => true,
    });
    bindRows.push(r);
    return r;
  };
  const sect = (text: string): HTMLElement => el('div', { class: 'sw-set__sect' }, text);
  list.append(sect('Driving'), ...DRIVE_BINDINGS.map(bindRow),
    sect('Menu navigation'), ...MENU_BINDINGS.map(bindRow),
    sect('Photo mode'), ...PHOTO_BINDINGS.map(bindRow));
  showFeel(DRIVE_BINDINGS[0]!);
  dis.listen(list, 'scroll', updateFades, { passive: true });
  dis.add(ctx.onResize(updateFades));

  // On touch the key and pad tables mean nothing: the page lists the on-screen controls instead.
  const touchList = el('div', { class: 'sw-set__touchlist sw-touch-only' },
    ...TOUCH_HELP.map(([act, how]) => el('div', { class: 'sw-row sw-set__touchrow' },
      el('span', { class: 'sw-set__act' }, act), el('span', { class: 'sw-row__sub' }, how))));
  const controlsPage = el('section', { class: 'sw-set__page', role: 'tabpanel', data: { page: 'controls' } },
    el('div', { class: 'sw-set__bindhead sw-no-touch' }, el('span', {}, 'Action'), el('span', {}, 'Keyboard'), el('span', {}, 'Gamepad')),
    listWrap,
    el('div', { class: 'sw-set__feel sw-no-touch' }, el('span', { class: 'sw-set__feellabel' }, 'Feel'),
      el('p', { class: 'sw-set__feeltext' }, feelText.node)),
    touchList);

  const pages: Page[] = [
    { el: gfxPage, first: quality.el },
    { el: audioPage, first: volumeRows[0]!.el },
    { el: gameplayPage, first: timer.el },
    { el: controlsPage, first: bindRows[0]! },
  ];
  pages.forEach((p) => { p.el.hidden = true; stagger(p.el); });

  // ── tabs ──────────────────────────────────────────────────────────────────────
  const tablist = el('div', { class: 'sw-set__tablist', role: 'tablist' }, el('div', { class: 'sw-set__hl' }));
  const tabs = SETTINGS_TABS.map((t, i) => {
    const node = el('div', { class: 'sw-set__tab', role: 'tab', aria: { selected: i === 0 }, data: { tab: t.id } }, t.label);
    navigable(node, {
      left: () => { go(stepTab(i, -1), 'tab', 'prev'); return true; },
      right: () => { go(stepTab(i, 1), 'tab', 'next'); return true; },
      up: () => { moveFocus(closeBtn); return true; },
      down: () => { moveFocus(pages[active]!.first); return true; },
      confirm: () => { if (i !== active) go(i, 'tab'); else moveFocus(pages[i]!.first); },
    });
    node.addEventListener('click', () => { sound('select'); go(i, 'tab'); });
    tablist.appendChild(node);
    return node;
  });

  function selectTab(i: number, dir: Dir): void {
    active = i;
    tabs.forEach((t, k) => t.setAttribute('aria-selected', String(k === i)));
    tablist.style.setProperty('--tab', String(i));
    pages.forEach((p, k) => {
      if (k === i) { p.el.setAttribute('data-dir', dir); p.el.hidden = false; } else p.el.hidden = true;
    });
    disarm();
    updateFades();
  }
  function go(i: number, focus: FocusTarget, dir?: Dir): void {
    if (i !== active) selectTab(i, dir ?? (i > active ? 'next' : 'prev'));
    if (focus === 'tab') moveFocus(tabs[i]!);
    else if (focus === 'page') moveFocus(pages[i]!.first);
  }
  const bump = (kb: string, pad: string, step: -1 | 1, title: string): HTMLElement => {
    const b = el('span', { class: 'sw-set__bump', title, role: 'button', aria: { label: title } },
      el('span', { class: 'sw-key sw-kb-only' }, kb), el('span', { class: 'sw-key sw-pad-only' }, pad));
    b.addEventListener('click', () => { sound('select'); go(stepTab(active, step), 'tab', step < 0 ? 'prev' : 'next'); });
    return b;
  };

  // ── shell ─────────────────────────────────────────────────────────────────────
  const closeBtn = button(icon(ICON_CLOSE, 22), {
    size: 'icon', variant: 'ghost', label: 'Close settings', onClick: () => ctx.closeSettings(),
  }, () => undefined); // the shell plays the 'back' sound when it closes the drawer
  closeBtn.classList.add('sw-set__close');
  navigable(closeBtn, { ...navHandlers(closeBtn), down: () => { moveFocus(tabs[active] ?? null); return true; } });
  const gfxRows = [quality.el, res.el, telemetry.el, trip.intensity.el, trip.reduce.el];
  linkColumn(gfxRows);
  // The graphics page is taller than the drawer: keep the highlighted row in view (instant, as on CONTROLS).
  for (const r of gfxRows) {
    const handlers = navHandlers(r);
    navigable(r, {
      ...handlers,
      focus: () => {
        handlers?.focus?.();
        if (r === quality.el) gfxPage.scrollTop = 0;
        else if (r.offsetTop + r.offsetHeight + 10 > gfxPage.scrollTop + gfxPage.clientHeight) {
          gfxPage.scrollTop = r.offsetTop + r.offsetHeight + 10 - gfxPage.clientHeight;
        } else if (r.offsetTop - 10 < gfxPage.scrollTop) gfxPage.scrollTop = r.offsetTop - 10;
      },
    });
  }
  linkColumn(volumeRows.map((v) => v.el));
  linkColumn([timer.el, rumble.el, camera.el, resetBtn]);
  linkColumn(bindRows);

  const panel = el('div', { class: 'sw-panel sw-set__panel' },
    el('header', { class: 'sw-set__head' },
      el('span', { class: 'sw-set__gear' }, icon(ICON_GEAR, 30)),
      el('h1', { class: 'sw-h1 sw-set__title' }, 'Settings'),
      closeBtn),
    el('nav', { class: 'sw-set__tabs' }, bump('Q', 'LB', -1, 'Previous page'), tablist, bump('E', 'RB', 1, 'Next page')),
    el('div', { class: 'sw-set__pages' }, ...pages.map((p) => p.el)),
    el('footer', { class: 'sw-set__foot' }, hintBar([
      { kb: '↑↓', pad: '↕', label: 'Select' },
      { kb: '←→', pad: '↔', label: 'Adjust' },
      { kb: 'Q E', pad: 'LB RB', label: 'Page' },
      { kb: 'ESC', pad: 'B', label: 'Close' },
    ])));
  const root = el('div', { class: 'sw-drawer sw-set', role: 'dialog', aria: { label: 'Settings', modal: true, hidden: true }, data: { open: 'false' } }, panel);
  dis.listen(root, 'click', (e) => { if (e.target === root) ctx.closeSettings(); }); // the dim area left of the panel

  // ── sync with the store ───────────────────────────────────────────────────────
  const sync = (): void => {
    const s = settings.settings;
    const q = isQualityPreset(s.quality) ? s.quality : 'high';
    quality.set(q);
    paintSpec(q);
    res.slider.set(snapResolutionScale(s.resolutionScale));
    paintResNote();
    telemetry.set(s.showTelemetry);
    for (const v of volumeRows) v.slider.set(volumeToPercent(s.volumes[v.key]));
    timer.set(s.checkpointTimer);
    rumble.set(s.rumble);
    camera.set(cameraModeToKey(s.cameraMode));
    trip.intensity.sync();
    trip.reduce.sync();
    touchRows.sync();
  };
  dis.add(settings.onChange(sync));
  sync();
  selectTab(0, 'none');

  // ── open / close ──────────────────────────────────────────────────────────────
  const api: SettingsDrawer = {
    el: root,
    get isOpen() { return isOpenNow; },
    open() {
      if (isOpenNow) return;
      isOpenNow = true;
      window.clearTimeout(hideTimer); // a quick close -> open must not be hidden by our own pending timer
      root.hidden = false;
      resetButtonState();
      sync();
      selectTab(0, 'none'); // always open on GRAPHICS, focus lands on the quality row
      root.setAttribute('aria-hidden', 'false');
      root.setAttribute('data-open', 'false');
      void root.offsetWidth; // commit the closed pose so the slide-in transition runs (once per open)
      root.setAttribute('data-open', 'true');
      updateFades();
    },
    close() {
      if (!isOpenNow) return;
      isOpenNow = false;
      resetButtonState();
      root.setAttribute('data-open', 'false');
      root.setAttribute('aria-hidden', 'true');
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => { if (!isOpenNow) root.hidden = true; }, CLOSE_ANIM_MS);
    },
    hide() { api.close(); },
    onNav(nav: UINav): boolean {
      if (nav !== 'tabLeft' && nav !== 'tabRight') return false;
      const step = nav === 'tabLeft' ? -1 : 1;
      const onTab = tabs.some((t) => t.classList.contains('is-focus'));
      go(stepTab(active, step), onTab ? 'tab' : 'page', step < 0 ? 'prev' : 'next');
      return true;
    },
    defaultFocus: () => pages[active]?.first ?? null,
    dispose() {
      window.clearTimeout(hideTimer);
      window.clearTimeout(armTimer);
      window.clearTimeout(doneTimer);
      dis.dispose();
      root.remove();
    },
  };
  return api;
}
