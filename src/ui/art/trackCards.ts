/**
 * Procedural track card painter. Each track has a hand-composed canvas scene (trackCard<Name>.ts)
 * painted from its catalog `card` palette. A `TrackCardArt` owns the three stacked canvases of one card:
 *
 *   sky  (optional, animated, beneath)  ->  art (static key art, painted once per size)  ->  fx (animated overlay)
 *
 * Static art is repainted only when the pixel scale changes; `tick(t)` redraws just the light animated layers
 * and is meant to be called at ~15 fps while the screen is visible.
 */
import type { TrackId } from '../../core/types';
import { TRACK_BY_ID } from '../../tracks/trackCatalog';
import { CARD_H, CARD_W, type CardPalette, type G, type TrackCardScene } from './trackCardKit';
import { solarisScene } from './trackCardSolaris';
import { ironvaleScene } from './trackCardIronvale';
import { frostmawScene } from './trackCardFrostmaw';
import { kowloonScene } from './trackCardKowloon';
import { calderaScene } from './trackCardCaldera';
import { synesthesiaScene } from './trackCardSynesthesia';

export { CARD_H, CARD_W };

export const TRACK_CARD_SCENES: Readonly<Record<TrackId, TrackCardScene>> = {
  solaris: solarisScene,
  ironvale: ironvaleScene,
  frostmaw: frostmawScene,
  kowloon: kowloonScene,
  caldera: calderaScene,
  synesthesia: synesthesiaScene,
};

const MAX_SCALE = 3;

function context(canvas: HTMLCanvasElement): G {
  const g = canvas.getContext('2d');
  if (!g) throw new Error('2D canvas is unavailable');
  return g;
}

export class TrackCardArt {
  /** Animated sky layer (only tracks whose sky moves, e.g. the Frostmaw aurora); null otherwise. */
  readonly sky: HTMLCanvasElement | null;
  readonly art: HTMLCanvasElement;
  readonly fx: HTMLCanvasElement;
  private readonly scene: TrackCardScene;
  private readonly palette: CardPalette;
  private scale = 0;
  private skyG: G | null = null;
  private artG: G | null = null;
  private fxG: G | null = null;

  constructor(readonly id: TrackId, doc: Document = document) {
    this.scene = TRACK_CARD_SCENES[id];
    this.palette = TRACK_BY_ID[id].card;
    this.sky = this.scene.skyAnim ? doc.createElement('canvas') : null;
    this.art = doc.createElement('canvas');
    this.fx = doc.createElement('canvas');
  }

  get paintedScale(): number { return this.scale; }

  /** (Re)size every layer for `scale` device px per reference px, repaint the static art and draw frame 0. */
  paint(scale: number): void {
    const s = Math.max(1, Math.min(MAX_SCALE, scale));
    this.scale = s;
    const w = Math.round(CARD_W * s);
    const h = Math.round(CARD_H * s);
    for (const cv of [this.sky, this.art, this.fx]) {
      if (cv) { cv.width = w; cv.height = h; }
    }
    // resizing a canvas resets its context, so (re)acquire after every size change
    this.skyG = this.sky ? context(this.sky) : null;
    this.artG = context(this.art);
    this.fxG = context(this.fx);
    this.artG.setTransform(s, 0, 0, s, 0, 0);
    this.scene.paint(this.artG, CARD_W, CARD_H, this.palette, s);
    this.tick(0);
  }

  /** Redraw the animated layers. `t` in seconds. */
  tick(t: number): void {
    if (this.scale === 0) return;
    const s = this.scale;
    const sg = this.skyG;
    if (sg && this.scene.skyAnim) {
      sg.setTransform(s, 0, 0, s, 0, 0);
      sg.clearRect(0, 0, CARD_W, CARD_H);
      this.scene.skyAnim(sg, CARD_W, CARD_H, this.palette, t);
    }
    const f = this.fxG;
    if (!f) return;
    f.setTransform(s, 0, 0, s, 0, 0);
    f.clearRect(0, 0, CARD_W, CARD_H);
    this.scene.fx(f, CARD_W, CARD_H, this.palette, t);
  }

  dispose(): void {
    for (const cv of [this.sky, this.art, this.fx]) {
      if (cv) { cv.width = 1; cv.height = 1; cv.remove(); }
    }
  }
}
