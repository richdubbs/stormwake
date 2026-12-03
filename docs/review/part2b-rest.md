# Part 2b review: the rest of the game, the way a player meets it

Branch `worktree-agent-a5428ed55da3fc379` (based on the `ramp-fix` line at 9c9701c). Scope: saves and unlocks, menus, phone controls on
a desktop, the online protocol, the AI on the newest courses, boot errors. Ramp physics, geometry and planning were not touched.
No GPU was available: nothing below says how anything looks or runs on a real GPU, a real phone or a real touch laptop.

The commits to merge are listed at the end of this file ("Commits and clean-up").

## Summary

| # | Defect | Area | Status |
|---|--------|------|--------|
| 1 | A keyboard player's boat held full throttle with no key down: the phone's auto throttle was merged into every player's input | phone controls | fixed, tested |
| 2 | The phone UI switched itself on at the first touch of a touch-screen laptop or Windows PC; a coarse pointer on a desktop OS was taken for a phone; a tap on a laptop touch screen swapped the keyboard hints for touch hints | phone controls | fixed, tested |
| 3 | An unfinished v0.3.0 championship tour vanished silently on update (the tour itinerary changed when the three courses became playable) | saves | named to the player; carrying it over is a lead decision |
| 4 | Title screen: the six-course tag line ran off both edges of the 1280 px stage | menus | fixed, tested |
| 5 | Title screen on a portrait phone: the logo was full size and clipped to "TORMWAK", with the course list printed over it | menus | fixed, tested |

Everything else listed in the brief held up (details per area).

## Area 1: saves and unlocks from v0.1.0, v0.2.0, v0.3.0

What I did: `tests/review-save-compat.test.ts` (14 tests). Fixtures built from the field sets each release wrote (settings, unlocked
boats/courses/liveries, found hidden routes, best times by course and mode, championship JSON), loaded through the real
`SettingsStore`, plus a newer-than-known save, partial saves, damaged JSON/field types, a storage that throws on every call, and
a save written by v0.3.0 with the Synesthesia hidden-route ids checked against the live layout's branch list.

- Earned progress survives: every record, unlock, livery, found route and setting from the three older shapes loads and is
  still there after a save round-trip. New courses start empty. The v0.3.0 hidden-route ids are all still branches of the
  current Synesthesia layout (`rabbit-hole`, `mirror-world`, `lotus-crown`, `pearl`, ...), so a found route still counts.
- Corrupt, partial, future-versioned and throwing storage: no crash, the damaged field falls back to its default and the rest
  of the save is kept (one bad field does not take the others).
- **Defect 3 (not a crash, a silent loss).** `loadChampionship` drops a tour that was made with a different itinerary list.
  v0.3.0 tours were made with the legacy two-course list; once Frostmaw, Kowloon and Caldera are playable the tour list is the
  five-course one, so a v0.3.0 player with an unfinished tour came back to find it gone, with no word. Carrying the old tour
  over would contradict the tested design (`tests/sim.champ.test.ts`: a tour is bound to the list it was made with), so I did
  not change that. What I changed: `isTourFromOlderList()` in `src/game/Championship.ts` and a notice in `App.goBoatSelect()`:
  "Your unfinished tour was made with an older course list and cannot be continued. Starting a tour replaces it." Option for the
  lead: keep the legacy list for a saved tour (the tour code already keeps `LEGACY_ITINERARIES` for this).
  Fixed in: the "Saves:" commit. Tests in the same file (`isTourFromOlderList`, and that a dropped tour does not drop the rest of
  the save).

Not checked: real browser storage quota or eviction, Safari private mode, two tabs writing the same key, saves written by
unreleased builds.

## Area 2: menus

What I did: ran `dev/ui.html` (the UI harness) in headless Chrome (WebGL2, `--no-webgpu`; WebGPU canvases are black here, DOM
screens are not) at 1280x720, 844x390 and 390x844, and drove it with the keyboard.

- Track select: all six courses in all four modes (arcade, slalom, gauntlet, championship): the focus lands on the course asked
  for, Enter produces exactly one `confirmTrack(<course>, <mode>)`, boat select opens, Escape returns to track select. No
  dead button, no missing label, no offered-but-unstartable combination found (every course has a card painter, a name,
  subtitle, hazards, highlights, a par that equals `layout.par.race`, a laps value equal to the layout's, a hidden-route count
  equal to `SECRET_TOTALS`, and a slot in `TRACK_IDS` and `onlineCourses()`: pinned in `tests/review-menus.test.ts`).
