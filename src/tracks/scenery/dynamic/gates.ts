/**
 * Timed floodgates (Ironvale Floodgate Sluice #4 and any other layout.gates entry).
 *
 * Each gate is a raised concrete intake: two pillars carrying a gate-house that swallows the door when it
 * is raised, a flared (bell-mouth) throat on the approach side, a heavy crimson steel door sliding in
 * slots (animated from world.gateOpen[i]; on menu backdrops from a looping `period` s cycle), hazard
 * chevrons, a steam cue, rotating crimson alarm beacons (#FF1A2B: cone beams + glow + pulsing light) and
 * amber strobes that flash while the gate is closing or closed.
 *
 * Local frame: origin on the water at the gate centre, local -Z = direction of travel (boats arrive from
 * +Z), +X = right. The opening spans width x height; the door rises into the gate-house above it.
 *
 * Kowloon draws the same gate as the roller shutter of a flooded car park (../kowloon/looks/shutter), its amber
 * lamps pulsing smoothly instead of strobing; opening, travel, beacons and timing are the shared ones.
 */
import * as THREE from 'three/webgpu';
import { color, mix, mx_noise_float, positionLocal, smoothstep, uniform, vec3 } from 'three/tsl';
import type { WorldState } from '../../../core/contracts';
import type { GateDef } from '../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import {
  chevronProfile, GroupSink, KitSink, LFrame, Owned, type Sink, type TimeUniform,
} from './propGeo';
import { kowloonShutterDoor, kowloonShutterStructure } from '../kowloon/looks/shutter';

const CRIMSON = '#FF1A2B';
const AMBER = '#FFAA22';
/** The amber gate strobes flash at 2.5 Hz, under the flash-safety limit (src/core/flashSafety.ts STROBE_MAX_HZ 2.78); each flash is 40 ms. */
const STROBE_HZ = 2.5;

