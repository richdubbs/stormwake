/**
 * UI harness. `dev/ui.html?screen=<name>` shows any screen or HUD state over a stand-in background with
 * realistic fake data. All actions are logged to window.__actions and wired to plausible navigation so
 * the whole menu flow can be clicked or driven with keyboard / gamepad.
 *
 *   ?screen=title | track | track-ironvale | track-slalom | track-champ | track-locked | track-sixth | boat |
 *           boat-morph | boat-phantom | boat-phantom-unlocked | loading | pause | pause-trip | settings | results |
 *           results-p5 | results-failed | results-slalom | results-champ | results-champ-won | photo | notice |
 *           dropin | hud-<scenario> | trip-<scenario> (the HUD of a trip course)
 * Online screens have their own harness: dev/ui-net.html.
 *   &still=1   freeze animation (deterministic screenshots)    &fresh=1  no saved records
 *   &unlocked=1  Apex Phantom + gold livery unlocked           &log=1    on-screen action log
 *   &input=0   do not attach the real InputManager
 * window.__show(name), window.__ui, window.__actions, window.__nav(nav), window.__ready
 */
import { EventBus } from '../src/core/EventBus';
import { SettingsStore } from '../src/core/SettingsStore';
import type { IInputManager, TripHudSource, UIActions } from '../src/core/contracts';
import { createHudModel } from '../src/core/state';
import type { BoatId, GameMode, HudModel, PhotoParams, TrackId, UINav } from '../src/core/types';
import {
  HUD_SCENARIOS, applyHudScenario, fakeChampionship, fakeCourse, fakeResults, fakeStats, hudScenarioMode,
  type HudScenarioName,
} from '../src/ui/fixtures';
import { createUI, type UI } from '../src/ui/UIRoot';
import { createTouchSystem } from '../src/ui/touch';
import { BOAT_BY_ID } from '../src/boats/boatCatalog';
import { createBackdrop } from './uiBackdrop';

const params = new URLSearchParams(location.search);
const w0 = window as unknown as Record<string, unknown>;
const still = params.get('still') === '1';
const first = params.get('screen') ?? 'title';

const mem = new Map<string, string>();
const settings = new SettingsStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, v); } });
if (params.get('fresh') !== '1') {
  settings.submitRecord('solaris', 'arcade', 78.412, 241.906, 'gold');
  settings.submitRecord('solaris', 'slalom', 0, 71.2, 'silver');
  settings.submitRecord('ironvale', 'arcade', 83.77, 262.31, 'bronze');
}
if (params.get('unlocked') === '1') settings.unlockChampion();
if (params.get('telemetry') === '1') settings.update({ showTelemetry: true });

const bus = new EventBus();
const actionLog: string[] = [];
const logEl = document.getElementById('log')!;
const log = (name: string, ...args: unknown[]): void => {
  const line = `${name}(${args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(', ')})`;
  actionLog.push(line);
  if (actionLog.length > 400) actionLog.shift();
  if (params.get('log') === '1') { logEl.hidden = false; logEl.textContent = actionLog.slice(-12).join('\n'); }
};

const course = fakeCourse();
/** The test course dressed as a trip course, with a fake soundtrack. */
const tripLayout = {
  ...course.layout,
  trip: {
    zones: [{ s0: 0, key: 'melt' as const, name: 'THE MELTING SPILLWAY' }], blendM: 60, portals: [], speedUnit: 'mph' as const,
  },
};
const tripStatus = { source: 'builtin' as const, muted: false };
const tripSource: TripHudSource = {
  bands: Float32Array.from({ length: 32 }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 0.7))),
  status: () => tripStatus,
  requestHudFlash: () => true,
};
const backdrop = createBackdrop(document.getElementById('app')!, still);
let ui!: UI;
let hudName: HudScenarioName = 'racing';
const model: HudModel = createHudModel();
let hudT = still ? 0 : 0;
let hudClock = 0;
let mode: GameMode = 'arcade';
let trackId: TrackId = 'solaris';
let boat: BoatId = 'barracuda';

let onTrip = false;
const showHud = (name: HudScenarioName): void => {
  hudName = name;
  hudT = 0;
  hudClock = 0;
  applyHudScenario(model, name, 0, course.spline);
  ui.showHUD(onTrip ? tripLayout : course.layout, course.spline, hudScenarioMode(name));
  ui.updateHUD(model, 0);
  window.setTimeout(() => fireDemoEvents(name), 120);
};

