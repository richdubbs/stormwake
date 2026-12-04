# Course review, part 2a: Frostmaw Fjord, Kowloon Deluge, Caldera Abyss (then Synesthesia Rapids)

Branch `worktree-agent-a7155a1d67266f49c` (from `ramp-fix`). Everything below was measured in the real simulation with a human-like
pilot (`tests/support/humanPilot.ts`): 0.1 to 0.2 s reaction delay, keyboard steering (full lock either way, tapped, held at least
0.1 s), imperfect lines. There is no GPU in the container, so nothing here was looked at on screen: "drawn" means what the scenery code
builds, read from the same numbers the physics uses, not a screenshot.

Solaris, Ironvale, the test track, the ramps and `tests/sim.golden.test.ts` were not touched.

## Result in one table

| # | Course | Defect | How a player meets it | Status |
|---|--------|--------|-----------------------|--------|
| 1 | Frostmaw, Kowloon, Caldera | Hidden-route doorway window (79 to 121 m) wider than the drawn wall cut (61 m) | A boat slides through rock that is drawn solid, 10 to 30 m from the visible gap | Fixed, `2d50d89` |
| 2 | Frostmaw | An invisible stop inside the Lock Cut (route s 111-131) | 60 kt to 0 in about four ticks against nothing drawn; boat pinned in the narrow lock; reset | Fixed, `fcadb42` |
| 3 | Synesthesia | An invisible stop in the Mirror World (route s 81-96) | 26 to 60 kt lost against nothing visible; the AI pinned 5.6 s then reset; a human pinned 3.6 s, reset, timed out | Fixed, `9923789` |
| 4 | Synesthesia | Organ Pipes lose 30 kt at s 341, 17 m before the merge | A sudden 30 kt scrub at the exit of the route | Not fixed (below) |
| 5 | Synesthesia | Checkpoint clock is tight | A driver 17 to 25 % slower than the AI times out in lap 1 | Not fixed (below) |
| 6 | all | The collision passes are blind to branches (root cause of 2, 3, 4) | see 2 to 4 | Not fixed, outside my files (below) |

The three new courses otherwise played clean for a mid-skill human: no manual reset was needed in any run (arcade, slalom, gauntlet),
and every reset the audits saw was the AI's own stuck rule on defect 2.

## Commits to merge (oldest first)

| sha | what |
|-----|------|
| `2d50d89` | Doorway window and drawn gap are one range (`secretMouth.ts`), with tests that fail on drift; adds the human pilot |
| `658c8f7` | Human pilot records hard hits per lap (helper only) |
| `3c4ffb4` | Reset-spot audit and tests: every branch of the three courses has safe reset starts |
| `fcadb42` | Frostmaw: harbor floes moved off the Lock Cut's side; foreign-prop audit and tests for the three courses |
| `3840ad6` | Gated audit of the three jump-only entrances; item reach helper |
| `f1bb30a` | Item reach tests for the three courses |
| `9923789` | Synesthesia: the Mirror World column |
| `6547fba` | Jump audit no longer cancels the pilot's own jump presses (measurement only) |

## Defects fixed

### 1. Doorway window against drawn gap (`2d50d89`)

* Where: every level hidden route of the three courses (Frostmaw Lock Cut, Calving Flank, Blue Crevasse, Meltwater Veil; Kowloon
  Rain-Curtain Culvert, Market-Stall Alley, Garage Shutter, Monorail Collapse Gap; Caldera Lava Tube, Sulfur Works, Toppled Rig,
  Obsidian Vault).
* Cause: a level route's doorway window was measured from where the route's footprint leaves the channel (90 m on Frostmaw, 79 m on
  Kowloon, 90 to 121 m on Caldera), while the terrain cut a 61 m gap about where the centre line crosses the wall.
* Player: a boat could scrape through wall that was drawn solid, 4 to 27 m from the visible gap. Measured: Caldera Toppled Rig was
  enterable at s 2940-3046 against a cut of 2967-3028.
