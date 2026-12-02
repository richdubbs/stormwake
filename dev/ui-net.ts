/**
 * Harness for the online screens, with fake data and no server. `dev/ui-net.html?screen=<name>`:
 *   track | quick | quick-none | quick-busy | quick-error | quick-https | join | join-busy | join-error |
 *   join-blocked | host | lobby-host | lobby-guest | lobby-quick | lobby-quick-3 | netmenu | results-host |
 *   results-guest | results-quick | overlay
 * Every multiplayer action is logged to window.__actions. The real InputManager (menu context) is attached, so
 * typing into the fields behaves as in the game. window.__show, __ui, __nav, __settings, __ready.
 */
import { HTTPS_BLOCKED } from '../src/app/netViews';
import { EventBus } from '../src/core/EventBus';
import { createInputManager } from '../src/core/InputManager';
import { SettingsStore } from '../src/core/SettingsStore';
import type { UIActions } from '../src/core/contracts';
import { createHudModel } from '../src/core/state';
import { LOBBY_TEXT } from '../src/net/client/endMessages';
import type { LobbyInfo, PlayerInfo } from '../src/net/protocol/messages';
import type {
  LobbyView, MultiplayerFormView, MultiplayerUIActions, NetOverlayModel, NetResultsView,
} from '../src/net/uiTypes';
import { applyHudScenario, fakeCourse, fakeResults } from '../src/ui/fixtures';
import { createUI, type UI } from '../src/ui/UIRoot';
import { createTouchSystem } from '../src/ui/touch';
import { createBackdrop } from './uiBackdrop';

const params = new URLSearchParams(location.search);
const mem = new Map<string, string>();
const settings = new SettingsStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, v); } });
const actionLog: string[] = [];
const log = (name: string, ...args: unknown[]): void => {
  actionLog.push(`${name}(${args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(', ')})`);
};

createBackdrop(document.getElementById('app')!, true);
const bus = new EventBus();
let ui!: UI;

const form = (patch: Partial<MultiplayerFormView> = {}): MultiplayerFormView => ({
  mode: 'join', name: '', address: '', code: '', hostKey: '', lobby: '', status: 'idle', message: '', blocked: '', ...patch,
});

const player = (pid: number, name: string, patch: Partial<PlayerInfo> = {}): PlayerInfo => ({
  pid, name, boat: 'barracuda', livery: 0, gold: false, ready: false, host: false, connected: true, away: false,
  rttMs: 0, slot: -1, ...patch,
});
const PLAYERS: PlayerInfo[] = [
  player(1, 'Rick', { host: true, boat: 'valkyrie', ready: true }),
  player(2, 'WWWWWWWWWWWWWWWW', { boat: 'ironclad', livery: 1, ready: true, rttMs: 38 }),
  player(3, 'Sam <b>x</b>'.slice(0, 16), { boat: 'trident', livery: 2, rttMs: 214 }),
  player(4, 'Jo', { boat: 'kraken', away: true, rttMs: 61 }),
  player(5, 'Max Power', { boat: 'phantom', gold: true, connected: false }),
];
let lobby: LobbyInfo = { rev: 1, phase: 'lobby', track: 'solaris', laps: 3, players: PLAYERS, match: null };
/** A lobby server's room filled to the grid: nobody is the host. The longest names must still fit. */
const QUICK_PLAYERS: PlayerInfo[] = [
  ...PLAYERS.map((p) => ({ ...p, host: false })),
  ...['Priya', 'MMMMMMMMMMMMMMMM', 'Lena', 'Kofi', 'Yuki', 'Ines', 'Teo'].map((name, i) => player(6 + i, name, {
    boat: (['sunrunner', 'corsair', 'spectre'] as const)[i % 3]!, ready: i % 3 !== 0, rttMs: 20 + i * 31,
  })),
];
let myPid = 1;
const lobbyView = (patch: Partial<LobbyView> = {}): LobbyView => ({
  lobby, myPid, isHost: !lobby.match && myPid === 1, canStart: false, aiCount: 12 - lobby.players.length,
  hostInfo: !lobby.match && myPid === 1
    ? { code: 'ABCD1234', addresses: ['192.168.1.20', '100.101.102.103'], port: 24565 } : null,
  banner: '', ...patch,
});

const results: NetResultsView = { isHost: true, myReady: false, readyCount: 1, humanCount: 3, canStart: false, status: '' };

const multiplayer: MultiplayerUIActions = {
  openMultiplayer() { log('openMultiplayer'); ui.showMultiplayer(form()); },
  closeMultiplayer() { log('closeMultiplayer'); ui.showTrackSelect('arcade'); },
  connect(f) {
    log('connect', f);
    ui.updateMultiplayer(form({ ...f, status: 'connecting' }));
  },
  cancelConnect() { log('cancelConnect'); ui.updateMultiplayer(form({ status: 'idle' })); },
  chooseCraft() { log('chooseCraft'); },
  setReady(on) {
    log('setReady', on);
    if (ui.screen === 'results') { ui.updateNetResults({ ...results, isHost: false, myReady: on, readyCount: on ? 2 : 1 }); return; }
    lobby = { ...lobby, players: lobby.players.map((p) => (p.pid === myPid ? { ...p, ready: on } : p)) };
    ui.updateLobby(lobbyView());
  },
  setCourse(track, laps) { log('setCourse', track, laps); lobby = { ...lobby, track, laps }; ui.updateLobby(lobbyView()); },
  startRace() { log('startRace'); },
  kickPlayer(pid) {
    log('kickPlayer', pid);
    lobby = { ...lobby, players: lobby.players.filter((p) => p.pid !== pid) };
    ui.updateLobby(lobbyView());
  },
  returnToLobby() { log('returnToLobby'); showScreen('lobby-host'); },
  leaveMatch() { log('leaveMatch'); ui.showTrackSelect('arcade'); },
  closeNetMenu() { log('closeNetMenu'); ui.resumeHUD(); },
};

