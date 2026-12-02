# Role brief: the `<id>-secrets` agent

Read `BRIEF.md`, `STAGE-0.md`, `DIRECTIONS.md` first. This file is what the secrets agent of a course builds: the hidden routes, the
way to find them, the way out, and everything that proves it. The owner's words: "i like having all the secret shortcuts and stuff".
Hidden routes are the heart of this job. The main agent of the course has published `src/tracks/layouts/<id>/landmarks.ts`
(`SECRET_SPOTS`: candidate places with `s` ranges and what each can host, ramp and curtain and smash spots, the catastrophe id and
trigger): that is your map. Do not edit the main agent's files. `git merge more-tracks` whenever the lead tells you or before your
final commit, to pick up the main agent's later work, and fix collisions on your side.

## You own

`src/tracks/layouts/<id>/routes.ts` (replace the stub, keep its contract exactly: `RouteItems`, `buildRoutes({ main, rampBase,
catastropheIds })` returning `{ branches, items }`), `src/tracks/layouts/<id>/secrets.ts` (`SECRET_FACTS`), `src/tracks/scenery/<id>/secrets/**`
(modules `<id>SecretModules`, the stub `omit.ts` with `<id>SecretOmit`), `tests/<id>-secrets.test.ts`, `tests/<id>-net.test.ts`.

## What to build (the bar: BRIEF.md section 2 item 8, and `expectSecretBar` in `tests/support/rideBar.ts`)

1. **At least four, aim for five (`SECRET_COUNT` in meta.ts is 5), hidden routes** with **at least three different kinds of hiding**
   (`panel` breakable false wall, `curtain` waterfall/rain/veil, `timed` periodic gate, `edge` drop-off, `jump` ledge needing a vault or
   ramp, `event` opens after the catastrophe, `nested` child route off another secret) and **a fair visible clue for each**: a named
   prop or paint at the entrance, built by your scenery modules, named `<clue.prop>:...`, and listed in `SECRET_FACTS` (`SecretFacts`
   in `layouts/secretFacts.ts`). "Fair" means: a player looking for it can see something odd (a seam, a glow, a steam plume, a lit
   skylight, a missing guard rail, a crack on a cliff, a different colour of paint) from at least 60 m, without it being a sign
   that tells the answer. The signature hidden route named in the catalog highlights / spec for the course is one of them, built as the spec describes.
2. **Each route is a real piece of the ride**, not a hole: its own feel (an interior, a cavern, a mall, a hot spring), a turn or
   two, a gold pickup, one ring (so skipped main rings stay skippable, ENGINE section 6), its own hazards or breakables where it
   suits, and a clear way out that rejoins the main loop. A shortcut skips a stretch (saving 117 to 585 m of main water) or is an alt
   route that is longer but pays (pickups, a gold core, a stunt). Mix both.
3. **Engine support from the ride branch** (read `docs/contract-changes/synesthesia-ride.md`, `src/tracks/TrackSpline.ts` doorway code,
   `src/tracks/layouts/ride/routes.ts` and `routeBuild.ts`, the `RouteGuard`, discovery code and callouts): `BranchDef.kind: 'alt'`
   with a `secret` record (`id`, `name`, `petal` 0..9, `ai: 'never'`, `feederRamps` = layout ramp indices, `parent` for a child route),
   one-sided `doorway` in a hard or soft wall (`DoorwayDef`), `entryS`/`exitS` (explicit for a child route, never rejoin earlier than
   you leave), `catastrophe: id` for an event route. A route's end runs parallel inside the main channel for about 80 m (ENGINE 5.2).
   You may import and reuse `layouts/ride/routeBuild.ts` and `layoutKit.ts` (never edit them).
4. **Rivals never take them**: `ai: 'never'`, feeder ramps listed (an AI must not plan on a ramp that launches onto a ledge), the route
   guard keeps rival cursors off hidden routes.
5. **The minimap hides them until found; finds are saved** per course under `secrets.<id>` (the ride's discovery plumbing, counter of
   petals, `n / SECRET_COUNT` on the results): test it on the real plumbing for your course.
6. **Online**: the allowances derive from the layout (`src/net/room/checks.ts`, `trackFacts.ts`). Measure your longest chain of skips
   (a lap taking every shortcut), check that an honest chain is accepted and a +300 m cheat is refused (shape of
   `tests/ride-net-allowances.test.ts`), keep shortcuts away from the finish line (ENGINE 8.1). If `SECRET_COUNT` must differ from 5, say
   so in your report; the lead reconciles `meta.ts`.
7. **Interiors and clues in scenery** (`scenery/<id>/secrets/**`; patterns: `scenery/synesthesia/interiors/*`, `tells.ts`): modest
   triangle count (your share is 30 percent of the course's scenery budget), clear lighting (an interior is never dark: a stated
   brightness floor, lit edge markers on its channel, the boat readable), no screen overlay or filter, flashing things registered with
   `src/core/flashSafety.ts` and a test, no warning text. If you stack a route over or under another channel keep the 18 m / 12 m rules
   and return true from `<id>SecretOmit` for rows where you build your own decks.
8. **Terrain and camera sanity**: ENGINE 4.4 and 4.5 (camera over a stacked route, generic terrain under stacks).

## Tests you write

`tests/<id>-secrets.test.ts`: data (count, kinds, clue props exist in the built scenery at the route's entrance, facts agree with the
branches, `expectSecretBar`), geometry (radius over 45 m, overlap rules of `tracks-layout`, ends inside the main water, claims and
allowances), and **scripted drives on the real physics** (a pure-pursuit pilot like `routeBuild.drivePilot`, three hulls, 70 and 95 kt, on
a stand-in layout of the main loop plus your routes plus the route items, flat water): every route enterable from the main (all hulls at
70 kt, at least five of six overall, or tell why not), and escapable **without a reset**; a hands-off boat stops at a wall; the doorway
holds (0 of N out outside the window; the opposite wall stays solid); timed gates from many arrival phases; event routes before and after
the catastrophe; `ai: 'never'` and the guard on a 12-boat AI race (`tests/support/aiRace.ts`: no rival ever on a secret branch); the
real layout carries the routes in order; and the discovery / minimap / net checks above (`tests/<id>-net.test.ts`). Invariants only;
no snapshots and no exact traces.

## Report

Files, commands with exact results, the routes table (name, hiding kind, entry kind, length, saving, clue prop, lap gate), what is NOT
VERIFIED (every visual: whether the clues read, the interiors are bright enough; real play feel), `NEEDS SHARED CHANGE`.
