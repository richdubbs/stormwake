# More tracks: Frostmaw Fjord, Kowloon Deluge, Caldera Abyss (shared brief for every agent)

Branch `more-tracks` (cut from `synesthesia-ride`, which is the released v0.2.0 plus the finished Synesthesia ride). Cloud
container: Linux, Node 22, 4 cores, **no GPU**. Read this whole file before touching anything. Read, in this order, what the owner
asked every agent to read: `docs/tracks/ride-handoff/STATUS.md`, `ENGINE.md` (what the engine can and cannot do: it cannot
drive real loops, full tubes or corkscrews), `CLOUD-REPORT.md` (how the last cloud session worked), `docs/tracks/solaris-layout.md`,
`ironvale-layout.md`, `synesthesia-layout.md`, and the course sections of `STORMWAKE_PROMPT.md` (Track 3, 4, 5 near lines 413 to
450, plus 2.7 championship and 10.1 track select).

## 1. What the owner said, and what it means

"the track itself is just a bunch of straight aways, i like having all the secret shortcuts and stuff and this has basically none.
you made a real race track instead of a theme park ride with hidden things to uncover."

So each of the three courses is a **ride**, not a circuit: real turns, climbs and drops, a different feel in every stretch, big
set pieces, and hidden routes. The three courses:

| id | name | catalog | lap | highlights |
|---|---|---|---|---|
| `frostmaw` | FROSTMAW FJORD, Arctic Technical, track 3 | `trackCatalog.ts` | 4900 m | Nuclear Icebreaker, Calving Glacier, Geothermal Ice-Bridge Vault |
| `kowloon` | KOWLOON DELUGE, Urban Storm Chaos, track 4 | | 5150 m | Neon Boulevard, Flooded Metro Concourse, Freighter Deck Jump, Atrium Skylight |
| `caldera` | CALDERA ABYSS, Expert Endgame Finale, track 5 | | 5450 m | Geyser Bay, Magma Tube Cavern, Whirlpool Slingshot, Magma Falls Leap |

Their catalog entries (optics, environment, waves, hazards line, highlights) already exist and are authoritative. The spec text is
in `STORMWAKE_PROMPT.md`. Solaris Cove, Ironvale Spillway and Synesthesia Rapids are the examples of a finished course.

## 2. The measurable bar, FOR EACH course (`tests/support/rideBar.ts` measures it; tests assert it)

1. Lap length within 2 percent of the catalog figure, 3 laps.
2. At most 30 percent of the lap with radius over 400 m.
3. No near-straight (radius over 800 m) longer than 300 m, except one deliberate set piece (at most 700 m, named in the layout).
4. At least 12 real turns per lap (a turn is at least 30 degrees of heading change at radius 300 m or less; the helper defines it).
5. Real elevation change (the helper defines: total climb and drop, at least three climbs or drops of 8 m or more).
6. At least two signature set pieces from the course's highlights in the catalog and spec, built as set pieces (layout shape plus
   gameplay objects plus scenery), named in a `SET_PIECES` list in the layout.
7. The lap-2 or lap-3 catastrophe named in the catalog hazards line (Frostmaw: calving glacier avalanche, lap 2; Kowloon: monorail
   collapse, lap 3; Caldera: rig collapse and maelstrom, lap 2). `triggerLap` counts from 1.
8. At least four hidden routes or shortcuts (aim for five), with at least three different kinds of hiding and a fair visible clue
   for each. Use the doorway, secret flag and discovery support of the ride branch. Each must be enterable and escapable by a
   scripted driver without a reset; rivals never take them (`secret.ai: 'never'`, the route guard); the minimap hides them until
   found. A fair clue is a visible, named piece of scenery or paint at the entrance, listed in the secret's facts.
9. Arcade, slalom and gauntlet modes work. 12 boats finish 3 laps on three seeds with zero resets and no boat stuck (the shape of
   `tests/ride-ai-race.test.ts`).
10. Pars and medal times from scripted-driver runs, like the other courses. Pickups, rings (28 to 36 in course order, at least one on
    every route that skips rings), hazards, ramps, boosters, checkpoints (5 to 9, 12 to 18 s bonuses).
11. Added to track select, records and medals, next-track cycling, the championship, and the online `TRACK_IDS` with derived
    anti-cheat allowances.

## 3. Rules of the game that apply (the owner's standing rules)

- **The game must be clearly visible at all times** ("i cant even see the game at all"). Set brightness floors; keep route edges
  and the boat readable, especially in the Kowloon night typhoon and the Caldera ember haze. Prove it as far as a CPU can (ambient
  floors, emissive edge markers, fog limits in tests) and list the real look as NOT VERIFIED.
