/**
 * The tenth craft, the Manta: what the game must know about it, whatever shape is baked into src/boats/models/manta.ts.
 * Its geometry, rig, budgets and bow camera are held to the same rules as every craft by the other boats tests.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { BOATS, BOAT_BY_ID } from '../src/boats/boatCatalog';
import { MESH_TRIANGLES, thinPieces, type MeshPiece } from '../src/boats/crafts/meshCraft';
import { loadChampionship, startChampionship } from '../src/game/Championship';
import { RIVALS } from '../src/game/rivals';
import { pickMessage } from '../src/net/client/outbound';
import { parseClientMessage } from '../src/net/protocol/messages';
import { GLYPH_BOUNDS, glyphKind } from '../src/ui/art/boatGlyphs';
import { craftHullLabel, hullLabel, isLocked } from '../src/ui/art/boatSelectLogic';

const manta = BOAT_BY_ID.manta;

describe('the Manta in the roster', () => {
  it('is the tenth craft: a Pro boat, 8.0 by 3.4 m, open from the start', () => {
    expect(BOATS[9]).toBe(manta);
    expect([manta.roster, manta.name, manta.cls, manta.length, manta.beam]).toEqual([10, 'MANTA', 'pro', 8, 3.4]);
    expect(manta.unlockable).toBe(false);
    expect(isLocked(manta, { phantom: false })).toBe(false);
    expect(new Set(BOATS.map((b) => b.raceNumber)).size).toBe(BOATS.length);
  });

  it('wears its three colour schemes', () => {
    expect(manta.liveries.map((l) => [l.name, l.primary, l.secondary, l.accent, l.glow])).toEqual([
      ['Abyss Teal', '#0f3b46', '#16c2b8', '#f2f4f7', '#38ffe0'],
      ['Reef Coral', '#f1ece4', '#e4572e', '#20242c', '#ff8a5c'],
      ['Night Violet', '#171426', '#6b4bd6', '#d9c27a', '#b58cff'],
    ]);
  });

  it('sits mid-field: never the best or the worst of the roster at anything', () => {
    for (const key of ['baseKt', 'overdriveKt', 'accel', 'handling', 'armor', 'boostEff'] as const) {
      const all = BOATS.filter((b) => b.id !== 'manta').map((b) => b[key]);
      expect(manta[key], key).toBeGreaterThan(Math.min(...all));
      expect(manta[key], key).toBeLessThan(Math.max(...all));
    }
  });

  it('is not given to computer rivals, who keep the craft they always had', () => {
    expect(RIVALS.map((r) => r.boat)).toEqual([
      'valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken',
      'valkyrie', 'ironclad', 'sunrunner',
    ]);
  });

  it('can be picked online and survives a saved championship', () => {
    const pick = pickMessage('manta', 2, false);
    expect(pick).toEqual({ t: 'pick', boat: 'manta', livery: 2, gold: false });
    expect(parseClientMessage(JSON.stringify(pick))).toEqual(pick);
    const saved = startChampionship('pro', 'manta', 1, false, 42).serialize();
    expect(JSON.parse(saved).boat).toBe('manta');
    expect(loadChampionship(saved)?.serialize()).toBe(saved);
  });

  it('has its own silhouette and hull name, and leaves the others theirs', () => {
    expect(glyphKind(manta)).toBe('manta');
    expect(GLYPH_BOUNDS.manta.x1).toBeGreaterThan(GLYPH_BOUNDS.manta.x0);
    expect(craftHullLabel(manta)).toBe('Manta Lifting Body');
    for (const b of BOATS.filter((x) => x.id !== 'manta')) {
      expect(glyphKind(b)).toBe(b.hull);
      expect(craftHullLabel(b)).toBe(hullLabel(b.hull));
    }
  });
});

describe('a Blender model that is over its triangle budget', () => {
  const ball = (name: string, x: number): MeshPiece => {
    const g = new THREE.SphereGeometry(1, 200, 150);
    g.translate(x, 0, 0);
    return {
      name,
      position: g.getAttribute('position').array,
      normal: g.getAttribute('normal').array,
      index: g.index!.array,
    };
  };
  const triangles = (list: readonly MeshPiece[]): number => list.reduce((n, p) => n + p.index!.length / 3, 0);

  it('is thinned to fit, keeping every piece, its size and unit normals', () => {
    const pieces = [ball('paint__LIVERY__root', -1.5), ball('paint__PRIMARY__wingR', 1.5)];
    expect(triangles(pieces)).toBeGreaterThan(MESH_TRIANGLES.hero);
    for (const max of [MESH_TRIANGLES.rival, MESH_TRIANGLES.hero]) {
      const thin = thinPieces(pieces, max);
      expect(thin.map((p) => p.name)).toEqual(pieces.map((p) => p.name));
      expect(triangles(thin)).toBeLessThanOrEqual(max);
      expect(triangles(thin)).toBeGreaterThan(max * 0.4);
      for (const p of thin) {
        const box = new THREE.Box3().setFromArray(Array.from(p.position));
        expect(box.getSize(new THREE.Vector3()).x).toBeGreaterThan(1.9);
        for (let i = 0; i < p.normal.length; i += 3) {
          expect(Math.hypot(p.normal[i]!, p.normal[i + 1]!, p.normal[i + 2]!)).toBeCloseTo(1, 5);
        }
        for (let i = 0; i < p.index!.length; i++) expect(p.index![i]!).toBeLessThan(p.position.length / 3);
      }
    }
  });

  it('is thinned even when it is many tiny copies', () => {
    const speck = new THREE.SphereGeometry(0.05, 6, 5);
    const pieces: MeshPiece[] = Array.from({ length: 400 }, (_, i) => ({
      name: `trim__CHROME__root.${String(i).padStart(3, '0')}`,
      position: speck.getAttribute('position').array.map((v, k) => v + (k % 3 === 0 ? (i % 20) * 0.15 : k % 3 === 2 ? Math.floor(i / 20) * 0.15 : 0)),
      normal: speck.getAttribute('normal').array,
      index: speck.index!.array,
    }));
    expect(triangles(pieces)).toBeGreaterThan(MESH_TRIANGLES.rival);
    const thin = thinPieces(pieces, MESH_TRIANGLES.rival);
    expect(thin.map((p) => p.name)).toEqual(['trim__CHROME__root']);
    expect(triangles(thin)).toBeLessThanOrEqual(MESH_TRIANGLES.rival);
    expect(triangles(thin)).toBeGreaterThan(0);
  });

  it('is left exactly as modelled when it fits', () => {
    const pieces = [ball('paint__LIVERY__root', 0)];
    expect(thinPieces(pieces, 100000)).toBe(pieces);
  });
});
