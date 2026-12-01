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
};

export const retiredText = (why: RetireReason): string => RETIRED[why];

export function unreachableText(url: string): string {
  return isLocalServer(url)
    ? 'Could not reach the server on this PC. Check that the Host STORMWAKE server window is open, then try again.'
    : 'Could not reach the host. Check that the host\'s server window is open, the address is right, the host\'s '
      + 'firewall allows STORMWAKE, and either the port is forwarded or you share a network or VPN. '
      + 'The browser cannot tell which of these failed.';
}

export function rejectText(
  reject: Extract<ServerMessage, { t: 'reject' }>, build: string, usedHostKey: boolean,
): string {
  if (reject.why === 'version') {
    return `The host runs build ${reject.build} (protocol ${reject.proto}); you have build ${build} `
      + `(protocol ${PROTOCOL}). Both players need the same STORMWAKE zip.`;
  }
  return reject.why === 'code' && usedHostKey ? TEXT.hostKey : TEXT[reject.why];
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
]);

export const terminalClose = (code: number): Ending | null => TERMINAL.get(code) ?? null;
