/**
 * An orange-and-black icebreaker, built as merged static kit geometry in the ship's own frame (local -Z is the bow). One builder
 * serves the big nuclear icebreaker of the Strait (a landmark readable from half a kilometre) and the small research icebreaker
 * docked in the harbor.
 *
 *   shipHull    the plating: spoon stem, sheer and bulwarks, flared sides, counter stern; ports, anchors, strakes, marks, name,
 *               the towing notch and the name and home port on the counter
 *   shipHouse   the deckhouses, the raked bridge with its wings and searchlights, the mainmast, the funnel
 *   shipGear    forecastle, breakwater, hatches and cranes, reactor casing or laboratory, boats, helicopter deck, after deck
 *   shipCargo   netted crates, sheeted stores and a container
 *   shipLife    the helicopter on the pad, hands in parkas, lifebuoys
 *   shipSnow    where the snow banks on the weather deck, and the modelled drifts
 *   shipIce     the broken plates and brash under the nuclear ship's bow
 *   shipPaint   one procedural paint per ship (welded red-orange plating, black ice belt, rime, rust, snow, lit panes, floods)
 *   shipSteam   the funnel's slow plume (the strait places it)
 *
 * THE FOOTPRINT. The hull never reaches further from its centre line than beam / 2, nor further fore or aft than length / 2.
 * At the waterline, where boats meet it, the sides stand close to the layout's barge circles (about 0.37 beam); only above the
 * boats' heads do they flare out to the deck. Lamps are steady, with the slow 0.45 Hz breath at most.
 */
import * as THREE from 'three/webgpu';
import { LFrame } from '../dynamic/propGeo';
import { GeoBuilder } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types';
import type { BuildContext } from '../kit/types';
import { Owned, PAL, mainFrame, worldMesh } from './kit';
import { lamp } from './props';
import { buildGear } from './shipGear';
import { Hull, buildHull } from './shipHull';
import { buildHouse, housePlan, type HousePlan } from './shipHouse';
import { bowIce, type IceCircle } from './shipIce';
import { buildLife } from './shipLife';
import { COAT, shipNoiseTexture, shipPaintMaterial, type BakedLight, type PaintHull } from './shipPaint';
import { buildDrifts, snowPlan } from './shipSnow';
import { Yard, shipTier, type V } from './shipYard';

export interface ShipSpec {
  /** Main-line distance and lateral offset of the ship's centre. */
  s: number;
  u: number;
  length: number;
  beam: number;
  /** Freeboard (m) at the deck edge, and the draft below the water. */
  deck: number;
  draft: number;
  /** +1: the bow points the way the boats race; -1: toward them (the icebreaker meets the pack). */
  heading: 1 | -1;
  /** Yaw (radians) off the course's own line, for a ship moored along a bank that curves away. */
  trim?: number;
  nuclear: boolean;
  /** Seed salt for the lamp breath. */
  salt: string;
  /** The name on the bows (letters of shipHull's alphabet). */
  name: string;
  /** World points the two wing searchlights (port, starboard) are trained on; ahead and outboard when absent. */
  searchTargets?: ReadonlyArray<{ x: number; y: number; z: number }>;
  /** The collision circles she stands on (world centre and radius): the ice under her bow keeps within them. */
  row?: ReadonlyArray<{ x: number; z: number; r: number }>;
}

export interface WaterlinePoint { x: number; z: number; nx: number; nz: number }

export interface ShipInfo {
  /** Bow and stern points on the water (world): where the stem and the counter meet it. */
  bow: { x: number; y: number; z: number };
  stern: { x: number; y: number; z: number };
  /** The waterline from stem to stern on each side, on the plating with its level outward normal (world), for the wash. */
  waterline: { port: WaterlinePoint[]; starboard: WaterlinePoint[] };
  /** Yaw such that local -Z is the bow direction. */
  yaw: number;
  /** World position of the funnel top and of the masthead (for pool lights and mist). */
  funnelTop: { x: number; y: number; z: number };
  mast: { x: number; y: number; z: number };
  /** The two bridge wing searchlights (port, starboard) and the unit horizontal direction of the bow. */
  wings: Array<{ x: number; y: number; z: number }>;
  fwd: { x: number; z: number };
  lights: number;
}

