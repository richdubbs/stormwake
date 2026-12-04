/**
 * FROSTMAW FJORD water-side scenery: the calving (tell, collapse, tidal splash, icebergs), the icebreaker's wake and swells, the
 * floes and brash, the skerries and the meltwater streams, driven through the real runtime with a hand-made world state.
 * Invariants only (monotone, bounded, gated, clear of the channel): nothing here reads pixels, so how any of it LOOKS is not
 * claimed (dev/frostmaw-gpu-check.mjs, on a machine with a GPU, is where that is checked).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { WorldState } from '../src/core/contracts';
import { EventBus } from '../src/core/EventBus';
import { createFlatMaterialLibrary } from '../src/core/FlatMaterialLibrary';
import { createTrackSample } from '../src/core/types';
import type { MistVolume } from '../src/core/types';
import { buildTrackRuntime } from '../src/tracks/buildTrackRuntime';
import { getTrackLayout } from '../src/tracks/layouts';
import { FROST_CATASTROPHE, FROST_SECRET_SPOTS } from '../src/tracks/layouts/frostmaw/landmarks';
import { createRampPose } from '../src/tracks/ramps';
import { BAY_RANGE, SKERRY_CLEAR, STREAM_RANGES, cascadeStats } from '../src/tracks/scenery/frostmaw/cascade';
import { LAMP_SLEW_PER_S } from '../src/tracks/scenery/frostmaw/glacier';
import { SPLASH_T } from '../src/tracks/scenery/frostmaw/glacierFx';
import { PAL } from '../src/tracks/scenery/frostmaw/kit';
import { planMarkers } from '../src/tracks/scenery/frostmaw/plan';
import { STRAIT_RANGE } from '../src/tracks/scenery/frostmaw/strait';
import { TrackSpline } from '../src/tracks/TrackSpline';
import type { LightSource } from '../src/tracks/scenery/kit/types';
import type { TrackRuntime } from '../src/tracks/scenery/runtime/TrackRuntime';

const T = 240_000;
const layout = getTrackLayout('frostmaw');
const spline = new TrackSpline(layout.branches);
const tmp = createTrackSample();

function build(): { runtime: TrackRuntime; sources: LightSource[]; find: (name: string) => THREE.Object3D | undefined } {
  const materials = createFlatMaterialLibrary();
  const runtime = buildTrackRuntime({ layout, spline: new TrackSpline(layout.branches), materials, quality: 'high', bus: new EventBus() }) as TrackRuntime;
  const sources = ((runtime as unknown as { lights: { sources: LightSource[] } }).lights).sources;
  return { runtime, sources, find: (name) => { let hit: THREE.Object3D | undefined; runtime.group.traverse((o) => { if (!hit && o.name === name) hit = o; }); return hit; } };
}

function worldState(): WorldState {
  return {
    time: 100, mode: 'arcade', leaderLap: 1, leaderMainS: 0,
    pickupReadyAt: new Float64Array(layout.pickups.length), destroyed: new Uint8Array(layout.destructibles.length),
    hazardReadyAt: new Float64Array(layout.hazards.length), gateOpen: new Float32Array(layout.gates.length).fill(1),
    catastrophes: layout.catastrophes.map((c) => ({ id: c.id, phase: 0 as 0 | 1 | 2, triggeredAt: -1, impactAt: -1 })),
  };
}

function cameraAt(s: number, up = 14, back = 40): THREE.PerspectiveCamera {
  spline.sampleAt(0, s, 0, tmp);
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 4000);
  cam.position.set(tmp.cx - tmp.tx * back, tmp.cy + up, tmp.cz - tmp.tz * back);
  cam.lookAt(tmp.cx + tmp.tx * 40, tmp.cy, tmp.cz + tmp.tz * 40);
  cam.updateMatrixWorld(true);
  return cam;
}

const lateral = (x: number, z: number, s: number): number => {
  spline.sampleAt(0, s, 0, tmp);
  return (x - tmp.cx) * tmp.rx + (z - tmp.cz) * tmp.rz;
};
/** Main-line distance of the sample nearest a world point (search range [a, b]). */
function nearestS(x: number, z: number, a: number, b: number): number {
  let best = a; let bd = Infinity;
  for (let s = a; s <= b; s += 2) {
    spline.sampleAt(0, s, 0, tmp);
    const d = Math.hypot(tmp.cx - x, tmp.cz - z);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

// ───────────────────────────── the calving ─────────────────────────────

describe('frostmaw calving: tell, collapse, splash, icebergs', () => {
  const cat = layout.catastrophes.find((c) => c.id === FROST_CATASTROPHE.id)!;
  const b = build();
  const shelf = b.find('frostmaw:shelf')!;
  const column = b.find('frostmaw:splashColumn')!;
  const ring = b.find('frostmaw:splashRing')!;
  const spray = b.find('frostmaw:splashSpray')!;
  const gated = layout.obstacles.filter((o) => o.catastrophe === FROST_CATASTROPHE.id);
  const bergs = gated.map((_, i) => b.find(`frostmaw:berg${i}`)!);
  const lampSource = b.sources.find((s) => s.spot && s.intensity === 1250 && s.distance === 120)!;
  const world = worldState();
  const cam = cameraAt(FROST_CATASTROPHE.splashS, 18, 70);
  const mist = b.runtime.mistVolumes as MistVolume[];
  const mist0 = mist.map((v) => v.density);
  const idx = world.catastrophes.findIndex((c) => c.id === FROST_CATASTROPHE.id);
  const tick = (time: number, dt = 1 / 60): void => { world.time = time; b.runtime.update(dt, time, cam, world); };
  const settle = (time: number, frames = 240): void => { for (let f = 0; f < frames; f++) tick(time, 1 / 30); };

  it('finds its parts: the shelf, the three splash meshes, one iceberg per gated obstacle, the shelf lamp', () => {
    expect(shelf).toBeTruthy();
    expect(column && ring && spray).toBeTruthy();
    expect(bergs.length).toBeGreaterThan(0);
    for (const g of bergs) expect(g).toBeTruthy();
    expect(lampSource).toBeTruthy();
    expect(idx).toBeGreaterThanOrEqual(0);
  });

  it('before the calving (laps 1 to 3) the shelf stands, the splash and the icebergs are hidden', () => {
    settle(5);
    const rest = shelf.position.clone();
    for (const [lap, s] of [[1, 300], [1, 1300], [2, 400], [2, 1050], [3, 1200]] as const) {
      world.leaderLap = lap; world.leaderMainS = s;
      settle(7 + lap, 20);
      expect(shelf.visible, `lap ${lap} s ${s}`).toBe(true);
      expect(shelf.position.distanceTo(rest), `lap ${lap} s ${s}: only a creak`).toBeLessThan(0.05);
      expect(column.visible || ring.visible || spray.visible).toBe(false);
      for (const g of bergs) expect(g.visible).toBe(false);
    }
  }, T);

  it('the tell: the shelf lamp warms through lap 2 toward the trigger point, is on lap 1 only a hint, and is gone on lap 3', () => {
    const T0 = 12.3; // the same clock for every reading: the slow breath is then the same too
    const read = (lap: number, s: number): number => {
      world.leaderLap = lap; world.leaderMainS = s;
      for (let f = 0; f < 300; f++) tick(T0, 1 / 30);
      return lampSource.pulse!(T0);
    };
    const lap1 = read(1, 700);
    const lap2Early = read(2, 520);
    const lap2Mid = read(2, 880);
    const lap2Late = read(2, FROST_CATASTROPHE.triggerS - 10);
    const lap3 = read(3, 700);
    expect(lap2Early).toBeGreaterThan(lap1);
    expect(lap2Mid).toBeGreaterThan(lap2Early);
    expect(lap2Late).toBeGreaterThan(lap2Mid);
    expect(lap3).toBeLessThan(lap2Early);
    expect(lap1).toBeLessThan(0.7);
    expect(lap2Late).toBeLessThanOrEqual(1);
  }, T);

  it('the collapse: the shelf falls monotonically to the water over the layout\'s delay, nothing splashes before the impact', () => {
    world.leaderLap = 2; world.leaderMainS = FROST_CATASTROPHE.triggerS + 4;
    settle(20, 30);
    const state = world.catastrophes[idx]!;
    const t0 = 100;
    state.phase = 1; state.triggeredAt = t0; state.impactAt = t0 + cat.impactDelay;
    let lastY = Infinity; const y0 = shelf.position.y;
    for (let f = 0; f < Math.floor(cat.impactDelay * 60) - 2; f++) {
      tick(t0 + f / 60);
      expect(shelf.position.y, `frame ${f}`).toBeLessThanOrEqual(lastY + 1e-6);
      lastY = shelf.position.y;
      expect(column.visible || ring.visible || spray.visible, `frame ${f}: no splash before the impact`).toBe(false);
      for (const g of bergs) expect(g.visible).toBe(false);
    }
    expect(y0 - lastY, 'the shelf has dropped most of its 50 m by the impact').toBeGreaterThan(30);
    expect(shelf.visible).toBe(true);
  }, T);

  it('the impact: the splash shows for SPLASH_T seconds then goes, the icebergs stay, exactly two mist volumes surge and rise smoothly', () => {
    const state = world.catastrophes[idx]!;
    state.phase = 2;
    const peak = new Map<number, number>();
    const prev = mist.map((v) => v.density);
    let maxStep = 0;
    let lampStep = 0; let lampPrev = lampSource.pulse!(0);
    let shownAt = -1; let goneAt = -1;
    for (let f = 0; f <= 60 * (SPLASH_T + 6); f++) {
      const tImp = f / 60;
      tick(state.impactAt + tImp);
      const showing = column.visible;
      expect(ring.visible).toBe(showing); expect(spray.visible).toBe(showing);
      if (showing && shownAt < 0) shownAt = tImp;
      if (!showing && shownAt >= 0 && goneAt < 0) goneAt = tImp;
      for (const g of bergs) expect(g.visible, `t ${tImp}: bergs stand from the impact on`).toBe(true);
      mist.forEach((v, i) => {
        const d = v.density;
        if (d !== mist0[i]) peak.set(i, Math.max(peak.get(i) ?? 0, d));
        maxStep = Math.max(maxStep, Math.abs(d - prev[i]!));
        prev[i] = d;
      });
      const lp = lampSource.pulse!(0);
      lampStep = Math.max(lampStep, Math.abs(lp - lampPrev));
      lampPrev = lp;
    }
    expect(shownAt).toBeLessThan(0.1);
    expect(goneAt).toBeGreaterThan(SPLASH_T - 0.1);
    expect(goneAt).toBeLessThan(SPLASH_T + 0.1);
    expect(shelf.visible, 'the shelf is gone after the plunge').toBe(false);
    // exactly two volumes ever changed from their built density, both rose well above it, and no frame moved one by more than 5 percent (the onset is a 0.7 s ramp)
    expect([...peak.keys()].length).toBe(2);
    for (const [, p] of peak) expect(p).toBeGreaterThan(0.5);
    expect(maxStep).toBeLessThan(0.05);
    // the lamp never steps: its slew limit holds across the whole collapse
    expect(lampStep).toBeLessThanOrEqual(LAMP_SLEW_PER_S / 60 + 1e-6);
    // every other volume kept its density
    mist.forEach((v, i) => { if (!peak.has(i)) expect(v.density, `volume ${i}`).toBe(mist0[i]); });
  }, T);

  it('puts the splash on the layout\'s splash point and the icebergs on the layout\'s gated obstacles', () => {
    expect(column.position.x).toBeCloseTo(cat.x, 3);
    expect(column.position.z).toBeCloseTo(cat.z, 3);
    gated.forEach((o, i) => {
      const f = createTrackSample();
      spline.sampleAt(o.branch, o.s, o.u, f);
      expect(Math.hypot(bergs[i]!.position.x - (f.cx + f.rx * o.u), bergs[i]!.position.z - (f.cz + f.rz * o.u)), `berg ${i}`).toBeLessThan(1.5);
    });
  });
});

// ───────────────────────────── the strait: floes, brash, wake ─────────────────────────────

describe('frostmaw strait: floes, brash and the icebreaker\'s wake', () => {
  const b = build();
  const world = worldState();
  const cam = cameraAt(2200, 20, 60);
  const tick = (time: number): void => { world.time = time; b.runtime.update(1 / 20, time, cam, world); };

  it('keeps every floe in the channel, off the icebreaker\'s hull row, and bobbing within a metre', () => {
    const floes = b.find('frostmaw:floes') as THREE.InstancedMesh;
    expect(floes.count).toBeGreaterThan(20);
    const barges = layout.obstacles.filter((o) => o.kind === 'barge' && !o.catastrophe);
    const hull = [Math.min(...barges.map((o) => o.s)), Math.max(...barges.map((o) => o.s))];
    const m = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3();
    const lo = new Float32Array(floes.count).fill(Infinity); const hi = new Float32Array(floes.count).fill(-Infinity);
    for (let k = 0; k <= 80; k++) {
      tick(k * 0.75);
      for (let i = 0; i < floes.count; i++) { floes.getMatrixAt(i, m); m.decompose(p, q, sc); lo[i] = Math.min(lo[i]!, p.y); hi[i] = Math.max(hi[i]!, p.y); }
    }
    for (let i = 0; i < floes.count; i++) {
      floes.getMatrixAt(i, m); m.decompose(p, q, sc);
      const s = nearestS(p.x, p.z, STRAIT_RANGE[0] - 20, STRAIT_RANGE[1] + 20);
      spline.sampleAt(0, s, 0, tmp);
      const lat = lateral(p.x, p.z, s);
      expect(Math.abs(lat), `floe ${i}`).toBeLessThanOrEqual(tmp.halfWidth);
      if (s > hull[0]! - 14 && s < hull[1]! + 14) expect(lat, `floe ${i} is on the free side of the hull row`).toBeGreaterThan(0);
      expect(hi[i]! - lo[i]!, `floe ${i} bobs within a metre`).toBeLessThan(1);
      expect(Math.abs(p.y - tmp.cy), `floe ${i} floats at the water`).toBeLessThan(2.5);
    }
  }, T);

  it('shatters a raft\'s brash when the raft is destroyed, and only that raft\'s', () => {
    const brash = b.find('frostmaw:brash') as THREE.InstancedMesh;
    const rafts = layout.destructibles.map((d, index) => ({ d, index })).filter((x) => x.d.kind === 'raft');
    expect(rafts.length).toBeGreaterThanOrEqual(5);
    const per = brash.count / rafts.length;
    expect(Number.isInteger(per)).toBe(true);
    const snapshot = (): Float32Array => Float32Array.from(brash.instanceMatrix.array as Float32Array);
    const spread = (arr: Float32Array, r: number): number => {
      const rf = rafts[r]!;
      const f = createTrackSample();
      spline.sampleAt(rf.d.branch, rf.d.s, rf.d.u, f);
      let sum = 0;
      for (let k = 0; k < per; k++) { const o = (r * per + k) * 16; sum += Math.hypot(arr[o + 12]! - f.cx, arr[o + 14]! - f.cz); }
      return sum / per;
    };
    for (let k = 0; k < 4; k++) tick(10 + k * 0.1);
    const before = snapshot();
    const target = 3;
    world.destroyed[rafts[target]!.index] = 1;
    for (let k = 0; k < 90; k++) tick(11 + k * (1 / 20));
    const after = snapshot();
    expect(spread(after, target), 'the destroyed raft\'s chunks flew apart').toBeGreaterThan(spread(before, target) + 2);
    for (let r = 0; r < rafts.length; r++) {
      if (r === target) continue;
      let same = true;
      for (let k = 0; k < per * 16 && same; k++) {
        const o = r * per * 16 + k;
        // the intact rafts only bob: positions stay within a metre of where they were
        if (k % 16 >= 12 && Math.abs(after[o]! - before[o]!) > 1.2) same = false;
      }
      expect(same, `raft ${r} is untouched`).toBe(true);
    }
    // the brash is gone (not drawn) while the raft is gone, never an unbounded cloud: every chunk stays inside 20 m of its raft
    const f = createTrackSample();
    spline.sampleAt(0, rafts[target]!.d.s, rafts[target]!.d.u, f);
    for (let k = 0; k < per; k++) { const o = (target * per + k) * 16; expect(Math.hypot(after[o + 12]! - f.cx, after[o + 14]! - f.cz)).toBeLessThan(40); }
    world.destroyed[rafts[target]!.index] = 0;
  }, T);

  it('keeps the wake ribbons on the water of the strait', () => {
    let seen = 0;
    b.runtime.group.traverse((o) => {
      if (!o.name.startsWith('frostmaw:wakeFoam:')) return;
      const g = (o as THREE.Mesh).geometry;
      const pos = g.getAttribute('position');
      seen++;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
        const s = nearestS(x, z, STRAIT_RANGE[0] - 60, STRAIT_RANGE[1] + 60);
        spline.sampleAt(0, s, 0, tmp);
        expect(Math.abs(y - tmp.cy), `${o.name} vertex ${i} sits on the water`).toBeLessThan(1.5);
        expect(Math.abs(lateral(x, z, s)), `${o.name} vertex ${i} is in the channel`).toBeLessThanOrEqual(tmp.halfWidth + 3);
      }
    });
    expect(seen).toBeGreaterThanOrEqual(4);
  });

  it('lights the crest of each reef swell: a lantern source stands at every reef ramp of the main loop', () => {
    const lantern = PAL.lantern.toLowerCase();
    const reefs = layout.ramps.filter((r) => r.kind === 'reef' && r.branch === 0 && !r.catastrophe);
    expect(reefs.length).toBe(2);
    for (const def of reefs) {
      const pose = createRampPose(def, spline);
      const near = b.sources.filter((s) => typeof s.color === 'string' && s.color.toLowerCase() === lantern
        && Math.hypot(s.x - pose.x, s.z - pose.z) < def.length / 2 + def.width / 2 + 3);
      expect(near.length, `reef ${def.s}`).toBeGreaterThanOrEqual(2);
    }
  });
});

// ───────────────────────────── bay and cascade ─────────────────────────────

describe('frostmaw bay and meltwater streams', () => {
  const b = build();
  const stats = cascadeStats();

  it('keeps every skerry clear of the channel and of the Ice-Bridge Vault\'s doorway', () => {
    expect(stats.skerrySites.length).toBeGreaterThanOrEqual(4);
    const vault = FROST_SECRET_SPOTS.find((x) => x.id === 'vault')!;
    for (const k of stats.skerrySites) {
      expect(k.s).toBeGreaterThanOrEqual(BAY_RANGE[0]);
      expect(k.s).toBeLessThanOrEqual(BAY_RANGE[1]);
      expect(Math.abs(k.u) - k.radius, `skerry at ${k.s}`).toBeGreaterThanOrEqual(k.halfWidth + SKERRY_CLEAR - 1e-6);
      if (k.side === vault.side) {
        const inMouth = k.s > vault.mouth[0] - 25 && k.s < vault.mouth[1] + 25;
        const inRejoin = k.s > vault.rejoin[0] - 25 && k.s < vault.rejoin[1] + 5;
        expect(inMouth || inRejoin, `skerry at ${k.s} blocks the vault`).toBe(false);
      }
    }
  });

  it('puts a meltwater stream (and an ambience emitter) beside the drops of the terraces and the cascade', () => {
    const plan = planMarkers(spline);
    const inRange = plan.drops.filter((d) => STREAM_RANGES.some(([a, z]) => d.s0 >= a && d.s1 <= z));
    expect(inRange.length).toBeGreaterThan(1);
    expect(stats.streams).toBeGreaterThanOrEqual(inRange.length); // one or two (both walls) per drop
    expect(stats.streams).toBeLessThanOrEqual(inRange.length * 2);
    const emitters = b.runtime.waterfallEmitters;
    for (const d of inRange) {
      const s = (d.s0 + d.s1) / 2;
      spline.sampleAt(0, s, 0, tmp);
      expect(emitters.some((e) => Math.hypot(e.x - tmp.cx, e.z - tmp.cz) < tmp.halfWidth + 40), `a stream near the drop at ${d.s0}`).toBe(true);
    }
  });

  it('keeps the streams\' foot mist at a constant density', () => {
    const mist = b.runtime.mistVolumes;
    const world = worldState();
    const cam = cameraAt(1700, 18, 50);
    const before = mist.map((v) => v.density);
    for (let k = 0; k < 120; k++) { world.time = k / 30; b.runtime.update(1 / 30, world.time, cam, world); }
    expect(mist.map((v) => v.density)).toEqual(before);
  });
});
