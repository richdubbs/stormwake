/**
 * Online play, as the app sees it: it answers the multiplayer screens (MultiplayerUIActions), follows the match
 * session (MatchListener) and tells the app, through MatchHost, which screen or race comes next. It owns the
 * MatchSession; the app builds each race (it has the renderer and the course) and hands it back through attach().
 * Nothing here runs unless the player opens ONLINE RACE or the host page.
 */
import type { BoatId, PlayableTrackId } from '../core/types';
import { BUILD_ID } from '../net/buildId';
import { MatchSession } from '../net/client/MatchSession';
import { TEXT } from '../net/client/endMessages';
import type { EndReason, MatchEnv, MatchListener, MatchPhase } from '../net/client/types';
import type { SocketLike } from '../net/client/NetClient';
import type { LiveryIndex, LobbyInfo, PlayerInfo, RaceSetup, ResultRow } from '../net/protocol/messages';
import type {
  ConnectForm, LobbyView, MultiplayerFormView, MultiplayerUIActions, NetResultsView,
} from '../net/uiTypes';
import type { UI } from '../ui/UIRoot';
import type { AppState } from './App';
import { createOverlayModel, type NetRace } from './NetRace';
import {
  LOAD_WAITING, blockedReason, connectParams, loadReconnecting, lobbyView, netResultsView,
} from './netViews';

export interface CraftPick {
  readonly boat: BoatId;
  readonly livery: number;
  readonly gold: boolean;
}

/** What online play asks of the app. */
export interface MatchHost {
  ui(): UI;
  state(): AppState;
  /** A multiplayer menu is next: menu input, menu music and the course tour (null: the course already chosen). */
  menu(state: 'multiplayer' | 'lobby', track: PlayableTrackId | null): void;
  /** The lobby's course changed. */
  backdrop(track: PlayableTrackId): void;
  /** Back to single player's course select. */
  courseSelect(): void;
  /** The dry dock, for a craft to race online with. */
  lobbyCraft(track: PlayableTrackId, pick: CraftPick): void;
  /** Build this race behind a loading screen, then attach() it. */
  load(setup: RaceSetup, mySlot: number): void;
  /** The start time has been set for the attached race. */
  go(): void;
  /** End the online race, whether it is loading or running. Does nothing without one. */
  abandonRace(): void;
  /** The online race on screen, or null. */
  netRace(): NetRace | null;
  closeNetMenu(): void;
  /** Something arrived: a hidden tab, whose frames have stopped, runs the race from here. */
  pumpHidden(): void;
}

/** sessionStorage, which can throw on access alone (blocked site data). */
function pageStore(): MatchEnv['store'] {
  const use = <T>(work: (s: Storage) => T, fallback: T): T => {
    try {
      return work(window.sessionStorage);
    } catch {
      return fallback;
    }
  };
  return {
    get: (key) => use((s) => s.getItem(key), null),
    set: (key, value) => use((s) => s.setItem(key, value), undefined),
    remove: (key) => use((s) => s.removeItem(key), undefined),
  };
}

export function browserMatchEnv(): MatchEnv {
  return {
    build: BUILD_ID,
    socket: (url, protocol) => new WebSocket(url, protocol) as unknown as SocketLike,
    now: () => performance.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
    store: pageStore(),
  };
}

/** How long the lobby keeps saying why the last race ended. */
const BANNER_MS = 12000;
const RECONNECTING = 'Connection lost. Reconnecting';

export class MatchController implements MultiplayerUIActions, MatchListener {
  readonly session: MatchSession;
  /** The one overlay model, reused for every frame of every race. */
  readonly overlay = createOverlayModel();
  /** Seconds left to get the seat back, or -1 while the link is up. */
  reconnectSeconds = -1;

  private readonly blocked: string;
  /** From the host page's launch address. Held in memory only. */
  private hostKey = '';
  private form: MultiplayerFormView;
  /** Where a leave that this app asked for goes. */
  private leaving: 'courses' | 'form' | null = null;
  private banner = '';
  private bannerTimer: number | null = null;
  private shownTrack: PlayableTrackId | null = null;
  /** The last craft the player confirmed anywhere: offered to each new match. */
  private craft: CraftPick | null = null;
  private attached: NetRace | null = null;

  constructor(
    private readonly host: MatchHost, private readonly env: MatchEnv = browserMatchEnv(),
    pageProtocol: string = globalThis.location?.protocol ?? 'http:',
  ) {
    this.session = new MatchSession(env, this);
    this.blocked = blockedReason(pageProtocol);
    this.form = this.blankForm();
  }

  // ───────────────────────── what the app asks ─────────────────────────

