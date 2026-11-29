import { PHYSICAL_SFX } from './physical';
import { TONAL_SFX } from './tonal';
import type { SfxId, SfxRecipe } from './types';

export const SFX_RECIPES: Record<SfxId, SfxRecipe> = { ...TONAL_SFX, ...PHYSICAL_SFX };

export const ALL_SFX_IDS = Object.keys(SFX_RECIPES) as SfxId[];

/** Rendered first (small, needed immediately: menus + countdown); the rest follows in the background. */
export const ESSENTIAL_SFX: readonly SfxId[] = [
  'ui_move', 'ui_select', 'ui_back', 'ui_lock', 'ui_tick', 'beep_count', 'beep_go', 'start_horn', 'goodstart_ping', 'ir_tunnel',
];

/** Samples whose pitch is musically meaningful: never randomised. */
const NO_VARY = /^(ui_|beep_|pickup_|ring_|checkpoint_|lap_|finallap_|finish_|fail_|shortcut_|callout_|reset_|klaxon_|start_horn|goodstart_)/;
export const varies = (id: SfxId): boolean => !NO_VARY.test(id);
