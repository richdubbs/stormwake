# Role brief: the `<id>-scenery` agent

Read `BRIEF.md`, `STAGE-0.md`, `DIRECTIONS.md` first. This file is what the scenery agent of a course builds. The main agent of the course
has published `src/tracks/layouts/<id>/landmarks.ts` (named sectors with `s0`/`s1`, `SET_PIECES`, the catastrophe, ramp / booster /
curtain / tunnel / smash / landing-zone spots, `SECRET_SPOTS`, a world-position helper): that file is your map. Do not edit it. If the
main agent later moves something, `git merge more-tracks` and re-anchor.

## You own

`src/tracks/scenery/<id>/**` except `secrets/` (that folder is the secrets agent's; you only IMPORT `<id>SecretOmit` from `./secrets/omit`
into your terrain style's `omitRow`), `src/ui/art/trackCard<Id>.ts`, `tests/<id>-scenery.test.ts`, `<id>-water.test.ts`,
`<id>-budget.test.ts`, `<id>-flash.test.ts`, `dev/<id>-gpu-check.mjs`. Replace the Stage 0 placeholders wholesale and keep the export
names listed in `STAGE-0.md` section 2 (`<id>Modules`, `<id>TerrainStyle`, `<id>Scene`).

## What to build

1. **Terrain style** (`terrainStyle.ts`, a `TerrainStyle`; read `scenery/terrain/styleTypes.ts`, `ironvaleStyle.ts`, `solarisStyle.ts`,
   `scenery/synesthesia/terrainStyle.ts`): the ground, walls, skirts and far field of the course's biome, with `omitRow` delegating to
   `<id>SecretOmit`.
2. **One scenery module per named sector** of the lap (the kit: `scenery/kit/{SceneKit,GeoBuilder,fx,noise,types}.ts`; patterns:
   `scenery/solaris/index.ts`, `scenery/ironvale/index.ts`, `scenery/synesthesia/index.ts`). Each sector has its own feel (the
   DIRECTIONS file), and every set piece of `SET_PIECES` gets real art at its landmark position: the thing the player is meant to see,
   drive past, vault or weave. Walls and gantries that the route touches must be solid where physics says so (the layout decides; you
   dress it). A drawn tunnel or station is a shell around a flat channel (ENGINE 3.3): the ceiling is at least 24 m above the water
   where the camera must fit, and the shell never changes the path.
3. **The catastrophe scenery**: the animated collapse and its aftermath (the layout has the `CatastropheDef`, the waves and the
   obstacles/ramps that stand after it). Read how `scenery/ironvale/gorgeBridge*.ts`, `scenery/solaris/plunge*.ts`,
   `scenery/synesthesia/dropSet.ts` hook the catastrophe in `TrackRuntime`. A telegraphed tell must be visible on laps before it.
4. **Atmosphere in the world, never on the screen**: rain, spray, steam, embers, snow, aurora, searchlights, lava glow as world-space
   meshes, particles and lights through the kit's fx and the light pool. **No screen overlay or filter of any kind** (no
   full-screen quad, no camera-attached tint/vignette/CSS filter). Pulsing is fine, no strobing: every flashing thing (lightning,
   aurora pulses, neon signs, lava flicker, searchlight sweeps) goes through `src/core/flashSafety.ts` and is registered in your
   `tests/<id>-flash.test.ts` in the style of `tests/synesthesia-flash.test.ts` (under the limit, large bold patterns held to 2 Hz).
5. **Visibility** ("i cant even see the game at all"): a lit, emissive marker line or posts on both edges of the main channel at a
   regular spacing (and at every squeeze and drop), lit lane or arrow markers before each corner, a brightness floor for the water
   surface and walls near the route (ambient fill, rim lights through the light pool within its budget), fog that never hides the next
   150 m of route, nothing darker than a stated luminance floor next to the route. Prove what a CPU can (marker counts and spacing along
   the main loop, emissive values, light counts within the pool, no black material near the route) and list the real look as NOT
   VERIFIED.
6. **Card art** `src/ui/art/trackCard<Id>.ts` (procedural banner scene, catalog `card` palette; see `trackCardIronvale.ts` and the
   existing placeholder). No claim about how it looks.
7. **GPU check script** `dev/<id>-gpu-check.mjs` in the style of `dev/ride-gpu-check.mjs` (read it and its HTML/TS harness): for a
   machine WITH a GPU it builds a station sheet at the named stations of the course (every sector, set piece, the catastrophe, the
   marker lines), measures luminance, black, white and magenta fractions, and prints/writes a report with pass lines. Make it run
   `node --check` clean and `node dev/<id>-gpu-check.mjs --help` print its options. It may NOT be run for real here.

## Budgets (a shared limit, you get most of it)

The scenery of the whole course (yours and the secrets agent's) must fit `tests/tracks-budget.test.ts` for the course (see
`NEW_COURSE_LIMITS`; run `STORMWAKE_READY=<id> npx vitest run tests/tracks-budget.test.ts -t <id>`; also `tracks-lights`,
`tracks-terrain`, `tracks-runtime`, `vfx.mist`, `tracks-fx`, `tracks-water`). Your share is 70 percent of the triangle and draw
budget; leave 30 percent to the secrets agent. Prefer instancing, merged static geometry, `StaticMerge`/`ChunkPlanner` partitions and
the kit's LOD (classify cosmetic families in `scenery/runtime/budgetConfig.ts` only through a request in your report, not by editing it).
Everything deterministic (seeded rng, no `Math.random`).

## Tests you write

`tests/<id>-scenery.test.ts` (modules build against the real layout; named props exist at the landmark positions; no NaN; every set
piece has its art; the catastrophe has its animated parts; deterministic; no full-screen/camera-attached object; no warning text
about visuals), `<id>-water.test.ts` (water optics/waves of the catalog are used, sampled heights sane along the lap, no channel
overlap problems), `<id>-budget.test.ts` (course-specific numbers), `<id>-flash.test.ts`. Invariants only; no snapshots.

## Report

Files, commands with exact results, budget numbers measured, what is NOT VERIFIED (everything visual; real frame rate; the GPU script
not run for real), `NEEDS SHARED CHANGE` items.
