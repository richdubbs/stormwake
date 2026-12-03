/**
 * Checkpoint gates: one per layout.checkpoints entry with s > 0 on the main branch (the s = 0 entry is the
 * finish, built by startGantry.ts). The style comes from the track id and the checkpoint name:
 *
 *   Solaris  'Solar Arch'      floating gold/white solar arch on pontoon piers, sunburst ring + hologram veil
 *            'Aqueduct Gate'   elevated carved-stone aqueduct gate with a glowing turquoise aperture
 *            (others)          generic hologram arch: cyan rounded ring between two corner pylons
 *   Ironvale 'Spillway Lip Gantry'  red-and-amber floodlit gantry (floodlights, beams, rotating beacons)
 *            'Canyon Steel Arch'    rusty lattice steel arch with amber chase strips
 *            (others)          generic hologram arch
 *
 * Static architecture is merged into the SceneKit; the holographic quads are small shader meshes. On bus
 * 'checkpoint' (pos x,y,z) the NEAREST gate pulses green-white for 0.8 s (hologram + its lights).
 */
import * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../../core/contracts';
import type { GeoBuilder } from '../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import { kowloonCheckpointLook } from '../kowloon/looks/checkpoint';
import { Owner } from './gameplayKit';
import {
  LocalFrame, createHoloMaterial, holoQuad, latticeArch, solidArch, trussGirder, type HoloKind, type HoloMaterial,
} from './gateKit';

type Style = 'solar' | 'aqueduct' | 'generic' | 'lip' | 'steel';

const MAX_SPAN = 30;
const FLASH_SECONDS = 0.8;

interface Gate {
  x: number; y: number; z: number;
  flash: number;
  holo: HoloMaterial[];
  lightMul: number;
}

export function checkpointStyle(trackId: string, name: string): Style {
  const n = name.toLowerCase();
  if (trackId === 'solaris') {
    if (n.includes('aqueduct')) return 'aqueduct';
    if (n.includes('solar')) return 'solar';
    return 'generic';
  }
  if (n.includes('lip') || n.includes('spillway')) return 'lip';
  if (n.includes('canyon') || n.includes('steel')) return 'steel';
  return 'generic';
}

interface Site {
  ctx: BuildContext;
  owner: Owner;
  lf: LocalFrame;
  gate: Gate;
  P: number;
  baseL: number; // local y of the water at the left / right pylon (relative to the gate origin)
  baseR: number;
  g(kind: MaterialKind): GeoBuilder;
  emi(color: string, intensity: number): GeoBuilder;
  custom(mat: THREE.Material): GeoBuilder;
}

function placeHolo(
  s: Site, kind: HoloKind, rx: number, ry: number, color: string,
  extra: { exponent?: number; rays?: boolean; color2?: string; gain?: number }, localY: number,
): void {
  const hm = createHoloMaterial(s.ctx.fx.time, { kind, rx, ry, color, ...extra });
  s.owner.mat(hm.material);
  const geo = s.owner.geo(holoQuad(kind, rx, ry));
  const mesh = new THREE.Mesh(geo, hm.material);
  mesh.name = `checkpoint:holo:${kind}`;
  mesh.userData.pulse = hm.pulse;
  mesh.renderOrder = 7;
  mesh.castShadow = false;
  s.lf.world(0, localY, 0, mesh.position);
  mesh.rotation.y = s.lf.yaw;
  s.owner.obj(mesh, s.ctx.root);
  s.gate.holo.push(hm);
}

// ───────────────────────────── styles ─────────────────────────────

