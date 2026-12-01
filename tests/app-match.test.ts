/** The app side of online play: its pure rules, the tick pump and where MatchController sends the player. */
import { describe, expect, it, vi } from 'vitest';
import { createRng } from '../src/core/math';
import type { App } from '../src/app/App';
import { installDebug } from '../src/app/debug';
import { MatchController, type MatchHost } from '../src/app/MatchController';
import { CATCHUP_STEPS, FRAME_STEPS, NetRace, createOverlayModel } from '../src/app/NetRace';
import {
  HTTPS_BLOCKED, connectParams, lobbyView, netResultsView, quickEntry, readHostFragment, waitingLine,
} from '../src/app/netViews';
import type { AppState } from '../src/app/App';
import type { MultiplayerPrefs } from '../src/core/SettingsStore';
import { LOBBY_TEXT, TEXT } from '../src/net/client/endMessages';
import type { SocketLike } from '../src/net/client/NetClient';
import type { MatchEnv } from '../src/net/client/types';
import type { LobbyInfo, PlayerInfo, RaceSetup } from '../src/net/protocol/messages';
import { parseServerMessage } from '../src/net/protocol/messages';
import { Matchmaker } from '../src/net/room/Matchmaker';
import type { RoomLink, RoomPeer } from '../src/net/room/Room';
import type { PeerRace } from '../src/net/sync/PeerRace';
import type { LobbyView, MultiplayerFormView } from '../src/net/uiTypes';
import { HTTPS_NEEDS_WSS } from '../src/ui/art/netLogic';
import { FakeAuthority, fakeFacts } from './net.room.harness';

const KEY = '0123456789abcdef0123456789abcdef';

const player = (pid: number, over: Partial<PlayerInfo> = {}): PlayerInfo => ({
  pid, name: `P${pid}`, boat: 'valkyrie', livery: 0, gold: false, ready: false, host: pid === 1, connected: true,
  away: false, rttMs: 0, slot: -1, ...over,
});
const room = (players: PlayerInfo[], over: Partial<LobbyInfo> = {}): LobbyInfo =>
  ({ rev: 1, phase: 'lobby', track: 'solaris', laps: 3, players, match: null, ...over });

describe('online rules', () => {
  it('reads the host page fragment, and still removes a damaged key', () => {
    expect(readHostFragment(`#host=${KEY.toUpperCase()}`)).toEqual({ present: true, key: KEY });
    expect(readHostFragment('#host=abc')).toEqual({ present: true, key: '' });
    expect(readHostFragment('#other')).toEqual({ present: false, key: '' });
  });

  it('sends the host key only with the Host tab, which always means this PC', () => {
    const form = { name: 'A', address: '10.0.0.5', code: 'K7QM2XWD', hostKey: KEY };
    expect(connectParams({ ...form, mode: 'host' }))
      .toEqual({ url: 'ws://localhost:24565/', name: 'A', code: '', hostKey: KEY });
    expect(connectParams({ ...form, mode: 'join' }))
      .toEqual({ url: 'ws://10.0.0.5:24565/', name: 'A', code: 'K7QM2XWD', hostKey: '' });
    expect(connectParams({ ...form, mode: 'join', address: 'http://x' })).toBeNull();
  });

  it('lets the host start only when every connected guest is ready', () => {
    const waiting = room([player(1), player(2), player(3, { connected: false })]);
    expect(lobbyView(waiting, 1, true, null, '').canStart).toBe(false);
    const ready = room([player(1), player(2, { ready: true }), player(3, { connected: false })]);
    expect(lobbyView(ready, 1, true, null, '')).toMatchObject({ canStart: true, aiCount: 10 });
    expect(lobbyView(ready, 2, false, null, '').canStart).toBe(false);
  });

  it('ignores ready marks left from before the start until the room is in its results', () => {
    const players = [player(1), player(2, { ready: true })];
    const early = netResultsView(room(players, { phase: 'racing' }), 2, false, '');
    expect(early).toMatchObject({ myReady: false, readyCount: 0, canStart: false });
    const open = netResultsView(room(players, { phase: 'results' }), 1, true, '');
    expect(open).toMatchObject({ readyCount: 2, humanCount: 2, canStart: true, status: '' });
    expect(netResultsView(room(players, { phase: 'results' }), 2, false, '').status).toBe('Waiting for the host');
  });

  it('says who a finisher is waiting for, and for how long at most', () => {
    const me = { name: 'Me', finished: true, time: 60, retired: false };
    const out = { name: 'Bo', finished: false, time: 0, retired: false };
    expect(waitingLine([me, out], 3, 70)).toBe('Still racing: Bo · results within 110 s');
    expect(waitingLine([me, { ...out, retired: true }], 3, 65))
      .toBe('Waiting for the AI boats · results within 10 s');
    expect(waitingLine([me], 0, 65)).toBe('Final results are on their way');
  });
});

