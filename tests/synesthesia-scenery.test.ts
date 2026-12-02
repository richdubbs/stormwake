/**
 * Synesthesia Rapids scenery: the clearance rule (nothing in a channel below 24 m over local water, layout items
 * excepted), the vortex tube, the twisting rails, the monoliths, the no-strobe rule, the draw / triangle budget
 * and that every custom TSL material builds to WGSL and GLSL. Headless: it cannot see anything on screen.
 *
 * The rebuilt course (docs/tracks/synesthesia-ride-design.md) changes three things here. The clearance rule also runs
 * over every interior of the nine hidden routes (a ceiling is 24 m or more over its water: AC-20), and the lap passes
 * over itself in two places only 21 and 23 m apart, so another channel's own thin deck is not clutter in the one
 * beneath it. Nothing is pinned to where the old course stood: anchors are read from the layout.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import type { WorldState } from '../src/core/contracts';
import {
  GLOW_PEAK, MANDALA_SPOKE_HZ, SYN, SYN_PATTERNS, glowIntensity, luminanceOf, paletteCpu, synShared,
} from '../src/tracks/scenery/synesthesia/synKit';
import { MANDALA_HOOP_M } from '../src/tracks/scenery/synesthesia/ego';
import { hexToLinear } from '../src/core/flashSafety';
import {
  PATTERN_MAX_CONTRAST, PATTERN_MAX_HZ, PATTERN_SMALL_AREA, PATTERN_TRAVEL_MPS, patternHz, patternIsSafe,
  registeredPatterns, rotationIsSafe,
} from '../src/core/flashSafety';
import { WALL_MAX_HZ, WALL_TILE_M } from '../src/tracks/scenery/synesthesia/canyon';
import { TUBE_PAINT } from '../src/tracks/scenery/synesthesia/vortex';
import { DREAM_HZ, dreamAdvance } from '../src/rendering/trip/courseDmt';
import { EDGE_RIM, POOL_ROW_M } from '../src/water/TripWaterStyle';
import { createTrackSample, type QualityPreset, type TrackLayout } from '../src/core/types';
import {
  SYNESTHESIA_MANDALA_MAX_SPOKE_HZ, SYNESTHESIA_MANDALAS, SYNESTHESIA_OMIT_RANGES, SYNESTHESIA_PORTALS,
  SYNESTHESIA_TUBE, createSynesthesiaLayout,
} from '../src/tracks/layouts/synesthesia';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { TRACK_BY_ID } from '../src/tracks/trackCatalog';
import { buildNeonGameplayVisuals } from '../src/tracks/scenery/dynamic/neon';
import { chaseCamera, countView, summarize } from '../src/tracks/scenery/runtime/budget';
import { applyBudgetPass } from '../src/tracks/scenery/runtime/BudgetPass';
import { createBuildContext, installBudgetPartition } from '../src/tracks/scenery/runtime/context';
import { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { synesthesiaModules, synesthesiaTerrainStyle } from '../src/tracks/scenery/synesthesia';
import {
  MONOLITH_ATTACK_REDUCE_S, MONOLITH_COUNT, MONOLITH_MIN_H, MONOLITH_RANGE_H, planMonoliths, slewLevels,
} from '../src/tracks/scenery/synesthesia/monoliths';
import { isOmittedRow } from '../src/tracks/scenery/synesthesia/terrainStyle';
import { PUMP_MAX_M, speakerPump } from '../src/tracks/scenery/synesthesia/dropSet';
import { RAIL_MIN_RADIUS, planRail } from '../src/tracks/scenery/synesthesia/skyRibbon';
import {
  jellyGeometry, planJellies, planWhales, whaleExtent, whaleGeometry, whalePose,
} from '../src/tracks/scenery/synesthesia/whales';
import { CARD_H, CARD_W } from '../src/ui/art/trackCardKit';
import { SYN_CARD_HUES, SYN_CARD_SPIN, SYN_CARD_SPOKES, synesthesiaScene } from '../src/ui/art/trackCardSynesthesia';

const T = 240_000;
const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);
const QUALITIES: QualityPreset[] = ['ultra', 'high', 'medium', 'low'];

/** Until trackCatalog has the entry, the budget config borrows Ironvale's (it only reads the fog distance). */
function runtimeLayout(): TrackLayout {
  return (TRACK_BY_ID as Record<string, unknown>).synesthesia ? layout : { ...layout, id: 'ironvale' };
}

function assemble(quality: QualityPreset): TrackRuntime {
  const parts = createBuildContext({
    layout: runtimeLayout(), spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus(),
  });
  buildChannelTerrain(parts.ctx, synesthesiaTerrainStyle);
  buildNeonGameplayVisuals(parts.ctx);
  for (const build of synesthesiaModules) build(parts.ctx);
  installBudgetPartition(parts);
  parts.kit.flush(parts.root);
  const visibility = applyBudgetPass(parts);
  return new TrackRuntime(
    runtimeLayout(), spline, parts.root, parts.kit, parts.fx, parts.lights, parts.dynamics, parts.mist,
    parts.waterfalls, parts.terrain.ground, visibility, parts.leftovers,
  );
}

/** Only this package's modules, flushed without the budget partition. */
function sceneryOnly(quality: QualityPreset) {
  const parts = createBuildContext({
    layout: runtimeLayout(), spline, materials: createFlatMaterialLibrary(), quality, bus: new EventBus(),
  });
  for (const build of synesthesiaModules) build(parts.ctx);
  parts.kit.flush(parts.root);
  return parts;
}

