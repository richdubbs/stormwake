/**
 * Overdraw cost, for scripts/smoke.mjs --steps (load dev/vfx.html with freeze=1).
 * Re-draws every VFX layer with its real vertex shader and a counting fragment shader, so the
 * numbers are rasterised fragments per screen pixel. They do not depend on how busy the GPU is.
 * VFX_CAMERAS is a comma separated list of dev camera names.
 */
export default async function overdraw({ page, log }) {
  const cameras = (process.env.VFX_CAMERAS ?? 'chase,close,pack').split(',');
  const rows = await page.evaluate(async (names) => {
    const api = window.__api;
    const vfx = window.__vfx;
    const THREE = api.THREE;
    const T = api.tsl;
    const renderer = api.renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.RenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false });
    const STEP = 1 / 64;
    const out = [];
    for (const name of names) {
      api.setCamera(name);
      api.step(1.2);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const scene = new THREE.Scene();
      const layers = {};
      let total = null;
      for (const mesh of vfx.group.children) {
        if (!mesh.visible || mesh.name === 'vfx.debris') continue;
        const counter = new THREE.NodeMaterial();
        counter.positionNode = mesh.material.positionNode;
        counter.colorNode = T.vec4(STEP, 0, 0, 1);
        counter.transparent = true;
        counter.blending = THREE.AdditiveBlending;
        counter.depthTest = false;
        counter.depthWrite = false;
        counter.side = THREE.DoubleSide;
        counter.forceSinglePass = true;
        counter.toneMapped = false;
        counter.fog = false;
        const copy = new THREE.Mesh(mesh.geometry, counter);
        copy.count = mesh.count;
        copy.frustumCulled = false;
        scene.clear();
        scene.add(copy);
        const previous = renderer.getRenderTarget();
        const clear = renderer.getClearColor(new THREE.Color());
        const alpha = renderer.getClearAlpha();
        const tone = renderer.toneMapping;
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(target);
        renderer.render(scene, api.camera);
        // Restore before awaiting: the page keeps rendering while the readback is in flight.
        renderer.setRenderTarget(previous);
        renderer.setClearColor(clear, alpha);
        renderer.toneMapping = tone;
        const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, size.x, size.y);
        counter.dispose();
        const stride = Math.round(pixels.length / (size.x * size.y));
        const half = !(pixels instanceof Float32Array);
        const count = new Float32Array(size.x * size.y);
        let sum = 0;
        // Rows may be padded; index by the real row length.
        const rowLength = Math.floor(pixels.length / size.y);
        const channels = rowLength >= size.x * 4 ? 4 : stride;
        for (let y = 0; y < size.y; y++) {
          for (let x = 0; x < size.x; x++) {
            const raw = pixels[y * rowLength + x * channels];
            const v = (half ? THREE.DataUtils.fromHalfFloat(raw) : raw) / STEP;
            count[y * size.x + x] = v;
            sum += v;
          }
        }
        layers[mesh.name] = +(sum / count.length).toFixed(2);
        if (!total) total = count;
        else for (let i = 0; i < total.length; i++) total[i] += count[i];
      }
      const sorted = Float32Array.from(total ?? [0]).sort();
      const mean = sorted.reduce((s, v) => s + v, 0) / sorted.length;
      out.push({
        camera: name, mean: +mean.toFixed(1), p95: Math.round(sorted[Math.floor(sorted.length * 0.95)]),
        max: Math.round(sorted[sorted.length - 1]), layers, stats: vfx.stats().drawCalls,
      });
    }
    target.dispose();
    return out;
  }, cameras);
  for (const r of rows) {
    log(`${r.camera.padEnd(8)} fragments/pixel mean ${r.mean}  p95 ${r.p95}  max ${r.max}  by layer ${JSON.stringify(r.layers)}`);
  }
}
