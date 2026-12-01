/**
 * The host command: its options, what it prints and how it starts and stops. Kept apart from main.ts so that all of it
 * can be tested without running a server.
 */
import { execFile } from 'node:child_process';
import { randomFillSync } from 'node:crypto';
import { isIP } from 'node:net';
import { BUILD_ID } from '../src/net/buildId';
import { DEFAULT_PORT, PROTOCOL } from '../src/net/protocol/constants';
import { formatCode, normalizeCode } from '../src/net/protocol/text';
import { Room } from '../src/net/room/Room';
import { unavailableAuthority, type CreateRaceAuthority } from '../src/net/room/authority';
import { randomCode, randomHex, weakCodeReason, weakHostKeyReason } from '../src/net/room/limits';
import { cachedTrackFacts } from '../src/net/room/trackFacts';
import { advertisedAddresses, isPrivateIPv4, readHostAddresses, type HostAddresses } from './addresses';
import { ALL_INTERFACES, startWsHost, type ListenAddress, type WsHost } from './wsHost';

export interface HostArgs {
  port: number;
  listen: ListenAddress;
  code: string | null; // canonical
  hostKey: string | null;
  open: boolean;
  allowDevBuild: boolean;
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
  'For testing:',
  `  --port N             listen on port N instead of ${DEFAULT_PORT}; listens on 127.0.0.1 unless --listen says otherwise`,
  '  --listen ADDRESS     listen on one IP address (127.0.0.1, ::1), or "all"',
  '  --allow-dev-build    run a server that has no build id',
].join('\n');

const LOOPBACK = '127.0.0.1';
export const GAME_URL = 'http://localhost:4173/';

export function parseArgs(argv: readonly string[]): Command {
  const args: Omit<HostArgs, 'listen' | 'port'> = { code: null, hostKey: null, open: false, allowDevBuild: false };
  let port: number | null = null;
  let listen: ListenAddress | null = null;
  const fail = (message: string): Command => ({ kind: 'error', message });
  for (let i = 0; i < argv.length; i++) {
    const match = /^(--[a-z-]+)(?:=(.*))?$/.exec(argv[i]!);
    const flag = match?.[1];
    if (flag === '--version') return { kind: 'version' };
    if (flag === '--help') return { kind: 'help' };
    if (flag === '--open' || flag === '--allow-dev-build') {
      if (match![2] !== undefined) return fail(`${flag} takes no value`);
      if (flag === '--open') args.open = true;
      else args.allowDevBuild = true;
      continue;
    }
    if (flag !== '--port' && flag !== '--listen' && flag !== '--code' && flag !== '--host-key') {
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
  // The real host command has neither testing option, and only it reaches beyond this PC without being told to.
  const fallback: ListenAddress = port === null ? ALL_INTERFACES : LOOPBACK;
  return { kind: 'run', args: { ...args, port: port ?? DEFAULT_PORT, listen: listen ?? fallback } };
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

/** Runs one command. Returns the running host, or the process exit code when there is nothing left to run. */
export async function runCommand(argv: readonly string[], env: HostEnvironment): Promise<WsHost<Room> | number> {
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
  const code = args.code ?? randomCode(random);
  const hostKey = args.hostKey ?? randomHex(random, 16);
  const addresses = (env.addresses ?? readHostAddresses)();
  const log = (line: string): void => env.print(`${new Date().toTimeString().slice(0, 8)}  ${line}`);
  const createAuthority = env.createAuthority ?? unavailableAuthority;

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
  if (createAuthority === unavailableAuthority) {
    env.print('Note: this build has no race simulation authority yet. The lobby works; starting a race returns to it.');
  }
  if (args.open) {
    (env.open ?? defaultOpen)(hostPageUrl(hostKey));
    void gameBuildWarning(build, env.fetch).then((warning) => { if (warning) env.print(warning); });
  }
  return host;
}
