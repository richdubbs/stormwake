/** Man-made surfaces: brutalist concrete, riveted steel, dock timber, plaster, roof tiles, bronze. */
import { abs, clamp, float, floor, fract, length, max, min, mix, mod, sin, sqrt, step, vec2 } from 'three/tsl';
import { fbmT, noiseT, ridgedT, warpT, worleyT, type V3 } from '../noise';
import { cellIndex, col, edge01, fall, rand2, ramp, rise, tint, type SurfaceRecipe } from '../recipeKit';


// ───────────────────────── Weathered brutalist poured concrete (6 m tile) ─────────────────────────

export const concrete: SurfaceRecipe = (st) => {
  const TILE = 6.0;
  const px = st.x.mul(2).toVar(); // two 3 m formwork panels across
  const py = st.y.mul(4).toVar(); // four 1.5 m lifts up
  const ix = cellIndex(px, 2).toVar();
  const iy = cellIndex(py, 4).toVar();
  const panel = rand2(ix, iy, 2, 4, 201).toVar();
  const fx = fract(px).toVar();
  const fy = fract(py).toVar();
  const wob = fbmT(st, 24, 24, 4, 202).toVar();
  // Metres to the nearest formwork seam.
  const seamX = edge01(px).mul(3.0);
  const seamY = edge01(py).mul(1.5);
  const seam = fall(0.004, 0.014, min(seamX, seamY).add(wob.mul(0.005))).toVar();
  const lipRow = fall(0.0, 0.05, fy.mul(1.5)); // proud lip where the pour below squeezed out
  // One deep expansion joint per tile.
  const joint = fall(0.018, 0.03, edge01(st.x).mul(TILE).add(wob.mul(0.006))).toVar();

  // Form-tie holes: four per panel.
  const tx = min(abs(fx.sub(0.17)), abs(fx.sub(0.83))).mul(3.0);
  const ty = min(abs(fy.sub(0.24)), abs(fy.sub(0.76))).mul(1.5);
  const tieD = length(vec2(tx, ty)).toVar();
  const tie = fall(0.03, 0.042, tieD).toVar();
  const tieRing = fall(0.042, 0.058, tieD).sub(tie).toVar();

  // Some panels were cast against rough boards.
  const boarded = step(0.58, panel.y).toVar();
  const board = st.y.mul(40).toVar();
  const boardId = cellIndex(board, 40).toVar();
  const boardRand = rand2(float(0), boardId, 1, 40, 203).toVar();
  const boardGap = fall(0.015, 0.07, edge01(board)).mul(boarded).toVar();
  const woodPrint = noiseT(st.add(vec2(boardRand.x, 0)), 7, 150, 204).mul(boarded).toVar();

  const mottle = fbmT(st, 5, 5, 6, 205, 0.58).toVar();
  const mottle2 = fbmT(st, 14, 14, 5, 206, 0.6).toVar();
  const grain = noiseT(st, 260, 260, 207).toVar();
  const aggW = worleyT(st, 120, 120, 208).toVar();
  const agg = fall(0.2, 0.36, aggW.x).mul(step(0.7, aggW.z)).toVar();
  const holeW = worleyT(warpT(st, 30, 2, 209, 0.01), 52, 52, 210).toVar();
  const bugHole = fall(0.07, 0.2, holeW.x).mul(step(0.8, holeW.z)).mul(rise(-0.2, 0.2, mottle2)).toVar();
  const crackW = worleyT(warpT(st, 8, 4, 211, 0.05), 5, 4, 212).toVar();
  const crack = fall(0.0, 0.014, crackW.y.sub(crackW.x)).mul(rise(0.04, 0.28, fbmT(st, 3, 3, 3, 213))).toVar();

  // ── Water staining. Streaks start at a lift seam (top of each panel) and run downward. ──
  const below = fy.oneMinus().toVar(); // 0 just under the seam above, 1 at the bottom of the lift
  const jitterX = noiseT(st, 20, 20, 214).mul(0.004);
  const sx = st.x.add(jitterX).toVar();
  const strandA = fbmT(vec2(sx, st.y), 46, 3, 4, 215, 0.55).toVar();
  const strandB = fbmT(vec2(sx, st.y), 110, 5, 3, 216, 0.55).toVar();
  const source = rise(-0.12, 0.32, noiseT(vec2(st.x, iy.add(0.5).div(4)), 11, 4, 217)).toVar();
  const reach = noiseT(vec2(st.x, iy.add(0.5).div(4)), 23, 4, 218).mul(0.9).add(1.1);
  const runDown = clamp(float(1).sub(below.div(reach)), 0, 1).toVar();
  const lift = rise(0.0, 0.035, below);
  const drip = rise(-0.04, 0.36, strandA.add(strandB.mul(0.5))).mul(runDown).mul(source).mul(lift).toVar();
  const longStreak = rise(0.1, 0.42, fbmT(vec2(sx, st.y), 27, 1, 4, 219))
    .mul(rise(-0.15, 0.3, fbmT(st, 6, 2, 3, 220))).toVar();
  const calcite = rise(0.2, 0.46, fbmT(vec2(sx, st.y), 64, 4, 3, 221))
    .mul(clamp(float(1).sub(below.mul(1.7)), 0, 1)).mul(rise(0.05, 0.3, noiseT(vec2(st.x, iy.add(0.5).div(4)), 9, 4, 222)));
  // Rust bleeding from a few tie holes.
  const tieCol = floor(px.mul(2)).toVar();
  const tieRustOn = step(0.7, rand2(tieCol, floor(py.mul(2)), 4, 8, 223).x);
  const underTie = fract(py.mul(2)).toVar();
  const tieStreakX = fall(0.012, 0.075, tx.add(noiseT(st, 40, 90, 224).mul(0.025)));
  const hole2 = step(underTie, 0.52);
  const rustBleed = tieStreakX.mul(hole2).mul(tieRustOn).mul(rise(0.0, 0.52, underTie)).toVar();
  const efflor = rise(0.12, 0.4, fbmT(st, 7, 5, 5, 225, 0.62)).mul(fall(0.0, 0.5, below).add(0.25));
  const damp = rise(0.1, 0.34, fbmT(st, 3, 4, 5, 226, 0.6)).toVar();

  let albedo: V3 = col(0x93928b);
  albedo = albedo.mul(panel.x.mul(0.2).add(0.9));
  albedo = tint(albedo, 0x7b7a73, rise(-0.05, 0.4, mottle).mul(0.7));
  albedo = tint(albedo, 0xaaa89e, rise(0.0, 0.4, mottle.negate()).mul(0.6));
  albedo = tint(albedo, 0x8d8474, rise(0.1, 0.4, mottle2).mul(0.45));
  albedo = albedo.mul(woodPrint.mul(0.13).add(1.0)).mul(boarded.mul(boardRand.y.sub(0.5)).mul(0.12).add(1.0));
  albedo = albedo.mul(grain.mul(0.1).add(1.0));
  albedo = tint(albedo, ramp(aggW.w, [0x4f4c45, 0x6e675c, 0xbbb6a8], 0.2), agg.mul(0.65));
  albedo = tint(albedo, 0xbcbbb0, efflor.mul(0.5));
  albedo = tint(albedo, 0x484c42, drip.mul(0.82));
  albedo = tint(albedo, 0x565850, longStreak.mul(0.6));
  albedo = tint(albedo, 0x4c514a, damp.mul(0.5));
  albedo = tint(albedo, 0xc4c3b7, calcite.mul(0.55));
  albedo = tint(albedo, 0x7d4d2b, rustBleed.mul(0.75));
  albedo = tint(albedo, 0x3b3a35, max(seam.mul(0.7), boardGap.mul(0.45)));
  albedo = tint(albedo, 0x33322e, max(tie.mul(0.85), bugHole.mul(0.75)));
  albedo = tint(albedo, 0xaaa79b, tieRing.mul(0.4));
  albedo = tint(albedo, 0x222321, joint.mul(0.9));
  albedo = tint(albedo, 0x3a3833, crack.mul(0.7));

  const height = clamp(
    float(0.62)
      .add(panel.y.sub(0.5).mul(0.08))
      .add(lipRow.mul(0.1))
      .add(mottle.mul(0.05))
      .add(mottle2.mul(0.035))
      .add(woodPrint.mul(0.035))
      .add(boarded.mul(boardRand.x.sub(0.5)).mul(0.06))
      .add(grain.mul(0.018))
      .add(agg.mul(0.02))
      .add(calcite.mul(0.04))
      .sub(seam.mul(0.14))
      .sub(boardGap.mul(0.06))
      .sub(tie.mul(0.4))
      .sub(bugHole.mul(0.18))
      .sub(crack.mul(0.13))
      .sub(joint.mul(0.55)),
    0, 1,
  );
  const rough = clamp(
    float(0.83).add(mottle2.mul(0.1)).sub(drip.mul(0.2)).sub(damp.mul(0.3)).sub(longStreak.mul(0.12))
      .add(efflor.mul(0.08)),
    0.42, 0.97,
  );
  return { albedo, rough, height, ao: float(1).sub(tie.mul(0.35)).sub(joint.mul(0.45)) };
};