- Boat select: every boat reachable with the arrows, focus never lost, the locked boat stays locked.
- Pause, results (arcade, slalom, failed, championship, championship won), settings, drop-in, notice: a focused element exists at
  open and after a walk of arrows; no console errors.
- The mode tabs read correctly: the championship tab names a five-course tour (Solaris, Ironvale, Frostmaw, Kowloon,
  Caldera) and its round range comes from the itineraries; Synesthesia is the bonus course and not in the tour.
- Slalom and gauntlet on the three new courses and Synesthesia are exercised by their own course tests
  (`*-playable.test.ts`, `ride-items.test.ts`), not repeated here.

**Defect 4, title tag overflow.** `.sw-title__tag` was one `nowrap` flex row. With six course names (17 px, .32em tracking) it is
about 1450 px wide on a 1280 px stage: "PHASE II" and the last name were clipped at the edges. It now wraps to two rows with the
diamond kept with its course name (`.sw-title__course`). Screenshot checked at 1280x720 and 844x390 (two clean rows).

**Defect 5, portrait phone title.** The compact-portrait rule shrank the logo with `transform: scale(.55)`, but the logo's entrance
animation (`sw-title-forge`) ends on `transform: none` with fill-mode `both`, and an animation's fill beats a normal declaration.
The full-size logo (about 930 px wide on a 540 px stage) stayed, clipped on both sides, and the rule's negative bottom margin
pulled the course list up over it. The rule now uses the individual `scale` property, which the animation cannot override.
Screenshot at 390x844 before and after (before: "TORMWAK" with the list over it; after: the whole logo, the list under it). The
badge touches the lower left of the logo's S: cosmetic, left alone.
Fixed in the "Title:" commit; tests in `tests/review-menus.test.ts`.

Not checked: gamepad navigation of the menus (only keyboard was driven; the focus system is the same code, but I did not press a
pad), mouse hover and click paths beyond the title, any screen on a real phone, results screens after a real race (the harness
uses canned results), screen readers, the audio of menu sounds.

## Area 3: phone controls must never show on a desktop

Root causes (all in the detection and wiring, none in the controls themselves):

1. `createTouchSystem` attached its touch source to the `InputManager` unconditionally, with the TouchController's auto
   throttle on. `InputManager` merged it every frame, so a keyboard player's boat got throttle 1 with no key down and a
   throttle edge stamped for the start-rhythm bonus. Fix: `src/ui/touch/gate.ts` (`gateTouchSource`): while touch mode is off
   the source reads neutral and its one-shots (reset, camera, pause) are consumed and dropped.
2. `TouchMode` learned from the first touch event ("touch seen, so this is a touch device"), so tapping the screen of a
   touch-screen laptop or a Windows PC turned the phone UI on. Fix: learning from touch is opt-in (`learnFromTouch`, default
   false) and nothing in the game opts in. It only comes on from the override, or from detection at start.
3. `isCoarseDevice` believed a coarse primary pointer or no-hover-with-touch-points on any OS. Windows tablets-in-laptop-clothing
   and some Chromebooks report that. Fix: `desktopOs` (`isDesktopOs`: Windows, macOS with at most one touch point, ChromeOS, x86
   Linux; `uaMobile` and Android/iPhone/iPad user agents veto it; an iPad that asks for the desktop site is told apart from a Mac by
   its touch points) is never auto-detected as touch.
4. `UIRoot` switched the key/pad/touch glyph mode on any `pointerdown`, so a tap on a laptop touch screen swapped the keyboard
   hints for touch hints. Fix: `glyphModeForPointer`: touch glyphs only while touch mode is on.

Rule now: `?touch=1` / `?touch=0` overrides; otherwise touch mode is on only for a non-desktop OS whose primary pointer is coarse
(or has no hover with touch points). Tests: `tests/review-touch-desktop.test.ts` (27 tests: a fixture matrix of devices, never
on from a touch, override, glyph mode, and the `InputManager` rig with the gated source: no-key throttle 0 on a desktop, the W
key still stamps its edge, a phone still gets auto throttle, one-shots dropped).
One existing test file was edited: `tests/touch-detect.test.ts` has two `new TouchMode(...)` call sites that now pass
`{ learnFromTouch: true }` to keep exercising the learning path; no assertion was changed or removed.
`docs/phone.md` describes the new rule.

