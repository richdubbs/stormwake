/**
 * THE MAIN-LINE SET PIECES of the ride (docs/tracks/synesthesia-ride-design.md, section 2), registered in one place.
 *
 * Six modules that dress stretches of the main loop the effect modules (canyon, whales, cathedral, vortex ...) do not: each
 * lives in its own file and is owned by one part. buildSynRide runs them in lap order and culls everything each one adds to
 * ctx.root by distance as one piece (interiors/kit.withRoomCulling), so a chase view pays only for what is near.
 *
 *   halfPipe.ts  the canyon's skirts over the half-pipe        jelly.ts   the corkscrew's jellyfish, veils and pods
 *   counter.ts   the ten-petal counter lotus in the lagoon     belly.ts   the whale's belly and heart
 *   tower.ts     the Bell Tower's stained glass                crypt.ts   the crypt and the tomb corridor
 *
 * Until a part has built its piece its file holds an empty module. A module keeps its exported name: this file imports it
 * by name. Pieces anchor on layouts/ride/landmarks.ts, never on hard-coded distances.
 *
 * THE THIN DECK OF THE TWO STACKS (buildSynStackDecks, below, built here and not by a part) is the seventh piece.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../../../../core/math';
import { createTrackSample } from '../../../../core/types';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { cullAsRoom, withRoomCulling } from '../interiors/kit';
import { twistAt } from '../skyRibbon';
import { AttrGrid, opaqueMaterial, span, synShared, type SynShared } from '../synKit';
import { stackDeckRanges } from '../terrainStyle';
import { buildSynBelly } from './belly';
import { buildSynCounter } from './counter';
import { buildSynCrypt } from './crypt';
import { buildSynHalfPipe } from './halfPipe';
import { buildSynJelly } from './jelly';
import { buildSynTower } from './tower';

// ───────────────────────────── the thin deck under the water that passes over itself ─────────────────────────────

/**
 * Two places of the lap pass over their own water 21 and 23 m up (stack corkscrewOverHalfPipe and naveOverTowerFoot), so the
 * generic terrain builds no floor under the upper water there (terrainStyle.stackDeckRanges) and skyRibbon.ts's deck, which
 * keeps out of every channel's clear volume, leaves a gap over the channel below. The upper water still needs a body to look up
 * at. This slab is the one thing the rule lets stand there: another channel's own deck, under ITS water, at most 5 m deep
 * (DECK_DEPTH_M leaves 0.2 m spare) and at most 2 m wider than the water (DECK_REACH_M). It is built only where the other deck
 * is missing (a quad that touches a blocked place or is next to one), 0.2 m under it, with the same material and attributes,
 * so over the rest of the upper channel nothing is doubled.
 *
 * IT IS BUILT ONLY WHEN `STACK_DECKS.on` IS TRUE, AND IT IS ON. The independent clearance test (tests/synesthesia-scenery.test.ts)
 * excuses "another channel's own deck" at a point within DECK_ALONG_M (2.2 m) along one of the upper channel's cross-sections, which it
 * samples every 2 m: on the outside of a bend (R80 corkscrew, R230 nave) those cross-sections fan out past 2.1 m apart, and with the
 * 1.05 m window that finds the water itself a few points of a slab that stands exactly where it should (95 lattice points of about
 * 7000 on the corkscrew stack, 100 of about 4600 on the nave's) were flagged. Without the slab the upper water has no body over 7 of 44
 * stations (corkscrew over half-pipe) and 9 of 15 (nave over the tower foot) that skyRibbon.ts's deck cannot cover; the rest is covered.
 */
export const STACK_DECKS = { on: true };
export const DECK_EDGE_DEPTH_M = 1.7;
export const DECK_BELLY_M = 2.9;
export const DECK_LOWER_M = 0.2;
export const DECK_REACH_M = 1.6;
/** Columns across the slab (-1 and 1 are its edges): the same eight as the other deck. */
const DECK_COLS = [-1, -0.9, -0.55, -0.2, 0.2, 0.55, 0.9, 1] as const;
/** Deepest the slab goes under the water at the centre of the channel, m (the clearance rule excuses 5). */
export const DECK_DEPTH_M = DECK_EDGE_DEPTH_M + DECK_BELLY_M + DECK_LOWER_M;