/** The ship's own floodlights, baked into the paint: where the deck, the houses and the topsides are lit from. */
function floodPlan(hull: Hull, plan: HousePlan, big: boolean): BakedLight[] {
  const L = hull.L;
  const D = hull.D;
  const H = plan.level;
  const w = hull.Bd;
  const k = big ? 1 : 0.64;
  const warm = PAL.work;
  const amber = PAL.window;
  const roof = D + plan.blocks.length * H + plan.bridge.height;
  const out: BakedLight[] = [
    { x: 0, y: D + 6.4 * k, z: -0.315 * L, range: 19 * k, color: warm, power: 1.3, down: true }, // foremast
    { x: 4.6 * k, y: D + 6.6 * k, z: -0.17 * L, range: 14 * k, color: warm, power: 1.25, down: true, mirror: true }, // cranes
    { x: 3.4 * k, y: D + 2 * H + 0.9, z: 0.058 * L, range: 14.5 * k, color: warm, power: 1.35, mirror: true }, // onto the casing
    { x: w - 0.4, y: D + H - 0.35, z: 0.12 * L, range: 5.8, color: amber, power: 1.9, down: true, mirror: true },
    { x: w - 0.4, y: D + H - 0.35, z: 0.2 * L, range: 5.8, color: amber, power: 1.9, down: true, mirror: true },
    { x: w - 0.4, y: D + H - 0.35, z: 0.28 * L, range: 5.8, color: amber, power: 1.9, down: true, mirror: true },
    { x: w - 1.5, y: D + 2 * H - 0.3, z: 0.14 * L, range: 5.2, color: amber, power: 1.35, down: true, mirror: true },
    { x: w - 0.8, y: D + plan.blocks.length * H - 0.55, z: 0.1 * L, range: 6, color: warm, power: 1.3, down: true, mirror: true }, // under the wings
    { x: 4.4 * k, y: D + 2 * H + 1, z: plan.funnel.z, range: 10.5 * k, color: PAL.blaze, power: 1.35, mirror: true }, // the funnel
    { x: 0, y: roof + 1.5, z: plan.bridge.front, range: 12 * k, color: warm, power: 0.95 }, // up the mast
    { x: 0, y: D + H + 3.4, z: 0.33 * L, range: 15 * k, color: warm, power: 1.25, down: true }, // the helideck / afterdeck
    { x: 0, y: D + 2.4, z: 0.43 * L, range: 9 * k, color: amber, power: 1.6, down: true }, // the quarterdeck
    { x: 0, y: D - 0.4, z: L / 2 + 2.2, range: 9.5 * k, color: warm, power: 0.9, down: true }, // the transom
    { x: w * 0.9 + 1.7, y: D + 2.2, z: -0.34 * L, range: 9 * k, color: warm, power: 0.75, down: true, mirror: true }, // the name
  ];
  // a work lamp under the head of the towing notch: it picks out the upper fenders and falls away into the cut
  if (big) {
    const h = hull.towTop() - 0.3;
    out.push({ x: 0, y: h, z: hull.counter(0, h)[2] - 0.5, range: 4.8, color: amber, power: 1.5, down: true });
  }
  // washes down the topsides: pools of light on the red plating
  for (const zn of [-0.2, -0.015, 0.17, 0.35]) {
    out.push({ x: w + 1.9 * k, y: D + 0.15, z: zn * L, range: 10.5 * k, color: warm, power: 0.8, down: true, mirror: true });
  }
  return out;
}

