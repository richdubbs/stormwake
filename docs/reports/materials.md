# Package report: materials

Built by the materials agent, then reviewed, attacked and reworked by an independent reviewer. This
version describes the code after review.

## API

`createForgeMaterialLibrary(renderer, quality): ForgeMaterialLibrary` in
`src/rendering/ProceduralPBRForge.ts`. It implements `MaterialLibrary` and adds `quality`, `timings`,
`textureSet(name)`, `utilityTexture`, `noiseVolume` and `uniforms` (for tests and tools). No shared
file was changed. `textureSet('noise')` and `textureSet('caustics')` no longer exist (nothing else used
them); those maps are now layers of `utilityTexture` (`UTILITY_LAYERS`).

## Done

- **All 24 MaterialKinds** as `surface()` and `terrain()`, cached; `emissive()` cached by colour and
  intensity; `dispose()` idempotent and safe during a bake.
- **Baked textures:** 17 surface sets (two RGBA8 maps each: colour + roughness, normal xy + AO +
  metalness), one 3-layer utility array (wet rivulets, caustic networks, stone grain), all mipmapped
  and anisotropic, plus a 64^3 tileable noise volume built on the CPU.
- **terrain():** world triplanar `pow(abs(n), 4)`, whiteout normals, fine grain, folded strata and
  colour beds, **large-scale weathering** (run-off streaks, stained and bleached fields, concrete pour
  tones and 18 m contraction joints), **macro relief** on limestone and rock (wall maps resampled 4.3
  to 4.7 times larger: ledges and gullies tens of metres across), per-block marble tones.
  - Wet band from `aWaterY`: albedo x0.62, roughness toward 0.08, rivulets, droplets, ragged top that
    never exceeds 2.2 m, tide line.
  - Caustics below `aWaterY`: two counter-scrolling networks, domain warp, sun skew, RGB dispersion,
    `exp(-depth * 0.14)`, fading out over the last fifth of the `setCaustics` depth.
- **surface():** projected in each object's **geometry space** with instance / batch and model scale
  applied: no stretching, and textures **ride with** moving meshes, InstancedMesh instances and
  BatchedMesh slots. Instances get a per-index horizontal shift so rows of props do not look cloned.

## Review: what was wrong and is now fixed

| # | Found (reproduced before fixing) | Fix |
| :-- | :-- | :-- |
| 1 | **Walls at some headings collapsed into diagonal stripes** (mossRock and paintedSteel at yaw -55 deg were solid stripes). All world variation used `(x + .571y, z + .823y)`, rank-deficient for one wall heading. Other lookups had their own bad headings. | Real 3D noise volume sampled through a fixed rotation, with analytic distance fade (`forge/volume.ts`, `resources.ts`) |
| 2 | **Renderer state leaked during the bake**: 11 of 14 frames saw the forge target or MRT bound. After a mid-bake quality switch the renderer **stayed bound to a disposed target** (black screen). | Each r187 compile slice now restores the state it found; bakes on one renderer are queued. 0 of 14 frames, restored in all three scenarios |
| 3 | At 200 m nearly everything read as wallpaper: concrete as identical 6 m stripes, rock and marble as grids, moss as even dots | Weathering, macro relief, moss colonies, uneven paint-chip regions, ashlar tones; removed the 45 deg shear in the rock recipe that printed diagonal ribs |
| 4 | `surface()` textures slid on moving instances and batch slots (buoys, mines, barges) | Geometry-space projection using the instance matrix / batch texture (`forge/objectSpace.ts`) |
| 5 | **Sampler budget:** with 3-cascade CSM, limestone / mossRock terrain used 13 of 16; **4 shadowed spot lights gave 17: pipeline validation failure, cliffs missing** | Utility maps moved into one array texture: 11 with CSM, 15 with 4 shadowed spots |
| 6 | Wet roughness averaged 0.15 to 0.30 (anti-aliasing re-roughened the film; limestone barely glossed) | Water film hides more relief and caps the AA variance: soaked mean 0.12 to 0.13 including the frayed edge |
| 7 | Rivulets looked like black hair or scratches up close | Sparser, wider threads, weaker tilt and darkening |
| 8 | `terrain()` foliage / canvas did not flip the normal on back faces (by code reading) | `faceDirection` applied; back faces checked numerically |
| 9 | Hazard chevrons turned muddy on drums, crawled and banded at distance (dashed rows at the arm kink) | Much narrower projection blend for the stripes; filter width taken from the two coordinates separately |

## Sizes and measured timings (RTX 2070 SUPER, headless Chrome, WebGPU, GPU shared)

| quality | hero / standard / small / utility | anisotropy | textures with mips | `ready` (2 runs) |
| :-- | :-- | --: | --: | --: |
| ultra | 2048 / 1024 / 512 / 512 | 16 | 242.3 MB | 1.31, 1.22 s |
| high | 1024 / 1024 / 512 / 512 | 8 | 146.3 MB | 1.13, 1.21 s |
| medium | 1024 / 512 / 256 / 512 | 4 | 64.3 MB | 1.11, 1.06 s |
| low | 512 / 256 / 256 / 256 | 2 | 19.3 MB | 1.15, 1.07 s |

