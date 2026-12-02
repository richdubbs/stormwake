/**
 * THE MONORAIL COLLAPSE (main loop s 4629 to 4901, catastrophe `monorailCollapse`): a concrete guideway crosses the harbor canal
 * 36 m up on two piers that stand at the channel edges (the piers themselves are the shared gameplay obstacles); on lap 3 the
 * leader passing s 4440 arms it and 2.7 s later the span has fallen into the canal.
 *
 *   TELL (laps 1 and 2, and lap 3 before the trigger): the transformer on the right pier sputters, a pair of smooth arcs every
 *     2.8 s (patterns.arcEnvelope: onsets 0.62 s apart, attack 0.11 s, release 0.27 s: a pulse, never a strobe) with a cool
 *     arc light and a few streaks of sparks; the tell crane of the crane yard sways harder (craneYard.ts).
 *   COLLAPSE (phase 1, the 2.7 s of the fall): the span snaps at midspan in a burst of sparks, both halves hinge down about
 *     their piers and fall into the canal with a tumble.
 *   IMPACT (phase 2): a foam column, a foam ring, ballistic spray and two mist volumes at the catastrophe point (the shared
 *     wave events move the water); the halves slide to their wreck poses along the RIGHT wall, the left bank stays open, and
 *     the transformer goes on sputtering at a third of its tell.
 *
 * Everything animated lives in one group in a frame whose local +X is the lateral u at the pier row and whose local -Z is the
 * direction of travel; the group is hidden by distance through the part's bounds. The railcar that lies in the canal after the
 * collapse is the shared railcar ramp (../dynamic): this module draws no car of its own.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime } from '../../../core/contracts';
import { buildRingGeometry, buildSplashColumnGeometry, buildSpriteGeometry, createFoamRingMaterial, createSparkMaterial, createSplashColumnMaterial, createSprayMaterial, newUniform, type SpriteSeed } from '../ironvale/gorgeFx';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { createArcGlowMaterial } from './collapseFx';
import { PAL, TAU, box, clamp01, clearOf, lerp, post, smooth01, swell } from './kit';
import { KOW_RATES, arcEnvelope } from './patterns';

export const MONORAIL = {
  id: 'monorailCollapse',
  /** The piers' main distance. */
  s: 4755,
  /** Girder section, m. */
  girderW: 3.4,
  girderH: 2.4,
  /** Length of each half span from its pier toward midspan, m. */
  half: 22.4,
  /** Seconds after the impact until the wreck has stopped sliding. */
  slideS: 2.6,
  /** Splash visuals last this long after the impact. */
  splashS: 8,
} as const;

/** What the last build planned: read by tests (the guideway is limited by the ground it meets). */
export const monorailReport = { segments: 0, columns: 0, debris: 0, sparkSeeds: 0 };

interface Pose { p: THREE.Vector3; q: THREE.Quaternion }
const _eu = new THREE.Euler();
const pose = (x: number, y: number, z: number, yaw: number, pitch: number, roll: number): Pose => {
  _eu.set(roll, yaw, pitch, 'YZX');
  return { p: new THREE.Vector3(x, y, z), q: new THREE.Quaternion().setFromEuler(_eu) };
};

