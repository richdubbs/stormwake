/** The 10-craft roster (spec section 5.1 / 5.2, plus the Manta). Pure data: used by physics, meshes, UI, AI and audio. */
import type { BoatClass, BoatId, BoatSpec, HullKind, Livery } from '../core/types';

const livery = (
  name: string, primary: string, secondary: string, accent: string, glow: string,
  extra: Partial<Livery> = {},
): Livery => ({
  name, primary, secondary, accent, glow,
  metalness: 0.45, roughness: 0.28, flake: 0.35, iridescence: 0, ...extra,
});

export const CHAMPION_GOLD: Livery = livery(
  'Iridescent Gold Champion', '#d9a82c', '#fff1b8', '#6a3df0', '#ffd000',
  { metalness: 0.95, roughness: 0.18, flake: 0.8, iridescence: 1 },
);

const CLASS_FEEL: Record<BoatClass, { waveDamping: number; landingToleranceDeg: number; maxBankDeg: number }> = {
  novice: { waveDamping: 0.65, landingToleranceDeg: 19, maxBankDeg: 28 },
  pro: { waveDamping: 0.35, landingToleranceDeg: 14, maxBankDeg: 33 },
  expert: { waveDamping: 0.05, landingToleranceDeg: 14, maxBankDeg: 38 },
};

type Row = [
  BoatId, string, BoatClass, HullKind, number, number, number, number, number, number,
  number, number, number, string,
];

const make = (
  roster: number, row: Row, liveries: BoatSpec['liveries'], morph: string, blurb: string,
  unlockable = false,
): BoatSpec => {
  const [id, name, cls, hull, baseKt, overdriveKt, accel, handling, armor, boostEff,
    length, beam, mass, raceNumber] = row;
  return {
    id, roster, name, cls, hull, baseKt, overdriveKt, accel, handling, armor, boostEff,
    length, beam, mass, raceNumber, liveries, morph, blurb, unlockable, ...CLASS_FEEL[cls],
  };
};