- **No screen overlay or filter of any kind.** Atmosphere lives in world surfaces (sky, fog, particles in the world, lit geometry),
  never a full-screen quad, vignette, tint layer or CSS filter. Pulsing is fine, **strobing is not**: lightning and aurora must obey
  the flash-safety rules already in the code (`src/core/flashSafety.ts`, `tests/synesthesia-flash.test.ts` style registry: every
  flashing pattern registered and under the limit). Find the flash registry and register every new pattern.
- **No warning text about the visuals.** No "photosensitivity" or similar copy.
- **Solaris, Ironvale and Synesthesia files stay byte-identical** (layout, scenery, tests, `tests/__snapshots__`). A change to a
  shared file must not alter what those courses do. `tests/sim.golden.test.ts` and its snapshot must not change.
- **No golden snapshot cases for the new courses** (the snapshot is recorded on Windows; 5 golden tests already fail on Linux with
  float differences, see CLOUD-REPORT.md section 3). Use invariant tests: ranges, counts, relations, never exact traces.
- **No frame-rate benchmarks.** Install nothing beyond `npm ci`.
- **Nothing is published.** Only branch `more-tracks` is ever pushed, by the lead, not by you. No tag, no release, no PR.
- Do not ask the owner questions; choose the most sensible option and report it.
- **No GPU here.** Nothing can be looked at. Never claim visual quality. Say "NOT VERIFIED" for every visual item. Each course gets a
  `dev/<id>-gpu-check.mjs` (style of `dev/ride-gpu-check.mjs`) for a machine with a GPU.

## 4. Engine facts you will trip over (details in ENGINE.md)

- Water is a height field with a straight tilted cross-section. No loops, tubes, corkscrews, half-pipes. Hide that with scenery
  (a drawn tunnel shell around a flat channel) or avoid it. Climbs and drops are nearly free; crests launch (ENGINE 3.2 table).
- Smallest radius: main loop over 70 m, hidden routes over 45 m (the shared layout test). Space control points evenly (10 to 40 m, use
  `layoutKit.Turtle`). Bank is decoration (28 degrees at most near corners, 42 hard cap).
- Stacked routes: 18 m or more of gap where vaults happen; unrelated overlapping channels need 12 m; no ramps under decks; nothing
  unrelated within half width + 50 m of an open edge. Prefer one-sided **doorways** (`BranchDef.doorway`, `SecretDef`) in hard walls.
- A route off a route needs explicit `entryS` / `exitS`. Secrets are `kind: 'alt'` with a `secret` record, `ai: 'never'`.
- Rings: put at least one ring on every route that skips main-line rings. Pickups: a gold pickup on every hidden route.
- Hiding kinds in use on the ride: `panel` (breakable false wall), `curtain` (waterfall veil), `timed` (periodic gate), `edge`
  (drop-off), `jump` (ledge needing a vault or ramp), `event` (opens after a catastrophe, lap 2 or 3), `nested` (route inside a route).
  `beat` is for the music course only. The facts record `hiding` as one of these strings, so the kinds count is checkable.
- Online: the net layer derives per-route allowances from the layout (`src/net/room/checks.ts`, `trackFacts.ts`). Keep shortcuts away
  from the finish (ENGINE 8.1). Do not copy the ride's exact numbers; measure your own longest skip chain.
- Reuse, do not edit, `src/tracks/layouts/ride/routeBuild.ts` (`drivePilot`, `buildRoutePoints`, ...) and `layoutKit.ts`. Read the
  ride's routes.ts, scenery/synesthesia/interiors and tests (`ride-routes`, `ride-ai-secrets`, `ride-discovery`,
  `ride-net-allowances`) as the pattern.
- The gameplay-object visuals (ramps, boosters, checkpoints, ...) come from the shared set in `src/tracks/scenery/dynamic` (theme
  `industrial` for these three courses); a course dresses them from its own scenery folder.

## 5. File ownership (strict)

