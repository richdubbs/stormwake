/** Registry the sector builders write into: animated parts are collected here and built once at the end. */
import type { BuildContext } from '../kit/types';
import { Owner } from '../dynamic/gameplayKit';
import { ArcSet, BuoySet, PaneSet, RotorSet, SheetSet } from './outflowFx';

export interface OutflowReg {
  owner: Owner;
  rotors: RotorSet;
  panes: PaneSet;
  arcs: ArcSet;
  buoys: BuoySet;
  sheets: SheetSet;
}

export function createReg(ctx: BuildContext): OutflowReg {
  return {
    owner: new Owner(), rotors: new RotorSet(), panes: new PaneSet(), arcs: new ArcSet(), buoys: new BuoySet(), sheets: new SheetSet(ctx),
  };
}
