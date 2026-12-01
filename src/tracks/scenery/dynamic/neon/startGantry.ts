/**
 * Neon start / finish gantry: a blazing lotus gantry over the line at main s = 0 and the start-light span ahead of
 * the grid. Both spans stay NEON_CLEARANCE_M above the water of every channel.
 *
 * No strobe hoops, no checker chase. Lamp changes ease over LAMP_FADE_S.
 * Bus: 'countdown' 3,2,1 lights 2,4,5 red lamps, 0 (GO) lights all green for 2.5 s then off. When the player's boat
 * ends a lap or finishes, the lamps and light erupt once in a smooth rainbow swell.
 * Dynamic draw calls: one (the five lamps); everything else is merged into the kit.
 */
import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { FLASH_MIN_ONSET_SPACING_S } from '../../../../core/flashSafety';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { xf } from '../../kit/GeoBuilder';
import { Owner, createInstanced } from '../gameplayKit';
import { ChannelIndex, NEON, NEON_RAINBOW, acquireNeonMaterial, planArch, type ArchPlan } from './neonKit';

const GO_SECONDS = 2.5;
export const LAMP_FADE_S = 0.15;
/** The lap / finish eruption. */
export const PARTY_ATTACK_S = 0.15;
export const PARTY_RELEASE_S = 1.1;
/** The start lamps hang this far ahead of the front grid row: far enough to be in view although they are high. */
export const START_LIGHT_AHEAD_M = 55;

const PETALS = [NEON.violet, NEON.magenta, NEON.rose, NEON.gold, NEON.lime, NEON.teal, NEON.cyan, NEON.violet, NEON.magenta];

/** Crystal tower (or the floating span end when no clear spot exists) with a pod base and vertical light lines. */
function tower(
  ctx: BuildContext, crystal: THREE.Material, plan: ArchPlan, x: number, base: number, radius: number, top: number,
  line: string,
): void {
  const { lf, frame } = plan;
  const body = ctx.kit.custom(crystal, frame.x, frame.z, true);
  body.cyl(lf.xf(x, base - 2, 0), radius * 1.5, radius * 1.5, 2.6, 6, 'both');
  body.cyl(lf.xf(x, base + 0.6, 0), radius, radius * 0.62, top - base - 0.6, 6, 'none');
  body.cyl(lf.xf(x, top, 0), radius * 0.62, 0.05, 3.2, 6, 'none');
  ctx.kit.emissive(NEON.cyan, 3.2, frame.x, frame.z).torus(lf.xf(x, base + 0.75, 0), radius * 1.55, 0.18, 18, 5);
  const glow = ctx.kit.emissive(line, 3.2, frame.x, frame.z);
  for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) {
    lf.strut(
      glow, [x + dx * radius * 0.9, base + 1.4, dz * radius * 0.9], [x + dx * radius * 0.6, top - 0.4, dz * radius * 0.6], 0.16,
    );
  }
}

