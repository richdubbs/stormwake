/**
 * CALDERA ABYSS checkpoint gates (the course's own look for layout.checkpoints with s > 0; the line itself is the harbour gate,
 * ../startBasin.ts): at both edges of the channel a tapering stack of basalt columns with an iron brazier, an iron trussed bow hung
 * with lamps between them high overhead, and a few low tongues of ember light on the water beside each post to mark the plane (the
 * course's own material: nothing spans the channel, and nothing of it is drawn near the camera). Passing it swells the braziers
 * for 0.8 s, smoothly, exactly as the shared gates do.
 */
import * as THREE from 'three/webgpu';
import { abs, cameraPosition, exp, float, length, mix, positionGeometry, positionWorld, sin, smoothstep, uniform, vec3 } from 'three/tsl';
import { createTrackSample } from '../../../../core/types';
import { xf } from '../../kit/GeoBuilder';
import type { BuildContext, DynamicPart, SceneryModule } from '../../kit/types';
import { cluster, pipe, talus } from '../art/geo';
import { rock } from '../art/materials';
import { blocksRoute } from '../clear';
import { PAL } from '../common';
import { calderaFx, type CalderaFx } from '../fxKit';

const FLASH_SECONDS = 0.8;
const PILLAR_H = 13;
/** The strips' strength (the shared gates draw their veils at 1.3 to 1.8). */
export const VEIL_GAIN = 0.34;
/** How far in from each edge of the channel the strips reach, and how high they stand (m): the middle stays clear water. */
export const VEIL_REACH_M = 4.2;
export const VEIL_TOP_M = 0.95;
/** The strips are gone closer to the camera than this and full beyond VEIL_FAR_M: a mark seen from afar, never a thing driven into. */
export const VEIL_NEAR_M = 40;
export const VEIL_FAR_M = 64;
/** A hidden route within this of a strip, heading toward it, would meet it face on: that strip is not built. */
const ROUTE_SIGHT_M = 80;

interface Veil { material: THREE.MeshBasicNodeMaterial; pulse: { value: number } }

/** The plane of a checkpoint on the water: a few low shafts of ember light beside each post, fading out toward the middle. */
function veilMaterial(fx: CalderaFx, halfWidth: number): Veil {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'gate:holo:veil';
  m.transparent = true;
  m.depthWrite = false;
  m.side = THREE.DoubleSide;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  const pulse = uniform(0);
  const t = fx.time as unknown as THREE.Node<'float'>;
  const x = positionGeometry.x;
  const y = positionGeometry.y;
  // 0 at the strip's inner end, 1 at the channel's edge
  const out = smoothstep(halfWidth - VEIL_REACH_M, halfWidth - 0.6, abs(x));
  // tongues of unlike widths and heights that drift along the line, never a ruled edge
  const wx = x.add(sin(x.mul(1.37).add(t.mul(0.21))).mul(0.5)).add(sin(x.mul(0.613).sub(1.3)).mul(0.8));
  const shafts = sin(wx.mul(4.3).add(t.mul(0.7))).mul(0.5).add(0.5).mul(sin(wx.mul(1.81).sub(t.mul(0.43)).add(1.9)).mul(0.5).add(0.5));
  const height = shafts.mul(0.62).add(0.16).mul(out.mul(0.6).add(0.4));
  const body = exp(y.div(height).negate().mul(1.6)).mul(float(1).sub(smoothstep(VEIL_TOP_M * 0.6, VEIL_TOP_M, y)));
  // each tongue lifts out of the water over its own height: no ruled line at the foot
  const base = smoothstep(0.0, shafts.mul(0.12).add(0.06), y);
  m.colorNode = mix(vec3(1.0, 0.25, 0.02), vec3(1.0, 0.62, 0.24), body).mul(float(2.1).add(pulse.mul(1.2)));
  const far = smoothstep(VEIL_NEAR_M, VEIL_FAR_M, length(positionWorld.sub(cameraPosition)));
  m.opacityNode = out.mul(body).mul(base).mul(shafts.mul(0.8).add(0.35)).mul(far).mul(VEIL_GAIN * 2).mul(pulse.mul(0.5).add(1));
  return { material: m, pulse };
}