// ───────────────────────────── an independent clearance check ─────────────────────────────

interface Cut {
  x: number; z: number; tx: number; tz: number; ty: number; rx: number; rz: number; y: number; hw: number; bank: number;
  branch: number; s: number; closed: boolean; length: number;
}

/**
 * How far under, and above, another channel's water surface a point may lie and still be that channel's own deck: a
 * slab hung under the upper channel at the two places where the lap crosses itself (a thin-deck skirt, design change 13),
 * 2 m wider than the water on each side and 0.6 m proud of it for a rim. The two gaps are 21.1 and 22.6 m, so the deck
 * is what lets the lower channel keep its 24 m rule without a ceiling that the upper channel could not stand on.
 */
const DECK_UNDER_M = 5;
const DECK_PROUD_M = 0.6;
const DECK_EDGE_M = 2;
/**
 * How far along a channel (m) a point may lie from one of its 2 m cross-sections and still count as that channel's deck. The
 * cross-sections fan out on the outside of a bend (R80 corkscrew, R230 nave: more than 2.1 m apart there), so the window
 * that finds the water itself (1.05) would leave points of a slab that stands exactly where it should unrecognised.
 */
const DECK_ALONG_M = 2.2;

class Channels {
  private readonly cells = new Map<string, Cut[]>();
  constructor() {
    const s = createTrackSample();
    for (let b = 0; b < spline.branchCount; b++) {
      const length = spline.length(b);
      for (let d = 0; d <= length; d += 2) {
        spline.sampleAt(b, d, 0, s);
        const h = Math.hypot(s.tx, s.tz) || 1;
        const cut: Cut = {
          x: s.cx, z: s.cz, tx: s.tx / h, tz: s.tz / h, ty: s.ty / h, rx: s.rx, rz: s.rz, y: s.cy, hw: s.halfWidth,
          bank: s.bankTan, branch: b, s: d, closed: spline.branchInfo(b).closed, length,
        };
        const reach = s.halfWidth + 2;
        for (let ix = Math.floor((cut.x - reach) / 32); ix <= Math.floor((cut.x + reach) / 32); ix++) {
          for (let iz = Math.floor((cut.z - reach) / 32); iz <= Math.floor((cut.z + reach) / 32); iz++) {
            const key = `${ix},${iz}`;
            const list = this.cells.get(key);
            if (list) list.push(cut);
            else this.cells.set(key, [cut]);
          }
        }
      }
    }
  }

  /** How far (x, y, z) is inside a clear volume, in metres above the water there; null when it is not. */
  intrusion(x: number, y: number, z: number): number | null {
    const list = this.cells.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`);
    if (!list) return null;
    for (const c of list) {
      const dx = x - c.x;
      const dz = z - c.z;
      const along = dx * c.tx + dz * c.tz;
      if (Math.abs(along) > 1.05) continue;
      const u = dx * c.rx + dz * c.rz;
      if (Math.abs(u) > c.hw - 0.1) continue;
      const above = y - (c.y + u * c.bank + along * c.ty);
      if (above > 0.1 && above < 23.8 && !this.isOtherDeck(x, y, z, c, list)) return above;
    }
    return null;
  }

  /** Two cuts belong to different channels: another branch, or a stretch of the same one 160 m or more away along it. */
  private static apart(a: Cut, b: Cut): boolean {
    if (a.branch !== b.branch) return true;
    const d = Math.abs(a.s - b.s);
    return Math.min(d, a.closed ? a.length - d : Infinity) >= 160;
  }

  /** (x, y, z) lies on the deck, rim or underside of the water of a different channel that covers this place. */
  private isOtherDeck(x: number, y: number, z: number, c: Cut, list: readonly Cut[]): boolean {
    for (const o of list) {
      if (o === c || !Channels.apart(c, o)) continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const along = dx * o.tx + dz * o.tz;
      if (Math.abs(along) > DECK_ALONG_M) continue;
      const u = dx * o.rx + dz * o.rz;
      if (Math.abs(u) > o.hw + DECK_EDGE_M) continue;
      const above = y - (o.y + u * o.bank + along * o.ty);
      if (above >= -DECK_UNDER_M && above <= DECK_PROUD_M) return true;
    }
    return false;
  }

  /** The water height of every different channel that covers (x, z) in plan, lowest first. */
  waters(x: number, z: number): number[] {
    const list = this.cells.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`) ?? [];
    const seen: Cut[] = [];
    const heights: number[] = [];
    for (const c of list) {
      const dx = x - c.x;
      const dz = z - c.z;
      const along = dx * c.tx + dz * c.tz;
      const u = dx * c.rx + dz * c.rz;
      if (Math.abs(along) > 1.05 || Math.abs(u) > c.hw - 0.1) continue;
      if (seen.some((o) => !Channels.apart(o, c) && Math.abs(o.y - c.y) < 8)) continue;
      seen.push(c);
      heights.push(c.y + u * c.bank + along * c.ty);
    }
    return heights.sort((a, b) => a - b);
  }
}

/** Mirror portals are layout items: their frames may be driven through. */
function inPortal(x: number, y: number, z: number): boolean {
  const s = createTrackSample();
  const p = new THREE.Vector3();
  for (const portal of SYNESTHESIA_PORTALS) {
    spline.positionAt(portal.branch, portal.s, portal.u, portal.h, p);
    spline.sampleAt(portal.branch, portal.s, 0, s);
    const along = (x - p.x) * s.tx + (z - p.z) * s.tz;
    if (Math.abs(along) < 3.5 && Math.hypot(x - p.x, y - p.y, z - p.z) < portal.radius + 3) return true;
  }
  return false;
}

