/** The two-player browser flow: boot, host, join, ready, race, shared results, rematch, leave, and both drops. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser, measureFps, openPlayer, readGame } from './browser.mjs';
import { Missing } from './runner.mjs';
import { describeStalls, watchStalls } from './stalls.mjs';
import {
  SEL, buttonTrace, chooseCourse, clickReady, clickResult, clickStart, connectToLobby, isUnlocked, pressTwice,
  readLobby, readResults, resultButton, rowFor, startButton, waitScreen,
} from './ui.mjs';

const SLOTS = 12;
const HOST_NAME = 'Smoke Host';
const GUEST_NAME = 'Smoke Guest';
const RECONNECTING = /reconnect|connection lost|link lost/i;
/** A stall is only noticed after 10 s without an answer, on both ends. */
const STALL_MIN_S = 15;

/** src/net/protocol/constants.ts: every client keeps itself at local id 0. Self-inverse. */
const swapSlot = (id, mine) => (id === mine ? 0 : id === 0 ? mine : id);
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? NaN : sorted[Math.floor(sorted.length / 2)];
};
const metres = (v) => `${v.toFixed(1)} m`;

export function createBrowserFlow({ runner, options, gameUrl, server, proxies }) {
  let browser = null;
  let host = null;
  let guest = null;
  let watch = null;
  const seen = { hostCode: '', prefilledHostKey: null, race: null };
  const both = () => [host, guest];
  const each = (work) => Promise.all(both().map(work));

  /** Who stood still since `since`, so a late message is not blamed on the wrong part. */
  async function stalledSince(since) {
    const pages = await Promise.all(both().map((p) => p.net().then((n) => n.stalls).catch(() => [])));
    const text = describeStalls({
      'host page': pages[0], 'guest page': pages[1], 'host server': watch?.server, 'this test and its proxies': watch?.harness,
    }, since);
    return text ? `stood still meanwhile (longest pause): ${text}` : 'no page, server or proxy stood still meanwhile';
  }

  // ───────────────────────── evidence ─────────────────────────

  async function capture(tag, withDiagnostics) {
    const files = [];
    const diagnostics = {};
    for (const player of [host, guest]) {
      if (!player) continue;
      const file = join(runner.outDir, `${tag}-${player.label}.png`);
      try {
        await player.page.screenshot({ path: file, timeout: 12_000 });
        files.push(file);
      } catch (error) {
        player.consoleTail.push(`screenshot failed: ${error.message.split('\n')[0]}`);
      }
      if (!withDiagnostics) continue;
      const soon = (promise) => Promise.race([promise, new Promise((r) => setTimeout(r, 4000, 'no answer'))])
        .catch((e) => `unreadable: ${e.message}`);
      const game = await soon(readGame(player));
      if (game?.race) delete game.race.boats;
      // The game's own online snapshot (src/app/debug.ts), where it has one.
      const online = await soon(player.page.evaluate(() => window.__sw?.mp?.snapshot() ?? null));
      const net = await soon(player.net());
      if (net && typeof net === 'object') {
        net.load = net.load?.map((m) => ({ at: m.at, raceId: m.setup.raceId, track: m.setup.track, laps: m.setup.laps }));
        net.sent = net.sent?.slice(-40);
        net.events = net.events?.slice(-60);
        delete net.lobby?.rev;
      }
      diagnostics[player.label] = {
        game, online, net, errors: player.errors.slice(-30), expectedErrors: player.expectedErrors.length,
        console: player.consoleTail.slice(-40),
      };
    }
    if (withDiagnostics && (host || guest)) {
      const file = join(runner.outDir, `${tag}-diagnostics.json`);
      diagnostics.proxies = { host: proxies.host.stats, guest: proxies.guest.stats };
      diagnostics.stalls = { hostServer: watch?.server.slice(-20), thisTestAndProxies: watch?.harness.slice(-20) };
      diagnostics.serverWindow = server.log().split('\n').slice(-60);
      writeFileSync(file, `${JSON.stringify(diagnostics, null, 2)}\n`);
      files.push(file);
    }
    return files;
  }

  // ───────────────────────── shared checks ─────────────────────────

  const netNow = () => Promise.all([host.net(), guest.net()]);
  const bothGames = () => Promise.all([readGame(host), readGame(guest)]);
  const describeGames = async () => (await bothGames()).map((g, i) => {
    const r = g.race;
    return `${both()[i].label}: screen ${g.screen}, state ${g.state}`
      + (r ? `, ${r.phase}, t ${r.time.toFixed(1)} s, lap ${r.lap}/${r.laps}, ${r.distance.toFixed(0)} m` : ', no race');
  }).join('\n');

  /** How far apart the two pages put the same boats, with both readings brought to the same sim time. */
  function compareViews(a, b) {
    const { hostSlot, guestSlot } = seen.race;
    const localOf = (game, slot, mine) => game.race.locals?.[slot] ?? swapSlot(slot, mine);
    /** Where `viewer` draws a boat, against where `owner` has it, moved to the viewer's sim time. */
    const gap = (viewer, owner, slot, viewerSlot, ownerSlot) => {
      const [x, , z, vx, , vz] = owner.race.boats[localOf(owner, slot, ownerSlot)];
      const ahead = viewer.race.time - owner.race.time;
      const [seenX, , seenZ] = viewer.race.boats[localOf(viewer, slot, viewerSlot)];
      return Math.hypot(seenX - (x + vx * ahead), seenZ - (z + vz * ahead));
    };
    const ai = [];
    for (let slot = 0; slot < SLOTS; slot++) {
      if (slot !== hostSlot && slot !== guestSlot) ai.push(gap(a, b, slot, hostSlot, guestSlot));
    }
    return {
      hostSeesGuest: gap(a, b, guestSlot, hostSlot, guestSlot),
      guestSeesHost: gap(b, a, hostSlot, guestSlot, hostSlot),
      ai: median(ai),
      // Both pages read the same PC clock, so sim time minus wall time should match.
      skew: a.race.time - b.race.time - (a.wall - b.wall) / 1000,
    };
  }

  async function sampleViews(ctx, count, everyMs) {
    const samples = [];
    for (let i = 0; i < count; i++) {
      const [a, b] = await bothGames();
      if (!a.race || !b.race) throw new Error(`a page left the race while being compared\n${await describeGames()}`);
      if (!a.race.finite || !b.race.finite) throw new Error('a boat has a position or velocity that is not a number');
      if (a.race.phase === 'racing' && b.race.phase === 'racing') samples.push(compareViews(a, b));
      await ctx.sleep(everyMs);
    }
    if (samples.length === 0) throw new Error(`no sample with both boats racing\n${await describeGames()}`);
    const of = (key) => median(samples.map((s) => (key === 'skew' ? Math.abs(s[key]) : s[key])));
    return { hostSeesGuest: of('hostSeesGuest'), guestSeesHost: of('guestSeesHost'), ai: of('ai'), skew: of('skew') };
  }

  const useAutopilot = () => each((p) => p.page.evaluate(() => {
    window.__sw.app.useAutopilot = true;
  }));

  /** From the host pressing start (`press`) to the server's 'go' on both pages. */
  async function loadRace(ctx, press) {
    await useAutopilot();
    const marks = (await netNow()).map((n) => ({
      load: n.load.length, go: n.go.length, notice: n.notice.length, sent: n.sent.length,
    }));
    const pressed = Date.now();
    await press();
    const loads = await ctx.until(async () => {
      const nets = await netNow();
      return nets.every((n, i) => n.load.length > marks[i].load) ? nets.map((n) => n.load.at(-1)) : null;
    }, {
      timeoutMs: 40_000, what: 'the server to send "load" to both players',
      detail: async () => {
        const nets = await netNow();
        const lines = nets.map((n, i) => `${both()[i].label} sent: ${n.sent.slice(marks[i].sent).map((m) => m.t).join(', ') || 'nothing'}; `
          + `got load: ${n.load.length > marks[i].load ? 'yes' : 'no'}`);
        // The server log says whether a player was dropped from the race before the load reached them.
        const retired = server.log().split('\n').filter((line) => /retired|did not come back|aborted/.test(line)).slice(-3);
        return [...lines, ...retired.map((line) => `server: ${line.trim()}`), await stalledSince(pressed)].join('\n');
      },
    });
    const late = Math.max(...loads.map((m) => m.at - pressed));
    if (late > 3000) ctx.warn(`"load" took ${(late / 1000).toFixed(1)} s to arrive; ${await stalledSince(pressed)}`);
    const [setup, guestSetup] = loads.map((m) => m.setup);
    if (JSON.stringify(setup) !== JSON.stringify(guestSetup)) throw new Error('the two players were sent different race setups');
    const { raceId } = setup;

    const sentLoaded = (n) => n.sent.some((m) => m.t === 'loaded' && m.raceId === raceId);
    const loadLimit = options.loadTimeoutS * 1000;
    const slots = await Promise.all(both().map(async (p) => {
      const pid = (await p.net()).welcome.at(-1).pid;
      return setup.grid.find((e) => e.pid === pid)?.slot ?? -1;
    }));
    if (slots.some((slot) => slot < 0)) throw new Error('a player is not on the grid they were sent');
    let outcome;
    try {
      outcome = await ctx.until(async () => {
        const nets = await netNow();
        if (nets.some((n, i) => n.notice.slice(marks[i].notice).some((m) => m.code === 'aborted'))) return 'aborted';
        // A player retired during the load is not coming: say why now instead of waiting for the others.
        const gone = nets.flatMap((n) => n.retire).find((m) => m.raceId === raceId && slots.includes(m.slot));
        if (gone) {
          const who = both()[slots.indexOf(gone.slot)];
          const drops = (await who.net()).closes.filter((c) => c.at >= pressed).map((c) => c.code);
          throw Object.assign(new Error(`the server retired the ${who.label} while the race was loading (${gone.why})`
            + (drops.length ? `; its socket closed with ${drops.join(', ')} after the start, so it reconnected without its race (keepRace false until the course is attached)` : '')
            + `\n${await stalledSince(pressed - 15_000)}`), { fatal: true });
        }
        return nets.every((n) => n.go.some((m) => m.raceId === raceId)) ? 'go' : null;
      }, { timeoutMs: loadLimit, everyMs: 500, what: '"go" from the server' });
    } catch (error) {
      if (error.fatal) throw error;
      const nets = await netNow();
      const silent = both().filter((_, i) => !sentLoaded(nets[i])).map((p) => p.label);
      if (silent.length > 0) {
        throw new Missing(`${silent.join(' and ')} never answered "load" with "loaded" in ${options.loadTimeoutS} s\n${await describeGames()}`,
          'MatchListener.load(setup, slot) must build the course and a PeerRace, then call session.attach(peer)');
      }
      throw error;
    }
    if (outcome === 'aborted') {
      const why = server.log().split('\n').filter((line) => /aborted|authority/i.test(line)).slice(-2).join('\n');
      if (!server.hasAuthority) {
        throw new Missing(`the server aborted the race: it has no race authority\n${why}`,
          'pass createAuthority (AuthorityRace from src/net/sync/AuthorityRace.ts) in server/, then npm run build:server');
      }
      throw new Error(`the server aborted the race while it was loading\n${why}`);
    }
    seen.race = { raceId, setup, hostSlot: slots[0], guestSlot: slots[1] };
    return `race ${raceId}, seed ${setup.seed}, slots host ${slots[0]} / guest ${slots[1]}, loaded in ${((Date.now() - pressed) / 1000).toFixed(1)} s`;
  }

  /** Both pages are in the race, past the lights, with boats that move by themselves. */
  async function raceUnderWay(ctx) {
    try {
      await ctx.until(async () => (await bothGames()).every((g) => g.state === 'race' && g.race), {
        timeoutMs: 30_000, what: 'both games to be in the race', detail: describeGames,
      });
    } catch (error) {
      const games = await bothGames();
      if (games.some((g) => g.state === 'race' && !g.race)) {
        throw new Missing('a page says it is racing but app.race is empty, so the test cannot see the online race',
          'keep the online race in app.race ({ session, autopilot, ... }) or extend src/app/debug.ts and readGame()');
      }
      throw error;
    }
    for (const [i, g] of (await bothGames()).entries()) {
      if (g.race.track !== options.track || g.race.laps !== options.laps) {
        throw new Error(`${both()[i].label} is racing ${g.race.track} over ${g.race.laps} laps, not ${options.track} over ${options.laps}`);
      }
    }
    await ctx.until(async () => (await bothGames()).every((g) => g.race?.phase === 'racing'), {
      timeoutMs: 30_000, what: 'the lights to go out on both pages', detail: describeGames,
    });
    const from = (await bothGames()).map((g) => g.race.distance);
    try {
      await ctx.until(async () => (await bothGames()).every((g, i) => g.race.distance - from[i] >= 60), {
        timeoutMs: 30_000, what: 'both boats to travel 60 m', detail: describeGames,
      });
    } catch (error) {
      const idle = (await bothGames()).map((g, i) => (g.race && !g.race.autopilot ? both()[i].label : null)).filter(Boolean);
      if (idle.length > 0) {
        throw new Missing(`the online race ignores app.useAutopilot on ${idle.join(' and ')}\n${await describeGames()}`,
          'the online load path must set race.autopilot = new Autopilot(session, layout, spline) when app.useAutopilot is true and drive the fixed step with it');
      }
      throw error;
    }
  }

  async function finishRace(ctx) {
    const { raceId, hostSlot, guestSlot } = seen.race;
    const progress = [0, 1].map(() => ({ distance: -Infinity, at: Date.now(), finished: false }));
    let resultsSince = 0;
    let lastLine = 0;
    const started = Date.now();
    await ctx.until(async () => {
      const games = await bothGames();
      const nets = await netNow();
      if (nets.some((n) => n.notice.some((m) => m.code === 'aborted' && m.at > started))) {
        throw Object.assign(new Error(`the server aborted the race\n${server.log().slice(-1500)}`), { fatal: true });
      }
      const retired = nets[0].retire.concat(nets[1].retire)
        .find((m) => m.raceId === raceId && (m.slot === hostSlot || m.slot === guestSlot));
      if (retired) {
        throw Object.assign(new Error(`the server retired the ${retired.slot === hostSlot ? 'host' : 'guest'} (${retired.why})\n${await describeGames()}`), { fatal: true });
      }
      for (const [i, g] of games.entries()) {
        const p = progress[i];
        const r = g.race;
        if (!r) continue;
        if (!r.finite) throw Object.assign(new Error('a boat has a position or velocity that is not a number'), { fatal: true });
        if (r.finished && !p.finished) {
          p.finished = true;
          ctx.note(`${both()[i].label} finished at sim ${r.time.toFixed(1)} s`);
        }
        if (r.distance > p.distance + 20) {
          p.distance = r.distance;
          p.at = Date.now();
        } else if (!p.finished && r.phase === 'racing' && Date.now() - p.at > 45_000) {
          throw Object.assign(new Error(`${both()[i].label}'s boat has made no progress for 45 s\n${await describeGames()}`), { fatal: true });
        }
      }
      if (Date.now() - lastLine > 20_000) {
        lastLine = Date.now();
        ctx.note((await describeGames()).replace('\n', ' | '));
      }
      if (games.every((g) => g.screen === 'results')) return true;
      if (nets.every((n) => n.results.some((m) => m.raceId === raceId))) {
        resultsSince ||= Date.now();
        if (Date.now() - resultsSince > 25_000) {
          throw new Missing(`both players got the results, but the results screen did not open\n${await describeGames()}`,
            'MatchListener.results(rows) must call ui.showNetResults(results, view)');
        }
      }
      return false;
    }, { timeoutMs: options.raceTimeoutS * 1000, everyMs: 1500, what: 'both pages to reach the results', detail: describeGames });
    return `both on the results screen after ${((Date.now() - started) / 1000).toFixed(0)} s`;
  }

  async function sharedResults(ctx) {
    const { raceId, hostSlot, guestSlot } = seen.race;
    const [a, b] = (await netNow()).map((n) => n.results.find((m) => m.raceId === raceId)?.rows);
    if (!a || !b) {
      throw new Error(`${!a ? 'the host' : 'the guest'} shows results without having received them from the server`);
    }
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`the server's rows differ:\n${JSON.stringify(a)}\n${JSON.stringify(b)}`);
    for (const [label, slot] of [['host', hostSlot], ['guest', guestSlot]]) {
      const row = a.find((r) => r.slot === slot);
      if (!row || !(row.time > 0)) throw new Error(`the ${label} has no finish time in the official results (${JSON.stringify(row)})`);
    }
    await ctx.sleep(1500);
    const screens = await Promise.all(both().map(readResults));
    const table = (screen, own) => screen.rows.map((r) => `${r.pos} ${(r.you ? own : r.pilot).toUpperCase()} ${r.time}`);
    const mine = table(screens[0], HOST_NAME);
    const theirs = table(screens[1], GUEST_NAME);
    if (mine.length !== a.length || theirs.length !== a.length) {
      throw new Error(`the tables have ${mine.length} and ${theirs.length} rows; the server sent ${a.length}`);
    }
    const differing = mine.map((line, i) => (line === theirs[i] ? null : `  host "${line}" / guest "${theirs[i]}"`)).filter(Boolean);
    if (differing.length > 0) throw new Error(`the two results tables differ:\n${differing.join('\n')}`);
    for (const [i, slot] of [hostSlot, guestSlot].entries()) {
      const own = screens[i].rows.filter((r) => r.you);
      const official = a.find((r) => r.slot === slot).position;
      if (own.length !== 1 || own[0].pos !== official) {
        throw new Error(`${both()[i].label}'s table marks ${own.length} rows as YOU (position ${own[0]?.pos}); the server places them ${official}`);
      }
    }
    await ctx.shot();
    const place = (slot) => a.find((r) => r.slot === slot);
    return `identical ${a.length} rows; host P${place(hostSlot).position} ${place(hostSlot).time.toFixed(3)} s, guest P${place(guestSlot).position} ${place(guestSlot).time.toFixed(3)} s`;
  }

  /**
   * Takes the guest's connection away and gives it back. `during` checks what must hold while it is gone,
   * `after` what must hold once it returns. The link is always restored, whatever fails.
   */
  async function dropGuest(ctx, { during, after }) {
    const proxy = proxies.guest;
    const stall = options.dropMode === 'stall';
    const seconds = stall ? Math.max(STALL_MIN_S, options.dropSeconds) : options.dropSeconds;
    const before = await guest.net();
    const old = before.welcome.at(-1);
    const problems = [];
    const expect = async (work) => {
      try {
        await work();
      } catch (error) {
        problems.push(error.message);
      }
    };
    guest.expectNetworkErrors = true;
    try {
      const lostAt = Date.now();
      if (stall) proxy.stall();
      else proxy.cut();
      ctx.note(`guest link ${stall ? 'stalled' : 'cut'} for at least ${seconds} s`);
      try {
        await expect(() => ctx.until(async () => RECONNECTING.test(await guest.text()), {
          timeoutMs: stall ? 25_000 : 10_000, what: 'the guest to say it is reconnecting (MatchListener.link)',
        }));
        await ctx.shot('while-dropped');
        await during(expect);
        const left = seconds * 1000 - (Date.now() - lostAt);
        if (left > 0) await ctx.sleep(left);
      } finally {
        proxy.restore();
      }
      const restoredAt = Date.now();
      const welcome = await ctx.until(async () => {
        const net = await guest.net();
        return net.welcome.length > before.welcome.length ? net.welcome.at(-1) : null;
      }, {
        timeoutMs: 30_000, what: 'the guest to reconnect',
        detail: async () => `guest socket events: ${(await guest.net()).events.slice(-8).map((e) => `${e.dir} ${e.t} ${e.why}`).join('; ')}`,
      });
      ctx.note(`reconnected ${((welcome.at - restoredAt) / 1000).toFixed(1)} s after the link returned`);
      if (welcome.pid !== old.pid) throw new Error(`the guest came back as a new player (pid ${welcome.pid}, was ${old.pid}): the resume token was not used`);
      await after(welcome, expect);
      await expect(() => ctx.until(async () => !RECONNECTING.test(await guest.text()), {
        timeoutMs: 12_000, what: 'the guest\'s reconnecting message to go away',
      }));
      await ctx.sleep(1000);
    } finally {
      guest.expectNetworkErrors = false;
    }
    if (problems.length > 0) throw new Error(problems.join('\n'));
  }

  // ───────────────────────── stages ─────────────────────────

  async function boot(ctx) {
    browser = await launchBrowser({ headed: options.headed });
    const common = { quality: options.quality, size: options.size };
    host = await openPlayer(browser, { label: 'host', name: HOST_NAME, rewritePort: proxies.host.port, ...common });
    guest = await openPlayer(browser, { label: 'guest', name: GUEST_NAME, rewritePort: proxies.guest.port, ...common });
    const query = `?debug${options.webgl ? '&webgl=1' : ''}`;
    const times = await each(async (player) => {
      const started = Date.now();
      const hash = player === host ? `#host=${server.hostKey}` : '';
      await player.page.goto(`${gameUrl}/index.html${query}${hash}`, { waitUntil: 'load', timeout: 60_000 });
      const state = await ctx.until(() => player.page.evaluate(() => {
        if (window.__ready) return 'ready';
        const dead = [...document.querySelectorAll('h1')].some((h) => h.textContent === 'STORMWAKE could not start');
        return dead ? document.body.innerText : null;
      }), { timeoutMs: options.bootTimeoutS * 1000, everyMs: 500, what: `${player.label}'s game to finish booting` });
      if (state !== 'ready') throw new Error(`${player.label}'s game could not start: ${state}`);
      return ((Date.now() - started) / 1000).toFixed(0);
    });
    if (!(await host.page.evaluate(() => !!window.__sw))) {
      throw new Missing('?debug does not install window.__sw', 'src/main.ts must call installDebug(app)');
    }
    const fps = await each((p) => measureFps(p));
    const graphics = await host.page.evaluate(() => {
      const g = window.__sw.graphics?.();
      return g ? `${g.active}${g.features?.webgpu === false ? ' (WebGL2)' : ''}` : 'unknown graphics';
    });
    if (fps.some((f) => f < 8)) ctx.warn(`very slow headless rendering: ${fps.map((f) => f.toFixed(0)).join(' and ')} fps`);
    await ctx.shot();
    return `two pages booted in ${times.join(' and ')} s, ${fps.map((f) => f.toFixed(0)).join(' and ')} fps, ${graphics}`;
  }

  /** What works without any online wiring: the ?debug autopilot on the chosen course, in both pages at once. */
  async function soloAutopilot(ctx) {
    const travelled = await each(async (player) => {
      await player.page.evaluate((track) => window.__sw.race(track, 'arcade', 'valkyrie', true), options.track);
      await ctx.until(() => player.page.evaluate(() => window.__sw.app.state === 'race'), {
        timeoutMs: 90_000, what: `${player.label} to load ${options.track}`,
      });
      await player.page.evaluate(() => window.__sw.fastForward(30));
      const game = await readGame(player);
      if (!game.race?.autopilot) throw new Error(`${player.label}: the autopilot is not driving`);
      if (!game.race.finite) throw new Error(`${player.label}: a boat position is not a number`);
      if (game.race.distance < 200) throw new Error(`${player.label}: the autopilot covered only ${game.race.distance.toFixed(0)} m in 30 s`);
      return game.race.distance.toFixed(0);
    });
    await ctx.shot();
    return `single-player autopilot on ${options.track}: ${travelled.join(' m and ')} m in 30 sim s`;
  }

  async function hostLobby(ctx) {
    const found = await connectToLobby(ctx, host, { mode: 'host', name: HOST_NAME, hostKey: server.hostKey });
    seen.prefilledHostKey = found.prefilledHostKey;
    const lobby = await ctx.until(async () => {
      const l = await readLobby(host);
      return l.rows.length === 1 && l.code ? l : null;
    }, { what: 'the host\'s lobby to list the host and show the join code', detail: async () => JSON.stringify(await readLobby(host)) });
    const welcome = (await host.net()).welcome.at(-1);
    if (!welcome?.host) throw new Error('the host was let in as a guest: the host key was not sent');
    if (lobby.code !== server.code) throw new Error(`the lobby shows join code ${lobby.code}, not the server's`);
    if (!rowFor(lobby, HOST_NAME)) throw new Error(`the lobby does not list "${HOST_NAME}": ${JSON.stringify(lobby.rows)}`);
    seen.hostCode = lobby.code;
    await ctx.shot();
    return 'the host is in the lobby and sees the server\'s join code';
  }

  async function hostKeyLink() {
    if (seen.prefilledHostKey === null) return 'not checked: the game opened the lobby by itself';
    if (!seen.prefilledHostKey) {
      throw new Missing('the host key is not filled in from the #host= address that the server window opens',
        'src/main.ts (or the match controller) must read #host= into the multiplayer form view and clear it from the address bar');
    }
    return 'the host key came from the #host= link';
  }

  async function guestJoin(ctx) {
    await connectToLobby(ctx, guest, {
      mode: 'join', name: GUEST_NAME, address: `127.0.0.1:${proxies.guest.port}`, code: seen.hostCode,
    });
    await ctx.until(async () => (await Promise.all(both().map(readLobby)))
      .every((l) => l.rows.length === 2 && rowFor(l, HOST_NAME) && rowFor(l, GUEST_NAME)), {
      what: 'both lobbies to list both players',
      detail: async () => JSON.stringify(await Promise.all(both().map(readLobby))),
    });
    if ((await guest.net()).welcome.at(-1)?.host) throw new Error('the guest was let in as the host');
    await ctx.shot();
    return 'joined with the address and the join code; both lobbies list both players';
  }

  async function lobbyDrop(ctx) {
    await dropGuest(ctx, {
      during: (expect) => expect(() => ctx.until(
        async () => rowFor(await readLobby(host), GUEST_NAME)?.state === 'DISCONNECTED',
        { timeoutMs: 20_000, what: 'the host\'s lobby to show the guest as DISCONNECTED' })),
      after: () => ctx.until(async () => {
        const rows = (await readLobby(host)).rows;
        return rows.length === 2 && rows.every((r) => r.state !== 'DISCONNECTED') && (await readLobby(guest)).rows.length === 2;
      }, { timeoutMs: 15_000, what: 'both lobbies to show both players connected again' }),
    });
    return 'seat held, resumed with the same player id, both lobbies recovered';
  }

  async function readyAndCourse(ctx) {
    await chooseCourse(ctx, host, options.track, options.laps);
    await ctx.until(async () => (await netNow())
      .every((n) => n.lobby?.track === options.track && n.lobby?.laps === options.laps), {
      what: `the server to have ${options.track}, ${options.laps} lap(s) (setCourse)`,
      detail: async () => (await netNow()).map((n) => `${n.lobby?.track}/${n.lobby?.laps}`).join(' '),
    });
    await ctx.until(async () => new RegExp(options.track, 'i').test(await guest.text()), { what: 'the guest\'s lobby to show the course' });
    if (rowFor(await readLobby(host), GUEST_NAME)?.state !== 'READY') {
      if (await isUnlocked(startButton(host))) throw new Error('START RACE is unlocked although the guest is not ready');
      await clickReady(guest);
    }
    await ctx.until(async () => rowFor(await readLobby(host), GUEST_NAME)?.state === 'READY', {
      what: 'the host to see the guest ready (setReady)',
    });
    await ctx.until(() => isUnlocked(startButton(host)), { what: 'START RACE to unlock (LobbyView.canStart)' });
    await ctx.shot();
    return `${options.track}, ${options.laps} lap(s), guest ready, start unlocked`;
  }

  async function raceGo(ctx) {
    await raceUnderWay(ctx);
    await ctx.shot();
    return (await describeGames()).replace('\n', ' | ');
  }

  async function raceSync(ctx) {
    await ctx.sleep(3000);
    const s = await sampleViews(ctx, 7, 900);
    const text = `median gaps: host sees guest ${metres(s.hostSeesGuest)}, guest sees host ${metres(s.guestSeesHost)}, AI ${metres(s.ai)}; clock skew ${(s.skew * 1000).toFixed(0)} ms`;
    const skewLimit = 0.35 + (2 * options.jitter) / 1000;
    const wrong = [];
    if (!(s.hostSeesGuest <= options.syncToleranceM)) wrong.push('the host draws the guest in the wrong place');
    if (!(s.guestSeesHost <= options.syncToleranceM)) wrong.push('the guest draws the host in the wrong place');
    if (!(s.ai <= options.syncToleranceM)) wrong.push('the two players see the AI boats in different places');
    if (!(s.skew <= skewLimit)) wrong.push(`the race clocks differ by more than ${(skewLimit * 1000).toFixed(0)} ms`);
    if (wrong.length > 0) throw new Error(`${wrong.join('; ')} (limit ${options.syncToleranceM} m)\n${text}`);
    return text;
  }

  async function raceMenu(ctx) {
    await guest.page.keyboard.press('Escape');
    try {
      await waitScreen(ctx, guest, 'netMenu', { timeoutMs: 5000 });
    } catch (error) {
      if ((await guest.screen()) === 'pause') {
        throw new Missing('Escape pauses an online race with the single-player pause menu', 'in an online race call ui.showNetMenu() and keep stepping');
      }
      throw new Missing(`Escape does not open the online race menu: ${error.message}`, 'in an online race Esc must call ui.showNetMenu()');
    }
    await ctx.shot('menu');
    const before = await readGame(guest);
    await ctx.sleep(1500);
    const after = await readGame(guest);
    if (after.state !== 'race' || !(after.race.time - before.race.time > 0.8)) {
      throw new Error(`the race stopped under the menu: state ${after.state}, sim ${before.race.time.toFixed(2)} -> ${after.race?.time.toFixed(2)} s`);
    }
    await guest.page.keyboard.press('Escape');
    await waitScreen(ctx, guest, 'hud', { timeoutMs: 5000, what: 'Escape to close the race menu (closeNetMenu)' });
    return 'Escape opens the menu, the race keeps running, Escape closes it';
  }

  async function raceDrop(ctx) {
    const { raceId, guestSlot } = seen.race;
    const [h0, g0] = await bothGames();
    if (h0.race?.finished || g0.race?.finished) throw new Error('the race ended before the drop could be tested; use more laps');
    await dropGuest(ctx, {
      during: (expect) => expect(async () => {
        const before = await bothGames();
        await ctx.sleep(2500);
        const after = await bothGames();
        for (const [i, g] of after.entries()) {
          if (g.state !== 'race' || !g.race) throw new Error(`${both()[i].label} left the race while the link was down (state ${g.state})`);
          if (!(g.race.time - before[i].race.time > 1.5)) throw new Error(`${both()[i].label}'s race froze while the link was down`);
        }
      }),
      after: async (welcome) => {
        if (welcome.raceId !== raceId || welcome.slot !== guestSlot) {
          throw new Error(`the guest reconnected but lost the race (welcome raceId ${welcome.raceId}, slot ${welcome.slot}; was ${raceId}, ${guestSlot}). `
            + 'The client must keep its PeerRace attached while reconnecting.');
        }
        const nets = await netNow();
        if (nets.some((n) => n.retire.some((m) => m.raceId === raceId && m.slot === guestSlot))) {
          throw new Error('the server retired the guest during a short drop');
        }
      },
    });
    const [a, b] = await bothGames();
    if (a.race?.phase !== 'racing' || b.race?.phase !== 'racing') return 'seat kept; the race ended before positions could be compared again';
    let last = null;
    await ctx.until(async () => {
      last = await sampleViews(ctx, 3, 500);
      return last.hostSeesGuest <= options.syncToleranceM && last.guestSeesHost <= options.syncToleranceM;
    }, {
      timeoutMs: 20_000, what: 'both views to agree again after the drop',
      detail: () => (last ? `host sees guest ${metres(last.hostSeesGuest)}, guest sees host ${metres(last.guestSeesHost)}` : ''),
    });
    return `race kept running, same seat, views agree again (${metres(last.hostSeesGuest)} / ${metres(last.guestSeesHost)})`;
  }

  async function rematch(ctx) {
    const previous = seen.race;
    await ctx.until(async () => (await resultButton(guest, 'rematch').count()) > 0, { what: 'the guest\'s REMATCH button' });
    await ctx.sleep(1200);
    await clickResult(guest, 'rematch');
    await ctx.until(async () => /ready/i.test((await readResults(guest)).actions.find((x) => x.action === 'rematch')?.label ?? ''), {
      what: 'REMATCH to show the guest as ready (setReady, then ui.updateNetResults)',
    });
    await ctx.until(() => isUnlocked(resultButton(host, 'startRematch')), {
      what: 'START REMATCH to unlock on the host', detail: async () => JSON.stringify(await readResults(host)),
    });
    await ctx.shot('ready');
    const loaded = await loadRace(ctx, () => clickResult(host, 'startRematch'));
    if (seen.race.raceId === previous.raceId) throw new Error('the rematch reused the old race id');
    await ctx.until(async () => (await bothGames()).every((g) => g.race && g.race.time < 60), {
      timeoutMs: 20_000, what: 'both pages to start the new race from the beginning', detail: describeGames,
    });
    await raceUnderWay(ctx);
    await ctx.shot();
    return `${loaded}; racing again`;
  }

  async function leaveOne(ctx, player) {
    const screen = await player.screen();
    if (screen === 'results') await clickResult(player, 'leave');
    else if (screen === 'lobby') await pressTwice(ctx, player, SEL.lobbyLeave, 'LEAVE');
    else {
      if (screen !== 'netMenu') await player.page.keyboard.press('Escape');
      await waitScreen(ctx, player, 'netMenu', { timeoutMs: 6000 });
      await pressTwice(ctx, player, SEL.netMenuLeave, 'LEAVE MATCH');
    }
    await ctx.until(async () => {
      const g = await readGame(player);
      return !['hud', 'netMenu', 'lobby', 'results'].includes(g.screen) && g.state !== 'race';
    }, {
      timeoutMs: 20_000, what: `${player.label} to be back in the menus (leaveMatch)`,
      detail: async () => `${await describeGames()}\n"leave" sent: ${(await player.net()).sent.some((m) => m.t === 'leave') ? 'yes' : 'no'}`
        + `\n${await buttonTrace(player)}`,
    });
  }

  async function leave(ctx) {
    await leaveOne(ctx, guest);
    await ctx.until(async () => (await host.net()).lobby?.players.length === 1, {
      what: 'the server to tell the host the guest has left',
    });
    await leaveOne(ctx, host);
    await ctx.shot();
    return 'both left to the menus and the server removed the guest';
  }

  async function consoleErrors(ctx) {
    const lines = both().flatMap((p) => [...new Set(p.errors)].map((e) => `${p.label}: ${e.slice(0, 600)}`));
    const expected = both().reduce((n, p) => n + p.expectedErrors.length, 0);
    if (expected > 0) ctx.note(`${expected} socket errors during the deliberate drops were ignored`);
    if (lines.length > 0) throw new Error(`${lines.length} different console errors:\n${lines.slice(0, 15).join('\n')}`);
    return 'no unexpected console errors on either page';
  }

  // ───────────────────────── order ─────────────────────────

  async function run() {
    runner.setCapture(capture);
    watch = watchStalls({ serverPort: server.port });
    const { stage } = runner;
    const loadMs = (options.loadTimeoutS + 40) * 1000;
    const finishMs = (options.raceTimeoutS + 40) * 1000;
    await stage('browser-boot', { needs: ['game-build', 'server-build'], timeoutMs: (options.bootTimeoutS + 60) * 1000 }, boot);
    await stage('host-lobby', { needs: ['browser-boot'], timeoutMs: 90_000 }, hostLobby);
    const solo = () => stage('solo-autopilot', { needs: ['browser-boot'], timeoutMs: 240_000 }, soloAutopilot);
    // With no way into online play, still prove the hooks the race stages will rely on.
    const noWayIn = runner.statusOf('host-lobby') === 'MISSING';
    if (noWayIn) await solo();
    await stage('host-key-link', { needs: ['host-lobby'] }, hostKeyLink);
    await stage('guest-join', { needs: ['host-lobby'], timeoutMs: 90_000 }, guestJoin);
    if (options.drop) await stage('lobby-drop-reconnect', { needs: ['guest-join'], timeoutMs: 150_000 }, lobbyDrop);
    await stage('ready-and-course', { needs: ['guest-join'], timeoutMs: 90_000 }, readyAndCourse);
    await stage('race-load', { needs: ['ready-and-course'], timeoutMs: loadMs }, (ctx) => loadRace(ctx, () => clickStart(host)));
    await stage('race-go', { needs: ['race-load'], timeoutMs: 120_000 }, raceGo);
    await stage('race-sync', { needs: ['race-go'], timeoutMs: 60_000 }, raceSync);
    await stage('race-menu', { needs: ['race-go'], timeoutMs: 40_000 }, raceMenu);
    if (options.drop) await stage('race-drop-reconnect', { needs: ['race-go'], timeoutMs: 150_000 }, raceDrop);
    await stage('race-finish', { needs: ['race-go'], timeoutMs: finishMs }, finishRace);
    await stage('shared-results', { needs: ['race-finish'], timeoutMs: 40_000 }, sharedResults);
    if (options.rematch) {
      await stage('rematch', { needs: ['race-finish'], timeoutMs: loadMs + 90_000 }, rematch);
      if (options.fullRematch) {
        await stage('rematch-finish', { needs: ['rematch'], timeoutMs: finishMs }, finishRace);
        await stage('rematch-results', { needs: ['rematch-finish'], timeoutMs: 40_000 }, sharedResults);
      }
    }
    await stage('leave', { needs: ['race-go'], timeoutMs: 90_000 }, leave);
    if (options.solo && !noWayIn) await solo(); // last, so it cannot disturb a live match
    await stage('console-errors', { needs: ['browser-boot'] }, consoleErrors);
  }

  async function close() {
    watch?.stop();
    await Promise.race([browser?.close().catch(() => {}), new Promise((r) => setTimeout(r, 10_000))]);
  }

  return { run, close };
}