interface Body {
  rest: Pose; hinge: Pose; imp: Pose; wreck: Pose;
  /** Fraction of the fall to wait before the hinge starts (and the fall five hundredths later). */
  delay: number;
  /** Exponent of the vertical drop (2 is free fall). */
  power: number;
  tumble: number;
  bounce: number;
  seed: number;
  /** Debris only: invisible until this fraction of the fall (the half spans use 0 = always). */
  appear: number;
  scale: THREE.Vector3;
  m: THREE.Matrix4;
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qa = new THREE.Quaternion();
const _sc = new THREE.Vector3();
const _e2 = new THREE.Euler();

/** Pose of a body: rest, then the hinge about the pier, the free fall to the impact pose, the slide to the wreck pose. */
function evalBody(b: Body, mode: 0 | 1 | 2, tau: number, tImp: number): void {
  let vis = b.appear > 0 ? 0 : 1;
  if (mode === 0) {
    _p.copy(b.rest.p); _q.copy(b.rest.q);
  } else if (mode === 1) {
    const u1 = smooth01((tau - b.delay) / 0.3);
    const u2 = clamp01((tau - b.delay - 0.2) / Math.max(0.05, 1 - b.delay - 0.2));
    // the hinge and the fall overlap (the fall starts 0.2 into the 0.3 hinge): the fall continues from where the hinge has got to
    _p.lerpVectors(b.rest.p, b.hinge.p, u1);
    _q.slerpQuaternions(b.rest.q, b.hinge.q, u1);
    if (u2 > 0) {
      const e = smooth01(u2);
      _p.set(lerp(_p.x, b.imp.p.x, e), lerp(_p.y, b.imp.p.y, Math.pow(u2, b.power)), lerp(_p.z, b.imp.p.z, e));
      _q.slerp(b.imp.q, Math.pow(u2, 1.25));
      if (b.tumble > 0 && u2 < 1) {
        const w = Math.sin(Math.PI * u2) * b.tumble * Math.sin(u2 * 9 + b.seed * 3);
        _e2.set(w, 0, w * 0.6, 'YXZ');
        _q.multiply(_qa.setFromEuler(_e2));
      }
    }
    if (b.appear > 0) vis = smooth01((tau - b.appear) / 0.05);
  } else {
    const u3 = smooth01(tImp / MONORAIL.slideS);
    _p.lerpVectors(b.imp.p, b.wreck.p, u3);
    _p.y += b.bounce * Math.exp(-1.5 * tImp) * Math.sin(6.5 * tImp);
    _q.slerpQuaternions(b.imp.q, b.wreck.q, Math.pow(u3, 1.1));
    vis = 1;
  }
  b.m.compose(_p, _q, _sc.copy(b.scale).multiplyScalar(vis));
}

export const buildKowloonMonorail: SceneryModule = (ctx) => {
  const cat = ctx.layout.catastrophes.find((c) => c.id === MONORAIL.id);
  if (!cat) return;
  const { kit } = ctx;
  const rng = ctx.rng('kowloon:monorail');
  const density = ctx.q.density;

  // ── the frame: local +X = lateral u at the pier row, local +Z = backwards (upstream), local y = height over the canal ──
  const c0 = ctx.frame(0, MONORAIL.s, 0, 0);
  const theta = Math.atan2(-c0.rz, c0.rx);
  const cs = Math.cos(theta); const sn = Math.sin(theta);
  const OX = cat.x; const OY = cat.y; const OZ = cat.z;
  const wx = (lx: number, lz: number): number => OX + lx * cs + lz * sn;
  const wz = (lx: number, lz: number): number => OZ - lx * sn + lz * cs;
  const lxOf = (x: number, z: number): number => (x - OX) * cs - (z - OZ) * sn;
  const lzOf = (x: number, z: number): number => (x - OX) * sn + (z - OZ) * cs;
  /** Local position of the water at (s, u), `dy` above it. */
  const loc = (s: number, u: number, dy = 0): { x: number; y: number; z: number } => {
    const f = ctx.frame(0, s, u, 0);
    return { x: lxOf(f.x, f.z), y: f.y - OY + dy, z: lzOf(f.x, f.z) };
  };
  /** Yaw (about local +Y) that turns a body's +X to the direction of travel at s. */
  const yawAlong = (s: number): number => {
    const f = ctx.frame(0, s, 0, 0);
    const h = Math.hypot(f.tx, f.tz) || 1;
    const tx = f.tx / h; const tz = f.tz / h;
    return Math.atan2(-(tx * sn + tz * cs), tx * cs - tz * sn);
  };
  const rb = (b: GeoBuilder, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number): void => {
    box(b, wx(lx, lz), OY + ly, wz(lx, lz), sx, sy, sz, theta);
  };

  // ── the piers (shared gameplay obstacles) and the deck level on top of them ──
  const piers = ctx.layout.obstacles.filter((o) => o.kind === 'pylon' && o.branch === 0 && Math.abs(o.s - MONORAIL.s) < 8);
  const uL = piers.find((o) => o.u < 0)?.u ?? -22.7;
  const uR = piers.find((o) => o.u > 0)?.u ?? 22.7;
  const pierH = piers[0]?.height ?? 34;
  const pl = loc(MONORAIL.s, uL); const pr = loc(MONORAIL.s, uR);
  const pierTop = Math.max(pl.y, pr.y) + pierH;
  const SADDLE_H = 1.0;
  const deckY = pierTop + SADDLE_H + MONORAIL.girderH / 2;
  const hwWall = ctx.frame(0, MONORAIL.s, 0, 0).halfWidth;
  const GW = MONORAIL.girderW; const GH = MONORAIL.girderH; const L = MONORAIL.half;

  // ───────────── static parts: saddles, transformer, stubs, the guideway beyond the walls ─────────────
  const stripMat = ctx.fx.pulseStrip(PAL.cyan, KOW_RATES.chevronChaseHz, 3.0);
  const beacon = ctx.fx.pulseStrip(PAL.red, KOW_RATES.beaconBlinkHz, 3.8);
  const clear = clearOf(ctx);
  const piersLocal: ReadonlyArray<{ sg: -1 | 1; x: number; z: number }> = [{ sg: -1, x: pl.x, z: pl.z }, { sg: 1, x: pr.x, z: pr.z }];
  for (const pi of piersLocal) {
    const conc = kit.surface('concrete', wx(pi.x, pi.z), wz(pi.x, pi.z));
    const steel = kit.surface('paintedSteel', wx(pi.x, pi.z), wz(pi.x, pi.z));
    rb(conc, pi.x, pierTop + SADDLE_H / 2, pi.z, 5.8, SADDLE_H, 5.6);
    // bearing plates under the girder
    rb(steel, pi.x, pierTop + SADDLE_H + 0.12, pi.z, 2.4, 0.24, 2.6);
    // the pier's red beacon, a slow blink on the downstream corner
    rb(kit.custom(beacon, wx(pi.x, pi.z), wz(pi.x, pi.z)), pi.x + pi.sg * 1.8, pierTop + SADDLE_H + 0.35, pi.z - 2.3, 0.7, 0.7, 0.7);
    // portal frame of the wall the guideway enters: an amber outline on the wall plane
    const wxl = pi.sg * (hwWall - 0.25);
    const amber = kit.emissive(PAL.amber, 2.4, wx(wxl, 0), wz(wxl, 0));
    rb(amber, wxl, deckY + GH / 2 + 0.7, 0, 0.2, 0.18, GW + 2.2);
    rb(amber, wxl, deckY - GH / 2 - 0.7, 0, 0.2, 0.18, GW + 2.2);
    rb(amber, wxl, deckY, -(GW / 2 + 1.1), 0.2, GH + 1.5, 0.18);
    rb(amber, wxl, deckY, GW / 2 + 1.1, 0.2, GH + 1.5, 0.18);
  }
  // the transformer on the right pier (upstream corner): a box, three insulators, a hot point where the arc starts
  const trf = { x: pr.x + 0.2, y: pierTop + SADDLE_H + 0.85, z: pr.z + 2.2 };
  {
    const steel = kit.surface('paintedSteel', wx(trf.x, trf.z), wz(trf.x, trf.z));
    rb(steel, trf.x, trf.y, trf.z, 1.8, 1.7, 1.0);
    for (const dx of [-0.6, 0, 0.6]) post(steel, wx(trf.x + dx, trf.z), OY + trf.y + 0.85, wz(trf.x + dx, trf.z), 0.13, 0.75, 6);
    kit.emissive(PAL.amber, 2.6, wx(trf.x, trf.z), wz(trf.x, trf.z)).boxAt(wx(trf.x, trf.z + 0.52), OY + trf.y + 0.3, wz(trf.x, trf.z + 0.52), 1.2, 0.14, 0.05, theta);
    // a junction box on the left pier, silent
    rb(steel, pl.x, trf.y - 0.1, pl.z + 2.2, 1.2, 1.4, 0.9);
  }
  const arcPoint = { x: trf.x, y: trf.y + 1.75, z: trf.z };

  // stubs from the piers to the walls and the guideway beyond them, as far as the ground allows (it often enters the facade)
  const rep = { segments: 0, columns: 0 };
  for (const sg of [-1, 1] as const) {
    const x0 = sg < 0 ? pl.x : pr.x;
    for (let d = 0; d < 128; d += 8) {
      const cx = x0 + sg * (d + 4);
      const out = Math.abs(cx) > hwWall + 1;
      if (out) {
        const g = ctx.ground.heightAt(wx(cx, 0), wz(cx, 0));
        if (g > OY + deckY - GH / 2 - 1.5) break;
        if (clear.blocked(wx(cx, 0), OY + deckY, wz(cx, 0), 3, MONORAIL.s)) break;
      }
      const conc = kit.surface('concrete', wx(cx, 0), wz(cx, 0));
      rb(conc, cx, deckY, 0, 8.05, GH, GW);
      rb(kit.surface('paintedSteel', wx(cx, 0), wz(cx, 0), false), cx, deckY + GH / 2 + 0.2, 0, 8.05, 0.4, 1.2);
      const strip = kit.custom(stripMat, wx(cx, 0), wz(cx, 0));
      strip.uvScale = 0.012;
      for (const side of [-1, 1]) rb(strip, cx, deckY - 0.1, side * (GW / 2 + 0.03), 7.6, 0.18, 0.05);
      rep.segments++;
      if (out && d % 24 === 16) {
        const g = ctx.ground.heightAt(wx(cx, 0), wz(cx, 0));
        const top = OY + deckY - GH / 2;
        if (g > -900 && top - g > 3) {
          kit.surface('concrete', wx(cx, 0), wz(cx, 0)).cylAt(wx(cx, 0), g - 0.5, wz(cx, 0), 1.2, 0.9, top - g + 0.5, 8, 'none');
          rep.columns++;
        }
      }
    }
  }

  // ───────────── animated bodies ─────────────
  const owned: Array<{ dispose(): void }> = [];
  const group = new THREE.Group();
  group.name = 'kowloon:monorail';
  group.position.set(OX, OY, OZ);
  group.rotation.y = theta;
  ctx.root.add(group);

  /**
   * The two halves of the span in their own frame (+X from the pier end toward midspan): ONE instanced mesh each for the concrete,
   * the light strips and the lamps, instance 0 the half at the left pier and instance 1 the half at the right pier (the right one
   * is turned half a revolution by its rest pose). The two halves share their geometry, rebar included.
   */
  const solid = new GeoBuilder();
  solid.boxAt(L / 2, 0, 0, L, GH, GW);
  solid.boxAt(L / 2, GH / 2 + 0.2, 0, L, 0.4, 1.2);
  // reinforcing bars sticking out of the broken end
  for (let i = 0; i < 7; i++) {
    solid.boxAt(L + 0.5 + rng() * 0.5, (rng() - 0.5) * (GH - 0.5), (rng() - 0.5) * (GW - 0.5), 1.1 + rng() * 0.8, 0.07, 0.07, 0, (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.4);
  }
  // (the second half used to draw its own bars: its 21 random numbers are still drawn so everything after them keeps its values)
  for (let i = 0; i < 21; i++) rng();
  const stripB = new GeoBuilder();
  stripB.uvScale = 0.012;
  for (const side of [-1, 1]) stripB.boxAt(L / 2, -0.1, side * (GW / 2 + 0.03), L - 0.8, 0.18, 0.05);
  const lampB = new GeoBuilder();
  for (let x = 3; x < L - 1; x += 4.5) lampB.boxAt(x, -GH / 2 - 0.06, 0, 0.32, 0.1, 0.32);
  const spanMeshes = ([['body', solid, ctx.materials.surface('concrete')], ['strip', stripB, stripMat], ['lamps', lampB, ctx.materials.emissive(PAL.amber, 2.6)]] as const).map(([n, b, mat]) => {
    const geo = b.build(false);
    const mesh = new THREE.InstancedMesh(geo, mat, 2);
    mesh.name = `kowloon:monorail:spans:${n}`;
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    owned.push(geo, mesh);
    b.clear();
    return mesh;
  });

  const halfBody = (px: number, pz: number, rest: number, imp: Pose, wreck: Pose, seed: number): Body => ({
    rest: pose(px, deckY, pz, rest, 0, 0), hinge: pose(px, deckY, pz, rest, -0.42, 0), imp, wreck,
    delay: 0.04 + seed * 0.03, power: 2, tumble: 0.45, bounce: 0.35, seed, appear: 0, scale: new THREE.Vector3(1, 1, 1), m: new THREE.Matrix4(),
  });
  // wreck poses: both halves lie along the RIGHT wall (the left bank stays open), one behind the other
  const wA = loc(4795, 21.2, -0.55); const wB = loc(4761, 21.8, -0.45);
  const bodyA = halfBody(pl.x, pl.z, 0, pose(-15.5, 1.6, -2.4, 0.3, -0.28, 0.2), pose(wA.x, wA.y, wA.z, yawAlong(4795) + 0.06, 0.04, 0.34), 0);
  const bodyB = halfBody(pr.x, pr.z, Math.PI, pose(15.5, 1.6, 2.2, Math.PI + 0.2, -0.3, -0.25), pose(wB.x, wB.y, wB.z, yawAlong(4761) - 0.05, 0.03, 0.3), 1);

  // debris: concrete chunks thrown from the break; they come to rest around the shared wreck obstacles (s 4760 u 21.4, s 4800 u 20.9)
  const chunks: ReadonlyArray<readonly [number, number, number, number, number]> = [
    // s, u, sx, sy, sz of the piece
    [4758, 19.2, 2.4, 1.1, 1.6], [4762.5, 18.4, 1.5, 0.9, 2.2], [4761, 23.2, 1.8, 1.4, 1.2], [4796.5, 18.2, 2.1, 1.0, 1.4], [4803.5, 19.4, 1.3, 0.8, 2.0],
    [4800.5, 23.0, 1.6, 1.2, 1.1], [4818, 21.0, 2.2, 1.0, 1.5], [4826, 18.6, 1.4, 0.9, 1.9], [4835, 21.4, 1.9, 1.1, 1.3], [4780, 17.6, 1.2, 0.8, 1.2],
  ];
  const debris: Body[] = chunks.map(([s, u, sx, sy, sz], i) => {
    const w = loc(s, u, -0.1 + rng() * 0.45);
    const tx = (rng() - 0.5) * 22; const tz = (rng() - 0.5) * 8;
    const ya = rng() * TAU;
    return {
      rest: pose((rng() - 0.5) * 1.2, deckY, (rng() - 0.5) * 1.2, ya, 0, 0), hinge: pose((rng() - 0.5) * 1.2, deckY, (rng() - 0.5) * 1.2, ya, 0, 0),
      imp: pose(tx, 0.4 + rng() * 0.6, tz, ya + 1, (rng() - 0.5) * 0.8, (rng() - 0.5) * 0.8),
      wreck: pose(w.x, w.y, w.z, rng() * TAU, (rng() - 0.5) * 0.4, (rng() - 0.5) * 0.7),
      delay: -0.2, power: 1.85 + rng() * 0.3, tumble: 1.2, bounce: 0.25, seed: i * 0.7, appear: 0.015 + i * 0.012,
      scale: new THREE.Vector3(sx, sy, sz), m: new THREE.Matrix4(),
    };
  });
  const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, ctx.materials.surface('concrete'), debris.length);
  debrisMesh.name = 'kowloon:monorail:debris';
  debrisMesh.frustumCulled = false;
  debrisMesh.castShadow = false;
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(debrisMesh);
  owned.push(debrisGeo, debrisMesh);

  const bodies = [bodyA, bodyB, ...debris];
  const writeBodies = (): void => {
    for (const m of spanMeshes) { m.setMatrixAt(0, bodyA.m); m.setMatrixAt(1, bodyB.m); m.instanceMatrix.needsUpdate = true; }
    for (let i = 0; i < debris.length; i++) debrisMesh.setMatrixAt(i, debris[i]!.m);
    debrisMesh.instanceMatrix.needsUpdate = true;
  };

  // ───────────── effects ─────────────
  const clock = ctx.fx.time;
  const tellGate = newUniform(1);
  const burstGate = newUniform(0);
  const tellGlowGate = newUniform(1);
  const burstGlowGate = newUniform(0);
  const spraySince = newUniform(0);
  const sprayGate = newUniform(0);
  const splash = { since: newUniform(0), life: newUniform(0) };
  const fxRnd = ctx.rng('kowloon:monorail:fx');
  const fxMesh = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material, order: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
    owned.push(geo, mat);
    return mesh;
  };

