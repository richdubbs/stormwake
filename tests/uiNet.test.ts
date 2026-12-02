/**
 * The online screens: what they send to the app, the lobby and results wording, the in-race name tags (DOM writes
 * only on change) and the HIGH QUALITY / HIGH PERFORMANCE switch. No DOM library: a tiny stand-in where needed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setExtremeKnobOverride, EXTREME_KNOBS } from '../src/core/quality';
import { createOverlayModel } from '../src/app/NetRace';
import { SettingsStore } from '../src/core/SettingsStore';
import type { QualityPreset } from '../src/core/types';
import { DEFAULT_PORT, TRACK_IDS } from '../src/net/protocol/constants';
import type { LobbyInfo, PlayerInfo } from '../src/net/protocol/messages';
import { TRACKS } from '../src/tracks/trackCatalog';
import type { NetOverlayModel, NetResultsView } from '../src/net/uiTypes';
import {
  CONNECT_ERRORS, CONNECT_TABS, FIELD_ORDER, HOST_ADDRESS, HTTPS_NEEDS_WSS, LAP_CHOICES, MAX_PLAYERS, NO_LOBBY, aiText,
  checkConnect, clampLaps, courseShortName, craftName, inviteView, liveryColour, lobbyBanner, matchStatus,
  onlineCourses, pingText, playerStatus, playersKicker, roomCapacity, stagePos,
} from '../src/ui/art/netLogic';
import { netButtonPlan, netStatusText } from '../src/ui/art/resultsLogic';
import { navHandlers } from '../src/ui/kit/nav';
import { createPerfSwitch, perfSwitchView } from '../src/ui/kit/perfSwitch';
import { createNetOverlay, NET_TAG_COUNT } from '../src/ui/screens/NetOverlay';
import type { UIContext } from '../src/ui/types';

// ───────────────────────────── a stand-in DOM that counts writes ─────────────────────────────

let writes = 0;
class FakeText {
  #data: string;
  constructor(data: string) { this.#data = data; }
  get data(): string { return this.#data; }
  set data(v: string) { writes++; this.#data = v; }
}
class FakeElement {
  readonly children: Array<FakeElement | FakeText> = [];
  readonly attrs = new Map<string, string>();
  private readonly classes = new Set<string>();
  private hide = false;
  private transform = '';
  tabIndex = 0;
  readonly style: { transform: string; setProperty(k: string, v: string): void };
  constructor() {
    const self = this;
    this.style = {
      get transform() { return self.transform; },
      set transform(v: string) { writes++; self.transform = v; },
      setProperty: () => undefined,
    };
  }
  get hidden(): boolean { return this.hide; }
  set hidden(v: boolean) { writes++; this.hide = v; }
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
  setAttribute(k: string, v: string): void {
    writes++;
    this.attrs.set(k, v);
    if (k === 'class') for (const c of v.split(/\s+/)) this.classes.add(c);
    if (k === 'hidden') this.hide = true;
  }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  appendChild(c: FakeElement | FakeText): void { this.children.push(c); }
  addEventListener(): void {}
  removeEventListener(): void {}
  remove(): void {}
  all(cls: string): FakeElement[] {
    const out: FakeElement[] = this.classes.has(cls) ? [this] : [];
    for (const c of this.children) if (c instanceof FakeElement) out.push(...c.all(cls));
    return out;
  }
  get text(): string { return this.children.map((c) => (c instanceof FakeText ? c.data : c.text)).join(''); }
}

beforeAll(() => {
  vi.stubGlobal('document', {
    createElement: () => new FakeElement(),
    createTextNode: (s: string) => new FakeText(s),
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

const ctx = (settings = new SettingsStore({ getItem: () => null, setItem: () => undefined })): UIContext =>
  ({ settings, sound: () => undefined, addStyle: () => undefined } as unknown as UIContext);

// ───────────────────────────── host or join ─────────────────────────────

const FORM = { mode: 'join' as const, name: '  Rick ', address: ' 192.168.1.20 ', code: 'abcd-efgh', hostKey: 'secret' };

describe('connect form', () => {
  it('sends a clean join: sanitised name, canonical code, the address as typed, never a host key', () => {
    expect(checkConnect(FORM)).toEqual({
      ok: true, form: { mode: 'join', name: 'Rick', address: '192.168.1.20', code: 'ABCDEFGH', hostKey: '' },
    });
  });
  it('sends the host through its own server on this PC with the host key and no code', () => {
    expect(checkConnect({ ...FORM, mode: 'host', hostKey: ' k3y ' })).toEqual({
      ok: true, form: { mode: 'host', name: 'Rick', address: HOST_ADDRESS, code: '', hostKey: 'k3y' },
    });
    expect(HOST_ADDRESS).toBe(`localhost:${DEFAULT_PORT}`);
    expect(DEFAULT_PORT).toBe(24565);
  });
  it('names the field that is wrong', () => {
    const bad = (patch: Partial<typeof FORM> | { mode: 'host'; hostKey: string }) => {
      const r = checkConnect({ ...FORM, ...patch });
      return r.ok ? 'ok' : r.field;
    };
    expect(bad({ name: '' })).toBe('name');
    expect(bad({ name: '<img src=x>' })).toBe('name');
    expect(bad({ address: 'http://example.com/' })).toBe('address');
    expect(bad({ code: 'abc' })).toBe('code');
    expect(bad({ mode: 'host', hostKey: '   ' })).toBe('hostKey');
    for (const message of Object.values(CONNECT_ERRORS)) expect(message.length).toBeGreaterThan(20);
    expect(FIELD_ORDER.join).toEqual(['name', 'address', 'code']);
    expect(FIELD_ORDER.host).toEqual(['name', 'hostKey']);
  });
});

describe('quick race form', () => {
  const QUICK = { ...FORM, mode: 'quick' as const, lobby: '  wss://lobby.example.com ' };
  it('sends the name and the lobby address, and nothing that belongs to the other tabs', () => {
    expect(checkConnect(QUICK)).toEqual({
      ok: true,
      form: { mode: 'quick', name: 'Rick', address: '', code: '', hostKey: '', lobby: 'wss://lobby.example.com' },
    });
  });
  it('asks for the address first, then the name', () => {
    expect(checkConnect({ ...QUICK, lobby: '', name: '' })).toMatchObject({ ok: false, field: 'lobby' });
    expect(checkConnect({ ...QUICK, lobby: undefined })).toMatchObject({ ok: false, field: 'lobby' });
    expect(checkConnect({ ...QUICK, lobby: 'https://x' })).toMatchObject({ ok: false, field: 'lobby' });
    expect(checkConnect({ ...QUICK, name: '' })).toMatchObject({ ok: false, field: 'name' });
    expect(FIELD_ORDER.quick).toEqual(['lobby', 'name']);
  });
  it('lets an https page use wss:// only', () => {
    expect(checkConnect(QUICK, true).ok).toBe(true);
    for (const lobby of ['ws://192.168.1.20', '192.168.1.20']) {
      expect(checkConnect({ ...QUICK, lobby }, true)).toEqual({ ok: false, field: 'lobby', message: HTTPS_NEEDS_WSS });
      expect(checkConnect({ ...QUICK, lobby }).ok).toBe(true);
    }
  });
  it('has three tabs, and says how many each seats', () => {
    expect(CONNECT_TABS).toEqual(['quick', 'join', 'host']);
    expect(CONNECT_TABS.map(playersKicker)).toEqual([
      'Arcade race · up to 12 players', 'Arcade race · up to 8 players', 'Arcade race · up to 8 players',
    ]);
    expect(NO_LOBBY).toMatch(/No lobby server is set.*Join a friend/);
  });
});

describe('a matched room', () => {
  const player = (pid: number, ready: boolean, connected = true): PlayerInfo => ({
    pid, name: `P${pid}`, boat: 'valkyrie', livery: 0, gold: false, ready, host: false, connected, away: false,
    rttMs: 0, slot: -1,
  });
  const room = (players: PlayerInfo[], startsIn = 0, waitLeft = 0): LobbyInfo =>
    ({ rev: 1, phase: 'lobby', track: 'solaris', laps: 3, players, match: { startsIn, waitLeft } });

  it.each([
    ['alone', room([player(1, true)]), 'Waiting for another player'],
    ['with only a lost player', room([player(1, false), player(2, false, false)]), 'Waiting for another player'],
    ['nobody ready', room([player(1, false), player(2, false)]), 'Ready up to race'],
    ['ready, with no deadline running', room([player(1, true), player(2, false)]), 'Waiting for the others'],
    ['waited for', room([player(1, false), player(2, true)], 0, 33), 'Ready up: you are left out in 33 s'],
    ['waiting', room([player(1, true), player(2, false)], 0, 33), 'Not-ready players are left out in 33 s'],
    ['about to race', room([player(1, true), player(2, true)], 5), 'Race starts in 5 s'],
  ])('says what it is waiting for: %s', (_name, lobby, line) => {
    expect(matchStatus(lobby, 1)).toBe(line);
  });

  it('says nothing beside READY in a private room or during a race', () => {
    const lobby = room([player(1, false), player(2, true)]);
    expect(matchStatus({ ...lobby, match: null }, 1)).toBe('');
    expect(matchStatus({ ...lobby, phase: 'racing' }, 1)).toBe('');
  });

  it('shows the countdown in the banner when the app has nothing of its own to say', () => {
    const lobby = room([player(1, true), player(2, true)], 6);
    expect(lobbyBanner({ banner: '', lobby })).toBe('Everyone is ready. The race starts in 6 s.');
    expect(lobbyBanner({ banner: 'Reconnecting', lobby })).toBe('Reconnecting');
    expect(lobbyBanner({ banner: '', lobby: room([player(1, true)]) })).toBe('');
  });

  it('seats twelve, where a private room seats eight', () => {
    expect([roomCapacity(room([])), roomCapacity({ match: null })]).toEqual([12, 8]);
    expect(MAX_PLAYERS).toBe(8);
  });

  it('offers the next race, not a rematch, and no host buttons', () => {
    const view = { isHost: false, myReady: false, canStart: false, matched: true };
    expect(netButtonPlan(view).map((p) => [p.action, p.label])).toEqual([['rematch', 'NEXT RACE'], ['leave', 'LEAVE']]);
    expect(netButtonPlan({ ...view, myReady: true })[0]).toMatchObject({ label: 'READY ✓', pressed: true });
  });
});

describe('lobby wording', () => {
  it('shows each player’s state, worst news first', () => {
    expect(playerStatus({ connected: false, away: true, ready: true })).toEqual({ text: 'DISCONNECTED', tone: 'lost' });
    expect(playerStatus({ connected: true, away: true, ready: true }).text).toBe('AWAY');
    expect(playerStatus({ connected: true, away: false, ready: true }).text).toBe('READY');
    expect(playerStatus({ connected: true, away: false, ready: false }).text).toBe('NOT READY');
    expect(pingText(0)).toBe('—');
    expect(pingText(41.6)).toBe('42 ms');
    expect(pingText(Number.NaN)).toBe('—');
  });
  it('offers only the courses the network accepts, with 1 to 5 laps', () => {
    // the playable courses the protocol names, in catalog order; a locked course is never offered
    const playable = TRACKS.filter((t) => t.playable).map((t) => t.id);
    expect(onlineCourses()).toEqual(playable);
    for (const id of onlineCourses()) expect(TRACK_IDS as readonly string[]).toContain(id);
    const names = { solaris: 'SOLARIS', ironvale: 'IRONVALE', frostmaw: 'FROSTMAW', kowloon: 'KOWLOON', caldera: 'CALDERA', synesthesia: 'SYNESTHESIA' };
    expect(onlineCourses().map(courseShortName)).toEqual(playable.map((id) => names[id as keyof typeof names]));
    expect(LAP_CHOICES).toEqual([1, 2, 3, 4, 5]);
    expect([clampLaps(0), clampLaps(9), clampLaps(Number.NaN), clampLaps(3)]).toEqual([1, 5, 1, 3]);
    expect([aiText(0), aiText(1), aiText(10)]).toEqual(['No AI rivals', '+ 1 AI rival', '+ 10 AI rivals']);
    expect(craftName('valkyrie')).toContain('VALKYRIE');
    expect(liveryColour('valkyrie', 1, false)).toMatch(/^#/);
    expect(liveryColour('valkyrie', 1, true)).not.toBe(liveryColour('valkyrie', 1, false));
  });
  it('says why the lobby cannot start, and the app’s own message wins', () => {
    const lobby = { rev: 1, phase: 'lobby' as const, track: 'solaris' as const, laps: 3, players: [], match: null };
    expect(lobbyBanner({ banner: '', lobby })).toBe('');
    expect(lobbyBanner({ banner: '', lobby: { ...lobby, phase: 'racing' } })).toMatch(/in progress/);
    expect(lobbyBanner({ banner: 'Reconnecting', lobby: { ...lobby, phase: 'racing' } })).toBe('Reconnecting');
  });
  it('shows the code with a dash and a port only when it is not the usual one', () => {
    const info = { code: 'ABCDEFGH', addresses: ['192.168.1.20', '100.64.0.7'], port: DEFAULT_PORT };
    expect(inviteView(info)).toMatchObject({ code: 'ABCD-EFGH', addresses: ['192.168.1.20', '100.64.0.7'] });
    expect(inviteView({ ...info, port: 25000 }).addresses).toEqual(['192.168.1.20:25000', '100.64.0.7:25000']);
    expect(inviteView({ ...info, addresses: [] }).note).toMatch(/only listens on this PC/);
  });
});

// ───────────────────────────── online results ─────────────────────────────

describe('online results buttons', () => {
  const view: NetResultsView = { isHost: true, myReady: false, readyCount: 1, humanCount: 2, canStart: false, status: '' };
  it('gives the host start (when it can), lobby and leave', () => {
    expect(netButtonPlan(view).map((p) => [p.action, p.enabled])).toEqual([
      ['startRematch', false], ['toLobby', true], ['leave', true],
    ]);
    expect(netButtonPlan({ ...view, canStart: true })[0]!.enabled).toBe(true);
  });
  it('gives a guest a rematch toggle and leave', () => {
    const guest = netButtonPlan({ ...view, isHost: false });
    expect(guest.map((p) => p.action)).toEqual(['rematch', 'leave']);
    expect(guest[0]).toMatchObject({ label: 'REMATCH', pressed: false });
    expect(netButtonPlan({ ...view, isHost: false, myReady: true })[0]).toMatchObject({ label: 'READY ✓', pressed: true });
  });
  it('counts who is ready and adds the app’s own line', () => {
    expect(netStatusText(view)).toBe('1 / 2 ready');
    expect(netStatusText({ ...view, status: 'Waiting for the host' })).toBe('1 / 2 ready  ·  Waiting for the host');
    expect(netStatusText({ ...view, humanCount: 1 })).toBe('');
  });
});

// ───────────────────────────── in-race overlay ─────────────────────────────

describe('in-race name tags', () => {
  const model = (): NetOverlayModel => ({
    banner: '', sub: '',
    tags: Array.from({ length: 11 }, () => ({ visible: false, x: 0, y: 0, name: '', state: 'ok' as const })),
  });
  it('has a tag for every other boat on the grid, in the app and in the overlay', () => {
    expect(createOverlayModel().tags).toHaveLength(NET_TAG_COUNT);
    const overlay = createNetOverlay(ctx(), () => 1);
    const full = createOverlayModel();
    full.tags.forEach((t, i) => Object.assign(t, { visible: true, x: 10 * i, y: 10, name: `P${i}` }));
    overlay.update(full);
    const shown = (overlay.el as unknown as FakeElement).all('nv-tag').filter((n) => !n.hidden);
    expect(shown.map((n) => n.text)).toEqual(Array.from({ length: 11 }, (_, i) => `P${i}`));
  });
  it('converts CSS px to stage px and writes only what changed', () => {
    expect(stagePos(960, 1.5)).toBe(640);
    expect(stagePos(100.2, 1)).toBe(100);
    const overlay = createNetOverlay(ctx(), () => 1.5);
    const root = overlay.el as unknown as FakeElement;
    const m = model();
    Object.assign(m.tags[0]!, { visible: true, x: 300, y: 150, name: 'O <b>dd</b>', state: 'ok' });
    overlay.update(m);
    expect(NET_TAG_COUNT).toBe(11);
    const first = root.all('nv-tag')[0]!;
    expect(first.style.transform).toBe('translate(200px, 100px)');
    expect(first.hidden).toBe(false);
    expect(first.text).toBe('O <b>dd</b>'); // a remote name is only ever a text node
    writes = 0;
    overlay.update(m);
    m.tags[0]!.x = 300.2; // under half a stage pixel
    overlay.update(m);
    expect(writes).toBe(0);
    m.tags[0]!.x = 330;
    overlay.update(m);
    expect(writes).toBe(1);
    overlay.update(null);
    expect(root.hidden).toBe(true);
  });
});

// ───────────────────────────── the graphics switch ─────────────────────────────

describe('HIGH QUALITY / HIGH PERFORMANCE switch', () => {
  afterAll(() => { setExtremeKnobOverride(null); });

  it('lights a side for the two switch presets and reads CUSTOM for a detailed one', () => {
    expect(perfSwitchView('extreme').mode).toBe('quality');
    expect(perfSwitchView('high').mode).toBe('performance');
    for (const [preset, name] of [['ultra', 'ULTRA'], ['medium', 'MEDIUM'], ['low', 'LOW']] as const) {
      expect(perfSwitchView(preset)).toMatchObject({ mode: null, heading: `CUSTOM: ${name}` });
    }
    expect(perfSwitchView('high').heading).toBe('GRAPHICS');
    // the caption names only the extras that are on, and promises no frame rate
    setExtremeKnobOverride(EXTREME_KNOBS);
    expect(perfSwitchView('extreme').caption).toMatch(/^Ultra visuals\./);
    for (const p of ['extreme', 'high', 'low'] as QualityPreset[]) expect(perfSwitchView(p).caption).not.toMatch(/fps/i);
  });

  it('is driven by mouse-free presses and lets focus move on past the lit side', () => {
    const settings = new SettingsStore({ getItem: () => null, setItem: () => undefined });
    const moved: string[] = [];
    const sw = createPerfSwitch(ctx(settings), {
      nav: { left: () => { moved.push('left'); return true; }, right: () => false },
    });
    const root = sw.el as unknown as FakeElement;
    const lit = (): string[] => root.all('sw-perf__opt').filter((n) => n.getAttribute('aria-checked') === 'true').map((n) => n.text);
    const nav = navHandlers(sw.el)!;
    expect(settings.settings.quality).toBe('high'); // every launch starts here
    expect(lit()).toEqual(['HIGH PERFORMANCE']);
    expect(nav.left!()).toBe(true);
    expect(settings.settings.quality).toBe('extreme');
    expect(lit()).toEqual(['HIGH QUALITY']);
    expect(moved).toEqual([]);
    expect(nav.left!()).toBe(true); // already lit: the screen takes the press
    expect(moved).toEqual(['left']);
    expect(nav.right!()).toBe(true);
    expect(settings.settings.quality).toBe('high');
    expect(nav.right!()).toBe(false); // passes on to spatial navigation
    nav.confirm!();
    expect(settings.settings.quality).toBe('extreme');
    settings.update({ quality: 'ultra' }); // picked in the settings drawer
    expect(lit()).toEqual([]);
    nav.confirm!();
    expect(settings.settings.quality).toBe('extreme');
    sw.dispose();
    settings.update({ quality: 'high' });
    expect(lit()).toEqual(['HIGH QUALITY']); // unsubscribed
  });
});
