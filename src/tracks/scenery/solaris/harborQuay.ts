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
import { bankFrame, bankPoint, footing, probeBank } from './harborSites';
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

export const DBG: string[] = [];
const tc = (b: YardBuilders): number => b.timber.triangleCount + b.bronze.triangleCount + b.brass.triangleCount + b.rust.triangleCount + b.lime.triangleCount + b.plaster.triangleCount + b.terra.triangleCount + b.dark.triangleCount + b.rope.triangleCount + b.glow.triangleCount;
export function buildQuay(ctx: BuildContext, owned: Owned): void {
  const q = ctx.q;
  const det = Math.max(0.6, q.detail);
  const beams: Array<{ pivot: THREE.Group; speed: number }> = [];

  // ───────────── cranes on bastions along the rim ─────────────
  const craneSites: Array<{ s: number; side: 1 | -1; seed: number; scale: number }> = [
    { s: 2516, side: 1, seed: 1, scale: 1.0 },
    { s: 2578, side: 1, seed: 2, scale: 0.95 },
    { s: 2640, side: 1, seed: 3, scale: 1.0 },
  ];
  for (const site of craneSites) {
    const bank = probeBank(ctx, site.s, site.side);
    const d = bank.rimD + 5.5;
    const p = bankPoint(ctx, site.s, site.side, d);
    const fp = footing(ctx, p.x, p.z, 8);
    const baseY = fp.top + 0.35;
    const F = bankFrame(ctx, site.s, site.side, d, baseY, 'channel');
    const b = builders(ctx, p.x, p.z);
    slab(b, F, 11.5, 11.5, baseY - fp.bottom + 1.8);
    const k = site.scale;
    const t0 = tc(b);
    ancientCrane(
      { timber: b.timber, bronze: b.bronze, rust: b.rust, lime: b.lime, rope: b.rope },
      F,
      {
        b0: 2.3 * k, mastH: 21 * k, b1: 0.95 * k, jibLen: 24 * k, jibDrop: 5.5 * k, counterLen: 10 * k, wheelR: 3.7 * k,
        wheel: [-5.0 * k, 3.9 * k, 1.5 * k, 'x'], t: 0.5 * k, detail: 0.55, seed: site.seed, hook: true,
      },
    );
    // goods waiting under the hook: amphora rack and crates beside the bastion
    DBG.push(`crane ${tc(b) - t0}`);
    const t1 = tc(b);
    const cf = bankFrame(ctx, site.s, site.side, d - 8.5 * k, baseY, 'channel');
    cargoPile(b, cf, site.seed, q.density);
    DBG.push(`pile ${tc(b) - t1}`);
  }

  // ───────────── dockyard on the right-hand plateau ─────────────
  const yardSide = 1 as const;
  const at = (s: number, dd: number): { F: ReturnType<typeof bankFrame>; b: YardBuilders; fp: ReturnType<typeof footing>; x: number; z: number } => {
    const bank = probeBank(ctx, s, yardSide);
    const d = bank.rimD + dd;
    const p = bankPoint(ctx, s, yardSide, d);
    const fp = footing(ctx, p.x, p.z, 10);
    return { F: bankFrame(ctx, s, yardSide, d, fp.top + 0.2, 'along'), b: builders(ctx, p.x, p.z), fp, x: p.x, z: p.z };
  };

  // hull A on stocks (planked bow to stern) with scaffolding
  {
    const { F, b, fp } = at(2538, 20);
    slab(b, F, 10, 32, fp.top + 0.2 - fp.bottom + 1.5);
    const t0 = tc(b);
    shipOnStocks(b, F, 28, 8.4, 5.2, 0.8, 11, det);
    DBG.push(`hullA ${tc(b) - t0}`);
  }
  // dry dock with a hull in its basin
  {
    const { F, b, fp } = at(2588, 21);
    const rim = 2.3;
    const t0 = tc(b);
    dryDock(b, F, 36, 12, rim, 5, det);
    DBG.push(`drydock ${tc(b) - t0}`);
    slab(b, F, 17, 40, fp.top + 0.2 - fp.bottom + 1.2);
    const FI = new LFrame();
    FI.base.copy(F.base).multiply(new THREE.Matrix4().makeTranslation(0, 0.1, 0.5)); // hull sits on the basin floor
    shipOnStocks(b, FI, 26, 7.2, 4.8, 0.35, 12, det * 0.7);
  }
  // arcaded warehouses behind the yard, facing the channel
  for (const [s, dd, L, W, H, seed] of [[2512, 31, 26, 11, 6.2, 1], [2560, 36, 22, 10, 5.6, 2], [2626, 31, 24, 11, 6.0, 3]] as const) {
    const { F, b, fp } = at(s, dd);
    slab(b, F, W + 1.2, L + 1.2, fp.top + 0.2 - fp.bottom + 1.2);
    const t0 = tc(b);
    warehouse(b, F, L, W, H, seed);
    DBG.push(`warehouse ${tc(b) - t0}`);
  }
  // stoa along the rim between the cranes
  {
    const { F, b, fp } = at(2640, 12);
    slab(b, F, 8, 22, fp.top + 0.2 - fp.bottom + 1.2);
    stoa(b, F, 20, 5, 3.4);
  }
  // scattered cargo
  for (const [s, dd, seed] of [[2528, 11, 5], [2600, 33, 7], [2650, 26, 8]] as const) {
    const { F, b, fp } = at(s, dd);
    slab(b, F, 7, 5, fp.top + 0.2 - fp.bottom + 0.8);
    cargoPile(b, F, seed, q.density);
  }

  // ───────────── lighthouse on the rim ─────────────
  {
    const { F, b, fp, x, z } = at(2486, 3.5);
    slab(b, F, 14, 14, fp.top + 0.2 - fp.bottom + 2.2);
    const t0 = tc(b);
    const top = lighthouse(b, F, 36, det);
    DBG.push(`lighthouse ${tc(b) - t0}`);
    ctx.lights.add({
      x: top.x, y: top.y, z: top.z, color: '#ffd89a', intensity: 1600, distance: 90,
      pulse: (t) => 0.55 + 0.45 * Math.pow(Math.max(0, Math.sin(t * 1.15)), 4),
    });
    const mk = (rotY: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.copy(top);
      const beam = ctx.fx.beam({ radiusBottom: 0.5, radiusTop: 7, height: 120, color: '#ffe7b0', intensity: 0.9, flicker: 0.05 });
      beam.rotation.x = Math.PI / 2;
      beam.userData['nonSolid'] = true;
      pivot.add(beam);
      pivot.rotation.y = rotY;
      ctx.root.add(pivot);
      owned.object(pivot);
      return pivot;
    };
    beams.push({ pivot: mk(0), speed: 0.55 }, { pivot: mk(Math.PI), speed: 0.55 });
    void x; void z;
  }

  const part: DynamicPart = {
    update(_dt, time) {
      for (let i = 0; i < beams.length; i++) beams[i]!.pivot.rotation.y = (i ? Math.PI : 0) + time * beams[i]!.speed;
    },
    dispose() { for (const b of beams) b.pivot.removeFromParent(); },
  };
  ctx.addDynamic(part);
}
