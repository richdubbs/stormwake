# Stage 1: the three courses (main route, hidden routes, scenery)

Branch `more-tracks`. Stage 1 ran as three courses in parallel, each with a main-route agent, a hidden-routes agent and a scenery agent
(file ownership in `BRIEF.md`). No GPU was available: nothing here says how anything LOOKS. Every visual item is listed as NOT VERIFIED
at the end and again in `CLOUD-REPORT.md`.

## What works (measured by tests on the CPU)

| | FROSTMAW FJORD | KOWLOON DELUGE | CALDERA ABYSS |
|---|---|---|---|
| lap (catalog) | 4858 m (4900) | 5149 m (5150) | 5440 m (5450) |
| share of lap with radius over 400 m (limit 30 %) | 23.5 % | 23.5 % | 26.7 % |
| longest near-straight (limit: one set piece, at most 700 m) | 530 m, the Icebreaker Strait | 410 m, the finish run | 660 m, the Magma Falls Leap |
| real turns (at least 12) | 16 | 16 | 16 |
| climbs / drops, relief | 2 / 2, 44.5 m | 3 / 3, 28 m | 2 / 2, 58 m |
| rings (28 to 36), checkpoints (5 to 9) | 33, 7 | 34, 8 | 35, 9 |
| catastrophe | Calving Glacier, lap 2 | monorail collapse, lap 3 | rig collapse and maelstrom, lap 2 |
| hidden routes | 5 | 5 | 5 |

Hidden routes (hiding kind; all five per course are enterable and escapable by the scripted pilot without a reset, rivals never take
them, the minimap hides them until found, finds are saved per course):

* Frostmaw: The Lock Cut (timed gate), The Calving Flank (event, opens after the calving), The Blue Crevasse (panel, cracked ice wall),
  The Ice-Bridge Vault (jump, the signature route), The Meltwater Veil (curtain).
* Kowloon: Shopping Atrium Skylight (jump, the signature route), Rain-Curtain Culvert (curtain), Market-Stall Alley (panel),
  Garage Shutter (timed), Monorail Collapse Gap (event, opens on lap 3).
* Caldera: The Lava Tube (curtain), The Sulfur Works (timed steam-vent gate), The Geyser Ledge (jump), The Toppled Rig (event, opens
  after the lap-2 collapse), The Obsidian Vault (panel, breakable obsidian wall).

Merged and verified at stage end: `npm run typecheck` clean; per course the layout, playable, AI-race (12 boats, 3 laps, zero resets),
secrets, net, scenery, water, budget and flash test files pass; the shared scenery suites (terrain, runtime, budget, lights, mist,
fx, water) pass for Caldera; protected paths (Solaris, Ironvale and Synesthesia layout, scenery and tests, the golden snapshot) have an
empty diff against `origin/synesthesia-ride`.

## What was fixed at integration of stage 1 (shared changes, all small)

* Frostmaw cavern: the spiral crosses under its own entry; the entry pass is now 4 m deep (`depthKeys` in `layouts/frostmaw/main.ts`)
  and the cave roof 15 m, so the lower roof no longer stands inside the water of the upper channel.
* `tests/tracks-water.test.ts` and `tests/tracks-terrain.test.ts` judge every course with hidden routes by the junction and tunnel rules
  (a route that starts beside a main-line hall is excused for its first and last 80 m).
* Flash safety, because the owner's rule is no strobing: storm lightning of Kowloon and Caldera is flash-safe
  (`environment.lightningSafe`, `LightningDirector.setSafe`: one or two strokes at least 0.43 s apart, 0.11 s swell); the gate amber strobe
  went from 4 Hz to 2.5 Hz, the start-gantry strobe from 7 to about 2.4 flashes a second, the burning-ramp flicker from about 3 to 1.8 Hz.
  The last three are shared files, so Solaris and Ironvale show the slower versions too (visual only, no physics, no layout).

## Not done yet at the time of writing (stage 2)

* The three courses are still `playable: false` in the catalog (`parTime` '-'): stage 2 opens them. Until then the shared tests run them
  through `STORMWAKE_READY`.
* Frostmaw and Kowloon: shared `tracks-runtime` flyover step (the menu fly-by camera snaps up and down at a cave / hall portal, limit 3 m
  a frame, measured about 4), Kowloon whole-course mesh count above the entry in `tracks-budget`.

## NOT VERIFIED (nothing was seen: there is no GPU)

Every look: colours, glow, marker readability, whether the route and the boat stay readable in the Kowloon night typhoon and the Caldera
ember haze, whether the 150 m of route ahead is visible through fog, rain, steam and embers, the aurora, the calving and collapses as
pictures, the doorway faces and clues (whether a player can find them), the water, the track cards, frame rate. The `dev/<id>-gpu-check.mjs`
scripts exist (`node --check` clean, `--help` prints) but were never run; their thresholds are provisional.
