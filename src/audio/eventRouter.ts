import type { AnnouncerCue, MusicState } from '../core/types';
import type { GameEvent } from '../core/EventBus';
import type { SfxId } from './sfx/types';
import { ringSemitones, soundDelay } from './spatial';

/** What the router asks the audio engine to do. All methods must be allocation-free in the hot path. */
export interface RouterSink {
  now(): number;
  /** Play a sample. spatial=true positions it at (x,y,z); `delay` is seconds (speed-of-sound lag). */
  sfx(id: SfxId, gain: number, rate: number, spatial: boolean, x: number, y: number, z: number, delay: number): void;
  cue(cue: AnnouncerCue): void;
  /** Splashdown / hull slam on a boat (drives the engine voice's sub thump + rpm dip). */
  slam(boat: number, energy: number): void;
  /** Automatic music transitions that the audio system owns (final lap). */
  music(state: MusicState): void;
  distance(x: number, y: number, z: number): number;
  /** Racers in the player's event, the player included; 0 = not known. Used when a finish event does not say. */
  fieldSize?(): number;
}

/** How a callout of a new hidden-route find begins (ui/hud/partsALogic SECRET_FOUND; a test holds the two equal). */
export const SECRET_CALLOUT_PREFIX = 'SECRET FOUND';

const RIVAL_RANGE = 170; // m: farther rival one-shots are inaudible anyway
const WORLD_RANGE = 650;

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

/**
 * Maps every gameplay EventBus event to sounds and announcer cues. The player is boat id 0: things the
 * player does are centred (no panner); things rivals/the world do are spatial, culled by distance.
 */
export class EventRouter {
  private lastLand0 = -10;
  private lastCallout = -10;

  constructor(private readonly s: RouterSink) {}

