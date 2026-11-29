# Package `pipeline`: report (after independent review)

`createRendererPipeline(container, opts)` in `src/rendering/RendererPipeline.ts` implements
`IRendererPipeline`. No shared or foundation file was changed, and no dependency was added.

| File | Role |
| :-- | :-- |
| `RendererPipeline.ts` | Renderer, WebGL2 fallback, environment, view, quality, compile warm-up, stats, capture, dispose |
| `PostEffectsTSL.ts` | MRT contract, GTAO, SSR, sun shafts, floodlight beams, bloom, DoF, speed blur, lens composite, AgX + look, SMAA/FXAA |
| `SkyRig.ts`, `SkyNoise.ts` | SkyMesh sun sky, TSL storm dome with forked lightning, PMREM capture |
| `SkySunRig.ts` | Sun + `CSMShadowNode` + hemisphere light; lightning re-aims the sun |
| `WeatherFog.ts` | Distance haze + exponential height fog + sun in-scatter, shared with the sky horizon |
| `WeatherBeams.ts` | **New:** floodlight beams in rain mist (analytic single scattering, half-res) |
| `WeatherLightning.ts` | Lightning director (pure logic) |
| `WeatherLensSim.ts`, `WeatherLensDroplets.ts` | Lens water: CPU droplet sim, then one instanced draw into a lens map |

## Integrating it

Per track: build the **whole** scene (including hidden destructibles, set pieces and VFX meshes),
then `applyEnvironment(scene, env)`, `setView(scene, camera)` and `await compile()` (either order
of the first two works). Per frame: `update(dt, time, focus)`, then `render()`.

**Use one `PerspectiveCamera` for menu and race.** With the same camera, switching scenes builds no
new post pipelines. A different camera object rebuilds the whole post graph.

### Rules for every other package

1. **Never use `material.fragmentNode` on anything in the scene.** r187 skips the MRT for it and
   WebGPU rejects the pipeline (`Color target has no corresponding fragment stage output`). Use
   `colorNode`, `opacityNode`, `backdropNode`, `emissiveNode` or `outputNode`.
2. **Create `viewportDepthTexture()` once, outside `Fn()`, and use `.sample(uv)`.** r187 keeps a
   framebuffer clone per viewport node and render target and never frees it.
3. **SSR is opt-in through PBR values.** Metals below roughness about 0.6 and dielectrics below
   about 0.4 reflect. Unlit materials never do. Water at roughness 0.07-0.2 on a near-level
   surface gets SSR against a low-passed normal, so the water shader should not trace its own.
   Opt-out via `material.mrtNode = mrt({ metalrough: vec4(0, 1, 0, output.a) })` is untested.
4. The auxiliary MRT targets blend with the material (alpha = output alpha). Geometry without
   normals gets a view-facing normal instead of a TSL warning.
5. Do not add a directional sun or a hemisphere/ambient fill. Point and spot lights are fine.
6. The pipeline owns `scene.fogNode`, `scene.environment`, `scene.environmentIntensity`, and sets
   `scene.fog` and `scene.background` to null. Use `material.fog = false` to opt out of fog.
7. **Do not toggle `light.visible` during a race; animate `intensity` instead.** From reading r187:
   hidden lights drop out of the light list, which changes the cache key of every lit material.
   (Not runtime-tested.) `compile()` deliberately leaves hidden groups that hold a light hidden.
8. A `.name` on an `rtt()` node becomes a WGSL identifier. A space in it broke the shader here.

### Wiring

- **Floodlight beams are opt-in:** set `light.userData.volumetric = 1` (the number scales the beam)
  on a `PointLight` or `SpotLight`. `setView` and `compile` collect them; call
  `refreshVolumetricLights()` if you add more later. Up to 128 are registered and the 8 that matter
  most to the camera are lit each frame. A `SpotLight.target` must be in the scene (or have its
  matrix updated by hand). Narrow cones (about 0.2-0.5 rad) read best. With none flagged the pass
  idles. Lightning dims them by up to 80% so a stroke stays blue-white. They also work on
  Solaris (thinner mist), e.g. for sea-cave skylights. The pipeline
  cannot light a track by itself: **without flagged lights there are no beams.**
- Water: `setSun(pipeline.sunDirection, pipeline.sunColor, env.sunIntensity)`,
  `setEnvironmentMap(pipeline.environmentMap())`, and `setFlash(pipeline.flash())` every frame.
- Sun angles use three.js spherical coordinates: azimuth 0 = +Z, 90 = +X.
- `setSpeedEffects(speed01, boost)`: `speed01` is speed / overdrive ceiling (blur starts at 0.64).
  An ignition punch fires when `boost` rises through 0.5.
