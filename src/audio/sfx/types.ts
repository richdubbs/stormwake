/**
 * One-shot / loop sample catalog types. Every sample is *synthesised in code* at start-up by a pure
 * function (no files, no network, no Math.random) and uploaded to an AudioBuffer by the engine.
 *
 * Authoring rules for recipes (tonal.ts, physical.ts)
 *  - `render(sr)` is deterministic: seed any `Rng` with a constant.
 *  - Mono unless the id is listed as stereo below. Stereo = `channels.length === 2`.
 *  - Peak normalised to about -1.5 dBFS (0.85). The engine applies per-sound playback gain.
 *  - First/last 2 ms faded so nothing clicks. Loops must be seamless (`makeLoopable`).
 *  - Every sample finite (no NaN/Infinity). Keep render time modest: <= ~30 ms per second of audio
 *    on a desktop CPU. The engine renders the catalog in idle slices, so keep each call bounded.
 */
export interface RenderedSound {
  sampleRate: number;
  /** 1 (mono) or 2 (stereo) equal-length channels. */
  channels: Float32Array[];
}

export interface SfxRecipe {
  /** Nominal duration in seconds (for tests and scheduling); `render` should produce about this. */
  seconds: number;
  /** True when the sample is built to loop seamlessly. */
  loop?: boolean;
  render(sampleRate: number): RenderedSound;
}

/**
 * Tonal / electronic sounds (sfx/tonal.ts). Intended character in brackets. Durations are targets.
 *  ui_move       [soft rising tick, 60 ms]            ui_select [bright confirm blip pair, 160 ms]
 *  ui_back       [descending soft blip, 120 ms]        ui_lock   [heavy confirm: thunk + chord stab, 450 ms]
 *  ui_tick       [tiny dry click, 25 ms]
 *  beep_count    [countdown beep ~880 Hz square-ish, 220 ms]    beep_go [higher, longer, 1.1 kHz+octave, 650 ms]
 *  start_horn    [air-horn stack with slight detune + sub, 1.3 s]
 *  goodstart_ping [bright ping with shimmer, 500 ms]
 *  pickup_blue   [ascending harmonic synth chime, cyan/airy, 3-note arpeggio, 650 ms]
 *  pickup_crimson[lower, brassier, 4-note rising, 800 ms]  pickup_gold [glittering full sweep + sub swell, 1.4 s]
 *  checkpoint_chime [electrifying synth chime, two-tone + sparkle, 900 ms]
 *  lap_chime     [short bright two-note, 500 ms]       finallap_alert [urgent rising siren stab x2, 1.0 s]
 *  finish_fanfare[brass-synth fanfare over chord, 2.2 s] fail_buzzer [descending detuned buzzer, 1.4 s]
 *  ring_chime    [pure bell/marimba-like note at C5 (523 Hz); engine retunes it up a scale, 500 ms]
 *  ring_miss     [power-drain: pitch-dive zap + crimson buzz, 700 ms]
 *  shortcut_chime[mysterious ascending sweep + sparkle, 1.0 s]
 *  callout_0..3  [tiny HUD stingers: cyan, gold, crimson, white, ~220 ms each, quiet]
 *  reset_zap     [fade-snap: reverse sweep then blip, 450 ms]
 *  klaxon_wail   [MONO. Floodgate siren: two-tone rise/fall wail, 2.6 s, strong harmonics so it carries]
 */
export type TonalSfxId =
  | 'ui_move' | 'ui_select' | 'ui_back' | 'ui_lock' | 'ui_tick'
  | 'beep_count' | 'beep_go' | 'start_horn' | 'goodstart_ping'
  | 'pickup_blue' | 'pickup_crimson' | 'pickup_gold'
  | 'checkpoint_chime' | 'lap_chime' | 'finallap_alert' | 'finish_fanfare' | 'fail_buzzer'
  | 'ring_chime' | 'ring_miss' | 'shortcut_chime'
  | 'callout_0' | 'callout_1' | 'callout_2' | 'callout_3'
  | 'reset_zap' | 'klaxon_wail';

