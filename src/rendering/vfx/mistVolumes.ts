/**
 * Standing mist at waterfall bases and in gorges. Each puff is a pure function of its instance
 * index and time, so it needs no simulation and never pops when the camera moves.
 */
import * as THREE from 'three/webgpu';
import type { MistVolume } from '../../core/types';
import { MAX_MIST_VOLUMES } from './constants';
import {
  VFXMaterial, cameraBasis, createParticleMesh, createSpriteGeometry, fogAmount, softFade, type VFXLayer,
} from './materialBase';
import type { SpriteAtlases } from './textures';
import { T, type Node } from './tsl';
import type { SharedUniforms } from './uniforms';

const MAX_SOURCE_VOLUMES = 256;
const RESELECT_INTERVAL = 0.4;
const PUFFS_PER_VOLUME = 85;

export interface MistVolumeLayer extends VFXLayer {
  set(volumes: readonly MistVolume[]): void;
  /** Keeps the nearest MAX_MIST_VOLUMES active. Returns the number of live volumes. */
  update(time: number, cameraPosition: THREE.Vector3): number;
}

export function createMistVolumeLayer(
  u: SharedUniforms, atlases: SpriteAtlases, sceneDepth: Node | null, puffCount: number,
): MistVolumeLayer {
  const {
    Fn, Discard, float, vec2, vec3, vec4, floor, fract, mod, max, min, pow, sin, cos, sqrt, dot, length,
    mix, smoothstep, saturate, normalize, positionGeometry, uv, cameraPosition, texture, uniformArray, uniform,
    varyingProperty, instanceIndex, uint, int, hash,
  } = T;

  const shapes = Array.from({ length: MAX_MIST_VOLUMES }, () => new THREE.Vector4(0, -1e5, 0, 1));
  const extras = Array.from({ length: MAX_MIST_VOLUMES }, () => new THREE.Vector4(1, 0, 0, 0));
  const uShapes: Node = uniformArray(shapes, 'vec4'); // x y z radius
  const uExtras: Node = uniformArray(extras, 'vec4'); // height, density
  const uActive: Node = uniform(1, 'uint');

  const vUv: Node = varyingProperty('vec2', 'vVolUv');
  const vShade: Node = varyingProperty('vec4', 'vVolShade'); // opacity, size, view z, fog
  const vSunLocal: Node = varyingProperty('vec3', 'vVolSun');
  const vUpLocal: Node = varyingProperty('vec3', 'vVolUp');
  const vScatter: Node = varyingProperty('float', 'vVolScatter');

  const material = new VFXMaterial('vfx.mistVolume');

  material.positionNode = Fn(() => {
    const volume = int(instanceIndex.mod(uActive));
    const shape = vec4(uShapes.element(volume)).toVar();
    const extra = vec4(uExtras.element(volume)).toVar();
    const random = (n: number): Node => hash(instanceIndex.mul(uint(7)).add(uint(n * 1013))).toVar();
    const h1 = random(1);
    const h2 = random(2);
    const h3 = random(3);
    const h4 = random(4);
    const h5 = random(5);
    const radius = shape.w;
    const height = extra.x;

    const rate = h4.mul(0.09).add(0.07);
    const phase = fract(u.time.mul(rate).add(h5)).toVar();
    const angle = h1.mul(Math.PI * 2).add(u.time.mul(h2.sub(0.5).mul(0.12)));
    const reach = sqrt(h2).mul(radius).mul(phase.mul(0.5).add(0.7));
    // Billows climb quickly out of the impact zone, then hang and spread.
    const climb = float(1).sub(float(1).sub(phase).mul(float(1).sub(phase)));
    const center = vec3(
      shape.x.add(cos(angle).mul(reach)).add(u.wind.x.mul(phase.mul(0.9))),
      shape.y.add(height.mul(climb).mul(h3.mul(0.75).add(0.12))),
      shape.z.add(sin(angle).mul(reach)).add(u.wind.z.mul(phase.mul(0.9))),
    ).toVar();
    const size = max(min(radius.mul(0.55), height.mul(0.9)).mul(h3.mul(0.7).add(0.65)).mul(phase.mul(0.9).add(0.55)), 1.2).toVar();

    const { right, up, forward } = cameraBasis();
    const toCenter = center.sub(cameraPosition).toVar();
    const distance = length(toCenter).toVar();
    const turn = h1.mul(40).add(u.time.mul(h4.sub(0.5).mul(0.35)));
    const along = right.mul(cos(turn)).add(up.mul(sin(turn))).toVar();
    const across = right.mul(sin(turn)).sub(up.mul(cos(turn))).toVar();
    const q = positionGeometry.xy;
    const clamped = min(size, distance.mul(0.7).add(1)).toVar();
    const corner = center.add(across.mul(q.x.mul(clamped))).add(along.mul(q.y.mul(clamped.mul(0.82))));

    const variant = floor(h2.mul(3.999));
    vUv.assign(uv().add(vec2(mod(variant, 2), floor(variant.div(2)))).mul(0.5));

    const swell = sin(phase.mul(Math.PI));
    const nearFade = smoothstep(clamped.mul(0.45).add(2), clamped.mul(1.4).add(11), distance);
    const opacity = extra.y.mul(pow(max(swell, 0), 0.8)).mul(0.44).mul(nearFade);
    const viewZ = dot(corner.sub(cameraPosition), forward).negate();
    vShade.assign(vec4(opacity, clamped, viewZ, fogAmount(u, distance)));

    const view = normalize(toCenter);
    const toViewer = view.negate();
    vSunLocal.assign(vec3(dot(u.sunDir, across), dot(u.sunDir, along), dot(u.sunDir, toViewer)));
    vUpLocal.assign(vec3(across.y, along.y, toViewer.y));
    const towardSun = saturate(dot(view, u.sunDir));
    vScatter.assign(pow(towardSun, 5).mul(1.1).add(pow(towardSun, 2).mul(0.22)));
    return corner;
  })();

  material.colorNode = Fn(() => {
    const tex = texture(atlases.puff, vUv);
    const alpha = tex.r.mul(vShade.x).toVar();
    Discard(alpha.lessThan(0.006));
    if (sceneDepth !== null) alpha.mulAssign(softFade(sceneDepth, vShade.z, max(vShade.y.mul(0.42), 1)));
    const nxy = vec2(tex.g.mul(2).sub(1), tex.b.mul(2).sub(1));
    const n = normalize(vec3(nxy, sqrt(max(float(1).sub(dot(nxy, nxy)), 0.08))));
    const diffuse = saturate(dot(n, vSunLocal).mul(0.55).add(0.4));
    const ambient = mix(u.groundRad, u.skyRad, saturate(dot(n, vUpLocal).mul(0.5).add(0.5)));
    const color = u.foamTint.mul(u.sunRad.mul(diffuse.mul(0.55).add(vScatter)).add(ambient.mul(1.06))).toVar();
    color.addAssign(vec3(0.7, 0.8, 1).mul(u.flash.mul(0.55)));
    color.assign(mix(color, u.fogColor, vShade.w));
    material.emissiveOut.assign(vec4(vec3(0), alpha));
    return vec4(color.mul(alpha), alpha);
  })();

  const geometry = createSpriteGeometry(0.97);
  const mesh = createParticleMesh('vfx.mistVolumes', geometry, material, puffCount, 20);

  // Copies of the caller's volumes, plus fixed scratch for the nearest-N selection.
  const source = new Float32Array(MAX_SOURCE_VOLUMES * 6);
  let sourceCount = 0;
  let active = 0;
  let nextSelect = 0;
  const bestIndex = new Int32Array(MAX_MIST_VOLUMES);
  const bestScore = new Float64Array(MAX_MIST_VOLUMES);

  const select = (camera: THREE.Vector3): void => {
    let n = 0;
    for (let i = 0; i < sourceCount; i++) {
      const o = i * 6;
      const dx = source[o]! - camera.x;
      const dy = source[o + 1]! - camera.y;
      const dz = source[o + 2]! - camera.z;
      const score = Math.sqrt(dx * dx + dy * dy + dz * dz) - source[o + 3]!;
      // Insertion into a sorted fixed array: no allocations.
      if (n === MAX_MIST_VOLUMES && score >= bestScore[n - 1]!) continue;
      let k = n < MAX_MIST_VOLUMES ? n : n - 1;
      while (k > 0 && bestScore[k - 1]! > score) {
        bestScore[k] = bestScore[k - 1]!;
        bestIndex[k] = bestIndex[k - 1]!;
        k--;
      }
      bestScore[k] = score;
      bestIndex[k] = i;
      if (n < MAX_MIST_VOLUMES) n++;
    }
    for (let k = 0; k < n; k++) {
      const o = bestIndex[k]! * 6;
      shapes[k]!.set(source[o]!, source[o + 1]!, source[o + 2]!, source[o + 3]!);
      extras[k]!.set(source[o + 4]!, source[o + 5]!, 0, 0);
    }
    active = n;
    uActive.value = Math.max(1, n);
  };

  return {
    mesh,
    set(volumes: readonly MistVolume[]): void {
      sourceCount = Math.min(MAX_SOURCE_VOLUMES, volumes.length);
      for (let i = 0; i < sourceCount; i++) {
        const v = volumes[i]!;
        const o = i * 6;
        source[o] = v.x;
        source[o + 1] = v.y;
        source[o + 2] = v.z;
        source[o + 3] = Math.max(0.5, v.radius);
        source[o + 4] = Math.max(0.5, v.height);
        source[o + 5] = Math.max(0, Math.min(1, v.density));
      }
      nextSelect = -Infinity;
      if (sourceCount === 0) active = 0;
    },
    update(time: number, camera: THREE.Vector3): number {
      if (sourceCount > 0 && (time >= nextSelect || time < nextSelect - RESELECT_INTERVAL * 2)) {
        select(camera);
        nextSelect = time + RESELECT_INTERVAL;
      }
      // Share puffs so a single small volume does not receive the whole budget.
      (mesh as THREE.Mesh & { count: number }).count = Math.min(puffCount, active * PUFFS_PER_VOLUME);
      return active;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
