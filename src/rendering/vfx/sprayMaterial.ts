/**
 * Water: velocity-stretched pieces of torn water that break up as they age, lit per pixel from the
 * atlas normals with strong forward scattering toward the sun, plus the flat foam splats left on the
 * surface. Edges are kept crisp: soft edges turn thousands of overlapping sprites into milky fog.
 */
import * as THREE from 'three/webgpu';
import { safeRgbNode } from '../trip/PostTrip';
import { SprayKind } from './constants';
import {
  VFXMaterial, cameraBasis, chaseSeeThrough, courseVeil, createParticleMesh, createSpriteGeometry, fogAmount, slotColor,
  softFade, type VFXLayer,
} from './materialBase';
import type { ParticlePool } from './pool';
import { WaterTile, type SpriteAtlases } from './textures';
import { T, type Node } from './tsl';
import { CLOCK_PERIOD, SPRAY_CAP, type SharedUniforms } from './uniforms';

/** Per-kind look: [growth over life, motion stretch s, max stretch ratio, opacity]. */
const LOOK: ReadonlyArray<readonly [number, number, number, number]> = [
  [1.05, 0.026, 2.1, 0.72], // clump
  [0.6, 0.032, 3.2, 0.86], // drop
  [0.15, 0.042, 9.0, 0.95], // fine
  [1.0, 0.036, 4.6, 0.82], // sheet
  [1.1, 0.0, 0.0, 0.36], // foam
];
/** Per-kind atlas tiles: [main tile, alternative tile, share of the main tile, 0]. */
const TILES: ReadonlyArray<readonly [number, number, number]> = [
  [WaterTile.Body, WaterTile.Sheet, 0.55], // clump
  [WaterTile.Spatter, WaterTile.Sheet, 0.66], // drop
  [WaterTile.Spatter, WaterTile.Spatter, 1], // fine
  [WaterTile.Sheet, WaterTile.Spatter, 0.78], // sheet
  [WaterTile.Froth, WaterTile.Froth, 1], // foam
];
/** Surge cycles per clock period: about 3.7 and 9.1 per second. */
const SURGE_SLOW = 234;
const SURGE_FAST = 583;
/** Sprites fainter than this are not rasterised at all. */
const MIN_OPACITY = 0.03;
/** Per-kind camera fade [start, end] in metres: nothing may ever fill the lens. */
const NEAR: ReadonlyArray<readonly [number, number]> = [
  [2.4, 10], [1.6, 7.5], [1.2, 6], [2, 8.5], [1.5, 5],
];

/** Emissive strength of the neon spray at full saturation. Constant: no audio signal reaches it. */
export const NEON_SPRAY_GLOW = 0.3;
/** Share of a boat's livery glow in the neon colour of its own water. */
const NEON_BOAT_SHARE = 0.7;

/**
 * `neon` (a 0..1 float uniform) builds the music-reactive course variant, whose water also glows in a red-safe
 * neon colour. null, the default, builds the shipped shader.
 */
