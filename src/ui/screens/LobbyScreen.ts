/**
 * The online lobby. Left: who is here (livery colour, name, craft, ready state, ping, host KICK). Right: the course
 * (the host picks course and laps) and, for the host, the join code and addresses to send. Bottom: LEAVE, CHOOSE
 * CRAFT, READY and, for the host, START RACE.
 *
 * A lobby server's room (lobby.match) is the same screen as QUICK RACE: up to 12 players, nobody is the host, the
 * course is drawn at random and the room starts by itself, so the line beside READY says what it is waiting for.
 *
 * update() changes the existing nodes in place, so the highlight never jumps while pings and ready marks change.
 * Esc / B arms LEAVE and a second press leaves: one stray key must not drop a player out of the match.
 */
import type { LobbyView } from '../../net/uiTypes';
import type { PlayerInfo } from '../../net/protocol/messages';
import type { PlayableTrackId } from '../../core/types';
import { DEFAULT_LAPS } from '../../net/protocol/constants';
import {
  LAP_CHOICES, aiText, clampLaps, courseName, courseShortName, craftName, inviteView, lapsText, liveryColour,
  lobbyBanner, matchStatus, onlineCourses, pingText, playerStatus, roomCapacity,
} from '../art/netLogic';
import { button, hintBar, segmentedRow } from '../kit/controls';
import { AttrCell, Disposer, StyleCell, TextCell, el } from '../kit/dom';
import type { BaseScreen, UIContext } from '../types';
import { createArmButton, type ArmButton } from './armButton';

