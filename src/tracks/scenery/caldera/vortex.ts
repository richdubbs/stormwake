/**
 * CALDERA ABYSS, the sunken vent of the whirlpool: a dished funnel that reads from far off as water going down a throat.
 *
 *   - a churned rim: a raised, ragged ring of water with three spiral ridges running down inside it, turning with the current
 *   - the throat: below the mouth the surface opens into a dark pit drawn by looking down into it (the view ray is followed into a
 *     virtual funnel under the water), so it has a far wall, a near lip and a depth that moves as the boat comes round it; only
 *     from well above is the faint heat of the vent seen at the bottom
 *   - broken foam on the rim, along the ridges and round the lip, torn by noise, thinning into the open water at the outer edge
 *   - spray torn off the rim and thrown round with the turn
 *
 * It RIDES THE WAVES: the water height is sampled on a coarse polar grid each frame (only while the camera is near) and the mesh is
 * laid on it. No physics reads any of it, nothing flashes.
 */
import * as THREE from 'three/webgpu';
import { abs, atan, attribute, cameraPosition, clamp, dot, exp, float, Fn, If, length, log, Loop, max, mix, normalize, positionLocal, positionWorld, pow, reflect, select, sin, smoothstep, texture, vec2, vec3, vec4 } from 'three/tsl';
import { swellScale } from '../../../water/AnalyticalWaves';
import { createTrackSample } from '../../../core/types';
import type { BuildContext } from '../kit/types';
import { scaled, site } from './common';
import { SWELLS } from './flash';
import { buildSprites, createSteamMaterial, shared, spriteMesh, swellNode, type CalderaFx, type SpriteSeed } from './fxKit';

type F = THREE.Node<'float'>;
const TAU = Math.PI * 2;

/** Radius of the calm swirl (m); the maelstrom swells it by up to this share more. */
export const VORTEX_R = 21;
export const VORTEX_GROW = 0.4;
/** Radians of winding per unit of ln(radius), and radians per second of the current's clock. */
const TWIST = 8.5;
const SPIN = 2.6;
/** The rim's crest and the mouth of the throat, as shares of the radius. */
export const RIM_AT = 0.7;
export const MOUTH_AT = 0.43;
/** The rim's height (m, calm / added by the maelstrom) and the throat's depth below the water (m). */
export const RIM_M = 1.15;
const RIM_MORE_M = 0.7;
export const THROAT_M = 7.5;
const THROAT_MORE_M = 3.5;
/** Beyond this distance from the throat nothing is moved (m). */
const AWAKE = 440;

/**
 * What the foam is made of close to: a lace of holes and clots a metre or two across, riding with the current. Far off it is 1 (the
 * ridges read as bold sweeps); under the bow the same sweeps, left whole, were smooth ribbons of white paint.
 */
function lace(fx: CalderaFx, flowT: { value: number }): F {
  const tex = fx.tex().lava;
  const t = flowT as unknown as F;
  const w = positionWorld.xz;
  const a = texture(tex, w.mul(1 / 17).add(vec2(t.mul(0.14), t.mul(-0.09)))).g;
  const b = texture(tex, vec2(w.y, w.x).mul(1 / 7.5).add(vec2(t.mul(-0.17), t.mul(0.13)))).g;
  // (soft and broad: fine hard holes over the whole ring read as a sprinkle of salt)
  const holes = smoothstep(0.27, 0.72, a.mul(0.62).add(b.mul(0.38))).mul(0.95).add(0.2);
  const near = smoothstep(20, 80, length(positionWorld.sub(cameraPosition))).oneMinus();
  return mix(float(1), holes, near) as unknown as F;
}

/** Where the swirl lies in plan: centre, and the course's right and forward axes there. */
interface Frame2 { cx: number; cz: number; rx: number; rz: number; tx: number; tz: number }