describe('the online tick pump', () => {
  const setup = { raceId: 1, grid: [] } as unknown as RaceSetup;
  const build = (due: () => number) => {
    const peer = { mySlot: 0, tick: 0, silent: false, flushed: 0, flush() { this.flushed++; } };
    const caps: number[] = [];
    const net = new NetRace(peer as unknown as PeerRace, setup, {
      plan: (_done, max, out) => { caps.push(max); out.steps = Math.min(max, due()); out.alpha = 0.5; },
    });
    let silentSteps = 0;
    const step = (): void => { peer.tick++; if (peer.silent) silentSteps++; };
    return { net, peer, caps, step, silent: () => silentSteps };
  };

  it('widens the cap while behind and runs silently above the backlog limit', () => {
    let due = 600;
    const t = build(() => due);
    expect(t.net.pump(t.step, false)).toBe(0.5);
    t.net.pump(t.step, false);
    due = 2;
    t.net.pump(t.step, false);
    t.net.pump(t.step, false);
    expect(t.caps).toEqual([FRAME_STEPS, CATCHUP_STEPS, CATCHUP_STEPS, FRAME_STEPS]);
    expect(t.silent()).toBe(FRAME_STEPS + CATCHUP_STEPS);
    expect(t.peer.silent).toBe(false);
    expect(t.peer.flushed).toBe(4);
  });

  it('is always silent and uses the wide cap in a hidden tab', () => {
    const t = build(() => 3);
    t.net.pump(t.step, true);
    expect(t.caps).toEqual([CATCHUP_STEPS]);
    expect(t.silent()).toBe(3);
  });

  it('shows results 3 s after my finish, or 1 s after they arrive if I did not finish', () => {
    const t = build(() => 0);
    expect(t.net.resultsDue(10, 10)).toBe(false); // no rows yet
    t.net.rows = [];
    expect(t.net.resultsDue(0.1, 2.9)).toBe(false);
    expect(t.net.resultsDue(0.1, 3.0)).toBe(true);
    const dnf = build(() => 0);
    dnf.net.rows = [];
    expect(dnf.net.resultsDue(0.5, -1)).toBe(false);
    expect(dnf.net.resultsDue(0.6, -1)).toBe(true);
  });
});

