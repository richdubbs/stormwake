/**
 * The GPU view of a DmtState. ONE instance is shared by every DMT material.
 * Three vec4s carry the pattern arguments; the rest are scalars in the object uniform group. There are no uniform
 * arrays or textures, so a material that adds DMT patterns gains no extra uniform buffer or sampler.
 */
import * as THREE from 'three/webgpu';
import { clamp, saturate, wrap } from '../../../core/math';
import { T, type Node } from '../../vfx/tsl';
import { DMT_PHASE_WRAP, DMT_SPIN_WRAP, createDmtState, type DmtState } from './drive';

const real = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);
const unit = (v: number): number => saturate(real(v));

export class DmtUniforms {
  /** vec4(flow, zoom, spin, symmetry): a pattern's `a` argument. */
  readonly a: Node = T.uniform(new THREE.Vector4(0, 0, 0, 6));
  /** vec4(morph, cymM, cymN, contact): a pattern's `b` argument. */
  readonly b: Node = T.uniform(new THREE.Vector4(0, 3, 5, 0.9));
  /** vec4(pulse, bass, mids, highs): a pattern's `c` argument. */
  readonly c: Node = T.uniform(new THREE.Vector4(0, 0, 0, 0));
  readonly time: Node = T.uniform(0);
  readonly hue: Node = T.uniform(0);
  readonly breath: Node = T.uniform(0);
  readonly boost: Node = T.uniform(0);
  readonly intensity: Node = T.uniform(1);
  /**
   * Colour scheme: vec2(centre, span) in turns of the jewel wheel. Span 1 is the whole wheel (the default);
   * a smaller span keeps a zone inside a family of hues around the centre. A look setting, not driven by audio.
   */
  readonly palette: Node = T.uniform(new THREE.Vector2(0.5, 1));

  constructor() {
    this.write(createDmtState());
  }

  setPalette(centre: number, span: number): void {
    (this.palette.value as THREE.Vector2).set(wrap(real(centre, 0.5), 1), clamp(real(span, 1), 0, 1));
  }

  /** Once per frame. Allocates nothing; non-finite values become neutral. */
  write(state: Readonly<DmtState>): void {
    (this.a.value as THREE.Vector4).set(
      wrap(real(state.flow), DMT_PHASE_WRAP), wrap(real(state.zoom), DMT_PHASE_WRAP),
      wrap(real(state.spin), DMT_SPIN_WRAP), clamp(real(state.symmetry, 6), 5, 12),
    );
    (this.b.value as THREE.Vector4).set(
      wrap(real(state.morph), DMT_PHASE_WRAP), clamp(real(state.cymM, 3), 1.5, 9),
      clamp(real(state.cymN, 5), 1.5, 10), clamp(real(state.contact, 0.9), 0.46, 1.17),
    );
    (this.c.value as THREE.Vector4).set(unit(state.pulse), unit(state.bass), unit(state.mids), unit(state.highs));
    this.time.value = wrap(real(state.time), DMT_PHASE_WRAP);
    this.hue.value = wrap(real(state.hue), 1);
    this.breath.value = clamp(real(state.breath), -1, 1);
    this.boost.value = unit(state.boost);
    this.intensity.value = unit(state.intensity);
  }
}
