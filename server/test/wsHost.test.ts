/**
 * The server shell over real sockets. EVERY server here listens on 127.0.0.1 only (this PC's firewall lets node.exe
 * accept connections from anywhere), on a free port. Other machines are played by clients bound to other 127.0.0.x
 * addresses, which the injected address resolver presents to the server as outside addresses.
 */
import { randomFillSync } from 'node:crypto';
import net from 'node:net';
import v8 from 'node:v8';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CLOSE, DEFAULT_PORT, PROTOCOL, SUBPROTOCOL } from '../../src/net/protocol/constants';
import { parseServerMessage, type ClientMessage, type ServerMessage } from '../../src/net/protocol/messages';
import { REC, readRecord } from '../../src/net/protocol/wire';
import { Room, type RoomPeer } from '../../src/net/room/Room';
import { GATE_LIMITS } from '../../src/net/room/limits';
import { BUILD, CODE, FakeAuthority, HOST_KEY, fakeFacts, statePacket } from '../../tests/net.room.harness';
import { advertisedAddresses, isPrivateIPv4, readHostAddresses } from '../addresses';
import {
  USAGE, gameBuildWarning, hostPageUrl, listenErrorMessage, openCommand, parseArgs, runCommand, startupLines,
} from '../cli';
import {
  ALL_INTERFACES, SERVER_LIMITS, startWsHost, type HostedRoom, type WsHost, type WsHostOptions,
} from '../wsHost';

const LOOPBACK = '127.0.0.1';
const ORIGIN = 'http://localhost:4173';

const hosts: WsHost[] = [];
const raws: net.Socket[] = [];
const peers: Peer[] = [];

afterEach(async () => {
  for (const peer of peers.splice(0)) {
    expect(peer.invalid).toEqual([]);
    peer.ws.terminate();
  }
  for (const socket of raws.splice(0)) socket.destroy();
  for (const host of hosts.splice(0)) await host.close();
});

/** 127.0.0.1 is this PC. A client bound to 127.0.x.y (anything else) plays the outside address 203.0.x.y. */
const playedAddress = (socket: net.Socket): string | undefined => {
  const real = socket.remoteAddress;
  return real === LOOPBACK ? real : real?.replace(/^127\.0\./, '203.0.');
};
const outside = (n: number): string => `127.0.${Math.floor(n / 250)}.${(n % 250) + 2}`;

type Options = Partial<Omit<WsHostOptions<Room>, 'listen' | 'port' | 'createRoom'>>;

async function testHost(options: Options = {}) {
  const authorities: FakeAuthority[] = [];
  const logs: string[] = [];
  const host = await startWsHost<Room>({
    resolveAddress: playedAddress,
    log: (line) => logs.push(line),
    ...options,
    port: 0,
    listen: LOOPBACK, // never anything else
    createRoom: () => new Room({
      build: BUILD, code: CODE, hostKey: HOST_KEY, hostInfo: { code: CODE, addresses: [], port: DEFAULT_PORT },
      now: () => performance.now(),
      random: (out) => { randomFillSync(out); },
      log: (line) => logs.push(line),
      tracks: () => fakeFacts,
      createAuthority: (o) => {
        const authority = new FakeAuthority(o);
        authorities.push(authority);
        return authority;
      },
    }),
  });
  hosts.push(host);
  expect(host.address.address).toBe(LOOPBACK);
  return { host, port: host.address.port, authorities, logs };
}

async function stubHost(room: HostedRoom, options: Options = {}) {
  const host = await startWsHost({ ...options, port: 0, listen: LOOPBACK, createRoom: () => room });
  hosts.push(host);
  expect(host.address.address).toBe(LOOPBACK);
  return { host, port: host.address.port };
}

