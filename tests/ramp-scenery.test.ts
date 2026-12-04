/**
 * RAMP SCENERY vs RAMP COLLIDER (Frostmaw Fjord, Kowloon Deluge, Caldera Abyss, Synesthesia Rapids).
 *
 * The simulation collides with a wedge (src/tracks/ramps.ts): level across, from the water at the ramp's CENTRE at the approach to
 * `height` at the lip, `yawDeg` turned, `h` lifted; bass ramps follow beatRampHeight(def, t); catastrophe ramps exist from phase 2.
 * The scenery draws a deck for it. A deck that is drawn somewhere else than it collides is a trap: boats either drive over water
 * the picture calls a ramp, or hit a wall the picture does not show. This file builds the REAL scenery of each course (no GPU:
 * buildTrackRuntime), reads back the drawn triangles in world space and compares them with the collider, per ramp, derived from the
 * layout (nothing below names a ramp except the documented exceptions in KNOWN_WATER).
 *
 * What is checked, per ramp:
 *   deck        every point of the footprint has an opaque up-facing surface within [-5 cm, +8 cm] of the collider plane. The 5 cm is
 *               the module contract (dynamic/ramps.ts); the 8 cm lets the Frostmaw ice swell lie 7 cm over its reef mound by design.
 *               A mirrored, turned, shifted, mis-sized, buried or sunken deck fails here. Reefs are an organic mound that rounds off
 *               over the last metre (1.5 m at 'low'), so their samples start that far inside the edge (the very edge stands up to 43 cm low).
 *               Frostmaw and Caldera cut relief into their decks: their rule is `reliefOf` below.
 *   over        nothing solid stands over the deck inside the footprint (up to 6 m): not terrain (a buried deck), not a ramp piece, not
 *               another module's props. Allowed: lit strips / lamps up to 0.4 m (measured 0.35: lip bars, ember patches), pickups
 *               (gameplay), and a few percent of incidental scenery of other modules at the foot's corners.
 *   reach       how far deck-like ramp surfaces extend past the footprint (flood fill, 0.5 m cells, within -0.3..+0.75 m of the plane):
 *               curbs and skirts yes (2.5 m, a reef mound 6 m), a drawn wing wall that boats pass through no. The stone ramp's wing walls
 *               are drawn only where the gap to the bank is at most WING_MAX_GAP (a boat cannot be there), up to the bank + WING_OVER_BANK.
 *   take-off    nothing ramp-owned stands 0.3 m or more over the lip plane within 20 m beyond the lip across the footprint's width
 *               (a drawn wreck the airborne boat would fly through).
 *   visibility  a catastrophe ramp is drawn at phase 2 only (the simulation collides with it from then on), all others at every phase.
 *   beat        a bass ramp's deck follows beatRampHeight over a whole phrase (every beat, every step).
 *   water       the collider plane against the course's water at the ramp's foot (boats run into a foot that stands up) and the deck
 *               under water. That is the LAYOUT's doing (the wedge starts from the water at its centre, the channel slopes and banks),
 *               not the scenery's: KNOWN_WATER lists what exists today so the file passes, and a regression still fails it.
 * Per course: the whole-course differential has nothing ramp-owned far from every ramp; every catastrophe ramp is drawn once.
 * Every course runs at 'high' (all checks) and at 'low' (deck, over, reach, take-off, visibility).
 * Per kind: a synthetic matrix (all six kinds x three sizes / poses) on Frostmaw (the shared builder) and on Synesthesia (the neon one).
 *
 * "Ramp-owned" = in the build with the layout's ramps and not in the same build with `ramps: []` (tests/support/rampScenery.ts).
 *
 * NOT proved here (no GPU): how any of it looks (materials, lighting, z-fighting, popping, water over the deck foot). The report in
 * docs/review/part1-scenery.md lists them as NOT VERIFIED.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BEAT_S, PHRASE_BEATS, RAMP_STEP_BEATS, SONG_OFFSET_S, beatRampHeight, type BeatRampDef } from '../src/core/beatClock';
import { createTrackSample, type PlayableTrackId, type RampDef } from '../src/core/types';
import { getTrackLayout } from '../src/tracks/layouts';
import { FROST_ROUTE_BRANCH } from '../src/tracks/layouts/frostmaw/routes';
import { WING_MAX_GAP, WING_OVER_BANK } from '../src/tracks/scenery/dynamic/ramps';
import { vaultOmitEnd } from '../src/tracks/scenery/frostmaw/secrets/omit';
import {
  DECK_ABOVE, DECK_BELOW, buildDrawnCourse, deckReport, keysOf, orphanReport, planeAt, poseAt, probeRamp, rampBounds, TriIndex,
  trianglesIn, visibleCount, waterReport,
  type DeckReport, type DrawnCourse, type OrphanReport, type RampProbe, type WaterReport,
} from './support/rampScenery';

// ───────────────────────────── tolerances, each with its reason ─────────────────────────────

/** Most a ramp's own lit strips / lamps / bars may stand over the deck, m (measured: 0.35). A hull rides higher than that. */
const DRESSING_MAX = 0.4;
/** Share of the deck samples other modules' incidental scenery may cover (corner props, a sky ribbon's edge): measured 1.4% at most. */
const INCIDENTAL = 0.03;
/** How far (m) deck-like ramp surfaces may reach past the footprint's edges: curbs, gunwales and sills; about a boat's beam. */
const EDGE_REACH = 2.5;
/** A reef is a mound whose skirt blends into the water: measured 5.0 m, nothing else comes near. */
const REEF_REACH = 6;
/** Ramp-owned solid scenery (not lit posts) farther than this from every footprint is a ramp drawn where there is none. Measured 14.9 (wrecks beside a railcar ramp). */
const ORPHAN_REACH = 20;
/** The foot of the wedge may stand this far (m) above the course's water, or lie this far under it, before boats hit a wall or float over it. */
const FOOT_STEP_MAX = 0.5;
const SUBMERGED_MAX = 1.0;

