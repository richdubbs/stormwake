# Tracks package report (Solaris Cove and Ironvale Spillway)

Status: **interim, written while integration work was still running; the final commit (subject `DONE:`) replaces
the "known problems" numbers with the last measurements.** Everything described here is on the branch.

## What is done

* **Layouts** (`src/tracks/layouts.ts` -> `layouts/solaris.ts`, `layouts/ironvale.ts`): `getTrackLayout(id)` returns a
  fresh `TrackLayout`. Solaris 4151.6 m (spec 4150), Ironvale 4680.07 m (spec 4680); closed loops with smooth seams.
  Branches, shortcuts, ramps, obstacles, destructibles, 28-36 rings (5+ aerial), pickups on risk/reward lines,
  hazards (Ironvale rapids drums are `always`), boosters, gate, curtains, tunnels, catastrophes with `WaveEventSpec`s,
  checkpoints (one `s = 0` finish, extras tuned so a driver at 80 % of the slowest base speed never times out),
  par times. Sector tables and landmark anchors are exported (`SOLARIS_SECTORS/LANDMARKS/STRUCTURES`,
  `IRONVALE_*`) and documented with world coordinates in `docs/tracks/solaris-layout.md` and `ironvale-layout.md`.
* **Scenery runtime** (`src/tracks/buildTrackRuntime.ts`, `src/tracks/scenery/**`): generic channel terrain (seabed at the
  sample depth, cliffs/concrete walls at the channel edge, tunnel shells, undersides of raised channels, far field),
  13 sector modules (7 Solaris, 6 Ironvale) with every sector landmark of spec section 6, the gameplay-object visuals
  (pickups, rings, hazards, ramps, obstacles, destructibles, gates, curtains, boosters, checkpoints, start gantry),
  the animated catastrophes (Solaris barge drop, Ironvale bridge collapse, both driven by `WorldState`), FX library
  (waterfalls, beams, flames, cloth, mist, strips, rainbow), a light pool with spot/volumetric lights, `mistVolumes`,
  `setMode`, `flyover` (solved against the terrain at build time), `ambience`, a distance/partition budget pass, `dispose`.
* **Dev tooling**: `dev/tracks.html` (flat-material harness with a stand-in water ribbon, views per sector/landmark),
  `dev/tracks-full.html` (real forge + render pipeline + water system, layers a/b/c), shot and budget scripts
  (`dev/tracks-shots.mjs`, `dev/tracks-full-shots.mjs`, `dev/tracks-budget.mjs`), `dev/tracks-README.md`.