function buildSolar(s: Site): void {
  const { P, lf } = s;
  const H = Math.min(22, Math.max(14, P * 0.5));
  const ry = H - 1.2;
  // pontoon piers with gold collars
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? s.baseL : s.baseR;
    s.g('yachtWhite').box(lf.xf(sign * P, base - 0.1, 0, 9.5, 1.4, 11));
    s.g('carbon').box(lf.xf(sign * P, base - 0.78, 0, 8.6, 0.25, 10.1));
    s.g('marble').box(lf.xf(sign * P, base + 3.2, 0, 3.8, 6.4, 4.2));
    s.g('brass').box(lf.xf(sign * P, base + 6.5, 0, 4.4, 0.5, 4.8));
    s.emi('#ffd35a', 2.2).box(lf.xf(sign * P, base + 0.7, 5.62, 8.2, 0.18, 0.12));
  }
  solidArch(s.g('yachtWhite'), lf, P, ry, 0, 1.7, 2.6, 40);
  solidArch(s.g('brass'), lf, P - 1.05, ry - 1.05, 0, 0.32, 2.9, 40);
  solidArch(s.emi('#ffd35a', 2.6), lf, P - 1.3, ry - 1.3, 0, 0.14, 3.05, 40);
  solidArch(s.g('brass'), lf, P + 1.05, ry + 1.05, 0, 0.32, 2.9, 40);
  // radial solar fins on the outside of the upper arch
  for (let i = 2; i < 38; i += 2) {
    const th = (i / 40) * Math.PI;
    const px = Math.cos(th) * (P + 2.3);
    const py = Math.sin(th) * (ry + 2.3);
    const tang = Math.atan2(ry * Math.cos(th), -P * Math.sin(th));
    s.g('glass').box(lf.xf(px, py, 0, 3.3, 0.14, 2.2, 0, 0, tang));
    s.g('titanium').box(lf.xf(px, py, 0, 0.2, 0.2, 2.4, 0, 0, tang));
  }
  const R = Math.min(7.5, ry * 0.4);
  const yS = H - R - 1.4;
  placeHolo(s, 'sunburst', R * 1.35, R * 1.35, '#ffcf3a', { gain: 1.8 }, yS);
  placeHolo(s, 'veil', P - 1.4, ry - 0.9, '#ffe9a8', { exponent: 2, color2: '#ffffff', gain: 1.3 }, 0);
  s.ctx.lights.add({
    x: lf.world(0, yS, 0).x, y: lf.world(0, yS, 0).y, z: lf.world(0, yS, 0).z, color: '#ffd24a',
    intensity: 160, distance: 34, pulse: (t) => s.gate.lightMul * (0.9 + 0.1 * Math.sin(t * 2.3)),
  });
}

function buildAqueduct(s: Site): void {
  const { P, lf } = s;
  const spring = 4.6;
  const ry = Math.min(P * 0.9, 12);
  const top = spring + ry;
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? s.baseL : s.baseR;
    const x = sign * (P + 1.6);
    s.g('limestone').box(lf.xf(x, base + spring / 2 - 0.5, 0, 5.2, spring + 1.0 + 3, 5.4));
    // fluted columns on the inner face of each pier
    for (const dz of [-1.7, 1.7]) {
      s.g('marble').cyl(lf.xf(sign * (P - 0.9), base - 0.4, dz), 0.55, 0.45, spring + 0.8, 10, 'both');
      s.g('brass').cyl(lf.xf(sign * (P - 0.9), base + spring + 0.35, dz), 0.7, 0.7, 0.3, 10, 'both');
    }
  }
  solidArch(s.g('limestone'), lf, P, ry, spring, 1.9, 3.2, 36);
  solidArch(s.g('marble'), lf, P - 1.2, ry - 1.2, spring, 0.4, 3.45, 36);
  solidArch(s.emi('#7ff5e6', 2.2), lf, P - 1.5, ry - 1.5, spring, 0.14, 3.55, 36);
  s.g('limestone').box(lf.xf(0, top + 1.2, 0, 3.0, 2.6, 3.6)); // keystone
  s.g('brass').box(lf.xf(0, top + 1.2, 1.85, 1.4, 1.4, 0.12));
  s.g('limestone').box(lf.xf(0, top + 3.1, 0, P * 2 + 10, 1.8, 3.6)); // entablature
  s.g('brass').box(lf.xf(0, top + 4.1, 0, P * 2 + 10.4, 0.3, 3.8));
  for (let i = 0; i < 9; i++) {
    const x = -P - 3.5 + (i / 8) * (P * 2 + 7);
    s.g('marble').box(lf.xf(x, top + 3.1, 1.85, 0.5, 1.3, 0.3));
  }
  placeHolo(s, 'veil', P - 1.0, top + ry * 0.0 - 0.2, '#76f2e0', { exponent: 2.8, rays: true, color2: '#fff4c8', gain: 1.3 }, 0);
  s.ctx.lights.add({
    x: lf.world(0, spring + 2, 0).x, y: lf.world(0, spring + 2, 0).y, z: lf.world(0, spring + 2, 0).z,
    color: '#5ff0dc', intensity: 120, distance: 30, pulse: (t) => s.gate.lightMul * (0.85 + 0.15 * Math.sin(t * 1.7)),
  });
}

