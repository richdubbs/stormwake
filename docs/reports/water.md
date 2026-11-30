# Water package report

`createWaterSystem(opts)` in `src/water/WaterSystem.ts`. No shared or foundation file was changed
(`AnalyticalWaves.ts` is untouched, so there is no `docs/contract-changes/water.md`).
This version includes the independent review pass: what it found, fixed and re-measured is below.

## What is built

| Area | Files | Notes |
| :-- | :-- | :-- |
| Ribbons | `WaterMeshBuilder.ts` | One mesh per branch. 0.75 m columns across the typical corridor, skirt by wall type (hard 3.5 m, soft 12 m, open 18 m). Attributes: s, u, flow, slope, swell scale, seabed depth, shore distance, base gradient, plunge aeration, edge fade, **open-edge factor and rim flag** (`aSea`). 48-row chunks, 4 LODs, full-resolution boundary rows and a one-column outer strip at every LOD. One draw per branch. Overlaps within 0.4 m merge into the lower-index branch. |
| Horizon | same | 64 x 128 polar grid to 8 km. Under sea-level ribbons it drops to a floor below any trough; its pixels are discarded only where coarse far triangles failed to get down there. Under anything that climbs more than 0.35 m it stays at sea level. |
| Macro mirror | `MacroSurfaceData.ts`, `MacroSurfaceTSL.ts` | Base + 8 Gerstner + Kelvin wakes + events. Time made relative on the CPU. |
| FFT ocean | `OceanSpectrum.ts`, `OceanFFTCompute.ts` | 240 / 42 / 6.5 m, 128², JONSWAP, Stockham in workgroup memory, persistent drifting Jacobian foam. |
| Wake solver | `ToroidalSWECompute.ts` | 512² or 256², 160 m toroidal window, 4 substeps. |
| Shader | `MasterWaterShader.ts` | Everything in spec 4.2 D except terrain caustics, plus the review's look work (below). |
| Presets | `WATER_QUALITY` | ultra/high 3 cascades + 512; medium 2 + 256; low no compute. ultra differs from high only in LOD distances. WebGL2 is forced onto the low path. |
| Tools | `WaterDiagnostics.ts`, `findChannelOverlaps()`, `dev/water*.{html,ts,mjs}`, `tests/water.test.ts` | |

## Review: found and fixed

1. **Holes in the water.** With the stand-in terrain removed, the background showed through between
   the horizon sheet and the ribbons: 79 of 92 overhead views, 4,479 pixels (worst 521). Causes: a
   2.2 m overlap against a sheet sunk further than that at range; the sheet hidden under rising
   channels, including tens of metres up a ramp by the rounded end of a low segment's footprint;
   and storm troughs under the flat sheet beside walls. Now: **0 pixels in 116 views on a flat
   course (both tracks)**. On the course with ramps, 82 (Solaris) / 87 (Ironvale) pixels in 11 of 92
   views, and 98 in 18 of 84 with the reservoir (not compared with the old code). None appear
   without ramps, so raised channels are involved. Slivers traced during the work were rays
   passing under a raised channel from the side, where a real track has a dam or cliff; the final
   residue was not traced one by one.
2. **Open-water channel edges went flat.** Ribbon and sheet both stopped waving there, so a hull past
   the channel edge in a soft or open section floated on waves that were not drawn. p95 error for
   Solaris / Ironvale, 3 to 6 m past the edge: 0.43 / 0.69 m before, 0.07 / 0.10 m now; 6 to 12 m
   past: 0.78 / 1.54 m before, 0.13 / 0.23 m now (CPU transcription of the vertex formula at
   near-camera spacing).
3. **Non-finite input.** A NaN focus made the solver's window centre NaN (observed), which feeds every
   ripple lookup in the vertex shader. `update`, `addImpulse`, `setFlash`, boat packing and wake /
   event packing now drop non-finite values.
4. **Wake solver depended on frame rate.** Ripple energy after the same 2 s differed by 7% between 30
   and 240 Hz; diffusion and the edge sponge are now per-second rates (within 0.04%).
5. **Zero-index draw warning** when the pipeline's warm-up drew a ribbon with no visible chunks.
6. **Look.** In the real pipeline Ironvale's water body was close to black and the waterfall read as a
   striped curtain. Added: jade scattering and crest glow lit by the overcast, gale whitecaps and
   patchy spume (`uniforms.stormness`), brighter neutral storm foam, weaker storm sun glitter,
   foam that keeps its coverage at distance, particle haze past 7 m so a bright floor no longer
   washes out the Aegean blue (`uniforms.clearDepth`), a chute with a glassy lip, wandering ribbons
   and tumbling clumps without repeating rows, boils in plunge pools, less regular wake lace.