export const BOATS: readonly BoatSpec[] = [
  make(1, ['valkyrie', 'VALKYRIE GT', 'novice', 'deepV', 136, 186, 7.5, 9.2, 7.8, 8.8, 8.4, 2.6, 2300, '07'], [
    livery('Pearl Cobalt', '#eef1f6', '#1f46c8', '#d4a93a', '#00e5ff', { flake: 0.5 }),
    livery('Crimson Pearl', '#f3ece6', '#b4122c', '#d4a93a', '#ff7a3c'),
    livery('Midnight Gold', '#101a33', '#e9edf5', '#d4a93a', '#7fd8ff'),
  ], 'Rear spoiler splits into twin swept aero-fins; flank intakes slide wide glowing cyan; twin exhaust nozzles telescope aft.',
  'Stepped deep-V offshore racer. Forgiving, planted and quick to learn.'),
  make(2, ['ironclad', 'IRONCLAD MK-IV', 'novice', 'cutter', 132, 182, 7.0, 8.5, 10.0, 8.2, 9.0, 3.0, 3300, '04'], [
    livery('Gunmetal Hazard', '#5c6470', '#ff6a13', '#1b1e23', '#ffb020', { metalness: 0.85, roughness: 0.38 }),
    livery('Arctic Interceptor', '#c9d2da', '#12365c', '#ff6a13', '#4cd2ff', { metalness: 0.8, roughness: 0.35 }),
    livery('Olive Warden', '#4a5236', '#e8c341', '#15170f', '#ffd24a', { metalness: 0.6, roughness: 0.45 }),
  ], 'Bow plates slide forward and lock into an illuminated Aegis Wedge Ram; twin dorsal turbine pods rise from the rear deck.',
  'Armoured intercept cutter. The heaviest thing on the water.'),
  make(3, ['sunrunner', 'SUNRUNNER', 'novice', 'sportV', 140, 190, 8.4, 9.0, 6.2, 9.0, 7.6, 2.4, 1900, '12'], [
    livery('Sunset Tangerine', '#ff7a1a', '#f6ead2', '#202226', '#ffb300', { flake: 0.7 }),
    livery('Lagoon Cream', '#12a7b5', '#f6ead2', '#202226', '#6dfff0'),
    livery('Magenta Dawn', '#e5326f', '#fbe7d6', '#2a1c2e', '#ff9ad5'),
  ], 'Gull-winglet sponsons pivot outward from mid-hull; the dorsal cowling splits open exposing a bright amber jet core.',
  'Featherweight twin-step sport V with the best boost economy in Novice.'),
  make(4, ['barracuda', 'BARRACUDA X', 'pro', 'canard', 152, 206, 8.6, 8.4, 7.2, 8.5, 8.8, 2.5, 2100, '17'], [
    livery('Electric Emerald', '#05885a', '#17191c', '#b6ff1a', '#b6ff1a', { metalness: 0.75, flake: 0.8 }),
    livery('Reef Violet', '#4a2aa8', '#17191c', '#35f2ff', '#35f2ff', { metalness: 0.75 }),
    livery('White Fang', '#e8ecef', '#17191c', '#ff3d2e', '#ff5a3c'),
  ], 'Canards angle down; the dorsal spine lifts on hydraulic struts exposing twin ramjet chambers and tall twin rudder fins.',
  'Twin-step canard interceptor. The balanced Pro benchmark.'),
  make(5, ['trident', 'TRIDENT ZERO', 'pro', 'tunnelCat', 156, 212, 8.2, 7.8, 8.0, 8.4, 9.4, 3.6, 2700, '09'], [
    livery('Crimson Mercury', '#b30e1f', '#c9ced6', '#d9a93a', '#ff4b2b', { metalness: 0.7, roughness: 0.14 }),
    livery('Sapphire Chrome', '#10329e', '#c9ced6', '#d9a93a', '#4aa8ff', { metalness: 0.7, roughness: 0.14 }),
    livery('Black Trident', '#101114', '#c9ced6', '#e0b341', '#ffd000', { metalness: 0.8, roughness: 0.2 }),
  ], 'Needle sponsons widen 0.55 m to expand the air tunnel; triple centre plasma nozzles lift vertically.',
  'Wide offshore tunnel catamaran riding its own ground-effect cushion.'),
  make(6, ['corsair', 'CORSAIR V12', 'pro', 'jetCutter', 154, 208, 9.0, 8.0, 7.5, 8.0, 9.2, 2.9, 2500, '22'], [
    livery('Obsidian Magma', '#0c0c0f', '#1b1b21', '#ff1f8f', '#ff1f8f', { metalness: 0.3, roughness: 0.55, flake: 0.1 }),
    livery('Obsidian Ember', '#0c0c0f', '#1b1b21', '#ff5a00', '#ff6a00', { metalness: 0.3, roughness: 0.55 }),
    livery('Ghost Slate', '#59616b', '#262b31', '#3dfcff', '#3dfcff', { metalness: 0.4, roughness: 0.5 }),
  ], 'Faceted rear panels fold open like thrust-vector petals; twin magenta-white plasma rings ignite with shock diamonds.',
  'Stealth-faceted jet cutter with the hardest launch in Pro.'),
  make(7, ['spectre', 'SPECTRE APEX', 'expert', 'outrigger', 166, 228, 9.4, 6.4, 5.5, 7.6, 9.0, 4.2, 1800, '01'], [
    livery('Mirror Chrome', '#dfe6ee', '#8894a3', '#00e5ff', '#9ffcff', { metalness: 1, roughness: 0.04, flake: 0 }),
    livery('Black Chrome', '#3a3f47', '#14161a', '#ff2a4b', '#ff5470', { metalness: 1, roughness: 0.07, flake: 0 }),
    livery('Rose Chrome', '#f0c4b4', '#a56a62', '#00ffc8', '#7dffe3', { metalness: 1, roughness: 0.07, flake: 0 }),
  ], 'Front sponsons flare and cant inward; the rear stabiliser rises on pistons; the central jet iris blossoms into white-cyan thrust.',
  'Three-point unlimited hydroplane. Twitchy, fragile and absurdly fast.'),
  make(8, ['kraken', 'KRAKEN-9', 'expert', 'cyberCat', 164, 224, 9.2, 6.8, 9.0, 7.4, 9.8, 4.0, 3100, '99'], [
    livery('Violet Hazard', '#25123f', '#f2c200', '#0e0b14', '#ff3b1f', { metalness: 0.85, roughness: 0.2, iridescence: 0.85 }),
    livery('Abyss Teal', '#07292e', '#f2c200', '#0e0b14', '#21ffd0', { metalness: 0.85, roughness: 0.2, iridescence: 0.7 }),
    livery('Bone Reaper', '#d8d2c4', '#8a0f17', '#14100f', '#ff3b1f'),
  ], 'Side jet nacelles swivel outward on heavy gantries with spinning intake blades and twin crimson-orange afterburners.',
  'Twin-turbine heavy cyber-cat. Violence with a hull around it.'),
  make(9, ['phantom', 'APEX PHANTOM', 'expert', 'hydrofoil', 170, 234, 9.8, 7.4, 6.8, 8.6, 9.0, 3.4, 1750, '00'], [
    livery('Champion Pearl', '#f4f3fb', '#d9a82c', '#d9a82c', '#ffd000', { metalness: 0.6, roughness: 0.12, iridescence: 0.7 }),
    livery('Eclipse Gold', '#17141f', '#d9a82c', '#f4f3fb', '#ffd000', { metalness: 0.7, roughness: 0.16, iridescence: 0.6 }),
    livery('Aurora', '#bfeee4', '#7b57d6', '#ffd000', '#8dffcf', { metalness: 0.6, roughness: 0.14, iridescence: 1 }),
  ], 'Swept-forward hydrofoil wings unfold from both flanks, lifting the craft above the chop.',
  'Experimental hydrofoil ground-effect prototype. Champions only.', true),
  // The Manta is open from the start. Computer rivals never draw it (game/rivals.ts).
  make(10, ['manta', 'MANTA', 'pro', 'canard', 153, 209, 8.5, 8.3, 7.6, 8.5, 8.0, 3.4, 2300, '10'], [
    livery('Abyss Teal', '#0f3b46', '#16c2b8', '#f2f4f7', '#38ffe0', { metalness: 0.4, roughness: 0.3, flake: 0.45, iridescence: 0.15 }),
    livery('Reef Coral', '#f1ece4', '#e4572e', '#20242c', '#ff8a5c', { flake: 0.4 }),
    livery('Night Violet', '#171426', '#6b4bd6', '#d9c27a', '#b58cff', { metalness: 0.5, roughness: 0.26, flake: 0.55, iridescence: 0.3 }),
  ], 'Both wingtips fold up into tall twin fins as the jets open wide.',
  'Wide manta-ray lifting body. Balanced, smooth and sure-footed.'),
];

export const BOAT_BY_ID: Readonly<Record<BoatId, BoatSpec>> = Object.fromEntries(
  BOATS.map((b) => [b.id, b]),
) as Record<BoatId, BoatSpec>;

export const RIVAL_NAMES: readonly string[] = [
  'Vance', 'Kurosawa', 'Novak', 'Reyes', 'Halvorsen', 'Chen', "D'Angelo", 'Morales',
  'Lindqvist', 'Sato', 'Mercer',
];
