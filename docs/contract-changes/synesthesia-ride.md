# Contract changes: the Synesthesia ride rebuild (hidden routes)

Branch `synesthesia-ride`, cut from v0.2.0. The Synesthesia Rapids course became a theme-park ride with nine hidden routes
and one air-only find. Every change to a shared file is optional and opt-in: Solaris Cove and Ironvale Spillway take none
of these paths (`tests/sim.golden.test.ts` passes with no snapshot change, and their layout and scenery files have an empty
git diff). Updates `docs/contract-changes/synesthesia.md`, which records the first foundation.

## Types (`src/core/types.ts`, `src/core/contracts.ts`)

| Addition | Meaning |
| :-- | :-- |
| `DoorwayDef { s0, s1, side }` | A one-sided window in the HARD or SOFT wall of a route's parent (the main loop unless `secret.parent` says otherwise). Lets the human's hull out of the channel on `side`, inside `s0..s1` of the parent, into the footprint of the branch that carries it. Every other wall, and the opposite wall, stays solid. |
| `SecretDef { id, name, petal, ai?, parent?, feederRamps?, swellOptOut? }` | Marks a branch as a hidden route. `id` is the stable id the save keeps, `petal` 0..9 lights the counter lotus. `ai` is `'never'` (default) or `'hunter'` (built, off). `feederRamps` are ramps the AI must not plan on. `swellOptOut` (default true) keeps the route from flattening the beat swell on the main loop. |
| `BranchDef.secret?`, `BranchDef.doorway?` | The two fields above. A branch with either gets the opt-in behaviours below. |
| `GateDef.phaseBeats?`, `GateDef.style?` | `phaseBeats` locks a gate's cycle to the song (opens when the song beat passes it, modulo the period in beats). `style` (`floodgate`, `iris`, `jaws`) is art only. Absent: phase by list index, as before. |
| `CurtainDef.style?` | `jaws`, `waterfall`, `veil`, `mirror`. Art only. |
| `WaveSetSpec.beatSwell.calmAt?` | Main-line distances held calm like a junction. The ride lists 4112, 4242 and 4412, the three places that keep the superjump honest. |
| `TrackLayout.recordVersion?` | Version of the geometry for the record key. |
| `TrackLayout.secretCount?`, `TrackLayout.airSecret?` | Number of finds (petals) and the one find that is a pickup (Ego's Third Eye, the gold core above the superjump arc). |
| `TrackLayout.aiDriven?` | An AI flies the player's slot (menu backdrop, test rigs): it gets no doorway and its cursor never moves onto a secret. |
| `EventName` `'secret'` | `boat`, `value` = petal 0..9, `other` = branch index, `text` = route name, `pos`. Fired once per excursion off the main loop, after the boat has stayed on a hidden route for DWELL seconds, and again on a later visit once it has been off every hidden route for 1.5 s. The simulation knows nothing about a profile: whether a find is new is for the UI layer. |
| `WorldState.routeOpen?(i)` | False only for a route a catastrophe still has to open (Organ Pipes until The Drop lands, Lotus Crown until The Bloom). The water layer hides such a route. Optional. |
| `swellCoverage(joints, lapLength, step?)` | `core/beatClock.ts`: the shares of a lap at full swell, flat, and the mean weight. The ride is held to full >= 0.60 and flat <= 0.25 (AC-25). |

## Track engine

- `TrackSpline`: `cursorAssist` (the grid-trap fix: `project()` also scores the cursor's own branch within `CURSOR_SCAN_NODES`
  = 24 nodes of the cursor), `doorwayOpen()` and `hasDoorways`, `routeGuard` (`RouteGuard`: a cursor moves ONTO a hidden route
  only by its mouth, never by its tail, and never for a rival unless the secret is a hunter one; it still moves OFF a route
  anywhere), `nodeIndexAt()`, and `project(..., rival = false)`. All four are off unless some branch carries `secret` or
  `doorway`. `physics/TrackProjector.ts` mirrors `project()` and must change with it. `tests/ride-engine-core.test.ts` holds
  `TrackSpline.project` and `TrackProjector.project` equal to the v0.2.0 algorithm on 100000 random queries (50000 on each of
  Solaris and Ironvale, AC-23), and the spline equal to the projector on a flagged course (20000 queries, AC-24).
- `physics/CollisionSystem.ts` and `Simulation.ts`: the doorway hole for the human boat only; a route not yet opened lets nobody
  out. `physics/world/gates.ts`: `phaseBeats`. `physics/world/shortcuts.ts`: emits `secret` for any branch that carries a `secret`, whatever its kind
  (a secret branch never also fires `shortcut`); the older `shortcut` announcement is unchanged.
- `ai/AIWorld.ts`, `ai/Racer.ts`: `secretPolicy(layout, branch)`. Rivals take a hidden route only if its secret says `ai: 'hunter'`
  and it leaves the main loop itself; a route off a route is never theirs. A ramp listed in a non-hunter secret's `feederRamps` is
  barred to them (`rampBarred`): their line goes round it. All of it is behind "the course has a hidden route".

## Records and saves (`src/core/SettingsStore.ts`, `src/tracks/trackCatalog.ts`)

- `recordKey(track, mode)`: `<track>@<n>:<mode>` for a course in `RECORD_VERSIONS` (`synesthesia: 2`), `<track>:<mode>` byte for
  byte for every other course. The old Synesthesia record stays in the save, untouched, and is never read again (AC-27).
- `SettingsData.secrets: Record<trackId, string[]>`: the stable ids found, in order, bounded and sanitised on load.
  `secretsFound`, `secretTotal`, `freshSecrets`, `beginRace`, `discoverSecret(track, id)` (returns `{isNew, count}`).
  `SECRET_TOTALS = { synesthesia: 10 }`. Solaris and Ironvale save nothing (AC-18).
- Catalog: Synesthesia `lengthM` 4866 (was 5160), `parTime` 3:15, new subtitle, hazards line and highlights.

## Online (`src/net/room/checks.ts`, `src/net/room/trackFacts.ts`)

`Allowance { paceSlack, distanceRate, distanceSlack, lapSkip, skipAhead(distance, laps) }`, derived from the course's own routes
by `trackFacts.deriveAllowance` (skip <= 400 + 0.45 x drive, claim / drive <= 2.9, and the chain rule). A grid without routes
gets `DEFAULT_ALLOWANCE`, the numbers every course had before, so Solaris and Ironvale are judged exactly as they were. An honest
chain of three routes (Organ Pipes + Third Eye + Lotus Crown) passes: 640 m in the design table, 708 m on the built layout
(448 + 71 + 190); a +300 m jump is refused (AC-19).

## Rendering, audio, UI, camera

- `water/WaterSystem.ts`, `WaterMeshBuilder.ts`, `AnalyticalWaves.ts`: per-route water, hidden until opened (`routeOpen`);
  route swell opt-out. `water/TripWaterStyle.ts`: Ego Lip and splash re-anchored to the new lap; cathedral-zone foam tint
  `#ff4fd8` (was amber).
- `audio/eventRouter.ts`: the `secret` event plays a chime when the player is on a hidden route; the voice comes with the callout of a
  new find (`SECRET_CALLOUT_PREFIX` = `SECRET FOUND`, held equal to the UI's by a test). `ui/hud/partsALogic.ts` `bindSecretDiscovery(bus, settings, layout)`: saves the
  find and announces it once per profile. `Minimap`, `partsBMapDraw`: a secret is not drawn until found. `ResultsScreen`,
  `resultsLogic`, `trackCardSynesthesia`: `n / 10` and `+n NEW`. Nothing is drawn over the screen: the counter is the ten petals
  of a lotus in the world.
- `IChaseCameraRig.setRivals?(roots, followed)` (`camera/ChaseCameraRig.ts`, `camera/rivalHulls.ts`, `CAMERA.rivals`): the music
  course only. The App hands the rig the boats' visual roots every frame; the lens keeps `margin` (1 m) from every other boat's
  hull, so a rival overtaking through the camera never has a wing under the lens. It moves the lens, never the boat. `null`
  (every other course) leaves the camera exactly as it was.
- `app/App.ts`: the DROP IN orbit follows the `startGrid` landmark; three extra compile frames on the music course so no
  pipeline is first made during the race.

## Scenery

Set pieces and rooms are keyed to named landmarks (`src/tracks/layouts/ride/landmarks.ts`), not to hard-coded distances. The
nine interiors are `scenery/synesthesia/interiors/*`, the main-line set pieces `scenery/synesthesia/ride/*`. Every repeating
pattern they draw is registered in `core/flashSafety` through `SYN_PATTERNS` (`synKit.ts`) or `rideArt:*` (`dynamic/neon/curtains.ts`
and `gates.ts`): still ones at 64 m or more (1.95 Hz at 125 m/s), faint ones, or tiny thin emitters.

## Tests that changed their rules (not engine limits)

Side-route cap 5 to 9 for a course with secrets; two catastrophes on one course (both armed on lap 2; the layout rule now accepts `triggerLap` 2 or 3 for a course with secrets); secret routes exempt from "shorter
than the bypass", the mouth-device rule, the gold rule and the raised-mouth rule; a wider junction excuse (80 m parallel run-outs are
intended); child routes exempt from "ballistic exit lands on the main"; another channel's own thin deck exempt from the 24 m clearance
rule (the two over/under gaps are 21.1 and 22.6 m); tests pinned to the old course retired or rewritten
(`tests/synesthesia-layout.test.ts`, `tests/tracks-layout.test.ts`, `tests/tracks-budget.test.ts`).