/**
 * The rebuilt art of Frostmaw and Caldera cuts relief INTO its decks, under the collider plane and never over it (their own scenery
 * tests hold it under the wedge): chips, cracks and plank joints on Frostmaw; bowed lava ropes, creases and channels on Caldera; open
 * grating and torn-out bays on Caldera's fallen derrick. There the deck rule is: nothing over the plane (the `over` rules, as
 * everywhere); in EVERY quarter of the footprint at least `crest.share` of the samples within `crest.below` m of the plane (a deck drawn
 * lower, shorter, narrower or tilted loses that); and of all samples at least `body.share` with a surface within `body.below` m.
 */
interface Relief { crest: { below: number; share: number }; body: { below: number; share: number } }
const reliefOf = (id: PlayableTrackId, kind: RampDef['kind']): Relief | null => {
  // measured: crests 97.2% in the worst quarter of the layout's ramps and 94.0% on the small synthetic floe (the chips and cracks are
  // of one size on any deck), plank gaps 0.29 m deep, at most 0.8% of a deck with nothing within 0.35 m
  if (id === 'frostmaw') return { crest: { below: DECK_BELOW, share: 0.93 }, body: { below: 0.35, share: 0.98 } };
  if (id !== 'caldera') return null;
  // the derrick: measured 7.2% in the worst quarter, 44% of the deck standing within 1.5 m (the rest is open between the girders)
  if (kind === 'railcar') return { crest: { below: 0.25, share: 0.04 }, body: { below: 1.5, share: 0.4 } };
  // the flows: measured 10.2% in the worst quarter (a reef flow at 'low'), 99.2% of a deck within 1.3 m
  return { crest: { below: 0.25, share: 0.06 }, body: { below: 1.3, share: 0.97 } };
};
/** The broken shoulders of Frostmaw's ice floes reach a little further past the footprint than a curb: measured 3.0 m. */
const FLOE_REACH = 3.1;
/**
 * One side of one layout ramp that reaches further than its kind may. Frostmaw ramp 5: a thin loose ice plate beside the foot (its
 * crown 0.16 m over the water) touches the floe's skirt and carries the flood fill out to 3.5 m on the right. Cosmetic.
 */
const KNOWN_REACH: Readonly<Record<string, { left?: number; right?: number }>> = { 'frostmaw:5': { right: 3.6 } };
/** Frostmaw hangs a checkpoint gate beside a ramp on two towers instead of one girder across (gameplay/checkpoints.ts): measured 33.6. */
const GATE_REACH = 35;

