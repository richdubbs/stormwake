/**
 * createBoatVisual: builds one craft (see crafts/*.ts) into a Group of at most five merged meshes
 * (paint / trim / glass / emissive / plume), one draw call each, driven by a CPU-evaluated articulated
 * rig whose matrices are uploaded per object (see materials/boatMaterials.ts).
 *
 * Conventions: origin = design waterline amidships, bow = -Z, +X starboard, +Y up.
 * Nozzle anchors: position follows the rig; their local +Z axis points along the exhaust direction.
 */
import * as THREE from 'three/webgpu';
import type { BoatSpec } from '../core/types';
import type { BoatVisualFrame, BoatVisualOptions, IBoatVisual } from '../core/contracts';
import { CHAMPION_GOLD } from './boatCatalog';
import { CraftBuilder, type AnchorDef, type CraftBuild } from './kit/craftBuilder';
import { MAT_GROUPS, type MatGroup } from './kit/codes';
import { ROOT, type Rig } from './kit/rig';
import { getCraft } from './crafts';
import {
  acquirePaintMaterial, acquireSharedMaterial, createShaderState, releaseMaterial, type BoatShaderState,
} from './materials/boatMaterials';
import { atlasExtents } from './materials/liveryAtlas';
import { getLiveryTexture, releaseLiveryTexture } from './materials/liveryPainter';

export interface BoatVisualStats {
  drawCalls: number;
  triangles: number;
  vertices: number;
}

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth01 = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

interface AnchorBinding { def: AnchorDef; obj: THREE.Object3D; rest: THREE.Vector3; restDir: THREE.Vector3 }

export class BoatVisual implements IBoatVisual {
  readonly root = new THREE.Group();
  readonly nozzles: THREE.Object3D[] = [];
  readonly sternAnchor: THREE.Object3D;
  readonly chineLeft: THREE.Object3D;
  readonly chineRight: THREE.Object3D;
  readonly cockpitAnchor: THREE.Object3D;
  readonly rig: Rig;
  readonly meshes: THREE.Mesh[] = [];
  readonly meshByGroup: Partial<Record<MatGroup, THREE.Mesh>> = {};
  readonly state: BoatShaderState;
  readonly build: CraftBuild;
  readonly detail: 'hero' | 'rival';
  /** Trim shadow casting and heat haze: the player's craft, not a hero-detail rival. */
  readonly playerExtras: boolean;
  liveryIndex = 0;
  gold = false;

  private readonly bindings: AnchorBinding[] = [];
  private paintTex: THREE.Texture | null = null;
  private paintMat: THREE.Material | null = null;
  private readonly sharedMats: THREE.Material[] = [];
  private plumeSmooth = 0;
  private lastMorph = -1;
  private lastSteer = 0;
  private readonly hasSpin: boolean;
  private disposed = false;

