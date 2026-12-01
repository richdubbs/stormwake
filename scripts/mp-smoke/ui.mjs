/**
 * The online screens, driven the way a player drives them: real clicks and key presses on the real DOM. Every
 * selector the test depends on is in this file (sources: src/ui/screens/*.ts).
 */
import { Missing } from './runner.mjs';

export const SEL = {
  onlineEntry: '.ts-online', // TrackSelectScreen, only when UIOptions.multiplayer is given
  formTab: '.mp-tab',
  field: (key) => `.mp-input[data-field="${key}"]`,
  connect: '.mp-connect',
  formStatus: '.mp-status',
  lobbyRow: '.lb-row',
  lobbyCode: '.lb-code',
  lobbyBanner: '.lb-banner',
  ready: '.lb-ready',
  lobbyButton: '.lb-bar .sw-btn',
  lobbyLeave: '.lb-bar .sw-arm',
  netMenuLeave: '.nm .sw-arm',
  resultRow: '.rs .rs-row',
  resultAction: (action) => `.rs .rs-actions [data-action="${action}"]`,
};

export async function waitScreen(ctx, player, names, { timeoutMs = 15_000, what } = {}) {
  const wanted = [].concat(names);
  return ctx.until(async () => {
    const screen = await player.screen();
    return wanted.includes(screen) ? screen : null;
  }, {
    timeoutMs,
    what: what ?? `${player.label} to show the ${wanted.join(' or ')} screen`,
    detail: async () => `${player.label} is on "${await player.screen()}"`,
  });
}

const click = async (player, locator, what) => {
  try {
    await locator.click({ timeout: 8000 });
  } catch (error) {
    throw new Error(`${player.label} could not click ${what}: ${error.message.split('\n')[0]}`);
  }
};

/** From wherever the game is after boot to the ONLINE RACE screen. */
export async function openOnline(ctx, player) {
  let screen = await player.screen();
  if (screen === 'multiplayer' || screen === 'lobby') return screen;
  if (screen === 'title') {
    // PRESS START ignores a press that comes too soon after the screen appears, so press until it moves.
    screen = await ctx.until(async () => {
      const now = await player.screen();
      if (now !== 'title') return now;
      await player.page.keyboard.press('Enter');
      return null;
    }, { timeoutMs: 15_000, everyMs: 900, what: `${player.label} to leave the title screen` });
  }
  if (screen === 'multiplayer') return screen;
  await waitScreen(ctx, player, 'trackSelect');
  const entry = player.page.locator(SEL.onlineEntry);
  if ((await entry.count()) === 0) {
    throw new Missing('the course select screen has no ONLINE RACE button: the app does not offer multiplayer',
      'pass UIOptions.multiplayer (an object with the MultiplayerUIActions of src/net/uiTypes.ts) to createUI in src/app/App.ts');
  }
  await ctx.sleep(500);
  await click(player, entry, 'ONLINE RACE');
  try {
    await waitScreen(ctx, player, 'multiplayer', { timeoutMs: 5000 });
  } catch {
    throw new Missing('ONLINE RACE is shown but does not open the online screen',
      'openMultiplayer() must call ui.showMultiplayer(view)');
  }
  return 'multiplayer';
}

const formStatus = (player) => player.page.evaluate((selector) => {
  const node = document.querySelector(selector);
  return node ? `${node.dataset.tone}: ${node.textContent}` : '(no status line)';
}, SEL.formStatus);

/** Fills the host or join form, connects, and waits for the lobby. Returns what the test had to work around. */
export async function connectToLobby(ctx, player, form) {
  const { page } = player;
  await openOnline(ctx, player);
  const found = { prefilledHostKey: null };
  if ((await player.screen()) !== 'lobby') {
    const tab = page.locator(SEL.formTab).filter({ hasText: form.mode === 'host' ? /host a race/i : /join a friend/i });
    await clickUntil(ctx, player, tab,
      async () => (await tab.getAttribute('aria-selected', { timeout: 2000 })) === 'true', `the ${form.mode} tab`);
    await page.locator(SEL.field('name')).fill(form.name);
    if (form.mode === 'host') {
      const field = page.locator(SEL.field('hostKey'));
      found.prefilledHostKey = (await field.inputValue()).trim() === form.hostKey;
      if (!found.prefilledHostKey) await field.fill(form.hostKey);
    } else {
      await page.locator(SEL.field('address')).fill(form.address);
      await page.locator(SEL.field('code')).fill(form.code);
    }
    const before = (await player.net()).opened;
    await ctx.sleep(300);
    await click(player, page.locator(SEL.connect), 'Connect');
    try {
      await waitScreen(ctx, player, 'lobby', { timeoutMs: 15_000 });
    } catch {
      const net = await player.net();
      const status = await formStatus(player);
      if (net.opened === before) {
        throw new Missing(`${player.label} pressed Connect and no socket was opened (status line "${status}")`,
          'connect(form) must build the ws URL and call MatchSession.connect');
      }
      const rejected = net.reject.at(-1);
      if (rejected) throw new Error(`the server refused ${player.label}: ${rejected.why} (status line "${status}")`);
      if (net.welcome.length > 0) {
        throw new Missing(`the server welcomed ${player.label} but the game did not show the lobby`,
          'MatchListener.lobby / phase("lobby") must call ui.showLobby(view)');
      }
      throw new Error(`${player.label} did not reach the lobby (status line "${status}", sockets ${net.urls.join(' ')})`);
    }
  }
  return found;
}