  // sputtering streaks at the transformer (laps 1 and 2) and the burst at the break
  const tellSeeds: SpriteSeed[] = [];
  const nTell = Math.max(20, Math.round(44 * density));
  for (let i = 0; i < nTell; i++) {
    const a = fxRnd() * TAU; const sp = 1.2 + fxRnd() * 3.8;
    tellSeeds.push({
      x: arcPoint.x + (fxRnd() - 0.5) * 0.3, y: arcPoint.y + (fxRnd() - 0.5) * 0.2, z: arcPoint.z + (fxRnd() - 0.5) * 0.3,
      vx: Math.cos(a) * sp, vy: (fxRnd() - 0.2) * 3.0, vz: Math.sin(a) * sp,
      size: 0.14 + fxRnd() * 0.16, life: 0.9 + fxRnd() * 0.9, phase: fxRnd(), tint: fxRnd() * 0.4,
    });
  }
  const burstSeeds: SpriteSeed[] = [];
  const nBurst = Math.max(36, Math.round(110 * density));
  for (let i = 0; i < nBurst; i++) {
    const a = fxRnd() * TAU; const sp = 1.5 + fxRnd() * 7.5;
    burstSeeds.push({
      x: (fxRnd() - 0.5) * 1.2, y: deckY + (fxRnd() - 0.5) * 1.2, z: (fxRnd() - 0.5) * 1.4,
      vx: Math.cos(a) * sp, vy: (fxRnd() - 0.4) * 5.5, vz: Math.sin(a) * sp * 0.6,
      size: 0.18 + fxRnd() * 0.24, life: 1.6 + fxRnd() * 1.0, phase: fxRnd(), tint: fxRnd() * 0.6,
    });
  }
  monorailReport.sparkSeeds = tellSeeds.length + burstSeeds.length;
  const tellSparks = fxMesh('kowloon:monorail:sparksTell', buildSpriteGeometry(tellSeeds), createSparkMaterial(clock, tellGate, 0.15), 6);
  const burstSparks = fxMesh('kowloon:monorail:sparksBurst', buildSpriteGeometry(burstSeeds), createSparkMaterial(clock, burstGate, 0.15), 6);
  const glowSeed = (x: number, y: number, z: number, size: number, gain: number): SpriteSeed => ({ x, y, z, vx: 0, vy: 0, vz: 0, size, life: gain, phase: 0, tint: 0 });
  const tellGlow = fxMesh('kowloon:monorail:glowTell', buildSpriteGeometry([glowSeed(arcPoint.x, arcPoint.y, arcPoint.z, 6.5, 2.4)]), createArcGlowMaterial(tellGlowGate, '#a9d8ff'), 7);
  const burstGlow = fxMesh('kowloon:monorail:glowBurst', buildSpriteGeometry([glowSeed(0, deckY, 0, 13, 3.0)]), createArcGlowMaterial(burstGlowGate, '#c8e4ff'), 7);
  burstSparks.visible = false; burstGlow.visible = false;

