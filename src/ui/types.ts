/**
 * Internal UI types shared by UIRoot, the screens and the HUD parts. Public API stays in
 * src/core/contracts.ts (IUI, UIActions, UIOptions).
 */
import type { EventBus } from '../core/EventBus';
import type { SettingsStore } from '../core/SettingsStore';
import type { TrackSpline } from '../tracks/TrackSpline';
import type {
  BoatId, ChampionshipView, EventMode, GameMode, HudModel, PlayableTrackId, RaceResults, TrackLayout,
  UINav, UISound,
} from '../core/types';
import type { TouchUiOptions, UIActions } from '../core/contracts';
import type { MultiplayerUIActions, NetResultsView } from '../net/uiTypes';
import type { LayoutKind } from './touch/layout';

/** Everything a screen or HUD part may use. Built once by UIRoot. */
export interface UIContext {
  readonly bus: EventBus;
  readonly actions: UIActions;
  readonly settings: SettingsStore;
  /** Online play; null or missing hides every multiplayer entry point. */
  readonly multiplayer?: MultiplayerUIActions | null;
  /** Device pixels per reference pixel (stage scale * devicePixelRatio): size canvases with this. */
  pixelScale(): number;
  /** Fires after the stage was rescaled (window resize, DPR change). Returns an unsubscribe. */
  onResize(fn: () => void): () => void;
  /** Play a UI sound (also done automatically for nav moves/selects made through kit controls). */
  sound(kind: UISound): void;
  openSettings(): void;
  /** Close the settings drawer (plays the back sound, restores focus). No-op when closed. */
  closeSettings(): void;
  /** Move the navigation focus (`is-focus`) to an element, e.g. after a tab switch. Silent. */
  focus(node: HTMLElement | null): void;
  /** True while the settings drawer is open (screens should ignore background clicks then). */
  settingsOpen(): boolean;
  /**
   * Subscribe to the UI animation frame (dt seconds, t seconds). The shared rAF loop only runs while
   * there is at least one subscriber, so subscribe in show() and unsubscribe in hide().
   */
  frame(fn: (dt: number, t: number) => void): () => void;
  /** Register a CSS block once (idempotent per `key`). Use the tokens from kit/theme.ts. */
  addStyle(key: string, css: string): void;
  /** Reference-pixel size of the stage (at least 1280x720, or the phone references below). */
  stageSize(): { width: number; height: number };
  /** The touch layer (phone UI), when this build has one. Absent in older harnesses: always use `ctx.touch?.`. */
  readonly touch?: TouchUiOptions | null;
  /** Which stage layout is in use (also `data-layout` on `.sw-root`): standard, or a phone in landscape / portrait. */
  layoutKind?(): LayoutKind;
}

/** Every full-screen page implements this. UIRoot owns visibility (`hidden` attribute) and focus. */
export interface BaseScreen {
  /** Root element, class `sw-screen`. Interactive children must set pointer-events:auto (kit does). */
  readonly el: HTMLElement;
  /** Stop timers, rAF subscriptions and audio-ish side effects. UIRoot hides `el` itself. */
  hide(): void;
  /**
   * Called before the default directional/confirm handling. Return true to consume. Use it for
   * tab switching, carousels, 'morph', 'back' and the like.
   */
  onNav?(nav: UINav): boolean;
  /** Element to focus when the screen opens. */
  defaultFocus?(): HTMLElement | null;
  dispose(): void;
}

export interface TitleScreen extends BaseScreen { show(): void }
export interface LoadingScreen extends BaseScreen {
  show(progress01: number, label: string): void;
  /** Called repeatedly while already visible. */
  set(progress01: number, label: string): void;
}
export interface TrackSelectScreen extends BaseScreen { show(mode: GameMode): void }
export interface BoatSelectScreen extends BaseScreen {
  show(c: { mode: GameMode; trackId: PlayableTrackId; boat: BoatId; livery: number; courseLabel?: string }): void;
}
export interface PauseScreen extends BaseScreen {
  /** trip: a music-reactive course, so the music and trip panel shows too. */
  show(trip?: boolean): void;
}
export interface PhotoScreen extends BaseScreen {
  show(): void;
  /** True while the settings panel (not the free camera) owns the directional input. */
  readonly panelMode?: boolean;
}
export interface ResultsScreen extends BaseScreen {
  show(results: RaceResults, championship: ChampionshipView | null, records: { newLap: boolean; newTotal: boolean }): void;
  /** Online race: the arcade layout with rematch / lobby / leave buttons. */
  showNet(results: RaceResults, view: NetResultsView): void;
  /** Labels, enabling and the status line only: nothing is rebuilt or re-animated. */
  updateNet(view: NetResultsView): void;
}
export interface SettingsDrawer extends BaseScreen {
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

/** One piece of the racing HUD. Parts are absolutely positioned by their own CSS inside the HUD layer. */
export interface HudPart {
  readonly el: HTMLElement;
  /** A race is starting: rebuild anything that depends on the track (minimap geometry...), reset state. */
  start(layout: TrackLayout, spline: TrackSpline, mode: EventMode): void;
  /**
   * Called EVERY rendered frame while racing. Touch the DOM only when a displayed value changed
   * (use the cells in kit/dom.ts). No allocations.
   */
  update(m: HudModel, dt: number): void;
  dispose(): void;
}
export type HudPartFactory = (ctx: UIContext) => HudPart;
