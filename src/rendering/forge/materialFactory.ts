/** Turns a composed layer into a node material. Used by both prop and terrain materials. */
import * as THREE from 'three/webgpu';
import type { KindDef } from './kinds';
import type { F, V3 } from './noise';

export interface ShadedNodes {
  albedo: V3;
  rough: F;
  metal: F;
  ao: F;
  /** View-space normal. */
  normalView: V3;
}

export function createNodeMaterial(def: KindDef, nodes: ShadedNodes, name: string): THREE.MeshStandardNodeMaterial {
  let material: THREE.MeshStandardNodeMaterial;
  if (def.model === 'physical') {
    const physical = new THREE.MeshPhysicalNodeMaterial();
    physical.clearcoat = def.clearcoat ?? 0;
    physical.clearcoatRoughness = def.clearcoatRoughness ?? 0.1;
    material = physical;
  } else {
    material = new THREE.MeshStandardNodeMaterial();
  }
  material.name = name;
  material.colorNode = nodes.albedo;
  material.roughnessNode = nodes.rough;
  material.metalnessNode = nodes.metal;
  material.aoNode = nodes.ao;
  material.normalNode = nodes.normalView;
  if (def.doubleSided) material.side = THREE.DoubleSide;
  if (def.envIntensity !== undefined) material.envMapIntensity = def.envIntensity;
  return material;
}