  // splash: foam column, foam ring, ballistic spray
  const detail = Math.max(0.6, ctx.q.detail);
  const column = fxMesh('kowloon:monorail:splashColumn', buildSplashColumnGeometry(15, 5.5, 28, Math.round(44 * detail), 14), createSplashColumnMaterial(clock, splash), 8);
  const ring = fxMesh('kowloon:monorail:foamRing', buildRingGeometry(0.55, Math.round(64 * detail), 3), createFoamRingMaterial(clock, splash), 3);
  ring.position.y = 0.25;
  const sprays: SpriteSeed[] = [];
  const nSpray = Math.max(80, Math.round(260 * density));
  for (let i = 0; i < nSpray; i++) {
    const x = (fxRnd() + fxRnd() + fxRnd() - 1.5) * 20;
    const big = fxRnd();
    sprays.push({
      x, y: 0.4, z: (fxRnd() - 0.5) * 8,
      vx: (fxRnd() - 0.5) * 7 + x * 0.12, vy: 8 + big * big * 22, vz: (fxRnd() - 0.5) * 18,
      size: 0.5 + fxRnd() * 1.3, life: 3.0 + fxRnd() * 2.2, phase: fxRnd() * 0.9, tint: fxRnd(),
    });
  }
  const spray = fxMesh('kowloon:monorail:spray', buildSpriteGeometry(sprays), createSprayMaterial(spraySince, sprayGate), 9);
  column.visible = false; ring.visible = false; spray.visible = false;