/**
 * Physical / noise-based sounds (sfx/physical.ts). All MONO unless marked (S).
 *  launch_whoosh [ramp launch: rising air + hull rattle fading, 900 ms]
 *  vault_hop [short water-jet burst, 350 ms]  vault_apex [bigger jets + compression thump, 700 ms]
 *  vault_dive [heavy dive-compress then rebound burst, 900 ms]
 *  land_clean (S) [crisp pressurised hiss + twin wing-spray arcs panned L/R, 900 ms]
 *  land_heavy (S) [belly-flop: sub-bass slam thud + radial crown splash, 1.3 s]
 *  land_nosedive (S) [bow buried: deep rumble + cascading drench, 1.8 s]
 *  slam_small [hull slap, 300 ms]  slam_big [deep thud + splash, 700 ms]
 *  wall_scrape [concrete/steel grind + sparks crackle, 700 ms]  wall_hit_soft [buoy/soft thud, 250 ms]
 *  wall_hit_hard [concrete crunch, 450 ms]  boat_crunch [fibreglass/steel collision, 500 ms]
 *  aegis_smash (S) [armoured ram: metal crash + shockwave + spark shower, 1.1 s]
 *  break_wood [plank splintering + clatter, 800 ms]  break_shatter [clean Aegis shatter: bigger, 1.0 s]
 *  explosion_small [fireball + water column, 1.4 s]
 *  explosion_big (S) [colossal fiery water-column detonation: sub 30-60 Hz boom, crackle, falling debris, 3.2 s]
 *  splash_big [scripted big splash, 1.2 s]  wakejump [wake-slap + whoosh, 700 ms]
 *  superstart_whoosh (S) [explosive forward hop: rocket whoosh + sub, 1.2 s]
 *  thunder_close (S) [crack then rolling rumble with cross-panned delay taps, 4.5 s]
 *  thunder_far (S) [distant rolling rumble, ping-pong tail, 5.5 s]
 *  bridge_shriek [deafening metallic shriek/groan, rising pitch, rivets popping, 3.6 s]
 *  bridge_collapse (S) [massive steel crash + splashdown boom + long water wash, 6.0 s]
 *  barge_impact (S) [heavy hull plunge + boom + wash, 4.0 s]
 *  barge_creak [the hanging barge straining: two heaves of stick-slip creak over a low hull groan, 2.2 s]
 *  gate_open / gate_close [hydraulic rumble + steel clank, 1.2 s each]
 *  loop_rain (S, loop) [dense rain on water, 8 s]   loop_wind [mono, loop, wind bed, 6 s]
 *  loop_waterfall [mono, loop, roaring cascade: low roar + broadband hiss, 7 s]
 *  loop_drips (S, loop) [sparse echoing tunnel drips, 6 s]
 *  ir_tunnel (S) [reverb impulse response of a long concrete tunnel, 2.8 s, decaying to silence]
 */
export type PhysicalSfxId =
  | 'launch_whoosh' | 'vault_hop' | 'vault_apex' | 'vault_dive'
  | 'land_clean' | 'land_heavy' | 'land_nosedive' | 'slam_small' | 'slam_big'
  | 'wall_scrape' | 'wall_hit_soft' | 'wall_hit_hard' | 'boat_crunch' | 'aegis_smash'
  | 'break_wood' | 'break_shatter' | 'explosion_small' | 'explosion_big' | 'splash_big' | 'wakejump'
  | 'superstart_whoosh' | 'thunder_close' | 'thunder_far' | 'bridge_shriek' | 'bridge_collapse'
  | 'barge_impact' | 'barge_creak' | 'gate_open' | 'gate_close'
  | 'loop_rain' | 'loop_wind' | 'loop_waterfall' | 'loop_drips' | 'ir_tunnel';

export type SfxId = TonalSfxId | PhysicalSfxId;
