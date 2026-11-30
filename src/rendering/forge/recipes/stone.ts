/** Mediterranean stone: stratified limestone, rock, moss, travertine ashlar, floor mosaic, sand. */
import { Color, Vector3 } from 'three/webgpu';
import {
  abs, atan, clamp, cos, float, floor, fract, length, max, min, mix, mod, pow, select, sin, step, uint,
  uniformArray, vec2, vec3, int,
} from 'three/tsl';
import { fbmT, noiseT, ridgedT, warpT, worleyT, type F, type V3 } from '../noise';
import { cellIndex, col, edge01, fall, rand2, ramp, rise, tint, type SurfaceRecipe } from '../recipeKit';

const TAU = Math.PI * 2;

// ───────────────────────── Stratified sun-bleached limestone (14 m tile) ─────────────────────────

export const limestone: SurfaceRecipe = (st) => {
  const warpLo = fbmT(st, 3, 3, 4, 1).toVar();
  const warpHi = fbmT(st, 11, 11, 4, 2).toVar();
  // Beds: an uneven stack of horizontal layers. The sine term keeps the mapping monotonic and tileable.
  const v = st.y.add(warpLo.mul(0.035)).add(warpHi.mul(0.008)).toVar();
  const beds = 13;
  const bedCoord = v.mul(beds).add(sin(v.mul(TAU * 3).add(1.3)).mul(0.42))
    .add(sin(v.mul(TAU * 5).add(4.0)).mul(0.18)).toVar();
  const bedId = cellIndex(bedCoord, beds).toVar();
  const t = fract(bedCoord).toVar(); // 0 at the bottom of a bed, 1 at its top
  const bed = rand2(float(0), bedId, 1, beds, 3).toVar();
  const hard = bed.x.toVar();

  // Weathering profile: hard beds stick out with rounded shoulders; partings are recessed.
  const lip = rise(0.0, 0.16, t.add(warpHi.mul(0.05))).mul(fall(0.82, 1.0, t.sub(warpHi.mul(0.04))));
  const parting = fall(0.015, 0.075, edge01(bedCoord.add(warpHi.mul(0.09)))).toVar();
  const protrude = hard.mul(0.62).add(0.28);

  // Vertical joints split each bed into blocks.
  const jointCount = floor(bed.y.mul(4)).add(3).toVar();
  const jx = st.x.mul(jointCount).add(bedId.mul(0.381)).add(warpLo.mul(0.55)).add(warpHi.mul(0.22)).toVar();
  const blockId = mod(floor(jx), jointCount).toVar();
  const block = rand2(blockId, bedId, 8, beds, 4).toVar();
  const jointDist = edge01(jx).div(jointCount).toVar();
  const jointOn = step(0.38, rand2(mod(floor(jx.add(0.5)), jointCount), bedId, 8, beds, 5).x);
  const joint = fall(0.0008, 0.0045, jointDist.add(warpHi.mul(0.0015))).mul(jointOn).toVar();

  // Weathered faces, solution pits and hairline fractures.
  const face = ridgedT(warpT(st, 5, 3, 6, 0.04), 9, 18, 5, 7, 0.55).toVar();
  const crag = fbmT(st, 24, 30, 5, 8, 0.55).toVar();
  const grain = noiseT(st, 190, 190, 9).toVar();
  const karstW = worleyT(warpT(st, 24, 2, 10, 0.012), 46, 54, 11).toVar();
  const karstZone = rise(-0.05, 0.28, fbmT(st, 6, 6, 3, 12));
  const pits = fall(0.1, 0.34, karstW.x).mul(step(0.55, karstW.z)).mul(karstZone).toVar();
  const crackW = worleyT(warpT(st, 7, 4, 13, 0.045), 7, 5, 14).toVar();
  const cracks = fall(0.0, 0.035, crackW.y.sub(crackW.x)).mul(rise(0.05, 0.3, fbmT(st, 4, 4, 3, 15))).toVar();

  const height = clamp(
    float(0.12)
      .add(lip.mul(protrude).mul(0.5))
      .add(block.x.sub(0.5).mul(0.2).mul(lip))
      .add(face.mul(0.3))
      .add(crag.mul(0.1))
      .add(grain.mul(0.012))
      .sub(parting.mul(0.2))
      .sub(joint.mul(0.22))
      .sub(pits.mul(0.1))
      .sub(cracks.mul(0.09)),
    0, 1,
  ).toVar();

  // Colour: cream and ivory beds with the odd ochre / grey / rose band.
  const pick = fract(bed.x.mul(7.31).add(bed.y.mul(3.17))).toVar();
  let albedo: V3 = ramp(pick, [0xd9c6a0, 0xe6d9bb, 0xc9ad7e, 0xded0ae, 0xb7a488, 0xd8bd98, 0xeadfc4], 0.25);
  albedo = tint(albedo, 0xcbb083, rise(0.02, 0.42, fbmT(st, 4, 9, 4, 16)).mul(0.55));
  albedo = tint(albedo, 0xf0e8d4, rise(0.05, 0.4, fbmT(st, 7, 13, 4, 17)).mul(0.55));
  albedo = albedo.mul(block.y.mul(0.14).add(0.93));
  // Fine sedimentary laminae inside each bed.
  const laminae = noiseT(vec2(st.x, v.add(warpHi.mul(0.004))), 5, 168, 18);
  albedo = albedo.mul(laminae.mul(0.075).add(1.0));
  // Sun-bleached shoulders on top of each ledge.
  albedo = tint(albedo, 0xf3ecdb, rise(0.62, 0.9, t).mul(fall(0.9, 0.99, t)).mul(hard).mul(0.7));
  // Dark and rusty run-off streaks hanging below each ledge.
  const streakA = rise(0.04, 0.42, fbmT(st.add(vec2(warpHi.mul(0.006), 0)), 52, 3, 4, 19));
  const hang = rise(0.18, 0.96, t);
  const streakZone = rise(-0.1, 0.25, fbmT(st, 5, 6, 3, 20));
  albedo = tint(albedo, 0x77664f, streakA.mul(hang).mul(streakZone).mul(0.62));
  const streakB = rise(0.12, 0.48, fbmT(st.add(vec2(warpHi.mul(0.004), 0)), 31, 2, 4, 21));
  albedo = tint(albedo, 0xa86f3c, streakB.mul(hang).mul(rise(0.0, 0.3, fbmT(st, 3, 4, 3, 22))).mul(0.55));
  // Grey biological crust and pale lichen blooms.
  albedo = tint(albedo, 0x8f8a7c, rise(0.12, 0.42, fbmT(st, 8, 8, 5, 23, 0.62)).mul(0.5));
  const lichenW = worleyT(warpT(st, 40, 3, 24, 0.012), 30, 30, 25).toVar();
  const lichen = fall(0.16, 0.42, lichenW.x.add(crag.mul(0.35))).mul(step(0.86, lichenW.w));
  albedo = tint(albedo, 0xb3ad77, lichen.mul(0.6));
  // Crevice dirt: partings and joints fade in and out along their length.
  const dirtVar = rise(-0.22, 0.26, fbmT(st, 9, 5, 3, 26)).mul(0.62).add(0.14).toVar();
  albedo = tint(albedo, 0x75634a, max(parting.mul(dirtVar), max(joint.mul(dirtVar.add(0.12)), cracks.mul(0.5))));
  albedo = tint(albedo, 0x8c7556, pits.mul(0.75));
  albedo = albedo.mul(grain.mul(0.07).add(1.0)).mul(face.mul(0.2).add(0.9));

  return {
    albedo,
    rough: clamp(float(0.86).add(crag.mul(0.08)).sub(lichen.mul(0.02)), 0.72, 0.98),
    height,
    ao: float(1).sub(parting.mul(0.22)).sub(joint.mul(0.25)),
  };
};