export const LOBBY_CSS = /* css */ `
.lb-wrap { position: absolute; top: 0; bottom: 0; left: 50%; width: 1216px; margin-left: -608px; pointer-events: none; }
.lb-head { position: absolute; left: 0; top: 20px; }
.lb-kicker { font-size: 13px; letter-spacing: .3em; text-transform: uppercase; color: var(--sw-cyan); text-shadow: 0 1px 2px #000; }
.lb-title { margin: 2px 0 0; font-size: 50px; line-height: 1; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: #fff; text-shadow: 0 0 22px var(--sw-cyan-glow), 0 3px 0 rgba(0,0,0,.55); }
.lb-banner { position: absolute; left: 252px; right: 120px; top: 34px; min-height: 40px; display: flex; align-items: center; padding: 6px 16px; font-style: normal; font-weight: 600; font-size: 15px; line-height: 1.3;
  font-stretch: normal; font-variation-settings: normal; color: #ffe6b0; background: rgba(46,30,2,.86); border-left: 4px solid var(--sw-amber); }
.lb-banner:empty { display: none; }
.lb-wrap.is-matched .lb-banner { left: 300px; } /* QUICK RACE is the longer title */

.lb-players, .lb-side { position: absolute; top: 108px; bottom: 132px; }
.lb-players { left: 0; width: 776px; }
.lb-side { right: 0; width: 424px; }
.lb-players::before, .lb-side::before { background: linear-gradient(160deg, rgba(10,22,36,.93), rgba(4,9,15,.9)); }
.lb-pad { position: absolute; inset: 0; display: flex; flex-direction: column; padding: 14px 20px 14px; }
.lb-cols, .lb-row { display: grid; grid-template-columns: 8px minmax(0,1.35fr) minmax(0,1fr) 118px 62px 108px; column-gap: 10px; align-items: center; }
.lb-cols { padding: 0 8px 6px; font-size: 13px; letter-spacing: .14em; text-transform: uppercase; color: var(--sw-dim); border-bottom: 1px solid rgba(130,225,255,.35); }
.lb-rows { display: flex; flex-direction: column; gap: 3px; padding-top: 5px; }
.lb-row { height: 43px; padding: 0 8px; background: rgba(120,170,200,.09); }
.lb-row.is-me { background: linear-gradient(90deg, rgba(8,74,96,.86), rgba(8,60,80,.62)); box-shadow: inset 0 0 0 1.5px var(--sw-cyan); }
.lb-chip { width: 8px; height: 29px; background: var(--chip, #fff); box-shadow: 0 0 8px var(--chip, #fff); }
.lb-who { display: flex; align-items: center; gap: 7px; min-width: 0; }
.lb-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; font-size: 19px; letter-spacing: .03em; color: #fff; }
.lb-tag { flex: none; height: 18px; display: inline-flex; align-items: center; padding: 0 7px; font-size: 13px; font-weight: 800; letter-spacing: .1em; color: #021018; background: var(--sw-cyan); clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%); }
.lb-tag--host { background: var(--sw-gold); }
.lb-craft { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 15px; text-transform: uppercase; color: #c4dbea; }
.lb-state { font-size: 15px; font-weight: 800; letter-spacing: .1em; white-space: nowrap; color: var(--sw-dim); }
.lb-state[data-tone="ready"] { color: var(--sw-emerald); }
.lb-state[data-tone="away"] { color: var(--sw-amber); }
.lb-state[data-tone="lost"] { color: #d9a2ff; }
.lb-ping { font-size: 13px; text-align: right; color: #c4dbea; }
.lb-kick { display: flex; justify-content: flex-end; }
.lb-kick .sw-btn { min-height: 30px; font-size: 14px; padding: 0 12px; white-space: nowrap; }
.lb-foot { margin-top: auto; display: flex; justify-content: space-between; align-items: baseline; padding: 0 8px; font-size: 15px; letter-spacing: .1em; text-transform: uppercase; color: var(--sw-dim); }
/* more than eight players: twelve rows fit in the same panel */
.lb-players.is-dense .lb-rows { gap: 2px; }
.lb-players.is-dense .lb-row { height: 28px; }
.lb-players.is-dense .lb-chip { height: 19px; }
.lb-players.is-dense .lb-name { font-size: 16px; }
.lb-players.is-dense .lb-craft, .lb-players.is-dense .lb-state { font-size: 13px; }
.lb-players.is-dense .lb-tag { height: 16px; }

.lb-side .lb-pad { gap: 8px; overflow: hidden; }
.lb-side .sw-row { flex-wrap: wrap; row-gap: 6px; padding: 7px 12px 9px; }
.lb-side .sw-row__name { flex: 1 1 100%; font-size: 14px; letter-spacing: .16em; color: var(--sw-dim); }
.lb-side .sw-seg { flex: 1 1 100%; }
.lb-side .sw-seg__opt { flex: 1 1 0; min-width: 0; padding: 6px 2px; font-size: 15px; letter-spacing: .05em; white-space: nowrap; }
.lb-course { font-size: 24px; letter-spacing: .04em; text-transform: uppercase; color: #fff; }
.lb-courselaps { font-size: 15px; letter-spacing: .14em; color: var(--sw-dim); text-transform: uppercase; }
.lb-invite { margin-top: auto; display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px solid rgba(130,225,255,.25); }
.lb-code { font-size: 34px; line-height: 1.05; letter-spacing: .12em; color: var(--sw-gold); }
.lb-addr { display: flex; flex-wrap: wrap; gap: 2px 16px; max-height: 46px; overflow: hidden; font-size: 16px; color: #fff; }
.lb-code, .lb-addr { user-select: text; -webkit-user-select: text; pointer-events: auto; }
.lb-note { margin: 0; font-size: 13px; line-height: 1.3; }
.lb-rule { margin: auto 0 0; padding-top: 10px; border-top: 1px solid rgba(130,225,255,.25); font-size: 15px; line-height: 1.45; }

.lb-bar { position: absolute; left: 0; right: 0; bottom: 58px; height: 56px; display: flex; align-items: center; gap: 12px; }
.lb-bar .sw-btn { white-space: nowrap; }
.lb-bar__gap { flex: 1 1 auto; }
.lb-wait { font-size: 14px; letter-spacing: .06em; color: var(--sw-ink); text-shadow: 0 1px 3px #000, 0 0 8px #000; text-align: right; max-width: 230px; line-height: 1.25; }
.lb-ready.sw-btn[aria-pressed="true"] { --edge: #b8ffda; color: #02180d; }
.lb-ready.sw-btn[aria-pressed="true"]::before { background: linear-gradient(180deg, #7dffc0, #17c877); }
.lb-hints { position: absolute; left: 0; bottom: 20px; white-space: nowrap; text-shadow: 0 1px 3px #000, 0 0 10px #000; }
`;

