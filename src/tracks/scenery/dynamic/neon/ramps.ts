/**
 * Neon ramps. The visible deck coincides (within 5 cm) with the physics wedge of src/tracks/ramps.ts: inlays on the
 * deck stand at most 3 cm proud; side cheeks, rails and lip beams stay outside the footprint.
 *
 * Static ramps are merged into the kit (catastrophe ramps become a Group shown at phase 2). A RampDef with `beat` is
 * NOT built statically: all beat ramps share one InstancedMesh whose height follows core/beatClock.beatRampHeight at
 * the time passed to update() (the same sim clock physics uses), plus one InstancedMesh of RAMP_LAMPS step lamps per
 * ramp that light one per bass-hit step. Two draw calls for all of them; instanced, so the static merge skips them.
 * Deck decoration is continuous along travel (no repeating chevrons). update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { beatRampHeight, rampStepCount, type BeatRampDef } from '../../../../core/beatClock';
import { FLASH_ATTACK_S } from '../../../../core/flashSafety';
import type { CatastropheRuntime, WorldState } from '../../../../core/contracts';
import type { RampDef } from '../../../../core/types';
import { createRampPose, type RampPose } from '../../../ramps';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { Owner, createInstanced } from '../gameplayKit';
import { GroupSink, KitSink, LFrame, Owned, type Sink } from '../propGeo';
import {
  DECK_APPROACH_RGB, DECK_LIP_RGB, NEON, NeonGeo, WEDGE_TRUE_GLOW, acquireNeonMaterial, type Vec3,
} from './neonKit';
import { GeoBuilder } from '../../kit/GeoBuilder';

/** WIRING: becomes plain RampDef once core/types.ts has `RampDef.beat`. */
type NeonRampDef = RampDef & BeatRampDef;

export const RAMP_LAMPS = 4;
const LAMP_FADE_S = FLASH_ATTACK_S;
/** Height of deck inlays above the physics plane, m (at the peak of a beat ramp). */
const PROUD = 0.02;
const LAMP_COLOURS = [NEON.cyan, NEON.teal, NEON.gold, NEON.magenta] as const;
const LAMP_X = [-0.3, -0.1, 0.1, 0.3] as const; // fraction of the width

export function isBeatRamp(def: RampDef): boolean {
  return (def as NeonRampDef).beat !== undefined;
}

// ───────────────────────────── static wedges ─────────────────────────────

/** Glow of a static ramp's lip band, approach band and the beam behind its lip. */
export const LIP_BAND_GLOW = 1.7;
export const APPROACH_BAND_GLOW = 1.5;
export const LIP_BEAM_GLOW = 1.3;
/** A dash across a ramp is about this long, m, and fills this share of its place; the end dashes reach the edges. */
export const CROSS_DASH_M = 3;
export const CROSS_DASH_FILL = 0.62;

/** Calls `dash(centreX, width)` for the evenly spaced dashes of a line `span` metres wide, centred on x = 0. */
export function crossDashes(span: number, dash: (x: number, width: number) => void): void {
  const count = Math.max(3, Math.round(span / CROSS_DASH_M));
  const width = span / (count - 1 + CROSS_DASH_FILL) * CROSS_DASH_FILL;
  const step = (span - width) / (count - 1);
  for (let i = 0; i < count; i++) dash(-span / 2 + width / 2 + i * step, width);
}

