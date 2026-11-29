/** TEMPORARY debug livery (pixel pattern, works headless). Replaced by liveryPainter.ts. */
import * as THREE from 'three/webgpu';
import type { BoatSpec } from '../../core/types';
import { ATLAS_PANELS } from './liveryAtlas';

const cache = new Map<string, { tex: THREE.Texture; refs: number }>();

export function getLiveryTexture(spec: BoatSpec, liveryIndex: number, gold: boolean, detail: 'hero' | 'rival'): THREE.Texture {
  const key = `${spec.id}:${liveryIndex}:${gold}:${detail}`;
  let e = cache.get(key);
  if (!e) {
    const W = 512, H = 256;
    const d = new Uint8Array(W * H * 4);
    const lv = spec.liveries[liveryIndex];
    const p = new THREE.Color(lv.primary), s = new THREE.Color(lv.secondary), a = new THREE.Color(lv.accent);
    const sr = (c: THREE.Color): number[] => [c.getHex(THREE.SRGBColorSpace) >> 16 & 255, c.getHex(THREE.SRGBColorSpace) >> 8 & 255, c.getHex(THREE.SRGBColorSpace) & 255];
    const [pc, sc, ac] = [sr(p), sr(s), sr(a)];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = y / H, u = x / W;
      let c = pc;
      for (const pn of Object.values(ATLAS_PANELS)) {
        if (v >= pn.y0 && v < pn.y0 + pn.h) {
          const lv2 = (v - pn.y0) / pn.h;
          if (Math.abs(lv2 - 0.5) < 0.08) c = sc;
          if (Math.abs(lv2 - 0.5) < 0.02) c = ac;
          if (Math.abs(u * 10 - Math.round(u * 10)) < 0.02) c = ac;
          if (u < 0.5 && lv2 < 0.25) c = ac; // left-half marker
          if (lv2 > 0.7 && lv2 < 0.8 && pn.id === 'top') c = sc;
        }
      }
      const o = ((H - 1 - y) * W + x) * 4; // texture row 0 is the BOTTOM (canvas flipY emulation)
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
    }
    const tex = new THREE.DataTexture(d, W, H, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.flipY = true;
    tex.needsUpdate = true;
    e = { tex, refs: 0 };
    cache.set(key, e);
  }
  e.refs++;
  return e.tex;
}

export function releaseLiveryTexture(tex: THREE.Texture): void {
  for (const [k, e] of cache) {
    if (e.tex !== tex) continue;
    if (--e.refs <= 0) { tex.dispose(); cache.delete(k); }
    return;
  }
}
