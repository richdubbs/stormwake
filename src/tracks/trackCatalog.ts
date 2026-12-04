/** Metadata, water optics, atmosphere and waves for every track: the five of spec section 6, then SYNESTHESIA RAPIDS. */
import type { EnvironmentSpec, PlayableTrackId, TrackId, WaterOptics, WaveSetSpec } from '../core/types';
import { SYNESTHESIA_WAVES } from './layouts/synesthesia';

export interface TrackCatalogEntry {
  id: TrackId;
  index: number;
  name: string;
  subtitle: string;
  tier: string;
  stars: 1 | 2 | 3 | 4;
  lengthM: number;
  laps: number;
  parTime: string;
  /**
   * The one switch that opens a course to players. False: no menu, tour, quick or random pick, online room or lobby
   * starts it, and the title screen does not name it. Its card stays on the course select, locked.
   */
  playable: boolean;
  /**
   * The course has shipped: while `playable` is false its card reads CLOSED FOR NOW (not COMING SOON), and the shared
   * course tests still run on it. Says nothing while the course is open, so re-opening it is `playable` alone.
   */
  released?: true;
  weather: string;
  biome: string;
  opticsSummary: string;
  hazards: string;
  highlights: string[];
  card: { sky: string; horizon: string; water: string; accent: string }; // procedural banner palette
  optics: WaterOptics;
  environment: EnvironmentSpec;
  waves: WaveSetSpec;
  /** 'acid': the course has its own beat-locked soundtrack (audio setSoundtrack). Absent: the arcade music. */
  soundtrack?: 'acid';
  /** Boat select leads to the DROP IN screen before loading. */
  dropIn?: boolean;
  /** 'trip': the music-reactive water (WaterSystemOptions.surfaceStyle). */
  waterStyle?: 'trip';
}

