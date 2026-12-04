/**
 * FLOODGATE SLUICE #4 surroundings (the secret shortcut mouth, island side of the chute at main s ~1840): the concrete
 * gate-house wall with painted '#4' and chevrons, klaxon horn clusters and blinking warning light bars, stairs and
 * catwalks, riser pipework, flood lights, a cut-away pressure-pipe stub, and the riveted steel pipe EXTERIOR where the
 * penstock overhangs the flume (flange rings, bolt rows, saddles, gauges). It also patches the plateau/wall hole that the
 * generic terrain pass leaves around the mouth (mouthSkips) so no void shows behind the gate.
 */
import * as THREE from 'three/webgpu';
import type { GeoBuilder } from '../kit/GeoBuilder';
import { xf } from '../kit/GeoBuilder';
import { aimSpot } from '../kit/types'; // sector:lights
import { LFrame } from '../dynamic/propGeo';
import { EMI, PLATEAU, lerp, loft, numerals, post, smooth, strut, type Sw } from './spillwayKit';
import { landPatch } from './spillwayFill';
import { pipeSkin } from './spillwayPipe';

const SLUICE = { s0: 1811, s1: 1840 };

export function buildSluice(sw: Sw): void {
  const { ctx, prof } = sw;
  // the gate (branch 1, s 8)
  const gate = ctx.frame(1, 8, 0, 0);
  const hwC = prof.hw(1820);
  // chute west wall plane (u = +hw + 0.55) at the mouth
  const wallX = prof.x(1820) - (hwC + 0.55);

  // ---- 1. fill the omitted plateau cells and the wall hole around the mouth -------------------------------------------------------
  landPatch(sw, 170, 320.2, 226, 298, 12, 0.4, {
    pin: (x, z) => (z < 262 ? 1 - smooth(0, 60, wallX - x) : 0), level: PLATEAU,
  });

  const conc = (x: number, z: number): GeoBuilder => ctx.kit.surface('concrete', x, z);
  const darkC = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z);
  const carbon = (x: number, z: number): GeoBuilder => ctx.kit.surface('carbon', x, z, false);
  const steel = (x: number, z: number): GeoBuilder => ctx.kit.surface('paintedSteel', x, z);
  const rust = (x: number, z: number): GeoBuilder => ctx.kit.surface('rustSteel', x, z);
  const hazard = (x: number, z: number): GeoBuilder => ctx.kit.surface('hazard', x, z, false);
  const emi = (c: readonly [string, number], x: number, z: number): GeoBuilder => ctx.kit.emissive(c[0], c[1], x, z);

  // ---- 2. south block: concrete mass west of the pipe (gate-house flank) ---------------------------------------------------------
  const z0 = gate.z + 3.6; // just behind the gate house
  const zS = gate.z + 30;
  const eastFace = gate.x - (gate.halfWidth + 1.8); // stays clear of the pipe interior (the shell wall is at gate.x - halfWidth)
  const yTop = PLATEAU - 2.0; // tucked under the plateau patch
  const yBot = 26;
  conc(eastFace - 26, z0).box(xf(eastFace - 26, (yTop + yBot) / 2, (z0 + zS) / 2, 52, yTop - yBot, zS - z0));
  // north face detail of that block: horizontal bands
  for (let k = 0; k < 7; k++) {
    darkC(eastFace - 26, z0).box(xf(eastFace - 26, 30 + k * 10, z0 - 0.12, 52.2, 0.6, 0.3));
  }

  // ---- 2b. mouth pier: closes the slot between the gate-house wall and the mouth where bare rock showed through ---------------------
  {
    const east = Math.min(wallX + 0.5, gate.x - gate.halfWidth - 0.5); // never into the chute lane or the pipe
    const za = gate.z - 9.6;
    const zb = z0 + 0.2;
    const lo = prof.water(1836) - 4;
    const zm = (za + zb) / 2;
    conc(east - 2, zm).box(xf(east - 2, (lo + yTop) / 2, zm, 4, yTop - lo, zb - za));
    // gate guide rails, pour courses and a ladder cage on the face; amber way-lamps up the pier
    for (const z of [za + 0.8, zb - 3.2]) rust(east, z).boxAt(east + 0.04, (lo + yTop) / 2, z, 0.14, yTop - lo - 1, 0.5);
    for (let y = lo + 8; y < yTop - 3; y += 7.5) darkC(east, zm).box(xf(east + 0.02, y, zm, 0.08, 0.32, zb - za));
    const lz = za + 3.4;
    for (const dz of [-0.45, 0.45]) steel(east, lz).boxAt(east + 0.16, (lo + 6 + yTop) / 2, lz + dz, 0.12, yTop - lo - 6, 0.12);
    const rung = ctx.q.density >= 0.7 ? 1.1 : 2.4;
    for (let y = lo + 6; y < yTop - 0.5; y += rung) steel(east, lz).boxAt(east + 0.14, y, lz, 0.1, 0.09, 0.9);
    for (let y = lo + 9.5; y < yTop - 2; y += 11) {
      emi(EMI.amber, east, za).boxAt(east + 0.1, y, za + 2.0, 0.12, 0.28, 1.1);
      rust(east, za).boxAt(east + 0.14, y + 0.28, za + 2.0, 0.26, 0.12, 1.4);
    }
    conc(east, zm).box(xf(east - 1.8, yTop + 0.35, zm, 4.8, 0.7, zb - za + 0.8));
  }

  // ---- 3. the monumental gate-house wall north of the mouth (chute west wall, z 228..262) -------------------------------------------
  const zN0 = prof.z(SLUICE.s0);
  const zN1 = gate.z - 8;
  const yw = prof.water(1823);
  const F = new LFrame(wallX, yw, (zN0 + zN1) / 2, -Math.PI / 2); // local -z faces the chute, +x runs south
  const Lw = zN1 - zN0;
  const Hw = PLATEAU - yw;
  // pilaster field: 5 big buttresses carrying the numerals and the gallery, capped by a cornice course
  for (let k = 0; k <= 4; k++) {
    const lx = -Lw / 2 + (k / 4) * Lw;
    conc(wallX, zN0).box(F.m(lx, (Hw - 2.6) / 2, 0.25, 2.2, Hw - 2.6, 1.1));
    darkC(wallX, zN0).box(F.m(lx, Hw - 1.8, 0.55, 3.0, 1.2, 1.6));
  }
  conc(wallX, zN0).box(F.m(0, Hw - 0.7, 0.3, Lw + 2, 1.4, 1.6));
  // painted '#4' on a black plate with chevron fields (mid-wall, readable from the flume)
  {
    const cx = wallX - 0.35;
    const cz = (zN0 + zN1) / 2;
    const hh = 12;
    // two chevron bands (black plates with hazard diagonals) above and below the numeral field
    for (const yb of [yw + 27.5, yw + 53.5]) {
      carbon(cx, cz).box(xf(cx, yb + 2.2, cz, 0.4, 4.4, zN1 - zN0 - 3));
      const n = Math.max(6, Math.round((zN1 - zN0 - 3) / 2.6));
      for (let k = 0; k < n; k++) {
        const pz = zN0 + 1.5 + (k + 0.5) * ((zN1 - zN0 - 3) / n);
        hazard(cx, pz).prism(xf(cx - 0.28, yb + 0.2, pz, 1, 1, 1, Math.PI / 2), [-1.5, 0, 0.2, 0, 1.5, 4.0, -0.2, 4.0], 0.14);
      }
    }
    numerals({ hazard: hazard(cx, cz), plate: carbon(cx, cz) }, '#4', cx, yw + 36, cz + (hh * 0.55 * 2 + hh * 0.3) / 2, 0, -1, hh, 0.6);
  }
  // gallery catwalk at y + 20 running the full wall with stairs and rails
  const yc = yw + 20;
  conc(wallX, zN0).box(F.m(0, 20, -0.8, Lw, 0.6, 2.6));
  steel(wallX, zN0).box(F.m(0, 21.4, -2.05, Lw, 0.09, 0.09));
  steel(wallX, zN0).box(F.m(0, 20.8, -2.05, Lw, 0.07, 0.07));
  for (let k = 0; k <= 14; k++) {
    const p = F.point(-Lw / 2 + (k / 14) * Lw, 20.3, -2.05, new THREE.Vector3());
    post(steel(wallX, zN0), p.x, p.y, p.z, p.y + 1.15, 0.1);
  }
  // zig-zag stair from the catwalk up to the plateau (steel treads on two stringers)
  {
    const sx = -Lw / 2 + 6;
    const flights = 4;
    for (let f = 0; f < flights; f++) {
      const up = f % 2 === 0;
      const y0 = yc + f * ((PLATEAU - yc) / flights);
      const y1 = y0 + (PLATEAU - yc) / flights;
      const a = F.point(sx + (up ? 0 : 6), y0, -1.8 - f * 0.0, new THREE.Vector3());
      const b = F.point(sx + (up ? 6 : 0), y1, -1.8 - f * 0.0, new THREE.Vector3());
      const n = ctx.q.density >= 0.7 ? 8 : 5;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        steel(a.x, a.z).boxAt(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t), 1.4, 0.07, 1.0);
      }
      strut(steel(a.x, a.z), a.x, a.y, a.z - 0.7, b.x, b.y, b.z - 0.7, 0.14);
      strut(steel(a.x, a.z), a.x, a.y, a.z + 0.7, b.x, b.y, b.z + 0.7, 0.14);
    }
  }
  // riser pipework: big vertical pipes with flange collars and a horizontal manifold with valve wheels
  for (let k = 0; k < 3; k++) {
    const lx = Lw / 2 - 9.5 + k * 3.3;
    const pipeBase = yw + 3;
    const p = F.point(lx, pipeBase, -1.35, new THREE.Vector3());
    rust(p.x, p.z).cylAt(p.x, p.y, p.z, 0.55, 0.55, 17, 10, 'none');
    for (let j = 0; j < 5; j++) steel(p.x, p.z).cylAt(p.x, p.y + 1 + j * 3.6, p.z, 0.78, 0.78, 0.35, 10, 'both');
  }
  {
    const p0 = F.point(Lw / 2 - 10.5, yw + 19, -1.35, new THREE.Vector3());
    const p1 = F.point(Lw / 2 - 2.5, yw + 19, -1.35, new THREE.Vector3());
    strut(rust(p0.x, p0.z), p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 1.0);
    const w = F.point(Lw / 2 - 6.5, yw + 20.1, -1.35, new THREE.Vector3());
    hazard(w.x, w.z).torus(xf(w.x, w.y, w.z, 1, 1, 1, 0, 0, 0), 0.7, 0.07, 12, 5);
  }
  // klaxon horn clusters on gallery posts and the plateau rim, aimed at the flume, plus warning light bars
  const bell = (x: number, z: number): GeoBuilder => ctx.kit.surface('yachtWhite', x, z);
  const horn = (p: THREE.Vector3, size: number): void => {
    const g = bell(p.x, p.z);
    steel(p.x, p.z).boxAt(p.x - 0.1, p.y, p.z, 0.9 * size, 0.7 * size, 0.7 * size);
    // flared bell horn: throat, flare and rolled lip along +x (toward the flume), dark inside
    const cone = (xo: number, r0: number, r1: number, h: number, caps: 'none' | 'top'): void => {
      g.cyl(xf(p.x + xo * size, p.y, p.z, 1, 1, 1, 0, 0, -Math.PI / 2), r0 * size, r1 * size, h * size, 8, caps);
    };
    cone(0.65, 0.16, 0.32, 0.9, 'none');
    cone(1.4, 0.32, 0.62, 0.6, 'none');
    cone(1.85, 0.62, 0.95, 0.3, 'none');
    carbon(p.x, p.z).cyl(xf(p.x + 1.9 * size, p.y, p.z, 1, 1, 1, 0, 0, -Math.PI / 2), 0.5 * size, 0.5 * size, 0.06, 8, 'both');
  };
  for (let k = 0; k < 3; k++) {
    const base = F.point(-Lw / 2 + 4 + k * 12.5, yc + 4.4, -2.2, new THREE.Vector3());
    const n = ctx.q.density >= 0.7 ? 4 : 2;
    for (let h = 0; h < n; h++) {
      const q = base.clone();
      q.z += (h - (n - 1) / 2) * 1.6;
      q.y += (h % 2) * 1.5;
      horn(q, 0.8 + 0.12 * (h % 2));
    }
    // mounting rack: two posts off the gallery, two crossbars, a lamp over the cluster
    const rack = steel(base.x, base.z);
    const half = n * 0.8;
    for (const dz of [-half, half]) rack.boxAt(base.x - 0.35, base.y - 1.2, base.z + dz, 0.22, 6.4, 0.22);
    for (const dy of [0, 1.5]) rack.boxAt(base.x - 0.35, base.y + dy, base.z, 0.2, 0.2, half * 2 + 0.4);
    hazard(base.x, base.z).boxAt(base.x - 0.35, base.y + 2.7, base.z, 0.35, 0.35, half * 2 + 0.4);
    emi(EMI.amber, base.x, base.z).boxAt(base.x - 0.15, base.y + 2.35, base.z, 0.25, 0.18, 0.9);
  }
  // warning light bars: blinking panels (their emissive material is swapped by the dynamic part below)
  for (let k = 0; k < 5; k++) {
    const lx = -Lw / 2 + 3 + k * (Lw - 6) / 4;
    const p = F.point(lx, 61, -0.9, new THREE.Vector3());
    sw.hooks.warnBars.push({ x: p.x, y: p.y, z: p.z, w: 0.7, h: 1.4, d: 5.2, yaw: 0 });
    steel(p.x, p.z).boxAt(p.x + 0.15, p.y, p.z, 0.5, 1.8, 5.8);
  }
  // flood lights on the cornice and registered pool lights
  for (let k = 0; k < 3; k++) {
    const p = F.point(-Lw / 2 + 5 + k * 12.5, 66.2, -2.0, new THREE.Vector3());
    emi(EMI.flood, p.x, p.z).boxAt(p.x + 0.4, p.y - 0.2, p.z, 0.6, 0.6, 3.4);
    steel(p.x, p.z).boxAt(p.x, p.y - 0.2, p.z, 0.4, 0.8, 3.8);
    if (k === 1) {
      // sector:lights: the cornice flood becomes a SpotLight aimed down at the middle of the flume (chute centre at prof.x)
      const lx = p.x + 5;
      const ly = p.y - 3;
      ctx.lights.add({
        x: lx, y: ly, z: p.z, color: '#fff2d0', intensity: 1800, distance: 80,
        spot: aimSpot(lx, ly, p.z, prof.x(1820), yw + 6, p.z, 0.5, 0.45), volumetric: 1,
      });
    }
  }

  // ---- 4. blanked-off pressure-pipe stub on the wall: barrel, flange collars, bolted blind flange with a bleed valve -----------------------
  {
    const lx = Lw / 2 - 5;
    const h = 8.9;
    const R = 2.5;
    const at = (out: number, dh = 0, dx = 0): THREE.Vector3 => F.point(lx + dx, h + dh, -out, new THREE.Vector3());
    // axis along local -z (into the flume) is world -x ... +x: the wall faces +x, so cylinders are rolled onto the x axis
    const drum = (g: GeoBuilder, out: number, r: number, len: number, seg: number, caps: 'both' | 'none'): void => {
      const c = at(out);
      g.cyl(xf(c.x, c.y, c.z, 1, 1, 1, 0, 0, Math.PI / 2), r, r, len, seg, caps);
    };
    const o = at(3);
    drum(rust(o.x, o.z), 2.6, R, 5.2, 18, 'none');
    for (const out of [0.35, 2.7, 4.9]) drum(steel(o.x, o.z), out, R + 0.28, 0.4, 18, 'both');
    drum(steel(o.x, o.z), 5.35, R + 0.45, 0.4, 18, 'both');
    drum(rust(o.x, o.z), 5.7, R - 0.7, 0.3, 14, 'both');
    const bolts = ctx.q.density >= 0.7 ? 14 : 8;
    for (let k = 0; k < bolts; k++) {
      const a = (k / bolts) * Math.PI * 2;
      const b = at(5.65, Math.sin(a) * (R + 0.1), Math.cos(a) * (R + 0.1));
      carbon(o.x, o.z).boxAt(b.x, b.y, b.z, 0.22, 0.26, 0.26);
    }
    const w = at(6.15);
    hazard(w.x, w.z).torus(xf(w.x, w.y, w.z, 1, 1, 1, 0, 0, Math.PI / 2), 0.85, 0.09, 12, 5);
    steel(w.x, w.z).boxAt(w.x, w.y, w.z, 0.12, 0.14, 1.7);
    steel(w.x, w.z).boxAt(w.x, w.y, w.z, 0.12, 1.7, 0.14);
    // blue isolation strip along the crown and two knee braces back into the lining
    const t = at(2.6, R + 0.04);
    emi(EMI.blue, t.x, t.z).boxAt(t.x, t.y, t.z, 4.2, 0.1, 0.22);
    for (const dx of [-1.6, 1.6]) {
      const a = at(0.1, -R - 2.2, dx);
      const b = at(3.8, -R + 0.25, dx);
      strut(steel(a.x, a.z), a.x, a.y, a.z, b.x, b.y, b.z, 0.34, 0.34);
    }
  }

  buildPipe(sw);
}

