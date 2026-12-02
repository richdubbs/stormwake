# More tracks, stage 0: what is wired and the contract for the course agents

Stage 0 wrote the SHARED files so that the three course agents (frostmaw, kowloon, caldera) can work in parallel on files they own.
It designed no course. Read `BRIEF.md` first; this file says what stage 0 added to it. Where the two differ, this file is later.

After stage 0, `getTrackLayout('frostmaw' | 'kowloon' | 'caldera')` works (a placeholder), every registry keyed by course knows the
three ids, everything typechecks, and the suite that existed before is green. The three courses are still LOCKED
(`playable: false` in `src/tracks/trackCatalog.ts`); the integrator opens them.

## 1. What is wired

| area | what stage 0 did |
|---|---|
| ids | `PlayableTrackId` (core/types.ts) is now all six ids. Every exhaustive `Record<PlayableTrackId, ...>` has the three entries. |
| layouts | `src/tracks/layouts.ts` maps the three ids to `createFrostmawLayout`, `createKowloonLayout`, `createCalderaLayout`. Each is a PLACEHOLDER: a Solaris Cove layout under the course id. |
| scenery | `buildTrackRuntime.ts` SECTOR_MODULES, `scenery/terrain/index.ts` `styleFor`, `scenery/dynamic/index.ts` GAMEPLAY_THEME (all three `'industrial'`). Each course has `scenery/<id>/index.ts`, `secrets/index.ts` and `terrainStyle.ts` (empty module lists; Ironvale's terrain style). |
| pace and saves | `COURSE_PACE` (ai/RubberBand.ts) and `SECRET_TOTALS` (core/SettingsStore.ts) read `layouts/<id>/meta.ts`. `RECORD_VERSIONS` has no entry for the three (their records are unversioned `<track>:<mode>`). |
| card art | `ui/art/trackCards.ts` already registered `trackCardFrostmaw.ts`, `trackCardKowloon.ts`, `trackCardCaldera.ts`. Untouched. |
| catalog | Unchanged: `playable: false`, `parTime: '—'`. The track-select screen, mode tabs, records and medals, NEXT TRACK cycling, boat select, loading, the App's world cache and the flyover were already driven by `playable` alone; none had a two-track list left. The lock overlay and the "PHASE II EXPANSION, COMING SOON" wording appear only for `playable: false`. |
| championship | `game/Championship.ts`: `LEGACY_ITINERARIES` (today's lists), `FULL_ITINERARIES` (all five spec courses), `ITINERARIES` = legacy while any of the three is locked, full once all three are playable. A saved tour carries a key of its itinerary (`it`); a save without one is read as legacy, and a tour begun on another list is dropped so the screen starts a fresh one (`VERSION` stays 1). The championship blurb on the course screen is derived from the tour (`ui/art/trackCardInfo.ts`). |
| net | `TRACK_IDS` (net/protocol/constants.ts) is the WIRE order, append only: the three new ids are at the END. A host can pick only a playable course: the lobby (`onlineCourses()`), the client message (`setupMessage` returns null for a locked course) and the room (ignores a `setup` naming one) all read the catalog flag. `net/room/trackFacts.ts` and `checks.ts` derive the allowances from the layout and needed no change. |
| dev and scripts | `dev/tracks-data.ts`, `dev/tracks-params.ts`, `dev/tracks-README.md` know the ids. `scripts/mp-smoke.mjs` accepts `--track frostmaw|kowloon|caldera` (it stops at the course choice while the course is locked). |
| budget | `tests/tracks-budget.test.ts` has `NEW_COURSE_LIMITS` for the three: product ceilings (median draws 65, medium p95 triangles 350k), not measured numbers. The integrator tightens each to about 10 % over what the finished course measures. A course agent does not raise them. |

## 2. The contract for a course agent (`<id>` is frostmaw, kowloon or caldera; `<Id>` is Frostmaw, Kowloon or Caldera)

Replace the placeholder files you own, WHOLESALE, keeping every export name below. Do not rename them; the registries import them.

| file | owner | exports (keep) |
|---|---|---|
| `src/tracks/layouts/<id>.ts` | main | `create<Id>Layout(): TrackLayout`. Delete `PLACEHOLDER_LAYOUT` (its presence is how `isPlaceholder` tells a stand-in). Set `secretCount` (and `airSecret` if any) on the layout. Also export `SET_PIECES` (bar item 6). |
| `src/tracks/layouts/<id>/meta.ts` | main | `SECRET_COUNT` (the number of hidden finds, 1 to 10, equal to `layout.secretCount`), `COURSE_PACE_ENTRY` (`{ trimKt, catchShare }`, the AI pace; neutral until tuned). Imports types only. |
| `src/tracks/layouts/<id>/secrets.ts` | secrets | `SECRET_FACTS: readonly SecretFacts[]`, one per hidden route (type in `layouts/secretFacts.ts`: branch index, id, name, hiding kind, entry, lap for `event`, clue prop and description). |
| `src/tracks/scenery/<id>/index.ts` | scenery | `<id>Modules: SceneryModule[]` (the `mainModules` array and then the secret modules), and the re-export of `<id>TerrainStyle`. |
| `src/tracks/scenery/<id>/terrainStyle.ts` | scenery | `<id>TerrainStyle: TerrainStyle`. |
| `src/tracks/scenery/<id>/secrets/index.ts` | secrets | `<id>SecretModules: SceneryModule[]`. |
| `src/ui/art/trackCard<Id>.ts` | scenery | `<id>Scene`, as before. |

Three things must agree and the tests check them once the layout is not a placeholder: `layout.secretCount` = `SECRET_COUNT` (meta) = the number of
`secret` branches (plus `airSecret`), and `SECRET_FACTS.length` = the number of `secret` branches (`tests/more-tracks-wiring.test.ts`). The main agent
sets the count in `meta.ts` (the brief aims for 5, the default); if the secrets agent builds a different number it says so in its report and the
integrator reconciles the one number.

What the shared tests say about a placeholder: it passes the plumbing and fails the course-shaped rules, because it is a Solaris layout with
an empty scenery: the lap length against the catalog (`tracks-layout`), the terrain mesh counts (`tracks-terrain`), the cosmetic families
(`tracks-budget`), the spot and beam lights (`tracks-lights`) and the mist volumes a catastrophe animates (`vfx.mist`). That is expected and
says nothing about the course; each of them goes green when the real layout or scenery lands. Everything else the shared files run passes on
the placeholders (section 8 has the counts).

## 3. Running the shared tests on your course: STORMWAKE_READY

The shared parametrised tests (`tests/tracks-*.test.ts`, `water`, `vfx.mist`, the net tests and others) run on a new course only when it is
playable in the catalog OR named in the environment variable `STORMWAKE_READY` (a comma list of ids; an unknown id throws, so a typo never
skips silently). With neither, they run on the same three courses as before.

```
STORMWAKE_READY=frostmaw npx vitest run tests/tracks-layout.test.ts -t frostmaw
STORMWAKE_READY=kowloon,caldera npx vitest run tests/tracks-playable.test.ts
```

`tests/support/courses.ts` exports what the tests read: `ALL_COURSE_IDS`, `NEW_COURSE_IDS`, `isNewCourse`, `readyCourseIds`, `activeCourseIds`,
`activeCourseIdsWithoutSynesthesia`, `activeNewCourseIds`, `isPlaceholder`. Use them in your own tests when you need the same switch.

## 4. The shared helpers

### `tests/support/rideBar.ts`: the measurable bar (BRIEF section 2, items 1 to 5 and the numbers of 6 to 8)

```ts
const bar = measureBar(createFrostmawLayout(), SECRET_FACTS);   // every number, no assertion
expectRideBar(createFrostmawLayout(), undefined, { straightSetPiece: 'Icebreaker Channel' });  // items 1 to 5
expectSecretBar(createFrostmawLayout(), SECRET_FACTS);           // item 8
console.log(barSummary(bar));                                    // the line for your final report
```

The definitions (also in the file header, as constants a test can quote): the main loop is sampled every 10 m; radius is the circumradius
of the centreline points one sample either side (a 20 m chord); "open" is radius over 400 m; a near-straight is a run (wrapping over the start
line) with radius over 800 m; a turn is a stretch at radius 300 m or less, all one way, joined to the next stretch the same way when the gap is
under 40 m, that changes the heading by 30 degrees or more; a climb or drop is a rise or fall of 8 m or more within 300 m (swings of the
centreline height are cut with an 8 m hysteresis, so a ripple never counts, and a slope of 8 m over 600 m is relief, not a climb).
It is measured on the spline the boats drive, which starts to bend about 40 m before an arc, so a straight AUTHORED 600 m reads about 515 m
and a gap of up to about 50 m between two bends joins them. A reading can move by one 10 m sample when the start line moves.
`expectRideBar` asserts: lap within 2 percent of `catalogLengthM` (default the catalog's `lengthM`) and 3 laps; open share at most 30 percent;
at most one near-straight over 300 m, only if `straightSetPiece` names it, and then at most 700 m; at least 12 turns; at least 3 climbs and drops.
`expectSecretBar` asserts: at least 4 hidden routes, one fact each, at least 3 kinds of hiding, every route `kind: 'alt'` with `ai` not
`'hunter'`, and no mismatch between a fact and its route (id, name, a clue with prop and description, a lap for `event`, a hidden parent for
`nested` or `child`). Items 6, 7, 9 and 10 are the course's own tests; `measureBar` hands them `rings`, `checkpoints`, `catastropheLaps`.
Proven in `tests/support-rideBar.test.ts` on circles, stadiums, S-bends, hills and hidden-route records whose answers are known.

### `tests/support/aiRace.ts`: 12 boats, real physics, real AI (BRIEF item 9)

```ts
const r = runAiRace(createFrostmawLayout(), { seed: 1, laps: 3, waves, itemsOn: true });
expectCleanRace(r);                     // everyone finished, no reset, nobody under 10 kt for over 3 s
expect(r.secretBranch).toEqual([]);     // rivals never take a hidden route
```

The rig is the one of `tests/ride-ai-race.test.ts` (attract mode, barracuda as boat 0, arcade clock off, 12 boats), so numbers compare with the
ride's. Result: `{ finished, resets (where), stuckSeconds, stuckAt, wallEvents, totals, simS, secretBranch, wallHot, medianTotal, bestTotal, medianLap, bestLap }`.
`waves` defaults to the catalog's spec for the layout's id; `itemsOn: false` strips the gameplay objects (pickups, ramps, obstacles,
destructibles, rings, hazards, boosters, gates, curtains, tunnels, catastrophes) and keeps water, routes, checkpoints and landing zones; `opponents`
(default 11) and `maxSimS` (default 600) are there for quick checks. A 12-boat lap of a 4150 m course takes about 5 s of wall time on this
container, so a full 3-lap race about 15 s. Proven in `tests/support-aiRace.test.ts` (one lap, one seed, the placeholder) and deterministic: the same options give the same totals.

## 5. How to flip a course to playable (the integrator)

1. In `src/tracks/trackCatalog.ts` set `playable: true` and set `parTime` to the layout's `par.race` as `m:ss` (the shared test
   `uiTrackSelect` says so if you forget). Nothing else is needed for: the course cards and the lock overlay, the mode tabs, records and
   medals, NEXT TRACK cycling, boat select and loading, the world cache, the flyover, the online lobby and the shared parametrised tests. No test needs editing.
2. When all three are playable the championship becomes the five-course tour by itself (`fullTourOpen()`); saved tours of the old list are dropped.
   Until then it stays on the two-course tour, even if one or two of the three are open.
3. Tighten the course's entry in `tests/tracks-budget.test.ts` (`LIMITS`, today `NEW_COURSE_LIMITS`) to about 10 percent over what it measures.
4. Set `recordVersion` on the layout and in `RECORD_VERSIONS` only if a later change to a course's geometry has to restart its records.
5. `npm run mp:smoke -- --track <id>` then runs the online smoke on the course.

I flipped all three in a scratch edit (not committed) and ran the state-sensitive suites (`uiTrackSelect`, `foundation`, `app-wiring`, `sim.champ`,
`net.protocol`, `uiNet`, `net.room*`, `more-tracks-wiring`, `vfx.mist`, `water`, `tracks-playable`): 506 of 512 passed; the six failures are the
placeholder's own (the catalog `parTime` of '—' against the layout's par, and no mist volumes in an empty scenery), none a wiring fault.

## 6. Where things live

- Waves of a course: the catalog entry, `src/tracks/trackCatalog.ts` (`waves: WaveSetSpec`), not the layout. `runAiRace` reads them from there.
- Water optics, atmosphere, hazards line, highlights and card palette: the same catalog entry (authoritative, from the brief).
- The AI pace of a course: `layouts/<id>/meta.ts` (`COURSE_PACE_ENTRY`); the table is `COURSE_PACE` in `src/ai/RubberBand.ts`.
- The hidden-route facts: `layouts/<id>/secrets.ts`; the count the results screen shows: `layouts/<id>/meta.ts`.
- The gameplay-object visuals (ramps, boosters, checkpoints and the rest): the shared industrial set in `src/tracks/scenery/dynamic`.

## 7. Shared files and who may ask for a change (put it in your report as `NEEDS SHARED CHANGE: file, change, why`)

| file | a request may come from | typical reason |
|---|---|---|
| `src/tracks/trackCatalog.ts` | any | text, `parTime`, `lengthM`, waves, optics for the course (the lead decides; waves and optics are authoritative today) |
| `src/tracks/scenery/dynamic/**` | scenery | a gameplay object the industrial set cannot dress for the course |
| `src/tracks/scenery/terrain/**` | scenery | a terrain feature a `TerrainStyle` cannot express |
| `src/tracks/scenery/runtime/**`, `kit/**` | scenery | budget or kit gaps |
| `src/ai/**` | main | a pace or avoidance need beyond `COURSE_PACE_ENTRY` |
| `src/game/**` | main | a rule of the course (catastrophe, landing zones, trip) beyond data |
| `src/net/**` | secrets | an allowance the layout cannot express (ENGINE 8.1) |
| `tests/tracks-*.test.ts`, `tests/support/**` | any | a shared rule that fails a finished course for a reason that is not the course's |
| `src/ui/**` (except the card art), `src/core/**`, `scripts/**` | any | anything else |

The three older courses' files (Solaris, Ironvale, Synesthesia layout, scenery, tests, `tests/__snapshots__`, `tests/sim.golden.test.ts`) are byte-identical to
`origin/synesthesia-ride`, and `tests/ride-ai-race.test.ts` is untouched.

## 8. What was checked and what was not

Run in this worktree on the container (Linux, Node 22, no GPU), from the committed state:

| command | result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run typecheck:server` | exit 0 |
| `npm run build` | exit 0 (the existing chunk-size warning only) |
| `CI=1 npx vitest run` | 134 files, 4201 tests: 4195 passed, 1 skipped, 5 failed. The 5 are the expected Linux float differences in `tests/sim.golden.test.ts` (test track arcade, slalom, gauntlet; Solaris arcade; Ironvale arcade) and nothing else. About 680 s. |
| `npm run mp:smoke -- --protocol-only` | 8 PASS, 0 MISSING, 0 FAIL, 0 SKIP (server build, game build, client wiring, host server, authority, lobby, race start, loopback only) |
| `STORMWAKE_READY=frostmaw,kowloon,caldera` on the 18 shared files that read `support/courses.ts` | 765 passed, 21 failed, every one of the 21 a placeholder-shaped failure and the same three courses alike: lap length 15.3, 19.4 and 23.8 percent off the catalog (3, `tracks-layout`), terrain mesh counts (6, `tracks-terrain`), cosmetic families (3, `tracks-budget`), spot and beam lights (6, `tracks-lights`), catastrophe mist volumes (3, `vfx.mist`). All of them need real scenery or a real layout; none is a wiring fault. Everything else in those files (races, water, ramps, props, floating, runtime build, the net tests, `app-wiring`) passes on the three placeholders. |
| scratch flip of all three to `playable: true` (not committed) | the state-sensitive suites passed except the six placeholder-shaped cases named in section 5 |
| scratch flip of Frostmaw alone, rebuilt server, `mp:smoke -- --protocol-only --track frostmaw` | lobby and race start PASS (the room took the course and ran a race). With it locked the same command fails at "protocol-lobby", as designed. (The game-build step failed in that run only because the game bundle was not rebuilt with the flip.) |
| `git diff origin/synesthesia-ride` on the Solaris, Ironvale, Synesthesia layout, ride, scenery and test paths, `tests/__snapshots__`, `tests/sim.golden.test.ts`, `tests/ride-*` | empty |
| `tests/support-rideBar.test.ts`, `tests/support-aiRace.test.ts`, `tests/more-tracks-wiring.test.ts` | 24, 4 and 12 tests, all pass (the AI race proof is about 19 s) |

NOT checked:

- Anything visual, because there is no GPU. The lock overlay and the "PHASE II EXPANSION, COMING SOON" wording are driven by `playable` and tested as logic
  only; how six cards sit in the carousel, how the six-course lobby row fits, and how the championship blurb fits its tile are NOT VERIFIED.
- `mp:smoke` with a browser (the full smoke) and `scripts/smoke.mjs`; only `--protocol-only` was run, as the brief asks.
- The net allowances (`trackFacts.ts`, `checks.ts`) on a finished course: they derive from the layout, were read to be generic, and run on the
  placeholders in the net tests, but a real course with hidden routes first meets them in its own `<id>-net.test.ts`.
- Any real course number: the placeholders are Solaris clones, so no length, pace, budget or par says anything about Frostmaw, Kowloon or Caldera.
- `npm run package:win`, the `dev/` harnesses (only their id lists were extended), and the Windows golden snapshot.
- Frame rate: no benchmark was run, as the brief says.

Decisions stage 0 made where the brief was silent:

- A placeholder layout is a fresh Solaris layout under the course id plus an exported `PLACEHOLDER_LAYOUT` flag; there is no separate stub layout.
- The tour widens only when ALL THREE courses are playable, so a tour never names a locked course; a saved tour carries its itinerary key and a mismatch starts a fresh tour.
- `TRACK_IDS` holds all six ids but a locked course cannot be hosted: the catalog flag is the one switch, enforced in the lobby, the client message and the room.
- The three new courses run the shared layout test with the Synesthesia relaxations for hidden routes, a 2 percent length rule, and one or two catastrophes
  (Caldera's rig collapse and maelstrom may be told as two); a locked course's catalog `parTime` of '-' is tolerated by that test until it is opened.
- `SECRET_COUNT` defaults to 5 in each `meta.ts`.
