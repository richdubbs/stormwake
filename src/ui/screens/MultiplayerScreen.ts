/**
 * ONLINE RACE: quick race, join or host. Three tabs (Q/E, LB/RB, click), real text fields, and one status line.
 *
 * TEXT FIELDS. Each input sits in a navigable row: Enter / A on the row focuses the input; a click focuses it
 * directly. Inside the input Enter commits and moves on (in the last field it connects) and Escape leaves it.
 * InputManager ignores keys typed into a field, and UIRoot leaves Enter / Space / O / G / M alone there.
 * update() never rebuilds a field and never overwrites one that is being typed in.
 *
 * The name, both addresses and the tab last connected from are remembered (settings.saveMultiplayer); the join code
 * and host key never are. An https page blocks join and host, but not quick race, which can use wss://.
 */
import { DEFAULT_LOBBY_URL } from '../../net/client/lobbyDefault';
import { CODE_ALPHABET, CODE_LENGTH, NAME_MAX } from '../../net/protocol/constants';
import { parseLobbyAddress } from '../../net/protocol/text';
import type { ConnectForm, MultiplayerFormView } from '../../net/uiTypes';
import {
  CONNECT_TABS, FIELD_ORDER, HOST_ADDRESS, HTTPS_NEEDS_WSS, NO_LOBBY, checkConnect, playersKicker,
  type ConnectField, type ConnectMode,
} from '../art/netLogic';
import { button, hintBar } from '../kit/controls';
import { Disposer, TextCell, el, retrigger } from '../kit/dom';
import { navHandlers, navigable } from '../kit/nav';
import type { BaseScreen, UIContext } from '../types';

export const NET_FORM_CSS = /* css */ `
.mp-card { position: absolute; left: 50%; top: 50%; width: 660px; height: 596px; margin: -298px 0 0 -330px; display: flex; flex-direction: column; }
.mp-card::before { background: linear-gradient(160deg, rgba(10,22,36,.95), rgba(4,9,15,.93)); }
.mp-pad { flex: 1; display: flex; flex-direction: column; gap: 10px; padding: 18px 28px 18px; }
.mp-kicker { font-size: 13px; letter-spacing: .3em; text-transform: uppercase; color: var(--sw-cyan); }
.mp-title { margin: 2px 0 0; font-size: 44px; line-height: 1; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; color: #fff; text-shadow: 0 0 22px var(--sw-cyan-glow), 0 3px 0 rgba(0,0,0,.5); }
.mp-tabs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
.mp-tab.sw-btn { min-height: 40px; font-size: 19px; }
.mp-tab.sw-btn[aria-selected="true"] { color: #031820; --edge: #fff; }
.mp-tab.sw-btn[aria-selected="true"]::before { background: linear-gradient(180deg, #9ff7ff, #19b6d6); }
.mp-tab.sw-btn[aria-selected="true"].is-focus::before { background: linear-gradient(180deg, #e0fdff, #52dcf2); }
.mp-body { height: 262px; display: flex; flex-direction: column; gap: 8px; }
.mp-help { margin: 0; font-size: 14px; line-height: 1.4; }
.mp-field.sw-row { gap: 12px; min-height: 52px; cursor: text; }
.mp-field .sw-row__name { flex: 0 0 150px; font-size: 17px; white-space: nowrap; }
.mp-input { flex: 1 1 auto; min-width: 0; height: 38px; padding: 0 12px; pointer-events: auto; user-select: text; -webkit-user-select: text;
  font-family: var(--sw-mono); font-size: 18px; font-style: normal; font-weight: 700; letter-spacing: .02em; color: #fff; caret-color: var(--sw-cyan);
  background: rgba(2,8,14,.82); border: 1.5px solid rgba(130,225,255,.45); border-radius: 2px; outline: none; }
.mp-input::placeholder { color: #6f8da3; font-weight: 600; }
.mp-input:focus { border-color: #fff; box-shadow: 0 0 0 2px var(--sw-cyan), 0 0 14px var(--sw-cyan-glow); }
.mp-field.is-bad .mp-input { border-color: var(--sw-amber); box-shadow: 0 0 10px rgba(255,178,26,.55); }
.mp-field--code .mp-input { text-transform: uppercase; letter-spacing: .18em; }
.mp-fixed { display: flex; gap: 12px; align-items: center; padding: 0 14px; font-size: 15px; color: var(--sw-dim); text-transform: uppercase; letter-spacing: .1em; }
.mp-fixed b { font-family: var(--sw-mono); font-style: normal; font-size: 17px; letter-spacing: 0; text-transform: none; color: var(--sw-ink); }
.mp-status { min-height: 44px; display: flex; align-items: center; padding: 6px 14px; font-style: normal; font-weight: 600; font-size: 15px; line-height: 1.35; font-stretch: normal; font-variation-settings: normal;
  color: var(--sw-ink); background: rgba(120,170,200,.08); border-left: 3px solid rgba(130,225,255,.5); }
.mp-status:empty { visibility: hidden; }
.mp-status[data-tone="error"] { border-left-color: var(--sw-amber); background: rgba(255,178,26,.14); color: #ffe6b0; }
.mp-status[data-tone="busy"] { border-left-color: var(--sw-cyan); }
.mp-actions { margin-top: auto; display: flex; gap: 10px; }
.mp-actions .sw-btn--primary { flex: 1 1 auto; }
.mp-hints { position: absolute; left: 50%; bottom: 18px; transform: translateX(-50%); white-space: nowrap; text-shadow: 0 1px 3px #000, 0 0 10px #000; }
`;