- Memory is computed from sizes (includes the 1 MB noise volume), not read from the driver.
- `createForgeMaterialLibrary` itself takes about 36 ms synchronously (noise volume).
- Compiling the dev scenes' material pipelines took a further 0.3 to 1.0 s. Count it in the 4 s budget.
- Single runs elsewhere in the session reached 2.6 s when the machine was busy.
- **WebGL2 fallback: `ready` 5.2 to 5.7 s (GLSL compile). Over budget.** It was 4.9 s in the builder's run.

**GPU pass time**, original against revised materials, interleaved on the same scenes at 1920x1080
(median of 108 timestamp samples each, sun + hemisphere light, no shadows or post):

| view | original | revised |
| :-- | --: | --: |
| cliff | 1.88 ms | 1.89 ms |
| industrial | 1.40 ms | 1.33 ms |
| waterline | 1.48 ms | 1.56 ms |
| seabed | 1.69 ms | 1.66 ms |
| instances | 0.57 ms | 0.55 ms |

No measurable cost apart from about 0.08 ms at the waterline. The heaviest terrain shaders have 6 or
7 more texture-sample calls than before (limestone 49 against 43, mossRock 58 against 51, with CSM),
and many variation lookups are now 3D, so **an integrated GPU may feel it and has not been measured.**
The harness was temporary and was removed.

**Distance shimmer** (half-pixel camera shift, no AA, mean excess change x1000, original -> revised):
hazard 1.95 -> 0.16 at 60 m and 0.45 -> 0.10 at 220 m; paintedSteel 0.44 -> 0.19 and 0.42 -> 0.11;
limestone 220 m 1.64 -> 1.88 and rock 220 m 0.72 -> 0.96 (the added relief; hot pixels 0.3 % or less).
The other kinds moved little (largest: plaster 220 m 0.16 -> 0.30). Also a temporary harness.

## How it was verified

- `npx tsc --noEmit`: no errors in materials files. At the last run the only error in the tree was an
  unused import in another agent's `tests/water-probe-tmp.test.ts`.
- `npx vitest run tests/materials.test.ts`: **19/19**. New: noise volume statistics, wrap on 3 axes and
  channel independence; utility layer coverage; weathering ranges; a guard that fails if a three
  upgrade removes the compile hooks.
- **`dev/materials-probe.html`** (numeric, real GPU, WebGPU and `?webgl=1`):
  - **Normal orientation, 63 cases, 0 failures:** Mesh, InstancedMesh, BatchedMesh, mirrored,
    non-uniformly scaled, SkinnedMesh and terrain, each on 6 axis faces and 3 oblique faces. It bakes a
    synthetic dome through the real generator, finds it by albedo and reads world positions, so it
    does not rely on the projection code under test.
  - **Rigid motion** of object plus camera: albedo change 0.0000 for Mesh, InstancedMesh and
    BatchedMesh; 0.119 for the world-space `terrain()` control.
  - **Back faces** of canvas and foliage face the camera, for surface and terrain.
  - **Wet band** at sea level, +72 m, and +18 m at 3 km from the origin: highest change 2.05 m
    (2.10 m roughness on the one WebGL2 case printed). Soaked albedo x0.58 on marble and limestone;
    darkConcrete reads x0.66 to 0.68 because the tide line brightens near-black joints. Past 14.2 m
    with `setCaustics(1, 14)` only a trace of caustics is left (albedo x0.62 to 0.64, wet base 0.62).
  - **Renderer state:** 0 foreign frames during a bake; restored after one bake, two overlapping bakes
    and a dispose-then-recreate mid-bake.
- Final render matrix (`artifacts/materials-matrix.log`): swatch, cliff, seabed and instances, direct
  and `mrt=1`, plus cliff at `low` and `ultra`: **0 errors, 0 warnings in all 10.**
- Looked at screenshots of: walls at several headings, all of 12 kinds at about 200 m, close-ups with
  the waterline, swatch, waterline, cliff wide, industrial, moss, instances, underwater, seabed,
  storm lighting, the emissive buffer (only the emissive markers), direct CSM, WebGL2 instances.
- Wrap seams (`?seams=1`) on all 17 sets and 3 utility layers: no wrap edge exceeds 1.04x the sharpest
  interior step. Concrete's wrap row is 1.79x its 99th percentile because it is one of four equal
  lift seams (28.6 against 28.5, 26.0, 28.9). Utility layers are 0.96 or less.
- `?lifecycle=1`: the second create / dispose pass returns the texture count exactly (39 -> 39).
- Sampled textures counted from compiled WGSL with `?shaders=1&csm=1&spots=N`.

## Interpretations and deviations

- The wet band is solid to roughly 1 to 1.5 m (frayed edge) and gone by 2.2 m. Wet albedo also gets up
  to +28 % saturation. Underwater roughness returns to at least 0.62 (no air interface there).
  Anti-aliasing can still lift 0.08 where normals vary within a pixel.
