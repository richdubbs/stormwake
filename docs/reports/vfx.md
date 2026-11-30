# Package report: vfx

`createVFXSystem(renderer, quality)` from `src/rendering/GPUVFXSystem.ts`. It returns
`IStormVFXSystem`, which extends `IVFXSystem` with optional hooks. No shared files were changed.
This report covers the build and the independent review that followed it.

## How it works

- Four pools (spray+foam, mist/smoke/fire, glow, debris). Each has four vec4 storage buffers (the
  WebGL2 transform-feedback limit) and one compute kernel.
- The CPU sends only emit commands (8 vec4 each). Each frame's commands take consecutive slots in a
  pool ring, so no atomics are needed. CPU work scales with emitters, never with particles.
- Spawns are spread along the emitter's path within the frame, so trails stay continuous at speed.
- Water floor per particle: a base plane plus the 8 WaterField Gerstner waves evaluated on the GPU.
- At most 6 draw calls: spray+foam, mist/fire/smoke, mist volumes, glow, debris, weather.
- Simulated particles: ultra 130,000, high 80,000, medium 40,000, low 15,000 (rain, speed droplets
  and mist puffs are procedural and not counted).

## Done

Rooster tails (curve with steering, thin to vapour and drips when airborne, Overdrive tint), prop
boil, chine sheets and outside carve walls, wake foam, Overdrive embers and nozzle flare, wall-scrape
sparks, tumble smoke. Bursts: splash, crown, spray, sparks, explosion, debris, wood, mist, embers,
plus `geyser` for set pieces. Depth-faded mist volumes, two-layer world-anchored storm rain,
peripheral speed droplets above about 150 kt, sun/storm/lightning lighting, MRT support, WebGL2
fallback, quality switching, EventBus binding.

## Review: bugs found and fixed

Each was reproduced first (GPU readback or a failing test).

1. **Tab switch or low frame rate froze spray.** Pool lifetimes ran on the render clock while ages
   advanced by the clamped step. After one clock jump, 41,692 live particles were hidden and no
   longer simulated, then all reappeared when the next burst spawned. Below 20 fps the same drift
   cut tails off early. Pools now use a particle clock (sum of clamped steps).
2. **Pile-ups lost bursts for good.** Of 40 simultaneous crowns, only 18 ever got their droplets.
   Bursts that do not fit are now held back (up to 30 frames) instead of dropped.
3. **Bursts ran before the player's emitters**, so a pile-up could starve the player's own tail.
   The order is now player, bursts, rivals.
4. **Non-water bursts moved.** Anything within 4 m of the water was snapped onto it (a wood break at
   2.6 m spawned at 0.06 m). Only splash, crown, geyser and explosion snap now.
5. **Burst floors were always flat.** On a 26 degree slope the floor was 3.9 m wrong 8 m from the
   impact, so spray died in mid-air and foam floated. With `WaterField` the spline now gives slope,
   banking and swell scale; other samplers are measured by finite difference (steps are ignored).
6. **An infinite burst direction wrote NaN commands.**
7. **Distant bursts cost full price.** Splashes and sparks now scale down past 70 m and are skipped
   past 650 m. Explosions and geysers keep at least 40% and 50%.
8. **The see-through stayed active around the last player position** when no boat was the player.
9. **Foam was mostly erased by soft depth** (a 0.55 m fade for splats 6 cm above the water).
10. **`splash` size did not match column height** (a 20 m splash rose about 35 m). Fitted to
    readback: 20 m now peaks at 21.5 m, 35 m at 34.9 m.

## Review: look and cost

- **Before:** chase view was a milky haze, and every sprite was the same radial "dandelion" blob,
  which read as snow or popcorn.
- **Now:** new water atlas (veined body, filament sheet, spatter, lacy froth) stretched along the
  flight axis, crisp age-eroded edges, and small crisp pieces near the lens instead of faint large
  ones. The tail is a V-shaped fan that climbs steeply into a crest, so a chase camera sees walls of
  water either side of the hull with the course readable between them. Foam forms wake streaks.
  Brightness surges run along the plume. Stray droplets at the top of a tail break up early.
- **Explosion:** larger, longer fireball; smoke greys, rises and spreads instead of a black ball.
- **Lighting:** recalibrated inside the real `RendererPipeline`, where spray had looked dim and teal
  (gain 1.55 in daylight, 1.12 at storm dusk). New `setLightScale()` hook.
