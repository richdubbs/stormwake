/**
 * The space prop materials are projected in: each object's own geometry space, stretched by its
 * instance (or batch) scale and its model scale. Textures therefore never stretch, and they stay put
 * on a surface however the mesh, instance or batch slot moves (bobbing buoys, mines, barges).
 *
 * Positions come from the raw vertex attributes; the scale and rotation come from the same instance
 * matrix attribute or batch matrix texture that three r187 transforms the vertex with (see
 * nodes/accessors/Instance.js and Batch.js).
 */
import {
  Fn, batchIndirectIndex, float, hash, instanceIndex, int, ivec2, length, mat3, max, modelScale, normalGeometry,
  normalLocal, normalize, positionGeometry, positionLocal, referenceAttribute, textureLoad, textureSize, vec3,
} from 'three/tsl';
import type { Node, Object3D, Texture } from 'three/webgpu';
import type { V3 } from './noise';

export interface ObjectSpace {
  /** Metres, in projection space. */
  position: V3;
  /** Unit geometry normal, in projection space. */
  normal: V3;
  /** Takes a projection-space normal back to mesh-local space (after the instance transform). */
  toLocal(n: V3): V3;
}

interface BuilderLike {
  object: Object3D & {
    isInstancedMesh?: boolean;
    isBatchedMesh?: boolean;
    isSkinnedMesh?: boolean;
    instanceMatrix?: { isInstancedBufferAttribute?: boolean };
    _matricesTexture?: Texture;
  };
  geometry: { morphAttributes: { position?: unknown } };
}

/** A node chosen per object type at build time. r187 keys builds on instancing and batch textures. */
const perObject = <T>(type: 'vec3' | 'mat3', build: (builder: BuilderLike) => unknown): T =>
  (Fn as unknown as (fn: (builder: BuilderLike) => unknown, layout: string) => () => T)(build, type)();

type Column = { xyz: V3 };
type Indexable = { element(i: Node<'int'>): Column };

/** Deforming meshes keep the older post-deformation projection, so that their lighting stays right. */
const deforms = (b: BuilderLike): boolean => !!(b.object.isSkinnedMesh || b.geometry.morphAttributes.position);

/** Columns: geometry axes expressed in model-scaled mesh space. */
const basisNode = () =>
  perObject<Node<'mat3'>>('mat3', (builder) => {
    const object = builder.object;
    let columns: V3[] = [vec3(1, 0, 0), vec3(0, 1, 0), vec3(0, 0, 1)] as unknown as V3[];
    if (!deforms(builder)) {
      if (object.isInstancedMesh && object.instanceMatrix?.isInstancedBufferAttribute) {
        const matrix = referenceAttribute('instanceMatrix', 'mat4') as unknown as Indexable;
        columns = [0, 1, 2].map((i) => matrix.element(int(i)).xyz);
      } else if (object.isBatchedMesh && object._matricesTexture) {
        const matrices = object._matricesTexture;
        const size = int((textureSize(textureLoad(matrices), int(0)) as unknown as { x: Node<'int'> }).x);
        const first = int(batchIndirectIndex).mul(4);
        columns = [0, 1, 2].map((i) => {
          const texel = first.add(i);
          return (textureLoad(matrices, ivec2(texel.mod(size), texel.div(size))) as unknown as Column).xyz;
        });
      }
    }
    const scale = vec3(modelScale);
    return mat3(columns[0].mul(scale), columns[1].mul(scale), columns[2].mul(scale));
  });

/** A horizontal texture shift per instance, so that rows of identical props do not look cloned. */
const variationNode = () =>
  perObject<V3>('vec3', (builder) => {
    const object = builder.object;
    if (deforms(builder) || !(object.isInstancedMesh || object.isBatchedMesh)) return vec3(0);
    const id = float(object.isBatchedMesh ? batchIndirectIndex : instanceIndex);
    return vec3(hash(id.add(1)).mul(41), 0, hash(id.add(7919)).mul(67));
  });

const rawPosition = () =>
  perObject<V3>('vec3', (builder) => (deforms(builder) ? positionLocal : positionGeometry));
const rawNormal = () =>
  perObject<V3>('vec3', (builder) => (deforms(builder) ? normalLocal : normalGeometry));

export function objectSpace(): ObjectSpace {
  const basis = basisNode() as unknown as Indexable & { element(i: Node<'int'>): V3 };
  const axis = (i: number): V3 => basis.element(int(i)) as unknown as V3;
  const scale = max(vec3(length(axis(0)), length(axis(1)), length(axis(2))), vec3(0.00001)) as unknown as V3;

  // Everything that touches vertex data or instance matrices is evaluated per vertex.
  const position = rawPosition().mul(scale).add(variationNode()).toVarying('v_forgePosition') as unknown as V3;
  const normal = normalize(rawNormal().div(scale).toVarying('v_forgeNormal') as unknown as V3) as unknown as V3;
  const axisX = axis(0).div(scale.x).toVarying('v_forgeAxisX') as unknown as V3;
  const axisY = axis(1).div(scale.y).toVarying('v_forgeAxisY') as unknown as V3;
  const axisZ = axis(2).div(scale.z).toVarying('v_forgeAxisZ') as unknown as V3;

  return {
    position,
    normal,
    toLocal(n) {
      // Rotate into model-scaled mesh space, then undo that scale's inverse-transpose.
      const scaled = axisX.mul(n.x).add(axisY.mul(n.y)).add(axisZ.mul(n.z));
      return normalize(scaled.mul(vec3(modelScale))) as unknown as V3;
    },
  };
}
