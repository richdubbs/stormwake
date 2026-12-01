/**
 * HUD centre-upper: snappy arcade callout banners. Driven by the bus `callout` event plus banners derived from
 * finallap / lap / finish and from the player's reward events (RewardBanners in partsALogic). Six pre-built nodes
 * are recycled (at most three visible, newest on top, older ones shrink and fade); identical texts inside one
 * second are shown once. The DOM is touched only when an event arrives or a banner expires: update() just ages
 * the pool.
 */
import { AttrCell, ClassCell, Disposer, StyleCell, el, retrigger } from '../kit/dom';
import { tripPickupBanner } from '../trip/logic';
import { tripCourseOf } from '../trip/types';
import type { HudPart, UIContext } from '../types';
import type { HudModel } from '../../core/types';
import { ensureKit, layeredText, type LayeredText } from './partsAKit';
import {
  CalloutDedup, CalloutQueue, EventRing, REWARD_EVENTS, RewardBanners, SIZE_HEIGHT, calloutHold, calloutSizeFor,
  clampStyle, ellipsize, isPlayerBoat, isSuperStartText, lapBannerText, stackOffsets, type CalloutSize,
  type CalloutStyle,
} from './partsALogic';

const POOL = 6;

const CSS = /* css */ `
.hA-cf { position: absolute; left: 0; right: 0; top: 27%; height: 0; pointer-events: none; }
.hA-cb { --c: #19e3ff; --lt-g: rgba(25,227,255,.75); --lt-fill: linear-gradient(180deg, #f4feff 0%, #86f5ff 40%, #10b4d6 52%, #6defff 100%);
  --s: 1; --op: 1; --y: 0px; --base: 44px; --cap: 15; --len: 10;
  position: absolute; left: 0; right: 0; top: 0; display: flex; justify-content: center; transform-origin: 50% 0; opacity: 0;
  transform: translateY(var(--y)) scale(var(--s)); transition: transform .3s var(--sw-ease-spring), opacity .3s ease-out; }
.hA-cb.is-on { opacity: var(--op); }
.hA-cb.hA-snap { transition: none; }
.hA-cb[data-rank="0"] { z-index: 3; }
.hA-cb[data-rank="1"] { z-index: 2; --s: .8; --op: .66; }
.hA-cb[data-rank="2"] { z-index: 1; --s: .62; --op: .34; }
.hA-cb[data-style="1"] { --c: #ffd000; --lt-g: rgba(255,190,0,.8); --lt-fill: linear-gradient(180deg, #fffbe0 0%, #ffe45c 40%, #d49a00 52%, #ffd651 100%); }
.hA-cb[data-style="2"] { --c: #ff2a4b; --lt-g: rgba(255,42,75,.85); --lt-fill: linear-gradient(180deg, #fff1f3 0%, #ff7a90 40%, #e5193c 52%, #ff5570 100%); }
.hA-cb[data-style="3"] { --c: #eaf6ff; --lt-g: rgba(220,240,255,.7); --lt-fill: linear-gradient(180deg, #ffffff 0%, #f4f9fd 40%, #a3b8c9 52%, #e6f0f8 100%); }

.hA-cb__in { position: relative; display: flex; align-items: center; padding: 4px 60px; transform-origin: 50% 50%; }
.hA-cb__band { position: absolute; left: 0; right: 0; top: 8%; bottom: 6%; overflow: hidden;
  background: linear-gradient(90deg, transparent 0, rgba(3,8,14,.56) 15%, rgba(3,8,14,.56) 85%, transparent 100%); }
.hA-cb__band::after { content: ""; position: absolute; inset: 0; opacity: 0; transform: translateX(-120%);
  background: linear-gradient(100deg, transparent 38%, rgba(255,255,255,.5) 50%, transparent 62%); }
.hA-cb__bar { position: absolute; top: 20%; bottom: 18%; display: flex; gap: 6px; }
.hA-cb__bar i { display: block; width: 9px; background: var(--c); transform: skewX(-24deg); }
.hA-cb__bar i + i { opacity: .55; }
.hA-cb__bar--l { left: 22px; } .hA-cb__bar--r { right: 22px; }
.hA-cb__t { position: relative; font-family: var(--sw-display); font-style: italic; font-weight: 900; font-size: max(20px, calc(var(--base) * min(1, var(--cap) / var(--len)))); letter-spacing: .04em;
  --lt-sw: 8px; --lt-gr: 18px; }
.hA-cb[data-size="0"] { --base: 30px; --cap: 20; }
.hA-cb[data-size="0"] .hA-cb__t { --lt-sw: 6px; --lt-gr: 12px; }
.hA-cb[data-size="0"] .hA-cb__in { padding: 3px 58px; }
.hA-cb[data-size="0"] .hA-cb__bar { left: 20px; } .hA-cb[data-size="0"] .hA-cb__bar--r { left: auto; right: 20px; }
.hA-cb[data-size="2"] { --base: 66px; --cap: 9; }
.hA-cb[data-size="2"] .hA-cb__t { --lt-sw: 11px; --lt-gr: 26px; }
.hA-cb[data-size="2"] .hA-cb__in { padding: 4px 88px; }
.hA-cb[data-size="2"] .hA-cb__bar i { width: 13px; }

.hA-cb__in.hA-cb-go { animation: hA-cb-pop .46s cubic-bezier(.2,.9,.3,1) both; }
.hA-cb__in.hA-cb-go .hA-cb__band::after { animation: hA-cb-sweep .75s ease-out .1s both; }
@keyframes hA-cb-pop { 0% { transform: scale(.35) skewX(-10deg); opacity: 0; } 42% { transform: scale(1.2) skewX(2deg); opacity: 1; } 68% { transform: scale(.95); } 100% { transform: scale(1); opacity: 1; } }
@keyframes hA-cb-sweep { 0% { opacity: 1; transform: translateX(-120%); } 100% { opacity: 1; transform: translateX(120%); } }
`;