export interface MultiplayerScreen extends BaseScreen {
  show(view: MultiplayerFormView): void;
  update(view: MultiplayerFormView): void;
}

interface Field {
  readonly key: ConnectField;
  readonly row: HTMLElement;
  readonly input: HTMLInputElement;
}

interface FieldSpec { label: string; placeholder: string; maxLength: number; cls?: string }

/** What is stored for a typed lobby address: '' for the built-in one, so that a later built-in one takes over. */
const storedLobby = (typed: string): string => (typed.trim() === DEFAULT_LOBBY_URL ? '' : typed.trim());

const FIELDS: Readonly<Record<ConnectField, FieldSpec>> = {
  lobby: { label: 'Lobby server', placeholder: 'wss://lobby.example.com', maxLength: 270 },
  name: { label: 'Your name', placeholder: 'Pilot name', maxLength: NAME_MAX },
  address: { label: 'Host address', placeholder: '192.168.1.20', maxLength: 270 },
  // dashes and spaces are accepted, and O reads as 0, I and L as 1
  code: { label: 'Join code', placeholder: `${CODE_ALPHABET.slice(1, 5)}-${CODE_ALPHABET.slice(5, 9)}`, maxLength: CODE_LENGTH + 4, cls: 'mp-field--code' },
  hostKey: { label: 'Host key', placeholder: 'Filled in by the host window', maxLength: 128 },
};

