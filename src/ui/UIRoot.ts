/**
 * createUI: owns the DOM layers, the 1280x720 reference stage scaling, screen switching, the shared
 * animation frame, navigation routing (UIRoot -> settings drawer -> screen.onNav -> spatial nav) and
 * the global chrome (settings button, notices, telemetry readout).
 *
 * Also here: the online screens and in-race overlay (IMultiplayerUI; UIOptions.multiplayer), the DROP IN screen,
 * the clickable trip strip over the HUD (UIOptions.trip), and the menu hotkeys O (settings), G (HIGH QUALITY /
 * HIGH PERFORMANCE) and, on a trip course, M (mute music). Keys typed into a text field reach none of them.
 *
 * Flow decisions (what comes after a button press) belong to the game: screens only call UIActions.
 * `#ui` has pointer-events:none; every interactive element opts back in (kit controls do).
 */
import type { IUI, UIOptions, UIScreen } from '../core/contracts';
import { isTextEntry } from '../core/InputManager';
import { togglePerformanceMode } from '../core/quality';
import type { IMultiplayerUI, LobbyView, MultiplayerFormView, NetOverlayModel, NetResultsView } from '../net/uiTypes';
import type {
  BoatId, ChampionshipView, EventMode, GameMode, HudModel, PlayableTrackId, RaceResults, RenderStats,
  TrackLayout, UINav, UISound,
} from '../core/types';
import type { TrackSpline } from '../tracks/TrackSpline';
import { createHud, type Hud } from './hud/Hud';
import { button, ICON_GEAR, icon } from './kit/controls';
import { Disposer, TextCell, el } from './kit/dom';
import { NavScope } from './kit/nav';
import { PERF_HOTKEY } from './kit/perfSwitch';
import { UI_CSS } from './kit/theme';
import { PHONE_CSS } from './touch/phoneCss';
import { installCarousels } from './touch/carousel';
import { glyphModeForPointer } from './touch/detect';
import { holdForKeyboard, stageProfile, ZERO_INSETS, type LayoutKind } from './touch/layout';
import { createBoatSelectScreen } from './screens/BoatSelectScreen';
import { createLoadingScreen } from './screens/LoadingScreen';
import { createLobbyScreen, type LobbyScreen } from './screens/LobbyScreen';
import { createMultiplayerScreen, type MultiplayerScreen } from './screens/MultiplayerScreen';
import { createNetMenuScreen, type NetMenuScreen } from './screens/NetMenuScreen';
import { createNetOverlay, type NetOverlay } from './screens/NetOverlay';
import { createPauseScreen } from './screens/PauseScreen';
import { createPhotoScreen } from './screens/PhotoScreen';
import { createResultsScreen } from './screens/ResultsScreen';
import { createSettingsDrawer } from './screens/SettingsDrawer';
import { createTitleScreen } from './screens/TitleScreen';
import { createTrackSelectScreen } from './screens/TrackSelectScreen';
import { createDropInScreen, type DropInScreen } from './trip/DropInScreen';
import { createTripStrip, type TripStrip } from './trip/TripStrip';
import { tripCourseOf } from './trip/types';
import type {
  BaseScreen, BoatSelectScreen, LoadingScreen, PauseScreen, PhotoScreen, ResultsScreen, SettingsDrawer,
  TitleScreen, TrackSelectScreen, UIContext,
} from './types';

export const REF_W = 1280;
export const REF_H = 720;
const NOTICE_SECONDS = 6;
/** Screens that answer the O hotkey (settings). */
const SETTINGS_SCREENS: readonly UIScreen[] = [
  'title', 'trackSelect', 'boatSelect', 'pause', 'results', 'dropIn', 'multiplayer', 'lobby', 'netMenu',
];
const ICON_BACK = 'M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z';

/** The two race menus have their own SETTINGS item (and the minimap lives under that corner): no gear, O still works. */
const GEAR_SCREENS: readonly UIScreen[] = [
  'title', 'trackSelect', 'boatSelect', 'results', 'dropIn', 'multiplayer', 'lobby',
];
/** Screens drawn over a dark scrim (menus). The HUD and photo mode keep the 3D scene unobstructed. */
const SCRIM_SCREENS: readonly UIScreen[] = [
  'title', 'trackSelect', 'boatSelect', 'loading', 'results', 'multiplayer', 'lobby',
];
/** Screens that carry the HIGH QUALITY / HIGH PERFORMANCE switch and answer the G hotkey. */
const PERF_SCREENS: readonly UIScreen[] = ['title', 'trackSelect', 'boatSelect', 'pause'];
/** A race is on screen: the HUD (and the online overlay) stay visible and keep updating. */
const HUD_SCREENS: readonly UIScreen[] = ['hud', 'pause', 'netMenu'];

