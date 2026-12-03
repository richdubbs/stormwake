/**
 * Waterfall curtains the boat can pass through (Solaris Grotto mouth, Ironvale tunnel water curtains).
 *
 * Each CurtainDef becomes: an animated fx.waterfall sheet perpendicular to the branch tangent (translucent,
 * double sided, so boats pass through it visibly), a second thinner inner sheet for depth, drip strands on
 * both sides, a rock lip it spills from, a foam collar on the water at its foot, a mist column (also pushed
 * to ctx.mist for the VFX package) and an ambience source in ctx.waterfalls (radius ~2.5 x height, capped).
 * Sheets are animated by the shared fx time: nothing here runs per frame except disposal bookkeeping.
 */
import * as THREE from 'three/webgpu';
import type { CurtainDef } from '../../../core/types';
import type { BuildContext, DynamicPart, SceneryModule } from '../kit/types';
import { kowloonCurtain } from '../kowloon/looks/curtains';
import {
  createFoamMaterial, LFrame, Owned, RibbonBatch, rockBlob, timeUniform, TAU,
} from './propGeo';

function buildCurtain(ctx: BuildContext, def: CurtainDef, i: number, owned: Owned, foam: RibbonBatch): void {
  const fr = ctx.frame(def.branch, def.s, def.u, def.h ?? 0);
  const W = def.width;
  const H = def.height;
  const solaris = ctx.layout.id === 'solaris';
  const rnd = ctx.rng(`curtain:${i}`);
  const F = new LFrame(fr.x, fr.y, fr.z, fr.yaw);
  const p = new THREE.Vector3();

  // main sheet + inner layer
  const sheet = ctx.fx.waterfall({
    width: W, height: H, steps: 1, flow: 1.15, foam: 0.55, opacity: 0.8, tint: solaris ? '#d6fbff' : '#cfe3ee',
  });
  sheet.position.set(fr.x, fr.y + H, fr.z);
  sheet.rotation.y = fr.yaw;
  sheet.name = `curtain:${i}`;
  owned.object(sheet, ctx.root);
  if (W >= 10) {
    const inner = ctx.fx.waterfall({
      width: W * 0.94, height: H * 0.97, steps: 1, flow: 0.8, foam: 0.25, opacity: 0.45, tint: solaris ? '#bdf1f7' : '#b8cfdb',
    });
    F.point(0, H * 0.99, -0.35, p);
    inner.position.copy(p);
    inner.rotation.y = fr.yaw;
    owned.object(inner, ctx.root);
  }
  // is the curtain inside a tunnel (Ironvale intake / penstock curtains fall from the vault)?
  const inTunnel = ctx.layout.tunnels.some((t) => t.branch === def.branch && def.s >= t.s0 && def.s <= t.s1);
  // fast drip strands on both edges (open-air falls only: in a tunnel the walls are right there)
  for (const sgn of inTunnel ? [] : [-1, 1]) {
    const strand = ctx.fx.waterfall({
      width: 0.9, height: H * 1.02, steps: 1, flow: 1.5, foam: 0.2, opacity: 0.7, tint: '#e8fdff',
    });
    F.point(sgn * (W / 2 + 0.5), H * 1.01, 0.25, p);
    strand.position.copy(p);
    strand.rotation.y = fr.yaw;
    owned.object(strand, ctx.root);
  }

  // the lip the water spills over, kept behind the sheet: rock (Solaris cliffs) or a concrete weir beam (Ironvale)
  if (solaris && !inTunnel) {
    const rock = ctx.kit.terrain('limestone', fr.x, fr.z);
    rock.waterY = -1000;
    const lipN = Math.max(3, Math.round(W / 3.2));
    for (let k = 0; k <= lipN; k++) {
      const x = -W / 2 - 1.2 + (k / lipN) * (W + 2.4);
      const r = 1.1 + rnd() * 0.9;
      rockBlob(rock, F.m(x, H + 0.3, -1.1 - rnd() * 0.6, r * 1.4, r * 0.8, r * 1.2, rnd() * TAU), { seed: i * 13 + k, seg: 8, rings: 5, amp: 0.25, detail: ctx.q.detail });
    }
  } else {
    const conc = ctx.kit.surface('darkConcrete', fr.x, fr.z);
    conc.box(F.m(0, H + 0.4, -0.9, W + 1.6, 1.6, 2.2));
    ctx.kit.surface('hazard', fr.x, fr.z, false).box(F.m(0, H - 0.2, 0.22, W + 1.4, 0.3, 0.05));
  }

  // foam collar at the foot: a wavy strip across the width, fading at both edges (uv.y)
  const nx = Math.max(6, Math.round(W / 1.4));
  for (let band = 0; band < 2; band++) {
    const pts = new Float32Array((nx + 1) * 3);
    const sd = new Float32Array((nx + 1) * 3);
    const hw = band === 0 ? 2.6 : 1.5;
    for (let k = 0; k <= nx; k++) {
      const x = -W / 2 - 1.2 + (k / nx) * (W + 2.4);
      F.point(x, 0.16 + band * 0.02, 0.5 + 0.2 * Math.sin(x * 0.9 + band * 2), p);
      pts[k * 3] = p.x; pts[k * 3 + 1] = p.y; pts[k * 3 + 2] = p.z;
      // half-width vector along the sheet normal (forward axis) in world space
      sd[k * 3] = -Math.sin(fr.yaw) * hw;
      sd[k * 3 + 1] = 0;
      sd[k * 3 + 2] = -Math.cos(fr.yaw) * hw;
    }
    foam.add(pts, sd, 0.2);
  }

  // mist column + ambience + VFX mist volume
  // inside tunnels the spray is the VFX mist volume only (an fx.mist shell there reads as layered plastic bowls and washes
  // the nozzle out); open-air falls also get the rolling mist column
  if (!inTunnel) {
    const mist = ctx.fx.mist({ radius: Math.max(4, W * 0.42), height: Math.max(4, H * 0.45), density: 0.8 });
    F.point(0, 0, 1.6, p);
    mist.position.copy(p);
    owned.object(mist, ctx.root);
  }
  ctx.mist.push({ x: fr.x, y: fr.y, z: fr.z, radius: Math.max(8, W * 0.7), height: Math.max(5, H * 0.55), density: inTunnel ? 0.3 : 0.85 });
  ctx.waterfalls.push({ x: fr.x, y: fr.y + H / 2, z: fr.z, radius: Math.min(90, 2.5 * H), kind: 'waterfall' });

  // Solaris: a spray rainbow arching over the base of the big curtains
  if (solaris && W >= 20) {
    const arc = ctx.fx.rainbowArc({ radius: W * 0.62, thickness: 1.8, intensity: 0.9 });
    F.point(0, 0.4, 3.2, arc.position);
    arc.rotation.y = fr.yaw;
    arc.userData['nonSolid'] = true;
    owned.object(arc, ctx.root);
  }
}

export const buildCurtains: SceneryModule = (ctx) => {
  const defs = ctx.layout.curtains;
  if (defs.length === 0) return;
  const owned = new Owned();
  const uTime = timeUniform();
  const foam = new RibbonBatch();
  // a course may bring its own curtains: Kowloon's are separate pours from real sources, never one white sheet
  const build = ctx.layout.id === 'kowloon' ? kowloonCurtain : buildCurtain;
  defs.forEach((def, i) => build(ctx, def, i, owned, foam));

  const geo = foam.build();
  let foamMat: THREE.MeshBasicNodeMaterial | null = null;
  if (geo) {
    foamMat = owned.material(createFoamMaterial(uTime, 0.85));
    const mesh = new THREE.Mesh(geo, foamMat);
    mesh.name = 'curtain-foam';
    mesh.renderOrder = 2;
    mesh.frustumCulled = true;
    owned.object(mesh, ctx.root);
  }

  const part: DynamicPart = {
    update(_dt, time) { if (foamMat) uTime.value = time; },
    dispose() { owned.dispose(); },
  };
  ctx.addDynamic(part);
};