/** Vertices plus a lattice over large triangles, so a big face cannot cut a channel between its corners. */
function forSurfacePoints(geometry: THREE.BufferGeometry, visit: (x: number, y: number, z: number, vertex: number) => void): void {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : pos.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    const longest = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    const n = Math.min(24, Math.max(1, Math.ceil(longest / 2.5)));
    for (let p = 0; p <= n; p++) {
      for (let q = 0; q <= n - p; q++) {
        const u = p / n, v = q / n, w = 1 - u - v;
        visit(a.x * w + b.x * u + c.x * v, a.y * w + b.y * u + c.y * v, a.z * w + b.z * u + c.z * v, ia);
      }
    }
  }
}

const channels = new Channels();

describe('clearance', () => {
  it('the checker itself catches something planted in a channel', () => {
    const s = createTrackSample();
    let alone = 0;
    for (let d = 300; d < spline.mainLength - 300; d += 97) {
      spline.sampleAt(0, d, 3, s);
      const x = s.cx + s.rx * 3;
      const z = s.cz + s.rz * 3;
      if (channels.waters(x, z).length !== 1) continue; // a place where only one channel stands
      expect(channels.intrusion(x, s.y + 5, z), `s ${d}`).toBeCloseTo(5, 1);
      expect(channels.intrusion(x, s.y + 30, z), `s ${d}`).toBeNull();
      alone++;
    }
    expect(alone, 'isolated places checked').toBeGreaterThanOrEqual(10);
  });

  it('excuses the thin deck of the channel above, 5 m deep, and nothing else of it', () => {
    // Wherever two channels of the lap cover one spot 18-30 m apart (the corkscrew over the half-pipe, the bell tower
    // over its own entry), the lower one's volume ends under the upper one's deck: 3 m under the upper water is the
    // deck, 6.5 m under it is scenery hanging in the lower channel.
    const s = createTrackSample();
    const places: number[] = [];
    for (let d = 20; d < spline.mainLength - 20; d += 5) {
      spline.sampleAt(0, d, 0, s);
      const w = channels.waters(s.cx, s.cz);
      if (w.length !== 2 || w[1]! - w[0]! < 18 || w[1]! - w[0]! > 30) continue;
      if (places.length && d - places[places.length - 1]! < 120) continue;
      places.push(d);
      const [lower, upper] = w as [number, number];
      expect(channels.intrusion(s.cx, lower + 5, s.cz), `s ${d}: the lower channel's own volume`).toBeCloseTo(5, 1);
      expect(channels.intrusion(s.cx, upper - 3, s.cz), `s ${d}: the deck of the upper one`).toBeNull();
      const hanging = channels.intrusion(s.cx, upper - 6.5, s.cz);
      expect(hanging, `s ${d}: 6.5 m under the upper water is the lower channel's`).not.toBeNull();
      expect(hanging!).toBeCloseTo(upper - 6.5 - lower, 1);
    }
    expect(places.length, 'places where the lap crosses itself 18-30 m apart').toBeGreaterThanOrEqual(2);
  });

  it.each(['high', 'low'] as QualityPreset[])('%s: no static or shader-still scenery in any channel below 24 m', (quality) => {
    const parts = sceneryOnly(quality);
    const bad = new Map<string, string>();
    let checked = 0;
    parts.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
      forSurfacePoints(mesh.geometry, (x, y, z) => {
        checked++;
        const above = channels.intrusion(x, y, z);
        if (above === null || inPortal(x, y, z)) return;
        const material = (mesh.material as THREE.Material).name;
        if (!bad.has(mesh.name)) bad.set(mesh.name, `${mesh.name} ${material} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}: ${above.toFixed(1)} m over water`);
      });
    });
    expect(checked).toBeGreaterThan(20_000);
    expect([...bad.values()]).toEqual([]);
  }, T);

  it('the speaker membranes stay clear at full pump', () => {
    const parts = sceneryOnly('high');
    const mesh = parts.root.getObjectByName('syn:speakers') as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    const weight = mesh.geometry.getAttribute('aPump');
    // The speakers stand beside the nave, outside the channel; a pumping membrane moves toward the water. Which side of
    // the nave they are on, and where along it, is read from the mesh: the main-line sample nearest to its middle.
    const middle = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) middle.add(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
    middle.divideScalar(pos.count);
    const s = createTrackSample();
    let best = Infinity;
    let along = 0;
    for (let d = 0; d < spline.mainLength; d += 4) {
      spline.sampleAt(0, d, 0, s);
      const dist = Math.hypot(s.cx - middle.x, s.cy - middle.y, s.cz - middle.z);
      if (dist < best) { best = dist; along = d; }
    }
    spline.sampleAt(0, along, 0, s);
    const side = Math.sign((middle.x - s.cx) * s.rx + (middle.z - s.cz) * s.rz) || 1;
    expect(best, 'the speakers stand beside the lap').toBeLessThan(120);
    for (let i = 0; i < pos.count; i++) {
      const push = PUMP_MAX_M * weight.getX(i);
      expect(channels.intrusion(pos.getX(i) - side * s.rx * push, pos.getY(i), pos.getZ(i) - side * s.rz * push)).toBeNull();
    }
  }, T);

  it('monoliths at full height, jellyfish and every whale path stay out of the channels', () => {
    const parts = sceneryOnly('ultra');
    const shared = synShared(parts.ctx);
    const monoliths = planMonoliths(parts.ctx, shared, MONOLITH_COUNT.ultra);
    // the nave and the stretch outside the bell tower are about 320 m, not the 680 m of the old south leg
    expect(monoliths.length).toBeGreaterThan(60);
    expect(monoliths.filter((m) => m.side < 0).length).toBeGreaterThan(25);
    expect(new Set(monoliths.map((m) => m.band)).size).toBe(Math.min(32, monoliths.length));
    for (const m of monoliths) {
      // mirrored: a monolith opposite at the same s has the same band
      for (const other of monoliths) if (other.s === m.s) expect(other.band).toBe(m.band);
      const top = -4 + m.rise + MONOLITH_MIN_H + MONOLITH_RANGE_H;
      for (let y = -4; y <= top; y += 2) {
        for (const [dx, dz] of [[-3.1, 0], [3.1, 0], [0, -3.1], [0, 3.1], [0, 0]]) {
          expect(channels.intrusion(m.x + dx!, y, m.z + dz!), `monolith s${m.s.toFixed(0)} u${m.u.toFixed(0)}`).toBeNull();
        }
      }
    }
    const jellies = planJellies(parts.ctx, shared, 116);
    expect(jellies.length).toBeGreaterThanOrEqual(60);
    for (const j of jellies) {
      for (let k = 0; k < 8; k++) {
        const r = 4.6 * j.scale;
        for (const h of [-10 * j.scale, -5 * j.scale, 0, 2 * j.scale]) {
          expect(channels.intrusion(j.x + Math.cos(k) * r, j.y + h, j.z + Math.sin(k) * r)).toBeNull();
        }
      }
    }
    const whales = planWhales(parts.ctx, shared);
    expect(whales.length).toBeGreaterThanOrEqual(3);
    expect(whales.length).toBeLessThanOrEqual(5);
    const p = new THREE.Vector3();
    for (const w of whales) {
      expect(w.length).toBeGreaterThanOrEqual(40);
      expect(w.length).toBeLessThanOrEqual(80);
      const { radius, half } = whaleExtent(w.length);
      for (let t = 0; t < 240; t += 1.7) {
        whalePose(w, t, p);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          for (const r of [0, radius * 0.5, radius]) {
            expect(channels.intrusion(p.x + Math.cos(a) * r, p.y - half, p.z + Math.sin(a) * r), `whale ${w.length}`).toBeNull();
          }
        }
      }
    }
  }, T);

  it('the whale and jellyfish geometry stays inside the extents the planner uses', () => {
    const whale = whaleGeometry(1);
    const box = whale.boundingBox!;
    const extent = whaleExtent(60);
    expect(Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z)).toBeLessThanOrEqual(extent.radius * 1.12);
    expect(Math.max(-box.min.y, box.max.y)).toBeLessThanOrEqual(extent.half);
    expect(jellyGeometry(1).boundingBox!.min.y).toBeGreaterThanOrEqual(-9);
  });

  it('both rails clear every channel and keep their radius', () => {
    const parts = sceneryOnly('high');
    const shared = synShared(parts.ctx);
    for (const rail of [0, 1] as const) {
      const points = planRail(parts.ctx, shared.clear, rail);
      expect(points.filter((p) => p.clear).length / points.length).toBeGreaterThan(0.97);
      for (const p of points) {
        expect(p.radius).toBeGreaterThanOrEqual(RAIL_MIN_RADIUS - 1e-6);
        if (p.clear) expect(channels.intrusion(p.x, p.y, p.z)).toBeNull();
        expect(p.y).toBeGreaterThan(0);
      }
    }
  }, T);

  it('the vortex ceiling and ribbons are at least 24 m over the water everywhere', () => {
    const s = createTrackSample();
    for (let d = SYNESTHESIA_TUBE.s0; d <= SYNESTHESIA_TUBE.s1; d += 2) {
      spline.sampleAt(0, d, 0, s);
      for (let k = -20; k <= 20; k++) {
        const u = (k / 20) * s.halfWidth;
        const ceiling = SYNESTHESIA_TUBE.axisHeight + Math.sqrt(SYNESTHESIA_TUBE.radius ** 2 - u * u);
        expect(ceiling - u * s.bankTan).toBeGreaterThanOrEqual(24);
      }
    }
    const parts = sceneryOnly('high');
    const mesh = parts.root.getObjectByName('syn:tubeRibbons') as THREE.Mesh;
    const pos = mesh.geometry.getAttribute('position');
    const along = mesh.geometry.getAttribute('aRib');
    for (let i = 0; i < pos.count; i++) {
      spline.sampleAt(0, along.getX(i), 0, s);
      const u = (pos.getX(i) - s.cx) * s.rx + (pos.getZ(i) - s.cz) * s.rz;
      const water = s.cy + Math.max(-s.halfWidth, Math.min(s.halfWidth, u)) * s.bankTan;
      expect(pos.getY(i) - water).toBeGreaterThanOrEqual(24);
    }
  }, T);

  it('mandalas leave the flight line open and keep their size', () => {
    for (const m of SYNESTHESIA_MANDALAS) {
      expect(m.radius).toBeGreaterThanOrEqual(28);
      expect(m.radius).toBeLessThanOrEqual(34);
      expect(m.innerClear).toBeGreaterThanOrEqual(26);
    }
    const parts = sceneryOnly('high');
    const mesh = parts.root.getObjectByName('syn:mandalas') as THREE.Mesh;
    expect(mesh.geometry.getIndex()!.count / 3).toBeGreaterThan(1500);
  }, T);

  it('keeps the superjump rings slim hoops, so that they never nest into a frame over the view', () => {
    const parts = sceneryOnly('ultra');
    const mesh = parts.root.getObjectByName('syn:mandalas') as THREE.Mesh;
    const data = mesh.geometry.getAttribute('aMandala'); // turns, 0..1 across, radius in the ring's plane
    const outer = Math.max(...SYNESTHESIA_MANDALAS.map((m) => m.radius));
    const inner = Math.min(...SYNESTHESIA_MANDALAS.map((m) => m.radius));
    expect(MANDALA_HOOP_M).toBeLessThanOrEqual(2);
    for (let i = 0; i < data.count; i++) {
      expect(data.getZ(i)).toBeLessThanOrEqual(outer + 1e-3); // no corona beyond a ring
      expect(data.getZ(i)).toBeGreaterThanOrEqual(inner - 3); // no wide see-through band
    }
    // the layout's rings and no extra ones between them
    expect(data.count).toBeLessThanOrEqual(SYNESTHESIA_MANDALAS.length * 5 * 113);
  }, T);

  it('keeps static neon cool enough not to bleach into a pale slab beside the camera', () => {
    for (const hex of Object.values(SYN)) {
      const c = hexToLinear(hex);
      for (const lum of [0.045, 0.8, 1.4, 2.4, 2.6]) {
        const k = glowIntensity(hex, lum);
        expect(Math.max(c.r, c.g, c.b) * k, `${hex} at ${lum}`).toBeLessThanOrEqual(GLOW_PEAK + 1e-6);
        expect(k * luminanceOf(hex)).toBeLessThanOrEqual(lum + 0.02);
      }
    }
    // and nothing in the course's scenery asks the kit for a hotter line by another route
    const parts = createBuildContext({
      layout: runtimeLayout(), spline, materials: createFlatMaterialLibrary(), quality: 'high', bus: new EventBus(),
    });
    const peaks: number[] = [];
    const emissive = parts.ctx.kit.emissive.bind(parts.ctx.kit);
    parts.ctx.kit.emissive = (hex, intensity, x, z) => {
      const c = hexToLinear(hex);
      peaks.push(Math.max(c.r, c.g, c.b) * intensity);
      return emissive(hex, intensity, x, z);
    };
    for (const build of synesthesiaModules) build(parts.ctx);
    expect(peaks.length).toBeGreaterThan(50);
    expect(Math.max(...peaks)).toBeLessThanOrEqual(GLOW_PEAK + 0.01);
  }, T);
});

