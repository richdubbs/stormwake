/**
 * Realistic fake data for the dev harness, tests and screenshots. Never imported by the game itself.
 */
import { BOATS, RIVAL_NAMES } from '../boats/boatCatalog';
import { createHudModel } from '../core/state';
import type {
  ChampionshipView, EventMode, HudModel, Medal, RaceConfig, RaceResults, RenderStats, StandingRow,
  TrackLayout,
} from '../core/types';
import { KT, createTrackSample } from '../core/types';
import { TrackSpline } from '../tracks/TrackSpline';
import { createTestLayout } from '../tracks/testTrack';
import { clamp } from '../core/math';

export function fakeCourse(): { layout: TrackLayout; spline: TrackSpline } {
  const layout = createTestLayout();
  return { layout, spline: new TrackSpline(layout.branches) };
}

export const RIVAL_COLORS = ['#ff3b3b', '#3bd1ff', '#ffd23b', '#9cff3b', '#c23bff', '#ff8a3b', '#3bffb0', '#ff3bb4', '#3b6bff', '#e6e6e6', '#7affc8'];

export type HudScenarioName =
  | 'racing' | 'lowtime' | 'extended' | 'overdrive' | 'overspeed' | 'countdown3' | 'countdown2' | 'countdown1' | 'go'
  | 'slalom' | 'gauntlet' | 'slipstream' | 'airborne' | 'finalLap' | 'first' | 'noclock';

export const HUD_SCENARIOS: readonly HudScenarioName[] = [
  'racing', 'lowtime', 'extended', 'overdrive', 'overspeed', 'countdown3', 'countdown2', 'countdown1', 'go',
  'slalom', 'gauntlet', 'slipstream', 'airborne', 'finalLap', 'first', 'noclock',
];

export function hudScenarioMode(s: HudScenarioName): EventMode {
  return s === 'slalom' ? 'slalom' : s === 'gauntlet' ? 'gauntlet' : 'arcade';
}

/** Mutates `m` into the named scenario at animation time `t` (seconds). t=0 gives a stable still. */
export function applyHudScenario(m: HudModel, name: HudScenarioName, t: number, spline: TrackSpline): HudModel {
  const boat = BOATS[3]!; // BARRACUDA X: 152 / 206 kt
  m.mode = hudScenarioMode(name);
  m.phase = 'racing';
  m.position = 4;
  m.racerCount = 12;
  m.lap = 2;
  m.lapCount = 3;
  m.lapTime = 41.327 + t;
  m.totalTime = 118.652 + t;
  m.bestLap = 79.412;
  m.checkpointTime = 24.8 - (t % 20);
  m.baseKt = boat.baseKt;
  m.overdriveKt = boat.overdriveKt;
  m.speedKt = 148 + Math.sin(t * 1.3) * 5;
  m.overspeed = false;
  m.fuel = 7.4;
  m.overdrive = false;
  m.hyperSurge = 0;
  m.rpm01 = 0.62;
  m.airborne = false;
  m.airTime = 0;
  m.slipstream = 0;
  m.countdown = -1;
  m.countdownT = 0;
  m.startExpect = 'none';
  m.startRating = 'none';
  m.ringsPassed = 0;
  m.ringsTotal = 0;
  m.ringCombo = 0;
  m.penaltyTime = 0;
  m.parGold = 0;
  m.parSilver = 0;
  m.parBronze = 0;

  switch (name) {
    case 'lowtime': m.checkpointTime = 4.3 - (t % 4.3); m.speedKt = 139; m.fuel = 2.1; break;
    case 'extended': m.checkpointTime = 21.4; break;
    case 'overdrive': m.overdrive = true; m.speedKt = 188 + Math.sin(t * 2) * 3; m.fuel = Math.max(0, 9.6 - (t % 9)); m.rpm01 = 0.91; break;
    case 'overspeed': m.overdrive = true; m.overspeed = true; m.speedKt = 217 + Math.sin(t * 3) * 2; m.fuel = 4.8; m.rpm01 = 0.97; break;
    case 'countdown3': case 'countdown2': case 'countdown1': case 'go': {
      m.phase = 'countdown';
      m.lap = 1; m.lapTime = 0; m.totalTime = 0; m.speedKt = 0; m.fuel = 0; m.rpm01 = 0.3; m.position = 9; m.checkpointTime = 28;
      m.countdown = name === 'go' ? 0 : Number(name.slice(-1));
      m.countdownT = t === 0 ? 0.6 : clamp(t % 1, 0, 1);
      m.startExpect = name === 'countdown3' ? 'brake' : name === 'countdown2' ? 'throttle' : name === 'countdown1' ? 'brake' : 'throttle';
      m.startRating = name === 'go' ? 'super' : 'none';
      break;
    }
    case 'slalom':
      m.ringsPassed = 17; m.ringsTotal = 30; m.ringCombo = 6; m.penaltyTime = 5; m.checkpointTime = -1; m.racerCount = 1; m.position = 1;
      m.parGold = 62; m.parSilver = 68; m.parBronze = 78; m.lap = 1; m.lapCount = 1; m.fuel = 5.5;
      m.totalTime = 47.318 + t; m.lapTime = m.totalTime; break;
    case 'gauntlet':
      m.checkpointTime = -1; m.racerCount = 1; m.position = 1; m.parGold = 60; m.parSilver = 68; m.parBronze = 80; m.lap = 1; m.lapCount = 1; m.penaltyTime = 0;
      m.totalTime = 55.904 + t; m.lapTime = m.totalTime; break;
    case 'slipstream': m.slipstream = 0.55 + 0.35 * Math.sin(t * 2); m.speedKt = 158; m.fuel = 9.3; break;
    case 'airborne': m.airborne = true; m.airTime = 0.9 + (t % 2); m.speedKt = 171; m.fuel = 10.4; break;
    case 'finalLap': m.lap = 3; m.fuel = 11.2; m.position = 2; break;
    case 'first': m.position = 1; m.lap = 3; m.fuel = 12; m.speedKt = 151; break;
    case 'noclock': m.checkpointTime = -1; break;
    default: break;
  }

  // Place the player and rivals on the real spline so the minimap has something true to draw.
  const s0 = (m.phase === 'countdown' ? 40 : 520 + t * 30) % spline.mainLength;
  const q = spline.sampleAt(0, s0, 0, scratch);
  m.playerX = q.cx;
  m.playerZ = q.cz;
  m.playerYaw = Math.atan2(-q.tx, -q.tz);
  m.mainS = s0;
  const count = m.racerCount - 1;
  for (let i = 0; i < m.rivals.length; i++) {
    const r = m.rivals[i]!;
    r.active = i < count;
    if (!r.active) continue;
    const ds = (i - 4) * 38 + Math.sin(t * 0.7 + i) * 6;
    const p = spline.sampleAt(0, s0 + ds, ((i % 3) - 1) * 12, scratch);
    r.x = p.cx + p.rx * p.u;
    r.z = p.cz + p.rz * p.u;
    r.color = RIVAL_COLORS[i % RIVAL_COLORS.length]!;
    r.position = ds > 0 ? 1 + (i % 3) : 5 + i;
  }
  return m;
}