export function buildShip(ctx: BuildContext, spec: ShipSpec): ShipInfo {
  const f = mainFrame(ctx, spec.s, spec.u, 0);
  const water = f.y; // the water where she floats: in a banked corner it stands metres off the centre line's
  const yaw = f.yaw + (spec.heading === -1 ? Math.PI : 0) + (spec.trim ?? 0);
  const F = new LFrame(f.x, water, f.z, yaw);
  const rnd = ctx.rng(spec.salt);
  const big = spec.nuclear;
  const hull = new Hull(spec.length, spec.beam, spec.deck, spec.draft);
  const plan = housePlan(hull, big);

  const owned = new Owned();
  const tag = spec.salt.split(':')[0]!;
  const frame = { x: f.x, water, z: f.z, yaw };
  const floods = floodPlan(hull, plan, big);
  // On ultra and high the shell and the fittings are separate chunks (one shader, two materials), so the fittings can leave the
  // frame by their own size. The lower presets hold the course to its static chunk limit: one material, one chunk per ship.
  const tier = shipTier(ctx.q.detail);
  const paint: PaintHull = { ...hull.paint(tier), ...snowPlan(hull, plan, big) };
  const noise = owned.own(shipNoiseTexture());
  const shellMat = owned.own(shipPaintMaterial(frame, paint, floods, noise, `frostmaw:shipShell:${tag}`));
  const fitMat = tier === 2 ? owned.own(shipPaintMaterial(frame, paint, floods, noise, `frostmaw:shipFit:${tag}`)) : shellMat;
  const y = new Yard(ctx, F, f.x, f.z, shellMat, fitMat, rnd);

  const toLocal = new THREE.Matrix4().copy(F.base).invert();
  const aims = (spec.searchTargets ?? []).map((t): V => {
    const p = new THREE.Vector3(t.x, t.y, t.z).applyMatrix4(toLocal);
    return [p.x, p.y, p.z];
  });

  buildHull(y, hull, spec.name);
  const house = buildHouse(y, hull, plan, big, aims);
  buildGear(y, hull, plan, big);
  buildDrifts(y, hull, plan, big);
  buildLife(y, hull, plan, big);
  if (big) {
    bowIce(y, hull, (spec.row ?? []).map((c): IceCircle => {
      const p = new THREE.Vector3(c.x, water, c.z).applyMatrix4(toLocal);
      return { x: p.x, z: p.z, r: c.r };
    }));
  }
  // the crumbs of the higher presets: gone from the frame once they are too small to be missed
  const crumbs = y.trim();
  if (crumbs) worldMesh(ctx, owned, new THREE.Mesh(crumbs, fitMat), `frostmaw:shipTrim:${tag}`, { cull: 260 });

  // the main radar scanner: turning slowly on the higher presets of the big ship, built into the hull otherwise
  const scanner = big && ctx.q.detail >= 0.6;
  const radarAt = y.world(house.radar);
  if (scanner) {
    const b = new GeoBuilder();
    b.waterY = COAT.white;
    b.boxAt(0, 0.16, 0, 4.3, 0.34, 0.5);
    b.boxAt(0, -0.06, 0, 0.5, 0.2, 0.5);
    b.waterY = COAT.dark;
    b.boxAt(0, 0.16, 0.27, 4.1, 0.2, 0.06);
    const mesh = new THREE.Mesh(b.build(true), fitMat);
    mesh.position.copy(radarAt);
    worldMesh(ctx, owned, mesh, 'frostmaw:shipRadar', { cull: 420 });
    ctx.addDynamic({
      update(_dt, time) { mesh.rotation.y = time * 0.8; },
      dispose() { /* owned */ },
    });
  } else {
    y.box('fit', COAT.white, house.radar[0], house.radar[1] + 0.16, house.radar[2], big ? 4.3 : 2.8, 0.34, 0.5, 0.35);
  }
  ctx.addDynamic({ update() { /* static */ }, dispose() { owned.dispose(); } });

  // stays from the mainmast to the foremast and the funnel
  const L = spec.length;
  const fore: V = [0, hull.sheer(-0.312 * L) + (big ? 8.5 : 5.7), -0.312 * L];
  y.wire(house.yard, fore, 0.035, 0.7);
  y.wire(house.yard, [0, house.funnelTop[1] - 1.6, plan.funnel.z], 0.03, 0.3);

  // lights: bridge searchlights (spots on their targets), a flood on the foremast and aft, and a masthead glow
  let lights = 0;
  const wings: Array<{ x: number; y: number; z: number }> = [];
  house.wings.forEach((local, k) => {
    const a = y.world(local);
    const given = spec.searchTargets?.[k];
    const t = given ?? F.point((k === 0 ? -1 : 1) * spec.beam * 0.25, -1, -0.78 * L, new THREE.Vector3());
    wings.push({ x: a.x, y: a.y, z: a.z });
    lamp(ctx, a.x, a.y, a.z, PAL.work, 900, 120, rnd, { spot: aimSpot(a.x, a.y, a.z, t.x, t.y, t.z, 0.34, 0.5), volumetric: 0.3 });
    lights++;
  });
  const foreLamp = y.world([0, hull.sheer(-0.3 * L) + (big ? 5.8 : 4), -0.3 * L]);
  const aftLamp = y.world([0, spec.deck + plan.level + (big ? 4.6 : 3.4), 0.34 * L]);
  for (const p of [foreLamp, aftLamp]) {
    lamp(ctx, p.x, p.y, p.z, PAL.work, 420, 46, rnd, { volumetric: 0.4 });
    lights++;
  }
  const mastTop = y.world(house.mastTop);
  lamp(ctx, mastTop.x, mastTop.y, mastTop.z, PAL.blazeHot, 260, 40, rnd, { volumetric: 0.2 });
  lights++;

  const funnel = y.world(house.funnelTop);
  const bow = F.point(0, 0, hull.zStem(0), new THREE.Vector3());
  const stern = F.point(0, 0, hull.zAft(0), new THREE.Vector3());
  const fl = Math.hypot(bow.x - stern.x, bow.z - stern.z) || 1;
  const line = (side: number): WaterlinePoint[] => hull.waterline(side).map((w) => {
    const p = F.point(w.x, 0, w.z, new THREE.Vector3());
    const q = F.point(w.x + w.nx, 0, w.z + w.nz, new THREE.Vector3());
    return { x: p.x, z: p.z, nx: q.x - p.x, nz: q.z - p.z };
  });
  return {
    wings, fwd: { x: (bow.x - stern.x) / fl, z: (bow.z - stern.z) / fl },
    bow: { x: bow.x, y: water, z: bow.z }, stern: { x: stern.x, y: water, z: stern.z }, yaw,
    waterline: { port: line(-1), starboard: line(1) },
    funnelTop: { x: funnel.x, y: funnel.y, z: funnel.z }, mast: { x: mastTop.x, y: mastTop.y, z: mastTop.z }, lights,
  };
}
