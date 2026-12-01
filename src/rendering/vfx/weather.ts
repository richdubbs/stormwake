/**
 * One draw for the two camera-relative effects, both computed entirely in the vertex shader:
 *  - storm rain: world-anchored drops wrapped into a box around the camera (two parallax layers),
 *    streaked along their velocity relative to the camera;
 *  - speed droplets that rush past the edges of the frame above 150 kt.
 */
import * as THREE from 'three/webgpu';
import { VFXMaterial, cameraBasis, createParticleMesh, softFade, type VFXLayer } from './materialBase';
import { T, type Node } from './tsl';
import type { SharedUniforms } from './uniforms';

const NEAR_BOX = 24;
const FAR_BOX = 72;
const SPEED_DEPTH = 30;
const RAIN_FALL = 15;
/** Share of the camera velocity that bends the rain streaks. */
const CAMERA_BEND = 0.24;

export interface WeatherLayer extends VFXLayer {
  /**
   * rain: 0..1, speedFactor: 0..1 (150 kt -> 200 kt), travel: metres the camera has covered.
   * Returns false when there is nothing to draw.
   */
  update(rain: number, speedFactor: number, travel: number, time: number): boolean;
}

export function createWeatherLayer(
  u: SharedUniforms, sceneDepth: Node | null, rainCount: number, speedCount: number, rainAlpha = 1,
): WeatherLayer {
  const {
    Fn, If, Discard, float, vec2, vec3, vec4, fract, abs, max, exp, sin, cos, dot, cross, length, mix,
    smoothstep, saturate, select, normalize, positionGeometry, uv, cameraPosition, cameraWorldMatrix,
    cameraViewMatrix, cameraProjectionMatrix, uniform, varyingProperty, instanceIndex, uint, hash,
  } = T;

  const uRain: Node = uniform(0);
  const uSpeed: Node = uniform(0);
  const uTravel: Node = uniform(0);
  // Rain displacement, wrapped on the CPU so float precision never degrades over a long session.
  const uFallNear: Node = uniform(new THREE.Vector3());
  const uFallFar: Node = uniform(new THREE.Vector3());
  const uFallVelocity: Node = uniform(new THREE.Vector3(5, -RAIN_FALL, 2));

  const vShade: Node = varyingProperty('vec4', 'vWxShade'); // rgb colour, alpha
  const vShape: Node = varyingProperty('vec2', 'vWxShape'); // view z, isRain

  const material = new VFXMaterial('vfx.weather');

  material.positionNode = Fn(() => {
    const out = vec3(0, -100000, 0).toVar();
    vShade.assign(vec4(0));
    vShape.assign(vec2(-1, 0));
    const random = (n: number): Node => hash(instanceIndex.mul(uint(11)).add(uint(n * 7919))).toVar();
    const h1 = random(1);
    const h2 = random(2);
    const h3 = random(3);
    const h4 = random(4);
    const q = positionGeometry.xy;
    const { forward } = cameraBasis();

    If(instanceIndex.lessThan(uint(rainCount)), () => {
      If(h4.lessThan(uRain), () => {
        const isNear = instanceIndex.mod(uint(5)).lessThan(uint(3));
        const box = select(isNear, float(NEAR_BOX), float(FAR_BOX)).toVar();
        const fall = select(isNear, uFallNear, uFallFar);
        // Anchored in the world: moving the camera moves it through the rain.
        const centre = cameraPosition.add(forward.mul(box.mul(0.3)));
        const rel = fract(vec3(h1, h2, h3).add(fall.div(box)).sub(centre.div(box))).sub(0.5).toVar();
        const point = centre.add(rel.mul(box)).toVar();

        // True motion blur at 75 m/s turns rain into a hyperspace tunnel, so the camera only partly
        // bends the streaks: they keep their storm slant and lean into the direction of travel.
        const relative = uFallVelocity.sub(u.camVel.mul(CAMERA_BEND));
        const speed = length(relative);
        const direction = relative.div(max(speed, 0.01));
        const streakLength = speed.mul(0.034).clamp(0.35, 1.5).mul(h4.mul(0.55).add(0.65));
        const toEye = cameraPosition.sub(point);
        const distance = length(toEye).toVar();
        const side = normalize(cross(direction, toEye.div(max(distance, 0.01))));
        // Never thinner than about a pixel, but fade when widened so far drops stay faint.
        const baseWidth = select(isNear, float(0.011), float(0.02));
        const width = max(baseWidth, distance.mul(0.00105)).toVar();
        const corner = point.add(side.mul(q.x.mul(width))).add(direction.mul(q.y.mul(streakLength)));
        out.assign(corner);

        // A wide fade at the box faces: drops dissolve in and out, so wrapping never pops.
        const edge = float(1).sub(smoothstep(0.3, 0.5, max(max(abs(rel.x), abs(rel.y)), abs(rel.z))));
        const nearFade = smoothstep(0.7, 3.2, distance);
        const coverage = baseWidth.div(width).mul(0.55).add(0.45);
        const gust = sin(point.x.mul(0.11).add(point.z.mul(0.07)).add(u.time.mul(2.2))).mul(0.28).add(0.86);
        const baseAlpha = edge.mul(nearFade).mul(coverage).mul(gust).mul(select(isNear, float(0.32), float(0.24)));
        // Only the denser HIGH QUALITY rain adds a factor, so the other presets keep the same shader.
        const alpha = rainAlpha === 1 ? baseAlpha : baseAlpha.mul(rainAlpha);
        // Streaks catch the sky, the lightning and the sun behind them.
        const view = toEye.div(max(distance, 0.01)).negate();
        const backlight = saturate(dot(view, u.sunDir)).pow(4).mul(1.1);
        const light = u.skyRad.mul(1.25).add(u.sunRad.mul(backlight.add(0.18)))
          .add(vec3(0.75, 0.85, 1).mul(u.flash.mul(2.4))).add(vec3(0.1, 0.12, 0.14));
        vShade.assign(vec4(light, alpha));
        vShape.assign(vec2(dot(corner.sub(cameraPosition), forward).negate(), 1));
      });
    }).Else(() => {
      If(uSpeed.greaterThan(0.001), () => {
        // View space: drops stream along the direction opposite to the camera's motion.
        const depth = fract(h1.sub(uTravel.div(SPEED_DEPTH))).mul(SPEED_DEPTH).add(0.4).toVar();
        const angle = h2.mul(Math.PI * 2);
        const radius = mix(2.1, 7.5, h3);
        const head = vec3(cos(angle).mul(radius), sin(angle).mul(radius).mul(0.58).sub(0.25), depth.negate()).toVar();
        const motion = cameraViewMatrix.mul(vec4(u.camVel, 0)).xyz;
        const speed = length(motion);
        const heading = select(speed.greaterThan(1), motion.div(max(speed, 0.001)), vec3(0, 0, -1));
        const streakLength = speed.mul(0.012).clamp(0.25, 1.5).mul(h4.add(0.45));
        const tail = head.add(heading.mul(streakLength));
        const point = mix(tail, head, q.y.add(0.5)).toVar();
        const side = normalize(cross(heading, point));
        const width = max(float(0.017), depth.mul(0.0015)).mul(h4.add(0.6));
        const viewCorner = point.add(side.mul(q.x.mul(width)));
        const centreClip = cameraProjectionMatrix.mul(vec4(point, 1));
        const ndc = centreClip.xy.div(max(centreClip.w, 0.01));
        // Only the periphery: the racing line stays clean.
        const periphery = smoothstep(0.6, 1.0, length(ndc.mul(vec2(1, 1.05))));
        const depthFade = smoothstep(0.5, 2.2, depth).mul(float(1).sub(smoothstep(SPEED_DEPTH * 0.62, SPEED_DEPTH, depth)));
        out.assign(cameraWorldMatrix.mul(vec4(viewCorner, 1)).xyz);
        const light = u.skyRad.mul(1.5).add(u.sunRad.mul(0.75)).add(0.16)
          .add(vec3(0.75, 0.85, 1).mul(u.flash.mul(1.6)));
        vShade.assign(vec4(light, periphery.mul(depthFade).mul(uSpeed).mul(0.5)));
        vShape.assign(vec2(viewCorner.z, 0));
      });
    });
    return out;
  })();

  material.colorNode = Fn(() => {
    const p = uv().mul(2).sub(1);
    const across = exp(p.x.mul(p.x).mul(-3.2));
    // Bright leading end, soft trailing end.
    const along = saturate(float(1).sub(p.y.mul(p.y))).mul(p.y.mul(0.3).add(0.7));
    const alpha = vShade.w.mul(across).mul(along).toVar();
    Discard(alpha.lessThan(0.004));
    if (sceneDepth !== null) alpha.mulAssign(softFade(sceneDepth, vShape.x, float(0.5)));
    material.emissiveOut.assign(vec4(0));
    // Slightly more additive than opaque: water streaks add sparkle.
    return vec4(vShade.xyz.mul(alpha), alpha.mul(0.72));
  })();

  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = createParticleMesh('vfx.weather', geometry, material, rainCount + speedCount, 30);

  const wrapInto = (value: number, size: number): number => value - Math.floor(value / size) * size;

  return {
    mesh,
    update(rain: number, speedFactor: number, travel: number, time: number): boolean {
      uRain.value = rain;
      uSpeed.value = speedFactor;
      uTravel.value = wrapInto(travel, SPEED_DEPTH);
      const wind = u.wind.value as THREE.Vector3;
      const velocity = (uFallVelocity.value as THREE.Vector3).set(wind.x, -RAIN_FALL, wind.z);
      (uFallNear.value as THREE.Vector3).set(
        wrapInto(velocity.x * time, NEAR_BOX), wrapInto(velocity.y * time, NEAR_BOX), wrapInto(velocity.z * time, NEAR_BOX),
      );
      (uFallFar.value as THREE.Vector3).set(
        wrapInto(velocity.x * time, FAR_BOX), wrapInto(velocity.y * time, FAR_BOX), wrapInto(velocity.z * time, FAR_BOX),
      );
      // Draw only the half that is in use.
      const instanced = mesh as THREE.Mesh & { count: number };
      const needRain = rain > 0.001;
      const needSpeed = speedFactor > 0.001;
      instanced.count = needSpeed ? rainCount + speedCount : needRain ? rainCount : 0;
      return needRain || needSpeed;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