7. **Back faces.** The material is now double-sided and shades the underside as a dim ceiling, so a
   camera that dips under a crest still sees water.

## Review: checked and held up

RTX 2070 SUPER, headless Chrome, real WebGPU. `dev/water-review.html?test=...` reruns these.

* **CPU / GPU macro height** (vertex shader's own node builder run in compute, 12,000 vertices, all
  12 wake trails and 12 events live, sim times 3.5, 601, 3599.9, 3600.4, 86,400 and 1,000,000 s):
  max error 1.0 mm on Solaris, 9.9 mm on Ironvale with the +72 m reservoir. Target 60 mm. Corridor
  vertices only.
* **Wake solver:** 6 simulated minutes (18,007 frames, 20 to 240 Hz, 0.6 s stalls, pauses, respawn
  jumps, 24-splash bursts, 12 boats) stayed finite and clamped (|h| <= 1.4 m). After the fixes a
  3 minute rerun was finite, survived NaN input, and cells scrolled out and back came back empty.
* **Toroidal wrap** (`test=seam`, 512 and 256): with the window scrolling at 66 m/s, the mean
  height step across the wrap line was 0.0 to 1.7 times the mean step between other neighbouring
  cells (at most 14 mm) at the five of six checkpoints where the line lay well inside the window.
* **NaN / black pixels:** 2 x 90 near-grazing views (cameras 2.5 to 5.7 m above still water, half
  toward the sun, some with flash) into a float target: 0 NaN, Inf, negative or pure black in 41 million pixels. 0 NaN pixels after
  the hostile-input burst.
* **Leaks** (GPUDevice create / destroy counted): 4 create-dispose cycles return to the baseline 10
  buffers and 6 textures. After quality switching, one 256² PMREM cube from three remains; it did
  not grow over three rounds of low/medium/ultra/high.
