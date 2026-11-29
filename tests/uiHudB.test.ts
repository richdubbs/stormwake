import { describe, expect, it } from 'vitest';
import { createTrackSample } from '../src/core/types';
import { TrackSpline } from '../src/tracks/TrackSpline';
import { createTestLayout } from '../src/tracks/testTrack';
import {
  BOOST_SEGMENTS, DIAL_START_DEG, DIAL_SWEEP_DEG, DotGate, MAX_DIAL_KT, PACE_BRONZE, PACE_GOLD, PACE_OVER, PACE_SILVER,
  READY_FUEL, SLIP_STEPS, VAULT_FUEL,
  arcPath, baseFrac, boostReadiness, buildTicks, chevronAngle, comboHeat, dialAngle, dialMaxKt, displayKt,
  fin, fitBounds, fmtFuel, fuelStep, fuelTone, growBounds, hazardShown, medalPace, newBounds, plateX, plateY, polar, sampleStride, sane,
  seeded, segmentDelta, segmentFill, slipStep, speedFrac, splitSpeed, zoneFills,
} from '../src/ui/hud/partsBLogic';

describe('minimap transform', () => {
  const layout = createTestLayout();
  const spline = new TrackSpline(layout.branches);
  const b = newBounds();
  for (let i = 0; i < spline.branchCount; i++) for (const n of spline.samples(i)) growBounds(b, n.x, n.z);

  it('fits the whole course inside the padded plate with a uniform scale', () => {
    const f = fitBounds(b, 196, 196, 14);
    for (let i = 0; i < spline.branchCount; i++) {
      for (const n of spline.samples(i)) {
        const x = plateX(f, n.x);
        const y = plateY(f, n.z);
        expect(x).toBeGreaterThanOrEqual(14 - 1e-6);
        expect(x).toBeLessThanOrEqual(196 - 14 + 1e-6);
        expect(y).toBeGreaterThanOrEqual(14 - 1e-6);
        expect(y).toBeLessThanOrEqual(196 - 14 + 1e-6);
      }
    }
  });

  it('is north-up: world -Z is up on the plate, +X is right', () => {
    const f = fitBounds(b, 196, 196, 14);
    expect(plateY(f, -500)).toBeLessThan(plateY(f, 0));
    expect(plateX(f, 10)).toBeGreaterThan(plateX(f, -10));
    // the limiting axis touches the padding exactly
    const touchesY = Math.abs(plateY(f, b.minZ) - 14) < 1e-6 && Math.abs(plateY(f, b.maxZ) - 182) < 1e-6;
    const touchesX = Math.abs(plateX(f, b.minX) - 14) < 1e-6 && Math.abs(plateX(f, b.maxX) - 182) < 1e-6;
    expect(touchesX || touchesY).toBe(true);
  });

  it('centres the short axis and survives degenerate bounds', () => {
    const f = fitBounds(b, 196, 196, 14);
    const mid = (plateX(f, b.minX) + plateX(f, b.maxX)) / 2;
    expect(mid).toBeCloseTo(98, 4);
    const empty = fitBounds(newBounds(), 100, 100, 10);
    expect(Number.isFinite(empty.scale)).toBe(true);
    const p = newBounds();
    growBounds(p, 5, 5);
    const one = fitBounds(p, 100, 100, 10);
    expect(Number.isFinite(one.scale) && one.scale > 0).toBe(true);
    expect(plateX(one, 5)).toBeCloseTo(50, 3);
  });

  it('chevron points up at yaw 0 and turns left (counter-clockwise on screen) for positive yaw', () => {
    expect(chevronAngle(0)).toBe(0);
    // screen heading of the boat for yaw: (-sin, -cos) in (x,y-down); canvas rotation phi gives (sin phi, -cos phi)
    for (const yaw of [0.4, 1.2, -0.9, 2.5]) {
      const phi = chevronAngle(yaw);
      expect(Math.sin(phi)).toBeCloseTo(-Math.sin(yaw), 9);
      expect(-Math.cos(phi)).toBeCloseTo(-Math.cos(yaw), 9);
    }
  });

  it('matches the fixture heading convention on the real spline', () => {
    const q = spline.sampleAt(0, 520, 0, createTrackSample());
    const yaw = Math.atan2(-q.tx, -q.tz);
    const phi = chevronAngle(yaw);
    // the rotated "up" vector must equal the screen-space tangent (tx, tz)
    const h = Math.hypot(q.tx, q.tz);
    expect(Math.sin(phi)).toBeCloseTo(q.tx / h, 6);
    expect(-Math.cos(phi)).toBeCloseTo(q.tz / h, 6);
  });

  it('decimates dense samples by pixel spacing', () => {
    expect(sampleStride(700, 2100, 0.2, 1.6)).toBe(2);
    expect(sampleStride(700, 2100, 5, 1.6)).toBe(1);
    expect(sampleStride(1, 100, 1, 2)).toBe(1);
  });
});

