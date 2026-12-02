#!/usr/bin/env node
/**
 * npm run mp:smoke [-- flags]
 *
 * Two players, one PC. It checks that the builds exist (it never builds), starts the built host server and a static
 * server for the built game on free 127.0.0.1 ports, puts a delay proxy between each player and the host server,
 * and then:
 *   1. plays the lobby with two scripted clients (works without any in-game wiring);
 *   2. drives two headless Chrome pages (?debug) through host, join with the code, a dropped lobby connection,
 *      ready, an autopilot Arcade race, a position and clock comparison, the race menu, a dropped connection during
 *      the race, shared results, rematch and leave.
 * Each stage ends PASS, MISSING (not built or not connected yet, with where to fix it), FAIL or SKIP.
 *
 * Build first:   npx vite build        npm run build:server
 * Both builds must come from the same src/, or the server will refuse the game's build.
 *
 * Only 127.0.0.1, and never the ports of a game that is being played. Every server and proxy listens on a free port the
 * system picks (port 0), and the stage "loopback-only" then proves it: no port is 4173 (the built game, npm run preview) or
 * 24565 (the host server), each answers on 127.0.0.1, and none answers on this PC's other addresses. The game's fixed host
 * address, ws://localhost:24565, is rewritten in the page to this run's own server (browser.mjs).
 *
 * The ride: `npm run mp:smoke -- --ride` is `--track synesthesia` (one lap unless --laps says more) and first checks that
 * both builds hold the rebuilt Synesthesia Rapids (nine hidden routes, two catastrophes), not the old course. The browser
 * stages run the autopilot, which takes no hidden route, so what they show on the ride is the lobby, the load, the start and
 * the shared results; a boat that takes routes is tests/net.sync.e2e.test.ts. A headless page that draws about 1 frame a
 * second (two games on a busy GPU) cannot be clicked in time: the run then fails at "ready-and-course" and says so in
 * "browser-boot"; run it again when the GPU is free.
 *
 * Examples:
 *   npm run mp:smoke
 *   npm run mp:smoke -- --delay 60 --jitter 25 --track ironvale
 *   npm run mp:smoke -- --protocol-only
 *   npm run mp:smoke -- --drop-mode stall
 *
 * Exit code: 0 all passed; 1 a stage failed; 3 nothing failed but something is still missing;
 *            2 the test itself could not run, or ran out of time.
 * Screenshots, page diagnostics and report.json go to a new folder under --out.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createBrowserFlow } from './mp-smoke/flow.mjs';
import { createProtocolSession } from './mp-smoke/protocol.mjs';
import { startLinkProxy } from './mp-smoke/proxy.mjs';
import { Missing, createRunner } from './mp-smoke/runner.mjs';
import {
  inspectGameBuild, inspectServerBuild, sourceBuildId, startHostServer, startStaticServer,
} from './mp-smoke/servers.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const HELP = `node scripts/mp-smoke.mjs [flags]
Builds under test
  --game <dir>           built game (default dist)
  --server <file>        built host server (default dist-server/stormwake-server.mjs)
Race
  --track <id>           solaris | ironvale | synesthesia | frostmaw | kowloon | caldera (default solaris); a course the
                         catalog has not made playable yet is refused by the lobby, so the run stops at the course choice
  --ride                 the rebuilt Synesthesia Rapids: --track synesthesia (laps as given) and a check of the builds
  --laps <1-5>           default 1
Network (applied by a proxy between each player and the host server)
  --delay <ms>           one-way delay for the guest (default 0)
  --jitter <ms>          random +/- on each delayed chunk (default 0); order is kept
  --delay-host           give the host the same delay and jitter (by default it is local, as in real play)
  --drop-seconds <s>     how long the guest's connection is lost (default 6; at least 15 when stalling)
  --drop-mode <mode>     cut (reset, new attempts refused; default) | stall (silently delivers nothing)
  --no-drop              skip both dropped-connection stages
Flow
  --protocol-only        no browser: builds, servers and the scripted lobby only
  --solo                 also run the single-player autopilot check
  --no-rematch           skip the rematch
  --full-rematch         race the rematch to the end and compare results again
  --sync-tolerance <m>   allowed median gap between the two views (default 12)
  --allow-missing        exit 0 when the only problems are MISSING parts
Browser
  --quality <preset>     low | medium | none (keep the game's default). Default low
  --webgl                force the WebGL2 renderer
  --headed               show the two windows
  --size <WxH>           default 1280x720
Limits (seconds) and output
  --timeout <s>          whole run (default 1500)
  --boot-timeout <s>     default 240
  --load-timeout <s>     from START to go (default 150)
  --race-timeout <s>     one race (default 420)
  --out <dir>            default $MP_SMOKE_OUT, else <temp>/stormwake-mp-smoke`;

function readOptions(argv) {
  const string = { type: 'string' };
  const flag = { type: 'boolean', default: false };
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      help: flag, ride: flag, game: string, server: string, track: string, laps: string, delay: string, jitter: string,
      'delay-host': flag, 'drop-seconds': string, 'drop-mode': string, 'no-drop': flag, 'protocol-only': flag,
      solo: flag, 'no-rematch': flag, 'full-rematch': flag, 'sync-tolerance': string, 'allow-missing': flag,
      quality: string, webgl: flag, headed: flag, size: string, timeout: string, 'boot-timeout': string,
      'load-timeout': string, 'race-timeout': string, out: string,
    },
  });
  const number = (name, fallback, min, max) => {
    const value = values[name] === undefined ? fallback : Number(values[name]);
    if (!(value >= min && value <= max)) throw new Error(`--${name} must be a number from ${min} to ${max}`);
    return value;
  };
  const choice = (name, fallback, allowed) => {
    const value = values[name] ?? fallback;
    if (!allowed.includes(value)) throw new Error(`--${name} must be one of: ${allowed.join(', ')}`);
    return value;
  };
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(values.size ?? '1280x720');
  if (!size) throw new Error('--size must look like 1280x720');
  const quality = choice('quality', 'low', ['low', 'medium', 'none']);
  if (values.ride && values.track !== undefined && values.track !== 'synesthesia') throw new Error('--ride is the Synesthesia course: drop --track');
  const laps = number('laps', 1, 1, 5);
  if (!Number.isInteger(laps)) throw new Error('--laps must be a whole number');
  return {
    help: values.help,
    game: resolve(values.game ?? join(ROOT, 'dist')),
    server: resolve(values.server ?? join(ROOT, 'dist-server', 'stormwake-server.mjs')),
    ride: values.ride,
    track: values.ride ? 'synesthesia' : choice('track', 'solaris', ['solaris', 'ironvale', 'synesthesia', 'frostmaw', 'kowloon', 'caldera']),
    laps,
    delay: number('delay', 0, 0, 2000),
    jitter: number('jitter', 0, 0, 1000),
    delayHost: values['delay-host'],
    dropSeconds: number('drop-seconds', 6, 1, 55),
    dropMode: choice('drop-mode', 'cut', ['cut', 'stall']),
    drop: !values['no-drop'],
    protocolOnly: values['protocol-only'],
    solo: values.solo,
    rematch: !values['no-rematch'],
    fullRematch: values['full-rematch'],
    syncToleranceM: number('sync-tolerance', 12, 0.5, 500),
    allowMissing: values['allow-missing'],
    quality: quality === 'none' ? null : quality,
    webgl: values.webgl,
    headed: values.headed,
    size: [Number(size[1]), Number(size[2])],
    timeoutS: number('timeout', 1500, 20, 7200),
    bootTimeoutS: number('boot-timeout', 240, 10, 1200),
    loadTimeoutS: number('load-timeout', 150, 5, 600),
    raceTimeoutS: number('race-timeout', 420, 30, 1800),
    out: resolve(values.out ?? process.env.MP_SMOKE_OUT ?? defaultOut()),
  };
}

/** Ports of a game that someone may be playing right now: nothing in this test may listen on, or connect to, them. */
const RESERVED_PORTS = new Map([[4173, 'the built game (npm run preview)'], [24565, 'the host server']]);