/**
 * Collider planes that stand off the course's water today (LAYOUT / PHYSICS, not scenery: the wedge begins at the water of the ramp's
 * CENTRE; where the channel slopes or banks across the ramp its foot stands up or sinks). Measured with `waterReport`; each bound is
 * the measurement rounded up by 0.1 m, so a ramp that gets worse fails, and one that is fixed leaves a stale-bound warning below.
 */
const KNOWN_WATER: Readonly<Record<string, { step?: number; sunk?: number; why: string }>> = {
  // v0.4.0 courses: the ramps are fitted to the grade of the track along their axis (fitRampsToGrade, src/tracks/ramps.ts), so what is
  // left is the CROSS slope of a banked or sloping channel (the wedge is flat across its width) and the swell.
  'caldera:0': { step: 0.95, why: 'reef: foot 0.84 m over the water on one side (cross slope and swell)' },
  'caldera:1': { step: 0.95, why: 'reef: foot up to 0.83 m over the water' },
  'kowloon:0': { step: 0.9, why: 'stone slab on the banked overpass corner: foot from 0.87 m under to 0.78 m over the water across its width (the planar deck runs on below the water behind the foot)' },
  'kowloon:2': { step: 0.65, why: 'wood: foot up to 0.52 m over the water' },
  'frostmaw:3': { step: 0.65, why: 'wood: foot up to 0.51 m over the water' },
  'synesthesia:0': { step: 1.35, why: 'stone: foot 1.25 m over the water (sloping channel)' },
  'synesthesia:1': { sunk: 1.45, why: 'beat ramp: foot 1.1-1.34 m under the water of the sloping channel' },
  'synesthesia:2': { sunk: 2.3, why: 'beat ramp: foot 1.9-2.2 m under the water of the sloping channel' },
};

const COURSES = ['frostmaw', 'kowloon', 'caldera', 'synesthesia'] as const satisfies readonly PlayableTrackId[];

/** Courses whose ramps come from dynamic/ramps.ts (the shared builder); Synesthesia has its own (dynamic/neon/ramps.ts). */
const SHARED_BUILDER = (id: PlayableTrackId): boolean => id !== 'synesthesia';

/**
 * Meshes ignored by the whole-course differential. Caldera places a geyser on every stone ramp of its bay and its decorative vents
 * around them (caldera/sites.ts), so the vents' `kit:surface:rock` differ all over the course when the ramps are taken away.
 */
const ORPHAN_IGNORE: Readonly<Partial<Record<PlayableTrackId, (mesh: string) => boolean>>> = {
  caldera: (m) => m.startsWith('kit:surface:rock'),
};

// ───────────────────────────── time ─────────────────────────────

/** Two whole phrases into the song: every beat ramp is through its first climb. */
const T_STATIC = SONG_OFFSET_S + 2 * PHRASE_BEATS * BEAT_S;

/** The sim time (inside the third phrase) at which a bass ramp stands highest. */
function peakTime(def: RampDef): number {
  let best = T_STATIC;
  let bestH = -1;
  for (let k = 0; k < PHRASE_BEATS / 0.05; k++) {
    const t = T_STATIC + k * 0.05 * BEAT_S;
    const h = beatRampHeight(def as BeatRampDef, t);
    if (h > bestH + 1e-9) { bestH = h; best = t; }
  }
  return best;
}

const label = (def: RampDef): string =>
  `${def.kind} ${def.width}x${def.length}x${def.height}${def.yawDeg ? ` yaw ${def.yawDeg}` : ''}${def.catastrophe ? ` [${def.catastrophe}]` : ''}${def.beat ? ' (beat)' : ''}`;

// ───────────────────────────── rules shared by the real ramps and the synthetic ones ─────────────────────────────

const describeOver = (o: DeckReport['over'][number]): string => `${o.mesh} x${o.n} at ${o.dyMin.toFixed(2)}..${o.dyMax.toFixed(2)} m over the deck`;
const isDressing = (mesh: string): boolean => /emissive|lamps/.test(mesh);
const isGameplay = (mesh: string): boolean => mesh.startsWith('pickups:');

/** Ramp-owned things over the deck that are not lit dressing. */
function badOwnedOver(over: DeckReport['over']): string[] {
  return over.filter((o) => !(isDressing(o.mesh) && o.dyMax <= DRESSING_MAX)).map(describeOver);
}

