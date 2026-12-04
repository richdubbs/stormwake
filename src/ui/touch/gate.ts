/**
 * The touch source as the InputManager sees it, switched off while the touch UI is off.
 *
 * The TouchController has an AUTO THROTTLE (full throttle whenever BRAKE is not held, on by default) that is right on a
 * phone and plainly wrong on a desktop: the source is attached to the InputManager from the start, so without this gate
 * a keyboard player's boat would drive itself (the throttle press even stamps the start-rhythm edge as soon as the
 * countdown opens). While `on()` is false every value is neutral and every one-shot request is consumed and dropped.
 */
import type { TouchSource } from '../../core/InputManager';

export function gateTouchSource(source: TouchSource, on: () => boolean): TouchSource {
  return {
    poll: (dt) => { source.poll(dt); },
    get steer(): number { return on() ? source.steer : 0; },
    get pitch(): number { return on() ? source.pitch : 0; },
    get throttle(): number { return on() ? source.throttle : 0; },
    get brake(): number { return on() ? source.brake : 0; },
    get boost(): boolean { return on() && source.boost; },
    get jump(): boolean { return on() && source.jump; },
    get lookBack(): boolean { return on() && source.lookBack; },
    takeReset(): boolean { const v = source.takeReset(); return on() && v; },
    takeCamera(): boolean { const v = source.takeCamera(); return on() && v; },
    takePause(): boolean { const v = source.takePause(); return on() && v; },
    releaseAll: () => { source.releaseAll(); },
  };
}