Trade-off the lead should know: a real Windows tablet used without a keyboard is, by the owner's rule, a desktop and gets no
on-screen controls unless it is opened with `?touch=1`. Android tablets and iPads are unaffected. There is no Settings toggle
to force touch controls on; adding one would be a small change if wanted.

Not checked: a real phone, a real touch-screen laptop, a real Windows touch PC (the matrix uses the user-agent, platform,
`maxTouchPoints` and media-query values those browsers are documented to report; a browser that lies about them can still get it
wrong), Firefox and Safari.

## Area 4: online protocol

- `node scripts/mp-smoke.mjs --track <id> --protocol-only` for all six track ids (solaris, ironvale, frostmaw, kowloon, caldera,
  synesthesia), against a fresh `vite build` and `vite build --config vite.server.config.ts`: 8/8 checks each.
- `server/test`, `tests/net*.test.ts`, `tests/uiNet.test.ts`, `tests/{frostmaw,kowloon,caldera}-net.test.ts`,
  `tests/ride-net-allowances.test.ts`: pass. `npm run typecheck:server`: clean.
- TRACK_IDS is the wire order (append-only) and contains all six; `onlineCourses()` is derived from the catalog `playable` flag
  and lists all six (pinned in `tests/review-menus.test.ts`).
- No defect found.

Not checked: two real browsers over a real network, a deployed server, reconnect after a real drop, the lobby on a phone.

## Area 5: AI on Frostmaw, Kowloon, Caldera and Synesthesia

Ran the existing AI race tests through `tests/support/aiRace.ts` (12 boats, 3 laps, real `src/ai` drivers, seeds 1 to 3), unchanged:

| Course | Finishers | Resets | Stuck / stalls | Hidden-route samples | Wall events (per race, 12 boats, 3 laps) | Worst wall spot (events) |
|---|---|---|---|---|---|---|
| Kowloon | 12/12 x 3 seeds | 0 | 0.0 s | 0 | 135 to 257 | b0@4000: 63 (seed 1) |
| Frostmaw (bare main loop, seed 1) | 12/12 | 0 | 0.0 s | 0 | 264 | b0@1100: 44 |
| Frostmaw (full course) | 12/12 x 3 seeds | 0 | 0.3 to 0.5 s (b0@900, @1400, @1300) | 0 | 426 to 444 | b0@1500: 74 |
| Caldera | 12/12 x 3 seeds | 0 | 0 | 0 | not printed by the test | (test asserts "not a jam") |
| Synesthesia main loop, ramps and boosters | 12/12 x 3 seeds | 0 | 0 | 0 | 283 to 385 | b0@2600: 74 |
| Synesthesia assembled (items, hidden routes, waves) | 12/12 x 3 seeds | 0 | 0 | 0 | 332 to 419 | b0@3100: 67 |

Read of `src/ai/Racer.ts` stuck handling (`checkStuck`): a boat is reset (only while `info.racing`) after 2.5 s under 3 m/s on the
water, 0.5 s more than 30 m outside the course edge, 4 s upside down or tumbling, or 7 s without 8 m of progress; airborne time
counts as progress. A boat pinned at a wall below 7 m/s for 0.5 s reverses for 0.9 s steering away. `AIDirector` does not call
`drive` before the race is racing, so the slow timer does not charge a boat for standing on the grid. Nothing wrong found;
the thresholds are generous and the tests show no reset on any of the four courses. Rivals never take a hidden route
(0 samples), by design.

Wall-contact hot spots (100 m bins of the main line, counted over 12 boats and 3 laps) next to the ramps of the same layout, for
the ramp lead (I did not touch ramp planning; these are pointers, not findings of a fault; the existing tests accept every one):

- Frostmaw: 74 / 50 / 45 events in the bins 1500 / 1400 / 1300, around the stone ramp at s=1395 (30 m x 1.8 m).
- Synesthesia (main loop): 74 events in bin 2600, the run-up to the wood ramp at 2707; 67 in 3100, past the ramp group at
  2897 / 2928; 63 in 2100 (no ramp near).
- Kowloon: 63 in bin 4000 (no ramp within 300 m, the barge ramp is at 3678); 19 in bin 1000 beside the stone ramp at 1024.
- Caldera: its test does not print a per-bin count.

Not checked: races with a human boat on the grid (the `guardHumans` and `humanBeside` paths), the AI's ramp behaviour (left to
the ramp lead), longer or different seeds, the 5 known Linux failures in `sim.golden` (ignored as instructed).