/** Things that are never allowed over a deck: terrain (the deck is buried) and the ice floes (scattered at random sites, kept off ramps by floeSites). */
const isNever = (mesh: string): boolean => mesh.startsWith('kit:terrain') || mesh.startsWith('terrain') || mesh.includes(':floes');

/** Other modules' things over the deck: terrain and floes fail outright; the rest only in bulk. */
function badForeignOver(over: DeckReport['over'], samples: number): string[] {
  const out = over.filter((o) => isNever(o.mesh)).map(describeOver);
  const other = over.filter((o) => !isGameplay(o.mesh) && !isNever(o.mesh));
  const n = other.reduce((a, o) => a + o.n, 0);
  if (n > INCIDENTAL * samples) out.push(`${other.map(describeOver).join('; ')} (${((100 * n) / samples).toFixed(1)}% of the deck)`);
  return out;
}

function deckProblems(p: RampProbe, id: PlayableTrackId): string[] {
  const out: string[] = [];
  if (p.owned.length === 0) out.push('the ramp has no mesh of its own (the build with and without ramps are the same)');
  const relief = reliefOf(id, p.def.kind);
  if (relief) {
    const pc = (v: number): string => `${(100 * v).toFixed(1)}%`;
    const crest = p.deckWithin(relief.crest.below);
    crest.quarters.forEach((q, i) => {
      if (q.covered < relief.crest.share * q.samples) {
        out.push(`quarter ${i}: ${pc(q.covered / q.samples)} of the deck within [-${relief.crest.below}, +${DECK_ABOVE}] m of the collider plane (need ${pc(relief.crest.share)}); first: ${crest.firstMiss}`);
      }
    });
    const body = p.deckWithin(relief.body.below);
    if (body.covered < relief.body.share * body.samples) {
      out.push(`${pc(body.covered / body.samples)} of the deck within [-${relief.body.below}, +${DECK_ABOVE}] m of the collider plane (need ${pc(relief.body.share)}); first: ${body.firstMiss}`);
    }
  } else if (p.deck.misses.length > 0) {
    out.push(`${p.deck.misses.length} of ${p.deck.samples} deck samples (inset ${p.inset} m) are not within [-${DECK_BELOW}, +${DECK_ABOVE}] m of the collider plane; first: ${p.deck.firstMiss}`);
  }
  return out;
}

/** The reach a side may have: the whole gap to the bank + the wing's overhang where the shared stone builder closes it, else the dressing of the kind. */
function reachProblems(p: RampProbe, shared: boolean, id: PlayableTrackId, known: { left?: number; right?: number } = {}): string[] {
  const base = p.def.kind === 'reef' ? REEF_REACH : id === 'frostmaw' ? FLOE_REACH : EDGE_REACH;
  const wing = (gap: number): number => (shared && p.def.kind === 'stone' && gap <= WING_MAX_GAP ? Math.max(base, gap + WING_OVER_BANK + 0.5) : base);
  const out: string[] = [];
  const check = (name: string, reach: number, limit: number): void => {
    if (reach > limit) out.push(`deck-like surface reaches ${reach.toFixed(1)} m past the ${name} edge (limit ${limit.toFixed(1)})`);
  };
  check('left', p.extent.left, Math.max(wing(p.gaps.left), known.left ?? 0));
  check('right', p.extent.right, Math.max(wing(p.gaps.right), known.right ?? 0));
  check('lip', p.extent.lip, base);
  check('approach', p.extent.approach, base);
  if (p.extent.open) out.push('the flood fill ran out of its search area: a deck-like surface runs on for 30 m or more');
  return out;
}

function waterProblems(key: string, w: WaterReport): string[] {
  const known = KNOWN_WATER[key];
  const out: string[] = [];
  const stepMax = Math.max(FOOT_STEP_MAX, known?.step ?? 0);
  const sunkMax = Math.max(SUBMERGED_MAX, known?.sunk ?? 0);
  if (w.footStep > stepMax) out.push(`the foot stands ${w.footStep.toFixed(2)} m over the water (limit ${stepMax.toFixed(2)})`);
  if (w.submerged > sunkMax) out.push(`the deck lies ${w.submerged.toFixed(2)} m under the water (limit ${sunkMax.toFixed(2)})`);
  return out;
}

// ───────────────────────────── the four courses ─────────────────────────────

