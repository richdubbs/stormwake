/** Solaris Cove scenery modules in build order. Each sector file is owned by one agent. */
import type { SceneryModule } from '../kit/types';
import { buildColonnade } from './colonnade';
import { buildGrotto } from './grotto';
import { buildHarbor } from './harbor';
import { buildPlunge } from './plunge';
import { buildSeaArches } from './seaArches';
import { buildStartBay } from './startBay';
import { buildSolarisWorld } from './world';

export const solarisModules: readonly SceneryModule[] = [
  buildSolarisWorld, buildStartBay, buildColonnade, buildSeaArches, buildGrotto, buildHarbor, buildPlunge,
];
