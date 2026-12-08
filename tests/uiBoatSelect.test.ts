import { describe, expect, it } from 'vitest';
import { BOATS, CHAMPION_GOLD } from '../src/boats/boatCatalog';
import {
  cardName, classTagline, clampSlot, cycleSlot, darken, easeOutCubic, fitScaleX, fmtKt, fmtMass, fmtMetres,
  fmtPercent, fmtScore, headerTitle, hullLabel, isLocked, isRosterBest, lighten, liverySlotCount, LOCK_TEXT, luminance,
  mixHex, modeTitle, pad2, parseHex, RANDOM_COURSE, slotReport, speedNorm, speedScale, statTargets, stepWrap, toHex, wrapIndex,
} from '../src/ui/art/boatSelectLogic';
import { GLYPH_BOUNDS } from '../src/ui/art/boatGlyphs';
import type { HullKind } from '../src/core/types';
import { ITINERARIES } from '../src/game/Championship';

describe('carousel index wrap', () => {
  it('wraps both ways', () => {
    expect(wrapIndex(0, 9)).toBe(0);
    expect(wrapIndex(9, 9)).toBe(0);
    expect(wrapIndex(-1, 9)).toBe(8);
    expect(wrapIndex(-10, 9)).toBe(8);
    expect(wrapIndex(17, 9)).toBe(8);
    expect(wrapIndex(3.7, 9)).toBe(3);
  });
  it('never returns NaN or out of range for degenerate lengths', () => {
    expect(wrapIndex(5, 0)).toBe(0);
    expect(wrapIndex(5, -3)).toBe(0);
  });
  it('steps one at a time and walks the whole roster in 10 presses', () => {
    let i = 0;
    const seen: number[] = [];
    for (let k = 0; k < 10; k++) { i = stepWrap(i, 1, BOATS.length); seen.push(i); }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0]);
    expect(stepWrap(0, -1, 9)).toBe(8);
    expect(stepWrap(8, 1, 9)).toBe(0);
  });
});

describe('livery slots', () => {
  it('has three stock slots and a fourth champion slot only when unlocked', () => {
    expect(liverySlotCount(false)).toBe(3);
    expect(liverySlotCount(true)).toBe(4);
  });
  it('cycles with wrap (Q / E)', () => {
    expect(cycleSlot(0, -1, 3)).toBe(2);
    expect(cycleSlot(2, 1, 3)).toBe(0);
    expect(cycleSlot(2, 1, 4)).toBe(3);
    expect(cycleSlot(3, 1, 4)).toBe(0);
    expect(cycleSlot(0, -1, 4)).toBe(3);
  });
  it('clamps external livery indices to what is available (3 = gold only when unlocked)', () => {
    expect(clampSlot(1, 3)).toBe(1);
    expect(clampSlot(3, 3)).toBe(2);
    expect(clampSlot(3, 4)).toBe(3);
    expect(clampSlot(-4, 3)).toBe(0);
    expect(clampSlot(Number.NaN, 3)).toBe(0);
    expect(clampSlot(1.9, 3)).toBe(1);
  });
  it('reports gold on top of stock livery 2', () => {
    expect(slotReport(0)).toEqual({ livery: 0, gold: false });
    expect(slotReport(2)).toEqual({ livery: 2, gold: false });
    expect(slotReport(3)).toEqual({ livery: 2, gold: true });
  });
});

