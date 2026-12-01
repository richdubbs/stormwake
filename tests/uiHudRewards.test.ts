/**
 * The real CalloutFeed and EdgeFx parts, fed by real simulation events (spec 10.2 callout feed). A Clean Skim is
 * told by its banner only: no landing washes the screen edges. There is no DOM library in this project, so a tiny
 * stand-in implements the few calls the parts make.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/EventBus';
import { MAX_FUEL, type HudModel } from '../src/core/types';
import { createFlatLayout, createRig, FLAT_WAVES } from '../src/physics/testing';
import { createCalloutFeed } from '../src/ui/hud/CalloutFeed';
import { createEdgeFx } from '../src/ui/hud/EdgeFx';
import { HEADLINE_QUIET, MINOR_BANNERS, MINOR_BANNER_SPACING, RewardBanners } from '../src/ui/hud/partsALogic';
import { tripPickupBanner } from '../src/ui/trip/logic';
import type { HudPart, UIContext } from '../src/ui/types';

// ───────────────────────────── a stand-in DOM ─────────────────────────────

class FakeText { constructor(public data: string) {} }
class FakeElement {
  readonly children: Array<FakeElement | FakeText> = [];
  readonly attrs = new Map<string, string>();
  private readonly classes = new Set<string>();
  readonly style = { setProperty: (_k: string, _v: string): void => undefined };
  readonly offsetWidth = 0;
  readonly classList = {
    add: (c: string): void => { this.classes.add(c); },
    remove: (c: string): void => { this.classes.delete(c); },
    contains: (c: string): boolean => this.classes.has(c),
    toggle: (c: string, on?: boolean): boolean => {
      const want = on ?? !this.classes.has(c);
      if (want) this.classes.add(c); else this.classes.delete(c);
      return want;
    },
  };
  set textContent(v: string) { this.children.length = 0; this.children.push(new FakeText(v)); }
  get textContent(): string {
    return this.children.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join('');
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
    if (k === 'class') for (const c of v.split(/\s+/)) this.classes.add(c);
  }
  appendChild(c: FakeElement | FakeText): void { this.children.push(c); }
  addEventListener(): void {}
  remove(): void {}
  /** Every descendant (and this element) carrying a class. */
  all(cls: string): FakeElement[] {
    const out: FakeElement[] = this.classes.has(cls) ? [this] : [];
    for (const c of this.children) if (c instanceof FakeElement) out.push(...c.all(cls));
    return out;
  }
}

