/**
 * THE NIGHT MARKET: the market viaduct, the spiral knot, the underpass and the market canals (main loop s 1914 to 3266).
 *
 * Below and around the raised channels the market carpet: awninged stalls and lantern strings on the ground, seen from the viaduct
 * and from the spiral, a few hundred of them. In the canals (narrow, low-rise, 30-36 m wide) the walls carry bamboo scaffolding,
 * stalls at the waterline under canvas awnings, shop windows and doors with shutters, blade signs, strings of lanterns across the
 * water, and laundry lines with fluttering cloth. All wall dressing is relief of at most 1.2 m on the wall plane; everything over
 * the water is 8 m or more up.
 */
import type { ClothPlacement } from '../kit/fx';
import type { SceneryModule } from '../kit/types';
import { createTrackSample } from '../../../core/types';
import { PAL, box, clearOf, crestAt, dressable, edgeAt, inRanges, lean, panel, pickTint, pointAt, type EdgePoint } from './kit';

/** Wall dressing of the canals: the underpass (past the viaduct's piers) and the market. */
export const CANAL_RANGES: ReadonlyArray<readonly [number, number]> = [[2470, 3266]];
const CANAL_WALL_STEP = 3.6;

export const buildKowloonMarket: SceneryModule = (ctx) => {
  const { kit, spline } = ctx;
  const clear = clearOf(ctx);
  const e = {} as EdgePoint;

  // ── the market carpet under the raised channels ──
  {
    const r = ctx.rng('kowloon:carpet');
    const sample = createTrackSample();
    const n = Math.round(260 * ctx.q.density);
    const awnings = ['canvasCyan', 'terracotta', 'canvasCyan', 'timber'] as const;
    const lanternCols = [PAL.lantern, PAL.amber, PAL.pink, PAL.sodium] as const;
    for (let i = 0, placed = 0; i < n * 6 && placed < n; i++) {
      const s = 1930 + r() * 640;
      const side: -1 | 1 = r() < 0.5 ? -1 : 1;
      spline.sampleAt(0, s, 0, sample);
      const out = sample.halfWidth + 8 + r() * 52;
      const x = sample.cx + sample.rx * side * out + (r() - 0.5) * 6; const z = sample.cz + sample.rz * side * out + (r() - 0.5) * 6;
      const g = ctx.ground.heightAt(x, z);
      if (g < -900 || g > 22) continue;
      if (clear.blocked(x, g + 3, z, 6)) continue;
      const yaw = r() * Math.PI;
      const col = lean(ctx, awnings[Math.floor(r() * awnings.length)]!);
      box(kit.surface(lean(ctx, 'timber'), x, z, false), x, g + 0.6, z, 1.6, 1.2, 2.6, yaw);
      box(kit.surface(col, x, z, false), x, g + 2.5, z, 2.6, 0.12, 3.4, yaw, 0.12, 0);
      const lc = lanternCols[Math.floor(r() * lanternCols.length)]!;
      for (let k = 0; k < 3; k++) kit.emissive(lc, 2.6, x, z).sphereAt(x + Math.cos(yaw) * (k - 1) * 0.9, g + 2.2, z - Math.sin(yaw) * (k - 1) * 0.9, 0.3, 0.36, 0.3, 6, 4);
      kit.emissive(pickTint(r()), 1.8, x, z).boxAt(x, g + 1.25, z, 1.4, 0.1, 0.1, yaw);
      placed++;
    }
  }

  // ── lantern strings and laundry across the canals ──
  const laundry: ClothPlacement[] = [];
  const lr = ctx.rng('kowloon:strings');
  const cols = [PAL.lantern, PAL.amber, PAL.pink, PAL.sodium] as const;
  let ki = 0;
  for (let s = 2480; s < 3260; s += 14, ki++) {
    const l = edgeAt(spline, s, -1, -0.5, {} as EdgePoint); const r = edgeAt(spline, s, 1, -0.5, {} as EdgePoint);
    if (!dressable(ctx, s, -1, true) || !dressable(ctx, s, 1, true)) continue;
    const dx = r.x - l.x; const dz = r.z - l.z; const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    const y = Math.max(l.water, r.water) + 8.5 + (ki % 3) * 0.7;
    // the string, sagging in three straight runs
    for (let k = 0; k < 3; k++) {
      const a = k / 3; const b = (k + 1) / 3;
      const sag = k === 1 ? 0.7 : 0.25;
      const px = l.x + dx * (a + b) / 2; const pz = l.z + dz * (a + b) / 2;
      box(kit.surface('rustSteel', px, pz, false), px, y - sag, pz, len / 3, 0.04, 0.04, yaw);
    }
    const n = 4 + Math.floor(lr() * 3);
    const colour = cols[ki % cols.length]!;
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const lx = l.x + dx * t; const lz = l.z + dz * t;
      const sag = 0.7 * Math.sin(t * Math.PI) ** 2;
      kit.emissive(colour, 2.8, lx, lz).sphereAt(lx, y - sag - 0.4, lz, 0.34, 0.42, 0.34, 6, 4);
    }
    // laundry: every third string, pegged cloth hanging from a second line
    if (ki % 3 === 1) {
      const m = 5 + Math.floor(lr() * 3);
      for (let k = 0; k < m; k++) {
        const t = (k + 0.7) / (m + 0.4);
        const lx = l.x + dx * t; const lz = l.z + dz * t;
        laundry.push({
          x: lx, y: y - 1.0, z: lz, yaw: yaw + Math.PI / 2, width: 1.1 + lr() * 0.5, height: 1.4 + lr(), colorA: lr() < 0.5 ? '#e8f4ff' : '#ff8fbf',
          colorB: lr() < 0.5 ? '#7fd8ff' : '#ffe9a0', stripes: 2 + Math.floor(lr() * 3), flutter: 0.6 + lr() * 0.5,
        });
      }
    }
  }
  if (laundry.length) {
    const mesh = ctx.fx.clothBatch(laundry);
    mesh.name = 'kowloon:laundry';
    ctx.root.add(mesh);
    ctx.addDynamic({ update() {}, dispose() { mesh.removeFromParent(); mesh.geometry.dispose(); } });
  }
  // strings across the viaduct and the spiral too
  for (let s = 1940; s < 2410; s += 52) {
    const l = edgeAt(spline, s, -1, -0.5, {} as EdgePoint); const r = edgeAt(spline, s, 1, -0.5, {} as EdgePoint);
    const dx = r.x - l.x; const dz = r.z - l.z; const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    const y = Math.max(l.water, r.water) + 9;
    const px = (l.x + r.x) / 2; const pz = (l.z + r.z) / 2;
    box(kit.surface('rustSteel', px, pz, false), px, y, pz, len, 0.05, 0.05, yaw);
    for (let k = 0; k < 6; k++) {
      const t = (k + 0.5) / 6;
      kit.emissive(cols[(k + Math.floor(s)) % cols.length]!, 2.8, px, pz).sphereAt(l.x + dx * t, y - 0.45, l.z + dz * t, 0.34, 0.42, 0.34, 6, 4);
    }
  }

  // ── the canal walls ──
  const r = ctx.rng('kowloon:canals');
  const canvas = ['canvasCyan', 'terracotta', 'canvasCyan', 'terracotta', 'timber'] as const;
  for (const side of [-1, 1] as const) {
    let scaffoldUntil = -1;
    for (let s = 2470; s < 3266; s += CANAL_WALL_STEP) {
      if (!inRanges(s, CANAL_RANGES)) continue;
      edgeAt(spline, s, side, -0.25, e);
      if (e.wall === 'soft' || !dressable(ctx, s, side, true) || clear.blocked(e.x, e.y + 2, e.z, 0.1, s)) continue;
      const fx = -side * Math.cos(e.yaw); const fz = side * Math.sin(e.yaw);
      const tx = -Math.sin(e.yaw); const tz = -Math.cos(e.yaw);
      const crest = crestAt(s);
      const wallH = crest - e.water;
      // shop windows, shutters and doors on three floors
      for (let row = 0; row < 3; row++) {
        const y = e.water + 3.0 + row * 3.8;
        if (y + 1.6 > crest - 1) break;
        const roll = r();
        if (roll < 0.5) panel(kit.emissive(pickTint(r() * 0.9), 1.4, e.x, e.z), e.x + tx * (r() - 0.5), y, e.z + tz * (r() - 0.5), tx, tz, 1.3, 1.5, fx, fz);
        else if (roll < 0.62) box(kit.surface(lean(ctx, 'timber'), e.x, e.z, false), e.x + fx * 0.3, y + 0.8, e.z + fz * 0.3, 0.5, 1.6, 1.4, e.yaw);
      }
      // bamboo scaffolding: runs of a few cells, poles and ledgers on the wall
      if (s > scaffoldUntil && r() < 0.07) scaffoldUntil = s + 10 + r() * 14;
      if (s <= scaffoldUntil) {
        const h = Math.min(13, wallH - 2);
        for (const off of [-1.3, 0, 1.3]) {
          kit.surface(lean(ctx, 'timber'), e.x, e.z, false).cylAt(e.x + tx * off + fx * 0.45, e.water - 0.3, e.z + tz * off + fz * 0.45, 0.05, 0.05, h, 4, 'none');
        }
        for (let k = 1; k <= 3; k++) {
          const yy = e.water + k * h / 3.5;
          box(kit.surface(lean(ctx, 'timber'), e.x, e.z, false), e.x + fx * 0.45, yy, e.z + fz * 0.45, 0.07, 0.07, CANAL_WALL_STEP + 0.2, e.yaw);
        }
        if (r() < 0.4) panel(kit.surface(lean(ctx, canvas[Math.floor(r() * canvas.length)]!), e.x, e.z, false), e.x + fx * 0.5, e.water + h * 0.35, e.z + fz * 0.5, tx, tz, CANAL_WALL_STEP, h * 0.4, fx, fz);
      } else if (r() < 0.11) {
        // a stall at the waterline: counter, awning, lanterns, a lit sign
        const kind = lean(ctx, canvas[Math.floor(r() * canvas.length)]!);
        box(kit.surface(lean(ctx, 'timber'), e.x, e.z, false), e.x + fx * 0.45, e.water + 0.5, e.z + fz * 0.45, 0.9, 1.5, 3.2, e.yaw);
        box(kit.surface(kind, e.x, e.z, false), e.x + fx * 0.6, e.water + 3.1, e.z + fz * 0.6, 1.2, 0.1, 3.8, e.yaw, 0, side * 0.35);
        for (let k = 0; k < 2; k++) kit.emissive(PAL.lantern, 2.8, e.x, e.z).sphereAt(e.x + fx * 0.5 + tx * (k - 0.5) * 1.6, e.water + 2.4, e.z + fz * 0.5 + tz * (k - 0.5) * 1.6, 0.26, 0.32, 0.26, 6, 4);
        box(kit.emissive(pickTint(r()), 2.2, e.x, e.z), e.x + fx * 0.52, e.water + 1.4, e.z + fz * 0.52, 0.1, 0.35, 2.2, e.yaw);
      }
      // a small blade sign over the water
      if (r() < 0.085) {
        const cx = e.x + fx * 1.0; const cz = e.z + fz * 1.0;
        const h = 2 + r() * 2;
        const y0 = e.water + 8 + r() * 3;
        const col = [PAL.pink, PAL.cyan, PAL.amber, PAL.green][Math.floor(r() * 4)]!;
        box(kit.emissive(col, 2.6, cx, cz), cx, y0 + h / 2, cz, 1.4, h, 0.14, e.yaw);
        box(kit.emissive(PAL.ice, 3.2, cx, cz), cx, y0 + h / 2, cz, 0.7, h * 0.5, 0.22, e.yaw);
      }
    }
  }

  // ── under the arcade vault: pink ribs and a row of lanterns ──
  const arcade = ctx.terrain.tunnels.find((t) => t.def.branch === 0 && t.def.s0 >= 2540 && t.def.s0 <= 2560);
  if (arcade) {
    for (let s = arcade.def.s0 + 6; s < arcade.def.s1 - 4; s += 12) {
      for (const u of [-6, 0, 6]) {
        const roof = arcade.roofHeightAt(s, u);
        const p = pointAt(spline, s, u, Math.min(roof - 1.4, 13));
        kit.emissive(cols[(Math.floor(s / 12) + u + 6) % cols.length]!, 2.8, p.x, p.z).sphereAt(p.x, p.y, p.z, 0.4, 0.5, 0.4, 6, 4);
      }
    }
  }
};