async function until(condition: () => boolean, ms = 3000, what = 'condition'): Promise<void> {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// ───────────────────────── WebSocket clients ─────────────────────────

interface Peer {
  ws: WebSocket;
  messages: ServerMessage[];
  invalid: string[];
  binaries: Buffer[];
  closed: Promise<number>;
  closeCode: number | null;
}

interface ConnectOptions { from?: string; origin?: string; path?: string; protocols?: string[]; hostHeader?: string }

function open(port: number, options: ConnectOptions = {}): Peer {
  const ws = new WebSocket(`ws://${LOOPBACK}:${port}${options.path ?? '/'}`, options.protocols ?? [SUBPROTOCOL], {
    origin: options.origin ?? ORIGIN,
    localAddress: options.from ?? LOOPBACK,
    perMessageDeflate: false,
    ...(options.hostHeader ? { headers: { Host: options.hostHeader } } : {}),
  });
  const peer: Peer = { ws, messages: [], invalid: [], binaries: [], closeCode: null, closed: Promise.resolve(0) };
  peer.closed = new Promise((resolve) => ws.on('close', (code) => {
    peer.closeCode = code;
    resolve(code);
  }));
  ws.on('error', () => {});
  ws.on('message', (data: Buffer, isBinary) => {
    if (isBinary) {
      peer.binaries.push(Buffer.from(data));
      return;
    }
    const message = parseServerMessage(data.toString());
    if (message) peer.messages.push(message);
    else peer.invalid.push(data.toString());
  });
  return peer;
}

async function connect(port: number, options: ConnectOptions = {}): Promise<Peer> {
  const peer = open(port, options);
  peers.push(peer);
  await until(() => peer.ws.readyState === WebSocket.OPEN || peer.closeCode !== null, 4000, 'open');
  return peer;
}

const send = (peer: Peer, message: ClientMessage | Record<string, unknown>): void => peer.ws.send(JSON.stringify(message));
const helloMessage = (fields: Record<string, unknown> = {}) => ({
  t: 'hello', proto: PROTOCOL, build: BUILD, code: '', hostKey: '', resume: '', name: 'Player', keepRace: false,
  ...fields,
});

async function received<T extends ServerMessage['t']>(
  peer: Peer, type: T, ms = 3000,
): Promise<Extract<ServerMessage, { t: T }>> {
  const find = () => peer.messages.find((m) => m.t === type) as Extract<ServerMessage, { t: T }> | undefined;
  await until(() => find() !== undefined, ms, `a '${type}' message`).catch((error: Error) => {
    throw new Error(`${error.message}; closed ${peer.closeCode}, state ${peer.ws.readyState}, got ${JSON.stringify(peer.messages).slice(0, 300)}`);
  });
  return find()!;
}

async function guest(port: number, from = outside(100), name = 'Friend'): Promise<Peer> {
  const peer = await connect(port, { from });
  send(peer, helloMessage({ code: CODE, name }));
  await received(peer, 'welcome');
  return peer;
}
async function hostPlayer(port: number): Promise<Peer> {
  const peer = await connect(port);
  send(peer, helloMessage({ hostKey: HOST_KEY, name: 'Hosty' }));
  await received(peer, 'welcome');
  return peer;
}

// ───────────────────────── raw sockets ─────────────────────────

interface Raw { socket: net.Socket; data: Buffer[]; isClosed: () => boolean; closed: Promise<void> }

function raw(port: number, from = LOOPBACK): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: LOOPBACK, port, localAddress: from });
    raws.push(socket);
    const data: Buffer[] = [];
    let isClosed = false;
    const closed = new Promise<void>((done) => socket.on('close', () => {
      isClosed = true;
      done();
    }));
    socket.on('data', (chunk) => data.push(chunk as Buffer));
    socket.on('error', (error) => reject(error));
    socket.once('connect', () => resolve({ socket, data, isClosed: () => isClosed, closed }));
  });
}

const upgradeRequest = (headers: Record<string, string | undefined> = {}, requestLine = 'GET / HTTP/1.1'): string => {
  const all: Record<string, string | undefined> = {
    Host: `localhost:${DEFAULT_PORT}`, Upgrade: 'websocket', Connection: 'Upgrade',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Protocol': SUBPROTOCOL, Origin: ORIGIN, ...headers,
  };
  return `${requestLine}\r\n${Object.entries(all).filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`;
};
const text = (r: Raw): string => Buffer.concat(r.data).toString('latin1');

async function rawUpgraded(port: number, from = LOOPBACK): Promise<Raw> {
  const r = await raw(port, from);
  r.socket.write(upgradeRequest());
  await until(() => text(r).includes('\r\n\r\n') || r.isClosed(), 3000, 'the upgrade');
  expect(text(r)).toMatch(/^HTTP\/1\.1 101 /);
  return r;
}

/** One client frame, masked unless told otherwise. */
function frame(
  opcode: number, payload: Buffer | string, { fin = true, masked = true, rsv1 = false } = {},
): Buffer {
  const body = Buffer.from(payload);
  const length = body.length < 126 ? Buffer.from([body.length]) : Buffer.from([126, body.length >> 8, body.length & 255]);
  if (masked) length[0]! |= 0x80;
  const mask = Buffer.from([0x11, 0x22, 0x33, 0x44]);
  const coded = masked ? Buffer.from(body.map((byte, i) => byte ^ mask[i % 4]!)) : body;
  return Buffer.concat([
    Buffer.from([(fin ? 0x80 : 0) | (rsv1 ? 0x40 : 0) | opcode]), length, masked ? mask : Buffer.alloc(0), coded,
  ]);
}

/** The close code in the server's (unmasked) frames after the handshake, or null. */
function serverCloseCode(r: Raw): number | null {
  const all = Buffer.concat(r.data);
  let at = all.indexOf('\r\n\r\n') + 4;
  while (at + 2 <= all.length) {
    const opcode = all[at]! & 0x0f;
    let length = all[at + 1]! & 0x7f;
    let header = 2;
    if (length === 126) {
      length = all.readUInt16BE(at + 2);
      header = 4;
    }
    if (opcode === 8) return length >= 2 ? all.readUInt16BE(at + header) : 1005;
    at += header + length;
  }
  return null;
}

async function closeCodeAfter(port: number, bytes: Buffer): Promise<number | null> {
  const r = await rawUpgraded(port);
  r.socket.write(bytes);
  await until(() => serverCloseCode(r) !== null || r.isClosed(), 4000, 'a close');
  r.socket.destroy();
  return serverCloseCode(r);
}

const paddedHello = (length: number): string => {
  const json = JSON.stringify(helloMessage({ code: CODE }));
  return json + ' '.repeat(length - json.length);
};

// ═════════════════════════ tests ═════════════════════════