function buildGeneric(s: Site): void {
  const { P, lf } = s;
  const H = Math.min(16, Math.max(11, P * 0.45));
  const strip = s.ctx.fx.pulseStrip('#00e5ff', 0.45, 3.2);
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? s.baseL : s.baseR;
    s.g('darkConcrete').box(lf.xf(sign * P, base - 0.4, 0, 6.4, 1.6, 6.4));
    s.g('carbon').box(lf.xf(sign * P, base + H / 2, 0, 2.2, H + 1.2, 2.2));
    s.g('titanium').box(lf.xf(sign * P, base + 1.4, 0, 2.7, 0.5, 2.7));
    s.g('titanium').box(lf.xf(sign * P, base + H + 0.3, 0, 2.8, 0.5, 2.8));
    s.custom(strip).box(lf.xf(sign * P, base + H / 2, 1.14, 0.3, H, 0.1));
    s.custom(strip).box(lf.xf(sign * P, base + H / 2, -1.14, 0.3, H, 0.1));
    s.emi('#00e5ff', 3).sphereAt(...lf.world(sign * P, base + H + 1.1, 0).toArray() as [number, number, number], 0.55);
  }
  s.g('carbon').box(lf.xf(0, H + 0.7, 0, P * 2 + 2.4, 1.2, 2.2));
  s.custom(strip).box(lf.xf(0, H + 0.7, 1.14, P * 2, 0.28, 0.1));
  placeHolo(s, 'veil', P - 1.5, H - 0.4, '#00e5ff', { exponent: 4, color2: '#9ff6ff', gain: 1.5 }, 0);
  s.ctx.lights.add({
    x: lf.world(0, H * 0.6, 0).x, y: lf.world(0, H * 0.6, 0).y, z: lf.world(0, H * 0.6, 0).z,
    color: '#38e8ff', intensity: 90, distance: 26, pulse: (t) => s.gate.lightMul * (0.9 + 0.1 * Math.sin(t * 2.1)),
  });
}

