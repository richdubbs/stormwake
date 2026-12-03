/**
 * Polar research harbor (Harbor Mouth, s 0-519, and the harbor opening again at the end of Home Glide): research huts with lit
 * windows, portal cranes with amber obstruction lights, tanks and container stacks, a docked orange-and-black research icebreaker,
 * and steam vents (fx mist columns) on the quay. Sites derive from the main line and the terrain (no hard-coded coordinates), and
 * keep out of the Drydock Pocket's mouth on the left bank (secrets agent, s 150-300).
 */
import * as THREE from 'three/webgpu';
import { LFrame } from '../dynamic/propGeo';
import { aimSpot } from '../kit/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { FROST_SECRET_SPOTS } from '../../layouts/frostmaw/landmarks';
import { PAL, Owned, TAU, mainFrame, shared, worldMesh } from './kit';
import { bankPoint, lamp } from './props';
import { buildShip } from './ship';

/** Stretches of the loop this module dresses: the harbor mouth and the home glide into it. */
export const HARBOR_RANGES: ReadonlyArray<readonly [number, number]> = [[20, 505], [4560, 4850]];

const drydock = FROST_SECRET_SPOTS.find((x) => x.id === 'harbor')!;
const blocked = (s: number, side: 1 | -1): boolean => side === drydock.side && s > drydock.mouth[0] - 20 && s < drydock.rejoin[1] + 10;

function hut(ctx: BuildContext, rnd: () => number, x: number, y: number, z: number, yaw: number, toward: number): void {
  const mats = shared(ctx);
  const w = 5.5 + rnd() * 3; const d = 4 + rnd() * 1.5; const h = 3 + rnd() * 1.2;
  const F = new LFrame(x, y, z, yaw);
  const body = ctx.kit.custom(mats.paint(rnd() < 0.5 ? 'hutRed' : 'hutGrey'), x, z, true);
  body.box(F.m(0, h / 2, 0, d, h, w));
  const roof = ctx.kit.custom(mats.paint('snow'), x, z, true);
  roof.box(F.m(d * 0.26, h + 0.45, 0, d * 0.62, 0.3, w + 0.8, 0, 0, 0.32));
  roof.box(F.m(-d * 0.26, h + 0.45, 0, d * 0.62, 0.3, w + 0.8, 0, 0, -0.32));
  // lit windows on the channel side (local X is right of the track, `toward` points the face at the water)
  const win = ctx.kit.emissive(PAL.window, 2.6, x, z);
  const fx = toward * (d / 2 + 0.06);
  for (const wz of [-w * 0.3, 0, w * 0.3]) win.box(F.m(fx, h * 0.55, wz, 0.12, 1.0, 1.1));
  // chimney and an antenna with a steady amber light
  const steel = ctx.kit.custom(mats.paint('steel'), x, z, false);
  steel.cyl(F.m(-toward * d * 0.2, h + 0.4, w * 0.25), 0.28, 0.28, 1.6, 6, 'top');
  steel.cyl(F.m(toward * d * 0.2, h, -w * 0.38), 0.07, 0.05, 6.2, 5, 'top');
  const tip = F.point(toward * d * 0.2, h + 6.3, -w * 0.38, new THREE.Vector3());
  ctx.kit.emissive(PAL.blazeHot, 3.2, x, z).sphereAt(tip.x, tip.y, tip.z, 0.2, 0.2, 0.2, 5, 3);
  const c = F.point(toward * (d / 2 + 2.5), h * 0.6, 0, new THREE.Vector3());
  lamp(ctx, c.x, c.y, c.z, PAL.window, 150, 30, rnd, { volumetric: 0.25 });
}

