/**
 * The course guide: once a frame it tells the WORLD which way the road goes. It draws nothing.
 *
 *   sky axis    the direction of the course far ahead, a little up, so the sky's portal hangs down the road and
 *               every throat in the sky points the way
 *   touchdown   how long until the followed boat meets water again (the superjump's sky closes in time for it)
 *
 * It also sets the pattern detail and the centre of the far sea's mandala (under the middle of the sky river, the
 * RIDE_LANDMARKS mobiusTwist to whaleFlyby stretch), so it is built first.
 * It is a DynamicPart only because it is handed the camera. Presentation only; update() allocates nothing.
 */
import * as THREE from 'three/webgpu';
import { wrap } from '../../../core/math';
import { GRAVITY, createTrackSample } from '../../../core/types';
import type { TripCourse } from '../../../rendering/trip/TripCourse';
import { RIDE_LANDMARKS } from '../../layouts/ride/landmarks';
import type { BuildContext, SceneryModule } from '../kit/types';
import { synShared } from './synKit';

/** The sky river: from the foot of the Mobius twist to the end of the coaster (the whales' stretch). */
const SKY_RIVER_S0: number = RIDE_LANDMARKS.mobiusTwist.s;
const SKY_RIVER_S1: number = RIDE_LANDMARKS.whaleFlyby.s1;
/** Metres between the main-line samples the sea mandala's centre is averaged over. */
const SKY_RIVER_STEP_M = 20;
const SKY_AHEAD_M = 280;
const PREDICT_STEP_S = 0.1;
const PREDICT_MAX_S = 8;

/** Distance along `branch` of the node nearest to a world point (build time only: a linear scan of the branch). */
function nearestS(spline: BuildContext['spline'], branch: number, x: number, y: number, z: number): number {
  let best = Infinity;
  let at = 0;
  for (const node of spline.samples(branch)) {
    const d = (node.x - x) ** 2 + (node.y - y) ** 2 + (node.z - z) ** 2;
    if (d < best) { best = d; at = node.s; }
  }
  return at;
}

/** World (x, z) of the middle of the sky river: the mean of the main line over the sky run, which is the park interior. */
function skyRiverCentre(ctx: BuildContext, sample: ReturnType<typeof createTrackSample>): [number, number] {
  let x = 0;
  let z = 0;
  let n = 0;
  for (let s = SKY_RIVER_S0; s <= SKY_RIVER_S1; s += SKY_RIVER_STEP_M) {
    ctx.spline.sampleAt(0, s, 0, sample);
    x += sample.cx;
    z += sample.cz;
    n++;
  }
  return [x / n, z / n];
}

export const buildSynGuide: SceneryModule = (ctx: BuildContext) => {
  const shared = synShared(ctx);
  const trip = shared.trip;
  const course: TripCourse = trip.course;
  // every material built after this one (this module runs first) takes its pattern detail from the preset
  const gpu = typeof navigator !== 'undefined' && !!(navigator as { gpu?: unknown }).gpu;
  trip.detail = ctx.q.quality === 'low' || (typeof navigator !== 'undefined' && !gpu) ? 'low' : 'high';

  const spline = ctx.spline;
  const lap = spline.length(0);
  const sample = createTrackSample();
  // the far sea's giant mandala lies under the middle of the sky river: the centre of the park the coaster loops round
  trip.seaCentre.set(...skyRiverCentre(ctx, sample));
  // every route and where it leaves and rejoins the road it belongs to: the main loop, or (a route off a route) its parent
  const forks = Array.from({ length: spline.branchCount - 1 }, (_, i) => {
    const branch = i + 1;
    const length = spline.length(branch);
    const parent = ctx.layout.branches[branch]?.secret?.parent ?? 0;
    const first = spline.sampleAt(branch, 0, 0, sample);
    const last = spline.sampleAt(branch, length - 0.05, 0, sample);
    if (parent === 0) return { branch, length, parent, entry: first.mainS, exit: last.mainS };
    // a child route ends on its parent route, not on the main loop: find where along the parent
    return {
      branch, length, parent,
      entry: nearestS(spline, parent, first.cx, first.cy, first.cz), exit: nearestS(spline, parent, last.cx, last.cy, last.cz),
    };
  });

  /** The point `ahead` metres on from (branch, s), following a route back onto the road it belongs to (and on, by hops). */
  const walk = { branch: 0, s: 0 };
  const walkTo = (branch: number, s: number, ahead: number): typeof walk => {
    walk.branch = branch;
    walk.s = s + ahead;
    // a few hops at most: a route off a route off the main loop is two
    for (let hop = 0; hop < 3 && walk.branch > 0; hop++) {
      const fork = forks[walk.branch - 1]!;
      if (walk.s > fork.length) {
        walk.s = fork.exit + (walk.s - fork.length);
        walk.branch = fork.parent;
      } else if (walk.s < 0) {
        walk.s = fork.entry + walk.s;
        walk.branch = fork.parent;
      } else {
        break;
      }
    }
    if (walk.branch === 0) walk.s = wrap(walk.s, lap);
    else walk.s = Math.max(0, Math.min(spline.length(walk.branch), walk.s));
    return walk;
  };

  /** Seconds until the followed boat, flying freely, meets the water along its way. */
  const predictTouchdown = (): number => {
    const p = course.player;
    if (!p.present || !p.airborne) return Infinity;
    const speed = Math.hypot(p.vx, p.vz);
    for (let t = PREDICT_STEP_S; t <= PREDICT_MAX_S; t += PREDICT_STEP_S) {
      const at = walkTo(p.branch, p.s, speed * t);
      const water = spline.sampleAt(at.branch, at.s, 0, sample).cy;
      const y = p.y + p.vy * t - 0.5 * GRAVITY * t * t;
      if (y <= water + 0.4) return t;
    }
    return PREDICT_MAX_S;
  };

  const eye = new THREE.Vector3();
  const axis = new THREE.Vector3(0, 0.25, -1).normalize();
  const wanted = new THREE.Vector3();
  let lastTime = NaN;

  ctx.addDynamic({
    update(dt: number, time: number, camera: THREE.Camera): void {
      camera.updateMatrixWorld();
      eye.setFromMatrixPosition(camera.matrixWorld);
      const step = dt > 0 ? Math.min(dt, 0.1) : 0;
      const cut = !Number.isFinite(lastTime) || Math.abs(time - lastTime) > 1;
      lastTime = time;

      // the sky's axis: the road far ahead, lifted so that the portal hangs above it
      const far = walkTo(course.focusBranch, course.focusS, SKY_AHEAD_M);
      const ahead = spline.sampleAt(far.branch, far.s, 0, sample);
      wanted.set(ahead.cx - eye.x, 0, ahead.cz - eye.z);
      const flat = wanted.length();
      if (flat > 1) {
        const rise = Math.max(-0.2, Math.min(0.3, (ahead.cy - eye.y) / flat));
        wanted.divideScalar(flat).setY(0.27 + rise * 0.6).normalize();
        if (cut) axis.copy(wanted);
        else axis.lerp(wanted, 1 - Math.exp(-2.2 * step)).normalize();
      }
      course.axisX = axis.x;
      course.axisY = axis.y;
      course.axisZ = axis.z;

      course.impactIn = predictTouchdown();
    },
    dispose(): void {},
  });
};