export function readLobby(player) {
  return player.page.evaluate((sel) => {
    const text = (node) => (node?.textContent ?? '').trim();
    return {
      rows: [...document.querySelectorAll(sel.lobbyRow)].map((row) => {
        const [hostTag, youTag] = row.querySelectorAll('.lb-tag');
        return {
          name: text(row.querySelector('.lb-name')), state: text(row.querySelector('.lb-state')),
          host: hostTag ? !hostTag.hidden : false, me: youTag ? !youTag.hidden : false,
        };
      }),
      code: text(document.querySelector(sel.lobbyCode)),
      banner: text(document.querySelector(sel.lobbyBanner)),
    };
  }, { lobbyRow: SEL.lobbyRow, lobbyCode: SEL.lobbyCode, lobbyBanner: SEL.lobbyBanner });
}

export const rowFor = (lobby, name) => lobby.rows.find((r) => r.name === name);

export async function chooseCourse(ctx, host, track, laps) {
  const option = (row, value) => host.page.locator('.lb-side .sw-row')
    .filter({ has: host.page.locator('.sw-row__name', { hasText: row }) })
    .locator('.sw-seg__opt').filter({ hasText: new RegExp(`^${value}$`, 'i') });
  await click(host, option('Course', track), `course ${track}`);
  await ctx.sleep(300);
  await click(host, option('Laps', String(laps)), `${laps} lap(s)`);
}

export const clickReady = (player) => click(player, player.page.locator(SEL.ready), 'READY UP');
export const startButton = (host) => host.page.locator(SEL.lobbyButton).filter({ hasText: /start race/i });
export const clickStart = (host) => click(host, startButton(host), 'START RACE');
export const isUnlocked = async (locator) =>
  (await locator.count()) > 0 && (await locator.getAttribute('data-locked', { timeout: 2000 })) === null;

/**
 * Clicks until the click is seen to have worked: UIRoot swallows one that lands right after a screen switch.
 * `done` must be true once it has, and a second click must then be harmless or not made.
 */
async function clickUntil(ctx, player, locator, done, what) {
  await ctx.until(async () => {
    if (await done()) return true;
    await click(player, locator, what);
    await ctx.sleep(150);
    return done();
  }, { timeoutMs: 10_000, everyMs: 700, what: `${player.label}'s click on ${what} to take effect` });
}

/** Records what happens to an arm-to-confirm button, so that a LEAVE that does nothing can be explained. */
const traceButton = (player, selector) => player.page.evaluate((css) => {
  const button = document.querySelector(css);
  const root = document.querySelector('.sw-root');
  const log = (window.__mpTrace = []);
  if (!button || !root) return;
  const started = performance.now();
  const say = (text) => {
    if (log.length < 60 && window.__mpTrace === log) log.push(`${Math.round(performance.now() - started)} ms ${text}`);
  };
  new MutationObserver(() => say(`button: ${button.classList.contains('is-armed') ? 'armed' : 'not armed'}`
    + `${button.classList.contains('is-focus') ? ', focused' : ''}${button.isConnected ? '' : ', detached'}`))
    .observe(button, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(() => say(`screen: ${root.dataset.screen}`))
    .observe(root, { attributes: true, attributeFilter: ['data-screen'] });
  for (const type of ['pointerdown', 'click']) {
    document.addEventListener(type, (e) => say(`${type} on "${e.target.closest?.('button')?.textContent ?? e.target.className}"`), true);
  }
}, selector);

export const buttonTrace = (player) => player.page.evaluate(() => (window.__mpTrace ?? []).join('\n'));

/**
 * LEAVE buttons arm on the first press and act on a second one made within 3 s that is not a double tap. Two clicks
 * sent one at a time to a busy headless page can arrive further apart than that (seen in practice), so Playwright
 * only checks that the button can be clicked (visible, still, not covered), and both presses are timed in the page.
 */
export async function pressTwice(ctx, player, selector, what) {
  const target = player.page.locator(selector);
  await traceButton(player, selector);
  try {
    await target.click({ trial: true, timeout: 8000 });
  } catch (error) {
    throw new Error(`${player.label} cannot click ${what}: ${error.message.split('\n')[0]}`);
  }
  const armed = await target.evaluate(async (button) => {
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    // UIRoot swallows a click that lands right after a screen switch, so press until it takes.
    for (let i = 0; i < 16 && !button.classList.contains('is-armed'); i++) {
      button.click();
      await wait(300);
    }
    if (!button.classList.contains('is-armed')) return false;
    await wait(300);
    button.click();
    return true;
  });
  if (!armed) throw new Error(`${what} on the ${player.label} never armed\n${await buttonTrace(player)}`);
}

export function readResults(player) {
  return player.page.evaluate((selector) => ({
    rows: [...document.querySelectorAll(selector)].map((row) => {
      const text = (css) => (row.querySelector(css)?.textContent ?? '').trim();
      return {
        pos: Number(text('.rs-c-pos')), pilot: text('.rs-name'), you: !!row.querySelector('.rs-tag'),
        time: text('.rs-c-time'),
      };
    }),
    status: (document.querySelector('.rs-netstatus')?.textContent ?? '').trim(),
    actions: [...document.querySelectorAll('.rs .rs-actions [data-action]')].map((button) => ({
      action: button.dataset.action, label: button.textContent.trim(), locked: button.hasAttribute('data-locked'),
    })),
  }), SEL.resultRow);
}

export const resultButton = (player, action) => player.page.locator(SEL.resultAction(action));
export const clickResult = (player, action) => click(player, resultButton(player, action), `the ${action} button`);