const CALLOUTS: readonly [string, number][] = [
  ['SUPER START +9s!', 1], ['OVERDRIVE!', 0], ['MEGA AIR — 118m!', 1], ['CLEAN SKIM +0.5s', 0],
  ['WAKE JUMP!', 0], ['AEGIS SMASH!', 2], ['SHORTCUT DISCOVERED!', 3],
];
function fireDemoEvents(name: HudScenarioName): void {
  if (name === 'extended') bus.emit('checkpoint', 0, 15, null, 0, -1, 'Arch One');
  if (name === 'racing' || name === 'overdrive' || name === 'airborne') bus.emit('callout', 0, 1, null, 0, -1, CALLOUTS[2]![0]);
  if (name === 'overspeed') bus.emit('callout', 0, 0, null, 0, -1, 'OVERDRIVE!');
  if (name === 'finalLap') bus.emit('finallap', 0);
  if (name === 'slalom') bus.emit('ring:pass', 0, 6);
  if (name === 'go') bus.emit('superstart', 0, 2, null, 9);
  if (name === 'lowtime') bus.emit('callout', 0, 2, null, 0, -1, 'AEGIS SMASH!');
}

const photo: PhotoParams = { fov: 60, roll: 0, depthOfField: false, focusDistance: 20, aperture: 0.4, exposure: 1 };

function showScreen(name: string): void {
  onTrip = name.startsWith('trip-') || name === 'pause-trip';
  if (name.startsWith('hud-') || name.startsWith('trip-')) { showHud(name.slice(name.indexOf('-') + 1) as HudScenarioName); return; }
  switch (name) {
    case 'dropin': ui.showDropIn(); break;
    case 'pause-trip': showHud('racing'); ui.showPause(); break;
    case 'track-sixth': ui.showTrackSelect('arcade'); for (let i = 0; i < 5; i++) nav('right'); break;
    case 'title': ui.showTitle(); break;
    case 'track': mode = 'arcade'; ui.showTrackSelect('arcade'); break;
    case 'track-ironvale': mode = 'arcade'; ui.showTrackSelect('arcade'); trackId = 'ironvale'; nav('right'); break;
    case 'track-slalom': ui.showTrackSelect('slalom'); break;
    case 'track-champ': ui.showTrackSelect('championship'); break;
    case 'track-locked': ui.showTrackSelect('arcade'); nav('right'); nav('right'); break;
    case 'boat': ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: 'barracuda', livery: 0 }); break;
    case 'boat-valkyrie': ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: 'valkyrie', livery: 1 }); break;
    case 'boat-morph': ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: 'kraken', livery: 0 }); nav('morph'); break;
    case 'boat-phantom': ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: 'kraken', livery: 0 }); nav('right'); break;
    case 'boat-phantom-unlocked': ui.showBoatSelect({ mode: 'arcade', trackId: 'solaris', boat: 'phantom', livery: 0 }); break;
    case 'loading': ui.showLoading(0.62, 'COMPILING WATER SHADERS'); break;
    case 'pause': showHud('racing'); ui.showPause(); break;
    case 'settings':
      ui.showTrackSelect('arcade');
      // after the shell's short click lock on a fresh screen
      window.setTimeout(() => (document.querySelector('.sw-gear') as HTMLElement | null)?.click(), 400);
      break;
    case 'results': ui.showResults(fakeResults({ position: 1 }), null, { newLap: true, newTotal: true }); break;
    case 'results-p5': ui.showResults(fakeResults({ position: 5, medal: null }), null, { newLap: false, newTotal: false }); break;
    case 'results-failed': ui.showResults(fakeResults({ position: 12, failed: true, medal: null }), null, { newLap: false, newTotal: false }); break;
    case 'results-photo': ui.showResults(fakeResults({ position: 1, photoFinish: true }), null, { newLap: false, newTotal: true }); break;
    case 'results-slalom': ui.showResults(fakeResults({ mode: 'slalom', medal: 'silver' }), null, { newLap: false, newTotal: true }); break;
    case 'results-champ': ui.showResults(fakeResults({ position: 2 }), fakeChampionship(), { newLap: false, newTotal: false }); break;
    case 'results-champ-won': ui.showResults(fakeResults({ position: 1 }), fakeChampionship({ complete: true, won: true, unlocked: true }), { newLap: true, newTotal: true }); break;
    case 'photo': ui.showPhotoMode(); break;
    case 'notice': ui.showTitle(); ui.showNotice('WebGPU unavailable — running the WebGL2 fallback (reduced effects)'); break;
    default: ui.showTitle();
  }
}

function nav(n: UINav): void { ui.navigate(n); }