/** IUI and the online screens, plus additive members for the game loop. */
export interface UI extends IUI, IMultiplayerUI {
  /** The DROP IN screen of a course whose catalog entry has `dropIn`. */
  showDropIn(): void;
  /** True while the photo-mode settings panel is open (the game should zero the orbit axes then: `input.setLookEnabled(!ui.photoPanelOpen)`). */
  readonly photoPanelOpen: boolean;
  /** Return from pause to the HUD without restarting it (showHUD resets callouts, minimap and counters). */
  resumeHUD(): void;
}

export function createUI(opts: UIOptions): UI {
  const { root: host, bus, actions, settings } = opts;
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;
  const dispose = new Disposer();

  // ── DOM skeleton ──────────────────────────────────────────────────────────────
  const root = el('div', { class: 'sw-root', data: { input: 'kb' } });
  const stage = el('div', { class: 'sw-stage' });
  const scrim = el('div', { class: 'sw-scrim' });
  const screenLayer = el('div', { class: 'sw-layer' });
  const hudLayer = el('div', { class: 'sw-layer' });
  const netLayer = el('div', { class: 'sw-layer' }); // online banner and name tags
  const tripLayer = el('div', { class: 'sw-layer' }); // the clickable trip strip: outside the aria-hidden, click-through HUD
  const chrome = el('div', { class: 'sw-layer' });
  const drawerLayer = el('div', { class: 'sw-layer' });
  stage.append(hudLayer, netLayer, tripLayer, screenLayer, chrome, drawerLayer);
  // The scrim sits outside the stage: with safe-area insets the stage is smaller than the screen, the scrim is not.
  root.append(scrim, stage);
  host.appendChild(root);
  hudLayer.hidden = true;
  netLayer.hidden = true;
  scrim.hidden = true;

  const styleKeys = new Set<string>();
  const addStyle = (key: string, css: string): void => {
    if (styleKeys.has(key)) return;
    styleKeys.add(key);
    const s = doc.createElement('style');
    s.setAttribute('data-sw', key);
    s.textContent = css;
    doc.head.appendChild(s);
    dispose.add(() => s.remove());
  };
  addStyle('kit', UI_CSS);
  addStyle('phone', PHONE_CSS);
  const touch = opts.touch ?? null;

  // ── stage scaling ─────────────────────────────────────────────────────────────
  let k = 1;
  let stageW = REF_W;
  let stageH = REF_H;
  const stageOrigin = { x: 0, y: 0 }; // the stage's corner in the host (safe-area insets), CSS px; one object, read per frame
  let layoutKind: LayoutKind = 'standard';
  const resizeFns: (() => void)[] = [];
  let fitted: { w: number; h: number } | null = null;
  const layout = (): void => {
    const r = host.getBoundingClientRect();
    const w = r.width || win.innerWidth || REF_W;
    const h = r.height || win.innerHeight || REF_H;
    // On a phone the on-screen keyboard shrinks the viewport while a field is being typed in: keep the stage as it was.
    if (touch?.active && holdForKeyboard(fitted, { w, h }, isTextEntry(doc.activeElement))) return;
    fitted = { w, h };
    // Desktop sizes: the 1280x720 fit it always was. A phone (short side < 560 CSS px) gets the compact stage, placed
    // inside the safe-area insets so nothing sits under a notch or the home bar.
    const p = stageProfile(w, h, touch ? touch.insets() : ZERO_INSETS);
    k = p.k;
    stageW = p.stageW;
    stageH = p.stageH;
    stageOrigin.x = p.left;
    stageOrigin.y = p.top;
    layoutKind = p.kind;
    stage.style.left = `${p.left}px`;
    stage.style.top = `${p.top}px`;
    stage.style.width = `${stageW}px`;
    stage.style.height = `${stageH}px`;
    stage.style.transform = `scale(${k})`;
    root.dataset.layout = p.kind;
    root.dataset.orient = p.orientation;
    // One minimum tap target (44 CSS px) in reference px: the compact CSS uses it for every control.
    root.style.setProperty('--sw-tap', `${(44 / k).toFixed(2)}px`);
    for (const fn of resizeFns.slice()) fn();
  };
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(layout);
    ro.observe(host);
    dispose.add(() => ro.disconnect());
  }
  dispose.listen(win, 'resize', layout);
  layout();

  // ── shared animation frame ────────────────────────────────────────────────────
  const frameFns = new Set<(dt: number, t: number) => void>();
  let frameList: ((dt: number, t: number) => void)[] = []; // snapshot, rebuilt only when subscribers change (no per-frame allocation)
  let raf = 0;
  let lastT = 0;
  const loop = (now: number): void => {
    raf = 0;
    const t = now / 1000;
    const dt = Math.min(0.1, lastT ? t - lastT : 0.016);
    lastT = t;
    const list = frameList;
    for (let i = 0; i < list.length; i++) list[i]!(dt, t);
    if (frameFns.size > 0) raf = win.requestAnimationFrame(loop);
    else lastT = 0;
  };
  const onFrame = (fn: (dt: number, t: number) => void): (() => void) => {
    frameFns.add(fn);
    frameList = Array.from(frameFns);
    if (!raf) raf = win.requestAnimationFrame(loop);
    return () => { frameFns.delete(fn); frameList = Array.from(frameFns); };
  };
  dispose.add(() => { if (raf) win.cancelAnimationFrame(raf); frameFns.clear(); frameList = []; });

  // ── context ───────────────────────────────────────────────────────────────────
  const sound = (kind: UISound): void => actions.uiSound(kind);
  let current: UIScreen = 'none';
  /** After a screen switch, confirm/start/clicks are ignored briefly so a double-press cannot skip the next screen. */
  let lockUntil = 0;
  let confirmedInBatch = false;
  const ACTIVATE_LOCK_MS = 320;
  let returnFocus: HTMLElement | null = null;
  let closeTimer = 0;
  let drawer: SettingsDrawer | null = null;
  const multiplayer = opts.multiplayer ?? null;
  const ctx: UIContext = {
    bus, actions, settings, multiplayer,
    pixelScale: () => k * (win.devicePixelRatio || 1),
    onResize: (fn) => { resizeFns.push(fn); return () => { const i = resizeFns.indexOf(fn); if (i >= 0) resizeFns.splice(i, 1); }; },
    sound,
    openSettings: () => openDrawer(),
    closeSettings: () => closeDrawer(),
    focus: (node) => scope.focus(node, false),
    settingsOpen: () => drawer !== null && drawer.isOpen,
    frame: onFrame,
    addStyle,
    stageSize: () => ({ width: stageW, height: stageH }),
    touch,
    layoutKind: () => layoutKind,
  };

  // ── screens (built lazily on first show) ─────────────────────────────────────
  const screens: Partial<Record<UIScreen, BaseScreen>> = {};
  const mount = <T extends BaseScreen>(name: UIScreen, make: () => T): T => {
    let s = screens[name] as T | undefined;
    if (!s) {
      s = make();
      s.el.hidden = true;
      screenLayer.appendChild(s.el);
      screens[name] = s;
    }
    return s;
  };
  const title = (): TitleScreen => mount('title', () => createTitleScreen(ctx));
  const loading = (): LoadingScreen => mount('loading', () => createLoadingScreen(ctx));
  const trackSelect = (): TrackSelectScreen => mount('trackSelect', () => createTrackSelectScreen(ctx));
  const boatSelect = (): BoatSelectScreen => mount('boatSelect', () => createBoatSelectScreen(ctx));
  const pause = (): PauseScreen => mount('pause', () => createPauseScreen(ctx, opts.trip));
  const dropInScreen = (): DropInScreen => mount('dropIn', () => createDropInScreen(ctx, opts.trip));
  const multiplayerScreen = (): MultiplayerScreen => mount('multiplayer', () => createMultiplayerScreen(ctx));
  const lobbyScreen = (): LobbyScreen => mount('lobby', () => createLobbyScreen(ctx));
  const netMenuScreen = (): NetMenuScreen => mount('netMenu', () => createNetMenuScreen(ctx));
  const results = (): ResultsScreen => mount('results', () => createResultsScreen(ctx));
  const photo = (): PhotoScreen => mount('photo', () => createPhotoScreen(ctx));
  let hud: Hud | null = null;
  let tripCourse = false; // the course on the HUD is a trip course
  let strip: TripStrip | null = null;
  let netOverlay: NetOverlay | null = null;

  const getDrawer = (): SettingsDrawer => {
    if (!drawer) {
      drawer = createSettingsDrawer(ctx);
      drawer.el.hidden = true;
      drawerLayer.appendChild(drawer.el);
    }
    return drawer;
  };

  // ── navigation scope ──────────────────────────────────────────────────────────
  const gear = button(icon(ICON_GEAR, 24), { size: 'icon', variant: 'ghost', label: 'Settings', onClick: () => openDrawer() }, sound);
  gear.classList.add('sw-gear');
  gear.style.cssText = 'position:absolute;right:28px;top:24px;';
  chrome.appendChild(gear);
  gear.hidden = true;
  // Touch only: the DROP IN screen goes back on Escape / pad B, which a touch screen does not have.
  const backBtn = button(icon(ICON_BACK, 22), { size: 'icon', variant: 'ghost', label: 'Back', onClick: () => { sound('back'); routeNav('back'); } }, () => undefined);
  backBtn.classList.add('sw-backbtn');
  chrome.appendChild(backBtn);
  const noticeBox = el('div', { class: 'sw-notices', role: 'status', aria: { live: 'polite' } });
  const telemetry = el('div', { class: 'sw-telemetry sw-mono' });
  const telemetryText = new TextCell('');
  telemetry.appendChild(telemetryText.node);
  telemetry.hidden = true;
  chrome.append(noticeBox, telemetry);
  addStyle('root', /* css */ `
    .sw-notices { position: absolute; left: 50%; top: 22px; transform: translateX(-50%); display: flex; flex-direction: column; gap: 8px; align-items: center; z-index: 5; width: max-content; max-width: min(900px, calc(100% - 200px)); pointer-events: none; }
    /* Keep notices off each screen's primary controls. */
    .sw-root[data-screen="trackSelect"] .sw-notices { top: 156px; max-width: 400px; }
    .sw-root[data-screen="boatSelect"] .sw-notices { top: 84px; max-width: 480px; }
    .sw-root[data-screen="title"] .sw-notices { top: 268px; }
    .sw-root[data-screen="dropIn"] .sw-notices { top: 172px; max-width: 460px; }
    .sw-root[data-screen="lobby"] .sw-notices { top: auto; bottom: 124px; }
    .sw-root[data-screen="multiplayer"] .sw-notices { top: 12px; max-width: 640px; }
    .sw-notice { padding: 8px 22px; font-size: 18px; letter-spacing: .1em; text-transform: uppercase; animation: sw-in-down .35s var(--sw-ease-out) both;
      background: linear-gradient(160deg, rgba(14,26,40,.88), rgba(5,10,17,.82)); border: 1px solid var(--sw-amber); border-left: 4px solid var(--sw-amber);
      clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); color: var(--sw-ink); }
    .sw-notice[data-leaving] { opacity: 0; transition: opacity .4s; }
    .sw-telemetry { position: absolute; left: 20px; bottom: 14px; font-size: 12px; color: var(--sw-electric); text-shadow: 0 1px 2px #000, 0 0 6px rgba(0,0,0,.8);
      padding: 3px 8px; background: rgba(2,8,14,.55); }
    .sw-gear { z-index: 6; }
    .sw-root .sw-backbtn { position: absolute; left: 28px; top: 24px; z-index: 6; display: none; }
    .sw-root[data-input="touch"][data-screen="dropIn"] .sw-backbtn { display: inline-flex; }
    .sw-hud[data-dim="true"] { filter: brightness(.45) saturate(.7); transition: filter .25s; }
  `);

  const scope = new NavScope(() => {
    if (drawer && drawer.isOpen) return [drawer.el];
    const s = screens[current];
    return s ? [s.el, chrome] : [chrome];
  }, sound);

  // The course and craft strips scroll sideways on a phone: they follow the selection, and a swipe selects.
  dispose.add(installCarousels({
    layer: screenLayer, win, focus: (node) => scope.focus(node, false),
    rules: [{ selector: '.ts-carousel', choose: 'focus' }, { selector: '.bs-car', choose: 'click' }],
  }));

  // Hover moves the focus only on REAL pointer movement, and never right after a keyboard/pad nav: browsers
  // synthesise pointer events when content scrolls or moves under a resting pointer, which would steal focus.
  let lastNavAt = -1e9;
  let px = -1;
  let py = -1;
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (Math.abs(e.clientX - px) + Math.abs(e.clientY - py) < 3) return;
    px = e.clientX;
    py = e.clientY;
    if (win.performance.now() - lastNavAt < 300) return;
    if (isTextEntry(doc.activeElement)) return; // a resting or drifting mouse must not pull focus out of a field
    const n = (e.target as Element).closest<HTMLElement>('[data-nav]');
    if (n && n !== scope.current) scope.focus(n, true);
  });
  // Swallow clicks that land right after a screen switch (double-click on a card must not hit the next screen).
  stage.addEventListener('click', (e) => {
    if (win.performance.now() < lockUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  stage.addEventListener('dblclick', (e) => {
    if (win.performance.now() < lockUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  stage.addEventListener('pointerdown', (e) => {
    const n = (e.target as Element).closest<HTMLElement>('[data-nav]');
    if (n) scope.focus(n, false);
  });

  // Native Enter/Space activation of a DOM-focused button must never double-fire with navigate().
  // Text fields keep both keys.
  dispose.listen(host, 'keydown', ((e: KeyboardEvent) => {
    if ((e.key === 'Enter' || e.key === ' ') && !isTextEntry(e.target)) e.preventDefault();
  }) as EventListener, true);
  dispose.listen(host, 'keyup', ((e: KeyboardEvent) => {
    if (e.key === ' ' && !isTextEntry(e.target)) e.preventDefault();
  }) as EventListener, true);

  // Input-glyph mode (keyboard vs gamepad hints). Last device used wins.
  // A third mode, 'touch', shows no key or pad glyphs at all (and the .sw-touch-only hints).
  const setInput = (m: 'kb' | 'pad' | 'touch'): void => { if (root.dataset.input !== m) root.dataset.input = m; };
  const restInput = (): 'kb' | 'touch' => (touch?.active ? 'touch' : 'kb');
  if (touch?.active) setInput('touch');
  if (touch) dispose.add(touch.onChange(() => { if (root.dataset.input !== 'pad') setInput(restInput()); }));
  dispose.listen(win, 'gamepadconnected', () => setInput('pad'));
  dispose.listen(win, 'gamepaddisconnected', () => setInput(restInput()));
  dispose.listen(doc, 'keydown', ((e: KeyboardEvent) => {
    if (!e.isTrusted) return; // screens never fake keys, but a synthetic event must not flip glyph mode or toggle settings
    setInput('kb');
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTextEntry(e.target)) return;
    if (e.code === 'KeyO' && SETTINGS_SCREENS.includes(current)) {
      if (drawer && drawer.isOpen) closeDrawer(); else openDrawer();
    } else if (e.code === PERF_HOTKEY && PERF_SCREENS.includes(current) && !(drawer && drawer.isOpen)) {
      sound('select');
      settings.update({ quality: togglePerformanceMode(settings.settings.quality) });
    } else if (e.code === 'KeyM' && (current === 'dropIn' || (tripCourse && HUD_SCREENS.includes(current)))) {
      actions.toggleMusicMute?.();
    }
  }) as EventListener);
  // A finger shows the touch hints only where the touch UI is on: a tap on a laptop's touch screen is still the desktop.
  dispose.listen(doc, 'pointerdown', ((e: PointerEvent) => {
    if (e.isTrusted) setInput(glyphModeForPointer(e.pointerType, touch?.active === true));
  }) as EventListener);

  // ── screen switching ──────────────────────────────────────────────────────────
  function closeDrawer(): void {
    if (drawer && drawer.isOpen) {
      drawer.close();
      sound('back');
      win.clearTimeout(closeTimer);
      closeTimer = win.setTimeout(() => { if (drawer && !drawer.isOpen) drawer.el.hidden = true; }, 380);
      gear.hidden = !GEAR_SCREENS.includes(current);
      scope.clear();
      scope.ensure(returnFocus && returnFocus.isConnected ? returnFocus : screens[current]?.defaultFocus?.() ?? null);
      returnFocus = null;
    }
  }
  function openDrawer(): void {
    const d = getDrawer();
    if (d.isOpen) return;
    returnFocus = scope.current;
    d.el.hidden = false;
    gear.hidden = true; // the drawer owns the top-right corner while open
    scope.clear();
    d.open();
    sound('select');
    scope.ensure(d.defaultFocus?.() ?? null);
  }

  function hideScreens(except?: UIScreen): void {
    for (const name of Object.keys(screens) as UIScreen[]) {
      const s = screens[name]!;
      if (name !== except && !s.el.hidden) { s.hide(); s.el.hidden = true; }
    }
  }
  function setChrome(name: UIScreen): void {
    root.dataset.screen = name;
    scrim.hidden = !SCRIM_SCREENS.includes(name);
    gear.hidden = !GEAR_SCREENS.includes(name);
    const inRace = HUD_SCREENS.includes(name);
    hudLayer.hidden = !inRace;
    netLayer.hidden = !inRace;
    hudLayer.dataset.dim = name === 'pause' || name === 'netMenu' ? 'true' : 'false';
    if (name === 'hud' && tripCourse) strip?.show(); else strip?.hide();
  }
  function activate<T extends BaseScreen>(name: UIScreen, s: T, show: (s: T) => void): void {
    if (drawer && drawer.isOpen) { drawer.close(); drawer.el.hidden = true; }
    hideScreens(name);
    scope.clear();
    current = name;
    lockUntil = win.performance.now() + ACTIVATE_LOCK_MS;
    setChrome(name);
    s.el.hidden = false;
    show(s);
    scope.ensure(s.defaultFocus?.() ?? null);
  }

  // ── IUI ───────────────────────────────────────────────────────────────────────
  const ui: UI = {
    get screen() { return current; },
    showTitle() { activate('title', title(), (s) => s.show()); },
    showTrackSelect(mode: GameMode) { activate('trackSelect', trackSelect(), (s) => s.show(mode)); },
    showBoatSelect(c: { mode: GameMode; trackId: PlayableTrackId; boat: BoatId; livery: number; courseLabel?: string }) {
      activate('boatSelect', boatSelect(), (s) => s.show(c));
    },
    showLoading(progress01: number, label: string) {
      if (current === 'loading') { loading().set(progress01, label); return; }
      activate('loading', loading(), (s) => s.show(progress01, label));
    },
    showHUD(layoutDef: TrackLayout, spline: TrackSpline, mode: EventMode) {
      if (!hud) { hud = createHud(ctx, opts.trip); hudLayer.appendChild(hud.el); }
      hud.start(layoutDef, spline, mode);
      tripCourse = tripCourseOf(layoutDef) !== null;
      if (tripCourse && !strip) { strip = createTripStrip(ctx, opts.trip); tripLayer.appendChild(strip.el); }
      netOverlay?.update(null); // a new race: the app sends this race's tags
      if (drawer && drawer.isOpen) { drawer.close(); drawer.el.hidden = true; }
      hideScreens();
      scope.clear();
      current = 'hud';
      setChrome('hud');
    },
    resumeHUD() {
      if (!hud) return;
      if (drawer && drawer.isOpen) { drawer.close(); drawer.el.hidden = true; }
      hideScreens();
      scope.clear();
      current = 'hud';
      setChrome('hud');
    },
    updateHUD(model: HudModel, dt: number) {
      if (hud && HUD_SCREENS.includes(current)) hud.update(model, dt);
    },
    showPause() { activate('pause', pause(), (s) => s.show(tripCourse)); },
    showDropIn() { activate('dropIn', dropInScreen(), (s) => s.show()); },

    // ── online ────────────────────────────────────────────────────────────────
    showMultiplayer(v: MultiplayerFormView) { activate('multiplayer', multiplayerScreen(), (s) => s.show(v)); },
    updateMultiplayer(v: MultiplayerFormView) { if (current === 'multiplayer') multiplayerScreen().update(v); },
    showLobby(v: LobbyView) {
      if (current === 'lobby') { lobbyScreen().update(v); scope.ensure(null); return; } // keep the highlight
      activate('lobby', lobbyScreen(), (s) => s.show(v));
    },
    updateLobby(v: LobbyView) { if (current === 'lobby') lobbyScreen().update(v); },
    showNetMenu() { activate('netMenu', netMenuScreen(), (s) => s.show()); },
    showNetResults(r: RaceResults, v: NetResultsView) { activate('results', results(), (s) => s.showNet(r, v)); },
    updateNetResults(v: NetResultsView) { if (current === 'results') results().updateNet(v); },
    updateNetOverlay(m: NetOverlayModel | null) {
      if (!netOverlay) {
        if (m === null) return;
        netOverlay = createNetOverlay(ctx, () => k, () => stageOrigin);
        netLayer.appendChild(netOverlay.el);
      }
      netOverlay.update(m);
    },
    showResults(r: RaceResults, ch: ChampionshipView | null, rec: { newLap: boolean; newTotal: boolean }) {
      activate('results', results(), (s) => s.show(r, ch, rec));
    },
    showPhotoMode() { activate('photo', photo(), (s) => s.show()); },
    hideAll() {
      if (drawer && drawer.isOpen) { drawer.close(); drawer.el.hidden = true; }
      hideScreens();
      scope.clear();
      current = 'none';
      setChrome('none');
      netOverlay?.update(null);
    },
    showNotice(text: string) {
      const n = el('div', { class: 'sw-notice sw-display' }, text);
      noticeBox.appendChild(n);
      while (noticeBox.children.length > 3) noticeBox.firstElementChild?.remove();
      let age = 0;
      const off = onFrame((dt) => {
        age += dt;
        if (age > NOTICE_SECONDS) n.setAttribute('data-leaving', '');
        if (age > NOTICE_SECONDS + 0.5) { n.remove(); off(); }
      });
    },
    setTelemetry(stats: RenderStats | null) {
      if (!stats || !settings.settings.showTelemetry) { telemetry.hidden = true; return; }
      telemetry.hidden = false;
      telemetryText.set(
        `${Math.round(stats.fps)} FPS  ${stats.frameMs.toFixed(1)} ms  SIM ${stats.cpuSimMs.toFixed(1)} ms  `
        + `DC ${stats.drawCalls}  TRI ${(stats.triangles / 1000).toFixed(0)}k  ${stats.backend.toUpperCase()}`,
      );
    },
    navigate(nav: UINav): boolean {
      // The InputManager reports one Enter press as 'confirm' immediately followed by 'start'. If the confirm
      // was consumed, the start is redundant and would otherwise land on whatever screen the confirm just
      // opened (e.g. results -> craft select would instantly confirm a craft). A pad Start press is a lone
      // 'start' and passes through.
      lastNavAt = win.performance.now();
      if (nav === 'start' && confirmedInBatch) return true;
      if ((nav === 'confirm' || nav === 'start') && lastNavAt < lockUntil) return true; // double-press guard
      const handled = routeNav(nav);
      if (nav === 'confirm' && handled) {
        confirmedInBatch = true;
        queueMicrotask(() => { confirmedInBatch = false; }); // the pair is emitted in one synchronous loop
      }
      return handled;
    },
    get photoPanelOpen() { return (screens.photo as { panelMode?: boolean } | undefined)?.panelMode === true && current === 'photo'; },
    dispose() {
      win.clearTimeout(closeTimer);
      for (const s of Object.values(screens)) s?.dispose();
      drawer?.dispose();
      hud?.dispose();
      strip?.dispose();
      netOverlay?.dispose();
      dispose.dispose();
      root.remove();
    },
  };

  function routeNav(nav: UINav): boolean {
    if (drawer && drawer.isOpen) {
      if (drawer.onNav?.(nav)) return true;
      if (nav === 'back') { closeDrawer(); return true; }
      return scope.handle(nav) || nav === 'start' || nav === 'tabLeft' || nav === 'tabRight';
    }
    if (current === 'hud' || current === 'none') return false;
    const s = screens[current];
    if (!s) return false;
    if (s.onNav?.(nav)) return true;
    if (scope.handle(nav)) return true;
    if (nav === 'back') {
      switch (current) {
        case 'trackSelect': case 'boatSelect': sound('back'); actions.back(); return true;
        case 'pause': sound('back'); actions.resume(); return true;
        case 'multiplayer': sound('back'); multiplayer?.closeMultiplayer(); return true;
        case 'netMenu': sound('back'); multiplayer?.closeNetMenu(); return true;
        case 'photo': sound('back'); actions.exitPhotoMode(); return true;
        default: return false;
      }
    }
    return false;
  }
  return ui;
}

