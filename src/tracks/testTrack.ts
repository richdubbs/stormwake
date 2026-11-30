/**
 * A small stadium-shaped course exercising every layout feature. Use it for unit tests and
 * dev pages so modules can be built and verified before the real tracks exist.
 * Travel starts at the origin heading toward -Z. Lap length is about 2.1 km.
 */
import type { SplinePoint, TrackLayout, WaveSetSpec } from '../core/types';

export const TEST_WAVES: WaveSetSpec = {
  windDirDeg: 40, windSpeed: 11, swellAmp: 0.8, chopAmp: 0.35, choppiness: 1.1, seed: 7,
};

const R = 150;
const HALF = 300;

function mainPoints(): SplinePoint[] {
  const pts: SplinePoint[] = [];
  const p = (x: number, y: number, z: number, extra: Partial<SplinePoint> = {}) =>
    pts.push({ x, y, z, w: 28, wall: 'hard', ...extra });
  // Right-hand straight, heading -Z, with a climb then a plunge.
  p(0, 0, 0, { w: 45 });
  p(0, 0, -100, { w: 40 });
  p(0, 4, -220);
  p(0, 12, -340);
  p(0, 12, -420);
  p(0, 0, -450);
  p(0, 0, -520);
  // Far turn (to the left).
  for (let i = 1; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    p(-R + R * Math.cos(a), 0, -2 * HALF + 80 - R * Math.sin(a));
  }
  // Return straight, heading +Z.
  p(-2 * R, 0, -520, { waves: 1.4 });
  p(-2 * R, 0, -340, { waves: 1.4 });
  p(-2 * R, 0, -160);
  p(-2 * R, 0, 40);
  // Near turn back to the start.
  for (let i = 1; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    p(-R - R * Math.cos(a), 0, 40 + R * Math.sin(a));
  }
  p(0, 0, 40, { w: 45 });
  return pts;
}

export function createTestLayout(): TrackLayout {
  return {
    id: 'solaris',
    laps: 3,
    startS: 60,
    initialCountdown: 28,
    branches: [
      { name: 'Main', kind: 'main', closed: true, risk: 0, targetSpeedKt: 150, points: mainPoints() },
      {
        name: 'Ledge', kind: 'shortcut', closed: false, risk: 0.7, targetSpeedKt: 160, requiresBoost: true,
        points: [
          { x: -2 * R + 24, y: 5, z: -300, w: 9, wall: 'hard', waves: 0.2 },
          { x: -2 * R + 48, y: 6, z: -240, w: 9, wall: 'hard', waves: 0.2 },
          { x: -2 * R + 46, y: 6, z: -160, w: 9, wall: 'hard', waves: 0.2 },
          { x: -2 * R + 18, y: 0, z: -90, w: 12, wall: 'hard', waves: 0.5 },
        ],
      },
    ],
    checkpoints: [{ s: 700, bonus: 15, name: 'Arch One' }, { s: 1500, bonus: 15, name: 'Arch Two' }],
    pickups: [
      { branch: 0, s: 120, u: -8, kind: 'blue' },
      { branch: 0, s: 160, u: 8, kind: 'blue' },
      { branch: 0, s: 800, u: 0, kind: 'crimson', h: 3 },
      { branch: 1, s: 90, u: 0, kind: 'gold' },
    ],
    ramps: [{ branch: 0, s: 880, u: 0, width: 10, length: 14, height: 3.2, kind: 'wood' }],
    obstacles: [{ branch: 0, s: 1000, u: 12, radius: 3, height: 8, kind: 'column' }],
    destructibles: [{ branch: 0, s: 1100, u: -6, width: 10, height: 3, depth: 1.5, kind: 'barricade' }],
    rings: Array.from({ length: 30 }, (_, i) => ({
      branch: 0, s: 120 + i * 64, u: Math.sin(i * 1.7) * 12, h: i % 7 === 3 ? 7 : 1.8, radius: 5,
    })),
    hazards: [
      { branch: 0, s: 600, u: 4, kind: 'mine' },
      { branch: 0, s: 1250, u: -5, kind: 'drum' },
      { branch: 0, s: 1700, u: 6, kind: 'debris' },
    ],
    boosters: [{ branch: 0, s0: 150, s1: 320, accel: 8, maxKt: 190, kind: 'jet' }],
    gates: [{ branch: 1, s: 6, u: 0, id: 'ledge-gate', width: 18, height: 8, period: 14, openFraction: 0.6 }],
    curtains: [{ branch: 1, s: 12, u: 0, width: 18, height: 9 }],
    tunnels: [{ branch: 1, s0: 10, s1: 150, height: 14, kind: 'cave' }],
    catastrophes: [{
      id: 'test-barge', name: 'Barge Drop', kind: 'barge', triggerLap: 2, triggerS: 950, impactDelay: 1.6,
      x: -R, y: 0, z: -2 * HALF - 40, dirX: -1, dirZ: 0,
      waves: [{
        shape: 'ring', x: -R, z: -2 * HALF - 40, baseY: 0, dirX: 0, dirZ: 0, speed: 24, amplitude: 4,
        width: 6, halfSpan: 180, duration: 8, delay: 0,
      }],
    }],
    par: { race: 110, slalom: [62, 68, 78], gauntlet: [60, 68, 80] },
  };
}
