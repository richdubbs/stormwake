import type { SfxId } from './types';

/** How the engine plays each sample. Gains are linear and tuned for a default mix; tune by ear here. */
export interface SfxMeta {
  /** 'ui' sounds survive pause and are not 3D. */
  bus: 'sfx' | 'ui';
  gain: number;
  /** Max overlapping instances of this id. */
  voices: number;
  /** Minimum seconds between two triggers of this id. */
  minGap: number;
  /** PannerNode refDistance for spatial ids (louder/bigger things carry further). */
  ref: number;
}

const m = (gain: number, voices = 3, minGap = 0.03, extra: Partial<SfxMeta> = {}): SfxMeta =>
  ({ bus: 'sfx', gain, voices, minGap, ref: 8, ...extra });
const ui = (gain: number): SfxMeta => ({ bus: 'ui', gain, voices: 4, minGap: 0.02, ref: 8 });
const sp = (gain: number, ref: number, voices = 3, minGap = 0.05): SfxMeta =>
  ({ bus: 'sfx', gain, voices, minGap, ref });

/**
 * Whether a sample is positioned in 3D is decided per trigger by the event router (world and rival
 * events are spatial through an HRTF panner, things the player does are centred); `ref` is the panner
 * reference distance used when it is spatial: bigger/louder things carry further.
 */
export const SFX_META: Record<SfxId, SfxMeta> = {
  ui_move: ui(1.19), ui_select: ui(1.3), ui_back: ui(1.07), ui_lock: ui(0.85), ui_tick: ui(0.38),
  beep_count: m(3.19, 2, 0.1), beep_go: m(2.04, 1, 0.1), start_horn: m(2.24, 1, 0.5), goodstart_ping: m(1.04, 1, 0.3),
  pickup_blue: m(1.41, 3, 0.05), pickup_crimson: m(2.19, 3, 0.05), pickup_gold: m(1.0, 2, 0.1),
  checkpoint_chime: m(1.09, 2, 0.2), lap_chime: m(1.17, 2, 0.3), finallap_alert: m(3.11, 1, 1), finish_fanfare: m(1.79, 1, 1),
  fail_buzzer: m(2.55, 1, 0.5), ring_chime: m(1.48, 4, 0.04), ring_miss: m(1.27, 2, 0.2), shortcut_chime: m(1.42, 2, 0.3),
  callout_0: m(0.47, 2, 0.15), callout_1: m(0.42, 2, 0.15), callout_2: m(0.75, 2, 0.15), callout_3: m(0.72, 2, 0.15),
  reset_zap: m(0.93, 1, 0.3), klaxon_wail: sp(0.99, 28, 3, 0.3),

  launch_whoosh: m(1.04, 2, 0.15), vault_hop: m(0.9, 2, 0.1), vault_apex: m(1.21, 2, 0.1), vault_dive: m(1.21, 2, 0.1),
  land_clean: m(2.19, 2, 0.1), land_heavy: m(2.87, 2, 0.1), land_nosedive: m(4.01, 2, 0.1),
  slam_small: m(1.01, 3, 0.05), slam_big: m(1.9, 2, 0.1),
  wall_scrape: m(0.86, 2, 0.12), wall_hit_soft: m(1.21, 3, 0.06), wall_hit_hard: m(1.57, 3, 0.06),
  boat_crunch: m(1.48, 3, 0.08), aegis_smash: m(2.28, 2, 0.1),
  break_wood: m(1.41, 3, 0.06), break_shatter: m(1.56, 3, 0.06),
  explosion_small: sp(1.71, 22, 3, 0.1), explosion_big: sp(3.52, 45, 3, 0.1),
  splash_big: sp(1.69, 18, 3, 0.1), wakejump: m(1.0, 2, 0.2), superstart_whoosh: m(2.15, 1, 0.5),
  thunder_close: m(2.13, 2, 0.5), thunder_far: m(2.41, 2, 0.5),
  bridge_shriek: sp(1.72, 60, 1, 1), bridge_collapse: sp(3.06, 90, 1, 1), barge_impact: sp(3.21, 70, 1, 1),
  barge_creak: sp(0.9, 40, 1, 2), // ambience: stays under the Lap-2 trigger groan at every distance
  gate_open: sp(1.38, 22, 2, 0.2), gate_close: sp(1.37, 22, 2, 0.2),
  loop_rain: m(0.4, 1, 0), loop_wind: m(0.4, 1, 0), loop_waterfall: sp(0.8, 30, 1, 0), loop_drips: m(0.4, 1, 0),
  ir_tunnel: m(1, 1, 0),
};