function buildLip(s: Site): void {
  const { P, lf, ctx } = s;
  const H = 15;
  const amberStrip = ctx.fx.pulseStrip('#ff9b26', 0.55, 3.6);
  const redStrip = ctx.fx.pulseStrip('#ff1a2b', 0.9, 3.0);
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? s.baseL : s.baseR;
    s.g('darkConcrete').box(lf.xf(sign * P, base + 0.6, 0, 8, 3.4, 8));
    s.g('paintedSteel').box(lf.xf(sign * P, base + H / 2 + 1.7, 0, 3.4, H + 3.4, 3.4));
    s.g('hazard').box(lf.xf(sign * P, base + 4.1, 0, 3.7, 1.2, 3.7));
    s.custom(redStrip).box(lf.xf(sign * P, base + H / 2 + 2, 1.74, 0.3, H, 0.1));
    s.custom(amberStrip).box(lf.xf(sign * P - sign * 1.0, base + H / 2 + 2, 1.74, 0.3, H, 0.1));
    // beacon housing + red lamp
    s.g('carbon').cyl(lf.xf(sign * P, base + H + 3.4, 0), 0.9, 0.9, 0.7, 10, 'both');
    s.emi('#ff1a2b', 4.2).sphereAt(...lf.world(sign * P, base + H + 4.4, 0).toArray() as [number, number, number], 0.65);
  }
  trussGirder(s.g('paintedSteel'), lf, P + 1.5, H, 2.6, 3.4, 0.34);
  s.g('darkConcrete').box(lf.xf(0, H - 0.25, 0, P * 2 + 2, 0.4, 3.4));
  s.custom(amberStrip).box(lf.xf(0, H + 0.1, 1.8, P * 2, 0.3, 0.1));
  s.g('hazard').box(lf.xf(0, H - 0.7, 1.75, P * 2 - 4, 0.8, 0.12));
  // floodlight heads along the girder
  const heads = Math.max(5, Math.round(P / 4));
  for (let i = 0; i < heads; i++) {
    const x = -P + 3.5 + (i / (heads - 1)) * (P * 2 - 7);
    s.g('carbon').box(lf.xf(x, H + 3.2, -0.2, 1.5, 0.9, 1.1, 0, -0.45, 0));
    s.emi('#ffb040', 7).box(lf.xf(x, H + 3.05, 0.45, 1.25, 0.65, 0.1, 0, -0.45, 0));
    s.g('paintedSteel').box(lf.xf(x, H + 2.0, -0.2, 0.2, 2.0, 0.2));
  }
  // two real floodlights + volumetric cones + rotating red beacon lights
  for (const sign of [-1, 1] as const) {
    const wp = lf.world(sign * P * 0.45, H + 3.0, 1.0);
    ctx.lights.add({
      x: wp.x, y: wp.y, z: wp.z, color: '#ffa030', intensity: 2400, distance: 110,
      // sector:lights: a SpotLight straight down the same cone as the fx.beam below (half angle ~ atan(7.7 / (H + 3)))
      spot: { dx: 0, dy: -1, dz: 0, angle: 0.4, penumbra: 0.45 }, volumetric: 1,
      pulse: (t) => s.gate.lightMul * (0.96 + 0.04 * Math.sin(t * 13 + sign)),
    });
    const beam = ctx.fx.beam({ radiusBottom: 0.8, radiusTop: 8.5, height: H + 3, color: '#ff9b26', intensity: 1.25, flicker: 0.06 });
    beam.position.copy(wp);
    beam.rotation.x = Math.PI; // narrow end at the lamp, widening toward the water
    s.owner.obj(beam, ctx.root);
    const bp = lf.world(sign * P, H + 4.6, 0);
    const ph = sign > 0 ? 0 : Math.PI;
    ctx.lights.add({
      x: bp.x, y: bp.y, z: bp.z, color: '#ff1a2b', intensity: 900, distance: 60, volumetric: 0.6, // sector:lights
      pulse: (t) => s.gate.lightMul * Math.max(0.05, 0.5 + 0.5 * Math.sin(t * 5.5 + ph)),
    });
  }
  placeHolo(s, 'frame', P - 3.0, 9.4, '#ff9b26', { color2: '#ff2a1a', gain: 1.6 }, H - 5.3);
}