/** Riveted steel exterior of the penstock where it overhangs the flume (s 12..112). */
function buildPipe(sw: Sw): void {
  pipeSkin(sw, { s0: 12, s1: 112, step: 4, flangeEvery: 3, gaugeEvery: 6, underside: true, endFlange: 's0' });
  // ...and on down the flume until it runs into the gorge wall: the generic tunnel shell is inward facing only, so without
  // this skin the boats below looked straight through the near side of the pipe
  pipeSkin(sw, { s0: 112, s1: 376, step: 8, flangeEvery: 3, gaugeEvery: 0, underside: true, endFlange: 'none' });
  buildPipeBrackets(sw, 118, 340, 24);
  // the open ledge stretch in front of the gate (s 0..12): underside plate and edge kerbs so the shelf reads as a solid balcony
  const { ctx } = sw;
  const dark = (x: number, z: number): GeoBuilder => ctx.kit.surface('darkConcrete', x, z);
  const f0 = ctx.frame(1, 0, 0, 0);
  const f1 = ctx.frame(1, 12, 0, 0);
  const hw = 14.8;
  loft(dark(f0.x, f0.z), 2, 2, (i, j, o) => {
    const f = i === 0 ? f0 : f1;
    o[0] = f.x + f.rx * (j === 0 ? -hw : hw); o[1] = f.y - 3.4; o[2] = f.z + f.rz * (j === 0 ? -hw : hw);
  }, {});
  for (const sgn of [-1, 1]) {
    const x = f0.x + f0.rx * sgn * (hw + 0.2);
    ctx.kit.surface('concrete', f0.x, f0.z).boxAt(x, f0.y + 0.5, (f0.z + f1.z) / 2, 0.9, 1.4, f1.z - f0.z + 0.4);
    ctx.kit.surface('hazard', f0.x, f0.z, false).boxAt(x - sgn * 0.0, f0.y + 1.25, (f0.z + f1.z) / 2, 0.95, 0.12, f1.z - f0.z + 0.45);
    // side girder closing the slot between the kerb and the underside plate (one looked in at a black void there)
    const zm = (f0.z + f1.z) / 2;
    const len = f1.z - f0.z + 0.4;
    ctx.kit.surface('concrete', f0.x, f0.z).boxAt(x, f0.y - 1.8, zm, 0.5, 3.2, len);
    const out = x + Math.sign(x - f0.x) * 0.28;
    ctx.kit.surface('rustSteel', f0.x, f0.z).boxAt(out, f0.y - 3.2, zm, 0.14, 0.4, len);
    if (ctx.q.density < 0.45) continue; // low keeps the closing plate and its flange only
    for (let k = 0; k <= 4; k++) ctx.kit.surface('rustSteel', f0.x, f0.z).boxAt(out, f0.y - 1.7, f0.z + (k / 4) * (f1.z - f0.z), 0.12, 3.0, 0.34);
    for (const t of [0.375, 0.875]) ctx.kit.emissive(EMI.amber[0], EMI.amber[1], f0.x, f0.z).boxAt(out, f0.y - 1.1, f0.z + t * (f1.z - f0.z), 0.1, 0.26, 1.1);
  }
}

