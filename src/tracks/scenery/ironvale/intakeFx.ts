/**
 * Node materials owned by the Ironvale start tunnel: world-z chase strips (rib crowns, roof beams), soft additive
 * light-spill pools, the storm-light bloom shaft at the blast doors and the foam rings under the drip strands.
 * All animation comes from the shared fx time uniform (no per-frame CPU work). The module disposes what it creates.
 */
import * as THREE from 'three/webgpu';
import {
  abs, clamp, cos, float, mix, positionWorld, pow, saturate, sin, smoothstep, uv, vec3,
} from 'three/tsl';
import type { BuildContext } from '../kit/types';
import { Own } from './intakeKit';

type F1 = THREE.Node<'float'>;

const t01 = (x: F1): F1 => clamp(x, 0, 1);

export interface IntakeMats {
  /** Amber chase strip with a pulse running along world z (ribs, roof beams). */
  chaseAmber: THREE.Material;
  /** Cold cyan diagnostic chase strip (rib crowns, roof beams). */
  chaseCyan: THREE.Material;
  /** Warm additive spill pool (uv radial falloff). */
  poolAmber: THREE.Material;
  poolCrimson: THREE.Material;
  poolCyan: THREE.Material;
  /** Cold storm-light shaft at the doors (uv: x across, y up). */
  bloom: THREE.Material;
  /** Foam rings (uv.x around, uv.y 0 inner .. 1 outer). */
  foam: THREE.Material;
  /** fx.pulseStrip for flat wall strips (chase along uv.x = world z). */
  wallAmber: THREE.Material;
  wallCyan: THREE.Material;
}

function chase(time: { value: number }, own: Own, color: string, speed: number, intensity: number, period: number, name: string): THREE.Material {
  const m = own.mat(new THREE.MeshBasicNodeMaterial());
  m.name = name;
  const t = time as unknown as F1;
  const c = new THREE.Color(color);
  const ph = positionWorld.z.div(period).sub(t.mul(speed));
  const wave = cos(ph.mul(Math.PI * 2)).mul(0.5).add(0.5);
  const glow = pow(wave, 3).mul(0.9).add(0.3);
  m.colorNode = vec3(c.r, c.g, c.b).mul(glow.mul(intensity));
  return m;
}

function pool(time: { value: number }, own: Own, color: string, intensity: number, name: string): THREE.Material {
  const m = own.mat(new THREE.MeshBasicNodeMaterial());
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  m.side = THREE.DoubleSide;
  const c = new THREE.Color(color);
  const d = uv().sub(0.5).length().mul(2);
  const a = pow(saturate(d.oneMinus()), 2.4);
  const flick = sin((time as unknown as F1).mul(1.3).add(positionWorld.z.mul(0.21))).mul(0.06).add(0.94);
  m.colorNode = vec3(c.r, c.g, c.b).mul(intensity).mul(flick);
  m.opacityNode = a;
  return m;
}

export function createIntakeMats(ctx: BuildContext, own: Own): IntakeMats {
  const time = ctx.fx.time;
  const chaseAmber = chase(time, own, '#ff9b26', -0.55, 3.6, 12, 'intake:chaseAmber');
  const chaseCyan = chase(time, own, '#00f0ff', 0.42, 3.4, 9, 'intake:chaseCyan');

  const bloom = own.mat(new THREE.MeshBasicNodeMaterial());
  bloom.name = 'intake:bloom';
  bloom.transparent = true;
  bloom.depthWrite = false;
  bloom.blending = THREE.AdditiveBlending;
  bloom.fog = false;
  bloom.side = THREE.DoubleSide;
  {
    const t = time as unknown as F1;
    const ux = uv().x;
    const uy = uv().y;
    const edgeX = smoothstep(0.0, 0.34, ux.min(ux.oneMinus()));
    const edgeY = smoothstep(0.0, 0.42, uy.min(uy.oneMinus()));
    const core = pow(saturate(abs(ux.mul(2).sub(1)).oneMinus()), 0.9).mul(0.65).add(0.35);
    const streak = sin(ux.mul(70).add(t.mul(2.3))).mul(0.5).add(0.5).mul(0.18).add(0.82);
    const flash = pow(sin(t.mul(0.7)).mul(0.5).add(0.5), 6).mul(0.45).add(0.8);
    const cool = mix(vec3(0.62, 0.8, 1.0), vec3(1.0, 1.0, 1.0), pow(core, 3));
    bloom.colorNode = cool.mul(flash).mul(1.5);
    bloom.opacityNode = t01(edgeX.mul(edgeY).mul(core).mul(streak).mul(0.55));
  }

  const foam = own.mat(new THREE.MeshBasicNodeMaterial());
  foam.name = 'intake:foam';
  foam.transparent = true;
  foam.depthWrite = false;
  foam.side = THREE.DoubleSide;
  {
    const t = time as unknown as F1;
    const ang = uv().x.mul(Math.PI * 2);
    const r = uv().y;
    const n1 = sin(ang.mul(7).add(t.mul(2.2)).add(positionWorld.z.mul(0.7))).mul(0.5).add(0.5);
    const n2 = sin(ang.mul(13).sub(t.mul(1.7)).add(positionWorld.x.mul(1.3))).mul(0.5).add(0.5);
    const f = n1.mul(0.55).add(n2.mul(0.45));
    const ring = smoothstep(0.0, 0.22, r).mul(smoothstep(0.0, 0.5, r.oneMinus()));
    foam.colorNode = vec3(0.86, 0.95, 0.98);
    foam.opacityNode = t01(smoothstep(0.32, 0.8, f.mul(float(1).sub(r.mul(0.35)))).mul(ring).mul(0.85));
  }

  return {
    chaseAmber, chaseCyan,
    poolAmber: pool(time, own, '#ff9b26', 0.9, 'intake:poolAmber'),
    poolCrimson: pool(time, own, '#ff1a2b', 0.85, 'intake:poolCrimson'),
    poolCyan: pool(time, own, '#00f0ff', 0.7, 'intake:poolCyan'),
    bloom, foam,
    wallAmber: ctx.fx.pulseStrip('#ff9b26', -0.5, 3.4),
    wallCyan: ctx.fx.pulseStrip('#00f0ff', 0.4, 3.2),
  };
}

