/**
 * SUNKEN CRYPT AND TOMB CORRIDOR (ride 12, s 3529-3789): a main-line set piece (part 22).
 *
 * Quiet. A short tight S (R90, 110 m) of glowing tombs (SYN_PATTERNS.tombs), then the 150 m straight TOMB CORRIDOR from s 3639
 * (RIDE_LANDMARKS.corridorStart) where the Organ Pipes (s 3660-3724, from the left) and the Mirror World (s 3700-3760, from the right) come
 * back out, with a column slalom (the glass columns of the layout's obstacle list, neon/obstacles.ts, stand in the lane at the walls;
 * the dressing here is the colonnade behind them).
 *
 * WHAT IS BUILT: THE HALL, ONE STONE MESH AND ONE NEON MESH (three draws in all: the budget counts every draw a camera can see)
 *  - THE HALL: a boxy vaulted gallery over the whole stretch (the kit's shell geometry on mainTarget, crown 27 m over the water, walls
 *    9 m outside the water's edge so that a gallery runs along each bank), in the crypt's own cool paint (hallShellMaterial: lattice and
 *    girih tilework folded into the family of sapphires, violets and azures, CRYPT_FAMILY). The water's edges are marked by edges.ts along
 *    the whole lap, so the kit's lit rims are not added. The kit drops every quad of it that would touch another channel's volume, so the hall opens where the lower end of the Bell
 *    Tower's helix passes under the nave and exactly where the two secrets' water joins the corridor.
 *  - THE NEON, one mesh: a ring round the vault every 64 m (the kit's ribs are replaced by planRings of belly.ts, which follow the shell
 *    exactly), the turquoise RUNES of the tombs and the gold COLLARS of the columns: the only warm and bright things in a quiet place.
 *  - THE TOMBS AND THE COLUMNS, one stone mesh: along both galleries, on the bank outside the water. A TOMB is a sarcophagus (a body, a lid
 *    and a plinth that goes down under the water) with two lines of runes along its side facing the lane; a COLUMN is an eight-sided
 *    pillar from the sea to the vault with a collar under its capital. On each side one stands no nearer than every 64 m (the registered
 *    pattern SYN_PATTERNS.tombs, 1.95 Hz at 125 m/s), a tomb and a column in turn; where another channel's volume is in the way a place
 *    tries the other kind, then slides on along the gallery, and is left empty if nothing fits (see planElements). So none stands where
 *    a secret's water joins the corridor, or anywhere its footprint (and a margin) would touch a channel.
 *  - THREE LAMPS in the cool colours of the place light the water.
 *
 * THE RULES. Nothing solid is in any channel below 24 m over its water: every tomb and column is placed on the bank outside the
 * water's footprint and is checked against the clearance index with its whole footprint (a place that fails is left empty). Nothing is a screen
 * effect, nothing strobes, and there is no text. The hall is at least as bright as the river (the kit's floor, ROOM_FLOOR_SHARE).
 *
 * CONTRACT with ride/index.ts: export `buildSynCrypt`, a SceneryModule (ctx) => void, and keep the name. The registry culls everything it
 * adds to ctx.root by distance as one piece (360 m from its bounding sphere).
 */
import * as THREE from 'three/webgpu';
import { createTrackSample } from '../../../../core/types';
import { dmtPixelNode } from '../../../../rendering/trip/dmt/mapping';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { RIDE_LANDMARKS, RIDE_RIDES } from '../../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule } from '../../kit/types';
import { ROOM_PROFILE, buildRails, mainTarget, roomSection, shellGeometry, type RoomProfile } from '../interiors/kit';
import {
  SYN, SYN_PATTERNS, courseMotion, depthHaze, opaqueMaterial, paintSurface, span, synShared, trackPoint, type CourseMotion,
  type SynShared, type V3,
} from '../synKit';
import { PieceTubes, addRings, hallShellMaterial, pieceFloorNode, pieceTubeMaterial, planRings, sectionHeightAt } from './belly';

const TAU = Math.PI * 2;

// ───────────────────────────── 1. numbers ─────────────────────────────