function staticRamp(
  ctx: BuildContext, def: RampDef, pose: RampPose, sink: Sink, crystal: THREE.Material, deck: GeoBuilder, i: number,
): void {
  const { width: W, length: L, height: H } = def;
  const hl = L / 2;
  const F = new LFrame(pose.x, pose.y, pose.z, Math.atan2(-pose.fx, -pose.fz));
  const depth = 1.8 + Math.max(0, def.h ?? 0);
  const S = Math.hypot(L, H);
  const A = Math.atan2(H, L);
  const cA = Math.cos(A);
  const sA = Math.sin(A);
  /** Slab lying on the deck plane: d = slope distance from the approach edge, top face at plane + top. */
  const slabM = (x: number, d: number, top: number, sx: number, t: number, sz: number): THREE.Matrix4 => {
    const lift = top - t / 2;
    return F.m(x, d * sA + cA * lift, hl - d * cA + sA * lift, sx, t, sz, 0, A, 0);
  };
  // profile in (a, y) with a = -z (toward the lip), extruded across the width
  const side = (x: number, width: number, drop: number, material: Sink, kind: 'deck' | 'crystal'): void => {
    const profile = [-hl, -depth, hl, -depth, hl, H - drop, -hl, -drop];
    // the deck is one flat indigo (neonKit DECK_RGB), so the neon inlays and rails draw the ramp's shape
    const g = kind === 'deck' ? deck : material.custom(crystal, true);
    g.prism(F.m(x, 0, 0, 1, 1, 1, Math.PI / 2), profile, width);
  };

  side(0, W, 0, sink, 'deck'); // the top face IS the physics plane

  // inlays: continuous along travel, one band at each end
  sink.emissive(NEON.cyan, 3.2).box(slabM(0, S / 2, PROUD, 0.4, 0.04, S - 3));
  for (const sgn of [-1, 1]) sink.emissive(NEON.violet, 3.4).box(slabM(sgn * (W / 2 - 0.55), S / 2, PROUD, 0.26, 0.04, S - 3));
  // the two cross bands are dashed and not too hot: the camera skims just over the lip at take-off, where one solid,
  // blazing strip as wide as the ramp lay across the whole picture like a bar drawn on the screen
  crossDashes(W - 0.1, (x, w) => sink.emissive(NEON.magenta, LIP_BAND_GLOW).box(slabM(x, S - 0.65, PROUD, w, 0.04, 0.6)));
  crossDashes(W - 0.1, (x, w) => sink.emissive(NEON.teal, APPROACH_BAND_GLOW).box(slabM(x, 0.55, PROUD, w, 0.04, 0.5)));

  // cheeks and rails outside the footprint, lip beam behind it
  for (const sgn of [-1, 1]) {
    side(sgn * (W / 2 + 0.34), 0.55, 0.02, sink, 'crystal');
    sink.emissive(NEON.cyan, 3.6).box(slabM(sgn * (W / 2 + 0.34), S / 2, 0.03, 0.2, 0.06, S));
  }
  sink.custom(crystal, true).box(F.m(0, H - 0.28, -hl - 0.26, W + 1.25, 0.45, 0.45));
  crossDashes(W + 1.1, (x, w) => sink.emissive(NEON.magenta, LIP_BEAM_GLOW).box(F.m(x, H - 0.28, -hl - 0.52, w, 0.14, 0.08)));

  // reef ramps sit in a cluster of crystals beside the wedge
  if (def.kind === 'reef') {
    const rnd = ctx.rng(`ramp:${i}`);
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 5; k++) {
        const z = hl - ((k + 0.5) / 5) * L;
        const h = Math.max(0.8, (H * (hl - z)) / L) * (0.5 + rnd() * 0.4);
        const r = 0.45 + rnd() * 0.5;
        const m = F.m(sgn * (W / 2 + 1.5 + rnd() * 1.2), -0.6, z, 1, 1, 1, rnd() * 3, (rnd() - 0.5) * 0.3, -sgn * 0.2);
        sink.custom(crystal, true).cyl(m, r, 0.04, h + 0.6, 5, 'bottom');
      }
    }
  }
}

// ───────────────────────────── beat ramps ─────────────────────────────

/**
 * Unit beat-ramp wedge: footprint x,z in [-0.5, 0.5], the deck is y = 0.5 - z (0 at the approach, 1 at the lip), so a
 * y scale of the live height reproduces the physics wedge exactly. `lift` = inlay height in unit space.
 */
function unitSlab(g: NeonGeo, x0: number, x1: number, z0: number, z1: number, lift: number, bottom: number | null, colour: string, glow: number): void {
  const top = (z: number): number => 0.5 - z + lift;
  const low = (z: number): number => (bottom === null ? top(z) - lift * 2 : bottom);
  const b: Vec3[] = [[x0, low(z0), z0], [x1, low(z0), z0], [x1, low(z1), z1], [x0, low(z1), z1]];
  const t: Vec3[] = [[x0, top(z0), z0], [x1, top(z0), z0], [x1, top(z1), z1], [x0, top(z1), z1]];
  g.hexa(b, t, colour, glow);
}

/** Lanes across a beat ramp's deck, every other one a little darker. They run along travel, so nothing flickers. */
export const DECK_LANES = 10;
export const DECK_LANE_SHADE = 0.68;

/**
 * The beat ramp's body, and on it the painted deck: lanes that run from the approach colour at the water to the lip
 * colour at the top. The deck IS the body's top face (the physics plane), so nothing lies over it to fight it.
 */