function deckMaterialOf(ctx: BuildContext, shared: SynShared): THREE.Material {
  const found: { material: THREE.Material | null } = { material: null };
  ctx.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!found.material && mesh.isMesh && (mesh.material as THREE.Material).name === 'syn:deck') found.material = mesh.material as THREE.Material;
  });
  // skyRibbon.ts builds the real one before this runs; a bare module list gets a plain dark slab instead
  return found.material ?? shared.own(opaqueMaterial('syn:stackDeck', true));
}

export const buildSynStackDecks: SceneryModule = (ctx) => {
  const ranges = stackDeckRanges();
  if (!STACK_DECKS.on || ranges.length === 0) return;
  const shared = synShared(ctx);
  const step = ctx.q.quality === 'ultra' ? 5 : ctx.q.quality === 'high' ? 6.5 : ctx.q.quality === 'medium' ? 10 : 13;
  const sample = createTrackSample();
  let material: THREE.Material | null = null;
  for (const range of ranges) {
    const stations = span(range.s0, range.s1, step);
    const cols = DECK_COLS.length;
    const at = stations.map((s) => {
      ctx.spline.sampleAt(0, s, 0, sample);
      return DECK_COLS.map((f) => {
        const u = f * (sample.halfWidth + DECK_REACH_M);
        const water = sample.cy + clamp(u, -sample.halfWidth, sample.halfWidth) * sample.bankTan;
        return [
          sample.cx + sample.rx * u, water - (DECK_EDGE_DEPTH_M + DECK_BELLY_M * (1 - f * f)) - DECK_LOWER_M, sample.cz + sample.rz * u,
        ] as const;
      });
    });
    // where the other deck (skyRibbon.ts) stops: any vertex in a channel's clear volume, with the same margin it used
    const blocked = at.map((row) => row.map((p) => shared.clear.blocked(p[0], p[1], p[2], 0.8)));
    const wanted = (r: number, c: number): boolean => {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) if (blocked[r + dr]?.[c + dc]) return true;
      }
      return false;
    };
    const grid = new AttrGrid([['aDeck', 3]]);
    grid.grid(
      stations.length, cols,
      (r, c, out) => {
        const p = at[r]![c]!;
        out[0] = p[0];
        out[1] = p[1];
        out[2] = p[2];
        return [DECK_COLS[c]!, stations[r]!, twistAt(stations[r]!)];
      },
      (r, c) => wanted(r, c),
    );
    const geometry = grid.build();
    if (!geometry) continue;
    material ??= deckMaterialOf(ctx, shared);
    // one stack is 170-450 m long and the two are 1.5 km apart: each is culled on its own
    const mesh = shared.addMesh(ctx, new THREE.Mesh(geometry, material), `syn:stackDeck:${range.id}`);
    cullAsRoom(ctx, [mesh], 360);
  }
};

// ───────────────────────────── the registry ─────────────────────────────

export interface RidePiece {
  readonly id: 'halfPipe' | 'jelly' | 'counter' | 'belly' | 'tower' | 'crypt' | 'stackDecks';
  readonly build: SceneryModule;
  /** How far from the piece's own bounding sphere it is still drawn, m. */
  readonly cullM: number;
}

/** In lap order of the stretch each dresses (the counter lotus stands at the start line). */
export const ridePieces: readonly RidePiece[] = [
  { id: 'counter', build: buildSynCounter, cullM: 450 },
  { id: 'halfPipe', build: buildSynHalfPipe, cullM: 400 },
  { id: 'jelly', build: buildSynJelly, cullM: 560 },
  { id: 'stackDecks', build: buildSynStackDecks, cullM: 360 },
  { id: 'belly', build: buildSynBelly, cullM: 360 },
  { id: 'tower', build: buildSynTower, cullM: 420 },
  { id: 'crypt', build: buildSynCrypt, cullM: 360 },
];

export const buildSynRide: SceneryModule = (ctx) => {
  for (const piece of ridePieces) withRoomCulling(ctx, () => piece.build(ctx), piece.cullM);
};

export { buildSynBelly, buildSynCounter, buildSynCrypt, buildSynHalfPipe, buildSynJelly, buildSynTower };
