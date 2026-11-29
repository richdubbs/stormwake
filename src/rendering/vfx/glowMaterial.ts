/** Additive light: wall-scrape sparks, Overdrive plasma embers, nozzle flare and explosion flashes. */
import * as THREE from 'three/webgpu';
import { GlowKind } from './constants';
import { VFXMaterial, cameraBasis, createParticleMesh, fogAmount, slotColor, softFade, type VFXLayer } from './materialBase';
import type { ParticlePool } from './pool';
import { T, type Node } from './tsl';
import type { SharedUniforms } from './uniforms';

export function createGlowLayer(pool: ParticlePool, u: SharedUniforms, sceneDepth: Node | null): VFXLayer {
  const {
    Fn, If, Discard, float, vec2, vec3, vec4, floor, max, min, exp, sin, cos, sqrt, dot, length,
    mix, smoothstep, saturate, select, positionGeometry, uv, cameraPosition, varyingProperty,
  } = T;

  const aAttr: Node = pool.posAge.toAttribute();
  const bAttr: Node = pool.velSeed.toAttribute();
  const cAttr: Node = pool.meta.toAttribute();

  const vColor: Node = varyingProperty('vec3', 'vGlowColor');
  const vShape: Node = varyingProperty('vec3', 'vGlowShape'); // kind, view z, size

  const material = new VFXMaterial('vfx.glow');

  material.positionNode = Fn(() => {
    const a = vec4(aAttr).toVar();
    const b = vec4(bAttr).toVar();
    const c = vec4(cAttr).toVar();
    const out = vec3(0, -100000, 0).toVar();
    vColor.assign(vec3(0));
    vShape.assign(vec3(0, -1, 1));

    If(c.x.greaterThan(0).and(a.w.lessThan(c.x)), () => {
      const slot = floor(c.z.div(16)).toVar();
      const kind = c.z.sub(slot.mul(16)).toVar();
      const ageN = saturate(a.w.div(c.x)).toVar();
      const seed = b.w.toVar();
      const center = a.xyz.toVar();
      const { right, up, forward } = cameraBasis();
      const toCenter = center.sub(cameraPosition).toVar();
      const distance = length(toCenter).toVar();
      const viewDepth = dot(toCenter, forward);

      const size = float(c.y).toVar();
      const stretch = float(0).toVar();
      const color = vec3(0).toVar();

      const rel = b.xyz.sub(u.camVel.mul(0.75));
      const depthSafe = max(viewDepth, 1);
      const approach = dot(rel, forward);
      const sx = dot(rel, right).sub(dot(toCenter, right).div(depthSafe).mul(approach));
      const sy = dot(rel, up).sub(dot(toCenter, up).div(depthSafe).mul(approach));
      const speed = sqrt(sx.mul(sx).add(sy.mul(sy))).toVar();
      const turn = seed.mul(Math.PI * 2);
      const axis = select(speed.greaterThan(1), vec2(sx, sy).div(max(speed, 0.001)), vec2(cos(turn), sin(turn))).toVar();

      If(kind.equal(GlowKind.Spark), () => {
        stretch.assign(min(min(speed.mul(0.032), 2.2), distance.mul(0.065)));
        // Keep sparks at least a pixel wide so they survive distance.
        size.assign(max(size, distance.mul(0.0019)));
        // AgX bleaches bright orange toward salmon, so the hue is pushed deep and the level held down.
        const hot = mix(vec3(1, 0.36, 0.02), vec3(1, 0.13, 0.0), smoothstep(0, 0.4, ageN));
        const cooled = mix(hot, vec3(0.4, 0.02, 0.0), smoothstep(0.55, 1, ageN));
        color.assign(cooled.mul(mix(3.4, 1.2, ageN)).mul(float(1).sub(smoothstep(0.8, 1, ageN))));
      }).ElseIf(kind.equal(GlowKind.Ember), () => {
        stretch.assign(min(speed.mul(0.016), size.mul(5)));
        size.assign(max(size.mul(float(1).sub(ageN.mul(0.65))), distance.mul(0.0022)));
        const flicker = sin(u.time.mul(47).add(seed.mul(80))).mul(0.3).add(0.75);
        const tint = slotColor(u, slot);
        const core = mix(vec3(1), tint, smoothstep(0, 0.1, ageN));
        color.assign(core.mul(flicker.mul(4.4)).mul(float(1).sub(ageN.mul(ageN))));
      }).ElseIf(kind.equal(GlowKind.Flash), () => {
        size.assign(c.y.mul(ageN.mul(1.6).add(0.5)));
        const fall = float(1).sub(ageN);
        color.assign(slotColor(u, slot).mul(0.82).add(0.18).mul(fall.mul(fall).mul(4.8)));
      }).Else(() => {
        stretch.assign(min(speed.mul(0.012), size.mul(2.5)));
        size.assign(c.y.mul(ageN.mul(0.8).add(0.7)));
        // Two dozen of these overlap at each nozzle, so each one is faint.
        color.assign(slotColor(u, slot).mul(float(1).sub(ageN).mul(0.62)));
      });

      const along = right.mul(axis.x).add(up.mul(axis.y));
      const across = right.mul(axis.y).sub(up.mul(axis.x));
      const q = positionGeometry.xy;
      const clamped = min(size, distance.mul(0.45)).toVar();
      const corner = center.add(across.mul(q.x.mul(clamped))).add(along.mul(q.y.mul(clamped.add(stretch))));
      out.assign(corner);

      const nearFade = smoothstep(1.3, clamped.mul(0.8).add(5), distance);
      color.mulAssign(nearFade.mul(float(1).sub(fogAmount(u, distance))));
      vColor.assign(color);
      vShape.assign(vec3(kind, dot(corner.sub(cameraPosition), forward).negate(), clamped));
    });
    return out;
  })();

  material.colorNode = Fn(() => {
    const kind = vShape.x;
    const p = uv().mul(2).sub(1);
    const r2 = dot(p, p);
    const isStreak = kind.lessThan(1.5);
    const isFlash = kind.greaterThan(1.5).and(kind.lessThan(2.5));
    // Streak: tight across, bright head, fading tail.
    const streak = exp(p.x.mul(p.x).mul(-5.5))
      .mul(saturate(float(1).sub(p.y.mul(p.y))))
      .mul(smoothstep(-1, 0.35, p.y).mul(0.82).add(0.18));
    const edge = saturate(float(1).sub(r2));
    const halo = exp(r2.mul(-4.5)).mul(0.65).add(exp(r2.mul(-18)).mul(0.9)).mul(edge);
    const wide = exp(r2.mul(-3.2)).mul(edge);
    const shape = select(isStreak, streak, select(isFlash, wide, halo)).toVar();
    Discard(shape.lessThan(0.012));
    if (sceneDepth !== null) {
      shape.mulAssign(softFade(sceneDepth, vShape.y, max(vShape.z.mul(0.3), 0.12)));
    }
    const color = vColor.mul(shape);
    material.emissiveOut.assign(vec4(color, 0));
    // Flashes and flares are pure light. Sparks and embers also cover part of what is behind them:
    // purely additive orange over bright water would bleach to white.
    // Coverage follows the brightness, so a spark that has faded out never leaves a dark speck.
    const cover = select(isStreak, saturate(shape.mul(1.25)).mul(saturate(vColor.x.mul(0.7))), float(0));
    return vec4(color, cover);
  })();

  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = createParticleMesh('vfx.glow', geometry, material, pool.count, 23);
  return {
    mesh,
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