function paintedBody(g: NeonGeo): void {
  const bottom: Vec3[] = [[-0.5, -1, -0.5], [0.5, -1, -0.5], [0.5, -1, 0.5], [-0.5, -1, 0.5]];
  const top: Vec3[] = [[-0.5, 1, -0.5], [0.5, 1, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]];
  g.hexa(bottom, top, NEON.ink, 0.18, false);
  const below: Vec3 = [0, -0.5, 0];
  for (let k = 0; k < DECK_LANES; k++) {
    const x0 = -0.5 + k / DECK_LANES;
    const x1 = -0.5 + (k + 1) / DECK_LANES;
    const shade = k % 2 === 0 ? 1 : DECK_LANE_SHADE;
    const scaled = (c: Vec3): Vec3 => [c[0] * shade, c[1] * shade, c[2] * shade];
    const lip = scaled(DECK_LIP_RGB);
    const approach = scaled(DECK_APPROACH_RGB);
    const a: Vec3 = [x0, 1, -0.5];
    const b: Vec3 = [x1, 1, -0.5];
    const c: Vec3 = [x1, 0, 0.5];
    const d: Vec3 = [x0, 0, 0.5];
    g.triShaded([a, b, c], [lip, lip, approach], below, WEDGE_TRUE_GLOW);
    g.triShaded([a, c, d], [lip, approach, approach], below, WEDGE_TRUE_GLOW);
  }
}

function buildBeatWedge(lift: number, cheek: number): THREE.BufferGeometry {
  const g = new NeonGeo();
  paintedBody(g);
  unitSlab(g, -0.008, 0.008, -0.34, 0.455, lift, null, NEON.cyan, 1.5);
  for (const sgn of [-1, 1]) {
    unitSlab(g, sgn * 0.47 - 0.005, sgn * 0.47 + 0.005, -0.465, 0.455, lift, null, NEON.violet, 1.8);
    // cheek + bright rail outside the footprint
    const inner = sgn * (0.5 + cheek * 0.1);
    const outer = sgn * (0.5 + cheek);
    unitSlab(g, Math.min(inner, outer), Math.max(inner, outer), -0.5, 0.5, lift, -1, NEON.violet, 0.75);
  }
  unitSlab(g, -0.497, 0.497, -0.498, -0.47, lift, null, NEON.magenta, 1.7); // lip band
  unitSlab(g, -0.497, 0.497, 0.465, 0.49, lift, null, NEON.teal, 1.3); // approach band
  g.box(-0.5 - cheek, 0.5 + cheek, 0.84, 0.97, -0.516, -0.502, NEON.magenta, 1.2); // lip beam, behind the footprint
  return g.build();
}

/** One flat lamp tile centred on x = 0, lying on the deck just below the lip band. */
function buildLampTile(lift: number): THREE.BufferGeometry {
  const g = new NeonGeo();
  unitSlab(g, -0.065, 0.065, -0.45, -0.385, lift * 1.2, null, '#ffffff', 0);
  const geo = g.build();
  geo.deleteAttribute('color');
  geo.deleteAttribute('aGlow');
  return geo;
}

interface BeatRig {
  def: NeonRampDef;
  x: number; y: number; z: number;
  quat: THREE.Quaternion;
  height: number; // last written
}