  constructor(readonly spec: BoatSpec, opts: BoatVisualOptions) {
    this.detail = opts.detail;
    this.playerExtras = opts.playerExtras ?? opts.detail === 'hero';
    const builder = new CraftBuilder(spec, opts.detail);
    getCraft(spec.id).build(builder);
    this.build = builder.finalize();
    this.rig = this.build.rig;
    this.hasSpin = this.rig.parts.some((p) => p.spinAxis !== null && p.spinRate !== 0);
    this.state = createShaderState(this.rig.matrices);
    const ext = atlasExtents(spec.length, spec.beam);
    this.state.ext.set(ext.length, ext.halfWidth);
    this.root.name = `boat:${spec.id}`;

    for (const grp of MAT_GROUPS) {
      const geo = this.build.geometries[grp];
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, undefined);
      mesh.name = `${spec.id}:${grp}`;
      // Parts swing outside the rest-pose bounds, so cull against one generous sphere round the whole craft.
      // Without culling every mesh of every boat is drawn into all three shadow cascades.
      geo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(0, 0.6, 0), Math.max(spec.length, spec.beam) * 0.75 + 2.5,
      );
      mesh.userData.bv = this.state;
      // The painted hull carries the silhouette; only the player's craft also casts its trim.
      mesh.castShadow = grp === 'paint' || (grp === 'trim' && this.playerExtras);
      mesh.receiveShadow = grp === 'paint' || grp === 'trim';
      if (grp === 'plume') mesh.renderOrder = 4;
      if (grp === 'haze') mesh.renderOrder = 5;
      if (grp === 'glass') mesh.renderOrder = 3;
      this.meshes.push(mesh);
      this.meshByGroup[grp] = mesh;
      this.root.add(mesh);
      if (grp !== 'paint') {
        const m = acquireSharedMaterial(grp);
        this.sharedMats.push(m);
        mesh.material = m;
      }
    }

    // anchors
    const mk = (a: AnchorDef | undefined, name: string, fallback: [number, number, number]): THREE.Object3D => {
      const o = new THREE.Object3D();
      o.name = name;
      const p = a ? a.pos : fallback;
      o.position.set(p[0], p[1], p[2]);
      this.root.add(o);
      if (a) {
        this.bindings.push({
          def: a, obj: o, rest: new THREE.Vector3(p[0], p[1], p[2]),
          restDir: new THREE.Vector3(...(a.dir ?? [0, 0, 1])).normalize(),
        });
        if (a.dir) o.quaternion.setFromUnitVectors(_z, this.bindings[this.bindings.length - 1].restDir);
      }
      return o;
    };
    const L = spec.length;
    for (const a of this.build.anchors.filter((x) => x.kind === 'nozzle')) {
      this.nozzles.push(mk(a, `nozzle${this.nozzles.length}`, [0, 0.2, L / 2]));
    }
    if (this.nozzles.length === 0) this.nozzles.push(mk(undefined, 'nozzle0', [0, 0.2, L / 2]));
    const find = (k: AnchorDef['kind']): AnchorDef | undefined => this.build.anchors.find((x) => x.kind === k);
    this.sternAnchor = mk(find('stern'), 'stern', [0, 0, L / 2]);
    this.chineLeft = mk(find('chineL'), 'chineL', [-spec.beam / 2, 0, 0]);
    this.chineRight = mk(find('chineR'), 'chineR', [spec.beam / 2, 0, 0]);
    this.cockpitAnchor = mk(find('cockpit'), 'cockpit', [0, 0.9, -L * 0.2]);

    this.setLivery(opts.livery, opts.gold ?? false);
    this.update({
      dt: 0, time: 0, morph: 0, overdrive: false, fuel01: 1, wetness: 0, steer: 0, throttle: 0,
      airborne: false, speed01: 0,
    });
  }

  setLivery(index: number, gold = false): void {
    const i = Math.max(0, Math.min(2, Math.floor(index)));
    const lv = gold ? CHAMPION_GOLD : this.spec.liveries[i];
    this.liveryIndex = i;
    this.gold = gold;
    const s = this.state;
    s.primary.set(lv.primary);
    s.secondary.set(lv.secondary);
    s.accent.set(lv.accent);
    s.glow.set(lv.glow);
    s.metalness = lv.metalness;
    s.roughness = lv.roughness;
    s.flake = lv.flake;
    s.iridescence = lv.iridescence;
    const tex = getLiveryTexture(this.spec, i, gold, this.detail);
    const mat = acquirePaintMaterial(tex);
    const mesh = this.meshByGroup.paint;
    const oldTex = this.paintTex;
    const oldMat = this.paintMat;
    this.paintTex = tex;
    this.paintMat = mat;
    if (mesh) mesh.material = mat;
    if (oldMat) releaseMaterial(oldMat);
    if (oldTex) releaseLiveryTexture(oldTex);
  }

  update(f: BoatVisualFrame): void {
    if (this.disposed) return;
    const s = this.state;
    const dt = f.dt > 0 ? f.dt : 0;
    s.time = f.time;
    const morph = f.morph < 0 ? 0 : f.morph > 1.2 ? 1.2 : f.morph;
    s.morph = morph;
    s.energy = smooth01(0.05, 0.85, morph);
    s.fuel01 = clamp01(f.fuel01);
    s.wetness = clamp01(f.wetness);
    s.throttle = clamp01(f.throttle);
    s.speed01 = clamp01(f.speed01);

    // plume: eased on/off, gated by the morph so it ignites as the nozzles deploy
    const target = f.overdrive ? 1 : 0;
    const k = 1 - Math.exp(-(target > this.plumeSmooth ? 16 : 7) * dt);
    this.plumeSmooth += (target - this.plumeSmooth) * (dt > 0 ? k : 1);
    if (dt === 0) this.plumeSmooth = target;
    s.plume = Math.min(this.plumeSmooth, smooth01(0.3, 0.85, morph));
    s.plumeLen = s.plume * (0.55 + 0.5 * s.throttle) * (morph > 1 ? 1 + (morph - 1) * 0.6 : 1);
    const plumeMesh = this.meshByGroup.plume;
    if (plumeMesh) plumeMesh.visible = s.plume > 0.003;
    const hazeMesh = this.meshByGroup.haze;
    if (hazeMesh) hazeMesh.visible = this.playerExtras && s.plume > 0.02;

    // rig
    const steer = f.steer < -1 ? -1 : f.steer > 1 ? 1 : f.steer;
    if (this.hasSpin || morph !== this.lastMorph || steer !== this.lastSteer) {
      this.rig.evaluate(morph, steer, 0.15 + 0.85 * s.energy + 0.5 * s.speed01, dt);
      this.lastMorph = morph;
      this.lastSteer = steer;
      for (const b of this.bindings) {
        if (b.def.part === ROOT) continue;
        const m = this.rig.matrices[b.def.part];
        b.obj.position.copy(b.rest).applyMatrix4(m);
        if (b.def.dir) {
          _d.copy(b.restDir).transformDirection(m);
          b.obj.quaternion.setFromUnitVectors(_z, _d);
        }
      }
    }
    void _v;
  }

  /** Draw calls and triangles of everything currently visible. */
  stats(): BoatVisualStats {
    let drawCalls = 0;
    let triangles = 0;
    let vertices = 0;
    for (const m of this.meshes) {
      if (!m.visible) continue;
      drawCalls++;
      const g = m.geometry;
      const ix = g.getIndex();
      triangles += ix ? ix.count / 3 : g.getAttribute('position').count / 3;
      vertices += g.getAttribute('position').count;
    }
    return { drawCalls, triangles, vertices };
  }

  /** Worst case (every mesh drawn, e.g. in Overdrive). */
  maxStats(): BoatVisualStats {
    let triangles = 0;
    let vertices = 0;
    for (const m of this.meshes) {
      const g = m.geometry;
      const ix = g.getIndex();
      triangles += ix ? ix.count / 3 : g.getAttribute('position').count / 3;
      vertices += g.getAttribute('position').count;
    }
    return { drawCalls: this.meshes.length, triangles, vertices };
  }

  /** Frees the craft and takes it out of its scene. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // Every caller used to have to detach the root itself, and the dry dock did not: one dead group per craft viewed.
    this.root.removeFromParent();
    for (const m of this.meshes) { m.geometry.dispose(); this.root.remove(m); }
    for (const m of this.sharedMats) releaseMaterial(m);
    this.sharedMats.length = 0;
    if (this.paintMat) releaseMaterial(this.paintMat);
    if (this.paintTex) releaseLiveryTexture(this.paintTex);
    this.paintMat = null;
    this.paintTex = null;
    this.meshes.length = 0;
  }
}

export function createBoatVisual(spec: BoatSpec, opts: BoatVisualOptions): BoatVisual {
  return new BoatVisual(spec, opts);
}
