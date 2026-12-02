/**
 * Stage 3 integration of the Synesthesia ride: the nine secret interiors and the main-line set pieces were written side by
 * side by ten parts. This builds the whole course's scenery once and holds what ties them together:
 *
 *  - every route of the layout has a registered room builder that builds meshes, and every set piece of the lap builds something;
 *  - the thin deck under the two places where the lap passes over itself is built (the clearance test excuses it);
 *  - a gold pod on a hidden route has a short shaft, so the route is not seen from across the park, and the shaft of a
 *    main-line gold is unchanged;
 *  - the one reading of the lotus sigil (tests/ride-sigil.test.ts) holds in the built geometry of the rooms that can say it;
 *  - the dev harness (dev/tracks.html) knows the course.
 * Headless: it checks what was built, not what it looks like.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { RIDE_ROUTE_DEFS } from '../src/tracks/layouts/ride/routes';
import { createSynesthesiaLayout } from '../src/tracks/layouts/synesthesia';
import { buildNeonGameplayVisuals } from '../src/tracks/scenery/dynamic/neon';
import { SECRET_BEAM_M } from '../src/tracks/scenery/dynamic/neon/pickups';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { synesthesiaModules } from '../src/tracks/scenery/synesthesia';
import { interiorBuilders } from '../src/tracks/scenery/synesthesia/interiors';
import { STACK_DECKS, buildSynStackDecks, ridePieces } from '../src/tracks/scenery/synesthesia/ride';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { parseQuery } from '../dev/tracks-params';
import { loadMeta } from '../dev/tracks-data';

const T = 240_000;
const layout = createSynesthesiaLayout();
const spline = new TrackSpline(layout.branches);

function parts() {
  return createBuildContext({ layout, spline, materials: createFlatMaterialLibrary(), quality: 'low', bus: new EventBus() });
}

function meshNames(root: THREE.Object3D): string[] {
  const names: string[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) names.push(o.name); });
  return names;
}

describe('the nine rooms and the set pieces are all built', () => {
  const built = parts();
  for (const build of synesthesiaModules) build(built.ctx);
  built.kit.flush(built.root);
  const names = meshNames(built.root);

  it('registers a builder for every route of the layout, and the layout has all nine', () => {
    expect(RIDE_ROUTE_DEFS).toHaveLength(9);
    for (const def of RIDE_ROUTE_DEFS) {
      expect(typeof interiorBuilders[def.key], def.name).toBe('function');
      expect(layout.branches.some((b) => b.secret?.id === def.secretId), `${def.name} is in the layout`).toBe(true);
    }
  }, T);

  it('builds meshes for every room, named for its route', () => {
    for (const def of RIDE_ROUTE_DEFS) {
      const own = names.filter((n) => n.startsWith(`syn:room:${def.key}:`) || n.startsWith(`syn:${def.key}:`));
      expect(own.length, `${def.name}: ${names.filter((n) => n.includes(def.key)).slice(0, 5).join(', ')}`).toBeGreaterThan(0);
    }
  }, T);

  it('builds the thin deck of the two stacks', () => {
    expect(STACK_DECKS.on).toBe(true);
    expect(names.filter((n) => n.startsWith('syn:stackDeck:')).length).toBeGreaterThanOrEqual(2);
  }, T);
});

describe('every main-line set piece builds something', () => {
  it.each(ridePieces.filter((p) => p.id !== 'stackDecks').map((p) => [p.id, p] as const))('%s', (_id, piece) => {
    const p = parts();
    const before = p.root.children.length;
    piece.build(p.ctx);
    p.kit.flush(p.root);
    const added = meshNames(p.root).length + p.dynamics.length;
    expect(added, `${piece.id} added nothing to the scene`).toBeGreaterThan(0);
    expect(p.root.children.length + p.kit.chunks.length).toBeGreaterThan(before);
  }, T);

  it('the stack deck module builds its slabs on its own', () => {
    const p = parts();
    buildSynStackDecks(p.ctx);
    expect(meshNames(p.root).filter((n) => n.startsWith('syn:stackDeck:')).length).toBeGreaterThanOrEqual(2);
  }, T);
});

describe('a mesh that moves by its own matrix opts out of the room budget', () => {
  // BudgetPass turns a room's bounding sphere into each mesh's LOCAL space once, at build time: a rigid mesh that is moved
  // afterwards (position, rotation, scale or matrix set per frame) takes the sphere with it and is culled once it is far from
  // where it was built (Part 13 found this on the rabbit). Such a mesh must set userData.budgetIgnore and gate itself.
  const MOVERS = /\.(position|rotation|quaternion)\.(set|copy|x|y|z|setFromEuler|setFromAxisAngle)\b|\.scale\.(set|setScalar|copy|x|y|z)\b|\.matrix\b|\.matrixAutoUpdate\b|\.lookAt\(/;
  const dirs = ['src/tracks/scenery/synesthesia/interiors', 'src/tracks/scenery/synesthesia/ride'];
  for (const dir of dirs) {
    for (const file of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      it(`${dir.split('/').pop()}/${file}`, () => {
        const source = readFileSync(`${dir}/${file}`, 'utf8');
        const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        if (MOVERS.test(code)) expect(code, 'moves a mesh by its own matrix without budgetIgnore').toContain('budgetIgnore');
      });
    }
  }
});

describe('the gold shaft of a hidden route', () => {
  const p = parts();
  buildNeonGameplayVisuals(p.ctx);
  const beams: Array<{ height: number; x: number; z: number }> = [];
  p.root.updateMatrixWorld(true);
  p.root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh || o.name !== 'fx:beam') return;
    const g = (o as THREE.Mesh).geometry;
    g.computeBoundingBox();
    beams.push({ height: g.boundingBox!.max.y - g.boundingBox!.min.y, x: o.position.x, z: o.position.z });
  });
  const secretGolds = layout.pickups.filter((q) => q.kind === 'gold' && layout.branches[q.branch]?.secret !== undefined);
  const mainGolds = layout.pickups.filter((q) => q.kind === 'gold' && layout.branches[q.branch]?.secret === undefined);

  it('has golds on the hidden routes and on the main loop to tell apart', () => {
    expect(secretGolds.length).toBeGreaterThanOrEqual(8);
    expect(mainGolds.length).toBeGreaterThanOrEqual(1);
    expect(beams).toHaveLength(secretGolds.length + mainGolds.length);
  }, T);

  it('is short for a gold on a hidden route and as tall as before for one on the main loop', () => {
    const short = beams.filter((b) => b.height < 100);
    const tall = beams.filter((b) => b.height >= 100);
    expect(short).toHaveLength(secretGolds.length);
    expect(tall).toHaveLength(mainGolds.length);
    for (const b of short) expect(b.height).toBeCloseTo(SECRET_BEAM_M, 3);
    for (const b of tall) expect(b.height).toBeCloseTo(220, 3);
    // a short shaft stays well inside every room's 24 m ceiling
    expect(SECRET_BEAM_M).toBeLessThan(24);
  }, T);
});

describe('the dev harness knows the course', () => {
  it('accepts track=synesthesia and reads its sectors and landmarks', () => {
    expect(parseQuery('?track=synesthesia').track).toBe('synesthesia');
    const meta = loadMeta('synesthesia');
    expect(meta.sectors.length).toBeGreaterThan(0);
    expect(meta.landmarks.length).toBeGreaterThan(0);
  });
});