describe('the host command', () => {
  const run = (argv: string[]) => {
    const command = parseArgs(argv);
    if (command.kind !== 'run') throw new Error(JSON.stringify(command));
    return command.args;
  };

  it('uses port 24565 on every interface only when run without testing options (nothing is bound here)', () => {
    expect(DEFAULT_PORT).toBe(24565);
    expect(run([])).toMatchObject({ port: 24565, listen: ALL_INTERFACES });
    expect(run(['--open'])).toMatchObject({ port: 24565, listen: ALL_INTERFACES, open: true });
    expect(run(['--code', 'k7qm-2xwd', '--open'])).toMatchObject({ listen: ALL_INTERFACES, code: CODE });
    expect(run(['--port', '5000'])).toMatchObject({ port: 5000, listen: LOOPBACK });
    expect(run(['--port=0'])).toMatchObject({ port: 0, listen: LOOPBACK });
    expect(run(['--listen', '127.0.0.1'])).toMatchObject({ port: 24565, listen: LOOPBACK });
    expect(run(['--listen', '::1', '--port', '9'])).toMatchObject({ listen: '::1' });
    expect(run(['--port', '9', '--listen', 'all'])).toMatchObject({ listen: ALL_INTERFACES });
    expect(run(['--host-key', HOST_KEY.toUpperCase()]).hostKey).toBe(HOST_KEY);
  });

  it('refuses unknown or bad options, including weak codes and keys', () => {
    for (const argv of [
      ['--bogus'], ['stray'], ['--port'], ['--port', '70000'], ['--port', '-1'], ['--listen', 'localhost'],
      ['--listen', ''], ['--code', 'AAAA-AAAA'], ['--code', '1234-5678'], ['--code', 'short'],
      ['--host-key', '0'.repeat(32)], ['--host-key', 'abc'], ['--open=yes'],
    ]) expect(parseArgs(argv).kind, argv.join(' ')).toBe('error');
    expect(parseArgs(['--version']).kind).toBe('version');
    expect(parseArgs(['--help']).kind).toBe('help');
  });

  const environment = (extra = {}) => {
    const out: string[] = [];
    const errors: string[] = [];
    return {
      out, errors,
      env: {
        print: (l: string) => out.push(l), printError: (l: string) => errors.push(l), build: BUILD,
        addresses: () => ({ lan: ['192.0.2.10'], shared: [] }), ...extra,
      },
    };
  };
  const local = ['--listen', LOOPBACK, '--port', '0'];

  it('prints the protocol and build, usage and errors without starting anything', async () => {
    const a = environment();
    expect(await runCommand(['--version'], a.env)).toBe(0);
    expect(a.out).toEqual([`STORMWAKE host: protocol ${PROTOCOL}, build ${BUILD}`]);
    expect(await runCommand(['--help'], a.env)).toBe(0);
    expect(a.out).toContain(USAGE);
    expect(await runCommand(['--bogus'], a.env)).toBe(2);
  });

  it('will not run a build without an id unless told to, as the version check would mean nothing', async () => {
    const a = environment({ build: 'dev' });
    expect(await runCommand(local, a.env)).toBe(1);
    expect(a.errors.join()).toContain('without a build id');
  });

  it('starts on loopback, prints what the friend needs, opens only the host page, and stops', async () => {
    const opened: string[] = [];
    const a = environment({
      open: (url: string) => opened.push(url),
      fetch: (async () => new Response('some-other-build\n')) as typeof fetch,
    });
    const host = await runCommand([...local, '--code', CODE, '--host-key', HOST_KEY, '--open'], a.env);
    if (typeof host === 'number') throw new Error(a.errors.join());
    hosts.push(host);
    expect(host.address.address).toBe(LOOPBACK);
    expect(a.out).toContain('  Join code:  K7QM-2XWD');
    expect(a.out.join('\n')).toContain(`http://localhost:4173/#host=${HOST_KEY}`);
    expect(a.out.join('\n')).toContain('no race simulation authority yet');
    // A server on one address does not claim to be on all of them.
    expect(a.out).toContain(`Listening only on ${LOOPBACK}, port ${host.address.port}.`);
    expect(a.out.join('\n')).not.toMatch(/ALL of this PC|Firewall/);
    expect(opened).toEqual([hostPageUrl(HOST_KEY)]);
    await until(() => a.out.some((l) => l.startsWith('Warning: the game')), 2000, 'the build warning');
    const peer = await hostPlayer(host.address.port);
    expect((await received(peer, 'welcome')).hostInfo).toEqual({ code: CODE, addresses: [], port: host.address.port });
    await host.close();
    expect(await peer.closed).toBe(CLOSE.shutdown);
    expect(peer.messages).toContainEqual({ t: 'notice', code: 'shutdown' });
    await expect(raw(host.address.port)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('draws a fresh code and key each start', async () => {
    const codes = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const a = environment();
      const host = await runCommand(local, a.env);
      if (typeof host === 'number') throw new Error(a.errors.join());
      codes.add(a.out.find((l) => l.includes('Join code'))!);
      codes.add(a.out.find((l) => l.includes('Host key'))!);
      await host.close();
    }
    expect(codes.size).toBe(6);
  });

  it('says clearly when the port is taken, and does not pick another', async () => {
    const { port } = await testHost();
    const a = environment();
    expect(await runCommand(['--listen', LOOPBACK, '--port', String(port)], a.env)).toBe(1);
    expect(a.errors.join()).toContain(`Port ${port} is already in use`);
    expect(listenErrorMessage({ code: 'EACCES', message: '' }, 24565))
      .toContain('netsh int ipv4 show excludedportrange protocol=tcp');
    expect(listenErrorMessage({ message: 'boom' }, 1)).toContain('boom');
  });

  it('lists LAN and 100.64/10 addresses, from the adapters alone, cut to what a client accepts', () => {
    const v4 = (address: string, internal = false) => ({
      address, internal, family: 'IPv4' as const, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: null,
    });
    const found = readHostAddresses({
      lo: [v4('127.0.0.1', true)],
      eth: [v4('192.168.1.20'), v4('169.254.3.3'), { ...v4('2001:db8::1'), family: 'IPv6', scopeid: 0 }],
      vpn: [v4('100.101.102.103'), v4('100.63.0.1'), v4('100.128.0.1')],
    });
    expect(found).toEqual({ lan: ['192.168.1.20', '100.63.0.1', '100.128.0.1'], shared: ['100.101.102.103'] });
    const many = { lan: Array.from({ length: 30 }, (_, i) => `10.0.0.${i}`), shared: ['x'.repeat(65)] };
    expect(advertisedAddresses(ALL_INTERFACES, many)).toHaveLength(12);
    expect(advertisedAddresses(LOOPBACK, found)).toEqual([]);
    expect(advertisedAddresses('192.168.1.20', found)).toEqual(['192.168.1.20']);
    const lines = startupLines({
      code: CODE, hostKey: HOST_KEY, port: 24565, listen: ALL_INTERFACES, addresses: found, chosenCode: true,
    }).join('\n');
    expect(lines).toContain('Your friend enters ADDRESS and the code; port 24565.');
    expect(lines).toContain('100.101.102.103');
  });

  it('calls only private addresses the home network', () => {
    for (const address of ['10.0.0.1', '10.255.255.254', '172.16.0.1', '172.31.255.254', '192.168.0.1']) {
      expect(isPrivateIPv4(address), address).toBe(true);
    }
    for (const address of ['9.255.255.255', '11.0.0.1', '172.15.0.1', '172.32.0.1', '192.167.1.1', '192.169.1.1',
      '100.63.0.1', '100.128.0.1', '203.0.113.5', '25.1.2.3']) {
      expect(isPrivateIPv4(address), address).toBe(false);
    }
    const lines = startupLines({
      code: CODE, hostKey: HOST_KEY, port: 24565, listen: ALL_INTERFACES, chosenCode: false,
      addresses: { lan: ['192.168.1.20', '203.0.113.5'], shared: [] },
    });
    expect(lines).toContain('  192.168.1.20   (home network)');
    expect(lines).toContain('  203.0.113.5   (not a private address: may be public, or a VPN)');
    expect(lines.filter((l) => l.includes('(home network)'))).toHaveLength(1);
  });

  it('says plainly who can reach a server on every interface, how to stop it, and what the firewall rule covers', () => {
    const lines = startupLines({
      code: CODE, hostKey: HOST_KEY, port: 24565, listen: ALL_INTERFACES, chosenCode: false,
      addresses: { lan: [], shared: [] },
    });
    const text = lines.join(' ');
    expect(text).toContain('listening on ALL of this PC\'s network connections (IPv4 and IPv6), TCP 24565.');
    expect(text).toContain('Anyone who can reach it can try to join. They need the join code. Close this window to stop.');
    expect(text).toContain('If Windows Firewall creates an allow rule for Node.js, it normally stays after this session, '
      + 'and it applies to the Node.js program, not only to STORMWAKE.');
    expect(lines.at(-1)).toBe('Press Ctrl+C or close this window to stop.');
    const one = startupLines({
      code: CODE, hostKey: HOST_KEY, port: 24565, listen: LOOPBACK, chosenCode: false,
      addresses: { lan: [], shared: [] },
    });
    expect(one.join(' ')).not.toMatch(/ALL of this PC|Firewall/);
  });

  it('opens only the exact host page address', () => {
    expect(openCommand(hostPageUrl(HOST_KEY)).file).toBe('powershell.exe');
    for (const bad of [
      'http://evil.example/', `${hostPageUrl(HOST_KEY)}'; calc; '`, hostPageUrl('x'.repeat(32)), hostPageUrl(`${HOST_KEY}0`),
    ]) expect(() => openCommand(bad), bad).toThrow();
  });

  it('warns only when the served game is a different build', async () => {
    const get = (body: string, status = 200) => (async () => new Response(body, { status })) as typeof fetch;
    expect(await gameBuildWarning('abc', get('abc\n'))).toBeNull();
    expect(await gameBuildWarning('abc', get('def'))).toContain('not build abc');
    expect(await gameBuildWarning('abc', get('x', 404))).toBeNull();
    expect(await gameBuildWarning('abc', (async () => { throw new Error('refused'); }) as typeof fetch)).toBeNull();
  });

  it('startWsHost has no default listen address', async () => {
    const options = { port: 0, createRoom: () => ({}) as HostedRoom } as unknown as WsHostOptions;
    await expect(startWsHost(options)).rejects.toThrow(/which address/);
    await expect(startWsHost({ ...options, listen: '' })).rejects.toThrow(/which address/);
  });
});

describe('HTTP and the upgrade', () => {
  it('answers every plain request, traversal attempts included, with an empty 426 and closes', async () => {
    const { port } = await testHost();
    const requests = [
      'GET / HTTP/1.1', 'GET /index.html HTTP/1.1', 'GET /../../../../Windows/win.ini HTTP/1.1',
      'GET /%2e%2e%2f%2e%2e%2fpackage.json HTTP/1.1', 'GET /..\\..\\package.json HTTP/1.1',
      'GET file:///c:/Windows/win.ini HTTP/1.1', 'HEAD / HTTP/1.1', 'OPTIONS * HTTP/1.1', 'DELETE /x HTTP/1.1',
    ];
    for (const line of requests) {
      const r = await raw(port);
      r.socket.write(`${line}\r\nHost: localhost\r\n\r\n`);
      await r.closed;
      const reply = text(r);
      expect(reply, line).toMatch(/^HTTP\/1\.1 426 /);
      expect(reply, line).toMatch(/connection: close/i);
      expect(reply, line).toMatch(/content-length: 0/i);
      expect(reply.split('\r\n\r\n')[1], line).toBe('');
    }
    for (const extra of ['Content-Length: 5\r\n\r\nhello', 'Expect: 100-continue\r\nContent-Length: 5\r\n\r\n', 'Expect: x\r\n\r\n']) {
      const r = await raw(port);
      r.socket.write(`POST / HTTP/1.1\r\nHost: localhost\r\n${extra}`);
      await until(() => text(r).includes('\r\n\r\n'), 3000, 'a reply');
      expect(text(r)).toMatch(/^HTTP\/1\.1 426 /);
    }
    const tunnel = await raw(port);
    tunnel.socket.write('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com\r\n\r\n');
    await tunnel.closed;
    expect(text(tunnel)).toBe('');
  });

  it('closes oversize headers and nonsense without a handler throwing', async () => {
    const { port, logs } = await testHost();
    for (const bytes of [`GET / HTTP/1.1\r\nX: ${'a'.repeat(6000)}\r\n\r\n`, 'garbage\r\n\r\n', '\x00\x01\x02\x03\r\n\r\n']) {
      const r = await raw(port);
      r.socket.write(bytes);
      await r.closed;
      expect(text(r)).toBe('');
    }
    expect(logs).toEqual([]);
  });

  it('upgrades only path /, the subprotocol, version 13 and a localhost Origin', async () => {
    const { port, host } = await testHost();
    const refused: [Record<string, string | undefined>, string?][] = [
      [{}, 'GET /ws HTTP/1.1'], [{}, 'GET // HTTP/1.1'], [{}, 'GET /?x=1 HTTP/1.1'], [{}, 'POST / HTTP/1.1'],
      [{ Origin: undefined }], [{ Origin: 'https://localhost:4173' }], [{ Origin: 'http://evil.example' }],
      [{ Origin: 'http://localhost.evil.example' }], [{ Origin: 'http://localhost:4173/path' }], [{ Origin: 'null' }],
      [{ Origin: 'http://192.168.1.5:4173' }], [{ 'Sec-WebSocket-Protocol': undefined }],
      [{ 'Sec-WebSocket-Protocol': 'other, chat' }], [{ 'Sec-WebSocket-Version': '8' }], [{ Upgrade: 'h2c' }],
      [{ 'Sec-WebSocket-Key': 'short' }],
    ];
    for (const [headers, line] of refused) {
      const r = await raw(port);
      r.socket.write(upgradeRequest(headers, line));
      await r.closed;
      expect(text(r), JSON.stringify([headers, line])).not.toContain(' 101 ');
    }
    for (const origin of ['http://localhost:4173', 'http://localhost', 'http://127.0.0.1:5173', 'http://[::1]:4173']) {
      const peer = await connect(port, { origin });
      expect(peer.ws.readyState, origin).toBe(WebSocket.OPEN);
      expect(peer.ws.protocol).toBe(SUBPROTOCOL);
      expect(peer.ws.extensions).toBe('');
      peer.ws.close();
    }
    await until(() => host.stats().sockets === 0, 3000, 'sockets to be released');
  });
});

describe('logging in over real sockets', () => {
  it('seats the host and a friend; only the host learns the host information', async () => {
    const { port } = await testHost();
    const host = await hostPlayer(port);
    const friend = await guest(port);
    expect((await received(host, 'welcome')).host).toBe(true);
    expect(await received(friend, 'welcome')).toMatchObject({ host: false, hostInfo: null });
  });

  it('gives no host powers to a loopback connection addressed by another name (a tunnel)', async () => {
    const { port } = await testHost();
    const through = await connect(port, { hostHeader: 'my-tunnel.example:24565' });
    send(through, helloMessage({ hostKey: HOST_KEY }));
    expect((await received(through, 'reject')).why).toBe('code');
    for (let i = 0; i < 4; i++) {
      const guess = await connect(port, { hostHeader: 'my-tunnel.example' });
      send(guess, helloMessage({ code: 'ZZZZZZZZ' }));
      await guess.closed;
    }
    const blocked = await connect(port, { hostHeader: 'my-tunnel.example' });
    send(blocked, helloMessage({ code: CODE }));
    expect((await received(blocked, 'reject')).why).toBe('blocked');
    // The forwarder's failures are its own: this PC's key is untouched.
    expect((await received(await hostPlayer(port), 'welcome')).host).toBe(true);
    expect((await received(await guest(port, LOOPBACK, 'Local'), 'welcome')).host).toBe(false);
  });

  it('closes a connection that says nothing within 5 s, and destroys slow or silent TCP sockets', async () => {
    const { port, host } = await testHost();
    const started = performance.now();
    const quiet = await connect(port, { from: outside(1) });
    const silent = await raw(port, outside(2));
    const slow = await raw(port, outside(3));
    const request = upgradeRequest();
    let sent = 0;
    const drip = setInterval(() => { if (!slow.isClosed()) slow.socket.write(request[sent++]!); }, 400);
    try {
      const [code] = await Promise.all([quiet.closed, silent.closed, slow.closed]);
      expect(code).toBe(CLOSE.hello);
      const took = performance.now() - started;
      expect(took).toBeGreaterThan(4500);
      expect(took).toBeLessThan(8500);
      await until(() => host.stats().sockets === 0, 2000, 'sockets to be released');
    } finally {
      clearInterval(drip);
    }
  }, 20_000);
});

describe('connection limits count from accept', () => {
  it('10 addresses with 4 raw sockets each cannot keep anyone else out', async () => {
    const { port, host } = await testHost();
    const flood: Raw[] = [];
    for (let i = 0; i < 40; i++) flood.push(await raw(port, outside(i % 10)));
    await until(() => host.stats().pending <= GATE_LIMITS.pendingOutside, 3000, 'evictions');
    await until(() => flood.filter((r) => !r.isClosed()).length <= GATE_LIMITS.pendingOutside, 3000, 'destroys');
    expect((await received(await hostPlayer(port), 'welcome')).host).toBe(true);
    await guest(port, outside(60), 'Returning');
  });

  it('a friend\u2019s pending hello survives four addresses reconnecting rapidly', async () => {
    const { port } = await testHost();
    const friend = await connect(port, { from: outside(200) });
    for (let i = 0; i < 120; i++) {
      if (i % 3 === 0) {
        const r = await raw(port, outside(i % 4));
        r.socket.write(upgradeRequest());
      } else {
        await raw(port, outside(i % 4));
      }
    }
    expect(friend.ws.readyState).toBe(WebSocket.OPEN);
    send(friend, helloMessage({ code: CODE }));
    await received(friend, 'welcome');
  }, 15_000);

  it('this PC keeps its reserved places under a flood from hundreds of addresses', async () => {
    const { port, host } = await testHost();
    const mine = await connect(port);
    for (let i = 0; i < 300; i++) await raw(port, outside(i));
    expect(mine.ws.readyState).toBe(WebSocket.OPEN);
    send(mine, helloMessage({ hostKey: HOST_KEY }));
    await received(mine, 'welcome');
    expect(host.stats().sockets).toBeLessThanOrEqual(1 + GATE_LIMITS.pendingOutside);
  }, 30_000);
});

describe('frames and floods', () => {
  it('refuses oversize, unmasked, compressed, badly encoded and garbage input', async () => {
    const { port } = await testHost();
    expect(await closeCodeAfter(port, frame(1, 'a'.repeat(2049)))).toBe(1009);
    expect(await closeCodeAfter(port, frame(1, '{}', { masked: false }))).toBe(1002);
    expect(await closeCodeAfter(port, frame(1, '{}', { rsv1: true }))).toBe(1002);
    expect(await closeCodeAfter(port, frame(1, Buffer.from([0xc0, 0xaf])))).toBe(1007);
    expect(await closeCodeAfter(port, frame(3, 'x'))).toBe(1002);
    expect(await closeCodeAfter(port, frame(1, 'not json'))).toBe(CLOSE.protocol);
    expect(await closeCodeAfter(port, frame(2, Buffer.alloc(10)))).toBe(CLOSE.protocol);
    expect(await closeCodeAfter(port, Buffer.alloc(64, 0xff))).not.toBeNull();
    await guest(port);
  });

  it('allows a few fragments but not many, even empty ones', async () => {
    const { port } = await testHost();
    const hello = JSON.stringify(helloMessage({ code: CODE }));
    const pieces = [hello.slice(0, 10), hello.slice(10, 40), hello.slice(40, 60), hello.slice(60)];
    const r = await rawUpgraded(port);
    r.socket.write(Buffer.concat(pieces.map((p, i) => frame(i === 0 ? 1 : 0, p, { fin: i === pieces.length - 1 }))));
    await until(() => text(r).includes('"t":"welcome"'), 3000, 'a welcome');
    const many = [frame(1, '', { fin: false }), ...Array.from({ length: 30 }, () => frame(0, '', { fin: false }))];
    expect(await closeCodeAfter(port, Buffer.concat(many))).toBe(1008);
  });

  /** Writes one byte per event loop turn, so the server reads many tiny chunks. */
  async function byteByByte(r: Raw, bytes: Buffer): Promise<void> {
    r.socket.setNoDelay(true);
    for (let i = 0; i < bytes.length && !r.isClosed() && serverCloseCode(r) === null; i++) {
      r.socket.write(bytes.subarray(i, i + 1));
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  it('takes a 2 KB message split across about two thousand TCP chunks', async () => {
    const { port } = await testHost();
    const r = await rawUpgraded(port);
    await byteByByte(r, frame(1, paddedHello(2048)));
    await until(() => text(r).includes('"t":"welcome"'), 3000, 'a welcome');
    expect(SERVER_LIMITS.maxBufferedChunks).toBeLessThan(262_144 / 50);
    // The same bytes under a tiny limit are refused, so they really did arrive in pieces.
    const strict = await testHost({ limits: { maxBufferedChunks: 40 } });
    const s = await rawUpgraded(strict.port);
    await byteByByte(s, frame(1, paddedHello(2048)));
    await until(() => serverCloseCode(s) !== null || s.isClosed(), 3000, 'a close');
    expect(text(s)).not.toContain('"t":"welcome"');
  }, 20_000);

  for (const [what, act, expected] of [
    ['messages', (p: Peer) => { for (let i = 0; i < 1000; i++) send(p, { t: 'ping', id: i, c: 0, rtt: 0 }); }, CLOSE.rate],
    ['WebSocket pings', (p: Peer) => { for (let i = 0; i < 200; i++) p.ws.ping('x'); }, CLOSE.rate],
    ['unsolicited pongs', (p: Peer) => { for (let i = 0; i < 200; i++) p.ws.pong(Buffer.alloc(4)); }, CLOSE.rate],
  ] as const) {
    it(`closes a peer flooding ${what}`, async () => {
      const { port } = await testHost();
      const flooder = await guest(port, outside(9));
      act(flooder);
      expect(await flooder.closed).toBe(expected);
      await guest(port, outside(10));
    });
  }

  it('does not send pongs back to a client\u2019s pings', async () => {
    const { port } = await testHost();
    const peer = await guest(port);
    let pongs = 0;
    peer.ws.on('pong', () => pongs++);
    peer.ws.ping('hello');
    await sleep(150);
    expect(pongs).toBe(0);
    expect(peer.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('keeps a peer that answers pings and drops one that does not', async () => {
    const { port } = await testHost({ limits: { pingMs: 50, pongTimeoutMs: 400 } });
    const alive = await guest(port);
    let pinged = 0;
    alive.ws.on('ping', () => pinged++);
    const mute = await rawUpgraded(port);
    const since = performance.now();
    await mute.closed;
    expect(performance.now() - since).toBeLessThan(2000);
    await sleep(900);
    // Pings go out at most once per 100 ms of housekeeping, later with Windows timers: 1.3 s gives 10 to 13. Anything
    // near that shows it was pinged and kept long past the 400 ms a silent peer gets.
    expect(pinged).toBeGreaterThanOrEqual(8);
    expect(alive.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('does not blame its peers when the server itself froze', async () => {
    const { port } = await testHost({ limits: { pingMs: 100, pongTimeoutMs: 700 } });
    const peer = await guest(port);
    await sleep(250);
    // Block this process, server included, for longer than the pong timeout.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
    await sleep(500);
    expect(peer.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('meters raw bytes, so even a room that accepted everything would be protected', async () => {
    let delivered = 0;
    // A stand-in that never closes anyone: only the shell's own meter can stop this flood.
    const room: HostedRoom = {
      connect: () => ({ text: (message) => { delivered += message.length; }, binary: () => {}, gone: () => {} }),
      tick: () => {},
      close: () => {},
    };
    const { port, host } = await stubHost(room);
    const blaster = await rawUpgraded(port);
    const block = Buffer.concat(Array.from({ length: 100 }, () => frame(1, 'y'.repeat(2000))));
    for (let i = 0; i < 5 && !blaster.isClosed(); i++) blaster.socket.write(block); // 1 MB
    await until(() => blaster.isClosed(), 4000, 'the flood to be cut off');
    // The burst, plus at most the one read that crossed it.
    expect(delivered).toBeLessThan(SERVER_LIMITS.rawBytes[1] + 70_000);
    await until(() => host.stats().sockets === 0, 3000, 'the socket to be released');
  });
});

describe('a peer that stops reading', () => {
  const floodingRoom = (send: (peer: RoomPeer) => void) => {
    const state = { gone: 0, live: new Set<RoomPeer>(), sent: 0 };
    const room: HostedRoom = {
      connect: (peer) => {
        state.live.add(peer);
        return {
          text: () => {}, binary: () => {},
          gone: () => {
            state.gone++;
            state.live.delete(peer);
          },
        };
      },
      tick: () => {
        for (const peer of state.live) {
          for (let i = 0; i < 4; i++) send(peer);
          state.sent += 4;
        }
      },
      close: () => {},
    };
    return { room, state };
  };

  it('is cut off once control messages pile up, which bounds the memory it can hold', async () => {
    const big = 'x'.repeat(16_000);
    const { room, state } = floodingRoom((peer) => peer.text(big));
    const { port } = await stubHost(room, { limits: { slowForMs: 500 } });
    const r = await rawUpgraded(port);
    r.socket.pause();
    await until(() => state.gone === 1, 10_000, 'the peer to be dropped');
  }, 15_000);

  it('has droppable race data skipped instead, and keeps its connection', async () => {
    const big = new Uint8Array(16_000);
    const { room, state } = floodingRoom((peer) => peer.binary(big, true));
    const { port, host } = await stubHost(room, { limits: { slowForMs: 300, killAboveBytes: 600_000 } });
    const r = await rawUpgraded(port);
    r.socket.pause();
    await until(() => state.sent > 1000, 10_000, 'plenty to have been offered');
    await sleep(700);
    expect(state.gone).toBe(0);
    expect(host.stats().clients).toBe(1);
  }, 20_000);
});

describe('abuse and stability', () => {
  it('shrugs off abrupt resets at every stage', async () => {
    const { port, host, logs } = await testHost();
    for (let i = 0; i < 90; i++) {
      const r = await raw(port, outside(i % 3));
      if (i % 3 === 1) r.socket.write(upgradeRequest().slice(0, 40));
      if (i % 3 === 2) {
        r.socket.write(upgradeRequest());
        r.socket.write(frame(1, paddedHello(600)).subarray(0, 100));
        if (i % 6 === 5) await sleep(2);
      }
      r.socket.resetAndDestroy();
    }
    await until(() => host.stats().sockets === 0 && host.room.stats().connections === 0, 5000, 'everything released');
    expect(logs.filter((l) => l.includes('error'))).toEqual([]);
    await guest(port);
  });

  it('survives 2000 connect cycles with bounded memory and nothing left over', async () => {
    v8.setFlagsFromString('--expose-gc');
    const collect = vm.runInNewContext('gc') as () => void;
    const { port, host } = await testHost();
    const cycle = async (i: number): Promise<void> => {
      // Bad logins from 300 addresses: more than 512 would start the shared allowance, which has its own tests.
      const from = outside(i % 300);
      if (i % 3 === 2) {
        const peer = open(port, { from });
        peer.ws.on('open', () => send(peer, helloMessage({ code: 'ZZZZZZZZ' })));
        await peer.closed;
        return;
      }
      const r = await raw(port, from).catch(() => null);
      if (!r) return;
      if (i % 3 === 1) r.socket.write(upgradeRequest());
      r.socket.destroy();
      await r.closed;
      raws.splice(raws.indexOf(r.socket), 1);
    };
    const batch = async (start: number, count: number): Promise<void> => {
      for (let i = start; i < start + count; i += 8) {
        await Promise.all(Array.from({ length: 8 }, (_, k) => cycle(i + k)));
      }
    };
    await batch(0, 400); // warm up: code paths, pools and the failure table
    await until(() => host.stats().sockets === 0, 5000, 'release');
    collect();
    const before = process.memoryUsage().heapUsed;
    await batch(400, 2000);
    await until(() => host.stats().sockets === 0 && host.room.stats().connections === 0, 8000, 'release');
    collect();
    await sleep(100);
    collect();
    const grown = (process.memoryUsage().heapUsed - before) / 1e6;
    expect(grown, `heap grew ${grown.toFixed(1)} MB`).toBeLessThan(12);
    await guest(port, outside(800), 'Still works');
  }, 90_000);

  it('a good player keeps being served while others abuse the server', async () => {
    const { port } = await testHost();
    const host = await hostPlayer(port);
    const friend = await guest(port, outside(150));
    let abusing = true;
    const abuse = (async () => {
      for (let i = 0; abusing; i++) {
        const from = outside(i % 20);
        const r = await raw(port, from).catch(() => null);
        if (!r) continue;
        if (i % 2 === 0) {
          r.socket.write(upgradeRequest());
          r.socket.write(i % 4 === 0 ? Buffer.alloc(3000, i % 256) : Buffer.concat(Array.from({ length: 50 }, () => frame(9, 'p'))));
        } else {
          r.socket.write('GET /../../secret HTTP/1.1\r\n\r\n');
        }
        if (i % 3 === 0) r.socket.resetAndDestroy();
      }
    })();
    try {
      for (let i = 0; i < 25; i++) {
        send(friend, { t: 'ping', id: i, c: i, rtt: 20 });
        send(host, { t: 'ping', id: i, c: i, rtt: 1 });
        await sleep(110);
      }
      await until(() => friend.messages.filter((m) => m.t === 'pong').length === 25, 3000, 'every pong');
      expect(host.messages.filter((m) => m.t === 'pong')).toHaveLength(25);
    } finally {
      abusing = false;
      await abuse;
    }
  }, 30_000);
});

describe('a race over real sockets', () => {
  it('goes from the lobby to relayed race data, re-encoded exactly', async () => {
    const { port, authorities } = await testHost();
    const host = await hostPlayer(port);
    const friend = await guest(port);
    send(friend, { t: 'ready', on: true });
    send(host, { t: 'start' });
    const { setup } = await received(friend, 'load');
    send(host, { t: 'loaded', raceId: setup.raceId });
    send(friend, { t: 'loaded', raceId: setup.raceId });
    const go = await received(friend, 'go');
    const pid = (await received(friend, 'welcome')).pid;
    const entry = setup.grid.find((e) => e.pid === pid)!;
    // The server's clock and this process's are the same; the countdown starts at t0.
    await sleep(Math.max(0, go.t0 - performance.now()) + 150);
    const start = fakeFacts.gridStart(entry.gridSlot);
    const packet = Buffer.from(statePacket({ slot: 11, tick: 12, x: start.x, z: start.z, raceId: setup.raceId }));
    // Sent from the middle of a larger buffer, as a pooled Node buffer would be.
    const pooled = Buffer.alloc(200, 0xee);
    packet.copy(pooled, 37);
    friend.ws.send(pooled.subarray(37, 37 + packet.length));
    await until(() => host.binaries.length > 0, 3000, 'the relayed state');
    const got = host.binaries[0]!;
    const record = new Float64Array(REC.LEN);
    expect(readRecord(new DataView(got.buffer, got.byteOffset, got.byteLength), 0, record)).toBe(true);
    expect(record[REC.SLOT]).toBe(entry.slot);
    expect(record[REC.X]).toBeCloseTo(start.x, 3);
    expect(authorities[0]!.states).toEqual([{ slot: entry.slot, tick: 12, x: record[REC.X] }]);
    expect(friend.binaries).toHaveLength(0);
    await until(() => authorities[0]!.steps > 0, 2000, 'the authority to step');
    send(host, { t: 'toLobby' });
    expect((await received(friend, 'notice')).code).toBe('aborted');
  }, 15_000);
});
