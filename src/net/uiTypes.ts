/** What the multiplayer screens show and what they ask the app to do. Types only. */
import type { PlayableTrackId, RaceResults } from '../core/types';
import type { HostInfo, LobbyInfo } from './protocol/messages';

export interface ConnectForm { mode: 'join' | 'host'; name: string; address: string; code: string; hostKey: string }

export interface MultiplayerFormView extends ConnectForm {
  status: 'idle' | 'connecting' | 'error';
  message: string;
  blocked: string; // non-empty: disable Connect and show it
}

export interface LobbyView {
  lobby: LobbyInfo;
  myPid: number;
  isHost: boolean;
  canStart: boolean;
  aiCount: number;
  hostInfo: HostInfo | null;
  banner: string;
}

export interface NetResultsView {
  isHost: boolean;
  myReady: boolean;
  readyCount: number;
  humanCount: number;
  canStart: boolean;
  status: string;
}

export interface NetTag {
  visible: boolean;
  x: number; // CSS px in the #ui host
  y: number; // CSS px in the #ui host
  name: string;
  state: 'ok' | 'away' | 'lost';
}

export interface NetOverlayModel {
  banner: string;
  sub: string;
  tags: NetTag[]; // 7, reused
}

export interface MultiplayerUIActions {
  openMultiplayer(): void;
  closeMultiplayer(): void;
  connect(f: ConnectForm): void;
  cancelConnect(): void;
  chooseCraft(): void;
  setReady(on: boolean): void;
  setCourse(track: PlayableTrackId, laps: number): void;
  startRace(): void;
  kickPlayer(pid: number): void;
  returnToLobby(): void;
  leaveMatch(): void;
  closeNetMenu(): void;
}

export interface IMultiplayerUI {
  showMultiplayer(v: MultiplayerFormView): void;
  updateMultiplayer(v: MultiplayerFormView): void;
  showLobby(v: LobbyView): void;
  updateLobby(v: LobbyView): void;
  showNetMenu(): void;
  showNetResults(r: RaceResults, v: NetResultsView): void;
  updateNetResults(v: NetResultsView): void;
  /** Per frame: DOM writes on change only, no allocation. */
  updateNetOverlay(m: NetOverlayModel | null): void;
}
