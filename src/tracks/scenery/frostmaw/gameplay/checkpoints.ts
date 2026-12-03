/**
 * FROSTMAW FJORD checkpoint gates: no holographic arch and no membrane across the view. Two solid stone towers on rock footings,
 * old ice banked against them, stand outside the channel and carry a painted harbor-steel truss on knee braces, high over the
 * water, with lanterns hanging from it and a row of small lamps beneath it that marks the gate. Passing it, the nearest gate's lamps and lanterns swell and ease back
 * (0.8 s, one smooth hump), as the shared gates do.
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { T, type Node } from '../../../../rendering/vfx/tsl';
import { LFrame } from '../../dynamic/propGeo';
import type { DynamicPart, SceneryModule } from '../../kit/types';
import { newUniform } from '../../ironvale/gorgeFx';
import { PAL, Owned, shared, slowPulse } from '../kit';
import { lantern } from '../lantern';
import { boulder, icicleAt, shard } from '../shapes';
import { KitOut } from './out';
import { girder, lite, member, type At } from './truss';

const FLASH_SECONDS = 0.8;
/** Height of the truss's lower chords over the water at the gate, m. */
export const GATE_H = 13.5;
/** The towers' centres stand this far outside the girder's span, m. */
const TOWER_OUT = 1.8;

interface Gate { x: number; z: number; flash: number; mul: number; line: { value: number } }