function buildSteel(s: Site): void {
  const { P, lf, ctx } = s;
  const spring = 3.0;
  const H = Math.min(24, Math.max(15, P * 0.62));
  const ry = H - spring;
  const strip = ctx.fx.pulseStrip('#ff9b26', 0.7, 3.4);
  for (const sign of [-1, 1] as const) {
    const base = sign < 0 ? s.baseL : s.baseR;
    s.g('darkConcrete').box(lf.xf(sign * (P + 1.5), base + 2.0, 0, 6.6, 7.2, 8));
    s.g('rustSteel').box(lf.xf(sign * (P + 0.1), base + spring - 0.3, 0, 3.4, 1.4, 6.6));
  }
  latticeArch(s.g('rustSteel'), lf, P, ry, spring, 2.3, 28, 0.32, -1.7);
  latticeArch(s.g('rustSteel'), lf, P, ry, spring, 2.3, 28, 0.32, 1.7);
  const a: [number, number] = [0, 0];
  for (let i = 0; i <= 28; i += 2) {
    const th = (i / 28) * Math.PI;
    a[0] = Math.cos(th) * (P + 1.1); a[1] = spring + Math.sin(th) * (ry + 1.1);
    lf.strut(s.g('rustSteel'), [a[0], a[1], -1.7], [a[0], a[1], 1.7], 0.26);
  }
  solidArch(s.custom(strip), lf, P - 1.25, ry - 1.25, spring, 0.2, 0.2, 28);
  // amber warning lamps on the arch
  for (let i = 4; i <= 24; i += 5) {
    const th = (i / 28) * Math.PI;
    s.emi('#ff9b26', 6).box(lf.xf(Math.cos(th) * (P - 1.9), spring + Math.sin(th) * (ry - 1.9), 0, 0.6, 0.6, 0.6));
  }
  placeHolo(s, 'veil', P - 1.4, ry + spring - 1.6, '#ff9b26', { exponent: 2.4, color2: '#ffd9a0', gain: 1.4 }, 0);
  for (const sign of [-1, 1] as const) {
    const wp = lf.world(sign * P * 0.5, spring + ry * 0.8, 0);
    ctx.lights.add({
      x: wp.x, y: wp.y, z: wp.z, color: '#ffa030', intensity: 420, distance: 46,
      pulse: (t) => s.gate.lightMul * (0.92 + 0.08 * Math.sin(t * 4.1 + sign)),
    });
  }
}

const BUILDERS: Record<Style, (s: Site) => void> = {
  solar: buildSolar, aqueduct: buildAqueduct, generic: buildGeneric, lip: buildLip, steel: buildSteel,
};

// ───────────────────────────── module ─────────────────────────────

export const buildCheckpoints: SceneryModule = (ctx: BuildContext) => {
  const cps = ctx.layout.checkpoints.filter((c) => c.s > 0);
  if (cps.length === 0) return;
  const owner = new Owner();
  const gates: Gate[] = [];
  const fC: TrackFrame = ctx.frame(0, 0, 0, 0);
  const fL: TrackFrame = ctx.frame(0, 0, 0, 0);
  const fR: TrackFrame = ctx.frame(0, 0, 0, 0);

  for (const cp of cps) {
    ctx.frame(0, cp.s, 0, 0, fC);
    const style = checkpointStyle(ctx.id, cp.name);
    const span = Math.min(fC.halfWidth, MAX_SPAN);
    const P = span + 2.2;
    ctx.frame(0, cp.s, -P, 0, fL);
    ctx.frame(0, cp.s, P, 0, fR);
    const lf = new LocalFrame(fC.x, fC.y, fC.z, fC.yaw);
    const gate: Gate = { x: fC.x, y: fC.y, z: fC.z, flash: 0, holo: [], lightMul: 1 };
    const site: Site = {
      ctx, owner, lf, gate, P, baseL: fL.y - fC.y, baseR: fR.y - fC.y,
      g: (kind) => ctx.kit.surface(kind, fC.x, fC.z),
      emi: (color, intensity) => ctx.kit.emissive(color, intensity, fC.x, fC.z),
      custom: (mat) => ctx.kit.custom(mat, fC.x, fC.z),
    };
    // a course may bring its own gate: Kowloon's are masts and an open truss, with no sheet or bar across the view
    if (ctx.id === 'kowloon') kowloonCheckpointLook({ ctx, lf, P, baseL: site.baseL, baseR: site.baseR, s: cp.s, index: gates.length, gate, own: (m) => { owner.mat(m); } });
    else BUILDERS[style](site);
    gates.push(gate);
  }

  owner.on(ctx.bus.on('checkpoint', (e) => {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i]!;
      const dx = g.x - e.x;
      const dz = g.z - e.z;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) gates[best]!.flash = 1;
  }));

  const part: DynamicPart = {
    update(dt) {
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i]!;
        if (g.flash > 0) g.flash = Math.max(0, g.flash - dt / FLASH_SECONDS);
        // smooth hump: quick rise to green-white, long ease back
        const p = g.flash * g.flash * (3 - 2 * g.flash);
        for (let k = 0; k < g.holo.length; k++) g.holo[k]!.pulse.value = p;
        g.lightMul = 1 + 2.5 * p;
      }
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