export function createSprayLayer(
  pool: ParticlePool, u: SharedUniforms, atlases: SpriteAtlases, sceneDepth: Node | null, neon: Node | null = null,
): VFXLayer {
  const {
    Fn, If, Discard, float, vec2, vec3, vec4, floor, fract, mod, max, min, pow, exp, sin, cos, sqrt, dot, length,
    mix, smoothstep, saturate, select, normalize, positionGeometry, uv, cameraPosition, texture, uniformArray,
    varyingProperty, int,
  } = T;

  const look: Node = uniformArray(LOOK.map((r) => new THREE.Vector4(r[0], r[1], r[2], r[3])), 'vec4');
  const near: Node = uniformArray(NEAR.map((r) => new THREE.Vector4(r[0], r[1], 0, 0)), 'vec4');
  const tiles: Node = uniformArray(TILES.map((r) => new THREE.Vector4(r[0], r[1], r[2], 0)), 'vec4');

  const aAttr: Node = pool.posAge.toAttribute();
  const bAttr: Node = pool.velSeed.toAttribute();
  const cAttr: Node = pool.meta.toAttribute();
  const dAttr: Node = pool.floorBuf.toAttribute();

  const vUv: Node = varyingProperty('vec2', 'vSprayUv');
  const vShade: Node = varyingProperty('vec4', 'vSprayShade'); // ageN, kind, mirror, opacity
  const vSunLocal: Node = varyingProperty('vec3', 'vSpraySun');
  const vUpLocal: Node = varyingProperty('vec3', 'vSprayUp');
  const vLight: Node = varyingProperty('vec4', 'vSprayLight'); // forward scatter, height AO, fog, view z
  const vGlow: Node = varyingProperty('vec3', 'vSprayGlow');
  const vFar: Node = varyingProperty('float', 'vSprayFar'); // 0 near .. 1 minified
  const vNeon: Node | null = neon === null ? null : varyingProperty('vec3', 'vSprayNeon');

  const material = new VFXMaterial(neon === null ? 'vfx.spray' : 'vfx.spray.neon');

  material.positionNode = Fn(() => {
    const a = vec4(aAttr).toVar();
    const b = vec4(bAttr).toVar();
    const c = vec4(cAttr).toVar();
    const d = vec4(dAttr).toVar();
    const out = vec3(0, -100000, 0).toVar();

    vUv.assign(vec2(0));
    vShade.assign(vec4(0));
    vSunLocal.assign(vec3(0, 1, 0));
    vUpLocal.assign(vec3(0, 1, 0));
    vLight.assign(vec4(0, 1, 0, -1));
    vGlow.assign(vec3(0));
    vFar.assign(0);
    if (vNeon !== null) vNeon.assign(vec3(0));

    If(c.x.greaterThan(0).and(a.w.lessThan(c.x)), () => {
      const slot = floor(c.z.div(16)).toVar();
      const kind = c.z.sub(slot.mul(16)).toVar();
      const props = vec4(look.element(int(kind))).toVar();
      const nearRange = vec4(near.element(int(kind))).toVar();
      const ageN = saturate(a.w.div(c.x)).toVar();
      const seed = b.w.toVar();
      const center = a.xyz.toVar();
      const { right, up, forward } = cameraBasis();

      const toCenter = center.sub(cameraPosition).toVar();
      const distance = length(toCenter).toVar();
      const viewDepth = dot(toCenter, forward).toVar();
      const grow = props.x.mul(float(1).sub(float(1).sub(ageN).mul(float(1).sub(ageN)))).add(1);
      const height = center.y.sub(d.x.add(d.y.mul(center.x)).add(d.z.mul(center.z))).toVar();
      // The last water at the top of a boat's tail is too sparse to read as water; alone against the
      // sky it looks like confetti, so it breaks up and goes early. Burst columns (no boat colour
      // slot) keep their full height.
      const stray = select(slot.lessThan(12), smoothstep(5, 10.5, height), float(0))
        .mul(smoothstep(0.4, 0.78, ageN)).toVar();

      // Water close to the lens is drawn as small crisp pieces rather than large faint ones, which
      // would only haze the view. The clamp stops a stray clump ever blanketing the screen.
      const closeness = mix(0.5, 1, smoothstep(2.5, 13, distance));
      const isFoam = kind.equal(SprayKind.Foam);
      const veil = select(isFoam, float(1), u.spraySize);
      const grown = c.y.mul(grow).mul(closeness).mul(float(1).sub(stray.mul(0.45))).mul(veil);
      const size = min(grown, distance.mul(select(isFoam, float(SPRAY_CAP), u.sprayCap)).add(0.05)).toVar();

      const q = positionGeometry.xy;
      const axisAlong = vec3(0).toVar();
      const axisAcross = vec3(0).toVar();
      const normalAxis = vec3(0).toVar();
      const stretch = float(0).toVar();
      const turn = seed.mul(Math.PI * 2).add(a.w.mul(fract(seed.mul(17.3)).sub(0.5).mul(1.6)));

      If(isFoam, () => {
        // Foam is drawn out along the way the water was thrown, so splats form streaks in the wake
        // instead of reading as separate round patches.
        const drift = vec2(b.x, b.z);
        const driftSpeed = length(drift);
        const heading = select(
          driftSpeed.greaterThan(0.02), drift.div(max(driftSpeed, 0.02)), vec2(cos(turn), sin(turn)),
        );
        const wander = fract(seed.mul(31.7)).sub(0.5).mul(0.9);
        const dir = normalize(heading.add(vec2(heading.y.negate(), heading.x).mul(wander)));
        axisAlong.assign(vec3(dir.x, 0, dir.y));
        axisAcross.assign(vec3(dir.y, 0, dir.x.negate()));
        normalAxis.assign(vec3(0, 1, 0));
        stretch.assign(size.mul(fract(seed.mul(57.3)).mul(1.3).add(0.5)));
      }).Else(() => {
        // Screen-space velocity relative to the (mostly followed) camera gives the motion blur, so a
        // chase view sees the jet rising and peeling away instead of the course rushing past.
        const rel = b.xyz.sub(u.camVel.mul(0.9));
        const depthSafe = max(viewDepth, 1);
        // The perspective term is damped: full strength turns the plume into warp-speed lines.
        const approach = dot(rel, forward).mul(0.4);
        const sx = dot(rel, right).sub(dot(toCenter, right).div(depthSafe).mul(approach));
        const sy = dot(rel, up).sub(dot(toCenter, up).div(depthSafe).mul(approach));
        const speed = sqrt(sx.mul(sx).add(sy.mul(sy))).toVar();
        const spin = vec2(cos(turn), sin(turn));
        const axis = select(speed.greaterThan(2), vec2(sx, sy).div(max(speed, 0.001)), spin).toVar();
        // Water that has slowed down breaks into droplets instead of smearing into long lines.
        // Also bounded in angular size, so droplets beside the lens never draw bars across the frame.
        stretch.assign(min(min(speed.mul(props.y), size.mul(props.z)), distance.mul(u.sprayStretch))
          .mul(float(1).sub(ageN.mul(0.5))));
        axisAlong.assign(right.mul(axis.x).add(up.mul(axis.y)));
        axisAcross.assign(right.mul(axis.y).sub(up.mul(axis.x)));
        normalAxis.assign(normalize(toCenter).negate());
      });

      const isDroplet = kind.equal(SprayKind.Fine);
      // Uneven proportions stop distant clumps reading as identical round balls.
      const aspect = select(isFoam, float(1), fract(seed.mul(43.71)).mul(0.62).add(0.7));
      // A single droplet is never more than a few pixels wide, however close it passes.
      // Ageing water is pulled into thinner ligaments; old sprites that stay round read as flakes.
      const necking = float(1).sub(smoothstep(0.38, 0.88, ageN).mul(0.42));
      const width = select(isDroplet, min(size.mul(0.5), distance.mul(0.0045).add(0.008)),
        select(isFoam, size.mul(0.8), size.mul(aspect).mul(necking)));
      const tall = select(isDroplet, size, size.div(aspect.sqrt()));
      const corner = center
        .add(axisAcross.mul(q.x.mul(width)))
        .add(axisAlong.mul(q.y.mul(tall.add(stretch))))
        .toVar();

      // Atlas tile by kind, randomly mirrored.
      const choice = vec4(tiles.element(int(kind))).toVar();
      const variant = select(fract(seed.mul(13.17)).lessThan(choice.z), choice.x, choice.y).toVar();
      const mirror = select(fract(seed.mul(5.71)).greaterThan(0.5), float(-1), float(1)).toVar();
      const localUv = uv();
      const flippedX = select(mirror.lessThan(0), float(1).sub(localUv.x), localUv.x);
      vUv.assign(vec2(flippedX, localUv.y).add(vec2(mod(variant, 2), floor(variant.div(2)))).mul(0.5));

      // Opacity over life and near the lens.
      const fadeIn = smoothstep(0, 0.05, a.w);
      const fadeOut = float(1).sub(smoothstep(0.7, 1, ageN));
      // Rivals' water keeps further from the lens than the player's own, whose crest should still
      // arch overhead in the chase view.
      const reachScale = select(
        slot.equal(u.playerSlot), float(0.95), select(slot.greaterThan(11), float(1), float(1.6)),
      );
      const nearFade = smoothstep(nearRange.x.mul(reachScale), nearRange.y.mul(reachScale).mul(0.78), distance);
      // Young water is a dense body; old water is a thin veil.
      const thinning = select(isFoam, float(1), mix(1.14, 0.5, smoothstep(0.1, 0.82, ageN)));
      const opacity = props.w.mul(fadeIn).mul(fadeOut).mul(nearFade).mul(thinning).min(0.97).toVar();
      // A stretched sprite spreads the same water over more pixels.
      opacity.mulAssign(mix(1, size.div(size.add(stretch)), 0.32));
      opacity.mulAssign(float(1).sub(stray.mul(0.86)));
      opacity.mulAssign(u.cover);
      If(isFoam.not(), () => {
        const own = slot.equal(u.playerSlot);
        const strength = select(own, float(0.95), float(0.78));
        const spread = select(own, float(0.22), float(0.72));
        opacity.mulAssign(chaseSeeThrough(u, center, distance, strength, spread).mul(u.sprayOpacity).mul(courseVeil(u, center, distance)));
      });
      vShade.assign(vec4(ageN, kind, mirror, opacity));
      // Every corner agrees, so a sprite that would show nothing costs no fragments.
      If(opacity.greaterThan(MIN_OPACITY), () => {
        out.assign(corner);
      });
      vFar.assign(smoothstep(30, 120, distance).mul(0.85));

      // Lighting frame of the sprite.
      const toViewer = normalize(toCenter).negate().toVar();
      const L = u.sunDir;
      vSunLocal.assign(vec3(dot(L, axisAcross), dot(L, axisAlong), dot(L, normalAxis)));
      vUpLocal.assign(vec3(axisAcross.y, axisAlong.y, normalAxis.y));
      const towardSun = saturate(dot(toViewer.negate(), L));
      const forwardScatter = pow(towardSun, 7).mul(1.5).add(pow(towardSun, 2).mul(0.28));
      // Volume cues for an unsorted cloud: the base sits in its own shade, and water thrown at the
      // same moment shares its brightness, so the plume churns in surges instead of showing every
      // sprite as a separate ball.
      const born = u.clock.sub(a.w).mul((Math.PI * 2) / CLOCK_PERIOD);
      const surge = sin(born.mul(SURGE_SLOW).add(slot.mul(2.1))).mul(0.5)
        .add(sin(born.mul(SURGE_FAST).add(slot)).mul(0.32));
      const parcel = fract(seed.mul(29.17)).mul(0.22).add(0.88).add(surge.mul(0.2));
      const occlusion = mix(0.44, 1.02, smoothstep(-0.3, 4.2, height)).mul(parcel);
      const viewZ = dot(corner.sub(cameraPosition), forward).negate();
      vLight.assign(vec4(forwardScatter, select(isFoam, float(0.94), occlusion), fogAmount(u, distance), viewZ));

      const glow = c.w.mul(exp(a.w.mul(-4.2)));
      vGlow.assign(slotColor(u, slot).mul(glow.mul(1.7)));
      if (vNeon !== null) {
        // A boat's water leans to its livery glow; splashes take the course foam colour.
        const share = select(slot.lessThan(12), float(NEON_BOAT_SHARE), float(0));
        vNeon.assign(safeRgbNode(mix(u.foamTint, slotColor(u, slot), share)));
      }
    });
    return out;
  })();

  material.colorNode = Fn(() => {
    const tex = texture(atlases.water, vUv);
    const ageN = vShade.x;
    const kind = vShade.y;
    const mirror = vShade.z;
    const isFine = kind.greaterThan(1.5).and(kind.lessThan(2.5));

    // Water tears apart as it ages: a rising, noisy threshold eats holes into the sprite while the
    // gain keeps what is left crisp. Minified sprites fall back to their soft average coverage.
    const erosion = smoothstep(0.08, 1, ageN);
    const sharp = float(1).sub(vFar);
    const threshold = erosion.mul(0.48).add(0.07).add(tex.a.sub(0.5).mul(erosion.mul(1.05).add(0.16)))
      .mul(sharp.mul(0.72).add(0.28));
    const cut = threshold.add(erosion.mul(erosion).mul(sharp).mul(0.08));
    const eroded = saturate(tex.r.sub(cut).mul(mix(1.3, erosion.mul(1.3).add(2.1), sharp)));
    const local = uv().mul(2).sub(1);
    const streak = saturate(float(1).sub(dot(local, local))).toVar();
    const coverage = select(isFine, streak.mul(streak).mul(float(1).sub(erosion.mul(0.5))), eroded).toVar();
    const alpha = coverage.mul(vShade.w).toVar();
    Discard(alpha.lessThan(0.016));
    // Foam lies a few centimetres above the water, so it needs a far thinner fade than airborne spray.
    const isFoam = kind.greaterThan(3.5);
    if (sceneDepth !== null) alpha.mulAssign(softFade(sceneDepth, vLight.w, select(isFoam, float(0.05), float(0.5))));

    const atlasNormal = vec2(tex.g.mul(2).sub(1).mul(mirror), tex.b.mul(2).sub(1));
    const nxy = select(isFine, local.mul(0.85), atlasNormal).toVar();
    const nz = sqrt(max(float(1).sub(dot(nxy, nxy)), 0.05));
    const n = normalize(vec3(nxy, nz));
    // Wrapped diffuse: water droplets scatter light around the back.
    const diffuse = saturate(dot(n, vSunLocal).mul(0.74).add(0.36));
    const skyBlend = saturate(dot(n, vUpLocal).mul(0.5).add(0.5));
    // Backlight shines through thin water far more than through the dense core.
    const forwardScatter = vLight.x.mul(float(1.25).sub(coverage.mul(0.6)));
    // Fine grain inside the sprite keeps big clumps from looking like cotton wool, and the thin
    // parts let some of the darker sea through.
    const grain = mix(float(0.8), float(1.18), tex.a).mul(mix(float(0.82), float(1.08), tex.r));
    const light = u.sunRad.mul(diffuse.mul(1.2).add(forwardScatter))
      .add(mix(u.groundRad, u.skyRad, skyBlend).mul(0.92));
    // Shaded water takes on the blue-green of the sea around it.
    const shadeTint = mix(vec3(0.7, 0.89, 1), vec3(1), smoothstep(0.52, 1.02, vLight.y));
    const color = u.foamTint.mul(shadeTint).mul(light).mul(vLight.y).mul(grain).toVar();
    const glint = select(isFine, pow(saturate(dot(n, vSunLocal)), 12).mul(1.4), float(0));
    color.addAssign(u.sunRad.mul(glint));
    // Lightning lights every droplet at once.
    color.addAssign(vec3(0.7, 0.8, 1).mul(u.flash.mul(skyBlend.mul(0.9).add(0.45))));
    const plume = vGlow.mul(coverage.mul(0.7).add(0.3));
    const glow = neon === null || vNeon === null
      ? plume : plume.add(vNeon.mul(neon.mul(NEON_SPRAY_GLOW)).mul(coverage.mul(0.6).add(0.4)));
    color.addAssign(glow);
    color.assign(mix(color, u.fogColor, vLight.z));

    // Only part of the glow is offered to bloom; the colour target already carries it.
    material.emissiveOut.assign(vec4(glow.mul(alpha.mul(0.5)), alpha));
    return vec4(color.mul(alpha), alpha);
  })();

  // The water tiles are empty beyond 0.9 of the tile radius.
  const geometry = createSpriteGeometry(0.9);
  const mesh = createParticleMesh('vfx.spray', geometry, material, pool.count, 22);
  return {
    mesh,
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
