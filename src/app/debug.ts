/** Hooks for automated verification, installed only when the page is opened with ?debug. */
import { KT, createBoatInput, createTrackSample, type BoatId, type EventMode, type PlayableTrackId, type QualityPreset } from '../core/types';
import { defaultRaceConfig } from '../game/config';
import { SLOTS } from '../net/protocol/constants';
import type { ConnectForm } from '../net/uiTypes';
import { HOST_ADDRESS, checkConnect } from '../ui/art/netLogic';
import type { App } from './App';

/** Online play, driven as the multiplayer screens drive it. */
function installNetDebug(app: App) {
  const { match } = app;
  /** The same checks the form makes; returns what is wrong, or '' once the connection has been started. */
  const submit = (form: ConnectForm): string => {
    const check = checkConnect(form);
    if (!check.ok) return check.message;
    match.connect(check.form);
    return '';
  };
  return {
    quick(name = 'Pilot', address = ''): string {
      match.openForm('quick');
      return submit({ mode: 'quick', name, address: '', code: '', hostKey: '', lobby: address });
    },
    host(name = 'Host', key = ''): string {
      if (key) match.openHostPage(key);
      else match.openForm('host');
      return submit({ mode: 'host', name, address: HOST_ADDRESS, code: '', hostKey: key });
    },
    join(address: string, code: string, name = 'Guest'): string {
      match.openForm('join');
      return submit({ mode: 'join', name, address, code, hostKey: '' });
    },
    pick: (boat: BoatId, livery: 0 | 1 | 2 = 0, gold = false) => match.session.pick(boat, livery, gold),
    ready: (on = true) => match.setReady(on),
    course: (track: PlayableTrackId, laps: number) => match.setCourse(track, laps),
    start: () => match.startRace(),
    /** The results screen's own buttons: the host starts the rematch, a guest readies up for it. */
    rematch: () => (match.session.isHost ? match.startRace() : match.setReady(true)),
    toLobby: () => match.returnToLobby(),
    leave: () => match.leaveMatch(),
    autopilot: (on = true) => app.setAutopilot(on),
    /** The match, the lobby and the race. Standings are by SLOT, so two machines can be compared. */
    snapshot() {
      const link = match.session;
      const lobby = link.lobbyInfo;
      const net = app.race?.net ?? null;
      const base = {
        app: app.state, screen: app.ui.screen, phase: link.phase, pid: link.pid, isHost: link.isHost, slot: link.slot,
        rttMs: Math.round(link.rttMs), reconnect: match.reconnectSeconds,
        lobby: lobby && {
          phase: lobby.phase, track: lobby.track, laps: lobby.laps,
          players: lobby.players.map((p) => ({
            name: p.name, boat: p.boat, ready: p.ready, host: p.host, connected: p.connected, slot: p.slot,
          })),
        },
      };
      if (!net) return { ...base, race: null };
      const peer = net.peer;
      const session = peer.session;
      const world = peer.sim.world;
      let finite = true;
      for (const b of peer.sim.boats) {
        const v = [b.position.x, b.position.y, b.position.z, b.velocity.x, b.velocity.y, b.velocity.z,
          b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.speed, b.fuel];
        if (!v.every(Number.isFinite)) finite = false;
      }
      const indices = (on: (i: number) => boolean, length: number): number[] =>
        Array.from({ length }, (_, i) => i).filter(on);
      return {
        ...base,
        race: {
          id: peer.raceId, tick: peer.tick, live: net.live, syncing: net.syncing, closed: net.closed,
          menuOpen: net.menuOpen, phase: session.phase, finite, banner: match.overlay.banner,
          tags: match.overlay.tags.filter((t) => t.visible).map((t) => t.name),
          lap: session.hud.lap, position: session.hud.position, speedKt: Math.round(session.hud.speedKt),
          standings: Array.from({ length: SLOTS }, (_, slot) => {
            const p = session.progress[peer.localOf(slot)]!;
            return {
              slot, position: p.position, lap: p.lap, distance: Math.round(p.distance), finished: p.finished,
              time: Number(p.finishTime.toFixed(3)), status: peer.status(slot),
            };
          }),
          destroyed: indices((i) => world.destroyed[i] === 1, world.destroyed.length),
          spent: indices((i) => world.pickupReadyAt[i]! > session.sim.time, world.pickupReadyAt.length),
          impacts: world.catastrophes.map((c) => c.impactAt),
          results: net.results?.standings.map((r) => ({
            slot: peer.slotOf(r.boat), position: r.position, time: Number(r.totalTime.toFixed(3)),
          })) ?? null,
        },
      };
    },
  };
}