- `addLensWater`: spray tap about 0.1, slam about 0.5, waterfall curtain 1.0. At 0.55 and above the
  whole lens also sheets with water. Small per-frame values accumulate.
- **Rain droplets are automatic** from `env.rain`; do not also feed rain through `addLensWater`.
- **Rain streaks are not part of this package** (VFX). The ones in the screenshots are a stand-in.
- `lightning` bus event: `value` = strength (0.55-1), emitted when a strike starts.
  `triggerLightning(strength?, azimuth?)` forces one.
- `capture()` resolves on the next `render()`, so keep rendering in photo mode. Speed blur and the
  droplet sim freeze while `setPhoto` is non-null.
- `resize(w, h)` also sets the view camera's aspect.
- Camera `far` around 7000 shows the distant headlands.
- Additive members: `triggerLightning`, `setCpuSimMs`, `refreshVolumetricLights`, `quality`,
  `features`, `lensDroplets`, `flashDirection`, `volumetricLights`, and an optional `forceWebGL`
  option.

### Draw-call budget

With the scenery removed, `stats().drawCalls` is **31 on ultra and 16 on low** (sky included, speed
effects and beams idle). Each of speed blur and beams adds a full-screen draw while active. High
and medium were not re-counted after this review. Each shadow caster can be drawn again in each of
the 3 cascades. The dev stage is not batched and reports about 500-740.

## Review: defects found and fixed

| Found | Evidence | Fix |
| :-- | :-- | :-- |
| Every track switch recompiled the whole post chain | 42 render pipelines / 63 shader modules per switch on ultra | `setView` with the same camera only retargets the scene pass. Now 0 / 0. The idle pass layout is retargeted too, so it no longer keeps the old scene reachable |
| `compile()` skipped everything off screen or hidden (r187 `compileAsync` frustum-culls) | Control run: 3 pipelines compiled on first sight | Culling off and hidden meshes shown during warm-up, then restored. Now 0 |
| `compile()` logged `copyFramebufferToTexture: Source and destination formats do not match` after any frame had rendered, i.e. on later track loads (r187 bug triggered by viewport textures; also happens without the warm-up change) | Reproduced three ways | Framebuffer copies are skipped only while a precompile step runs |
| Looking toward the Solaris sun, shafts laid a milky veil over the frame | `gr=0` diagnostic restored contrast | Contrast-shaped, weighted by path length, angular streaks. Rays now read as rays |
| SSR broke thin lamps on water into a cloud of dots | `ssr=0` and parameter sweep: march quality and thickness made no difference | SSR traces water against a low-passed, calmed normal; reflections are wavy streaks |
| Speed blur showed dither hatching on dark walls and dotted rainbow fringes | Screenshots | Two jitter-free stages (ultra 8 x 6). The coarse pass idles when not speeding |
| The shadow direction swapped back after each strike while the light was at about key intensity, so shadows jumped | Code; new unit test | The light fades through black at the handback, then the key eases in |
| Lightning shadows were washed out by extra ambient | Shadow on/off difference images | Flash hemisphere boost cut from 1.7 to 0.6 |
| Cascades re-fitted whenever FOV moved 0.35 deg, so shadow texels moved throughout the speed FOV warp | Code | Fitted to a stepped FOV with hysteresis: 5 re-fits over a 180-frame 66-89-66 sweep. Near shadows are somewhat softer, since the fit is wider than the camera |
| Floodlight beams (spec 4.4) were missing | Spec | `WeatherBeams.ts` |
| Drench looked like warped glass and bent the centre of the view | Screenshots | Flowing rivulets; the centre bends less and clears first |
| Lens trails were barely visible | Close-up crops | Two glinting edges per trail |

Smaller: `setPhoto` no longer allocates per call; sun-shaft passes idle when the sun is off screen;
storm hemisphere fill raised (1.65 to 2.15) for obstacle readability.

## How it was verified

Headless Chrome on Windows, RTX 2070 SUPER. Screenshots from this review are in
`artifacts/pipeline/review/` and were inspected by eye. The older ones one level up predate it.

- `npm run typecheck`: exit 0 for the whole tree at the final run.
- `npx vitest run tests/pipeline.test.ts`: 26 of 26 pass (7 new: lightning handback, key recovery,
  beam collection and selection, warm-up exposure, cascade fit under FOV warp). The full
  `npm test` was not run.
- Visual sweep, 0 console errors: all 4 presets on both tracks, MRT and direct renders on both,
  resolution 0.6 and 1.25, photo DoF + capture, a live self-triggered lightning run, dispose, and
  WebGL2 runs (including speed + lens, photo + flash). The only warning is Chrome's
  `powerPreference` notice on WebGPU. That sweep, the leak and play tests ran before the last
  small edits (cascade fit, trail edges, beam density and flash dimming). After them: 0 errors on
  the shadow views, the `final-*.png` showcase frames, the WebGL2 compile/switch run (after all but
  the beam edit), typecheck and unit tests.