/** What one connection attempt did: 'open' (something answered), 'refused', 'silent' (no answer in time) or 'error <code>'. */
function connectResult(host, port, timeoutMs = 1500) {
  return new Promise((done) => {
    const socket = net.connect({ host, port });
    let over = false;
    const end = (result) => {
      if (over) return;
      over = true;
      socket.destroy();
      done(result);
    };
    socket.setTimeout(timeoutMs, () => end('silent'));
    socket.once('connect', () => end('open'));
    socket.once('error', (error) => end(error.code === 'ECONNREFUSED' ? 'refused' : `error ${error.code ?? error.message}`));
  });
}

/** The addresses of this PC that are not loopback: a server meant for 127.0.0.1 alone must not answer on them. */
function otherAddresses() {
  const found = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (!a.internal && a.family === 'IPv4') found.push(a.address);
  }
  return found;
}

/**
 * The loopback proof. `ports` is {name: port}. Fails on a reserved port, on a listener that does not answer on 127.0.0.1, and on one that
 * also answers on any other address of this PC. Returns one line for the report.
 */
async function checkLoopbackOnly(ports) {
  const others = otherAddresses();
  const lines = [];
  for (const [name, port] of Object.entries(ports)) {
    if (RESERVED_PORTS.has(port)) throw new Error(`${name} is on port ${port}, which is ${RESERVED_PORTS.get(port)}: this test never touches it`);
    const here = await connectResult('127.0.0.1', port);
    if (here !== 'open') throw new Error(`${name} (127.0.0.1:${port}) does not answer on loopback: ${here}`);
    for (const address of others) {
      const there = await connectResult(address, port);
      if (there === 'open') throw new Error(`${name} on port ${port} also answers on ${address}: it must listen on 127.0.0.1 alone`);
    }
    lines.push(`${name} :${port}`);
  }
  return `${lines.join(', ')}; all on 127.0.0.1, none on 4173 or 24565${others.length ? `, none answering on ${others.length} other address(es)` : ''}`;
}

