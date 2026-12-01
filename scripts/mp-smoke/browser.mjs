/**
 * Headless Chrome with one isolated context per player (own localStorage and sessionStorage, like two PCs).
 *
 * Each page gets a small script before the game loads. It:
 *  - sends the game's fixed host address, ws://localhost:24565, to this run's server instead, so a host server that
 *    someone is really using on 24565 is never touched;
 *  - keeps a record of the JSON messages on the game's socket (window.__mpNet), without the join code, host key or
 *    resume token, so each stage can tell "the game never sent it" from "the server never answered";
 *  - saves a cheap graphics preset on first load, because two games share one GPU here.
 */
import { chromium } from 'playwright-core';

const SAVE_KEY = 'stormwake.save.v1';
const DEFAULT_PORT = '24565';

function pageSetup({ rewritePort, defaultPort, saveKey, quality }) {
  try {
    if (quality && !localStorage.getItem(saveKey)) {
      localStorage.setItem(saveKey, JSON.stringify({ settings: { quality, resolutionScale: 0.6 } }));
    }
  } catch { /* storage blocked: the game starts with its defaults */ }

  const net = {
    opened: 0, urls: [], sent: [], events: [], counts: {}, binaryIn: 0, binaryOut: 0, lobby: null, stalls: [],
    welcome: [], reject: [], load: [], go: [], results: [], notice: [], retire: [], finished: [], closed: [], closes: [],
  };
  window.__mpNet = net;
  const keep = (list, item, max = 200) => {
    list.push(item);
    if (list.length > max) list.shift();
  };
  // How long this page's main thread stood still (see stalls.mjs).
  let beatAt = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (now - beatAt > 1250) keep(net.stalls, { at: Date.now(), ms: Math.round(now - beatAt - 250) }, 100);
    beatAt = now;
  }, 250);
  const NativeSocket = window.WebSocket;
  window.WebSocket = class extends NativeSocket {
    constructor(url, protocols) {
      let target = String(url);
      try {
        const u = new URL(target);
        if (rewritePort && u.port === defaultPort && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) {
          u.hostname = '127.0.0.1';
          u.port = String(rewritePort);
          target = u.href;
        }
      } catch { /* the socket itself will complain */ }
      if (protocols === undefined) super(target);
      else super(target, protocols);
      if (![].concat(protocols ?? []).includes('stormwake')) return;
      this.mpTapped = true;
      net.opened++;
      keep(net.urls, target, 20);
      this.addEventListener('message', (event) => {
        if (typeof event.data !== 'string') {
          net.binaryIn++;
          return;
        }
        let m;
        try { m = JSON.parse(event.data); } catch { return; }
        const at = Date.now();
        net.counts[m.t] = (net.counts[m.t] ?? 0) + 1;
        if (m.t === 'pong') return;
        keep(net.events, { at, dir: 'in', t: m.t, why: m.why ?? m.code ?? '' });
        if (m.t === 'welcome') {
          net.lobby = m.lobby;
          keep(net.welcome, { at, pid: m.pid, host: m.host, raceId: m.raceId, slot: m.slot });
        } else if (m.t === 'lobby') net.lobby = m.lobby;
        else if (Array.isArray(net[m.t])) keep(net[m.t], { at, ...m });
      });
      this.addEventListener('close', (event) => {
        keep(net.closes, { at: Date.now(), code: event.code });
        keep(net.events, { at: Date.now(), dir: 'close', t: 'close', why: String(event.code) });
      });
    }

    send(data) {
      if (this.mpTapped) {
        if (typeof data !== 'string') net.binaryOut++;
        else {
          try {
            const m = JSON.parse(data);
            if (m.t !== 'ping') {
              const entry = { at: Date.now(), t: m.t, raceId: m.raceId ?? 0 };
              keep(net.sent, entry, 400);
              if (m.t !== 'claim' && m.t !== 'bump' && m.t !== 'smash') keep(net.events, { ...entry, dir: 'out', why: '' });
            }
          } catch { /* not ours to judge */ }
        }
      }
      super.send(data);
    }
  };
}

