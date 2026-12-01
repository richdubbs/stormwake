/**
 * The music-reactive course's one conductor: the live audio reading, the flash governor and the single set of trip
 * uniforms that sky, water, scenery and wakes read. Everything it drives is IN THE WORLD: nothing is drawn over the
 * screen, and the camera is the other courses' camera. Presentation only: nothing here reaches the simulation.
 * On every other course it does nothing and stays neutral.
 */
import type { TripAudioStatus, TripHudSource } from '../core/contracts';
import { BPM, songBeatAt } from '../core/beatClock';
import { FLASH_ATTACK_S, FlashGovernor } from '../core/flashSafety';
import { clamp } from '../core/math';
import { createTripFrame, zoneIndexAt, zoneWeights, type TripFrame, type TripSpec } from '../core/trip';
import { writeTripFrame } from '../audio/AudioReactive';
import { SOURCE_NOTICES } from '../audio/ExternalSources';
import { DmtDrive, createDmtAudio, createDmtState, type DmtState } from '../rendering/trip/dmt/drive';
import { DMT_ATTACK_S } from '../rendering/trip/dmt/noStrobe';
import { TripStage, createStageInput } from '../rendering/trip/stage';
import { resetTripCourse } from '../rendering/trip/TripCourse';
import { TripUniforms } from '../rendering/trip/TripUniforms';
import type { AudioSystem } from './modules';

/**
 * The course adds NOTHING to the camera: no extra boost FOV and no roll in the tube, so its camera is the one every
 * other course has. Both stay exported because App.ts still hands them to the camera rig's trip view; its owner can
 * delete that hook. They are constants: no setting or slider can raise them.
 */
export const TRIP_BOOST_FOV_DEG = 0;
export function tubeRollDeg(_branch: number, _s: number): number {
  return 0;
}

/** A beat's water-ripple kick falls back over about this long, s. */
const RIPPLE_DECAY_S = 0.18;
/**
 * Reduce Flashing (the player's own opt-in): world motion runs as at this Trip Intensity at most, and the beat swell
 * of the world keeps this share.
 */
export const REDUCE_DMT_INTENSITY = 0.25;
export const REDUCE_DMT_PULSE = 0.18;
/** The followed boat "teleports" (reset, a new subject) when it moves further than this between frames, m. */
const JUMP_M = 60;

/** What the trip visuals need of the boat the camera follows. A TrackSample satisfies it. */
export interface TripFocus {
  readonly branch: number;
  readonly s: number;
  readonly u: number;
  readonly mainS: number;
}

export interface TripTick {
  /** The interpolated sim time of the frame being drawn, s. */
  time: number;
  /** A simulation is moving on screen (race or attract, not paused): bar downbeats and prisms may happen. */
  running: boolean;
  /** The player's Hydro Boost is burning. */
  boosting: boolean;
  /** The followed boat, for zones and portals; null keeps the last zone. */
  focus: TripFocus | null;
  /** Sim time of The Drop's impact while it is falling, else -1. */
  dropAt: number;
}

export type TripAudio = Pick<AudioSystem, 'ready' | 'context' | 'readReactive' | 'sourceStatus' | 'setMusicMuted'>;

export class TripDirector {
  readonly uniforms = new TripUniforms();
  readonly governor = new FlashGovernor();
  /** The one TripFrame; frame.effects is the governor's output object. */
  readonly frame: TripFrame = createTripFrame();
  /** The DMT pattern drive: flow, zoom, spin, hue, morph and the beat swell of every course surface. */
  readonly drive = new DmtDrive();
  /** The course events the world reacts to: the superjump, the splashdown and The Drop. */
  readonly stage = new TripStage();
  /** What the trip HUD, DROP IN and pause panel read every frame. */
  readonly hudSource: TripHudSource;

  private spec: TripSpec | null = null;
  private lapLength = 1;
  private musicMuted = false;
  private beats = 0;
  private beat = -1;
  private readonly dmtAudio = createDmtAudio();
  private readonly surface: DmtState = createDmtState();
  private readonly stageInput = createStageInput();
  private zone = -1;
  private prevBranch = -1;
  private prevS = 0;
  private noticeVersion = -1;
  private readonly status: TripAudioStatus = { source: 'builtin', muted: false, locked: true, micBlocked: undefined };

  constructor(private readonly audio: TripAudio) {
    this.frame.effects = this.governor.out;
    this.hudSource = {
      bands: this.frame.bands,
      status: () => {
        const source = audio.sourceStatus();
        const status = this.status;
        status.source = source.kind;
        status.muted = this.musicMuted;
        status.locked = !audio.ready || (audio.context as AudioContext | null)?.state !== 'running';
        status.micBlocked = source.micBlocked ?? undefined;
        return status;
      },
      requestHudFlash: (strength) => this.governor.request('hud', strength),
    };
  }

  /** True while the music-reactive course is on screen. */
  get active(): boolean { return this.spec !== null; }
  get muted(): boolean { return this.musicMuted; }

  toggleMute(): void {
    this.musicMuted = !this.musicMuted;
    this.audio.setMusicMuted(this.musicMuted);
  }

  setIntensity(intensity: number): void {
    this.governor.setOptions({ intensity });
  }

  setReduce(reduce: boolean): void {
    this.governor.setOptions({ reduce });
  }

  /** Call when a course goes on screen (null for every other course and the dry dock). Behind a loading step only. */
  setCourse(spec: TripSpec | null, lapLength: number): void {
    this.lapLength = lapLength > 0 ? lapLength : 1;
    if (spec === this.spec) return;
    this.spec = spec;
    this.reset();
  }

