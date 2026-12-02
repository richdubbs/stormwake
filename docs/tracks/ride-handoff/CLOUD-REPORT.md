# Cloud report: the Synesthesia ride, stage 5 (acceptance)

Branch `synesthesia-ride`, 2026-12-02. Run in a cloud container (Linux, Node 22, 4 cores, **no GPU**). Everything below was
measured there, on the commit named in each section; nothing was pushed anywhere but this branch, no tag, no release, no pull
request. Solaris Cove and Ironvale Spillway files are untouched (empty `git diff` against v0.2.0 for their layout, scenery, tests
and snapshots). `tests/sim.golden.test.ts` and its snapshot are unchanged.

## 1. Short version

- **Green:** `npm ci`, `npm run typecheck`, `npm run typecheck:server`, `npm run build`. The full suite on HEAD (`CI=1 npx vitest run`):
  4154 tests, **4148 passed, 5 failed, 1 skipped**. The 5 failures are all `tests/sim.golden.test.ts` and are a **platform
  difference, not a regression** (section 3). The 1 skip is `audio-announcer` WAV export (needs `STORMWAKE_EXPORT_DIR`; unrelated).
- **Of the 28 acceptance criteria:** 11 pass as worded, 11 pass with a weaker form or a named gap, 5 are partial (16, 17, 18, 26,
  28), **1 was not run because it needs a GPU (AC-20; the browser parts of AC-21, AC-22 and AC-26 need one too)**, 0 fail
  (section 2). AC-12 holds for the steady pilot, not the design pilot (as recorded in stage 4); AC-11's 430 m / 520 m limits hold for
  the design pilot only.
- **Done this stage:** foam tint `#ff4fd8` (water look still unseen), the rival-hull camera clearance finished with tests,
  `docs/tracks/synesthesia-layout.md` rewritten for the ride, flash-registry cases for the grotto's `lavaBlobs`, `roomRibs`
  and `notes`, `docs/contract-changes/synesthesia-ride.md`, a route-guard test that asserted the wrong thing rewritten, and a
  script for what needs a GPU (`dev/ride-gpu-check.mjs`).

Commits of this stage (oldest first): `fa7cf5e` camera tests, `bc6264c` foam tint, `8b93f75` flash cases, `6d3c5d8` contract note,
`527fa6c` route-guard test, `98b4ae8` layout doc, `e0898a0` GPU script and doc fixes.

## 2. The 28 criteria, one by one

Legend: **PASS** measured here and matches the wording; **PASS\*** passes, but the test is weaker than the wording or holds only for
a named pilot / layout (the note says how); **PARTIAL** part of it is not tested; **NOT RUN** needs a GPU or browser frame.
"Linux run" means the full-suite run on HEAD of 2026-12-02. Every test named is in `tests/`.

