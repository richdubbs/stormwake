// SCRATCH: software rasterizer for eyeballing geometry (deleted before handoff).
import * as THREE from 'three/webgpu';
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function crc32(buf: Uint8Array): number {
  let c: number; let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]!) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
export function writePng(path: string, w: number, h: number, rgba: Uint8Array): void {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  writeFileSync(path, out);
}

function matColor(m: THREE.Material | THREE.Material[], name: string): [number, number, number, number, boolean] {
  const mat = Array.isArray(m) ? m[0]! : m;
  const c = (mat as THREE.MeshStandardMaterial).color;
  let col: [number, number, number] = c ? [c.r, c.g, c.b] : [0.8, 0.8, 0.9];
  const em = (mat as THREE.MeshStandardMaterial).emissive;
  const ei = (mat as THREE.MeshStandardMaterial).emissiveIntensity ?? 1;
  let emissive = false;
  if (em && (em.r + em.g + em.b) > 0.01 && c && c.r + c.g + c.b < 0.01) { col = [Math.min(1, em.r * ei * 0.5 + 0.2), Math.min(1, em.g * ei * 0.5 + 0.2), Math.min(1, em.b * ei * 0.5 + 0.2)]; emissive = true; }
  const alpha = mat.transparent ? 0.5 : 1;
  void name;
  return [col[0], col[1], col[2], alpha, emissive];
}

export interface View { eye: [number, number, number]; target: [number, number, number]; fov?: number; ortho?: number }

export function render(roots: THREE.Object3D[], view: View, w = 900, h = 600, bg: [number, number, number] = [0.55, 0.7, 0.85]): Uint8Array {
  const cam = view.ortho
    ? new THREE.OrthographicCamera(-view.ortho * w / h, view.ortho * w / h, view.ortho, -view.ortho, 0.1, 2000)
    : new THREE.PerspectiveCamera(view.fov ?? 40, w / h, 0.1, 2000);
  cam.position.set(...view.eye);
  cam.up.set(0, 1, 0);
  cam.lookAt(new THREE.Vector3(...view.target));
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const zbuf = new Float32Array(w * h).fill(Infinity);
  const img = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { img[i * 4] = bg[0] * 255; img[i * 4 + 1] = bg[1] * 255; img[i * 4 + 2] = bg[2] * 255; img[i * 4 + 3] = 255; }
  const L = new THREE.Vector3(0.4, 0.8, 0.45).normalize();
  const v4 = new THREE.Vector4();
  const trans: Array<() => void> = [];
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      let vis = true; let p: THREE.Object3D | null = o;
      while (p) { if (!p.visible) vis = false; p = p.parent; }
      if (!vis) return;
      const g = mesh.geometry;
      const pos = g.getAttribute('position');
      const nor = g.getAttribute('normal');
      const idx = g.getIndex();
      const tc = idx ? idx.count : pos.count;
      const [r, gg, b, alpha, emissive] = matColor(mesh.material, mesh.name);
      const wp = new Float32Array(pos.count * 3);
      const sp = new Float32Array(pos.count * 3);
      const ok = new Uint8Array(pos.count);
      const tmp = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        tmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        wp[i * 3] = tmp.x; wp[i * 3 + 1] = tmp.y; wp[i * 3 + 2] = tmp.z;
        v4.set(tmp.x, tmp.y, tmp.z, 1).applyMatrix4(vp);
        if (v4.w <= 0.05 && !view.ortho) { ok[i] = 0; continue; }
        ok[i] = 1;
        sp[i * 3] = (v4.x / v4.w * 0.5 + 0.5) * w;
        sp[i * 3 + 1] = (1 - (v4.y / v4.w * 0.5 + 0.5)) * h;
        sp[i * 3 + 2] = v4.z / v4.w;
      }
      void nor;
      const drawTri = (a: number, bI: number, c: number): void => {
        if (!ok[a] || !ok[bI] || !ok[c]) return;
        const ax = sp[a * 3]!, ay = sp[a * 3 + 1]!, az = sp[a * 3 + 2]!;
        const bx = sp[bI * 3]!, by = sp[bI * 3 + 1]!, bz = sp[bI * 3 + 2]!;
        const cx = sp[c * 3]!, cy = sp[c * 3 + 1]!, cz = sp[c * 3 + 2]!;
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(area) < 1e-9) return;
        // face normal in world space
        const e1x = wp[bI * 3]! - wp[a * 3]!, e1y = wp[bI * 3 + 1]! - wp[a * 3 + 1]!, e1z = wp[bI * 3 + 2]! - wp[a * 3 + 2]!;
        const e2x = wp[c * 3]! - wp[a * 3]!, e2y = wp[c * 3 + 1]! - wp[a * 3 + 1]!, e2z = wp[c * 3 + 2]! - wp[a * 3 + 2]!;
        let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        // orient toward the camera
        const ex = cam.position.x - wp[a * 3]!, ey = cam.position.y - wp[a * 3 + 1]!, ez = cam.position.z - wp[a * 3 + 2]!;
        if (nx * ex + ny * ey + nz * ez < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const lam = emissive ? 1 : Math.max(0, nx * L.x + ny * L.y + nz * L.z);
        const shade = emissive ? 1 : 0.32 + 0.78 * lam;
        const minx = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxx = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
        const miny = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxy = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
        for (let y = miny; y <= maxy; y++) {
          for (let x = minx; x <= maxx; x++) {
            const px = x + 0.5, py = y + 0.5;
            const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
            const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
            const w2 = 1 - w0 - w1;
            if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
            const z = w0 * az + w1 * bz + w2 * cz;
            const pi = y * w + x;
            if (alpha < 1) {
              if (z > zbuf[pi]!) continue;
              img[pi * 4] = img[pi * 4]! * (1 - alpha) + 255 * alpha * r * shade;
              img[pi * 4 + 1] = img[pi * 4 + 1]! * (1 - alpha) + 255 * alpha * gg * shade;
              img[pi * 4 + 2] = img[pi * 4 + 2]! * (1 - alpha) + 255 * alpha * b * shade;
            } else {
              if (z >= zbuf[pi]!) continue;
              zbuf[pi] = z;
              img[pi * 4] = Math.min(255, 255 * r * shade);
              img[pi * 4 + 1] = Math.min(255, 255 * gg * shade);
              img[pi * 4 + 2] = Math.min(255, 255 * b * shade);
            }
          }
        }
      };
      const run = (): void => {
        for (let i = 0; i < tc; i += 3) {
          const a = idx ? idx.getX(i) : i; const bI = idx ? idx.getX(i + 1) : i + 1; const c = idx ? idx.getX(i + 2) : i + 2;
          drawTri(a, bI, c);
        }
      };
      if (alpha < 1) trans.push(run); else run();
    });
  }
  for (const t of trans) t();
  return img;
}

export function montage(tiles: Uint8Array[], tw: number, th: number, cols: number): { w: number; h: number; data: Uint8Array } {
  const rows = Math.ceil(tiles.length / cols);
  const w = cols * tw, h = rows * th;
  const data = new Uint8Array(w * h * 4);
  tiles.forEach((t, i) => {
    const cx = (i % cols) * tw, cy = Math.floor(i / cols) * th;
    for (let y = 0; y < th; y++) data.set(t.subarray(y * tw * 4, (y + 1) * tw * 4), ((cy + y) * w + cx) * 4);
  });
  return { w, h, data };
}