export const TRACKS: readonly TrackCatalogEntry[] = [
  {
    id: 'solaris', index: 1, name: 'SOLARIS COVE', subtitle: 'Sun-Drenched Aegean Archipelago & Sunken Colonnade',
    tier: 'Tier 1 — Coastal Showcase', stars: 1, lengthM: 4150, laps: 3, parTime: '2:35', playable: true,
    weather: 'Golden late afternoon · 11 m/s breeze', biome: 'Aegean limestone coast',
    opticsSummary: 'Crystal turquoise · caustics to 14 m',
    hazards: 'Lap 2 cargo-barge drop and radial tsunami; 45 m waterfall plunge',
    highlights: ['Sunken Colonnade', 'Grotto Vault shortcut', 'Barge Drop', 'Cliffside Spillway Plunge'],
    card: { sky: '#3f8fd9', horizon: '#ffd9a0', water: '#00bfb4', accent: '#fff0d4' },
    optics: {
      extinction: [0.42, 0.06, 0.03], inscatter: [0.03, 0.16, 0.22], sssColor: '#2bffdc', sssIntensity: 1.35,
      shallowColor: '#00d4c8', deepColor: '#032a5c', foamColor: '#f4fbff', causticStrength: 1, causticDepth: 14,
    },
    environment: {
      sunElevationDeg: 23, sunAzimuthDeg: 145, sunColor: '#ffe6bd', sunIntensity: 4.3,
      sky: { turbidity: 3.5, rayleigh: 1.65, mieCoefficient: 0.0045, mieDirectionalG: 0.82 },
      storm: false, skyTint: '#6fb2ea', ambientColor: '#acd0ee', ambientIntensity: 0.95,
      fogColor: '#b2d8e6', fogNear: 340, fogFar: 3200, fogHeightDensity: 0.0025, exposure: 0.96,
      bloom: { threshold: 0.92, strength: 0.48, radius: 0.52 },
      grade: { saturation: 1.12, contrast: 1.05, tint: '#fff1de' }, rain: 0, lightning: false, godRays: 0.7,
    },
    waves: { windDirDeg: 35, windSpeed: 11, swellAmp: 0.85, chopAmp: 0.38, choppiness: 1.15, seed: 1101 },
  },
  {
    id: 'ironvale', index: 2, name: 'IRONVALE SPILLWAY', subtitle: 'Storm-Lashed Megastructure Hydroelectric Dam & Flooded Canyon',
    tier: 'Tier 2 — Industrial Storm Gauntlet', stars: 2, lengthM: 4680, laps: 3, parTime: '2:50', playable: true,
    weather: 'Category-4 storm twilight · 22 m/s gale', biome: 'Brutalist dam and iron gorge',
    opticsSummary: 'Dark slate-emerald · aerated jade rapids',
    hazards: 'Lap 2 rail-bridge collapse and tidal bore; fuel drums in the outflow',
    highlights: ['Turbine Intake Tunnel', '70 m Mega-Spillway', 'Floodgate Sluice #4', 'Vortex Lift'],
    card: { sky: '#162238', horizon: '#6a87a6', water: '#10404a', accent: '#ffa42e' },
    optics: {
      extinction: [0.55, 0.28, 0.35], inscatter: [0.02, 0.07, 0.08], sssColor: '#38a89a', sssIntensity: 0.95,
      shallowColor: '#5cc8b8', deepColor: '#071a21', foamColor: '#cfe0e4', causticStrength: 0.15, causticDepth: 6,
    },
    environment: {
      sunElevationDeg: 6, sunAzimuthDeg: 250, sunColor: '#a3bbdc', sunIntensity: 1.45,
      sky: { turbidity: 12, rayleigh: 0.6, mieCoefficient: 0.02, mieDirectionalG: 0.7 },
      storm: true, skyTint: '#22324a', ambientColor: '#6785a4', ambientIntensity: 1.82,
      fogColor: '#2c4053', fogNear: 100, fogFar: 1600, fogHeightDensity: 0.0056, exposure: 1.15,
      bloom: { threshold: 0.9, strength: 0.6, radius: 0.55 },
      grade: { saturation: 1.02, contrast: 1.09, tint: '#e2ecff' }, rain: 1, lightning: true, godRays: 0.25,
    },
    waves: { windDirDeg: 190, windSpeed: 22, swellAmp: 1.65, chopAmp: 0.78, choppiness: 1.48, seed: 2202 },
  },
  {
    id: 'frostmaw', index: 3, name: 'FROSTMAW FJORD', subtitle: 'Sub-Zero Glacial Trench & Aurora Ice Cavern',
    tier: 'Tier 2/3 — Arctic Technical', stars: 3, lengthM: 4900, laps: 3, parTime: '3:13', playable: true,
    weather: 'Polar twilight · aurora borealis', biome: '160 m blue glacier fjord',
    opticsSummary: 'Black-cobalt meltwater · icy cyan scatter',
    hazards: 'Calving-glacier avalanche on Lap 2; brash ice; a cutting nuclear icebreaker',
    highlights: ['Nuclear Icebreaker', 'Calving Glacier', 'Geothermal Ice-Bridge Vault'],
    card: { sky: '#0a1030', horizon: '#3ce6a8', water: '#07213f', accent: '#4cf2ff' },
    optics: {
      extinction: [0.5, 0.2, 0.1], inscatter: [0.006, 0.028, 0.068], sssColor: '#3aa9c8', sssIntensity: 0.75,
      shallowColor: '#2a7590', deepColor: '#020a1a', foamColor: '#eafcff', causticStrength: 0.25, causticDepth: 8,
      // (several corners bank down below sea level: without this the horizon sheet covers their low side)
      sinkBankedSea: true,
    },
    environment: {
      sunElevationDeg: 4, sunAzimuthDeg: 200, sunColor: '#d6d2f4', sunIntensity: 1.28,
      sky: { turbidity: 2, rayleigh: 0.4, mieCoefficient: 0.002, mieDirectionalG: 0.8 },
      storm: false, skyTint: '#0a1030', ambientColor: '#7484ac', ambientIntensity: 1.2,
      fogColor: '#2c3756', fogNear: 220, fogFar: 2400, fogHeightDensity: 0.0026, exposure: 1.12,
      bloom: { threshold: 0.9, strength: 0.6, radius: 0.6 },
      grade: { saturation: 1.0, contrast: 1.08, tint: '#f1f3ff' }, rain: 0, lightning: false, godRays: 0.2,
    },
    waves: { windDirDeg: 90, windSpeed: 8, swellAmp: 0.6, chopAmp: 0.2, choppiness: 0.9, seed: 3303 },
  },
  {
    id: 'kowloon', index: 4, name: 'KOWLOON DELUGE', subtitle: 'Submerged Neon Megacity & Typhoon Canal Network',
    tier: 'Tier 3 — Urban Storm Chaos', stars: 3, lengthM: 5150, laps: 3, parTime: '3:29', playable: true,
    weather: 'Midnight Category-5 super-typhoon', biome: 'Flooded neon megacity',
    opticsSummary: 'Liquid-obsidian mirror soaked in neon',
    hazards: 'Lap 3 monorail collapse; scaffold canals; searchlights through the rain',
    highlights: ['Neon Boulevard', 'Flooded Metro Concourse', 'Freighter Deck Jump', 'Atrium Skylight'],
    card: { sky: '#0b0716', horizon: '#ff2ec4', water: '#0a0c14', accent: '#20f6ff' },
    optics: {
      extinction: [0.66, 0.42, 0.5], inscatter: [0.026, 0.034, 0.078], sssColor: '#8a3cff', sssIntensity: 0.6,
      shallowColor: '#2c3a5c', deepColor: '#050813', foamColor: '#868abf', causticStrength: 0, causticDepth: 2,
      // black water under neon: the storm's foam lies dim and in lanes along the current, never as pale patches over the route
      foamAmount: 0.7, foamBrightness: 1.15, foamStreaks: 0.85,
    },
    environment: {
      sunElevationDeg: -4, sunAzimuthDeg: 180, sunColor: '#7878c0', sunIntensity: 0.5,
      sky: { turbidity: 10, rayleigh: 0.3, mieCoefficient: 0.03, mieDirectionalG: 0.7 },
      storm: true, skyTint: '#0f0b20', ambientColor: '#544a86', ambientIntensity: 1.42,
      fogColor: '#1b1738', fogNear: 95, fogFar: 1200, fogHeightDensity: 0.0065, exposure: 1.16,
      bloom: { threshold: 0.85, strength: 0.75, radius: 0.6 },
      grade: { saturation: 1.15, contrast: 1.1, tint: '#f0e6ff' }, rain: 1, lightning: true, lightningSafe: true, lightningGain: 0.5, godRays: 0.3,
      // a pack's water at night hid the route: thinner, darker spray, and the course ahead of the boat cleared harder
      spray: { cover: 0.6, light: 0.6, clearing: 0.88 },
    },
    waves: { windDirDeg: 300, windSpeed: 24, swellAmp: 1.2, chopAmp: 0.7, choppiness: 1.4, seed: 4404 },
  },
  {
    id: 'caldera', index: 5, name: 'CALDERA ABYSS', subtitle: 'Erupting Volcanic Archipelago & Obsidian Sea-Basin',
    tier: 'Tier 4 — Expert Endgame Finale', stars: 4, lengthM: 5450, laps: 3, parTime: '3:15', playable: true,
    weather: 'Ember-choked volcanic twilight', biome: 'Basalt arches and magma falls',
    opticsSummary: 'Boiling emerald-obsidian · magma underlight',
    hazards: 'Erupting geysers; Lap 2 rig collapse and maelstrom; the Magma Falls Leap',
    highlights: ['Geyser Bay', 'Magma Tube Cavern', 'Whirlpool Slingshot', 'Magma Falls Leap'],
    card: { sky: '#1d1220', horizon: '#ff4500', water: '#0a2a22', accent: '#ffb347' },
    optics: {
      // dark glassy water, more obsidian than emerald: a lit green sea fought the ember sky and drowned the lava's own reflections
      extinction: [0.56, 0.23, 0.27], inscatter: [0.008, 0.028, 0.03], sssColor: '#25a890', sssIntensity: 0.72,
      // (foam a shade down: under this storm sky the plunge pool below the leap lay there as one white carpet)
      shallowColor: '#144a42', deepColor: '#03090b', foamColor: '#9cb0b2', causticStrength: 0.2, causticDepth: 5,
      // surf along these black shores and ramp flanks comes in patches: an even lace collar round every rock read as a doily
      shorePatchiness: 0.86,
      boilingPools: true,
      sheetFollowsBank: true,
      // the leap's cascade falls in tongues with green water between: one even sheet of streaks read as a pale wall
      fallTongues: 0.85,
    },
    environment: {
      sunElevationDeg: 9, sunAzimuthDeg: 270, sunColor: '#ffa062', sunIntensity: 2.3,
      sky: { turbidity: 18, rayleigh: 2.4, mieCoefficient: 0.05, mieDirectionalG: 0.75 },
      storm: true, skyTint: '#33202a', ambientColor: '#86667c', ambientIntensity: 1.55,
      fogColor: '#472a2c', fogNear: 150, fogFar: 2250, fogHeightDensity: 0.0032, exposure: 1.24,
      bloom: { threshold: 0.9, strength: 0.7, radius: 0.6 },
      grade: { saturation: 1.12, contrast: 1.06, tint: '#ffece0' }, rain: 0, lightning: false, lightningSafe: true, godRays: 0.14,
      particleLight: { sun: '#a8928a', ambient: '#4c556e' },
      // white water against this dark sky blots out the way ahead at the full veil
      // (and it is kept off the lens and thinned up the middle of the screen, where the way ahead is read)
      sprayVeil: { opacity: 0.44, size: 0.72, nearM: 11, cap: 0.061, stretch: 0.028, corridor: 0.7 },
    },
    waves: { windDirDeg: 140, windSpeed: 15, swellAmp: 1.1, chopAmp: 0.55, choppiness: 1.3, seed: 5505 },
  },
  {
    id: 'synesthesia', index: 6, name: 'SYNESTHESIA RAPIDS', subtitle: 'Music-Reactive Acid-Trip Theme-Park Ride',
    // CLOSED FOR NOW. To re-open it everywhere (menus, title line, online play), set `playable: true`: nothing else.
    // ('synesthesia' stays in the net protocol's TRACK_IDS, so online play offers it again with the flag.)
    tier: 'Bonus — Psychedelic Showcase', stars: 3, lengthM: 4866, laps: 3, parTime: '3:15', playable: false, released: true,
    weather: 'Perpetual nebula twilight · 150 BPM', biome: 'Impossible psychedelic river ride',
    opticsSummary: 'Oil-slick, mercury, stained glass, plasma',
    hazards: 'Bad-trip mines and drifting debris; Lap 2 bass-drop shockwave; nine hidden routes',
    highlights: ['Jellyfish Corkscrew', 'Swallowed by a Whale', 'Nine Hidden Routes', 'Ego-Death Superjump'],
    card: { sky: '#1b0638', horizon: '#ff4fd8', water: '#12d6c8', accent: '#ffe14d' },
    optics: {
      extinction: [0.35, 0.12, 0.05], inscatter: [0.1, 0.02, 0.18], sssColor: '#ff4fd8', sssIntensity: 1.2,
      shallowColor: '#35f0ff', deepColor: '#12032e', foamColor: '#b4cbe4', causticStrength: 0.8, causticDepth: 10,
    },
    environment: {
      sunElevationDeg: 55, sunAzimuthDeg: 150, sunColor: '#eed8ff', sunIntensity: 1.9,
      sky: { turbidity: 4, rayleigh: 1, mieCoefficient: 0.005, mieDirectionalG: 0.8 },
      storm: false, skyTint: '#2a0a4a', ambientColor: '#a99cf4', ambientIntensity: 1.05,
      fogColor: '#1c0b38', fogNear: 220, fogFar: 2200, fogHeightDensity: 0.003, exposure: 1.14,
      // never stronger than Solaris Cove's bloom: the world's own ceilings keep large surfaces under it
      bloom: { threshold: 0.95, strength: 0.4, radius: 0.45 },
      // The tint stays white: the grade runs after the course's red clamp.
      grade: { saturation: 1.1, contrast: 1.05, tint: '#ffffff' }, rain: 0, lightning: false, godRays: 0,
      skyStyle: 'nebula',
    },
    waves: SYNESTHESIA_WAVES,
    soundtrack: 'acid', dropIn: true, waterStyle: 'trip',
  },
];

export const TRACK_BY_ID = Object.fromEntries(TRACKS.map((t) => [t.id, t])) as Record<TrackId, TrackCatalogEntry>;

export const isPlayable = (id: TrackId): id is PlayableTrackId => TRACK_BY_ID[id].playable;

/** A shipped course that is switched off (`released` without `playable`), as against one that has not shipped yet. */
export const isClosedForNow = (t: Pick<TrackCatalogEntry, 'playable' | 'released'>): boolean => !t.playable && t.released === true;
