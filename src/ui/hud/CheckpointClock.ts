/**
 * HUD top-centre: the arcade checkpoint countdown clock (24.8s), the floating "+15.0s EXTENDED!" banner on a
 * checkpoint and the "TIME EXTENDED FAIL" banner on timeout. The clock text is only rewritten when the displayed
 * tenth changes; the urgent look (< 6.0 s) is one class toggled once. Banner lifetimes run on update(dt) so they
 * never depend on timers (and survive prefers-reduced-motion, which collapses animation durations).
 */
import { AttrCell, ClassCell, Disposer, el, retrigger } from '../kit/dom';
import type { HudPart, UIContext } from '../types';
import type { HudModel } from '../../core/types';
import { cellSpan, ensureKit, layeredText } from './partsAKit';
import {
  ClockTicker, EventRing, ExtendedSlots, TIMEOUT_TEXT, extendedBonusText, fmtDeci, isPlayerBoat, isUrgent, toDeci,
} from './partsALogic';

const CSS = /* css */ `
.hA-cc { position: absolute; left: 0; right: 0; top: var(--sw-safe, 32px); display: flex; flex-direction: column; align-items: center; pointer-events: none; }

.hA-ccplate { --cut: 16px; --bw: 2.5px; padding: 4px 18px 4px; display: flex; flex-direction: column; align-items: center; transform-origin: 50% 40%;
  --edge-bg: linear-gradient(135deg, #c8f8ff, #19e3ff 38%, #0b8fb4 66%, #7df9ff);
  --fill: linear-gradient(180deg, rgba(8,18,30,.90), rgba(3,8,14,.88));
  --lt-fill: linear-gradient(180deg, #ffffff 0%, #eaf9ff 42%, #9fd0e4 52%, #f2fbff 100%); --lt-g: rgba(25,227,255,.55); }
.hA-ccplate::after { content: ""; position: absolute; inset: 0; z-index: 0; opacity: 0; pointer-events: none;
  background: radial-gradient(ellipse at 50% 50%, rgba(150,255,200,.7), rgba(255,208,0,.32) 55%, transparent 78%); }
.hA-ccplate > .hA-cclabel, .hA-ccplate > .hA-ccbody { position: relative; z-index: 1; }
.hA-cclabel { display: block; max-width: 196px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: -2px; letter-spacing: .3em; font-size: 13px; color: var(--sw-cyan); text-shadow: 0 1px 0 rgba(0,0,0,.7); }
.hA-ccplate.is-named .hA-cclabel { color: #8dffbf; }
.hA-ccbody { display: flex; justify-content: center; }
/* reserve "100.0s" so the plate never changes width; shorter values centre inside the group */
.hA-ccdigits { font-family: var(--sw-mono); font-size: 62px; min-width: calc(5ch + 42px); }
.hA-ccdigits { display: flex; align-items: baseline; justify-content: center; transform-origin: 50% 60%; }
.hA-ccnum { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 62px; letter-spacing: -.02em; font-variant-numeric: tabular-nums; --lt-sw: 8px; --lt-gr: 18px; }
.hA-ccunit { font-family: var(--sw-display); font-style: italic; font-weight: 800; font-size: 29px; margin-left: -11px; --lt-sw: 6px; --lt-gr: 10px; }

.hA-ccplate.is-urgent { --edge-bg: linear-gradient(135deg, #ffc2cb, #ff2a4b 38%, #9c0f27 66%, #ff7b90);
  --fill: linear-gradient(180deg, rgba(58,5,16,.92), rgba(20,2,7,.88));
  --lt-fill: linear-gradient(180deg, #fff1f3 0%, #ff7a90 42%, #e5193c 52%, #ff5570 100%); --lt-g: rgba(255,42,75,.85);
  animation: sw-pulse-scale .62s ease-in-out infinite; }
.hA-ccplate.is-urgent .hA-cclabel { color: #ffc2cc; }
.hA-ccplate.is-urgent .hA-ccdigits { animation: hA-urgent .62s ease-in-out infinite; }
.hA-ccplate.hA-tick .hA-ccdigits { animation: hA-tick .26s ease-out; }
.hA-ccplate.is-urgent.hA-tick .hA-ccdigits { animation: hA-tick .26s ease-out, hA-urgent .62s ease-in-out infinite; }
.hA-ccplate.hA-flash::after { animation: hA-ccflash .8s ease-out; }
.hA-ccplate.hA-flash .hA-ccbody { animation: hA-ccpop .55s cubic-bezier(.2,1.5,.4,1); }

/* floating banners under the clock */
.hA-ccext { position: relative; width: 100%; height: 0; }
.hA-ext, .hA-fail { position: absolute; left: 0; right: 0; top: 6px; display: flex; justify-content: center; transform-origin: 50% 0; }
.hA-ext { opacity: 0; --lt-g: rgba(39,224,143,.8); }
.hA-ext[data-s="on"] { opacity: 1; }
.hA-ext[data-s="old"] { opacity: 0; transition: opacity .25s ease-out; }
.hA-ext[data-s="out"] { opacity: 0; transform: translateY(-34px); transition: opacity .45s ease-in, transform .45s ease-in; }
.hA-ext[data-s="outold"] { opacity: 0; }
.hA-ext__in { position: relative; isolation: isolate; display: flex; flex-direction: column; align-items: center; padding: 2px 64px 3px; }
.hA-ext__in::before { content: ""; position: absolute; left: 0; right: 0; top: 6%; bottom: 0; z-index: -1;
  background: linear-gradient(90deg, transparent 0, rgba(3,8,14,.55) 15%, rgba(3,8,14,.55) 85%, transparent 100%); }
.hA-ext[data-s="on"] .hA-ext__in { animation: hA-ext-in .5s cubic-bezier(.2,1.2,.35,1) both; }
.hA-ext__row { display: flex; align-items: baseline; justify-content: center; gap: 8px; }
.hA-ext__big { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 42px; letter-spacing: -.02em; --lt-sw: 8px; --lt-gr: 20px; --lt-g: rgba(255,200,0,.75);
  --lt-fill: linear-gradient(180deg, #fffbe0 0%, #ffe45c 40%, #d49a00 52%, #ffd651 100%); }
.hA-ext__word { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 31px; letter-spacing: .03em; --lt-sw: 7px; --lt-gr: 16px;
  --lt-fill: linear-gradient(180deg, #f4fff8 0%, #8dffbd 40%, #12c874 52%, #7dffb4 100%); }

.hA-fail { --lt-g: rgba(255,42,75,.8); }
.hA-fail__plate { --cut: 14px; --bw: 2px; padding: 8px 30px 9px; --edge-bg: linear-gradient(135deg, #ffc2cb, #ff2a4b 40%, #9c0f27 70%, #ff7b90);
  --fill: linear-gradient(180deg, rgba(60,4,15,.92), rgba(22,2,7,.88)); animation: hA-slam .5s cubic-bezier(.2,1.3,.35,1) both; }
.hA-fail__t { font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: 26px; letter-spacing: .04em; white-space: pre; --lt-sw: 6px; --lt-gr: 12px;
  --lt-fill: linear-gradient(180deg, #fff1f3 0%, #ff7a90 42%, #e5193c 52%, #ff5570 100%); }

@keyframes hA-urgent { 0%, 100% { opacity: 1; } 50% { opacity: .62; } }
@keyframes hA-tick { 0% { transform: scale(1.26); } 100% { transform: scale(1); } }
@keyframes hA-ccpop { 0% { transform: scale(1.22); } 55% { transform: scale(.96); } 100% { transform: scale(1); } }
@keyframes hA-ccflash { 0% { opacity: 0; } 12% { opacity: 1; } 100% { opacity: 0; } }
@keyframes hA-ext-in { 0% { opacity: 0; transform: translateY(34px) scale(.55); } 42% { opacity: 1; transform: translateY(-3px) scale(1.12); } 100% { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes hA-slam { 0% { opacity: 0; transform: scale(1.9); } 55% { opacity: 1; transform: scale(.96); } 100% { opacity: 1; transform: scale(1); } }
`;