/** One upright quad per side given, from the channel's edge VEIL_REACH_M inward (local x across, y up). */
function veilGeometry(halfWidth: number, sides: ReadonlyArray<-1 | 1>): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  sides.forEach((side, i) => {
    const a = side * (halfWidth - VEIL_REACH_M);
    const b = side * (halfWidth + 0.3);
    pos.push(a, 0, 0, b, 0, 0, b, VEIL_TOP_M, 0, a, VEIL_TOP_M, 0);
    const o = i * 4;
    index.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** True where a hidden route heads toward the point from near by: from its water the strip would be seen face on. */
export function metByRoute(ctx: Pick<BuildContext, 'spline' | 'layout'>, x: number, z: number): boolean {
  const q = createTrackSample();
  for (let b = 1; b < ctx.layout.branches.length; b++) {
    for (let s = 0; s <= ctx.spline.length(b); s += 5) {
      ctx.spline.sampleAt(b, s, 0, q);
      const dx = x - q.cx;
      const dz = z - q.cz;
      if (dx * dx + dz * dz < ROUTE_SIGHT_M * ROUTE_SIGHT_M && dx * q.tx + dz * q.tz > 0) return true;
    }
  }
  return false;
}

interface Gate { x: number; z: number; flash: number; holo: Veil | null; mul: number }

export const buildCalderaCheckpoints: SceneryModule = (ctx) => {
  const cps = ctx.layout.checkpoints.filter((c) => c.s > 0);
  if (cps.length === 0) return;
  const fx = calderaFx(ctx);
  const gates: Gate[] = [];
  const meshes: THREE.Mesh[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  cps.forEach((cp, i) => {
    const f = { ...ctx.frame(0, cp.s, 0, 0) };
    const rnd = ctx.rng(`caldera:checkpoint:${i}`);
    const P = f.halfWidth + 1.9;
    const gate: Gate = { x: f.x, z: f.z, flash: 0, holo: null, mul: 1 };
    const tops: Array<[number, number, number]> = [];
    for (const side of [-1, 1] as const) {
      const e = { ...ctx.frame(0, cp.s, side * f.halfWidth, 0) };
      // where a hidden route runs hard by the edge the post stands out beyond it, and the bow spans both waters: never a post's head
      // left hanging with no post under it
      let out = 0;
      while (out < 34 && blocksRoute(ctx, ctx.frame(0, cp.s, side * (P + out), 0).x, e.y, ctx.frame(0, cp.s, side * (P + out), 0).z, 2)) out += 1;
      const p = { ...ctx.frame(0, cp.s, side * (P + out), 0) };
      const shelf = out > 0 ? ctx.ground.heightAt(p.x, p.z) : -1000;
      const top = Math.max(e.y + PILLAR_H, shelf > -999 ? Math.min(shelf + 4.5, e.y + PILLAR_H + 9) : -1000);
      const g = rock(ctx, 'basalt', p.x, p.z, e.y, ctx.q.castShadow);
      cluster(g, p.x, e.y - 7, p.z, 1.75, top - e.y + 7, rnd, { col: 0.62, taper: 0.62, jitter: 0.16, crown: 0.1 });
      if (out === 0) talus(g, p.x, e.y - 0.4, p.z, 2, 3, 0.72, rnd);
      const iron = ctx.kit.surface('rustSteel', p.x, p.z, false);
      iron.cylAt(p.x, top - 0.2, p.z, 0.5, 1.35, 1.05, 9, 'bottom');
      iron.cylAt(p.x, top + 0.85, p.z, 1.42, 1.5, 0.22, 9, 'none');
      ctx.kit.emissive(PAL.magmaHot, 3.3, p.x, p.z).sphere(xf(p.x, top + 0.9, p.z, 0.85, 0.72, 0.85), 7, 4);
      iron.cylAt(p.x, top - (PILLAR_H - 5.4), p.z, 1.5, 1.5, 0.4, 10, 'none');
      // three ember studs on the collar, toward the boat coming and toward the water: a lit band read as a loose bar where rock hid the post
      for (const a of [-0.75, 0, 0.75]) {
        const nx = -f.tx * Math.cos(a) - f.rx * side * Math.sin(a);
        const nz = -f.tz * Math.cos(a) - f.rz * side * Math.sin(a);
        ctx.kit.emissive(PAL.arrow, 2.8, p.x, p.z).sphereAt(p.x + nx * 1.54, top - (PILLAR_H - 5.62), p.z + nz * 1.54, 0.19, 0.23, 0.19, 6, 4);
      }
      tops.push([p.x, top + 0.6, p.z]);
      ctx.lights.add({ x: p.x - f.rx * side * 3, y: top + 1, z: p.z - f.rz * side * 3, color: PAL.magmaHot, intensity: 260, distance: 34, pulse: () => gate.mul });
    }
    // the trussed bow overhead: two chords with posts and braces between them, lamps hung under it
    const [a, b] = [tops[0]!, tops[1]!];
    const segs = 12;
    const iron = ctx.kit.surface('rustSteel', f.x, f.z, false);
    const bow = (t: number, up: number): [number, number, number] => [
      a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + Math.sin(Math.PI * t) * 4.4 + up, a[2] + (b[2] - a[2]) * t,
    ];
    let low = bow(0, -0.2);
    let high = bow(0, 0.5);
    for (let k = 1; k <= segs; k++) {
      const t = k / segs;
      const l = bow(t, -0.2);
      // the truss is deepest in the middle of the span
      const h = bow(t, 0.5 + Math.sin(Math.PI * t) * 1.5);
      pipe(iron, ...low, ...l, 0.3, 4);
      pipe(iron, ...high, ...h, 0.34, 4);
      if (k < segs) pipe(iron, ...l, ...h, 0.16, 4);
      pipe(iron, ...(k % 2 === 1 ? low : high), ...(k % 2 === 1 ? h : l), 0.14, 4);
      if (k < segs && k % 2 === 0) ctx.kit.emissive(PAL.arrow, 3.0, l[0], l[2]).sphereAt(l[0], l[1] - 0.62, l[2], 0.34, 0.42, 0.34, 6, 4);
      low = l;
      high = h;
    }
    const sides = ([-1, 1] as const).filter((side) => {
      const p = ctx.frame(0, cp.s, side * (f.halfWidth - VEIL_REACH_M / 2), 0);
      return !metByRoute(ctx, p.x, p.z);
    });
    if (sides.length > 0) {
      const holo = veilMaterial(fx, f.halfWidth);
      const geo = veilGeometry(f.halfWidth, sides);
      const mesh = new THREE.Mesh(geo, holo.material);
      mesh.name = 'checkpoint:holo:veil';
      mesh.userData.pulse = holo.pulse;
      mesh.renderOrder = 7;
      mesh.position.set(f.x, f.y, f.z);
      mesh.rotation.y = f.yaw;
      ctx.root.add(mesh);
      meshes.push(mesh);
      disposables.push(geo, holo.material);
      gate.holo = holo;
    }
    gates.push(gate);
  });
  const off = ctx.bus.on('checkpoint', (e) => {
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i]!;
      const d = (g.x - e.x) ** 2 + (g.z - e.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) gates[best]!.flash = 1;
  });
  const part: DynamicPart = {
    update(dt) {
      for (let i = 0; i < gates.length; i++) {
        const g = gates[i]!;
        if (g.flash > 0) g.flash = Math.max(0, g.flash - dt / FLASH_SECONDS);
        const p = g.flash * g.flash * (3 - 2 * g.flash);
        if (g.holo) g.holo.pulse.value = p * 0.55;
        g.mul = 1 + 1.6 * p;
      }
    },
    dispose() {
      off();
      for (const m of meshes) m.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
  ctx.addDynamic(part);
};
