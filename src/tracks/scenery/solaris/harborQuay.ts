/**
 * The harbor's rim: ancient jib cranes on stone bastions along the cliff tops (jibs overhanging the channel), the
 * dockyard on the right-hand plateau (hulls on stocks with scaffolding, the dry-dock basin, arcaded warehouses, amphora and
 * crate stacks) and the sweeping lighthouse. Everything is placed from probes of the generic terrain (ctx.ground).
 */
import * as THREE from 'three/webgpu';
import type { BuildContext, DynamicPart } from '../kit/types';
import { KitSink, type Owned } from '../dynamic/propGeo';
import { ancientCrane } from './harborCranes';
import { LFrame, lm } from './harborGeo';
import { bankFrame, findSite, type Footing } from './harborSites';
import { cargoPile, dryDock, lighthouse, shipOnStocks, stoa, warehouse, type YardBuilders } from './harborYard';

function builders(ctx: BuildContext, x: number, z: number): YardBuilders {
  const k = new KitSink(ctx.kit, x, z);
  return {
    timber: k.surface('timber'), bronze: k.surface('bronze'), brass: k.surface('brass'), rust: k.surface('rustSteel'),
    lime: k.surface('limestone'), plaster: k.surface('plaster'), terra: k.surface('terracotta'),
    dark: k.surface('darkConcrete'), rope: k.surface('sand', false), glow: k.emissive('#ffb347', 2.8),
  };
}

/** Masonry footing under an item: limestone block from below the lowest ground to the item base. */
function slab(b: YardBuilders, F: ReturnType<typeof bankFrame>, w: number, d: number, depth: number): void {
  b.lime.box(lm(F, 0, -depth / 2, 0, w, depth, d));
  b.lime.box(lm(F, 0, 0.12, 0, w + 0.9, 0.28, d + 0.9));
}

