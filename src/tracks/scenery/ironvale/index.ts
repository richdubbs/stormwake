/** Ironvale Spillway scenery modules in build order. Each sector file is owned by one agent. */
import type { SceneryModule } from '../kit/types';
import { buildGorge } from './gorge';
import { buildIntake } from './intake';
import { buildOutflow } from './outflow';
import { buildReservoir } from './reservoir';
import { buildSpillway } from './spillway';
import { buildIronvaleWorld } from './world';

export const ironvaleModules: readonly SceneryModule[] = [
  buildIronvaleWorld, buildIntake, buildReservoir, buildSpillway, buildGorge, buildOutflow,
];