- No shader or pipeline was created during play on either track: idle, lightning, speed effects +
  lens water + FOV warp, and camera travel (WebGPU, counted at `GPUDevice`). New strike directions
  create a few per-object shadow uniform buffers; over 10 strikes this fell to zero.
- Leaks: 5 rounds of 14 random operations (track, preset, resolution, resize, photo DoF, lens,
  lightning) returned to 52 textures, 33 render targets and 359 geometries. Uniform buffers grew
  during the random rounds (render objects built on first use), then stayed at exactly 5040 over
  4 batches of 12 track switches; the last 3 batches compiled nothing. 16 ultra/medium rig rebuilds
  were completely flat. A 12-cycle WebGL2 run was flat.
- Repeated `compile()` and track switching, including frames rendered while `compile()` is pending:
  0 errors on WebGPU and WebGL2.
- Live resize through 7 sizes including portrait, 4 resolution scales, and device pixel ratio 2:
  canvas and lens map sizes correct, no errors, same memory at the same size.
- Lens water after a full drench: 0.7% of the lens map covered at 2.2 s, exactly 0 at 3.0 s.
  `clearLensWater()` empties it.
- At full speed effects, image detail against the still frame: centre 1.00, racing line 0.95, left
  and right edges 0.24-0.36.
- `smoke.mjs --no-webgpu` **still gets WebGPU** on this machine (the page renders). The fallback was
  tested by hiding `navigator.gpu` (`?nogpu=1`) and with `?webgl=1`.

**Performance was not measured properly.** The GPU was shared and there are no GPU timings. One
1080p Ironvale ultra run at resolution 1.25 held the vsync cap (median 16.7 ms, p95 17.0 ms), which
says nothing about headroom. This review added a half-res beam pass, a half-res SSR normal pass
(13 taps on water pixels) and, while speeding, a full-res coarse blur pass. SSR's own ray march
(up to hundreds of steps for long rays) is likely the most expensive post effect on weak GPUs.

## Deviations from the spec

- `PCFSoftShadowMap` was removed in r187; `PCFShadowMap` with a per-cascade radius is used.
- Bloom uses the spec values as a base: strength x0.5 in daylight and x0.8 in the storm (x0.75 again
  on low), daylight threshold x1.6.
- The storm *key light* is raised to at least 14 degrees elevation; `sunDirection` and the sky still
  use 6 degrees.
- Ironvale uses the custom dome only, not SkyMesh underneath it.
- No TRAA: it needs a velocity target, which is outside the shared MRT contract.
- AO is applied in the composite, not inside material lighting.

## Not done

- Cave skylight god rays: no cave geometry here. Flagged spot lights are the intended tool.
- No integration test against the real water, tracks, boats, materials or VFX: only stand-ins.
- No device-loss handling.

## Known issues

- Beams are not shadowed: they stop at scene depth, but geometry between lamp and mist does not
  block them.
- SSR is half-res with no temporal filter. Thin lamps on rough water still read as broken streaks,
  can cut off at screen edges, reach about 38 m, and add on top of environment reflections.
  Stability in motion (this, shadows and the droplets) was judged from still frames only.
- The ray streaks in the sun shafts are an artistic angular modulation, not occlusion.
- Solaris looking into the sun is still bright and hazy around the disc.
- In the dev stage, Ironvale pylons read as dark silhouettes. The real track needs light on its
  obstacles.
- Hitches (not timed): turning photo DoF on or off rebuilds the post graph; so does a quality change
  or a new camera object, and a shadow-size change also rebuilds the sun rig (lit materials
  recompile). Resizing live cascade maps instead raised "destroyed texture" errors.
- The two r187 workarounds (`compile()` copy skip, lent cascade FOV) rely on internals
  (`_precompilationState`, how `CSMShadowNode` reads the camera). Recheck on a three upgrade.
- WebGL2 starts much more slowly than WebGPU and drops AO and SSR. A loading screen must cover it.
- Not tested: Firefox, Safari, integrated GPUs.

## Dev harness

`dev/pipeline.html?track=solaris|ironvale&quality=...&view=...&lens=1&speed=1`. Its header lists
the other switches. Also: `&nogpu=1`, `&viewfirst=1`, `&empty=1`, `&leakq=0`, `&dispose=1`,
`&stress=1` (lets a script pause and drive the pipeline), and `&gr= &bl= &haze= &ssr= &ao=`
multipliers. Views: chase, vista, quay, shadow; Solaris also sun, shafts, colonnade, cliffs;
Ironvale also dam, gorge, open. Ironvale's floodlights and beacons are flagged for beams.
