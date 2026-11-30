/**
 * THE BARGE DROP set-piece (catastrophe id 'barge-drop').
 *
 *  phase 0 (Lap 1, armed)    the 28 m cargo barge hangs from the giant crane on the Bronze Colossus attic: a four-leg
 *                            wire bridle to a bronze hook block and a taut hoist rope up to the jib tip; it sways slowly
 *                            and creaks; sparks spit from the fraying cable anchors (additive shader sparks, lit by pulsing
 *                            pool lights).
 *  phase 1 (falling)         the hoist cable snaps and whips; the barge falls 30 m with a slight tumble over
 *                            `impactAt - triggeredAt` and arrives EXACTLY in the lodged pose of the barge ramp.
 *  phase 2 (impacted)        splash column + foam ring + mist play for a few seconds; the hull hands over to the
 *                            ramp/obstacle groups that dynamic/ramps.ts and obstacles.ts show at phase 2 (the hull geometry
 *                            is the SAME builder, `buildBargeRampHull`); the severed hoist rope dangles from the jib.
 *
 * `world === null` (menu backdrops) shows the intact phase-0 state.
 */
import * as THREE from 'three/webgpu';
import type { CatastropheRuntime, WorldState } from '../../../core/contracts';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart } from '../kit/types';
import { buildBargeRampHull } from '../dynamic/ramps';
import { GroupSink, KitSink, LFrame, type Owned } from '../dynamic/propGeo';
import { createRampPose } from '../../ramps';
import { ancientCrane } from './harborCranes';
import type { ColossusInfo } from './harborColossus';
import { DECK_Y } from './harborColossus';
import { clamp, strut } from './harborGeo';
import { createSplash } from './harborSplash';
import { RopeMesh, sparkGeometry, sparkMaterial, timeUniform, type SparkAnchor } from './harborRope';

const DECK_TOP = DECK_Y - 0.45; // attic deck slab surface
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** The sloped deck frame of the barge ramp in ramp-local coordinates (see dynamic/ramps.ts). */
class Deck {
  readonly A: number;
  readonly cA: number;
  readonly sA: number;
  readonly S: number;
  constructor(readonly W: number, readonly L: number, readonly H: number) {
    this.A = Math.atan2(H, L);
    this.cA = Math.cos(this.A);
    this.sA = Math.sin(this.A);
    this.S = Math.hypot(L, H);
  }

  /** Point on the deck at lateral x, slope distance d (0 at the approach edge), lifted along the deck normal. */
  p(x: number, d: number, lift = 0, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(x, d * this.sA + this.cA * lift, this.L / 2 - d * this.cA + this.sA * lift);
  }

  /** Box/lathe frame sitting on the deck: centre at lift, tilted with the deck, spun about the deck normal. */
  m(x: number, d: number, lift: number, sx = 1, sy = sx, sz = sx, spin = 0): THREE.Matrix4 {
    const p = this.p(x, d, lift);
    const out = xf(p.x, p.y, p.z, 1, 1, 1, 0, this.A, 0, new THREE.Matrix4());
    if (spin !== 0) out.multiply(new THREE.Matrix4().makeRotationY(spin));
    return out.multiply(new THREE.Matrix4().makeScale(sx, sy, sz));
  }
}

const AMPHORA = [0.01, 0, 0.24, 0.02, 0.5, 0.4, 0.55, 0.8, 0.44, 1.28, 0.22, 1.58, 0.25, 1.82, 0.36, 1.92, 0.3, 2.0, 0.01, 2.0];