export const buildNeonStartGantry: SceneryModule = (ctx: BuildContext) => {
  const owner = new Owner();
  const crystal = acquireNeonMaterial(ctx, 'crystal');
  const index = new ChannelIndex(ctx.spline);

  // ── finish gantry at the line ──
  const g = planArch(ctx, index, 0, 0, { margin: 4, postRadius: 2.4, depth: 3 });
  {
    const { lf, frame, xl, xr, deck } = g;
    const mid = (xl + xr) / 2;
    const span = xr - xl;
    if (g.postL) tower(ctx, crystal.material, g, xl, g.baseL, 2.3, deck + 7, NEON.violet);
    if (g.postR) tower(ctx, crystal.material, g, xr, g.baseR, 2.3, deck + 7, NEON.magenta);
    ctx.kit.surface('carbon', frame.x, frame.z).box(lf.xf(mid, deck + 1.3, 0, span + 2, 2.2, 1.6));
    for (const [y, z, colour] of [
      [0.28, 0.9, NEON.cyan], [0.28, -0.9, NEON.cyan], [2.34, 0.9, NEON.magenta], [2.34, -0.9, NEON.magenta],
    ] as const) {
      ctx.kit.emissive(colour, 3.4, frame.x, frame.z).box(lf.xf(mid, deck + y, z, span + 2, 0.3, 0.14));
    }
    // lotus crown: petals fanning across the span (a lateral gradient, nothing repeats along travel)
    const reach = Math.min(18, span * 0.28);
    PETALS.forEach((colour, i) => {
      const t = i / (PETALS.length - 1);
      const a = Math.PI * (0.08 + 0.84 * t);
      const len = 5 + 5 * Math.sin(a);
      const x = mid - Math.cos(a) * reach;
      const y = deck + 2.6 + Math.sin(a) * 3.4;
      const lean = (t - 0.5) * 1.7;
      const petal = [0, -len * 0.5, 1.25, 0, 0, len * 0.5, -1.25, 0];
      const m = lf.xf(x - Math.sin(lean) * len * 0.25, y + Math.cos(lean) * len * 0.25, 0, 1, 1, 1, 0, 0, lean);
      ctx.kit.custom(crystal.material, frame.x, frame.z).prism(m, petal, 0.3);
      const m2 = lf.xf(x - Math.sin(lean) * len * 0.25, y + Math.cos(lean) * len * 0.25, 0.24, 0.42, 0.86, 1, 0, 0, lean);
      ctx.kit.emissive(colour, 3.0, frame.x, frame.z).prism(m2, petal, 0.1);
    });
    const lp = lf.world(mid, deck - 1.5, 3, new THREE.Vector3());
    ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: NEON.ice, intensity: 260, distance: 60 });
  }

  // ── start-light span ahead of the front grid row; lamps face the boats (+Z) ──
  const s = ctx.layout.startS + START_LIGHT_AHEAD_M;
  const a = planArch(ctx, index, 0, s, { margin: 2.8, postRadius: 1.8, depth: 2, minHalfSpan: 12 });
  const barW = 21;
  const lampY = a.deck + 1.9;
  {
    const { lf, frame, xl, xr, deck } = a;
    if (a.postL) tower(ctx, crystal.material, a, xl, a.baseL, 1.4, deck + 4.4, NEON.cyan);
    if (a.postR) tower(ctx, crystal.material, a, xr, a.baseR, 1.4, deck + 4.4, NEON.cyan);
    ctx.kit.surface('carbon', frame.x, frame.z).box(lf.xf((xl + xr) / 2, deck + 4.1, 0, xr - xl, 0.7, 0.9));
    ctx.kit.emissive(NEON.teal, 2, frame.x, frame.z).box(lf.xf((xl + xr) / 2, deck + 4.1, 0.52, xr - xl, 0.16, 0.08));
    ctx.kit.surface('carbon', frame.x, frame.z).box(lf.xf(0, deck + 1.9, 0, barW, 3.8, 0.9));
  }

  const lampGeo = owner.geo(new THREE.CircleGeometry(1.4, 28));
  const lampMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lampMat.name = 'neon:gantryLamps';
  lampMat.colorNode = vec3(1);
  const lamps = createInstanced(owner, ctx.root, lampGeo, lampMat, 5, 'gantry:startLamps', true);
  const m4 = new THREE.Matrix4();
  const wp = new THREE.Vector3();
  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * 3.9;
    a.lf.world(lx, lampY, 0.56, wp);
    xf(wp.x, wp.y, wp.z, 1, 1, 1, a.frame.yaw, 0, 0, m4);
    lamps.setMatrixAt(i, m4);
    ctx.kit.surface('carbon', a.frame.x, a.frame.z)
      .torus(a.lf.xf(lx, lampY, 0.55, 1, 1, 1, 0, Math.PI / 2, 0), 1.58, 0.17, 24, 6);
  }
  lamps.instanceMatrix.needsUpdate = true;

  const OFF = new THREE.Color(0.035, 0.012, 0.075);
  const WAIT = new THREE.Color(NEON.countdown).multiplyScalar(2.6);
  const GO = new THREE.Color(NEON.go).multiplyScalar(2.4);
  const from: THREE.Color[] = [];
  const to: THREE.Color[] = [];
  const now: THREE.Color[] = [];
  const mix = new Float32Array(5).fill(1);
  for (let i = 0; i < 5; i++) {
    from.push(OFF.clone());
    to.push(OFF.clone());
    now.push(OFF.clone());
    lamps.setColorAt(i, OFF);
  }
  lamps.instanceColor!.needsUpdate = true;

  let redCount = 0;
  let green = false;
  let greenT = 0;
  const retarget = (): void => {
    for (let i = 0; i < 5; i++) {
      const dist = Math.abs(i - 2); // outer lamps first: 3 -> outer pair, 2 -> four, 1 -> all five
      const lit = redCount >= (dist === 2 ? 1 : dist === 1 ? 2 : 3);
      const target = green ? GO : lit ? WAIT : OFF;
      if (to[i]!.equals(target)) continue;
      from[i]!.copy(now[i]!);
      to[i]!.copy(target);
      mix[i] = 0;
    }
  };

  let waitLevel = 0;
  let goLevel = 0;
  let partyAge = -1; // seconds since the eruption began; < 0 = none
  let party = 0;
  const partyColours = Array.from({ length: 5 }, (_, i) => new THREE.Color(NEON_RAINBOW[i]!).multiplyScalar(4.5));
  const tint = new THREE.Color();
  const celebrate = (boat: number): void => {
    if (boat !== 0 || (partyAge >= 0 && partyAge < FLASH_MIN_ONSET_SPACING_S + PARTY_RELEASE_S)) return;
    partyAge = 0;
  };
  owner.on(ctx.bus.on('lap', (ev) => celebrate(ev.boat)));
  owner.on(ctx.bus.on('finish', (ev) => celebrate(ev.boat)));
  const lp = a.lf.world(0, a.deck - 0.5, 2, new THREE.Vector3());
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: NEON.countdown, intensity: 320, distance: 55, pulse: () => waitLevel });
  ctx.lights.add({
    x: lp.x, y: lp.y, z: lp.z, color: NEON.go, intensity: 320, distance: 55, pulse: () => Math.max(goLevel, party * 2),
  });

  owner.on(ctx.bus.on('countdown', (ev) => {
    const v = Math.round(ev.value);
    if (v >= 1 && v <= 3) {
      redCount = v === 3 ? 1 : v === 2 ? 2 : 3;
      green = false;
    } else if (v === 0) {
      redCount = 0;
      green = true;
      greenT = GO_SECONDS;
    }
    retarget();
  }));
  owner.on(ctx.bus.on('race:start', () => {
    if (green) return;
    redCount = 0;
    green = true;
    greenT = GO_SECONDS;
    retarget();
  }));
  owner.on(ctx.bus.on('race:over', () => {
    redCount = 0;
    green = false;
    greenT = 0;
    retarget();
  }));

  const approach = (v: number, target: number, step: number): number => v + Math.max(-step, Math.min(step, target - v));

  const part: DynamicPart = {
    update(dt) {
      if (green) {
        greenT -= dt;
        if (greenT <= 0) {
          green = false;
          redCount = 0;
          retarget();
        }
      }
      const step = dt / LAMP_FADE_S;
      let dirty = false;
      const before = party;
      if (partyAge >= 0) {
        partyAge += dt;
        party = partyAge < PARTY_ATTACK_S
          ? partyAge / PARTY_ATTACK_S : Math.max(0, 1 - (partyAge - PARTY_ATTACK_S) / PARTY_RELEASE_S);
        if (partyAge >= FLASH_MIN_ONSET_SPACING_S + PARTY_RELEASE_S) partyAge = -1;
      }
      for (let i = 0; i < 5; i++) {
        const moving = mix[i]! < 1;
        if (!moving && party === 0 && before === 0) continue;
        if (moving) {
          mix[i] = Math.min(1, mix[i]! + step);
          now[i]!.copy(from[i]!).lerp(to[i]!, mix[i]!);
        }
        lamps.setColorAt(i, tint.copy(now[i]!).lerp(partyColours[i]!, party));
        dirty = true;
      }
      if (dirty) lamps.instanceColor!.needsUpdate = true;
      waitLevel = approach(waitLevel, green ? 0 : redCount / 3, step);
      goLevel = approach(goLevel, green ? 1 : 0, step);
    },
    dispose() {
      owner.dispose();
      crystal.release();
    },
  };
  ctx.addDynamic(part);
};
