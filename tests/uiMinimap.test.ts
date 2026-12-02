/**
 * The real Minimap fed by the real simulation: a blown-up fuel drum loses its diamond and gets it back when the
 * simulation puts the drum back, which no event announces. There is no DOM or canvas library in this project, so
 * small stand-ins implement the few calls the part makes.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createHudModel } from '../src/core/state';
import { createTrackSample, type EventMode } from '../src/core/types';
import { createFlatLayout, createRig, FLAT_WAVES, type Rig } from '../src/physics/testing';
import { createMinimap } from '../src/ui/hud/Minimap';
import { hudBStats } from '../src/ui/hud/partsBLogic';
import { MAP_CRIMSON } from '../src/ui/hud/partsBMapDraw';
import type { UIContext } from '../src/ui/types';

// ───────────────────────────── stand-ins ─────────────────────────────

/** A 2D context that only remembers how many hazard diamonds were filled since it was last cleared. */
function fakeContext(): { g: unknown; diamonds: () => number } {
  let diamonds = 0;
  const state: Record<string | symbol, unknown> = {};
  const gradient = { addColorStop: (): void => undefined };
  const g = new Proxy(state, {
    get(target, key) {
      if (key === 'clearRect') return (): void => { diamonds = 0; };
      if (key === 'fill') return (): void => { if (target.fillStyle === MAP_CRIMSON) diamonds++; };
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return key in target ? target[key] : (): void => undefined;
    },
  });
  return { g, diamonds: () => diamonds };
}

const contexts: Array<ReturnType<typeof fakeContext>> = [];

class FakeElement {
  readonly children: unknown[] = [];
  readonly style: Record<string, unknown> = {};
  readonly classList = { add: (): void => undefined, remove: (): void => undefined, toggle: (): void => undefined };
  width = 0;
  height = 0;
  textContent = '';
  private context: ReturnType<typeof fakeContext> | null = null;
  get firstChild(): unknown { return this.children[0] ?? null; }
  setAttribute(): void {}
  appendChild(c: unknown): void { this.children.push(c); }
  removeChild(c: unknown): void { this.children.splice(this.children.indexOf(c), 1); }
  remove(): void {}
  getContext(): unknown {
    if (!this.context) {
      this.context = fakeContext();
      contexts.push(this.context);
    }
    return this.context.g;
  }
}

beforeAll(() => {
  vi.stubGlobal('document', { createElement: () => new FakeElement(), createTextNode: (data: string) => ({ data }) });
  vi.stubGlobal('Path2D', class { moveTo(): void {} lineTo(): void {} closePath(): void {} });
});
afterAll(() => { vi.unstubAllGlobals(); });

// ───────────────────────────── harness ─────────────────────────────

const tmp = createTrackSample();
const eul = new THREE.Euler();

/** Put boat 0 on the main line at distance s, heading along it at `speed` m/s. */
function place(rig: Rig, s: number, speed: number): void {
  const b = rig.boats[0]!;
  rig.spline.sampleAt(0, s, 0, tmp);
  const h = Math.hypot(tmp.tx, tmp.tz);
  const yaw = Math.atan2(-tmp.tx / h, -tmp.tz / h);
  b.position.set(tmp.cx, tmp.y + 0.15, tmp.cz);
  b.prevPosition.copy(b.position);
  b.quaternion.setFromEuler(eul.set(0, yaw, 0, 'YXZ'));
  b.prevQuaternion.copy(b.quaternion);
  b.velocity.set(-Math.sin(yaw) * speed, 0, -Math.cos(yaw) * speed);
  b.angularVelocity.set(0, 0, 0);
  b.cursor.branch = 0;
  b.cursor.s = s;
  b.cursor.mainS = rig.spline.mainSAt(0, s);
  b.frozen = false;
  b.tumble = 0;
}

function setup(mode: EventMode) {
  const layout = {
    ...createFlatLayout(9000, 70),
    hazards: [{ branch: 0, s: 400, u: 0, kind: 'drum' as const, always: true }],
  };
  const rig = createRig({ layout, waves: FLAT_WAVES, boats: ['valkyrie'], mode });
  const ctx = {
    bus: rig.bus, addStyle: () => undefined, pixelScale: () => 1, onResize: () => () => undefined,
    settings: { secretsFound: () => [] as readonly string[] }, // the plate reads the profile's finds at the start of a race
  } as unknown as UIContext;
  contexts.length = 0;
  const minimap = createMinimap(ctx);
  const plate = contexts[0]!; // the static layer's canvas is the first one the part makes
  const model = createHudModel();
  model.mode = mode;
  model.hazardReadyAt = rig.sim.world.hazardReadyAt;
  minimap.start(rig.layout, rig.spline, mode);
  const frame = (): void => { model.simTime = rig.sim.time; minimap.update(model, 1 / 60); };

  /** Drive into the drum. Returns the sim time it went off. */
  const blowUp = (): number => {
    let at = -1;
    const off = rig.bus.on('explode', () => { at = rig.sim.time; });
    place(rig, 340, 50);
    rig.inputs[0]!.throttle = 0.5;
    for (let i = 0; i < 400 && at < 0; i++) rig.run(1);
    off();
    expect(at).toBeGreaterThanOrEqual(0);
    return at;
  };
  /** Hold the boat 500 m past the drum until sim time t, drawing a HUD frame every few ticks. */
  const waitPastUntil = (t: number): void => {
    place(rig, 900, 0);
    rig.boats[0]!.frozen = true;
    rig.inputs[0]!.throttle = 0;
    for (let i = 0; rig.sim.time < t; i++) {
      rig.run(1);
      if (i % 12 === 0) frame();
    }
    frame();
  };
  return { rig, plate, frame, blowUp, waitPastUntil };
}

// ───────────────────────────── tests ─────────────────────────────

describe('minimap fuel drums', () => {
  it('shows a respawned drum again, redrawing the plate once, and hides it when it goes off again', () => {
    const h = setup('arcade');
    h.frame();
    expect(h.plate.diamonds()).toBe(1);
    const first = h.blowUp();
    h.frame();
    expect(h.plate.diamonds()).toBe(0);

    h.waitPastUntil(first + 19);
    expect(h.plate.diamonds()).toBe(0); // not back yet
    const draws = hudBStats.minimapStatic;
    h.waitPastUntil(first + 23);
    expect(h.plate.diamonds()).toBe(1);
    expect(hudBStats.minimapStatic - draws).toBe(1); // once, not every frame

    h.blowUp();
    h.frame();
    expect(h.plate.diamonds()).toBe(0);
  });

  it('keeps a Gauntlet drum off the plate, because the simulation never brings it back', () => {
    const h = setup('gauntlet');
    h.frame();
    expect(h.plate.diamonds()).toBe(1);
    const at = h.blowUp();
    h.frame();
    h.waitPastUntil(at + 23);
    expect(h.plate.diamonds()).toBe(0);
  });
});