const actions: UIActions = {
  start() { log('start'); showScreen('track'); },
  hoverTrack(id) { log('hoverTrack', id); trackId = id; backdrop.setTrack(id); },
  confirmTrack(id, m) {
    log('confirmTrack', id, m);
    mode = m; trackId = id;
    ui.showBoatSelect({ mode: m, trackId: id, boat, livery: 0 });
  },
  hoverBoat(id, livery, gold) {
    log('hoverBoat', id, livery, gold);
    boat = id;
    backdrop.setBoatTint(gold ? '#ffd000' : BOAT_BY_ID[id].liveries[livery]!.primary);
  },
  previewMorph(on) { log('previewMorph', on); },
  confirmBoat(id, livery, gold) {
    log('confirmBoat', id, livery, gold);
    let p = 0;
    ui.showLoading(0, 'BUILDING COURSE');
    const iv = window.setInterval(() => {
      p += 0.07;
      ui.showLoading(Math.min(1, p), p < 0.5 ? 'BUILDING COURSE' : p < 0.85 ? 'COMPILING WATER SHADERS' : 'WARMING UP ENGINES');
      if (p >= 1) { window.clearInterval(iv); showHud('countdown3'); }
    }, 90);
  },
  back() {
    log('back');
    if (ui.screen === 'boatSelect') ui.showTrackSelect(mode);
    else ui.showTitle();
  },
  resume() { log('resume'); showHud(hudName); },
  restart() { log('restart'); showHud('countdown3'); },
  quitToMenu() { log('quitToMenu'); ui.showTitle(); },
  raceAgain() { log('raceAgain'); showHud('countdown3'); },
  nextTrack() { log('nextTrack'); ui.showTrackSelect(mode); },
  changeCraft() { log('changeCraft'); ui.showBoatSelect({ mode, trackId: trackId === 'ironvale' ? 'ironvale' : 'solaris', boat, livery: 0 }); },
  continueChampionship() { log('continueChampionship'); ui.showTrackSelect('championship'); },
  abandonChampionship() { log('abandonChampionship'); ui.showTitle(); },
  enterPhotoMode() { log('enterPhotoMode'); ui.showPhotoMode(); },
  exitPhotoMode() { log('exitPhotoMode'); showScreen('pause'); },
  setPhoto(p) { log('setPhoto', p); Object.assign(photo, p); },
  orbitPhoto(a, b, c) { log('orbitPhoto', a.toFixed(3), b.toFixed(3), c.toFixed(3)); },
  capturePhoto() { log('capturePhoto'); },
  uiSound(kind) { log('uiSound', kind); },
  dropIn() { log('dropIn'); showScreen('trip-countdown3'); },
  toggleMusicMute() { log('toggleMusicMute'); (tripStatus as { muted: boolean }).muted = !tripStatus.muted; },
};

// The phone layer (detects touch by itself; `?touch=1` / `?touch=0` force it). It also draws the driving controls
// while a HUD is on screen, so the harness can show how they sit over the HUD.
const touchSystem = createTouchSystem({ win: window, doc: document, host: document.getElementById('ui')!, settings, bus });
ui = createUI({ root: document.getElementById('ui')!, bus, actions, settings, trip: tripSource, touch: touchSystem.ui });
w0.__touch = touchSystem;
const w = window as unknown as Record<string, unknown>;
w.__ui = ui;
w.__actions = actionLog;
w.__show = showScreen;
w.__nav = nav;
w.__bus = bus;
w.__settings = settings;
w.__scenarios = HUD_SCENARIOS;

// ── real input manager (optional) ───────────────────────────────────────────────
let input: IInputManager | null = null;
if (params.get('input') !== '0') {
  const path = '../src/core/InputManager.ts'; // variable specifier: harness still loads while the module is being written
  import(/* @vite-ignore */ path).then((m: { createInputManager: (b: EventBus, t: Window) => IInputManager }) => {
    input = m.createInputManager(bus, window);
    input.setContext('menu');
    (input as { setTouchSource?: (s: unknown) => void }).setTouchSource?.(touchSystem.source);
  }).catch(() => { /* InputManager not built yet */ });
}

let last = performance.now();
let ctxName = '';
const loop = (now: number): void => {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  const want = ui.screen === 'hud' ? 'drive' : ui.screen === 'photo' ? 'photo' : 'menu';
  touchSystem.setRacing(ui.screen === 'hud');
  if (input && ctxName !== want) { ctxName = want; input.setContext(want); }
  if (input) {
    const le = (input as { setLookEnabled?: (on: boolean) => void }).setLookEnabled;
    if (le) le.call(input, !(ui as { photoPanelOpen?: boolean }).photoPanelOpen);
    input.poll(dt, false);
    const a = input.actions;
    for (let i = 0; i < a.nav.length; i++) ui.navigate(a.nav[i]!);
    if (a.pause && ui.screen === 'hud') ui.showPause();
    input.endFrame();
  }
  if (ui.screen === 'hud' || ui.screen === 'pause') {
    if (!still && ui.screen === 'hud') {
      hudClock += dt;
      hudT = hudClock;
      applyHudScenario(model, hudName, hudT, course.spline);
      if (hudName === 'racing' && Math.floor(hudClock / 3) !== Math.floor((hudClock - dt) / 3)) {
        const c = CALLOUTS[Math.floor(hudClock / 3) % CALLOUTS.length]!;
        bus.emit('callout', 0, c[1], null, 0, -1, c[0]);
      }
    }
    ui.updateHUD(model, dt);
  }
  if (params.get('telemetry') === '1') ui.setTelemetry(fakeStats());
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);

showScreen(first);
w.__ready = true;