  handle(e: GameEvent): void {
    const s = this.s;
    const player = e.boat === 0;
    const v = e.value;
    switch (e.type) {
      case 'slam': {
        if (player) {
          if (s.now() - this.lastLand0 < 0.25) break; // the landing already covers it
          if (v < 0.12) break;
          s.sfx(v > 0.5 ? 'slam_big' : 'slam_small', 0.45 + 0.55 * v, 1, false, 0, 0, 0, 0);
          if (v >= 0.25) s.slam(0, v * 0.7);
        } else if (this.near(e, RIVAL_RANGE) && v > 0.2) {
          s.sfx(v > 0.55 ? 'slam_big' : 'slam_small', 0.4 + 0.6 * v, 1, true, e.x, e.y, e.z, 0);
          if (v >= 0.35) s.slam(e.boat, v * 0.6);
        }
        break;
      }
      case 'launch': {
        const g = clamp(0.35 + v / 18, 0.35, 1);
        if (player) s.sfx('launch_whoosh', g, 1, false, 0, 0, 0, 0);
        else if (this.near(e, RIVAL_RANGE * 0.7)) s.sfx('launch_whoosh', g * 0.8, 1, true, e.x, e.y, e.z, 0);
        break;
      }
      case 'land': {
        const type = v >= 2 ? 2 : v >= 1 ? 1 : 0;
        const air = clamp(e.value2, 0, 4);
        const energy = clamp([0.4, 0.85, 1][type]! * (0.6 + 0.2 * air), 0.25, 1);
        const id: SfxId = type === 0 ? 'land_clean' : type === 1 ? 'land_heavy' : 'land_nosedive';
        if (player) {
          this.lastLand0 = s.now();
          s.sfx(id, 0.8 + 0.2 * energy, 1, false, 0, 0, 0, 0);
          s.slam(0, energy);
        } else if (this.near(e, RIVAL_RANGE)) {
          s.sfx(type === 0 ? 'slam_small' : 'slam_big', 0.5 + 0.5 * energy, 1, true, e.x, e.y, e.z, 0);
          s.slam(e.boat, energy * 0.8);
        }
        break;
      }
      case 'overdrive:on':
        if (player) s.cue('overdrive'); // the engine voice itself makes the sub-drop / clank / roar
        break;
      case 'vault': {
        const kind = v | 0;
        const id: SfxId = kind === 1 || kind === 3 ? 'vault_apex' : kind === 2 ? 'vault_dive' : 'vault_hop';
        const rate = kind === 3 ? 1.12 : kind === 4 ? 1.1 : 1;
        const g = kind === 4 ? 0.45 : 0.8;
        if (player) s.sfx(id, g, rate, false, 0, 0, 0, 0);
        else if (this.near(e, RIVAL_RANGE * 0.7)) s.sfx(id, g * 0.7, rate, true, e.x, e.y, e.z, 0);
        break;
      }
      case 'pickup': {
        if (!player) break;
        const k = v | 0;
        s.sfx(k === 2 ? 'pickup_gold' : k === 1 ? 'pickup_crimson' : 'pickup_blue', 1, 1, false, 0, 0, 0, 0);
        break;
      }
      case 'aegis': {
        const imp = clamp(v, 0.2, 1);
        if (e.boat === 0) { s.sfx('aegis_smash', 0.7 + 0.3 * imp, 1, false, 0, 0, 0, 0); s.cue('aegisSmash'); }
        else if (this.near(e, RIVAL_RANGE) || e.other === 0) {
          s.sfx('aegis_smash', 0.6 + 0.4 * imp, 1, e.other !== 0, e.x, e.y, e.z, 0);
        }
        break;
      }
      case 'collide:wall': {
        if (v < 0.04) break;
        const id: SfxId = v < 0.28 ? 'wall_scrape' : v < 0.6 ? 'wall_hit_soft' : 'wall_hit_hard';
        if (player) s.sfx(id, 0.4 + 0.6 * v, 1, false, 0, 0, 0, 0);
        else if (this.near(e, RIVAL_RANGE)) s.sfx(id, 0.4 + 0.6 * v, 1, true, e.x, e.y, e.z, 0);
        break;
      }
      case 'collide:boat': {
        if (v < 0.05) break;
        const centred = e.boat === 0 || e.other === 0;
        if (centred || this.near(e, RIVAL_RANGE)) s.sfx('boat_crunch', 0.4 + 0.6 * v, 1, !centred, e.x, e.y, e.z, 0);
        break;
      }
      case 'break': {
        const id: SfxId = v >= 1 ? 'break_shatter' : 'break_wood';
        if (player) s.sfx(id, 0.9, 1, false, 0, 0, 0, 0);
        else if (this.near(e, RIVAL_RANGE)) s.sfx(id, 0.9, 1, true, e.x, e.y, e.z, 0);
        break;
      }
      case 'explode': {
        const big = v >= 9;
        const d = s.distance(e.x, e.y, e.z);
        if (d < WORLD_RANGE) s.sfx(big ? 'explosion_big' : 'explosion_small', big ? 1 : 0.85, 1, true, e.x, e.y, e.z, d > 60 ? soundDelay(d) : 0);
        break;
      }
      case 'splash': {
        const d = s.distance(e.x, e.y, e.z);
        if (d < 450) s.sfx('splash_big', clamp(0.35 + v / 18, 0.35, 1), 1, true, e.x, e.y, e.z, d > 60 ? soundDelay(d) : 0);
        break;
      }
      case 'wakejump':
        if (player) s.sfx('wakejump', 0.8, 1, false, 0, 0, 0, 0);
        else if (this.near(e, RIVAL_RANGE * 0.7)) s.sfx('wakejump', 0.7, 1, true, e.x, e.y, e.z, 0);
        break;
      case 'megaair':
        if (player) s.cue('megaAir');
        break;
      case 'superstart': {
        if (!player) break;
        if (v >= 2) { s.sfx('superstart_whoosh', 1, 1, false, 0, 0, 0, 0); s.cue('superStart'); }
        else if (v >= 1) s.sfx('goodstart_ping', 1, 1, false, 0, 0, 0, 0);
        break;
      }
      case 'countdown': {
        const n = v | 0;
        if (n === 0) { s.sfx('beep_go', 1, 1, false, 0, 0, 0, 0); s.cue('go'); }
        else if (n >= 1 && n <= 3) {
          s.sfx('beep_count', 1, n === 3 ? 0.944 : n === 2 ? 1 : 1.059, false, 0, 0, 0, 0);
          s.cue(n === 3 ? 'three' : n === 2 ? 'two' : 'one');
        }
        break;
      }
      case 'race:start':
        s.sfx('start_horn', 1, 1, false, 0, 0, 0, 0);
        break;
      case 'checkpoint':
        if (player) { s.sfx('checkpoint_chime', 1, 1, false, 0, 0, 0, 0); s.cue('checkpoint'); }
        break;
      case 'lap':
        if (player) s.sfx('lap_chime', 1, 1, false, 0, 0, 0, 0);
        break;
      case 'finallap':
        if (player) {
          s.sfx('finallap_alert', 1, 1, false, 0, 0, 0, 0);
          s.cue('finalLap');
          s.music('final');
        }
        break;
      case 'finish':
        if (player) {
          s.sfx('finish_fanfare', 1, 1, false, 0, 0, 0, 0);
          // value = finishing position, 1-based; other = racers in the event, -1 when the sender does not say.
          // A solo event (slalom, gauntlet) has nobody to beat: its 1st position is not a FIRST PLACE.
          const racers = e.other >= 1 ? e.other : s.fieldSize?.() ?? 0;
          s.cue(racers !== 1 && Math.round(v) === 1 ? 'firstPlace' : 'raceOver');
        }
        break;
      case 'shortcut':
        if (player) { s.sfx('shortcut_chime', 1, 1, false, 0, 0, 0, 0); s.cue('secretShortcut'); }
        break;
      case 'secret':
        // One chime when the player is on a hidden route, whether or not it is new to the profile. The voice is kept for
        // a new find: it comes with its callout (below), which only a new find posts.
        if (player) s.sfx('shortcut_chime', 1, 1, false, 0, 0, 0, 0);
        break;
      case 'ring:pass': {
        if (!player) break;
        s.sfx('ring_chime', 1, Math.pow(2, ringSemitones(v) / 12), false, 0, 0, 0, 0);
        break;
      }
      case 'ring:miss':
        if (player) s.sfx('ring_miss', 1, 1, false, 0, 0, 0, 0);
        break;
      case 'catastrophe': {
        const d = s.distance(e.x, e.y, e.z);
        // The music-reactive course's drop is a musical hit, not a falling structure. Exact name only: 'Barge Drop'
        // is Solaris's. The trigger is centred: finallap_alert's panner reference distance would make it inaudible.
        if (e.text === 'The Drop') {
          if (v === 0) s.sfx('finallap_alert', 1, 0.7, false, 0, 0, 0, 0);
          else s.sfx('barge_impact', 1, 0.75, true, e.x, e.y, e.z, soundDelay(d));
          break;
        }
        const barge = /barge/i.test(e.text);
        if (v === 0) {
          // the trigger is the structure failing: a bridge screams; a barge only groans (lower, softer)
          s.sfx('bridge_shriek', barge ? 0.55 : 1, barge ? 0.72 : 1, true, e.x, e.y, e.z, soundDelay(d));
        } else {
          s.sfx(barge ? 'barge_impact' : 'bridge_collapse', 1, 1, true, e.x, e.y, e.z, soundDelay(d));
        }
        break;
      }
      case 'gate': {
        const d = s.distance(e.x, e.y, e.z);
        if (d < WORLD_RANGE) {
          s.sfx('klaxon_wail', 1, 1, true, e.x, e.y, e.z, 0);
          s.sfx(v >= 1 ? 'gate_open' : 'gate_close', 1, 1, true, e.x, e.y, e.z, 0.35);
        }
        break;
      }
      case 'lightning': {
        const i = clamp(v, 0, 1);
        // louder and sooner when the flash is intense (= closer)
        s.sfx(i > 0.6 ? 'thunder_close' : 'thunder_far', 0.5 + 0.5 * i, 1, false, 0, 0, 0, 0.25 + (1 - i) * 2.2);
        break;
      }
      case 'timeout':
        if (player) s.sfx('fail_buzzer', 1, 1, false, 0, 0, 0, 0);
        break;
      case 'reset':
        if (player) s.sfx('reset_zap', 1, 1, false, 0, 0, 0, 0);
        break;
      case 'race:over':
        if (v >= 1) s.cue('raceOver');
        break;
      case 'callout': {
        if (e.text.startsWith(SECRET_CALLOUT_PREFIX)) {
          // a new find (ui/hud/partsALogic SecretDiscovery): the chime already sounded; this is its voice, not a whoosh
          if (player) s.cue('secretShortcut');
          break;
        }
        const now = s.now();
        if (now - this.lastCallout < 0.15) break;
        this.lastCallout = now;
        const style = clamp(v | 0, 0, 3);
        s.sfx(('callout_' + style) as SfxId, 1, 1, false, 0, 0, 0, 0);
        break;
      }
      default:
        break;
    }
  }

  private near(e: GameEvent, range: number): boolean {
    return this.s.distance(e.x, e.y, e.z) < range;
  }
}