// ───────────────────────── Craggy coastal rock (10 m tile) ─────────────────────────

export const rock: SurfaceRecipe = (st) => {
  const w = warpT(st, 4, 5, 41, 0.075).toVar();
  // A strong second warp bends the fracture families; a straight shear here would print diagonal ribs
  // that repeat visibly every tile.
  const skew = warpT(w, 3, 3, 69, 0.06).toVar();
  const crag = ridgedT(skew, 4, 5, 6, 45, 0.55).toVar();
  const crag2 = ridgedT(warpT(st, 7, 4, 66, 0.045), 7, 6, 5, 58, 0.56).toVar();
  // Fracture plates: each cell sits at its own height. Blending by (F2 - F1) leaves soft steps, not grout lines.
  const big = worleyT(skew, 4, 6, 42, 1.0).toVar();
  const mid = worleyT(warpT(vec2(w.x.sub(w.y), w.y), 11, 4, 43, 0.035), 11, 13, 44, 1.0).toVar();
  const bigStep = big.z.sub(0.5).mul(rise(0.0, 0.2, big.y.sub(big.x))).toVar();
  const midStep = mid.z.sub(0.5).mul(rise(0.0, 0.18, mid.y.sub(mid.x))).toVar();
  const fine = fbmT(st, 28, 28, 5, 46, 0.58).toVar();
  const grain = noiseT(st, 210, 210, 47).toVar();
  const crackW = worleyT(warpT(skew, 9, 4, 59, 0.05), 5, 8, 60, 1.0).toVar();
  const crack = fall(0.0, 0.04, crackW.y.sub(crackW.x).add(fine.mul(0.02)))
    .mul(rise(0.03, 0.26, fbmT(st, 5, 5, 4, 48))).toVar();
  const pitW = worleyT(warpT(st, 30, 2, 61, 0.012), 40, 40, 62).toVar();
  const pits = fall(0.1, 0.36, pitW.x).mul(step(0.66, pitW.z)).mul(rise(-0.05, 0.25, fbmT(st, 7, 7, 3, 63))).toVar();
  const bedding = noiseT(vec2(st.x, w.y), 4, 38, 49).toVar();

  const height = clamp(
    float(0.1)
      .add(crag.mul(0.4))
      .add(crag2.mul(0.34))
      .add(bigStep.mul(0.24))
      .add(midStep.mul(0.11))
      .add(fine.mul(0.15))
      .add(grain.mul(0.016))
      .add(bedding.mul(0.045))
      .sub(crack.mul(0.15))
      .sub(pits.mul(0.07)),
    0, 1,
  ).toVar();

  let albedo: V3 = ramp(clamp(fbmT(w, 3, 5, 4, 64).mul(1.1).add(0.5), 0, 0.999), [0x827563, 0x9d8e77, 0x756b5f, 0xab9b80, 0x948069], 0.9);
  albedo = albedo.mul(bigStep.mul(0.16).add(midStep.mul(0.12)).add(1.0));
  albedo = tint(albedo, 0x574d43, rise(0.02, 0.42, fbmT(st, 6, 6, 5, 50, 0.62)).mul(0.62));
  albedo = tint(albedo, 0xc6b79c, rise(0.04, 0.42, fbmT(st, 9, 9, 5, 51, 0.62)).mul(0.66));
  albedo = tint(albedo, 0x956a48, rise(0.12, 0.45, fbmT(w, 4, 10, 4, 52)).mul(0.62));
  // Sunlit edges are paler, hollows hold dirt.
  albedo = tint(albedo, 0xc9bca4, rise(0.56, 0.88, height).mul(0.55));
  albedo = tint(albedo, 0x453b30, fall(0.2, 0.5, height).mul(0.7));
  // Pale calcite veins.
  const vein = pow(abs(noiseT(warpT(skew, 6, 4, 53, 0.045), 3, 12, 54)).oneMinus(), 30);
  albedo = tint(albedo, 0xc8bca6, vein.mul(rise(0.06, 0.3, fbmT(st, 5, 5, 2, 55))).mul(0.5));
  const lichenW = worleyT(warpT(st, 36, 3, 56, 0.018), 28, 28, 57).toVar();
  const lichenZone = rise(-0.02, 0.28, fbmT(st, 5, 5, 3, 65));
  const lichenA = fall(0.18, 0.55, lichenW.x.add(fine.mul(0.55))).mul(step(0.74, lichenW.z)).mul(lichenZone);
  const lichenB = fall(0.2, 0.46, lichenW.x.add(fine.mul(0.45))).mul(step(0.88, lichenW.w)).mul(lichenZone);
  albedo = tint(albedo, 0xa6a985, lichenA.mul(0.62));
  albedo = tint(albedo, 0xb39a4e, lichenB.mul(0.62));
  albedo = tint(albedo, 0x3d342b, max(crack.mul(0.68), pits.mul(0.55)));
  albedo = albedo.mul(grain.mul(0.1).add(1.0)).mul(crag.mul(0.28).add(0.85));

  return {
    albedo,
    rough: clamp(float(0.84).add(fine.mul(0.12)), 0.7, 0.97),
    height,
    ao: float(1).sub(crack.mul(0.28)).sub(pits.mul(0.15)),
  };
};

