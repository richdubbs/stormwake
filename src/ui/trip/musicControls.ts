/**
 * Music controls: built-in song, load an .mp3 / .wav (picker or drag and drop), microphone and mute, plus the
 * source chip. Mouse, keyboard and gamepad share one code path through the kit buttons. The UI only reports
 * intent; the app owns audio and TripHudSource.status() is the truth about what is playing.
 */
import { button } from '../kit/controls';
import { AttrCell, ClassCell, TextCell, el } from '../kit/dom';
import type { UIContext } from '../types';
import { AUDIO_ACCEPT, TRIP_COPY, canOpenFilePicker, isAcceptedAudioFile } from './logic';
import { tripActions, type TripAudioSource, type TripHudSource } from './types';

export const TRIP_MUSIC_CSS = /* css */ `
.tr-chip { display: inline-flex; align-items: center; gap: 8px; height: 24px; padding: 0 12px; font-size: 14px; letter-spacing: .14em; text-transform: uppercase; white-space: nowrap;
  color: var(--sw-ink); background: rgba(6,12,22,.74); border-left: 3px solid #8ff1ff; clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 100%, 0 100%); }
.tr-chip__air { display: none; align-items: center; gap: 6px; color: #ffd84a; }
.tr-chip__air::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: #ffd84a; box-shadow: 0 0 8px rgba(255,216,74,.8); }
.tr-chip.is-live .tr-chip__air { display: inline-flex; }
.tr-chip__muted { display: none; color: var(--sw-dim); }
.tr-chip.is-muted .tr-chip__muted { display: inline; }

.tr-music { display: flex; flex-direction: column; gap: 6px; }
.tr-music__btns { display: flex; gap: 6px; }
.tr-music--column .tr-music__btns { flex-direction: column; gap: 7px; }
.tr-music .sw-btn { white-space: nowrap; }
.tr-music--strip .sw-btn { flex: 1 1 auto; padding: 0 10px; font-size: 15px; letter-spacing: .06em; }
.tr-music--column .sw-btn { width: 100%; justify-content: space-between; padding: 0 14px; }
.tr-music .sw-btn[aria-pressed="true"] { --edge: #ffd84a; color: #fff; }
.tr-music .sw-btn[aria-pressed="true"]::before { background: linear-gradient(180deg, rgba(66,44,140,.96), rgba(30,18,76,.96)); box-shadow: inset 0 -3px 0 #ffd84a; }
.tr-music .sw-btn.is-focus { box-shadow: none; --edge: #fff; }
.tr-music .sw-btn.is-focus::before { box-shadow: inset 0 0 0 2px #fff; }
.tr-music--column .sw-btn[aria-pressed="true"]::after { content: "ON"; position: static; z-index: auto; opacity: 1; background: none; transform: none; animation: none; font-size: 13px; color: #ffd84a; }
.tr-music .sw-btn.is-blocked { color: var(--sw-faint); --edge: #4b6070; }
.tr-music__msg { min-height: 17px; font-style: normal; font-weight: 600; font-size: 13px; line-height: 17px; color: var(--sw-ink); font-stretch: normal; font-variation-settings: normal; text-shadow: 0 1px 2px #000; }
.tr-music__msg:empty { min-height: 0; }
`;

const SOURCE_LABEL: Readonly<Record<TripAudioSource, string>> = { builtin: 'Built-in', file: 'Your file', mic: 'Mic' };

export interface TripPart { readonly el: HTMLElement; sync(): void }

/** BUILT-IN / YOUR FILE / MIC, with a steady gold ON AIR dot while the microphone is live. */
export function createAudioChip(ctx: UIContext, source: TripHudSource | undefined): TripPart {
  ctx.addStyle('trip-music', TRIP_MUSIC_CSS);
  const label = new TextCell(SOURCE_LABEL.builtin);
  const root = el('div', { class: 'tr-chip' }, el('span', {}, label.node),
    el('span', { class: 'tr-chip__air' }, 'On air'), el('span', { class: 'tr-chip__muted' }, '· muted'));
  const live = new ClassCell(root, 'is-live');
  const muted = new ClassCell(root, 'is-muted');
  const sync = (): void => {
    const s = source?.status();
    const from = s?.source ?? 'builtin';
    label.set(SOURCE_LABEL[from]);
    live.set(from === 'mic');
    muted.set(s?.muted === true);
  };
  sync();
  return { el: root, sync };
}

const handledDrops = new WeakSet<Event>();

