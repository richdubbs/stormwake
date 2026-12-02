/**
 * Effects of the monorail collapse that the Ironvale set does not offer: a soft additive glow whose brightness comes ONLY from a
 * CPU-written gate (no time term inside the shader), so the arc light of the collapse can never flicker faster than the smooth
 * envelope the module writes (patterns.arcEnvelope: smooth attack and release, onsets at least 0.62 s apart).
 *
 * The sprite fields (spark streaks, spray, splash column and ring) are Ironvale's TSL materials; this module only adds the glow.
 */
import * as THREE from 'three/webgpu';
import { attribute, clamp, float, length, pow, uv, vec2, vec3 } from 'three/tsl';

type F1 = THREE.Node<'float'>;

/**
 * Camera-facing glow sprites. Per sprite (built with ironvale/gorgeFx.buildSpriteGeometry): aOrg = centre, aInfo.x = diameter in
 * metres, aInfo.y = HDR gain. `gate` (0..1) scales the whole field.
 */
export function createArcGlowMaterial(gate: { value: number }, color: string): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial();
  m.name = 'kowloon:arcGlow';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  const org = attribute('aOrg', 'vec3');
  const info = attribute('aInfo', 'vec4');
  m.positionNode = org;
  m.scaleNode = vec2(info.x);
  const d = clamp(length(uv().sub(0.5)).mul(2), 0, 1);
  const core = pow(float(1).sub(d), 3.0);
  const halo = pow(float(1).sub(d), 1.7).mul(0.3);
  const c = new THREE.Color(color);
  m.colorNode = vec3(c.r, c.g, c.b).mul(info.y);
  m.opacityNode = clamp(core.add(halo), 0, 1).mul(gate as unknown as F1);
  return m;
}