  /** True from Connect until the connection is over, reconnecting included. */
  get inMatch(): boolean {
    return this.session.phase !== 'idle';
  }

  /** The page the host server opens: Multiplayer on the Host tab with the key filled in. */
  openHostPage(key: string): void {
    this.hostKey = key;
    this.openForm('host');
  }

  /** Multiplayer on one of its tabs, from wherever the app is (verification; the menus use openMultiplayer). */
  openForm(mode: ConnectForm['mode']): void {
    this.form = this.blankForm(mode);
    this.host.menu('multiplayer', null);
    this.host.ui().showMultiplayer(this.form);
  }

  /** A craft was confirmed in the dry dock. True when that was the lobby's choice, which this handles. */
  craftConfirmed(boat: BoatId, livery: number, gold: boolean): boolean {
    this.craft = { boat, livery, gold };
    if (!this.inMatch) return false;
    this.session.pick(boat, livery as LiveryIndex, gold);
    this.showLobby();
    return true;
  }

  showLobby(): void {
    const view = this.lobbyScreen();
    if (!view) return;
    this.shownTrack = view.lobby.track;
    this.host.menu('lobby', view.lobby.track);
    this.host.ui().showLobby(view);
  }

  resultsView(): NetResultsView {
    return netResultsView(
      this.session.lobbyInfo, this.session.pid, this.session.isHost,
      this.reconnectSeconds >= 0 ? `${RECONNECTING} (${this.reconnectSeconds} s)` : '',
    );
  }

  /** The app has built the race: route its traffic and tell the host this player is ready to start. */
  attach(race: NetRace): void {
    this.attached = race;
    this.session.attach(race.peer);
  }

  /** The app is disposing a race. */
  release(race: NetRace): void {
    if (this.attached !== race) return;
    this.attached = null;
    this.session.detach();
  }

  loadFailed(): void {
    this.leaveMatch();
    this.host.ui().showNotice('That race failed to load, so you left the match. See the browser console for details.');
  }

  setAway(hidden: boolean): void {
    if (this.inMatch) this.session.setAway(hidden);
  }

  // ───────────────────────── MultiplayerUIActions ─────────────────────────

  openMultiplayer(): void {
    if (this.host.state() !== 'trackSelect') return;
    this.openForm(this.hostKey ? 'host' : 'join');
  }

  closeMultiplayer(): void {
    this.leaveMatch();
  }

  connect(f: ConnectForm): void {
    if (this.blocked) return;
    const params = connectParams(f);
    this.form = { ...f, status: params ? 'connecting' : 'error', message: params ? '' : TEXT.badAddress, blocked: '' };
    this.pushForm();
    if (!params) return;
    this.leaving = null;
    this.session.connect(params);
  }

  cancelConnect(): void {
    if (this.inMatch) {
      this.leaving = 'form';
      this.session.disconnect();
    } else {
      this.showForm('idle', '');
    }
  }

  chooseCraft(): void {
    const lobby = this.session.lobbyInfo;
    if (this.host.state() !== 'lobby' || !lobby) return;
    if (lobby.phase !== 'lobby') {
      this.host.ui().showNotice('You can change craft once the race in progress is over.');
      return;
    }
    const mine = this.me(lobby);
    this.host.lobbyCraft(lobby.track, mine ?? this.craft ?? { boat: 'valkyrie', livery: 0, gold: false });
  }

  setReady(on: boolean): void {
    this.session.setReady(on);
  }

  setCourse(track: PlayableTrackId, laps: number): void {
    this.session.setCourse(track, laps);
  }

  startRace(): void {
    this.session.start();
  }

  kickPlayer(pid: number): void {
    this.session.kick(pid);
  }

  returnToLobby(): void {
    this.session.toLobby();
  }

  leaveMatch(): void {
    if (this.inMatch) {
      this.leaving = 'courses';
      this.session.disconnect();
    } else {
      this.host.courseSelect();
    }
  }

  closeNetMenu(): void {
    this.host.closeNetMenu();
  }

  /** The page is going away: give the seat up now rather than leaving it held. */
  pageGone(): void {
    if (!this.inMatch) return;
    this.leaving = 'form';
    this.session.disconnect();
  }

  // ───────────────────────── MatchListener ─────────────────────────

  phase(_phase: MatchPhase): void {
    // Every change that matters to the screens comes with its own call below.
  }

  lobby(lobby: LobbyInfo): void {
    const state = this.host.state();
    if (state === 'multiplayer' && this.session.phase === 'lobby') {
      this.enterLobby(lobby);
    } else if (state === 'lobby') {
      this.refresh();
      if (lobby.track !== this.shownTrack) {
        this.shownTrack = lobby.track;
        this.host.backdrop(lobby.track);
      }
    } else if (state === 'results') {
      this.refresh();
    }
  }

