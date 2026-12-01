/**
 * One forged material library per texture tier. A course keeps the library it was built with, so after a quality
 * change the courses still showing behind the menus keep their textures while a rebuilt one gets the new size.
 */
import { baseQuality, type BasePreset } from '../core/quality';
import type { QualityPreset } from '../core/types';

export interface PooledLibrary {
  readonly ready: Promise<void>;
  dispose(): void;
}

export class MaterialPool<L extends PooledLibrary> {
  private readonly libraries = new Map<BasePreset, L>();

  constructor(private readonly forge: (quality: QualityPreset) => L) {}

  /** Libraries alive now (diagnostics). */
  get size(): number {
    return this.libraries.size;
  }

  /** The library for `quality`, forged on first use and ready to build with. HIGH QUALITY shares ULTRA's. */
  async get(quality: QualityPreset): Promise<L> {
    const tier = baseQuality(quality);
    let library = this.libraries.get(tier);
    if (!library) {
      library = this.forge(quality);
      this.libraries.set(tier, library);
    }
    await library.ready;
    return library;
  }

  /** Disposes every library that no course uses, keeping the current preset's. */
  prune(current: QualityPreset, inUse: ReadonlySet<L>): void {
    const keep = baseQuality(current);
    for (const [tier, library] of this.libraries) {
      if (tier === keep || inUse.has(library)) continue;
      library.dispose();
      this.libraries.delete(tier);
    }
  }
}
