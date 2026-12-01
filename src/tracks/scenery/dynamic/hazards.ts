/**
 * Hazard Gauntlet objects (spec 2.7): spiked naval mines (chain stub, blinking red tip), red fuel-drum
 * clusters with white hazard stripes, and floating debris chains (timber planks + crates on a rope).
 *
 * Visible in 'gauntlet' mode, plus ALWAYS for layout hazards flagged `always: true`. A hazard is hidden
 * (scale-pop) while world && world.time < world.hazardReadyAt[i] (exploded; i indexes layout.hazards).
 * Draw calls: mine hull + mine tips + drums + debris = 4 InstancedMeshes; they ride the waves where their hitboxes
 * are (floating.ts), with a small sine bob of their own, and slowly rotate. update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, hash, mix, positionGeometry, smoothstep, vec3 } from 'three/tsl';
import type { GameMode } from '../../../core/types';
import { GeoBuilder, xf } from '../kit/GeoBuilder';
import { smoothstepRev } from '../kit/fxImpl';
import type { BuildContext, DynamicPart, SceneryModule, TrackFrame } from '../kit/types';
import { FloatSet } from './floating';
import { Owner, UP, addPhaseAttribute, createInstanced, dist2, phaseOf, popScale, timeNode } from './gameplayKit';

const POP_SECONDS = 0.12;
const CULL = 520;

// ───────────────────────────── geometry ─────────────────────────────

function buildMineHull(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  const R = 0.62;
  g.sphereAt(0, 0, 0, R, R, R, 18, 12);
  g.torus(xf(0, 0, 0), R * 1.0, 0.035, 24, 6); // equator flange
  // spikes on a fibonacci sphere (skip the top: the blinking lamp sits there)
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const d = new THREE.Vector3();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  const N = 16;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N;
    if (y > 0.9) continue;
    const rr = Math.sqrt(1 - y * y);
    const a = i * 2.399963;
    d.set(Math.cos(a) * rr, y, Math.sin(a) * rr);
    p.copy(d).multiplyScalar(R * 0.92);
    q.setFromUnitVectors(UP, d);
    m.compose(p, q, s);
    g.cyl(m, 0.1, 0.012, 0.34, 8, 'bottom');
  }
  // lamp pedestal + chain stub underneath
  g.cylAt(0, R * 0.92, 0, 0.11, 0.07, 0.16, 8, 'both');
  g.cylAt(0, -R - 0.25, 0, 0.1, 0.1, 0.25, 8, 'both'); // anchor collar
  for (let i = 0; i < 6; i++) {
    g.torus(xf(0, -R - 0.55 - i * 0.2, 0, 1, 1, 1, i % 2 ? Math.PI / 2 : 0, 0, 0), 0.075, 0.022, 8, 5);
  }
  return g.build(false);
}

function buildMineTip(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.sphereAt(0, 0.62 * 0.92 + 0.2, 0, 0.115, 0.115, 0.115, 10, 7);
  return g.build(false);
}

/** One drum, local space, with `aDrumY` = height along the drum axis (for procedural stripes). */
function buildDrum(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  g.cylAt(0, -0.44, 0, 0.29, 0.29, 0.88, 14, 'both');
  g.torus(xf(0, -0.3, 0), 0.295, 0.014, 18, 5);
  g.torus(xf(0, 0.3, 0), 0.295, 0.014, 18, 5);
  g.torus(xf(0, 0.0, 0), 0.298, 0.012, 18, 5);
  g.cylAt(0, 0.44, 0, 0.255, 0.255, 0.025, 12, 'both'); // raised lid
  const geo = g.build(false);
  const pos = geo.getAttribute('position');
  const ay = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) ay[i] = pos.getY(i);
  geo.setAttribute('aDrumY', new THREE.BufferAttribute(ay, 1));
  return geo;
}

function buildDrumCluster(): THREE.BufferGeometry {
  const base = buildDrum();
  const place: Array<[number, number, number, number, number, number]> = [
    // x, y, z, yaw, pitch(roll about X), roll
    [0, 0.28, 0, 0, 0, 0],
    [0.62, 0.2, 0.34, 0.9, 0.55, 0.25],
    [-0.5, 0.24, 0.46, -0.4, 1.45, 0.1],
  ];
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  for (const [x, y, z, yaw, pitch, roll] of place) {
    const gdrum = base.clone();
    gdrum.applyMatrix4(xf(x, y, z, 1.3, 1.3, 1.3, yaw, pitch, roll, m));
    parts.push(gdrum);
  }
  base.dispose();
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return merged;
}