export async function launchBrowser({ headed = false } = {}) {
  const gpuArgs = ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist',
    ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--enable-features=Vulkan'])];
  const launch = {
    headless: !headed,
    args: [...gpuArgs, '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  else launch.channel = 'chrome';
  try {
    return await chromium.launch(launch);
  } catch (first) {
    delete launch.channel; // a Playwright-managed Chromium, if there is one
    try {
      return await chromium.launch(launch);
    } catch {
      throw new Error(`Chrome could not be started (set CHROME_PATH to chrome.exe): ${first.message}`);
    }
  }
}

/** Failed socket attempts are expected while the test itself has cut or stalled the link. */
const NETWORK_NOISE = /WebSocket connection to .* failed|ERR_CONNECTION|ERR_NETWORK|ERR_EMPTY_RESPONSE/i;

export async function openPlayer(browser, { label, name, rewritePort, quality, size }) {
  const [width, height] = size;
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(pageSetup,
    { rewritePort, defaultPort: DEFAULT_PORT, saveKey: SAVE_KEY, quality });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const player = {
    label, name, context, page, errors: [], expectedErrors: [], warnings: [], consoleTail: [], expectNetworkErrors: false,
  };
  const error = (text) => {
    if (player.expectNetworkErrors && NETWORK_NOISE.test(text)) player.expectedErrors.push(text);
    else player.errors.push(text);
  };
  page.on('console', (message) => {
    const text = message.text();
    player.consoleTail.push(`${message.type()}: ${text.slice(0, 600)}`);
    if (player.consoleTail.length > 80) player.consoleTail.shift();
    if (message.type() === 'error') error(text);
    else if (message.type() === 'warning') player.warnings.push(text);
  });
  page.on('pageerror', (e) => error(`pageerror: ${e.stack || e.message}`));
  page.on('requestfailed', (request) => error(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`));

  player.net = () => page.evaluate(() => window.__mpNet);
  player.screen = () => page.evaluate(() => document.querySelector('.sw-root')?.dataset.screen ?? 'none');
  player.text = () => page.evaluate(() => document.querySelector('.sw-root')?.innerText ?? document.body.innerText);
  return player;
}

/**
 * One reading of a page: which screen is up and, in a race, what its simulation says. This is the contract the test
 * has with the game: .sw-root[data-screen], window.__sw (?debug), app.state, and app.race.session in an online race.
 */
export function readGame(player) {
  return player.page.evaluate(() => {
    const app = window.__sw?.app;
    const out = {
      screen: document.querySelector('.sw-root')?.dataset.screen ?? 'none',
      state: app?.state ?? 'no ?debug hooks',
      wall: performance.timeOrigin + performance.now(),
      race: null,
    };
    const race = app?.race;
    if (!race?.session) return out;
    const s = race.session;
    const mine = s.progress[0];
    let finite = true;
    const boats = s.sim.boats.map((b) => {
      const v = [b.position.x, b.position.y, b.position.z, b.velocity.x, b.velocity.y, b.velocity.z, b.speed];
      if (!v.every(Number.isFinite)) finite = false;
      return [b.position.x, b.position.y, b.position.z, b.velocity.x, b.velocity.y, b.velocity.z];
    });
    const peer = race.net?.peer;
    out.race = {
      phase: s.phase, time: s.sim.time, autopilot: !!race.autopilot, lap: s.hud?.lap ?? 0, laps: s.config.laps,
      track: s.config.trackId, finished: !!mine?.finished, distance: mine?.distance ?? 0,
      speedKt: Math.round(s.hud?.speedKt ?? 0), finite, boats,
      // Which local boat each grid slot is on this page (app.race.net.peer, when the game offers it).
      locals: peer?.localOf ? boats.map((_, slot) => peer.localOf(slot)) : null,
    };
    return out;
  });
}

/** Frames per second the page really draws; both games must keep drawing for the race to run. */
export function measureFps(player, ms = 2000) {
  return player.page.evaluate((duration) => new Promise((done) => {
    let frames = 0;
    const started = performance.now();
    const step = (now) => {
      frames++;
      if (now - started < duration) requestAnimationFrame(step);
      else done((frames * 1000) / (now - started));
    };
    requestAnimationFrame(step);
    setTimeout(() => done((frames * 1000) / (performance.now() - started)), duration + 3000);
  }), ms);
}
