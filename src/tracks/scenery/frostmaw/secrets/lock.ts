/**
 * THE LOCK CUT (route 1, 'timed' / level): a cut through the harbor mole on the main's right bank, closed by a stone lock gate that
 * opens 55 % of a 7 s cycle (the gate is the shared floodgate, dynamic/gates; this file dresses the way to it and the way through).
 *
 * WHAT YOU SEE. From the main: two tall lock lamps (amber, steady) on stone pylons stand either side of the mouth in the mole, and
 * the floodgate in the cut between them swings open and shut: a boat that watches it twice knows when to go. In the cut: the water
 * edge on both sides is a lit rim with a lamp every 12 m (open to the sky: no shell, the daylight is the light) and two steady cyan
 * lights over the water.
 *
 * CLUE: `frost:lock:lamps`, the pair of lock lamps at the mouth.
 */
import { GeoBuilder, xf } from '../../kit/GeoBuilder';
import {
  Owned, addLights, buildEdges, cullAsRoom, crossingS, kitSink, makeProp, wallFrame, type RoomBuilder,
} from './kit';

/** The lamps: how tall the pylons stand over the mole, how far the pair stands either side of the crossing, and the cap's glow. */
export const LOCK_LAMPS = { height: 18, half: 1.0, spread: 15, past: 3.2, cap: { color: '#ffd9a0', intensity: 2.6 } } as const;

export const buildLockCut: RoomBuilder = (ctx, room, shared) => {
  const own = new Owned();
  const mid = ctx.frame(room.branch, room.length * 0.5, 0, 0);
  buildEdges(ctx, shared.clear, room, kitSink(ctx, mid.x, mid.z));
  addLights(ctx, room, 3, { color: '#bff0ff', intensity: 1300, distance: 80 });

  // the pair of lock lamps at the crossing: a stone pylon with a bracket arm and a glowing amber cap
  const stone = new GeoBuilder();
  const glow = new GeoBuilder();
  for (const dir of [-1, 1] as const) {
    const f = wallFrame(ctx, room, crossingS(room) + dir * LOCK_LAMPS.spread, LOCK_LAMPS.past, 0);
    const yaw = Math.atan2(f.tx, f.tz);
    stone.box(xf(f.x, f.y + LOCK_LAMPS.height / 2 - 2, f.z, LOCK_LAMPS.half * 2, LOCK_LAMPS.height + 4, LOCK_LAMPS.half * 2, yaw));
    // the bracket: a short arm toward the channel, the lamp hanging at its end
    const armX = f.x - f.rx * room.side * 1.6;
    const armZ = f.z - f.rz * room.side * 1.6;
    stone.box(xf((f.x + armX) / 2, f.y + LOCK_LAMPS.height - 0.6, (f.z + armZ) / 2, 0.5, 0.5, 1.8, Math.atan2(f.rx, f.rz)));
    glow.sphereAt(armX, f.y + LOCK_LAMPS.height - 1.7, armZ, 0.95, 1.25, 0.95, 12, 8);
    ctx.lights.add({ x: armX, y: f.y + LOCK_LAMPS.height - 1.7, z: armZ, color: '#ffd9a0', intensity: 1100, distance: 70 });
  }
  const lamps = makeProp('frost:lock:lamps', [
    { builder: stone, material: ctx.materials.surface('limestone') },
    { builder: glow, material: ctx.materials.emissive(LOCK_LAMPS.cap.color, LOCK_LAMPS.cap.intensity) },
  ]);
  own.group(lamps, ctx.root);
  cullAsRoom(ctx, own);
};