interface GateRig {
  def: GateDef;
  door: THREE.Group;
  doorY0: number;
  travel: number;
  arms: THREE.Group[];
  armBeams: THREE.Mesh[];
  mist: THREE.Object3D[];
  phase: number;
  open: number;
  prevOpen: number;
  /** pulse strength read by the registered lights (written in update) */
  red: { v: number };
  amber: { v: number };
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function crimsonMaterial(owned: Owned): THREE.MeshStandardNodeMaterial {
  const m = owned.material(new THREE.MeshStandardNodeMaterial({ color: '#a8132a', metalness: 0.55, roughness: 0.42 }));
  m.name = 'gate-crimson';
  const n = mx_noise_float(vec3(positionLocal.x.mul(0.45), positionLocal.y.mul(0.09), positionLocal.z.mul(0.45)));
  const base = mix(color('#8e0f1f'), color('#cf1c32'), n.mul(0.5).add(0.5));
  const grime = smoothstep(-0.6, 2.4, positionLocal.y).oneMinus().mul(0.55);
  m.colorNode = mix(base, color('#2a0a10'), grime);
  return m;
}

function glowMaterial(owned: Owned, hex: string, u: TimeUniform): THREE.MeshBasicNodeMaterial {
  const m = owned.material(new THREE.MeshBasicNodeMaterial({ color: '#ffffff', toneMapped: false }));
  m.colorNode = color(hex).mul(u.mul(3.0)); // HDR so the lens/strobe blooms
  return m;
}

// ───────────────────────────── static structure ─────────────────────────────

function chevrons(sink: Sink, F: LFrame, x: number, z: number, hw: number, y0: number, y1: number, facing: number): void {
  const hazard = sink.surface('hazard', false);
  const dark = sink.surface('carbon', false);
  dark.box(F.m(x, (y0 + y1) / 2, z + facing * 0.015, hw * 2 + 0.2, y1 - y0 + 0.2, 0.03));
  const pitch = 0.78;
  const prof = chevronProfile(hw, 0.34, 0.26);
  for (let y = y0 + 0.1; y + 0.6 < y1; y += pitch) {
    hazard.prism(F.m(x, y, z + facing * 0.04, 1, 1, 1, facing > 0 ? 0 : Math.PI), prof, 0.04);
  }
}

function buildStructure(ctx: BuildContext, def: GateDef, F: LFrame, sink: Sink, beaconSpots: THREE.Vector3[], strobeSpots: THREE.Vector3[], ventSpots: THREE.Vector3[]): void {
  const Wg = def.width;
  const Hg = def.height;
  const conc = sink.surface('concrete');
  const dark = sink.surface('darkConcrete');
  const steel = sink.surface('rustSteel');
  const painted = sink.surface('paintedSteel');
  const lime = sink.surface('plaster', false);
  const pw = Math.max(2.2, Wg * 0.14);
  const px = Wg / 2 + pw / 2; // pillar centre x
  const total = Wg + 2 * pw;
  const houseTop = Hg * 2 + 1.2;
  const seg = Math.max(8, Math.round(12 * ctx.q.detail));

  // pillars (full depth 3.4) with wet bases, and the lintel + gate-house block above the opening
  for (const sgn of [-1, 1]) {
    conc.box(F.m(sgn * px, (Hg + 0.4) / 2 - 0.6, 0, pw, Hg + 1.0 + 0.4, 3.4));
    dark.box(F.m(sgn * px, -0.1, 0, pw + 0.12, 1.5, 3.5));
  }
  conc.box(F.m(0, Hg + (houseTop - Hg) / 2, 0, total, houseTop - Hg, 3.2));
  dark.box(F.m(0, Hg + 0.35, 1.62, total + 0.1, 0.7, 0.22)); // lintel beam face
  // slot frames: door guides on the inside faces of the pillars
  for (const sgn of [-1, 1]) {
    steel.box(F.m(sgn * (Wg / 2 + 0.05), Hg / 2 - 0.3, 0.55, 0.2, Hg + 0.8, 0.2));
    steel.box(F.m(sgn * (Wg / 2 + 0.05), Hg / 2 - 0.3, -0.55, 0.2, Hg + 0.8, 0.2));
  }
  // steel penstock frame around the mouth (flange beams with bolt rows)
  steel.box(F.m(0, Hg - 0.12, 1.2, Wg + 0.6, 0.45, 0.5));
  for (let i = 0; i < Math.round(Wg / 0.9); i++) {
    const x = -Wg / 2 + (i + 0.5) * (Wg / Math.round(Wg / 0.9));
    steel.cyl(F.m(x, Hg - 0.4, 1.48, 1, 1, 1, 0, Math.PI / 2), 0.11, 0.11, 0.07, 6, 'top');
  }
  // sill ramp: concrete lip under the door, dark and wet
  dark.box(F.m(0, -0.45, 1.3, Wg + 0.2, 0.5, 2.4));

  // housing front: panel seams, winch deck, railing and motor house
  for (let i = 1; i < 5; i++) {
    dark.box(F.m(0, Hg + (houseTop - Hg) * (i / 5), 1.62, total, 0.06, 0.03));
  }
  for (let i = 0; i <= 6; i++) dark.box(F.m(-total / 2 + (i / 6) * total, Hg + (houseTop - Hg) / 2, 1.62, 0.06, houseTop - Hg, 0.03));
  painted.box(F.m(0, houseTop + 0.7, -0.2, total * 0.5, 1.4, 2.0)); // winch / motor house
  steel.cyl(F.m(-total * 0.18, houseTop + 1.7, 0.9, 1, 1, 1, 0, 0, Math.PI / 2), 0.55, 0.55, total * 0.36, 12, 'both');
  for (let x = -total / 2 + 0.3; x <= total / 2; x += 2.2) steel.box(F.m(x, houseTop + 0.55, 1.45, 0.07, 1.1, 0.07));
  steel.box(F.m(0, houseTop + 1.05, 1.45, total, 0.07, 0.07));
  // cable hangers dropping to the door
  for (const sgn of [-1, 1]) steel.cyl(F.m(sgn * Wg * 0.3, Hg + 0.4, 0.55), 0.06, 0.06, houseTop - Hg - 0.4, 5, 'none');

  // hazard chevrons on both pillars
  for (const sgn of [-1, 1]) chevrons(sink, F, sgn * px, 1.72, pw * 0.4, 0.5, Hg + 0.7, 1);

  // flared bell-mouth: side walls spreading outward + upward-flared hood
  const phi = 0.42;
  const Lf = Math.max(8, Wg * 0.5);
  for (const sgn of [-1, 1]) {
    const x0 = sgn * (Wg / 2 + pw * 0.6);
    const theta = Math.atan2(-Math.cos(phi), sgn * Math.sin(phi));
    const wall = [0, -1.2, Lf, -1.2, Lf, 1.1, 0, Hg + 2.2];
    conc.prism(F.m(x0, 0, 1.7, 1, 1, 1, theta), wall, 1.3);
    // coping on the sloped top of each wall
    steel.prism(F.m(x0, 0, 1.7, 1, 1, 1, theta), [0, Hg + 2.2, Lf, 1.1, Lf, 1.28, 0, Hg + 2.38], 1.5);
    // wet staining at the foot
    dark.prism(F.m(x0, 0, 1.7, 1, 1, 1, theta), [0, -1.25, Lf, -1.25, Lf, 0.3, 0, 0.9], 1.34);
    const tip = new THREE.Vector3();
    F.point(x0 + sgn * Math.sin(phi) * Lf, 1.3, 1.7 + Math.cos(phi) * Lf, tip);
    beaconSpots.push(tip);
    const st = new THREE.Vector3();
    F.point(x0 + sgn * Math.sin(phi) * Lf * 0.55, 2.6, 1.7 + Math.cos(phi) * Lf * 0.55, st);
    strobeSpots.push(st);
    const vent = new THREE.Vector3();
    F.point(x0 + sgn * Math.sin(phi) * Lf * 0.3, 2.6, 1.7 + Math.cos(phi) * Lf * 0.3, vent);
    ventSpots.push(vent);
  }
  // hood: lower face rises from the lintel to Hg+3.5 over 5.5 m so vaulting boats are never clipped
  const hoodLen = 6;
  const hoodAng = Math.atan2(3.4, hoodLen);
  conc.box(F.m(
    0, Hg + 1.7 + 0.25 * Math.cos(hoodAng), 1.6 + hoodLen / 2 - 0.25 * Math.sin(hoodAng),
    total - 0.4, 0.5, Math.hypot(hoodLen, 3.4), 0, -hoodAng,
  ));
  lime.box(F.m(0, Hg + 0.12, 1.65, total - 0.3, 0.2, 0.2));
  // roof beacon mounts and strobes on the gate-house
  for (const sgn of [-1, 1]) {
    painted.cyl(F.m(sgn * (total / 2 - 1.0), houseTop, 1.1), 0.45, 0.4, 0.5, seg, 'both');
    beaconSpots.push(F.point(sgn * (total / 2 - 1.0), houseTop + 0.5, 1.1, new THREE.Vector3()));
    strobeSpots.push(F.point(sgn * (total / 2 - 0.4), Hg + 2.6, 1.8, new THREE.Vector3()));
  }
}

// ───────────────────────────── door ─────────────────────────────

function buildDoor(ctx: BuildContext, def: GateDef, owned: Owned, crimson: THREE.Material): { group: THREE.Group; y0: number; travel: number } {
  const Wg = def.width;
  const Hg = def.height;
  const y0 = -0.6;
  const dh = Hg + 0.7;
  const dw = Wg + 0.6;
  const sink = owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow));
  const F = new LFrame(0, 0, 0, 0);
  const crim = sink.custom(crimson, true);
  const steel = sink.surface('rustSteel');
  const dark = sink.surface('carbon');
  const hazard = sink.surface('hazard');

  crim.box(F.m(0, dh / 2, 0, dw, dh, 0.5));
  // horizontal girders (both faces) and vertical stiffeners
  const nG = Math.max(3, Math.round(dh / 1.4));
  for (let i = 0; i <= nG; i++) {
    const y = 0.25 + (i / nG) * (dh - 0.5);
    crim.box(F.m(0, y, 0.34, dw - 0.2, 0.32, 0.2));
    crim.box(F.m(0, y, -0.34, dw - 0.2, 0.32, 0.2));
  }
  const nS = Math.max(3, Math.round(Wg / 2.6));
  for (let i = 0; i <= nS; i++) {
    const x = -dw / 2 + 0.4 + (i / nS) * (dw - 0.8);
    crim.box(F.m(x, dh / 2, 0.3, 0.26, dh - 0.4, 0.14));
  }
  // rivet rows along the girders
  const rs = 1.1 / Math.max(0.5, ctx.q.density);
  for (let i = 0; i <= nG; i += 2) {
    const y = 0.25 + (i / nG) * (dh - 0.5);
    for (let x = -dw / 2 + 0.5; x < dw / 2 - 0.4; x += rs) steel.box(F.m(x, y + 0.11, 0.455, 0.07, 0.07, 0.04));
  }
  // hazard-striped base plate and a warning plate with the gate number bar
  dark.box(F.m(0, 0.9, 0.27, dw - 0.5, 1.3, 0.04));
  const stripes = Math.max(8, Math.round(dw / 0.7));
  const hw = (dw - 0.5) / stripes / 2;
  for (let i = 0; i < stripes; i++) {
    const x = -dw / 2 + 0.25 + (i + 0.5) * ((dw - 0.5) / stripes);
    hazard.prism(F.m(x, 0.3, 0.3), [-hw, 0, hw * 0.4, 0, hw, 1.2, -hw * 0.4, 1.2], 0.03);
  }
  // end guides (the door edges that ride in the slots)
  for (const sgn of [-1, 1]) steel.box(F.m(sgn * (dw / 2 - 0.05), dh / 2, 0, 0.12, dh, 0.8));
  const group = sink.flush('gate-door');
  ctx.root.add(group);
  owned.object(group);
  return { group, y0, travel: Hg + 0.95 };
}

