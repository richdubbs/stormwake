/**
 * Compact form of a Blender-made boat that ships with the game: dev/boats-bake.mjs writes it, this reads it.
 * Positions are 16-bit (1/4096 m), normals 8-bit, indices 16- or 32-bit, all base64.
 */
import type { MeshPiece, MeshRig } from './meshCraft';

export const BAKED_SCALE = 4096;

export interface BakedMesh {
  rig: MeshRig;
  pieces: ReadonlyArray<{ name: string; p: string; n: string; i: string; wide: boolean }>;
}

function bytes(b64: string): ArrayBuffer {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

export function unbake(mesh: BakedMesh): MeshPiece[] {
  return mesh.pieces.map((piece) => ({
    name: piece.name,
    position: Float32Array.from(new Int16Array(bytes(piece.p)), (v) => v / BAKED_SCALE),
    normal: Float32Array.from(new Int8Array(bytes(piece.n)), (v) => v / 127),
    index: piece.wide ? new Uint32Array(bytes(piece.i)) : new Uint16Array(bytes(piece.i)),
  }));
}
