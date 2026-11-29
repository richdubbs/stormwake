/**
 * Atmosphere shared by the scene fog and the sky dome horizon so distant geometry dissolves into
 * exactly the colour behind it. Two terms:
 *   - range haze that starts at `fogNear` and has almost closed by `fogFar` (aerial perspective)
 *   - analytic exponential height fog: densest at the water line, thinning with altitude
 * plus forward in-scattering toward the sun and a lift during lightning flashes.
 *
 * Installed as `scene.fogNode`, so every material with `fog !== false` gets it, both in a direct
 * render and inside the MRT scene pass (it only rewrites the `output` colour).
 */
import * as THREE from 'three/webgpu';
import {
  cameraPosition, dot, exp, float, Fn, fog, max, min, normalize, positionWorld, pow, select, uniform,
  vec3, length, clamp, mix, smoothstep,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { EnvironmentSpec } from '../core/types';

// three's TSL typings reject the valid uniform colour -> vec3 conversion.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

export class AtmosphereUniforms {
  /** Haze colour looking away from the sun (linear). */
  readonly color = uniform(new THREE.Color('#9ed6ee'));
  /** Colour of the forward-scatter lobe around the sun (linear, HDR). */
  readonly glowColor = uniform(new THREE.Color('#ffd9a8'));
  readonly glow = uniform(0.6);
  readonly sunDirection = uniform(new THREE.Vector3(0, 0.4, -1).normalize());
  readonly near = uniform(320);
  readonly far = uniform(3200);
  readonly heightDensity = uniform(0.0008);
  readonly heightFalloff = uniform(1 / 40);
  readonly heightBase = uniform(0);
  readonly maxOpacity = uniform(0.96);
  /** Lightning flash 0..1. */
  readonly flash = uniform(0);
  readonly flashColor = uniform(new THREE.Color('#c9dcff'));

  configure(env: EnvironmentSpec, sunDirection: THREE.Vector3): void {
    this.sunDirection.value.copy(sunDirection);
    this.near.value = env.fogNear;
    this.far.value = env.fogFar;
    this.color.value.set(env.fogColor);
    if (env.storm) {
      // The spec colour is the lit haze; the storm deck needs it a touch deeper.
      this.color.value.multiplyScalar(0.95);
      this.glowColor.value.set(env.sunColor).multiplyScalar(0.12);
      this.glow.value = 1;
      this.heightDensity.value = env.fogHeightDensity * 0.55;
      this.heightFalloff.value = 1 / 48;
      this.maxOpacity.value = 0.97;
    } else {
      this.color.value.multiplyScalar(0.86);
      this.glowColor.value.set(env.sunColor).multiplyScalar(0.55);
      this.glow.value = 1;
      this.heightDensity.value = env.fogHeightDensity * 0.2;
      this.heightFalloff.value = 1 / 34;
      this.maxOpacity.value = 0.95;
    }
  }
}

/** Haze colour seen along a normalized world-space view direction. */
export const atmosphereColor = (u: AtmosphereUniforms, dir: Node<'vec3'>): Node<'vec3'> => {
  const toSun = max(dot(dir, u.sunDirection), 0);
  const lobe = pow(toSun, 6).mul(0.55).add(pow(toSun, 48).mul(0.75));
  const base = vec3(u.color as Loose).add(vec3(u.glowColor as Loose).mul(lobe).mul(u.glow));
  return base.add(vec3(u.flashColor as Loose).mul(u.flash.mul(0.2))) as unknown as Node<'vec3'>;
};

/** 0..maxOpacity fog amount for the current fragment. */
export const atmosphereFactor = (u: AtmosphereUniforms): Node<'float'> =>
  Fn(() => {
    const ray = positionWorld.sub(cameraPosition);
    const dist = length(ray);
    const range = max(dist.sub(u.near), 0).div(max(u.far.sub(u.near), 1));
    const haze = float(1).sub(exp(range.mul(-2.7)));

    const camH = clamp(cameraPosition.y.sub(u.heightBase), -6, 600);
    const fragH = clamp(positionWorld.y.sub(u.heightBase), -6, 600);
    const dh = fragH.sub(camH).mul(u.heightFalloff).toVar();
    const safe = select(dh.abs().lessThan(0.001), float(0.001), dh);
    const integral = float(1).sub(exp(safe.negate())).div(safe);
    const pathLength = max(dist.sub(u.near.mul(0.18)), 0);
    const optical = u.heightDensity.mul(pathLength).mul(exp(camH.mul(u.heightFalloff).negate())).mul(integral);
    const low = float(1).sub(exp(optical.negate()));

    const total = float(1).sub(float(1).sub(haze).mul(float(1).sub(low)));
    return min(total, u.maxOpacity);
  })() as unknown as Node<'float'>;

/** The node to assign to `scene.fogNode`. */
export function createAtmosphereFogNode(u: AtmosphereUniforms): Node {
  const colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    // Haze looking steeply down at nearby water stays a little darker than the horizon band.
    const downward = smoothstep(0.0, 0.55, dir.y.negate());
    return mix(atmosphereColor(u, dir), atmosphereColor(u, dir).mul(0.72), downward);
  })();
  return fog(colorNode, atmosphereFactor(u)) as unknown as Node;
}
