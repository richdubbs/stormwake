/**
 * Neon timed gates: the IRIS. A jellyfish's eye that opens on the bar line. The course's own one (the Third Eye, secret C)
 * is open for the whole of its period (RIDE_IRIS.openFraction 1): it is built open and stays open.
 *
 * The physics gate is a box `width` x `height` that blocks a hull while its openness is under GATE_PASSABLE. The iris covers
 * that box: IRIS_BLADES overlapping petal-shaped blades fan out from the centre of the opening, wide enough to cover its
 * corners. Opening, each blade shortens toward the rim (its outer edge stays put) and the fan twists, so the aperture
 * grows to a circle that clears the corners of the box and the blades end as a thin ring of petals round it. The blades
 * are ONE instanced mesh (a draw call per gate), cut off at the water line in the shader so that none hangs under the
 * channel. Everything else is thin light: an arch of wire over the eye with lashes, two posts, a row of lamps.
 *
 * WHAT TELLS YOU WHEN IT OPENS. Three things, all smooth: the blades warm from violet to teal in the second before it opens
 * (and stay teal while it is open); four lamps on the arch light one per beat in the last four beats, like the heart ramp's
 * steps (1 beat to go: all four); and the aperture itself. The cycle comes from `gateOpenAt`, a copy of the simulation's
 * schedule (physics/world/gates.gateIsOpenAt, held equal by tests/ride-neon-art.test.ts): with a world the openness is
 * world.gateOpen[i] (so the picture is exactly what the sim decided), on a menu backdrop it is the same schedule, eased.
 *
 * FLASH RULES. The only things that change are the aperture (0.35 s, eased), the blades' colour (a ramp of 0.35 s once a
 * cycle) and four lamps that rise in 0.11 s: nothing repeats faster than once per 1.6 s bar, and the spin of the blades
 * (IRIS_TWIST in GATE_EASE_S) is under the 2.5 Hz rotation limit (rotationIsSafe). Brightness is scaled by the governed
 * glow and pulse only. update() allocates nothing.
 *
 * Every gate of a neon layout is drawn as an iris, whatever its `style` (the neon course has no floodgates).
 */
import * as THREE from 'three/webgpu';
import {
  BEAT_S, SONG_OFFSET_TICKS, TICKS_PER_BEAT, TICK_HZ, simTickAt, songBeatAt,
} from '../../../../core/beatClock';
import type { WorldState } from '../../../../core/contracts';
import { FLASH_ATTACK_S, beatSwellCurve, registerPattern } from '../../../../core/flashSafety';
import { saturate, smoothstep, wrap } from '../../../../core/math';
import type { GateDef } from '../../../../core/types';
import { T } from '../../../../rendering/vfx/tsl';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../../kit/types';
import { Owner, createInstanced } from '../gameplayKit';
import { LocalFrame } from '../gateKit';
import { artGain, lumaColour, nearFade } from './curtains';
import { NEON, type Vec3 } from './neonKit';

// ───────────────────────────── the schedule (a copy of the simulation's) ─────────────────────────────

/** Seconds from fully closed to fully open (physics GATE_EASE). */
export const GATE_EASE_S = 0.35;
/** The phase of a gate without `phaseBeats`: this share of its period per list index (physics GATE_PHASE). */
const GATE_PHASE = 0.37;

/** Is the gate's window open at sim time `time`? The same rule as physics/world/gates.gateIsOpenAt. */
export function gateOpenAt(def: GateDef, index: number, time: number): boolean {
  if (def.phaseBeats !== undefined) {
    const periodTicks = Math.max(1, Math.round(def.period * TICK_HZ));
    const into = wrap(simTickAt(time) - SONG_OFFSET_TICKS - Math.round(def.phaseBeats * TICKS_PER_BEAT), periodTicks);
    return into < def.openFraction * periodTicks;
  }
  return (time + index * def.period * GATE_PHASE) % def.period < def.openFraction * def.period;
}

