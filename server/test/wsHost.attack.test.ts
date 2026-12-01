/**
 * Socket-level attacks that worked against the first version of the server. EVERY server here listens on 127.0.0.1
 * only, on a free port. Other machines are played by clients bound to other 127.0.x.y addresses, which the injected
 * address resolver presents to the server as outside addresses.
 */
import { randomBytes, randomFillSync } from 'node:crypto';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PORT, PROTOCOL, SUBPROTOCOL } from '../../src/net/protocol/constants';
import { Room } from '../../src/net/room/Room';
import { ARRIVAL_RATE, GATE_LIMITS } from '../../src/net/room/limits';
import { BUILD, CODE, FakeAuthority, HOST_KEY, fakeFacts } from '../../tests/net.room.harness';
import { SERVER_LIMITS, startWsHost, type WsHost } from '../wsHost';

const LOOPBACK = '127.0.0.1';
const hosts: WsHost[] = [];
const sockets: net.Socket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const host of hosts.splice(0)) await host.close();
});

/** 127.0.0.1 is this PC. A client bound to 127.0.x.y (anything else) plays the outside address 203.0.x.y. */
const playedAddress = (socket: net.Socket): string | undefined => {
  const real = socket.remoteAddress;
  return real === LOOPBACK ? real : real?.replace(/^127\.0\./, '203.0.');
};
const outside = (n: number): string => `127.0.${Math.floor(n / 250)}.${(n % 250) + 2}`;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function testHost() {
  const host = await startWsHost<Room>({
    port: 0,
    listen: LOOPBACK, // never anything else
    resolveAddress: playedAddress,
    createRoom: () => new Room({
      build: BUILD, code: CODE, hostKey: HOST_KEY, hostInfo: { code: CODE, addresses: [], port: DEFAULT_PORT },
      now: () => performance.now(),
      random: (out) => { randomFillSync(out); },
      tracks: () => fakeFacts,
      createAuthority: (o) => new FakeAuthority(o),
    }),
  });
  hosts.push(host);
  expect(host.address.address).toBe(LOOPBACK);
  return { host, port: host.address.port };
}

interface Raw { socket: net.Socket; text(): string; closed: boolean; done: Promise<void> }

function raw(port: number, from: string, allowHalfOpen = false): Promise<Raw> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: LOOPBACK, port, localAddress: from, allowHalfOpen });
    sockets.push(socket);
    const data: Buffer[] = [];
    const r: Raw = { socket, text: () => Buffer.concat(data).toString('latin1'), closed: false, done: Promise.resolve() };
    r.done = new Promise((done) => socket.on('close', () => {
      r.closed = true;
      done();
      resolve(r);
    }));
    socket.on('data', (chunk) => data.push(chunk as Buffer));
    socket.on('error', () => {});
    socket.once('connect', () => resolve(r));
  });
}

const upgradeRequest = (): string => 'GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\n'
  + `Connection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n`
  + `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: ${SUBPROTOCOL}\r\nOrigin: http://localhost:4173\r\n\r\n`;

/** A masked client frame of under 64 KB. */
function frame(opcode: number, payload: Buffer | string): Buffer {
  const body = Buffer.from(payload);
  const length = body.length < 126 ? Buffer.from([0x80 | body.length])
    : Buffer.from([0x80 | 126, body.length >> 8, body.length & 255]);
  const mask = randomBytes(4);
  return Buffer.concat([Buffer.from([0x80 | opcode]), length, mask, Buffer.from(body.map((b, i) => b ^ mask[i % 4]!))]);
}

const hello = (name: string): Buffer => frame(1, JSON.stringify({
  t: 'hello', proto: PROTOCOL, build: BUILD, code: CODE, hostKey: '', resume: '', name, keepRace: false,
}));

async function waitFor(condition: () => boolean, ms: number): Promise<boolean> {
  const end = performance.now() + ms;
  while (!condition()) {
    if (performance.now() > end) return false;
    await sleep(5);
  }
  return true;
}

describe('keeping newcomers out', () => {
  it('enough addresses to fill the pending pool, holding and reopening sockets, cannot stop a friend', async () => {
    const { port } = await testHost();
    const rtt = 80; // both sides get the same simulated round trip
    let attacking = true;
    const attacker = async (n: number): Promise<void> => {
      await sleep((n * rtt) / 10);
      while (attacking) {
        const r = await raw(port, outside(n));
        if (!r.closed) r.socket.write(upgradeRequest());
        await Promise.race([r.done, sleep(4800)]);
        await sleep(rtt);
        r.socket.destroy();
      }
    };
    // The first version was shut completely by 10 addresses. These are two more than its pool now holds.
    const attack = Array.from({ length: GATE_LIMITS.pendingOutside + 2 }, (_, n) => attacker(n));
    try {
      await sleep(800);
      let joined = 0;
      for (let attempt = 0; attempt < 8; attempt++) {
        const friend = await raw(port, outside(200));
        await sleep(rtt);
        if (!friend.closed) friend.socket.write(upgradeRequest());
        await sleep(rtt);
        if (!friend.closed) friend.socket.write(hello('Friend'));
        await waitFor(() => friend.closed || friend.text().includes('"t":"welcome"'), 2000);
        if (friend.text().includes('"t":"welcome"')) {
          joined++;
          friend.socket.write(frame(1, '{"t":"leave"}'));
          await sleep(30);
        }
        friend.socket.destroy();
      }
      expect(joined).toBe(8);
    } finally {
      attacking = false;
      for (const socket of sockets.splice(0)) socket.destroy();
      await Promise.all(attack);
    }
  }, 30_000);

  it('turns away an address that opens connections too fast, without letting it push anything out', async () => {
    const { port, host } = await testHost();
    const burst = ARRIVAL_RATE[1];
    const opened: Raw[] = [];
    for (let i = 0; i < burst; i++) {
      opened.push(await raw(port, outside(5)));
      await sleep(2);
    }
    await waitFor(() => host.stats().sockets === 2, 1000);
    const kept = opened.filter((r) => !r.closed);
    expect(kept).toHaveLength(2);
    const extra = await raw(port, outside(5));
    expect(await waitFor(() => extra.closed, 300)).toBe(true);
    await sleep(50);
    expect(kept.every((r) => !r.closed)).toBe(true);
    // Another address, and this PC however fast it goes, are not affected.
    const other = await raw(port, outside(6));
    for (let i = 0; i < 3 * burst; i++) await raw(port, LOOPBACK);
    const mine = await raw(port, LOOPBACK);
    await sleep(100);
    expect(other.closed).toBe(false);
    expect(mine.closed).toBe(false);
  });
});

describe('a close that is never finished', () => {
  it('does not leave a player who closed shown as connected for long', async () => {
    const { port, host } = await testHost();
    const r = await raw(port, outside(7), true); // keeps its half of TCP open whatever the server does
    r.socket.write(upgradeRequest());
    expect(await waitFor(() => r.text().includes('\r\n\r\n'), 2000)).toBe(true);
    r.socket.write(hello('Zombie'));
    expect(await waitFor(() => r.text().includes('"t":"welcome"'), 2000)).toBe(true);
    const since = performance.now();
    r.socket.write(frame(8, Buffer.from([3, 232])));
    expect(await waitFor(() => host.stats().clients === 0, 6000)).toBe(true);
    expect(performance.now() - since).toBeLessThan(SERVER_LIMITS.closeGraceMs + 1500);
    expect(host.room.stats().connections).toBe(0);
  }, 15_000);
});
