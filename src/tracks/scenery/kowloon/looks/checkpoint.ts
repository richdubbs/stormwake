/**
 * KOWLOON'S OWN CHECKPOINT GATES (opt-in from ../../dynamic/checkpoints.ts). The shared gate hangs a holographic sheet across the
 * channel and a solid lit bar over it; at night in the rain the sheet's rim read as a laser beam at boat height and the bar as a
 * slab across the sky. Here a gate is two lattice masts on pontoons, one on each bank, with short separate lamps up their faces;
 * a thin open truss lands on both masts, carries short lamp tubes with gaps between them and a framed lit banner. Nothing at all
 * stands over the water below 8.5 m. Where a water curtain has its own pipe bridge a few metres on, or the freighter leap
 * flies through the gate, the masts stand alone.
 *
 * Passing a gate swells its lamps to green-white and back once (the shared gate pulse): no flashing.
 */
import * as THREE from 'three/webgpu';
import { mix, uniform, vec3 } from 'three/tsl';
import type { BuildContext } from '../../kit/types';
import type { LocalFrame, HoloMaterial } from '../../dynamic/gateKit';
import { L, staticDraw, type Draw, type P3 } from '../city/draw';

export interface KowloonGateSite {
  ctx: BuildContext;
  lf: LocalFrame;
  /** Half span: the masts stand at local x = -P and +P. */
  P: number;
  /** Local y of the water at the left / right mast. */
  baseL: number;
  baseR: number;
  /** Distance of the checkpoint on the main loop and its place in the lap (chooses the banner's glyphs). */
  s: number;
  index: number;
  gate: { holo: HoloMaterial[]; lightMul: number };
  /** The shared module's owner of materials. */
  own(material: THREE.Material): void;
}

/** Lamp material of one gate: cyan, swelling to green-white with the gate's pulse. */
function gateLamp(): HoloMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  material.name = 'kowloon:gatelamp';
  const pulse = uniform(0);
  const c = new THREE.Color('#25dcff').multiplyScalar(2.1);
  const g = new THREE.Color('#b8ffd8').multiplyScalar(3.4);
  material.colorNode = mix(vec3(c.r, c.g, c.b), vec3(g.r, g.g, g.b), pulse);
  return { material, pulse };
}