  /** Hard reset to neutral. Behind a loading screen only (a new race or course). */
  reset(): void {
    this.governor.reset();
    this.uniforms.reset();
    this.drive.reset();
    this.stage.reset();
    resetTripCourse(this.uniforms.course);
    this.uniforms.dmt.write(this.drive.out);
    this.uniforms.uSplash.value = 0;
    this.uniforms.uDrop.value = 0;
    this.beat = -1;
    this.zone = -1;
    this.prevBranch = -1;
    this.frame.rippleKick = 0;
    this.frame.boost = 0;
  }

  /** Pause, finish, leaving a race: call once; everything eases to neutral. */
  release(): void {
    this.governor.release();
  }

  /** The player's Hydro Boost ignited. */
  ignite(): void {
    if (this.spec) this.governor.request('boost');
  }

  /** The Drop hit the water. */
  drop(): void {
    if (!this.spec) return;
    this.governor.request('drop');
    this.stage.dropHit();
  }

  /**
   * A new message about the player's audio source (the microphone's privacy note, a refused file or microphone), once
   * each. The note about a playing file is left out: the soundtrack panel already shows it.
   */
  takeNotice(): string | null {
    if (!this.spec) return null;
    const source = this.audio.sourceStatus();
    if (source.version === this.noticeVersion) return null;
    this.noticeVersion = source.version;
    return source.notice === SOURCE_NOTICES.fileActive ? null : source.notice;
  }

  /**
   * Once per rendered frame in every state while the course is on screen, BEFORE the renderer's update (the sky reads
   * the uniforms there). `dt` is render time and keeps running while paused. Allocates nothing.
   */
  update(dt: number, tick: Readonly<TripTick>): void {
    const spec = this.spec;
    if (!spec) return;
    const { frame, governor } = this;
    const reading = this.audio.readReactive(dt, tick.time);
    writeTripFrame(reading, frame);
    if (reading.beats !== this.beats) {
      this.beats = reading.beats;
      frame.sparkSeed += 1;
      frame.rippleKick = 1;
    } else if (dt > 0) {
      frame.rippleKick *= Math.exp(-dt / RIPPLE_DECAY_S);
    }
    frame.songBeat = songBeatAt(tick.time);

    governor.setBoost(tick.running && tick.boosting ? 1 : 0);
    governor.setDropDue(tick.running && tick.dropAt >= 0 ? tick.dropAt - tick.time : Infinity);
    governor.setReactive(tick.running ? clamp((frame.bass - 0.5) * 2, -1, 1) : 0);
    if (tick.running) {
      // every beat swells, asked for early enough that the top of the swell lands on the beat
      const beat = Math.floor(songBeatAt(tick.time + FLASH_ATTACK_S));
      if (beat !== this.beat) {
        this.beat = beat;
        if (beat >= 0) governor.request('beat');
      }
    }

    const focus = tick.focus;
    if (focus) {
      zoneWeights(focus.mainS, spec.zones, spec.blendM, this.lapLength, frame.zone);
      const zone = zoneIndexAt(focus.mainS, spec.zones, this.lapLength);
      const moved = focus.s - this.prevS;
      const continuous = focus.branch === this.prevBranch && Math.abs(moved) < JUMP_M;
      if (tick.running) {
        if (zone !== this.zone && this.zone >= 0 && continuous) governor.triggerPrism();
        if (continuous && moved > 0) {
          const portals = spec.portals;
          for (let i = 0; i < portals.length; i++) {
            const p = portals[i]!;
            if (p.branch !== focus.branch || this.prevS >= p.s || focus.s < p.s) continue;
            if (Math.abs(focus.u - p.u) <= p.radius) governor.triggerPrism();
          }
        }
      }
      this.zone = zone;
      this.prevBranch = focus.branch;
      this.prevS = focus.s;
    }

    governor.update(dt);
    frame.boost = governor.boostLevel;
    frame.intensity = governor.intensity;
    frame.reduce = governor.reduce;
    this.uniforms.write(frame);
    this.trip(dt, tick);
  }

  /**
   * The DMT side of the frame: one drive for every world surface, and the course events on top (the superjump's open
   * sky, the splashdown bloom and The Drop's face). The beat swell comes from the race clock only, so live audio
   * shapes the patterns but can never add a pulse.
   */
  private trip(dt: number, tick: Readonly<TripTick>): void {
    const { frame, governor, dmtAudio, surface } = this;
    const reduce = governor.reduce;
    dmtAudio.bass = frame.bass;
    dmtAudio.mids = frame.mids;
    dmtAudio.highs = frame.highs;
    dmtAudio.beat = 0;
    dmtAudio.songBeat = tick.running ? songBeatAt(tick.time + DMT_ATTACK_S) : null;
    dmtAudio.bpm = BPM;
    dmtAudio.boost = governor.boostLevel;
    dmtAudio.intensity = reduce ? Math.min(REDUCE_DMT_INTENSITY, governor.intensity) : governor.intensity;
    Object.assign(surface, this.drive.update(dt, dmtAudio));
    if (reduce) surface.pulse *= REDUCE_DMT_PULSE;
    this.uniforms.dmt.write(surface);

    const course = this.uniforms.course;
    const focus = tick.focus;
    if (focus) {
      course.focusBranch = focus.branch;
      course.focusS = focus.s;
      course.focusMainS = focus.mainS;
    }
    const stage = this.stage;
    // paused or finished, the world holds the shape it has
    if (tick.running) {
      const input = this.stageInput;
      const player = course.player;
      input.mainS = course.focusMainS;
      input.lapLength = this.lapLength;
      input.airborne = player.present && player.airborne;
      input.airTime = player.airTime;
      input.impactIn = course.impactIn;
      stage.update(dt, input);
    }
    course.immersion = stage.immersion;
    course.active = true;
    this.uniforms.uSplash.value = stage.splash;
    this.uniforms.uDrop.value = stage.drop;
  }
}
