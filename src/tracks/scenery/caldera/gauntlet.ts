/**
 * CALDERA ABYSS, BASALT ARCH GAUNTLET (SECTORS.basaltArchGauntlet: four terraces up out of the caldera, lane changes and wiggles):
 *
 *   - natural basalt arches over the channel (the bay's arch, buildArch): every crown at least 28 m over the HIGHEST water under it
 *     (the water is banked across the channel in the climbs)
 *   - curtains of jointed columns along the foot of both walls and crags on the crest; the paired stacks carry broken bridges
 *   - lava pouring from notches in the wall crests down into the water, each with a glowing splash pool, a light and steam
 *
 * The arches stand on the hard walls' rows: the abutments reach the channel's wall at 20 m over the water, so the passage under an
 * arch is the channel's own width (nothing narrows the line).
 */
import type { SceneryModule } from '../kit/types';
import { LavaSet } from './art/lava';
import { SECTORS, calderaS, site } from './common';
import { buildArch, buildCliffs, capPylonPairs, type ArchInfo, type CragInfo } from './geyserBay';
import { lavaFall, type FallInfo, type FallSpec } from './lavaFalls';
import { buildSprites, calderaFx, createSteamMaterial, ownedPart, shared, spriteMesh, type SpriteSeed } from './fxKit';
import { inMouth } from './clear';

/** Least clearance of a gauntlet arch's crown over the highest water under it (m). */
export const GAUNTLET_ARCH_CLEARANCE = 28;

export interface GauntletInfo { arches: ArchInfo[]; columns: number; spires: number; crags: CragInfo[]; falls: FallInfo[]; fallsSkipped: number }

let lastInfo: GauntletInfo | null = null;
/** What the last build made (tests). */
export const gauntletInfo = (): GauntletInfo | null => lastInfo;

/** The arches of the gauntlet: two on the lane change, three on the first weave, two on the last wiggle (real s). */
export function gauntletArchSites(): number[] {
  return [
    calderaS('gauntA', 0.28), calderaS('gauntA', 0.72),
    calderaS('gauntB', 0.14), calderaS('gauntB', 0.52), calderaS('gauntB', 0.9),
    calderaS('gauntC', 0.22), calderaS('gauntC', 0.7),
  ];
}

/** The cascades: alternate banks, one per ~150 m of the climb (real s). */
export function gauntletFallSpecs(): FallSpec[] {
  const sec = SECTORS.basaltArchGauntlet;
  const out: FallSpec[] = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    out.push({
      s: sec.s0 + 62 + ((sec.s1 - sec.s0 - 126) * i) / (n - 1),
      side: i % 2 === 0 ? 1 : -1,
      crest: 19, reach: 70, width: 3.6 + (i % 3) * 0.8, phase: i * 1.37,
    });
  }
  return out;
}

const STEAM_LOOK = { base: [1.8, 0.9, 0.5] as [number, number, number], top: [0.7, 0.64, 0.6] as [number, number, number], alpha: 0.24 };

export const gauntletModule: SceneryModule = (ctx) => {
  const fx = calderaFx(ctx);
  const sec = SECTORS.basaltArchGauntlet;
  const set = new LavaSet(ctx, 'gauntlet');
  // arches: the crown stands 20 + 16 m over the highest water of the cross-section
  const arches: ArchInfo[] = [];
  gauntletArchSites().forEach((s, i) => {
    const f = site(ctx, s, 0, 0);
    const base = Math.max(f.cy, site(ctx, s, -f.halfWidth, 0).y, site(ctx, s, f.halfWidth, 0).y);
    arches.push(buildArch(ctx, s, 20 + i, set, base));
  });
  capPylonPairs(ctx, sec.s0, sec.s1);

  // lava cascades first, so the column curtains leave them a clear face
  const rnd = ctx.rng('gaunt:falls');
  const steam: SpriteSeed[] = [];
  const falls: FallInfo[] = [];
  let skipped = 0;
  for (const spec of gauntletFallSpecs()) {
    // keep the cascades off the arches and out of the vault's doorway
    for (let k = 0; k < 4 && (arches.some((a) => Math.abs(a.s - spec.s) < 24) || inMouth(spec.s, spec.side, 24)); k++) spec.s += 22;
    if (inMouth(spec.s, spec.side, 20)) { skipped++; continue; }
    const info = lavaFall(ctx, set, spec, steam, rnd);
    if (info) falls.push(info); else skipped++;
  }
  const clear = [...arches.map((a) => a.s), ...falls.map((f) => f.s)];
  const { columns, spires, crags } = buildCliffs(ctx, sec.s0, sec.s1, clear, 'gaunt:cliffs');
  set.flush();
  if (steam.length > 0) {
    const geo = buildSprites(steam, 8);
    const mesh = spriteMesh(ctx, 'caldera:fallSteam', geo, shared(fx, 'steam:fallSea', () => createSteamMaterial(fx, STEAM_LOOK, 'caldera:fallSteam')), { renderOrder: 7, cullDist: 700 });
    ownedPart(ctx, [mesh], [geo]);
  }
  lastInfo = { arches, columns, spires, crags, falls, fallsSkipped: skipped };
};