* Fix: one source of truth, `src/tracks/layouts/secretMouth.ts` (`MOUTH_REACH_M = 30`, `mouthDoorway`). The window is 30 m either side of
  the crossing; the terrain cuts (`scenery/{frostmaw,kowloon,caldera}/secrets/omit.ts`), the Caldera rock arch (`scenery/caldera/mouths.ts`)
  and the Kowloon edge markers read it from the route's doorway. Jump routes keep their old window.
* After: window = cut = 60 to 62 m on every level route.
* Tests: `tests/review-{frostmaw,kowloon,caldera}-doorways.test.ts` (helper `tests/support/doorwayGap.ts`) compare the two ranges per
  route and fail when they drift; the exact-90 m assertion of `tests/frostmaw-secrets.test.ts` now names the new rule.
* Not checked: whether a 60 m window is easy enough to hit for a human steering at speed. A human aiming for the doorway has 30 m
  either side of the crossing, which is wide for a keyboard pilot; I did not measure human aim error at the doorways, only that the
  scripted-pilot secrets tests still enter.

### 2. Frostmaw Lock Cut: an invisible wedge (`fcadb42`)

* Where: Lock Cut route s 111-131 (main s about 298-312), against the right wall.
* Cause: the harbor floe (cylinder) at main s 330 on the right wall left a gap too narrow for a hull, so the collision code treats it as
  "squeezing the wall" and attaches a 45 degree deflector wedge reaching up to about 20 m, further than the rock. The Lock Cut's channel
  runs beside that wall, so the wedge is inside the route, and the collision passes do not look at branches.
* Player: 60 kt to 0 in about four ticks against nothing drawn, boat pinned in the narrow lock channel.
* Evidence: human-led Frostmaw, seed 1 (before): 1 reset and 5 stuck events (laps 2 and 3, 1.6 to 4.2 s each, reset at lap 3, t = 221 s).
  After, seeds 1 to 6: 0 resets, 0 stuck. The regression test fails without the fix (59.9 kt lost at route s 114-130).
* Fix: the floes at main s 330 and 470 on the right wall moved to s 350 and 425 on the left wall (`frostmaw/items.ts`), clear of the
  reserved places that `tests/frostmaw-layout.test.ts` keeps (harbor mouth and rejoin, 30 m off 120-330 and 440-549).
* Tests: `tests/review-frostmaw-foreign-props.test.ts` (and the same for Kowloon and Caldera) use `tests/support/foreignProps.ts`: it
  drives a boat along every branch, three lanes, every 4 m, once with the other branches' cylinders and gates in place and once with
  none, and expects no difference (checked at least 5000 probes per course). Frostmaw's file also pins the new floe sides.

### 3. Synesthesia Mirror World (`9923789`)

* Where: The Mirror World (secret G, branch 7), route s 81-96, lane u = -6.
* Cause: the route flies over the tomb corridor with its water at y = 28 to 29 m. The 24 m column at main s 3595 (u 18.8) tops out at
  y = 28.6 m: its top, and the deflector wedge it carries for squeezing the main's wall, reach the hull height band, 5 m off the route's line.
* Player: 26, 40, 60, 60 kt lost at route s 81, 86, 91, 96, against nothing visible from the route.
* Evidence (arcade, valkyrie, no rivals): the AI, seed 1: 1 reset at lap 1 b7@3100, stuck 5.6 s, 257.4 s. An analog-steering human, seed 2:
  reset, 3 stuck events (1.5 to 3.6 s), TIMEOUT at lap 2. After: both finish, 0 resets, 0 stuck, AI 245.8 s (12 s faster).
* Fix: that one column is 22 m (`src/tracks/layouts/ride/items.ts`), the top 2 m under the deck. With a 22 m column the four hits vanish
  (verified by the audit before committing).
* Test: `tests/review-synesthesia-mirror-world.test.ts`, the same differential audit restricted to branch 7. It failed with exactly those
  four hits before the change.
* Caveat: the column is drawn from its `height`, so the one column is now 2 m lower than its five neighbours. I could not look at it; if
  the owner wants it flush, the alternative is to raise the Mirror World's deck there by about 1.5 m.