/** Both builds must hold the rebuilt ride: the file is searched for names that only the nine hidden routes and their catastrophes have. */
const RIDE_MARKERS = ['The Rabbit Hole', 'The Heart Chamber', 'The Lotus Crown', 'the-bloom'];

function checkRideBuild(file, label) {
  const code = readFileSync(file, 'utf8');
  const absent = RIDE_MARKERS.filter((marker) => !code.includes(marker));
  if (absent.length > 0) {
    throw new Error(`${label} (${file}) does not hold the rebuilt Synesthesia Rapids: no ${absent.map((m) => `"${m}"`).join(', ')}. Build it again from this src/.`);
  }
}

/** The same search over every script of a built game. */
function checkRideGame(directory) {
  const scripts = readdirSync(directory, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
  const text = scripts.map((f) => readFileSync(join(directory, f), 'utf8')).join(' ');
  const absent = RIDE_MARKERS.filter((marker) => !text.includes(marker));
  if (absent.length > 0) {
    throw new Error(`the game (${directory}) does not hold the rebuilt Synesthesia Rapids: no ${absent.map((m) => `"${m}"`).join(', ')}. Build it again from this src/.`);
  }
}

/** A folder of our own in the temp directory. */
function defaultOut() {
  return join(tmpdir(), 'stormwake-mp-smoke');
}

async function main() {
  let options;
  try {
    options = readOptions(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n\n${HELP}`);
    return 2;
  }
  if (options.help) {
    console.log(HELP);
    return 0;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = join(options.out, `${stamp}-${process.pid}`);
  const runner = createRunner({ outDir });
  console.log(`mp-smoke: ${options.track}, ${options.laps} lap(s), guest delay ${options.delay} +/- ${options.jitter} ms, drop ${options.drop ? options.dropMode : 'off'}`);
  console.log(`game ${options.game}\nserver ${options.server}\noutput ${outDir}`);

  const cleanups = [];
  let cleaned = null;
  const cleanUp = () => (cleaned ??= (async () => {
    for (const work of cleanups.reverse()) {
      await Promise.race([Promise.resolve().then(work).catch(() => {}), new Promise((r) => setTimeout(r, 12_000))]);
    }
  })());
  const info = {
    options: { ...options, size: options.size.join('x') }, startedAt: new Date().toISOString(),
  };
  let ending = false;
  const giveUp = async (reason) => {
    if (ending) return;
    ending = true;
    console.error(`\nMP-SMOKE ${reason}${runner.currentStage ? ` during step "${runner.currentStage}"` : ''}`);
    await runner.interrupt(reason);
    runner.summary({ ...info, interrupted: reason });
    await cleanUp();
    process.exit(2);
  };
  const watchdog = setTimeout(() => void giveUp(`TIMEOUT after ${options.timeoutS} s`), options.timeoutS * 1000);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => void giveUp(`stopped by ${signal}`));

  const { stage } = runner;
  let serverBuild = null;
  let gameBuild = null;
  try {
    // ── the builds ──
    await stage('server-build', {}, async (ctx) => {
      serverBuild = inspectServerBuild(options.server);
      const source = sourceBuildId(ROOT);
      if (source !== serverBuild.build) {
        ctx.warn(`the server build (${serverBuild.build}) is not from the current src/ (${source}); rebuild to test the newest code`);
      }
      return `protocol ${serverBuild.protocol}, build ${serverBuild.build}, made ${serverBuild.builtAt.toLocaleString()}`;
    });
    await stage('game-build', {}, async (ctx) => {
      gameBuild = inspectGameBuild(options.game, serverBuild?.build ?? null);
      if (serverBuild && gameBuild.hasClient && !gameBuild.hasServerId) {
        throw new Error(`the game and the server are different builds: the game does not carry build ${serverBuild.build}, `
          + 'so the server would refuse it. Build both again from the same src/.');
      }
      if (!gameBuild.hasClient) ctx.note('this bundle does not contain the online client (see client-wiring)');
      return `built ${gameBuild.builtAt.toLocaleString()}${gameBuild.hasServerId ? ', same build id as the server' : ''}`;
    });
    await stage('client-wiring', { needs: ['game-build'] }, async () => {
      if (!gameBuild.hasClient) {
        throw new Missing('the game does not use the online client: MatchSession is not in the built bundle (or the build is older than the wiring)',
          'connect src/net/client/MatchSession.ts to the app (match controller, UIOptions.multiplayer), then rebuild the game');
      }
      return 'the online client is in the game bundle';
    });

    if (options.ride) {
      await stage('ride-builds', { needs: ['server-build', 'game-build'] }, async () => {
        checkRideBuild(options.server, 'the host server');
        checkRideGame(options.game);
        return `both builds hold the nine hidden routes and the lap-2 catastrophes (${RIDE_MARKERS.map((m) => `"${m}"`).join(', ')})`;
      });
    }

    // ── the host server, and the scripted lobby ──
    let protocolServer = null;
    await stage('host-server', { needs: ['server-build'], timeoutMs: 60_000 }, async () => {
      protocolServer = await startHostServer(options.server);
      cleanups.push(() => protocolServer.stop());
      return `listening on 127.0.0.1:${protocolServer.port}`;
    });
    await stage('server-authority', { needs: ['host-server'] }, async () => {
      if (!protocolServer.hasAuthority) {
        throw new Missing('the host server says it has no race simulation authority, so no online race can run',
          'pass createAuthority (AuthorityRace from src/net/sync/AuthorityRace.ts) to runCommand in server/main.ts, then npm run build:server');
      }
      return 'the server did not report a missing authority';
    });

    const lag = { delayMs: options.delay, jitterMs: options.jitter };
    const hostLag = options.delayHost ? lag : { delayMs: 0, jitterMs: 0 };
    const openProxies = async (targetPort) => {
      const proxies = {
        host: await startLinkProxy({ targetPort, ...hostLag }),
        guest: await startLinkProxy({ targetPort, ...lag }),
      };
      cleanups.push(() => Promise.all([proxies.host.close(), proxies.guest.close()]));
      return proxies;
    };

    let session = null;
    let protocolProxies = null;
    await stage('protocol-lobby', { needs: ['host-server'], timeoutMs: 90_000 }, async (ctx) => {
      const proxies = await openProxies(protocolServer.port);
      protocolProxies = proxies;
      session = createProtocolSession({
        server: protocolServer, hostProxy: proxies.host, guestProxy: proxies.guest, options,
        origin: 'http://127.0.0.1:1', build: serverBuild.build, protocol: serverBuild.protocol,
      });
      cleanups.push(() => session.close());
      return session.lobby(ctx);
    });
    await stage('protocol-race-start', { needs: ['protocol-lobby'], timeoutMs: 120_000 }, (ctx) => session.raceStart(ctx));
    // Checked while the servers and proxies of this part are still up.
    await stage('loopback-only', { needs: ['protocol-lobby'], timeoutMs: 60_000 }, () => checkLoopbackOnly({
      'host server': protocolServer.port, 'host link': protocolProxies.host.port, 'guest link': protocolProxies.guest.port,
    }));
    session?.close();
    if (protocolServer) {
      writeFileSync(join(outDir, 'server-window-protocol.txt'), protocolServer.log());
      await protocolServer.stop();
    }

    // ── the two browsers, against a fresh server ──
    if (!options.protocolOnly) {
      let server = null;
      let game = null;
      let proxies = null;
      await stage('game-servers', { needs: ['server-build', 'game-build'], timeoutMs: 60_000 }, async () => {
        server = await startHostServer(options.server);
        cleanups.push(() => {
          writeFileSync(join(outDir, 'server-window.txt'), server.log());
          return server.stop();
        });
        game = await startStaticServer(options.game);
        cleanups.push(() => game.close());
        proxies = await openProxies(server.port);
        return `game ${game.url}, host server :${server.port}, host link :${proxies.host.port}, guest link :${proxies.guest.port}`;
      });
      await stage('loopback-only-game', { needs: ['game-servers'], timeoutMs: 60_000 }, () => checkLoopbackOnly({
        'host server': server.port, game: Number(new URL(game.url).port), 'host link': proxies.host.port, 'guest link': proxies.guest.port,
      }));
      if (runner.passed('game-servers')) {
        const flow = createBrowserFlow({ runner, options, gameUrl: game.url, server, proxies });
        cleanups.push(() => flow.close());
        await flow.run();
        info.proxies = { host: proxies.host.stats, guest: proxies.guest.stats };
        if (server.exited) console.error(`The host server exited during the run:\n${server.log().slice(-2000)}`);
      } else {
        console.error('\nThe browser stages need both builds and their servers; see the failures above.');
      }
    }
  } catch (error) {
    if (!ending) {
      console.error(`\nMP-SMOKE HARNESS ERROR: ${error.stack ?? error.message}`);
      runner.summary({ ...info, harnessError: error.message });
      await cleanUp();
      clearTimeout(watchdog);
      return 2;
    }
  }
  if (ending) return 2;
  clearTimeout(watchdog);
  runner.summary(info);
  await cleanUp();
  return runner.exitCode(options.allowMissing);
}

process.exit(await main());