// ───────────────────────── Cushion moss (3 m tile) ─────────────────────────

export const moss: SurfaceRecipe = (st) => {
  const w = warpT(st, 8, 3, 61, 0.03).toVar();
  const clump = worleyT(w, 13, 13, 62).toVar();
  const tuft = worleyT(warpT(st, 40, 2, 63, 0.008), 62, 62, 64).toVar();
  const fuzz = fbmT(st, 96, 96, 3, 65, 0.65).toVar();
  const dome = clamp(float(1).sub(clump.x.mul(clump.x).mul(1.5)), 0, 1).toVar();
  const tip = clamp(float(1).sub(tuft.x.mul(1.35)), 0, 1).toVar();
  const height = clamp(dome.mul(0.55).add(tip.mul(0.3)).add(fuzz.mul(0.12)).add(0.05), 0, 1).toVar();
  let albedo: V3 = ramp(clump.z, [0x44581f, 0x5b6f27, 0x37481b, 0x6d7a2c], 0.8);
  albedo = tint(albedo, 0x94a23c, rise(0.35, 0.95, tip.mul(dome)).mul(0.85));
  albedo = tint(albedo, 0x8a7a37, rise(0.06, 0.36, fbmT(st, 5, 5, 4, 66)).mul(0.65));
  albedo = tint(albedo, 0x1f2a10, rise(0.05, 0.6, height).oneMinus().mul(0.85));
  albedo = albedo.mul(tuft.w.mul(0.35).add(0.82)).mul(fuzz.mul(0.25).add(1.0));
  return { albedo, rough: float(0.95), height };
};