## Area 6: boot, console, audio

What I did: a scratch Playwright script (not committed) served the game with Vite (own cache dir), opened
`index.html?debug&webgl=1` in headless Chrome 1280x720 (software WebGL2; the WebGPU path cannot be exercised here), waited for
`__ready`, started each course with `__sw.race(<id>, 'arcade', 'valkyrie', true)` and held 5 to 6 s.

- All six courses: 0 console errors, 0 page errors, 0 failed requests, title screen as expected, the race reaches the countdown
  with all 12 boats at finite positions. Boot took 60 to 76 s each on this loaded 4-core box in software GL (not a number to read
  anything into).
- Caldera and Synesthesia were then run to the end in the page (`__sw.fastForward`: the player on the built-in autopilot plus 11 AI,
  3 laps): the phase reaches `finished`, the results screen opens ("CALDERA ABYSS . ARCADE RACE . 3 LAPS", "SECRETS 0 / 5";
  "SYNESTHESIA RAPIDS", "SECRETS 0 / 10"), the best time is written under the right keys (`caldera:arcade`,
  `synesthesia@2:arcade`), no console errors. Frostmaw and Kowloon were not run to the end in the page (their race
  tests and the results code are shared).
- Warnings seen, none an error: once per page load on every course (Solaris and Ironvale included, so shared code, not a new
  course): `THREE.BufferGeometry.toNonIndexed(): BufferGeometry is already non-indexed.` Harmless; I did not find which call makes
  it (candidates are in `src/tracks/scenery/**` and `src/rendering/vfx`, outside what I may edit). And the software renderer's
  `GPU stall due to ReadPixels`, which is the container, not the game.
- `src/main.ts` still has a `?debug&unlock` branch that sets `TRACK_BY_ID.synesthesia.playable = true` (a leftover from when the
  course was locked); it does nothing now. Harmless; not in my edit list, left alone.
- `scripts/smoke.mjs --no-webgpu` itself was not run: it uses Vite's default cache dir, which is shared by every worktree here.

Not checked: any sound (no audio device: I can say the audio context starts and logs no error, not that anything is heard), the
WebGPU path, frame rate (not asked), what any course looks like.

## For the ramp lead

Nothing I changed is in ramps. Things I saw that touch them:
- the AI wall-contact clusters listed under Area 5 (Frostmaw s 1300 to 1500 around the ramp at 1395; Synesthesia 2600 to 3100 around
  the ramp group at 2707 to 2928; Kowloon bin 1000 beside the ramp at 1024). All finish with zero resets and zero stalls.
- every AI race I ran (Kowloon, Frostmaw, Caldera, Synesthesia main loop and assembled) finished 12/12, 0 resets. I did not
  look at whether the AI jumps a ramp or drives round it.
- the autopilot (the player's built-in pilot) finished Caldera 6th and Synesthesia 5th of 12 in the page; both without a medal. That
  is the autopilot, not a statement about the courses.

## Commits and clean-up

The branch is `worktree-agent-a5428ed55da3fc379`. Commits (oldest first), each with its tests:

1. `1a10325` Touch: the phone controls and the auto throttle never reach a desktop (Area 3).
2. `287aadb` Saves: tests for v0.1.0, v0.2.0 and v0.3.0 saves; an unfinished tour from the older course list is named to the player (Area 1).
3. `fddaadd` Title: the six-course list wraps, and the portrait phone logo is no longer clipped (Area 2).
4. This findings file (the last commit on the branch).

My first commit had picked up the worktree's `node_modules` symlink by accident; I rebuilt the branch from the merge base
without it before finishing, so no commit contains it. The `ramp-fix` line has moved on since 9c9701c (the lead's ramp
commits): the four commits only touch `src/ui/**`, `src/app/App.ts`, `src/game/Championship.ts`, `docs/` and new test files, so
they should merge or cherry-pick without conflict.

Final checks run in this worktree: `npx tsc --noEmit` clean; `npm run typecheck:server` clean;
`tests/review-menus`, `review-touch-desktop`, `review-save-compat`, `touch-*`, `ui*`, `sim.champ`, the per-course net and
allowance tests, and the four AI race files pass. Not run: the whole suite, `tests/sim.golden.test.ts` (5 known Linux failures).
Scratch scripts (`dev/zz-review-*.mjs`, a scratch ramp-listing test) and the Vite cache folders they made were deleted.
