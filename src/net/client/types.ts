/**
 * What the multiplayer client needs from the app, and what it tells the app. Types only, DOM-free: everything
 * environmental comes in through MatchEnv.
 */
import type { BumpData, ClaimKind, Ledger, LobbyInfo, RaceSetup, ResultRow, SmashData } from '../protocol/messages';
import type { SocketLike } from './NetClient';

export interface MatchEnv {
  build: string;
  socket(url: string, protocol: string): SocketLike;
  now(): number; // local monotonic ms
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  store: { get(k: string): string | null; set(k: string, v: string): void; remove(k: string): void }; // sessionStorage
}

export type MatchPhase = 'idle' | 'connecting' | 'lobby' | 'loading' | 'racing' | 'results';
export type EndReason = 'left' | 'rejected' | 'unreachable' | 'lost' | 'kicked' | 'shutdown' | 'protocol' | 'idle';

export interface MatchListener {
  phase(p: MatchPhase): void;
  lobby(l: LobbyInfo): void;
  load(setup: RaceSetup, mySlot: number): void;
  go(): void;
  results(rows: ResultRow[]): void;
  aborted(message: string): void;
  link(status: 'ok' | 'reconnecting', secondsLeft: number): void;
  closedRace(): void;
  ended(reason: EndReason, message: string): void;
  data(): void; // after each handled inbound message; pumps a hidden tab
}

export interface ConnectParams {
  url: string;
  name: string;
  code: string;
  hostKey: string;
  lobby?: boolean; // a lobby server, not a friend's: endings are worded for it
}

/*
 * WIRING: the part of PeerRace (src/net/sync/PeerRace.ts, package P3) that MatchSession drives. PeerRace must satisfy
 * it structurally; nothing else of PeerRace is used by the client package. All ids are SLOTS. Everything passed in has
 * already passed the protocol validators; PeerRace still checks indices and branches against the loaded layout.
 */
export interface PeerSync {
  readonly raceId: number;
  /** A STATE or FX packet of this raceId whose records all decode. False if it is invalid for this course. */
  receiveBinary(v: DataView): boolean; // the view is the caller's only for the duration of the call
  receiveClaim(slot: number, kind: ClaimKind, index: number, tick: number): void;
  receiveCatastrophe(index: number, triggeredAt: number, impactAt: number): void;
  receiveSmash(from: number, to: number, d: SmashData): void;
  receiveBump(from: number, to: number, d: BumpData): void;
  receiveFinished(slot: number, time: number, best: number): void;
  receiveRetire(slot: number): void;
  receiveLedger(l: Ledger): void;
}
