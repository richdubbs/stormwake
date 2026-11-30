/**
 * Tumbling splinters and wreckage. Opaque and lit by the scene's own lights, so it writes correct
 * depth, normals and PBR attachments in the MRT pass without any special handling.
 */
import * as THREE from 'three/webgpu';
import { createRng } from '../../core/math';
import { COLOR_FIRE, DebrisKind } from './constants';
import { createParticleMesh, type VFXLayer } from './materialBase';
import type { ParticlePool } from './pool';
import { T, type Node } from './tsl';
import type { SharedUniforms } from './uniforms';

/** A broken plank: a bevel-less box with torn, jagged ends. */
function splinterGeometry(): THREE.BufferGeometry {
  const rng = createRng(0x5b1);
  const box = new THREE.BoxGeometry(1, 0.16, 0.3, 3, 1, 1);
  const position = box.getAttribute('position') as THREE.BufferAttribute;
  // Jitter by rounded position so shared corners move together and the mesh stays closed.
  const offsets = new Map<string, [number, number, number]>();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let o = offsets.get(key);
    if (!o) {
      const end = Math.abs(x) > 0.45 ? 1 : 0.25;
      o = [(rng() - 0.5) * 0.32 * end, (rng() - 0.5) * 0.07, (rng() - 0.5) * 0.14 * (1 + end)];
      offsets.set(key, o);
    }
    position.setXYZ(i, x + o[0], y + o[1], z + o[2]);
  }
  const faceted = box.toNonIndexed();
  box.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

export function createDebrisLayer(pool: ParticlePool, u: SharedUniforms): VFXLayer {
  const {
    Fn, If, float, vec3, vec4, floor, fract, max, sin, cos, dot, cross, length, mix, smoothstep, saturate, select,
    normalize, positionGeometry, normalGeometry, cameraPosition, cameraViewMatrix, varyingProperty,
  } = T;

  const aAttr: Node = pool.posAge.toAttribute();
  const bAttr: Node = pool.velSeed.toAttribute();
  const cAttr: Node = pool.meta.toAttribute();

  const vNormalWorld: Node = varyingProperty('vec3', 'vDebrisNormal');
  const vInfo: Node = varyingProperty('vec4', 'vDebrisInfo'); // metal, seed, hot, age
  const vGrain: Node = varyingProperty('vec3', 'vDebrisGrain');

  const material = new THREE.MeshStandardNodeMaterial();
  material.name = 'vfx.debris';
  material.fog = true;

  material.positionNode = Fn(() => {
    const a = vec4(aAttr).toVar();
    const b = vec4(bAttr).toVar();
    const c = vec4(cAttr).toVar();
    const out = vec3(0, -100000, 0).toVar();
    vNormalWorld.assign(vec3(0, 1, 0));
    vInfo.assign(vec4(0));
    vGrain.assign(vec3(0));

    If(c.x.greaterThan(0).and(a.w.lessThan(c.x)), () => {
      const slot = floor(c.z.div(16)).toVar();
      const kind = c.z.sub(slot.mul(16)).toVar();
      const seed = b.w.toVar();
      const metal = kind.equal(DebrisKind.Metal).or(kind.equal(DebrisKind.MetalSinking));
      const ageN = saturate(a.w.div(c.x));
      // Opaque pieces cannot fade, so they shrink away just before they reach the lens: a plank
      // passing a metre from the camera would otherwise cover a quarter of the screen.
      const lens = smoothstep(2.2, 9, length(a.xyz.sub(cameraPosition)));
      const scale = c.y.mul(float(1).sub(smoothstep(0.86, 1, ageN))).mul(lens);
      const shapeVary = vec3(
        fract(seed.mul(7.7)).mul(1.1).add(0.5),
        select(metal, float(0.55), float(1)).mul(fract(seed.mul(3.3)).add(0.55)),
        fract(seed.mul(5.1)).mul(0.75).add(0.4),
      );
      const local = positionGeometry.mul(shapeVary).mul(scale);
      const axis = normalize(vec3(sin(seed.mul(91)), cos(seed.mul(53)).mul(0.7), sin(seed.mul(37).add(1))));
      const angle = c.w;
      // Rodrigues rotation.
      const rotate = (v: Node): Node => v.mul(cos(angle))
        .add(cross(axis, v).mul(sin(angle)))
        .add(axis.mul(dot(axis, v).mul(float(1).sub(cos(angle)))));
      out.assign(a.xyz.add(rotate(local)));
      vNormalWorld.assign(rotate(normalGeometry.div(shapeVary)));
      const hot = select(slot.equal(COLOR_FIRE), max(float(1).sub(a.w.mul(0.9)), 0), float(0));
      vInfo.assign(vec4(select(metal, float(1), float(0)), seed, hot, a.w));
      vGrain.assign(positionGeometry);
    });
    return out;
  })();

  material.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vNormalWorld), 0)).xyz);

  material.colorNode = Fn(() => {
    const seed = vInfo.y;
    const grain = sin(vGrain.z.mul(61).add(sin(vGrain.x.mul(9).add(seed.mul(20))).mul(2.5))).mul(0.5).add(0.5);
    const wood = mix(vec3(0.17, 0.095, 0.042), vec3(0.55, 0.37, 0.19), fract(seed.mul(11.3)));
    // Broken ends show pale, freshly torn timber.
    const torn = smoothstep(0.38, 0.52, vGrain.x.abs());
    const timber = mix(wood.mul(grain.mul(0.45).add(0.72)), vec3(0.62, 0.45, 0.24), torn.mul(0.75));
    const steel = mix(vec3(0.045, 0.05, 0.056), vec3(0.2, 0.085, 0.04), fract(seed.mul(23.1)));
    return vec4(mix(timber, steel, vInfo.x), 1);
  })();

  material.roughnessNode = mix(float(0.78), float(0.42), vInfo.x);
  material.metalnessNode = mix(float(0), float(0.65), vInfo.x);
  // Wreckage glows only briefly, and mainly along its torn ends.
  const scorch = smoothstep(0.3, 0.5, vGrain.x.abs()).mul(0.94).add(0.06);
  material.emissiveNode = vec3(1.0, 0.16, 0.004).mul(vInfo.z.mul(vInfo.z).mul(vInfo.z).mul(2.1)).mul(scorch)
    .add(vec3(0.7, 0.8, 1).mul(u.flash.mul(0.05)));

  const geometry = splinterGeometry();
  const mesh = createParticleMesh('vfx.debris', geometry, material, pool.count, 0);
  return {
    mesh,
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