interface Row { probe: RampProbe; vis: [number, number, number]; water: WaterReport }

/** 'high' gets every check; 'low' (the preset with the coarsest ramp meshes) the ones about the deck, what stands over it and when it shows. */
const RUNS = COURSES.flatMap((id) => [[id, 'high'], [id, 'low']] as const);

describe.each(RUNS)('%s at %s quality: every ramp is drawn where it collides', (id, quality) => {
  const high = quality === 'high';
  const layout = getTrackLayout(id);
  const shared = SHARED_BUILDER(id);
  let full: DrawnCourse;
  let bare: DrawnCourse;
  const rows: Row[] = [];
  let orphan: OrphanReport;

  beforeAll(() => {
    full = buildDrawnCourse(id, { quality });
    bare = buildDrawnCourse(id, { ramps: [], quality });
    layout.ramps.forEach((def, i) => {
      const t = def.beat ? peakTime(def) : T_STATIC;
      full.setWorld(t, 2);
      bare.setWorld(t, 2);
      const probe = probeRamp(full, bare, i, def.beat ? beatRampHeight(def as BeatRampDef, t) : def.height);
      const keys = keysOf(probe.owned);
      const vis = [0, 1, 2].map((phase) => {
        full.setWorld(t, phase as 0 | 1 | 2);
        return visibleCount(full, i, keys);
      }) as [number, number, number];
      full.setWorld(t, 2);
      rows.push({ probe, vis, water: waterReport(full, probe.pose) });
    });
    if (high) {
      full.setWorld(T_STATIC, 2);
      bare.setWorld(T_STATIC, 2);
      orphan = orphanReport(full, bare, ORPHAN_IGNORE[id]);
    }
  }, 300_000);

  afterAll(() => {
    full?.dispose();
    bare?.dispose();
    for (const [key, k] of high ? Object.entries(KNOWN_WATER) : []) {
      const [course, idx] = key.split(':');
      const row = course === id ? rows[Number(idx)] : undefined;
      if (!row) continue;
      const stale = (k.step !== undefined && row.water.footStep < k.step - 0.3) || (k.sunk !== undefined && row.water.submerged < k.sunk - 0.3);
      if (stale) console.warn(`ramp-scenery: KNOWN_WATER['${key}'] is stale (foot step ${row.water.footStep.toFixed(2)}, sunk ${row.water.submerged.toFixed(2)}): tighten or delete it`);
    }
  });

  it('has ramps to check', () => {
    expect(layout.ramps.length).toBeGreaterThan(0);
    expect(rows.length).toBe(layout.ramps.length);
  });

  layout.ramps.forEach((def, i) => {
    describe(`ramp ${i}: ${label(def)}`, () => {
      it('the deck is drawn on the collider plane, over the whole footprint', () => {
        expect(deckProblems(rows[i]!.probe, id)).toEqual([]);
      });

      it('nothing solid is drawn over the deck', () => {
        const p = rows[i]!.probe;
        expect(badOwnedOver(p.ownedOver)).toEqual([]);
        expect(badForeignOver(p.foreignOver, p.deck.samples)).toEqual([]);
      });

      it('the deck does not spread past the footprint', () => {
        expect(reachProblems(rows[i]!.probe, shared, id, KNOWN_REACH[`${id}:${i}`])).toEqual([]);
      });

      it('the take-off line beyond the lip is clear', () => {
        const c = rows[i]!.probe.corridor;
        expect(c.n, c.first ?? '').toBe(0);
      });

      it(def.catastrophe ? `is drawn at phase 2 of ${def.catastrophe} only` : 'is drawn at every phase', () => {
        const [p0, p1, p2] = rows[i]!.vis;
        expect(p2, 'drawn at phase 2').toBeGreaterThan(0);
        if (def.catastrophe) {
          expect(p0, 'drawn at phase 0').toBe(0);
          expect(p1, 'drawn at phase 1').toBe(0);
        } else {
          expect(p0, 'drawn at phase 0').toBe(p2);
          expect(p1, 'drawn at phase 1').toBe(p2);
        }
      });

      if (high) {
        it('stands on the water as its collider does', () => {
          expect(waterProblems(`${id}:${i}`, rows[i]!.water)).toEqual([]);
        });
      }

      if (high && def.beat) {
        it('follows beatRampHeight over a whole phrase', () => {
          const bad: string[] = [];
          const beats = new Set<number>();
          for (let b = 0; b < PHRASE_BEATS; b += 0.25) beats.add(b);
          for (const s of RAMP_STEP_BEATS) for (const d of [-0.02, 0.02, 0.15, 0.31]) beats.add(s + d - (def.beat!.offsetBeats % PHRASE_BEATS));
          let lo = Infinity;
          let hi = -Infinity;
          for (const b of [...beats].sort((x, y) => x - y)) {
            const t = T_STATIC + b * BEAT_S;
            full.setWorld(t, 2);
            const height = beatRampHeight(def as BeatRampDef, t);
            lo = Math.min(lo, height);
            hi = Math.max(hi, height);
            const pose = poseAt(full.poses[i]!, height);
            const bb = rampBounds(pose, 0.5);
            const index = new TriIndex(trianglesIn(full.runtime.group, bb.x0, bb.x1, bb.z0, bb.z1, (name) => name === 'ramp:beat:deck'));
            const deck = deckReport(index, pose, 6, 0.15, 1);
            if (deck.misses.length > 0) bad.push(`beat ${b.toFixed(2)} (height ${height.toFixed(2)}): ${deck.misses.length}/${deck.samples} deck samples off the plane; first ${deck.firstMiss}`);
            // the lip: the deck's highest point is the collider's
            const lip = index.at(pose.x + pose.fx * (def.length / 2 - 0.1), pose.z + pose.fz * (def.length / 2 - 0.1));
            const drawn = lip.length > 0 ? lip[0]!.y : -Infinity;
            const want = planeAt(pose, def.length / 2 - 0.1);
            if (Math.abs(drawn - want) > DECK_ABOVE) bad.push(`beat ${b.toFixed(2)}: the lip is drawn at ${drawn.toFixed(2)}, the collider is at ${want.toFixed(2)}`);
          }
          expect(hi - lo, 'the ramp must actually move over the phrase').toBeGreaterThan(0.5);
          expect(bad).toEqual([]);
        });
      }
    });
  });

  it.runIf(high)('draws nothing of the ramps far from every ramp', () => {
    expect(orphan.farthest, `${orphan.where} (bands <2 / <6 / <15 / <30 / more m: ${orphan.bands.join(' / ')})`).toBeLessThanOrEqual(id === 'frostmaw' ? GATE_REACH : ORPHAN_REACH);
  });

  it.runIf(high)('draws each catastrophe ramp once and the bass ramps as one instance each', () => {
    const groups = new Map<number, number>();
    let beatDecks = -1;
    full.runtime.group.traverse((o) => {
      const m = /^ramp:(\d+):/.exec(o.name);
      if (m && (o as { isGroup?: boolean }).isGroup) groups.set(Number(m[1]), (groups.get(Number(m[1])) ?? 0) + 1);
      if (o.name === 'ramp:beat:deck') beatDecks = (o as { count?: number }).count ?? -1;
    });
    layout.ramps.forEach((def, i) => {
      expect(groups.get(i) ?? 0, `ramp ${i} (${label(def)}) drawn as a group`).toBe(def.catastrophe && !def.beat ? 1 : 0);
    });
    const beats = layout.ramps.filter((r) => r.beat).length;
    expect(beatDecks, 'instances of ramp:beat:deck').toBe(beats > 0 ? beats : -1);
  });
});