function buildDebrisChain(): THREE.BufferGeometry {
  const g = new GeoBuilder();
  // three links along local X: plank, crate, plank, crate; short rope links between
  const items: Array<[number, number, number, number, number, number, number, number]> = [
    // x, z, sx, sy, sz, yaw, roll, y
    [-2.4, 0.0, 2.3, 0.12, 0.38, 0.1, 0.03, 0.06],
    [-0.55, 0.15, 0.7, 0.6, 0.7, -0.35, 0.1, 0.3],
    [1.0, -0.1, 2.0, 0.1, 0.34, 0.25, -0.05, 0.05],
    [2.5, 0.35, 0.62, 0.55, 0.62, 0.6, 0.0, 0.26],
    [-1.55, -0.55, 1.2, 0.09, 0.28, 1.1, 0.0, 0.05],
  ];
  for (const [x, z, sx, sy, sz, yaw, roll, y] of items) g.boxAt(x, y, z, sx, sy, sz, yaw, 0, roll);
  // rope
  g.boxAt(-1.45, 0.12, 0.08, 1.5, 0.05, 0.05, 0.12);
  g.boxAt(0.3, 0.1, 0.0, 1.9, 0.05, 0.05, -0.1);
  g.boxAt(1.8, 0.1, 0.1, 1.2, 0.05, 0.05, 0.3);
  // crate slats
  g.boxAt(-0.55, 0.62, 0.15, 0.78, 0.05, 0.78, -0.35);
  g.boxAt(2.5, 0.56, 0.35, 0.7, 0.05, 0.7, 0.6);
  return g.build(false);
}

// ───────────────────────────── materials ─────────────────────────────

function drumMaterial(owner: Owner): THREE.MeshStandardNodeMaterial {
  const m = owner.mat(new THREE.MeshStandardNodeMaterial());
  m.name = 'hazard:drum';
  m.roughness = 0.5;
  m.metalness = 0.35;
  const y = attribute('aDrumY', 'float');
  const bandA = smoothstepRev(0.075, 0.06, y.sub(0.17).abs());
  const bandB = smoothstepRev(0.075, 0.06, y.add(0.17).abs());
  const band = bandA.max(bandB);
  const rim = smoothstep(0.37, 0.41, y.abs());
  const red = vec3(0.45, 0.02, 0.025);
  const white = vec3(0.78, 0.78, 0.74);
  const cell = positionGeometry.mul(37.0).floor();
  const dirt = hash(cell.x.add(cell.y.mul(57.0)).add(cell.z.mul(113.0)).abs()).mul(0.18).add(0.82);
  m.colorNode = mix(mix(red, white, band), vec3(0.06, 0.05, 0.05), rim.mul(0.7)).mul(dirt);
  return m;
}

function tipMaterial(owner: Owner, time: { value: number }): THREE.MeshBasicNodeMaterial {
  const m = owner.mat(new THREE.MeshBasicNodeMaterial());
  m.name = 'hazard:mineTip';
  const t = timeNode(time);
  const ph = attribute('aPhase', 'float').mul(0.16);
  // short red blink once every ~1.1 s, per-mine offset
  const cyc = t.mul(0.9).add(ph).fract();
  const blink = smoothstep(0.0, 0.05, cyc).mul(smoothstepRev(0.32, 0.2, cyc));
  m.colorNode = vec3(1.0, 0.04, 0.03).mul(blink.mul(5.0).add(0.35));
  return m;
}

// ───────────────────────────── module ─────────────────────────────

type Kind = 'mine' | 'drum' | 'debris';

