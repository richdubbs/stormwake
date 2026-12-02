/**
 * Zero-allocation typed event dispatcher. Event objects are pooled:
 * listeners must copy anything they want to keep.
 *
 * Field meaning per type (unused fields are 0 / -1 / ''):
 *  slam            boat, value=energy 0..1, pos
 *  launch          boat, value=vertical speed m/s, pos
 *  land            boat, value=0 clean | 1 heavy | 2 nosedive, value2=airTime s, pos
 *  overdrive:on    boat            overdrive:off  boat
 *  vault           boat, value=0 low hop | 1 apex | 2 dive-vault | 3 double | 4 emergency hop, pos
 *  pickup          boat, value=0 blue | 1 crimson | 2 gold, other=pickup index, pos
 *  aegis           boat=attacker, other=victim, value=impact 0..1, pos
 *  collide:wall    boat, value=impact 0..1, pos (spark here)
 *  collide:boat    boat, other, value=impact 0..1, pos
 *  break           boat, other=destructible index, value=1 if clean aegis smash, pos
 *  explode         boat, other=hazard index, value=radius m, pos
 *  splash          value=size m, pos            (big scripted splashes)
 *  wakejump        boat, pos
 *  megaair         boat, value=metres flown
 *  superstart      boat, value=0 none | 1 good | 2 super, value2=fuel granted s
 *  countdown       value=3|2|1|0 (0 = GO)
 *  checkpoint      boat, value=bonus s, text=name, pos
 *  lap             boat, value=new lap number, value2=last lap time
 *  finallap        boat
 *  finish          boat, value=finishing position, value2=total time
 *  shortcut        boat, text=shortcut name, pos
 *  secret          boat, value=petal 0..9 (SecretDef.petal), other=branch index, text=route name, pos
 *  ring:pass       boat, value=combo, other=ring index, pos
 *  ring:miss       boat, other=ring index
 *  catastrophe     value=0 triggered | 1 impact, other=index, text=name, pos
 *  gate            value=1 opened | 0 closed, other=gate index, pos
 *  lightning       value=intensity 0..1
 *  timeout         boat
 *  reset           boat, pos
 *  race:start      (GO)
 *  race:over       value=1 failed | 0 completed
 *  callout         text, value=style 0 cyan | 1 gold | 2 crimson | 3 white
 */
export type GameEventType =
  | 'slam' | 'launch' | 'land' | 'overdrive:on' | 'overdrive:off' | 'vault' | 'pickup' | 'aegis'
  | 'collide:wall' | 'collide:boat' | 'break' | 'explode' | 'splash' | 'wakejump' | 'megaair'
  | 'superstart' | 'countdown' | 'checkpoint' | 'lap' | 'finallap' | 'finish' | 'shortcut' | 'secret'
  | 'ring:pass' | 'ring:miss' | 'catastrophe' | 'gate' | 'lightning' | 'timeout' | 'reset'
  | 'race:start' | 'race:over' | 'callout';

export interface GameEvent {
  type: GameEventType;
  boat: number;
  other: number;
  value: number;
  value2: number;
  x: number;
  y: number;
  z: number;
  text: string;
}

export type GameListener = (e: GameEvent) => void;

export interface XYZ { x: number; y: number; z: number }

const POOL_SIZE = 64;

export class EventBus {
  private readonly listeners = new Map<GameEventType, GameListener[]>();
  private readonly anyListeners: GameListener[] = [];
  private readonly pool: GameEvent[] = Array.from({ length: POOL_SIZE }, () => ({
    type: 'callout', boat: -1, other: -1, value: 0, value2: 0, x: 0, y: 0, z: 0, text: '',
  }));
  private next = 0;
  /** While true, emit() does nothing. For simulating ahead without sound, effects or HUD reactions. */
  muted = false;

  on(type: GameEventType, fn: GameListener): () => void {
    let list = this.listeners.get(type);
    if (!list) this.listeners.set(type, (list = []));
    list.push(fn);
    return () => {
      const l = this.listeners.get(type);
      const i = l ? l.indexOf(fn) : -1;
      if (l && i >= 0) l.splice(i, 1);
    };
  }

  onAny(fn: GameListener): () => void {
    this.anyListeners.push(fn);
    return () => {
      const i = this.anyListeners.indexOf(fn);
      if (i >= 0) this.anyListeners.splice(i, 1);
    };
  }

  emit(
    type: GameEventType, boat = -1, value = 0, pos: XYZ | null = null,
    value2 = 0, other = -1, text = '',
  ): void {
    if (this.muted) return;
    const e = this.pool[this.next]!;
    this.next = (this.next + 1) % POOL_SIZE;
    e.type = type;
    e.boat = boat;
    e.value = value;
    e.value2 = value2;
    e.other = other;
    e.text = text;
    e.x = pos ? pos.x : 0;
    e.y = pos ? pos.y : 0;
    e.z = pos ? pos.z : 0;
    const list = this.listeners.get(type);
    if (list) for (let i = 0; i < list.length; i++) list[i]!(e);
    for (let i = 0; i < this.anyListeners.length; i++) this.anyListeners[i]!(e);
  }

  clear(): void {
    this.listeners.clear();
    this.anyListeners.length = 0;
  }
}