// ───────────────────────── Oxidised riveted steel plate (4 m tile) ─────────────────────────

export const rustSteel: SurfaceRecipe = (st) => {
  const ry = st.y.mul(4).toVar(); // 1 m courses
  const row = cellIndex(ry, 4).toVar();
  const shift = mod(row, 2.0).mul(0.5);
  const bx = st.x.mul(2).add(shift).toVar(); // 2 m plates
  const bid = cellIndex(bx, 2).toVar();
  const plate = rand2(bid, row, 2, 4, 231).toVar();
  const fy = fract(ry).toVar();
  const dxm = edge01(bx).mul(2.0).toVar(); // metres to vertical plate edge
  const dym = edge01(ry).mul(1.0).toVar();
  const edgeM = min(dxm, dym).toVar();
  const gap = fall(0.004, 0.009, edgeM).toVar();
  // Each course laps over the one below: a step in height along the horizontal seam.
  const lap = fall(0.0, 0.1, fy);

  // Rivet rows 6 cm inside each edge, one rivet every 12.5 cm.
  const RIV_R = 0.021;
  const hx = edge01(st.x.mul(32).add(0.5)).div(32).mul(4.0); // metres to nearest rivet column
  const dH = length(vec2(hx, dym.sub(0.065))).toVar();
  const vy = edge01(st.y.mul(32)).div(32).mul(4.0);
  const dV = length(vec2(dxm.sub(0.065), vy)).toVar();
  const rivD = min(dH, dV).toVar();
  const rivet = fall(RIV_R * 0.9, RIV_R, rivD).toVar();
  const dome = sqrt(max(float(1).sub(rivD.div(RIV_R).mul(rivD.div(RIV_R))), 0)).mul(rivet).toVar();
  const halo = fall(RIV_R, RIV_R * 2.2, rivD).mul(rivet.oneMinus()).toVar();

  const w = warpT(st, 6, 4, 232, 0.05).toVar();
  const big = fbmT(w, 4, 4, 6, 233, 0.62).toVar();
  const med = fbmT(w, 13, 13, 5, 234, 0.6).toVar();
  const fine = fbmT(st, 64, 64, 4, 235, 0.6).toVar();
  const grain = noiseT(st, 250, 250, 236).toVar();
  const pitW = worleyT(warpT(st, 30, 2, 237, 0.01), 70, 70, 238).toVar();
  // Rust seeds at seams, around rivets and wherever the paint failed first.
  const nearSeam = fall(0.0, 0.16, edgeM);
  const bias = big.add(med.mul(0.55)).add(nearSeam.mul(0.26)).add(halo.mul(0.22)).add(plate.x.sub(0.5).mul(0.22));
  const rustAmt = rise(-0.06, 0.2, bias.add(fine.mul(0.22))).toVar();
  const heavy = rise(0.18, 0.42, bias.add(fine.mul(0.3))).toVar();
  // Brown run-off streaking down from seams and rivets.
  const strand = fbmT(vec2(st.x.add(noiseT(st, 30, 30, 239).mul(0.003)), st.y), 70, 4, 4, 240, 0.55);
  const runoff = rise(0.0, 0.36, strand).mul(fall(0.12, 1.0, fy.oneMinus())).mul(rise(-0.2, 0.25, noiseT(st, 14, 8, 241))).toVar();
  const scratchW = noiseT(vec2(st.x.add(st.y.mul(3.0)), st.y), 11, 170, 242);
  const scratch = rise(0.55, 0.72, scratchW).mul(rise(0.14, 0.4, noiseT(st, 7, 7, 243))).toVar();
  const pits = fall(0.1, 0.3, pitW.x).mul(step(0.6, pitW.z)).mul(rustAmt).toVar();
  const flake = rise(0.14, 0.17, med.add(fine.mul(0.25))).mul(heavy).toVar();

  // Mill-scale / old coating: cool slate blue-grey with plate-to-plate variation.
  let steel: V3 = ramp(plate.y, [0x4b535a, 0x59636a, 0x414850, 0x545b5c], 0.2);
  steel = tint(steel, 0x6d777d, rise(0.0, 0.4, fbmT(st, 9, 9, 4, 244)).mul(0.5));
  steel = tint(steel, 0x2f353b, rise(0.05, 0.4, fbmT(st, 18, 18, 4, 245)).mul(0.55));
  steel = tint(steel, 0x8f979b, scratch.mul(0.45));
  let rust: V3 = ramp(clamp(med.mul(1.4).add(0.5), 0, 0.999), [0x44241a, 0x6c3118, 0x8b411b, 0x5a2b18], 0.8);
  rust = tint(rust, 0xb4601f, rise(0.06, 0.34, fbmT(st, 22, 22, 4, 246)).mul(0.8));
  rust = tint(rust, 0xc98c48, rise(0.2, 0.46, fbmT(st, 46, 46, 3, 247)).mul(0.7));
  rust = tint(rust, 0x2a1710, heavy.mul(rise(0.0, 0.35, big.negate().add(fine))).mul(0.75));
  rust = rust.mul(grain.mul(0.18).add(1.0));
  let albedo: V3 = mix(steel, rust, rustAmt) as V3;
  albedo = tint(albedo, 0x7a3c17, runoff.mul(0.62));
  albedo = tint(albedo, 0x1f120c, pits.mul(0.7));
  albedo = tint(albedo, 0x9a5524, flake.mul(0.35));
  albedo = tint(albedo, 0x6e7478, rivet.mul(rustAmt.oneMinus()).mul(0.5));
  albedo = tint(albedo, 0x2b1a11, halo.mul(rustAmt).mul(0.55));
  albedo = tint(albedo, 0x16100d, gap.mul(0.9));
  albedo = albedo.mul(grain.mul(0.07).add(1.0));

  const height = clamp(
    float(0.38).add(plate.x.sub(0.5).mul(0.05)).add(lap.mul(0.16)).add(dome.mul(0.46))
      .sub(gap.mul(0.3)).add(rustAmt.mul(fine.mul(0.1).add(grain.mul(0.04))))
      .sub(pits.mul(0.12)).add(flake.mul(0.07)).add(med.mul(0.025)).sub(scratch.mul(0.015)),
    0, 1,
  );
  const clean = rustAmt.oneMinus().mul(gap.oneMinus()).mul(runoff.mul(0.65).oneMinus()).toVar();
  const metal = clamp(clean.mul(0.82).add(scratch.mul(0.15)).add(0.06), 0, 1);
  const rough = clamp(
    mix(float(0.86).add(fine.mul(0.12)), float(0.43).add(med.mul(0.16)), clean).sub(scratch.mul(0.18)),
    0.24, 0.97,
  );
  return { albedo, rough, height, metal, ao: float(1).sub(halo.mul(0.25)).sub(gap.mul(0.3)) };
};