- **Overdraw** (12 boats, rasterised VFX fragments per pixel at ultra, from `dev/vfxOverdraw.mjs`):

| View | Mean before / after | p95 before / after | Max before / after |
| :-- | :-- | :-- | :-- |
| chase | 28.0 / 8.9 | 95 / 32 | 599 / 187 |
| close | 30.5 / 10.1 | 107 / 38 | 591 / 178 |
| pack | 24.2 / 12.4 | 101 / 56 | 474 / 294 |

  Low preset after: mean 1.8 to 2.8. The savings come from collapsing invisible sprites in the
  vertex shader, octagon sprites, and tighter size caps.

## Verification (real hardware, headless Chrome, final code)

| What | Result |
| :-- | :-- |
| `tsc --noEmit`, whole project at time of writing | 0 errors |
| `vitest run tests/vfx.test.ts tests/vfx.stress.test.ts` | 29/29 |
| `dev/vfxVerify.mjs` GPU readback: ultra WebGPU and `?webgl=1`, each at 0 m and `?elevate=72` | 28/28 on all four |
| The same on high, medium and low (WebGPU) | 28/28 each |
| `dev/vfxLifecycle.mjs`, both backends | no growth over 3 quality cycles or 3 create/dispose lives (including uniform buffers and programs); `clear()` leaves 0 alive |
| Direct, `?mrt=1`, `?mrt=game&ao=1`, MSAA, compileAsync direct and MRT, `?novisual=1&events=1` | 0 errors, 0 warnings |
| `?pipeline=1` (real `RendererPipeline`), WebGPU, WebGL2, low | 0 errors; only Chrome's `powerPreference` notice on WebGPU |
| Scene pass at 0.6x and 1.25x, live canvas resize, live quality switching | 0 errors |
| Pause (`dt = 0`, time held) | two frames pixel-identical |

Four consecutive 60 Hz frames were compared (two by eye): structure moves coherently, no popping
seen. CPU `update()` with 12 boats: mean 0.17 ms, p95 0.30 ms (shared machine, indicative).
Allocations: about 19 KB per frame under VFX call frames. About 2 KB is VFX's own (boxed numbers in
`emitBoat`) and a few KB are three's compute path; most of the rest is the shared
`TrackSpline.project` / `WaterField.sample`, called once per boat for the water floor.

Screenshots (`artifacts/`, gitignored): `vfxr-final-{chase,side,hero,crown,rear,storm-chase,mist}`,
`vfxr-final-pipe-{chase,hero,storm-hero,explosion}`; `vfxr-base-*` are the pre-review state.

## Not verified

- **Real-time motion.** Nobody has watched it animate. Flicker, and how the chase see-through
  behaves while steering, need a human look.
- **GPU frame time.** Not measured (shared GPU). Even after the cuts, a full pack on ultra at 1080p
  is about 20 to 25 million blended VFX fragments per frame into four targets (extrapolated from the
  720p counts). Measure it on a quiet GPU. If it is over budget, lower the spray budget first.
- **Real neighbours.** `?pipeline=1` used the pipeline as it stood during this review, with the
  stand-in water, boats and scenery. Not run against `WaterSystem`, real boat visuals or tracks.
  Water draw order (`renderOrder -20`, writes depth) was checked in its source only.
- **Slopes in a rendered scene.** Burst floors on slopes are covered by unit tests only; the preview
  course is flat. Boat emitters on the spillway have not been seen.
- `smoke.mjs --no-webgpu` still gets WebGPU on this machine. WebGL2 was tested with `?webgl=1`.

## Known issues

1. **Storm chase view:** old water at the outer edges still reads as pale rounded flakes against the
   sky. It is the weakest part of the look.
2. The chase view is heavy with spray. The course ahead stays clear between the flanks in stills,
   but in a pack the upper half of the frame is largely water. `NEAR` and the `chaseSeeThrough`
   strengths in `sprayMaterial.ts` are the dials.
3. In side views the highest droplets of distant tails can still look like separate flecks.
4. The explosion's water column is hidden behind the fireball at first and reads thin afterwards.
5. Layer order is fixed (volumes, spray, mist/fire/smoke, glow, weather), so mist and smoke always
   composite over spray.
6. No collision with walls, cliffs, hulls or tunnel roofs; spray passes over and through them.
7. After spawn, a particle's floor follows the swell, but wake or tsunami height stays at the value
   it had at the emitter.