/** A song-locked gate starts moving half an ease early, so that it is passable exactly when its window opens (physics `lead`). */
export function gateLead(def: GateDef): number {
  return def.phaseBeats === undefined ? 0 : GATE_EASE_S * 0.5;
}

/** 1 for a gate that is open for the whole of its period (it never shuts, so it is built open), else 0: built closed. */
export const builtOpen = (def: GateDef): 0 | 1 => (def.openFraction >= 1 ? 1 : 0);

/** 0 when the gate is open (or will not open within four beats), else the number of beats, 1..4, until it does. */
export function beatsToOpen(def: GateDef, index: number, time: number): number {
  const lead = gateLead(def);
  if (gateOpenAt(def, index, time + lead)) return 0;
  for (let b = 1; b <= IRIS_LAMPS; b++) if (gateOpenAt(def, index, time + lead + b * BEAT_S)) return b;
  return 0;
}

// ───────────────────────────── the iris ─────────────────────────────

export const IRIS_BLADES = 8;
/** Half the angle of one blade: 1.12 times its half share of the circle, so that neighbours overlap by 12 %. */
export const IRIS_HALF_ANGLE = (1.12 * Math.PI) / IRIS_BLADES;
/** The fan twists by this much while it opens. */
export const IRIS_TWIST = 0.38;
export const IRIS_LAMPS = 4;
/** The blades start to warm this long before the window opens. */
export const IRIS_WARN_S = 1.2;
/** The aperture is open from this fraction of the gate's openness (the sim lets boats through at 0.5, a little before). */
const OPEN_FROM = 0.08;
const OPEN_TO = 0.6;
const LAMP_LIT = 3;

/** The spokes of the iris turn through IRIS_TWIST in GATE_EASE_S: well under the 2.5 Hz limit of core/flashSafety. */
export const IRIS_SPIN_REV_PER_S = IRIS_TWIST / (Math.PI * 2) / GATE_EASE_S;
/**
 * The iris's patterns, registered in core/flashSafety: the veins that run along a blade (a faint ripple: the registry's
 * flicker-free 0.09, the contrast the shader takes), and the bright edge lines of the blades and of the rim, which are thin
 * (a few degrees wide) and so a small share of the picture. The colours of the blades alternate at equal luminance.
 */
export const IRIS_PATTERN = registerPattern({ name: 'rideArt:irisBlades', periodM: 10, scrollMps: 0, contrast: 0.09, area: 0.3 });
export const IRIS_EDGES = registerPattern({ name: 'rideArt:irisEdges', periodM: 10, scrollMps: 0, contrast: 0.7, area: 0.015 });

export interface IrisPlan {
  /** Height of the eye's centre over the gate's base. */
  cy: number;
  /** Distance of the farthest corner of the opening from the centre. */
  corner: number;
  /** Length of a blade (apex to rim) and the radius of the closed iris. */
  length: number;
  /** Share of its length a blade has left when fully open: its inner edge is then `corner + 0.3` from the centre. */
  kMin: number;
}

export function irisPlan(def: GateDef): IrisPlan {
  const corner = Math.hypot(def.width / 2, def.height / 2);
  const length = corner + 1.6;
  return { cy: def.height / 2, corner, length, kMin: 1.3 / length };
}

/** How far a blade has shortened (`k` 1 closed .. kMin open) and twisted at gate openness `open` (0..1). */
export function irisBlade(plan: IrisPlan, open: number, out: { k: number; twist: number } = { k: 1, twist: 0 }): { k: number; twist: number } {
  const e = smoothstep(OPEN_FROM, OPEN_TO, saturate(open));
  out.k = 1 - e * (1 - plan.kMin);
  out.twist = e * IRIS_TWIST;
  return out;
}