describe('minimap redraw gating', () => {
  it('starts dirty, clean after commit, and ignores sub-threshold drift', () => {
    const g = new DotGate(4, 0.6, 0.05);
    expect(g.dirty).toBe(true);
    for (let i = 0; i < 4; i++) g.set(i, 10 + i, 20, true);
    g.setAngle(0.2);
    g.commit();
    expect(g.dirty).toBe(false);
    for (let i = 0; i < 4; i++) g.set(i, 10 + i + 0.3, 20 - 0.3, true);
    g.setAngle(0.22);
    expect(g.dirty).toBe(false);
  });

  it('flags movement above the threshold, activity toggles and rotation', () => {
    const g = new DotGate(3, 0.6, 0.05);
    for (let i = 0; i < 3; i++) g.set(i, 5, 5, i < 2);
    g.commit();
    g.set(0, 5.7, 5, true);
    expect(g.dirty).toBe(true);
    g.commit();
    g.set(2, 5, 5, true); // inactive -> active
    expect(g.dirty).toBe(true);
    g.commit();
    g.set(1, 5, 5, false); // active -> inactive
    expect(g.dirty).toBe(true);
    g.commit();
    g.setAngle(0.2);
    expect(g.dirty).toBe(true);
    g.commit();
    g.setAngle(0.21);
    expect(g.dirty).toBe(false);
  });

  it('does not flag movement of inactive dots and can be invalidated', () => {
    const g = new DotGate(2, 0.6, 0.05);
    g.set(0, 1, 1, true);
    g.set(1, 50, 50, false);
    g.setAngle(0);
    g.commit();
    g.set(1, 90, 10, false);
    expect(g.dirty).toBe(false);
    g.invalidate();
    expect(g.dirty).toBe(true);
  });

  it('measures drift from the LAST DRAWN position, so slow motion still redraws eventually', () => {
    const g = new DotGate(1, 0.6, 0.05);
    g.set(0, 0, 0, true);
    g.setAngle(0);
    g.commit();
    let redraws = 0;
    for (let f = 1; f <= 300; f++) {
      g.set(0, f * 0.1, 0, true); // 0.1 px per frame
      g.setAngle(0);
      if (g.dirty) { redraws++; g.commit(); }
    }
    expect(redraws).toBeGreaterThan(40); // roughly every 0.6-0.7 px of drift: 30 px / ~0.65 = ~46
    expect(redraws).toBeLessThan(52);
  });
});

