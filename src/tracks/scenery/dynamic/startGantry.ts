/**
 * Start / finish gantry at main s = 0 (the grid sits at layout.startS, just after it) plus the start-light
 * arch just AHEAD of the front grid row (so the lamps face the boats and the chase camera) and the finish
 * strobe hoops.
 *
 *  Solaris : floating carbon-and-steel gantry spanning the runway: triangular truss on pontoon towers with
 *            stays, ~50 fluttering cyan/gold banners (fx.clothBatch = ONE draw call), checker sign strip,
 *            big banner pairs on the towers.
 *  Ironvale: booming neon finish gantry in the intake tunnel mouth: concrete portal girder with cyan/amber
 *            neon bars, inward chevron arrows, a big emissive checker board, sodium floodlights (+ lights,
 *            volumetric cones) on lattice masts.
 *
 * Bus: 'countdown' value 3,2,1 lights 2,4,5 red lamps, 0 (GO) lights all green for 2.5 s then off;
 * 'finish' / 'lap' blaze the strobe hoops, the checker strip and a strobe light; 'race:over' clears lamps.
 */
import * as THREE from 'three/webgpu';
import { floor, mix, sin, uniform, uv, vec3 } from 'three/tsl';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import { Owner, createInstanced, timeNode } from './gameplayKit';
import { LocalFrame, createStrobeHoops, trussGirder } from './gateKit';
import type { ClothPlacement } from '../kit/fx';
import type { MaterialKind } from '../../../core/contracts';
import { KOWLOON_HOOP, KOWLOON_LAMP_OFF, kowloonFinishGantry, kowloonHoopArch, kowloonLampLens, kowloonLampNode, kowloonStartArch } from '../kowloon/looks/gantry';

const GO_SECONDS = 2.5;

interface Env {
  ctx: BuildContext;
  owner: Owner;
  f: TrackFrame;
  lf: LocalFrame;
  P: number;
  g(kind: MaterialKind): GeoBuilder;
  emi(color: string, intensity: number): GeoBuilder;
  custom(mat: THREE.Material): GeoBuilder;
}

function checkerMaterial(
  owner: Owner, time: { value: number }, cols: number, rows: number, strobe: { value: number },
): THREE.MeshBasicNodeMaterial {
  const m = owner.mat(new THREE.MeshBasicNodeMaterial());
  m.name = 'gantry:checker';
  m.side = THREE.DoubleSide;
  const c = floor(uv().x.mul(cols)).add(floor(uv().y.mul(rows))).mod(2);
  const t = timeNode(time);
  const chase = sin(t.mul(24).sub(uv().x.mul(9))).mul(0.5).add(0.5);
  const lit = mix(vec3(0.015, 0.02, 0.03), vec3(1.3, 1.3, 1.25), c);
  m.colorNode = lit.mul((strobe as unknown as THREE.Node<'float'>).mul(chase.mul(3.0).add(1.0)).add(1.0));
  return m;
}

// ───────────────────────────── Solaris ─────────────────────────────