function createFunnelMaterial(fx: CalderaFx, flowT: { value: number }, mael: { value: number }, o: Frame2): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'caldera:swirl';
  m.transparent = true;
  // the rim stands in front of the far side of the same mesh: it must write depth
  m.depthWrite = true;
  m.alphaTest = 0.02;
  m.side = THREE.DoubleSide;
  const tex = fx.tex().lava;
  const t = flowT as unknown as F;
  const ml = mael as unknown as F;
  /** x radius share, y cos and z sin of the angle round the centre (0 = the course's right). */
  const polar = attribute('aPolar', 'vec3');
  const rn = polar.x;
  const ang = atan(polar.z, polar.y);
  const R = float(VORTEX_R).mul(ml.mul(VORTEX_GROW).add(1));

  /** The rim's own profile, 1 at its crest: broad on the inner slope, short on the outer. */
  const bumpAt = (r: F): F => {
    const d = r.sub(RIM_AT).div(select(r.lessThan(RIM_AT), float(0.17), float(0.12)));
    return exp(d.mul(d).negate()) as unknown as F;
  };
  const phaseAt = (r: F, a: F): F => a.mul(3).sub(log(r.add(0.06)).mul(TWIST)).sub(t.mul(SPIN)) as unknown as F;
  /** Height of the churned surface over the water (m). */
  const relief = (r: F, a: F): F => {
    const chop = sin(a.mul(5).sub(t.mul(3.3)).add(r.mul(9))).mul(0.2).add(sin(a.mul(11).add(t.mul(4.7)).sub(r.mul(17))).mul(0.15)).add(0.78);
    const rim = bumpAt(r).mul(ml.mul(RIM_MORE_M).add(RIM_M)).mul(chop);
    const ridge = pow(sin(phaseAt(r, a)).mul(0.5).add(0.5), float(4)).mul(ml.mul(0.35).add(0.6))
      .mul(smoothstep(MOUTH_AT - 0.06, MOUTH_AT + 0.14, r)).mul(smoothstep(0.72, 0.96, r).oneMinus());
    return rim.add(ridge) as unknown as F;
  };

  // (the mesh stands at the origin: its local space is the world)
  m.positionNode = positionLocal.add(vec3(0, relief(rn as unknown as F, ang as unknown as F), 0)).add(normalize(cameraPosition.sub(positionLocal)).mul(0.25));

  const rAxis = vec2(o.rx, o.rz);
  const tAxis = vec2(o.tx, o.tz);
  const centre = vec2(o.cx, o.cz);

  const shade = Fn(() => {
    const r = rn as unknown as F;
    const a = ang as unknown as F;
    const lr = log(r.add(0.06));
    const view = normalize(positionWorld.sub(cameraPosition)).toVar();
    // ── the surface's normal: the slope of the relief, and a ripple on it ──
    const slopeR = relief(r.add(0.012) as unknown as F, a).sub(relief(r.sub(0.012) as unknown as F, a)).div(R.mul(0.024));
    const slopeA = relief(r, a.add(0.015) as unknown as F).sub(relief(r, a.sub(0.015) as unknown as F)).div(R.mul(max(r, 0.12)).mul(0.03));
    const radial = rAxis.mul(polar.y).add(tAxis.mul(polar.z));
    const round = tAxis.mul(polar.y).sub(rAxis.mul(polar.z));
    const w = positionWorld.xz;
    const rip1 = texture(tex, w.mul(1 / 6.5).add(vec2(t.mul(0.31), t.mul(-0.22)))).g;
    const rip2 = texture(tex, vec2(w.y, w.x).mul(1 / 4.1).add(vec2(t.mul(-0.27), t.mul(0.35)))).g;
    const lean = radial.mul(slopeR).add(round.mul(slopeA)).negate().add(vec2(rip1.sub(0.5), rip2.sub(0.5)).mul(0.55));
    const n = normalize(vec3(lean.x, 1, lean.y)).toVar();
    const facing = clamp(dot(n, view.negate()), 0, 1);
    const fres = pow(facing.oneMinus(), float(5)).mul(0.9).add(0.035);
    const back = reflect(view, n);
    const horizon = exp(pow(back.y.sub(0.08).div(0.13), float(2)).negate());
    const sky = vec3(0.072, 0.036, 0.048).add(vec3(0.17, 0.05, 0.012).mul(horizon));
    const sun = clamp(dot(n, normalize(vec3(-0.55, 0.6, 0.35))), 0, 1);
    // dark glassy water: lit on the faces turned to the glow in the west, black in the troughs
    const water = vec3(0.0028, 0.017, 0.0155).mul(sun.mul(0.9).add(0.45)).add(sky.mul(fres)).toVar();

    // ── the throat: follow the view down into a funnel under the water ──
    const deep = ml.mul(THROAT_MORE_M).add(THROAT_M);
    const pit = vec4(0, 0, 0, 0).toVar();
    If(r.lessThan(MOUTH_AT + 0.02), () => {
      const flat = max(length(view.xz), 0.04);
      const down = max(view.y.negate(), 0.015);
      const reach = R.mul(MOUTH_AT * 2.05).div(flat);
      const prevT = float(0).toVar();
      const prevD = float(-1).toVar();
      const done = float(0).toVar();
      Loop(22, ({ i }) => {
        const ti = reach.mul(float(i).add(1).div(22));
        const p = positionWorld.xz.add(view.xz.mul(ti)).sub(centre);
        const q = length(p).div(R);
        const need = pow(clamp(q.div(MOUTH_AT).oneMinus(), 0, 1), float(1.55)).mul(deep);
        const gap = ti.mul(down).sub(need);
        If(done.lessThan(0.5).and(gap.greaterThanEqual(0)), () => {
          const hitT = prevT.add(ti.sub(prevT).mul(clamp(prevD.negate().div(max(gap.sub(prevD), 0.0001)), 0, 1)));
          const hp = positionWorld.xz.add(view.xz.mul(hitT)).sub(centre);
          pit.assign(vec4(dot(hp, rAxis), dot(hp, tAxis), clamp(hitT.mul(down).div(deep), 0, 1), 1));
          done.assign(1);
        });
        prevT.assign(ti);
        prevD.assign(gap);
      });
    });
    const sunk = pit.z;
    const ha = atan(pit.y, pit.x);
    const hq = length(pit.xy).div(R);
    const turn = ha.mul(3).sub(log(hq.add(0.06)).mul(TWIST)).sub(t.mul(SPIN * 1.25));
    const s1 = texture(tex, vec2(turn.div(TAU).mul(1.4), sunk.mul(1.3).sub(t.mul(0.27)))).g;
    const s2 = texture(tex, vec2(turn.div(TAU).mul(4.1).add(0.31), sunk.mul(3.4).sub(t.mul(0.63)))).g;
    const wall = mix(vec3(0.0032, 0.019, 0.0175), vec3(0.00015, 0.0005, 0.0007), smoothstep(0.02, 0.55, sunk))
      .add(vec3(0.026, 0.014, 0.019).mul(pow(sunk.oneMinus(), float(4))));
    // streaks of foam drawn down the wall, round and round, fading into the dark
    const streak = smoothstep(0.52, 0.76, s1.mul(0.55).add(s2.mul(0.45)).add(sin(turn).mul(0.09))).mul(smoothstep(0.08, 0.66, sunk).oneMinus());
    const swell = swellNode(SWELLS.maelstrom, fx.time as unknown as F, positionWorld.x.mul(0.02));
    const ember = smoothstep(0.7, 0.99, sunk).mul(smoothstep(0.35, 0.72, s2)).mul(swell).mul(ml.mul(0.7).add(0.65));
    const throat = mix(wall, vec3(0.15, 0.2, 0.215), streak).add(vec3(0.5, 0.075, 0.008).mul(ember));
    const inPit = smoothstep(MOUTH_AT - 0.035, MOUTH_AT + 0.015, r.add(rip1.sub(0.5).mul(0.05))).oneMinus().mul(pit.w);

    // ── broken foam: on the rim's crest, down the ridges, round the lip, flecks out into the open water ──
    const phase = phaseAt(r, a);
    // (the noise is laid in the spiral's own coordinates, slow along an arm and quick across it: the foam is drawn out in the
    // direction it spins. Whole numbers of tiles round the centre, so there is no seam.)
    const c1 = texture(tex, vec2(a.div(TAU).mul(2).add(lr.mul(0.35)).add(t.mul(0.19)), phase.div(TAU).mul(1))).g;
    const c2 = texture(tex, vec2(a.div(TAU).mul(3).sub(lr.mul(0.25)).add(t.mul(0.37)), phase.div(TAU).mul(3).add(r.mul(1.4)))).g;
    const wide = texture(tex, w.mul(1 / 19).add(vec2(t.mul(0.06), t.mul(0.04)))).g;
    const arms = pow(sin(phase.add(0.5)).mul(0.5).add(0.5), float(3)).mul(smoothstep(MOUTH_AT - 0.05, MOUTH_AT + 0.1, r)).mul(smoothstep(0.76, 1.0, r).oneMinus());
    const lip = exp(pow(r.sub(MOUTH_AT).div(0.032), float(2)).negate());
    const where = bumpAt(r).mul(0.5).add(arms.mul(0.62)).add(lip.mul(0.34));
    const torn = c1.mul(0.46).add(c2.mul(0.34)).add(wide.mul(0.3));
    const body = smoothstep(0.76, 1.13, where.mul(0.72).add(torn));
    // thin wisps trailing out into the open water, weaker the farther out they get
    const wisps = smoothstep(0.52, 0.86, c2.mul(0.66).add(c1.mul(0.34))).mul(smoothstep(0.46, 0.7, r)).mul(smoothstep(0.66, 1.0, r).oneMinus().mul(0.75).add(0.25)).mul(0.55);
    const foam = clamp(max(body, wisps).mul(smoothstep(0.7, 1.03, r.add(wide.sub(0.5).mul(0.3))).oneMinus()).mul(lace(fx, flowT)), 0, 1);
    const lit = mix(vec3(0.085, 0.115, 0.135), vec3(0.4, 0.47, 0.49), clamp(sun.mul(0.9).add(torn.sub(0.45).mul(1.5)), 0, 1));
    const foamColor = mix(lit, vec3(0.36, 0.16, 0.075), smoothstep(MOUTH_AT - 0.02, MOUTH_AT + 0.13, r).oneMinus().mul(0.75));

    const color = mix(mix(water, throat, inPit), foamColor, foam.mul(0.94));
    // the surface thins into the open water at its outer edge, raggedly
    const cover = smoothstep(0.66, 1.0, r.add(wide.sub(0.5).mul(0.26)).add(rip2.sub(0.5).mul(0.08))).oneMinus().mul(0.97);
    const alpha = clamp(max(cover, foam.mul(0.9)).mul(smoothstep(0.985, 1.0, abs(r)).oneMinus()), 0, 0.98);
    return vec4(color, alpha);
  })();
  m.colorNode = shade.rgb;
  m.opacityNode = shade.a;
  return m;
}