// ───────────────────────── Weathered dock timber (3 m tile, 25 cm planks) ─────────────────────────

export const timber: SurfaceRecipe = (st) => {
  const PLANKS = 12;
  const py = st.y.mul(PLANKS).toVar();
  const row = cellIndex(py, PLANKS).toVar();
  const rr = rand2(float(0), row, 1, PLANKS, 251).toVar();
  const bx = st.x.add(rr.x).toVar(); // one 3 m board per course, staggered butt joints
  const bid = cellIndex(bx, 1).toVar();
  const board = rand2(bid, row, 1, PLANKS, 252).toVar();
  const board2 = rand2(bid, row, 1, PLANKS, 253).toVar();
  const fy = fract(py).toVar();
  const endDist = edge01(bx).mul(3.0).toVar(); // metres to butt joint
  const sideDist = edge01(py).mul(0.25).add(noiseT(st, 14, 40, 254).mul(0.0022)).toVar();
  const gap = max(fall(0.0035, 0.0075, sideDist), fall(0.003, 0.007, endDist)).toVar();
  const roundEdge = rise(0.0, 0.03, min(sideDist, endDist)).toVar();

  // Board-local coordinates for grain (offsets keep the tile periodic).
  const q = st.add(vec2(board.x.mul(3.0), board.y.mul(2.0))).toVar();
  const bend = fbmT(q, 3, 14, 4, 255).toVar();
  // Knots bend the grain around themselves.
  const knotW = worleyT(q, 4, 16, 256, 0.7).toVar();
  const knotOn = step(0.74, knotW.z).toVar();
  const knotD = knotW.x.toVar();
  const knot = fall(0.07, 0.15, knotD).mul(knotOn).toVar();
  const swirl = fall(0.1, 0.6, knotD).mul(knotOn).toVar();
  const phase = fy.mul(board2.x.mul(5).add(6)).add(bend.mul(3.1)).add(swirl.mul(2.4)).add(board2.y.mul(8)).toVar();
  const ringSaw = fract(phase).toVar();
  const latewood = rise(0.62, 0.9, ringSaw).mul(fall(0.9, 1.0, ringSaw)).toVar();
  const fibre = noiseT(q, 9, 230, 257).toVar();
  const fibre2 = noiseT(q, 26, 420, 258).toVar();
  const split = rise(0.9, 0.975, ridgedT(vec2(q.x, q.y.add(bend.mul(0.006))), 3, 70, 2, 259))
    .mul(rise(-0.05, 0.25, noiseT(q, 5, 12, 260))).toVar();
  const weather = fbmT(st, 5, 7, 5, 261, 0.6).toVar();
  const silver = clamp(rise(-0.25, 0.3, weather.add(board.x.sub(0.5).mul(0.55))), 0, 1).toVar();

  const wood: V3 = ramp(board.y, [0x7c5636, 0x946a43, 0x5f412b, 0x8a6a4a, 0x6e5238], 0.2);
  const grey: V3 = ramp(board2.y, [0x948b7d, 0xa79e8f, 0x7f776b, 0x8d887e], 0.2);
  let albedo: V3 = mix(wood, grey, silver.mul(0.82)) as V3;
  albedo = tint(albedo, 0x3a281a, latewood.mul(0.55).mul(silver.mul(0.35).oneMinus()));
  albedo = albedo.mul(fibre.mul(0.2).add(1.0)).mul(fibre2.mul(0.13).add(1.0)).mul(bend.mul(0.12).add(1.0));
  albedo = tint(albedo, 0x2e1f14, knot.mul(0.85));
  albedo = tint(albedo, 0x4a3220, swirl.mul(sin(knotD.mul(70)).mul(0.5).add(0.5)).mul(0.35));
  albedo = tint(albedo, 0x2a2018, split.mul(0.8));
  // Tide grime, algae and salt bloom.
  albedo = tint(albedo, 0x3c3a28, rise(0.1, 0.4, fbmT(st, 4, 6, 5, 262, 0.6)).mul(0.5));
  albedo = tint(albedo, 0xb9b3a2, rise(0.2, 0.48, fbmT(st, 18, 30, 4, 263, 0.6)).mul(silver).mul(0.45));
  // Two iron nails near each board end, each with a rust halo.
  const nx = endDist.sub(0.07);
  const ny = min(abs(fy.sub(0.26)), abs(fy.sub(0.74))).mul(0.25);
  const nailD = length(vec2(nx, ny)).toVar();
  const nail = fall(0.0105, 0.0135, nailD).toVar();
  const nailRust = fall(0.013, 0.06, nailD.add(noiseT(st, 90, 90, 264).mul(0.012))).mul(nail.oneMinus()).toVar();
  albedo = tint(albedo, 0x6a3517, nailRust.mul(0.7));
  albedo = tint(albedo, 0x3d332c, nail);
  albedo = tint(albedo, 0x17110c, gap.mul(0.92));

  const height = clamp(
    float(0.32).add(roundEdge.mul(0.32)).add(board.y.sub(0.5).mul(0.16)).sub(latewood.mul(0.07).mul(silver.add(0.3)))
      .add(fibre.mul(0.05)).add(fibre2.mul(0.025)).sub(split.mul(0.22)).add(knot.mul(0.07))
      .add(nail.mul(0.09)).sub(gap.mul(0.45)).add(bend.mul(0.05)),
    0, 1,
  );
  const rough = clamp(mix(float(0.78).add(fibre.mul(0.12)).add(silver.mul(0.08)), float(0.55), nail), 0.4, 0.97);
  return { albedo, rough, height, metal: nail.mul(0.6), ao: float(1).sub(gap.mul(0.35)) };
};