const scratch = createTrackSample();

export function fakeHud(name: HudScenarioName, spline: TrackSpline, t = 0): HudModel {
  return applyHudScenario(createHudModel(), name, t, spline);
}

export function fakeConfig(over: Partial<RaceConfig> = {}): RaceConfig {
  return {
    trackId: 'solaris', mode: 'arcade', playerBoat: 'barracuda', playerLivery: 0, goldLivery: false, laps: 3,
    checkpointTimer: true, opponents: 11, attract: false, seed: 1, ...over,
  };
}

export function fakeResults(opts: { position?: number; mode?: EventMode; failed?: boolean; medal?: Medal | null; photoFinish?: boolean } = {}): RaceResults {
  const position = opts.position ?? 1;
  const mode = opts.mode ?? 'arcade';
  const solo = mode !== 'arcade';
  const count = solo ? 1 : 12;
  const winner = 158.402;
  const rows: StandingRow[] = [];
  let rival = 0;
  for (let i = 0; i < count; i++) {
    const isPlayer = i + 1 === position || solo;
    const ri = isPlayer ? -1 : rival++;
    const spec = isPlayer ? BOATS[3]! : BOATS[(i * 5 + 1) % 9]!; // rivals come from the original nine
    const total = winner + i * 1.9 + (i * i) * 0.11 + (i % 3) * 0.4;
    rows.push({
      boat: isPlayer ? 0 : i + 1,
      pilot: isPlayer ? 'YOU' : RIVAL_NAMES[ri % RIVAL_NAMES.length]!.toUpperCase(),
      boatName: spec.name,
      position: i + 1,
      totalTime: opts.failed && isPlayer ? 0 : total,
      gap: i === 0 ? 0 : total - winner,
      bestLap: 51.2 + i * 0.37 + (i % 4) * 0.21,
      color: isPlayer ? '#19e3ff' : RIVAL_COLORS[i % RIVAL_COLORS.length]!,
      isPlayer,
    });
  }
  const me = rows.find((r) => r.isPlayer)!;
  return {
    config: fakeConfig({ mode, opponents: solo ? 0 : 11 }),
    failed: opts.failed ?? false,
    position: solo ? 1 : position,
    totalTime: opts.failed ? 0 : me.totalTime,
    bestLap: me.bestLap,
    medal: opts.medal === undefined ? (position === 1 ? 'gold' : position === 2 ? 'silver' : position === 3 ? 'bronze' : null) : opts.medal,
    standings: rows,
    penaltyTime: mode === 'slalom' ? 5 : 0,
    ringsPassed: mode === 'slalom' ? 28 : 0,
    ringsTotal: mode === 'slalom' ? 30 : 0,
    photoFinish: opts.photoFinish ?? false,
  };
}

export function fakeChampionship(opts: { complete?: boolean; won?: boolean; unlocked?: boolean } = {}): ChampionshipView {
  const names = ['YOU', ...RIVAL_NAMES.slice(0, 7).map((n) => n.toUpperCase())];
  const pts = [38, 41, 33, 30, 24, 21, 15, 9];
  return {
    title: 'STORMWAKE CHAMPIONSHIP · PRO CLASS',
    round: opts.complete ? 6 : 3,
    rounds: 6,
    table: names.map((pilot, i) => ({ pilot, points: pts[i]! + (opts.won && i === 0 ? 8 : 0), isPlayer: i === 0 })),
    complete: opts.complete ?? false,
    playerWon: opts.won ?? false,
    unlockedPhantom: opts.unlocked ?? false,
  };
}

export function fakeStats(): RenderStats {
  return { fps: 143.6, frameMs: 6.9, cpuSimMs: 1.4, drawCalls: 96, triangles: 1_240_000, backend: 'webgpu' };
}

export { KT };