describe('terrain and behaviour', () => {
  it('omits floors and walls exactly over the layout omit ranges', () => {
    expect(SYNESTHESIA_OMIT_RANGES.length).toBeGreaterThan(0);
    const covered = (branch: number, d: number): boolean =>
      SYNESTHESIA_OMIT_RANGES.some((r) => r.branch === branch && d >= r.s0 && d <= r.s1);
    for (const r of SYNESTHESIA_OMIT_RANGES) {
      expect(isOmittedRow(r.branch, r.s0 + 1)).toBe(true);
      expect(synesthesiaTerrainStyle.omitRow!(r.branch, Math.min(r.s1, spline.length(r.branch)) - 1)).toBe(true);
    }
    // and nowhere else: every row of every branch agrees with the list, 15 m either side of each edge excepted: the terrain draws in rows
    let outside = 0;
    for (let b = 0; b < spline.branchCount; b++) {
      for (let d = 5; d < spline.length(b); d += 17) {
        const edge = SYNESTHESIA_OMIT_RANGES.some((r) => r.branch === b && (Math.abs(d - r.s0) < 15 || Math.abs(d - r.s1) < 15));
        if (edge) continue;
        expect(isOmittedRow(b, d), `b${b} s${d}`).toBe(covered(b, d));
        if (!covered(b, d)) outside++;
      }
    }
    expect(outside, 'rows left to draw').toBeGreaterThan(50);
  });

  it('slews monolith heights no faster than 120 ms, slower under Reduce Flashing', () => {
    const target = new Array<number>(32).fill(1);
    for (const reduce of [false, true]) {
      const levels = new Array<number>(32).fill(0);
      let t = 0;
      while (levels[0]! < 1 && t < 2) {
        slewLevels(levels, target, 1 / 120, reduce);
        t += 1 / 120;
      }
      if (reduce) expect(t).toBeGreaterThanOrEqual(Math.max(0.12, MONOLITH_ATTACK_REDUCE_S - 0.01));
      expect(t).toBeLessThan(0.4);
    }
    const levels = new Array<number>(32).fill(0.5);
    slewLevels(levels, target, NaN, false);
    expect(levels[3]).toBe(0.5);
  });

  it('pumps the speakers only within bounds and rings after the drop lands', () => {
    const world = (phase: 0 | 1 | 2, time: number, impactAt: number): WorldState =>
      ({ time, catastrophes: [{ id: 'the-drop', phase, triggeredAt: 0, impactAt }] }) as unknown as WorldState;
    expect(speakerPump(null, 3, 0)).toBe(0);
    expect(speakerPump(world(2, 10, 10), 10, 0)).toBeCloseTo(PUMP_MAX_M, 6);
    for (let t = 0; t < 20; t += 0.05) {
      expect(Math.abs(speakerPump(world(t < 8 ? 1 : 2, t, 8), t, 1))).toBeLessThanOrEqual(PUMP_MAX_M);
    }
  });

  it('runs the palette through the whole saturated spectrum, reds included', () => {
    const dominant = new Set<number>();
    let reddest = 0;
    for (let i = 0; i < 360; i++) {
      const rgb = paletteCpu(i / 360, 0.2);
      expect(Math.min(...rgb)).toBeGreaterThan(0);
      dominant.add(rgb.indexOf(Math.max(...rgb)));
      reddest = Math.max(reddest, rgb[0] / (rgb[0] + rgb[1] + rgb[2]));
      expect(Math.max(...rgb) / Math.min(...rgb)).toBeGreaterThan(1.5);
    }
    expect([...dominant].sort()).toEqual([0, 1, 2]);
    expect(reddest).toBeGreaterThan(0.8); // a saturated red
    expect(Object.keys(SYN)).toContain('red');
  });

  it('every pattern and rotation is flicker free, and the big surfaces are bold', () => {
    for (const spec of Object.values(SYN_PATTERNS)) expect(patternIsSafe(spec), spec.name).toBe(true);
    for (const spec of [SYN_PATTERNS.tieDye, SYN_PATTERNS.tubeRibbons, SYN_PATTERNS.lightRise]) {
      expect(spec.contrast, spec.name).toBeGreaterThanOrEqual(0.85);
      expect(patternHz(spec), spec.name).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    }
    expect(WALL_MAX_HZ).toBeLessThanOrEqual(PATTERN_MAX_HZ);
    expect(MANDALA_SPOKE_HZ).toBeLessThanOrEqual(SYNESTHESIA_MANDALA_MAX_SPOKE_HZ);
    for (const spokes of [8, 12, 16]) expect(rotationIsSafe(spokes, MANDALA_SPOKE_HZ / spokes)).toBe(true);
  });

  // The ride's rooms (interiors/*, ride/*) add the patterns below to the registry (AC-21). Each one is checked here on its
  // own numbers, by name, so that a retune of one cannot slip past the loop above, which only asks that it be safe.
  describe('the ride rooms\' registered patterns (AC-21)', () => {
    const ROOM = [
      'roomShell', 'roomRibs', 'roomRims', 'lampRow', 'notes', 'heartWall', 'irisPetals', 'crownPetals', 'mirrorPanels',
      'pipeBands', 'lavaBlobs', 'clockFaces', 'pearlLustre', 'glassPanes', 'tombs', 'halfPipeSkirt', 'tentacles',
    ] as const;

    it('are all in the registry under their own names, each granted the contrast it asked for', () => {
      const registered = new Map(registeredPatterns().map((p) => [p.name, p]));
      for (const key of ROOM) {
        const spec = SYN_PATTERNS[key];
        expect(spec.name).toBe(`syn:${key}`);
        expect(registered.get(spec.name), spec.name).toBe(spec);
        // the registry clamps a pattern that could flicker down to PATTERN_MAX_CONTRAST: one that was clamped would show here
        expect(patternIsSafe(spec), spec.name).toBe(true);
      }
    });

    it('are bold only where they are slow (2 Hz or slower at 125 m/s) or tiny', () => {
      for (const key of ROOM) {
        const spec = SYN_PATTERNS[key];
        if (spec.contrast <= PATTERN_MAX_CONTRAST) continue; // faint: any rhythm
        if (spec.area <= PATTERN_SMALL_AREA) continue; // a small thin emitter: any rhythm
        expect(patternHz(spec), spec.name).toBeLessThanOrEqual(2 + 1e-9);
      }
    });

    it('lavaBlobs: 80 m between blobs is 1.56 Hz at full speed, with a still, bold, large pattern', () => {
      const spec = SYN_PATTERNS.lavaBlobs;
      expect(spec.periodM).toBe(80);
      expect(spec.scrollMps).toBe(0);
      expect(patternHz(spec)).toBeCloseTo(PATTERN_TRAVEL_MPS / 80, 10);
      expect(patternHz(spec)).toBeLessThanOrEqual(2);
      expect(spec.contrast).toBeGreaterThan(PATTERN_MAX_CONTRAST);
      expect(spec.area).toBeGreaterThan(PATTERN_SMALL_AREA);
    });

    it('roomRibs: one neon rib ring every 64 m is 1.95 Hz, the quickest bold rhythm a room may have', () => {
      const spec = SYN_PATTERNS.roomRibs;
      expect(spec.periodM).toBe(64);
      expect(spec.scrollMps).toBe(0);
      expect(patternHz(spec)).toBeCloseTo(PATTERN_TRAVEL_MPS / 64, 10);
      expect(patternHz(spec)).toBeLessThanOrEqual(2);
      expect(spec.contrast).toBeGreaterThan(PATTERN_MAX_CONTRAST);
      // no bold room pattern is quicker than this one
      for (const key of ROOM) {
        const other = SYN_PATTERNS[key];
        if (other.contrast > PATTERN_MAX_CONTRAST && other.area > PATTERN_SMALL_AREA) {
          expect(patternHz(other), other.name).toBeLessThanOrEqual(patternHz(spec) + 1e-9);
        }
      }
    });

    it('notes: stray notes are tiny steady emitters (under 0.5 % of the screen), so their 10 Hz passing rate is not a flash', () => {
      const spec = SYN_PATTERNS.notes;
      expect(spec.scrollMps).toBe(0);
      expect(spec.area).toBeLessThanOrEqual(PATTERN_SMALL_AREA);
      expect(spec.area).toBeLessThanOrEqual(0.005);
      expect(patternIsSafe(spec)).toBe(true);
      expect(patternHz(spec)).toBeGreaterThan(PATTERN_MAX_HZ); // fast on purpose: the exemption is what makes it safe
      expect(spec.contrast).toBe(0.95); // the registry did not have to clamp it
    });
  });
});

