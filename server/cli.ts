/**
 * The host command: its options, what it prints and how it starts and stops. Kept apart from main.ts so that all of it
 * can be tested without running a server.
 */
import { execFile } from 'node:child_process';
import { randomFillSync } from 'node:crypto';
import { isIP } from 'node:net';
import { BUILD_ID } from '../src/net/buildId';
import { DEFAULT_PORT, PROTOCOL, SLOTS } from '../src/net/protocol/constants';
import { formatCode, normalizeCode } from '../src/net/protocol/text';
import { MATCH_LIMITS, Matchmaker } from '../src/net/room/Matchmaker';
import { Room } from '../src/net/room/Room';
import { unavailableAuthority, type CreateRaceAuthority } from '../src/net/room/authority';
import { lobbyGateLimits, randomCode, randomHex, weakCodeReason, weakHostKeyReason } from '../src/net/room/limits';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import { advertisedAddresses, isPrivateIPv4, readHostAddresses, type HostAddresses } from './addresses';
import { ALL_INTERFACES, startWsHost, type ListenAddress, type WsHost } from './wsHost';

export interface LobbyArgs {
  /** A reverse proxy on this PC names each player in X-Forwarded-For. */
  trustProxy: boolean;
  /** Web origins accepted besides this PC's own pages. */
  origins: string[];
  maxRooms: number;
}
export interface HostArgs {
  port: number;
  listen: ListenAddress;
  code: string | null; // canonical
  hostKey: string | null;
  open: boolean;
  allowDevBuild: boolean;
  /** Set only with --lobby: a public lobby in place of one room with a host. */
  lobby?: LobbyArgs;
}
export type Command =
  | { kind: 'run'; args: HostArgs }
  | { kind: 'version' }
  | { kind: 'help' }
  | { kind: 'error'; message: string };

export const USAGE = [
  'node stormwake-server.mjs [options]',
  '  --open               open the host page in the default browser',
  '  --code XXXX-XXXX     use this join code instead of a new random one',
  '  --host-key HEX32     use this host key instead of a new random one',
  '  --version            print the protocol and build, then exit',
  'A public lobby instead (players are matched into rooms: no join code and no host):',
  '  --lobby              run a lobby; listens on 127.0.0.1 unless --listen says otherwise',
  '  --trust-proxy        with --lobby: a reverse proxy on THIS PC sets X-Forwarded-For; believe its last entry',
  '  --allow-origin URL   with --lobby, repeatable: also accept the game served from this web origin',
  `  --max-rooms N        with --lobby: at most N rooms of ${SLOTS} (default ${MATCH_LIMITS.maxRooms}, `
    + `at most ${MATCH_LIMITS.maxRoomsCap})`,
  'For testing:',
  `  --port N             listen on port N instead of ${DEFAULT_PORT}; listens on 127.0.0.1 unless --listen says otherwise`,
  '  --listen ADDRESS     listen on one IP address (127.0.0.1, ::1), or "all"',
  '  --allow-dev-build    run a server that has no build id',
].join('\n');

const LOOPBACK = '127.0.0.1';
export const GAME_URL = 'http://localhost:4173/';

/** Whether this is a web origin written as a browser sends it: scheme, host in lower case, any port, nothing after. */
function isWebOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}