// ───────────────────────── Travertine marble ashlar (4 m tile) ─────────────────────────

export const marble: SurfaceRecipe = (st) => {
  const rows = 4;
  const per = 2; // 2 m x 1 m blocks
  const ry = st.y.mul(rows).toVar();
  const row = cellIndex(ry, rows).toVar();
  const shift = mod(row, 2.0).mul(0.5).add(rand2(float(0), row, 1, rows, 71).x.mul(0.22));
  const bx = st.x.mul(per).add(shift).toVar();
  const bid = cellIndex(bx, per).toVar();
  const h = rand2(bid, row, per, rows, 72).toVar();
  const h2 = rand2(bid, row, per, rows, 73).toVar();
  // Distances to the block edges, in metres.
  const dx = edge01(bx).mul(2.0);
  const dy = edge01(ry).mul(1.0);
  const chipN = fbmT(st, 40, 40, 4, 74).toVar();
  const edge = min(dx, dy).add(chipN.mul(0.012)).toVar();
  const mortar = fall(0.006, 0.012, edge).toVar();
  const bevel = rise(0.006, 0.05, edge).toVar();

  // Block-local coordinates: offsetting by the block's hash decorrelates neighbours but stays periodic.
  const q = st.add(h.mul(vec2(7.0, 3.0))).toVar();
  const warp = vec2(fbmT(q, 3, 3, 5, 75), fbmT(q, 3, 3, 5, 76)).toVar();
  const qw = q.add(warp.mul(0.11)).toVar();
  const cloud = fbmT(qw, 4, 8, 5, 77, 0.55).toVar();
  const band = noiseT(qw.add(vec2(0, warp.x.mul(0.03))), 3, 26, 78).toVar();
  const bandFine = noiseT(qw.add(vec2(0, warp.y.mul(0.012))), 6, 78, 79).toVar();
  const veinA = pow(abs(noiseT(qw.add(warp.mul(0.12)), 3, 5, 80)).oneMinus(), 16).toVar();
  const veinB = pow(abs(noiseT(qw.add(warp.mul(0.2)), 8, 11, 81)).oneMinus(), 30).toVar();
  // Travertine voids: flattened pores following the bedding.
  const poreW = worleyT(qw.add(warp.mul(0.02)), 38, 150, 82).toVar();
  const poreZone = rise(-0.02, 0.28, noiseT(qw.add(vec2(0, warp.x.mul(0.05))), 3, 18, 83).add(band.mul(0.35)));
  const pores = fall(0.12, 0.38, poreW.x).mul(step(0.42, poreW.z)).mul(poreZone).toVar();
  const pitFine = fall(0.12, 0.3, worleyT(st, 190, 190, 84).x).mul(step(0.8, noiseT(st, 64, 64, 85).add(0.7)));

  let albedo: V3 = ramp(h.x, [0xe7e0d1, 0xdccdb1, 0xece6d6, 0xd6d3c9, 0xd9c29c, 0xe2d8c4], 0.15);
  albedo = tint(albedo, 0xcdbb99, rise(-0.05, 0.42, cloud).mul(0.6));
  albedo = tint(albedo, 0xf4f0e6, rise(0.0, 0.45, fbmT(qw, 5, 5, 4, 86)).mul(0.6));
  albedo = albedo.mul(band.mul(0.085).add(bandFine.mul(0.05)).add(1.0));
  albedo = tint(albedo, 0xa8977e, veinA.mul(rise(-0.1, 0.25, cloud)).mul(0.6));
  albedo = tint(albedo, 0xbf9c62, veinB.mul(step(0.35, h2.x)).mul(0.65));
  albedo = tint(albedo, 0x9d8664, pores.mul(0.78));
  albedo = tint(albedo, 0xa99775, pitFine.mul(0.5));
  albedo = albedo.mul(h2.y.mul(0.09).add(0.95));
  // Grime collects along the lower edge of every block and in old chips.
  const grime = fall(0.0, 0.2, fract(ry)).mul(rise(-0.15, 0.25, fbmT(st, 12, 8, 4, 87)));
  albedo = tint(albedo, 0x948769, grime.mul(0.45));
  albedo = tint(albedo, 0x8e8774, rise(0.12, 0.45, fbmT(st, 6, 3, 5, 88, 0.6)).mul(0.28));
  albedo = tint(albedo, 0x9b8d74, mortar);

  const height = clamp(
    float(0.35).add(bevel.mul(0.42)).add(h.y.sub(0.5).mul(0.08)).add(cloud.mul(0.05))
      .sub(pores.mul(0.24)).sub(pitFine.mul(0.06)).sub(mortar.mul(0.12)).add(chipN.mul(0.03)),
    0, 1,
  );
  const rough = mix(
    float(0.34).add(cloud.mul(0.09)).add(pores.mul(0.42)).add(grime.mul(0.2)),
    float(0.9), mortar,
  );
  return { albedo, rough: clamp(rough, 0.22, 0.95), height };
};