const actions = new Proxy({} as Record<string, unknown>, {
  get: (_t, name: string) => (...args: unknown[]) => log(name, ...args),
}) as unknown as UIActions;

// The phone layer: detects touch by itself; `?touch=1` / `?touch=0` force it.
const touchSystem = createTouchSystem({ win: window, doc: document, host: document.getElementById('ui')!, settings, bus });
ui = createUI({ root: document.getElementById('ui')!, bus, actions, settings, multiplayer, touch: touchSystem.ui });

const course = fakeCourse();
const model = createHudModel();
const showHud = (): void => {
  applyHudScenario(model, 'racing', 0, course.spline);
  model.rivals.forEach((r, i) => { r.human = i < 2; });
  ui.showHUD(course.layout, course.spline, 'arcade');
  ui.updateHUD(model, 0);
};

const overlay: NetOverlayModel = {
  banner: 'Waiting for players', sub: '2 of 3 loaded',
  tags: Array.from({ length: 11 }, (_, i) => ({
    visible: i < 3, x: [420, 760, 980][i] ?? 0, y: [380, 330, 420][i] ?? 0,
    name: ['Sam', 'Jo', 'Max Power'][i] ?? '', state: (['ok', 'away', 'lost'] as const)[i] ?? 'ok',
  })),
};

function showScreen(name: string): void {
  lobby = { ...lobby, players: PLAYERS, match: null };
  myPid = name === 'lobby-guest' ? 3 : 1;
  const quick = { mode: 'quick' as const, name: 'Rick', lobby: 'wss://lobby.example.com' };
  const room = (players: PlayerInfo[], startsIn: number, waitLeft: number): void => {
    lobby = { ...lobby, players, match: { startsIn, waitLeft } };
    myPid = 3;
    ui.showLobby(lobbyView());
  };
  switch (name) {
    case 'track': ui.showTrackSelect('arcade'); break;
    case 'quick': ui.showMultiplayer(form(quick)); break;
    case 'quick-none': ui.showMultiplayer(form({ mode: 'quick' })); break;
    case 'quick-busy': ui.showMultiplayer(form({ ...quick, status: 'connecting' })); break;
    case 'quick-error': ui.showMultiplayer(form({ ...quick, status: 'error', message: LOBBY_TEXT.blocked })); break;
    case 'quick-https':
      ui.showMultiplayer(form({ ...quick, lobby: 'ws://192.168.1.20', blocked: HTTPS_BLOCKED, secure: true }));
      break;
    case 'lobby-quick': room(QUICK_PLAYERS, 0, 42); break;
    case 'lobby-quick-3': room(QUICK_PLAYERS.slice(0, 3).map((p) => ({ ...p, ready: true })), 6, 0); break;
    case 'results-quick':
      ui.showNetResults(fakeResults({ position: 3 }),
        { ...results, isHost: false, matched: true, status: 'Back to the room shortly' });
      break;
    case 'join': ui.showMultiplayer(form()); break;
    case 'join-busy': ui.showMultiplayer(form({ name: 'Rick', address: '100.101.102.103', code: 'ABCD-1234', status: 'connecting' })); break;
    case 'join-error': ui.showMultiplayer(form({ name: 'Rick', address: '192.168.1.20', code: 'ABCD1234', status: 'error', message: 'No answer from that address. Check that the host window is open, and the firewall and address.' })); break;
    case 'join-blocked': ui.showMultiplayer(form({ blocked: HTTPS_BLOCKED, secure: true })); break;
    case 'host': ui.showMultiplayer(form({ mode: 'host', name: 'Rick', hostKey: '9f3c2a71b0d84e5fa6c1' })); break;
    case 'lobby-host': ui.showLobby(lobbyView()); break;
    case 'lobby-guest': ui.showLobby(lobbyView({ banner: 'Reconnecting: your seat is held for 42 s.' })); break;
    case 'netmenu': showHud(); ui.showNetMenu(); break;
    case 'results-host': ui.showNetResults(fakeResults({ position: 2 }), results); break;
    case 'results-guest': ui.showNetResults(fakeResults({ position: 4, medal: null }), { ...results, isHost: false, status: 'Waiting for the host' }); break;
    case 'overlay': showHud(); ui.updateNetOverlay(overlay); break;
    default: ui.showMultiplayer(form());
  }
}

const input = createInputManager(bus, window);
input.setContext('menu');
input.setTouchSource(touchSystem.source);
let last = performance.now();
const loop = (now: number): void => {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  touchSystem.setRacing(ui.screen === 'hud');
  input.setContext(ui.screen === 'hud' ? 'drive' : 'menu');
  input.poll(dt, false);
  for (let i = 0; i < input.actions.nav.length; i++) ui.navigate(input.actions.nav[i]!);
  if (input.actions.pause && ui.screen === 'hud') ui.showNetMenu();
  input.endFrame();
  if (ui.screen === 'hud' || ui.screen === 'netMenu') ui.updateHUD(model, dt);
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);

const w = window as unknown as Record<string, unknown>;
w.__ui = ui;
w.__actions = actionLog;
w.__show = showScreen;
w.__nav = (n: Parameters<UI['navigate']>[0]) => ui.navigate(n);
w.__settings = settings;
showScreen(params.get('screen') ?? 'join');
w.__ready = true;