/** Cargo, timber sheathing, derrick and the wire bridle of the hanging barge, in ramp-local coordinates. */
function addBargeExtras(
  ctx: BuildContext, sink: GroupSink, deck: Deck, rnd: () => number, apex: THREE.Vector3, padeyes: THREE.Vector3[],
): void {
  const timber = sink.surface('timber');
  const rust = sink.surface('rustSteel');
  const bronze = sink.surface('bronze');
  const brass = sink.surface('brass');
  const terra = sink.surface('terracotta');
  const dark = sink.surface('concrete');
  const sand = sink.surface('sand', false);
  const lime = sink.surface('limestone');
  const { W, S } = deck;
  const hw = W / 2;
  const dens = ctx.q.density;

  // timber sheathing strakes over the steel plating (these go with the hull when it is lodged: the aftermath is bare steel)
  for (const sgn of [-1, 1]) {
    for (const lift of [0.35, -0.5, -1.35, -2.05]) {
      const m = deck.m(sgn * (hw + 0.66), S / 2, lift, 0.1, 0.3, S - 0.3);
      timber.box(m);
    }
    for (let d = 1.6; d < S - 1; d += 2.9) timber.box(deck.m(sgn * (hw + 0.72), d, -0.55, 0.12, 2.7, 0.34)); // ribs / fender posts
  }
  // underside: timber planking over the steel bottom (visible while the barge hangs) with bilge keels and anode blocks
  {
    const base = new THREE.Matrix4().identity();
    const depth = 2.4;
    const nPl = Math.max(8, Math.round(16 * dens));
    for (let i = 0; i < nPl; i++) {
      const z = -deck.L / 2 + ((i + 0.5) * (deck.L + 1.2)) / nPl;
      timber.box(new THREE.Matrix4().makeTranslation(0, -depth - 0.05, z).multiply(new THREE.Matrix4().makeScale(W - 0.3, 0.1, (deck.L + 1.2) / nPl - 0.08)));
    }
    for (const x of [-W * 0.3, 0, W * 0.3]) rust.box(new THREE.Matrix4().makeTranslation(x, -depth - 0.2, 0).multiply(new THREE.Matrix4().makeScale(0.3, 0.3, deck.L + 0.8)));
    for (const sgn of [-1, 1]) {
      strut(rust, base, sgn * (hw - 0.6), -depth - 0.25, -deck.L / 2, sgn * (hw - 0.6), -depth - 0.25, deck.L / 2 + 0.6, 0.45);
      for (let k = 0; k < 4; k++) bronze.box(new THREE.Matrix4().makeTranslation(sgn * (hw - 0.6), -depth - 0.5, -deck.L / 2 + 3 + k * 8.5).multiply(new THREE.Matrix4().makeScale(0.5, 0.4, 0.9)));
    }
  }
  // stern + bow knuckle timber fenders
  timber.box(deck.m(0, S + 0.3, -1.0, W + 1.2, 1.8, 0.26));

  // deckhouse at the high (lip) end: timber walls, terracotta roof, windows and a chimney
  {
    const dx = -4.2;
    const dd = S - 4.6;
    timber.box(deck.m(dx, dd, 1.9, 9.2, 3.8, 5.2));
    terra.box(deck.m(dx, dd, 4.0, 10.0, 0.4, 6.0));
    dark.box(deck.m(dx, dd - 2.62, 1.6, 1.4, 2.4, 0.08));
    for (const wx of [-3, 3]) dark.box(deck.m(dx + wx, dd - 2.62, 2.5, 1.2, 0.9, 0.08));
    dark.cyl(deck.m(dx + 3.2, dd + 1.0, 4.2, 1, 1, 1), 0.45, 0.4, 2.2, 8, 'top');
    bronze.box(deck.m(dx, dd, 4.35, 10.1, 0.18, 6.1));
  }
  // timber crate stacks
  const crate = (x: number, d: number, k: number, h: number, spin: number): void => {
    timber.box(deck.m(x, d, 1.3 + k * 2.65, 3.0, 2.6, 3.0, spin));
    rust.box(deck.m(x, d, 1.3 + k * 2.65, 3.1, 0.18, 3.1, spin));
    rust.box(deck.m(x, d, 1.3 + k * 2.65 + 1.0, 3.1, 0.18, 3.1, spin));
    void h;
  };
  crate(-8.0, 7.2, 0, 1, 0.05); crate(-4.7, 7.6, 0, 1, -0.04); crate(-8.1, 10.7, 0, 1, 0.03);
  crate(-7.9, 7.4, 1, 1, 0.12); crate(-4.8, 10.4, 0, 1, 0.02);
  // amphorae in a rope-lashed grid
  const nA = Math.max(4, Math.round(8 * dens));
  for (let i = 0; i < nA; i++) {
    const gx = 2.4 + (i % 4) * 1.55;
    const gd = 6.4 + Math.floor(i / 4) * 1.6;
    const m = deck.m(gx, gd, 0.12);
    terra.lathe(m, AMPHORA, 6);
  }
  sand.torus(deck.m(5.4, 8.0, 1.1, 1, 1, 1), 3.2, 0.1, 18, 4);
  // plank stacks and brass ingots
  for (let k = 0; k < 3; k++) {
    for (let j = 0; j < 4; j++) timber.box(deck.m(5.2 + (rnd() - 0.5) * 0.12, 18.2 + k * 2.2, 0.32 + j * 0.62, 1.8, 0.56, 1.9, 0.04 * (k + j % 2)));
  }
  for (let k = 0; k < 9; k++) {
    const row = k < 5 ? 0 : 1;
    brass.box(deck.m(8.4 + (k % 5) * 0.62 - row * 0.3, 14.2, 0.3 + row * 0.55, 0.58, 0.5, 1.4));
  }
  // coiled hawsers and a stone ballast pile
  sand.torus(deck.m(-8.5, 17.0, 0.5, 1, 1, 1), 1.5, 0.45, 14, 5);
  sand.torus(deck.m(-8.5, 17.0, 1.0, 1, 1, 1), 1.3, 0.4, 14, 5);
  for (let k = 0; k < 5; k++) lime.box(deck.m(-1.5 + rnd() * 3.0, 14.5 + rnd() * 2.5, 0.5 + rnd() * 0.2, 1.1, 0.8, 1.2, rnd() * 3));
  // capstan and a bent timber derrick with guy ropes at the low (bow) end
  bronze.cyl(deck.m(0, 3.4, 0.0, 1, 1, 1), 0.55, 0.5, 1.4, 10, 'both');
  brass.cyl(deck.m(0, 3.4, 1.4, 1, 1, 1), 0.7, 0.7, 0.18, 10, 'both');
  const base = new THREE.Matrix4().identity();
  const a = deck.p(-6.8, 3.2, 0.4);
  const top = deck.p(-6.8, 3.2, 8.4);
  strut(timber, base, a.x, a.y, a.z, top.x, top.y, top.z, 0.55);
  const boomEnd = deck.p(-2.5, 4.6, 10.2);
  strut(timber, base, top.x, top.y - 0.4, top.z, boomEnd.x, boomEnd.y, boomEnd.z, 0.38);
  for (const [gx, gd] of [[-10.2, 2.0], [-10.2, 10.0], [-2.0, 1.4]] as const) {
    const g = deck.p(gx, gd, 0.5);
    strut(sand, base, top.x, top.y - 0.2, top.z, g.x, g.y, g.z, 0.1);
  }
  strut(sand, base, boomEnd.x, boomEnd.y, boomEnd.z, boomEnd.x, boomEnd.y - 4.5, boomEnd.z, 0.09);
  bronze.box(new THREE.Matrix4().makeTranslation(boomEnd.x, boomEnd.y - 4.7, boomEnd.z).multiply(new THREE.Matrix4().makeScale(0.5, 0.6, 0.5)));

  // wire bridle: four taut legs from the padeyes to a bronze master ring and hook block over the deck centre
  for (const p of padeyes) {
    strut(rust, base, p.x, p.y, p.z, apex.x, apex.y, apex.z, 0.36);
    brass.box(new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeScale(1.0, 0.7, 1.0)));
    for (let k = 0; k < 4; k++) {
      // frayed strands near the padeye
      const th = k * 1.57 + 0.5;
      const q = new THREE.Vector3(p.x, p.y, p.z).lerp(apex, 0.05 + k * 0.01);
      strut(rust, base, q.x, q.y, q.z, q.x + Math.cos(th) * 0.5, q.y + 0.35, q.z + Math.sin(th) * 0.5, 0.06);
    }
  }
  const ringM = new THREE.Matrix4().makeTranslation(apex.x, apex.y - 0.6, apex.z).multiply(xf(0, 0, 0, 1, 1, 1, 0, Math.PI / 2, 0, new THREE.Matrix4()));
  bronze.torus(ringM, 1.15, 0.28, 16, 6);
  bronze.box(new THREE.Matrix4().makeTranslation(apex.x, apex.y + 1.4, apex.z).multiply(new THREE.Matrix4().makeScale(1.9, 2.8, 1.3)));
  brass.cyl(new THREE.Matrix4().makeTranslation(apex.x, apex.y + 2.7, apex.z).multiply(xf(0, 0, 0, 1, 1, 1, 0, 0, Math.PI / 2, new THREE.Matrix4())), 0.55, 0.55, 2.0, 10, 'both');
}