/** Accept a dropped audio file anywhere on `target`. Returns a detach function. */
export function attachAudioDrop(target: EventTarget, onFile: (file: File) => void): () => void {
  const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const over = (ev: Event): void => { if (hasFiles(ev as DragEvent)) ev.preventDefault(); };
  const drop = (ev: Event): void => {
    const e = ev as DragEvent;
    if (!hasFiles(e)) return;
    e.preventDefault(); // otherwise the browser navigates to the file
    const file = e.dataTransfer?.files[0];
    if (!file || handledDrops.has(e)) return;
    handledDrops.add(e);
    onFile(file);
  };
  target.addEventListener('dragover', over);
  target.addEventListener('drop', drop);
  return () => { target.removeEventListener('dragover', over); target.removeEventListener('drop', drop); };
}

export interface MusicControls extends TripPart {
  readonly buttons: Readonly<Record<'builtin' | 'file' | 'mic' | 'mute', HTMLButtonElement>>;
  /** The hidden picker. It is never put in the page: UIRoot swallows clicks just after a screen change. */
  readonly input: HTMLInputElement;
  /** Take a picked or dropped file. */
  load(file: File): void;
  /** Clear one-off notices (call when the host is shown). */
  reset(): void;
}

const secureContext = (): boolean => (typeof window === 'undefined' ? true : window.isSecureContext !== false);

export function createMusicControls(
  ctx: UIContext, source: TripHudSource | undefined, o: { layout: 'strip' | 'column' },
): MusicControls {
  ctx.addStyle('trip-music', TRIP_MUSIC_CSS);
  const actions = tripActions(ctx);
  const short = o.layout === 'strip';
  const msg = new TextCell('');
  let notice = ''; // a one-off message; it wins over the standing notes

  const input = el('input', { attrs: { type: 'file', accept: AUDIO_ACCEPT } });
  const load = (file: File): void => {
    if (!isAcceptedAudioFile(file)) { notice = TRIP_COPY.badFile; ctx.sound('lock'); sync(); return; }
    notice = '';
    actions.loadAudioFile?.(file);
    sync();
  };
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = ''; // the same file can be chosen again
    if (file) load(file);
  });

  const micReason = (): string => source?.status().micBlocked || (secureContext() ? '' : TRIP_COPY.micInsecure);

  const make = (text: string, label: string, onClick: () => void): HTMLButtonElement =>
    button(text, { size: 'sm', onClick, label }, ctx.sound);
  const builtin = make(short ? 'Built-in' : 'Built-in song', 'Play the built-in song', () => {
    notice = '';
    actions.selectBuiltinAudio?.();
    sync();
  });
  const file = make(short ? 'Upload' : 'Load mp3 / wav', 'Load an mp3 or wav file', () => {
    const nav = typeof navigator === 'undefined' ? undefined
      : (navigator as Navigator & { userActivation?: { isActive: boolean } });
    const mode = (file.closest?.('.sw-root') ?? null)?.getAttribute('data-input') ?? undefined;
    if (!canOpenFilePicker(nav?.userActivation?.isActive, mode)) {
      notice = TRIP_COPY.padFile;
      ctx.sound('lock');
      sync();
      return;
    }
    notice = '';
    actions.prepareAudioDialog?.();
    input.click();
  });
  const mic = make(short ? 'Mic' : 'Microphone', 'Use the microphone', () => {
    const blocked = micReason();
    if (blocked) { notice = blocked; sync(); return; }
    notice = '';
    actions.prepareAudioDialog?.();
    actions.useMicrophone?.();
    sync();
  });
  const mute = make('Mute music', 'Mute music', () => { actions.toggleMusicMute?.(); sync(); });

  const root = el('div', { class: `tr-music tr-music--${o.layout}`, role: 'group', aria: { label: 'Soundtrack' } },
    el('div', { class: 'tr-music__btns' }, ...(short ? [mute, file, mic, builtin] : [builtin, file, mic, mute])),
    el('div', { class: 'tr-music__msg', role: 'status', aria: { live: 'polite' } }, msg.node));

  const pressed = [builtin, file, mic, mute].map((b) => new AttrCell(b, 'aria-pressed'));
  const micDim = new ClassCell(mic, 'is-blocked');
  function sync(): void {
    const s = source?.status();
    const from = s?.source;
    pressed[0]!.set(String(from === 'builtin'));
    pressed[1]!.set(String(from === 'file'));
    pressed[2]!.set(String(from === 'mic'));
    pressed[3]!.set(String(s?.muted === true));
    const blocked = micReason();
    micDim.set(blocked !== '');
    msg.set(notice || (from === 'file' ? TRIP_COPY.fileNote : short ? '' : blocked));
  }
  sync();

  return {
    el: root, sync, load, input,
    buttons: { builtin, file, mic, mute },
    reset() { notice = ''; sync(); },
  };
}