function buildSolarisGantry(e: Env, strobeChecker: { value: number }): void {
  const { ctx, lf, P, owner } = e;
  const H = 15;
  const depth = 2.8;
  const baseL = ctx.frame(0, 0, -P, 0).y - e.f.cy;
  const baseR = ctx.frame(0, 0, P, 0).y - e.f.cy;
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? baseL : baseR;
    // pontoon + tower
    e.g('carbon').box(lf.xf(sign * P, base - 0.2, 0, 11, 1.5, 15));
    e.g('titanium').box(lf.xf(sign * P, base + 0.6, 0, 11.4, 0.25, 15.4));
    e.emi('#17c4e0', 3).box(lf.xf(sign * P, base - 0.1, 7.78, 10, 0.2, 0.1));
    e.emi('#ffc83a', 3).box(lf.xf(sign * P, base - 0.1, -7.78, 10, 0.2, 0.1));
    e.g('carbon').box(lf.xf(sign * P, base + (H + 6) / 2, 0, 3.2, H + 6, 3.2));
    for (let k = 0; k < 4; k++) e.g('titanium').box(lf.xf(sign * P, base + 3 + k * 5.4, 0, 3.55, 0.3, 3.55));
    e.g('titanium').box(lf.xf(sign * P, base + H + 6.2, 0, 4.0, 0.5, 4.0));
    // cable stays from the tower top to the pontoon corners
    for (const dz of [-6.5, 6.5]) {
      for (const dx of [-4.3, 4.3]) {
        lf.strut(e.g('titanium'), [sign * P, base + H + 5.6, 0], [sign * P + dx, base + 0.8, dz], 0.14);
      }
    }
    // crossarm for the big tower banners
    e.g('carbon').box(lf.xf(sign * P, base + H + 4.2, 0, 7.4, 0.3, 0.3));
  }
  // main truss (triangular, chords + webs) and the sign board above it
  trussGirder(e.g('titanium'), lf, P + 3.0, H, depth, 3.4, 0.42);
  e.g('carbon').box(lf.xf(0, H + depth + 1.6, 0.05, P * 2 + 6, 3.0, 0.5));
  e.g('titanium').box(lf.xf(0, H + depth + 3.2, 0.05, P * 2 + 6.2, 0.22, 0.7));
  e.g('titanium').box(lf.xf(0, H + depth + 0.05, 0.05, P * 2 + 6.2, 0.22, 0.7));
  for (let i = -3; i <= 3; i++) {
    e.g('carbon').box(lf.xf(i * (P * 0.28), H + depth + 1.6, 0.0, 0.5, 3.0, 1.2));
  }
  // sign strip: emissive checker
  const checkerCols = Math.max(8, Math.round((P * 2) / 1.5));
  const cm = checkerMaterial(owner, ctx.fx.time, checkerCols, 2, strobeChecker);
  const cg = owner.geo(new THREE.PlaneGeometry(P * 2 + 5.6, 2.6));
  const checker = new THREE.Mesh(cg, cm);
  checker.name = 'gantry:checker';
  lf.world(0, H + depth + 1.6, 0.35, checker.position);
  checker.rotation.y = lf.yaw;
  owner.obj(checker, ctx.root);
  // emissive cyan / gold accent lines
  e.emi('#17c4e0', 3.2).box(lf.xf(0, H - 0.25, 0.9, P * 2 + 4, 0.14, 0.08));
  e.emi('#ffc83a', 3.2).box(lf.xf(0, H - 0.25, -0.9, P * 2 + 4, 0.14, 0.08));

  // banners: two rows hanging from the truss, alternating cyan / gold with white stripes
  const list: ClothPlacement[] = [];
  const bw = 2.7;
  const pitch = 3.4;
  const count = Math.max(6, Math.floor((P * 2) / pitch));
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < count; i++) {
      const lx = -P + 1.7 + (i / (count - 1)) * (P * 2 - 3.4);
      const lz = row === 0 ? 1.1 : -1.1;
      const cyan = (i + row) % 2 === 0;
      const top = lf.world(lx, H - 0.1, lz);
      list.push({
        x: top.x, y: top.y, z: top.z, yaw: lf.yaw, width: bw, height: row === 0 ? 6.4 : 5.4,
        colorA: cyan ? '#17c4e0' : '#e6b422', colorB: cyan ? '#f2fbff' : '#ffffff',
        stripes: 4 + (i % 3), flutter: 1 + ((i * 7) % 5) * 0.08,
      });
    }
  }
  // big banners on the tower crossarms
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? baseL : baseR;
    for (const dx of [-2.1, 2.1]) {
      const top = lf.world(sign * P + dx, base + H + 4.0, 0);
      list.push({
        x: top.x, y: top.y, z: top.z, yaw: lf.yaw, width: 3.4, height: 9.5,
        colorA: dx < 0 === sign < 0 ? '#e6b422' : '#17c4e0', colorB: '#ffffff', stripes: 3, flutter: 1.25,
      });
    }
  }
  const banners = ctx.fx.clothBatch(list);
  banners.name = 'gantry:banners';
  owner.obj(banners, ctx.root);
  // soft warm light under the truss
  const lp = lf.world(0, H - 2, 3);
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ffe2a0', intensity: 140, distance: 38 });
}