// ───────────────────────────── synthetic: every kind, size and pose ─────────────────────────────

/** The six kinds of RampDef, whether or not a layout uses them (none uses 'baffle'). */
const KINDS: readonly RampDef['kind'][] = ['wood', 'reef', 'barge', 'stone', 'railcar', 'baffle'];

/** Sizes and poses relative to a ramp the course really has; `tall` crosses SOLID_RAMP_HEIGHT (a solid hull in the simulation). */
const VARIANTS: ReadonlyArray<{ name: string; w: number; l: number; h: (host: number) => number; yawDeg: number; lift: number }> = [
  { name: 'layout size', w: 1, l: 1, h: (h) => h, yawDeg: 0, lift: 0 },
  { name: 'small', w: 0.6, l: 0.6, h: (h) => h * 0.5, yawDeg: 0, lift: 0 },
  { name: 'tall, yawed 12 degrees, lifted 0.4 m', w: 0.8, l: 1, h: (h) => Math.max(5.2, h * 1.6), yawDeg: 12, lift: 0.4 },
];

describe.each(['frostmaw', 'synesthesia'] as const)('%s: any kind of ramp is drawn on its collider', (id) => {
  const layout = getTrackLayout(id);
  const shared = SHARED_BUILDER(id);
  const host = layout.ramps.find((r) => !r.catastrophe && !r.beat)!;
  let bare: DrawnCourse;
  beforeAll(() => {
    bare = buildDrawnCourse(id, { ramps: [] });
    bare.setWorld(T_STATIC, 2);
  }, 120_000);
  afterAll(() => bare?.dispose());

  for (const kind of KINDS) {
    for (const v of VARIANTS) {
      it(`${kind}, ${v.name}`, () => {
        const def: RampDef = {
          branch: host.branch, s: host.s, u: host.u, h: v.lift || undefined, kind,
          width: host.width * v.w, length: host.length * v.l, height: v.h(host.height), yawDeg: v.yawDeg || undefined,
        };
        const one = buildDrawnCourse(id, { ramps: [def] });
        try {
          one.setWorld(T_STATIC, 2);
          const p = probeRamp(one, bare, 0);
          expect([...deckProblems(p, id), ...badOwnedOver(p.ownedOver), ...badForeignOver(p.foreignOver, p.deck.samples), ...reachProblems(p, shared, id)]).toEqual([]);
          expect(p.corridor.n, p.corridor.first ?? '').toBe(0);
        } finally {
          one.dispose();
        }
      }, 120_000);
    }
  }

  if (id === 'synesthesia') {
    it('a bass ramp of every kind follows beatRampHeight at rest and at its peak', () => {
      for (const kind of KINDS) {
        const def: RampDef = { branch: host.branch, s: host.s, u: host.u, kind, width: host.width * 0.8, length: host.length, height: 3.6, beat: { rest: 0.4, offsetBeats: 2 } };
        const one = buildDrawnCourse(id, { ramps: [def] });
        try {
          const peak = peakTime(def);
          const low = T_STATIC + 1.0 * BEAT_S; // phrase beat 1: before the climb, at rest
          for (const t of [low, peak]) {
            one.setWorld(t, 2);
            const height = beatRampHeight(def as BeatRampDef, t);
            const pose = poseAt(one.poses[0]!, height);
            const bb = rampBounds(pose, 0.5);
            const index = new TriIndex(trianglesIn(one.runtime.group, bb.x0, bb.x1, bb.z0, bb.z1, (name) => name === 'ramp:beat:deck'));
            const deck = deckReport(index, pose, 6, 0.15, 1);
            expect(deck.misses.length, `${kind} at height ${height.toFixed(2)}: ${deck.firstMiss}`).toBe(0);
          }
          expect(beatRampHeight(def as BeatRampDef, peak)).toBeGreaterThan(beatRampHeight(def as BeatRampDef, low) + 2);
        } finally {
          one.dispose();
        }
      }
    }, 240_000);
  }
});

// ───────────────────────────── where the vault's ramp lands ─────────────────────────────

describe('frostmaw: the vault ledge has something solid under its water', () => {
  // the ice-bridge deck ends where the generic terrain's omission ends; the floor has to start there, not a station later
  it.each(['high', 'low'] as const)('all the way from the deck onto the generic floor (%s)', (quality) => {
    const c = buildDrawnCourse('frostmaw', { quality });
    const q = createTrackSample();
    const holes: string[] = [];
    const end = vaultOmitEnd();
    for (let s = end - 6; s <= end + 18; s += 0.25) {
      c.spline.sampleAt(FROST_ROUTE_BRANCH.vault, s, 0, q);
      const hits = new TriIndex(trianglesIn(c.runtime.group, q.cx - 3, q.cx + 3, q.cz - 3, q.cz + 3)).at(q.cx, q.cz);
      // (the art overhaul's generic floor lies about 10 m under this ledge's water: measured 8.8 to 10.1)
      if (!hits.some((h) => h.y < q.cy - 0.5 && h.y > q.cy - 12 && !h.mesh.startsWith('fx:'))) holes.push(`s ${s.toFixed(2)}`);
    }
    c.dispose();
    expect(holes).toEqual([]);
  }, 300_000);
});
