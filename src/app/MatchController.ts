/**
 * Online play, as the app sees it: it answers the multiplayer screens (MultiplayerUIActions), follows the match
 * session (MatchListener) and tells the app, through MatchHost, which screen or race comes next. It owns the
 * MatchSession; the app builds each race (it has the renderer and the course) and hands it back through attach().
 * Nothing here runs unless the player opens ONLINE RACE or the host page.
 *
 * Quick race (a lobby server) differs in two places: opening the multiplayer screen may connect at once (quickEntry),
 * and leaving its room or race goes back to that screen, so that joining and hosting stay within reach.
 */
import type { MultiplayerPrefs } from '../core/SettingsStore';
import type { BoatId, PlayableTrackId } from '../core/types';
import { BUILD_ID } from '../net/buildId';
import { MatchSession } from '../net/client/MatchSession';
import { LOBBY_TEXT, TEXT } from '../net/client/endMessages';
import { DEFAULT_LOBBY_URL } from '../net/client/lobbyDefault';
import type { EndReason, MatchEnv, MatchListener, MatchPhase } from '../net/client/types';
import type { SocketLike } from '../net/client/NetClient';
import type { LiveryIndex, LobbyInfo, PlayerInfo, RaceSetup, ResultRow } from '../net/protocol/messages';
import type {
  ConnectForm, LobbyView, MultiplayerFormView, MultiplayerUIActions, NetResultsView,
} from '../net/uiTypes';
import { HTTPS_NEEDS_WSS } from '../ui/art/netLogic';
import type { UI } from '../ui/UIRoot';
import type { AppState } from './App';
import { createOverlayModel, type NetRace } from './NetRace';
import {
  LOAD_WAITING, blockedReason, connectParams, loadReconnecting, lobbyView, netResultsView, quickEntry,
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
  /** The dry dock, for a craft to race online with. `randomCourse`: the course is not drawn until the race starts. */
  lobbyCraft(track: PlayableTrackId, pick: CraftPick, randomCourse: boolean): void;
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
/** A matched room holds a dropped player's seat for less time than the client keeps trying. */
const NEW_SEAT = 'Your old seat was given up while you were away, so this is a new one. Ready up when you are set.';
const NO_PREFS: Readonly<MultiplayerPrefs> = { name: '', address: '', lobby: '', mode: '' };

export class MatchController implements MultiplayerUIActions, MatchListener {
  readonly session: MatchSession;
  /** The one overlay model, reused for every frame of every race. */
  readonly overlay = createOverlayModel();
  /** Seconds left to get the seat back, or -1 while the link is up. */
  reconnectSeconds = -1;

  private readonly blocked: string;
  /** An https page: its browser reaches a lobby server only over wss://. */
  private readonly secure: boolean;
  /** What a matched room has told a player in the dry dock, so that each countdown and deadline is said once. */
  private toldStart = false;
  private toldWait = false;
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
  /** A matched room is owed that craft again: its seat may be a new one, or a race kept the room from taking it. */
  private craftDue = false;
  private attached: NetRace | null = null;

  constructor(
    private readonly host: MatchHost, private readonly env: MatchEnv = browserMatchEnv(),
    pageProtocol: string = globalThis.location?.protocol ?? 'http:',
    /** What the multiplayer screen remembers (the app's saved settings). */
    private readonly prefs: () => Readonly<MultiplayerPrefs> = () => NO_PREFS,
    private readonly defaultLobby: string = DEFAULT_LOBBY_URL,
  ) {
    this.session = new MatchSession(env, this);
    this.blocked = blockedReason(pageProtocol);
    this.secure = pageProtocol === 'https:';
    this.form = this.blankForm();
  }

  // ───────────────────────── what the app asks ─────────────────────────

  /** True from Connect until the connection is over, reconnecting included. */
  get inMatch(): boolean {
    return this.session.phase !== 'idle';
  }

  /** In a lobby server's room. */
  get matched(): boolean {
    return !!this.session.lobbyInfo?.match;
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

  /**
   * The only place that connects without being asked: being on the Quick race tab is what puts players together.
   * Coming back to the screen from a room, a race or a failure never does.
   */
  openMultiplayer(): void {
    if (this.host.state() !== 'trackSelect') return;
    if (this.hostKey) {
      this.openForm('host');
      return;
    }
    const entry = quickEntry(this.prefs(), this.defaultLobby, this.secure);
    this.openForm(entry.mode);
    if (entry.auto) this.connect(entry.auto);
  }

  closeMultiplayer(): void {
    this.leaveMatch();
  }

  connect(f: ConnectForm): void {
    const quick = f.mode === 'quick';
    if (this.blocked && !quick) return;
    const params = connectParams(f);
    const refusal = !params ? (quick ? LOBBY_TEXT.badAddress : TEXT.badAddress)
      : quick && this.secure && !params.url.startsWith('wss:') ? HTTPS_NEEDS_WSS : '';
    this.form = {
      ...f, lobby: f.lobby ?? this.lobbyAddress(), status: refusal ? 'error' : 'connecting', message: refusal,
      blocked: this.blocked, secure: this.secure,
    };
    this.pushForm();
    if (!params || refusal) return;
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
    // A matched room's `track` is only what stands behind its menus.
    this.host.lobbyCraft(
      lobby.track, mine ?? this.craft ?? { boat: 'valkyrie', livery: 0, gold: false }, lobby.match !== null,
    );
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

  /**
   * Leaving a private match, or calling off a connection, goes to course select. Leaving a quick room or race goes to
   * the multiplayer screen, idle: from course select, that screen would only join again.
   */
  leaveMatch(): void {
    if (this.inMatch) {
      this.leaving = this.form.mode === 'quick' && this.session.phase !== 'connecting' ? 'form' : 'courses';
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
    if (this.craftDue && this.offerCraft(lobby)) this.craftDue = false;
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
    this.dockNotices(lobby, state === 'boatSelect');
  }

  /** A matched room goes on by itself while its player is in the dry dock, so say what is about to happen. */
  private dockNotices(lobby: LobbyInfo, inDock: boolean): void {
    const match = inDock && lobby.phase === 'lobby' ? lobby.match : null;
    const startsIn = match?.startsIn ?? 0;
    const waitLeft = match && this.me(lobby)?.ready === false ? match.waitLeft : 0;
    if (startsIn > 0 && !this.toldStart) {
      this.host.ui().showNotice(`The race starts in ${startsIn} s. It loads from here.`);
    }
    if (waitLeft > 0 && !this.toldWait) {
      this.host.ui().showNotice(`Others are waiting. Confirm a craft and ready up within ${waitLeft} s to race.`);
    }
    this.toldStart = startsIn > 0;
    this.toldWait = waitLeft > 0;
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
    if (status === 'ok' && this.matched) {
      this.craftDue = true;
      // Should the race have been lost too, what is said about that follows, and replaces this.
      if (this.session.newSeat) {
        this.say(NEW_SEAT);
        if (state === 'boatSelect') this.host.ui().showNotice(NEW_SEAT);
      }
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
    this.craftDue = false;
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

  /** The lobby server the form offers: the one the player typed, else the built-in one. */
  private lobbyAddress(): string {
    return this.prefs().lobby || this.defaultLobby;
  }

  private blankForm(mode: ConnectForm['mode'] = 'join'): MultiplayerFormView {
    // The screen fills an empty name and address from what it saved last.
    return {
      mode, name: '', address: '', code: '', hostKey: this.hostKey, lobby: this.lobbyAddress(), status: 'idle',
      message: '', blocked: this.blocked, secure: this.secure,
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
    // A matched room can be joined while it races, when it takes no pick.
    if (!this.offerCraft(lobby) && lobby.match) this.craftDue = true;
    this.showLobby();
  }

  /** Sends the craft the player last confirmed, if their seat has another. False: not now, as a race is on. */
  private offerCraft(lobby: LobbyInfo): boolean {
    if (lobby.phase !== 'lobby') return false;
    const mine = this.me(lobby);
    const craft = this.craft;
    if (mine && craft && (mine.boat !== craft.boat || mine.livery !== craft.livery || mine.gold !== craft.gold)) {
      this.session.pick(craft.boat, craft.livery as LiveryIndex, craft.gold);
    }
    return true;
  }

  private me(lobby: LobbyInfo): PlayerInfo | undefined {
    return lobby.players.find((p) => p.pid === this.session.pid);
  }

  private lobbyScreen(): LobbyView | null {
    const lobby = this.session.lobbyInfo;
    if (!lobby) return null;
    // A matched room may have given the seat up before the client stops trying, so none is promised there.
    const aim = lobby.match ? 'to reconnect' : 'to get your seat back';
    const banner = this.reconnectSeconds >= 0
      ? `${RECONNECTING}… ${this.reconnectSeconds} s left ${aim}.` : this.banner;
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
