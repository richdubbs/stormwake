/**
 * ONE READING FOR EVERY LOTUS SIGIL (docs/tracks/synesthesia-ride-design.md 5.1: "a lotus mark with N lit petals matching its
 * petal on the counter"). The nine rooms were built side by side; this holds them to the one convention of interiors/kit.ts:
 * ten petals, the first petal + 1 of them lit, counting from the top clockwise. A player who has read one mouth reads all of them.
 */
import { describe, expect, it } from 'vitest';
import { RIDE_AIR_EYE, RIDE_ROUTE_DEFS } from '../src/tracks/layouts/ride/routes';
import { sigilLit as grottoSigilLit, SIGIL_PETALS as GROTTO_PETALS } from '../src/tracks/scenery/synesthesia/interiors/grotto';
import { SIGIL_PETAL_COUNT, sigilLitCount, sigilPetalLit } from '../src/tracks/scenery/synesthesia/interiors/kit';
import { ORGAN_SIGIL_PETALS, organSigilLit } from '../src/tracks/scenery/synesthesia/interiors/organ';
import { COUNTER_PETALS } from '../src/tracks/scenery/synesthesia/ride/counter';

describe('the lotus sigil convention', () => {
  it('has ten petals, the same ten as the counter lotus in the lagoon', () => {
    expect(SIGIL_PETAL_COUNT).toBe(10);
    expect(COUNTER_PETALS).toBe(SIGIL_PETAL_COUNT);
    expect(GROTTO_PETALS).toBe(SIGIL_PETAL_COUNT);
    expect(ORGAN_SIGIL_PETALS).toBe(SIGIL_PETAL_COUNT);
  });

  it('lights petal + 1 petals for every route, from the top, clockwise', () => {
    for (const def of RIDE_ROUTE_DEFS) {
      const lit = sigilLitCount(def.petal);
      expect(lit, `${def.name}`).toBe(def.petal + 1);
      const flags = Array.from({ length: SIGIL_PETAL_COUNT }, (_, k) => sigilPetalLit(k, def.petal));
      expect(flags.filter(Boolean)).toHaveLength(lit);
      // the lit ones are the first ones: no gap, so the count is all a player has to read
      expect(flags.indexOf(false) === -1 ? SIGIL_PETAL_COUNT : flags.indexOf(false)).toBe(lit);
      expect(flags.slice(lit).every((f) => !f)).toBe(true);
    }
    expect(sigilLitCount(RIDE_AIR_EYE.petal)).toBe(SIGIL_PETAL_COUNT);
  });

  it('is the number of the route\'s letter: A is one lit petal, G is seven, I is nine', () => {
    for (const def of RIDE_ROUTE_DEFS) expect(sigilLitCount(def.petal), def.name).toBe(def.letter.charCodeAt(0) - 'A'.charCodeAt(0) + 1);
  });

  it('keeps no petal lit or dark outside the ring, and clamps a bad petal into 1..10', () => {
    expect(sigilPetalLit(-1, 5)).toBe(false);
    expect(sigilPetalLit(SIGIL_PETAL_COUNT, 9)).toBe(false);
    expect(sigilLitCount(-4)).toBe(1);
    expect(sigilLitCount(40)).toBe(SIGIL_PETAL_COUNT);
  });

  it('is what the rooms that wrote their own count say too (the Grotto and the Organ Pipes)', () => {
    for (let petal = 0; petal < SIGIL_PETAL_COUNT; petal++) {
      expect(grottoSigilLit(petal), `grotto petal ${petal}`).toBe(sigilLitCount(petal));
      expect(organSigilLit(petal), `organ petal ${petal}`).toBe(sigilLitCount(petal));
    }
  });
});