// ───────────────────────── Whitewashed lime plaster (3 m tile) ─────────────────────────

export const plaster: SurfaceRecipe = (st) => {
  const w = warpT(st, 5, 4, 271, 0.07).toVar();
  const trowel = fbmT(vec2(w.x, w.y), 7, 11, 4, 272, 0.55).toVar();
  const sweep = noiseT(warpT(st, 4, 3, 273, 0.12), 6, 24, 274).toVar();
  const fine = fbmT(st, 56, 56, 4, 275, 0.62).toVar();
  const grain = noiseT(st, 220, 220, 276).toVar();
  const crackW = worleyT(warpT(st, 9, 4, 277, 0.045), 6, 6, 278).toVar();
  const crack = fall(0.0, 0.012, crackW.y.sub(crackW.x)).mul(rise(0.08, 0.32, fbmT(st, 3, 3, 3, 279))).toVar();
  // Rare patches where the render has fallen away to the warm stone beneath.
  const spall = fbmT(warpT(st, 12, 3, 280, 0.03), 3, 3, 5, 281, 0.62).toVar();
  const bare = rise(0.43, 0.445, spall).toVar();
  const bareRim = rise(0.4, 0.43, spall).sub(bare).toVar();
  const stoneW = worleyT(warpT(st, 20, 2, 282, 0.012), 14, 22, 283).toVar();
  const stoneEdge = rise(0.03, 0.12, stoneW.y.sub(stoneW.x));

  let albedo: V3 = col(0xe8e0ce);
  albedo = tint(albedo, 0xf7f3e9, rise(-0.1, 0.35, trowel).mul(0.85));
  albedo = tint(albedo, 0xd5c6a8, rise(0.0, 0.42, fbmT(st, 4, 4, 5, 284, 0.6)).mul(0.7));
  // Overlapping trowel passes leave faintly darker arcs.
  albedo = albedo.mul(sweep.mul(0.07).add(1.0));
  const streak = rise(0.12, 0.46, fbmT(st, 30, 2, 4, 285)).mul(rise(-0.05, 0.3, fbmT(st, 4, 3, 3, 286)));
  albedo = tint(albedo, 0xb9ac90, streak.mul(0.5));
  albedo = albedo.mul(grain.mul(0.045).add(1.0));
  albedo = tint(albedo, 0x9d917a, crack.mul(0.75));
  const stone = tint(ramp(stoneW.w, [0xb49a75, 0xa2865f, 0xc3ad8a], 0.3), 0x8a7a62, stoneEdge.oneMinus()).mul(fine.mul(0.3).add(1.0));
  albedo = mix(albedo, stone, bare) as V3;
  albedo = tint(albedo, 0xd8ccb3, bareRim.mul(0.5));

  const height = clamp(
    float(0.66).add(trowel.mul(0.16)).add(sweep.mul(0.05)).add(fine.mul(0.06)).add(grain.mul(0.025))
      .sub(crack.mul(0.18)).add(bareRim.mul(0.07))
      .sub(bare.mul(float(0.36).sub(stoneEdge.mul(0.14)).sub(fine.mul(0.12)))),
    0, 1,
  );
  return { albedo, rough: clamp(float(0.9).add(fine.mul(0.07)), 0.78, 0.98), height };
};

