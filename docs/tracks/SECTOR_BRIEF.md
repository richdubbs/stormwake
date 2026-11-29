# Sector scenery brief (read fully before writing any code)

You build ONE scenery module (a sector of Solaris Cove or Ironvale Spillway) for STORMWAKE: a browser WebGPU
arcade powerboat racer, TypeScript strict, Three.js r187 (`node_modules/three` is the truth, not memory; import
only from `three/webgpu`, `three/tsl`, `three/addons/...`; no GLSL ShaderMaterial, no WebGLRenderer).
`STORMWAKE_PROMPT.md` section 6 is the product spec: the sector text for your range is authoritative for what must
exist and how it looks. Every landmark it names must be present, procedurally built and RICHLY DETAILED.

## Rules of the shared checkout
* Everyone works in `/home/user/stormwake` at once. Own ONLY your files. **Never run git** (the lead commits; the
  permission system blocks it anyway). Typecheck filtered to your files:
  `npx tsc --noEmit 2>&1 | grep -E '^(<your paths>)'`. Other agents' half-written files may show errors: ignore those.
* No new dependencies, no edits to `package.json`, `src/core/**` or other agents' files. If something in another
  area is wrong or missing, make the smallest ADDITIVE change only if essential, mark it
  `// sector:<yourname>` and list it in your report; otherwise describe it in your report.
* No `Math.random` (use `ctx.rng(salt)`), no per-frame allocation in `update()`, no leaks (dispose everything you
  create; never dispose `MaterialLibrary` materials), no TODO stubs. Delete scratch files you create.

## What already exists (read these)
* `docs/ARCHITECTURE.md`, `src/core/types.ts`, `src/core/contracts.ts` (ITrackRuntime, WorldState, MaterialLibrary).
* Layout data + landmark anchors: `src/tracks/layouts/<track>.ts` (`*_SECTORS`, `*_LANDMARKS` as {branch, s, u?, h?},
  `*_STRUCTURES` with world coordinates) and `docs/tracks/<track>-layout.md` (plan view, world coordinates). Build
  everything RELATIVE to the spline (`ctx.frame(branch, s, u, h)`; `yaw` makes a local -Z object face forward;
  +u is to the RIGHT of travel) so it follows the layout.
* The kit (`src/tracks/scenery/kit/`): `GeoBuilder` (box/cyl/sphere/torus/lathe/prism/wedge/grid/add; `xf()` makes
  a transform; world-projected UVs; `waterY` / per-vertex `waterYs` -> `aWaterY`), `SceneKit` (route static props
  by material + 400 m chunk: `ctx.kit.surface('marble', x, z)` returns the builder to draw into;
  `ctx.kit.terrain(kind, x, z)` for terrain-like merged geometry near water, which MUST set `waterY` (local water
  height; -1000 if never near water); `emissive(color, intensity, x, z)`; `custom(material, x, z)`), `noise.ts`
  (`fbm3`, `ridged3`, `vnoise3`), `fx.ts` (`ctx.fx`: `waterfall`, `beam`, `flame`, `cloth`, `clothBatch`, `mist`,
  `pulseStrip`, `rainbow`, `rainbowArc`, shared `time` uniform), `types.ts` (`BuildContext` fields: kit, root,
  lights, ground, terrain, fx, mist, waterfalls, rng, frame, addDynamic).
* `ctx.terrain` (generic terrain pass, built BEFORE your module): `tunnels[i]` (shell info: `outline(s, n, out)` for
  ribs/portals/strip lights, `roofHeightAt`, `halfWidthAt`), `skylights`, `seaLevel`; `ctx.ground.heightAt(x, z)`
  to stand props on cliffs/slopes. The generic terrain already builds seabed, cliff/concrete walls at the channel
  edges, tunnel shells and a far-field. DON'T rebuild those; ADD the landmarks, structures, props, set-pieces and
  surface detail on top (arches spanning over water, villas on the cliffs, columns, cranes, dams, trusses ...).
  If a generic wall must not exist where your structure stands, build yours flush with it or say so in your report.
* Gameplay objects (pickups, rings, hazards, ramps, obstacles, destructibles, gates, curtains, boosters,
  checkpoints, start gantry) are already built by `src/tracks/scenery/dynamic/*` from the layout lists. Do NOT
  duplicate them. The catastrophe SET-PIECES (falling barge, collapsing bridge) are built by their sector modules.
* The runtime (`src/tracks/buildTrackRuntime.ts`, `scenery/runtime/*`) runs the modules in order, flushes the kit,
  and updates your `DynamicPart`s with `(dt, time, camera, world)`; `world` is null on menu backdrops (show the
  intact, phase-0 state then).

## Quality bar: "AAA", not primitive
* No stacks of plain boxes. Every structure needs silhouette and scale cues: tapering, chamfers/bevels, plinths,
  cornices, ribs, fluting, arches (built from `grid`/`lathe`/`prism`, not boxes), buttresses, rivet/seam rows,
  pipes, ladders, railings, stairs, weathering via different material kinds, emissive accents, trim bands.
* Vary with `ctx.rng(...)`: no identical copies in a row (random scale/yaw/height/lean, broken or toppled variants,
  missing pieces), clustered natural placement (noise-driven), not grids.