// ───────────────────────────── module ─────────────────────────────

export const buildGates: SceneryModule = (ctx) => {
  const defs = ctx.layout.gates;
  if (defs.length === 0) return;
  const owned = new Owned();
  const crimson = crimsonMaterial(owned);
  const uRed = uniform(1);
  const uAmber = uniform(1);
  const glowRed = glowMaterial(owned, CRIMSON, uRed);
  const glowAmber = glowMaterial(owned, AMBER, uAmber);
  const rigs: GateRig[] = [];
  const carPark = ctx.layout.id === 'kowloon';

  defs.forEach((def, gi) => {
    const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
    const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
    const kit = new KitSink(ctx.kit, fr.x, fr.z);
    const beacons: THREE.Vector3[] = [];
    const strobes: THREE.Vector3[] = [];
    const vents: THREE.Vector3[] = [];
    if (carPark) kowloonShutterStructure(ctx, def, F, beacons, strobes, vents);
    else buildStructure(ctx, def, F, kit, beacons, strobes, vents);

    // door
    const d = carPark ? kowloonShutterDoor(ctx, def, owned) : buildDoor(ctx, def, owned, crimson);
    d.group.position.set(fr.x, fr.y + d.y0, fr.z);
    d.group.rotation.y = fr.yaw;

    // beacons: base + lens (static), rotating cone beams (animated), lights
    const red = { v: 1 };
    const amber = { v: 1 };
    const arms: THREE.Group[] = [];
    const armBeams: THREE.Mesh[] = [];
    const painted = kit.surface('paintedSteel');
    beacons.forEach((p, k) => {
      painted.cyl(new THREE.Matrix4().makeTranslation(p.x, p.y - 0.05, p.z), 0.32, 0.28, 0.3, 8, 'both');
      ctx.kit.custom(glowRed, p.x, p.z).sphere(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y + 0.35, p.z), new THREE.Quaternion(), new THREE.Vector3(0.3, 0.3, 0.3)), 10, 7);
      const arm = new THREE.Group();
      arm.position.set(p.x, p.y + 0.35, p.z);
      // one sweeping cone per beacon (a rotating lighthouse beam); the arm turns about +Y
      const beam = ctx.fx.beam({ radiusBottom: 0.12, radiusTop: 2.8, height: 20, color: CRIMSON, intensity: 1.25, flicker: 0 });
      beam.rotation.z = -Math.PI / 2;
      arm.add(beam);
      armBeams.push(beam);
      arm.userData['dir'] = k % 2 ? 1 : -1;
      arm.userData['phase'] = (gi * 3 + k) * 1.7;
      owned.object(arm, ctx.root);
      arms.push(arm);
      const ph = (gi * 5 + k) * 0.9;
      ctx.lights.add({
        x: p.x, y: p.y + 0.6, z: p.z, color: CRIMSON, intensity: 520, distance: 46, volumetric: 0.6, // sector:lights
        pulse: (t) => red.v * (0.3 + 0.7 * Math.max(0, Math.sin(t * 4.2 + ph))),
      });
    });
    // amber strobes
    const sMat = ctx.kit.custom(glowAmber, fr.x, fr.z);
    strobes.forEach((p, k) => {
      sMat.box(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), fr.yaw), new THREE.Vector3(0.5, 0.3, 0.4)));
      painted.box(new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y - 0.22, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), fr.yaw), new THREE.Vector3(0.62, 0.14, 0.5)));
      const ph = (gi * 3 + k) * 0.37;
      ctx.lights.add({
        x: p.x, y: p.y, z: p.z, color: AMBER, intensity: 380, distance: 32,
        pulse: carPark ? (t) => amber.v * (0.45 + 0.3 * Math.sin(t * 5 + ph)) : (t) => amber.v * (((t * STROBE_HZ + ph) % 1) < 0.1 ? 1 : 0),
      });
    });
    // steam cue: the VFX mist volume only (fx.mist shells next to the penstock curtain stack up into grey bowls)
    const mist: THREE.Object3D[] = [];
    ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z + 0, radius: Math.max(8, def.width * 0.7), height: def.height * 0.8, density: 0.2 });

    rigs.push({
      def, door: d.group, doorY0: fr.y + d.y0, travel: d.travel, arms, armBeams, mist, phase: gi * 2.1,
      open: 0, prevOpen: 0, red, amber,
    });
  });

  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      let alarmAny = 0;
      for (let i = 0; i < rigs.length; i++) {
        const g = rigs[i]!;
        let open: number;
        if (world) {
          open = world.gateOpen[i] ?? 0;
        } else {
          // menu backdrop: looping cycle with 1.5 s slides
          const p = g.def.period;
          const t = (((time + g.phase) % p) + p) % p;
          const tOpen = p * g.def.openFraction;
          open = t < tOpen ? smooth(0, 1.5, t) * (1 - smooth(tOpen - 1.5, tOpen, t)) : 0;
        }
        g.prevOpen = g.open;
        g.open = open;
        g.door.position.y = g.doorY0 + g.travel * open;
        // alarm level: full while closing/closed, a dim idle glow when fully open
        const alarm = 1 - smooth(0.85, 1.0, open);
        g.red.v = 0.12 + 0.88 * alarm;
        g.amber.v = alarm;
        alarmAny = Math.max(alarmAny, alarm);
        for (let k = 0; k < g.arms.length; k++) {
          const a = g.arms[k]!;
          a.rotation.y = (a.userData['dir'] as number) * time * 3.4 + (a.userData['phase'] as number);
        }
        const beamsOn = alarm > 0.05;
        for (let k = 0; k < g.armBeams.length; k++) if (g.armBeams[k]!.visible !== beamsOn) g.armBeams[k]!.visible = beamsOn;
        const steam = open < 0.9;
        for (let k = 0; k < g.mist.length; k++) if (g.mist[k]!.visible !== steam) g.mist[k]!.visible = steam;
      }
      // shared materials: lens pulse and strobe flash (computed here, no TSL time needed)
      uRed.value = 0.25 + 0.75 * alarmAny * (0.55 + 0.45 * Math.sin(time * 4.2));
      uAmber.value = alarmAny * (carPark ? 0.45 + 0.3 * Math.sin(time * 5) : ((time * STROBE_HZ) % 1) < 0.1 ? 1 : 0.12) + 0.1;
    },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