// ───────────────────────── Terracotta barrel roof tiles (2 m tile) ─────────────────────────

export const terracotta: SurfaceRecipe = (st) => {
  const COLS = 10;
  const ROWS = 6;
  const wob = noiseT(st, 12, 12, 291).toVar();
  const cx = st.x.mul(COLS).add(wob.mul(0.04)).toVar();
  const colId = cellIndex(cx, COLS).toVar();
  const colRand = rand2(colId, float(0), COLS, 1, 292).toVar();
  const cy = st.y.mul(ROWS).add(colRand.x.mul(0.16)).add(noiseT(st, 18, 9, 293).mul(0.025)).toVar();
  const rowId = cellIndex(cy, ROWS).toVar();
  const tile = rand2(colId, rowId, COLS, ROWS, 294).toVar();
  const tile2 = rand2(colId, rowId, COLS, ROWS, 295).toVar();
  const fx = fract(cx).toVar();
  const fy = fract(cy).toVar();
  // Convex cover tile across the column, tapering slightly toward its top.
  const half = float(0.43).sub(fy.mul(0.05));
  const across = fx.sub(0.5).div(half).toVar();
  const inTile = fall(0.94, 1.02, abs(across)).toVar();
  const barrel = sqrt(max(float(1).sub(across.mul(across)), 0)).toVar();
  // The lower lip (fy ~ 0) sits proud, overlapping the tile below it.
  const overlap = fy.oneMinus().toVar();
  const lipShadow = rise(0.86, 0.99, fy).toVar(); // just under the next tile up
  const lipEdge = fall(0.015, 0.055, fy).toVar();
  const fine = fbmT(st, 48, 48, 4, 296, 0.62).toVar();
  const grain = noiseT(st, 200, 200, 297).toVar();

  let albedo: V3 = ramp(tile.x, [0xb65b36, 0xc77146, 0x9d4a2d, 0xca8656, 0xa75b3f, 0xb96a3a, 0x83402a], 0.15);
  albedo = tint(albedo, 0xd79a6c, rise(0.05, 0.4, fbmT(st, 8, 8, 5, 298)).mul(0.5));
  albedo = tint(albedo, 0x6e3524, rise(0.08, 0.42, fbmT(st, 14, 10, 5, 299)).mul(0.55));
  albedo = albedo.mul(grain.mul(0.14).add(1.0)).mul(tile.y.mul(0.14).add(0.93));
  // Lichen blotches and black mould in the pans.
  const lichenW = worleyT(warpT(st, 30, 3, 300, 0.015), 26, 26, 301).toVar();
  const lichen = fall(0.14, 0.4, lichenW.x.add(fine.mul(0.45))).mul(step(0.8, lichenW.z)).mul(step(0.45, tile2.x));
  albedo = tint(albedo, ramp(lichenW.w, [0xbfb9a2, 0xb7a050, 0x8e9270], 0.3), lichen.mul(0.72));
  const mould = rise(0.55, 1.05, abs(across)).mul(rise(-0.1, 0.3, fbmT(st, 10, 5, 4, 302)));
  albedo = tint(albedo, 0x3a2c20, mould.mul(0.65));
  albedo = albedo.mul(lipShadow.mul(0.45).oneMinus());
  albedo = tint(albedo, 0xd89a72, lipEdge.mul(inTile).mul(0.35));
  // Pan tile between the covers.
  const pan = tint(col(0x6a3322), 0x2d1b12, rise(-0.2, 0.3, fine));
  albedo = mix(pan, albedo, inTile) as V3;

  const height = clamp(
    float(0.1)
      .add(inTile.mul(barrel.mul(0.52).add(0.12)))
      .add(overlap.mul(0.24))
      .add(tile2.y.sub(0.5).mul(0.07).mul(inTile))
      .add(fine.mul(0.035)).add(grain.mul(0.012)).add(lichen.mul(0.025)),
    0, 1,
  );
  return { albedo, rough: clamp(float(0.76).add(fine.mul(0.14)).add(lichen.mul(0.12)), 0.6, 0.96), height };
};