const STYLE_STR = ['0', '1', '2', '3'] as const;
const SIZE_STR = ['0', '1', '2'] as const;
const RANK_STR = ['0', '1', '2', '3', '4', '5'] as const;

interface Entry {
  readonly root: HTMLElement;
  readonly inner: HTMLElement;
  readonly lt: LayeredText;
  readonly on: ClassCell;
  readonly rank: AttrCell;
  readonly style: AttrCell;
  readonly size: AttrCell;
  readonly y: StyleCell;
  readonly len: StyleCell;
}

export function createCalloutFeed(ctx: UIContext): HudPart {
  ensureKit(ctx);
  ctx.addStyle('hudA-callouts', CSS);

  const root = el('div', { class: 'hA-cf', aria: { hidden: 'true' } });
  const entries: Entry[] = [];
  for (let i = 0; i < POOL; i++) {
    const lt = layeredText('hA-cb__t', '');
    const inner = el('div', { class: 'hA-cb__in' },
      el('div', { class: 'hA-cb__band' }),
      el('span', { class: 'hA-cb__bar hA-cb__bar--l' }, el('i'), el('i')), lt.el,
      el('span', { class: 'hA-cb__bar hA-cb__bar--r' }, el('i'), el('i')));
    const node = el('div', { class: 'hA-cb', data: { rank: '0', style: '0', size: '1' } }, inner);
    root.appendChild(node);
    entries.push({
      root: node, inner, lt,
      on: new ClassCell(node, 'is-on'), rank: new AttrCell(node, 'data-rank'), style: new AttrCell(node, 'data-style'),
      size: new AttrCell(node, 'data-size'), y: new StyleCell(node, '--y'), len: new StyleCell(node, '--len'),
    });
  }

  const queue = new CalloutQueue(POOL, 3);
  const dedup = new CalloutDedup(1, 8);
  const rewards = new RewardBanners();
  // events are queued (cap 8, oldest dropped) and applied at most 2 per update(): each banner costs one forced reflow
  const pending = new EventRing(8);
  const heights = new Float32Array(POOL).fill(SIZE_HEIGHT[1]!);
  const offsets = new Float32Array(POOL);
  let clock = 0;
  let lapCount = 3;
  let onTrip = false;
  const bus = new Disposer();

  /** Mirror the queue into the DOM. Runs on events and expiries only, never per frame. */
  function sync(): void {
    stackOffsets(queue, heights, offsets);
    for (let i = 0; i < POOL; i++) {
      const e = entries[i]!;
      if (queue.active[i]) {
        e.rank.set(RANK_STR[queue.rank[i]!]!);
        e.y.set(`${offsets[i]!.toFixed(1)}px`);
        e.on.set(true);
      } else {
        e.on.set(false); // keeps its last rank/offset so it fades where it stood
      }
    }
  }

  /** Queue a banner (de-duplicated now, drawn on the next update()). */
  function enqueue(text: string, style: CalloutStyle, size: CalloutSize): void {
    if (text === '' || !dedup.accept(text, clock)) return;
    pending.push(text, 0, style | (size << 2));
  }

  function show(rawText: string, style: CalloutStyle, size: CalloutSize): void {
    const text = ellipsize(rawText);
    const i = queue.push(calloutHold(size));
    const e = entries[i]!;
    e.root.classList.add('hA-snap'); // jump to the new slot without sliding from the old one
    e.lt.set(text);
    e.style.set(STYLE_STR[style]);
    e.size.set(SIZE_STR[size]);
    e.len.set(String(Math.max(1, text.length))); // long texts shrink instead of running into the side panels
    heights[i] = SIZE_HEIGHT[size]!;
    sync();
    retrigger(e.inner, 'hA-cb-go'); // one forced reflow per event; also flushes the snap
    e.root.classList.remove('hA-snap');
  }

  bus.add(ctx.bus.on('callout', (e) => {
    if (!isPlayerBoat(e.boat) || isSuperStartText(e.text)) return; // StartSequence is the single renderer of start results
    enqueue(e.text, clampStyle(e.value), calloutSizeFor(e.text));
  }));
  bus.add(ctx.bus.on('finallap', (e) => {
    if (!isPlayerBoat(e.boat)) return;
    rewards.headline(clock);
    enqueue('FINAL LAP', 1, 2);
  }));
  bus.add(ctx.bus.on('pickup', (e) => {
    if (!onTrip || e.boat !== 0) return;
    const pod = tripPickupBanner(e.value);
    enqueue(pod.text, pod.style, 0);
  }));
  bus.add(ctx.bus.on('lap', (e) => {
    if (!isPlayerBoat(e.boat)) return;
    const text = lapBannerText(e.value, lapCount);
    if (text !== '') enqueue(text, 0, 0);
  }));
  bus.add(ctx.bus.on('finish', (e) => {
    if (!isPlayerBoat(e.boat)) return;
    rewards.headline(clock, Number.POSITIVE_INFINITY); // nothing frequent follows the flag onto the victory lap
    enqueue('FINISH!', 1, 2);
  }));
  for (const type of REWARD_EVENTS) {
    bus.add(ctx.bus.on(type, (e) => {
      const b = rewards.from(e, clock);
      if (b) enqueue(b.text, b.style, calloutSizeFor(b.text));
    }));
  }

  return {
    el: root,
    start(layout) {
      onTrip = tripCourseOf(layout) !== null;
      queue.clear();
      pending.clear();
      dedup.reset();
      rewards.reset();
      clock = 0;
      sync();
    },
    update(m: HudModel, dt: number) {
      clock += dt;
      lapCount = m.lapCount;
      for (let n = 0; n < 2 && pending.count > 0; n++) {
        const i = pending.oldest();
        const f = pending.flags[i]!;
        show(pending.texts[i]!, (f & 3) as CalloutStyle, (f >> 2) as CalloutSize);
        pending.drop();
      }
      if (queue.tick(dt)) sync();
    },
    dispose() { bus.dispose(); root.remove(); },
  };
}
