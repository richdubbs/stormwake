/**
 * Lobby mode of the server: its options, and over real sockets its matching, the web origins it takes, and what it
 * believes about who is connecting. EVERY server here listens on 127.0.0.1 only, on a free port. Other machines are
 * played by clients bound to other 127.0.x.y addresses, which the injected address resolver presents to the server as
 * outside addresses; players behind a reverse proxy are played by this PC sending X-Forwarded-For.
 */
import { randomFillSync } from 'node:crypto';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CLOSE, DEFAULT_PORT, PROTOCOL, SUBPROTOCOL } from '../../src/net/protocol/constants';
import { parseServerMessage, type ClientMessage, type ServerMessage } from '../../src/net/protocol/messages';
import { Matchmaker } from '../../src/net/room/Matchmaker';
import { Room, type RoomPeer } from '../../src/net/room/Room';
import { GATE_LIMITS, forwardedClient, lobbyGateLimits } from '../../src/net/room/limits';
import { onlineCourses } from '../../src/net/room/matchRules';
import { BUILD, CODE, FakeAuthority, HOST_KEY, fakeFacts } from '../../tests/net.room.harness';
import {
  USAGE, forwardedHint, lobbyStartupLines, parseArgs, runCommand, type HostArgs, type HostEnvironment,
} from '../cli';
import { ALL_INTERFACES, startWsHost, type HostedRoom, type WsHost, type WsHostOptions } from '../wsHost';

const LOOPBACK = '127.0.0.1';
const GAME = 'http://localhost:4173';
const SITE = 'https://stormwake.example.net';
const PROXIED = 'lobby.example.net'; // what a reverse proxy passes on as the Host header

const hosts: WsHost[] = [];
const players: Player[] = [];

afterEach(async () => {
  for (const player of players.splice(0)) {
    expect(player.invalid).toEqual([]);
    player.ws.terminate();
  }
  for (const host of hosts.splice(0)) await host.close();
});

const playedAddress = (socket: net.Socket): string | undefined => {
  const real = socket.remoteAddress;
  return real === LOOPBACK ? real : real?.replace(/^127\.0\./, '203.0.');
};