// ───────────────────────────── no strobing at speed ─────────────────────────────

/**
 * Full-contrast DMT patterns the boat races past ride dream offsets: past the speed at which a feature of period P
 * would pass DREAM_HZ times a second, the pattern is carried along with the camera.
 */
describe('driving past the bold surfaces at top speed', () => {
  /** How many periods of a pattern pass a boat in a second, at a steady speed, once the offset runs. */
  function passesPerSecond(speed: number, period: number): number {
    let offset = 0;
    let travelled = 0;
    const dt = 1 / 60;
    for (let i = 0; i < 600; i++) {
      offset = dreamAdvance(offset, speed, period, dt, period * 4096);
      travelled += speed * dt;
    }
    return (travelled - offset) / period / 10;
  }

  it.each([
    ['water pools', POOL_ROW_M], ['rim arrows', EDGE_RIM.arrowM], ['vortex bands', TUBE_PAINT.bandM],
    ['vortex rings', TUBE_PAINT.ringM],
  ])('lets %s pass at most DREAM_HZ times a second at any speed', (_name, period) => {
    for (const speed of [3, 20, 45, 77, PATTERN_TRAVEL_MPS, 160, -40]) {
      // the rings ride the band's offset: two rings pass for every band
      const carried = period === TUBE_PAINT.ringM ? TUBE_PAINT.bandM : period;
      const hz = Math.abs(passesPerSecond(speed, carried)) * (carried / period);
      expect(hz, `${speed} m/s`).toBeLessThanOrEqual(DREAM_HZ * (carried / period) + 1e-6);
      // and it is the world's own motion while that is slow enough
      if (Math.abs(speed) <= DREAM_HZ * carried) expect(hz).toBeCloseTo((Math.abs(speed) / period), 6);
    }
  });

  it('keeps the wall mandalas far enough apart to need none', () => {
    expect(PATTERN_TRAVEL_MPS / WALL_TILE_M).toBeLessThanOrEqual(DREAM_HZ);
  });

  it('ignores bad steps and wraps the offset', () => {
    expect(dreamAdvance(5, NaN, 20, 1 / 60, 100)).toBeGreaterThanOrEqual(0);
    expect(dreamAdvance(99.9, 160, 20, 1 / 60, 100)).toBeLessThan(2);
  });
});