export function kowloonCheckpointLook(site: KowloonGateSite): void {
  const { ctx, lf, P } = site;
  const draw: Draw = staticDraw(ctx);
  const H = Math.min(16, Math.max(13, P * 0.5));
  const lamp = gateLamp();
  site.own(lamp.material);
  site.gate.holo.push(lamp);
  const yaw = lf.yaw;
  const at = (x: number, y: number, z: number): P3 => { const v = lf.world(x, y, z, new THREE.Vector3()); return [v.x, v.y, v.z]; };
  const beam = (a: P3, b: P3, w: number, paint: 'steel' | 'black' | 'grey' | 'craneYellow' = 'steel'): void => draw.beam(L.plain, paint, a[0], a[1], a[2], b[0], b[1], b[2], w);
  const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, layer: (typeof L)[keyof typeof L] = L.plain, paint: 'steel' | 'black' | 'grey' | 'concrete' | 'craneYellow' = 'steel'): void => {
    const p = at(x, y, z); draw.box(layer, paint, p[0], p[1], p[2], sx, sy, sz, yaw);
  };
  const lit = (x: number, y: number, z: number, sx: number, sy: number, sz: number): void => {
    const p = at(x, y, z);
    ctx.kit.custom(lamp.material, lf.x, lf.z).boxAt(p[0], p[1], p[2], sx, sy, sz, yaw);
  };

  for (const side of [-1, 1] as const) {
    const base = side < 0 ? site.baseL : site.baseR;
    const x = side * P;
    // the pontoon: an eight-sided float with a hazard collar and fender tyres
    const f = at(x, base - 0.9, 0);
    draw.cyl(L.plain, 'black', f[0], f[1], f[2], 2.4, 2.5, 1.5, 8, 'top');
    draw.cyl(L.hazard, 'concrete', f[0], f[1] + 1.1, f[2], 2.58, 2.58, 0.34, 8, 'none');
    // the lattice mast
    const top = H + 1.6;
    for (const dx of [-0.7, 0.7]) for (const dz of [-0.7, 0.7]) beam(at(x + dx, base + 0.4, dz), at(x + dx * 0.7, top, dz * 0.7), 0.2, 'craneYellow');
    for (let y = base + 0.6, i = 0; y < top - 2.2; y += 2.4, i++) {
      const a = i % 2 ? -0.68 : 0.68;
      for (const dz of [-0.68, 0.68]) beam(at(x - a, y, dz), at(x + a, y + 2.4, dz), 0.1);
      for (const dx of [-0.68, 0.68]) beam(at(x + dx, y, -a), at(x + dx, y + 2.4, a), 0.1);
    }
    // four short lamps up the face that meets the boat, each in its own dark housing
    for (let i = 0; i < 4; i++) {
      const y = base + 1.9 + i * 1.75;
      box(x - side * 0.55, y, 0.82, 0.62, 1.34, 0.16, L.plain, 'black');
      lit(x - side * 0.55, y, 0.93, 0.3, 1.02, 0.1);
    }
    // head platform and the mast lamp: a banded lantern under a cap. A bare glowing ball here filled a patch of the screen as an
    // unexplained white disc when the camera flew past a mast head off the barge ramp.
    box(x, top + 0.1, 0, 2.0, 0.22, 2.0);
    box(x, top + 0.45, 0, 0.8, 0.5, 0.8, L.plain, 'black');
    lit(x, top + 1.0, 0, 0.34, 0.6, 0.34);
    box(x, top + 1.0, 0, 0.42, 0.09, 0.42, L.plain, 'black');
    box(x, top + 1.38, 0, 0.72, 0.16, 0.72, L.plain, 'black');
  }

  const bridged = ctx.layout.curtains.some((c) => c.branch === 0 && Math.abs(c.s - site.s) < 16);
  // A big barge jump carries boats through the height of the truss and banner: the gate under it is its masts alone.
  const leapt = ctx.layout.ramps.some((r) => r.branch === 0 && r.height >= 5 && site.s > r.s && site.s - r.s < 220);
  if (!bridged && !leapt) {
    // an open truss landing on both mast heads
    const n = Math.max(8, Math.round((P * 2) / 2.8));
    for (const z of [-0.5, 0.5]) {
      beam(at(-P, H, z), at(P, H, z), 0.2, 'grey');
      beam(at(-P, H + 1.25, z), at(P, H + 1.25, z), 0.2, 'grey');
      for (let i = 0; i < n; i++) {
        const a = -P + (2 * P * i) / n; const b = -P + (2 * P * (i + 1)) / n;
        beam(at(a, i % 2 ? H + 1.25 : H, z), at(b, i % 2 ? H : H + 1.25, z), 0.09);
      }
    }
    // short lamp tubes under the bottom chord, wide gaps between them
    const half = Math.min(7.6, P * 0.46);
    for (let x = -P + 3.2; x < P - 2.6; x += 4.6) {
      if (Math.abs(x) < half + 0.8) continue;
      box(x, H - 0.2, 0.55, 2.0, 0.18, 0.24, L.plain, 'black');
      lit(x, H - 0.34, 0.57, 1.7, 0.1, 0.12);
    }
    // the banner: a framed board hung from the truss, glyphs on both faces, a lamp hood over it
    const bh = 2.2; const by = H - 0.55 - bh;
    box(0, by + bh / 2, 0, half * 2 + 0.5, bh + 0.4, 0.26, L.plain, 'black');
    for (const y of [by - 0.24, by + bh + 0.24]) box(0, y, 0, half * 2 + 0.8, 0.14, 0.42, L.plain, 'grey');
    for (const x of [-half - 0.36, half + 0.36]) box(x, by + bh / 2, 0, 0.16, bh + 0.6, 0.42, L.plain, 'grey');
    for (const x of [-half * 0.7, half * 0.7]) beam(at(x, by + bh + 0.2, 0), at(x, H, 0), 0.14);
    const cells = Math.max(3, Math.floor((half * 2 - 0.4) / 1.9));
    const w = cells * 1.9;
    for (const dir of [1, -1] as const) {
      const p = at(0, by + 0.15, dir * 0.15);
      const nx = dir * Math.sin(yaw); const nz = dir * Math.cos(yaw);
      draw.panel(L.signs, dir > 0 ? 'neonCyan' : 'neonIce', p[0], p[1], p[2], nx, nz, w, 1.9, (site.index * 3 + (dir > 0 ? 0 : 2)) % 8, (site.index * 5 + 1) % 8, 1 / 1.9);
    }
    for (let i = 0; i < cells; i++) lit((i + 0.5) * 1.9 - w / 2, by - 0.42, 0.22, 0.9, 0.09, 0.1);
  }
  ctx.lights.add({
    x: lf.world(0, H * 0.7, 0).x, y: lf.world(0, H * 0.7, 0).y, z: lf.world(0, H * 0.7, 0).z,
    color: '#38e8ff', intensity: 90, distance: 26, pulse: (t) => site.gate.lightMul * (0.9 + 0.1 * Math.sin(t * 2.1)),
  });
}