describe('speed arc maths', () => {
  it('scales the dial to Overdrive ceiling + 5%', () => {
    expect(dialMaxKt(200)).toBeCloseTo(210, 6);
    expect(speedFrac(0, 206)).toBe(0);
    expect(speedFrac(206 * 1.05, 206)).toBe(1);
    expect(speedFrac(500, 206)).toBe(1);
    expect(speedFrac(-20, 206)).toBe(0);
  });

  it('places the natural top speed inside the arc and angles run over the top', () => {
    const b = baseFrac(152, 206);
    expect(b).toBeGreaterThan(0.6);
    expect(b).toBeLessThan(0.8);
    expect(dialAngle(0)).toBe(DIAL_START_DEG);
    expect(dialAngle(1)).toBe(DIAL_START_DEG + DIAL_SWEEP_DEG);
    expect(dialAngle(0.5)).toBe(270); // 12 o'clock
    expect(baseFrac(10_000, 200)).toBeLessThan(1);
    expect(baseFrac(0, 200)).toBeGreaterThan(0);
  });

  it('splits fill between the cool zone and the overspeed zone', () => {
    const z0 = zoneFills(76, 152, 206);
    expect(z0.hot).toBe(0);
    expect(z0.cool).toBeGreaterThan(0.3);
    const z1 = zoneFills(152, 152, 206);
    expect(z1.cool).toBeCloseTo(1, 6);
    expect(z1.hot).toBe(0);
    const z2 = zoneFills(217, 152, 206);
    expect(z2.cool).toBe(1);
    expect(z2.hot).toBeCloseTo(1, 6);
    const z3 = zoneFills(185, 152, 206);
    expect(z3.hot).toBeGreaterThan(0);
    expect(z3.hot).toBeLessThan(1);
  });

  it('polar/arcPath place points clockwise on screen (y down)', () => {
    const p = polar(100, 100, 50, 90);
    expect(p.x).toBeCloseTo(100, 6);
    expect(p.y).toBeCloseTo(150, 6);
    const top = polar(100, 100, 50, 270);
    expect(top.y).toBeCloseTo(50, 6);
    expect(arcPath(100, 100, 50, 150, 390)).toMatch(/^M[\d. -]+A50 50 0 1 1 [\d. -]+$/);
    expect(arcPath(100, 100, 50, 0, 90)).toContain(' 0 0 1 ');
  });

  it('formats the readout as three fixed characters with dimmed leading zeros', () => {
    expect(splitSpeed(148.4)).toEqual({ lead: '', val: '148' });
    expect(splitSpeed(88)).toEqual({ lead: '0', val: '88' });
    expect(splitSpeed(5.2)).toEqual({ lead: '00', val: '5' });
    expect(splitSpeed(0)).toEqual({ lead: '00', val: '0' });
    expect(splitSpeed(-12)).toEqual({ lead: '00', val: '0' });
    expect(displayKt(1234)).toBe(999);
    for (const kt of [0, 9, 10, 99, 100, 217, 999]) {
      const s = splitSpeed(kt);
      expect(s.lead.length + s.val.length).toBe(3);
    }
  });

  it('builds a tick scale with majors every 50 kt', () => {
    const t = buildTicks(206);
    expect(t[0]!.kt).toBe(0);
    expect(t[0]!.major).toBe(true);
    expect(t.filter((x) => x.major).map((x) => x.kt)).toEqual([0, 50, 100, 150, 200]);
    expect(t[t.length - 1]!.kt).toBeLessThanOrEqual(dialMaxKt(206));
    for (let i = 1; i < t.length; i++) expect(t[i]!.deg).toBeGreaterThan(t[i - 1]!.deg);
  });
});

describe('non-finite model values', () => {
  it('fin / sane never let NaN or Infinity through', () => {
    expect(fin(Number.NaN, 3)).toBe(3);
    expect(fin(Number.POSITIVE_INFINITY, 7)).toBe(7);
    expect(fin(-Infinity)).toBe(0);
    expect(fin(4.5)).toBe(4.5);
    expect(sane(Number.NaN, 1, 1000, 140)).toBe(140);
    expect(sane(Number.POSITIVE_INFINITY, 1, 1000, 140)).toBe(1000);
    expect(sane(-5, 1, 1000, 140)).toBe(1);
    expect(sane(Number.NaN, 1, 1000, 5000)).toBe(1000);
  });

  it('buildTicks terminates and stays small for NaN, Infinity and absurd ceilings', () => {
    for (const od of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e5, 1e12, -50, 0]) {
      const t = buildTicks(od);
      expect(t.length).toBeGreaterThan(0);
      expect(t.length).toBeLessThanOrEqual(MAX_DIAL_KT / 10 + 1);
      for (const k of t) {
        expect(Number.isFinite(k.deg)).toBe(true);
        expect(Number.isFinite(k.kt)).toBe(true);
      }
    }
    expect(buildTicks(Number.POSITIVE_INFINITY).length).toBe(101);
    expect(buildTicks(206).length).toBe(22); // 0..210 kt every 10
  });

  it('dial scale helpers stay finite', () => {
    for (const od of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 1e9]) {
      expect(Number.isFinite(dialMaxKt(od))).toBe(true);
      expect(dialMaxKt(od)).toBeGreaterThanOrEqual(1);
      expect(dialMaxKt(od)).toBeLessThanOrEqual(MAX_DIAL_KT);
      expect(Number.isFinite(baseFrac(Number.NaN, od))).toBe(true);
      expect(Number.isFinite(speedFrac(Number.NaN, od))).toBe(true);
      const z = zoneFills(Number.POSITIVE_INFINITY, Number.NaN, od);
      expect(Number.isFinite(z.cool) && Number.isFinite(z.hot)).toBe(true);
    }
  });

  it('arcPath of finite inputs never contains NaN', () => {
    expect(arcPath(120, 120, 94, dialAngle(0), dialAngle(baseFrac(Number.NaN, Number.NaN)))).not.toMatch(/NaN|Infinity/);
  });
});

