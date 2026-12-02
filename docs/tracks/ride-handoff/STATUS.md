# Synesthesia ride rebuild: status and handoff

Written 2026-12-01 about 21:10 local, when the work moved from the owner's PC to a cloud session.

**Update 2026-12-02: the cloud session has run the "To do" list below. Read `CLOUD-REPORT.md` (same folder) first: what passed, what failed, what was not checked, and what must still run on a local GPU.**

## What the owner wants (their words)

"the synesthesia track is underwhelming, the effects and stuff are good but the track itself is just a bunch of straight aways, i like having all the secret shortcuts and stuff and this has basically none. you made a real race track instead of a "theme park ride" with hidden things to uncover."

So: keep the effects; make the course a theme-park ride with many hidden routes. Standing rules from the owner: pulsing is fine, strobing is not; no screen overlay or filter of any kind; the psychedelia lives in world surfaces; the game must be clearly visible; no warning text about the visuals. Solaris Cove and Ironvale Spillway must not change at all (their layout and scenery files stay identical, `tests/sim.golden.test.ts` passes without being re-recorded). Do not ask the owner questions; take the most sensible step and report.

## Where things are

- Branch `synesthesia-ride`, cut from the released v0.2.0 (commit 330b18b on main). v0.2.0 is already published; this work is NOT authorised for publishing.
- The plan: `docs/tracks/synesthesia-ride-design.md` (full design with appendices) and `docs/tracks/ride-handoff/ride-design.json` (key `final`: `buildParts` = 25 build parts, `acceptanceCriteria` = AC-01 to AC-28, `secrets`, `risks`).
- Engine report: `docs/tracks/ride-handoff/ENGINE.md` (what the track engine can and cannot do).
- Every agent report so far: `docs/tracks/ride-handoff/build-stage-reports.json` (parts 1 to 24 and the four stage integrators), `polish-look.json`, `preview-report.json` (a recorded lap and stills of all nine secret rooms, with problems seen). Paths inside these reports that look like `<repo>`, `<scratch>`, `<home>` are local paths on the owner's PC, now removed.

## Done (stages 1 to 4)

Engine core (projector fix, one-sided doorways, gate phases, secret flag, discovery, record key, net allowances), the new main loop (lap 4866 m), nine hidden routes (A Rabbit Hole, B Lava Lamp Grotto, C Third Eye, D Mobius Underside, E Heart Chamber, F Pearl, G Mirror World, H Organ Pipes lap 2+, I Lotus Crown lap 3), items, the re-anchored effects, all nine secret rooms and the main-line set pieces, the sweeps and tuning, and multiplayer checks. The stage 4 integrator reported: both type checks clean, every test file green, AC-07 to AC-13 and AC-26 pass, loopback smoke 27 of 27, `sim.golden` passes unchanged, Solaris and Ironvale files have an empty git diff.

After that, two polish agents edited the tree and were stopped when the work moved:
- polish-look (finished): `interiors/tells.ts` (visible clues for A, D, E, F) and `kit.buildRails` (painted rails replacing beige parapet planks). Type check clean, 21 test files pass.
- polish-camera (STOPPED MID-WAY, may be incomplete): camera rival-hull clearance in `src/camera/rivalHulls.ts`, `src/camera/tuning.ts`, `src/camera/ChaseCameraRig.ts` and `src/app/App.ts`. First check that these compile and their tests pass; finish the job (the chase camera must never end up inside a rival boat's hull on this course, without rivals popping in and out) or revert it cleanly.

## To do, in this order

1. Check out the branch, `npm ci`, run `npm run typecheck` and `npm run typecheck:server`, then the full test suite (`CI=1 npx vitest run`, never `-u`). Fix anything red. The tree was committed mid-edit. These tests have never been run on Linux: fix any path or letter-case problems.
2. Mud patch in the Organ Pipes (and flecks beside the organ ramp): in `src/water/TripWaterStyle.ts` change `TRIP_WATER_HUES.foam[2]` from `'#ffb000'` to `'#ff4fd8'`; rerun the water and trip tests. The same foam also looks pale and flat at the foot of the Melt Drop: look at it.
3. Finish the camera work above.
4. Stage 5 (build part 25 in the plan): rewrite `docs/tracks/synesthesia-layout.md` for the new course. Record, as the stage 4 integrator asked, that AC-12 is fitted at u +2.5 / h 82 and its 70% holds for the steady pilot (46 of 48 vaulted, 0 of 432 un-vaulted) but not for the design pilot, and that AC-11's 430 m / 520 m limits hold for the design (wobble) pilot only. Add flash-registry cases for the grotto's lavaBlobs, roomRibs and notes patterns. Add the `docs/contract-changes` notes the plan lists.
5. Acceptance: measure AC-01 to AC-28 (plan in `ride-design.json`) for real and report pass, fail or not-run for each. A cloud session has no GPU: the screenshot sheet (AC-20) and the browser parts of AC-21 and AC-22 cannot be run there. Leave a script that does them and list them clearly as "needs a local GPU", do not claim them.
6. Fix failures at their root (up to two rounds), re-run what failed, and keep `tests/sim.golden.test.ts` green with no snapshot change.
7. Known risks to keep in mind (from the stage 4 report): vaulted flights with Overdrive on a full tank can land 726 m past the lip, a wall scrape in the first bend; AC-08 AI time slack is thin (seed 1 best was 249 s against a 250 s limit), so rerun `tests/ride-ai-race.test.ts` after any change to items or physics; any retune of the heart ramp, ledge E, the Pearl doorway or the Mirror World mouth needs the entry tests rerun.

Also open, needing a local GPU later: hitches in the recorded lap (up to 1.26 s near main s 3790 to 3990, 0.7 s near the start), the real frame rate of the new course, whether rivals ever drift into a secret by accident (the player's autopilot did on 2 of 6 seeds), and the visual check of everything.

## Rules

- Work and push only on branch `synesthesia-ride`. Never push to `main`, never create a tag or release, never open a pull request into `main`, never publish anything.
- Commit in small steps with clear messages and push the branch often.
- Do not run frame-rate benchmarks. Install nothing beyond `npm ci`.
- Say plainly what was not checked.