export const buildHazards: SceneryModule = (ctx: BuildContext) => {
  const defs = ctx.layout.hazards;
  const n = defs.length;
  if (n === 0) return;
  const owner = new Owner();

  const kindOf: Kind[] = [];
  const slot = new Int32Array(n);
  const counts: Record<Kind, number> = { mine: 0, drum: 0, debris: 0 };
  for (let i = 0; i < n; i++) {
    const k = defs[i]!.kind;
    kindOf.push(k);
    slot[i] = counts[k]++;
  }

  const meshes: Partial<Record<Kind, THREE.InstancedMesh>> = {};
  let tips: THREE.InstancedMesh | null = null;
  let tipPhase: ReturnType<typeof addPhaseAttribute> | null = null;
  if (counts.mine > 0) {
    meshes.mine = createInstanced(owner, ctx.root, owner.geo(buildMineHull()), ctx.materials.surface('rustSteel'), counts.mine, 'hazards:mines');
    const tipGeo = owner.geo(buildMineTip());
    tipPhase = addPhaseAttribute(tipGeo, counts.mine);
    tips = createInstanced(owner, ctx.root, tipGeo, tipMaterial(owner, ctx.fx.time), counts.mine, 'hazards:mineTips');
  }
  if (counts.drum > 0) {
    meshes.drum = createInstanced(owner, ctx.root, owner.geo(buildDrumCluster()), drumMaterial(owner), counts.drum, 'hazards:drums');
  }
  if (counts.debris > 0) {
    meshes.debris = createInstanced(owner, ctx.root, owner.geo(buildDebrisChain()), ctx.materials.surface('timber'), counts.debris, 'hazards:debris');
  }
  for (const m of [meshes.mine, meshes.drum, meshes.debris, tips]) if (m) { m.castShadow = ctx.q.castShadow; m.visible = false; }

  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pz = new Float32Array(n);
  const yaw0 = new Float32Array(n);
  const phase = new Float32Array(n);
  const always = new Uint8Array(n);
  const vis = new Float32Array(n);
  const f: TrackFrame = ctx.frame(0, 0, 0, 0);
  const rng = ctx.rng('hazards');
  const float = new FloatSet(ctx, n);
  const sineShare = ctx.water ? 0.35 : 1; // on real waves the prop's own bob is only a shiver
  for (let i = 0; i < n; i++) {
    const d = defs[i]!;
    ctx.frame(d.branch, d.s, d.u, d.h ?? 0, f);
    px[i] = f.x; py[i] = f.y; pz[i] = f.z;
    float.set(i, d, f.x, f.y, f.z);
    yaw0[i] = rng() * Math.PI * 2;
    phase[i] = phaseOf(i, 11);
    always[i] = d.always ? 1 : 0;
  }
  const floatY: Record<Kind, number> = { mine: 0.16, drum: 0.05, debris: 0.02 };
  const spinRate: Record<Kind, number> = { mine: 0.18, drum: 0.1, debris: 0.06 };
  const wobble: Record<Kind, number> = { mine: 0.05, drum: 0.09, debris: 0.05 };
  const bobAmp: Record<Kind, number> = { mine: 0.16, drum: 0.2, debris: 0.12 };

  // Drawn hazards are packed at the front of each kind's instance buffer (mesh.count); slotOf[i] is hazard i's
  // slot inside its own kind's mesh, -1 when not drawn.
  const slotOf = new Int32Array(n).fill(-1);
  for (const m of [meshes.mine, meshes.drum, meshes.debris, tips]) if (m) { m.userData.slotOf = slotOf; m.count = 0; }
  let gauntlet = false;
  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const sca = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const cull2 = CULL * CULL;
  const used: Record<Kind, number> = { mine: 0, drum: 0, debris: 0 };
  const prevUsed: Record<Kind, number> = { mine: 0, drum: 0, debris: 0 };

  const part: DynamicPart = {
    setMode(mode: GameMode) {
      gauntlet = mode === 'gauntlet';
    },
    update(dt, time, camera, world) {
      const readyAt = world ? world.hazardReadyAt : null;
      const step = dt / POP_SECONDS;
      used.mine = 0; used.drum = 0; used.debris = 0;
      for (let i = 0; i < n; i++) {
        const kind = kindOf[i]!;
        const exploded = !!world && !!readyAt && i < readyAt.length && world.time < readyAt[i]!;
        const want = (always[i] === 1 || gauntlet) && !exploded ? 1 : 0;
        let v = vis[i]!;
        if (v !== want) {
          v += Math.max(-step, Math.min(step, want - v));
          vis[i] = v;
        }
        if (v <= 0.001 || dist2(camera, px[i]!, py[i]!, pz[i]!) > cull2) {
          slotOf[i] = -1;
          continue;
        }
        const mesh = meshes[kind]!;
        const s = used[kind]++;
        slotOf[i] = s;
        const ph = phase[i]!;
        const bob = Math.sin(time * 1.25 + ph) * bobAmp[kind] * sineShare + float.clamped(i, time);
        const w = wobble[kind];
        eul.set(Math.sin(time * 0.9 + ph * 1.3) * w, yaw0[i]! + time * spinRate[kind], Math.sin(time * 1.1 + ph) * w, 'YXZ');
        q.setFromEuler(eul);
        const sc = popScale(v, want === 1);
        pos.set(px[i]!, py[i]! + floatY[kind] + bob, pz[i]!);
        m4.compose(pos, q, sca.set(sc, sc, sc));
        mesh.setMatrixAt(s, m4);
        if (kind === 'mine' && tips) {
          tips.setMatrixAt(s, m4);
          tipPhase!.array[s] = ph;
        }
      }
      for (const k of ['mine', 'drum', 'debris'] as const) {
        const mesh = meshes[k];
        if (!mesh) continue;
        const c = used[k];
        mesh.count = c;
        mesh.visible = c > 0;
        if (c > 0 || prevUsed[k] > 0) mesh.instanceMatrix.needsUpdate = true;
        if (k === 'mine' && tips) {
          tips.count = c;
          tips.visible = c > 0;
          if (c > 0 || prevUsed[k] > 0) {
            tips.instanceMatrix.needsUpdate = true;
            tipPhase!.attr.needsUpdate = true;
          }
        }
        prevUsed[k] = c;
      }
    },
    dispose() {
      owner.dispose();
    },
  };
  ctx.addDynamic(part);
};