/** Cantilever brackets carrying the overhanging penstock off the west chute wall, high above the flume. */
function buildPipeBrackets(sw: Sw, s0: number, s1: number, pitch: number): void {
  const { ctx, prof } = sw;
  const f = ctx.frame(1, s0, 0, 0);
  for (let s = s0; s <= s1; s += pitch) {
    ctx.frame(1, s, 0, 0, f);
    const mainS = prof.sOfZ(f.z);
    const water = prof.water(mainS);
    const wallX = prof.x(mainS) - (prof.hw(mainS) + 0.5);
    const y = f.y - 4.25;
    if (y - water < 9.5 || f.x <= wallX) continue;
    const steel = ctx.kit.surface('rustSteel', wallX, f.z);
    // beam from the lining out under the pipe's axis, a knee brace back down to the wall, a bearing plate and a lamp
    strut(steel, wallX, y, f.z, f.x + 2, y, f.z, 0.7, 0.9);
    const kneeX = wallX + Math.min(6.5, f.x - wallX);
    strut(steel, wallX, y - 3.2, f.z, kneeX, y - 0.2, f.z, 0.42, 0.42);
    ctx.kit.surface('concrete', wallX, f.z).boxAt(wallX + 0.1, y - 1.6, f.z, 0.5, 5, 2.2);
    ctx.kit.emissive(EMI.flood[0], EMI.flood[1], wallX, f.z).boxAt(wallX + 0.45, y - 4.1, f.z, 0.18, 0.3, 1.2);
  }
}
