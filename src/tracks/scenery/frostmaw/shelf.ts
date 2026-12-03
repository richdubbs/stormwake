/**
 * The calving shelf's body: one continuous buttress of serac hanging from the glacier's face, already cut along the lines it will
 * break on into a few great ragged slabs. Standing, the slabs fit into one mass: columns and deep crevices, broken ledges, a
 * ragged undercut foot and a crown of pinnacles, parted only by the thin torn lines between them. Falling, each slab turns about
 * its own middle and shows the blue of its broken sides.
 *
 * Everything is laid out in the shelf's frame: x along the face, y up from the shelf's anchor, z out toward the water. The face is
 * laid on the glacier's own wall (`wall(x, y)`: how far out that stands), swelling out of it and dying back into it all round, so
 * that standing it is part of the cliff and nothing floats before it.
 */
import * as THREE from 'three/webgpu';
import { fbm3 } from '../kit/noise';

export const SHELF = { length: 90, height: 36, depth: 24, over: 50, face: 14 } as const;

const L = SHELF.length;
const H = SHELF.height;

const unit = (v: number): number => Math.max(0, Math.min(1, v));
const soft = (v: number): number => { const t = unit(v); return t * t * (3 - 2 * t); };

/** The height at which the fracture crosses the face at `x`: the line the tell lights, and the one the shelf breaks along. */
export const fracture = (x: number): number => H * 0.47 + (x / L) * 11 + Math.sin(x * 0.19) * 2.4 + Math.sin(x * 0.67 + 1.3) * 1.1;

export interface ShelfForm {
  foot(x: number): number;
  head(x: number): number;
  /** Where the face stands at (x, y), as z in the shelf's frame. */
  depth(x: number, y: number): number;
  /** The glacier's wall behind it. */
  wall(x: number, y: number): number;
  /** The breaks across the length (the first and last are its ends): the `x` of each at height `y`. */
  readonly cuts: ReadonlyArray<(y: number) => number>;
  /** The second break along the shelf, over the fracture: unlit, and closed until it falls. */
  upper(x: number): number;
}

export function shelfForm(rnd: () => number, wall: (x: number, y: number) => number): ShelfForm {
  const salt = rnd() * 50;
  const mid = (x: number): number => Math.max(0, 1 - Math.abs(x / (L / 2)));
  // (hanging columns of very different lengths below, pinnacles of different heights above: no round outline)
  const foot = (x: number): number => -12 + 52 * (fbm3(x * 0.17 + salt, 3.1, 7.7, 2) - 0.56) - 9 * mid(x);
  const head = (x: number): number =>
    H * (0.82 + 0.3 * fbm3(x * 0.075 + salt, 11, 2, 3)) + 7 * mid(x) + 46 * Math.max(0, fbm3(x * 0.2, salt, 9, 2) - 0.52);
  // crevices running down the face, of very different widths and depths, none of them plumb
  const grooves: Array<{ x: number; w: number; d: number; lean: number }> = [];
  for (let x = -L / 2 + 3 + rnd() * 4; x < L / 2 - 3; x += 4 + rnd() * 7) {
    grooves.push({ x, w: 1.3 + rnd() * 2.4, d: 2.4 + rnd() * 5, lean: (rnd() - 0.5) * 0.2 });
  }
  const depth = (x: number, y: number): number => {
    const lo = foot(x);
    const t = unit((y - lo) / Math.max(1, head(x) - lo));
    // the face hangs: further out the higher it goes
    let out = 5.5 + 6.5 * Math.pow(t, 1.25);
    for (const g of grooves) {
      const off = Math.abs(x - g.x - g.lean * (y - H / 2) - 1.6 * Math.sin(y * 0.21 + g.x));
      if (off < g.w) out -= g.d * Math.pow(1 - off / g.w, 1.3);
    }
    out += (fbm3(x * 0.2 + salt, y * 0.028, 1.7, 3) - 0.5) * 9;
    out += (fbm3(x * 0.5, y * 0.24, salt, 2) - 0.5) * 2.2;
    // it grows out of the cliff from below, from either end and under its crown: its rim lies sunk in the wall
    const grown = soft((L / 2 - Math.abs(x)) / 16) * soft((t + 0.03) / 0.24) * soft((1.03 - t) / 0.24);
    return wall(x, y) - 1.6 + (Math.max(0.5, out) + 1.6) * grown;
  };
  // (many breaks: it must come apart into masses a few boats wide, never into a handful of walls)
  const cuts = [-L / 2, -35.5, -27, -18.5, -11, -2.5, 6.5, 14.5, 23.5, 33, L / 2].map((at, k, all) => {
    if (k === 0 || k === all.length - 1) return (): number => at;
    const x = at + (rnd() - 0.5) * 2.4;
    const lean = (rnd() - 0.5) * 0.14;
    return (y: number): number => x + lean * (y - H / 2) + 4.5 * (fbm3(k * 3.7 + salt, y * 0.13, 0.5, 2) - 0.5);
  });
  const upper = (x: number): number => {
    const lo = fracture(x);
    return lo + Math.max(3, head(x) - lo) * (0.46 + 0.34 * (fbm3(x * 0.11 + salt, 4.4, 8.8, 2) - 0.5));
  };
  return { foot, head, depth, wall, cuts, upper };
}