/** The ride this piece dresses (s 3529-3789). */
const CRYPT = RIDE_RIDES.find((r) => r.id === 'crypt')!;
/** The hall stands over this stretch: from just inside the crypt's start to just before the vortex's tube. */
export const CRYPT_S0 = CRYPT.s0 + 6;
export const CRYPT_S1 = CRYPT.s1 - 4;
/** Where the straight corridor begins (RIDE_LANDMARKS.corridorStart). */
export const CORRIDOR_S = RIDE_LANDMARKS.corridorStart.s;
/** The vault's crown over the water and the galleries' width between the water's edge and the wall, m. */
export const CRYPT_CROWN_M = 27;
export const GALLERY_M = 9;
/**
 * The crypt's hue (palette turns: the jewel wheel is ruby 0, magenta 0.1, violet 0.2, sapphire 0.3, azure 0.4, turquoise 0.5, emerald
 * 0.6, lime 0.7, gold 0.8, vermilion 0.9) and its family, [centre, span]: sapphire, with violets and azures round it, for a quiet place.
 */
export const CRYPT_HUE = 0.3;
export const CRYPT_FAMILY: readonly [number, number] = [0.3, 0.3];
/** The runes on the tombs are turquoise, the collars of the columns gold: the only warm and bright things in the place. */
export const RUNE_HUE = 0.5;
export const COLLAR_HUE = 0.8;
export const CRYPT_PROFILE: Readonly<Partial<RoomProfile>> = {
  crownH: CRYPT_CROWN_M, spring: 0.7, squareness: 3.4, wallGap: GALLERY_M, closure: 1,
};

/** One tomb or column on each side every this many metres (the registered pattern's own period), the sides half a period apart. */
export const CRYPT_PITCH_M = SYN_PATTERNS.tombs.periodM;
export const CRYPT_FIRST_S = CRYPT_S0 + 12;

/** A tomb: half length (along the lane), half width, body height, lid height, and where it stands (past the water's edge). */
export const TOMB = { halfLength: 4.5, halfWidth: 1.7, body: 2.2, lid: 0.9, plinthDepth: 8, standoff: 3.2 } as const;
/** A column: radius, sides, its collar's radius and how far under the vault the collar sits, and where it stands past the edge. */
export const COLUMN = { radius: 1.3, sides: 8, collar: 1.7, collarDrop: 3, standoff: 4.6, base: 1.8 } as const;
/** How far (m) a place keeps from every channel's volume, besides its own footprint. */
export const CRYPT_MARGIN_M = 1.2;

/**
 * True when a round footprint of radius `reach` round (x, z), from y0 up to y1, stands clear of every channel but the main loop's
 * own stretch beside it (which the element is built outside of): the middle and eight points round it, every 5 m of height, with
 * CRYPT_MARGIN_M to spare.
 */
export function footprintFits(shared: SynShared, x: number, z: number, y0: number, y1: number, reach: number, s: number): boolean {
  for (const y of span(y0, y1, 5)) {
    if (shared.clear.blockedByOthers(x, y, z, CRYPT_MARGIN_M, 0, s)) return false;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      if (shared.clear.blockedByOthers(x + Math.cos(a) * reach, y, z + Math.sin(a) * reach, CRYPT_MARGIN_M, 0, s)) return false;
    }
  }
  return true;
}

export interface CryptElement {
  kind: 'tomb' | 'column';
  side: -1 | 1;
  /** Distance along the main loop of its middle. */
  s: number;
  /** World position of its middle at the water's edge height, and the lateral offset of that middle. */
  u: number;
  x: number; y: number; z: number;
}

/** How far a place slides along the gallery (m, in steps of CRYPT_SLIDE_STEP_M) to find room where a channel's volume is in its way. */
export const CRYPT_SLIDE_MAX_M = 36;
export const CRYPT_SLIDE_STEP_M = 6;

export interface CryptPlan {
  /** What stands, side by side in lap order; every one clear of every channel. */
  placed: CryptElement[];
  /** Candidate places (side, distance, kind) that found no room within the slide and were left empty. */
  skipped: Array<{ side: -1 | 1; s: number; kind: 'tomb' | 'column' }>;
}

/**
 * Where the tombs and the columns stand. On each side, from CRYPT_FIRST_S (the right side half a pitch later) one every CRYPT_PITCH_M,
 * a tomb and a column in turn (the left starts with a tomb, the right with a column). A place whose footprint would touch a channel's
 * volume (the nave over the foot of the helix, the Mirror World flying over and joining the right gallery, the Organ Pipes joining the
 * left) tries the other kind (a tomb, under 4 m, stands where a column to the vault cannot), then slides on along the gallery, up to
 * CRYPT_SLIDE_MAX_M, to the first spot with room, and the next place on that side follows a full pitch after it; a place that finds
 * none is left empty. So two neighbours on a side are never nearer than the registered
 * 64 m (SYN_PATTERNS.tombs).
 */