// ───────────────────────── Sunken floor mosaic (4 m tile, 5 cm tesserae) ─────────────────────────

// Greek key, six rows (outer to inner) by eight columns; bit n of a row = column n.
const KEY_ROWS = [0b11111111, 0b00000001, 0b01111101, 0b01000101, 0b01011101, 0b11010001];

/** Mosaic palette indices. */
const IVORY = 0, CREAM = 1, NAVY = 2, BLUE = 3, TURQ = 4, TEAL = 5, TERRA = 6, OCHRE = 7, UMBER = 8, WHITE = 9;
// sRGB, in palette-index order.
const PALETTE = [0xd6cbb0, 0xc7b695, 0x1b3252, 0x246390, 0x279a92, 0x155a59, 0xa4462c, 0xc4903b, 0x3d2b22, 0xe8e2d1];

export const mosaic: SurfaceRecipe = (st) => {
  const N = 80; // tesserae per tile
  const cells = st.mul(N).toVar();
  const jitter = vec2(noiseT(st, 55, 55, 91), noiseT(st, 55, 55, 92)).mul(0.11).toVar();
  const gx = floor(cells.x).toVar();
  const gy = floor(cells.y).toVar();

  // Straight courses: border bands and the field.
  const centre = vec2(gx.add(0.5), gy.add(0.5)).div(N).sub(0.5).toVar(); // -0.5..0.5
  const edgeCells = min(min(gx, float(N - 1).sub(gx)), min(gy, float(N - 1).sub(gy))).toVar();
  const ax = abs(centre.x).toVar();
  const ay = abs(centre.y).toVar();
  // Parametrise the meander along whichever side is nearest.
  const along = select(min(gy, float(N - 1).sub(gy)).lessThan(min(gx, float(N - 1).sub(gx))), gx, gy);
  const keyRow = clamp(edgeCells.sub(2.0), 0, 5).toVar();
  const keyCol = mod(along, 8.0).toVar();
  const keys = uniformArray(KEY_ROWS, 'int');
  const rowBits = keys.element(int(keyRow));
  const keyOn = float(uint(rowBits as unknown as F).shiftRight(uint(keyCol)).bitAnd(uint(1))).toVar();

  const fieldPick = rand2(gx, gy, N, N, 93).toVar();
  const fieldIdx = select(fieldPick.x.lessThan(0.82), float(IVORY), float(CREAM));
  // Corner rosettes.
  const corner = vec2(ax.sub(0.285), ay.sub(0.285)).toVar();
  const cr = length(corner).toVar();
  const cang = atan(corner.y, corner.x);
  const petal = cr.sub(cos(cang.mul(4)).mul(0.016).add(0.036)).toVar();
  const idxCorner = select(cr.lessThan(0.016), float(OCHRE),
    select(petal.lessThan(0), float(TERRA),
      select(petal.lessThan(0.016), float(NAVY), fieldIdx)));
  const idxField = select(cr.lessThan(0.07), idxCorner, fieldIdx);

  const idxStraight = select(edgeCells.lessThan(0.5), float(NAVY),
    select(edgeCells.lessThan(1.5), float(IVORY),
      select(edgeCells.lessThan(7.5), select(keyOn.greaterThan(0.5), float(TERRA), float(CREAM)),
        select(edgeCells.lessThan(8.5), float(IVORY),
          select(edgeCells.lessThan(9.5), float(UMBER),
            select(edgeCells.lessThan(10.5), float(OCHRE), idxField))))));

  // Radial courses (opus vermiculatum) for the central medallion.
  const pc = st.sub(0.5).mul(N).toVar(); // in tessera units
  const radius = length(pc).toVar();
  const ring = floor(radius).toVar();
  const count = max(floor(ring.add(0.5).mul(TAU).add(0.5)), 6).toVar();
  const ang = atan(pc.y, pc.x).div(TAU).add(0.5).toVar();
  const angCoord = ang.mul(count).add(rand2(ring, float(0), N, 1, 94).x).toVar();
  const angIdx = mod(floor(angCoord), count).toVar();
  const theta = angIdx.add(0.5).sub(rand2(ring, float(0), N, 1, 94).x).div(count).sub(0.5).mul(TAU).toVar();
  const rc = ring.add(0.5).div(N).toVar(); // radius of this course in tile units
  const star = pow(abs(cos(theta.mul(4))), 2.2).mul(0.105).add(0.115).toVar();
  const sector = step(0.0, sin(theta.mul(8)));
  const inner = cos(theta.mul(8).add(Math.PI)).mul(0.012).add(0.072);
  const wave = sin(theta.mul(18).add(rc.mul(250)));
  const idxMedal = select(rc.lessThan(0.024), float(OCHRE),
    select(rc.lessThan(0.043), float(NAVY),
      select(rc.lessThan(inner), float(WHITE),
        select(rc.lessThan(star.sub(0.022)), mix(float(TURQ), float(TEAL), sector),
          select(rc.lessThan(star), mix(float(BLUE), float(NAVY), sector),
            select(rc.lessThan(star.add(0.016)), float(OCHRE),
              select(rc.lessThan(0.238), float(CREAM),
                select(rc.lessThan(0.252), float(UMBER),
                  select(rc.lessThan(0.292), select(wave.greaterThan(0), float(BLUE), float(IVORY)),
                    select(rc.lessThan(0.306), float(TERRA), float(NAVY)))))))))));
  const MEDAL_R = 25.0 / N;
  const inMedal = ring.add(0.5).div(N).lessThan(MEDAL_R + 0.012);

  const idx = select(inMedal, idxMedal, idxStraight).toVar();
  // Local coordinates inside the tessera for edges.
  const fSquare = fract(cells.add(jitter)).toVar();
  const fRadial = vec2(fract(angCoord.add(jitter.x)), fract(radius.add(jitter.y.mul(0.6)))).toVar();
  const f = select(inMedal, fRadial, fSquare).toVar();
  const idA = select(inMedal, angIdx, gx);
  const idB = select(inMedal, ring.add(N), gy);
  const tess = rand2(idA, idB, 512, 512, 95).toVar();
  const tess2 = rand2(idA, idB, 512, 512, 96).toVar();
  const inset = tess.x.mul(0.05).add(0.065);
  const dEdge = min(min(f.x, f.x.oneMinus()), min(f.y, f.y.oneMinus()))
    .add(noiseT(st, 190, 190, 97).mul(0.035)).toVar();
  const face = rise(inset.sub(0.03), inset.add(0.05), dEdge).toVar();

  const palette = uniformArray(PALETTE.map(srgbToLinear), 'vec3');
  const base = vec3(palette.element(int(idx)) as unknown as V3);
  const wear = fbmT(st, 6, 6, 5, 98, 0.6).toVar();
  const lost = max(step(tess2.x, 0.012), step(0.36, fbmT(st, 5, 5, 5, 99, 0.62)).mul(step(0.5, tess2.y))).toVar();
  let albedo: V3 = base.mul(tess.y.mul(0.28).add(0.86));
  albedo = albedo.mul(noiseT(st, 150, 150, 100).mul(0.12).add(1.0));
  albedo = tint(albedo, 0xcfc3a6, rise(0.05, 0.4, wear).mul(0.3));
  albedo = tint(albedo, 0x6c7350, rise(0.08, 0.42, fbmT(st, 4, 4, 5, 101, 0.6)).mul(0.38));
  const grout = tint(col(0xa5977a), 0x6f6a4c, rise(-0.1, 0.35, wear));
  const solid = face.mul(lost.oneMinus()).toVar();
  albedo = mix(grout, albedo, solid) as V3;

  const height = clamp(
    float(0.28).add(solid.mul(float(0.5).add(tess.x.sub(0.5).mul(0.22)))).add(wear.mul(0.07))
      .add(f.x.sub(0.5).mul(tess2.x.sub(0.5)).mul(0.22).mul(solid)),
    0, 1,
  );
  const rough = mix(float(0.93), float(0.3).add(tess2.y.mul(0.2)).add(rise(0.0, 0.4, wear).mul(0.2)), solid);
  return { albedo, rough, height };
};