- Under AgX the soaked band on pale stone in full sun reads as moderate; on dark concrete it is strong.
- Caustics **scale albedo** rather than adding emission: they take shadow and sun colour and stay out
  of the emissive buffer; in full shadow they are faint.
- The Voronoi networks are baked once and animated by scrolling and warping.
- `mosaic` shows the floor design on every face. `terracotta` runs its top projection down the slope
  (suits faceted roofs, swirls on curved geometry). `glass` is opaque glazing. foliage and canvas are
  DoubleSide.
- Weathering is terrain only; `surface()` stays cheap and clean.

## Not done

- No IndexedDB texture cache (spec 4.5 mentions it); textures are re-baked each boot.
- No boat paint, metallic-flake clearcoat or livery textures (not part of `MaterialLibrary`; the boats
  package or integration must cover them).
- No anisotropic BRDF for titanium. No in-place quality change.
- Not tested with the real water, tracks, SSR or post pipeline. CSM was tested with the pipeline's
  cascade settings, but in the dev lighting.
- Not tested: the app calling `compileAsync` while the forge is still baking.
- No lower-cost terrain variant for the `low` preset; the shaders are the same at every quality.

## Known issues

- **Private three r187 internals** are used in two places, so re-run the probe after any three upgrade:
  `objectSpace.ts` (`referenceAttribute('instanceMatrix')`, `BatchedMesh._matricesTexture`,
  `batchIndirectIndex`) and `generator.ts` (`_beginPreCompile`, `_finishPreCompile`,
  `_precompilationState`). A unit test checks that the first two hooks exist; without them the bake
  only restores state after each compile settles.
- Per-instance texture shift is keyed to the instance index: neighbouring instanced modules do not
  continue each other's texture (use `terrain()` for continuous architecture), and swap-removing an
  instance changes the look of the instance that moves into its slot.
- `timber` boards run horizontally on vertical faces, so upright cylinders look like stacked rings. For
  pilings, build the cylinder along local X and rotate the object: `surface()` follows geometry axes.
- SkinnedMesh and morph targets use the older post-deformation projection (correct lighting, texture
  can swim).
- Triplanar blending softly doubles patterns near 45 degrees (spheres, columns); chevrons on drums stay
  crisp but break where the projection changes.
- At 200 m on perfectly flat walls, `rock` still shows a faint 10 m grid and `rustSteel` its 4 m
  plates in places; `marble` reads as regular coursing (it is ashlar).
- Grazing sky reflections give soaked boulders a glossy white rim; judge it against the real
  environment map and exposure.
- `aWaterY` is interpolated. A triangle mixing -1000 with real heights yields meaningless values; keep
  -1000 on whole disconnected patches. The band follows per-vertex level, not live waves.
- Pale materials wash out if exposure or ambient fill is high (the dev page uses environment intensity
  0.24 and exposure 0.68).

## For the integrator

1. `const materials = createForgeMaterialLibrary(renderer, quality)`, then `await materials.ready`
   behind the loading overlay. You may render a loading screen on the same renderer meanwhile; its
   target and MRT are left alone. Forge materials are blank until `ready` resolves.
2. Every frame before rendering: `materials.update(time, sunDirection)` (vector toward the sun).
3. Per track: `materials.setCaustics(optics.causticStrength, optics.causticDepth)`.
4. `terrain()` is for **static** merged geometry and needs a `Float32` attribute `aWaterY` (itemSize 1,
   world metres). Large walls, dams and cliffs should use it: only it has weathering and macro relief.
5. `surface()` needs `position` and `normal`; UVs are ignored. Safe on moving instances.
6. **Texture budget:** the heaviest terrain uses 11 of WebGPU's default 16 per stage with env map, BRDF
   LUT and 3 CSM cascades. Each shadow-casting spot or point light adds one: **keep to 5 or fewer**, or
   create the device with a higher `maxSampledTexturesPerShaderStage` (and sampler) limit.
7. Never mutate or dispose returned materials. Call `materials.dispose()` once.
8. After building a track, `await renderer.compileAsync(scene, camera)`.

## Dev pages

`dev/materials.html?view=swatch|swatchA..D|cliff|cliffNear|waterline|quay|industrial|moss|cliffWide|`
`seabed|mosaicTop|underwater|shelf|instances|instancesNear|batched|wall|wallNear|atlas`.
Switches: `mrt=1`, `buffer=normal|emissive|metalrough|ao`, `quality=`, `t=`, `storm=1`, `dry=1`,
`webgl=1`, `busy=1`, `lifecycle=1`, `seams=1`, `luminance=1` (values recorded in `forge/sets.ts`),
`shaders=1`, `timing=1`, `csm=1`, `spots=<n>`; atlas `set=` (including `wet`, `caustics`, `grain`),
`channel=`, `tiles=`; wall `kinds=`, `yaw=`, `wy=`, `offset=x,y,z`, `pw=`, `h=`.

`dev/materials-probe.html` (`?webgl=1`, `?state=0` to skip the state checks) puts its results in
`window.__stats`.