export function planElements(ctx: BuildContext, shared: SynShared): CryptPlan {
  const placed: CryptElement[] = [];
  const skipped: CryptPlan['skipped'] = [];
  const sample = createTrackSample();
  for (const side of [-1, 1] as const) {
    let want: 'tomb' | 'column' = side === -1 ? 'tomb' : 'column';
    let s = CRYPT_FIRST_S + (side === 1 ? CRYPT_PITCH_M / 2 : 0);
    while (s <= CRYPT_S1 - 14) {
      let found: CryptElement | null = null;
      for (let slide = 0; slide <= CRYPT_SLIDE_MAX_M && s + slide <= CRYPT_S1 - 14 && !found; slide += CRYPT_SLIDE_STEP_M) {
        const at = s + slide;
        ctx.spline.sampleAt(0, at, 0, sample);
        // the wanted kind first; where another channel passes over the gallery a tomb (under 4 m) still stands though a column (to the vault) cannot
        for (const kind of [want, want === 'tomb' ? 'column' : 'tomb'] as const) {
          if (found) break;
          const standoff = kind === 'tomb' ? TOMB.standoff + TOMB.halfWidth : COLUMN.standoff + COLUMN.radius;
          const u = side * (sample.halfWidth + standoff);
          const f = trackPoint(ctx, 0, at, u, 0);
          const reach = kind === 'tomb' ? TOMB.halfLength + TOMB.halfWidth : COLUMN.radius + COLUMN.collar;
          const top = kind === 'tomb' ? f.y + TOMB.body + TOMB.lid + 0.5 : f.y + CRYPT_CROWN_M + 2;
          if (footprintFits(shared, f.x, f.z, f.y - TOMB.plinthDepth, top, reach, at)) found = { kind, side, s: at, u, x: f.x, y: f.y, z: f.z };
        }
      }
      if (found) {
        placed.push(found);
        s = found.s + CRYPT_PITCH_M;
        want = found.kind === 'tomb' ? 'column' : 'tomb';
      } else {
        skipped.push({ side, s, kind: want });
        s += CRYPT_PITCH_M;
      }
    }
  }
  placed.sort((p, q) => p.s - q.s);
  return { placed, skipped };
}

// ───────────────────────────── 2. the stone ─────────────────────────────

/** Quads gathered into one geometry: `aStone` = [a m, b m, hue turns], two in-plane coordinates for the paint. */
export class StoneSet {
  private readonly pos: number[] = [];
  private readonly attr: number[] = [];
  private readonly index: number[] = [];
  private count = 0;

  get triangles(): number { return this.index.length / 3; }