function buildBeatRamps(ctx: BuildContext, defs: NeonRampDef[]): void {
  const owner = new Owner();
  const wedge = acquireNeonMaterial(ctx, 'wedge');
  let maxPeak = 0.1;
  let maxWidth = 1;
  for (const d of defs) {
    maxPeak = Math.max(maxPeak, d.height);
    maxWidth = Math.max(maxWidth, d.width);
  }
  const lift = PROUD / maxPeak;
  const wedgeGeo = owner.geo(buildBeatWedge(lift, 0.6 / maxWidth));
  const deck = createInstanced(owner, ctx.root, wedgeGeo, wedge.material, defs.length, 'ramp:beat:deck');
  const lampMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lampMat.name = 'neon:rampLamps';
  lampMat.colorNode = vec3(1);
  const lamps = createInstanced(
    owner, ctx.root, owner.geo(buildLampTile(lift)), lampMat, defs.length * RAMP_LAMPS, 'ramp:beat:lamps', true,
  );
  deck.receiveShadow = true;

  const rigs: BeatRig[] = defs.map((def) => {
    const pose = createRampPose(def, ctx.spline);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-pose.fx, -pose.fz));
    return { def, x: pose.x, y: pose.y, z: pose.z, quat, height: -1 };
  });

  const unlit = new THREE.Color(0.07, 0.025, 0.16);
  const lit = LAMP_COLOURS.map((c) => new THREE.Color(c).multiplyScalar(4.4));
  const level = new Float32Array(defs.length * RAMP_LAMPS);
  const shown = new Float32Array(defs.length * RAMP_LAMPS).fill(-1);

  const m4 = new THREE.Matrix4();
  const lampM = new THREE.Matrix4();
  const offset = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const colour = new THREE.Color();

  const setHeight = (i: number, h: number): void => {
    const r = rigs[i]!;
    r.height = h;
    m4.compose(pos.set(r.x, r.y, r.z), r.quat, sca.set(r.def.width, h, r.def.length));
    deck.setMatrixAt(i, m4);
    for (let k = 0; k < RAMP_LAMPS; k++) {
      lampM.multiplyMatrices(m4, offset.makeTranslation(LAMP_X[k]!, 0, 0));
      lamps.setMatrixAt(i * RAMP_LAMPS + k, lampM);
    }
  };
  const paint = (slot: number, k: number): void => {
    shown[slot] = level[slot]!;
    lamps.setColorAt(slot, colour.copy(unlit).lerp(lit[k]!, level[slot]!));
  };
  // built at the peak so any bounds computed from the instance matrices cover the whole travel
  rigs.forEach((r, i) => {
    setHeight(i, r.def.height);
    for (let k = 0; k < RAMP_LAMPS; k++) paint(i * RAMP_LAMPS + k, k);
  });

  const part: DynamicPart = {
    update(dt, time) {
      let moved = false;
      let recoloured = false;
      const step = dt / LAMP_FADE_S;
      for (let i = 0; i < rigs.length; i++) {
        const r = rigs[i]!;
        const h = beatRampHeight(r.def, time);
        if (h !== r.height) {
          setHeight(i, h);
          moved = true;
        }
        const struck = rampStepCount(time, r.def.beat!.offsetBeats);
        for (let k = 0; k < RAMP_LAMPS; k++) {
          const slot = i * RAMP_LAMPS + k;
          const target = k < struck ? 1 : 0;
          const v = level[slot]!;
          if (v !== target) level[slot] = v + Math.max(-step, Math.min(step, target - v));
          if (level[slot] !== shown[slot]) {
            paint(slot, k);
            recoloured = true;
          }
        }
      }
      if (moved) {
        deck.instanceMatrix.needsUpdate = true;
        lamps.instanceMatrix.needsUpdate = true;
      }
      if (recoloured) lamps.instanceColor!.needsUpdate = true;
    },
    dispose() {
      owner.dispose();
      wedge.release();
    },
  };
  ctx.addDynamic(part);
}

// ───────────────────────────── module ─────────────────────────────

interface HiddenRamp {
  group: THREE.Group;
  catastrophe: string;
}

export const buildNeonRamps: SceneryModule = (ctx) => {
  const defs = ctx.layout.ramps;
  if (defs.length === 0) return;
  const owned = new Owned();
  const crystal = acquireNeonMaterial(ctx, 'crystal');
  const deckMaterial = acquireNeonMaterial(ctx, 'deck');
  // the decks of all standing ramps together, as ONE mesh (kit chunks would cost a draw per cell)
  const decks = new GeoBuilder();
  const hidden: HiddenRamp[] = [];
  const beat: NeonRampDef[] = [];

  defs.forEach((def, i) => {
    if (isBeatRamp(def)) {
      beat.push(def as NeonRampDef);
      return;
    }
    const pose = createRampPose(def, ctx.spline);
    const sink: Sink = def.catastrophe
      ? owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow))
      : new KitSink(ctx.kit, pose.x, pose.z);
    const deck = def.catastrophe ? sink.custom(deckMaterial.material, false) : decks;
    staticRamp(ctx, def, pose, sink, crystal.material, deck, i);
    if (def.catastrophe) {
      const group = (sink as GroupSink).flush(`ramp:${i}:${def.kind}`);
      group.visible = false;
      ctx.root.add(group);
      owned.object(group);
      hidden.push({ group, catastrophe: def.catastrophe });
    }
  });

  if (decks.triangleCount > 0) {
    const mesh = new THREE.Mesh(decks.build(false), deckMaterial.material);
    mesh.name = 'ramp:static:decks';
    mesh.userData.noMerge = true;
    mesh.matrixAutoUpdate = false;
    owned.object(mesh, ctx.root);
  }

  if (beat.length > 0) buildBeatRamps(ctx, beat);

  const part: DynamicPart = {
    update(_dt, _time, _camera, world: WorldState | null) {
      for (let k = 0; k < hidden.length; k++) {
        const h = hidden[k]!;
        let visible = false;
        if (world) {
          for (let c = 0; c < world.catastrophes.length; c++) {
            const run: CatastropheRuntime = world.catastrophes[c]!;
            if (run.id === h.catastrophe) { visible = run.phase === 2; break; }
          }
        }
        if (h.group.visible !== visible) h.group.visible = visible;
      }
    },
    dispose() {
      owned.dispose();
      crystal.release();
      deckMaterial.release();
    },
  };
  ctx.addDynamic(part);
};