// ───────────────────────── Weathered bronze with verdigris (2 m tile) ─────────────────────────

export const bronze: SurfaceRecipe = (st) => {
  const w = warpT(st, 5, 4, 311, 0.07).toVar();
  const hammerW = worleyT(warpT(st, 12, 3, 312, 0.02), 17, 17, 313).toVar();
  const hammer = clamp(hammerW.x.mul(hammerW.x).mul(1.2), 0, 1).toVar();
  const big = fbmT(w, 4, 4, 6, 314, 0.62).toVar();
  const fine = fbmT(st, 40, 40, 5, 315, 0.62).toVar();
  const grain = noiseT(st, 210, 210, 316).toVar();
  const strand = fbmT(vec2(st.x.add(noiseT(st, 24, 24, 317).mul(0.005)), st.y), 36, 3, 4, 318, 0.55).toVar();
  // Verdigris gathers in hollows, along run-off lines and across broad weathered fields.
  const patina = rise(-0.05, 0.2, big.add(fine.mul(0.35)).add(fall(0.1, 0.55, hammer).mul(0.16)).sub(0.03)).toVar();
  const drip = rise(0.04, 0.34, strand).mul(rise(-0.15, 0.25, noiseT(st, 7, 4, 319))).toVar();

  let metalCol: V3 = col(0x8d6a3e);
  metalCol = tint(metalCol, 0x5c4024, rise(-0.05, 0.38, fbmT(st, 7, 7, 5, 320, 0.6)).mul(0.75));
  metalCol = tint(metalCol, 0xb48b50, rise(0.45, 0.92, hammer).mul(patina.oneMinus()).mul(0.6));
  metalCol = tint(metalCol, 0x44382a, rise(0.05, 0.4, fine).mul(0.5));
  let green: V3 = ramp(clamp(fbmT(st, 11, 11, 5, 321, 0.6).mul(1.3).add(0.5), 0, 0.999), [0x2c5c50, 0x47897a, 0x5fa28e, 0x3b7566], 0.8);
  green = tint(green, 0x9ac9b4, rise(0.1, 0.42, fbmT(st, 26, 26, 4, 322)).mul(0.7));
  green = tint(green, 0x1f352c, rise(0.12, 0.45, fine.negate()).mul(0.6));
  let albedo: V3 = mix(metalCol, green, patina) as V3;
  albedo = tint(albedo, 0x6fa893, drip.mul(0.55));
  albedo = albedo.mul(grain.mul(0.13).add(1.0));

  const height = clamp(
    float(0.3).add(hammer.mul(0.42)).add(patina.mul(fine.mul(0.22).add(0.07))).add(grain.mul(0.025)).add(big.mul(0.06)),
    0, 1,
  );
  const wet = max(patina, drip.mul(0.7)).toVar();
  const metal = mix(float(0.92), float(0.22), wet);
  const rough = clamp(mix(float(0.36).add(fine.mul(0.2)), float(0.74).add(fine.mul(0.12)), wet), 0.24, 0.92);
  return { albedo, rough, height, metal };
};