describe('stat normalisation', () => {
  const scale = speedScale(BOATS);
  it('builds a scale that floors under the slowest craft and tops at the fastest Overdrive', () => {
    const minBase = Math.min(...BOATS.map((b) => b.baseKt));
    const maxOd = Math.max(...BOATS.map((b) => b.overdriveKt));
    expect(scale.ceil).toBe(maxOd);
    expect(scale.floor).toBeLessThan(minBase);
    expect(scale.floor).toBeGreaterThan(0);
  });
  it('maps every craft into 0..1 with overdrive above base, ordered like the roster speeds', () => {
    for (const b of BOATS) {
      const t = statTargets(b, scale);
      for (const v of Object.values(t)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(t.overdrive).toBeGreaterThan(t.speed);
    }
    const byKt = [...BOATS].sort((a, b) => a.baseKt - b.baseKt);
    const norm = byKt.map((b) => statTargets(b, scale).speed);
    expect([...norm].sort((a, b) => a - b)).toEqual(norm);
    expect(statTargets(BOATS[8]!, scale).overdrive).toBe(1); // Apex Phantom 234 kt tops the scale
  });
  it('maps accel / handling / armor / boost as value / 10', () => {
    const ironclad = BOATS.find((b) => b.id === 'ironclad')!;
    const t = statTargets(ironclad, scale);
    expect(t.armor).toBe(1);
    expect(t.accel).toBeCloseTo(0.7, 6);
    expect(t.handling).toBeCloseTo(0.85, 6);
    expect(t.boost).toBeCloseTo(0.82, 6);
  });
  it('clamps garbage input and handles an empty roster', () => {
    expect(speedNorm(10, scale)).toBe(0);
    expect(speedNorm(999, scale)).toBe(1);
    expect(speedScale([])).toEqual({ floor: 0, ceil: 1 });
    expect(speedNorm(5, { floor: 3, ceil: 3 })).toBe(0);
  });
  it('flags the roster best per stat', () => {
    const phantom = BOATS.find((b) => b.id === 'phantom')!;
    const ironclad = BOATS.find((b) => b.id === 'ironclad')!;
    const valkyrie = BOATS.find((b) => b.id === 'valkyrie')!;
    expect(isRosterBest(phantom, 'baseKt', BOATS)).toBe(true);
    expect(isRosterBest(phantom, 'accel', BOATS)).toBe(true);
    expect(isRosterBest(ironclad, 'armor', BOATS)).toBe(true);
    expect(isRosterBest(valkyrie, 'handling', BOATS)).toBe(true);
    expect(isRosterBest(valkyrie, 'accel', BOATS)).toBe(false);
  });
});

describe('formatting and labels', () => {
  it('formats numbers without locale dependence', () => {
    expect(fmtKt(135.6)).toBe('136');
    expect(fmtScore(9)).toBe('9.0');
    expect(fmtMass(3300)).toBe('3,300');
    expect(fmtMass(950)).toBe('950');
    expect(fmtMass(1750)).toBe('1,750');
    expect(fmtMetres(8.4)).toBe('8.4');
    expect(fmtPercent(0.65)).toBe('65');
    expect(pad2(7)).toBe('07');
    expect(pad2(12)).toBe('12');
  });
  it('heads a championship with the length of that class\'s tour, never with the course card that was picked', () => {
    // the tour is the one of the course list in play: 4 / 5 / 6 rounds on the two-course list, 5 / 7 / 9 on the five-course list
    expect(headerTitle('championship', 'IRONVALE SPILLWAY', 'novice')).toBe(`CHAMPIONSHIP · ${ITINERARIES.novice.length} ROUNDS`);
    expect(headerTitle('championship', 'IRONVALE SPILLWAY', 'pro')).toBe(`CHAMPIONSHIP · ${ITINERARIES.pro.length} ROUNDS`);
    expect(headerTitle('championship', 'SOLARIS COVE', 'expert')).toBe(`CHAMPIONSHIP · ${ITINERARIES.expert.length} ROUNDS`);
    expect([ITINERARIES.novice.length, ITINERARIES.pro.length, ITINERARIES.expert.length]).toEqual([5, 7, 9]);
    expect(headerTitle('arcade', 'IRONVALE SPILLWAY', 'pro')).toBe('ARCADE RACE · IRONVALE SPILLWAY');
    expect(headerTitle('slalom', 'SOLARIS COVE', 'novice')).toBe('RING SLALOM · SOLARIS COVE');
  });
  it('names no course in a quick race, whose course is not drawn yet', () => {
    expect(headerTitle('arcade', RANDOM_COURSE, 'pro')).toBe('ARCADE RACE · RANDOM COURSE');
  });
  it('titles every mode and labels every hull', () => {
    expect(modeTitle('arcade')).toBe('ARCADE RACE');
    expect(modeTitle('slalom')).toBe('RING SLALOM');
    expect(modeTitle('gauntlet')).toBe('HAZARD GAUNTLET');
    expect(modeTitle('championship')).toBe('CHAMPIONSHIP');
    for (const b of BOATS) {
      expect(hullLabel(b.hull).length).toBeGreaterThan(5);
      expect(hullLabel(b.hull).length).toBeLessThanOrEqual(20);
      expect(cardName(b)).toBe(b.id.toUpperCase());
      expect(cardName(b).length).toBeLessThanOrEqual(9);
    }
    expect(new Set(BOATS.map((b) => hullLabel(b.hull))).size).toBe(9);
    expect(classTagline('novice')).not.toBe(classTagline('expert'));
  });
  it('knows which craft is locked', () => {
    const phantom = BOATS.find((b) => b.unlockable)!;
    expect(phantom.id).toBe('phantom');
    expect(isLocked(phantom, { phantom: false })).toBe(true);
    expect(isLocked(phantom, { phantom: true })).toBe(false);
    expect(BOATS.filter((b) => isLocked(b, { phantom: false })).length).toBe(1);
    expect(LOCK_TEXT).toBe('WIN THE PRO OR EXPERT CHAMPIONSHIP TO UNLOCK');
  });
});

describe('text fitting and easing', () => {
  it('squeezes only overlong text, never below the floor', () => {
    expect(fitScaleX(200, 316)).toBe(1);
    expect(fitScaleX(316, 316)).toBe(1);
    expect(fitScaleX(400, 316)).toBeCloseTo(0.79, 2);
    expect(fitScaleX(900, 316)).toBe(0.62);
    expect(fitScaleX(900, 316, 0.7)).toBe(0.7);
    expect(fitScaleX(0, 316)).toBe(1);
    expect(fitScaleX(Number.NaN, 316)).toBe(1);
  });
  it('eases out and clamps', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(2)).toBe(1);
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
  });
});