// ───────────────────────────── Ironvale ─────────────────────────────

function chevronProfile(): number[] {
  // a ">" arrow polygon pointing +X (CCW), thickness 0.55, height 2.4, depth along local Z
  return [-0.9, -1.2, 0.35, -1.2, 1.15, 0.0, 0.35, 1.2, -0.9, 1.2, -0.2, 0.0];
}

function buildIronvaleGantry(e: Env, strobeChecker: { value: number }): void {
  const { ctx, lf, P, owner } = e;
  const H = 13;
  const cyanStrip = ctx.fx.pulseStrip('#00f0ff', 0.4, 3.8);
  const amberStrip = ctx.fx.pulseStrip('#ff9b26', 0.55, 3.6);
  for (const sign of [-1, 1] as const) {
    const base = ctx.frame(0, 0, sign * P, 0).y - e.f.cy;
    e.g('darkConcrete').box(lf.xf(sign * (P + 0.3), base + (H + 5) / 2 - 0.5, 0, 5.2, H + 5, 5.4));
    e.g('rustSteel').box(lf.xf(sign * (P - 2.6), base + 1.4, 0, 0.6, 2.8, 4.6));
    e.custom(cyanStrip).box(lf.xf(sign * (P - 2.45), base + (H + 2) / 2, 0, 0.3, H + 2, 0.4));
    e.custom(amberStrip).box(lf.xf(sign * (P - 2.45), base + 0.8, 2.3, 0.3, 1.2, 0.2));
  }
  // portal girder
  e.g('concrete').box(lf.xf(0, H + 2.1, 0, P * 2 + 5.6, 4.2, 5.4));
  e.g('darkConcrete').box(lf.xf(0, H - 0.3, 0, P * 2 + 5.6, 0.5, 5.8));
  e.custom(cyanStrip).box(lf.xf(0, H - 0.7, 2.75, P * 2 + 2, 0.34, 0.12));
  e.custom(cyanStrip).box(lf.xf(0, H - 0.7, -2.75, P * 2 + 2, 0.34, 0.12));
  e.custom(amberStrip).box(lf.xf(0, H + 4.3, 2.75, P * 2 + 2, 0.3, 0.12));
  e.custom(amberStrip).box(lf.xf(0, H + 4.3, -2.75, P * 2 + 2, 0.3, 0.12));
  // inward-pointing chevron arrows on both faces of the girder (">>>|<<<")
  const profile = chevronProfile();
  const perSide = Math.max(3, Math.floor((P - 3) / 3.4));
  for (const face of [1, -1] as const) {
    for (let i = 0; i < perSide; i++) {
      for (const sign of [-1, 1] as const) {
        const lx = sign * (4.6 + i * 3.4);
        // prism extrudes along local Z (centred); profile +X = pointing right; flip for the left half
        const m = lf.xf(lx, H + 2.1, face * 2.78, sign < 0 ? 1 : -1, 1, 1);
        e.emi(i % 2 ? '#ff9b26' : '#ffc040', 4.2).prism(m, profile, 0.12);
      }
    }
  }
  // big emissive checker board above the girder
  const bwid = P * 1.3;
  const cm = checkerMaterial(owner, ctx.fx.time, Math.max(10, Math.round(bwid / 1.5)), 4, strobeChecker);
  const board = new THREE.Mesh(owner.geo(new THREE.PlaneGeometry(bwid, 6.0)), cm);
  board.name = 'gantry:board';
  lf.world(0, H + 4.2 + 3.6, 0.22, board.position);
  board.rotation.y = lf.yaw;
  owner.obj(board, ctx.root);
  e.g('carbon').box(lf.xf(0, H + 4.2 + 3.6, 0, bwid + 1.0, 6.9, 0.3));
  e.emi('#00f0ff', 4).box(lf.xf(0, H + 4.2 + 0.45, 0.2, bwid + 1.0, 0.16, 0.12));
  e.emi('#ff9b26', 4).box(lf.xf(0, H + 4.2 + 7.2, 0.2, bwid + 1.0, 0.16, 0.12));
  // sodium floodlights on masts
  for (const sign of [-1, 1] as const) {
    for (const k of [0.34, 0.8]) {
      const x = sign * P * k;
      lf.strut(e.g('paintedSteel'), [x - 0.5, H + 4.2, 1.2], [x, H + 7.6, 1.2], 0.2);
      lf.strut(e.g('paintedSteel'), [x + 0.5, H + 4.2, 1.2], [x, H + 7.6, 1.2], 0.2);
      e.g('carbon').box(lf.xf(x, H + 7.9, 1.2, 2.2, 1.0, 1.3, 0, -0.5, 0));
      e.emi('#ffb040', 8).box(lf.xf(x, H + 7.7, 1.95, 1.9, 0.8, 0.1, 0, -0.5, 0));
    }
    const wp = lf.world(sign * P * 0.55, H + 7.9, 1.6);
    // sector:lights: SpotLight straight down the fx.beam cone below (half angle ~ atan(8.2 / (H + 8)))
    ctx.lights.add({
      x: wp.x, y: wp.y, z: wp.z, color: '#ffa030', intensity: 2200, distance: 105,
      spot: { dx: 0, dy: -1, dz: 0, angle: 0.38, penumbra: 0.45 }, volumetric: 1,
    });
    const beam = ctx.fx.beam({ radiusBottom: 0.8, radiusTop: 9, height: H + 8, color: '#ff9b26', intensity: 1.1, flicker: 0.05 });
    beam.position.copy(wp);
    beam.rotation.x = Math.PI;
    owner.obj(beam, ctx.root);
  }
  const cp = lf.world(0, H - 1, 3);
  ctx.lights.add({ x: cp.x, y: cp.y, z: cp.z, color: '#00f0ff', intensity: 520, distance: 44 });
}