export function createMultiplayerScreen(ctx: UIContext): MultiplayerScreen {
  ctx.addStyle('net-form', NET_FORM_CSS);
  const dispose = new Disposer();
  const net = () => ctx.multiplayer ?? null;

  let mode: ConnectMode = 'join';
  let view: MultiplayerFormView = {
    mode: 'join', name: '', address: '', code: '', hostKey: '', status: 'idle', message: '', blocked: '',
  };
  /** A local validation message; it wins over the app's until the player types or the app says something new. */
  let localError = '';

  const fields = {} as Record<ConnectField, Field>;
  const makeField = (key: ConnectField): Field => {
    const spec = FIELDS[key];
    const input = el('input', {
      class: 'mp-input',
      attrs: {
        type: 'text', maxlength: spec.maxLength, placeholder: spec.placeholder, autocomplete: 'off', autocapitalize: 'off',
        spellcheck: 'false', autocorrect: 'off', 'data-field': key,
      },
      aria: { label: spec.label },
    });
    const row = el('div', { class: `sw-row mp-field${spec.cls ? ` ${spec.cls}` : ''}` },
      el('span', { class: 'sw-row__name' }, spec.label), input);
    const field: Field = { key, row, input };
    navigable(row, {
      confirm: () => { ctx.sound('select'); input.focus(); },
      blur: () => { if (input.ownerDocument.activeElement === input) input.blur(); },
    });
    dispose.listen(row, 'click', () => input.focus());
    dispose.listen(input, 'focus', () => ctx.focus(row));
    dispose.listen(input, 'input', () => {
      row.classList.remove('is-bad');
      // The lobby address also decides what the status line says before anything is pressed.
      if (localError !== '' || key === 'lobby') { localError = ''; paintStatus(); }
    });
    // committed text: remember the fields that may be remembered
    dispose.listen(input, 'change', () => {
      if (key === 'name') ctx.settings.saveMultiplayer({ name: input.value.trim() });
      else if (key === 'address') ctx.settings.saveMultiplayer({ address: input.value.trim() });
      else if (key === 'lobby') ctx.settings.saveMultiplayer({ lobby: storedLobby(input.value) });
    });
    dispose.listen(input, 'keydown', ((e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        input.blur();
        ctx.focus(row);
        return;
      }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (e.repeat) return;
      input.blur();
      const order = FIELD_ORDER[mode];
      const next = order[order.indexOf(key) + 1];
      if (next === undefined) { submit(); return; }
      ctx.sound('tick');
      fields[next].input.focus();
    }) as EventListener);
    fields[key] = field;
    return field;
  };
  (Object.keys(FIELDS) as ConnectField[]).forEach(makeField);

  // ── tabs ──────────────────────────────────────────────────────────────────────
  const tabButton = (value: ConnectMode, label: string): HTMLButtonElement => {
    const b = button(label, { onClick: () => setMode(value) }, ctx.sound);
    b.classList.add('mp-tab');
    b.setAttribute('role', 'tab');
    return b;
  };
  const tabs: Readonly<Record<ConnectMode, HTMLButtonElement>> = {
    quick: tabButton('quick', 'Quick race'),
    join: tabButton('join', 'Join a friend'),
    host: tabButton('host', 'Host a race'),
  };

  // ── bodies ────────────────────────────────────────────────────────────────────
  const nameSlotQuick = el('div', { style: 'display:contents' });
  const nameSlotJoin = el('div', { style: 'display:contents' });
  const nameSlotHost = el('div', { style: 'display:contents' });
  const quickBody = el('div', { class: 'mp-body' },
    el('p', { class: 'sw-body mp-help' },
      'No code, and nothing to send to anyone: you are put in a room with whoever else is here. Once two or more '
      + 'are in it and all are ready, a race starts on a random course. Computer boats fill the other places.'),
    fields.lobby.row, nameSlotQuick);
  const joinBody = el('div', { class: 'mp-body' },
    el('p', { class: 'sw-body mp-help' }, 'Type the address and the join code your friend sends you. You both need the same copy of the game.'),
    nameSlotJoin, fields.address.row, fields.code.row);
  const hostBody = el('div', { class: 'mp-body' },
    el('p', { class: 'sw-body mp-help' },
      'On this PC, run Host STORMWAKE.cmd and keep its window open. It opens the game with the host key filled in. '
      + 'Press Host, then send your friend your address and the join code from the lobby.'),
    nameSlotHost, fields.hostKey.row,
    el('div', { class: 'mp-fixed' }, 'Server', el('b', {}, HOST_ADDRESS)));

  // ── status + buttons ──────────────────────────────────────────────────────────
  const statusText = new TextCell('');
  const status = el('div', { class: 'mp-status', role: 'status', aria: { live: 'polite' } }, statusText.node);
  const connectText = new TextCell('Connect');
  const connect = button(el('span', {}, connectText.node), { variant: 'primary', size: 'lg', onClick: () => submit() }, ctx.sound);
  connect.classList.add('mp-connect');
  const cancel = button('Cancel', { variant: 'amber', size: 'lg', onClick: () => net()?.cancelConnect() }, ctx.sound);
  const back = button('Back', { variant: 'ghost', size: 'lg', sound: 'back', onClick: () => net()?.closeMultiplayer() }, ctx.sound);
  const kickerText = new TextCell(playersKicker(mode));

  const root = el('div', { class: 'sw-screen mp' },
    el('div', { class: 'sw-panel mp-card' },
      el('div', { class: 'mp-pad' },
        el('div', {},
          el('div', { class: 'mp-kicker' }, kickerText.node),
          el('h1', { class: 'mp-title' }, 'Online race')),
        el('div', { class: 'mp-tabs', role: 'tablist' }, ...CONNECT_TABS.map((m) => tabs[m])),
        quickBody, joinBody, hostBody, status,
        el('div', { class: 'mp-actions' }, connect, cancel, back))),
    el('div', { class: 'mp-hints' }, hintBar([
      { kb: 'ENTER', pad: 'A', label: 'Edit / select' },
      { kb: 'Q E', pad: 'LB RB', label: 'Switch tab' },
      { kb: 'ESC', pad: 'B', label: 'Back' },
    ])));

  // ── behaviour ─────────────────────────────────────────────────────────────────
  const typed = (): ConnectForm => ({
    mode,
    name: fields.name.input.value,
    address: mode === 'host' ? HOST_ADDRESS : mode === 'join' ? fields.address.input.value : '',
    code: mode === 'join' ? fields.code.input.value : '',
    hostKey: mode === 'host' ? fields.hostKey.input.value : '',
    ...(mode === 'quick' ? { lobby: fields.lobby.input.value } : {}),
  });

  const canConnect = (): boolean => view.status !== 'connecting' && (mode === 'quick' || view.blocked === '');

  function paintStatus(): void {
    const connecting = view.status === 'connecting';
    const quick = mode === 'quick';
    // What the app said about a quick race says nothing about the other two tabs, and the other way round.
    const ours = quick === (view.mode === 'quick');
    const said = ours ? view.message : '';
    const lobby = quick ? fields.lobby.input.value.trim() : '';
    const unsafe = view.secure === true && !connecting && parseLobbyAddress(lobby)?.secure === false;
    const error = (quick ? '' : view.blocked) || localError || (unsafe ? HTTPS_NEEDS_WSS : '')
      || (ours && view.status === 'error' ? said : '');
    const busy = quick ? 'Looking for a room…' : 'Connecting…';
    statusText.set(error || said || (connecting ? busy : quick && lobby === '' ? NO_LOBBY : ''));
    status.setAttribute('data-tone', error ? 'error' : connecting ? 'busy' : 'info');
    const idle = quick ? 'Find a race' : mode === 'host' ? 'Host' : 'Connect';
    connectText.set(connecting ? (quick ? 'Searching…' : 'Connecting…') : idle);
    if (canConnect()) connect.removeAttribute('data-locked'); else connect.setAttribute('data-locked', '');
    const wasCancel = cancel.classList.contains('is-focus');
    cancel.hidden = !connecting;
    if (!connecting && wasCancel) ctx.focus(connect);
  }

  function paintMode(): void {
    for (const m of CONNECT_TABS) tabs[m].setAttribute('aria-selected', String(mode === m));
    const nameSlots = { quick: nameSlotQuick, join: nameSlotJoin, host: nameSlotHost };
    nameSlots[mode].appendChild(fields.name.row);
    quickBody.hidden = mode !== 'quick';
    joinBody.hidden = mode !== 'join';
    hostBody.hidden = mode !== 'host';
    kickerText.set(playersKicker(mode));
    for (const f of Object.values(fields)) f.row.classList.remove('is-bad');
    // the touch keyboard's Enter key: NEXT down the form, GO on the last field (which connects)
    const order = FIELD_ORDER[mode];
    for (const f of Object.values(fields)) {
      const at = order.indexOf(f.key);
      if (at >= 0) f.input.setAttribute('enterkeyhint', at === order.length - 1 ? 'go' : 'next');
    }
  }

  function setMode(next: ConnectMode): void {
    if (next === mode || view.status === 'connecting') return;
    mode = next;
    localError = '';
    paintMode();
    paintStatus();
  }

  function submit(): void {
    if (!canConnect()) { ctx.sound('lock'); retrigger(connect, 'sw-shake'); return; }
    const check = checkConnect(typed(), view.secure === true);
    if (!check.ok) {
      localError = check.message;
      const bad = fields[check.field];
      bad.row.classList.add('is-bad');
      ctx.sound('lock');
      retrigger(bad.row, 'sw-shake');
      paintStatus();
      ctx.focus(bad.row);
      return;
    }
    localError = '';
    const { form } = check;
    fields.name.input.value = form.name;
    ctx.settings.saveMultiplayer({
      name: form.name, mode: form.mode,
      ...(form.mode === 'join' ? { address: form.address } : {}),
      ...(form.mode === 'quick' ? { lobby: storedLobby(form.lobby ?? '') } : {}),
    });
    paintStatus();
    net()?.connect(form);
  }

  /** Put the app's values into the fields; a field being typed in is left alone. */
  function fill(next: MultiplayerFormView, previous: MultiplayerFormView | null): void {
    for (const key of Object.keys(fields) as ConnectField[]) {
      const { input } = fields[key];
      const value = next[key] ?? '';
      if (previous && (previous[key] ?? '') === value) continue;
      if (input.ownerDocument.activeElement === input) continue;
      if (previous && value === '') continue; // an update never wipes what the player typed
      input.value = value;
    }
  }

  const defaultRow = (): HTMLElement => {
    const order = FIELD_ORDER[mode];
    return fields[order.find((k) => fields[k].input.value.trim() === '') ?? order[order.length - 1]!].row;
  };

  // Up from the first row reaches the tabs; the spatial navigation does the rest.
  for (const tab of Object.values(tabs)) {
    const kit = navHandlers(tab);
    navigable(tab, {
      ...kit, down: () => { ctx.focus(fields[FIELD_ORDER[mode][0]!].row); ctx.sound('move'); return true; },
    });
  }

  return {
    el: root,
    show(next) {
      const saved = ctx.settings.multiplayer;
      view = next;
      mode = next.mode;
      localError = '';
      fill({
        ...next, name: next.name || saved.name, address: next.address || saved.address,
        lobby: next.lobby || saved.lobby || DEFAULT_LOBBY_URL,
      }, null);
      paintMode();
      paintStatus();
    },
    update(next) {
      const previous = view;
      view = next;
      if (next.message !== previous.message || next.status !== previous.status) localError = '';
      fill(next, previous);
      if (next.mode !== previous.mode && next.mode !== mode) { mode = next.mode; paintMode(); }
      paintStatus();
    },
    hide() {
      for (const f of Object.values(fields)) if (f.input.ownerDocument.activeElement === f.input) f.input.blur();
    },
    onNav(nav) {
      if (nav === 'tabLeft' || nav === 'tabRight') {
        const next = CONNECT_TABS[CONNECT_TABS.indexOf(mode) + (nav === 'tabLeft' ? -1 : 1)];
        if (next !== undefined) { ctx.sound('select'); setMode(next); ctx.focus(tabs[next]); }
        return true;
      }
      // A lone pad Start connects (UIRoot drops the 'start' that trails every Enter press).
      if (nav === 'start') { submit(); return true; }
      // Pad B inside a field only leaves it; the next press closes the screen. (A field's own Escape never gets here.)
      if (nav === 'back') {
        const typing = Object.values(fields).find((f) => f.input.ownerDocument.activeElement === f.input);
        if (!typing) return false;
        ctx.sound('back');
        typing.input.blur();
        ctx.focus(typing.row);
        return true;
      }
      return false;
    },
    defaultFocus: () => defaultRow(),
    dispose() { dispose.dispose(); root.remove(); },
  };
}