describe('single player', () => {
  it('is left alone by online play nobody has opened: no host call, socket, timer or stored value', () => {
    const touched: string[] = [];
    const spy = <T extends object>(name: string): T => new Proxy({}, {
      get: (_t, key) => () => { touched.push(`${name}.${String(key)}`); return null; },
    }) as T;
    const match = new MatchController(spy<MatchHost>('host'), spy<MatchEnv>('env'), 'http:');
    expect(match.craftConfirmed('kraken', 2, false)).toBe(false); // the app goes on to load the solo race
    match.setAway(true);
    match.setAway(false);
    match.pageGone();
    expect(match.inMatch).toBe(false);
    expect(touched).toEqual([]);
  });

  it('is not changed by installing the debug hooks: they only act when one is called', () => {
    const writes: string[] = [];
    const frozen = (name: string, target: object): object => new Proxy(target, {
      set: (_t, key) => { writes.push(`${name}.${String(key)}`); return true; },
      get: (t, key) => {
        const value = (t as Record<string | symbol, unknown>)[key];
        return typeof value === 'function' ? () => { writes.push(`${name}.${String(key)}()`); } : value;
      },
    });
    const app = frozen('app', {
      match: frozen('match', {}), useAutopilot: false, loadRace: () => {}, setAutopilot: () => {},
      settings: frozen('settings', { update: () => {} }),
    });
    const page: { __sw?: { state: () => unknown } } = {};
    vi.stubGlobal('window', page);
    try {
      installDebug(app as unknown as App);
      expect(page.__sw).toBeDefined();
      expect(writes).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('MatchController', () => {
  function build() {
    const sockets: (SocketLike & { sent: string[] })[] = [];
    const env: MatchEnv = {
      build: 'test',
      socket: () => {
        const socket = {
          binaryType: '', readyState: 1, sent: [] as string[], send(d: string | ArrayBufferView) { this.sent.push(String(d)); },
          close() {}, onopen: null, onmessage: null, onclose: null, onerror: null,
        } as SocketLike & { sent: string[] };
        sockets.push(socket);
        return socket;
      },
      now: () => 0,
      setTimeout: () => 1,
      clearTimeout: () => {},
      store: { get: () => null, set: () => {}, remove: () => {} },
    };
    const calls: string[] = [];
    let state: AppState = 'trackSelect';
    const ui = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => {
      const detail = name === 'updateMultiplayer' ? `:${(args[0] as { status: string }).status}`
        : name === 'showLoading' ? `:${String(args[1])}`
          : name === 'updateLobby' ? `:${(args[0] as { banner: string }).banner}` : '';
      calls.push(`ui.${String(name)}${detail}`);
    } });
    const host: MatchHost = {
      ui: () => ui as unknown as ReturnType<MatchHost['ui']>,
      state: () => state,
      menu: (next) => { state = next; calls.push(`menu:${next}`); },
      backdrop: () => {},
      courseSelect: () => { state = 'trackSelect'; calls.push('courseSelect'); },
      lobbyCraft: (_track, _pick, randomCourse) => { state = 'boatSelect'; calls.push(`lobbyCraft:${randomCourse}`); },
      load: () => calls.push('load'),
      go: () => calls.push('go'),
      abandonRace: () => calls.push('abandonRace'),
      netRace: () => null,
      closeNetMenu: () => {},
      pumpHidden: () => {},
    };
    const match = new MatchController(host, env, 'http:');
    const receive = (message: object): void => {
      const text = JSON.stringify(message);
      expect(parseServerMessage(text), text).not.toBeNull();
      sockets.at(-1)!.onmessage!({ data: text });
    };
    const join = (): void => {
      match.openHostPage(KEY);
      match.connect({ mode: 'host', name: 'A', address: 'localhost:24565', code: '', hostKey: KEY });
      sockets.at(-1)!.onopen!();
      receive({
        t: 'welcome', pid: 1, token: KEY, host: true, lobby: room([player(1, { name: 'A' })]),
        hostInfo: { code: 'K7QM2XWD', addresses: [], port: 24565 }, raceId: 0, slot: -1,
      });
    };
    const loading = (): void => { state = 'loading'; };
    return { match, calls, sockets, receive, join, loading, state: () => state };
  }

  it('goes from the host page to the lobby, and the dry dock picks for the lobby only while in a match', () => {
    const t = build();
    expect(t.match.craftConfirmed('ironclad', 1, false)).toBe(false); // single player: not handled
    t.join();
    expect(t.state()).toBe('lobby');
    expect(t.calls).toContain('ui.showLobby');
    // the craft confirmed before joining is offered to the new match
    expect(t.sockets[0]!.sent.some((s) => s.includes('"t":"pick"') && s.includes('ironclad'))).toBe(true);
    t.match.chooseCraft();
    expect(t.state()).toBe('boatSelect');
    expect(t.match.craftConfirmed('kraken', 0, false)).toBe(true);
    expect(t.state()).toBe('lobby');
    expect(t.sockets[0]!.sent.at(-1)).toContain('kraken');
  });

  it('names the course in a private room’s dry dock, and still promises its player the seat', () => {
    const t = build();
    t.join();
    t.match.chooseCraft();
    expect(t.calls).toContain('lobbyCraft:false');
    t.match.craftConfirmed('kraken', 0, false);
    t.match.link('reconnecting', 41);
    expect(t.calls.at(-1)).toBe('ui.updateLobby:Connection lost. Reconnecting… 41 s left to get your seat back.');
    // A private room holds the seat as long as the client tries, so nothing is sent again when it is back.
    const sent = t.sockets[0]!.sent.length;
    t.match.link('ok', 0);
    t.receive({ t: 'lobby', lobby: room([player(1, { name: 'A' })]) });
    expect(t.sockets[0]!.sent.slice(sent).filter((s) => s.includes('"t":"pick"'))).toEqual([]);
  });

  it('returns to course select after a deliberate leave', () => {
    const t = build();
    t.join();
    t.match.leaveMatch();
    expect(t.calls.slice(-2)).toEqual(['abandonRace', 'courseSelect']);
    expect(t.match.inMatch).toBe(false);
  });

  it('returns to the form with the reason when the host ends it', () => {
    const t = build();
    t.join();
    t.receive({ t: 'notice', code: 'kicked' });
    expect(t.state()).toBe('multiplayer');
    expect(t.calls.slice(-2)).toEqual(['menu:multiplayer', 'ui.showMultiplayer']);
  });

  it('says on the loading screen that the link is down, and then that it is back', () => {
    const t = build();
    t.join();
    t.match.link('reconnecting', 59); // in the lobby: the lobby's own banner says it
    expect(t.calls.some((c) => c.startsWith('ui.showLoading'))).toBe(false);
    t.match.link('ok', 0);
    t.loading();
    t.match.link('reconnecting', 57);
    expect(t.calls.at(-1)).toBe('ui.showLoading:Reconnecting… 57 s left');
    t.match.link('ok', 0); // back while the course is still being built
    expect(t.calls.at(-1)).toBe('ui.showLoading:Loading the race');
    t.match.attach({ peer: { raceId: 1 } } as unknown as NetRace);
    t.match.link('reconnecting', 12);
    t.match.link('ok', 0);
    expect(t.calls.at(-1)).toBe('ui.showLoading:Waiting for the other players');
  });

  it('blocks an https page before opening any socket', () => {
    const t = build();
    const blocked = new MatchController(
      { state: () => 'trackSelect', menu: () => {}, ui: () => ({ showMultiplayer: () => {} }) } as unknown as MatchHost,
      { store: { get: () => null }, socket: () => { throw new Error('no'); } } as unknown as MatchEnv, 'https:',
    );
    blocked.openMultiplayer();
    blocked.connect({ mode: 'join', name: 'A', address: '10.0.0.1', code: 'K7QM2XWD', hostKey: '' });
    expect(blocked.inMatch).toBe(false);
    expect(t.sockets).toHaveLength(0);
  });
});

// ───────────────────────────── quick race ─────────────────────────────

const LOBBY = 'wss://lobby.example';
const saved = (over: Partial<MultiplayerPrefs> = {}): MultiplayerPrefs =>
  ({ name: '', address: '', lobby: '', mode: '', ...over });
const matchedRoom = (
  players: PlayerInfo[], match = { startsIn: 0, waitLeft: 0 }, over: Partial<LobbyInfo> = {},
): LobbyInfo => room(players, { match, ...over });
const quickForm = (lobby: string, name = 'Bo') =>
  ({ mode: 'quick' as const, name, address: '', code: '', hostKey: '', lobby });

describe('how the multiplayer screen opens', () => {
  it('is the v0.2.0 screen while there is no lobby server and nobody chose quick race', () => {
    expect(quickEntry(saved({ name: 'Bo' }), '', false)).toEqual({ mode: 'join', auto: null });
  });

  it('goes straight in when a name and a lobby address are known', () => {
    expect(quickEntry(saved({ name: ' Bo ' }), LOBBY, false)).toEqual({ mode: 'quick', auto: quickForm(LOBBY) });
    expect(quickEntry(saved({ name: 'Bo', mode: 'quick', lobby: '192.168.1.5' }), '', false).auto)
      .toEqual(quickForm('192.168.1.5'));
    expect(quickEntry(saved({ name: 'Bo', lobby: 'wss://mine.example' }), LOBBY, false).auto?.lobby)
      .toBe('wss://mine.example'); // the typed one wins over the built-in one
  });

  it.each([
    ['no name yet', saved(), LOBBY, false],
    ['a name nobody accepts', saved({ name: '<x>' }), LOBBY, false],
    ['chose quick race with nowhere to go', saved({ name: 'Bo', mode: 'quick' }), '', false],
    ['an address that is not one', saved({ name: 'Bo', lobby: 'http://x' }), LOBBY, false],
    ['ws:// from an https page', saved({ name: 'Bo', lobby: 'ws://192.168.1.5' }), '', true],
  ] as const)('waits on the Quick race tab: %s', (_why, prefs, fallback, secure) => {
    expect(quickEntry(prefs, fallback, secure)).toEqual({ mode: 'quick', auto: null });
  });

  it('stays with Join a friend for someone who last joined or hosted', () => {
    for (const mode of ['join', 'host'] as const) {
      expect(quickEntry(saved({ name: 'Bo', mode }), LOBBY, false)).toEqual({ mode: 'join', auto: null });
    }
  });

  it('sends a lobby server no join code and no host key', () => {
    expect(connectParams({ ...quickForm(LOBBY), code: 'K7QM2XWD', hostKey: KEY }))
      .toEqual({ url: 'wss://lobby.example:443/', name: 'Bo', code: '', hostKey: '', lobby: true });
    expect(connectParams(quickForm(''))).toBeNull();
  });
});

describe('the results of a quick race', () => {
  const two = (mine: boolean) => [player(1, { host: false }), player(2, { host: false, ready: mine })];
  const at = (phase: LobbyInfo['phase'], mine: boolean) =>
    netResultsView(matchedRoom(two(mine), undefined, { phase }), 2, false, '');

  it('waits for no host', () => {
    expect(at('results', false)).toMatchObject({ matched: true, canStart: false, status: 'Back to the room shortly' });
    expect(at('results', true)).toMatchObject({ myReady: true, readyCount: 1, status: 'Waiting for the others' });
    expect(at('racing', true)).toMatchObject({ myReady: false, readyCount: 0, status: '' });
    expect(netResultsView(room([player(1)], { phase: 'results' }), 1, true, '').matched).toBe(false);
  });
});

describe('MatchController and quick race', () => {
  function build(prefs = saved({ name: 'Bo' }), fallback = LOBBY, protocol = 'http:') {
    const sockets: (SocketLike & { url: string; sent: string[] })[] = [];
    const env: MatchEnv = {
      build: 'test',
      socket: (url) => {
        const socket = {
          url, binaryType: '', readyState: 1, sent: [] as string[],
          send(d: string | ArrayBufferView) { this.sent.push(String(d)); },
          close() {}, onopen: null, onmessage: null, onclose: null, onerror: null,
        } as SocketLike & { url: string; sent: string[] };
        sockets.push(socket);
        return socket;
      },
      now: () => 0,
      setTimeout: () => 1,
      clearTimeout: () => {},
      store: { get: () => null, set: () => {}, remove: () => {} },
    };
    let state: AppState = 'trackSelect';
    let form = null as MultiplayerFormView | null;
    const notices: string[] = [];
    const docked: boolean[] = [];
    const ui = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => {
      if (name === 'showMultiplayer' || name === 'updateMultiplayer') form = args[0] as MultiplayerFormView;
      if (name === 'showNotice') notices.push(String(args[0]));
    } });
    const host: MatchHost = {
      ui: () => ui as unknown as ReturnType<MatchHost['ui']>,
      state: () => state,
      menu: (next) => { state = next; },
      backdrop: () => {},
      courseSelect: () => { state = 'trackSelect'; },
      lobbyCraft: (_track, _pick, randomCourse) => { state = 'boatSelect'; docked.push(randomCourse); },
      load: () => {},
      go: () => {},
      abandonRace: () => {},
      netRace: () => null,
      closeNetMenu: () => {},
      pumpHidden: () => {},
    };
    const match = new MatchController(host, env, protocol, () => prefs, fallback);
    const receive = (message: object): void => {
      const text = JSON.stringify(message);
      expect(parseServerMessage(text), text).not.toBeNull();
      sockets.at(-1)!.onmessage!({ data: text });
    };
    const me = (ready = false): PlayerInfo => player(7, { name: 'Bo', host: false, ready });
    const enter = (): void => {
      sockets.at(-1)!.onopen!();
      receive({
        t: 'welcome', pid: 7, token: KEY, host: false, lobby: matchedRoom([me()]), hostInfo: null, raceId: 0, slot: -1,
      });
    };
    return { match, sockets, notices, docked, receive, enter, me, state: () => state, form: () => form! };
  }

  it('tells the dry dock that no course is drawn yet, before a race and after one', () => {
    const t = build();
    t.match.openMultiplayer();
    t.enter();
    t.match.chooseCraft();
    t.match.craftConfirmed('kraken', 0, false);
    // Back from a race the room still names the course it was on, which the next one need not be.
    t.receive({ t: 'lobby', lobby: matchedRoom([t.me()], undefined, { track: 'ironvale' }) });
    t.match.chooseCraft();
    expect(t.docked).toEqual([true, true]);
  });

  it('gives a room joined during its race the chosen craft once that room can take it', () => {
    const t = build();
    expect(t.match.craftConfirmed('kraken', 2, false)).toBe(false); // picked on the way, in single player
    t.match.openMultiplayer();
    t.sockets[0]!.onopen!();
    const racing = matchedRoom([t.me()], undefined, { phase: 'racing' });
    t.receive({ t: 'welcome', pid: 7, token: KEY, host: false, lobby: racing, hostInfo: null, raceId: 0, slot: -1 });
    const picks = (): string[] => t.sockets[0]!.sent.filter((s) => s.includes('"t":"pick"'));
    t.receive({ t: 'lobby', lobby: { ...racing, phase: 'results' } });
    expect(picks()).toEqual([]);
    t.receive({ t: 'lobby', lobby: matchedRoom([t.me()]) });
    t.receive({ t: 'lobby', lobby: matchedRoom([t.me()]) }); // once
    expect(picks()).toEqual([JSON.stringify({ t: 'pick', boat: 'kraken', livery: 2, gold: false })]);
  });

  it('is put into a room just by opening the screen', () => {
    const t = build();
    t.match.openMultiplayer();
    expect(t.sockets.map((s) => s.url)).toEqual(['wss://lobby.example/']);
    expect(t.form()).toMatchObject({ mode: 'quick', status: 'connecting', lobby: LOBBY, name: 'Bo' });
    t.enter();
    expect(t.state()).toBe('lobby');
    expect(JSON.parse(t.sockets[0]!.sent[0]!)).toMatchObject({ t: 'hello', code: '', hostKey: '', name: 'Bo' });
  });

  it('opens no socket without a lobby server, or before the player has a name', () => {
    const none = build(saved({ name: 'Bo' }), '');
    none.match.openMultiplayer();
    expect([none.sockets.length, none.form().mode, none.form().status]).toEqual([0, 'join', 'idle']);
    const unnamed = build(saved());
    unnamed.match.openMultiplayer();
    expect([unnamed.sockets.length, unnamed.form().mode]).toEqual([0, 'quick']);
    expect(unnamed.form().lobby).toBe(LOBBY);
  });

  it('leaves a quick room for the screen, idle and not joining again; Back then goes to the courses', () => {
    const t = build();
    t.match.openMultiplayer();
    t.enter();
    t.match.leaveMatch();
    expect(t.state()).toBe('multiplayer');
    expect(t.form()).toMatchObject({ mode: 'quick', status: 'idle', message: '' });
    expect(t.sockets).toHaveLength(1);
    t.match.closeMultiplayer();
    expect(t.state()).toBe('trackSelect');
    t.match.openMultiplayer(); // opening it again is asking again
    expect(t.sockets).toHaveLength(2);
  });

  it('goes to the courses when Back calls off a connection still being made', () => {
    const t = build();
    t.match.openMultiplayer();
    t.match.closeMultiplayer();
    expect([t.state(), t.match.inMatch]).toEqual(['trackSelect', false]);
  });

  it('stays on the screen, idle, after Cancel', () => {
    const t = build();
    t.match.openMultiplayer();
    t.match.cancelConnect();
    expect([t.state(), t.form().status, t.sockets.length]).toEqual(['multiplayer', 'idle', 1]);
  });

  it.each([
    ['being left out', (t: ReturnType<typeof build>) => {
      t.enter();
      t.receive({ t: 'notice', code: 'idle' });
    }, TEXT.idle],
    ['a full lobby', (t: ReturnType<typeof build>) => {
      t.sockets[0]!.onopen!();
      t.receive({ t: 'reject', why: 'full', proto: 0, build: '' });
    }, LOBBY_TEXT.full],
    ['no server there', (t: ReturnType<typeof build>) => {
      t.sockets[0]!.onclose!({ code: 1006 });
    }, LOBBY_TEXT.unreachable],
  ] as const)('shows why after %s and does not try again by itself', (_why, act, message) => {
    const t = build();
    t.match.openMultiplayer();
    act(t);
    expect(t.state()).toBe('multiplayer');
    expect(t.form()).toMatchObject({ mode: 'quick', status: 'error', message, lobby: LOBBY });
    expect(t.sockets).toHaveLength(1);
  });

  it('lets an https page race through wss:// only, and still never join or host', () => {
    const t = build(saved({ name: 'Bo', lobby: 'ws://192.168.1.5' }), '', 'https:');
    t.match.openMultiplayer();
    expect([t.sockets.length, t.form().mode, t.form().secure]).toEqual([0, 'quick', true]);
    expect(t.form().blocked).toBe(HTTPS_BLOCKED);
    t.match.connect(quickForm('ws://192.168.1.5'));
    expect([t.sockets.length, t.form().status, t.form().message]).toEqual([0, 'error', HTTPS_NEEDS_WSS]);
    t.match.connect({ mode: 'join', name: 'Bo', address: '10.0.0.1', code: 'K7QM2XWD', hostKey: '' });
    expect(t.sockets).toHaveLength(0);
    t.match.connect(quickForm(LOBBY));
    expect(t.sockets.map((s) => s.url)).toEqual(['wss://lobby.example/']);
    expect(t.form()).toMatchObject({ status: 'connecting', blocked: HTTPS_BLOCKED, secure: true });
  });

  it('says in the dry dock, once each, that the room is waiting and that the race is about to start', () => {
    const t = build();
    t.match.openMultiplayer();
    t.enter();
    const other = (ready: boolean): PlayerInfo => player(8, { host: false, ready });
    const say = (ready: boolean, startsIn: number, waitLeft: number): void => t.receive({
      t: 'lobby', lobby: matchedRoom([t.me(ready), other(true)], { startsIn, waitLeft }),
    });
    say(false, 0, 55);
    expect(t.notices).toEqual([]); // the room's own screen says it
    t.match.chooseCraft();
    say(false, 0, 50);
    say(false, 0, 49);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('50 s');
    say(true, 8, 0);
    say(true, 7, 0);
    expect(t.notices).toHaveLength(2);
    expect(t.notices[1]).toContain('8 s');
    say(true, 0, 0); // a newcomer called the countdown off
    say(true, 8, 0);
    expect(t.notices).toHaveLength(3);
  });

  it('tells a player who is ready nothing about the others’ deadline', () => {
    const t = build();
    t.match.openMultiplayer();
    t.enter();
    t.match.chooseCraft();
    t.receive({
      t: 'lobby', lobby: matchedRoom([t.me(true), player(8, { host: false })], { startsIn: 0, waitLeft: 40 }),
    });
    expect(t.notices).toEqual([]);
  });
});

// ───────────────────────────── a quick room after the link was down ─────────────────────────────

describe('a quick race player whose link was down', () => {
  /** A MatchController whose sockets lead to a real lobby server, on one clock that also runs the client's timers. */
  function online() {
    let now = 1_000_000;
    const rng = createRng(21);
    const timers = new Map<number, { at: number; fn: () => void }>();
    let nextTimer = 1;
    const later = (ms: number, fn: () => void): number => {
      timers.set(nextTimer, { at: now + ms, fn });
      return nextTimer++;
    };
    const startServer = (): Matchmaker => new Matchmaker({
      build: 'test', now: () => now, tracks: () => fakeFacts, createAuthority: (o) => new FakeAuthority(o),
      random: (out) => { for (let i = 0; i < out.length; i++) out[i] = Math.floor(rng() * 256); },
    });
    let server = startServer();
    let reachable = true;
    let cutNow: () => void = () => {};
    const stored = new Map<string, string>();
    const env: MatchEnv = {
      build: 'test',
      socket: () => {
        let link: RoomLink | null = null;
        const socket = {
          binaryType: '', readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null,
          send(d: string | ArrayBufferView) { if (typeof d === 'string') link?.text(d); },
          close() { this.readyState = 3; link?.gone(); link = null; },
        } as { -readonly [K in keyof SocketLike]: SocketLike[K] };
        const drop = (code: number): void => {
          if (socket.readyState === 3) return;
          socket.readyState = 3;
          link = null;
          socket.onclose?.({ code });
        };
        // What the server says is delivered later, as over a network: never from inside the call that caused it.
        const peer: RoomPeer = {
          text: (data) => { later(0, () => { if (socket.readyState === 1) socket.onmessage?.({ data }); }); },
          binary: () => {},
          close: (code) => { later(0, () => drop(code)); },
        };
        later(10, () => {
          if (socket.readyState === 3) return;
          if (!reachable) return drop(1006);
          link = server.connect(peer, '203.0.113.5', false);
          socket.readyState = 1;
          socket.onopen?.();
        });
        cutNow = () => {
          link?.gone();
          drop(1006);
        };
        return socket;
      },
      now: () => now,
      setTimeout: (fn, ms) => later(ms, fn),
      clearTimeout: (id) => { timers.delete(id); },
      store: {
        get: (k) => stored.get(k) ?? null, set: (k, v) => { stored.set(k, v); }, remove: (k) => { stored.delete(k); },
      },
    };
    let state: AppState = 'trackSelect';
    const banners: string[] = [];
    const notices: string[] = [];
    const ui = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => {
      if (name === 'showLobby' || name === 'updateLobby') banners.push((args[0] as LobbyView).banner);
      if (name === 'showNotice') notices.push(String(args[0]));
    } });
    const host: MatchHost = {
      ui: () => ui as unknown as ReturnType<MatchHost['ui']>,
      state: () => state,
      menu: (next) => { state = next; },
      backdrop: () => {},
      courseSelect: () => { state = 'trackSelect'; },
      lobbyCraft: () => { state = 'boatSelect'; },
      load: () => {},
      go: () => {},
      abandonRace: () => {},
      netRace: () => null,
      closeNetMenu: () => {},
      pumpHidden: () => {},
    };
    const match = new MatchController(host, env, 'http:', () => saved({ name: 'Bo' }), LOBBY);
    const run = (ms: number): void => {
      for (let t = 0; t < ms; t += 50) {
        now += 50;
        server.tick();
        for (const [id, timer] of [...timers]) {
          if (timer.at <= now && timers.delete(id)) timer.fn();
        }
      }
    };
    const mine = (): PlayerInfo => match.session.lobbyInfo!.players.find((p) => p.pid === match.session.pid)!;
    const craft = () => { const { boat, livery, gold } = mine(); return { boat, livery, gold }; };
    /** In a room, with a craft picked in the dry dock and Ready pressed. */
    const settleIn = (): void => {
      match.openMultiplayer();
      run(1500);
      match.chooseCraft();
      match.craftConfirmed('sunrunner', 1, false);
      match.setReady(true);
      run(500);
      expect(craft()).toEqual({ boat: 'sunrunner', livery: 1, gold: false });
      expect(mine().ready).toBe(true);
    };
    return {
      match, banners, notices, run, mine, craft, settleIn,
      banner: () => banners.at(-1)!,
      server: () => server,
      /** The network fails for this long, and the client is then given time to get back. */
      outage(ms: number): void {
        reachable = false;
        cutNow();
        run(ms);
        reachable = true;
        run(7000);
      },
      restart(): void {
        const old = server;
        reachable = false;
        cutNow(); // the process dies: no goodbye
        old.close();
        server = startServer();
        run(2000);
        reachable = true;
        run(7000);
      },
    };
  }

  it('keeps seat, craft and ready mark through a short drop, with nothing sent again', () => {
    const t = online();
    t.settleIn();
    const { pid } = t.mine();
    t.outage(6000);
    expect(t.banners.some((b) => b.startsWith('Connection lost'))).toBe(true);
    expect([t.match.reconnectSeconds, t.match.session.phase, t.match.session.newSeat]).toEqual([-1, 'lobby', false]);
    expect([t.mine().pid, t.craft().boat, t.mine().ready]).toEqual([pid, 'sunrunner', true]);
    expect(t.banners.some((b) => b.includes('new one'))).toBe(false);
    t.match.leaveMatch();
  });

  it('is given the chosen craft again after a drop longer than the lobby holds a seat, and told', () => {
    const t = online();
    t.settleIn();
    const { pid } = t.mine();
    t.outage(22_000);
    expect(t.match.session.phase).toBe('lobby');
    expect(t.mine().pid).not.toBe(pid);
    expect(t.craft()).toEqual({ boat: 'sunrunner', livery: 1, gold: false });
    // Ready is a choice about the room as it was: it is not made again for the player, who is told so.
    expect(t.mine().ready).toBe(false);
    expect(t.banner()).toBe('Your old seat was given up while you were away, so this is a new one. '
      + 'Ready up when you are set.');
    t.match.leaveMatch();
  });

  it('gets it back after a server restart too, though the new server deals the same player id', () => {
    const t = online();
    t.settleIn();
    const { pid } = t.mine();
    const before = t.server();
    t.restart();
    expect(t.server()).not.toBe(before);
    expect(t.mine().pid).toBe(pid); // so the id cannot be what shows that the seat is new
    expect(t.craft()).toEqual({ boat: 'sunrunner', livery: 1, gold: false });
    expect(t.banner()).toContain('this is a new one');
    t.match.leaveMatch();
  });

  it('is not promised the old seat while a lobby server’s client is trying to get back', () => {
    const t = online();
    t.settleIn();
    t.outage(18_000);
    const waiting = t.banners.filter((b) => b.startsWith('Connection lost'));
    expect(waiting.length).toBeGreaterThan(10);
    expect(waiting.every((b) => /^Connection lost\. Reconnecting… \d+ s left to reconnect\.$/.test(b))).toBe(true);
    t.match.leaveMatch();
  });
});

describe('a quick room’s craft and link wording', () => {
  it('words the in-race banner for the sort of room the race is in', () => {
    const race = new NetRace({ mySlot: 0, localOf: (s: number) => s } as unknown as PeerRace,
      { raceId: 1, grid: [] } as unknown as RaceSetup, { plan: () => {} });
    const model = createOverlayModel();
    race.writeBanner(model, 40);
    expect(model.sub).toBe('40 s left to get your seat back');
    race.writeBanner(model, 39, true);
    expect(model.sub).toBe('39 s left to reconnect');
  });
});
