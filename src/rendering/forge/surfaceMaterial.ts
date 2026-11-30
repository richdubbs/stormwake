/**
 * Prop material, projected in each object's own geometry space with instance and model scale applied
 * (see objectSpace.ts): scaled instances never stretch and moving meshes, instances and batch slots
 * carry their texture with them. Geometry needs positions and normals only; UVs are ignored.
 */
import { faceDirection, float, normalize, transformNormalToView } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { MaterialKind } from '../../core/contracts';
import { buildBaseLayer } from './baseLayer';
import { KINDS } from './kinds';
import { createNodeMaterial } from './materialFactory';
import type { V3 } from './noise';
import { objectSpace } from './objectSpace';
import type { SetLookup } from './resources';
import { antiAliasedRoughness, triplanarFrame } from './triplanar';

export function createSurfaceMaterial(kind: MaterialKind, sets: SetLookup): THREE.MeshStandardNodeMaterial {
  const def = KINDS[kind];
  const space = objectSpace();
  const frame = triplanarFrame(space.position, space.normal, def.slopeAlignedTop ?? false);
  const layer = buildBaseLayer(def, frame, sets, def.propScale, float(1));

  let normalViewNode = normalize(transformNormalToView(space.toLocal(layer.normal)) as unknown as V3) as unknown as V3;
  if (def.doubleSided) normalViewNode = normalViewNode.mul(faceDirection) as unknown as V3;

  return createNodeMaterial(
    def,
    {
      albedo: layer.albedo,
      rough: antiAliasedRoughness(layer.rough, layer.normal),
      metal: layer.metal,
      ao: layer.ao,
      normalView: normalViewNode,
    },
    `forge:surface:${kind}`,
  );
}