async function until(condition: () => boolean, ms = 3000, what = 'condition'): Promise<void> {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// ───────────────────────── clients ─────────────────────────

interface Player {
  ws: WebSocket;
  messages: ServerMessage[];
  invalid: string[];
  closeCode: number | null;
}

interface Via {
  origin?: string;
  from?: string;
  hostHeader?: string;
  /** X-Forwarded-For; a list is sent as that many header lines. */
  forwardedFor?: string | string[];
}

/** Resolves once the socket is open or has failed. */
async function connect(port: number, via: Via = {}): Promise<Player> {
  const headers: Record<string, string | string[]> = {};
  if (via.hostHeader !== undefined) headers.Host = via.hostHeader;
  if (via.forwardedFor !== undefined) headers['X-Forwarded-For'] = via.forwardedFor;
  const ws = new WebSocket(`ws://${LOOPBACK}:${port}/`, [SUBPROTOCOL], {
    origin: via.origin ?? GAME, localAddress: via.from ?? LOOPBACK, perMessageDeflate: false,
    headers: headers as Record<string, string>,
  });
  const player: Player = { ws, messages: [], invalid: [], closeCode: null };
  players.push(player);
  ws.on('close', (code) => { player.closeCode = code; });
  ws.on('error', () => {});
  ws.on('message', (data: Buffer, isBinary) => {
    if (isBinary) return;
    const message = parseServerMessage(data.toString());
    if (message) player.messages.push(message);
    else player.invalid.push(data.toString());
  });
  await until(() => ws.readyState === WebSocket.OPEN || player.closeCode !== null, 4000, 'open');
  return player;
}
const isOpen = (p: Player): boolean => p.ws.readyState === WebSocket.OPEN;

const send = (p: Player, message: ClientMessage | Record<string, unknown>): void => p.ws.send(JSON.stringify(message));
const hello = (fields: Record<string, unknown> = {}) => ({
  t: 'hello', proto: PROTOCOL, build: BUILD, code: '', hostKey: '', resume: '', name: 'Player', keepRace: false,
  ...fields,
});

async function received<T extends ServerMessage['t']>(
  p: Player, type: T, ms = 3000, match: (m: Extract<ServerMessage, { t: T }>) => boolean = () => true,
): Promise<Extract<ServerMessage, { t: T }>> {
  const find = () => (p.messages.filter((m) => m.t === type) as Extract<ServerMessage, { t: T }>[]).find(match);
  await until(() => find() !== undefined, ms, `a '${type}' message`).catch((error: Error) => {
    throw new Error(`${error.message}; closed ${p.closeCode}, got ${JSON.stringify(p.messages).slice(0, 400)}`);
  });
  return find()!;
}

/** A quick-race login that is expected to be let in or refused. */
async function quick(port: number, name: string, via: Via = {}): Promise<Player> {
  const player = await connect(port, via);
  send(player, hello({ name }));
  await until(() => player.messages.length > 0 || player.closeCode !== null, 3000, 'an answer');
  return player;
}
const answer = (p: Player): string => {
  const first = p.messages[0];
  return first?.t === 'reject' ? first.why : first?.t ?? `closed ${p.closeCode}`;
};

// ───────────────────────── servers ─────────────────────────

const environment = (extra: Partial<HostEnvironment> = {}) => {
  const out: string[] = [];
  const errors: string[] = [];
  const env: HostEnvironment = {
    print: (line) => out.push(line), printError: (line) => errors.push(line), build: BUILD,
    addresses: () => ({ lan: ['192.0.2.10'], shared: [] }),
    createAuthority: (o) => new FakeAuthority(o),
    ...extra,
  };
  return { out, errors, env };
};

/** The real lobby command, on 127.0.0.1 and a free port whatever else is asked for. */
async function lobbyServer(flags: string[] = [], extra: Partial<HostEnvironment> = {}) {
  const a = environment(extra);
  const argv = ['--lobby', ...flags, '--listen', LOOPBACK, '--port', '0'];
  const server = await runCommand(argv, a.env);
  if (typeof server === 'number') throw new Error(a.errors.join());
  hosts.push(server);
  expect(server.address.address).toBe(LOOPBACK);
  const lobby = server.room;
  if (!(lobby instanceof Matchmaker)) throw new Error('not a lobby');
  return { server, lobby, port: server.address.port, out: a.out };
}

/** A shell in front of a stand-in room that only notes who the shell says is connecting. */
async function shell(options: Partial<WsHostOptions> = {}, authenticate = false) {
  const seen: [string, boolean][] = [];
  const logs: string[] = [];
  const room: HostedRoom = {
    connect: (peer: RoomPeer, address, loopback) => {
      seen.push([address, loopback]);
      if (authenticate) peer.authenticated?.();
      return { text: () => {}, binary: () => {}, gone: () => {} };
    },
    tick: () => {},
    close: () => {},
  };
  const server = await startWsHost({
    resolveAddress: playedAddress,
    log: (line) => logs.push(line),
    ...options,
    port: 0,
    listen: LOOPBACK, // never anything else
    createRoom: () => room,
  });
  hosts.push(server);
  expect(server.address.address).toBe(LOOPBACK);
  /** Connects, and returns what the room was told, or null when the shell turned the connection away. */
  const arrive = async (via: Via = {}): Promise<[string, boolean] | null> => {
    const before = seen.length;
    const player = await connect(server.address.port, via);
    if (!isOpen(player)) return null;
    await until(() => seen.length > before, 2000, 'the room to hear of it');
    return seen.at(-1)!;
  };
  return { server, port: server.address.port, seen, logs, arrive };
}

// ═════════════════════════ tests ═════════════════════════

describe('the lobby command line', () => {
  const run = (argv: string[]): HostArgs => {
    const command = parseArgs(argv);
    if (command.kind !== 'run') throw new Error(JSON.stringify(command));
    return command.args;
  };

  it('listens on this PC only unless told otherwise, on port 24565 (nothing is bound here)', () => {
    expect(run(['--lobby'])).toEqual({
      port: DEFAULT_PORT, listen: LOOPBACK, code: null, hostKey: null, open: false, allowDevBuild: false,
      lobby: { trustProxy: false, origins: [], maxRooms: 4 },
    });
    expect(run(['--port', '5000', '--lobby']).listen).toBe(LOOPBACK);
    expect(run(['--lobby', '--listen', 'all']).listen).toBe(ALL_INTERFACES);
    expect(run(['--lobby', '--listen', 'all']).port).toBe(DEFAULT_PORT);
  });

  it('takes its own options, in any order', () => {
    expect(run([
      '--trust-proxy', '--allow-origin', SITE, '--allow-origin=http://192.0.2.5:4173', '--allow-origin', SITE,
      '--max-rooms', '16', '--lobby',
    ]).lobby).toEqual({ trustProxy: true, origins: [SITE, 'http://192.0.2.5:4173'], maxRooms: 16 });
    expect(run(['--lobby', '--max-rooms=1']).lobby!.maxRooms).toBe(1);
    for (const flag of ['--lobby', '--trust-proxy', '--allow-origin', '--max-rooms']) expect(USAGE).toContain(flag);
  });

  it('leaves the private command as it was', () => {
    expect(run([])).not.toHaveProperty('lobby');
    expect(run([]).listen).toBe(ALL_INTERFACES);
    expect(run(['--code', CODE, '--open'])).not.toHaveProperty('lobby');
  });

  it('refuses lobby options without --lobby, host options with it, and bad values', () => {
    for (const argv of [
      ['--trust-proxy'], ['--allow-origin', SITE], ['--max-rooms', '2'],
      ['--lobby', '--code', CODE], ['--lobby', '--host-key', HOST_KEY], ['--lobby', '--open'], ['--open', '--lobby'],
      ['--lobby=yes'], ['--lobby', '--trust-proxy=1'], ['--lobby', '--allow-origin'],
      ['--lobby', '--max-rooms', '0'], ['--lobby', '--max-rooms', '17'], ['--lobby', '--max-rooms', '1.5'],
      ['--lobby', '--max-rooms', '-1'], ['--lobby', '--max-rooms', 'many'],
      ...[
        `${SITE}/`, `${SITE}/game`, 'https://Stormwake.example.net', 'stormwake.example.net', 'ftp://example.net',
        'null', '*', 'https://*.example.net/', 'https://user@example.net', `${SITE}:443`, `${SITE}?a=1`, 'file:///c:/x',
      ].map((origin) => ['--lobby', '--allow-origin', origin]),
    ]) expect(parseArgs(argv).kind, argv.join(' ')).toBe('error');
  });

  it('will not run a build without an id', async () => {
    const a = environment({ build: 'dev' });
    expect(await runCommand(['--lobby', '--listen', LOOPBACK, '--port', '0'], a.env)).toBe(1);
    expect(a.errors.join()).toContain('without a build id');
  });

  it('starts on loopback and says what it is, with no join code or host key', async () => {
    const { out, port, lobby } = await lobbyServer(['--allow-origin', SITE]);
    const text = out.join('\n');
    expect(out).toContain(`Listening only on ${LOOPBACK}, port ${port}.`);
    expect(text).toContain('STORMWAKE lobby server is running.');
    expect(text).toContain(BUILD);
    expect(text).toContain('up to 4, each for 12 players');
    expect(text).toContain(SITE);
    expect(text).toContain('no forwarded header is read');
    expect(text).not.toMatch(/Join code|Host key|#host=|ALL of this PC|Firewall|no race simulation authority/);
    expect(out.at(-1)).toBe('Press Ctrl+C or close this window to stop.');
    expect(lobby.stats()).toEqual({ connections: 0, pending: 0, players: 0, rooms: 0, racing: 0 });
  });

  it('warns plainly when it listens on every interface (nothing is bound here)', () => {
    const text = lobbyStartupLines({
      build: BUILD, port: DEFAULT_PORT, listen: ALL_INTERFACES, addresses: { lan: ['192.168.1.20'], shared: [] },
      lobby: { trustProxy: false, origins: [], maxRooms: 2 },
    }).join('\n');
    expect(text).toContain('listening on ALL of this PC\'s network connections (IPv4 and IPv6), TCP 24565.');
    expect(text).toContain('Anyone who can reach it can join: a lobby has no join code.');
    expect(text).toContain('192.168.1.20   (home network)');
    expect(text).toContain('--allow-origin https://your.site');
    expect(text).not.toContain('Listening only on');
    expect(lobbyStartupLines({
      build: BUILD, port: 1, listen: LOOPBACK, addresses: { lan: [], shared: [] },
      lobby: { trustProxy: true, origins: [], maxRooms: 4 },
    }).join('\n')).toContain('believed from a reverse proxy on this PC, and from nowhere else');
  });

  it('says once what to fix when a forwarder does not say who is connecting', async () => {
    for (const trustProxy of [false, true]) {
      const { port, out } = await lobbyServer(trustProxy ? ['--trust-proxy'] : []);
      for (let i = 0; i < 2; i++) expect(isOpen(await connect(port, { hostHeader: PROXIED }))).toBe(true);
      const hints = out.filter((line) => line.endsWith(forwardedHint(trustProxy)));
      expect(hints, `${trustProxy}`).toHaveLength(1);
    }
    expect(forwardedHint(false)).toContain('--trust-proxy');
    expect(forwardedHint(true)).toContain('no X-Forwarded-For');
  });

  it('says when the port is taken', async () => {
    const { port } = await lobbyServer();
    const a = environment();
    expect(await runCommand(['--lobby', '--port', String(port)], a.env)).toBe(1);
    expect(a.errors.join()).toContain(`Port ${port} is already in use`);
  });
});

describe('a lobby over real sockets', () => {
  it('puts two players into one room and races them on a real course once both are ready', async () => {
    const { server, port, lobby } = await lobbyServer();
    const a = await quick(port, 'Ann');
    const b = await quick(port, 'Bo');
    const welcome = await received(b, 'welcome');
    expect(welcome).toMatchObject({ host: false, hostInfo: null });
    expect(welcome.lobby.players.map((p) => p.name)).toEqual(['Ann', 'Bo']);
    expect(lobby.stats()).toEqual({ connections: 2, pending: 0, players: 2, rooms: 1, racing: 0 });
    send(a, { t: 'ready', on: true });
    send(b, { t: 'ready', on: true });
    const counting = await received(a, 'lobby', 3000, (m) => (m.lobby.match?.startsIn ?? 0) > 0);
    expect(counting.lobby.match!.startsIn).toBeLessThanOrEqual(8);
    const started = performance.now();
    const { setup } = await received(a, 'load', 12_000);
    expect(performance.now() - started).toBeGreaterThan(6000);
    expect((await received(b, 'load')).setup).toEqual(setup);
    expect(onlineCourses()).toContain(setup.track);
    send(a, { t: 'loaded', raceId: setup.raceId });
    send(b, { t: 'loaded', raceId: setup.raceId });
    await received(a, 'go');
    await server.close();
    await until(() => a.closeCode !== null && b.closeCode !== null, 3000, 'both closed');
    expect([a.closeCode, b.closeCode]).toEqual([CLOSE.shutdown, CLOSE.shutdown]);
    expect(a.messages).toContainEqual({ t: 'notice', code: 'shutdown' });
  }, 25_000);

  it('takes a web origin it was given, exactly, besides this PC’s own pages', async () => {
    const { port } = await lobbyServer(['--allow-origin', SITE]);
    expect(answer(await quick(port, 'FromSite', { origin: SITE }))).toBe('welcome');
    expect(answer(await quick(port, 'FromZip', { origin: GAME }))).toBe('welcome');
    for (const origin of [
      'https://other.example.net', `${SITE}.evil.example`, `${SITE}:8443`, 'http://stormwake.example.net', 'null',
    ]) expect(isOpen(await connect(port, { origin })), origin).toBe(false);
  });

  it('refuses that origin without the flag, and a private server always does', async () => {
    const { port } = await lobbyServer();
    expect(isOpen(await connect(port, { origin: SITE }))).toBe(false);
    const a = environment();
    const server = await runCommand(['--listen', LOOPBACK, '--port', '0'], a.env);
    if (typeof server === 'number') throw new Error(a.errors.join());
    hosts.push(server);
    expect(server.room).toBeInstanceOf(Room);
    expect(isOpen(await connect(server.address.port, { origin: SITE }))).toBe(false);
    expect(isOpen(await connect(server.address.port, { origin: GAME }))).toBe(true);
  });

  it('behind a trusted proxy, limits each player’s own address', async () => {
    const { port, lobby } = await lobbyServer(['--trust-proxy', '--allow-origin', SITE]);
    const via = (address: string): Via => ({ origin: SITE, hostHeader: PROXIED, forwardedFor: address });
    for (let i = 0; i < 6; i++) expect(answer(await quick(port, `A${i}`, via('198.51.100.7')))).toBe('welcome');
    const seventh = await quick(port, 'A6', via('198.51.100.7'));
    expect(answer(seventh)).toBe('blocked');
    await until(() => seventh.closeCode !== null, 2000, 'the close');
    expect(seventh.closeCode).toBe(CLOSE.blocked);
    // Whatever a player puts in front, the proxy's entry is last and is the one that counts.
    expect(answer(await quick(port, 'Liar', via('203.0.113.200, 198.51.100.7')))).toBe('blocked');
    expect(answer(await quick(port, 'B', via('198.51.100.8')))).toBe('welcome');
    expect(lobby.stats()).toMatchObject({ players: 7, rooms: 1 });
  });
});

describe('forwarded headers', () => {
  const SPOOF = '198.51.100.99';

  it('are not read at all without --trust-proxy', async () => {
    const { arrive, logs } = await shell({ forwardedHint: 'try --trust-proxy' });
    expect(await arrive({ forwardedFor: SPOOF })).toEqual(['loopback', true]);
    expect(logs).toEqual([]);
    // Through a forwarder: one shared address, and none of this PC's privileges.
    expect(await arrive({ forwardedFor: SPOOF, hostHeader: PROXIED })).toEqual(['forwarded', false]);
    expect(await arrive({ forwardedFor: SPOOF, hostHeader: PROXIED })).toEqual(['forwarded', false]);
    expect(await arrive({ forwardedFor: SPOOF, from: '127.0.0.9' })).toEqual(['203.0.0.9', false]);
    // The hint about the flag is said once.
    expect(logs).toEqual(['try --trust-proxy']);
  });

  it('are never read from another machine, even with --trust-proxy', async () => {
    const { arrive } = await shell({ trustProxy: true });
    for (const forwardedFor of [SPOOF, '127.0.0.1', 'garbage']) {
      expect(await arrive({ forwardedFor, from: '127.0.0.9' }), forwardedFor).toEqual(['203.0.0.9', false]);
    }
  });

  it('from a trusted proxy on this PC give the last entry, which the proxy wrote', async () => {
    const { arrive, logs } = await shell({ trustProxy: true });
    const through = (forwardedFor: string | string[]) => arrive({ forwardedFor, hostHeader: PROXIED });
    expect(await through('198.51.100.7')).toEqual(['198.51.100.7', false]);
    expect(await through('6.6.6.6, 198.51.100.8')).toEqual(['198.51.100.8', false]);
    expect(await through(['6.6.6.6', '198.51.100.9'])).toEqual(['198.51.100.9', false]);
    expect(await through('::ffff:198.51.100.10')).toEqual(['198.51.100.10', false]);
    expect(await through('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toEqual(['2001:db8:1:2::/64', false]);
    // A Host header naming this PC earns nothing once the header speaks for someone else.
    expect(await arrive({ forwardedFor: '198.51.100.11' })).toEqual(['198.51.100.11', false]);
    // "This PC", said by a header, is not believed to be this PC.
    expect(await through('127.0.0.1')).toEqual(['forwarded', false]);
    expect(await arrive({ forwardedFor: '::1' })).toEqual(['forwarded', false]);
    expect(logs).toEqual([]);
  });

  it('that are missing earn nothing where a proxy is trusted, even from what looks like this PC’s own game', async () => {
    // As behind a proxy that rewrites Host to the server's own address and sends no X-Forwarded-For, with a program
    // that names a local origin. Nothing tells it from this PC's own game, so neither is believed.
    const { arrive, logs } = await shell({ trustProxy: true, forwardedHint: 'send X-Forwarded-For' });
    expect(await arrive()).toEqual(['forwarded', false]);
    expect(await arrive({ origin: 'http://127.0.0.1:4173' })).toEqual(['forwarded', false]);
    expect(await arrive({ hostHeader: PROXIED })).toEqual(['forwarded', false]);
    expect(logs).toEqual(['send X-Forwarded-For']);
  });

  it('that are missing give a web site’s player none of this PC’s privileges, whatever Host says', async () => {
    // As behind a proxy that rewrites Host to the server's own address and sends no X-Forwarded-For.
    for (const trustProxy of [true, false]) {
      const { arrive } = await shell({ trustProxy, allowedOrigins: [SITE] });
      expect(await arrive({ origin: SITE })).toEqual(['forwarded', false]);
      // Without a trusted proxy, this PC's own game is still this PC.
      expect(await arrive({ origin: GAME })).toEqual(trustProxy ? ['forwarded', false] : ['loopback', true]);
    }
  });

  it('missing behind a trusted proxy, give all comers 6 seats between them, and the owner a line to act on', async () => {
    // The built command, a proxy that rewrites Host to the server's own address and adds nothing, and a program that
    // claims to be the zip game. Before, each such connection was "this PC", which nothing limits.
    for (const flags of [['--trust-proxy'], ['--trust-proxy', '--allow-origin', SITE]]) {
      const { port, lobby, out } = await lobbyServer(flags);
      const answers: string[] = [];
      for (let i = 0; i < 12; i++) answers.push(answer(await quick(port, `Rewritten${i}`)));
      expect(answers).toEqual([...new Array<string>(6).fill('welcome'), ...new Array<string>(6).fill('blocked')]);
      expect(lobby.stats()).toMatchObject({ players: 6, rooms: 1 });
      expect(out.filter((line) => line.endsWith(forwardedHint(true)))).toHaveLength(1);
    }
  });

  it('that name no address are turned away, and the server carries on', async () => {
    const { arrive, seen, logs, server } = await shell({ trustProxy: true });
    for (const forwardedFor of [
      '', 'unknown', '198.51.100.7:5000', '198.51.100.7, ', '198.51.100.7, unknown', '[::1]', '999.1.1.1', '1.2.3',
      'a'.repeat(3000), ',,,', '198.51.100.7 198.51.100.8', '<script>',
    ]) expect(await arrive({ forwardedFor, hostHeader: PROXIED }), forwardedFor.slice(0, 40)).toBeNull();
    expect(seen).toEqual([]);
    expect(logs).toEqual([]);
    expect(await arrive({ forwardedFor: '198.51.100.7', hostHeader: PROXIED })).toEqual(['198.51.100.7', false]);
    await until(() => server.stats().sockets === 1, 3000, 'the refused sockets to be released');
  });

  it('put each player under their own socket limit', async () => {
    const { arrive } = await shell({ trustProxy: true, gateLimits: lobbyGateLimits(4, true) }, true);
    const via = (forwardedFor: string): Via => ({ forwardedFor, hostHeader: PROXIED });
    for (let i = 0; i < 8; i++) expect(await arrive(via('198.51.100.20')), `${i}`).not.toBeNull();
    expect(await arrive(via('198.51.100.20'))).toBeNull();
    expect(await arrive(via('198.51.100.21'))).not.toBeNull();
    expect(await arrive()).toEqual(['forwarded', false]); // no header: its own, separate share
  });

  it('put each player under their own limit of connections not yet logged in', async () => {
    const { port } = await shell({ trustProxy: true, gateLimits: lobbyGateLimits(4, true) });
    const via = (forwardedFor: string): Via => ({ forwardedFor, hostHeader: PROXIED });
    const neighbour = await connect(port, via('198.51.100.31'));
    const mine: Player[] = [];
    for (let i = 0; i < 4; i++) mine.push(await connect(port, via('198.51.100.30')));
    // The fourth pushes out that address's own oldest, and nobody else's.
    await until(() => mine[0]!.closeCode !== null, 2000, 'the oldest to be dropped');
    expect(mine.slice(1).every(isOpen)).toBe(true);
    expect(isOpen(neighbour)).toBe(true);
  });

  it('put each player under their own arrival limit, refused requests included', async () => {
    const { arrive } = await shell({ trustProxy: true, arrivalRate: [0.001, 3] });
    const via = (forwardedFor: string): Via => ({ forwardedFor, hostHeader: PROXIED });
    expect(await arrive(via('198.51.100.40'))).not.toBeNull();
    // Two refused for their origin: they count all the same.
    for (let i = 0; i < 2; i++) expect(await arrive({ ...via('198.51.100.40'), origin: 'http://evil.example' })).toBeNull();
    expect(await arrive(via('198.51.100.40'))).toBeNull();
    expect(await arrive(via('6.6.6.6, 198.51.100.40'))).toBeNull();
    expect(await arrive(via('198.51.100.41'))).not.toBeNull();
    // Without the header nobody is named, so there is no address to count an arrival under: the gate alone limits
    // those, to the sockets of one address.
    for (let i = 0; i < 6; i++) expect(await arrive()).toEqual(['forwarded', false]);
  });

  it('are read by the helper as the last entry only', () => {
    expect(forwardedClient(undefined)).toBeNull();
    expect(forwardedClient('198.51.100.1')).toEqual({ key: '198.51.100.1', loopback: false });
    expect(forwardedClient('junk,198.51.100.2')).toEqual({ key: '198.51.100.2', loopback: false });
    expect(forwardedClient('198.51.100.1 ,  2001:db8::5 ')).toEqual({ key: '2001:db8:0:0::/64', loopback: false });
    expect(forwardedClient('127.9.9.9')).toEqual({ key: 'loopback', loopback: true });
    for (const bad of ['', ' ', '198.51.100.1,', 'for=198.51.100.1', '"198.51.100.1"']) {
      expect(forwardedClient(bad), bad).toBeNull();
    }
  });
});

describe('the lobby’s connection limits', () => {
  it('give an outside address 8 sockets and have room for every seat, leaving the private limits alone', () => {
    expect(lobbyGateLimits(4, false)).toEqual({
      socketsPerKey: { loopback: 12, forwarded: 12, remote: 8 },
      pendingPerKey: { loopback: 8, forwarded: 4, remote: 3 },
      pendingOutside: 24, pendingLoopback: 8, socketsOutside: 72,
    });
    expect(lobbyGateLimits(16, true)).toEqual({
      socketsPerKey: { loopback: 40, forwarded: 12, remote: 8 },
      pendingPerKey: { loopback: 32, forwarded: 4, remote: 3 },
      pendingOutside: 24, pendingLoopback: 32, socketsOutside: 216,
    });
    expect(GATE_LIMITS.socketsPerKey.remote).toBe(4);
    expect(GATE_LIMITS.socketsOutside).toBe(48);
  });

  it('are what the lobby command runs with: the ninth socket of one outside address is turned away', async () => {
    const lobby = new Matchmaker({
      build: BUILD, now: () => performance.now(), random: (out) => { randomFillSync(out); },
      tracks: () => fakeFacts, createAuthority: (o) => new FakeAuthority(o),
    });
    const server = await startWsHost({
      port: 0, listen: LOOPBACK, resolveAddress: playedAddress, gateLimits: lobbyGateLimits(4, false),
      createRoom: () => lobby,
    });
    hosts.push(server);
    const port = server.address.port;
    const from = '127.0.0.50';
    for (let i = 0; i < 6; i++) expect(answer(await quick(port, `S${i}`, { from }))).toBe('welcome');
    // Two more sockets may ask; the lobby has no seat for them.
    expect(answer(await quick(port, 'S6', { from }))).toBe('blocked');
    await sleep(100);
    const idle = [await connect(port, { from }), await connect(port, { from })];
    expect(idle.every(isOpen)).toBe(true);
    const ninth = await connect(port, { from });
    await until(() => idle[0]!.closeCode !== null || ninth.closeCode !== null, 2000, 'one of them to be dropped');
    expect(server.stats().sockets).toBeLessThanOrEqual(8);
    expect(answer(await quick(port, 'Other', { from: '127.0.0.51' }))).toBe('welcome');
    expect(lobby.stats()).toMatchObject({ players: 7, rooms: 1 });
  });
});