// ───────────────────────────── module ─────────────────────────────

export const buildStartGantry: SceneryModule = (ctx: BuildContext) => {
  const owner = new Owner();
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  ctx.frame(0, 0, 0, 0, f);
  const solaris = ctx.id === 'solaris';
  const P = Math.max(10, f.halfWidth - (solaris ? 3.5 : 2.5));
  const lf = new LocalFrame(f.x, f.y, f.z, f.yaw);
  const env: Env = {
    ctx, owner, f, lf, P,
    g: (kind) => ctx.kit.surface(kind, f.x, f.z),
    emi: (color, intensity) => ctx.kit.emissive(color, intensity, f.x, f.z),
    custom: (mat) => ctx.kit.custom(mat, f.x, f.z),
  };

  const strobeChecker = uniform(0);
  // a course may bring its own structures: Kowloon keeps this module's logic and lamps and models them itself
  const kow = ctx.id === 'kowloon';
  if (kow) {
    kowloonFinishGantry({
      ctx, lf, P, owner, baseL: ctx.frame(0, 0, -P, 0).y - f.cy, baseR: ctx.frame(0, 0, P, 0).y - f.cy,
      checker: (cols, rows) => checkerMaterial(owner, ctx.fx.time, cols, rows, strobeChecker),
    });
  } else if (solaris) buildSolarisGantry(env, strobeChecker);
  else buildIronvaleGantry(env, strobeChecker);

  // ── strobe hoops across the approach (before the line, boats pass under them) ──
  const hoopDefs: Array<{ x: number; y: number; z: number; yaw: number; rx: number; ry: number }> = [];
  const hf: TrackFrame = ctx.frame(0, 0, 0, 0);
  const hoopS = solaris ? [-9, -22, -35] : [-8, -19, -30];
  for (const ds of hoopS) {
    ctx.frame(0, ds, 0, 0, hf);
    hoopDefs.push({
      x: hf.x, y: hf.y, z: hf.z, yaw: hf.yaw, rx: Math.max(8, hf.halfWidth - (solaris ? 4 : kow ? 0.5 : 1.2)),
      ry: solaris ? 11.5 : 11,
    });
  }
  const hoops = createStrobeHoops(
    ctx.fx.time, hoopDefs, kow ? KOWLOON_HOOP.color : solaris ? '#17c4e0' : '#00f0ff', kow ? KOWLOON_HOOP.color : solaris ? '#ffc83a' : '#ff9b26', kow ? KOWLOON_HOOP.tube : solaris ? 0.42 : 0.38, 6,
  );
  if (kow) for (const h of hoopDefs) kowloonHoopArch(ctx, new LocalFrame(h.x, h.y, h.z, h.yaw), h.rx, h.ry);
  owner.geo(hoops.geometry);
  owner.mat(hoops.material);
  owner.obj(hoops.mesh, ctx.root);
  let strobe = 0;
  let strobeLen = 3;
  const hp = hoopDefs[0]!;
  ctx.lights.add({
    x: hp.x, y: hp.y + hp.ry * 0.7, z: hp.z, color: solaris ? '#bff6ff' : '#9ff6ff', intensity: 700, distance: 70,
    pulse: (t) => strobe * (0.45 + 0.55 * Math.abs(Math.sin(t * 7.5))),
  });

  // ── start-light arch just ahead of the front grid row ──
  const sf: TrackFrame = ctx.frame(0, ctx.layout.startS + 22, 0, 0);
  const sP = Math.max(10, sf.halfWidth - (solaris ? 3.5 : 2.5));
  const slf = new LocalFrame(sf.x, sf.y, sf.z, sf.yaw);
  const Hbar = solaris ? 13 : 12;
  const gs = (kind: MaterialKind): GeoBuilder => ctx.kit.surface(kind, sf.x, sf.z);
  if (kow) kowloonStartArch(ctx, slf, sP, Hbar, ctx.frame(0, ctx.layout.startS + 22, -sP, 0).y - sf.cy, ctx.frame(0, ctx.layout.startS + 22, sP, 0).y - sf.cy);
  for (const sign of kow ? [] : ([-1, 1] as const)) {
    const base = ctx.frame(0, ctx.layout.startS + 22, sign * sP, 0).y - sf.cy;
    if (solaris) {
      gs('carbon').box(slf.xf(sign * sP, base - 0.2, 0, 7, 1.3, 8));
      gs('titanium').box(slf.xf(sign * sP, base + 0.5, 0, 7.3, 0.2, 8.3));
      gs('carbon').box(slf.xf(sign * sP, base + (Hbar + 2) / 2, 0, 1.9, Hbar + 2, 1.9));
    } else {
      gs('darkConcrete').box(slf.xf(sign * (sP + 0.4), base + (Hbar + 2) / 2, 0, 3.6, Hbar + 2, 3.8));
    }
  }
  if (!kow) {
    trussGirder(gs(solaris ? 'titanium' : 'paintedSteel'), slf, sP + (solaris ? 1 : 0.4), Hbar + 1.4, 1.7, 5, 0.3);
    // the light bar hangs under the truss at the centre, lamps face the boats (+Z)
    const barW = 21;
    gs('carbon').box(slf.xf(0, Hbar - 0.6, 0.0, barW, 3.4, 0.9));
    gs('titanium').box(slf.xf(0, Hbar + 1.3, 0.0, 0.3, 2.0, 0.3));
    for (const dx of [-barW / 2 + 1.5, barW / 2 - 1.5]) {
      slf.strut(gs('titanium'), [dx, Hbar + 1.4, 0], [dx, Hbar + 0.9, 0], 0.2);
    }
  }
  const lampGeo = owner.geo(kow ? kowloonLampLens() : new THREE.CircleGeometry(1.15, 28));
  const lampMat = owner.mat(new THREE.MeshBasicNodeMaterial());
  lampMat.name = 'gantry:lamps';
  lampMat.colorNode = kow ? kowloonLampNode() : vec3(4.5);
  const lamps = createInstanced(owner, ctx.root, lampGeo, lampMat, 5, 'gantry:startLamps', true);
  lamps.castShadow = false;
  const m4 = new THREE.Matrix4();
  const lampPos: THREE.Vector3[] = [];
  for (let i = 0; i < 5; i++) {
    const lx = (i - 2) * 3.9;
    const wp = slf.world(lx, Hbar - 0.6, 0.55, new THREE.Vector3());
    lampPos.push(wp);
    xf(wp.x, wp.y, wp.z, 1, 1, 1, sf.yaw, 0, 0, m4);
    lamps.setMatrixAt(i, m4);
    // dark hood ring around each lamp
    if (!kow) gs('carbon').cyl(slf.xf(lx, Hbar - 0.6, 0.45, 1, 1, 1, 0, Math.PI / 2, 0), 1.45, 1.35, 0.42, 14, 'both');
  }
  lamps.instanceMatrix.needsUpdate = true;

  // lamp state
  const OFF = kow ? KOWLOON_LAMP_OFF : new THREE.Color(0.06, 0.012, 0.012);
  const RED = new THREE.Color(1.0, 0.02, 0.015);
  const GREEN = new THREE.Color(0.05, 1.0, 0.12);
  let redCount = 0;
  let green = 0;
  let greenT = 0;
  let lampsDirty = true;
  const paintLamps = (): void => {
    for (let i = 0; i < 5; i++) {
      const dist = Math.abs(i - 2); // outer lamps first: 3 -> outer pair, 2 -> four, 1 -> all five
      const redOn = redCount >= (dist === 2 ? 1 : dist === 1 ? 2 : 3);
      lamps.setColorAt(i, green > 0 ? GREEN : redOn ? RED : OFF);
    }
    lamps.instanceColor!.needsUpdate = true;
    lampsDirty = false;
  };
  paintLamps();
  let redLevel = 0;
  let greenLevel = 0;
  const lp = lampPos[2]!;
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#ff2418', intensity: 650, distance: 55, pulse: () => redLevel });
  ctx.lights.add({ x: lp.x, y: lp.y, z: lp.z, color: '#30ff50', intensity: 650, distance: 55, pulse: () => greenLevel });

  owner.on(ctx.bus.on('countdown', (ev) => {
    const v = Math.round(ev.value);
    if (v >= 1 && v <= 3) {
      redCount = v === 3 ? 1 : v === 2 ? 2 : 3;
      green = 0;
    } else if (v === 0) {
      redCount = 0;
      green = 1;
      greenT = GO_SECONDS;
    }
    lampsDirty = true;
  }));
  owner.on(ctx.bus.on('race:start', () => {
    if (green === 0) { redCount = 0; green = 1; greenT = GO_SECONDS; lampsDirty = true; }
  }));
  owner.on(ctx.bus.on('race:over', () => { redCount = 0; green = 0; greenT = 0; lampsDirty = true; }));
  owner.on(ctx.bus.on('finish', () => { strobe = 1; strobeLen = 3.2; }));
  owner.on(ctx.bus.on('lap', () => { strobe = 1; strobeLen = 2.0; }));

  const part: DynamicPart = {
    update(dt) {
      if (green > 0) {
        greenT -= dt;
        if (greenT <= 0) { green = 0; redCount = 0; lampsDirty = true; }
      }
      if (lampsDirty) paintLamps();
      redLevel = green > 0 ? 0 : redCount / 3;
      greenLevel = green > 0 ? 1 : 0;
      if (strobe > 0) strobe = Math.max(0, strobe - dt / strobeLen);
      hoops.strobe.value = strobe;
      strobeChecker.value = strobe;
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
