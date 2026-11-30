/**
 * Stand-in water for the pipeline dev page. NOT the game's water. It exists to prove that a
 * transparent material sampling `viewportSharedTexture` and `viewportDepthTexture` works both
 * rendered directly and inside the MRT scene pass, and to give SSR / fog / bloom something wet.
 */
import * as THREE from 'three/webgpu';
import {
  cameraFar, cameraNear, cameraViewMatrix, clamp, color, cos, exp, float, Fn, max, mix, normalize,
  perspectiveDepthToViewZ, positionLocal, positionView, positionWorld, screenUV, select, sin, smoothstep,
  texture, uniform, varying, vec2, vec3, vec4, viewportDepthTexture, viewportSharedTexture,
} from 'three/tsl';

export interface WaterLook {
  extinction: [number, number, number];
  inscatter: [number, number, number];
  foam: string;
  amplitude: number;
  detail: number;
  roughness: number;
}

export interface DevWater {
  mesh: THREE.Mesh;
  time: THREE.UniformNode<'float', number>;
  height(x: number, z: number, t: number): number;
  dispose(): void;
}

// direction x, direction z, wavelength, amplitude
const WAVES: [number, number, number, number][] = [
  [0.82, 0.57, 23, 0.13],
  [-0.31, 0.95, 13.5, 0.075],
  [0.97, -0.24, 7.3, 0.038],
  [-0.74, -0.67, 4.1, 0.02],
];

export function createDevWater(look: WaterLook, noise: THREE.Texture, size = 2600): DevWater {
  // a grid warped so triangles are small near the origin and large toward the horizon
  const segments = 420;
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const warp = (v: number) => Math.sign(v) * (Math.abs(v) * 0.07 + Math.pow(Math.abs(v), 3.2) * 0.93) * size;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, warp(pos.getX(i)), 0, warp(pos.getZ(i)));
  geometry.computeBoundingSphere();

  const time = uniform(0);
  const amp = look.amplitude;

  const material = new THREE.MeshStandardNodeMaterial();
  material.transparent = true;
  material.depthWrite = true;
  material.metalness = 0;
  material.roughness = look.roughness;
  material.color.set('#000000');

  const waveAt = (x: THREE.Node<'float'>, z: THREE.Node<'float'>) => {
    let h: THREE.Node<'float'> = float(0);
    let dx: THREE.Node<'float'> = float(0);
    let dz: THREE.Node<'float'> = float(0);
    for (const [wx, wz, len, a] of WAVES) {
      const k = (Math.PI * 2) / len;
      const w = Math.sqrt(9.81 * k);
      const phase = x.mul(wx * k).add(z.mul(wz * k)).sub(time.mul(w));
      h = h.add(sin(phase).mul(a * amp));
      const slope = cos(phase).mul(a * amp * k);
      dx = dx.add(slope.mul(wx));
      dz = dz.add(slope.mul(wz));
    }
    return { h, dx, dz };
  };

  material.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const fade = float(1).sub(smoothstep(150, 520, p.xz.length()));
    p.y.addAssign(waveAt(p.x, p.z).h.mul(fade));
    return p;
  })();

  const noiseNode = texture(noise);
  const vWorldXZ = varying(positionLocal.xz, 'vWaterXZ');

  const worldNormal = Fn(() => {
    const x = vWorldXZ.x;
    const z = vWorldXZ.y;
    const dist = positionView.z.negate();
    const base = waveAt(x, z);
    const fade = float(1).sub(smoothstep(60, 520, dist));
    // two scrolling slope octaves from the noise texture
    const e = float(1 / 256);
    const slopeAt = (uvw: THREE.Node<'vec2'>) => vec2(
      noiseNode.sample(uvw.add(vec2(e, 0))).a.sub(noiseNode.sample(uvw.sub(vec2(e, 0))).a),
      noiseNode.sample(uvw.add(vec2(0, e))).a.sub(noiseNode.sample(uvw.sub(vec2(0, e))).a),
    );
    const s1 = slopeAt(vec2(x, z).mul(0.061).add(vec2(time.mul(0.021), time.mul(0.012))));
    const s2 = slopeAt(vec2(x, z).mul(0.173).sub(vec2(time.mul(0.017), time.mul(0.034))));
    const detailFade = float(1).sub(smoothstep(40, 260, dist).mul(0.78));
    const d = s1.mul(1.4).add(s2.mul(0.9)).mul(look.detail).mul(detailFade);
    return normalize(vec3(base.dx.mul(fade).add(d.x).negate(), 1, base.dz.mul(fade).add(d.y).negate()));
  })();

  material.normalNode = normalize(cameraViewMatrix.mul(vec4(worldNormal, 0)).xyz);

  // One depth node, created OUTSIDE Fn() and sampled at several UVs. r187 keeps a framebuffer
  // clone per viewport node and never frees it; Fn bodies re-run on every material rebuild.
  const viewportDepth = viewportDepthTexture();

  material.backdropNode = Fn(() => {
    const viewDistance = positionView.z.negate();
    const surfaceZ = positionView.z;
    const wobble = worldNormal.xz.mul(0.035).div(viewDistance.mul(0.045).add(1));
    const bentUV = clamp(screenUV.add(wobble), vec2(0.001), vec2(0.999));
    const bentZ = perspectiveDepthToViewZ(viewportDepth.sample(bentUV).r, cameraNear, cameraFar);
    // never refract something that is in front of the surface (hull, column)
    const valid = bentZ.lessThan(surfaceZ);
    const uvR = select(valid, bentUV, screenUV);
    const sceneZ = perspectiveDepthToViewZ(viewportDepth.sample(uvR).r, cameraNear, cameraFar);
    const thickness = max(surfaceZ.sub(sceneZ), 0).toVar();
    const behind = viewportSharedTexture(uvR).rgb;
    const k = vec3(...look.extinction);
    const transmit = exp(k.mul(thickness).negate());
    const volume = behind.mul(transmit).add(vec3(...look.inscatter).mul(float(1).sub(transmit)));
    // shoreline froth where geometry pierces the surface
    const froth = noiseNode.sample(positionWorld.xz.mul(0.24).add(time.mul(0.03))).b;
    const edge = smoothstep(0.55, 0.02, thickness.add(froth.mul(0.5).sub(0.2)));
    return mix(volume, color(look.foam).mul(0.85), edge.mul(0.9));
  })();

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'DevWater';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  return {
    mesh,
    time,
    height(x, z, t) {
      let h = 0;
      for (const [wx, wz, len, a] of WAVES) {
        const k = (Math.PI * 2) / len;
        h += Math.sin(x * wx * k + z * wz * k - t * Math.sqrt(9.81 * k)) * a * amp;
      }
      return h;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
