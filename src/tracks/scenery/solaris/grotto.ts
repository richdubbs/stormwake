/**
 * SOLARIS GROTTO VAULT (spec sector 2, main s ~1460): the secret sea-cave shortcut.
 *
 * Gameplay objects (the 25 m curtain, the reef ramp, the Apex Gold Core) belong to dynamic/*; the generic terrain pass
 * owns the cave SHELL. This module adds everything that makes it a landmark:
 *   grottoCave.ts    cathedral dressing on the shell (stalactites, piers, flowstone, rimstone, ferns, algae, caustics)
 *   grottoShrine.ts  smugglers' lanterns and the ruined shrine with the golden idol beside the Apex Gold Core
 *   grottoRays.ts    sun-aligned god-rays through the skylights, light pools on the water, dust motes, lights
 *   grottoMouth.ts   the carved portal massif seen from the lagoon + reef sill and the flank rocks at the ramp lip
 *   grottoChute.ts   the cliffside exit chute 14 m above the main bay
 *
 * Cost model: every static piece goes through ONE kit anchor (one draw per material for the whole grotto); the animated
 * families are single meshes: one additive glow material (decals), one motes material, ONE merged water mesh (drips,
 * mouth cascades, chute spillway share the fx waterfall material), merged beams (body / core / streaks), merged spray
 * cones, merged lantern flames. About 19 draw calls in total.
 */
import * as THREE from 'three/webgpu';
import { renderGroup, uniform } from 'three/tsl';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { buildChambers } from './grottoChambers';
import { buildChute } from './grottoChute';
import { CaveModel, dressCave, type Strand } from './grottoCave';
import { createGlowMaterial, GLOW_POOL, GlowBatch, type TimeNode } from './grottoGlow';
import { bake, createGrottoKit, type GrottoKit } from './grottoKit';
import { createMainField, type MainField } from './grottoLane';
import { buildMouth } from './grottoMouth';
import { buildRays } from './grottoRays';
import { buildLanterns, buildShrine } from './grottoShrine';
import { releaseMarble } from './colonnadeMarble';

