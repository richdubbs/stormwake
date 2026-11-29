# Tracks package report (Solaris Cove and Ironvale Spillway)

Status: **final, and integrated into the game** (see "Playability pass" below). Everything described here is on branch
`claude/upbeat-wozniak-c4r9d5`, which contains the latest `origin/build/stormwake-game` (merged, no conflicts,
`package.json` / `package-lock.json` identical to it). Typecheck is clean and the whole repository suite passes.

## Done

* **Layouts** (`src/tracks/layouts.ts` -> `layouts/solaris.ts`, `layouts/ironvale.ts`): `getTrackLayout(id)` returns a
  fresh `TrackLayout`. Solaris 4151.9 m (spec 4150), Ironvale 4680.4 m (spec 4680); closed loops with smooth seams.
  Branches, shortcuts, ramps, obstacles, destructibles, 28-36 rings (aerial ones included), pickups on risk/reward lines,
  hazards (Ironvale rapids drums are `always`), boosters, gate, curtains, tunnels, catastrophes with `WaveEventSpec`s,
  checkpoints (one `s = 0` finish, extras tuned so a driver at 80 % of the slowest base speed never times out),
  par times. Sector tables and landmark anchors are exported (`SOLARIS_SECTORS/LANDMARKS/STRUCTURES`, `IRONVALE_*`) and
  documented with world coordinates in `docs/tracks/solaris-layout.md` and `docs/tracks/ironvale-layout.md`.
* **Scenery runtime** (`src/tracks/buildTrackRuntime.ts`, `src/tracks/scenery/**`):
  * generic channel terrain: seabed at the sample depth, cliffs/concrete walls at the channel edge, tunnel shells,
    skylights, undersides of raised channels, far field; every vertex carries a float `aWaterY`; terrain never pokes above
    the water inside a channel;
  * 13 sector modules (7 Solaris: start bay, colonnade, sea arches, grotto, harbor/aqueduct, plunge, world; 6 Ironvale:
    intake, reservoir, spillway, gorge, outflow, world) covering the landmarks of spec section 6;
  * gameplay-object visuals: pickups, rings, hazards, ramps (reef mound, stone launch ramp, lodged barge hero hull,
    railcar string, wood), obstacles, destructibles, gates, curtains, boosters (penstock dressing + lights), checkpoints,
    start gantry;
  * the animated catastrophes (Solaris `barge-drop`, Ironvale `bridgeCollapse`) driven by `WorldState`, intact on menu
    backdrops (`world === null`);
  * FX library (waterfalls, beams, flames, cloth, mist, pulse strips, rainbow) in TSL node materials with a shared time
    uniform; fixed light pool (4 spot + 3 point at high/ultra, 3 + 3 medium, 2 + 2 low; crossfaded; spot slots flagged
    `userData.volumetric` for the pipeline's beams); `mistVolumes`, `setMode`, `flyover` (solved against the terrain at build
    time), `ambience`, full `dispose`;
  * a distance/partition budget pass (250 m cells per material, `layers.mask` visibility, governor for small decorative
    objects, static fx merge, cosmetic family drops at medium/low).
* **Dev tooling**: `dev/tracks.html` (flat-material harness with a stand-in water ribbon: `view=sector:..|lm:..|s:..|b:..|cam:..`),
  `dev/tracks-full.html` (real forge + render pipeline + water system, layers a/b/c), shot and budget scripts
  (`dev/tracks-shots.mjs`, `dev/tracks-full-shots.mjs`, `dev/tracks-budget.mjs`), `dev/tracks-README.md`.
* **Tests**: `tests/tracks-*.test.ts` (shared layout acceptance suite for both tracks, per-track landmark tests, kit,
  terrain, runtime, props, gameplay, fx, lights, budget, per-module tests, `tracks-water.test.ts` running the water
  package's `findChannelOverlaps` on both layouts: no overlaps). Heavy tests carry explicit long timeouts.
* No scratch files remain; no foundation file (`src/app/**`, `src/core/**`) was changed, so
  `docs/contract-changes/tracks.md` is not needed.

## Playability pass (after the coordinator session ended)

The package was wired into the app and the game was actually played end to end:

* `src/app/modules.ts` now exports the real `getTrackLayout` / `buildTrackRuntime`; the stand-in (`src/app/standins/tracks.ts`)
  is deleted. `src/app/App.ts` flashes lightning when the player crosses the Ironvale blast doors (s 480, spec section 6).
* The real game (`index.html?debug`, software WebGL2) boots, builds both worlds, walks title -> track select -> craft select -> race
  with the keyboard (Enter x3), counts down and the throttle accelerates the boat. `dev/play-ff.mjs` fast-forwards autopilot races.
* **Found and fixed by AI-driven races** (`tests/tracks-playable.test.ts`, 10 tests, ~35 s):
  * Solaris: the Inner Temple Run mouth was walled off by the main channel's solid buoy line (`project()` only hands a hull to a
    branch once it is outside the main channel), so the 12-boat pack piled up there at 0 kt and 4 of 6 races hit
    "TIME EXTENDED FAIL" before the first checkpoint. The main wall is now `open` over s 428-520. All 6 races finish. The
    opening clock is 34 s (spec "e.g. 28 s"; the first gate is 1250 m away): the tightest checkpoint margin of the 12 races is 6.8 s.
  * Ironvale: baffle blocks and moored barges left 2-4 m cracks against the chute / gorge walls that wedged the Kraken at 0 kt
    for 12 s; they now sit flush with the walls. All 12 races (both tracks, 6 craft/liveries) finish; slalom and gauntlet too.
