/**
 * Flat additive decals of the intake: fake water reflections (long streaks under the wall / roof strips and the lamps,
 * the real water has no screen-space reflections on WebGL2) and vertical flood washes on the monolith facade.
 * Each family is ONE merged mesh. Reflections lie 6 cm above the water; washes hang 8 cm in front of the facade.
 */
import * as THREE from 'three/webgpu';
import type { BuildContext } from '../kit/types';
import type { Own } from './intakeKit';
import { TF } from './intakeKit';
import type { IntakeMats } from './intakeFx';
import type { Run } from './intakePlan';

export type RGB = readonly [number, number, number];

export const AMBER: RGB = [0.95, 0.44, 0.08];
export const CYAN: RGB = [0.0, 0.6, 0.72];
export const CRIMSON: RGB = [0.9, 0.05, 0.08];

interface Quad { p: number[]; uv: number[]; c: RGB; info: readonly [number, number, number] }

function build(list: Quad[], withInfo: boolean, mat: THREE.Material, name: string, order: number, ctx: BuildContext, own: Own): void {
  if (list.length === 0) return;
  const n = list.length * 4;
  const pos = new Float32Array(n * 3);
  const uvs = new Float32Array(n * 2);
  const col = new Float32Array(n * 3);
  const info = new Float32Array(n * 3);
  const idx = new Uint32Array(list.length * 6);
  list.forEach((q, i) => {
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      pos.set(q.p.slice(k * 3, k * 3 + 3), v * 3);
      uvs.set(q.uv.slice(k * 2, k * 2 + 2), v * 2);
      col.set(q.c, v * 3);
      info.set(q.info, v * 3);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  });
  const geo = own.geo(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  if (withInfo) geo.setAttribute('aInfo', new THREE.BufferAttribute(info, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  own.obj(mesh, ctx.root);
}

export class Decals {
  private readonly reflects: Quad[] = [];
  private readonly washes: Quad[] = [];

  get count(): number { return this.reflects.length + this.washes.length; }

  /**
   * A streak on the water from (ax, az) to (bx, bz), half width `hw`. `type` 0 = ribbon that chases like a strip
   * (`speed` cycles per second along z, `period` metres), 1 = lamp streak (fades in and out along its length).
   */
  ribbon(ax: number, az: number, bx: number, bz: number, y: number, hw: number, c: RGB, type: 0 | 1, speed = 0, period = 4): void {
    const dx = bx - ax; const dz = bz - az;
    const l = Math.hypot(dx, dz) || 1;
    const nx = (-dz / l) * hw; const nz = (dx / l) * hw;
    this.reflects.push({
      p: [ax - nx, y, az - nz, ax + nx, y, az + nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz],
      uv: [0, 0, 1, 0, 1, 1, 0, 1], c, info: [type, speed, period],
    });
  }

  /** A vertical wash from (ax, az) to (bx, bz), hanging from yTop down to yBot (uv.y 0 at the top). */
  wash(ax: number, az: number, bx: number, bz: number, yTop: number, yBot: number, c: RGB): void {
    this.washes.push({
      p: [ax, yTop, az, bx, yTop, bz, bx, yBot, bz, ax, yBot, az],
      uv: [0, 0, 1, 0, 1, 1, 0, 1], c, info: [0, 0, 1],
    });
  }

  finish(ctx: BuildContext, own: Own, mats: IntakeMats): void {
    build(this.reflects, true, mats.reflect, 'intake:reflections', 3, ctx, own);
    build(this.washes, false, mats.wash, 'intake:washes', 4, ctx, own);
  }
}

/** Reflection ribbons under the wall amber strips and the roof cyan strips of one run. */
export function reflectStrips(ctx: BuildContext, run: Run, decals: Decals): void {
  const f0 = new TF(ctx);
  const f1 = new TF(ctx);
  for (let q = 0; q + 1 < run.rows.length; q++) {
    f0.set(run.rows[q]!); f1.set(run.rows[q + 1]!);
    const y = f0.y + 0.06;
    for (const side of [-1, 1] as const) {
      const ua = side * (f0.hw - 1.0); const ub = side * (f1.hw - 1.0);
      decals.ribbon(f0.wx(ua), f0.wz(ua), f1.wx(ub), f1.wz(ub), y, 0.9, AMBER, 0, -0.5, 4);
      for (const u of [5.25, 9.9]) {
        decals.ribbon(f0.wx(side * u), f0.wz(side * u), f1.wx(side * u), f1.wz(side * u), y, u < 6 ? 0.5 : 0.42, CYAN, 0, -0.42, 9);
      }
    }
  }
}
