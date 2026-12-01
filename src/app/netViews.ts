/**
 * The pure rules of the online app: what the multiplayer screens are shown, what a form turns into, the host page's
 * launch key and the line a finisher reads while the others are still out. No DOM and no renderer.
 */
import type { ConnectParams } from '../net/client/types';
import { AI_GRACE_S, FINISH_DEADLINE_S, SLOTS } from '../net/protocol/constants';
import type { HostInfo, LobbyInfo } from '../net/protocol/messages';
import { parseAddress } from '../net/protocol/text';
import type { ConnectForm, LobbyView, NetResultsView } from '../net/uiTypes';
import { HOST_ADDRESS } from '../ui/art/netLogic';

export const HTTPS_BLOCKED = 'Online play cannot work from this https web page: browsers do not let it reach a game '
  + 'server. Use the STORMWAKE zip: run Play STORMWAKE.cmd and play from the window it opens.';

/** An online race is built and the host has not started it yet. */
export const LOAD_WAITING = 'Waiting for the other players';
/** The loading screen's label while the link is down; short enough that the seconds are never cut off. */
export const loadReconnecting = (secondsLeft: number): string => `Reconnecting… ${secondsLeft} s left`;

/** Why this page cannot connect at all, or ''. */
export const blockedReason = (protocol: string): string => (protocol === 'https:' ? HTTPS_BLOCKED : '');

/**
 * The fragment of the page the host server opens: '#host=<32 hex>'. `present` is true for anything under that name, so
 * that a damaged key is taken out of the address bar too; `key` is '' unless it is a whole key.
 */
export function readHostFragment(hash: string): { present: boolean; key: string } {
  if (!hash.startsWith('#host=')) return { present: false, key: '' };
  const key = hash.slice('#host='.length);
  return { present: true, key: /^[0-9a-f]{32}$/i.test(key) ? key.toLowerCase() : '' };
}

/** What MatchSession.connect takes, from a form the screen has already checked. Null if the address is unusable. */
export function connectParams(form: ConnectForm): ConnectParams | null {
  const host = form.mode === 'host';
  const address = parseAddress(host ? HOST_ADDRESS : form.address);
  if (!address) return null;
  return { url: address.url, name: form.name, code: host ? '' : form.code, hostKey: host ? form.hostKey : '' };
}

/** The room's own rule: every other connected player is ready. */
const guestsReady = (lobby: LobbyInfo): boolean => lobby.players.every((p) => p.host || !p.connected || p.ready);

export function lobbyView(
  lobby: LobbyInfo, myPid: number, isHost: boolean, hostInfo: HostInfo | null, banner: string,
): LobbyView {
  let racers = 0;
  for (const p of lobby.players) if (p.connected) racers++;
  return {
    lobby, myPid, isHost, hostInfo, banner,
    canStart: isHost && lobby.phase === 'lobby' && guestsReady(lobby),
    aiCount: SLOTS - racers,
  };
}

/**
 * The rematch row of the online results. Until the room says the race is in its results, ready marks are left over
 * from before the start and do not count. `status` is the app's own line (reconnecting); '' says who is waited for.
 */
export function netResultsView(
  lobby: LobbyInfo | null, myPid: number, isHost: boolean, status: string,
): NetResultsView {
  const open = lobby?.phase === 'results';
  let humanCount = 0;
  let readyCount = 0;
  let myReady = false;
  for (const p of lobby?.players ?? []) {
    if (!p.connected) continue;
    humanCount++;
    if (open && (p.host || p.ready)) readyCount++;
    if (open && p.pid === myPid) myReady = p.ready;
  }
  const canStart = isHost && open && guestsReady(lobby!);
  const waiting = !open ? '' : isHost ? (canStart ? '' : 'Waiting for rematch requests')
    : myReady ? 'Waiting for the host' : '';
  return { isHost, myReady, readyCount, humanCount, canStart, status: status || waiting };
}

export interface PilotStanding {
  readonly name: string;
  readonly finished: boolean;
  /** Race seconds, when finished. */
  readonly time: number;
  readonly retired: boolean;
}

const NAMES_SHOWN = 3;

/**
 * What a finisher is waiting for, and for how long at most: the room ends the race 120 s after the first player
 * finished, or once every player is done and the AI have finished or had 15 s more.
 */
export function waitingLine(humans: readonly PilotStanding[], aiRacing: number, raceSeconds: number): string {
  const racing = humans.filter((h) => !h.finished && !h.retired);
  const times = humans.filter((h) => h.finished).map((h) => h.time);
  const left = (from: number, span: number): number => Math.max(0, Math.ceil(from + span - raceSeconds));
  if (racing.length > 0) {
    const names = racing.slice(0, NAMES_SHOWN).map((h) => h.name).join(', ');
    const more = racing.length > NAMES_SHOWN ? ` +${racing.length - NAMES_SHOWN}` : '';
    const limit = times.length > 0
      ? ` · results within ${left(Math.min(...times), FINISH_DEADLINE_S)} s` : '';
    return `Still racing: ${names}${more}${limit}`;
  }
  if (aiRacing > 0 && times.length > 0) {
    return `Waiting for the AI boats · results within ${left(Math.max(...times), AI_GRACE_S)} s`;
  }
  return 'Final results are on their way';
}
