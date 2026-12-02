/**
 * The Node side of the host: an HTTP server whose only purpose is the WebSocket upgrade, and the pipe between each
 * socket and the room. What has to be enforced below the level of a message lives here: which sockets may stay, from
 * the moment of accept; ping and pong frames; raw bytes; ws's own parser limits; and a peer that stops reading.
 *
 * Nothing here reads files or serves pages, and no received bytes are ever logged.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { CLOSE, MAX_CLIENT_FRAME, SUBPROTOCOL } from '../src/net/protocol/constants';
import type { RoomLink, RoomPeer } from '../src/net/room/Room';
import {
  ArrivalLimiter, ConnectionGate, ControlMeter, FORWARDED_KEY, TokenBucket, classifyAddress, forwardedClient,
  isLocalHostHeader, type GateEntry, type GateLimits, type PeerKind, type Rate,
} from '../src/net/room/limits';

/** Listen on every interface (IPv4 and IPv6). Only the real host command passes this. */
export const ALL_INTERFACES: unique symbol = Symbol('all interfaces');
export type ListenAddress = string | typeof ALL_INTERFACES;

export interface ServerLimits {
  maxHeaderSize: number;
  headersTimeoutMs: number;
  requestTimeoutMs: number;
  checkIntervalMs: number;
  /** A backstop only. The gate keeps open sockets well below it, so Node itself never turns the host away. */
  maxConnections: number;
  /** A socket still not upgraded this long after accept is destroyed, even one that never sent a byte. */
  upgradeDeadlineMs: number;
  /** One that upgraded and has not logged in. The room's 5 s hello timeout normally comes first. */
  loginDeadlineMs: number;
  /** How long a closing handshake may take before the socket is destroyed. */
  closeGraceMs: number;
  maxFragments: number;
  /** Must exceed the bytes of one full message, so that it may arrive a byte at a time. */
  maxBufferedChunks: number;
  /** Bytes read from an upgraded socket, framing and control frames included. */
  rawBytes: Rate;
  pingMs: number;
  pongTimeoutMs: number;
  /** Unsent bytes above which droppable race data is skipped. */
  dropAboveBytes: number;
  /** Unsent bytes above which a peer is cut off if it stays there for slowForMs... */
  slowAboveBytes: number;
  slowForMs: number;
  /** ...and at once above this, which bounds the memory one peer can hold. */
  killAboveBytes: number;
}

export const SERVER_LIMITS: Readonly<ServerLimits> = {
  maxHeaderSize: 4096,
  headersTimeoutMs: 5000,
  requestTimeoutMs: 5000,
  checkIntervalMs: 1000,
  maxConnections: 96,
  upgradeDeadlineMs: 6000,
  loginDeadlineMs: 12_000,
  closeGraceMs: 1000,
  maxFragments: 8,
  maxBufferedChunks: 2560,
  rawBytes: [32 * 1024, 128 * 1024],
  pingMs: 2000,
  pongTimeoutMs: 10_000,
  dropAboveBytes: 64 * 1024,
  slowAboveBytes: 512 * 1024,
  slowForMs: 5000,
  killAboveBytes: 2 * 1024 * 1024,
};

const HOUSEKEEPING_MS = 100;
const STALL_MS = 1000;
const SHUTDOWN_WAIT_MS = 1500;
const ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

/** What the shell needs of the room. */
export interface HostedRoom {
  connect(peer: RoomPeer, addressKey: string, loopback: boolean): RoomLink;
  tick(): void;
  close(): void;
}

export interface WsHostOptions<R extends HostedRoom = HostedRoom> {
  /** 0 picks a free port (tests). */
  port: number;
  /** There is no default: nothing becomes reachable from outside by leaving something out. */
  listen: ListenAddress;
  /** Called once, with the address actually listened on, before any connection is handled. */
  createRoom(address: AddressInfo): R;
  /** The peer's address, if not simply the socket's. Tests use it to stand in for other machines. */
  resolveAddress?(socket: Socket): string | undefined;
  limits?: Partial<ServerLimits>;
  gateLimits?: GateLimits;
  /** New connections per outside address. Tests change it to look at the gate alone. */
  arrivalRate?: Rate;
  /** Web origins accepted besides this PC's own pages, each compared exactly with the Origin header. */
  allowedOrigins?: readonly string[];
  /**
   * A reverse proxy on THIS machine puts each player's address at the end of X-Forwarded-For, and is believed. The
   * header is read only on connections from this machine. A connection from this machine WITHOUT it then counts as
   * forwarded, whatever it says it is: it cannot be told apart from a proxy set up wrongly. Without this option, no
   * forwarded header is ever read.
   */
  trustProxy?: boolean;
  /** Logged once, when a connection first turns out to have come through a forwarder. */
  forwardedHint?: string;
  tickMs?: number;
  log?(line: string): void;
}