  // exactly two mist volumes, both at the catastrophe point; they rise with the splash and settle to a low standing mist
  const mist = { x: OX, y: OY, z: OZ, radius: 40, height: 26, density: 0 };
  const mist2 = { x: OX, y: OY, z: OZ, radius: 24, height: 15, density: 0 };
  ctx.mist.push(mist, mist2);

  // lights: the arc at the transformer, the flash at the break, red pier beacons
  const st = { tell: 1, burst: 0 };
  ctx.lights.add({
    x: wx(arcPoint.x, arcPoint.z), y: OY + arcPoint.y, z: wz(arcPoint.x, arcPoint.z), color: '#b4dcff', intensity: 900, distance: 60, volumetric: 0.3,
    pulse: (t) => st.tell * (0.08 + 0.92 * arcEnvelope(t, 0, 1.6)),
  });
  ctx.lights.add({
    x: wx(0, 0), y: OY + deckY, z: wz(0, 0), color: '#c8e4ff', intensity: 1200, distance: 80, volumetric: 0.3,
    pulse: () => st.burst,
  });
  for (const [i, pi] of piersLocal.entries()) {
    ctx.lights.add({
      x: wx(pi.x + pi.sg * 1.8, pi.z - 2.3), y: OY + pierTop + SADDLE_H + 1.0, z: wz(pi.x + pi.sg * 1.8, pi.z - 2.3), color: PAL.red, intensity: 320, distance: 44, volumetric: 0.5,
      pulse: (t) => swell(t, KOW_RATES.beaconBlinkHz, i * 1.1, 0.25),
    });
  }