describe('minimap hazards', () => {
  it('shows always-on hazards in every mode and everything in the gauntlet, never detonated ones', () => {
    expect(hazardShown(true, 'arcade', null, 0)).toBe(true);
    expect(hazardShown(undefined, 'arcade', null, 0)).toBe(false);
    expect(hazardShown(false, 'slalom', null, 0)).toBe(false);
    expect(hazardShown(undefined, 'gauntlet', null, 0)).toBe(true);
    const dead = new Uint8Array(4);
    dead[2] = 1;
    expect(hazardShown(undefined, 'gauntlet', dead, 1)).toBe(true);
    expect(hazardShown(undefined, 'gauntlet', dead, 2)).toBe(false);
    expect(hazardShown(true, 'arcade', dead, 2)).toBe(false);
    expect(hazardShown(true, 'arcade', dead, 9)).toBe(true); // out-of-range index: nothing marked dead
  });

  it('keeps hazard indexes aligned with layout.hazards', () => {
    const layout = createTestLayout();
    const dead = new Uint8Array(layout.hazards.length);
    const shown = (mode: string): number[] => layout.hazards.map((h, i) => (hazardShown(h.always, mode, dead, i) ? i : -1)).filter((i) => i >= 0);
    expect(shown('gauntlet')).toEqual([0, 1, 2]);
    dead[1] = 1; // bus 'explode' other=1
    expect(shown('gauntlet')).toEqual([0, 2]);
    expect(shown('arcade')).toEqual([]);
  });
});

describe('robustness', () => {
  it('collapses NaN / infinities from the sim instead of leaking them into the DOM', () => {
    expect(splitSpeed(Number.NaN)).toEqual({ lead: '00', val: '0' });
    expect(displayKt(Number.POSITIVE_INFINITY)).toBe(999);
    expect(speedFrac(Number.NaN, 200)).toBe(0);
    expect(segmentFill(Number.NaN, 3)).toBe(0);
    expect(fmtFuel(Number.NaN)).toBe('0.0s');
    expect(fuelStep(Number.NaN)).toBe(0);
    expect(zoneFills(Number.NaN, 150, 200)).toEqual({ cool: 0, hot: 0 });
  });
});

