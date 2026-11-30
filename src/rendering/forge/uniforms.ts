/** Uniforms shared by every material of one library instance. */
import { uniform } from 'three/tsl';
import { Vector3 } from 'three/webgpu';

export function createForgeUniforms() {
  return {
    time: uniform(0),
    /** Unit vector pointing TOWARD the sun. */
    sunDirection: uniform(new Vector3(0.35, 0.8, 0.45).normalize()),
    causticStrength: uniform(1),
    causticMaxDepth: uniform(14),
  };
}

export type ForgeUniforms = ReturnType<typeof createForgeUniforms>;