export const buildFrostCheckpoints: SceneryModule = (ctx) => {
  const cps = ctx.layout.checkpoints.filter((c) => c.s > 0);
  if (cps.length === 0) return;
  const owned = new Owned();
  const gates: Gate[] = [];
  cps.forEach((cp, gi) => {
    const f = ctx.frame(0, cp.s, 0, 0);
    const P = Math.min(f.halfWidth, 31) + 0.7;
    const F = new LFrame(f.x, f.y, f.z, f.yaw);
    const out = new KitOut(ctx, f.x, f.z);
    const rnd = ctx.rng(`frost:gate:${gi}`);
    const at: At = (u, h, a) => F.point(u, h, a, new THREE.Vector3());
    for (const sd of [-1, 1] as const) {
      const water = ctx.frame(0, cp.s, sd * P, 0).y - f.y;
      const U = sd * (P + TOWER_OUT);
      // the footing: broken rock round a stone plinth that goes down into the water
      const rock = out.terrain('rock', f.y + water);
      boulder(rock, F.m(sd * (P + TOWER_OUT + 2.1), water - 0.4, 0.6, 3.1, 2.4, 3.9, rnd() * 6), gi * 5 + sd, 0.32);
      boulder(rock, F.m(sd * (P + TOWER_OUT + 0.8), water - 1.1, -3.0, 2.0, 1.9, 1.7, rnd() * 6), gi * 7 + sd, 0.34);
      const stone = out.terrain('concrete', f.y + water);
      stone.cyl(F.m(U, water - 5, 0, 1, 1, 1, Math.PI / 8), 2.9, 2.55, 6.3, 8, 'top');
      stone.cyl(F.m(U, water + 1.3, 0, 1, 1, 1, Math.PI / 8), 2.75, 2.5, 0.5, 8, 'top');
      // the tower: a solid stone pier, square on plan, its batter carrying it up past the girder it holds
      const base = water + 1.8;
      const top = GATE_H + 2.75;
      stone.cyl(F.m(U, base, 0, 1, 1, 1, Math.PI / 4), 2.25, 1.68, top - base, 4, 'top');
      const steel = out.paint('steel');
      for (const h of [base + (top - base) * 0.34, GATE_H - 0.35, top - 0.25]) {
        const r = 2.25 + (1.68 - 2.25) * ((h - base) / (top - base));
        steel.cyl(F.m(U, h, 0, 1, 1, 1, Math.PI / 4), r + 0.1, r + 0.09, 0.34, 4, 'both');
      }
      boulder(out.terrain('plaster', -1000), F.m(U, top + 0.12, 0, 1.55, 0.55, 1.55, rnd() * 6), gi * 11 + sd, 0.26);
      // knee braces from the tower's face out under the girder: they say who carries whom
      for (const a of [-0.62, 0.62]) {
        const from = at(sd * (P + 0.45), GATE_H - 4.4, a);
        const to = at(sd * (P - 3.4), GATE_H - 0.05, a);
        member(steel, from.x, from.y, from.z, to.x, to.y, to.z, 0.3);
        const mid = at(sd * (P - 1.4), GATE_H - 1.95, a);
        const up = at(sd * (P - 1.4), GATE_H, a);
        member(steel, mid.x, mid.y, mid.z, up.x, up.y, up.z, 0.16);
      }
      // old ice banked against the pier's outer faces
      const ice = out.ice(f.y + water);
      shard(ice, F.m(sd * (P + TOWER_OUT + 1.9), water - 1.5, 1.4, 1, 1, 1, rnd() * 6, 0.06, -sd * 0.12), 1.9, 0.8, 6.5 + rnd() * 3, 7, rnd, 0.24, 3);
      shard(ice, F.m(sd * (P + TOWER_OUT + 1.2), water - 1.5, -1.9, 1, 1, 1, rnd() * 6, -0.1, -sd * 0.1), 1.35, 0.55, 4.2 + rnd() * 2.4, 6, rnd, 0.24);
      const p = at(sd * (P - 0.25), 4.4, 1.5);
      lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.2) }, p.x, p.y, p.z, 0.46, f.yaw);
      const arm = at(sd * (P + 1.0), 5.5, 1.35);
      member(out.paint('steel'), p.x, p.y + 0.8, p.z, arm.x, arm.y, arm.z, 0.16);
    }
    girder(out.paint(gi % 2 === 0 ? 'yellow' : 'orange'), out.paint('steel'), at, -P - 0.9, P + 0.9, GATE_H, 1.75, 1.5, lite(ctx.quality) ? 8 : Math.max(10, Math.round(P / 2.2)));
    // icicles from the lower chords, short and clear of the sight line
    const frost = ctx.kit.custom(shared(ctx).ice, f.x, f.z, false);
    for (let u = -P + 1.5; u < P - 1.5; u += 1.1 + rnd() * 2.6) {
      const p = at(u, GATE_H - 0.15, (rnd() < 0.5 ? -1 : 1) * 0.75);
      const len = 0.3 + rnd() * rnd() * 1.4;
      icicleAt(frost, p.x, p.y, p.z, 0.07 + len * 0.07, len, 4);
    }
    // hanging lanterns
    const lamps: Array<{ x: number; y: number; z: number }> = [];
    for (const u of [-P * 0.5, 0, P * 0.5]) {
      const p = at(u, GATE_H - 1.55, 0);
      lantern({ frame: out.paint('steel'), glow: out.glow(PAL.lantern, 3.4) }, p.x, p.y, p.z, 0.42, f.yaw);
      member(out.paint('rubber'), p.x, p.y + 0.7, p.z, p.x, p.y + 1.5, p.z, 0.08);
      lamps.push({ x: p.x, y: p.y, z: p.z });
    }
    // the row of lamps under the truss: its own mesh, so it can swell when the gate is passed. Short separate lamps, not a
    // continuous strip: a strip that long and bright lay on the water ahead as a patch of dotted glints
    const swell = newUniform(0);
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.name = 'frostmaw:gateLine';
    const c = new THREE.Color(PAL.lantern);
    const k: Node = swell as unknown as Node;
    mat.colorNode = T.vec3(c.r, c.g, c.b).mul(k.mul(2.6).add(1.5));
    owned.own(mat);
    const bulbs: THREE.BufferGeometry[] = [];
    const count = Math.max(5, Math.round((P * 2 - 2.8) / 4.2));
    for (let i = 0; i <= count; i++) bulbs.push(new THREE.BoxGeometry(0.62, 0.17, 0.17).translate(-(P - 1.4) + ((P - 1.4) * 2 * i) / count, 0, 0));
    const geo = owned.own(mergeGeometries(bulbs, false)!);
    for (const g of bulbs) g.dispose();
    const line = new THREE.Mesh(geo, mat);
    line.position.copy(at(0, GATE_H - 0.36, 0.82));
    line.rotation.y = f.yaw;
    line.name = `checkpoint:frost-line:${gi}`;
    line.userData.noMerge = true;
    owned.add(ctx.root, line);
    const gate: Gate = { x: f.x, z: f.z, flash: 0, mul: 1, line: swell };
    gates.push(gate);
    for (const [n, l] of lamps.entries()) {
      const breathe = slowPulse(0.06, gi * 1.3 + n * 0.7);
      ctx.lights.add({ ...l, color: PAL.lantern, intensity: n === 1 ? 240 : 170, distance: 34, pulse: (t) => gate.mul * breathe(t) });
    }
  });
  const off = ctx.bus.on('checkpoint', (e) => {
    let best: Gate | null = null;
    let bd = Infinity;
    for (const g of gates) {
      const d = (g.x - e.x) ** 2 + (g.z - e.z) ** 2;
      if (d < bd) { bd = d; best = g; }
    }
    if (best) best.flash = 1;
  });
  const part: DynamicPart = {
    update(dt) {
      for (const g of gates) {
        if (g.flash > 0) g.flash = Math.max(0, g.flash - dt / FLASH_SECONDS);
        // up and back in one smooth hump
        const x = 1 - g.flash;
        const p = g.flash <= 0 ? 0 : Math.sin(Math.PI * Math.min(1, x < 0.3 ? x / 0.6 : 0.5 + (x - 0.3) / 1.4));
        g.line.value = p;
        g.mul = 1 + 1.4 * p;
      }
    },
    dispose() { off(); owned.dispose(); },
  };
  ctx.addDynamic(part);
};
