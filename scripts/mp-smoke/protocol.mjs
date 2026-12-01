/**
 * The same flow without a browser: two scripted clients talk to the built host server through the delay proxy.
 * It needs no game wiring, so it says whether the server half works while the in-game half is being written.
 * The bots send no boat state, so it goes as far as 'go' and then returns to the lobby.
 */
import WebSocket from 'ws';
import { Missing } from './runner.mjs';

const SUBPROTOCOL = 'stormwake';

function openBot(label, port, origin) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`, SUBPROTOCOL, { origin, handshakeTimeout: 8000 });
  const bot = { label, inbox: [], binary: 0, closeCode: null, error: '', pid: 0, token: '' };
  const opened = new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', (error) => reject(new Error(`${label}: could not connect: ${error.message}`)));
    socket.once('unexpected-response', (_q, response) => reject(new Error(`${label}: upgrade refused, HTTP ${response.statusCode}`)));
  });
  socket.on('error', (error) => {
    bot.error = error.message;
  });
  socket.on('message', (data, isBinary) => {
    if (isBinary) {
      bot.binary++;
      return;
    }
    const message = JSON.parse(String(data));
    bot.inbox.push(message);
    if (bot.inbox.length > 2000) bot.inbox.splice(0, 1000);
  });
  socket.on('close', (code) => {
    bot.closeCode = code;
  });
  bot.opened = opened;
  bot.send = (message) => socket.send(JSON.stringify(message));
  /** Only messages that arrive after this are looked at by a later wait. */
  bot.clear = () => {
    bot.inbox.length = 0;
  };
  bot.close = () => socket.terminate();
  bot.latestLobby = () => bot.inbox.findLast((m) => m.t === 'lobby')?.lobby;
  bot.heard = () => `${label} heard: ${bot.inbox.slice(-8).map((m) => m.t + (m.why ? `:${m.why}` : '') + (m.code ? `:${m.code}` : '')).join(', ') || 'nothing'}`
    + (bot.closeCode === null ? '' : `; closed with ${bot.closeCode}`);
  return bot;
}

export function createProtocolSession({ server, hostProxy, guestProxy, origin, build, protocol, options }) {
  const bots = [];
  let host = null;
  let guest = null;
  let setup = null;

  const connect = async (label, proxy) => {
    const bot = openBot(label, proxy.port, origin);
    bots.push(bot);
    await bot.opened;
    return bot;
  };
  const hello = (bot, fields) => bot.send({
    t: 'hello', proto: protocol, build, code: '', hostKey: '', resume: '', name: bot.label, keepRace: false, ...fields,
  });
  const hear = (ctx, bot, what, match, timeoutMs = 8000) => ctx.until(() => bot.inbox.find(match), {
    timeoutMs, everyMs: 10, what: `${bot.label} to get ${what}`, detail: () => bot.heard(),
  });
  const lobbyWhere = (ctx, bot, what, match, timeoutMs) => ctx.until(() => {
    const lobby = bot.latestLobby();
    return lobby && match(lobby) ? lobby : null;
  }, { timeoutMs: timeoutMs ?? 8000, everyMs: 10, what: `${bot.label}'s lobby to show ${what}`, detail: () => bot.heard() });

  async function lobby(ctx) {
    const code = server.code.replace('-', '');

    host = await connect('SmokeHost', hostProxy);
    hello(host, { hostKey: server.hostKey });
    const hostWelcome = await hear(ctx, host, 'welcome', (m) => m.t === 'welcome' || m.t === 'reject');
    if (hostWelcome.t !== 'welcome' || !hostWelcome.host) throw new Error(`the host key did not make the host: ${hostWelcome.t} ${hostWelcome.why ?? ''}`);
    if (hostWelcome.hostInfo?.code !== code) throw new Error('the welcome does not carry the join code the server printed');

    const wrong = await connect('SmokeStranger', guestProxy);
    // A code that is valid to type but is not this one.
    hello(wrong, { code: code === 'K7QM2XWD' ? 'M3VNH8TC' : 'K7QM2XWD' });
    const refused = await hear(ctx, wrong, 'a refusal', (m) => m.t === 'reject' || m.t === 'welcome');
    if (refused.t !== 'reject' || refused.why !== 'code') throw new Error(`a wrong join code got ${refused.t} ${refused.why ?? ''}`);

    const old = await connect('SmokeOldBuild', guestProxy);
    hello(old, { code, build: 'not-this-build' });
    const versioned = await hear(ctx, old, 'a refusal', (m) => m.t === 'reject' || m.t === 'welcome');
    if (versioned.why !== 'version' || versioned.build !== build) throw new Error(`another build got ${versioned.t} ${versioned.why ?? ''}`);

    guest = await connect('SmokeGuest', guestProxy);
    hello(guest, { code });
    const joined = await hear(ctx, guest, 'welcome', (m) => m.t === 'welcome' || m.t === 'reject');
    if (joined.t !== 'welcome' || joined.host || joined.hostInfo !== null) throw new Error(`the join code did not make a plain guest: ${joined.t} ${joined.why ?? ''}`);
    guest.pid = joined.pid;
    guest.token = joined.token;
    await lobbyWhere(ctx, host, 'both players', (l) => l.players.length === 2);

    // Round trip through the proxy: at least the delay both ways.
    guest.clear();
    const sent = performance.now();
    guest.send({ t: 'ping', id: 1, c: sent, rtt: 0 });
    await hear(ctx, guest, 'a pong', (m) => m.t === 'pong' && m.id === 1);
    const rtt = performance.now() - sent;
    const floor = Math.max(0, 2 * (guestProxy.delayMs - guestProxy.jitterMs) - 20);
    if (rtt < floor) throw new Error(`the proxy delay is not applied: round trip ${rtt.toFixed(0)} ms, expected at least ${floor} ms`);

    host.send({ t: 'setup', track: options.track, laps: options.laps });
    await lobbyWhere(ctx, guest, `${options.track}, ${options.laps} lap(s)`, (l) => l.track === options.track && l.laps === options.laps);

    // A dropped connection: the seat is held, and the token takes it back.
    host.clear();
    guestProxy.cut();
    try {
      await lobbyWhere(ctx, host, 'the guest as disconnected', (l) => l.players.some((p) => p.pid === guest.pid && !p.connected));
    } finally {
      guestProxy.restore();
    }
    guest = await connect('SmokeGuest', guestProxy);
    guest.pid = joined.pid;
    guest.token = joined.token;
    hello(guest, { resume: joined.token });
    const back = await hear(ctx, guest, 'welcome', (m) => m.t === 'welcome' || m.t === 'reject');
    if (back.t !== 'welcome' || back.pid !== joined.pid) throw new Error(`resuming gave ${back.t} ${back.why ?? ''} pid ${back.pid}, not the old seat ${joined.pid}`);
    await lobbyWhere(ctx, host, 'both players connected again', (l) => l.players.length === 2 && l.players.every((p) => p.connected));

    // Start waits for every guest to be ready.
    host.clear();
    guest.clear();
    host.send({ t: 'start' });
    await ctx.sleep(500 + 2 * hostProxy.delayMs);
    if (host.inbox.some((m) => m.t === 'load')) throw new Error('the race started although the guest was not ready');

    guest.send({ t: 'ready', on: true });
    await lobbyWhere(ctx, host, 'the guest ready', (l) => l.players.some((p) => p.pid === guest.pid && p.ready));
    host.send({ t: 'start' });
    const hostLoad = await hear(ctx, host, 'load', (m) => m.t === 'load');
    const guestLoad = await hear(ctx, guest, 'load', (m) => m.t === 'load');
    setup = hostLoad.setup;
    if (JSON.stringify(setup) !== JSON.stringify(guestLoad.setup)) throw new Error('the two players were sent different race setups');
    const humans = setup.grid.filter((e) => e.pid !== 0);
    if (setup.grid.length !== 12 || humans.length !== 2 || setup.track !== options.track || setup.laps !== options.laps) {
      throw new Error(`unexpected race setup: ${setup.grid.length} boats, ${humans.length} humans, ${setup.track}, ${setup.laps} laps`);
    }
    return `host, wrong code, wrong build, join, resume after a cut and ready/start all work; guest round trip ${rtt.toFixed(0)} ms`;
  }

  async function raceStart(ctx) {
    const { raceId } = setup;
    host.send({ t: 'loaded', raceId });
    guest.send({ t: 'loaded', raceId });
    const verdict = (m) => (m.t === 'go' && m.raceId === raceId) || (m.t === 'notice' && m.code === 'aborted');
    const answer = await hear(ctx, host, 'go (or an abort)', verdict, 60_000);
    if (answer.t === 'notice') {
      const reason = server.log().split('\n').filter((line) => /aborted|authority/i.test(line)).slice(-2).join('\n');
      if (!server.hasAuthority) {
        throw new Missing(`the host server aborts every race: it has no race authority.\n${reason}`,
          'pass createAuthority (AuthorityRace from src/net/sync/AuthorityRace.ts) to runCommand/Room in server/, then npm run build:server');
      }
      throw new Error(`the server aborted the race at the load barrier.\n${reason}`);
    }
    await hear(ctx, guest, 'go', verdict, 5000);
    await ctx.until(() => host.binary > 0 && guest.binary > 0, {
      timeoutMs: 10_000, what: 'AI boat states from the authority', detail: () => `${host.heard()}\n${server.log().slice(-1500)}`,
    });
    await ctx.sleep(1500);
    if (host.inbox.some((m) => m.t === 'notice')) throw new Error(`the race aborted just after go:\n${server.log().slice(-1500)}`);
    const packets = host.binary;
    host.clear();
    host.send({ t: 'toLobby' });
    await lobbyWhere(ctx, host, 'the lobby again', (l) => l.phase === 'lobby');
    return `go received, ${packets} state/effect packets from the authority, returned to the lobby`;
  }

  function close() {
    for (const bot of bots) bot.close();
  }

  return { lobby, raceStart, close };
}
