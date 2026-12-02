# Stage 2: the three courses are open (catalog, budgets, flash safety, shared tests, offscreen shader check)

Branch `more-tracks`. Stage 2 opened FROSTMAW FJORD, KOWLOON DELUGE and CALDERA ABYSS to players and brought the shared suites back to green.
No GPU was available: nothing here says how anything LOOKS. The list of what was not seen is at the end and again in `CLOUD-REPORT.md`.

## What was done

* Catalog (`src/tracks/trackCatalog.ts`): `playable: true` for the three, par times from scripted runs: Frostmaw '3:13', Kowloon '3:29',
  Caldera '3:15' (solo pars come from the AI pilot's race, not from a human playtest). Because all three are now playable, the
  championship widens by itself to `FULL_ITINERARIES` (novice 5, pro 7, expert 9 rounds; `tests/uiBoatSelect.test.ts` derives its
  expectation from `ITINERARIES`). Track select, records and medals, NEXT TRACK cycling, boat select and the online lobby already
  read the catalog flag; `TRACK_IDS` (net wire order) has the three ids at the end, and the room's allowances are derived from each
  layout.
* Per-course budget entries (`tests/tracks-budget.test.ts`): `FROSTMAW_LIMITS`, `KOWLOON_LIMITS`, `CALDERA_LIMITS` are the measured
  numbers plus about 10 percent; `NEW_COURSE_LIMITS` stays as the product ceiling and a new test holds each entry under it.
  Measured whole course (kit chunks / meshes / triangles / draws median-p95 / view triangles):

  | quality | Frostmaw | Kowloon | Caldera |
  |---|---|---|---|
  | extreme | 44 / 240 / 556k / 65-96 | 36 / 265 / 684k / 59-118 | 29 / 214 / 580k / 57-80 |
  | ultra | 44 / 245 / 556k / 56-86 | 37 / 269 / 684k / 49-87 | 32 / 220 / 580k / 49-64 |
  | high | 44 / 245 / 469k / 56-86 | 37 / 269 / 595k / 49-87 | 30 / 218 / 500k / 49-63 |
  | medium | 120 / 323 / 319k / 53-81 | 95 / 327 / 429k / 51-89 | 112 / 300 / 358k / 48-62 |
  | low | 100 / 303 / 280k / 47-66 | 93 / 329 / 355k / 44-74 | 97 / 299 / 314k / 40-56 |

  Kowloon's mesh count at extreme, ultra and high (265 to 269) is above the 260 product ceiling; the entry allows up to 300 and the
  reason is written beside it: about 130 shared breakable, ramp and obstacle meshes of the five routes and the monorail collapse.
  Triangles and draws are under the ceiling everywhere. These are counts, not frame times: nothing was timed.
* Flash safety (the owner's rule: pulsing is fine, strobing is not; `src/core/flashSafety.ts`, `STROBE_MAX_HZ` about 2.78):
  * Storm lightning of Kowloon and Caldera is flash-safe: `environment.lightningSafe`, `LightningDirector.setSafe` (one or two strokes
    at least 0.43 s apart, a 0.11 s swell instead of an instant flash, a slower release). Ironvale keeps its old lightning; a test
    (`tests/lightning-safe.test.ts`, 60 seeds) holds both.
  * Shared files that touch Solaris and Ironvale too (visual only, no physics, no layout): the gate amber strobe went from 4 to 2.5 Hz
    (`scenery/dynamic/gates.ts`), the start-gantry strobe from 7 to about 2.4 flashes a second (`startGantry.ts`), the burning-ramp
    flicker from about 3 to 1.8 Hz (`ramps.ts`).
* Shared changes that only a new course uses: `TunnelStyle.clearAir` and the matching FaceIndex `airTop` cull (Frostmaw's exit canyon
  ran a cliff through its cave roof); `Flyover` dives under a stacked surface (`underNeed`) so the menu fly-by camera does not pop at a
  hall or cave portal (Kowloon, Frostmaw). Both are off or a no-op for the older courses.
* Shared tests made to judge any course by the same rules: `tests/tracks-water.test.ts` (junction rule for courses with hidden
  routes), `tests/tracks-terrain.test.ts` (a route that starts beside a main-line hall is excused for its first and last 80 m),
  `tests/net.sync.e2e.test.ts` (Kowloon's catastrophe needs lap 3, so its online race runs 3 laps and expects 8 finishers in the
  15 s grace; the other two keep 2 laps and 10), `tests/uiBoatSelect.test.ts`, `tests/frostmaw-layout.test.ts`,
  `tests/frostmaw-budget.test.ts` (whole-course mesh count).
* Course fixes found at integration: Frostmaw cavern depth keys and a 13 m roof; Kowloon's first monorail wreck moved from s 4760 to
  s 4776 (it overlapped a pier pylon).

## What was run, and the result

| check | result |
|---|---|
| `npm run typecheck`, `npm run typecheck:server`, `npm run build` | clean |
| `npm run build:server` then `node scripts/mp-smoke.mjs --track <id> --protocol-only` for each of the three | pass (the protocol and room, not a browser) |
| full suite `CI=1 npx vitest run --exclude '**/.claude/**' --exclude '**/node_modules/**'` | everything passes except the 5 `tests/sim.golden.test.ts` cases that were already known to fail on Linux before this work (the brief's own note; the golden test and snapshot are unchanged) |
| `tests/uiBoatSelect.test.ts`, `tests/net.sync.e2e.test.ts` after their last fix | 22 and 13 pass |
| protected paths (Solaris, Ironvale and Synesthesia layout, scenery and tests, golden test and snapshot) against `origin/synesthesia-ride` | empty diff |
| `node --check dev/frostmaw-gpu-check.mjs`, `dev/kowloon-gpu-check.mjs`, `dev/caldera-gpu-check.mjs` | clean |

## Offscreen WebGPU check (SwiftShader, no GPU)

`dev/tracks-gpucheck.mjs` renders the real course runtime (terrain, markers, sky, secret interiors) through real WebGPU on a software
adapter into a render target and reads it back: 31 stations over the three courses, 0 shader or pipeline errors. Mean luminance
0.20 to 0.48, no magenta, black share at most 0.089. What that proves: the WGSL compiles and the output is not blank or broken.
What it does NOT prove: the harness uses a flat stand-in sea (so where the channel water is raised the seabed shows and the water is
not evidenced), no post chain, no boat, no HUD. Whether any frame looks good, readable or fair is NOT VERIFIED.

## NOT VERIFIED (nothing was seen: there is no GPU)

Every look and every frame time, as in `STAGE-1.md`, plus: whether the lowered lightning, gates and gantry still read as lightning,
alarm and start light; the real water over the cave, culvert and hall floors; the 3 m menu fly-by on a real display.

## Left for stage 3

Final full-suite and protected-path re-run, `CLOUD-REPORT.md` with, per course, what passed, what failed, what was not checked and what
must still run on a local GPU.