export interface Vortex {
  funnel: THREE.Mesh;
  spray: THREE.Mesh;
  /** The centre on the still water. */
  x: number; y: number; z: number;
  /** Lay the mesh on the water of time `time`; `e` is the maelstrom 0..1, `flow` the current's clock. */
  update(time: number, flow: number, e: number, camera: THREE.Camera | null): void;
  dispose(): void;
}

const G_R = 8;
const G_A = 28;

export function buildVortex(ctx: BuildContext, fx: CalderaFx, s: number, u: number, flowT: { value: number }, mael: { value: number }): Vortex {
  const centre = { ...site(ctx, s, u, 0) };
  const l = Math.hypot(centre.tx, centre.tz) || 1;
  const tx = centre.tx / l;
  const tz = centre.tz / l;
  const reach = VORTEX_R * (1 + VORTEX_GROW) * 1.08;

  // ── the water under the swirl: still heights and swell scales on a polar grid ──
  const count = (G_R + 1) * G_A;
  const gx = new Float64Array(count);
  const gz = new Float64Array(count);
  const base = new Float64Array(count);
  const scale = new Float64Array(count);
  const height = new Float64Array(count);
  const sample = createTrackSample();
  for (let i = 0; i <= G_R; i++) {
    const rad = (reach * i) / G_R;
    for (let j = 0; j < G_A; j++) {
      const a = (j / G_A) * TAU;
      const du = Math.cos(a) * rad;
      const ds = Math.sin(a) * rad;
      const f = site(ctx, s + ds, u + du, 0);
      const k = i * G_A + j;
      gx[k] = centre.x + centre.rx * du + tx * ds;
      gz[k] = centre.z + centre.rz * du + tz * ds;
      base[k] = f.y;
      height[k] = f.y;
      const q = ctx.spline.sampleAt(0, s + ds, u + du, sample);
      scale[k] = swellScale(q.waves, q.slope);
    }
  }
  /** Water height at radius `rad` (m) and angle `a` round the centre. */
  const waterAt = (rad: number, a: number): number => {
    const fr = Math.min(G_R - 1e-6, Math.max(0, (rad / reach) * G_R));
    const fa = ((((a / TAU) % 1) + 1) % 1) * G_A;
    const i = Math.floor(fr);
    const j = Math.floor(fa) % G_A;
    const n = (j + 1) % G_A;
    const u1 = fr - i;
    const v1 = fa - Math.floor(fa);
    const lo = height[i * G_A + j]! * (1 - v1) + height[i * G_A + n]! * v1;
    const hi = height[(i + 1) * G_A + j]! * (1 - v1) + height[(i + 1) * G_A + n]! * v1;
    return lo * (1 - u1) + hi * u1;
  };

  // ── the funnel's mesh: rings closest together over the rim, where the profile turns fastest ──
  const fine = ctx.quality === 'ultra' || ctx.quality === 'high';
  const rings = fine ? 34 : 22;
  const seg = fine ? 96 : 64;
  const share = (i: number): number => i / rings;
  const verts = (rings + 1) * (seg + 1);
  const pos = new Float32Array(verts * 3);
  const polar = new Float32Array(verts * 3);
  const index: number[] = [];
  for (let i = 0; i <= rings; i++) {
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * TAU;
      const v = i * (seg + 1) + j;
      polar[v * 3] = share(i);
      polar[v * 3 + 1] = Math.cos(a);
      polar[v * 3 + 2] = Math.sin(a);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j;
      index.push(a, a + seg + 1, a + 1, a + 1, a + seg + 1, a + seg + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aPolar', new THREE.BufferAttribute(polar, 3));
  geo.setIndex(index);

  const funnel = new THREE.Mesh(geo, createFunnelMaterial(fx, flowT, mael, { cx: centre.x, cz: centre.z, rx: centre.rx, rz: centre.rz, tx, tz }));
  funnel.name = 'caldera:swirl';
  funnel.renderOrder = 5;
  funnel.userData.cullDist = 800;
  ctx.root.add(funnel);

  const lay = (e: number): void => {
    const grow = 1 + VORTEX_GROW * e;
    for (let i = 0; i <= rings; i++) {
      const rad = VORTEX_R * share(i) * grow;
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * TAU;
        const du = Math.cos(a) * rad;
        const ds = Math.sin(a) * rad;
        const o = (i * (seg + 1) + j) * 3;
        pos[o] = centre.x + centre.rx * du + tx * ds;
        pos[o + 1] = waterAt(rad, a) + 0.2;
        pos[o + 2] = centre.z + centre.rz * du + tz * ds;
      }
    }
    geo.attributes.position!.needsUpdate = true;
  };
  lay(0);
  const bounds = new THREE.Sphere(new THREE.Vector3(centre.x, centre.y, centre.z), reach + 6);
  geo.boundingSphere = bounds;
  geo.boundingBox = bounds.getBoundingBox(new THREE.Box3());

  // ── spray torn off the rim and flung round with the turn ──
  const rnd = ctx.rng('swirl:spray');
  const seeds: SpriteSeed[] = [];
  const n = scaled(110, ctx.q.density, 44);
  for (let i = 0; i < n; i++) {
    const a = ((i + rnd()) / n) * TAU;
    const rad = VORTEX_R * (RIM_AT - 0.1 + rnd() * 0.2);
    const du = Math.cos(a) * rad;
    const ds = Math.sin(a) * rad;
    const around = 3 + rnd() * 4;
    const inward = 0.4 + rnd() * 1.4;
    const vu = -Math.sin(a) * around - Math.cos(a) * inward;
    const vs = Math.cos(a) * around - Math.sin(a) * inward;
    seeds.push({
      x: centre.x + centre.rx * du + tx * ds, y: waterAt(rad, a) + 0.8 + rnd() * 0.6, z: centre.z + centre.rz * du + tz * ds,
      vx: centre.rx * vu + tx * vs, vy: 0.5 + rnd() * 1.4, vz: centre.rz * vu + tz * vs,
      size: 0.35 + rnd() * rnd() * 1.5, life: 0.7 + rnd() * 0.9, phase: rnd(), seed: rnd(),
    });
  }
  const sprayGeo = buildSprites(seeds, 4);
  const spray = spriteMesh(ctx, 'caldera:swirlSpray', sprayGeo, shared(fx, 'steam:swirlSpray', () => createSteamMaterial(fx, { base: [0.82, 0.66, 0.58], top: [0.6, 0.66, 0.72], alpha: 0.34 }, 'caldera:swirlSpray')), { renderOrder: 8, cullDist: 600 });

  const water = ctx.water ?? null;
  return {
    funnel, spray, x: centre.x, y: centre.y, z: centre.z,
    update(time, _flow, e, camera): void {
      if (camera) {
        const dx = camera.position.x - centre.x;
        const dz = camera.position.z - centre.z;
        if (dx * dx + dz * dz > AWAKE * AWAKE) return;
      }
      if (water) for (let k = 0; k < count; k++) height[k] = base[k]! + water.floatOffset(gx[k]!, base[k]!, gz[k]!, time, scale[k]!, -1);
      lay(e);
    },
    dispose(): void {
      funnel.removeFromParent();
      (funnel.material as THREE.Material).dispose();
      geo.dispose();
      spray.removeFromParent();
      sprayGeo.dispose();
    },
  };
}
