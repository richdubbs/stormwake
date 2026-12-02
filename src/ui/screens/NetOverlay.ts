/**
 * The in-race layer of an online race: a banner with a sub-line (waiting for players, reconnecting...) and up to
 * eleven name tags over the other human boats. The app calls update() every rendered frame with one reused model, so
 * this writes the DOM only when a shown value changed and allocates nothing otherwise. Names are text nodes only.
 */
import type { NetOverlayModel, NetTag } from '../../net/uiTypes';
import { SLOTS } from '../../net/protocol/constants';
import { stagePos } from '../art/netLogic';
import { TextCell, el } from '../kit/dom';
import type { UIContext } from '../types';

/** Every other boat on the grid can be another player's. */
export const NET_TAG_COUNT = SLOTS - 1;

export const NET_OVERLAY_CSS = /* css */ `
.nv { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.nv__banner { position: absolute; left: 0; right: 0; top: 150px; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.nv__title { padding: 5px 34px; font-size: 28px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; white-space: nowrap; color: #fff;
  background: linear-gradient(90deg, transparent, rgba(3,9,16,.82) 14%, rgba(3,9,16,.82) 86%, transparent); text-shadow: 0 2px 3px #000; }
.nv__sub { padding: 2px 22px; font-size: 15px; letter-spacing: .1em; text-transform: uppercase; white-space: nowrap; color: #ffe6b0; background: rgba(3,9,16,.7); }
.nv__sub:empty { display: none; }
.nv-tag { position: absolute; left: 0; top: 0; width: 0; height: 0; will-change: transform; }
.nv-tag__in { position: absolute; left: 0; bottom: 6px; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; padding: 1px 10px 2px; white-space: pre;
  font-size: 15px; letter-spacing: .04em; color: #fff; background: rgba(3,9,16,.72); border-bottom: 2px solid #fff; text-shadow: 0 1px 2px #000; }
.nv-tag__in::after { content: ""; position: absolute; left: 50%; top: 100%; margin: 2px 0 0 -4px; border: 4px solid transparent; border-top-color: #fff; border-bottom: 0; }
.nv-tag__state { font-size: 13px; letter-spacing: .12em; color: var(--sw-amber); }
.nv-tag__state:empty { display: none; }
.nv-tag[data-state="away"] .nv-tag__in { border-bottom-color: var(--sw-amber); color: #ffe6b0; }
.nv-tag[data-state="lost"] .nv-tag__in { border-bottom-color: #d9a2ff; color: #e6d0ff; }
.nv-tag[data-state="lost"] .nv-tag__state { color: #d9a2ff; }
`;

const STATE_WORD: Readonly<Record<NetTag['state'], string>> = { ok: '', away: 'AWAY', lost: 'LOST' };

interface TagNode {
  readonly el: HTMLElement;
  readonly name: TextCell;
  readonly word: TextCell;
  state: NetTag['state'] | '';
  x: number;
  y: number;
  shown: boolean;
}

export interface NetOverlay {
  readonly el: HTMLElement;
  /** null hides everything. */
  update(model: NetOverlayModel | null): void;
  dispose(): void;
}

export function createNetOverlay(
  ctx: UIContext,
  stageScale: () => number,
  /** Where the stage's corner is in the #ui host, CSS px (safe-area insets on a phone); zero by default. */
  stageOrigin: () => { x: number; y: number } = () => ({ x: 0, y: 0 }),
): NetOverlay {
  ctx.addStyle('net-overlay', NET_OVERLAY_CSS);
  const title = new TextCell('');
  const sub = new TextCell('');
  const banner = el('div', { class: 'nv__banner', role: 'status', aria: { live: 'polite' } },
    el('div', { class: 'nv__title' }, title.node), el('div', { class: 'nv__sub' }, sub.node));
  banner.hidden = true;
  const tags: TagNode[] = [];
  for (let i = 0; i < NET_TAG_COUNT; i++) {
    const name = new TextCell('');
    const word = new TextCell('');
    const node = el('div', { class: 'nv-tag' },
      el('div', { class: 'nv-tag__in' }, el('span', {}, name.node), el('span', { class: 'nv-tag__state' }, word.node)));
    node.hidden = true;
    tags.push({ el: node, name, word, state: '', x: Number.NaN, y: Number.NaN, shown: false });
  }
  const root = el('div', { class: 'nv', attrs: { hidden: '' } }, ...tags.map((t) => t.el), banner);
  let rootShown = false;
  let bannerShown = false;

  const show = (on: boolean): void => {
    if (on === rootShown) return;
    rootShown = on;
    root.hidden = !on;
  };

  return {
    el: root,
    update(model) {
      if (model === null) { show(false); return; }
      show(true);
      title.set(model.banner);
      sub.set(model.sub);
      const wantBanner = model.banner !== '';
      if (wantBanner !== bannerShown) { bannerShown = wantBanner; banner.hidden = !wantBanner; }
      const scale = stageScale();
      const origin = stageOrigin();
      for (let i = 0; i < NET_TAG_COUNT; i++) {
        const node = tags[i]!;
        const tag = model.tags[i];
        const visible = tag !== undefined && tag.visible && Number.isFinite(tag.x) && Number.isFinite(tag.y);
        if (visible !== node.shown) { node.shown = visible; node.el.hidden = !visible; }
        if (!visible) continue;
        node.name.set(tag.name);
        if (tag.state !== node.state) {
          node.state = tag.state;
          node.el.setAttribute('data-state', tag.state);
          node.word.set(STATE_WORD[tag.state] ?? '');
        }
        const x = stagePos(tag.x - origin.x, scale);
        const y = stagePos(tag.y - origin.y, scale);
        if (x !== node.x || y !== node.y) {
          node.x = x;
          node.y = y;
          node.el.style.transform = `translate(${x}px, ${y}px)`;
        }
      }
    },
    dispose() { root.remove(); },
  };
}