interface ExtSlot {
  readonly root: HTMLElement;
  readonly inner: HTMLElement;
  readonly big: ReturnType<typeof layeredText>;
  readonly word: ReturnType<typeof layeredText>;
  readonly state: AttrCell;
  readonly bigOff: ClassCell;
}

export function createCheckpointClock(ctx: UIContext): HudPart {
  ensureKit(ctx);
  ctx.addStyle('hudA-clock', CSS);

  const label = cellSpan('hA-lbl hA-cclabel', 'CHECKPOINT');
  const num = layeredText('hA-ccnum', '0.0');
  const unit = layeredText('hA-ccunit', 's');
  const digits = el('div', { class: 'hA-ccdigits' }, num.el, unit.el);
  const plate = el('div', { class: 'hA-plate hA-ccplate hA-off' }, label.el, el('div', { class: 'hA-ccbody' }, digits));

  const slotsEl = el('div', { class: 'hA-ccext' });
  const slots: ExtSlot[] = [];
  for (let i = 0; i < 2; i++) {
    const big = layeredText('hA-ext__big', '');
    const word = layeredText('hA-ext__word', '');
    const inner = el('div', { class: 'hA-ext__in' }, el('div', { class: 'hA-ext__row' }, big.el, word.el));
    const root = el('div', { class: 'hA-ext', data: { s: 'idle' } }, inner);
    slotsEl.appendChild(root);
    slots.push({ root, inner, big, word, state: new AttrCell(root, 'data-s'), bigOff: new ClassCell(big.el, 'hA-off') });
  }
  const failT = layeredText('hA-fail__t', TIMEOUT_TEXT);
  const failPlate = el('div', { class: 'hA-plate hA-fail__plate' }, failT.el);
  const fail = el('div', { class: 'hA-fail hA-off' }, failPlate);
  slotsEl.appendChild(fail);

  const root = el('div', { class: 'hA-cc', aria: { hidden: 'true' } }, plate, slotsEl);

  const offCell = new ClassCell(plate, 'hA-off');
  const urgentCell = new ClassCell(plate, 'is-urgent');
  const namedCell = new ClassCell(plate, 'is-named');
  const ext = new ExtendedSlots(1.25);

  let lastDs = -1;
  const ticker = new ClockTicker();
  // incoming checkpoint events are queued and applied at most 2 per update() so a burst costs one reflow per banner
  const pending = new EventRing(8);
  let urgentNow = false;
  let labelName = '';
  let labelHold = 0;
  const used = [false, false];
  const bus = new Disposer();

  /** The label under the clock shows the checkpoint name for a moment, then HURRY! / CHECKPOINT again. */
  function refreshLabel(): void {
    namedCell.set(labelHold > 0);
    label.cell.set(labelHold > 0 ? labelName : urgentNow ? 'HURRY!' : 'CHECKPOINT');
  }

  function syncSlots(): void {
    for (let i = 0; i < 2; i++) {
      const s = slots[i]!;
      const on = ext.on[i]!;
      const old = ext.old[i]!;
      s.state.set(on ? (old ? 'old' : 'on') : !used[i] ? 'idle' : old ? 'outold' : 'out');
    }
  }

  function showExtended(bonus: number, name: string): void {
    const i = ext.push();
    used[i] = true;
    const s = slots[i]!;
    const bigText = extendedBonusText(bonus);
    s.big.set(bigText);
    s.bigOff.set(bigText === '');
    s.word.set(bonus > 0 ? 'EXTENDED!' : 'CHECKPOINT!');
    labelName = name.toUpperCase();
    labelHold = bonus > 0 && labelName !== '' ? 1.6 : 0;
    refreshLabel();
    // The previous banner (if any) was flagged old by push(); draw both states, then pop the new one in.
    syncSlots();
    retrigger(s.inner, 'hA-ext-in');
    retrigger(plate, 'hA-flash');
  }

  function showFail(): void {
    fail.classList.remove('hA-off'); // the slam animation starts when the banner becomes displayed
  }

  bus.add(ctx.bus.on('checkpoint', (e) => { if (isPlayerBoat(e.boat)) pending.push(e.text, e.value, 0); }));
  bus.add(ctx.bus.on('timeout', (e) => { if (isPlayerBoat(e.boat)) showFail(); }));

  return {
    el: root,
    start() {
      lastDs = -1; ticker.reset(); pending.clear(); urgentNow = false; labelName = ''; labelHold = 0;
      refreshLabel();
      ext.clear();
      used[0] = used[1] = false;
      syncSlots();
      fail.classList.add('hA-off');
      plate.classList.remove('hA-flash', 'hA-tick');
    },
    update(m: HudModel, dt: number) {
      const t = m.checkpointTime;
      const enabled = t >= 0 && m.mode === 'arcade' && m.phase !== 'finished';
      offCell.set(!enabled);
      if (enabled) {
        const ds = toDeci(t);
        if (ds !== lastDs) {
          lastDs = ds;
          num.set(fmtDeci(ds));
          urgentNow = isUrgent(t);
          urgentCell.set(urgentNow);
          refreshLabel();
          if (ticker.feed(t)) { retrigger(plate, 'hA-tick'); ctx.sound('tick'); } // visual pop + the audible tick, once per whole second
        }
      } else {
        lastDs = -1;
        ticker.reset();
      }
      for (let n = 0; n < 2 && pending.count > 0; n++) {
        const i = pending.oldest();
        showExtended(pending.nums[i]!, pending.texts[i]!);
        pending.drop();
      }
      if (ext.tick(dt)) syncSlots();
      if (labelHold > 0) { labelHold -= dt; if (labelHold <= 0) { labelHold = 0; refreshLabel(); } }
    },
    dispose() { bus.dispose(); root.remove(); },
  };
}