* Scope note: `ride/items.ts` is not on the list of files I was given for the three courses; I edited it because the defect is a stuck
  spot the AI itself hits, and the change is one number. The Synesthesia tests I could find that touch it all pass (listed below).

## Defects found, not fixed

### 4. Synesthesia Organ Pipes (branch 8), route s 341

A boat in the right half of the route (u = -6) loses 30 kt at route s 341, 17 m before the route rejoins the main at s 3760. Cause: the
squeeze wedge of the main-loop column at s 3750, u -18.9. It is at the same height as the route, so shortening the column does not help;
it needs the column moved (it is a 24 m column 10 m before the merge; past s 3760 it would be inside the 150 m tomb corridor, which ends
at 3789) or the engine fix below. No stuck event was seen there (the AI and human runs finished the route), so I left it.

### 5. Synesthesia checkpoint clock is tight

Starting time 28 s, seven checkpoints of +13 or +14 s (95 s a lap) for a 4866 m lap. Break-even for the whole lap is a driver 17 % slower
than the AI, against 35 to 54 % on the three new courses. The AI itself spends more than the bonus on three segments (Skywhale Gate
-15 %, Crypt Gate -8 %, Corkscrew Gate -1 %).

| hands (same pilot on all four courses, no rivals, seeds 1-3) | Frostmaw | Kowloon | Caldera | Synesthesia |
|---|---|---|---|---|
| AI lap, s | 80-83 | 85 | 78-80 | 82-86 |
| AI lowest clock, s | 15.8 | 14.3-14.4 | 17.4-17.5 | 10.0-15.2 |
| human 0.1 s delay: laps slower than the AI | +14 to +17 % | +18 to +20 % | +16 to +20 % | +8 to +15 % |
| ... lowest clock, s | 12.8-12.9 | 12.6-13.3 | 11.7-15.1 | 4.6-7.3 |
| human 0.2 s delay: laps slower than the AI | +19 to +23 % | +27 to +32 % | +25 to +27 % | +17 % (seed 3, which ran two laps before the clock ended) |
| ... lowest clock, s | 10.8-12.5 | 4.0-10.7 | 10.2-14.0 | 0 (timed out 3 of 3: lap 1 twice, lap 3 once) |

A 10 to 15 % slower driver survives Synesthesia with 5 to 7 s of clock; 20 % slower does not. The Rabbit Hole, 53 m longer than the
stretch it replaces (as its design table says), costs a human about 4 s and is entered by chance by that pilot, so a "lucky" secret can
end the race. A fix would be a few more seconds of starting time or bonus; I did not change it because it is the owner's balance and
Synesthesia comes after the three courses.

### 6. Root cause of 2, 3, 4: the collision passes are blind to branches

`CollisionSystem.obstaclePass` (its squeeze deflector wedge and `defReach` of about 20 m), the destructible pass, the gate pass and the
solid ramp sides all work in world space and never ask which branch a prop or a boat belongs to. Two branches that pass within a wedge's
reach feel each other's props. The correct fix is a branch check in the squeeze wedge (a prop only squeezes the wall of its own branch's
channel); it is in `src/physics/CollisionSystem.ts`, which I was not to edit and which can move the golden snapshot. The data fixes above
are guarded by the foreign-prop audit; a new prop placed beside a branch will be caught there, not before.

