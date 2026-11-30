/**
 * Lifecycle checks for scripts/smoke.mjs --steps (load dev/vfx.html with freeze=1&events=1):
 * every EventBus effect, repeated quality switches without GPU memory growth, clear() and dispose().
 * Any console error or warning is reported by the smoke runner itself.
 */
export default async function lifecycle({ page, log }) {
  const report = await page.evaluate(async () => {
    const api = window.__api;
    const vfx = window.__vfx;
    const memory = () => {
      const m = api.renderer.info.memory;
      return {
        geometries: m.geometries, textures: m.textures, storage: m.storageAttributes,
        storageMB: +(m.storageAttributesSize / 1048576).toFixed(2), uniformBuffers: m.uniformBuffers, programs: m.programs,
      };
    };
    const settle = async (seconds) => {
      // Step the simulation and draw, so render pipelines and bindings are really created.
      for (let i = 0; i < 4; i++) {
        api.step(seconds / 4);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    };
    const lines = [];
    let ok = true;

    // Every burst kind plus the scripted catastrophe geyser.
    for (const kind of ['splash', 'crown', 'spray', 'sparks', 'explosion', 'debris', 'wood', 'mist', 'embers', 'geyser']) {
      api.burst(kind, 1);
      api.step(0.05);
    }
    await settle(0.4);
    lines.push(`all burst kinds fired: capacity ${vfx.stats().capacity}, dropped ${vfx.stats().dropped}`);

    // Hostile input must be ignored, not crash or poison the simulation.
    vfx.burst('explosion', Number.NaN, 0, 0, 1);
    vfx.burst('crown', 0, 0, 0, Number.POSITIVE_INFINITY);
    vfx.burst('sparks', 5, 1, -200, -4, 0, 0, 0);
    await settle(0.2);

    const cycle = ['low', 'medium', 'high', 'ultra'];
    const snapshots = [];
    for (let round = 0; round < 3; round++) {
      for (const quality of cycle) {
        vfx.setQuality(quality);
        api.burst('explosion', 1);
        await settle(0.4);
      }
      snapshots.push(memory());
    }
    lines.push(`after quality cycle 1: ${JSON.stringify(snapshots[0])}`);
    lines.push(`after quality cycle 3: ${JSON.stringify(snapshots[2])}`);
    for (const key of ['geometries', 'textures', 'storage', 'storageMB', 'uniformBuffers', 'programs']) {
      if (snapshots[2][key] > snapshots[0][key]) {
        ok = false;
        lines.push(`LEAK: ${key} grew from ${snapshots[0][key]} to ${snapshots[2][key]}`);
      }
    }

    // clear() must leave nothing alive in any pool, on either backend.
    api.burst('explosion', 1);
    await settle(0.2);
    vfx.clear();
    const emitters = api.race.states.splice(0);
    api.step(1 / 60);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    let stale = 0;
    for (const name of ['spray', 'mist', 'glow', 'debris']) {
      const d = await vfx.debugRead(name);
      for (let i = 0; i < d.meta.length; i += 4) if (d.meta[i] > 0 && d.posAge[i + 3] < d.meta[i]) stale++;
    }
    api.race.states.push(...emitters);
    lines.push(`alive right after clear(): ${stale}`);
    if (stale > 0) ok = false;

    await settle(0.1);
    const before = memory();
    vfx.dispose();
    vfx.dispose();
    await settle(0.3); // update() after dispose() must be a harmless no-op
    const after = memory();
    lines.push(`before dispose: ${JSON.stringify(before)}`);
    lines.push(`after dispose:  ${JSON.stringify(after)}`);
    if (after.storage >= before.storage) {
      ok = false;
      lines.push('dispose() did not release storage buffers');
    }
    if (vfx.group.parent !== null || vfx.group.children.length !== 0) {
      ok = false;
      lines.push('dispose() left meshes in the scene');
    }

    // Whole systems created, rendered and disposed repeatedly (one per race) must not accumulate.
    const lives = [];
    for (let round = 0; round < 3; round++) {
      const extra = await api.createVfx();
      for (let i = 0; i < 6; i++) {
        extra.burst('explosion', api.race.states[0].position.x, 0, api.race.states[0].position.z - 20, 1);
        extra.update(0.05, api.time() + 0.05 * i, api.camera, api.race.states, api.race.boats, api.water);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      extra.dispose();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      lives.push(memory());
    }
    lines.push(`after system 1 disposed: ${JSON.stringify(lives[0])}`);
    lines.push(`after system 3 disposed: ${JSON.stringify(lives[2])}`);
    for (const key of ['geometries', 'textures', 'storage', 'storageMB', 'uniformBuffers', 'programs']) {
      if (lives[2][key] > lives[0][key]) {
        ok = false;
        lines.push(`LEAK per system: ${key} grew from ${lives[0][key]} to ${lives[2][key]}`);
      }
    }
    return { ok, lines };
  });
  for (const line of report.lines) log(line);
  log(report.ok ? 'LIFECYCLE PASS' : 'LIFECYCLE FAIL');
  if (!report.ok) throw new Error('lifecycle checks failed');
}