// ───────────────────────────── runtime and budget ─────────────────────────────

describe('runtime', () => {
  it.each(QUALITIES)('%s: builds, animates through every drop phase and stays within budget', (quality) => {
    const runtime = assemble(quality);
    runtime.setMode('arcade');
    const world = (phase: 0 | 1 | 2): WorldState => ({
      time: 50, mode: 'arcade', leaderLap: 2, leaderMainS: 3000,
      pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
      hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
      // both catastrophes (The Drop, the bloom) walk through the phases together
      catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase, triggeredAt: 47, impactAt: 49.6 })),
    });
    const draws: number[] = [];
    const tris: number[] = [];
    let n = 0;
    for (let s = 50; s < spline.mainLength - 20; s += 100) {
      const cam = chaseCamera(spline, s);
      for (let k = 0; k < 2; k++) runtime.update(1 / 30, 60 + k, cam, world((n % 3) as 0 | 1 | 2));
      runtime.group.updateMatrixWorld(true);
      const view = countView(runtime.group, cam);
      draws.push(view.draws);
      tris.push(view.triangles);
      n++;
    }
    let meshes = 0;
    let total = 0;
    let lights = 0;
    runtime.group.traverse((o) => {
      if ((o as THREE.Light).isLight) lights++;
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      meshes++;
      const g = mesh.geometry;
      const count = (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
      total += count * ((mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1);
      const positions = g.getAttribute('position').array;
      for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i]!)) throw new Error(`${mesh.name}: NaN`);
    });
    const d = summarize(draws);
    const tr = summarize(tris);
    // eslint-disable-next-line no-console
    console.log(`synesthesia budget ${quality}: meshes ${meshes}, total tris ${Math.round(total / 1000)}k, draws ${d.median}/${d.p95}/${d.max}, view tris ${Math.round(tr.median / 1000)}k/${Math.round(tr.p95 / 1000)}k, lights ${lights}`);
    expect(lights).toBeLessThanOrEqual(8);
    // the targets for High chase views (Ironvale's limits are 62 / 98 and 810k)
    expect(d.median).toBeLessThanOrEqual(65);
    expect(d.p95).toBeLessThanOrEqual(95);
    expect(total).toBeLessThanOrEqual(quality === 'ultra' ? 920_000 : 800_000);
    const p = new THREE.Vector3();
    const q = new THREE.Vector3();
    for (let t = 0; t < runtime.flyoverPeriod; t += 0.5) {
      runtime.flyover(t, p, q);
      expect(Number.isFinite(p.x + p.y + p.z + q.x + q.y + q.z)).toBe(true);
    }
    // eslint-disable-next-line no-console
    console.log(`synesthesia flyover clamps ${quality}: ${runtime.flyoverClamps}`);
    runtime.dispose();
  }, T);
});

