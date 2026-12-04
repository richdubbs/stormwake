/** Soft billows: water mist, airborne vapour trails, wood dust, and explosion fire turning to smoke. */
import * as THREE from 'three/webgpu';
import { MistKind } from './constants';
import {
  VFXMaterial, cameraBasis, chaseSeeThrough, courseVeil, createParticleMesh, createSpriteGeometry, fogAmount, slotColor,
  softFade, type VFXLayer,
} from './materialBase';
import type { ParticlePool } from './pool';
import type { SpriteAtlases } from './textures';
import { T, type Node } from './tsl';
import type { SharedUniforms } from './uniforms';

/** Per kind: [growth over life, opacity, motion stretch s, max stretch ratio]. */
const LOOK: ReadonlyArray<readonly [number, number, number, number]> = [
  [2.1, 0.38, 0.006, 0.6], // mist
  [2.8, 0.34, 0.05, 3.5], // vapour
  [1.7, 1.0, 0.0, 0.0], // fire
  [2.6, 0.7, 0.0, 0.0], // smoke
  [2.2, 0.55, 0.0, 0.0], // dust
];

export function createMistLayer(
  pool: ParticlePool, u: SharedUniforms, atlases: SpriteAtlases, sceneDepth: Node | null,
): VFXLayer {
  const {
    Fn, If, Discard, float, vec2, vec3, vec4, floor, fract, mod, max, min, pow, exp, sin, cos, sqrt, dot, length,
    mix, smoothstep, saturate, select, normalize, positionGeometry, uv, cameraPosition, texture, uniformArray,
    varyingProperty, int,
  } = T;

  const look: Node = uniformArray(LOOK.map((r) => new THREE.Vector4(r[0], r[1], r[2], r[3])), 'vec4');
  const aAttr: Node = pool.posAge.toAttribute();
  const bAttr: Node = pool.velSeed.toAttribute();
  const cAttr: Node = pool.meta.toAttribute();

  const vUv: Node = varyingProperty('vec2', 'vMistUv');
  const vShade: Node = varyingProperty('vec4', 'vMistShade'); // ageN, kind, opacity, heat
  const vSunLocal: Node = varyingProperty('vec3', 'vMistSun');
  const vUpLocal: Node = varyingProperty('vec3', 'vMistUp');
  const vLight: Node = varyingProperty('vec4', 'vMistLight'); // forward scatter, size, fog, view z
  const vGlow: Node = varyingProperty('vec3', 'vMistGlow');
  const vTone: Node = varyingProperty('float', 'vMistTone');

  const material = new VFXMaterial('vfx.mist');

  material.positionNode = Fn(() => {
    const a = vec4(aAttr).toVar();
    const b = vec4(bAttr).toVar();
    const c = vec4(cAttr).toVar();
    const out = vec3(0, -100000, 0).toVar();
    vUv.assign(vec2(0));
    vShade.assign(vec4(0));
    vSunLocal.assign(vec3(0, 1, 0));
    vUpLocal.assign(vec3(0, 1, 0));
    vLight.assign(vec4(0, 1, 0, -1));
    vGlow.assign(vec3(0));
    vTone.assign(1);

    If(c.x.greaterThan(0).and(a.w.lessThan(c.x)), () => {
      const slot = floor(c.z.div(16)).toVar();
      const kind = c.z.sub(slot.mul(16)).toVar();
      const props = vec4(look.element(int(kind))).toVar();
      const ageN = saturate(a.w.div(c.x)).toVar();
      const seed = b.w.toVar();
      const center = a.xyz.toVar();
      const { right, up, forward } = cameraBasis();
      const toCenter = center.sub(cameraPosition).toVar();
      const distance = length(toCenter).toVar();
      const isFire = kind.equal(MistKind.Fire);

      const inverse = float(1).sub(ageN);
      const grow = props.x.mul(float(1).sub(inverse.mul(inverse))).add(1);
      const size = min(c.y.mul(grow).mul(select(kind.lessThan(1.5), u.spraySize, float(1))), distance.mul(0.5).add(0.1)).toVar();

      const turn = seed.mul(Math.PI * 2).add(a.w.mul(fract(seed.mul(9.1)).sub(0.5).mul(1.5)));
      const rel = b.xyz.sub(u.camVel.mul(0.7));
      const sx = dot(rel, right);
      const sy = dot(rel, up);
      const speed = sqrt(sx.mul(sx).add(sy.mul(sy))).toVar();
      const stretched = props.z.greaterThan(0).and(speed.greaterThan(3));
      const axis = select(stretched, vec2(sx, sy).div(max(speed, 0.001)), vec2(cos(turn), sin(turn))).toVar();
      const stretch = select(stretched, min(min(speed.mul(props.z), size.mul(props.w)), distance.mul(0.09)), float(0)).toVar();
      const along = right.mul(axis.x).add(up.mul(axis.y)).toVar();
      const across = right.mul(axis.y).sub(up.mul(axis.x)).toVar();
      const q = positionGeometry.xy;
      const corner = center.add(across.mul(q.x.mul(size))).add(along.mul(q.y.mul(size.add(stretch))));
      out.assign(corner);

      const variant = floor(fract(seed.mul(13.17)).mul(3.999));
      vUv.assign(uv().add(vec2(mod(variant, 2), floor(variant.div(2)))).mul(0.5));

      const fadeIn = smoothstep(0, select(isFire, float(0.02), float(0.16)), a.w);
      const fadeOut = pow(max(inverse, 0), 1.25);
      // Big soft sprites cost a lot of overdraw close to the lens, so they dissolve early.
      const nearFade = smoothstep(size.mul(0.35).add(2), size.mul(1.15).add(9), distance);
      const opacity = props.y.mul(fadeIn).mul(fadeOut).mul(nearFade)
        .mul(size.div(size.add(stretch.mul(0.5)))).toVar();
      If(kind.lessThan(1.5), () => {
        const own = slot.equal(u.playerSlot);
        const strength = select(own, float(0.96), float(0.85));
        const spread = select(own, float(0.08), float(0.8));
        opacity.mulAssign(chaseSeeThrough(u, center, distance, strength, spread).mul(u.sprayOpacity).mul(courseVeil(u, center, distance)));
        opacity.mulAssign(u.cover);
      });
      vShade.assign(vec4(ageN, kind, opacity, c.w));

      const view = normalize(toCenter);
      const toViewer = view.negate();
      vSunLocal.assign(vec3(dot(u.sunDir, across), dot(u.sunDir, along), dot(u.sunDir, toViewer)));
      vUpLocal.assign(vec3(across.y, along.y, toViewer.y));
      const towardSun = saturate(dot(view, u.sunDir));
      const viewZ = dot(corner.sub(cameraPosition), forward).negate();
      vLight.assign(vec4(pow(towardSun, 6).mul(1.3).add(pow(towardSun, 2).mul(0.25)), size, fogAmount(u, distance), viewZ));

      // Billows differ in brightness, which is what gives a smoke column its shape.
      vTone.assign(fract(seed.mul(61.7)));
      const glow = select(isFire, float(0), c.w.mul(exp(a.w.mul(-2.6))));
      vGlow.assign(slotColor(u, slot).mul(glow.mul(1.5)));
    });
    return out;
  })();

  material.colorNode = Fn(() => {
    const tex = texture(atlases.puff, vUv);
    const ageN = vShade.x;
    const kind = vShade.y;
    const isFire = kind.greaterThan(1.5).and(kind.lessThan(2.5));
    const isSmoke = kind.greaterThan(2.5).and(kind.lessThan(3.5));
    const isDust = kind.greaterThan(3.5);

    const erosion = smoothstep(0.25, 1, ageN);
    const coverage = saturate(tex.r.sub(tex.a.mul(erosion).mul(0.5)).sub(erosion.mul(0.12)).mul(erosion.mul(0.5).add(1.15))).toVar();
    const opacity = coverage.mul(vShade.z).toVar();
    Discard(opacity.lessThan(0.008));
    if (sceneDepth !== null) opacity.mulAssign(softFade(sceneDepth, vLight.w, max(vLight.y.mul(0.4), 0.6)));

    const nxy = vec2(tex.g.mul(2).sub(1), tex.b.mul(2).sub(1));
    const n = normalize(vec3(nxy, sqrt(max(float(1).sub(dot(nxy, nxy)), 0.08))));
    const diffuse = saturate(dot(n, vSunLocal).mul(0.6).add(0.4));
    const skyBlend = saturate(dot(n, vUpLocal).mul(0.5).add(0.5));
    const ambient = mix(u.groundRad, u.skyRad, skyBlend);
    const sun = u.sunRad.mul(diffuse.mul(0.72).add(vLight.x));
    const water = u.foamTint.mul(sun.add(ambient));
    const soot = mix(float(0.45), float(2.1), vTone.mul(vTone)).mul(tex.a.mul(0.55).add(0.72));
    // Soot is black where it leaves the fire and greys as it mixes with the steam and air.
    const thinned = smoothstep(0.25, 0.95, ageN);
    const sootColor = mix(vec3(0.055, 0.047, 0.043), vec3(0.17, 0.165, 0.162), thinned);
    const smoke = sootColor.mul(soot).mul(sun.mul(1.25).add(ambient.mul(1.2)).add(0.2));
    const dust = vec3(0.42, 0.31, 0.2).mul(sun.add(ambient));
    const albedo = select(isFire.or(isSmoke), smoke, select(isDust, dust, water)).toVar();
    albedo.addAssign(vec3(0.7, 0.8, 1).mul(u.flash.mul(select(isSmoke, float(0.12), float(0.7)))));
    albedo.addAssign(vGlow);
    albedo.assign(mix(albedo, u.fogColor, vLight.z));

    // Fire: a temperature field that cools into soot, with noisy tongues.
    const heat = vShade.w.mul(float(1).sub(smoothstep(0.08, 0.8, ageN)));
    // Held below white-hot except in the densest tongues, so the fireball keeps its orange.
    const temperature = saturate(heat.mul(coverage.mul(0.74).add(0.2)).add(tex.a.sub(0.55).mul(0.9).mul(heat))).toVar();
    // Kept saturated and moderately bright: AgX bleaches very hot colours to white.
    const flame = mix(
      mix(vec3(0.22, 0.012, 0.0), vec3(1.0, 0.13, 0.002), smoothstep(0.08, 0.42, temperature)),
      mix(vec3(1.0, 0.3, 0.006), vec3(1.0, 0.66, 0.16), smoothstep(0.74, 1, temperature)),
      smoothstep(0.42, 0.78, temperature),
    );
    const brightness = pow(temperature, 2.1).mul(4.9).mul(smoothstep(0.04, 0.2, temperature));
    const fire = select(isFire, flame.mul(brightness).mul(float(1).sub(vLight.z)), vec3(0));

    // The fireball occludes what is behind it, so its colour does not wash out against the sky.
    const smokeDensity = mix(float(0.86), float(0.92), smoothstep(0.1, 0.45, ageN));
    const alpha = select(isFire, opacity.mul(smokeDensity), opacity).toVar();
    const additive = fire.mul(opacity).toVar();
    // The colour target already carries the flame; offering all of it to bloom again turns it cream.
    const emissivePart = additive.mul(0.3).add(vGlow.mul(alpha.mul(0.5)));
    material.emissiveOut.assign(vec4(emissivePart, alpha));
    return vec4(albedo.mul(alpha).add(additive), alpha);
  })();

  // The puff tiles are empty beyond 0.97 of the tile radius.
  const geometry = createSpriteGeometry(0.97);
  // After the water, so fire and smoke wrap around the columns they come with.
  const mesh = createParticleMesh('vfx.mist', geometry, material, pool.count, 22.5);
  return {
    mesh,
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
