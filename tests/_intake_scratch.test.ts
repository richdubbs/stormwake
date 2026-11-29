import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import * as THREE from 'three/webgpu';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { getTrackLayout } from '../src/tracks/layouts';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createBuildContext } from '../src/tracks/scenery/runtime/context';
import { buildChannelTerrain } from '../src/tracks/scenery/terrain';
import { Env, Own } from '../src/tracks/scenery/ironvale/intakeKit';
import { createIntakeMats } from '../src/tracks/scenery/ironvale/intakeFx';
import { planRuns } from '../src/tracks/scenery/ironvale/intakePlan';
import { buildRibs, buildRoof } from '../src/tracks/scenery/ironvale/intakeVault';
import { buildWalls } from '../src/tracks/scenery/ironvale/intakeWalls';
import { buildOverhead } from '../src/tracks/scenery/ironvale/intakeOverhead';
import { BeaconRig, Pools, buildRibLights } from '../src/tracks/scenery/ironvale/intakeLights';
import { buildDoors } from '../src/tracks/scenery/ironvale/intakeDoors';
import { buildFacade } from '../src/tracks/scenery/ironvale/intakeFacade';
import { buildRear } from '../src/tracks/scenery/ironvale/intakeRear';

it('breakdown', () => {
  const q = (process.env.Q ?? 'ultra') as 'ultra';
  const layout = getTrackLayout('ironvale');
  const spline = new TrackSpline(layout.branches);
  const materials = createFlatMaterialLibrary();
  const rt = createBuildContext({ layout, spline, materials, quality: q, bus: new EventBus() });
  const ctx = rt.ctx;
  buildChannelTerrain(ctx);
  rt.kit.flush(new THREE.Group());
  const own = new Own();
  const env = new Env(ctx);
  const mats = createIntakeMats(ctx, own);
  const runs = planRuns(ctx);
  const pools = new Pools();
  const rig = new BeaconRig();
  const out: string[] = [];
  const step = (name: string, fn: () => void): void => {
    fn();
    env.flush();
    const g = new THREE.Group();
    const st = rt.kit.flush(g);
    let nan = 0;
    for (const m of g.children as THREE.Mesh[]) { const pa = m.geometry.getAttribute('position'); for (let i = 0; i < pa.count * 3; i++) if (!Number.isFinite(pa.array[i] as number)) nan++; }
    const per = (g.children as THREE.Mesh[]).map((m) => `${(m.material as THREE.Material).name || (m.material as THREE.MeshStandardMaterial).color?.getHexString()}:${(m.geometry.getIndex()!.count / 3)}`).join(' ');
    out.push(`${name.padEnd(28)} ${String(st.triangles).padStart(7)} tris ${st.meshes} meshes NaN=${nan} ${per}`);
  };
  for (const run of runs) {
    step(`${run.id} ribs`, () => buildRibs(env, run, mats));
    step(`${run.id} roof`, () => buildRoof(env, run));
    step(`${run.id} walls`, () => buildWalls(env, run, mats));
    step(`${run.id} overhead`, () => buildOverhead(env, run, mats));
    step(`${run.id} ribLights`, () => buildRibLights(env, run, pools, rig));
  }
  const front = runs.find((r) => r.id === 'intake')!;
  step('doors', () => buildDoors(env, front.s1, mats, own, pools, rig));
  step('facade', () => buildFacade(env, front, mats, rig));
  step('rear', () => buildRear(env, runs.find((r) => r.id === 'rear')!, mats, rig));
  writeFileSync('/tmp/claude-0/-home-user-stormwake/1b149aba-00b2-57d2-ad9f-abc5de20f86a/scratchpad/intake_agent/breakdown.txt', out.join('\n'));
});
