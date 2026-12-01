/** The registry of DMT patterns. */
import type { DmtDetail, DmtPatternFn } from '../core';
import { dmtCymatics } from './cymatics';
import { dmtEntity } from './entity';
import { dmtEyes } from './eyes';
import { dmtFractal } from './fractal';
import { dmtGirih } from './girih';
import { dmtHyperbolic } from './hyperbolic';
import { dmtLattice } from './lattice';
import { dmtMandala } from './mandala';
import { dmtPhyllotaxis } from './phyllotaxis';
import { dmtQuasicrystal } from './quasicrystal';
import { dmtTruchet } from './truchet';
import { dmtTunnel } from './tunnel';

export const DMT_PATTERN_IDS = [
  'mandala', 'fractal', 'quasicrystal', 'lattice', 'hyperbolic', 'tunnel',
  'girih', 'truchet', 'phyllotaxis', 'eyes', 'entity', 'cymatics',
] as const;
export type DmtPatternId = (typeof DMT_PATTERN_IDS)[number];

export interface DmtPatternInfo {
  title: string;
  /** Pattern units from the centre to the top of the screen that frame the pattern well. */
  frame: number;
  /** True when the pattern has one centre (a mandala); false when it tiles the plane. */
  radial: boolean;
  make: (detail?: DmtDetail) => DmtPatternFn;
}

export const DMT_PATTERNS: Readonly<Record<DmtPatternId, DmtPatternInfo>> = {
  mandala: { title: 'Chrysanthemum mandala', frame: 1.2, radial: true, make: dmtMandala },
  fractal: { title: 'Kaleidoscopic fractal', frame: 1.15, radial: true, make: dmtFractal },
  quasicrystal: { title: 'Quasicrystal 5 / 7 / 9 / 12', frame: 3.4, radial: false, make: dmtQuasicrystal },
  lattice: { title: 'Morphing lattices', frame: 1.75, radial: false, make: dmtLattice },
  hyperbolic: { title: 'Hyperbolic tessellation', frame: 1.12, radial: true, make: dmtHyperbolic },
  tunnel: { title: 'Tunnel / spiral / cobweb / funnel', frame: 1, radial: true, make: dmtTunnel },
  girih: { title: 'Star-polygon tilework', frame: 1.6, radial: false, make: dmtGirih },
  truchet: { title: 'Truchet flows', frame: 2, radial: false, make: dmtTruchet },
  phyllotaxis: { title: 'Phyllotaxis', frame: 1.15, radial: true, make: dmtPhyllotaxis },
  eyes: { title: 'Eyes from geometry', frame: 1.55, radial: false, make: dmtEyes },
  entity: { title: 'Entity faces', frame: 1.55, radial: false, make: dmtEntity },
  cymatics: { title: 'Cymatic figures', frame: 1.6, radial: false, make: dmtCymatics },
};

export {
  dmtCymatics, dmtEntity, dmtEyes, dmtFractal, dmtGirih, dmtHyperbolic, dmtLattice, dmtMandala, dmtPhyllotaxis,
  dmtQuasicrystal, dmtTruchet, dmtTunnel,
};
export { dmtChladniField } from './cymatics';
export { dmtCrystalField, dmtCrystalJourney } from './quasicrystal';