* **Allocations:** about 3.8 KB per frame (CDP heap sampling, before the review's edits), attributed
  to three's compute dispatch and `Frustum.setFromProjectionMatrix`, not to water code.
* **MRT:** `mrt=1` (spec contract) and `mrt=2` (blended vec4 + `ssr()`) render; normal,
  metalrough and emissive inspected on `mrt=1`. The real pipeline page ran with 0 errors.
* **WebGL2** (`?webgl=1`): 0 errors, 0 warnings.
* **Draw calls:** 2 to 3 on the 2-branch course.
* `vitest tests/water.test.ts tests/foundation.test.ts`: 36 passed. `tsc`: nothing in water files.

## Not done / deviations

* **GPU time was never measured** (shared GPU), and the review made the fragment shader heavier
  (about a dozen more texture samples) and the vertex shader slightly heavier on open edges. Profile at
  1080p before claiming a frame rate; the gale and chute samples run on every water pixel and are
  the first candidates to branch out.
* The real Solaris and Ironvale layouts have not been tried. Only the test course with dev-page edits.
* "Hulls never sink or hover" has not been judged with real physics. The dev boats are kinematic and
  several look half-submerged in screenshots.
* JONSWAP only (no TMA term). Solver state is float32 storage buffers, not `rgba16float`.
* The water receives no shadows or point / spot lights.
* Beyond the spec formulas: extra thin-face SSS, damped Fresnel on rough water, tipped rough
  reflections, per-track FFT amplitudes, the particle haze on refraction, and all the storm terms.

## Known issues

1. **Channels that cross at different heights look wrong.** Physics floats each boat on its own
   branch, but both sheets are drawn. On the test course the ledge crosses the edge of the return
   straight: a point on the main channel (s = 1388, u = -20) is drawn **2.8 m (Solaris) / 3.9 m
   (Ironvale)** above what a boat there floats on (0.4% of main-corridor samples are over 40 cm).
   Near the ledge's merge, branch 1 is off by up to 0.6 m (p99 0.23 to 0.38 m). Elsewhere p99 is
   3 to 4 cm. This is a layout rule: run `findChannelOverlaps(spline)` on each real track and make
   merging branches meet in height and swell before their corridors touch.
2. **`WaterField` has hard height gates** (wake |dy| > 6 m, events |dy| > 12 m). Traced on the +72 m
   spillway: a 2.2 m event drops to 0 between vertices 36 cm apart in height, up to 1.08 m of
   between-vertex error. It is the CPU surface itself, so only a change to shared code fixes it.
   Suggested, in CPU and TSL together: `1 - smoothstep(9, 12, |dy|)` for events,
   `1 - smoothstep(4.5, 6, |dy|)` for wakes.
3. **Init blocks the main thread.** On a synthetic 4.5 km, 4-branch course in Node: ribbons about
   1.65 s, coverage mask 0.4 s, foam texture 0.5 s (now cached after the first time), 441k vertices,
   38 MB of vertex and index data. That is a large part of a 4 s startup budget, and it repeats on
   every track change, including the live menu backdrop (keep instances, or move the build to a
   worker).
4. Raised channels need solid ground or walls under them (see item 1 under "found and fixed"). Beside
   a hard wall with open sea behind it, the sheet sits slightly low and flat.
5. The stand-in dev terrain causes a hard-edged teal wedge in `view=wake` (the ledge's seabed rises
   to the surface); it disappears with `bed=0`. Any real seabed that steps sharply will also read as
   a sharp colour edge through clear water.
6. Wave events reach open sea only coarsely; wake arms stop at the ribbon edge. Bends tighter than
   the half width fold the inner skirt. Open branch ends stop square. Wide basins get coarser columns.
7. Close up, wake foam can still read as a net. `low` / WebGL2 wakes are thinner (no solver).
8. The viewport-copy cleanup replaces a private three r187 field (`_cacheTextures`).

## Integration

```ts
const water = createWaterSystem({ renderer: pipeline.renderer, quality, spline, field,
  optics: entry.optics, environment: entry.environment });
await water.init();                       // behind the loading screen, before pipeline.compile()
scene.add(water.group);
pipeline.applyEnvironment(scene, entry.environment);
water.setSun(pipeline.sunDirection, pipeline.sunColor, entry.environment.sunIntensity);
water.setEnvironmentMap(pipeline.environmentMap());
// each frame, after the camera rig and before pipeline.render():
water.update(dt, renderTime, camera, playerRenderPosition, boats);
water.setFlash(pipeline.flash());
```

* `time` must be the clock the sim uses for `recordWake` / `addEvent`. To match interpolated hulls use
  `sim.time - (1 - alpha) * FIXED_DT`.
* The water **reads** `field.wakes` and `field.events`; the sim writes them.
* Splashes are not subscribed to the `EventBus`. Call `water.addImpulse(x, z, radius, strength)` for
  `land` / `slam` (radius 3 to 5, strength 0.3 to 0.9), `splash`, `explode` and catastrophe impact
  (radius 8 to 14, 1.1). Radius clamps to 0.5..30, strength to +-1.2. Visible only within the 160 m
  window round `focus`.
* On race restart call `water.reset()` with `field.clear()`.
* **Wall kinds now change the water**: `soft` and `open` edges keep the swell, `hard` edges let it
  die into the wall. Mark walls honestly in the layouts.
* **Terrain:** match the seabed to spline `depth`, keep it continuous, and put solid geometry under
  raised branches. With no geometry below, water shades as deep.
* **Sun azimuth:** `setFromSphericalCoords` (0 = +Z), as the pipeline does.
* **Fog:** automatic from `scene.fog` / `scene.fogNode`; `setOwnFog(true | false | null)` overrides.
* **Transparent queue:** water uses `renderOrder` -20 / -19, `NoBlending`, writes depth, and refracts
  a copy of colour and depth taken before its first draw. Keep other transparents above -19.
* **MRT values:** `metalness` = SSR weight, `roughness` raised past 70 m, `emissive` = sun glitter x
  0.4, `normal` smoothed toward the macro surface. The pipeline's SSR adds on top of the water's own
  environment reflection; lower `uniforms.ssrWeight` if near reflections look doubled. The current
  pipeline also treats low roughness as "wet" and reflects regardless of `metalness`.
* Tuning: `water.uniforms.{envIntensity, refractionStrength, glintStrength, emissiveGlint, ssrWeight,
  foamAmount, foamBrightness, stormness, clearDepth, waterfallSpeed, debugView}` (`debugView` 9
  paints ribbons red and the horizon sheet green).

## Dev pages and screenshots

* `dev/water.html?track=&view=calm|storm|wake|wakeclose|wakehigh|waterfall|spillway|reservoir|horizon|
  seam|moat|graze|refract|event|ledge|bow|top` plus `quality=`, `mrt=1|2`, `show=`, `debug=1..9`,
  `bed=0`, `bg=magenta`, `reservoir=1`, `flash=`, `stress=`, `lifecycle=1`, `webgl=1`, `verify=0`.
* `dev/water-pipeline.html` (real pipeline; `bed=0`, `debug=`, `strike=1`).
* `dev/water-review.html?test=holes|nan|agree|swe|seam|leak|alloc` (`&flat=1`, `&minutes=`);
  `dev/water-review-alloc.mjs` is the smoke `--steps` module for `alloc`.
* Final images, in the git-ignored `artifacts/water-review/final/` (`sheet.png` is a contact sheet).