function crane(ctx: BuildContext, rnd: () => number, x: number, y: number, z: number, yaw: number, toward: number): void {
  const mats = shared(ctx);
  const F = new LFrame(x, y, z, yaw);
  const yel = ctx.kit.custom(mats.paint('craneYellow'), x, z, true);
  const steel = ctx.kit.custom(mats.paint('steel'), x, z, true);
  const H = 17;
  // two portal frames (legs 1.3 square, 12 m apart along the quay) joined by a beam, a boom out over the water
  for (const lz of [-6, 6]) for (const lx of [-4.2, 4.2]) yel.box(F.m(lx, H / 2, lz, 1.3, H, 1.3));
  for (const lz of [-6, 6]) yel.box(F.m(0, H, lz, 10.4, 1.3, 1.5));
  yel.box(F.m(0, H + 1.4, 0, 4, 1.8, 14.5));
  const reach = 22;
  yel.box(F.m(toward * (reach / 2 - 1), H + 1.4, 0, reach, 1.2, 2.2));
  steel.box(F.m(toward * (reach / 2 - 1), H + 2.7, 0, reach, 0.3, 0.3));
  steel.cyl(F.m(toward * (reach - 3), H + 0.8, 0), 0.08, 0.08, 7, 4, 'none'); // a hoist cable
  steel.box(F.m(toward * (reach - 3), H - 6.3, 0, 1.4, 1.0, 1.4));
  steel.box(F.m(-toward * 2, H + 3.2, 0, 3.2, 2.6, 3));
  // amber obstruction lights on the boom tip and the cab, with pool lights; a work spot lighting the quay
  const tip = F.point(toward * (reach - 1), H + 2.2, 0, new THREE.Vector3());
  const cab = F.point(-toward * 2, H + 5.2, 0, new THREE.Vector3());
  const em = ctx.kit.emissive(PAL.blazeHot, 3.6, x, z);
  em.sphereAt(tip.x, tip.y, tip.z, 0.4, 0.4, 0.4, 6, 4);
  em.sphereAt(cab.x, cab.y, cab.z, 0.4, 0.4, 0.4, 6, 4);
  lamp(ctx, tip.x, tip.y, tip.z, PAL.blaze, 320, 55, rnd, { volumetric: 0.3 });
  lamp(ctx, cab.x, cab.y, cab.z, PAL.blaze, 260, 45, rnd, { volumetric: 0.2 });
  const work = F.point(toward * 4, H - 1, 0, new THREE.Vector3());
  const ground = F.point(toward * 6, 0, 0, new THREE.Vector3());
  ctx.kit.emissive(PAL.work, 3.2, x, z).boxAt(work.x, work.y, work.z, 0.8, 0.5, 0.8, yaw);
  lamp(ctx, work.x, work.y, work.z, PAL.work, 780, 70, rnd, { spot: aimSpot(work.x, work.y, work.z, ground.x, y, ground.z, 0.55, 0.5), volumetric: 0.8 });
}

function tankFarm(ctx: BuildContext, rnd: () => number, x: number, y: number, z: number, yaw: number, n: number): void {
  const mats = shared(ctx);
  const F = new LFrame(x, y, z, yaw);
  const tank = ctx.kit.custom(mats.paint('tank'), x, z, true);
  const steel = ctx.kit.custom(mats.paint('steel'), x, z, false);
  const seg = Math.max(8, Math.round(16 * ctx.q.detail));
  for (let i = 0; i < n; i++) {
    const r = 4 + rnd() * 1.4; const h = 7 + rnd() * 3;
    const lz = (i - (n - 1) / 2) * 12.5;
    tank.cyl(F.m(0, 0, lz), r, r, h, seg, 'bottom');
    tank.sphere(F.m(0, h, lz, r, 1.6, r), seg, 4, 0, Math.PI / 2);
    steel.cyl(F.m(r * 0.8, 0, lz + r * 0.5), 0.12, 0.12, h + 1.5, 4, 'top'); // a ladder rail
  }
  const p = F.point(0, 11, 0, new THREE.Vector3());
  ctx.kit.emissive(PAL.blazeHot, 3.4, x, z).sphereAt(p.x, p.y, p.z, 0.3, 0.3, 0.3, 5, 3);
}