// ───────────────────────────── shader graphs ─────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** A renderer that is never initialised, stubbed just enough for three's node builders. */
function stubRenderer(webgl: boolean): Any {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null, setAttribute() {} };
  const renderer: Any = new THREE.WebGPURenderer({ canvas: canvas as Any, forceWebGL: webgl });
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => false;
  renderer.backend.compatibilityMode = false;
  renderer.backend.extensions = { has: () => false, get: () => null };
  renderer.backend.gl = { getParameter: () => 16 };
  renderer._bindings = { getSharedBindGroup: (g: Any) => g };
  renderer.backend.utils = renderer.backend.utils ?? {};
  renderer.backend.utils.getTextureSampleData = () => ({ samples: 1, primarySamples: 1, isMSAA: false });
  renderer.backend.utils.getPreferredCanvasFormat = () => 'bgra8unorm';
  const target = new THREE.RenderTarget(1280, 720, { samples: 0 });
  renderer.getRenderTarget = () => target;
  renderer.backend.device = { features: new Set(), limits: { maxUniformBufferBindingSize: 65536 } };
  renderer.backend.hasFeature = () => false;
  return renderer;
}

describe('shader graphs', () => {
  const originalPmrem = (THREE as Any).PMREMNode.prototype.updateBefore;
  let runtime: TrackRuntime;
  beforeAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = function () {};
    runtime = assemble('high');
  }, T);
  afterAll(() => {
    (THREE as Any).PMREMNode.prototype.updateBefore = originalPmrem;
    runtime.dispose();
  });

  it.each([['WGSL', false], ['GLSL', true]] as const)('%s: every synesthesia material builds', (_name, webgl) => {
    const seen = new Map<string, THREE.Mesh>();
    runtime.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as THREE.Material;
      if (material.name.startsWith('syn:') && !seen.has(material.name)) seen.set(material.name, mesh);
    });
    // Every effect the owner likes is still built (the old eighteen materials); the ride adds its own on top of them.
    const liked = [
      'syn:deck', 'syn:jellyfish', 'syn:lancets', 'syn:lightRibbons', 'syn:lotusCrown', 'syn:mandalas',
      'syn:monoliths', 'syn:parapet', 'syn:petals', 'syn:portalFilm', 'syn:rose', 'syn:speakers', 'syn:tieDye',
      'syn:tube', 'syn:tubeRibbons', 'syn:veil', 'syn:whaleSkin', 'syn:whales',
    ];
    expect([...seen.keys()].filter((name) => liked.includes(name)).sort()).toEqual([...liked].sort());

    const renderer = stubRenderer(webgl);
    for (const [name, mesh] of seen) {
      const problems: string[] = [];
      const collect = (...args: unknown[]) => problems.push(args.map(String).join(' '));
      const spies = [vi.spyOn(console, 'error').mockImplementation(collect), vi.spyOn(console, 'warn').mockImplementation(collect)];
      let vertex = '';
      try {
        const Builder: Any = webgl ? (THREE as Any).GLSLNodeBuilder : (THREE as Any).WGSLNodeBuilder;
        const builder = new Builder(mesh, renderer);
        builder.scene = new THREE.Scene();
        builder.camera = new THREE.PerspectiveCamera();
        builder.material = mesh.material;
        builder.fogNode = null;
        builder.environmentNode = null;
        builder.renderContext = { currentSamples: 0, textures: null, depth: true, sampleCount: 1 };
        renderer._currentRenderContext = builder.renderContext;
        builder.build();
        vertex = builder.vertexShader;
        if (!webgl) {
          const uniformBuffers = (vertex.match(/var<uniform>/g) ?? []).length;
          expect(uniformBuffers, `${name} vertex uniform buffers`).toBeLessThanOrEqual(12);
        }
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(problems, name).toEqual([]);
      expect(vertex.length, name).toBeGreaterThan(200);
    }
  }, T);
});

