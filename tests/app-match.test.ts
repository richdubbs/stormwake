/** The app side of online play: its pure rules, the tick pump and where MatchController sends the player. */
import { describe, expect, it, vi } from 'vitest';
import type { App } from '../src/app/App';
import { installDebug } from '../src/app/debug';
import { MatchController, type MatchHost } from '../src/app/MatchController';
import { CATCHUP_STEPS, FRAME_STEPS, NetRace } from '../src/app/NetRace';
import { connectParams, lobbyView, netResultsView, readHostFragment, waitingLine } from '../src/app/netViews';
import type { AppState } from '../src/app/App';
import type { SocketLike } from '../src/net/client/NetClient';
import type { MatchEnv } from '../src/net/client/types';
import type { LobbyInfo, PlayerInfo, RaceSetup } from '../src/net/protocol/messages';
import { parseServerMessage } from '../src/net/protocol/messages';
import type { PeerRace } from '../src/net/sync/PeerRace';

const KEY = '0123456789abcdef0123456789abcdef';

const player = (pid: number, over: Partial<PlayerInfo> = {}): PlayerInfo => ({
  pid, name: `P${pid}`, boat: 'valkyrie', livery: 0, gold: false, ready: false, host: pid === 1, connected: true,
  away: false, rttMs: 0, slot: -1, ...over,
});
const room = (players: PlayerInfo[], over: Partial<LobbyInfo> = {}): LobbyInfo =>
  ({ rev: 1, phase: 'lobby', track: 'solaris', laps: 3, players, ...over });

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
        : name === 'showLoading' ? `:${String(args[1])}` : '';
      calls.push(`ui.${String(name)}${detail}`);
    } });
    const host: MatchHost = {
      ui: () => ui as unknown as ReturnType<MatchHost['ui']>,
      state: () => state,
      menu: (next) => { state = next; calls.push(`menu:${next}`); },
      backdrop: () => {},
      courseSelect: () => { state = 'trackSelect'; calls.push('courseSelect'); },
      lobbyCraft: () => { state = 'boatSelect'; calls.push('lobbyCraft'); },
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