describe('colour maths', () => {
  it('parses short and long hex and round-trips', () => {
    expect(parseHex('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex('#1f46c8')).toEqual({ r: 31, g: 70, b: 200 });
    expect(toHex(parseHex('#d4a93a'))).toBe('#d4a93a');
    expect(parseHex('nonsense')).toEqual({ r: 128, g: 128, b: 128 });
  });
  it('mixes, lightens and darkens', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#102030', '#ffffff', 0)).toBe('#102030');
    expect(mixHex('#102030', '#ffffff', 2)).toBe('#ffffff');
    expect(lighten('#000000', 1)).toBe('#ffffff');
    expect(darken('#ffffff', 1)).toBe('#000000');
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
    expect(luminance('#000000')).toBe(0);
  });
  it('every livery colour in the catalog is parseable', () => {
    const all = [...BOATS.flatMap((b) => b.liveries), CHAMPION_GOLD];
    for (const l of all) for (const c of [l.primary, l.secondary, l.accent, l.glow]) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('glyph bounds', () => {
  it('cover every hull kind in the roster with sane extents', () => {
    const hulls = new Set<HullKind>(BOATS.map((b) => b.hull));
    expect(hulls.size).toBe(9);
    for (const h of hulls) {
      const b = GLYPH_BOUNDS[h];
      expect(b.x1).toBeGreaterThan(b.x0);
      expect(b.y).toBeGreaterThan(10);
      expect(b.y).toBeLessThanOrEqual(24);
    }
  });
});
