/** The words shown when a connection or a race ends. Anything from the host in them has passed its validator. */
import { CLOSE, PROTOCOL } from '../protocol/constants';
import type { RetireReason, ServerMessage } from '../protocol/messages';
import { isLocalServer } from './credentials';
import type { EndReason } from './types';

export const TEXT = {
  badAddress: 'That is not a server address.',
  lost: 'Lost the connection to the host and could not get it back within 60 seconds.',
  replaced: 'Your seat was taken over by a newer connection, such as another tab or window.',
  kicked: 'The host removed you from the match.',
  idle: 'The room went on without you: you were not ready, did not load in time or never got going. Press Find a '
    + 'race to join again.',
  shutdown: 'SERVER CLOSED. The host shut the server down.',
  protocol: 'The connection was closed because of unexpected data. Make sure both players use the same STORMWAKE zip.',
  version: 'The host runs a different version. Both players need the same STORMWAKE zip.',
  code: 'The host did not accept the join code. A new code is made each time the host server starts.',
  hostKey: 'The host did not accept the host key. Copy it again from the server window on this PC.',
  full: 'The match is full (the host and 7 guests).',
  blocked: 'The host is refusing this address for now (too many wrong codes, or you were removed). '
    + 'Try again in 10 minutes.',
  bad: 'The host could not accept your details. A player name is 1 to 16 letters, numbers, spaces, "_", "." or "-".',
  // Why a race ended while the connection stays.
  aborted: 'The race was stopped. Everyone is back in the lobby.',
  returned: 'The host returned everyone to the lobby.',
  lostWhileAway: 'The race ended while you were disconnected.',
  lostPlace: 'You lost your place in the race while reconnecting.',
  leftOut: 'A new race started without you.',
} as const;

const RETIRED: Record<RetireReason, string> = {
  left: 'You are out of this race.',
  timeout: 'The host stopped hearing from your boat, so you are out of this race.',
  noload: 'Loading took too long, so the race started without you.',
  invalid: 'The host could not follow your boat, so you are out of this race.',
  idle: 'Your boat made no headway for a minute, so you are out of this race.',
};

export const retiredText = (why: RetireReason): string => RETIRED[why];

/**
 * The same endings at a lobby server (Quick race). Nobody there is the host, and there is no join code, zip or router
 * for a player to check.
 */
export const LOBBY_TEXT = {
  badAddress: 'That is not a lobby server address. It looks like wss://lobby.example.com, or 192.168.1.20 at home.',
  unreachable: 'Could not reach the lobby server. It may be switched off, the address may be wrong, or it may not '
    + 'accept this page. An https web page can only reach a wss:// server.',
  lost: 'Lost the connection to the lobby server and could not get it back within 60 seconds.',
  shutdown: 'SERVER CLOSED. The lobby server was shut down.',
  protocol: 'The connection was closed because of unexpected data. The game and the lobby server may be different '
    + 'versions.',
  version: 'The lobby server runs a different version of STORMWAKE. Reload the page or get the current game.',
  code: 'That is a private host, not a lobby server. Use "Join a friend".',
  full: 'The lobby server has no free place: its rooms are full, racing or about to start. Try again in a minute.',
  blocked: 'The lobby server is not taking another player from this address right now: it limits how many may play '
    + 'from one address (they share one room), and how often they join. Try again in a minute.',
  bad: 'The lobby server could not accept your details. A player name is 1 to 16 letters, numbers, spaces, "_", "." '
    + 'or "-".',
  aborted: 'The race was stopped. Everyone is back in the room.',
  timeout: 'The server stopped hearing from your boat, so you are out of this race.',
  invalid: 'The server could not follow your boat, so you are out of this race.',
} as const;

const IN_LOBBY: ReadonlyMap<string, string> = new Map<string, string>([
  [TEXT.badAddress, LOBBY_TEXT.badAddress], [TEXT.lost, LOBBY_TEXT.lost], [TEXT.shutdown, LOBBY_TEXT.shutdown],
  [TEXT.protocol, LOBBY_TEXT.protocol], [TEXT.version, LOBBY_TEXT.version], [TEXT.code, LOBBY_TEXT.code],
  [TEXT.full, LOBBY_TEXT.full], [TEXT.blocked, LOBBY_TEXT.blocked], [TEXT.bad, LOBBY_TEXT.bad],
  [TEXT.aborted, LOBBY_TEXT.aborted], [RETIRED.timeout, LOBBY_TEXT.timeout], [RETIRED.invalid, LOBBY_TEXT.invalid],
]);

/** What a player at a lobby server is told in place of `message`; most messages are right for both. */
export const lobbyWording = (message: string): string => IN_LOBBY.get(message) ?? message;

export function unreachableText(url: string, lobby = false): string {
  if (lobby) return LOBBY_TEXT.unreachable;
  return isLocalServer(url)
    ? 'Could not reach the server on this PC. Check that the Host STORMWAKE server window is open, then try again.'
    : 'Could not reach the host. Check that the host\'s server window is open, the address is right, the host\'s '
      + 'firewall allows STORMWAKE, and either the port is forwarded or you share a network or VPN. '
      + 'The browser cannot tell which of these failed.';
}

export function rejectText(
  reject: Extract<ServerMessage, { t: 'reject' }>, build: string, usedHostKey: boolean, lobby = false,
): string {
  if (reject.why === 'version') {
    const ours = `you have build ${build} (protocol ${PROTOCOL})`;
    return lobby
      ? `The lobby server runs build ${reject.build} (protocol ${reject.proto}); ${ours}. They must match: reload `
        + 'the page or get the current game.'
      : `The host runs build ${reject.build} (protocol ${reject.proto}); ${ours}. `
        + 'Both players need the same STORMWAKE zip.';
  }
  const text = reject.why === 'code' && usedHostKey ? TEXT.hostKey : TEXT[reject.why];
  return lobby ? lobbyWording(text) : text;
}

export interface Ending { reason: EndReason; message: string; forgetToken: boolean }

const ending = (reason: EndReason, message: string, forgetToken = false): Ending => ({ reason, message, forgetToken });

/** Close codes after which trying again is pointless. Any other close may be retried. */
const TERMINAL: ReadonlyMap<number, Ending> = new Map([
  [CLOSE.version, ending('rejected', TEXT.version)],
  [CLOSE.code, ending('rejected', TEXT.code, true)],
  [CLOSE.full, ending('rejected', TEXT.full)],
  [CLOSE.kicked, ending('kicked', TEXT.kicked, true)],
  [CLOSE.protocol, ending('protocol', TEXT.protocol)],
  [CLOSE.shutdown, ending('shutdown', TEXT.shutdown, true)],
  [CLOSE.replaced, ending('lost', TEXT.replaced)],
  [CLOSE.blocked, ending('rejected', TEXT.blocked)],
  [CLOSE.idle, ending('idle', TEXT.idle, true)],
]);

export const terminalClose = (code: number): Ending | null => TERMINAL.get(code) ?? null;
