/**
 * A craft whose shape comes from a mesh modelled outside the code (Blender), drawn by the same materials, liveries and
 * Overdrive rig as the hand-written craft. The original craft supplies the rig, the anchors, the exhaust plumes and the
 * boost-bar gauge; every other piece of geometry comes from the OBJ text.
 *
 * OBJ object names say how each piece is drawn:  <group>__<CODE>__<part>[__<idle>_<peak>]
 *   group  paint | trim | glass | emissive
 *   CODE   a PaintCode / TrimCode / EmissiveCode name (glass: NONE)
 *   part   root, or a rig part of the original craft (finR, intakeL, ...)
 *   idle_peak  emissive RAMP brightness at rest and in Overdrive (default 0.2_2.2)
 * Blender adds suffixes such as ".001" to duplicate names; they are ignored.
 */
import * as THREE from 'three/webgpu';
import { EmissiveCode, PaintCode, TrimCode, type MatGroup } from '../kit/codes';
import type { CraftBuilder } from '../kit/craftBuilder';
import { ROOT } from '../kit/rig';
import type { CraftDef } from './CraftDef';

export interface MeshPiece {
  name: string;
  position: number[];
  normal: number[];
}

/** Minimal OBJ reader: positions and normals per named object, triangulated as fans. */
export function parseObj(text: string): MeshPiece[] {
  const v: number[] = [];
  const vn: number[] = [];
  const pieces: MeshPiece[] = [];
  let cur: MeshPiece | null = null;
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/);
    if (f[0] === 'v') v.push(Number(f[1]), Number(f[2]), Number(f[3]));
    else if (f[0] === 'vn') vn.push(Number(f[1]), Number(f[2]), Number(f[3]));
    else if (f[0] === 'o' || f[0] === 'g') {
      cur = { name: f[1] ?? '', position: [], normal: [] };
      pieces.push(cur);
    } else if (f[0] === 'f' && cur) {
      const corners = f.slice(1).map((c) => {
        const [vi, , ni] = c.split('/');
        const at = (i: string | undefined, count: number): number => {
          const n = Number(i);
          return n < 0 ? count + n : n - 1;
        };
        return { p: at(vi, v.length / 3), n: ni ? at(ni, vn.length / 3) : -1 };
      });
      for (let i = 1; i + 1 < corners.length; i++) {
        const tri = [corners[0]!, corners[i]!, corners[i + 1]!];
        for (const c of tri) {
          cur.position.push(v[c.p * 3]!, v[c.p * 3 + 1]!, v[c.p * 3 + 2]!);
          if (c.n >= 0) cur.normal.push(vn[c.n * 3]!, vn[c.n * 3 + 1]!, vn[c.n * 3 + 2]!);
        }
      }
    }
  }
  return pieces.filter((p) => p.position.length > 0);
}

const CODES: Record<string, Readonly<Record<string, number>>> = {
  paint: PaintCode, trim: TrimCode, emissive: EmissiveCode, glass: { NONE: 0 },
};

export function meshCraft(base: CraftDef, objText: string): CraftDef {
  const pieces = parseObj(objText);
  return {
    build(c: CraftBuilder): void {
      // run the original for its rig, anchors, plumes and LED gauge; drop the rest of its geometry
      const add = c.add.bind(c);
      c.add = (group, g, o = {}) => {
        if (group === 'plume' || group === 'haze' || (group === 'emissive' && o.code === EmissiveCode.LED)) add(group, g, o);
        else g.dispose();
      };
      base.build(c);
      c.add = add;

      for (const piece of pieces) {
        const [group, codeName, partName, glow] = piece.name.replace(/\.\d{3}$/, '').split('__') as [string, string, string, string?];
        const code = CODES[group]?.[codeName];
        if (code === undefined) throw new Error(`mesh piece "${piece.name}": unknown group or code`);
        const part = partName === 'root' ? ROOT : c.rig.parts.findIndex((p) => p.name === partName);
        if (part < 0) throw new Error(`mesh piece "${piece.name}": the rig has no part "${partName}"`);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(piece.position, 3));
        if (piece.normal.length === piece.position.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(piece.normal, 3));
        else g.computeVertexNormals();
        let aux: [number, number] | undefined;
        if (group === 'emissive' && code === EmissiveCode.RAMP) {
          const m = /^(\d*\.?\d+)_(\d*\.?\d+)$/.exec(glow ?? '');
          aux = m ? [Number(m[1]), Number(m[2])] : [0.2, 2.2];
        }
        add(group as MatGroup, g, { part, code, aux });
      }
    },
  };
}