| owner | files |
|---|---|
| Stage 0 agent, then the integrator | everything shared: `src/core/**`, `src/tracks/trackCatalog.ts`, `layouts.ts`, `buildTrackRuntime.ts`, `scenery/terrain/index.ts`, `scenery/dynamic/**`, `src/ai/**`, `src/game/**`, `src/net/**`, `src/ui/**` (except the card art), `scripts/**`, shared `tests/tracks-*.test.ts` and `tests/support/**`, catalog text |
| course **main** agent `<id>-main` | `src/tracks/layouts/<id>.ts`, `src/tracks/layouts/<id>/main.ts`, `items.ts`, `landmarks.ts`, `meta.ts`; `tests/<id>-layout.test.ts`, `tests/<id>-playable.test.ts`, `tests/<id>-ai-race.test.ts`; `docs/tracks/<id>-layout.md` |
| course **scenery** agent `<id>-scenery` | `src/tracks/scenery/<id>/**` except `secrets/`; `src/ui/art/trackCard<Id>.ts`; `tests/<id>-scenery.test.ts`, `<id>-water.test.ts`, `<id>-budget.test.ts`, `<id>-flash.test.ts`; `dev/<id>-gpu-check.mjs` |
| course **secrets** agent `<id>-secrets` | `src/tracks/layouts/<id>/routes.ts`, `secrets.ts`; `src/tracks/scenery/<id>/secrets/**`; `tests/<id>-secrets.test.ts`, `<id>-net.test.ts` |

If you need a change in a file you do not own, put the exact request in your final report ("NEEDS SHARED CHANGE: file, change, why").
Do not edit it. The one exception is a clear compile error in someone else's stub that blocks you: make the smallest fix and say so.

## 6. Working method

- You work in an isolated git worktree on your own local branch. First thing: `cp -a /home/user/stormwake/node_modules ./node_modules`
  (a plain copy, not a link: concurrent Vite caches must not share files). Use a unique `cacheDir` / `--cache-dir` where a tool
  starts a Vite server. Commit in small steps on your local branch. **Never push, never touch `main`, `synesthesia-ride` or `more-tracks`.**
  The lead merges your branch.
- Run only the tests you need while iterating (`npx vitest run tests/<id>-layout.test.ts`; shared parametrised tests for your course:
  `STORMWAKE_READY=<id> npx vitest run tests/tracks-layout.test.ts -t <id>`). Run `npm run typecheck` before your final commit. The full
  suite is for the integrator.
- Main route first: a complete playable lap with set pieces, items and AI passing, committed early. Then the next layer.
- Everything you build must be deterministic (no `Math.random` in layouts or scenery; seeded rngs from `src/core/math`).
- Keep scenery inside the budget (the limits and how they are measured are in `tests/tracks-budget.test.ts` and
  `src/tracks/scenery/runtime/budgetConfig.ts`; the ride's pass was median draws 65 or fewer). Prefer instancing and the existing kit (`scenery/kit`).
- Final report (your last message, under 60 lines): what you built (files), what passes (command and result), what fails, what was
  not checked, NEEDS SHARED CHANGE items, and the measured numbers of the bar.
- Say plainly what was not checked. Do not claim visuals.

## 7. Contract added by stage 0 (read `STAGE-0.md` for the whole of it)

The shared files are done; where this brief says "stage 0 will", it has. What is true now:

- `getTrackLayout('frostmaw' | 'kowloon' | 'caldera')` works: each is a PLACEHOLDER (a Solaris layout under the course id, with
  `PLACEHOLDER_LAYOUT` exported). Replace your files wholesale and delete that export. Keep the export names listed in STAGE-0.md section 2.
- The courses stay `playable: false` until the integrator flips them. To run the shared parametrised tests on your course meanwhile:
  `STORMWAKE_READY=<id> npx vitest run tests/tracks-layout.test.ts -t <id>` (a comma list works; an unknown id throws).
- `layouts/<id>/meta.ts` (main agent) holds `SECRET_COUNT` and `COURSE_PACE_ENTRY`; `layouts/<id>/secrets.ts` (secrets agent) holds
  `SECRET_FACTS` (type in `layouts/secretFacts.ts`). The layout's `secretCount`, `SECRET_COUNT`, the number of hidden routes and
  `SECRET_FACTS.length` must agree.
- The bar is measured by `tests/support/rideBar.ts` (`measureBar`, `expectRideBar`, `expectSecretBar`, `barSummary`) and the 12-boat race by
  `tests/support/aiRace.ts` (`runAiRace`, `expectCleanRace`); definitions are in the file headers and in STAGE-0.md section 4.
  A near-straight is measured on the driven spline, which bends about 40 m before an arc: an authored 600 m straight reads about 515 m.
- The waves of a course live in its catalog entry (`trackCatalog.ts`), not in the layout. The catalog `parTime` of a locked course is '-'; the
  integrator sets it from `layout.par.race` when opening the course.
- The tour (championship) stays on Solaris and Ironvale until ALL THREE courses are playable, then widens to the five spec courses by itself.
- Online: the three ids are on the wire (`TRACK_IDS`, appended at the end), but a host cannot pick a locked course.
- The budget test holds the three to product ceilings (`NEW_COURSE_LIMITS`: median draws 65, medium p95 triangles 350k); do not raise them.
