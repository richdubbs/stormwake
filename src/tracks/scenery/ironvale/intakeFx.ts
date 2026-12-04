/**
 * Node materials owned by the Ironvale start tunnel: world-z chase strips (rib crowns, roof beams), soft additive
 * light-spill pools (radial falloff, rotating wedges for alarm beacons, faded out near the camera), fake water
 * reflection streaks, facade flood washes, soft alarm-beam cones, the storm-light bloom plane at the blast doors and the
 * foam rings under the drip strands.
 * All animation comes from the shared fx time uniform (no per-frame CPU work). The module disposes what it creates.
 */
import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, clamp, cos, dot, float, floor, fract, mix, normalView, normalWorld, normalize, positionView,
  positionWorld, pow, saturate, sin, smoothstep, step, uv, vec3,
} from 'three/tsl';
import type { BuildContext } from '../kit/types';
import type { Own } from './intakeKit';

type F1 = THREE.Node<'float'>;

const t01 = (x: F1): F1 => clamp(x, 0, 1);

export interface IntakeMats {
  /** Amber chase strip with a pulse running along world z (ribs, roof beams). */
  chaseAmber: THREE.Material;
  /** Cold cyan diagnostic chase strip (rib crowns, roof beams). */
  chaseCyan: THREE.Material;
  /** Additive spill pool (uv radial falloff, colour `aColor` and wedge mode/phase `aMode` per vertex). */
  pool: THREE.Material;
  /** Fake reflection streaks lying on the water (uv: x across, y along; `aColor`, `aInfo` = type, speed, period). */
  reflect: THREE.Material;
  /** Vertical flood wash on a facade (uv.y 0 = fixture, 1 = fades out; `aColor`). */
  wash: THREE.Material;
  /** Soft additive cone for the alarm beacons (no end caps, edge and base fade). */
  beam: THREE.Material;
  /** Cold storm-light shaft at the doors (uv: x across, y up). */
  bloom: THREE.Material;
  /** Foam rings (uv.x around, uv.y 0 inner .. 1 outer). */
  foam: THREE.Material;
  /** fx.pulseStrip for flat wall strips (chase along uv.x = world z). */
  wallAmber: THREE.Material;
  wallCyan: THREE.Material;
  /** Cast turbine-hall lining for the recessed wall panels and vault coffers (formwork joints, ties, seepage). */
  lining: THREE.Material;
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

/**
 * One additive soft-disc material for every light-spill pool. `aMode` = (wedge mix 0..1, phase): the alarm beacons
 * sweep two opposed wedges round the disc instead of a static ellipse. Pools fade out when the camera is close.
 */
function pool(time: { value: number }, own: Own, name: string): THREE.Material {
  const m = own.mat(new THREE.MeshBasicNodeMaterial());
  m.name = name;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  m.side = THREE.DoubleSide;
  const t = time as unknown as F1;
  const p = uv().sub(0.5);
  const d = p.length().mul(2);
  const radial = pow(saturate(d.oneMinus()), 2.6);
  const mode = attribute('aMode', 'vec2');
  const ang = atan(p.y, p.x);
  const sweep = pow(saturate(cos(ang.mul(2).sub(t.mul(5.2)).sub(mode.y)).mul(0.5).add(0.5)), 3).mul(0.85).add(0.15);
  const shape = mix(radial, radial.mul(sweep), mode.x);
  const flick = sin(t.mul(1.3).add(positionWorld.z.mul(0.21))).mul(0.06).add(0.94);
  const near = smoothstep(3.0, 16.0, positionView.length());
  m.colorNode = attribute('aColor', 'vec3').mul(0.55).mul(flick);
  m.opacityNode = shape.mul(near);
  return m;
}

/** Streaks on the water: ribbons follow the wall / roof strips (same chase), lamp streaks stretch along the view. */
function reflect(time: { value: number }, own: Own): THREE.Material {
  const m = own.mat(new THREE.MeshBasicNodeMaterial());
  m.name = 'intake:reflect';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  m.side = THREE.DoubleSide;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.polygonOffsetUnits = -2;
  const t = time as unknown as F1;
  const info = attribute('aInfo', 'vec3'); // x: 0 ribbon / 1 lamp streak, y: chase speed (m cycles / s), z: period (m)
  const across = saturate(abs(uv().x.mul(2).sub(1)).oneMinus());
  const core = pow(across, 1.7);
  const z = positionWorld.z;
  const x = positionWorld.x;
  const ripple = sin(z.mul(2.1).add(t.mul(1.7)).add(x.mul(1.3))).mul(0.22).add(sin(z.mul(6.3).sub(t.mul(3.1))).mul(0.12)).add(0.66);
  const pulse = pow(cos(z.div(info.z).sub(t.mul(info.y)).mul(Math.PI * 2)).mul(0.5).add(0.5), 2).mul(0.55).add(0.45);
  const lamp = pow(sin(uv().y.mul(Math.PI)), 1.5);
  const body = mix(pulse, lamp, info.x);
  const far = smoothstep(170.0, 30.0, positionView.length());
  m.colorNode = attribute('aColor', 'vec3');
  m.opacityNode = clamp(core.mul(ripple).mul(body).mul(far), 0, 1);
  return m;
}

function wash(own: Own): THREE.Material {
  const m = own.mat(new THREE.MeshBasicNodeMaterial());
  m.name = 'intake:wash';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  m.side = THREE.DoubleSide;
  const ax = saturate(abs(uv().x.mul(2).sub(1)).oneMinus());
  const fall = pow(saturate(uv().y.oneMinus()), 1.7);
  m.colorNode = attribute('aColor', 'vec3');
  m.opacityNode = smoothstep(0.0, 0.6, ax).mul(fall).mul(smoothstep(0.0, 0.08, uv().y));
  return m;
}

function softBeam(own: Own): THREE.Material {
  const m = own.mat(new THREE.MeshBasicNodeMaterial());
  m.name = 'intake:beam';
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.fog = false;
  m.side = THREE.DoubleSide;
  const h01 = uv().y;
  const along = smoothstep(0.0, 0.22, h01).mul(pow(saturate(h01.oneMinus()), 1.8));
  const facing = abs(dot(normalView, normalize(positionView.negate())));
  const near = smoothstep(2.5, 10.0, positionView.length());
  m.colorNode = vec3(1.0, 0.1, 0.14).mul(2.2);
  m.opacityNode = clamp(pow(facing, 1.6).mul(along).mul(near).mul(0.5), 0, 1);
  return m;
}

/**
 * Cast concrete lining of the recessed fields. Everything is derived from world position, so the same material works on
 * the walls (joints along z / y) and on the coffered ceiling (joints along z / x): formwork panels with a tone per
 * pour, joint grooves, tie holes, vertical seepage streaks with rust in some of them, and a faint bounce-light lift so a
 * recessed field never reads as a black hole.
 */
function lining(own: Own): THREE.Material {
  const m = own.mat(new THREE.MeshStandardNodeMaterial());
  m.name = 'intake:lining';
  const h1 = (x: F1): F1 => fract(sin(x.mul(12.9898)).mul(437.585));
  const vnoise = (x: F1): F1 => {
    const f = fract(x);
    const u = f.mul(f).mul(f.mul(-2).add(3));
    return mix(h1(floor(x)), h1(floor(x).add(1)), u);
  };
  const along = positionWorld.z;
  const ceil = step(0.6, abs(normalWorld.y));
  const across = mix(positionWorld.y, positionWorld.x, ceil);
  const PW = 2.75;
  const PH = 1.4;
  const cell = h1(floor(along.div(PW)).mul(7.31).add(floor(across.div(PH)).mul(3.17)));
  const far = smoothstep(150.0, 35.0, positionView.length());
  const joint = (x: F1, period: number, w: number): F1 => smoothstep(0.0, w / period, abs(fract(x.div(period)).sub(0.5)).oneMinus().sub(0.5)).oneMinus();
  const grooves = clamp(joint(along, PW, 0.07).add(joint(across, PH, 0.06)), 0, 1).mul(far);
  const tx = fract(along.div(PW / 2)).sub(0.5).mul(PW / 2);
  const ty = fract(across.div(PH / 2)).sub(0.5).mul(PH / 2);
  const ties = smoothstep(0.1, 0.06, tx.mul(tx).add(ty.mul(ty)).sqrt()).mul(far);
  const seep = vnoise(along.mul(1.7)).mul(0.65).add(vnoise(along.mul(5.1).add(31.7)).mul(0.35));
  const run = vnoise(across.mul(0.45).add(along.mul(0.9))).mul(0.6).add(0.4);
  const wet = smoothstep(0.54, 0.8, seep).mul(run).mul(ceil.oneMinus().mul(0.75).add(0.25));
  const rusty = smoothstep(0.6, 0.86, vnoise(along.mul(0.61).add(17.3))).mul(wet);
  const mottle = vnoise(along.mul(0.8).add(across.mul(1.9))).mul(vnoise(across.mul(1.1).sub(along.mul(0.35))));
  const base = new THREE.Color('#5a6874');
  const rustC = new THREE.Color('#6e3a1c');
  const tone = cell.mul(0.3).add(0.8).add(mottle.mul(0.22));
  const conc = vec3(base.r, base.g, base.b).mul(tone);
  const stained = mix(conc.mul(wet.mul(0.45).oneMinus()), vec3(rustC.r, rustC.g, rustC.b), clamp(rusty.mul(1.1), 0, 0.85));
  const col = stained.mul(grooves.mul(0.55).oneMinus()).mul(ties.mul(0.5).oneMinus());
  m.colorNode = col;
  m.emissiveNode = col.mul(0.09);
  m.roughnessNode = mix(float(0.82), float(0.26), wet);
  m.metalnessNode = float(0.04);
  return m;
}

export function createIntakeMats(ctx: BuildContext, own: Own): IntakeMats {
  const time = ctx.fx.time;
  const chaseAmber = chase(time, own, '#ff9b26', -0.55, 3.6, 12, 'intake:chaseAmber');
  const chaseCyan = chase(time, own, '#00f0ff', -0.42, 3.4, 9, 'intake:chaseCyan');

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
    const n1 = sin(ang.mul(3).add(t.mul(1.6)).add(positionWorld.z.mul(0.7))).mul(0.5).add(0.5);
    const n2 = sin(ang.mul(5).sub(t.mul(1.2)).add(positionWorld.x.mul(1.3))).mul(0.5).add(0.5);
    const f = n1.mul(0.55).add(n2.mul(0.45));
    const ring = smoothstep(0.0, 0.3, r).mul(pow(saturate(r.oneMinus()), 1.4));
    foam.colorNode = vec3(0.86, 0.95, 0.98);
    foam.opacityNode = t01(smoothstep(0.25, 0.9, f).mul(ring).mul(0.5));
  }

  return {
    chaseAmber, chaseCyan,
    pool: pool(time, own, 'intake:pool'),
    reflect: reflect(time, own),
    wash: wash(own),
    beam: softBeam(own),
    bloom, foam,
    wallAmber: ctx.fx.pulseStrip('#ff9b26', -0.5, 3.4),
    wallCyan: ctx.fx.pulseStrip('#00f0ff', 0.4, 3.2),
    lining: lining(own),
  };
}

