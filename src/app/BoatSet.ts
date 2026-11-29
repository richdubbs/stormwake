/**
 * Visuals for one session's boats. Craft that the next session needs again are reused, so a restart
 * builds nothing new and repeated races cannot accumulate GPU resources.
 */
import type * as THREE from 'three/webgpu';
import type { IBoatVisual } from '../core/contracts';
import type { BoatState } from '../core/types';
import { BoatController, createBoatVisual } from './modules';

export class BoatSet {
  readonly visuals: IBoatVisual[] = [];
  readonly controllers: BoatController[] = [];
  private keys: string[] = [];
  private readonly spare = new Map<string, IBoatVisual[]>();

  mount(boats: readonly BoatState[], goldPlayer: boolean, scene: THREE.Scene): void {
    this.unmount();
    for (const boat of boats) {
      const hero = boat.id === 0;
      const gold = hero && goldPlayer;
      const detail = hero ? 'hero' : 'rival';
      const key = `${boat.spec.id}|${boat.liveryIndex}|${gold ? 1 : 0}|${detail}`;
      const visual = this.spare.get(key)?.pop()
        ?? createBoatVisual(boat.spec, { livery: boat.liveryIndex, gold, detail });
      scene.add(visual.root);
      this.keys.push(key);
      this.visuals.push(visual);
      this.controllers.push(new BoatController(boat, visual));
    }
    this.disposeSpare();
  }

  unmount(): void {
    for (let i = 0; i < this.visuals.length; i++) {
      const visual = this.visuals[i]!;
      visual.root.removeFromParent();
      const key = this.keys[i]!;
      let list = this.spare.get(key);
      if (!list) this.spare.set(key, (list = []));
      list.push(visual);
    }
    this.visuals.length = 0;
    this.controllers.length = 0;
    this.keys = [];
  }

  sync(alpha: number, dt: number, time: number): void {
    const list = this.controllers;
    for (let i = 0; i < list.length; i++) list[i]!.sync(alpha, dt, time);
  }

  dispose(): void {
    this.unmount();
    this.disposeSpare();
  }

  private disposeSpare(): void {
    for (const list of this.spare.values()) for (const v of list) v.dispose();
    this.spare.clear();
  }
}
