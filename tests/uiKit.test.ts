import { describe, expect, it } from 'vitest';
import { fmtGap, fmtTime, ordinal } from '../src/ui/kit/dom';
import { pickSpatial, type RectLike } from '../src/ui/kit/nav';
import { applyHudScenario, fakeChampionship, fakeCourse, fakeResults, HUD_SCENARIOS } from '../src/ui/fixtures';
import { createHudModel } from '../src/core/state';

const r = (left: number, top: number, w = 100, h = 40): RectLike => ({ left, top, right: left + w, bottom: top + h });

describe('formatting', () => {
  it('formats stopwatch times without rounding up', () => {
    expect(fmtTime(83.456)).toBe('1:23.456');
    expect(fmtTime(83.4569)).toBe('1:23.456');
    expect(fmtTime(9.5, 1, false)).toBe('09.5');
    expect(fmtTime(24.8, 1, false)).toBe('24.8');
    expect(fmtTime(0)).toBe('0:00.000');
    expect(fmtTime(-3)).toBe('0:00.000');
    expect(fmtTime(Number.NaN)).toBe('0:00.000');
    expect(fmtTime(600.001)).toBe('10:00.001');
  });
  it('formats gaps and ordinals', () => {
    expect(fmtGap(0)).toBe('—');
    expect(fmtGap(1.9)).toBe('+1.900');
    expect(['1', '2', '3', '4', '11', '12', '13', '21', '22'].map((n) => ordinal(Number(n))))
      .toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  });
});

describe('spatial navigation', () => {
  const grid = [r(0, 0), r(150, 0), r(300, 0), r(0, 100), r(150, 100), r(300, 100)];
  it('moves along rows and columns', () => {
    expect(pickSpatial(grid[0]!, grid.slice(1), 'right')).toBe(0); // -> grid[1]
    expect(pickSpatial(grid[1]!, [grid[0]!, grid[2]!, grid[3]!, grid[4]!, grid[5]!], 'down')).toBe(3); // -> grid[4]
    expect(pickSpatial(grid[4]!, [grid[0]!, grid[1]!, grid[2]!, grid[3]!, grid[5]!], 'up')).toBe(1); // -> grid[1]
    expect(pickSpatial(grid[0]!, grid.slice(1), 'left')).toBe(-1);
    expect(pickSpatial(grid[0]!, grid.slice(1), 'up')).toBe(-1);
  });
  it('prefers the aligned neighbour over a nearer misaligned one', () => {
    const cur = r(0, 0, 100, 40);
    const near = r(130, 300, 60, 40); // closer in x but way off in y
    const aligned = r(260, 0, 100, 40);
    expect(pickSpatial(cur, [near, aligned], 'right')).toBe(1);
  });
  it('ignores elements that are not beyond the current one', () => {
    const cur = r(0, 0, 300, 40);
    const inside = r(10, 2, 50, 20);
    expect(pickSpatial(cur, [inside], 'right')).toBe(-1);
    expect(pickSpatial(cur, [inside], 'down')).toBe(-1);
  });
});

describe('fixtures', () => {
  it('every HUD scenario produces finite, in-range data', () => {
    const { spline } = fakeCourse();
    for (const name of HUD_SCENARIOS) {
      for (const t of [0, 1.7, 33]) {
        const m = applyHudScenario(createHudModel(), name, t, spline);
        for (const v of [m.speedKt, m.fuel, m.playerX, m.playerZ, m.playerYaw, m.checkpointTime, m.lapTime, m.slipstream]) {
          expect(Number.isFinite(v)).toBe(true);
        }
        expect(m.fuel).toBeGreaterThanOrEqual(0);
        expect(m.fuel).toBeLessThanOrEqual(12);
        expect(m.rivals.filter((x) => x.active).length).toBe(m.racerCount - 1);
      }
    }
  });
  it('results fixtures are internally consistent', () => {
    const arcade = fakeResults({ position: 5 });
    expect(arcade.standings).toHaveLength(12);
    expect(arcade.standings.filter((s) => s.isPlayer)).toHaveLength(1);
    expect(arcade.standings[4]!.isPlayer).toBe(true);
    expect(fakeResults({ mode: 'slalom' }).standings).toHaveLength(1);
    expect(fakeChampionship({ complete: true, won: true }).table[0]!.isPlayer).toBe(true);
  });
});