export interface LobbyScreen extends BaseScreen {
  show(view: LobbyView): void;
  update(view: LobbyView): void;
}

/** With more players than this the rows are packed closer. */
const DENSE_ABOVE = 8;

/** 'A, B or C'. */
const anyOf = (names: readonly string[]): string =>
  (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]!}`);

interface Row {
  readonly el: HTMLElement;
  readonly name: TextCell;
  readonly host: HTMLElement;
  readonly me: HTMLElement;
  readonly craft: TextCell;
  readonly status: TextCell;
  readonly tone: AttrCell;
  readonly ping: TextCell;
  readonly chip: StyleCell;
  readonly kickSlot: HTMLElement;
  kick: ArmButton | null;
}

export function createLobbyScreen(ctx: UIContext): LobbyScreen {
  ctx.addStyle('net-lobby', LOBBY_CSS);
  const dispose = new Disposer();
  const net = () => ctx.multiplayer ?? null;
  let view: LobbyView | null = null;
  const me = (): PlayerInfo | undefined => view?.lobby.players.find((p) => p.pid === view!.myPid);

  // ── players ───────────────────────────────────────────────────────────────────
  const rows = new Map<number, Row>();
  const rowBox = el('div', { class: 'lb-rows' });
  const countText = new TextCell('');
  const aiLine = new TextCell('');
  const players = el('div', { class: 'sw-panel sw-panel--flat lb-players' },
    el('div', { class: 'lb-pad' },
      el('div', { class: 'lb-cols' }, el('span', {}), el('span', {}, 'Pilot'), el('span', {}, 'Craft'),
        el('span', {}, 'Status'), el('span', { style: 'text-align:right' }, 'Ping'), el('span', {})),
      rowBox,
      el('div', { class: 'lb-foot' }, el('span', {}, countText.node), el('span', {}, aiLine.node))));

  const makeRow = (): Row => {
    const name = new TextCell('');
    const craft = new TextCell('');
    const status = new TextCell('');
    const ping = new TextCell('');
    const chip = el('span', { class: 'lb-chip' });
    const host = el('span', { class: 'lb-tag lb-tag--host' }, 'HOST');
    const mine = el('span', { class: 'lb-tag' }, 'YOU');
    const state = el('span', { class: 'lb-state' }, status.node);
    const kickSlot = el('span', { class: 'lb-kick' });
    const root = el('div', { class: 'lb-row' },
      chip,
      el('span', { class: 'lb-who' }, el('span', { class: 'lb-name' }, name.node), host, mine),
      el('span', { class: 'lb-craft' }, craft.node),
      state,
      el('span', { class: 'lb-ping sw-num' }, ping.node),
      kickSlot);
    return {
      el: root, name, host, me: mine, craft, status, ping, kickSlot, kick: null,
      tone: new AttrCell(state, 'data-tone'), chip: new StyleCell(chip, '--chip'),
    };
  };

  const paintPlayers = (v: LobbyView): void => {
    const present = new Set<number>();
    let lostFocus = false;
    v.lobby.players.forEach((p, i) => {
      present.add(p.pid);
      let row = rows.get(p.pid);
      if (!row) { row = makeRow(); rows.set(p.pid, row); }
      row.name.set(p.name);
      row.host.hidden = !p.host;
      row.me.hidden = p.pid !== v.myPid;
      row.el.classList.toggle('is-me', p.pid === v.myPid);
      row.craft.set(craftName(p.boat));
      const s = playerStatus(p);
      row.status.set(s.text);
      row.tone.set(s.tone);
      row.ping.set(pingText(p.rttMs));
      row.chip.set(liveryColour(p.boat, p.livery, p.gold));
      const kickable = v.isHost && p.pid !== v.myPid;
      if (kickable && !row.kick) {
        const pid = p.pid;
        row.kick = createArmButton(ctx, 'Kick', 'Confirm?', () => net()?.kickPlayer(pid), { variant: 'danger', size: 'sm' });
        row.kickSlot.appendChild(row.kick.el);
      } else if (!kickable && row.kick) {
        lostFocus ||= row.kick.el.classList.contains('is-focus');
        row.kick.disarm();
        row.kick.el.remove();
        row.kick = null;
      }
      // move a node only when the order really changed
      if (rowBox.children[i] !== row.el) rowBox.insertBefore(row.el, rowBox.children[i] ?? null);
    });
    for (const [pid, row] of rows) {
      if (present.has(pid)) continue;
      lostFocus ||= row.kick?.el.classList.contains('is-focus') === true;
      row.kick?.disarm();
      row.el.remove();
      rows.delete(pid);
    }
    if (lostFocus) ctx.focus(ready);
    players.classList.toggle('is-dense', v.lobby.players.length > DENSE_ABOVE);
    countText.set(`${v.lobby.players.length} / ${roomCapacity(v.lobby)} players`);
    aiLine.set(aiText(v.aiCount));
  };

  // ── course ────────────────────────────────────────────────────────────────────
  const courses = onlineCourses();
  const setCourse = (track: PlayableTrackId, laps: number): void => net()?.setCourse(track, clampLaps(laps));
  const courseRow = segmentedRow<PlayableTrackId>('Course', courses.map((id) => ({ value: id, label: courseShortName(id) })),
    courses[0]!, (id) => setCourse(id, Number(lapRow.get())), ctx.sound);
  const lapRow = segmentedRow<string>('Laps', LAP_CHOICES.map((n) => ({ value: String(n), label: String(n) })),
    '3', (laps) => setCourse(courseRow.get(), Number(laps)), ctx.sound);
  const guestCourse = new TextCell('');
  const guestLaps = new TextCell('');
  const guestBox = el('div', {}, el('div', { class: 'lb-course' }, guestCourse.node), el('div', { class: 'lb-courselaps' }, guestLaps.node));
  const hostBox = el('div', { style: 'display:flex;flex-direction:column;gap:8px' }, courseRow.el, lapRow.el);

  const codeText = new TextCell('');
  const noteText = new TextCell('');
  const addresses = el('div', { class: 'lb-addr sw-num' });
  let shownAddresses = '';
  const invite = el('div', { class: 'lb-invite' },
    el('span', { class: 'sw-label' }, 'Join code'),
    el('div', { class: 'lb-code sw-num' }, codeText.node),
    el('span', { class: 'sw-label' }, 'Your address'),
    addresses,
    el('p', { class: 'sw-body lb-note' }, noteText.node));
  /** What stands where a private room has its join code: how a matched room goes. */
  const rule = el('p', { class: 'sw-body lb-rule' },
    `The race starts once two or more players are here and all are ready. Its course is drawn then: ${
      anyOf(courses.map(courseName))}. Computer boats fill the other places.`);
  const side = el('div', { class: 'sw-panel sw-panel--flat lb-side' },
    el('div', { class: 'lb-pad' },
      el('h3', { class: 'sw-h3 sw-cyan' }, 'The race'), hostBox, guestBox, invite, rule));

  // ── bottom bar ────────────────────────────────────────────────────────────────
  const leave = createArmButton(ctx, 'Leave', 'Confirm leave?', () => net()?.leaveMatch(), { variant: 'danger', size: 'md' });
  const craft = button('Choose craft', { onClick: () => net()?.chooseCraft() }, ctx.sound);
  const toggleReady = (): void => { const mine = me(); if (mine) net()?.setReady(!mine.ready); };
  const readyText = new TextCell('Ready up');
  const ready = button(el('span', {}, readyText.node), { size: 'lg', onClick: toggleReady }, ctx.sound);
  ready.classList.add('lb-ready');
  const start = button('Start race', { variant: 'primary', size: 'lg', onClick: () => net()?.startRace() }, ctx.sound);
  const waitText = new TextCell('');
  const wait = el('span', { class: 'lb-wait' }, waitText.node);

  const titleText = new TextCell('Lobby');
  const title = el('div', { class: 'lb-head' },
    el('div', { class: 'lb-kicker' }, 'Online · arcade race'),
    el('h1', { class: 'lb-title' }, titleText.node));
  const bannerText = new TextCell('');
  const banner = el('div', { class: 'lb-banner', role: 'status', aria: { live: 'polite' } }, bannerText.node);
  const wrap = el('div', { class: 'lb-wrap' }, title, banner, players, side,
    el('div', { class: 'lb-bar' }, leave.el, el('span', { class: 'lb-bar__gap' }), wait, craft, ready, start),
    el('div', { class: 'lb-hints' }, hintBar([
      { kb: '← ↑ → ↓', pad: 'D-PAD', label: 'Select' },
      { kb: 'ENTER', pad: 'A', label: 'Confirm' },
      { kb: 'ESC ESC', pad: 'B B', label: 'Leave' },
    ])));
  const root = el('div', { class: 'sw-screen lb' }, wrap);

  function paint(v: LobbyView): void {
    view = v;
    bannerText.set(lobbyBanner(v));
    paintPlayers(v);

    const matched = v.lobby.match !== null;
    wrap.classList.toggle('is-matched', matched);
    titleText.set(matched ? 'Quick race' : 'Lobby');
    const track = v.lobby.track;
    const hostWasFocused = !v.isHost && [courseRow.el, lapRow.el].some((n) => n.classList.contains('is-focus'));
    hostBox.hidden = !v.isHost;
    guestBox.hidden = v.isHost;
    courseRow.set(track);
    lapRow.set(String(clampLaps(v.lobby.laps)));
    // In a matched room `track` is only what stands behind the menu: the course is not drawn until the race starts.
    guestCourse.set(matched ? 'Random course' : courseName(track));
    guestLaps.set(matched ? `${lapsText(DEFAULT_LAPS)} · picked at the start`
      : `${lapsText(v.lobby.laps)} · the host picks`);
    rule.hidden = !matched;

    const info = v.isHost && v.hostInfo ? inviteView(v.hostInfo) : null;
    invite.hidden = info === null;
    if (info) {
      codeText.set(info.code);
      noteText.set(info.note);
      const joined = info.addresses.join('|');
      if (joined !== shownAddresses) {
        shownAddresses = joined;
        addresses.replaceChildren(...info.addresses.map((a) => el('span', {}, a)));
      }
    }

    const mine = me();
    readyText.set(mine?.ready ? 'Ready ✓' : 'Ready up');
    ready.setAttribute('aria-pressed', String(mine?.ready === true));
    const startWasFocused = !v.isHost && start.classList.contains('is-focus');
    start.hidden = !v.isHost;
    if (v.canStart) start.removeAttribute('data-locked'); else start.setAttribute('data-locked', '');
    waitText.set(matched ? matchStatus(v.lobby, v.myPid)
      : v.lobby.phase !== 'lobby' ? ''
        : v.isHost ? (v.canStart ? '' : 'Start unlocks when every guest is ready.')
          : mine?.ready ? 'Waiting for the host to start.' : '');
    if (hostWasFocused || startWasFocused) ctx.focus(ready);
  }

  return {
    el: root,
    show(v) { leave.disarm(); paint(v); },
    update(v) { paint(v); },
    hide() {
      leave.disarm();
      for (const row of rows.values()) row.kick?.disarm();
    },
    onNav(nav) {
      if (nav === 'back') {
        // first press highlights and arms LEAVE, the second one leaves
        ctx.focus(leave.el);
        ctx.sound('back');
        leave.press();
        return true;
      }
      // A lone pad Start: the host starts when it can, otherwise it toggles ready (Enter's own 'start' is dropped).
      if (nav === 'start') {
        if (view?.isHost && view.canStart) net()?.startRace(); else toggleReady();
        ctx.sound('select');
        return true;
      }
      return false;
    },
    defaultFocus: () => ready,
    dispose() { dispose.dispose(); root.remove(); },
  };
}