  quad(p: readonly [V3, V3, V3, V3], uv: readonly [number, number][], hue: number): void {
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i]![0], p[i]![1], p[i]![2]);
      this.attr.push(uv[i]![0], uv[i]![1], hue);
    }
    const c = this.count;
    this.index.push(c, c + 1, c + 2, c, c + 2, c + 3);
    this.count += 4;
  }

  /**
   * A box standing on y0 up to y1 centred on (x, z), `hl` half its length along the lane (tangent t) and `hw` half its width across
   * it (right r). Five faces: the bottom is never seen.
   */
  box(x: number, z: number, y0: number, y1: number, hl: number, hw: number, t: readonly [number, number], r: readonly [number, number], hue: number): void {
    const at = (a: number, b: number, y: number): V3 => [x + t[0] * a + r[0] * b, y, z + t[1] * a + r[1] * b];
    const corners: Array<[number, number]> = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]];
    for (let i = 0; i < 4; i++) {
      const [a0, b0] = corners[i]!;
      const [a1, b1] = corners[(i + 1) % 4]!;
      const len = Math.hypot(a1 - a0, b1 - b0);
      this.quad([at(a0, b0, y0), at(a1, b1, y0), at(a1, b1, y1), at(a0, b0, y1)], [[0, y0], [len, y0], [len, y1], [0, y1]], hue);
    }
    this.quad([at(-hl, -hw, y1), at(hl, -hw, y1), at(hl, hw, y1), at(-hl, hw, y1)], [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]], hue + 0.08);
  }

  /** An upright prism of `sides` sides (a column) from y0 to y1, radius r at the foot and r1 at the head. */
  prism(x: number, z: number, y0: number, y1: number, r0: number, r1: number, sides: number, hue: number): void {
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * TAU;
      const a1 = ((i + 1) / sides) * TAU;
      const len = 2 * r0 * Math.sin(Math.PI / sides);
      this.quad(
        [[x + Math.cos(a0) * r0, y0, z + Math.sin(a0) * r0], [x + Math.cos(a1) * r0, y0, z + Math.sin(a1) * r0],
          [x + Math.cos(a1) * r1, y1, z + Math.sin(a1) * r1], [x + Math.cos(a0) * r1, y1, z + Math.sin(a0) * r1]],
        [[i * len, y0], [(i + 1) * len, y0], [(i + 1) * len, y1], [i * len, y1]], hue,
      );
    }
  }

  build(): THREE.BufferGeometry | null {
    if (this.index.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aStone', new THREE.Float32BufferAttribute(this.attr, 3));
    g.setIndex(new THREE.BufferAttribute(this.count < 65536 ? Uint16Array.from(this.index) : Uint32Array.from(this.index), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

/** The stone of the tombs and columns: a lattice of the DMT library held at the wall's brightness floor, blurred by speed like every wall. */
export function stoneMaterial(shared: SynShared, motion: CourseMotion): THREE.Material {
  const m = opaqueMaterial('syn:crypt:stone', true);
  const a: Node = T.attribute('aStone', 'vec3');
  m.colorNode = T.Fn(() => {
    const p = T.vec2(a.x.div(6), a.y.div(6).sub(shared.trip.dmt.a.x.mul(0.05)));
    const px = T.max(dmtPixelNode(T.vec2(a.x, a.y).div(6)), motion.blur.div(6)).toVar();
    const paint = paintSurface(shared, 'lattice', p, px, { hue: a.z, level: 0.9, palette: T.vec2(CRYPT_FAMILY[0], CRYPT_FAMILY[1]) });
    return T.vec4(depthHaze(shared, T.max(paint, pieceFloorNode(shared, T.float(CRYPT_HUE))), 220, 640, 0.3), 1);
  })() as THREE.Node<'vec4'>;
  return m;
}

// ───────────────────────────── 3. the set piece ─────────────────────────────

/** A circle of `n` points (+1 to close it) round a vertical axis at (x, z), radius r, height y. */
function circle(x: number, z: number, r: number, y: number, n = 16): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) out.push([x + Math.cos((i / n) * TAU) * r, y, z + Math.sin((i / n) * TAU) * r]);
  return out;
}

export const buildSynCrypt: SceneryModule = (ctx) => {
  const shared = synShared(ctx);
  const target = mainTarget(ctx, 'crypt');
  const motion = courseMotion(ctx, shared);
  const step = ctx.q.quality === 'low' ? 12 : ctx.q.quality === 'medium' ? 8 : 6;

  // the hall, in the crypt's own cool paint (edges.ts marks the water's edges along the whole lap: no lit rims here; the kit's ribs are
  // replaced by the rings below)
  const hall = shellGeometry(ctx, shared, target, { s0: CRYPT_S0, s1: CRYPT_S1, step, hue: CRYPT_HUE, profile: CRYPT_PROFILE });
  if (hall.geometry) {
    const paint = hallShellMaterial(shared, motion, {
      name: 'syn:crypt:shell', pattern: 'lattice', accent: 'girih', family: CRYPT_FAMILY, floorHue: CRYPT_HUE, ribs: false,
    });
    shared.addMesh(ctx, new THREE.Mesh(hall.geometry, shared.own(paint)), 'syn:room:crypt:hall');
  }

  // the terrain's beige marble parapets (main s 3330 to the vortex) are painted over in the course's neon style: one mesh, built only
  // where the layout has a hard wall and the terrain has not been omitted, and only at the tower's foot and the crypt (the corridor is part of it)
  buildRails(ctx, shared, target, { name: 'rails', s0: RIDE_RIDES.find((r) => r.id === 'bellTower')?.s0 ?? CRYPT_S0, s1: CRYPT.s1 });

  // the tombs and the columns, in stone, and ONE mesh of neon: the hall's rings, the runes and the collars
  const stone = new StoneSet();
  const neon = new PieceTubes();
  addRings(neon, planRings(ctx, shared, target, { s0: CRYPT_S0, s1: CRYPT_S1, profile: () => CRYPT_PROFILE, hue: CRYPT_HUE, hueStep: 0.04 }));
  const sample = createTrackSample();
  const segs = Math.max(8, Math.round(16 * ctx.q.detail));
  planElements(ctx, shared).placed.forEach((e, i) => {
    ctx.spline.sampleAt(0, e.s, 0, sample);
    const hue = CRYPT_HUE + 0.04 * (i % 5);
    const along = Math.hypot(sample.tx, sample.tz) || 1;
    const t: [number, number] = [sample.tx / along, sample.tz / along];
    const r: [number, number] = [sample.rx, sample.rz];
    if (e.kind === 'tomb') {
      const edge = e.y;
      stone.box(e.x, e.z, edge - TOMB.plinthDepth, edge + 0.2, TOMB.halfLength - 0.8, TOMB.halfWidth - 0.5, t, r, hue);
      stone.box(e.x, e.z, edge + 0.2, edge + 0.2 + TOMB.body, TOMB.halfLength, TOMB.halfWidth, t, r, hue);
      stone.box(e.x, e.z, edge + 0.2 + TOMB.body, edge + 0.2 + TOMB.body + TOMB.lid, TOMB.halfLength - 0.5, TOMB.halfWidth - 0.45, t, r, hue + 0.1);
      // two lines of runes along the side facing the lane, and one at each end of the lid
      const face = -e.side * (TOMB.halfWidth + 0.08);
      const at = (a: number, b: number, h: number): V3 => [e.x + t[0] * a + r[0] * b, edge + h, e.z + t[1] * a + r[1] * b];
      for (const h of [0.9, 1.7]) neon.add([at(-TOMB.halfLength + 0.7, face, h), at(TOMB.halfLength - 0.7, face, h)], [0.14], RUNE_HUE + 0.02 * (i % 4));
      neon.add([at(-TOMB.halfLength + 0.7, face, 0.9), at(-TOMB.halfLength + 0.7, face, 1.7)], [0.14], RUNE_HUE + 0.02 * (i % 4));
      neon.add([at(TOMB.halfLength - 0.7, face, 0.9), at(TOMB.halfLength - 0.7, face, 1.7)], [0.14], RUNE_HUE + 0.02 * (i % 4));
    } else {
      // a column from the sea to the vault: its head is the vault's own height at its place, less a hand
      const section = roomSection(sample.halfWidth, sample.bankTan, { ...ROOM_PROFILE, ...CRYPT_PROFILE }, segs);
      const lateral = e.side * Math.min(Math.abs(e.u), sample.halfWidth + GALLERY_M - 0.5);
      const head = sample.cy + sectionHeightAt(section, lateral, e.side) - 0.3;
      const foot = e.y - TOMB.plinthDepth;
      stone.prism(e.x, e.z, foot, head, COLUMN.radius * 1.2, COLUMN.radius, COLUMN.sides, hue);
      stone.prism(e.x, e.z, e.y + 0.1, e.y + COLUMN.base + 0.1, COLUMN.radius * 1.5, COLUMN.radius * 1.25, COLUMN.sides, hue + 0.1);
      neon.add(circle(e.x, e.z, COLUMN.collar, head - COLUMN.collarDrop), [0.3], COLLAR_HUE);
      neon.add(circle(e.x, e.z, COLUMN.collar, e.y + COLUMN.base + 0.4), [0.22], COLLAR_HUE);
    }
  });
  const stoneGeometry = stone.build();
  if (stoneGeometry) shared.addMesh(ctx, new THREE.Mesh(stoneGeometry, shared.own(stoneMaterial(shared, motion))), 'syn:crypt:stone');
  const neonGeometry = neon.build();
  if (neonGeometry) shared.addMesh(ctx, new THREE.Mesh(neonGeometry, shared.own(pieceTubeMaterial(shared, 'syn:crypt:neon'))), 'syn:crypt:neon');

  // three lamps in the cool colours of the place
  const lamp = (s: number, color: string): void => {
    const f = trackPoint(ctx, 0, s, 0, 12);
    ctx.lights.add({ x: f.x, y: f.y, z: f.z, color, intensity: 1300, distance: 90 });
  };
  lamp(CRYPT_S0 + 50, SYN.violet);
  lamp(CORRIDOR_S + 20, SYN.blue);
  lamp(CRYPT_S1 - 30, SYN.teal);
};