  load(setup: RaceSetup, mySlot: number): void {
    this.say('');
    this.host.load(setup, mySlot);
  }

  go(): void {
    this.host.go();
  }

  results(rows: ResultRow[]): void {
    const race = this.host.netRace();
    if (race) race.rows = rows;
  }

  aborted(message: string): void {
    this.host.abandonRace();
    // The host's own BACK TO LOBBY needs no explaining to the host.
    this.say(this.session.isHost && message === TEXT.returned ? '' : message);
    this.showLobby();
  }

  link(status: 'ok' | 'reconnecting', secondsLeft: number): void {
    const first = this.reconnectSeconds < 0;
    this.reconnectSeconds = status === 'ok' ? -1 : secondsLeft;
    const state = this.host.state();
    if (first && status === 'reconnecting' && state === 'boatSelect') {
      this.host.ui().showNotice(`${RECONNECTING}…`);
    }
    if (state === 'loading') this.loadingLink();
    this.refresh();
  }

  /** A loading screen has no banner: its label says that the link is down, and then that it is back. */
  private loadingLink(): void {
    const back = this.attached ? LOAD_WAITING : 'Loading the race';
    const label = this.reconnectSeconds >= 0 ? loadReconnecting(this.reconnectSeconds) : back;
    this.host.ui().showLoading(0, label); // 0: the bar never goes backwards, so it stays where it is
  }

  closedRace(): void {
    const race = this.host.netRace();
    if (race) race.closed = true;
  }

  ended(reason: EndReason, message: string): void {
    const leaving = this.leaving;
    this.leaving = null;
    this.reconnectSeconds = -1;
    this.shownTrack = null;
    this.say('');
    this.host.abandonRace();
    if (reason === 'left' && leaving === 'courses') this.host.courseSelect();
    else if (reason === 'left') this.showForm('idle', '');
    else this.showForm('error', message);
  }

  data(): void {
    this.host.pumpHidden();
  }

  // ───────────────────────── screens ─────────────────────────

  private blankForm(mode: ConnectForm['mode'] = 'join'): MultiplayerFormView {
    // The screen fills an empty name and address from what it saved last.
    return {
      mode, name: '', address: '', code: '', hostKey: this.hostKey, status: 'idle', message: '', blocked: this.blocked,
    };
  }

  /** The form as it was last sent, with a new status. It keeps focus when it is already on screen. */
  private showForm(status: MultiplayerFormView['status'], message: string): void {
    this.form = { ...this.form, status, message, blocked: this.blocked };
    if (this.host.state() === 'multiplayer') {
      this.pushForm();
      return;
    }
    this.host.menu('multiplayer', null);
    this.host.ui().showMultiplayer(this.form);
  }

  private pushForm(): void {
    this.host.ui().updateMultiplayer(this.form);
  }

  private enterLobby(lobby: LobbyInfo): void {
    const mine = this.me(lobby);
    const craft = this.craft;
    if (mine && craft && lobby.phase === 'lobby'
      && (mine.boat !== craft.boat || mine.livery !== craft.livery || mine.gold !== craft.gold)) {
      this.session.pick(craft.boat, craft.livery as LiveryIndex, craft.gold);
    }
    this.showLobby();
  }

  private me(lobby: LobbyInfo): PlayerInfo | undefined {
    return lobby.players.find((p) => p.pid === this.session.pid);
  }

  private lobbyScreen(): LobbyView | null {
    const lobby = this.session.lobbyInfo;
    if (!lobby) return null;
    const banner = this.reconnectSeconds >= 0
      ? `${RECONNECTING}… ${this.reconnectSeconds} s left to get your seat back.` : this.banner;
    return lobbyView(lobby, this.session.pid, this.session.isHost, this.session.hostInfo, banner);
  }

  /** Brings whichever online menu is open up to date without moving its focus. */
  private refresh(): void {
    const state = this.host.state();
    if (state === 'lobby') {
      const view = this.lobbyScreen();
      if (view) this.host.ui().updateLobby(view);
    } else if (state === 'results' && this.host.netRace()) {
      this.host.ui().updateNetResults(this.resultsView());
    }
  }

  private say(message: string): void {
    if (this.bannerTimer !== null) this.env.clearTimeout(this.bannerTimer);
    this.bannerTimer = null;
    this.banner = message;
    if (!message) return;
    this.bannerTimer = this.env.setTimeout(() => {
      this.bannerTimer = null;
      this.banner = '';
      this.refresh();
    }, BANNER_MS);
  }
}