8. `low` disables soft depth, so sprites can show hard edges against geometry. Higher presets pay
   one scene-depth copy per frame.
9. A burst held back in a pile-up can appear up to 0.5 s late.
10. Rain streaks take only 24% of camera velocity; full motion blur looked like a hyperspace tunnel.

## Not done

Mach-diamond plasma cones (left to the boat visual; VFX adds flare and embers), lens droplets
(pipeline), feeding splashes into the water's foam or wake sim, particle sorting and shadows, and
explosions or floodlights lighting nearby spray.

## Integration

1. Load: `const vfx = createVFXSystem(pipeline.renderer, quality); scene.add(vfx.group);`
   `await vfx.init();` then compile the scene. Keep `vfx.group` at the identity transform.
2. Per track: `vfx.clear()`, `vfx.setEnvironment(entry.environment)` (also sets rain and wind),
   `vfx.setFoamTint(entry.optics.foamColor)`, `vfx.setMistVolumes(runtime.mistVolumes)`.
   Then `vfx.setSun(pipeline.sunDirection, pipeline.sunColor, env.sunIntensity)` (colour not already
   multiplied by intensity). Leave the light scale at 1; use `setLightScale()` only if spray looks
   dull or blown out against the final water and sky.
3. Per frame, in order: sim, `BoatController.sync`, camera rig, `vfx.setFlash(pipeline.flash())`,
   `vfx.update(dt, time, camera, sim.boats, visuals, water)`, render. `visuals[i]` is `boats[i]`.
   - `time` must be the clock the water uses (sim time), or foam and floors drift off the surface.
   - Pass the `WaterField` itself. A wrapper must expose `.waves` (GPU swell) and should expose
     `.spline` (exact burst floors on slopes).
   - `dt = 0` freezes particles and everything queued by `burst()`. Hold `time` too, or rain, mist
     volumes and ember flicker keep moving.
4. One-shots: call `vfx.bindEventBus(bus)` once **or** call `burst()` yourself, never both. Landing
   bursts only happen through this. `splash` value is the column height in metres (14 or more
   becomes `geyser`); `explode` value is the blast radius. `catastrophe` impact (value 1) already
   fires a roughly 32 m geyser plus mist, so do not also emit `splash` for the same impact.
   For a manual geyser of height h, use intensity `(h - 9) / 15` (`geyserIntensity` in
   `vfx/events.ts`).
5. `burst()`: intensity 0..3 (1 is normal). `dir` aims the effect; if longer than 4 it is also an
   inherited velocity in m/s. Only splash, crown, geyser and explosion snap to the water.
6. **Tunnels:** rain falls through roofs. Use `vfx.setRain(env.rain * (1 - ambience.tunnel))`.
7. `vfx.setChaseClearing(0)` for photo mode, attract and cinematic cameras; restore to 1 to race.
8. Gold livery: `vfx.setBoatColor(id, '#ffd000')` (`BoatState` carries no gold flag).
9. Render order: volumes 20, spray 22, mist 22.5, glow 23, weather 30. Transparent water must sort
   below 20 and write depth. Any pass that renders the VFX needs a depth buffer: on presets with
   soft depth, a target without one throws from three's depth copy.
10. Post: VFX write emissive (sparks, embers, flare in full; fire 30%; spray tint 50%). Aux targets
    that blend by source alpha must stay RGBA.
11. `setQuality` rebuilds pipelines (call from menus). `stats()` allocates; `debugRead()` is for tests.

## Preview and checks

`dev/vfx.html?quality=ultra`; URL switches are documented at the top of `dev/vfxDemo.ts`.

```
node scripts/smoke.mjs "dev/vfx.html?quality=ultra&freeze=1&ui=0&boats=6&od=1&kt=165&mist=0&warp=3" \
  --wait-for "window.__ready === true" --steps dev/vfxVerify.mjs --timeout 108000
node scripts/smoke.mjs "dev/vfx.html?freeze=1&ui=0&events=1&od=1&env=storm&warp=2&mrt=game" \
  --wait-for "window.__ready === true" --steps dev/vfxLifecycle.mjs --timeout 108000
node scripts/smoke.mjs "dev/vfx.html?quality=ultra&freeze=1&ui=0&boats=12&od=1&warp=3" \
  --wait-for "window.__ready === true" --steps dev/vfxOverdraw.mjs --timeout 100000
```