| AC | Result | Where, and what to know |
| :-- | :-- | :-- |
| 01 lap length | PASS | `ride-main`: 4865.6 m, catalogue 4866 |
| 02 turning, long radii | PASS | `ride-main`: share, longest run 822 m = the superjump chain, every other run at most 160 m |
| 03 minimum radius, R150 share | PASS | `ride-main`; the R150 share uses a 20 m chord (I did not re-derive which formula gave the design's 62.9 %) |
| 04 three crossings | PASS | `ride-main`, `synesthesia-layout`: 50.9 / 21.1 / 22.6 m, no other pair under 18 m |
| 05 bank, climb, fall | PASS\* | the built surface is checked to 22.05 deg bank (0.05 deg of slack over the 22 deg of the control points) |
| 06 event spacing | PASS\* | longest gap at most 450, median at most 120, corkscrew 4, Bell Tower 3. The assembled counts include the two catastrophe ramps and the fork events of H and I, which exist only on laps 2 and 3; by hand the worst lap-1 gap without them is about 373 m (not measured) |
| 07 12 boats finish, no stall | PASS | `ride-ai-race`, 3 seeds x 3 laps, 12 boats, full items, shipped waves. 7/7 ran (none skipped) |
| 08 AI pace | PASS\* | passes with **thin slack**. Stage 4 on the owner's PC: best 242-249 s against 250. A new item or physics change can break it: rerun `tests/ride-ai-race.test.ts` after any |
| 09 wall events | PASS | at most 520 per race |
| 10 AI takes no secret | PASS\* | true by construction: the check reads the boat's cursor, and a rival's cursor is never moved onto a hidden route (`RouteGuard`), so it cannot see a rival that physically sits on a ledge. "Not launched onto a ledge by a feeder ramp" is not asserted on the ride (the AI-side ramp bar is tested on Solaris and a synthetic strip). Only 0 resets and the no-stall rule would catch a stuck rival |
| 11 superjump sweep | PASS\* | 216 + 48 flights. **The 430 m / 520 m landing limits and the 80-of-216 wall limit hold for the design (wobble) pilot only**; for the steady pilot the test holds 524 m / 604 m (the first bend is at 604 m). The Windows margins are about 20 m and 9 m. "The shipped 360-run superjump test adapted": there is no 360-run superjump test in the repo (the 360 runs are the AC-13 bass-ramp sweep); the adapted 72-flight superjump test is `synesthesia-layout.test.ts` and passes |
| 12 gold eye | PASS\* | fitted at u +2.5, h 82 (s 4568). **Steady pilot: 46/48 vaulted flights touch it, 0/432 un-vaulted do. Design pilot: 9/48 (19 %)**, because that pilot swings 25 m either side of the line; the un-vaulted 0 holds for both. The 70 % is therefore not met for the design pilot. The steady pilot also gets at least 1 s of fuel at the vault press |
| 13 bass ramps, heart lock | PASS | 360-run sweep; ramp up 23/36 (55 % needed), down 3/36 (15 % allowed), timed vault 70/72 (85 % needed) |
| 14 nine routes | PASS | kinds, hiding kinds (nested 1, timed 1, event 2, beat 1), pickups, one ring per route |
| 15 every route can be entered | PASS\* | "all 6 at 70 kt" is read as all 3 hulls at 70 kt and at least 5 of 6 overall (95 kt needs 2 of 3 hulls); the drives run on a stand-in layout (the main loop, the routes, the route items, 3 ramps and boosters; no hazards, obstacles, curtains, tunnels) |
| 16 escapable | PARTIAL | exits, dead ends, radii, separation and cursor hand-over pass. "Laps counted correctly" is **not asserted directly** (only through `net.room.honest`: three laps taking the route chain, finish accepted, per-lap credit equal to the lap length). Progress is allowed to dip 3.5 m per tick, not "never decreasing". "Stops at a wall" is checked as under 20 kt |
| 17 doorways hold | PARTIAL | synthetic strip: 0/30 out outside at 5 places, 0/18 past the doorway, 23+/24 in, opposite wall solid. On the real layout only the 5 level doorways (A, B, C, D, G) are driven, at 4 places x 6 runs, and "inside" is 5 of 6; E, F, H, I are not driven on the real layout. No secret on the minimap before discovery is tested on a synthetic Solaris layout, not the real `Minimap` plumbing on the ride |
| 18 callout and saves | PARTIAL | callout once per find, `secrets.synesthesia`, lit petals after reload, `n / 10` on results, nothing on Solaris/Ironvale all pass. **"Profile reset clears" has no code path** (there is no reset function); only empty/damaged/null saves are tested |
| 19 net checks | PASS\* | the honest chain passes and +300 m is refused on the design table (640 m) and on the real layout. **The real longest chain is 708 m** (Organ Pipes 448 + Third Eye 71 + Lotus Crown 190), not 640; the derived allowance covers it (lapSkip 708.35). The real-layout block is `describe.skipIf(!HAS_RIDE)` and ran (38/38 in `ride-net-allowances`); `net.room.honest` is ungated |
| 20 screenshot sheet | **NOT RUN** | no GPU. `dev/ride-gpu-check.mjs` builds the 95-station sheet and checks luminance, black, white, magenta. The CPU proxy for "ceilings at least 24 m" passes (`synesthesia-scenery`, the room tests). No test proves interior luminance, or that the water, boat and 150 m ahead are visible |
| 21 flash safety | PASS\* | all 17 new `syn:*` patterns and the 9 `rideArt:*` patterns are registered and safe, and `flashSafety.ts` and `synesthesia-flash.test.ts` are byte-identical to v0.2.0. The registry limit is 2.5 Hz (the criterion says 2): the `syn:*` bold large patterns are held to 2 Hz, the `rideArt:*` ones to the registry's 2.5 (`mirrorSheen` is 1.98); faint and tiny patterns are exempt (`notes` is 10 Hz, tiny and faint). Warning-text scans cover bloom, heart, organ, rabbit, items; not grotto, mirror, thirdEye, underside, setpieces-a. No real strobe measurement (needs a browser) |
| 22 post, Mirror World | PASS\* | `synesthesia-post.test.ts` is unchanged and passes (its lens-shader equality check is a stubbed-renderer check, not a GPU compile). Mirror World: opaque, depth-tested, positive determinant, no camera child: no negative-scale mesh and no overlay. A screen flip in the rendered image needs a browser |
| 23 Solaris and Ironvale untouched | PASS\* | empty diff (layouts, scenery, tests, `tests/__snapshots__/`, `sim.golden.test.ts`); projector differential 100000 queries identical; record keys byte-identical. **`sim.golden` itself does not pass on this platform** (section 3) |
| 24 grid trap | PASS | `ride-engine-core`: 48/48 captures without the flag, 0 with it, at the four heights; synthetic course |
| 25 beat swell | PASS | full at least 0.6, flat at most 0.25, calm 4112 / 4242 / 4412 kept, on a stub, on the real water and on the sim |
| 26 multiplayer | PARTIAL | the net suite, `net.room.honest` and `net.sync.e2e` (the Synesthesia case: E then F, a lap-2 catastrophe, branch / laps / catastrophe / broken props agree) pass. `mp-smoke --ride` protocol-only: 9/9 PASS on 127.0.0.1, none on 4173 or 24565. With browsers the first 17 stages pass (boot, lobby, join, drop-reconnect, ready) but **`race-load` and everything after it did not run** (section 4) |
| 27 record key | PASS | `synesthesia@2:<mode>`, old record untouched and not read, Solaris/Ironvale keys unchanged |
| 28 typecheck, test, build | PARTIAL | typecheck, typecheck:server and build green; `tracks-budget` passes (median draws 65 extreme / 59-64 others, at most 477k triangles; scenery draws only, zero headroom at extreme). `npm test` as one command **exits 1 on Linux only because of `sim.golden`**. No frame-rate benchmark was run |

## 3. `sim.golden` fails on Linux, and it is not the ride

`tests/sim.golden.test.ts` has 6 tests; 5 fail here: test track arcade/slalom/gauntlet, Solaris Cove arcade, Ironvale Spillway arcade.
The recorded snapshot was made on Windows and these simulations are chaotic, so another platform's floating point gives another
trace. Proof that it is the platform and not this branch:

1. The same 5 tests fail the same way on an untouched checkout of **v0.2.0** in this container.
2. In a scratch git worktree (not in the repo, removed afterwards) I recorded v0.2.0's own traces on Linux (`-u`, only there) and
   ran this branch's code (`98b4ae8`; the later commit only adds a dev script and docs) against that snapshot: **6/6 pass**. So this branch plays Solaris, Ironvale and the test track
   exactly as v0.2.0 does.
3. The real `tests/__snapshots__/sim.golden.test.ts.snap` was never touched and never updated (`-u` was not run in the repo).

On the owner's Windows PC the file passes with the shipped snapshot, as in stage 4.

## 4. What the container could not do

- **No GPU.** Offscreen WebGPU readback works through SwiftShader, canvas screenshots come out black, and the stand-in harness
  (`dev/tracks-full.html`) uses a flat stand-in sea, not the trip water. Nothing here shows what the ride looks like.
- **Browser race stages of `mp-smoke`.** The multiplayer smoke gets through boot, lobby, join, drop-reconnect and ready, then the page
  throws `createBuffer failed, size (212916) is too large for the implementation when mappedAtCreation == true` while loading the
  course (60 identical errors) and `race-load` never answers. **The same error and the same stage fail on unchanged Solaris with the
  same build** (`mp-smoke --track solaris`: 15 PASS, `race-load` FAIL with the same 30 + 30 errors), so it is the software WebGPU
  adapter, not the ride. The WebGL fallback (`--webgl`) renders at 0 fps and the lobby clicks time out. Both runs are in
  the container only; run `npm run mp:smoke -- --ride` on a machine with a GPU.
- **The Melt Drop foam.** The tint is now `#ff4fd8` in `src/water/TripWaterStyle.ts` (`TRIP_WATER_HUES.foam[2]`, was amber `#ffb000`)
  and the water and trip tests pass. Whether the foam at the foot of the Melt Drop still reads pale and flat is a render of the
  real trip water and was **not seen**.
- Not checked anywhere, as listed in `STATUS.md`: the hitches of the recorded lap (up to 1.26 s near main s 3790-3990, 0.7 s near
  the start), the real frame rate of the new course, whether rivals ever drift into a secret by accident (the player's autopilot
  did on 2 of 6 seeds; the route guard now keeps rivals off every hidden route), and the visual check of everything.

## 5. Findings and changes worth knowing

- **Route-guard lap test rewritten** (`tests/ride-route-guard.test.ts`, `527fa6c`). It said an AI-driven, person-flagged boat never
  ends up on a hidden route. In 3 of 14 seeds the AI hull leaves the channel through a doorway (a person-flagged boat gets the
  window) and the cursor follows, which is correct. An AI-side attempt to keep it off the doorways did not help (the hull slides
  along the wall) and was reverted. The test now asserts what the guard is for: a rival never has its cursor on a hidden route, and
  the person-flagged boat is on one only through a doorway, on a full lap in a field of twelve.
- **Camera clearance** (`src/camera/rivalHulls.ts`, `ChaseCameraRig.setRivals`, `CAMERA.rivals`, `App.ts`) was finished by adding
  `tests/camera-rivals.test.ts` (12 tests: exact hull distance and exit direction, solid meshes only, the lens steps out and comes
  back, the rival is never moved or hidden, `setRivals(null)` is bit-identical to no rivals). Music course only.
- **Catastrophes:** both have `triggerLap` 2. The Drop arms at main s 2650 and lands 4 s later on a bar line (H opens during lap 2).
  The Bloom arms at s 4566, 300 m before the line, and lands as the leader starts lap 3 (I opens for lap 3 only). `triggerLap` counts
  from 1. An earlier note said "lap 3"; the layout doc and the contract note now say this.
- **Real lap-skip chain** is 708 m, not the 640 m of the design table (AC-19); see above.
- **Audit by reading** (three read-only audits by subagents, no code run) of what each acceptance test really asserts produced the gaps in the
  table. They were not turned into new tests: none of them is a failing criterion, each is a place where the test is weaker than the
  words.

## 6. What must still run on a machine with a GPU

```bash
npm ci && npm run build && npm run build:server
node dev/ride-gpu-check.mjs                 # AC-20: 95-station sheet, luminance of every interior against the main river (>= 0.9), black / white / magenta
node dev/ride-gpu-check.mjs --game          # AC-21 / AC-22 in the real game: the autopilot lap, sampled luminance, shots at named stations
npm run mp:smoke -- --ride                  # AC-26 browser stages (race-load ... leave)
npm test                                    # on Windows sim.golden passes with the shipped snapshot
```

Then look at, with your own eyes: `artifacts/ride-gpu/index.html` (is the water visible, the boat visible, 150 m ahead visible,
nothing drawn over the screen, no warning text); `game-at-0640.png` (the foam at the foot of the Melt Drop); the Mirror World (no screen
flip); every room's lighting; the real trip water; a lap for hitches near main s 3790-3990 and near the start; the frame rate
(`scripts/bench.mjs`, only if you want it). The script's flash check is coarse (a screenshot loop cannot see a 3 Hz flash); a real
strobe analysis needs a video of the lap. In the container the script was only run with `--no-webgpu` on one station and a few game
samples to check that it works; those numbers are not evidence.

## 7. Risks carried (unchanged from `STATUS.md`)

- Vaulted Overdrive flights with a never-empty tank at 125 kt land 422 / 620 / 726 m past the lip, past the first bend (604 m); not in a test.
- AC-08 has thin AI slack: rerun `tests/ride-ai-race.test.ts` after any item or physics change.
- A retune of the heart ramp, ledge E, the Pearl doorway or the Mirror World mouth needs the entry tests rerun (`ride-routes`, `ride-sweeps`).
- Every simulation here is chaotic across platforms; the rules in the tests are bounds, and a single race is an example.