export function parseArgs(argv: readonly string[]): Command {
  const args: Omit<HostArgs, 'listen' | 'port'> = { code: null, hostKey: null, open: false, allowDevBuild: false };
  let port: number | null = null;
  let listen: ListenAddress | null = null;
  const lobby: LobbyArgs = { trustProxy: false, origins: [], maxRooms: MATCH_LIMITS.maxRooms };
  let wantsLobby = false;
  /** The first option given that means nothing without --lobby. */
  let lobbyOnly: string | null = null;
  const fail = (message: string): Command => ({ kind: 'error', message });
  for (let i = 0; i < argv.length; i++) {
    const match = /^(--[a-z-]+)(?:=(.*))?$/.exec(argv[i]!);
    const flag = match?.[1];
    if (flag === '--version') return { kind: 'version' };
    if (flag === '--help') return { kind: 'help' };
    if (flag === '--open' || flag === '--allow-dev-build' || flag === '--lobby' || flag === '--trust-proxy') {
      if (match![2] !== undefined) return fail(`${flag} takes no value`);
      if (flag === '--open') args.open = true;
      else if (flag === '--allow-dev-build') args.allowDevBuild = true;
      else if (flag === '--lobby') wantsLobby = true;
      else {
        lobby.trustProxy = true;
        lobbyOnly ??= flag;
      }
      continue;
    }
    if (flag !== '--port' && flag !== '--listen' && flag !== '--code' && flag !== '--host-key'
      && flag !== '--allow-origin' && flag !== '--max-rooms') {
      return fail(`unknown option ${JSON.stringify(argv[i])}`);
    }
    const value = match![2] ?? argv[++i];
    if (value === undefined || value === '') return fail(`${flag} needs a value`);
    if (flag === '--port') {
      if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) return fail('--port must be a number from 0 to 65535');
      port = Number(value);
    } else if (flag === '--listen') {
      if (value !== 'all' && isIP(value) === 0) return fail('--listen needs an IP address, or "all"');
      listen = value === 'all' ? ALL_INTERFACES : value;
    } else if (flag === '--allow-origin') {
      if (!isWebOrigin(value)) {
        return fail('--allow-origin needs a web origin as a browser sends it, such as https://games.example.net '
          + '(lower case, with no path and no final slash)');
      }
      if (!lobby.origins.includes(value)) lobby.origins.push(value);
      lobbyOnly ??= flag;
    } else if (flag === '--max-rooms') {
      if (!/^\d{1,3}$/.test(value) || Number(value) < 1 || Number(value) > MATCH_LIMITS.maxRoomsCap) {
        return fail(`--max-rooms must be a number from 1 to ${MATCH_LIMITS.maxRoomsCap}`);
      }
      lobby.maxRooms = Number(value);
      lobbyOnly ??= flag;
    } else if (flag === '--code') {
      const code = normalizeCode(value);
      if (code === null) return fail('--code must be 8 letters and digits (no U), such as K7QM-2XWD');
      const weak = weakCodeReason(code);
      if (weak !== null) return fail(`--code is too easy to guess: it ${weak}`);
      args.code = code;
    } else {
      const weak = weakHostKeyReason(value);
      if (weak !== null) return fail(`--host-key ${weak}`);
      args.hostKey = value.toLowerCase();
    }
  }
  if (!wantsLobby && lobbyOnly !== null) return fail(`${lobbyOnly} only means something with --lobby`);
  if (wantsLobby && (args.code !== null || args.hostKey !== null || args.open)) {
    return fail('--lobby has no join code and no host, so it takes no --code, --host-key or --open');
  }
  // The real host command has neither testing option, and only it reaches beyond this PC without being told to. A
  // lobby, which any stranger who reaches it may join, never does so unasked (behind a proxy on this PC it need not).
  const fallback: ListenAddress = port === null && !wantsLobby ? ALL_INTERFACES : LOOPBACK;
  const run: HostArgs = { ...args, port: port ?? DEFAULT_PORT, listen: listen ?? fallback };
  if (wantsLobby) run.lobby = lobby;
  return { kind: 'run', args: run };
}

export const hostPageUrl = (hostKey: string): string => `${GAME_URL}#host=${hostKey}`;

export interface StartupInfo {
  code: string;
  hostKey: string;
  port: number;
  listen: ListenAddress;
  addresses: HostAddresses;
  chosenCode: boolean;
}

export function startupLines(info: StartupInfo): string[] {
  const lines = [
    '',
    'STORMWAKE host is running. Keep this window open, and do not click inside it during a race.',
    '',
    `  Join code:  ${formatCode(info.code)}`,
    `  Host page:  ${hostPageUrl(info.hostKey)}`,
    `  Host key:   ${info.hostKey}   (for you only: never send it to anyone)`,
    '',
  ];
  if (info.listen !== ALL_INTERFACES) {
    lines.push(`Listening only on ${info.listen}, port ${info.port}.`, '');
  } else {
    const { lan, shared } = info.addresses;
    lines.push(`Your friend enters ADDRESS and the code; port ${info.port}.`);
    for (const address of lan) {
      lines.push(`  ${address}   (${isPrivateIPv4(address) ? 'home network' : 'not a private address: may be public, or a VPN'})`);
    }
    for (const address of shared) lines.push(`  ${address}   (Tailscale, or your provider’s shared range)`);
    if (lan.length + shared.length === 0) lines.push('  (no network address found)');
    lines.push('Over the internet, use your public address with the port forwarded, or a VPN address.', '');
  }
  if (info.chosenCode) {
    lines.push('You chose the join code, so it is the same every time. Leave out --code for a fresh random one.', '');
  }
  if (info.listen === ALL_INTERFACES) lines.push(...exposureLines(info.port));
  lines.push('Press Ctrl+C or close this window to stop.');
  return lines;
}

