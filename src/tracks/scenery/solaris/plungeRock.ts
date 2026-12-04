/** Fractured limestone for the plunge cheeks. */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { TAU } from './plungeKit';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _quad = new Float32Array(12);

/** A fractured limestone block: a jittered shell whose faces are emitted one by one, so they stay crisp. */
export function rock(
  b: GeoBuilder, x: number, y: number, z: number, rx: number, ry: number, rz: number, rnd: () => number,
  yaw: number, pitch: number, roll: number,
): void {
  const rows = 5;
  const cols = 8;
  const pts: number[] = [];
  for (let i = 0; i < rows; i++) {
    const phi = (i / (rows - 1)) * Math.PI;
    const pole = i === 0 || i === rows - 1;
    for (let j = 0; j < cols; j++) {
      if (j === cols - 1) { pts.push(pts[i * cols * 3]!, pts[i * cols * 3 + 1]!, pts[i * cols * 3 + 2]!); continue; }
      const a = (j / (cols - 1)) * TAU + (pole ? 0 : (rnd() - 0.5) * 0.35);
      const k = pole ? 1 : 0.68 + rnd() * 0.66;
      // squared-off sides: limestone breaks along its beds and joints
      const sr = Math.pow(Math.sin(phi), 0.6);
      const cy = Math.sign(Math.cos(phi)) * Math.pow(Math.abs(Math.cos(phi)), 0.7);
      pts.push(Math.cos(a) * sr * k, cy * (pole ? 1 : 0.86 + rnd() * 0.28), Math.sin(a) * sr * k);
    }
  }
  _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ')), _s.set(rx, ry, rz));
  for (let i = 0; i + 1 < rows; i++) {
    for (let j = 0; j + 1 < cols; j++) {
      const at = [i * cols + j, i * cols + j + 1, (i + 1) * cols + j, (i + 1) * cols + j + 1];
      at.forEach((v, n) => { for (let c = 0; c < 3; c++) _quad[n * 3 + c] = pts[v * 3 + c]!; });
      b.grid(2, 2, _quad, {}, _m);
    }
  }
}
