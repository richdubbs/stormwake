/**
 * CALDERA ABYSS timed gates (the course's own look for layout.gates; the same opening, height and timing as the physics): a throat of
 * basalt in the rock, columns bundled either side and fanned over the lintel, and a portcullis of obsidian teeth on iron bars that
 * lifts into the lintel with `world.gateOpen` (on the menu backdrop it runs its own cycle). Red lamps while it is shut, amber while
 * it is open, each fading smoothly into the other; steam hisses from the throat while it is shut. Nothing flashes.
 *
 * Local frame: origin on the water at the gate's centre, local -Z = direction of travel (boats arrive from +Z), +X = right.
 */
import * as THREE from 'three/webgpu';
import type { WorldState } from '../../../../core/contracts';
import type { GateDef } from '../../../../core/types';
import { xf } from '../../kit/GeoBuilder';
import type { DynamicPart, SceneryModule } from '../../kit/types';
import { cluster, columnBetween, MatBatch, pipe, spike } from '../art/geo';
import { rock, rockMaterial, objectShadows } from '../art/materials';
import { blocksRoute } from '../clear';
import { PAL } from '../common';
import { buildSprites, calderaFx, createSteamMaterial, shared, spriteMesh, type SpriteSeed } from '../fxKit';

interface Rig {
  def: GateDef;
  door: THREE.Group;
  y0: number;
  travel: number;
  open: number;
  phase: number;
  red: THREE.MeshBasicNodeMaterial;
  amber: THREE.MeshBasicNodeMaterial;
  level: { red: number; amber: number };
  steam: THREE.Mesh;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const buildCalderaGates: SceneryModule = (ctx) => {
  const defs = ctx.layout.gates;
  if (defs.length === 0) return;
  const fx = calderaFx(ctx);
  const rigs: Rig[] = [];
  const batches: MatBatch[] = [];
  const disposables: Array<{ dispose(): void }> = [];
  defs.forEach((def, gi) => {
    const f = { ...ctx.frame(def.branch, def.s, def.u, def.h ?? 0) };
    const rnd = ctx.rng(`caldera:gate:${gi}`);
    const base = new THREE.Matrix4().makeRotationY(f.yaw).setPosition(f.x, f.y, f.z);
    const v = new THREE.Vector3();
    const world = (x: number, y: number, z = 0): [number, number, number] => { v.set(x, y, z).applyMatrix4(base); return [v.x, v.y, v.z]; };
    const W = def.width;
    const H = def.height;
    // ── the throat ──
    for (const side of [-1, 1] as const) {
      const p = world(side * (W / 2 + 2.9), 0, 0);
      const keep = (x: number, z: number): boolean => {
        const dx = x - f.x;
        const dz = z - f.z;
        return Math.abs(dx * Math.cos(f.yaw) - dz * Math.sin(f.yaw)) < W / 2 + 0.5;
      };
      cluster(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], f.y - 6, p[2], 3.4, H * 2 + 8, rnd, { col: 1.05, taper: 0.72, jitter: 0.12, skip: keep });
      const q = world(side * (W / 2 + 1.7), 0, 3.2);
      if (!blocksRoute(ctx, q[0], null, q[2], -3)) cluster(rock(ctx, 'basalt', q[0], q[2], f.y), q[0], f.y - 6, q[2], 1.5, 8.6, rnd, { col: 0.8, taper: 0.6 });
      else cluster(rock(ctx, 'basalt', q[0], q[2], f.y), q[0], f.y - 6, q[2], 1.2, 7.6, rnd, { col: 0.75, taper: 0.55, skip: keep });
    }
    // the lintel: columns laid across, fanned, with teeth under it
    for (let k = 0; k < 16; k++) {
      const x0 = -W / 2 - 3 + (k / 16) * (W + 6);
      for (const z of [-1, 1.1]) {
        const a = world(x0, H + 2.2 + rnd() * 0.8 + Math.sin((k / 16) * Math.PI) * 1.6, z + (rnd() - 0.5) * 0.5);
        const b = world(x0 + (W + 6) / 13, H + 2.2 + rnd() * 0.8 + Math.sin(((k + 1) / 16) * Math.PI) * 1.6, z + (rnd() - 0.5) * 0.5);
        columnBetween(rock(ctx, 'basalt', a[0], a[2], f.y), a[0], a[1], a[2], b[0], b[1], b[2], 1.15 + rnd() * 0.5, k, rnd() * 2);
      }
      if (k % 2 === 0) {
        const c = world(x0 + 1, H + 3.6, (rnd() - 0.5) * 2);
        columnBetween(rock(ctx, 'basalt', c[0], c[2], f.y), c[0], c[1], c[2], c[0] + (rnd() - 0.5) * 2, c[1] + 3 + rnd() * 5, c[2] + (rnd() - 0.5) * 2, 0.8 + rnd() * 0.5, k + 1);
      }
    }
    for (let x = -W / 2 + 1; x < W / 2; x += 2.1) {
      const p = world(x, H + 1.5, 1.4);
      spike(rock(ctx, 'basalt', p[0], p[2], f.y), p[0], p[1], p[2], 0.42, 0.6 + rnd() * 0.5, Math.floor(x + 20), rnd() * 6);
    }
    const iron = ctx.kit.surface('rustSteel', f.x, f.z);
    for (const side of [-1, 1] as const) {
      const a = world(side * (W / 2 + 0.16), -1, 0);
      const b = world(side * (W / 2 + 0.16), H + 2, 0);
      pipe(iron, a[0], a[1], a[2], b[0], b[1], b[2], 0.3, 7);
    }

    // ── the portcullis ──
    const batch = new MatBatch();
    batches.push(batch);
    const bars = batch.of(ctx.materials.surface('rustSteel'));
    const glass = batch.of(rockMaterial(ctx, 'obsidian'), -1000);
    for (const y of [H * 0.2, H * 0.55, H * 0.9]) bars.box(xf(0, y, 0, W - 0.1, 0.36, 0.46));
    const teeth = Math.max(5, Math.round(W / 1.5));
    for (let k = 0; k < teeth; k++) {
      const x = -W / 2 + ((k + 0.5) / teeth) * W;
      const w = (W / teeth) * 0.48;
      glass.prism(xf(x, 0, 0), [-w * 0.3, -0.5, w * 0.3, -0.5, w, 1.1, w, H + 0.2, -w, H + 0.2, -w, 1.1], 0.5 + (k % 2) * 0.14);
    }
    const ember = batch.of(ctx.materials.emissive(PAL.magma, 2.2));
    for (const y of [H * 0.2, H * 0.9]) ember.box(xf(0, y, 0.27, W - 0.3, 0.09, 0.05));
    const door = batch.flush(`gate:${gi}:door`, objectShadows(ctx));
    door.name = 'gate-door';
    door.position.set(f.x, f.y, f.z);
    door.rotation.y = f.yaw;
    ctx.root.add(door);

    // ── state lamps: red shut, amber open, cross-fading ──
    const lampMat = (hex: string): THREE.MeshBasicNodeMaterial => {
      const m = new THREE.MeshBasicNodeMaterial({ color: hex });
      m.name = 'caldera:gateLamp';
      disposables.push(m);
      return m;
    };
    const red = lampMat(PAL.rigLamp);
    const amber = lampMat('#ffb347');
    const lamps = new THREE.Group();
    lamps.name = `gate:${gi}:lamps`;
    const redGeo = new THREE.IcosahedronGeometry(0.5, 1);
    const amberGeo = new THREE.IcosahedronGeometry(0.4, 1);
    disposables.push(redGeo, amberGeo);
    for (const side of [-1, 1] as const) {
      const p = world(side * (W / 2 + 0.9), H * 0.72, 2.1);
      const q = world(side * (W / 2 + 0.9), H * 0.72 - 1.2, 2.1);
      const r = new THREE.Mesh(redGeo, red);
      r.position.set(p[0], p[1], p[2]);
      const a = new THREE.Mesh(amberGeo, amber);
      a.position.set(q[0], q[1], q[2]);
      r.name = `gate:${gi}:red`;
      a.name = `gate:${gi}:amber`;
      lamps.add(r, a);
      iron.cylAt(p[0], p[1] + 0.5, p[2], 0.7, 0.4, 0.35, 8, 'both');
      iron.cylAt(q[0], q[1] - 0.85, q[2], 0.25, 0.6, 0.4, 8, 'both');
    }
    ctx.root.add(lamps);
    const level = { red: 1, amber: 0 };
    const lp = world(0, H * 0.8, 4);
    ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: PAL.rigLamp, intensity: 520, distance: 46, volumetric: 0.5, pulse: () => level.red });
    ctx.lights.add({ x: lp[0], y: lp[1], z: lp[2], color: '#ffb347', intensity: 460, distance: 46, pulse: () => level.amber });
    // the hiss of the shut throat
    const seeds: SpriteSeed[] = [];
    for (let k = 0; k < 26; k++) {
      const side = k % 2 ? 1 : -1;
      const p = world(side * (W / 2 - 0.3), 0.4 + rnd() * 2.6, 0.7);
      const inward = world(side * (W / 2 - 2.6 - rnd() * 2), 0, 1.4);
      seeds.push({ x: p[0], y: p[1], z: p[2], vx: (inward[0] - p[0]) * 0.9, vy: 0.8 + rnd() * 1.2, vz: (inward[2] - p[2]) * 0.9, size: 0.8 + rnd() * 1.3, life: 1.2 + rnd(), phase: rnd(), seed: rnd() });
    }
    const geo = buildSprites(seeds, 6);
    disposables.push(geo);
    const steam = spriteMesh(ctx, `gate:${gi}:hiss`, geo, shared(fx, 'steam:hiss', () => createSteamMaterial(fx, { base: [1.1, 0.74, 0.55], top: [0.7, 0.69, 0.72], alpha: 0.17 }, 'caldera:gateHiss')), { renderOrder: 7 });
    ctx.mist.push({ x: f.x, y: f.y, z: f.z, radius: Math.max(8, W * 0.7), height: H * 0.8, density: 0.16 });
    rigs.push({ def, door, y0: f.y, travel: H + 0.95, open: 0, phase: gi * 2.1, red, amber, level, steam });
  });

  const redC = new THREE.Color(PAL.rigLamp);
  const amberC = new THREE.Color('#ffb347');
  const part: DynamicPart = {
    update(_dt, time, _camera, world: WorldState | null) {
      for (let i = 0; i < rigs.length; i++) {
        const g = rigs[i]!;
        let open: number;
        if (world) open = world.gateOpen[i] ?? 0;
        else {
          const p = g.def.period;
          const t = (((time + g.phase) % p) + p) % p;
          const tOpen = p * g.def.openFraction;
          open = t < tOpen ? smooth(0, 1.5, t) * (1 - smooth(tOpen - 1.5, tOpen, t)) : 0;
        }
        g.open = open;
        g.door.position.y = g.y0 + g.travel * open;
        const shut = 1 - smooth(0.35, 0.95, open);
        g.level.red = shut;
        g.level.amber = 1 - shut;
        g.red.color.copy(redC).multiplyScalar(0.25 + 3.8 * shut);
        g.amber.color.copy(amberC).multiplyScalar(0.2 + 3.2 * (1 - shut));
        g.steam.visible = open < 0.85;
      }
    },
    dispose() {
      for (const g of rigs) { g.door.removeFromParent(); g.steam.removeFromParent(); }
      for (const b of batches) b.dispose();
      for (const d of disposables) d.dispose();
    },
  };
  ctx.addDynamic(part);
};
