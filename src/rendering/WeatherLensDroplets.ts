/**
 * Draws the lens droplet simulation into a small "lens map" render target that the post graph
 * uses to refract the final image:
 *
 *   rg  refraction offset in screen UV units (premultiplied by coverage after blending)
 *   b   rim factor 0 centre .. 1 edge          (premultiplied)
 *   a   coverage
 *
 * One instanced draw into its own target, outside the scene pass, so it never touches the MRT
 * contract. Uses `fragmentNode` on purpose: the map is signed.
 */
import * as THREE from 'three/webgpu';
import { attribute, Fn, float, vec2, vec4, positionGeometry, varying, length, atan, sin, smoothstep, fwidth, mix, max, min, clamp, cos, uniform } from 'three/tsl';
import { LensDropletSim } from './WeatherLensSim';

const QUAD_PAD = 1.3;

export class LensDropletLayer {
  readonly sim: LensDropletSim;
  readonly target: THREE.RenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material = new THREE.NodeMaterial();
  private readonly attrA: THREE.InstancedBufferAttribute;
  private readonly attrB: THREE.InstancedBufferAttribute;
  private readonly aspect = uniform(16 / 9);
  private readonly clearColor = new THREE.Color();
  private dirty = true;

  constructor(capacity = 640) {
    this.sim = new LensDropletSim(capacity);
    this.target = new THREE.RenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.target.texture.name = 'LensDroplets';
    this.target.texture.generateMipmaps = false;

    const quad = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(quad, 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrA = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.attrB = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.attrA.setUsage(THREE.DynamicDrawUsage);
    this.attrB.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('lensA', this.attrA);
    this.geometry.setAttribute('lensB', this.attrB);
    this.geometry.instanceCount = 1;

    this.buildMaterial();
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  private buildMaterial(): void {
    const aspect = this.aspect;
    const a = attribute<'vec4'>('lensA', 'vec4');
    const b = attribute<'vec4'>('lensB', 'vec4');
    const local = positionGeometry.xy.mul(QUAD_PAD);

    const vLocal = varying(local, 'vLensLocal');
    const vShape = varying(vec4(a.z, a.w, b.x, b.y), 'vLensShape'); // radius, stretch, angle, alpha
    const vMisc = varying(vec2(b.z, b.w), 'vLensMisc'); // seed, kind

    this.material.vertexNode = Fn(() => {
      const r = a.z;
      const half = vec2(r, r.mul(a.w));
      const p = local.mul(half);
      const c = cos(b.x);
      const s = sin(b.x);
      const rot = vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
      const world = a.xy.add(rot);
      return vec4(world.x.div(aspect).mul(2).sub(1), float(1).sub(world.y.mul(2)), 0, 1);
    })();

    this.material.fragmentNode = Fn(() => {
      const radius = vShape.x;
      const stretch = vShape.y;
      const ang = vShape.z;
      const alpha = vShape.w;
      const seed = vMisc.x;
      const kind = vMisc.y;
      const isRunner = smoothstep(1.5, 1.9, kind).mul(float(1).sub(smoothstep(2.1, 2.5, kind)));
      const isStreak = smoothstep(3.5, 3.9, kind);

      // Irregular surface-tension outline; runners pull into a teardrop with the tail uphill.
      const lp = vLocal.toVar();
      const tail = max(lp.y.negate(), 0).mul(isRunner).mul(0.55);
      const q = vec2(lp.x.mul(tail.add(1)), lp.y);
      const theta = atan(q.y, q.x);
      const wobble = sin(theta.mul(3).add(seed.mul(41))).mul(0.075)
        .add(sin(theta.mul(5).add(seed.mul(97))).mul(0.045))
        .add(sin(theta.mul(2).add(seed.mul(13))).mul(0.055))
        .mul(float(1).sub(isStreak));
      const drop = length(q).div(wobble.add(1));
      // film: a soft vertical ribbon with rounded, fading ends
      const ribbon = length(vec2(
        lp.x.add(sin(lp.y.mul(2.3).add(seed.mul(31))).mul(0.16)),
        max(lp.y.abs().mul(stretch).sub(stretch.sub(1)), 0),
      ));
      const d = mix(drop, ribbon, isStreak);
      const aa = clamp(fwidth(d).mul(1.1), 0.02, 0.6);
      const coverage = float(1).sub(smoothstep(float(1).sub(aa), float(1).add(aa.mul(0.35)), d));
      const dd = min(d, 1);

      // Each drop is a tiny wide-angle lens: it shows an inverted, minified view of the scene.
      const c = cos(ang);
      const s = sin(ang);
      const e = lp.mul(vec2(radius, radius.mul(stretch)));
      const w = vec2(e.x.mul(c).sub(e.y.mul(s)), e.x.mul(s).add(e.y.mul(c)));
      const bend = dd.mul(dd).mul(1.9).add(1.9);
      const lensOffset = w.mul(bend).negate();
      // film: only a gentle sideways smear that dies away before its own edges
      const across = float(1).sub(smoothstep(0.2, 1.0, ribbon));
      const along = float(1).sub(smoothstep(0.25, 1.0, lp.y.abs()));
      const filmOffset = vec2(lp.x.mul(radius).mul(-1.2), radius.mul(0.22).mul(along)).mul(across);
      const offset = mix(lensOffset, filmOffset, isStreak);
      const uvOffset = vec2(offset.x.div(aspect), offset.y);

      // the film's shoulders reach the rim value that picks up the hairline glint while the film
      // is still opaque enough to show it: two thin glistening edges down each trail
      const rim = mix(dd, lp.x.abs().mul(1.5).min(0.9), isStreak);
      const filmCover = across.mul(along).mul(0.88);
      return vec4(uvOffset, rim, mix(coverage, filmCover, isStreak).mul(alpha));
    })();

    this.material.transparent = true;
    this.material.blending = THREE.NormalBlending;
    this.material.depthTest = false;
    this.material.depthWrite = false;
    this.material.side = THREE.DoubleSide;
    this.material.name = 'LensDroplets';
  }

  /** Size of the lens map, normally half the drawing buffer. */
  setSize(width: number, height: number): void {
    const w = Math.max(4, Math.round(width));
    const h = Math.max(4, Math.round(height));
    this.aspect.value = w / h;
    this.sim.aspect = w / h;
    if (w !== this.target.width || h !== this.target.height) {
      this.target.setSize(w, h);
      this.dirty = true;
    }
  }

  clear(): void {
    this.sim.clear();
    this.dirty = true;
  }

  /** Redraw the lens map. Cheap no-op while the glass is dry and already cleared. */
  render(renderer: THREE.WebGPURenderer, forceOne = false): void {
    const n = this.sim.writeInstances(this.attrA.array as Float32Array, this.attrB.array as Float32Array);
    if (n === 0 && !this.dirty && !forceOne) return;
    if (n > 0 || forceOne) {
      if (n === 0) (this.attrB.array as Float32Array).fill(0, 0, 4); // alpha 0 warm-up instance
      // whole-buffer upload (about 10 KB): update ranges would allocate every frame
      this.attrA.needsUpdate = true;
      this.attrB.needsUpdate = true;
    }

    const previousTarget = renderer.getRenderTarget();
    const previousMRT = renderer.getMRT();
    renderer.getClearColor(this.clearColor);
    const previousAlpha = renderer.getClearAlpha();
    const previousAutoClear = renderer.autoClear;

    renderer.setRenderTarget(this.target);
    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    if (n > 0 || forceOne) {
      this.geometry.instanceCount = Math.max(1, n);
      renderer.render(this.scene, this.camera);
    } else {
      renderer.clear();
    }

    renderer.autoClear = previousAutoClear;
    renderer.setClearColor(this.clearColor, previousAlpha);
    renderer.setMRT(previousMRT);
    renderer.setRenderTarget(previousTarget);
    this.dirty = n > 0 || forceOne;
  }

  dispose(): void {
    this.target.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.scene.clear();
  }
}