* **Tests**: `tests/tracks-*.test.ts` (layout acceptance suite shared by both tracks, per-track landmark tests, kit,
  terrain, runtime, props, gameplay, fx, lights, budget, per-sector module tests, `tracks-water.test.ts` which runs the
  water package's `findChannelOverlaps` on both layouts). Heavy tests carry explicit long timeouts.

## Spec reconciliations (read these)

* **Solaris elevations**: the aqueduct reaches +18 m at s 3150 (CP2 `Aqueduct Gate` at 3100 pays +16 s), a second boosted
  stage climbs to a +45 m canal crest (s 3507-3563, stone launch lip), then five 9 m steps drop 45 m to a pool at 0 m
  (s 3563-3794) and the cove sprint. Flown against the spline at 130-190 kt boats are airborne about 4.0-4.5 s.
* **Ironvale spillway**: 68 m at 26 degrees needs only ~155 m of chute, so the spillway is a compound profile (crest,
  26-degree plunge, baffle terrace, second plunge, terrace, stilling basin); peak gradient 0.502.
* **Vortex lift**: R 92 m, 450 degrees, 72 m rise (turns stacked >= 40 m apart). Lateral grip limits boats to roughly
  100-115 kt through it (AI measured mean ~95 kt). Raising `PLAN.vortexR` to ~110 m and retuning `PLAN.sRun` would give ~10 %.
* **Pars**: race par is for 3 laps (155 s / 170 s); slalom and gauntlet pars are for ONE lap.
* **Harbour mouth** (Solaris s 420) was widened (half width 34, pylons at u +-30) after 12-boat AI packs jammed it;
  stuck resets fell by 40-50 %, not to zero.

## How it was verified

* `npx vitest run tests/tracks` (25+ files, 450+ tests) and the foundation, sim and water suites touching our layouts.
* Layout data was flown with the real physics and AI (scripted boats at 130-225 kt, 12-boat 3-lap AI races): all
  ramps, shortcuts and the Grotto/sluice vault entries land inside their channels; no NaN.
* Every sector was rendered and looked at in the WebGL2 fallback (software GL, this container has no GPU) in the flat
  harness; then again with the REAL forge materials, render pipeline and water system (`dev/tracks-full.html`), zero
  console errors in layers a, b and c. That run found and fixed black gorge walls, zero-length normals (NaN in the
  triplanar shader), black niches and the underside of raised water.
* **NOT verified: WebGPU, GPU performance and the real frame rate.** All rendering evidence is software WebGL2, in which
  the water package forces its low path (no FFT, no SWE) and the pipeline drops AO/SSR.

## Known problems / honest limits

* **Draw calls are above the 35-45 target.** After the budget pass the median in-view scenery draw count in chase views
  was ~70 at high (p95 ~100-122; Solaris medium 64/85, Ironvale medium 71/102). Animated effect meshes owned by the
  sector modules are the biggest remainder; see `dev/tracks-README.md` ("Where the budget stands") for the table and
  levers (merge fx meshes, fx governor, material aliasing, shadow casters). A second round was in progress when this
  was written. Triangles in view: ~540-590k at high (ultra limit 900k); medium ~345-385k (limit 350k: Ironvale just over).
* Moored fuel barges in the Ironvale gorge reach up to 7.4 m into the channel edge strip and have no collider (visual
  only).
* The Ironvale `blastDoors` view is ~6 % black because of the plateau rock relief in the forge (materials package).
  The forge's `rustSteel` reads like brick camouflage on large flat decks (materials package).
* Pickups bob on a sine (no water sampler is available to the scenery); the splash timeline of the barge/bridge uses
  `world.time`, so the game must keep writing it.
* Ironvale is dark overall (median luma ~41 in the real pipeline vs ~117 on Solaris): intended storm mood, but check it
  against exposure/lightning settings in the pipeline.
* AI lap pace on Solaris is ~66-70 s against the ~52 s per lap implied by the 2:35 race par (R 150-180 arcs cap corner
  speed); par needs human drifting/boost.

## Integration needs (for `src/app`)

* `src/app/modules.ts` still points at the stand-ins in `src/app/standins/tracks.ts`: export `getTrackLayout` from
  `src/tracks/layouts` and `buildTrackRuntime` from `src/tracks/buildTrackRuntime`. `await materials.ready` before
  building when using the forge.
* The runtime adds real lights to its group (spot + point pool, <= 8, fixed number/type, never `visible = false`) and
  flags spot slots `userData.volumetric` for the pipeline's beams; add no other lights from the scenery side.
* The budget pass hides far objects with `object.layers.mask = 0` (nothing else in the repo uses layers): the render
  camera must keep layer 0 enabled and nobody else should write `layers` on our objects.
* `update(dt, time, camera, world)` is required every frame (visibility, lights, animation); `world` may be null on menu
  backdrops (intact set-pieces). Catastrophe ids: Solaris `barge-drop`, Ironvale `bridgeCollapse`; gate id `sluice4`.
* The scenery listens on the bus: `countdown`, `race:start`, `race:over`, `finish`, `lap`, `checkpoint`, `pickup`,
  `ring:pass`, `ring:miss` (rings reset on `setMode('slalom')`, so emit ring events after it), `lightning`.
* No foundation file was changed except strictly additive kit/typing files that this package owns.
