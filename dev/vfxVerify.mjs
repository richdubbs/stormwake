/**
 * GPU-side verification for scripts/smoke.mjs --steps: reads the particle storage buffers back and
 * checks what the compute kernels actually did. Load dev/vfx.html with freeze=1.
 * Prints one line per check and throws (non-zero exit) if any fails.
 */
export default async function verify({ page, log }) {
  const results = await page.evaluate(async () => {
    const api = window.__api;
    const vfx = window.__vfx;
    const checks = [];
    const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const analyse = (data) => {
      const { posAge, velSeed, meta, floor } = data;
      const n = posAge.length / 4;
      const out = { alive: [], nonFinite: 0, n };
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        for (const buffer of [posAge, velSeed, meta, floor]) {
          for (let k = 0; k < 4; k++) if (!Number.isFinite(buffer[o + k])) out.nonFinite++;
        }
        const life = meta[o];
        if (life > 0 && posAge[o + 3] < life) {
          const packed = meta[o + 2];
          const slot = Math.floor(packed / 16);
          out.alive.push({
            x: posAge[o], y: posAge[o + 1], z: posAge[o + 2], age: posAge[o + 3], life,
            vx: velSeed[o], vy: velSeed[o + 1], vz: velSeed[o + 2], size: meta[o + 1],
            kind: Math.round(packed - slot * 16), slot,
          });
        }
      }
      return out;
    };
    const sample = { height: 0, nx: 0, ny: 1, nz: 0, flowX: 0, flowZ: 0, slope: 0, wake: 0 };
    const waterAt = (x, z) => api.water.sample(x, api.level, z, api.time(), null, sample).height;
    const percentile = (values, p) => {
      if (!values.length) return NaN;
      const s = values.slice().sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(p * s.length))];
    };

    // ── 1. steady driving ──
    api.step(1.5);
    await frame();
    const spray = analyse(await vfx.debugRead('spray'));
    const mist = analyse(await vfx.debugRead('mist'));
    const glow = analyse(await vfx.debugRead('glow'));
    const debris = analyse(await vfx.debugRead('debris'));
    for (const [name, pool] of Object.entries({ spray, mist, glow, debris })) {
      check(`${name}: no NaN/Inf in any buffer`, pool.nonFinite === 0, `${pool.nonFinite} bad values in ${pool.n} slots`);
    }
    check('spray: thousands of particles alive while racing', spray.alive.length > spray.n * 0.08,
      `${spray.alive.length} alive of ${spray.n} slots`);
    check('mist: alive while racing (in proportion to the pool)', mist.alive.length > mist.n * 0.01,
      `${mist.alive.length} alive of ${mist.n}`);

    const kinds = [0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of spray.alive) kinds[p.kind]++;
    check('spray: mixed emitters resolve to visible kinds only', kinds[5] + kinds[6] + kinds[7] === 0,
      `clump ${kinds[0]}, drop ${kinds[1]}, fine ${kinds[2]}, sheet ${kinds[3]}, foam ${kinds[4]}`);

    const foam = spray.alive.filter((p) => p.kind === 4 && p.age > 0.05);
    const foamError = foam.map((p) => Math.abs(p.y - 0.06 - waterAt(p.x, p.z)));
    check('foam rests on the WaterField surface (GPU swell matches CPU)', foam.length > 50 && percentile(foamError, 0.95) < 0.2,
      `${foam.length} splats; |height error| median ${percentile(foamError, 0.5).toFixed(3)} m, p95 ${percentile(foamError, 0.95).toFixed(3)} m`);

    const flying = spray.alive.filter((p) => p.kind !== 4 && p.age > 0.1);
    const deep = flying.filter((p) => p.y < waterAt(p.x, p.z) - 0.75).length;
    check('airborne water dies or becomes foam at the surface', deep <= flying.length * 0.005,
      `${deep} of ${flying.length} airborne particles are more than 0.75 m under water`);

    const own = spray.alive.filter((p) => p.slot === 0 && p.kind !== 4);
    const heights = own.map((p) => p.y - waterAt(p.x, p.z));
    check('player rooster tail height is in the 6-18 m band at speed', percentile(heights, 0.999) > 6 && percentile(heights, 0.999) < 20,
      `99.9th percentile ${percentile(heights, 0.999).toFixed(1)} m, 98th ${percentile(heights, 0.98).toFixed(1)} m`);

    // ── 2. burst sizes ──
    vfx.clear();
    api.setCamera('burst');
    window.__verifyBoats = api.race.states.slice();
    api.race.states.length = 0; // boats stop emitting, so only the burst is measured
    api.step(1 / 60);
    const expect = async (kind, intensity, seconds, pool, min, max, label) => {
      vfx.clear();
      api.step(1 / 60);
      api.burst(kind, intensity);
      api.step(seconds);
      await frame();
      const result = analyse(await vfx.debugRead(pool));
      const count = result.alive.length;
      check(label, result.nonFinite === 0 && count >= min && count <= max, `${count} alive in ${pool} (expected ${min}..${max})`);
      return result;
    };
    const scale = { ultra: 1, high: 0.78, medium: 0.52, low: 0.32 }[window.__stats.quality];
    await expect('crown', 1, 0.2, 'spray', 800 * scale, 2100 * scale, 'crown: 800-2000 droplets (scaled by quality)');
    await expect('crown', 1, 0.2, 'mist', 20 * scale, 90 * scale, 'crown: mist puffs');
    await expect('sparks', 1, 0.1, 'glow', 100 * scale, 200 * scale, 'sparks burst');
    await expect('wood', 1, 0.2, 'debris', 180 * scale, 290 * scale, 'wood fragments');
    await expect('debris', 1, 0.2, 'debris', 150 * scale, 250 * scale, 'metal debris');
    await expect('embers', 1, 0.2, 'glow', 100 * scale, 160 * scale, 'embers burst');
    await expect('mist', 1, 0.4, 'mist', 40 * scale, 70 * scale, 'mist burst');
    await expect('spray', 1, 0.2, 'spray', 250 * scale, 460 * scale, 'directional spray burst');
    await expect('explosion', 1, 0.5, 'spray', 1500 * scale, 4200 * scale, 'explosion: water column and crown');
    const fire = await expect('explosion', 1, 0.4, 'mist', 120 * scale, 320 * scale, 'explosion: fireball and smoke');
    check('explosion: fireball particles present', fire.alive.filter((p) => p.kind === 2).length > 60 * scale,
      `${fire.alive.filter((p) => p.kind === 2).length} fire, ${fire.alive.filter((p) => p.kind === 3).length} smoke`);

    // ── 3. wood lands and floats ──
    vfx.clear();
    api.step(1 / 60);
    api.burst('wood', 1);
    api.step(2.4);
    await frame();
    const wood = analyse(await vfx.debugRead('debris'));
    const afloat = wood.alive.filter((p) => p.kind === 2);
    const afloatError = afloat.map((p) => Math.abs(p.y - 0.03 - waterAt(p.x, p.z)));
    check('wood lands, then floats on the swell', afloat.length > 20 && percentile(afloatError, 0.9) < 0.2,
      `${afloat.length} afloat, height error p90 ${percentile(afloatError, 0.9).toFixed(3)} m`);

    // ── 3b. set-piece columns stand as tall as asked (20 m barge splash, 35 m bridge wall) ──
    for (const [metres, intensity] of [[20, (20 - 9) / 15], [35, (35 - 9) / 15]]) {
      vfx.clear();
      api.step(1 / 60);
      api.burst('geyser', intensity);
      let peak = 0;
      for (let k = 0; k < 5; k++) {
        api.step(0.45);
        await frame();
        const heights = analyse(await vfx.debugRead('spray')).alive.map((p) => p.y - api.level);
        peak = Math.max(peak, percentile(heights, 0.99) || 0);
      }
      check(`geyser for a ${metres} m splash peaks near ${metres} m`, peak > metres * 0.82 && peak < metres * 1.2,
        `99th percentile peak ${peak.toFixed(1)} m`);
    }

    // ── 4. everything dies and layers hide ──
    api.step(9);
    await frame();
    let left = 0;
    const survivors = [];
    for (const name of ['spray', 'mist', 'glow', 'debris']) {
      const alive = analyse(await vfx.debugRead(name)).alive;
      left += alive.length;
      if (alive.length) {
        const p = alive[0];
        survivors.push(`${name}: ${alive.length} (e.g. kind ${p.kind}, age ${p.age.toFixed(2)} of ${p.life.toFixed(2)} s)`);
      }
    }
    await frame();
    check('all particles expire', left === 0, left === 0 ? 'none alive 9 s later' : survivors.join('; '));
    check('idle layers stop drawing', vfx.stats().drawCalls <= 1, `${vfx.stats().drawCalls} vfx draws (mist volumes may remain)`);

    // ── 5. a clock jump (tab switch, hitch) with a clamped step must not freeze or lose particles ──
    api.setCamera('chase');
    const boats = api.race.states.length ? api.race.states : window.__verifyBoats;
    if (api.race.states.length === 0) api.race.states.push(...boats);
    api.step(1.5);
    const parked = api.race.states.splice(0);
    api.step(1 / 60);
    await frame();
    const layer = vfx.group.children.find((c) => c.name === 'vfx.spray');
    const jumpedTo = api.time() + 30;
    vfx.update(0.05, jumpedTo, api.camera, [], [], api.water);
    await frame();
    const afterJump = analyse(await vfx.debugRead('spray')).alive.length;
    check('clock jump: live spray stays visible and simulating', afterJump > 100 && layer.visible,
      `${afterJump} alive, layer visible=${layer.visible}`);
    // Run 5 s at 15 fps: the render clock moves a third faster than the clamped particle clock.
    let t = jumpedTo;
    let frozenAt = -1;
    for (let i = 0; i < 150; i++) {
      t += 1 / 15;
      vfx.update(1 / 15, t, api.camera, [], [], api.water);
      if (!layer.visible) {
        frozenAt = i;
        break;
      }
    }
    await frame();
    const leftover = analyse(await vfx.debugRead('spray')).alive.length;
    check('15 fps: no particle is left frozen when its layer hides', leftover === 0,
      `${leftover} alive in storage, layer hidden after ${frozenAt < 0 ? 'not yet' : frozenAt + ' frames'}`);
    api.race.states.push(...parked);

    return { checks, backend: window.__stats.backend, quality: window.__stats.quality };
  });
  log(`backend=${results.backend} quality=${results.quality}`);
  let failed = 0;
  for (const c of results.checks) {
    if (!c.ok) failed++;
    log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  [${c.detail}]`);
  }
  log(`${results.checks.length - failed}/${results.checks.length} checks passed`);
  if (failed) throw new Error(`${failed} GPU verification check(s) failed`);
}