  // ───────────── animation ─────────────
  const catIndexInit = ctx.layout.catastrophes.indexOf(cat);
  let catIndex = catIndexInit;
  const baseFall = Math.max(0.5, cat.impactDelay);
  let lastKey = -1;
  const centreWorld = new THREE.Vector3(wx(0, -22), OY + 14, wz(0, -22));

  const part: DynamicPart = {
    update(_dt, time, _camera, world): void {
      let mode: 0 | 1 | 2 = 0;
      let tau = 0;
      let tImp = -1;
      if (world) {
        let c: CatastropheRuntime | undefined = catIndex >= 0 ? world.catastrophes[catIndex] : undefined;
        if (!c || c.id !== MONORAIL.id) {
          c = undefined;
          for (let n = 0; n < world.catastrophes.length; n++) {
            if (world.catastrophes[n]!.id === MONORAIL.id) { c = world.catastrophes[n]; catIndex = n; break; }
          }
        }
        if (c && c.phase !== 0) {
          const d = c.impactAt - c.triggeredAt;
          const D = d > 0.2 ? d : baseFall;
          if (c.phase === 1) { mode = 1; tau = clamp01((world.time - c.triggeredAt) / D); } else { mode = 2; tau = 1; tImp = Math.max(0, world.time - c.impactAt); }
        }
      }
      const settling = mode === 2 && tImp < MONORAIL.slideS + 1.5;
      const key = mode + (settling ? 10 : 0);
      if (mode === 1 || settling || key !== lastKey) {
        lastKey = key;
        for (let i = 0; i < bodies.length; i++) evalBody(bodies[i]!, mode, tau, tImp);
        writeBodies();
      }

      // tell and burst: smooth envelopes only
      const tellScale = mode === 0 ? 1 : mode === 1 ? 1 - smooth01(tau / 0.12) : 0.35;
      const env = arcEnvelope(time, 0, mode === 2 ? 3.4 : 1.6);
      tellGate.value = tellScale * env;
      tellGlowGate.value = tellScale * env * 0.85;
      st.tell = tellScale;
      tellSparks.visible = tellGate.value > 0.01;
      tellGlow.visible = tellGlowGate.value > 0.01;
      const burst = mode === 1 ? smooth01(tau / 0.05) * (1 - smooth01((tau - 0.08) / 0.4)) : 0;
      burstGate.value = burst;
      burstGlowGate.value = burst * 0.8;
      st.burst = burst * 0.9;
      burstSparks.visible = burst > 0.01;
      burstGlow.visible = burst > 0.01;

      const splashing = mode === 2 && tImp < MONORAIL.splashS;
      column.visible = splashing; ring.visible = splashing; spray.visible = splashing;
      if (splashing) {
        const t = tImp;
        splash.since.value = t;
        const rise = t < 1.3 ? 1 - Math.pow(1 - t / 1.3, 3) : 1 - 0.62 * smooth01((t - 1.3) / 5.5);
        column.scale.set(0.5 + 0.5 * rise, Math.max(0.01, rise), 0.5 + 0.5 * rise);
        splash.life.value = smooth01(t / 0.12) * (1 - smooth01((t - 3.2) / 4.2));
        const rr = 7 + 15 * t;
        ring.scale.set(Math.min(rr, hwWall - 0.6), 1, rr);
        spraySince.value = t;
        sprayGate.value = 1;
        mist.density = 0.95 * smooth01(t / 0.4) * (1 - smooth01((t - 4) / 4)) + 0.2;
        mist2.density = mist.density * 0.8;
      } else {
        splash.life.value = 0;
        sprayGate.value = 0;
        mist.density = mode === 2 ? 0.2 : 0;
        mist2.density = mode === 2 ? 0.16 : 0;
      }
    },
    dispose(): void {
      for (const o of owned) o.dispose();
      owned.length = 0;
      group.removeFromParent();
    },
    // the whole fall, the splash and the wreck (out to s 4840): one sphere, drawn when the camera is within 650 m of its surface
    bounds: { x: centreWorld.x, y: centreWorld.y, z: centreWorld.z, radius: 100, cullDist: 650, objects: [group] },
  };
  // initial pose (intact) and the report tests read
  for (const b of bodies) evalBody(b, 0, 0, -1);
  writeBodies();
  monorailReport.segments = rep.segments; monorailReport.columns = rep.columns; monorailReport.debris = debris.length;
  ctx.addDynamic(part);
};