/** Distance from the eye's centre to the inner edge of the blades: the aperture's radius. */
export function irisAperture(plan: IrisPlan, open: number): number {
  return plan.length * (1 - irisBlade(plan, open).k);
}

/** One blade: a fan from its apex at the origin, along +X, with the rim an arc. attribute aBlade = (radial 0..1, across -1..1). */
function bladeGeometry(plan: IrisPlan): THREE.BufferGeometry {
  const steps = 8;
  const pos: number[] = [0, 0, 0];
  const attr: number[] = [0, 0];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 - 1;
    const phi = t * IRIS_HALF_ANGLE;
    pos.push(Math.cos(phi) * plan.length, Math.sin(phi) * plan.length, 0);
    attr.push(Math.cos(phi), t);
  }
  const index: number[] = [];
  for (let i = 0; i < steps; i++) index.push(0, i + 1, i + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(attr, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

function bladeMaterial(ctx: BuildContext, baseY: number): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'ride:iris';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.fog = false;
  const a = T.attribute('aBlade', 'vec2');
  const rim = T.smoothstep(0.95, 1.0, T.abs(a.y));
  const outer = T.smoothstep(0.95, 1.0, a.x);
  const pupil = T.smoothstep(0.2, 0.0, a.x);
  const vein = T.smoothstep(0.88, 1.0, T.abs(T.sin(a.y.mul(7)))).mul(IRIS_PATTERN.contrast);
  const body = a.x.mul(0.5).add(0.5).add(vein);
  // the instance colour (the blade's warmth) multiplies this
  m.colorNode = T.vec3(1, 1, 1).mul(body.add(rim.add(outer).mul(IRIS_EDGES.contrast)).add(pupil.mul(0.6))).mul(artGain(ctx.trip));
  // nothing under the water line, and nothing in the lens
  const above = T.step(baseY, T.positionWorld.y);
  m.opacityNode = T.clamp(T.float(0.62).add(rim.add(outer).mul(0.3)).mul(nearFade()).mul(above), 0, 1);
  return m;
}

// ───────────────────────────── module ─────────────────────────────

const WARM = [NEON.magenta, NEON.violet, NEON.rose, NEON.violet, NEON.magenta, NEON.violet, NEON.rose, NEON.violet] as const;
const COOL = [NEON.teal, NEON.cyan, NEON.gold, NEON.cyan, NEON.teal, NEON.cyan, NEON.gold, NEON.cyan] as const;
const LAMP_COLOURS = [NEON.cyan, NEON.teal, NEON.gold, NEON.magenta] as const;

interface IrisRig {
  def: GateDef;
  plan: IrisPlan;
  blades: THREE.InstancedMesh;
  lamps: THREE.InstancedMesh;
  /** Gate origin in the world: the frame at (s, u) lifted by h. */
  x: number; y: number; z: number; yaw: number;
  warm: THREE.Color[];
  cool: THREE.Color[];
  /** Eased openness on a menu backdrop. */
  level: number;
  /** Last openness written to the blade matrices; the warmth shown. */
  shownOpen: number;
  warmth: number;
  shownWarmth: number;
  lamp: Float32Array;
  lampShown: Float32Array;
  /** Read by the registered light. */
  open: number;
  swell: number;
}

export const buildNeonGates: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.gates;
  if (defs.length === 0) return;
  const owner = new Owner();
  const rigs: IrisRig[] = [];
  const f = {} as TrackFrame;
  const lampGeo = owner.geo(new THREE.BoxGeometry(1.3, 0.55, 0.3));
  const lampMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lampMat.name = 'ride:irisLamps';
  lampMat.colorNode = T.vec3(1);

  defs.forEach((def, gi) => {
    ctx.frame(def.branch, def.s, def.u, def.h ?? 0, f);
    const plan = irisPlan(def);
    const lf = new LocalFrame(f.x, f.y, f.z, f.yaw);
    const wire = (colour: string, intensity: number) => ctx.kit.emissive(colour, intensity, f.x, f.z);

    // the arch over the eye: a ring of light, its second ring, the lashes and the two posts to the water line
    const R = plan.length + 0.5;
    const ringN = 28;
    const at = (r: number, t: number): Vec3 => [r * Math.cos(Math.PI * t), plan.cy + r * Math.sin(Math.PI * t), 0];
    for (let i = 0; i < ringN; i++) {
      lf.strut(wire(NEON.cyan, 3.2), at(R, i / ringN), at(R, (i + 1) / ringN), 0.45);
      lf.strut(wire(NEON.violet, 2.2), at(R - 0.9, i / ringN), at(R - 0.9, (i + 1) / ringN), 0.2);
      if (i % 2 === 1) {
        const lash = 1.2 + 1.4 * (((i * 7 + gi * 3) % 5) / 4);
        lf.strut(wire(NEON.magenta, 2.6), at(R, (i + 0.5) / ringN), at(R + lash, (i + 0.5) / ringN), 0.2);
      }
    }
    for (const sgn of [-1, 1]) {
      lf.strut(wire(NEON.violet, 2.4), [sgn * R, plan.cy, 0], [sgn * R, 0, 0], 0.4);
      ctx.kit.emissive(NEON.teal, 2.6, f.x, f.z).cyl(lf.xf(sgn * R, -0.1, 0), 0.9, 0.7, 0.5, 8, 'both');
    }

    // blades, hidden at the water line
    const geo = owner.geo(bladeGeometry(plan));
    const material = owner.mat(bladeMaterial(ctx, f.y - 0.2));
    const blades = createInstanced(owner, ctx.root, geo, material, IRIS_BLADES, `gate:iris:${gi}`, true);
    blades.userData.noMerge = true;
    blades.renderOrder = 3;
    const lamps = createInstanced(owner, ctx.root, lampGeo, lampMat, IRIS_LAMPS, `gate:irisLamps:${gi}`, true);
    lamps.userData.noMerge = true;
    blades.position.set(f.x, f.y, f.z);
    blades.rotation.y = f.yaw;
    lamps.position.set(f.x, f.y, f.z);
    lamps.rotation.y = f.yaw;

    const rig: IrisRig = {
      def, plan, blades, lamps, x: f.x, y: f.y, z: f.z, yaw: f.yaw,
      warm: WARM.map((c) => lumaColour(c, 0.5)), cool: COOL.map((c) => lumaColour(c, 0.62)),
      level: 0, shownOpen: -1, warmth: 0, shownWarmth: -1,
      lamp: new Float32Array(IRIS_LAMPS), lampShown: new Float32Array(IRIS_LAMPS).fill(-1), open: 0, swell: 0,
    };
    // lamps sit on the arch, over the middle of the eye
    const m = new THREE.Matrix4();
    for (let k = 0; k < IRIS_LAMPS; k++) {
      m.makeTranslation((k - (IRIS_LAMPS - 1) / 2) * 1.7, plan.cy + R + 0.2, 0.2);
      lamps.setMatrixAt(k, m);
    }
    lamps.instanceMatrix.needsUpdate = true;
    rigs.push(rig);

    ctx.lights.add({
      x: f.x, y: f.y + plan.cy, z: f.z, color: NEON.teal, intensity: 320, distance: 52,
      pulse: () => 0.3 + 0.7 * (0.75 * rig.open + 0.25 * rig.swell),
    });
  });

  const unlit = new THREE.Color(0.07, 0.025, 0.16);
  const lampLit = LAMP_COLOURS.map((c) => new THREE.Color(c).multiplyScalar(LAMP_LIT));
  const colour = new THREE.Color();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const state = { k: 1, twist: 0 };

  const place = (rig: IrisRig, open: number): void => {
    irisBlade(rig.plan, open, state);
    const inner = rig.plan.length * (1 - state.k);
    for (let i = 0; i < IRIS_BLADES; i++) {
      const theta = (i / IRIS_BLADES) * Math.PI * 2 + state.twist;
      q.setFromAxisAngle(zAxis, theta);
      // alternate blades stand a hair apart, so that overlapping ones never fight for the same depth
      pos.set(Math.cos(theta) * inner, rig.plan.cy + Math.sin(theta) * inner, (i % 2 === 0 ? -1 : 1) * 0.05);
      rig.blades.setMatrixAt(i, m4.compose(pos, q, sca.set(state.k, 1, 1)));
    }
    rig.blades.instanceMatrix.needsUpdate = true;
    rig.shownOpen = open;
  };
  const warm = (rig: IrisRig, w: number): void => {
    for (let i = 0; i < IRIS_BLADES; i++) rig.blades.setColorAt(i, colour.copy(rig.warm[i]!).lerp(rig.cool[i]!, w));
    rig.blades.instanceColor!.needsUpdate = true;
    rig.shownWarmth = w;
  };
  rigs.forEach((rig) => {
    // a gate that never shuts is open, teal and lit from the first frame: no closed picture before the first update
    const start = builtOpen(rig.def);
    rig.level = start;
    rig.open = start;
    rig.lamp.fill(start);
    rig.lampShown.fill(start);
    place(rig, start);
    warm(rig, start);
    for (let k = 0; k < IRIS_LAMPS; k++) rig.lamps.setColorAt(k, start ? lampLit[k]! : unlit);
    rig.lamps.instanceColor!.needsUpdate = true;
  });

  const part: DynamicPart = {
    update(dt, time, _camera, world: WorldState | null) {
      const swell = beatSwellCurve(songBeatAt(time));
      for (let i = 0; i < rigs.length; i++) {
        const rig = rigs[i]!;
        const def = rig.def;
        const lead = gateLead(def);
        let open: number;
        if (world) {
          open = world.gateOpen[i] ?? 0;
        } else {
          // a menu backdrop: the same schedule, eased the way the sim eases it
          const target = gateOpenAt(def, i, time + lead) ? 1 : 0;
          const step = dt / GATE_EASE_S;
          rig.level += Math.max(-step, Math.min(step, target - rig.level));
          open = rig.level * rig.level * (3 - 2 * rig.level);
        }
        rig.open = open;
        rig.swell = swell;
        if (Math.abs(open - rig.shownOpen) > 1e-4) place(rig, open);

        // warmth: the second before the window opens, and while it is open
        const coming = gateOpenAt(def, i, time + lead + IRIS_WARN_S) || open > 0.5 ? 1 : 0;
        const wStep = dt / GATE_EASE_S;
        rig.warmth += Math.max(-wStep, Math.min(wStep, coming - rig.warmth));
        if (Math.abs(rig.warmth - rig.shownWarmth) > 0.004) warm(rig, rig.warmth);

        // lamps: one per beat in the last four beats, all four while it is open
        const b = open > 0.5 ? 0 : beatsToOpen(def, i, time);
        const lit = open > 0.5 ? IRIS_LAMPS : b === 0 ? 0 : IRIS_LAMPS + 1 - b;
        let lampChanged = false;
        const lStep = dt / FLASH_ATTACK_S;
        for (let k = 0; k < IRIS_LAMPS; k++) {
          const target = k < lit ? 1 : 0;
          const v = rig.lamp[k]!;
          if (v !== target) rig.lamp[k] = v + Math.max(-lStep, Math.min(lStep, target - v));
          if (rig.lamp[k] !== rig.lampShown[k]) {
            rig.lampShown[k] = rig.lamp[k]!;
            rig.lamps.setColorAt(k, colour.copy(unlit).lerp(lampLit[k]!, rig.lamp[k]!));
            lampChanged = true;
          }
        }
        if (lampChanged) rig.lamps.instanceColor!.needsUpdate = true;
      }
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