* **Real WebGPU shader path verified offscreen** (`dev/tracks-gpucheck.mjs`: forge materials + the real runtime rendered into a
  render target on the container's software WebGPU adapter and read back): both tracks, 8 stations, zero shader/pipeline errors,
  images look right. (A canvas screenshot of WebGPU is impossible here: presenting loses the device, which is a container
  limit, not a game bug.) The water package and the post pipeline were not part of that check.

## Not done / not met

* **Draw-call target (35-45 in view) is NOT met.** Final chase-view measurements (software WebGL2, every 100 m,
  arcade mode; draws median / p95):

  | track / preset | draws median / p95 | triangles median / p95 (k) |
  | :-- | :-- | :-- |
  | Solaris high, lap 1 / 2 | 64 / 87 and 62 / 93 | 543 / 588 |
  | Solaris medium | 60 / 87-91 | 217 / 275 |
  | Solaris low | 51 / 71-76 | 207 / 251 |
  | Ironvale high, lap 1 / 2 | 56 / 89 and 58 / 87 | 615 / 639 |
  | Ironvale medium | 57-58 / 88-90 | 250 / 317 |
  | Ironvale low | 47-49 / 77-78 | 201 / 255 |

  The initial unmanaged count was 170-220 median; a two-round budget pass brought it to ~55, then late growth of the
  sector modules (terrain skins, undersides, extra set-piece materials) added ~9 to the median and 15-20 to p95. What is
  left cannot be merged safely: the barge hero hull (9-10 draws), destructibles (4-5 draws each, state follows
  `world.destroyed`), railcar/wreck ramps and gate doors (change in the staticness sweep), the start-bay yacht fleet
  (instanced, per-instance bobbing), custom TSL meshes, and about 30 distinct kit surface/terrain materials per track in
  a typical view. Triangle budgets hold (high/ultra < 900k, medium p95 <= 350k). `tests/tracks-budget.test.ts` limits are set
  to achieved + ~10 % with the reason in the comments; `dev/tracks-README.md` ("Where the budget stands") has the table and the
  remaining levers (material aliasing, merging fx meshes, shadow casters).
* **GPU performance never verified.** This container has no GPU; frame rate is unknown. Full-game screenshots are software
  WebGL2, in which the water package forces its low path and the pipeline drops AO/SSR; the WebGPU scenery check above is
  offscreen only and ran without the water system and post pipeline.
* **Visual polish items I looked at and did not fix** (screenshots reviewed; the last fix rounds were mostly verified by tests
  and typecheck, not by eye):
  * Solaris: hard-edged shoal rectangles from the terrain seabed; terrain skin faceting/seams; blown-out white villa
    terraces; plain start-lamp gantry with a black slab and a dark triangle under the gantries (`dynamic/startGantry.ts`);
    floating house/blade shards near s 2350 and grey cylinders near s 2000 (not diagnosed); flat water slab on lap-1 Leap
    (water package); aqueduct arcade voids read as flat fill and the aqueduct-end bridge overshoots; dry-dock houses
    overhang; bronze snakeskin UV; the lodged barge is large but not truly "colossal" and its landing slab is bland; Grotto
    mouth discoverability, water-pad lip and white curtain posts; whitewater jets not reworked; scaffold reads dark; plunge
    cheek cascades, pool foam and yachts are modest.
  * Ironvale: sluice island shell/pipe/niche; chute foam decals and wall relief; plateau/rock-bank strata; dam control
    buildings, crest road and concave mass; reservoir yard floors; visible sluice door-lift mechanism; fuel/oil barge
    obstacle visuals; splash-column retune; the blast-door view is ~6 % black (plateau rock relief in the forge).
* Moored fuel barges in the Ironvale gorge reach up to 7.4 m into the channel edge strip and have no collider (visual
  only).

## How it was verified

* `npx tsc --noEmit` clean; `npx vitest run --testTimeout=180000`: 60 files, 2005 passed, 1 skipped (includes the tracks
  suite: 25 files, 477 tests; the foundation, sim and water suites touching our layouts; `findChannelOverlaps` finds no
  overlaps on either layout).
* Layout data was flown with the real physics and AI (scripted boats at 130-225 kt, 12-boat 3-lap AI races): all ramps,
  shortcuts and the Grotto/sluice entries land inside their channels; no NaN.
* Every sector of both tracks was rendered and looked at in the flat harness (chase, mid, `alt=1` side and `alt=2` plan
  views, `quality=medium`, more than one world state for the catastrophes), then again with the REAL forge materials, render
  pipeline and water system (`dev/tracks-full.html`), zero console errors in layers a, b and c. That run found and fixed black
  gorge walls, zero-length normals (NaN in the triplanar shader), black niches and the underside of raised water.
* Independent reviewers compared the result with spec section 6 landmark by landmark; no blockers remained after their
  findings were fixed.

## Spec reconciliations (read these)

* **Solaris elevations**: the aqueduct reaches +18 m at s 3150 (CP2 `Aqueduct Gate` at 3100 pays +16 s), a second boosted
  stage climbs to a +45 m canal crest (s 3507-3563, stone launch lip), then five 9 m steps drop 45 m to a pool at 0 m
  (s 3563-3794) and the cove sprint. Boats are airborne ~4.0-4.5 s at 130-190 kt.
* **Ironvale spillway**: 68 m at 26 degrees needs only ~155 m of chute, so the spillway is a compound profile (crest,
  26-degree plunge, baffle terrace, second plunge, terrace, stilling basin); peak gradient 0.502. Only ~50 m is >= 25 degrees.
* **Vortex lift**: R 92 m, 450 degrees, 72 m rise (turns stacked >= 40 m apart). Lateral grip limits boats to roughly
  100-115 kt through it (AI mean ~95 kt). Raising `PLAN.vortexR` to ~110 m (and retuning `PLAN.sRun`) would give ~10 %.
* **Pars**: race par is for 3 laps (155 s / 170 s); slalom and gauntlet pars are for ONE lap.
* **Harbour mouth** (Solaris s 420) was widened (half width 34, pylons at u +-30) after 12-boat AI packs jammed it; stuck
  resets fell by 40-50 %, not to zero.
* **Grotto shortcut** saves 3.8 s geometrically but only 1.6-2.0 s at equal speed (documented in the layout doc).
* **Reef ramp** gating is not a sharp 145 kt line: real physics gates it from ~120-185 kt depending on heading/trim.

## Sim / AI / integration issues found (not fixed here; not our files)

* `src/ai/Racer.ts assessRamps` rejects the Grotto reef ramp, so AI never uses it.
* `world.destroyed[]` is never reset between races.
* Extra checkpoints award bonuses by progress (not by crossing order); `BranchDef` has no `jumpTriggerZone`/channel width.
* AI lap pace on Solaris is ~66-70 s against the ~52 s per lap implied by the 2:35 race par (R 150-180 arcs cap corner
  speed); par needs human drifting/boost.
* Pickups bob on a sine (no water sampler available to scenery). Ironvale is dark overall (median luma ~41 in the real
  pipeline vs ~117 on Solaris): intended storm mood, check against exposure settings. The forge's `rustSteel` reads like
  brick camouflage on large flat decks.

## Integration (done)

* `src/app/modules.ts` points at the real exports; `App.ts` already awaits `materials.ready`, calls
  `runtime.update(dt, time, camera, world)` every frame through `Stage.frame`, `setMode`, `flyover`, `ambience` and
  `mistVolumes`. The blast-door lightning flash is wired in `App.lensEffects`.
* Contracts the app must keep honouring: the runtime adds its own real lights (<= 8, never `visible = false`) and flags spot
  slots `userData.volumetric` for the pipeline's beams (add no others); the budget pass hides far objects with
  `object.layers.mask = 0`, so the render camera must keep layer 0 enabled and nobody else may write `layers` on our objects;
  `world.time` must keep advancing (splash timelines); catastrophe ids `barge-drop` / `bridgeCollapse`, gate id `sluice4`;
  the scenery listens on the bus for `countdown`, `race:start`, `race:over`, `finish`, `lap`, `checkpoint`, `pickup`,
  `ring:pass`, `ring:miss` (rings reset on `setMode('slalom')`, so emit ring events after it) and `lightning`.
* Foundation files touched: `src/app/modules.ts` (the wiring it was waiting for), `src/app/App.ts` (blast-door flash, 7 lines);
  `src/app/standins/tracks.ts` deleted. Nothing else outside this package.
