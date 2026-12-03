/**
 * THE MONORAIL COLLAPSE (main loop s 4629 to 4901, catastrophe `monorailCollapse`): a box-girder guideway with its running beam,
 * power rails, brackets and cable trays crosses the harbor canal 36 m up on two piers that stand at the channel edges (the piers
 * themselves are the shared gameplay obstacles), a lit monorail car standing on its left half; on lap 3 the leader passing s 4440
 * arms it and 2.7 s later the span, car and all, has fallen into the canal.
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
import { buildRingGeometry, buildSpriteGeometry, createFoamRingMaterial, createSparkMaterial, createSplashColumnMaterial, createSprayMaterial, newUniform, type SpriteSeed } from '../ironvale/gorgeFx';
import { GeoBuilder } from '../kit/GeoBuilder';
import type { DynamicPart, SceneryModule } from '../kit/types';
import { createArcGlowMaterial } from './collapseFx';
import { cityGeometry, leanAt, L, looseDraw, staticDraw, type LayerId } from './city/draw';
import { cityCode, cityMaterial, type PaintName } from './city/material';
import { frame, metroCar, railing, type Glow } from './city/models';
import { Headroom, PAL, TAU, box, clamp01, clearOf, lerp, smooth01, swell } from './kit';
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

/** The broken water of the impact: a clump of ragged jets of different heights, thick at the foot and torn at the top. */
function splashJets(detail: number): THREE.BufferGeometry {
  const pos: number[] = []; const uvs: number[] = []; const idx: number[] = [];
  const cols = Math.max(7, Math.round(11 * detail)); const rows = Math.max(7, Math.round(10 * detail));
  const jets: ReadonlyArray<readonly [number, number, number, number, number]> = [
    // x, z, foot radius, height, lean
    [0, 0, 3.4, 17, 0], [-6.5, 1.2, 2.2, 12.5, -3], [6, -1, 2.5, 13.5, 3.2], [-12, -0.5, 1.6, 7.5, -3.6], [11.5, 1.6, 1.5, 8.5, 3.4],
    [-2.8, -2.6, 1.3, 10, -1.2], [3.4, 2.4, 1.2, 9, 1.6], [-8.5, -2, 1.0, 5.5, -2], [8.6, -2.6, 1.0, 5, 2.4],
  ];
  jets.forEach(([x, z, r, h, lean], n) => {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) {
      const f = j / rows;
      for (let i = 0; i <= cols; i++) {
        const th = (i / cols) * TAU;
        const finger = 0.72 + 0.3 * Math.sin(th * 5 + n) + 0.2 * Math.sin(th * 11 + n * 3);
        const rr = r * (1 - 0.82 * Math.pow(f, 0.8)) * (1 + 0.28 * Math.sin(th * 4 + f * 9 + n)) + 0.06;
        pos.push(x + lean * f * f + Math.cos(th) * rr, f * h * (j === rows ? finger : 1), z + Math.sin(th) * rr);
        uvs.push(i / cols + n * 0.137, f);
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const p = base + j * (cols + 1) + i;
      idx.push(p, p + cols + 1, p + 1, p + 1, p + cols + 1, p + cols + 2);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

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
  const GW = MONORAIL.girderW; const GH = MONORAIL.girderH; const HALF = MONORAIL.half;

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
  // the transformer on the right pier (upstream corner): a big finned housing on a hazard plinth, its insulators and a lit
  // warning face, and the hot point where the arc starts
  const draw = staticDraw(ctx);
  const trf = { x: pr.x + 0.2, y: pierTop + SADDLE_H + 1.35, z: pr.z + 2.5 };
  {
    const X = wx(trf.x, trf.z); const Z = wz(trf.x, trf.z);
    draw.box(L.corrugated, 'yellow', X, OY + trf.y, Z, 3.2, 2.5, 1.7, theta);
    draw.box(L.hazard, 'concrete', X, OY + trf.y - 1.42, Z, 3.5, 0.34, 2.0, theta);
    draw.box(L.plain, 'black', X, OY + trf.y + 1.32, Z, 3.3, 0.14, 1.8, theta);
    for (const dx of [-1.05, 0, 1.05]) {
      const px = wx(trf.x + dx, trf.z); const pz = wz(trf.x + dx, trf.z);
      draw.cyl(L.plain, 'white', px, OY + trf.y + 1.35, pz, 0.2, 0.14, 1.25, 7, 'top');
      for (let k = 0; k < 3; k++) draw.cyl(L.plain, 'white', px, OY + trf.y + 1.55 + k * 0.32, pz, 0.34, 0.34, 0.09, 7, 'both');
    }
    for (const dy of [0.55, -0.35]) leanAt(kit.emissive(PAL.amber, 2.8, X, Z), wx(trf.x, trf.z + 0.9), OY + trf.y + dy, wz(trf.x, trf.z + 0.9), 2.4, 0.2, 0.06, theta);
    // a junction box on the left pier, silent
    draw.box(L.corrugated, 'grey', wx(pl.x, pl.z + 2.4), OY + trf.y - 0.3, wz(pl.x, pl.z + 2.4), 1.6, 1.8, 1.2, theta);
  }
  const arcPoint = { x: trf.x, y: trf.y + 2.8, z: trf.z };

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
      const X = wx(cx, 0); const Z = wz(cx, 0);
      draw.box(L.plain, 'concreteWarm', X, OY + deckY - 0.2, Z, 8.05, GH - 0.4, GW - 0.5, theta);
      draw.box(L.plain, 'concrete', X, OY + deckY + GH / 2 - 0.22, Z, 8.05, 0.44, GW + 0.4, theta);
      draw.box(L.plain, 'steel', X, OY + deckY + GH / 2 + 0.28, Z, 8.05, 0.56, 1.15, theta);
      for (const m of [-1, 1]) {
        draw.box(L.plain, 'black', wx(cx, m * (GW / 2 + 0.34)), OY + deckY + 0.2, wz(cx, m * (GW / 2 + 0.34)), 8.05, 0.22, 0.22, theta);
        for (const k of [-2.7, 0, 2.7]) draw.box(L.plain, 'steel', wx(cx + k, m * (GW / 2 + 0.05)), OY + deckY - 0.05, wz(cx + k, m * (GW / 2 + 0.05)), 0.24, GH * 0.8, 0.5, theta);
        draw.box(L.corrugated, 'grey', wx(cx, m * 0.8), OY + deckY - GH / 2 - 0.14, wz(cx, m * 0.8), 8.05, 0.26, 0.7, theta);
      }
      const strip = kit.custom(stripMat, wx(cx, 0), wz(cx, 0));
      strip.uvScale = 0.012;
      for (const side of [-1, 1]) rb(strip, cx, deckY + 0.62, side * (GW / 2 + 0.24), 7.6, 0.16, 0.05);
      rep.segments++;
      if (out && d % 24 === 16) {
        const g = ctx.ground.heightAt(wx(cx, 0), wz(cx, 0));
        const top = OY + deckY - GH / 2;
        if (g > -900 && top - g > 3 && Headroom.of(ctx).ceiling(wx(cx, 0), wz(cx, 0), g - 1, 0.8, 0) > top) {
          draw.cyl(L.plain, 'concreteWarm', wx(cx, 0), g - 0.5, wz(cx, 0), 1.35, 0.95, top - g + 0.5, 8, 'none');
          draw.box(L.plain, 'concrete', wx(cx, 0), top - 0.45, wz(cx, 0), 2.6, 0.9, GW + 1.4, theta);
          kit.emissive(PAL.cyan, 2.4, wx(cx, 0), wz(cx, 0)).cylAt(wx(cx, 0), top - 1.2, wz(cx, 0), 1.06, 1.06, 0.18, 8, 'none');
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
  solid.uvScale = 1;
  const stamp = (layer: number, paint: PaintName): GeoBuilder => { solid.waterY = cityCode(layer, paint); return solid; };
  stamp(L.plain, 'concreteWarm').boxAt(HALF / 2, -0.2, 0, HALF, GH - 0.4, GW - 0.5);
  stamp(L.plain, 'concrete').boxAt(HALF / 2, GH / 2 - 0.22, 0, HALF, 0.44, GW + 0.4);
  stamp(L.plain, 'steel').boxAt(HALF / 2, GH / 2 + 0.28, 0, HALF, 0.56, 1.15);
  for (const m of [-1, 1]) {
    stamp(L.plain, 'black').boxAt(HALF / 2, 0.2, m * (GW / 2 + 0.34), HALF, 0.22, 0.22);
    for (let x = 1.2; x < HALF - 0.6; x += 2.9) stamp(L.plain, 'steel').boxAt(x, -0.05, m * (GW / 2 + 0.05), 0.24, GH * 0.8, 0.5);
    stamp(L.corrugated, 'grey').boxAt(HALF / 2, -GH / 2 - 0.14, m * 0.8, HALF - 0.4, 0.26, 0.7);
    // torn cables and trays hanging out of the break
    stamp(L.plain, 'black').boxAt(HALF + 0.3, -GH / 2 - 1.1, m * 0.9, 0.12, 2.0, 0.12, 0, 0, 0.35 * m);
    stamp(L.corrugated, 'grey').boxAt(HALF + 0.7, -GH / 2 - 0.5, m * 0.8, 1.6, 0.2, 0.5, 0, 0, -0.6);
  }
  // reinforcing bars sticking out of the broken end
  for (let i = 0; i < 7; i++) {
    stamp(L.plain, 'rust').boxAt(HALF + 0.5 + rng() * 0.5, (rng() - 0.5) * (GH - 0.5), (rng() - 0.5) * (GW - 0.5), 1.1 + rng() * 0.8, 0.11, 0.11, 0, (rng() - 0.5) * 0.5, (rng() - 0.5) * 0.4);
  }
  // (the second half used to draw its own bars: its 21 random numbers are still drawn so everything after them keeps its values)
  for (let i = 0; i < 21; i++) rng();
  const stripB = new GeoBuilder();
  stripB.uvScale = 0.012;
  for (const side of [-1, 1]) stripB.boxAt(HALF / 2, 0.62, side * (GW / 2 + 0.24), HALF - 0.8, 0.16, 0.05);
  const lampB = new GeoBuilder();
  for (let x = 3; x < HALF - 1; x += 4.5) lampB.boxAt(x, -GH / 2 - 0.32, 0, 0.5, 0.14, 0.5);
  const spanMeshes = ([['body', solid, cityMaterial(ctx)], ['strip', stripB, stripMat], ['lamps', lampB, ctx.materials.emissive(PAL.amber, 2.6)]] as const).map(([n, b, mat]) => {
    const geo = n === 'body' ? cityGeometry(b) : b.build(false);
    const mesh = new THREE.InstancedMesh(geo, mat, 2);
    mesh.name = `kowloon:monorail:spans:${n}`;
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    owned.push(geo, mesh);
    b.clear();
    return mesh;
  });

  // the monorail car standing on the left half: it goes over with the span, and when the span has landed it is the railcar ramp
  // of the canal (a shared gameplay object), so it is not drawn twice
  const carDraw = looseDraw(ctx);
  const carLamps = new GeoBuilder();
  const carGlow: Glow = () => carLamps;
  metroCar(carDraw.draw, carGlow, frame(11.5, GH / 2 + 0.5, 0, Math.PI / 2), { len: 15, paint: 'white', stripe: 'teal', lit: true, head: true });
  railing(carDraw.draw, Array.from({ length: 8 }, (_, i) => [1 + i * 2.9, GH / 2, GW / 2 + 0.1] as const), 0.7, 'yellow', 0.1);
  const car = carDraw.build('kowloon:monorail:car')!;
  const carGeo = carLamps.build(false);
  const carLight = new THREE.Mesh(carGeo, ctx.materials.emissive('#ffe6c0', 2.4));
  carLight.name = 'kowloon:monorail:carlamps';
  for (const m of [car, carLight]) { m.matrixAutoUpdate = false; m.frustumCulled = false; group.add(m); }
  owned.push(car.geometry, carGeo);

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
    [4752, 21.8, 4.2, 2.2, 2.6], [4770, 22.6, 3.4, 2.6, 2.2], [4789, 22.2, 4.6, 1.8, 2.8], [4808, 22.4, 3.0, 2.4, 2.0], [4812, 17.2, 1.8, 1.0, 1.6], [4744, 19.6, 2.0, 1.2, 1.4],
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
  const chunk = new GeoBuilder();
  chunk.uvScale = 3;
  chunk.waterY = cityCode(L.plain, 'concreteWarm');
  chunk.boxAt(0, 0, 0, 1, 1, 1);
  chunk.waterY = cityCode(L.hazard, 'concrete');
  chunk.boxAt(0.36, 0, 0, 0.16, 1.03, 1.03);
  chunk.waterY = cityCode(L.plain, 'rust');
  for (const [y, z, a] of [[0.24, 0.18, 0.3], [-0.2, -0.22, -0.4], [0.06, -0.05, 0.1]] as const) chunk.boxAt(-0.72, y, z, 0.55, 0.05, 0.05, 0, 0, a);
  const debrisGeo = cityGeometry(chunk);
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, cityMaterial(ctx), debris.length);
  debrisMesh.name = 'kowloon:monorail:debris';
  debrisMesh.frustumCulled = false;
  debrisMesh.castShadow = false;
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(debrisMesh);
  owned.push(debrisGeo, debrisMesh);

  // ── what lies in the canal once it has landed (drawn only then): the car, broken in two and on its side against the right wall,
  // the snapped ends of the beam with their bars, the stumps of the pier that went with it, and torn panels afloat
  const wreckDraw = looseDraw(ctx);
  const wreckLamps = new GeoBuilder();
  const wreckGlow: Glow = () => wreckLamps;
  {
    const wd = wreckDraw.draw;
    const lie = (s: number, u: number, dy: number, turn: number, pitch: number, roll: number): THREE.Matrix4 => { const p = loc(s, u, dy); return frame(p.x, p.y, p.z, yawAlong(s) + Math.PI / 2 + turn, pitch, roll); };
    // they ride high on their own wreckage, window flank up and towards the channel, so the livery reads past the fallen deck
    for (const [m, o] of [
      [lie(4779.5, 19.8, 1.05, 0.13, 0.05, 0.24), { len: 14, paint: 'panelWhite', stripe: 'teal', lit: true, head: true, crumple: 0.28, seed: 7, empty: true }],
      [lie(4793.5, 19.2, 0.05, -0.42, -0.2, 0.72), { len: 8, paint: 'white', stripe: 'teal', lit: true, head: false, crumple: 1, seed: 3, empty: true }],
    ] as const) {
      metroCar(wd, wreckGlow, m, o);
      // the line's red band over the windows and its cyan tail strip, torn but still burning
      for (const [y, paint, w] of [[3.24, 'dragonRed', 0.28], [0.82, 'teal', 0.18]] as const) {
        const z1 = -o.len / 2 + 0.4; const z2 = o.len * 0.07;
        wd.boxM(L.plain, paint, m.clone().multiply(new THREE.Matrix4().makeScale(0.1, w, z2 - z1).setPosition(1.5, y, (z1 + z2) / 2)));
      }
      const p1 = new THREE.Vector3(1.58, 1.12, -o.len / 2 + 0.5).applyMatrix4(m); const p2 = new THREE.Vector3(1.58, 1.12, o.len * 0.05).applyMatrix4(m);
      const n = 6;
      for (let i = 0; i < n; i++) { const q = p1.clone().lerp(p2, (i + 0.5) / n); wreckLamps.boxAt(q.x, q.y, q.z, 0.34, 0.12, 0.34); }
      // a rim along the roof's edge and round the broken nose: the car's whole outline stands out of the dark
      {
        const h2 = o.len / 2;
        const rim: ReadonlyArray<readonly [number, number, number, number, number, number]> = [[1.2, 3.66, -h2, 1.2, 3.6, o.len * 0.12], [-1.2, 3.66, -h2, 1.2, 3.66, -h2], [1.4, 3.3, -h2 - 0.05, 1.4, 0.9, -h2 - 0.05], [-1.4, 3.3, -h2 - 0.05, -1.4, 0.9, -h2 - 0.05]];
        for (const [x0, y0, z0, x1, y1, z1] of rim) {
          const a = new THREE.Vector3(x0, y0, z0).applyMatrix4(m); const b = new THREE.Vector3(x1, y1, z1).applyMatrix4(m);
          wd.beam(L.plain, 'sillIce', a.x, a.y, a.z, b.x, b.y, b.z, 0.18, 0.18);
        }
      }
      // the emergency strip still burning along the window heads: the row of panes reads as a car from a hundred metres
      for (let i = 0; i < n; i++) {
        const a = new THREE.Vector3(1.53, 3.04, -o.len / 2 + 0.55 + (i / n) * (o.len * 0.55)).applyMatrix4(m);
        const b = new THREE.Vector3(1.53, 3.04, -o.len / 2 + 0.55 + ((i + 0.72) / n) * (o.len * 0.55)).applyMatrix4(m);
        wd.beam(L.signs, 'neonIce', a.x, a.y, a.z, b.x, b.y, b.z, 0.07, 0.09);
        wreckLamps.boxAt((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 0.12, 0.07, 0.12);
      }
    }
    const W = (s: number, u: number, dy: number): [number, number, number] => { const p = loc(s, u, dy); return [p.x, p.y, p.z]; };
    const r = ctx.rng('kowloon:monorail:wreck');
    // two snapped lengths of box girder standing out of the water, bars bursting from their upper ends
    for (const [a, b] of [[W(4741, 23.2, -1.8), W(4750, 18.8, 6.2)], [W(4822, 22.6, -1.8), W(4809, 20.2, 4.6)]] as const) {
      wd.beam(L.plain, 'concreteWarm', a[0], a[1], a[2], b[0], b[1], b[2], 2.6, 1.7);
      wd.beam(L.plain, 'steel', a[0], a[1] + 1.1, a[2], b[0], b[1] + 1.1, b[2], 0.7, 0.45);
      const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      wd.beam(L.hazard, 'concrete', b[0] - dir.x * 1.5, b[1] - dir.y * 1.5, b[2] - dir.z * 1.5, b[0] - dir.x * 0.5, b[1] - dir.y * 0.5, b[2] - dir.z * 0.5, 2.75, 1.85);
      for (let i = 0; i < 9; i++) {
        const ox = (r() - 0.5) * 2.2; const oy = (r() - 0.5) * 1.4; const len = 0.9 + r() * 1.7;
        const q: [number, number, number] = [b[0] + ox, b[1] + oy, b[2] + (r() - 0.5) * 2];
        wd.beam(L.plain, 'rust', q[0], q[1], q[2], q[0] + dir.x * len + (r() - 0.5) * 0.9, q[1] + dir.y * len - r() * 0.8, q[2] + dir.z * len + (r() - 0.5) * 0.9, 0.12, 0.12);
      }
    }
    // the pier's broken stumps: ragged crowns of concrete and bars on a hazard collar
    // (the pylons at the pier row still stand: the stump is the next one down the line)
    for (const [s, u, h] of [[4804, 23.6, 3.8]] as const) {
      const p = W(s, u, 0);
      wd.cyl(L.plain, 'concrete', p[0], p[1] - 2, p[2], 1.9, 1.6, h + 2, 9, 'top');
      wd.cyl(L.hazard, 'concrete', p[0], p[1] + 0.5, p[2], 1.94, 1.94, 0.8, 9, 'none');
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * TAU; const x = p[0] + Math.cos(a) * 1.1; const z = p[2] + Math.sin(a) * 1.1;
        wd.box(L.plain, 'concreteWarm', x, p[1] + h + r() * 0.7, z, 0.5 + r() * 0.6, 0.6 + r() * 1.2, 0.5 + r() * 0.6, a, r() - 0.5, r() - 0.5);
        wd.beam(L.plain, 'rust', x, p[1] + h, z, x + Math.cos(a) * r() * 1.1, p[1] + h + 1 + r() * 1.6, z + Math.sin(a) * r() * 1.1, 0.11, 0.11);
      }
    }
    // a snapped length of a pylon's shaft, thrown down across the wreck: its hazard bands, its ragged crown, its bars
    {
      const a = new THREE.Vector3(...W(4766.5, 18.9, -1.7)); const b = new THREE.Vector3(...W(4758.5, 22.4, 6.8));
      const axis = b.clone().sub(a); const length = axis.length(); axis.normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
      const tube = (layer: LayerId, paint: PaintName, from: number, to: number, r0: number, r1: number, caps: 'none' | 'top'): void => {
        const p = a.clone().addScaledVector(axis, from);
        wd.at(layer, paint, p.x, p.z).cyl(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)), r0, r1, to - from, 10, caps);
      };
      tube(L.plain, 'concreteWarm', 0, length, 1.55, 1.3, 'top');
      for (const f of [0.36, 0.8]) tube(L.hazard, 'concrete', length * f, length * f + 0.75, 1.62 - f * 0.25, 1.6 - f * 0.25, 'none');
      tube(L.plain, 'steel', length * 0.58, length * 0.58 + 0.2, 1.5, 1.5, 'none');
      const side = new THREE.Vector3(0, 0, 1).applyQuaternion(q); const up = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      for (let i = 0; i < 11; i++) {
        const t = (i / 11) * TAU;
        const c = b.clone().addScaledVector(side, Math.cos(t) * 1.05).addScaledVector(up, Math.sin(t) * 1.05);
        const d = c.clone().addScaledVector(axis, 0.7 + r() * 1.5); d.y -= r() * 0.9; d.x += (r() - 0.5) * 0.8; d.z += (r() - 0.5) * 0.8;
        wd.beam(L.plain, 'rust', c.x, c.y, c.z, d.x, d.y, d.z, 0.11, 0.11);
        if (i % 2 === 0) wd.box(L.plain, 'concrete', c.x, c.y + 0.1, c.z, 0.45 + r() * 0.4, 0.5 + r() * 0.7, 0.45 + r() * 0.4, t, r() - 0.5, r() - 0.5);
      }
    }
    // the torn stubs left on the two piers, and the power and signal cables that came down with the span: from the right pier
    // they sag across to the wreck, from the left one they hang down its shaft into the water
    {
      const hang = (from: readonly [number, number, number], to: readonly [number, number, number], sag: number, paint: PaintName, t: number): void => {
        const n = 7;
        let p = from;
        for (let i = 1; i <= n; i++) {
          const f = i / n;
          const c: [number, number, number] = [lerp(from[0], to[0], f), lerp(from[1], to[1], f) - sag * 4 * f * (1 - f), lerp(from[2], to[2], f)];
          wd.beam(L.plain, paint, p[0], p[1], p[2], c[0], c[1], c[2], t, t);
          p = c;
        }
      };
      for (const pi of piersLocal) {
        const x = pi.x - pi.sg * 2.9; const under = deckY - GH / 2;
        // the guide beam bent down over the saddle, and the bars of the broken box under it
        wd.beam(L.plain, 'steel', x + pi.sg * 0.4, deckY + GH / 2 + 0.2, pi.z, x - pi.sg * 2.2, deckY + GH / 2 - 1.5, pi.z + 0.3, 0.55, 0.9);
        for (let i = 0; i < 14; i++) {
          const y = under + 0.15 + r() * (GH - 0.4); const z = pi.z + (r() - 0.5) * (GW - 0.4);
          wd.beam(L.plain, 'rust', x + pi.sg * 0.3, y, z, x - pi.sg * (0.6 + r() * 1.7), y - 0.4 - r() * 1.5, z + (r() - 0.5) * 0.8, 0.12, 0.12);
        }
        for (let i = 0; i < 5; i++) wd.box(L.plain, i % 2 ? 'concrete' : 'concreteWarm', x + pi.sg * 0.2, under + 0.4 + r() * 1.7, pi.z + (r() - 0.5) * GW, 0.7 + r() * 0.6, 0.5 + r() * 0.6, 0.6 + r() * 0.5, r(), r() - 0.5, r() - 0.5);
      }
      const right = piersLocal[1]!; const left = piersLocal[0]!;
      const top = deckY - GH / 2 + 0.3;
      hang([right.x - 2.9, top, right.z - 1.2], W(4767, 19.4, 0.8), 3.4, 'black', 0.16);
      hang([right.x - 2.9, top + 0.5, right.z + 0.2], W(4763, 18.7, -0.4), 5.2, 'black', 0.2);
      hang([right.x - 2.9, top + 0.2, right.z + 1.2], W(4748, 21.4, -0.4), 2.2, 'orange', 0.14);
      for (const [dz, reach, paint] of [[-1.1, 0.35, 'black'], [0.1, 0.9, 'black'], [1.2, 0.5, 'orange']] as const) {
        const low = W(MONORAIL.s, uL + 2.2, -0.5);
        hang([left.x + 2.9, top + dz * 0.2, left.z + dz], [low[0] + reach * 0.4, low[1], left.z + dz * 1.4], -reach, paint, 0.15);
      }
      // the severed live ends glow where they touch the water, steady
      for (const [s, u, h] of [[4763, 18.7, 0.25], [4748, 21.4, 0.25]] as const) { const p = W(s, u, h); wreckLamps.boxAt(p[0], p[1], p[2], 0.34, 0.34, 0.34); }
    }
    // torn doors and roof panels afloat round it
    for (let i = 0; i < 14; i++) {
      const p = W(4748 + r() * 72, 16.8 + r() * 7, 0.05 + r() * 0.2);
      wd.box(i % 3 ? L.corrugated : L.carWindows, i % 3 === 0 ? 'silver' : i % 3 === 1 ? 'white' : 'teal', p[0], p[1], p[2], 1.1 + r() * 1.8, 0.14, 0.7 + r() * 1.1, r() * TAU, (r() - 0.5) * 0.3, (r() - 0.5) * 0.3);
    }
    // marker lamps the rescue crews have hung on it, steady
    for (const [s, u, h] of [[4750, 18.7, 7.2], [4809, 20, 5.8], [4772, 18.2, 2.5], [4786, 18, 1.7]] as const) {
      const p = W(s, u, h);
      wreckLamps.boxAt(p[0], p[1], p[2], 0.55, 0.55, 0.55);
    }
  }
  const wreck = wreckDraw.build('kowloon:monorail:wreck')!;
  const wreckLampGeo = wreckLamps.build(false);
  const wreckLight = new THREE.Mesh(wreckLampGeo, ctx.materials.emissive('#ffb23a', 2.6));
  wreckLight.name = 'kowloon:monorail:wrecklamps';
  for (const m of [wreck, wreckLight]) { m.matrixAutoUpdate = false; m.visible = false; group.add(m); }
  owned.push(wreck.geometry, wreckLampGeo);

  const bodies = [bodyA, bodyB, ...debris];
  const writeBodies = (): void => {
    car.matrix.copy(bodyA.m); carLight.matrix.copy(bodyA.m);
    car.matrixWorldNeedsUpdate = true; carLight.matrixWorldNeedsUpdate = true;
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
  // and the live rail still spitting where the wreck lies
  const wreckSeeds: SpriteSeed[] = [];
  const nWreck = Math.max(14, Math.round(36 * density));
  for (let i = 0; i < nWreck; i++) {
    const p = loc(i % 2 ? 4772.5 : 4750, i % 2 ? 18.6 : 18.9, i % 2 ? 2.3 : 6.4);
    const a = fxRnd() * TAU; const sp = 0.8 + fxRnd() * 3.2;
    wreckSeeds.push({ x: p.x, y: p.y, z: p.z, vx: Math.cos(a) * sp, vy: (fxRnd() - 0.2) * 2.8, vz: Math.sin(a) * sp, size: 0.13 + fxRnd() * 0.16, life: 0.9 + fxRnd() * 0.9, phase: fxRnd(), tint: fxRnd() * 0.5 });
  }
  const wreckGate = newUniform(0);
  const wreckSparks = fxMesh('kowloon:monorail:sparksWreck', buildSpriteGeometry(wreckSeeds), createSparkMaterial(clock, wreckGate, 0.15), 6);
  wreckSparks.visible = false;
  monorailReport.sparkSeeds = tellSeeds.length + burstSeeds.length;
  const tellSparks = fxMesh('kowloon:monorail:sparksTell', buildSpriteGeometry(tellSeeds), createSparkMaterial(clock, tellGate, 0.15), 6);
  const burstSparks = fxMesh('kowloon:monorail:sparksBurst', buildSpriteGeometry(burstSeeds), createSparkMaterial(clock, burstGate, 0.15), 6);
  const glowSeed = (x: number, y: number, z: number, size: number, gain: number): SpriteSeed => ({ x, y, z, vx: 0, vy: 0, vz: 0, size, life: gain, phase: 0, tint: 0 });
  const tellGlow = fxMesh('kowloon:monorail:glowTell', buildSpriteGeometry([glowSeed(arcPoint.x, arcPoint.y, arcPoint.z, 9.5, 2.4)]), createArcGlowMaterial(tellGlowGate, '#a9d8ff'), 7);
  const burstGlow = fxMesh('kowloon:monorail:glowBurst', buildSpriteGeometry([glowSeed(0, deckY, 0, 13, 3.0)]), createArcGlowMaterial(burstGlowGate, '#c8e4ff'), 7);
  burstSparks.visible = false; burstGlow.visible = false;

  // splash: foam column, foam ring, ballistic spray
  const detail = Math.max(0.6, ctx.q.detail);
  const column = fxMesh('kowloon:monorail:splashColumn', splashJets(Math.min(1, detail)), createSplashColumnMaterial(clock, splash), 8);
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
  const st = { tell: 1, burst: 0, wreck: 0 };
  {
    const p = loc(4778, 10.5, 6.5);
    ctx.lights.add({ x: wx(p.x, p.z), y: OY + p.y, z: wz(p.x, p.z), color: '#ffc98c', intensity: 300, distance: 30, pulse: () => st.wreck });
  }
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

      const whole = mode !== 2;
      if (car.visible !== whole) { car.visible = whole; carLight.visible = whole; }
      if (wreck.visible === whole) { wreck.visible = !whole; wreckLight.visible = !whole; }
      st.wreck = mode === 2 ? smooth01(tImp / 1.6) : 0;
      wreckGate.value = mode === 2 ? arcEnvelope(time, 0.7, 2.2) * smooth01(tImp / 2.5) : 0;
      wreckSparks.visible = wreckGate.value > 0.01;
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