beforeAll(() => {
  vi.stubGlobal('document', {
    createElement: () => new FakeElement(),
    createElementNS: () => new FakeElement(),
    createTextNode: (s: string) => new FakeText(s),
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

// ───────────────────────────── harness ─────────────────────────────

const MODEL = { lapCount: 3, slipstream: 0 } as unknown as HudModel;

function hud(bus: EventBus) {
  const ctx = { bus, addStyle: () => undefined } as unknown as UIContext;
  const feed: HudPart = createCalloutFeed(ctx);
  const edge: HudPart = createEdgeFx(ctx);
  const root = feed.el as unknown as FakeElement;
  const fx = edge.el as unknown as FakeElement;
  feed.start(null as never, null as never, 'arcade');
  edge.start(null as never, null as never, 'arcade');
  /** Let queued banners reach the screen (2 per frame) and age them by `seconds`. */
  const run = (seconds = 0.05): void => {
    for (let t = 0; t < seconds - 1e-9; t += 0.05) { feed.update(MODEL, 0.05); edge.update(MODEL, 0.05); }
  };
  const visible = (): string[] => root.all('hA-cb')
    .filter((n) => n.classList.contains('is-on'))
    .map((n) => n.all('hA-lt__o')[0]!.textContent);
  /** Screen-edge washes lit right now. */
  const washes = (): number => fx.all('hb-ef__f').filter((n) => n.classList.contains('is-on')).length;
  return { feed, edge, run, visible, washes };
}

const AT = { x: 0, y: 0, z: 0 };

// ───────────────────────────── trip courses: flash-safe washes ─────────────────────────────

describe('edge washes on a trip course', () => {
  const TRIP_LAYOUT = { trip: { zones: [], speedUnit: 'mph' } } as never;
  const setup = (accept: boolean) => {
    const bus = new EventBus();
    const ctx = { bus, addStyle: () => undefined } as unknown as UIContext;
    const asked: number[] = [];
    const source = { bands: [], status: () => ({ source: 'builtin' as const, muted: false }),
      requestHudFlash: (s: number) => { asked.push(s); return accept; } };
    const edge = createEdgeFx(ctx, source);
    const feed = createCalloutFeed(ctx);
    const fx = edge.el as unknown as FakeElement;
    const lit = (): number => fx.all('hb-ef__f').filter((n) => n.classList.contains('is-on')).length;
    const banners = (): string[] => {
      for (let i = 0; i < 4; i++) feed.update(MODEL, 0.05);
      return (feed.el as unknown as FakeElement).all('hA-cb')
        .filter((n) => n.classList.contains('is-on')).map((n) => n.all('hA-lt__o')[0]!.textContent);
    };
    return { bus, edge, feed, asked, lit, banners };
  };
  const pickupAndMiss = (bus: EventBus): void => {
    bus.emit('pickup', 0, 1, null, 0, 0);
    bus.emit('ring:miss', 0);
    bus.emit('collide:wall', 0, 1);
  };

  it('asks the flash governor before every wash, and a refusal drops only the wash', () => {
    const h = setup(false);
    h.edge.start(TRIP_LAYOUT, null as never, 'arcade');
    h.feed.start(TRIP_LAYOUT, null as never, 'arcade');
    pickupAndMiss(h.bus);
    expect(h.asked.length).toBe(3);
    expect(h.lit()).toBe(0);
    expect(h.banners()).toContain('RED BOOST POD'); // the text still says what happened
  });

  it('shows the wash the governor accepts, and names the three boost pickups', () => {
    const h = setup(true);
    h.edge.start(TRIP_LAYOUT, null as never, 'arcade');
    h.feed.start(TRIP_LAYOUT, null as never, 'arcade');
    pickupAndMiss(h.bus);
    expect(h.lit()).toBe(3);
    expect([0, 1, 2].map((k) => tripPickupBanner(k).text)).toEqual(['BLUE BOOST POD', 'RED BOOST POD', 'APEX GOLD CORE']);
  });

  it('draws no wash on a trip course when the app gave no governor', () => {
    const bus = new EventBus();
    const edge = createEdgeFx({ bus, addStyle: () => undefined } as unknown as UIContext);
    edge.start(TRIP_LAYOUT, null as never, 'arcade');
    pickupAndMiss(bus);
    expect((edge.el as unknown as FakeElement).all('hb-ef__f').some((n) => n.classList.contains('is-on'))).toBe(false);
  });

  it('leaves the other courses alone: no governor, the same washes, no pickup banner', () => {
    const h = setup(false);
    h.edge.start({} as never, null as never, 'arcade');
    h.feed.start({} as never, null as never, 'arcade');
    pickupAndMiss(h.bus);
    expect(h.asked).toEqual([]);
    expect(h.lit()).toBe(3);
    expect(h.banners()).toEqual([]);
  });
});

// ───────────────────────────── real simulation ─────────────────────────────

describe('reward banners from the real simulation', () => {
  it('igniting Overdrive shows OVERDRIVE!, and feathering the button does not repeat it inside its gap', { timeout: 60000 }, () => {
    const rig = createRig({ layout: createFlatLayout(16000, 90), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const h = hud(rig.bus);
    let ignitions = 0;
    rig.bus.on('overdrive:on', (e) => { if (e.boat === 0) ignitions++; });
    const seen: number[] = [];
    let showing = false;
    rig.inputs[0]!.throttle = 1;
    for (let i = 0; i < 120 * 30; i++) {
      rig.boats[0]!.fuel = MAX_FUEL;
      rig.inputs[0]!.boost = i % 240 < 120; // press for a second, let go for a second: re-ignites every 2 s
      rig.run(1);
      if (i % 6 === 5) {
        h.run(0.05);
        const on = h.visible().includes('OVERDRIVE!');
        if (on && !showing) seen.push(i / 120);
        showing = on;
      }
    }
    expect(ignitions).toBe(15);
    expect(seen.length).toBe(2); // at 0 s and again at 26 s, the first ignition after the gap
    expect(seen[1]! - seen[0]!).toBeGreaterThanOrEqual(MINOR_BANNERS.overdrive.gap);
  });

  it('a Surge Vault landing shows one reward banner, and puts no wash on the screen edges', { timeout: 60000 }, () => {
    const rig = createRig({ layout: createFlatLayout(16000, 90), waves: FLAT_WAVES, boats: ['valkyrie'] });
    const h = hud(rig.bus);
    const lands: { grade: number; refund: number }[] = [];
    let megaAir = false;
    rig.bus.on('megaair', (e) => { if (e.boat === 0) megaAir = true; });
    rig.bus.on('land', (e) => { if (e.boat === 0) lands.push({ grade: e.value, refund: e.other }); });
    rig.inputs[0]!.throttle = 1;
    rig.run(120 * 12);
    rig.boats[0]!.fuel = MAX_FUEL / 2;
    rig.inputs[0]!.jump = true;
    rig.run(42);
    rig.inputs[0]!.jump = false;
    for (let i = 0; i < 600 && lands.length === 0; i++) rig.run(1);
    expect(lands.length).toBeGreaterThan(0);
    h.run();
    const paidSkim = lands[0]!.grade === 0 && lands[0]!.refund >= 0;
    // from full speed this flight is also a Mega Air, which outranks the skim banner
    expect(h.visible().some((t) => t.startsWith('MEGA AIR'))).toBe(megaAir);
    expect(h.visible().some((t) => t.startsWith('CLEAN SKIM'))).toBe(paidSkim && !megaAir);
    expect(h.washes()).toBe(0);
  });
});

// ───────────────────────────── each reward event, with the signature the simulation uses ─────────────────────────────

describe('reward banners: every event, player only', () => {
  const cases: Array<[string, (bus: EventBus, boat: number) => void, string]> = [
    ['mega air', (b, i) => b.emit('megaair', i, 118.4, AT, 2.1), 'MEGA AIR — 118m!'],
    ['wake jump', (b, i) => b.emit('wakejump', i, 0, AT), 'WAKE JUMP!'],
    ['aegis smash (boat = attacker)', (b, i) => b.emit('aegis', i, 0.8, AT, 0, i === 0 ? 4 : 0), 'AEGIS SMASH!'],
    ['shortcut', (b, i) => b.emit('shortcut', i, 0, AT, 0, -1, 'Grotto Vault'), 'SHORTCUT DISCOVERED!'],
    ['double vault', (b, i) => b.emit('vault', i, 3, AT, 6), 'DOUBLE VAULT!'],
    ['overdrive', (b, i) => b.emit('overdrive:on', i, 0, AT), 'OVERDRIVE!'],
    ['clean skim with its refund', (b, i) => b.emit('land', i, 0, AT, 1.2, 0.5), 'CLEAN SKIM +0.5s'],
    ['clean skim, half refund', (b, i) => b.emit('land', i, 0, AT, 1.2, 0.25), 'CLEAN SKIM +0.25s'],
    ['clean skim that paid nothing', (b, i) => b.emit('land', i, 0, AT, 1.2, 0), 'CLEAN SKIM!'],
  ];
  for (const [name, emit, text] of cases) {
    it(name, () => {
      const bus = new EventBus();
      const h = hud(bus);
      emit(bus, 3); // a rival doing it (for aegis: ramming the player) puts nothing on the player's HUD
      h.run();
      expect(h.visible()).toEqual([]);
      emit(bus, 0);
      h.run();
      expect(h.visible()).toEqual([text]);
      expect(h.washes()).toBe(0);
    });
  }

  it('only a graded clean landing claims a Clean Skim: ungraded flights, heavy and nose-dive landings show nothing', () => {
    const bus = new EventBus();
    const h = hud(bus);
    bus.emit('land', 0, 0, AT, 0.45); // ungraded: 'other' keeps its default of -1
    bus.emit('land', 0, 1, AT, 1.2, 0); // heavy
    bus.emit('land', 0, 2, AT, 1.2, 0); // nose-dive
    h.run(0.2);
    expect(h.visible()).toEqual([]);
    bus.emit('land', 0, 0, AT, 1.2, 0.5);
    h.run();
    expect(h.visible()).toEqual(['CLEAN SKIM +0.5s']);
  });

  it('other vault styles are not banners', () => {
    const bus = new EventBus();
    const h = hud(bus);
    for (const style of [0, 1, 2, 4]) bus.emit('vault', 0, style, AT, 6);
    h.run(0.2);
    expect(h.visible()).toEqual([]);
  });

  it('wake jumps in quick succession announce once; a new race starts with every gap cleared', () => {
    const bus = new EventBus();
    const h = hud(bus);
    bus.emit('wakejump', 0, 0, AT);
    h.run(2); // the banner has gone again
    expect(h.visible()).toEqual([]);
    bus.emit('wakejump', 0, 0, AT);
    h.run();
    expect(h.visible()).toEqual([]);
    h.feed.start(null as never, null as never, 'arcade');
    bus.emit('wakejump', 0, 0, AT);
    h.run();
    expect(h.visible()).toEqual(['WAKE JUMP!']);
  });

  it('one landing shows one frequent reward, the higher ranked; a held one does not lose its next turn', () => {
    const bus = new EventBus();
    const h = hud(bus);
    bus.emit('megaair', 0, 120, AT, 2.1); // the simulation emits Mega Air, then the landing
    bus.emit('land', 0, 0, AT, 2.1, 0.5);
    h.run(0.2);
    expect(h.visible()).toEqual(['MEGA AIR — 120m!']);
    h.run(MINOR_BANNER_SPACING);
    bus.emit('land', 0, 0, AT, 1.2, 0.5);
    h.run();
    expect(h.visible()).toEqual(['CLEAN SKIM +0.5s']);
  });

  it('inside the shared spacing a higher rank gets through and a lower one waits', () => {
    const rewards = new RewardBanners();
    const at = (type: string, now: number, value = 0, other = -1) =>
      rewards.from({ type, boat: 0, value, other } as never, now)?.text ?? null;
    expect(at('overdrive:on', 0)).toBe('OVERDRIVE!');
    expect(at('wakejump', 1)).toBe('WAKE JUMP!');
    expect(at('land', 2, 0, 0)).toBe('CLEAN SKIM!');
    expect(at('megaair', 3, 90)).toBe('MEGA AIR — 90m!');
    expect(at('land', 4, 0, 0)).toBeNull();
    expect(at('megaair', 3 + MINOR_BANNERS.megaAir.gap - 0.1, 90)).toBeNull();
    expect(at('megaair', 3 + MINOR_BANNERS.megaAir.gap, 90)).toBe('MEGA AIR — 90m!');
  });

  it.each([
    ['an Aegis smash', (b: EventBus) => b.emit('aegis', 0, 0.8, AT, 0, 4), 'AEGIS SMASH!'],
    ['the final lap', (b: EventBus) => b.emit('finallap', 0), 'FINAL LAP'],
  ] as const)('%s keeps the frequent rewards off it for a moment, and never the other way round', (_n, emit, text) => {
    const bus = new EventBus();
    const h = hud(bus);
    bus.emit('overdrive:on', 0, 0, AT);
    emit(bus); // right behind a frequent one: it still shows
    bus.emit('megaair', 0, 120, AT, 2.1);
    h.run(0.2);
    expect(h.visible()).toContain(text);
    expect(h.visible().some((t) => t.startsWith('MEGA'))).toBe(false);
    bus.emit('aegis', 0, 0.8, AT, 0, 5);
    bus.emit('shortcut', 0, 0, AT, 0, -1, 'Grotto Vault');
    h.run(HEADLINE_QUIET + 0.1);
    bus.emit('megaair', 0, 130, AT, 2.1);
    h.run();
    expect(h.visible()).toContain('MEGA AIR — 130m!');
  });

  it('after the flag no frequent reward covers FINISH!', () => {
    const bus = new EventBus();
    const h = hud(bus);
    bus.emit('finish', 0);
    h.run(1);
    bus.emit('land', 0, 0, AT, 1.2, 0.5);
    bus.emit('wakejump', 0, 0, AT);
    h.run(0.2);
    expect(h.visible()).toEqual(['FINISH!']);
  });

  it.each([
    ['an ordinary course', {}],
    ['a trip course', { trip: { zones: [], speedUnit: 'mph' } }],
  ])('no landing, clean or not, lights a screen-edge wash on %s', (_name, layout) => {
    const bus = new EventBus();
    const asked: number[] = [];
    const source = { bands: [], status: () => ({ source: 'builtin' as const, muted: false }),
      requestHudFlash: (s: number) => { asked.push(s); return true; } };
    const edge = createEdgeFx({ bus, addStyle: () => undefined } as unknown as UIContext, source);
    edge.start(layout as never, null as never, 'arcade');
    const fx = edge.el as unknown as FakeElement;
    for (const grade of [0, 1, 2]) {
      bus.emit('land', 0, grade, AT, 1.2, 0.5);
      edge.update(MODEL, 0.05);
    }
    expect(fx.all('hb-ef__f').filter((n) => n.classList.contains('is-on'))).toEqual([]);
    expect(asked).toEqual([]);
    expect(fx.all('hb-ef__f')).toHaveLength(5); // the washes v0.1.0 had: ring miss, wall and the three canisters
  });

  it('dispose() unsubscribes everything', () => {
    const bus = new EventBus();
    const h = hud(bus);
    const count = (): number => {
      let n = 0;
      for (const list of (bus as unknown as { listeners: Map<string, unknown[]> }).listeners.values()) n += list.length;
      return n;
    };
    expect(count()).toBeGreaterThan(0);
    h.feed.dispose();
    h.edge.dispose();
    expect(count()).toBe(0);
  });
});
