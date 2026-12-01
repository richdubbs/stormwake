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

  /**
   * Boat 0 is the player. `gold` is the player's champion livery, or one flag per boat id (multiplayer).
   * `heroRivals` (the HIGH QUALITY knob) gives rivals the player's model and livery detail; trim shadows and
   * heat haze stay with the player.
   */
  mount(
    boats: readonly BoatState[], gold: boolean | readonly boolean[], scene: THREE.Scene, heroRivals = false,
  ): void {
    this.unmount();
    for (const boat of boats) {
      const player = boat.id === 0;
      const wearsGold = typeof gold === 'boolean' ? player && gold : gold[boat.id] === true;
      const detail = player || heroRivals ? 'hero' : 'rival';
      const key = `${boat.spec.id}|${boat.liveryIndex}|${wearsGold ? 1 : 0}|${detail}|${player ? 1 : 0}`;
      const visual = this.spare.get(key)?.pop() ?? createBoatVisual(boat.spec, {
        livery: boat.liveryIndex, gold: wearsGold, detail, playerExtras: player,
      });
      scene.add(visual.root);
      this.keys.push(key);
      this.visuals.push(visual);
      this.controllers.push(new BoatController(boat, visual));
    }
    this.disposeSpare();
  }

  /**
   * The live position of the player's cockpit anchor in boat space, for ChaseCameraRig.setBowMount(); null with no
   * player. It follows the craft's moving parts as sync() runs, so sync once after mount(): a reused craft may
   * have been left deployed.
   */
  bowMount(): Readonly<THREE.Vector3> | null {
    const player = this.controllers.find((c) => c.state.id === 0);
    return player ? player.visual.cockpitAnchor.position : null;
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