export function buildQuay(ctx: BuildContext, owned: Owned): void {
  const q = ctx.q;
  const det = Math.max(0.6, q.detail);
  const lod = q.density >= 0.75 ? 2 : q.density >= 0.5 ? 1 : 0;
  const beams: Array<{ pivot: THREE.Group; speed: number }> = [];

  // ───────────── cranes on the quays (jibs overhang the channel) ─────────────
  const craneSites: Array<{ s: number; side: 1 | -1; seed: number; scale: number }> = [
    { s: 2432, side: 1, seed: 1, scale: 1.0 },
    { s: 2548, side: 1, seed: 2, scale: 0.95 },
    { s: 2650, side: 1, seed: 3, scale: 1.0 },
    { s: 2660, side: -1, seed: 4, scale: 0.9 },
  ];
  for (const site of craneSites.slice(0, lod === 2 ? 4 : lod === 1 ? 2 : 1)) {
    const found = findSite(ctx, site.s, site.side, 7, 34, 5);
    if (!found) continue;
    const d = found.d;
    const fp = found.fp;
    const baseY = fp.top + 0.3;
    const F = bankFrame(ctx, site.s, site.side, d, baseY, 'channel');
    const b = builders(ctx, found.x, found.z);
    slab(b, F, 11.5, 11.5, Math.min(3.5, baseY - fp.bottom + 1.2));
    const k = site.scale;
    ancientCrane(
      { timber: b.timber, bronze: b.bronze, rust: b.rust, lime: b.lime, rope: b.rope },
      F,
      {
        b0: 2.3 * k, mastH: 21 * k, b1: 0.95 * k, jibLen: 24 * k, jibDrop: 5.5 * k, counterLen: 10 * k, wheelR: 3.7 * k,
        wheel: [-5.0 * k, 3.9 * k, 1.5 * k, 'x'], t: 0.5 * k, detail: lod === 2 ? 0.55 : 0.4, seed: site.seed, hook: true,
      },
    );
    // goods waiting under the hook: amphora rack and crates beside the bastion
    const cf = bankFrame(ctx, site.s, site.side, Math.max(1.5, d - 8.5 * k), baseY, 'channel');
    cargoPile(b, cf, site.seed, q.density);
  }

  // ───────────── dockyard on the right-hand quay plateau ─────────────
  const yardSide = 1 as const;
  /** Frame + builders at a flat spot at or beyond dMin of the bank at s (null when the plateau is not flat there). */
  const yard = (s: number, dMin: number, r: number): { F: LFrame; b: YardBuilders; fp: Footing } | null => {
    const site = findSite(ctx, s, yardSide, dMin, dMin + 24, r);
    if (!site) return null;
    return { F: bankFrame(ctx, s, yardSide, site.d, site.fp.top + 0.2, 'along'), b: builders(ctx, site.x, site.z), fp: site.fp };
  };
  const foot = (fp: Footing): number => Math.min(3.0, fp.top + 0.2 - fp.bottom + 1.0);

  const hullA = yard(2640, 22, 9);
  if (hullA) {
    slab(hullA.b, hullA.F, 10, 32, foot(hullA.fp));
    shipOnStocks(hullA.b, hullA.F, 28, 8.4, 5.2, 0.8, 11, det);
  }
  const dock = lod === 2 ? yard(2690, 20, 11) : null;
  if (dock) {
    const rim = 2.3;
    dryDock(dock.b, dock.F, 36, 12, rim, 5, det);
    slab(dock.b, dock.F, 17, 40, foot(dock.fp));
    const FI = new LFrame();
    FI.base.copy(dock.F.base).multiply(new THREE.Matrix4().makeTranslation(0, 0.1, 0.5)); // hull sits on the basin floor
    shipOnStocks(dock.b, FI, 26, 7.2, 4.8, 0.35, 12, det * 0.7);
  }
  // arcaded warehouses behind the yard, facing the channel
  for (const [s, dMin, L, W, H, seed] of ([[2616, 40, 26, 11, 6.2, 1], [2660, 42, 22, 10, 5.6, 2], [2606, 22, 24, 11, 6.0, 3]] as const).slice(0, lod === 2 ? 3 : lod === 1 ? 1 : 0)) {
    const y = yard(s, dMin, 7);
    if (!y) continue;
    slab(y.b, y.F, W + 1.2, L + 1.2, foot(y.fp));
    warehouse(y.b, y.F, L, W, H, seed);
  }
  // stoa along the quay edge
  {
    const y = lod === 2 ? yard(2602, 6, 6) : null;
    if (y) {
      slab(y.b, y.F, 8, 22, foot(y.fp));
      stoa(y.b, y.F, 20, 5, 3.4);
    }
  }
  // scattered cargo
  for (const [s, dMin, seed] of ([[2632, 8, 5], [2682, 8, 7], [2578, 6, 8]] as const).slice(0, lod === 2 ? 3 : lod === 1 ? 1 : 0)) {
    const y = yard(s, dMin, 4);
    if (!y) continue;
    slab(y.b, y.F, 7, 5, foot(y.fp));
    cargoPile(y.b, y.F, seed, q.density);
  }

  // ───────────── lighthouse on the right-hand quay bluff ─────────────
  {
    let lh: { s: number; site: NonNullable<ReturnType<typeof findSite>> } | null = null;
    for (const s of [2414, 2420, 2408, 2456, 2464, 2426]) {
      const site = findSite(ctx, s, 1, 7, 30, 6, 3.5);
      if (site) { lh = { s, site }; break; }
    }
    if (lh) {
      const { s, site } = lh;
      const F = bankFrame(ctx, s, 1, site.d, site.fp.top + 0.2, 'along');
      const b = builders(ctx, site.x, site.z);
      slab(b, F, 14, 14, foot(site.fp) + 0.5);
      const top = lighthouse(b, F, 36, det);
      ctx.lights.add({
        x: top.x, y: top.y, z: top.z, color: '#ffd89a', intensity: 1600, distance: 90, volumetric: 1, // sector:lights: lantern halo through the mist
        pulse: (t) => 0.55 + 0.45 * Math.pow(Math.max(0, Math.sin(t * 1.15)), 4),
      });
      const mk = (rotY: number): THREE.Group => {
        const pivot = new THREE.Group();
        pivot.position.copy(top);
        const beam = ctx.fx.beam({ radiusBottom: 0.5, radiusTop: 7, height: 120, color: '#ffe7b0', intensity: 0.7, flicker: 0.05 });
        beam.rotation.x = Math.PI / 2;
        beam.userData['nonSolid'] = true;
        pivot.add(beam);
        pivot.rotation.y = rotY;
        ctx.root.add(pivot);
        owned.object(pivot);
        return pivot;
      };
      beams.push({ pivot: mk(0), speed: 0.55 }, { pivot: mk(Math.PI), speed: 0.55 });
    }
  }

  const part: DynamicPart = {
    update(_dt, time) {
      for (let i = 0; i < beams.length; i++) beams[i]!.pivot.rotation.y = (i ? Math.PI : 0) + time * beams[i]!.speed;
    },
    dispose() { for (const b of beams) b.pivot.removeFromParent(); },
  };
  ctx.addDynamic(part);
}