/** Disposal bookkeeping for everything this module creates outside the SceneKit. */
export class GrottoOwned {
  private readonly objects: THREE.Object3D[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  /** Attach and track a mesh with its OWN geometry (disposed with the module). */
  mesh<T extends THREE.Mesh>(m: T, parent: THREE.Object3D): T {
    parent.add(m);
    this.objects.push(m);
    this.geometries.push(m.geometry);
    return m;
  }
  /** Attach an fx object (geometry and material belong to the fx library). */
  fxObject<T extends THREE.Object3D>(o: T, parent: THREE.Object3D): T {
    parent.add(o);
    this.objects.push(o);
    return o;
  }
  material<T extends THREE.Material>(m: T): T { this.materials.push(m); return m; }
  geometry<T extends THREE.BufferGeometry>(g: T): T { this.geometries.push(g); return g; }

  dispose(): void {
    for (const o of this.objects) o.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.objects.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
  }
}

/** A spray cone (fx.mist shape) to merge into the single spray mesh. */
export interface SprayCone { x: number; y: number; z: number; radius: number; height: number }
/** A lantern flame to merge into the single lantern-flame mesh. */
export interface FlameSpot { x: number; y: number; z: number; height: number; width: number }

/** Shared build state handed to every grotto sub-builder. */
export interface GrottoCtx {
  ctx: BuildContext;
  own: GrottoOwned;
  K: GrottoKit;
  cave: CaveModel;
  glow: GlowBatch;
  uTime: TimeNode;
  /** The main channel footprint around the mouth and the chute (see grottoLane.ts). */
  M: MainField;
  /** Falling-water sheets (drips, cascades, spillway) merged into one mesh. */
  sheets: Strand[];
  spray: SprayCone[];
  flames: FlameSpot[];
}

/** One material for every water sheet of the grotto so they merge into a single draw. */
const SHEET = { flow: 1.0, foam: 0.35, tint: '#8fe6f0', opacity: 0.62 } as const;

function mergeSheets(ctx: BuildContext, list: readonly Strand[]): THREE.Mesh | null {
  if (list.length === 0) return null;
  const meshes = list.map((st) => {
    const w = Math.max(0.25, Math.round(st.width * 4) / 4);
    const h = Math.max(0.5, Math.round(st.height * 2) / 2);
    const m = ctx.fx.waterfall({ width: w, height: h, steps: st.steps ?? 1, bow: st.bow ?? 0, ...SHEET });
    m.position.set(st.x, st.y, st.z);
    m.rotation.y = st.yaw;
    return m;
  });
  const g = bake(meshes);
  if (!g) return null;
  const mesh = new THREE.Mesh(g, meshes[0]!.material);
  mesh.name = 'grotto-water';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 2;
  mesh.userData['nonSolid'] = true;
  return mesh;
}

function mergeSpray(ctx: BuildContext, list: readonly SprayCone[]): THREE.Mesh | null {
  if (list.length === 0) return null;
  const meshes = list.map((c) => {
    const m = ctx.fx.mist({ radius: c.radius, height: c.height, density: 0.6, tint: '#eef6f8' });
    m.position.set(c.x, c.y, c.z);
    return m;
  });
  const g = bake(meshes);
  if (!g) return null;
  const mesh = new THREE.Mesh(g, meshes[0]!.material);
  mesh.name = 'grotto-spray';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 3;
  mesh.userData['nonSolid'] = true;
  return mesh;
}

function mergeFlames(ctx: BuildContext, list: readonly FlameSpot[]): THREE.Mesh | null {
  if (list.length === 0) return null;
  const meshes = list.map((f) => {
    const m = ctx.fx.flame({ height: f.height, width: f.width, color: '#ff8a2a', intensity: 1.5 }) as THREE.Mesh;
    m.position.set(f.x, f.y, f.z);
    return m;
  });
  const g = bake(meshes);
  if (!g) return null;
  const mesh = new THREE.Mesh(g, meshes[0]!.material);
  mesh.name = 'grotto-flames';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 5;
  mesh.userData['nonSolid'] = true;
  return mesh;
}

export const buildGrotto: SceneryModule = (ctx) => {
  if (ctx.id !== 'solaris') return;
  const shell = ctx.terrain.tunnels.find((t) => t.def.kind === 'cave');
  if (!shell) return;
  const own = new GrottoOwned();
  const uTime: TimeNode = uniform(0).setGroup(renderGroup);
  const cave = new CaveModel(ctx, shell, ctx.quality === 'low' ? 32 : 48);
  const mid = cave.at(cave.section((cave.s0 + cave.s1) / 2), 0, 0);
  const K = createGrottoKit(ctx, mid.x, mid.z);
  const glow = new GlowBatch();
  const info = ctx.spline.branchInfo(cave.branch);
  const M = createMainField(ctx, [
    [info.entryMainS - 140, info.entryMainS + 180], [info.exitMainS - 330, info.exitMainS + 40],
  ]);
  const G: GrottoCtx = { ctx, own, K, cave, glow, uTime, M, sheets: [], spray: [], flames: [] };

  const shrine = buildShrine(G);
  const dress = dressCave(ctx, cave, G.glow, shrine.avoid, K);
  G.sheets.push(...dress.strands, ...shrine.strands);
  // drip pools: a soft ringed disc on the water where each strand lands
  // ambience: three quiet trickle sources spread along the cave (audio proximity), at the drips nearest the 1/4, 1/2, 3/4 points
  const drips = G.sheets.filter((st) => st.pool).sort((a, b) => a.z - b.z);
  for (const q of [0.25, 0.5, 0.75]) {
    const st = drips[Math.floor(drips.length * q)];
    if (st) ctx.waterfalls.push({ x: st.x, y: st.y - st.height * 0.5, z: st.z, radius: 30, kind: 'waterfall' });
  }
  const along = cave.section((cave.s0 + cave.s1) / 2); // the cave is straight: one tangent orients every disc
  for (const st of G.sheets) {
    if (st.pool) glow.disc(st.x, st.y - st.height + 0.06, st.z, along.tx, along.tz, 0.55, 0.5, GLOW_POOL, '#c6f8ff', 0.9);
  }
  buildLanterns(G, dress.ledges);
  buildChambers(G, dress.ledges, shrine.avoid);
  buildRays(G);
  buildMouth(G);
  buildChute(G);

  for (const mesh of [mergeSheets(ctx, G.sheets), mergeSpray(ctx, G.spray), mergeFlames(ctx, G.flames)]) {
    if (mesh) own.mesh(mesh, ctx.root);
  }
  const glowGeo = G.glow.build();
  if (glowGeo) {
    const mat = own.material(createGlowMaterial(uTime));
    const mesh = own.mesh(new THREE.Mesh(glowGeo, mat), ctx.root);
    mesh.name = 'grotto-glow';
    mesh.renderOrder = 5;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData['nonSolid'] = true;
  }

  const part: DynamicPart = {
    update(_dt, time) { uTime.value = time % 3600; },
    dispose() { own.dispose(); releaseMarble(ctx); },
  };
  ctx.addDynamic(part);
};