* Read well from the three camera distances: chase camera (5-15 m), mid (50-150 m) and far (500+ m, silhouettes
  against fog). Big things need large-scale shape; small things need hand-sized detail near the racing line.
* Place props relative to terrain: `ctx.ground.heightAt`. Never poke into the racing channel: keep clear of every
  channel's water (|u| <= halfWidth of any branch at that height) except deliberate set-pieces (arches overhead are
  fine; keep >= 6 m clearance above the water surface at the boat path unless it is a designed obstacle).
* Use only `MaterialLibrary` kinds for static props (flat colours now, PBR forge later): choose kinds for their
  real-world look (marble, limestone, terracotta, plaster, timber, bronze, rustSteel, paintedSteel, hazard,
  concrete, darkConcrete, foliage, canvasCyan/Gold, yachtWhite, glass, carbon, titanium ...). Special effects use
  `ctx.fx` or your own TSL node material (build cheap, share instances, dispose them).

## Budgets (the whole track shares them; keep yours small)
* Triangles: <= 60k for your module at `ultra`, about half at `medium` (scale counts by `ctx.q.density` and curve
  segments by `ctx.q.detail`; `ctx.quality` is 'ultra'|'high'|'medium'|'low').
* Draw calls: static geometry costs ONE draw per (material, 400 m chunk). Use at most ~6 distinct materials in
  your module that are not already common; never create a new material per prop; merge, don't instance static
  things. Animated things: InstancedMesh or one Mesh per animated element family, not per object.
* Lights: register emitters with `ctx.lights.add({x,y,z,color,intensity,distance,pulse?})` (intensity in candela, decay 2;
  calibration table in `scenery/runtime/LightPool.ts`). The pool owns a FIXED set of at most 8 real lights (ultra/high 4 spot
  + 3 point, medium 3 + 3, low 2 + 2) and lights the most relevant ones near the camera. Never create `THREE.Light`s yourself.
  For a floodlight / tunnel lamp / skylight add `spot: aimSpot(x, y, z, tx, ty, tz, halfAngleRad)` (or `{dx,dy,dz,angle}`),
  22-30 deg half angle at 1500-4500 cd reads best; `volumetric: 1` (default for spots) makes the render pipeline draw a
  light shaft through the rain mist, ~0.6 for rotating alarm beacons (a point source with `volumetric` gets a glow halo).
* Mist: push `ctx.mist` volumes ({x,y,z,radius,height,density}) at waterfall bases, plunge basins, cave mouths and
  anywhere spray should billow (the VFX package renders them). Register waterfalls with `ctx.waterfalls`
  ({x,y,z,radius,kind:'waterfall'}) for audio proximity.

## How to LOOK at your work (mandatory)
The container has no GPU; always use the WebGL2 fallback (`--no-webgpu`). The harness is `dev/tracks.html`
(see `dev/tracks-README.md`: views `sector:<name>`, `lm:<landmark>`, `s:<mainS>`, `b:<branch>:<s>`, `cam:x,y,z,tx,ty,tz`,
`&alt=1|2|3` for side/plan/high angles, `&lap=2`, `&cat=..&catT=..` to freeze a catastrophe, `&quality=`, `&mode=`):

```
node scripts/smoke.mjs "dev/tracks.html?track=solaris&view=lm:giantArch&alt=1" --no-webgpu \
  --wait-for "window.__ready === true" --out artifacts/tracks/<name>.png --timeout 180000
```
Then READ the PNG with the Read tool and critique it honestly: scale, silhouette, floating/intersecting geometry,
holes, z-fighting, props in the racing line, flat colours that read as primitive, missing landmark. Fix and look
again; do at least three rounds, and look at your sector from the chase view, a mid view, an `&alt=1` side view and an
`&alt=2` plan view, at `quality=medium` too, and (if you animate) in more than one `time`/world state. Report the
views you examined and what you fixed. Check your module's cost with
`TRACK_SHOTS_BUDGET=1 TRACK_SHOTS_TRACKS=<track> node scripts/smoke.mjs "dev/tracks.html" --no-webgpu --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 900000`
(prints draw calls and triangles per view; if it is slow, run only your views with `__setView` via a small steps file in `dev/`).
The water in the harness is a stand-in ribbon; the real water package replaces it. Terrain must stay below the
water inside channels.

## Tests (yours)
Write `tests/tracks-<track>-<module>.test.ts`: builds your module headlessly with the runtime's own
`createBuildContext` (see `tests/tracks-props.test.ts` for a working pattern) on the real layout and
`createFlatMaterialLibrary()`; asserts it produces geometry within your triangle budget, registers its dynamic parts /
mist / waterfalls / lights, keeps clear of every channel (sample your geometry against `spline.project`/water
height where practical), toggles correctly for each `WorldState` phase if you animate, and disposes cleanly.

## Report (concise, at the end)
Done / not done per landmark of your spec sector (use the spec's own names), numbers (triangles ultra/medium, new
draw calls, lights, mist volumes), views you examined and what you fixed, anything you could not verify
(WebGPU never is), cross-module issues for the lead.