export interface BargeDropInfo {
  tipWorld: THREE.Vector3;
}

export function buildBargeDrop(ctx: BuildContext, arch: ColossusInfo, owned: Owned): BargeDropInfo | null {
  const cat = ctx.layout.catastrophes.find((c) => c.id === 'barge-drop');
  if (!cat) return null;
  const catIndex = ctx.layout.catastrophes.indexOf(cat);
  const rampIndex = ctx.layout.ramps.findIndex((r) => r.catastrophe === cat.id && r.kind === 'barge');
  if (rampIndex < 0) return null;
  const def = ctx.layout.ramps[rampIndex]!;
  const pose = createRampPose(def, ctx.spline);
  const yaw0 = Math.atan2(-pose.fx, -pose.fz);
  const deck = new Deck(def.width, def.length, def.height);
  const rnd = ctx.rng('harbor:barge');

  // ───────── crane on the attic, jib pointing upstream over the hang point ─────────
  const lodgeLocal = new THREE.Vector3(pose.x, pose.y, pose.z).applyMatrix4(new THREE.Matrix4().copy(arch.F.base).invert());
  const jibLen = Math.max(20, lodgeLocal.z + 13);
  const CF = new LFrame();
  CF.base.copy(arch.F.base).multiply(new THREE.Matrix4().makeTranslation(lodgeLocal.x, DECK_TOP, 0));
  const csink = new KitSink(ctx.kit, arch.x, arch.z);
  const info = ancientCrane(
    {
      timber: csink.surface('timber'), bronze: csink.surface('bronze'), rust: csink.surface('rustSteel'),
      lime: csink.surface('limestone'), rope: csink.surface('sand', false),
    },
    CF,
    {
      b0: 3.4, mastH: 18, b1: 1.35, jibLen, jibDrop: 9, counterLen: 13, wheelR: 5.2,
      wheel: [-9.6, 5.4, 1.2, 'z'], t: 0.7, detail: Math.max(0.6, ctx.q.detail), seed: 7,
    },
  );
  const tipW = info.tip.clone().applyMatrix4(CF.base);

  // ───────── barge group (hull = the ramp hull builder, + extras) ─────────
  const sink = owned.sink(new GroupSink(ctx.materials, ctx.q.castShadow));
  buildBargeRampHull(ctx, rampIndex, sink, new LFrame());
  const A = new THREE.Vector3(0, def.height / 2 + 15.5, 0); // bridle apex (local)
  // bridle padeyes sit on the tops of the tall hull flanks (flank height above the deck: 2.8 m at the bow to 5.8 m at the lip)
  const flankLift = (d: number): number => 2.8 + 3.0 * (d / deck.S) + 0.5;
  const padeyes = [
    deck.p(-(def.width / 2 + 0.3), 1.3, flankLift(1.3)), deck.p(def.width / 2 + 0.3, 1.3, flankLift(1.3)),
    deck.p(-(def.width / 2 + 0.3), deck.S - 1.3, flankLift(deck.S - 1.3)), deck.p(def.width / 2 + 0.3, deck.S - 1.3, flankLift(deck.S - 1.3)),
  ];
  addBargeExtras(ctx, sink, deck, rnd, A, padeyes);
  const group = sink.flush('barge-drop:barge');
  group.name = 'barge-drop:barge';
  ctx.root.add(group);
  owned.object(group);

  // hoist rope geometry (world space) between the jib sheave and the hook block
  const blockTopLocal = new THREE.Vector3(A.x, A.y + 2.7, A.z);
  // the hang height is derived from the spec's 30 m plunge: the barge origin starts FALL_M above the lodged pose, so the
  // rope length between the jib sheave and the hook block is whatever that leaves (it follows any change of the ramp def)
  const FALL_M = 30;
  const hookY = pose.y + FALL_M + A.y; // bridle apex height at rest
  const ropeLen0 = Math.max(6, tipW.y - 0.8 - 2.7 - hookY);
  const hookW = new THREE.Vector3(tipW.x, tipW.y - 0.8 - ropeLen0 - 2.7, tipW.z);
  const lodge = new THREE.Vector3(pose.x, pose.y, pose.z);

  const ropeMat = ctx.materials.surface('rustSteel');
  const rope = new RopeMesh(14, 0.24, ropeMat);
  ctx.root.add(rope.mesh);
  owned.object(rope.mesh);
  const ropePts = new Float32Array(14 * 3);

  // frayed rope end tuft (ferrule + strands), parented to nothing: placed at the free end of the severed rope
  const tuftGeo = owned.geometry(new THREE.CylinderGeometry(0.34, 0.3, 0.7, 7).translate(0, 0.35, 0));
  const tuft = new THREE.Mesh(tuftGeo, ropeMat);
  tuft.frustumCulled = false;
  tuft.visible = false;
  ctx.root.add(tuft);
  owned.object(tuft);
  const strandGeo = owned.geometry(new THREE.CylinderGeometry(0.0, 0.09, 1.5, 4).translate(0, 0.75, 0));
  const strands: THREE.Mesh[] = [];
  for (let k = 0; k < 5; k++) {
    const sm = new THREE.Mesh(strandGeo, ropeMat);
    sm.position.set(0, 0.55, 0);
    sm.rotation.set((k - 2) * 0.22, k * 1.3, (k % 2 ? 0.35 : -0.3));
    tuft.add(sm);
    strands.push(sm);
  }

  // ───────── sparks (barge anchors in group space, crane anchors in world space) ─────────
  const uTime = timeUniform();
  const uOnBarge = timeUniform();
  const uOnCrane = timeUniform();
  const bargeAnchors: SparkAnchor[] = padeyes.map((p, i) => ({ x: p.x, y: p.y + 0.3, z: p.z, phase: 0.13 + i * 0.241 }));
  bargeAnchors.push({ x: blockTopLocal.x, y: blockTopLocal.y, z: blockTopLocal.z, phase: 0.91, power: 1.4 });
  const sparksBarge = new THREE.Mesh(owned.geometry(sparkGeometry(bargeAnchors, Math.max(8, Math.round(14 * ctx.q.density)), rnd)), owned.material(sparkMaterial(uTime, uOnBarge)));
  sparksBarge.frustumCulled = false;
  sparksBarge.renderOrder = 6;
  sparksBarge.userData['nonSolid'] = true;
  group.add(sparksBarge);
  const craneAnchors: SparkAnchor[] = [
    { x: tipW.x, y: tipW.y - 0.6, z: tipW.z, phase: 0.37, power: 1.3 },
    { x: tipW.x + 0.0, y: tipW.y - 3.0, z: tipW.z, phase: 0.74, power: 0.9 },
  ];
  const sparksCrane = new THREE.Mesh(owned.geometry(sparkGeometry(craneAnchors, Math.max(8, Math.round(16 * ctx.q.density)), rnd)), owned.material(sparkMaterial(uTime, uOnCrane)));
  sparksCrane.frustumCulled = false;
  sparksCrane.renderOrder = 6;
  sparksCrane.userData['nonSolid'] = true;
  ctx.root.add(sparksCrane);
  owned.object(sparksCrane);

  // pulsing pool lights at the hang pose (they go dark once the cables have parted)
  const live = { value: 1 };
  const lightPos = new THREE.Vector3().copy(hookW);
  ctx.lights.add({
    x: lightPos.x, y: lightPos.y + 2, z: lightPos.z, color: '#ffb060', intensity: 900, distance: 55,
    pulse: (t) => live.value * (0.25 + 0.75 * Math.max(0, Math.sin(t * 3.1) * Math.sin(t * 7.7 + 1.3) + 0.2)),
  });
  ctx.lights.add({
    x: tipW.x, y: tipW.y - 1, z: tipW.z, color: '#ffa04a', intensity: 600, distance: 45,
    pulse: (t) => live.value * (0.2 + 0.8 * Math.max(0, Math.sin(t * 4.3 + 2.0) * Math.sin(t * 9.1) + 0.15)),
  });

  // ───────── splash ─────────
  const splash = createSplash(ctx, owned, { waveX: cat.x, waveZ: cat.z, hitX: lodge.x, hitZ: lodge.z, y: cat.y });
  const mistA = { x: cat.x, y: cat.y, z: cat.z, radius: 24, height: 16, density: 0.1 };
  const mistB = { x: lodge.x, y: lodge.y, z: lodge.z, radius: 18, height: 14, density: 0.08 };
  ctx.mist.push(mistA, mistB);

  // ───────── per-frame state ─────────
  const _e = new THREE.Euler();
  const _q = new THREE.Quaternion();
  const _v = new THREE.Vector3();
  const _a = new THREE.Vector3();
  const _b = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const sw = { pitch: 0, yaw: 0, roll: 0 };

  const sway = (t: number, o: { pitch: number; yaw: number; roll: number }): void => {
    // slow pendulum + creak: a couple of incommensurate sines, a tiny high-frequency shudder
    o.pitch = 0.016 * Math.sin(t * 0.71 + 0.4) + 0.004 * Math.sin(t * 2.3) + 0.0012 * Math.sin(t * 13.7);
    o.yaw = 0.042 * Math.sin(t * 0.43 + 1.1) + 0.006 * Math.sin(t * 1.7);
    o.roll = 0.024 * Math.sin(t * 0.57) + 0.008 * Math.sin(t * 1.9 + 2.0) + 0.0015 * Math.sin(t * 11.3 + 1.0);
  };

  const place = (px: number, py: number, pz: number, pitch: number, yaw: number, roll: number): void => {
    _e.set(pitch, yaw, roll, 'YXZ');
    group.quaternion.setFromEuler(_e);
    group.position.set(px, py, pz);
    group.updateMatrix();
    group.matrixWorldNeedsUpdate = true;
  };

  /** Hang pose: the bridle apex stays at hookW, the barge swings about it. */
  const hang = (t: number, outPos: THREE.Vector3, o: { pitch: number; yaw: number; roll: number }): void => {
    sway(t, o);
    _e.set(o.pitch, yaw0 + o.yaw, o.roll, 'YXZ');
    _q.setFromEuler(_e);
    outPos.set(0, -A.y, 0).applyQuaternion(_q).add(hookW);
  };

  const stateRef: { c: CatastropheRuntime | undefined; idx: number } = { c: undefined, idx: catIndex };
  const findCat = (world: WorldState): CatastropheRuntime | undefined => {
    let c: CatastropheRuntime | undefined = world.catastrophes[stateRef.idx];
    if (!c || c.id !== cat.id) {
      c = undefined;
      for (let n = 0; n < world.catastrophes.length; n++) {
        if (world.catastrophes[n]!.id === cat.id) { c = world.catastrophes[n]; stateRef.idx = n; break; }
      }
    }
    return c;
  };

  const ropeFree = new THREE.Vector3();
  const setRopeTaut = (): void => {
    group.updateMatrix();
    _a.copy(blockTopLocal).applyMatrix4(group.matrix); // block top (world)
    for (let i = 0; i < 14; i++) {
      const s = i / 13;
      ropePts[i * 3] = tipW.x + (_a.x - tipW.x) * s;
      ropePts[i * 3 + 1] = tipW.y - 0.5 + (_a.y - (tipW.y - 0.5)) * s;
      ropePts[i * 3 + 2] = tipW.z + (_a.z - tipW.z) * s;
    }
    rope.set(ropePts);
    tuft.visible = false;
  };

  /** Severed rope: whips for a few seconds then settles into a slow dangling sway. */
  const setRopeSevered = (tau: number, time: number, tauTrig0: { x: number; z: number }): void => {
    const L = ropeLen0 + 0.3;
    const damp = Math.exp(-0.34 * tau);
    const whip = Math.exp(-0.95 * tau);
    const ax = tauTrig0.x * Math.exp(-0.6 * tau) + 0.34 * damp * Math.cos(1.25 * tau + 0.6) + 0.035 * Math.sin(time * 0.62);
    const az = tauTrig0.z * Math.exp(-0.6 * tau) + 0.30 * damp * Math.sin(1.1 * tau + 0.2) + 0.03 * Math.sin(time * 0.5 + 1.0);
    _b.set(ax, -1, az).normalize();
    // whip waves travel down the rope; amplitude fades quickly
    const recoil = 1 - 0.5 * Math.exp(-3.2 * tau) * (tau < 1.2 ? 1 : 0);
    for (let i = 0; i < 14; i++) {
      const s = i / 13;
      const w = Math.sin(s * 8 - tau * 11) * s * (4.2 * whip + 0.05);
      ropePts[i * 3] = tipW.x + _b.x * L * s * recoil + w;
      ropePts[i * 3 + 1] = tipW.y - 0.5 + _b.y * L * s * recoil + Math.abs(w) * 0.4 * whip;
      ropePts[i * 3 + 2] = tipW.z + _b.z * L * s * recoil + Math.cos(s * 6 - tau * 9) * s * 2.2 * whip;
    }
    rope.set(ropePts);
    ropeFree.set(ropePts[13 * 3]!, ropePts[13 * 3 + 1]!, ropePts[13 * 3 + 2]!);
    _v.set(ropePts[13 * 3]! - ropePts[12 * 3]!, ropePts[13 * 3 + 1]! - ropePts[12 * 3 + 1]!, ropePts[13 * 3 + 2]! - ropePts[12 * 3 + 2]!).normalize();
    tuft.position.copy(ropeFree);
    tuft.quaternion.setFromUnitVectors(_up, _v);
    tuft.visible = true;
  };

  const trig0 = { x: 0, z: 0 };

  const part: DynamicPart = {
    update(_dt, time, _camera, world) {
      uTime.value = time % 1000;
      const c = world ? findCat(world) : undefined;
      const phase = c ? c.phase : 0;
      const wt = world ? world.time : time;
      if (phase === 0) {
        hang(time, _v, sw);
        place(_v.x, _v.y, _v.z, sw.pitch, yaw0 + sw.yaw, sw.roll);
        if (!group.visible) group.visible = true;
        setRopeTaut();
        uOnBarge.value = 1; uOnCrane.value = 1; live.value = 1;
        splash.update(-1, time);
        mistA.density = 0.1; mistB.density = 0.08;
      } else if (phase === 1) {
        const T = Math.max(0.4, c!.impactAt - c!.triggeredAt);
        const p = clamp((wt - c!.triggeredAt) / T, 0, 1);
        // start pose = the hang pose at the trigger instant (no pop)
        hang(c!.triggeredAt >= 0 ? c!.triggeredAt : time, _v, sw);
        const lat = smooth(0, 1, p);
        const px = _v.x + (lodge.x - _v.x) * lat;
        const pz = _v.z + (lodge.z - _v.z) * lat;
        const py = _v.y + (lodge.y - _v.y) * p * p;
        const tum = Math.sin(Math.PI * p);
        place(
          px, py, pz,
          sw.pitch * (1 - p) + 0.17 * tum * Math.sin(2.3 * Math.PI * p + 0.6),
          yaw0 + sw.yaw * (1 - p) + 0.11 * tum * Math.sin(1.7 * Math.PI * p),
          sw.roll * (1 - p) + 0.24 * tum * Math.sin(2.0 * Math.PI * p + 1.9),
        );
        if (!group.visible) group.visible = true;
        trig0.x = sw.roll * 2.0; trig0.z = sw.pitch * 2.0;
        setRopeSevered(Math.max(0, wt - c!.triggeredAt), time, trig0);
        uOnBarge.value = 1; uOnCrane.value = 0; live.value = 0.6;
        splash.update(-1, time);
      } else {
        if (group.visible) group.visible = false; // the ramp + wreck groups of dynamic/* take over, hull for hull
        const tau = c && c.triggeredAt >= 0 ? wt - c.triggeredAt : 99;
        const age = c && c.impactAt >= 0 ? wt - c.impactAt : 99;
        setRopeSevered(Math.max(0, tau), time, trig0);
        uOnBarge.value = 0; uOnCrane.value = 0; live.value = 0;
        splash.update(age, time);
        const burst = 1 - smooth(0.5, 7.5, age);
        mistA.density = 0.1 + 0.55 * burst;
        mistB.density = 0.08 + 0.5 * burst;
      }
    },
    dispose() {
      rope.dispose();
    },
  };
  ctx.addDynamic(part);
  return { tipWorld: tipW };
}