/** What a host should know about being reachable. Printed only when the server listens on every interface. */
function exposureLines(port: number): string[] {
  return [
    `This server is listening on ALL of this PC's network connections (IPv4 and IPv6), TCP ${port}.`,
    'Anyone who can reach it can try to join. They need the join code. Close this window to stop.',
    'If Windows Firewall creates an allow rule for Node.js, it normally stays after this session,',
    'and it applies to the Node.js program, not only to STORMWAKE.',
    '',
  ];
}

export interface LobbyStartupInfo {
  build: string;
  port: number;
  listen: ListenAddress;
  lobby: LobbyArgs;
  addresses: HostAddresses;
}

const describeLan = (address: string): string =>
  `  ${address}   (${isPrivateIPv4(address) ? 'home network' : 'not a private address: may be public, or a VPN'})`;

export function lobbyStartupLines(info: LobbyStartupInfo): string[] {
  const { lobby, port } = info;
  const lines = [
    '',
    'STORMWAKE lobby server is running. Keep this window open, and do not click inside it during a race.',
    '',
    `  Build:        ${info.build}   (every player needs the game built from the same source)`,
    `  Rooms:        up to ${lobby.maxRooms}, each for ${SLOTS} players; computer boats fill the rest of a race`,
    `  Web origins:  this PC's own pages (http://localhost)${lobby.origins.map((o) => `, ${o}`).join('')}`,
  ];
  if (lobby.origins.length === 0) {
    lines.push('                To accept the game served from a web site too: --allow-origin https://your.site');
  }
  lines.push(
    lobby.trustProxy
      ? '  Proxy:        X-Forwarded-For is believed from a reverse proxy on this PC, and from nowhere else'
      : '  Proxy:        no forwarded header is read (with your own reverse proxy on this PC, add --trust-proxy)',
    ...(lobby.trustProxy
      ? ['                A connection without it, even from a game on this PC, gets no special treatment'] : []),
    '',
  );
  if (info.listen !== ALL_INTERFACES) {
    lines.push(`Listening only on ${info.listen}, port ${port}.`, '');
  } else {
    const { lan, shared } = info.addresses;
    lines.push(`Players enter one of these as the lobby address; port ${port}.`);
    lines.push(...lan.map(describeLan));
    for (const address of shared) lines.push(`  ${address}   (Tailscale, or your provider’s shared range)`);
    if (lan.length + shared.length === 0) lines.push('  (no network address found)');
    lines.push(
      '',
      `This server is listening on ALL of this PC's network connections (IPv4 and IPv6), TCP ${port}.`,
      'Anyone who can reach it can join: a lobby has no join code. Its own connections are not encrypted.',
      'If Windows Firewall creates an allow rule for Node.js, it normally stays after this session,',
      'and it applies to the Node.js program, not only to STORMWAKE.',
      '',
    );
  }
  lines.push('Press Ctrl+C or close this window to stop.');
  return lines;
}

/**
 * Said once, when a lobby first finds a connection it must treat as forwarded by nobody it can name: because it was not
 * told to trust the forwarder, or because it trusts one and a connection came with no X-Forwarded-For.
 */
export function forwardedHint(trustProxy: boolean): string {
  const cost = `counts as one address (12 connections, ${MATCH_LIMITS.seatsPerAddress} seats in one room).`;
  return trustProxy
    ? 'A connection from this PC came with no X-Forwarded-For. If it came through your proxy, make the proxy send it. '
      + `With --trust-proxy every such connection, this PC's own game too, ${cost}`
    : 'A connection came through a forwarder. If that is your own reverse proxy on this PC, restart with '
      + `--trust-proxy: until then everyone behind it ${cost}`;
}

export function listenErrorMessage(error: { code?: string; message: string }, port: number): string {
  if (error.code === 'EADDRINUSE') {
    return `Port ${port} is already in use. Is another STORMWAKE host window still open? Close it and try again.`;
  }
  if (error.code === 'EACCES') {
    return `Windows refused port ${port}. It may be reserved: run\n`
      + '  netsh int ipv4 show excludedportrange protocol=tcp\n'
      + 'and check whether the port is inside one of the ranges listed.';
  }
  return `The server could not start: ${error.message}`;
}

/** The command that opens the host page. Only that exact URL is accepted: nothing from outside reaches a shell. */
export function openCommand(url: string): { file: string; args: string[] } {
  if (!/^http:\/\/localhost:4173\/#host=[0-9a-f]{32}$/.test(url)) throw new Error('not the host page');
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${url}'`],
  };
}