// ───────────────────────── Rippled sea-bed sand (4 m tile) ─────────────────────────

export const sand: SurfaceRecipe = (st) => {
  const w = vec2(fbmT(st, 3, 3, 4, 111), fbmT(st, 3, 3, 4, 112)).toVar();
  const phase = st.y.mul(17).add(st.x.mul(2)).add(w.x.mul(2.4)).add(fbmT(st, 9, 9, 3, 113).mul(0.55)).toVar();
  // Asymmetric ripple: gentle stoss side, sharp lee side.
  const r = fract(phase).toVar();
  const ripple = min(r.div(0.68), r.oneMinus().div(0.32)).toVar();
  const rippleS = ripple.mul(ripple).mul(ripple.mul(-2).add(3)).toVar();
  const amp = rise(-0.35, 0.25, w.y).mul(0.75).add(0.25).toVar();
  const grain = noiseT(st, 230, 230, 114).toVar();
  const grain2 = noiseT(st, 110, 110, 115).toVar();
  const pebW = worleyT(st, 22, 22, 116).toVar();
  const pebR = pebW.w.mul(0.14).add(0.08);
  const peb = fall(pebR.sub(0.04), pebR, pebW.x.add(grain2.mul(0.05))).mul(step(0.78, pebW.z)).toVar();
  const shellW = worleyT(warpT(st, 50, 2, 117, 0.006), 46, 46, 118).toVar();
  const shell = fall(0.1, 0.22, shellW.x).mul(step(0.9, shellW.z)).toVar();
  const height = clamp(
    float(0.22).add(rippleS.mul(amp).mul(0.42)).add(fbmT(st, 12, 12, 4, 119).mul(0.16))
      .add(grain.mul(0.025)).add(grain2.mul(0.02)).add(peb.mul(0.28)).add(shell.mul(0.1)),
    0, 1,
  );
  let albedo: V3 = col(0xd5c095);
  albedo = tint(albedo, 0xbda676, rise(-0.1, 0.35, fbmT(st, 5, 5, 5, 120, 0.6)).mul(0.65));
  albedo = tint(albedo, 0xe8dab4, rippleS.mul(amp).mul(0.55));
  albedo = tint(albedo, 0xa08b62, rise(0.55, 0.0, rippleS).mul(amp).mul(0.4));
  albedo = tint(albedo, 0x73634a, rise(0.3, 0.62, grain).mul(0.6));
  albedo = tint(albedo, 0xf5eedb, rise(0.32, 0.65, grain.negate()).mul(0.5));
  albedo = albedo.mul(grain2.mul(0.1).add(1.0));
  albedo = tint(albedo, ramp(pebW.w, [0x8a7f6c, 0xa99378, 0x6e665a, 0xbcae95], 0.4), peb);
  albedo = tint(albedo, 0xeee3cf, shell.mul(0.85));
  return { albedo, rough: mix(float(0.95), float(0.62), peb), height };
};

function srgbToLinear(hexValue: number): Vector3 {
  const c = new Color(hexValue); // Color converts sRGB hex into the linear working space
  return new Vector3(c.r, c.g, c.b);
}
