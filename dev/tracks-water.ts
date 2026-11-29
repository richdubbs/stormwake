/**
 * STAND-IN water for the tracks harness (the real surface is the water package's). One merged ribbon mesh
 * along every spline branch (vertex-coloured teal -> deep, white where `slope` is high) 0.05 m BELOW the
 * true surface, plus a huge flat sea plane at the lowest elevation to hide the void. Slightly translucent
 * with depthWrite on so seabed / submerged ruins read and scenery bugs are not hidden.
 */
import * as THREE from 'three/webgpu';
import { positionLocal, sin, uniform, vec3 } from 'three/tsl';
import type { PlayableTrackId, WaterOptics } from '../src/core/types';
import type { TrackSpline } from '../src/tracks/TrackSpline';

const EDGE = 6; // metres of surface beyond the channel half width
const SURFACE_DROP = 0.05; // stay under the real surface

export interface WaterRig {
  readonly group: THREE.Group;
  readonly seaY: number;
  readonly minY: number;
  setTime(t: number): void;
  setBob(on: boolean): void;
  dispose(): void;
}

export interface WaterOpts {
  spline: TrackSpline;
  optics: WaterOptics;
  id: PlayableTrackId;
  alpha: number;
  ribbon: boolean;
  /** 'auto' | 'off' | numeric string (world y of the sea plane). */
  sea: string;
}

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function createStandInWater(o: WaterOpts): WaterRig {
  const { spline, optics } = o;
  const shallow = new THREE.Color(optics.shallowColor);
  const deep = new THREE.Color(optics.deepColor);
  const foam = new THREE.Color(optics.foamColor);
  const base = new THREE.Color();
  const col = new THREE.Color();

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let minY = Infinity;
  let vertBase = 0;

  for (let b = 0; b < spline.branchCount; b++) {
    const nodes = spline.samples(b);
    const closed = spline.branchInfo(b).closed;
    const rows = nodes.length + (closed ? 1 : 0);
    const cols = 7;
    for (let i = 0; i < rows; i++) {
      const n = nodes[i % nodes.length]!;
      const w = n.w;
      const us = [-(w + EDGE), -w, -w * 0.5, 0, w * 0.5, w, w + EDGE];
      // deeper water (seabed far below) tints toward deepColor; chutes (slope) go white.
      const dT = smooth(0.8, 16, n.depth) * 0.6;
      base.copy(shallow).lerp(deep, dT);
      const foamT = smooth(0.18, 0.7, n.slope);
      for (let j = 0; j < cols; j++) {
        const u = us[j]!;
        const uc = Math.max(-w, Math.min(w, u));
        const y = n.y + uc * n.bankTan - SURFACE_DROP;
        positions.push(n.x + n.rx * u, y, n.z + n.rz * u);
        // whiter toward the channel edges where a shoreline would break
        const edge = smooth(w * 0.85, w + EDGE, Math.abs(u)) * 0.22;
        col.copy(base).lerp(foam, Math.min(1, foamT * 0.9 + edge));
        colors.push(col.r, col.g, col.b);
        if (y < minY) minY = y;
      }
    }
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = vertBase + i * cols + j;
        const bb = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, bb, c, bb, d, c); // winding: up-facing
      }
    }
    vertBase += rows * cols;
  }

  const group = new THREE.Group();
  group.name = 'harness-water';
  const disposables: { dispose(): void }[] = [];

  const uTime = uniform(0);
  const uAmp = uniform(0.035);

  if (o.ribbon) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const mat = new THREE.MeshStandardNodeMaterial({
      vertexColors: true, roughness: 0.16, metalness: 0, transparent: o.alpha < 0.999, opacity: o.alpha,
      depthWrite: true, // FrontSide only: DoubleSide + transparent would cost two draw calls
    });
    // Two lazy sine ripples (world-space, time from the harness so frozen frames stay deterministic).
    const wp = positionLocal;
    const ripple = sin(wp.x.mul(0.31).add(uTime.mul(1.3))).mul(sin(wp.z.mul(0.27).sub(uTime.mul(1.1)))).mul(uAmp);
    mat.positionNode = wp.add(vec3(0, ripple, 0));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'harness-water-ribbon';
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(geo, mat);
  }

  // Sea plane: Solaris is turquoise at ~y 0; Ironvale a dark slab at the lowest elevation.
  let seaY = Math.min(minY, 0) - 0.15;
  if (o.sea === 'off') seaY = NaN;
  else if (o.sea !== 'auto' && Number.isFinite(Number(o.sea))) seaY = Number(o.sea);
  if (Number.isFinite(seaY)) {
    const seaCol = o.id === 'solaris'
      ? new THREE.Color(optics.shallowColor).lerp(new THREE.Color(optics.deepColor), 0.35)
      : new THREE.Color(optics.deepColor).lerp(new THREE.Color(optics.shallowColor), 0.22);
    const geo = new THREE.PlaneGeometry(60000, 60000);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardNodeMaterial({ color: seaCol, roughness: 0.3, metalness: 0 });
    const sea = new THREE.Mesh(geo, mat);
    sea.name = 'harness-sea';
    sea.position.y = seaY;
    sea.frustumCulled = false;
    group.add(sea);
    disposables.push(geo, mat);
  }

  return {
    group,
    seaY: Number.isFinite(seaY) ? seaY : NaN,
    minY: Number.isFinite(minY) ? minY : 0,
    setTime(t: number): void { uTime.value = t; },
    setBob(on: boolean): void { uAmp.value = on ? 0.035 : 0; },
    dispose(): void {
      for (const d of disposables) d.dispose();
      group.clear();
    },
  };
}