export function installDebug(app: App): void {
  const api = {
    app,
    mp: installNetDebug(app),
    state: () => app.state,
    stats: () => ({ ...app.stage.pipeline.stats() }),
    /** Start a race straight from any screen, locked courses included (it skips the menus and DROP IN). */
    race(trackId: PlayableTrackId, mode: EventMode = 'arcade', boat: BoatId = 'valkyrie', autopilot = true) {
      app.useAutopilot = autopilot;
      return app.loadRace(defaultRaceConfig(trackId, mode, boat, 0), false);
    },
    fastForward: (seconds: number) => app.fastForward(seconds),
    /**
     * Put the player's hull on a ramp's axis `runUp` m before its foot, at `speedKt`, bow along the ramp, in a solo race past its
     * countdown (a catastrophe's ramp is stood up first), and hold the race there: rampDrive moves it on. For dev/ramp-capture.mjs.
     */
    async rampRun(trackId: PlayableTrackId, ramp: number, speedKt = 100, runUp = 70) {
      app.useAutopilot = false;
      await app.loadRace({ ...defaultRaceConfig(trackId, 'arcade', 'valkyrie', 0), opponents: 0, checkpointTimer: false }, false);
      const race = app.race;
      if (!race) return 'no race';
      const { layout, spline } = race.world;
      const def = layout.ramps[ramp];
      if (!def) return `no ramp ${ramp} on ${trackId}`;
      const sim = race.session.sim;
      const b = race.session.player;
      // the grid holds every hull until GO
      const idle = createBoatInput();
      for (let i = 0; i < 60 && race.session.phase !== 'racing'; i++) app.debugDrive(0.25, idle);
      if (race.session.phase !== 'racing') return `still in ${race.session.phase} after 15 s`;
      const cat = def.catastrophe ?? layout.branches[def.branch]?.catastrophe;
      const ci = cat ? layout.catastrophes.findIndex((c) => c.id === cat) : -1;
      if (ci >= 0) sim.applyCatastrophe(ci, sim.time - 26, sim.time - 25);
      const q = spline.sampleAt(def.branch, def.s - def.length / 2 - runUp, def.u, createTrackSample());
      const th = Math.hypot(q.tx, q.tz) || 1;
      const heading = Math.atan2(-q.tx / th, -q.tz / th) - ((def.yawDeg ?? 0) * Math.PI) / 180;
      b.cursor.branch = def.branch;
      b.cursor.s = def.s - def.length / 2 - runUp;
      b.cursor.mainS = b.cursor.s;
      sim.resetBoat(b, speedKt);
      b.position.set(q.cx + q.rx * def.u, q.y + 0.4, q.cz + q.rz * def.u);
      b.prevPosition.copy(b.position);
      b.quaternion.set(0, Math.sin(heading / 2), 0, Math.cos(heading / 2));
      b.prevQuaternion.copy(b.quaternion);
      const v = speedKt * KT;
      b.velocity.set(-Math.sin(heading) * v, 0, -Math.cos(heading) * v);
      return 'ok';
    },
    /** Drive the held race on: throttle fully open, hands off everything else (no steering, no pitch). */
    rampDrive: (seconds: number) => app.debugDrive(seconds, { ...createBoatInput(), throttle: 1 }),
    /** The graphics switch: what the player asked for, as the menus would set it. */
    quality: (preset: QualityPreset) => app.settings.update({ quality: preset }),
    /** What is really being built and drawn, and what the course on screen has wired up. */
    graphics() {
      const { pipeline, active } = app.stage;
      return {
        requested: app.settings.settings.quality, pipeline: pipeline.quality, active: pipeline.activeQuality,
        materials: active?.materials.quality ?? null, libraries: app.materials.size, stale: app.worlds.stale(),
        course: active?.id ?? null, features: pipeline.features,
        sunShadows: pipeline.sunShadows().length, waterfalls: active?.runtime.waterfallEmitters.length ?? 0,
        tripMode: pipeline.tripMode,
      };
    },
    /** The music-reactive course's conductor and the values the post steps are showing. */
    trip() {
      const director = app.trip;
      const f = director.frame;
      return {
        active: director.active, bass: Number(f.bass.toFixed(2)), songBeat: Number(f.songBeat.toFixed(2)),
        zone: f.zone.map((w) => Number(w.toFixed(2))), boost: Number(f.boost.toFixed(2)), reduce: f.reduce,
        intensity: f.intensity, effects: { ...director.governor.out }, post: { ...app.stage.pipeline.tripValues },
        audio: { ...director.hudSource.status() }, rollDeg: app.rig.bankDeg,
      };
    },
    /** Player and pack summary, including a NaN sweep over every boat. */
    snapshot() {
      const race = app.race;
      if (!race) return { state: app.state };
      const s = race.session;
      let finite = true;
      for (const b of s.sim.boats) {
        const v = [b.position.x, b.position.y, b.position.z, b.velocity.x, b.velocity.y, b.velocity.z,
          b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.speed, b.fuel];
        if (!v.every(Number.isFinite)) finite = false;
      }
      const p = s.player;
      return {
        state: app.state, phase: s.phase, time: Number(s.sim.time.toFixed(2)), finite,
        lap: s.hud.lap, position: s.hud.position, speedKt: Math.round(s.hud.speedKt), clock: s.hud.checkpointTime,
        mainS: Math.round(p.sample.mainS), branch: p.sample.branch, airborne: p.airborne,
        pos: [Math.round(p.position.x), Number(p.position.y.toFixed(1)), Math.round(p.position.z)],
        distances: s.progress.map((r) => Math.round(r.distance)),
      };
    },
  };
  (window as unknown as { __sw: typeof api }).__sw = api;
}
