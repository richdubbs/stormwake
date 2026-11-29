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
  ui_move: ui(0.55), ui_select: ui(0.65), ui_back: ui(0.55), ui_lock: ui(0.8), ui_tick: ui(0.4),
  beep_count: m(0.7, 2, 0.1), beep_go: m(0.8, 1, 0.1), start_horn: m(0.6, 1, 0.5), goodstart_ping: m(0.6, 1, 0.3),
  pickup_blue: m(0.7, 3, 0.05), pickup_crimson: m(0.75, 3, 0.05), pickup_gold: m(0.85, 2, 0.1),
  checkpoint_chime: m(0.75, 2, 0.2), lap_chime: m(0.7, 2, 0.3), finallap_alert: m(0.7, 1, 1), finish_fanfare: m(0.8, 1, 1),
  fail_buzzer: m(0.7, 1, 0.5), ring_chime: m(0.65, 4, 0.04), ring_miss: m(0.75, 2, 0.2), shortcut_chime: m(0.7, 2, 0.3),
  callout_0: m(0.28, 2, 0.15), callout_1: m(0.28, 2, 0.15), callout_2: m(0.28, 2, 0.15), callout_3: m(0.28, 2, 0.15),
  reset_zap: m(0.6, 1, 0.3), klaxon_wail: sp(0.8, 28, 3, 0.3),

  launch_whoosh: m(0.55, 2, 0.15), vault_hop: m(0.55, 2, 0.1), vault_apex: m(0.65, 2, 0.1), vault_dive: m(0.7, 2, 0.1),
  land_clean: m(0.7, 2, 0.1), land_heavy: m(0.85, 2, 0.1), land_nosedive: m(0.95, 2, 0.1),
  slam_small: m(0.55, 3, 0.05), slam_big: m(0.8, 2, 0.1),
  wall_scrape: m(0.5, 2, 0.12), wall_hit_soft: m(0.6, 3, 0.06), wall_hit_hard: m(0.75, 3, 0.06),
  boat_crunch: m(0.7, 3, 0.08), aegis_smash: m(0.85, 2, 0.1),
  break_wood: m(0.7, 3, 0.06), break_shatter: m(0.8, 3, 0.06),
  explosion_small: sp(0.85, 22, 3, 0.1), explosion_big: sp(1.0, 45, 3, 0.1),
  splash_big: sp(0.7, 18, 3, 0.1), wakejump: m(0.55, 2, 0.2), superstart_whoosh: m(0.75, 1, 0.5),
  thunder_close: m(0.9, 2, 0.5), thunder_far: m(0.8, 2, 0.5),
  bridge_shriek: sp(0.9, 60, 1, 1), bridge_collapse: sp(1.0, 90, 1, 1), barge_impact: sp(1.0, 70, 1, 1),
  gate_open: sp(0.75, 22, 2, 0.2), gate_close: sp(0.75, 22, 2, 0.2),
  loop_rain: m(0.4, 1, 0), loop_wind: m(0.4, 1, 0), loop_waterfall: sp(0.8, 30, 1, 0), loop_drips: m(0.4, 1, 0),
  ir_tunnel: m(1, 1, 0),
};