Of the three new courses, only the Lock Cut was hit. Destructibles, hazards and ramps of other branches were also audited: the hits
left are breakables standing across a route mouth by design (a false wall's panel); I did not look at each of them one by one.

## Measurements

### Resets and stuck spots (item 1, 2)

* Human-like laps, arcade (3 seeds, 2 to 3 hulls), slalom (3 seeds), gauntlet (30 laps per hull, three hulls) on each course: all finished,
  0 manual resets. Stuck events over 1.5 s: Caldera gauntlet 1, Frostmaw 0, Kowloon 12 (2, 8 and 2 over the three hulls).
* The Kowloon ones are at main s 915-926 (the Atrium masonry panel) and 2743-2754 (the Alley barricade): the AI's planner brakes before a
  breakable and my keyboard wrapper brakes all or nothing; a human drives through (cost: 30 % speed). Not a defect.
* Reset placement (`tests/support/resetSpots.ts`, `tests/review-*-resets.test.ts`): a boat put back at every 6 m of every branch, before
  and after the catastrophe has landed, at the speed `resetBoat` uses (25 kt), is never inside a wall or under a roof; it loses more than
  a scrape of speed only in front of a gate (20 to 25 kt) and in front of a berg or a mine, which are in the line by design. Checked 900
  to 1000+ spots per course, Caldera also in gauntlet.

### Checkpoint clock (item 3)

| | Frostmaw | Kowloon | Caldera |
|---|---|---|---|
| starting time, s | 27 | 28 | 30 |
| checkpoints per lap, bonus each | 7 x 16 | 8 x 14 | 9 x 14 |
| bonus per lap against the AI lap | 112 s for 81 s | 112 s for 85 s | 126 s for 79 s |
| whole-lap break-even (driver slower than the AI) | 39 % | 35 % | 54 % |
| tightest segment, the AI's own margin | Skerry Bay +19 % | Container Harbor -22 % (the AI overspends) | Magma Tube -2 % |

For the three new courses a mid-skill driver 10 to 15 % slower than the AI keeps 10 to 15 s of clock at the tightest point, and the
break-even is about 25 to 30 % slower once the uneven segments are counted. Starting times and bonuses are sensible. Caldera
`Magma Falls Plateau` is 193 m after `Lava Falls Climb` and pays +14 s for about 2 to 3 s of driving: a free 14 s, a balance note, not a bug.

The arcade par (193, 209, 195 s) is 20 to 25 % under the AI's own three-lap time (245 to 257 s). In arcade it only feeds the HUD par line
(the medal goes by position), so I left it.

### Catastrophes (item 4), human leader, four seeds, valkyrie, no rivals (the player is the leader that arms them)

| | Frostmaw: Glacier Calving | Kowloon: Monorail Collapse | Caldera: Geothermal Rig Collapse |
|---|---|---|---|
| designed | lap 2, s 1120, impact 3.2 s later | lap 3, s 4440, impact 2.7 s later | lap 2, s 2614, impact 3.0 s later |
| triggered | lap 2, 126 to 134 s | lap 3, 313 to 328 s | lap 2, 151 to 154 s |
| player at impact | 65 to 151 m from the splash, 107 to 126 kt | 122 to 160 m, 135 to 161 kt | 157 to 202 m, 114 to 147 kt |
| slowest speed in the next 8 s | 104, 89, 95, 18 kt | 39, 84, 67, 59 kt | 114 to 129 kt (no effect) |
| resets, stuck | 0, 0 | 0, 0 | 0, 0 |

They all trigger at the designed lap and progress, and the impact lands near a human-paced leader. The new hazards and the new route
(Caldera's Toppled Rig, the railcar ramps after the collapse) are in the world when the foreign-prop and reset audits run (they land all
catastrophes first) and add no unexplained stop. Frostmaw seed 4 dropped from 126 to 18 kt 6.6 s after the impact and finished with
no reset or stuck; I did not trace what it hit (a calved berg in the channel is the likely, designed, answer).

### Hidden routes (item 5)

Accidental entries by the unguided human, gauntlet, 30 laps per hull (valkyrie, kraken, sunrunner):

| Route | Entries |
|---|---|
| Frostmaw Meltwater Veil | 14, 19, 17 of 30 (the route leaves the outside of the first cascade hairpin: a human falls in about every other lap) |
| Frostmaw Lock Cut | 0 in the gauntlet sweep; entered in several 3-lap arcade runs (its gate is timed) |
| Frostmaw Calving Flank, Blue Crevasse | 0 in the gauntlet sweep (the Flank opens only after the lap-2 calving) |
| Kowloon Atrium Skylight (jump) | 5, 11, 6 |
| Kowloon Market-Stall Alley | 3, 5, 4 |
| Kowloon Rain-Curtain Culvert | 3, 2, 2 |
| Kowloon Garage Shutter, Monorail Collapse Gap | 0 (the Gap opens only after the lap-3 collapse) |
| Caldera Geyser Ledge (jump) | 1, 2, 0 |
| other Caldera routes (Lava Tube, Sulfur Works, Toppled Rig, Obsidian Vault) | 0 of 90 laps |

The Meltwater Veil is found by accident far more often than a "secret" suggests; that is a design observation. With the window now
equal to the drawn gap (defect 1), a pilot who sees the gap and steers into it enters. The doorway tests plus the existing
`*-secrets.test.ts` (scripted pilots) pass.

### Jump-only entrances (reported to the lead; no ramp changed)

`tests/review-jump-secrets.audit.test.ts` (set `REVIEW_AUDIT=1`; `REVIEW_TRACKS`, `REVIEW_BOATS`, `REVIEW_SPEEDS`): the main loop
is driven at the feeder ramp at a fixed speed, the lane moved off the ramp's own lane a metre at a time (offset in m, + right).

* Frostmaw Ice-Bridge Vault (ramp s 3284, u -18, 22 m wide, 3.4 m high): needs a Surge Vault jump press. At 70 and 95 kt every lane from
  -8 to +8 m enters if the press is in a window about 25 to 45 m long around the ramp (at 70 kt: from 25 m before the ramp's centre to
  0 to 20 m after it; at 95 kt, from 15 to 20 m before to 5 to 10 m after): half a second at 95 kt. At 120 and 140 kt no lane and no
  press enters, for all three hulls. A human at full speed does not get in; they must be at 95 kt or under, in the lane, and press.
* Kowloon Atrium Skylight (ramp s 764, u 14, 12 m wide, 4.9 m high): at 70 and 95 kt every lane within 8 m enters (valkyrie at 70 kt
  not at -8). At 120 kt only the lanes left of about +2 to +3 m enter, at 140 kt left of about +1 to +2 m.
* Caldera Geyser Ledge (ramp s 1540, u 20, 14 m wide, 5.2 m high): at 95 to 140 kt the lanes -7 to +8 m enter for all three hulls
  (barracuda from -6, one lane short on the left). At 70 kt only barracuda (-5 to +2, +7, +8) and spectre (mostly) get on; valkyrie only
  at -4, -3 and +8, so the ledge needs 95 kt.
* Note: `3840ad6` printed a Caldera table with its middle lanes failing at every speed. That was my audit forcing the jump input off every
  tick (it cancelled the pilot's own press). Fixed in `6547fba`; ignore the earlier table.
* All feeder ramps stand 3 to 50 m off the line my pilot takes naturally, so entering is a lane choice, not luck, except the Atrium
  (17 to 37 % of laps by chance).

### Items, rings, lap and finish (item 6)

* `tests/support/itemReach.ts` and `tests/review-{frostmaw,kowloon,caldera}-items.test.ts`: 111, 112 and 102 pickups and rings; none
  inside a prop, none outside the channel, no ring through a wall. One allowed: the Kowloon blue pickup at main s 3480 lies on the rear
  face of the container raft at s 3478; it is the reward for smashing the raft. Synesthesia: 0 problems (not pinned by a test).
* Lap and finish detection: all runs finished three laps (arcade) or one lap, with the lap count and finish line as designed; no
  wrong-way trap, no gate that never opened was seen. The Lock Cut gate (route s 64, period 7 s, open 55 %) is 24 m after the entry, so a
  boat at 148 kt has about 0.3 s of warning and a closed gate costs about 3 s. A design note.
* Documentation and data mismatch, not fixed: `FROST_SECRET_SPOTS` says the harbor mouth is on side -1, but the Lock Cut runs on side +1
  (`frostmaw/routes.ts`), so `scenery/frostmaw/harbor.ts` `blocked()` keeps dressing off the left bank and dresses the right bank, the
  Lock Cut's side. I could not see what that looks like.

### Championship and the solo rounds

Rounds: novice has Frostmaw gauntlet and Kowloon slalom; pro has Kowloon gauntlet and Caldera slalom; expert has Frostmaw gauntlet,
Kowloon slalom and Caldera gauntlet. A solo round scores only with a medal (`Championship.soloOrder`: without one the player ranks
behind every synthesized rival).

| gauntlet par (gold, silver, bronze), s | AI | human 0.1 s delay | human 0.2 s delay |
|---|---|---|---|
| Frostmaw 74, 84, 94 | 83.7 | 93.5 (bronze) | 98.5 (none) |
| Kowloon 85, 96, 107 | 96.4 (bronze) | 111.2 (none) | 121.9 (none) |
| Caldera 79, 88, 99 | 89.3 (bronze) | 100.0 (none) | 110.1 (none) |

Bronze is the AI's time plus about 11 %. A human 12 to 18 % slower than the AI scores nothing in two of the three gauntlets. That is the
par rule, not a defect, but the owner may want it wider. The slalom pars (73-91, 78-98, 71-90 s) I cannot judge: a missed ring costs 2.5 s
and my pilot does not chase rings (AI 112 to 124 s, humans 131 to 160 s), so the numbers say nothing about a player who steers for rings.

## What I did NOT check

* Anything on screen (no GPU): the drawn gap, the Synesthesia column's new height, the Frostmaw harbor dressing, calving and collapse visuals.
* A human who chases rings, uses boost deliberately, or plays the slalom for a medal. My pilot follows the AI's own line with human hands;
  boost and rings follow the AI's decisions.
* Network play, phone controls (part 2b) and the HUD.
* Whether the 60 m doorway window is easy enough for a human's aim (defect 1), or whether the Meltwater Veil's 50 % accidental entry is
  intended.
* The b0 s3080 reset spot on Synesthesia (collide:wall, about -16 kt) and every Synesthesia route other than the Mirror World and Organ
  Pipes.
* The 18 kt drop on Frostmaw seed 4 after the calving impact.
* The whole test suite (shared cores) and `tests/sim.golden.test.ts`.

## Tests run

New: `tests/review-{frostmaw,kowloon,caldera}-{doorways,foreign-props,items,resets}.test.ts` and
`tests/review-synesthesia-mirror-world.test.ts`. Gated measurements (skipped unless `REVIEW_AUDIT=1`): `review-lap.audit.test.ts`,
`review-jump-secrets.audit.test.ts`. Helpers: `tests/support/{humanPilot,doorwayGap,foreignProps,resetSpots,itemReach}.ts`.

Passing after all changes: the 12 review tests for the three courses and the three `*-layout` and `*-secrets` files (18 files, 174 tests);
the three `*-scenery`, `*-playable` and `*-ai-race` files (9 files, 141 tests); and for the Synesthesia column: `ride-items`, `ride-main`,
`ride-routes`, `ride-route-guard`, `ride-ai-secrets`, `ride-ai-race`, `ride-sweeps`, `ride-discovery`, `ride-stage3-integration`,
`ride-interior-mirror`, `synesthesia-layout`, `synesthesia-props`, `synesthesia-sim`, `synesthesia-scenery`, `tracks-layout`,
`tracks-props`, `tracks-floating` (17 files, 582 tests). `npx tsc --noEmit` is clean.

## For the ramp lead

* Jump entrances, as measured above. Vault: needs a press and at most 95 kt; Atrium: any lane at 95 kt and under, left of +2 m above
  that; Ledge: 95 kt and up over -7 to +8 m. No ramp was touched.
* Merge overlap: I edited `src/tracks/layouts/frostmaw/items.ts` (the OBSTACLE_TABLE rows for the harbor floes) and
  `tests/frostmaw-secrets.test.ts` (the 90 m assertion). If you changed either, expect a small textual conflict.
* The branch-blind collision passes (defect 6) include the solid sides of tall ramps (`rampSidePass`) as well as cylinders. My foreign-prop
  scan with `kinds: ['ramps']` found no foreign ramp effect on the three courses.
* The Caldera Ledge and the Atrium work only at higher speed; at 70 kt valkyrie nearly never lands the Ledge.