/** A warning when the game being served on this PC is a different build, else null. */
export async function gameBuildWarning(build: string, get: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await get(`${GAME_URL}build.txt`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
    if (!response.ok) return null;
    const served = (await response.text()).slice(0, 64).trim();
    return served === build ? null
      : `Warning: the game on ${GAME_URL} is not build ${build}. Players need the same STORMWAKE zip as this server.`;
  } catch {
    return null; // not running, or an older zip without build.txt
  }
}

export interface HostEnvironment {
  print(line: string): void;
  printError(line: string): void;
  build?: string;
  createAuthority?: CreateRaceAuthority;
  open?(url: string): void;
  fetch?: typeof fetch;
  addresses?(): HostAddresses;
}

const defaultOpen = (url: string): void => {
  const { file, args } = openCommand(url);
  execFile(file, args, () => {});
};

/** Runs one command. Returns the running server, or the process exit code when there is nothing left to run. */
export async function runCommand(
  argv: readonly string[], env: HostEnvironment,
): Promise<WsHost<Room> | WsHost<Matchmaker> | number> {
  const build = env.build ?? BUILD_ID;
  const command = parseArgs(argv);
  if (command.kind === 'error') {
    env.printError(`${command.message}\n\n${USAGE}`);
    return 2;
  }
  if (command.kind === 'help') {
    env.print(USAGE);
    return 0;
  }
  if (command.kind === 'version') {
    env.print(`STORMWAKE host: protocol ${PROTOCOL}, build ${build}`);
    return 0;
  }
  const { args } = command;
  // Two builds without an id would both call themselves 'dev' and pass each other's version check.
  if (build === 'dev' && !args.allowDevBuild) {
    env.printError('This server was built without a build id, so it cannot check that players have the same game.\n'
      + 'Build it with "vite build --config vite.server.config.ts" (or pass --allow-dev-build when testing).');
    return 1;
  }
  const random = (out: Uint8Array): void => { randomFillSync(out); };
  const addresses = (env.addresses ?? readHostAddresses)();
  const log = (line: string): void => env.print(`${new Date().toTimeString().slice(0, 8)}  ${line}`);
  const createAuthority = env.createAuthority ?? unavailableAuthority;
  const noteMissingAuthority = (): void => {
    if (createAuthority !== unavailableAuthority) return;
    env.print('Note: this build has no race simulation authority yet. The lobby works; starting a race returns to it.');
  };

  if (args.lobby) {
    const { lobby } = args;
    let server: WsHost<Matchmaker>;
    try {
      server = await startWsHost({
        port: args.port,
        listen: args.listen,
        log,
        allowedOrigins: lobby.origins,
        trustProxy: lobby.trustProxy,
        forwardedHint: forwardedHint(lobby.trustProxy),
        gateLimits: lobbyGateLimits(lobby.maxRooms, lobby.trustProxy),
        // Still only a backstop: above every place the gate can fill.
        limits: { maxConnections: lobby.maxRooms * SLOTS + 96 },
        createRoom: () => new Matchmaker({
          build, random, log, createAuthority, maxRooms: lobby.maxRooms,
          now: () => performance.now(),
          tracks: cachedTrackFacts(),
        }),
      });
    } catch (error) {
      env.printError(listenErrorMessage(error as { code?: string; message: string }, args.port));
      return 1;
    }
    for (const line of lobbyStartupLines({
      build, port: server.address.port, listen: args.listen, lobby, addresses,
    })) env.print(line);
    noteMissingAuthority();
    return server;
  }

  const code = args.code ?? randomCode(random);
  const hostKey = args.hostKey ?? randomHex(random, 16);

  let host: WsHost<Room>;
  try {
    host = await startWsHost({
      port: args.port,
      listen: args.listen,
      log,
      createRoom: (bound) => new Room({
        build, code, hostKey,
        hostInfo: { code, addresses: advertisedAddresses(args.listen, addresses), port: bound.port },
        now: () => performance.now(),
        random,
        log,
        tracks: cachedTrackFacts(),
        createAuthority,
      }),
    });
  } catch (error) {
    // Never another port: friends are told this one, and the firewall and router rules name it.
    env.printError(listenErrorMessage(error as { code?: string; message: string }, args.port));
    return 1;
  }
  for (const line of startupLines({
    code, hostKey, port: host.address.port, listen: args.listen, addresses, chosenCode: args.code !== null,
  })) env.print(line);
  noteMissingAuthority();
  if (args.open) {
    (env.open ?? defaultOpen)(hostPageUrl(hostKey));
    void gameBuildWarning(build, env.fetch).then((warning) => { if (warning) env.print(warning); });
  }
  return host;
}