// ───────────────────────────── track-select key art ─────────────────────────────

/** A 2D context that records calls and rejects non-finite coordinates. */
function recordingContext(log: string[]): CanvasRenderingContext2D {
  const gradient = { addColorStop(): void {} };
  return new Proxy({} as Any, {
    get(target, key: string) {
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) throw new Error(`${key}: ${a}`);
        log.push(`${key}:${args.map((a) => (typeof a === 'number' ? a.toFixed(2) : '')).join(',')}`);
        return key.startsWith('create') ? gradient : undefined;
      };
    },
    set(target, key: string, value) {
      target[key] = value;
      return true;
    },
  }) as CanvasRenderingContext2D;
}

describe('track card art', () => {
  const palette = { sky: '#1b0638', horizon: '#ff4fd8', water: '#12d6c8', accent: '#ffe14d' };

  it('paints every layer at both card widths, deterministically, and its animation moves', () => {
    for (const [w, h] of [[CARD_W, CARD_H], [190, CARD_H]] as const) {
      const first: string[] = [];
      const second: string[] = [];
      synesthesiaScene.paint(recordingContext(first), w, h, palette, 2);
      synesthesiaScene.paint(recordingContext(second), w, h, palette, 2);
      expect(first.length).toBeGreaterThan(300);
      expect(second).toEqual(first);
      for (const layer of [synesthesiaScene.fx, synesthesiaScene.skyAnim!]) {
        const a: string[] = [];
        const b: string[] = [];
        layer(recordingContext(a), w, h, palette, 1);
        layer(recordingContext(b), w, h, palette, 5.5);
        expect(a.length).toBeGreaterThan(30);
        expect(b).not.toEqual(a);
      }
    }
  });

  it('has card hues and a slow mandala', () => {
    for (const hex of SYN_CARD_HUES) expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
    expect((SYN_CARD_SPOKES * SYN_CARD_SPIN) / (Math.PI * 2)).toBeLessThanOrEqual(1);
  });
});