function containers(ctx: BuildContext, rnd: () => number, x: number, y: number, z: number, yaw: number): void {
  const mats = shared(ctx);
  const F = new LFrame(x, y, z, yaw);
  const names = ['hullOrange', 'hutRed', 'hutGrey', 'craneYellow'] as const;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) {
      const stack = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < stack; k++) {
        ctx.kit.custom(mats.paint(names[Math.floor(rnd() * names.length)]!), x, z, true)
          .box(F.m(i * 2.9, 1.3 + k * 2.6, j * 12.4, 2.5, 2.5, 12));
      }
    }
  }
}

interface Vent { mesh: THREE.Mesh; base: THREE.Vector3; phase: number }

export const buildFrostmawHarbor: SceneryModule = (ctx) => {
  const owned = new Owned();
  const rnd = ctx.rng('harbor');
  const vents: Vent[] = [];
  const sites: Array<{ s: number; side: 1 | -1 }> = [];
  for (const [a, b] of HARBOR_RANGES) {
    for (const side of [-1, 1] as const) {
      let s = a + (side === 1 ? 8 : 30);
      while (s < b) {
        if (!blocked(s, side)) sites.push({ s, side });
        s += 46 + rnd() * 20;
      }
    }
  }
  sites.sort((p, q) => p.s - q.s);
  let k = 0;
  for (const site of sites) {
    const d = 15 + rnd() * 9;
    const p = bankPoint(ctx, site.s, site.side, d);
    if (!p.flat) continue;
    const toward = -site.side; // local +X is the track's right: the face looks at the channel
    const kind = k++ % 6;
    if (kind === 0 || kind === 2 || kind === 4) hut(ctx, rnd, p.x, p.y, p.z, p.yaw, toward);
    else if (kind === 1) crane(ctx, rnd, p.x, p.y, p.z, p.yaw, toward);
    else if (kind === 3) tankFarm(ctx, rnd, p.x, p.y, p.z, p.yaw, 2 + Math.floor(rnd() * 2));
    else containers(ctx, rnd, p.x, p.y, p.z, p.yaw);
    if (rnd() < 0.45) {
      // a steam vent at the foot of the site
      const vp = bankPoint(ctx, site.s + 14, site.side, d - 4);
      const mesh = ctx.fx.mist({ radius: 2.8, height: 15, density: 0.55, tint: PAL.steam, nearFade: 6 });
      mesh.position.set(vp.x, vp.y + 1.2, vp.z);
      worldMesh(ctx, owned, mesh, 'frostmaw:steam', { cull: 330 });
      ctx.kit.custom(shared(ctx).paint('steel'), vp.x, vp.z, false).cyl(new LFrame(vp.x, vp.y, vp.z, vp.yaw).m(0, 0, 0), 0.9, 0.7, 1.4, 8, 'top');
      vents.push({ mesh, base: new THREE.Vector3(vp.x, vp.y + 1.2, vp.z), phase: rnd() * TAU });
    }
  }

  // the docked research icebreaker (right bank, beside the start run, outside the lane). Where and how she lies keeps her stem
  // clear in the water instead of up on the quay, her side clear of the lantern posts, and her whole length short of the lock
  // gate and the Lock Cut's way in.
  const f0 = mainFrame(ctx, 140, 0, 0);
  buildShip(ctx, {
    s: 140, u: f0.halfWidth + 7.2, trim: 0.026, length: 54, beam: 10.8, deck: 5.4, draft: 3.2, heading: 1, nuclear: false, salt: 'harbor:ship',
    name: 'SKADI',
  });

  const part: DynamicPart = {
    update(_dt, time) {
      // the columns breathe slowly (a 9 s swell), never faster
      for (const v of vents) {
        const k2 = 1 + 0.12 * Math.sin((time * TAU) / 9 + v.phase);
        v.mesh.scale.set(k2, 1 + 0.08 * Math.sin((time * TAU) / 11 + v.phase), k2);
      }
    },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