export interface WsHost<R extends HostedRoom = HostedRoom> {
  readonly address: AddressInfo;
  readonly room: R;
  stats(): { sockets: number; pending: number; clients: number };
  close(): Promise<void>;
}

interface Client {
  readonly ws: WebSocket;
  readonly meter: ControlMeter;
  pingedAt: number;
  slowSince: number;
}

/** Every plain request gets the same empty answer: there are no pages, routes or files. */
function refuseRequest(_request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(426, { Connection: 'close', 'Content-Length': '0' });
  response.end();
}

/** The HTTP status an upgrade is refused with, or 0 when it is acceptable. */
function upgradeRefusal(request: IncomingMessage, allowedOrigins: readonly string[]): number {
  const headers = request.headers;
  if (request.method !== 'GET' || request.url !== '/') return 400;
  if (headers.upgrade?.toLowerCase() !== 'websocket' || headers['sec-websocket-version'] !== '13') return 400;
  const offered = (headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
  if (!offered.includes(SUBPROTOCOL)) return 400;
  // Keeps other web sites' pages out. It is no defence against other programs, which can send any Origin.
  const { origin } = headers;
  return typeof origin === 'string' && (ORIGIN.test(origin) || allowedOrigins.includes(origin)) ? 0 : 403;
}

/** Whether an accepted upgrade says it is a page served by this PC, addressed to this PC. */
const isThisPcsOwnPage = (headers: IncomingMessage['headers']): boolean =>
  isLocalHostHeader(headers.host) && ORIGIN.test(headers.origin ?? '');

function refuseUpgrade(socket: Duplex, status: number): void {
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : 'Bad Request'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

/** ws hands over Node Buffers, which may be views into a larger shared buffer. The room gets exactly the message. */
function exactArrayBuffer(data: Buffer): ArrayBuffer {
  const copy = new ArrayBuffer(data.byteLength);
  new Uint8Array(copy).set(data);
  return copy;
}

export async function startWsHost<R extends HostedRoom>(options: WsHostOptions<R>): Promise<WsHost<R>> {
  const { listen } = options;
  if (listen !== ALL_INTERFACES && (typeof listen !== 'string' || listen.length === 0)) {
    throw new Error('say which address to listen on');
  }
  const limits: ServerLimits = { ...SERVER_LIMITS, ...options.limits };
  const now = (): number => performance.now();
  const log = (line: string): void => options.log?.(line);
  const allowedOrigins = [...(options.allowedOrigins ?? [])];
  let forwarderSeen = false;
  const gate = new ConnectionGate(options.gateLimits);
  const arrivals = new ArrivalLimiter(options.arrivalRate);
  const sockets = new Map<GateEntry, Socket>();
  const entries = new WeakMap<Duplex, GateEntry>();
  const clients = new Set<Client>();
  let room: R | null = null;
  let closing: Promise<void> | null = null;

  const wsOptions: NonNullable<ConstructorParameters<typeof WebSocketServer>[0]> & { closeTimeout: number } = {
    noServer: true,
    clientTracking: false,
    maxPayload: MAX_CLIENT_FRAME,
    perMessageDeflate: false,
    // Browsers send no pings. Ours is silent about theirs, and each one is charged (ControlMeter).
    autoPong: false,
    maxFragments: limits.maxFragments,
    maxBufferedChunks: limits.maxBufferedChunks,
    // For a close the PEER starts, ws would otherwise wait 30 s for it to finish closing TCP, with its player still
    // shown as connected. (ws 8.23.1 reads this option; @types/ws does not list it.)
    closeTimeout: limits.closeGraceMs,
    handleProtocols: () => SUBPROTOCOL,
  };
  const wss = new WebSocketServer(wsOptions);

  const server = createServer({
    maxHeaderSize: limits.maxHeaderSize,
    headersTimeout: limits.headersTimeoutMs,
    requestTimeout: limits.requestTimeoutMs,
    connectionsCheckingInterval: limits.checkIntervalMs,
  }, refuseRequest);
  server.maxConnections = limits.maxConnections;
  server.on('checkContinue', refuseRequest);
  server.on('checkExpectation', refuseRequest);
  server.on('connect', (_request, socket: Duplex) => socket.destroy());
  server.on('clientError', (_error, socket) => socket.destroy());

  const destroy = (entry: GateEntry): void => {
    const socket = sockets.get(entry);
    sockets.delete(entry);
    gate.release(entry);
    socket?.destroy();
  };

  // Limits apply from the moment of accept, before a byte of HTTP is read.
  server.on('connection', (socket: Socket) => {
    socket.on('error', () => socket.destroy());
    try {
      const address = options.resolveAddress ? options.resolveAddress(socket) : socket.remoteAddress;
      const peer = address === undefined ? null : classifyAddress(address);
      // An address that is too fast is turned away before it can push anyone else out. This PC is never limited.
      if (!peer || closing || (!peer.loopback && !arrivals.allow(peer.key, now()))) {
        socket.destroy();
        return;
      }
      const { entry, evicted } = gate.admit(peer.key, peer.loopback ? 'loopback' : 'remote', now());
      evicted.forEach(destroy);
      if (!entry) {
        socket.destroy();
        return;
      }
      sockets.set(entry, socket);
      entries.set(socket, entry);
      socket.once('close', () => destroy(entry));
    } catch {
      socket.destroy();
    }
  });

  /** Counts a socket under another address from here on. False: there is no room for it there, and it is finished. */
  const move = (entry: GateEntry, key: string, kind: PeerKind): boolean => {
    const moved = gate.reclassify(entry, key, kind, now());
    moved.evicted.forEach(destroy);
    if (!moved.ok) sockets.delete(entry);
    return moved.ok;
  };

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    try {
      const entry = entries.get(socket);
      if (!entry || !gate.has(entry) || !room || closing) {
        socket.destroy();
        return;
      }
      // The player behind a trusted proxy, which must be on this machine: from anyone else the header means nothing.
      let proxied: { key: string; kind: PeerKind } | null = null;
      const header = options.trustProxy && entry.kind === 'loopback' ? request.headers['x-forwarded-for'] : undefined;
      if (header !== undefined) {
        const client = forwardedClient(Array.isArray(header) ? header.join(',') : header);
        // "This machine", said by a header, earns none of this machine's privileges.
        if (client) {
          proxied = client.loopback
            ? { key: FORWARDED_KEY, kind: 'forwarded' } : { key: client.key, kind: 'remote' };
        }
        // Their arrivals are limited here, as a direct connection's are at accept, refused requests included.
        if (!proxied || !arrivals.allow(proxied.key, now())) {
          socket.destroy();
          return;
        }
      }
      const status = upgradeRefusal(request, allowedOrigins);
      if (status !== 0) {
        refuseUpgrade(socket, status);
        return;
      }
      if (proxied) {
        if (!move(entry, proxied.key, proxied.kind)) {
          socket.destroy();
          return;
        }
      } else if (entry.kind === 'loopback' && (options.trustProxy || !isThisPcsOwnPage(request.headers))) {
        // No loopback privileges for a socket that came, or may have come, through a forwarder: one addressed to some
        // other name, or from a web site's page. Where a proxy is trusted, nor for any socket it named nobody for: a
        // proxy that rewrites Host and sends no X-Forwarded-For looks like this PC to a program that names a local
        // origin. (Without trustProxy such a proxy cannot be told apart from this PC.)
        if (!move(entry, FORWARDED_KEY, 'forwarded')) {
          socket.destroy();
          return;
        }
        if (!forwarderSeen && options.forwardedHint) log(options.forwardedHint);
        forwarderSeen = true;
      }
      // Registered before ws's own listener, so it counts every byte ws is about to parse.
      const bytes = new TokenBucket(limits.rawBytes, now());
      socket.on('data', (chunk: Buffer) => {
        if (!bytes.take(now(), chunk.length)) socket.destroy();
      });
      const hosted = room;
      wss.handleUpgrade(request, socket, head, (ws) => attach(hosted, ws, entry));
    } catch {
      socket.destroy();
    }
  });

  function attach(hosted: R, ws: WebSocket, entry: GateEntry): void {
    gate.upgraded(entry);
    const client: Client = { ws, meter: new ControlMeter(now()), pingedAt: now(), slowSince: 0 };
    clients.add(client);
    let deaf = false;
    let graceTimer: NodeJS.Timeout | undefined;
    const destroyAfterGrace = (): void => {
      graceTimer ??= setTimeout(() => ws.terminate(), limits.closeGraceMs);
    };
    const close = (code: number): void => {
      deaf = true;
      ws.close(code);
      destroyAfterGrace();
    };
    const send = (data: string | Buffer): void => {
      if (ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > limits.killAboveBytes) ws.terminate();
      else ws.send(data);
    };
    const link = hosted.connect(
      {
        text: send,
        binary: (data, droppable) => {
          if (droppable && ws.bufferedAmount > limits.dropAboveBytes) return;
          send(Buffer.from(data)); // a copy: the room reuses its buffer
        },
        close,
        authenticated: () => gate.authenticated(entry),
      },
      entry.key,
      entry.kind === 'loopback',
    );
    // After a close or a flood, frames already read can still be delivered: they are ignored.
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (deaf) return;
      try {
        if (isBinary) link.binary(exactArrayBuffer(data as Buffer));
        else link.text((data as Buffer).toString('utf8'));
      } catch {
        ws.terminate();
      }
    });
    ws.on('ping', () => {
      if (!deaf && !client.meter.ping(now())) close(CLOSE.rate);
    });
    ws.on('pong', (data: Buffer) => {
      if (!deaf && !client.meter.pong(data.length === 4 ? data.readUInt32BE(0) : null, now())) close(CLOSE.rate);
    });
    // A protocol violation: ws sends its close frame and would otherwise wait 30 s for the peer's.
    ws.on('error', () => {
      deaf = true;
      destroyAfterGrace();
    });
    ws.on('close', () => {
      deaf = true;
      clearTimeout(graceTimer);
      clients.delete(client);
      try {
        link.gone();
      } catch {
        log('the room failed while a connection closed');
      }
    });
  }

  function housekeeping(at: number, sinceLast: number): void {
    // If this process itself froze (a selected Windows console can do that), the peers' answers are still unread:
    // that silence is ours, so everyone starts afresh instead of being cut off together.
    const stalled = sinceLast > STALL_MS;
    for (const client of clients) {
      const { ws, meter } = client;
      if (stalled) {
        meter.lastAnswerAt = at;
        client.slowSince = 0;
      }
      if (at - meter.lastAnswerAt > limits.pongTimeoutMs) {
        ws.terminate();
        continue;
      }
      if (at - client.pingedAt >= limits.pingMs && ws.readyState === ws.OPEN) {
        client.pingedAt = at;
        const payload = Buffer.alloc(4);
        payload.writeUInt32BE(meter.nextPing() >>> 0);
        ws.ping(payload);
      }
      if (ws.bufferedAmount <= limits.slowAboveBytes) client.slowSince = 0;
      else if (client.slowSince === 0) client.slowSince = at;
      else if (at - client.slowSince >= limits.slowForMs) ws.terminate();
    }
    for (const entry of gate.list()) {
      const age = at - entry.since;
      if (
        (entry.stage === 'raw' && age > limits.upgradeDeadlineMs)
        || (entry.stage === 'upgraded' && age > limits.loginDeadlineMs)
      ) destroy(entry);
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    const listening = (): void => {
      server.off('error', reject);
      resolve();
    };
    if (listen === ALL_INTERFACES) server.listen(options.port, listening); // no host argument: dual-stack
    else server.listen({ port: options.port, host: listen }, listening);
  });
  server.on('error', (error) => log(`server error: ${error.message}`));
  const address = server.address() as AddressInfo;
  try {
    room = options.createRoom(address);
  } catch (error) {
    server.close();
    throw error;
  }
  const hosted = room;

  let housekeptAt = now();
  const timer = setInterval(() => {
    try {
      hosted.tick();
      const at = now();
      const sinceLast = at - housekeptAt;
      if (sinceLast >= HOUSEKEEPING_MS) {
        housekeptAt = at;
        housekeeping(at, sinceLast);
      }
    } catch (error) {
      log(`internal error: ${error instanceof Error ? error.message : 'unknown'}`);
    }
  }, options.tickMs ?? 4);

  async function shutDown(): Promise<void> {
    clearInterval(timer);
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      hosted.close(); // sends the shutdown notice and closes every peer
    } catch {
      log('the room failed while closing');
    }
    const deadline = now() + SHUTDOWN_WAIT_MS;
    while (clients.size > 0 && now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    for (const client of clients) client.ws.terminate();
    for (const entry of gate.list()) destroy(entry);
    server.closeAllConnections();
    await stopped;
  }

  return {
    address,
    room: hosted,
    stats: () => ({
      sockets: gate.size, pending: gate.list().filter((e) => e.stage !== 'authenticated').length,
      clients: clients.size,
    }),
    close: () => (closing ??= Promise.resolve().then(shutDown)),
  };
}