describe('boost bar maths', () => {
  it('fills whole segments then a partial one, in 1/20 steps', () => {
    expect(BOOST_SEGMENTS).toBe(12);
    const fuel = 7.4;
    const fills = Array.from({ length: BOOST_SEGMENTS }, (_, i) => segmentFill(fuel, i));
    expect(fills.slice(0, 7).every((v) => v === 20)).toBe(true);
    expect(fills[7]).toBe(8); // 0.4 of a segment
    expect(fills.slice(8).every((v) => v === 0)).toBe(true);
    expect(segmentFill(12, 11)).toBe(20);
    expect(segmentFill(99, 11)).toBe(20);
    expect(segmentFill(-3, 0)).toBe(0);
    // total lit amount reproduces the tank to within one quantisation step
    const total = fills.reduce((a, b) => a + b, 0) / 20;
    expect(Math.abs(total - fuel)).toBeLessThan(0.051);
  });

  it('quantises fuel for change detection', () => {
    expect(fuelStep(7.4)).toBe(fuelStep(7.41));
    expect(fuelStep(7.4)).not.toBe(fuelStep(7.46));
    expect(fuelStep(20)).toBe(240);
    expect(fuelStep(-1)).toBe(0);
  });

  it('shifts blue -> amber -> crimson-orange near full or while Overdrive burns', () => {
    expect(fuelTone(3, false)).toBe(0);
    expect(fuelTone(7.9, false)).toBe(0);
    expect(fuelTone(8, false)).toBe(1);
    expect(fuelTone(10.4, false)).toBe(1);
    expect(fuelTone(10.5, false)).toBe(2);
    expect(fuelTone(12, false)).toBe(2);
    expect(fuelTone(2, true)).toBe(2);
  });

  it('has Overdrive ready above 0.2 s and a Surge Vault allowed from the 0.5 s minimum (spec 2.4), not the 0.8 s cost', () => {
    expect(READY_FUEL).toBe(0.2);
    expect(VAULT_FUEL).toBe(0.5);
    expect(boostReadiness(0)).toBe(0);
    expect(boostReadiness(0.2)).toBe(0);
    expect(boostReadiness(0.21)).toBe(1);
    expect(boostReadiness(0.49)).toBe(1);
    expect(boostReadiness(0.5)).toBe(2);
    expect(boostReadiness(0.65)).toBe(2); // between the minimum and the cost the vault is still allowed
    expect(boostReadiness(0.8)).toBe(2);
    expect(boostReadiness(12)).toBe(2);
  });

  it('formats seconds with one decimal and clamps to the tank', () => {
    expect(fmtFuel(7.43)).toBe('7.4s');
    expect(fmtFuel(0)).toBe('0.0s');
    expect(fmtFuel(15)).toBe('12.0s');
    expect(fmtFuel(-1)).toBe('0.0s');
  });
});

describe('mode panel logic', () => {
  it('chooses the best medal still on pace, else OVER PAR', () => {
    expect(medalPace(40, 62, 68, 78)).toBe(PACE_GOLD);
    expect(medalPace(62, 62, 68, 78)).toBe(PACE_GOLD);
    expect(medalPace(62.001, 62, 68, 78)).toBe(PACE_SILVER);
    expect(medalPace(68.5, 62, 68, 78)).toBe(PACE_BRONZE);
    expect(medalPace(78.001, 62, 68, 78)).toBe(PACE_OVER);
    expect(medalPace(0, 62, 68, 78)).toBe(PACE_GOLD);
  });

  it('treats a missing par (0) as lost and handles all-missing', () => {
    expect(medalPace(10, 0, 68, 78)).toBe(PACE_SILVER);
    expect(medalPace(10, 0, 0, 78)).toBe(PACE_BRONZE);
    expect(medalPace(10, 0, 0, 0)).toBe(PACE_OVER);
  });

  it('uses race time plus penalties for the pace check', () => {
    const total = 58;
    expect(medalPace(total, 62, 68, 78)).toBe(PACE_GOLD);
    expect(medalPace(total + 5, 62, 68, 78)).toBe(PACE_SILVER); // two missed rings push gold out of reach
  });

  it('combo glow gets hotter in tiers', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 9, 10, 25].map(comboHeat)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it('computes the progress segments that flip between two ring counts', () => {
    expect(segmentDelta(16, 17, 30)).toEqual({ from: 16, to: 17, lit: true });
    expect(segmentDelta(17, 0, 30)).toEqual({ from: 0, to: 17, lit: false });
    expect(segmentDelta(0, 99, 30)).toEqual({ from: 0, to: 30, lit: true });
    expect(segmentDelta(5, 5, 30)).toEqual({ from: 5, to: 5, lit: true });
  });
});

describe('edge fx helpers', () => {
  it('quantises slipstream to SLIP_STEPS (1/20) levels, clamps and is NaN-safe', () => {
    expect(SLIP_STEPS).toBe(20);
    expect(slipStep(0)).toBe(0);
    expect(slipStep(1)).toBe(20);
    expect(slipStep(1.7)).toBe(20);
    expect(slipStep(-1)).toBe(0);
    expect(slipStep(Number.NaN)).toBe(0);
    expect(slipStep(0.55)).toBe(slipStep(0.56));
    expect(slipStep(0.02)).toBe(0); // below the first level the effect stays fully off
  });

  it('seeded sequence is deterministic and in [0,1)', () => {
    const a = seeded(7);
    const b = seeded(7);
    for (let i = 0; i < 50; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