export interface Slab {
  /** Its vertices in the body's geometry. */
  first: number;
  count: number;
  /** Its middle, about which it turns. */
  cx: number; cy: number; cz: number;
  /** When it lets go (share of the fall), how it drifts (m over the fall) and how it turns (rad). */
  delay: number; vx: number; vy: number; vz: number; rx: number; rz: number;
}

export interface ShelfBody { geo: THREE.BufferGeometry; slabs: Slab[]; pose(apart: number, after: number): void }

const DEEP = new THREE.Color('#13507f');
const MID = new THREE.Color('#2c77a9');
const PALE = new THREE.Color('#93c8e2');
const WHITE = new THREE.Color('#c3d8ec');
type V = [number, number, number];

/** The slabs of the shelf as one geometry (attributes position, color, aSnow and aRest, the standing position for textures). */
export function shelfBody(form: ShelfForm, rnd: () => number, cell: number): ShelfBody {
  const pos: number[] = [];
  const col: number[] = [];
  const snow: number[] = [];
  const slabs: Slab[] = [];
  const c = new THREE.Color();
  const e1 = new THREE.Vector3(); const e2 = new THREE.Vector3();
  const columns = form.cuts.length - 1;
  for (let k = 0; k < columns; k++) {
    for (let band = 0; band < 3; band++) {
      const left = form.cuts[k]!; const right = form.cuts[k + 1]!;
      // the foot to the fracture (the one line that stands open and lit), the fracture to the upper break, and the crown
      const lo = (x: number): number => (band === 0 ? form.foot(x) : band === 1 ? fracture(x) + 0.16 : form.upper(x));
      const hi = (x: number): number => (band === 0 ? fracture(x) - 0.16 : band === 1 ? form.upper(x) : form.head(x));
      const mx = (left(H / 2) + right(H / 2)) / 2;
      const tall = Math.max(3, hi(mx) - lo(mx));
      const wide = right(H / 2) - left(H / 2);
      const nu = Math.max(3, Math.round(wide / cell));
      const nv = Math.max(2, Math.round(tall / cell));
      const grid: V[][] = [];
      for (let j = 0; j <= nv; j++) {
        const row: V[] = [];
        for (let i = 0; i <= nu; i++) {
          const u = i / nu; const v = j / nv;
          let x = left(H / 2) + wide * u;
          let y = lo(x) + (hi(x) - lo(x)) * v;
          for (let n = 0; n < 2; n++) {
            x = left(y) + (right(y) - left(y)) * u;
            y = lo(x) + (hi(x) - lo(x)) * v;
          }
          // the edges stay on the breaks, so the slabs fit; inside, no two facets are alike
          const inner = i > 0 && i < nu && j > 0 && j < nv;
          if (inner) { x += (rnd() - 0.5) * (wide / nu) * 0.7; y += (rnd() - 0.5) * (tall / nv) * 0.6; }
          const z = form.depth(x, y);
          row.push([x, y, z + (inner ? (rnd() - 0.5) * Math.min(1.5, Math.max(0, z - form.wall(x, y))) : 0)]);
        }
        grid.push(row);
      }
      const first = pos.length / 3;
      const tri = (a: V, b: V, d: V, broken: boolean): void => {
        e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        e2.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
        e1.cross(e2).normalize();
        // snow lies thicker the flatter a facet lies: never one hard white triangle among blue ones
        const white = soft((e1.y - (broken ? 0.42 : 0.52)) / 0.38) * 0.9;
        const shade = rnd() * 0.1 - 0.05;
        for (const p of [a, b, d]) {
          pos.push(...p);
          const t = unit((p[1] - form.foot(p[0])) / Math.max(1, form.head(p[0]) - form.foot(p[0])));
          // dark in the crevices and toward the foot, pale on what stands out; a broken side shows blue ice in bands, with
          // the white of old snow layers through it
          const streak = (fbm3(p[0] * 0.34, p[1] * 0.022, 6.2, 2) - 0.5) * 1.5;
          const layer = fbm3(p[0] * 0.07, p[1] * 0.42 + p[2] * 0.11, 2.9, 2);
          const tone = broken ? unit(0.16 + (layer - 0.38) * 2.1 + shade)
            : unit(0.55 * unit((p[2] - form.wall(p[0], p[1]) - 2) / 10) + 0.22 * t + 0.12 + streak + shade);
          if (tone < 0.5) c.copy(DEEP).lerp(MID, tone * 2); else c.copy(MID).lerp(PALE, tone * 2 - 1);
          if (e1.y < -0.4) c.multiplyScalar(0.82);
          c.lerp(WHITE, Math.max(white, broken ? soft((layer - 0.6) / 0.12) * 0.55 : 0));
          col.push(c.r, c.g, c.b);
          snow.push(white);
        }
      };
      // the sheet over a grid, its quads cut either way by turns of chance
      const sheet = (g: V[][], broken: boolean, back: boolean): void => {
        for (let j = 0; j < nv; j++) {
          for (let i = 0; i < nu; i++) {
            const a = g[j]![i]!; const b = g[j]![i + 1]!; const d = g[j + 1]![i + 1]!; const f = g[j + 1]![i]!;
            const cut: Array<[V, V, V]> = rnd() < 0.5 ? [[a, b, d], [a, d, f]] : [[a, b, f], [b, d, f]];
            for (const [p, q, r] of cut) { if (back) tri(p, r, q, broken); else tri(p, q, r, broken); }
          }
        }
      };
      sheet(grid, false, false);
      const cx = (left(H / 2) + right(H / 2)) / 2;
      const cy = (lo(cx) + hi(cx)) / 2;
      const sunk = 2.2 + rnd() * 2;
      // the torn back, as broken as the face: point for point behind it, heaped and hollowed (a single apex behind a slab
      // showed it falling as a smooth glass pyramid)
      const rear: V[][] = grid.map((row, j) => row.map((p, i): V => {
        const rim = i === 0 || j === 0 || i === nu || j === nv;
        const heap = rim ? 0 : (rnd() - 0.5) * 3.4 + 1.2 * Math.sin(i * 1.9 + k) * Math.sin(j * 2.3 + band);
        return [p[0] + (cx - p[0]) * 0.07, p[1] + (cy - p[1]) * 0.05, form.wall(p[0], p[1]) - sunk - heap];
      }));
      sheet(rear, true, true);
      // the broken sides between them, in two courses with a ragged ridge round the middle
      const loop = (g: V[][]): V[] => [
        ...g[0]!.slice(0, nu),
        ...Array.from({ length: nv }, (_, j) => g[j]![nu]!),
        ...g[nv]!.slice(1).reverse(),
        ...Array.from({ length: nv }, (_, j) => g[nv - j]![0]!),
      ];
      const rim = loop(grid);
      const back = loop(rear);
      const waist = rim.map((p, n): V => {
        const q = back[n]!; const t = 0.35 + rnd() * 0.3;
        const out = (rnd() - 0.62) * 1.5;
        const dx = p[0] - cx; const dy = p[1] - cy; const l = Math.hypot(dx, dy) || 1;
        return [p[0] + (q[0] - p[0]) * t + (dx / l) * out, p[1] + (q[1] - p[1]) * t + (dy / l) * out, p[2] + (q[2] - p[2]) * t];
      });
      for (let n = 0; n < rim.length; n++) {
        const m = (n + 1) % rim.length;
        tri(rim[n]!, waist[n]!, waist[m]!, true);
        tri(rim[n]!, waist[m]!, rim[m]!, true);
        tri(waist[n]!, back[n]!, back[m]!, true);
        tri(waist[n]!, back[m]!, waist[m]!, true);
      }
      slabs.push({
        first, count: pos.length / 3 - first, cx, cy, cz: form.wall(cx, cy) + 3,
        delay: band * 0.05 + rnd() * 0.2,
        vx: (cx / L) * 14 + (rnd() - 0.5) * 9, vy: -rnd() * 9 - (2 - band) * 2, vz: 1 + band * 1.6 + rnd() * 6,
        rx: 0.25 + band * 0.22 + rnd() * 0.85, rz: (rnd() - 0.5) * 1.3 + (cx / L) * 0.5,
      });
    }
  }
  const rest = Float32Array.from(pos);
  const geo = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(Float32Array.from(pos), 3);
  position.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', position);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aSnow', new THREE.Float32BufferAttribute(snow, 1));
  // (the textures are laid by where the ice stood, so they ride with each slab as it turns; scaled to the serac's grain)
  geo.setAttribute('aRest', new THREE.BufferAttribute(rest.map((v) => v / 9), 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
  const restNormal = Float32Array.from(normal.array);
  const turn = new THREE.Matrix4(); const euler = new THREE.Euler(); const v = new THREE.Vector3();
  const pose = (apart: number, after: number): void => {
    for (const s of slabs) {
      const k = unit((apart - s.delay) / (1 - s.delay));
      const go = k * k + after * 0.6;
      turn.makeRotationFromEuler(euler.set(s.rx * go, 0, s.rz * go, 'XYZ'));
      // into the water it goes on breaking: each mass shrinks away inside the burst, so none is left standing in the lane
      const size = 1 - soft(after * 1.25) * 0.78;
      for (let i = s.first; i < s.first + s.count; i++) {
        v.set(rest[i * 3]! - s.cx, rest[i * 3 + 1]! - s.cy, rest[i * 3 + 2]! - s.cz).multiplyScalar(size).applyMatrix4(turn);
        position.setXYZ(i, v.x + s.cx + s.vx * go, v.y + s.cy + s.vy * go, v.z + s.cz + s.vz * go);
        v.set(restNormal[i * 3]!, restNormal[i * 3 + 1]!, restNormal[i * 3 + 2]!).applyMatrix4(turn);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  };
  return { geo, slabs, pose };
}

export interface Splinter { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; delay: number; spin: number }

/** The small ice that bursts out of the breaks as the shelf comes apart: where each splinter lies hidden and how it flies. */
export function splinters(form: ShelfForm, rnd: () => number, count: number): Splinter[] {
  return Array.from({ length: count }, () => {
    let x = (rnd() - 0.5) * (L - 10);
    let y = fracture(x) + (rnd() - 0.5) * 4;
    if (rnd() < 0.45) {
      y = 2 + rnd() * (H - 4);
      x = form.cuts[1 + Math.floor(rnd() * (form.cuts.length - 2))]!(y);
    }
    const size = 0.8 + rnd() * rnd() * 3.4;
    return {
      x, y, z: form.wall(x, y) - size, size,
      vx: (rnd() - 0.5) * 15 + x * 0.09, vy: rnd() * 9 - 9, vz: 4 + rnd() * 15, delay: rnd() * 0.34, spin: (rnd() - 0.5) * 9,
    };
  });
}
