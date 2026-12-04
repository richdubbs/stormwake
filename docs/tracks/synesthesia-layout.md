# SYNESTHESIA RAPIDS: layout reference (track 6, the theme-park ride)

Rewritten for the ride rebuild (branch `synesthesia-ride`, from v0.2.0). The v0.2.0 course, a 5160 m loop of long straights, is
gone: the owner called it "just a bunch of straight aways" with "basically no" secret shortcuts. This course is a theme-park ride with
nine hidden routes. The full design and its reasoning are `docs/tracks/synesthesia-ride-design.md`; the plan, acceptance criteria and
risks are `docs/tracks/ride-handoff/ride-design.json` (key `final`); what the engine can express is
`docs/tracks/ride-handoff/ENGINE.md`; the shared-file changes are `docs/contract-changes/synesthesia-ride.md`; the cloud acceptance
run is `docs/tracks/ride-handoff/CLOUD-REPORT.md`.

Authoring files: `src/tracks/layouts/synesthesia.ts` (`createSynesthesiaLayout()`, the assembly) and `src/tracks/layouts/ride/`
(`main.ts` the loop, `routes.ts` and `routeBuild.ts` the nine routes, `items.ts` pickups, rings, ramps and the rest, `landmarks.ts`
the named places everything else is anchored to). Distances are real main-spline arc length `s` in metres, `u` is + right of travel,
heading 0 is north (-Z) and + turns left. The lap is **4865.6 m** (the catalogue shows 4866), 3 laps.

Tests: `tests/ride-main.test.ts` (AC-01 to AC-06), `ride-items.test.ts`, `ride-routes.test.ts` (nine routes, AC-14 to AC-17),
`ride-engine-core.test.ts` (projector, doorway, gate phase, AC-17, AC-23, AC-24), `ride-discovery.test.ts` (AC-18, AC-27),
`ride-sweeps.test.ts` (AC-11 to AC-13), `ride-ai-race.test.ts` and `ride-ai-secrets.test.ts` (AC-07 to AC-10),
`ride-net-allowances.test.ts`, `net.room.honest.test.ts`, `net.sync.e2e.test.ts` (AC-19, AC-26), one file per interior
(`ride-interior-*.test.ts`) and per set piece (`ride-setpieces-*.test.ts`), `synesthesia-layout.test.ts`, `synesthesia-flash.test.ts`
and `synesthesia-scenery.test.ts` (AC-21), `synesthesia-post.test.ts` (AC-22), `tracks-budget.test.ts` (AC-28).

## 1. The ride

Fourteen rides, one after the other; each starts where the last ends and the last ends at the lap length
(`RIDE_RIDES` in `landmarks.ts`). Almost no plain straight is left: the one long run is the superjump chain (822 m, s 4188 on to the
line and across it) and the next two are the Melt Drop (86 m) and the tomb corridor (140 m).

| # | ride | s | what happens |
| --: | :-- | :-- | :-- |
| 1 | Splashdown Lagoon | 0-150 | release. Lotus arch over the grid, the sky river 51 m overhead, the ten-petal counter lotus on the left |
| 2 | Lotus Lift | 150-569 | anticipation: L90 R145 then L90 R120, climbing 0 to 36 m on vortex jets (s 207-540), petals closing overhead |
| 3 | Melt Drop | 569-661 | a 19 deg plunge, 33 m to 14 m, into a running tie-dye flume; soft landing zone |
| 4 | Tie-Dye Half-Pipe | 661-1000 | flow: R30 L60 R60 L30, banked to 22 deg, skirts curling over above 24 m |
| 5 | Jellyfish Corkscrew | 1000-1756 | the long build: L540 at R80 around a giant jellyfish, 12 m up to 54 m, updraft jets (s 1061-1529); passes over the half-pipe and over itself |
| 6 | Mobius Sky Ribbon | 1756-2029 | the vista: an S at R140 over the whole park, y 54-58 |
| 7 | Skywhale Coaster | 2029-2601 | sky hills: two 90 deg turns at R130 and an S; whales fly by and turn to face the boat |
| 8 | Swallowed | 2601-2841 | the jaws, a ribbed gullet, then a 76 m wide belly with a beating heart ramp; y 48 down to 38 |
| 9 | Blowhole and Rose Window | 2841-2877 | out of the blowhole and through a 72 m rose window |
| 10 | Organ Nave | 2877-3038 | live-spectrum monoliths, the organ ramp, The Drop speakers |
| 11 | Bell Tower Helix | 3038-3529 | vertigo: L360 at R78, 30 m down to 5 m, ending 22.6 m under its own entry |
| 12 | Sunken Crypt and Tomb Corridor | 3529-3789 | quiet: an S at R90, then a 140 m column corridor |
| 13 | Kaleidoscope Vortex | 3789-4188 | R180 at R127 inside the tube shell (radius 40, axis +8 m), rising 4 m to 15 m |
| 14 | Ego-Death Superjump | 4188-4866 | the light-waterfall climb to the Ego Lip (s 4412), the flight through the mandala hoops, the splash |

Main line measured from the built spline every 2 m (the layout tests hold these; the minimum radius is the tracks-layout formula's):

| ride | y at start / end (min-max) | half width | bank max | walls |
| :-- | :-- | :-- | --: | :-- |
| Splashdown Lagoon | 0 / 0 | 30-40 | 0 | soft |
| Lotus Lift | 0 / 33 (0-36) | 26-30 | 12 | soft, hard |
| Melt Drop | 33 / 14 | 25-26 | 0 | hard |
| Tie-Dye Half-Pipe | 14 / 12 | 24-25 | 22 | hard |
| Jellyfish Corkscrew | 12 / 54 | 24-26 | 22 | hard |
| Mobius Sky Ribbon | 54 / 55 (54-58) | 26-29 | 10 | hard, soft |
| Skywhale Coaster | 55 / 48 (48-56) | 26-30 | 18 | soft |
| Swallowed | 48 / 38 | 24-38 | 8 | soft, hard |
| Blowhole and Rose Window | 38 / 33 | 27-28 | 0 | hard |
| Organ Nave | 32 / 30 | 24-28 | 8 | hard |
| Bell Tower Helix | 30 / 5 | 24-25 | 14 | hard |
| Sunken Crypt and Tomb Corridor | 5 / 4 | 22-24 | 0 | hard |
| Kaleidoscope Vortex | 4 / 15 | 24 | 14 | hard |
| Ego-Death Superjump | 15 / 0 (-0.1-52) | 24-40 | 0 | hard, soft |

Rules the loop is held to (AC-01 to AC-06, `tests/ride-main.test.ts`): lap 4866 m within 1 %; turning at least 1850 deg
(design 1931); radius over 400 m on at most 28 % of the lap (design 24.7 %); minimum radius 70 m (design 73.1) and under R150 for
at least 55 % (design 62.9 %); bank at most 22 deg, lowest banked edge at least 0.3 m over the sea, climb at most 13 deg and fall at
most 20 deg except the superjump face (steepest measured: climb 12.1 deg, the Melt Drop 18.9 deg, the face 35 deg, flown over);
a new event at most every 450 m (v0.2.0: 624 m), median at most 120 m, at least 4 in the corkscrew and 3 in the Bell Tower.

### Over and under

Three places the lap passes over or under itself (`RIDE_STACKS`); no other main-over-main pair is under 18 m water to water:

| id | upper | lower | gap |
| :-- | :-- | :-- | --: |
| skyOverLagoon | s 2177-2292 | s 95-208 | 50.9 m |
| corkscrewOverHalfPipe | s 1384-1838 | s 879-1333 | 21.1 m |
| naveOverTowerFoot | s 2941-3110 | s 3445-3603 | 22.6 m |

Sea level 0. Only the sky river's 50.9 m gap is ever a surprise; the other two are the ride's own over/under pairs, so the old "no
solid geometry under 24 m" rule exempts another channel's own thin deck there (`SYNESTHESIA_MIN_CLEAR_HEIGHT`, `RIDE_STACKS`).

## 2. The nine hidden routes (branches 1 to 9) and the air-only find

Every route is a branch with a `secret` (`SecretDef`) and a `doorway` (`DoorwayDef`): the wall of its parent has a one-sided window
that lets the human's hull out, and nobody else's. Rivals meet an ordinary wall there, never plan on a route's feeder ramp, and never
have their cursor moved onto a route. Lengths are measured from the built branches; "skips" is the main-loop distance between where a
route leaves and where it rejoins, so a positive "saves" is a real shortcut and a negative one costs distance (these routes pay in
pickups and callouts, not only time).

| # | route | petal | hiding | enters | doorway (parent s, side) | length | skips | rejoins at |
| --: | :-- | --: | :-- | :-- | :-- | --: | --: | :-- |
| 1 | A The Rabbit Hole | 0 | false wall: a cracked parapet panel with a pocket watch | level | main 455-540, right | 472.9 m | 420 m | main s 866 |
| 2 | B The Lava Lamp Grotto | 1 | false waterfall: falls that run down everywhere except one strip that runs up | level | main 660-745, left | 321.4 m | 320 m | main s 972 |
| 3 | C The Third Eye | 2 | timed: an iris gate, 6.4 s period, open half the time, locked to the bar line (`phaseBeats`) | level | main 2270-2385, right | 405.6 m | 475 m | main s 2730 |
| 4 | D The Mobius Underside | 3 | edge drop: the sky ribbon's right rail twists under behind the veil | level | main 1826-1922, right | 480.2 m | 400 m | main s 2190 |
| 5 | E The Heart Chamber | 4 | jump: off the heart ramp (s 2708.5, u +24.5) onto a ledge that is open on every beat | jump | main 2741-2841, right | 238.9 m | 233 m | main s 2978 |
| 6 | F The Pearl | 5 | nested: a pearly membrane inside E, break it at about 70 kt | child | E 48-118, right | 238.9 m | (child of E) | E, near its end |
| 7 | G The Mirror World | 6 | mirror: a tall mirror outside the Bell Tower's first bend | level | main 3000-3065, right | 643.4 m | 764 m | main s 3760 |
| 8 | H The Organ Pipes | 7 | event, lap 2 on: The Drop shatters the organ (`the-drop`) | jump | main 2952-3060, left | 333.9 m | 804 m | main s 3760 |
| 9 | I The Lotus Crown | 8 | event, lap 3 only: `the-bloom` opens a petal ramp | jump | main 100-200, left | 361.8 m | 520 m | main s 624 |
| - | J Ego's Third Eye | 9 | air only: a gold core above the superjump arc (pickup 42), reached only by a Surge Vault at the lip | air | - | - | - | - |

Counter: the ten petals of the lotus beside the start (`secretCount` 10, `airSecret`), lit in the world, never on a screen overlay.
A find is saved under `secrets.synesthesia` in the profile and announced once per profile ("SECRET FOUND n/10"); the old Synesthesia
best times are not shown (record key `synesthesia@2:<mode>`). Solaris and Ironvale save nothing and keep their keys byte for byte.

Entering each route, from the main loop (AC-13 to AC-17):

- A, B, D, G: drive at the wall inside the window. The scripted driver reaches each from the main with three hulls at 70 and 95 kt.
- C: closed arrivals wait (at most 3.2 s) for the iris, then pass.
- E: hit the heart ramp. The ledge is open on every beat (the beat lock of v0.3.0 and v0.4.0 is gone): the entry does not depend on
  when the boat arrives; the ledge lamps still count the beats.
- F: from E, brake to about 70 kt and break the membrane.
- H and I do not exist before their catastrophe (`routeOpen(i)` is false until it lands: the water is hidden and the doorway shut).
  Both catastrophes are armed on lap 2: H opens during lap 2 (so it can be ridden on laps 2 and 3), I opens as the leader starts
  lap 3 (so it can be ridden on lap 3 only, and by the AI never).

Every route can be left without a reset (AC-16): scripted exit of all nine, progress never decreasing, laps counted correctly, no dead
end, every route radius at least 45 m, at least 4.5 m between a route and the stretch it bypasses outside the mouth and merge run-out.

## 3. Items

73 pickups, 35 rings, 21 hazards, 15 obstacles, 10 destructibles (three caches of two crimson pods each, near s 250, 2300 and 2860,
plus the doorway panels), 5 ramps, 2 boosters, 1 gate (the iris), 8 curtains, 1 tunnel, 4 landing zones, 7 checkpoints, 2 catastrophes.

- Ramps (width x length x height; a yaw is degrees right of the channel, negative is left): the Ego Lip s 4412 (40 x 32 x 2.4); the
  organ ramp s 2897 u +7 (20 x 30, yaw -4, rest 2.4 m, peak 4.2 m on a bass schedule) and the heart ramp s 2708.5 u +24.5 (24 x 26,
  yaw +13.4, rest 3.7 m, peak 4.7 m, the same schedule, the feeder of E); then the two a catastrophe stands up, the fallen pipe
  (s 2917.4 u -17.8, 18 x 25 x 4.1, yaw -4.9, feeder of H) and the petal (s 70.3 u -17.9, 22 x 28 x 4.8, yaw -15.2, feeder of I).
  The indices 2, 3 and 4 are the feeders `SecretDef.feederRamps` names, so the order matters.
- What makes those four ramps launch: all four decks are off the surface hug (`RampDef.hugOff`), which pulled a slow hop straight back
  down; the heart ramp and the fallen pipe also have a ceiling on the upward speed of their flight (`RampDef.launchMaxVy`, 11.9 and
  16 m/s); and the ledges of E, H and I take a climbing hull from above only (`SecretDef.catchFromAbove`), so a boat still rising from
  the ramp is not moved onto the route from underneath and its flight ended there. `tests/synesthesia-ramps.test.ts` holds each ramp
  to at least 90 % of a player's runs at 70 kt and up flying 0.8 s or more from the ramp's own deck, with no bad moment of the music.
  Keep the fallen pipe under 5 m (from that height a ramp has solid sides) and clear of the organ ramp's water (3 m or more).
- The run into the heart ramp: the bank rolls out in one slow move and the fall into the whale starts at the end of the Skywhale
  Coaster and rolls in without a shelf or a sharp lip (`main.ts`, bankKeys and yKeys). Both used to throw boats coming from far
  back clean over the ramp.
- A cylinder counts by height only, whatever level the boat is on. The columns at s 3535, 3565 and 3595 are 22 m, not 24: the
  tower's upper turn and the Mirror World run 28-30 m up over the tomb corridor, and a 24 m top was an unseen stop there (one of them
  right where a boat comes down off the organ ramp).
- Boosters: the lift jets s 207-540 (accel 6, 118 kt) and the corkscrew jets s 1061-1529 (accel 6, 125 kt).
- Curtains: jellyfish veils s 1250 and 1500, whale jaws s 2605, the Grotto's painted falls s 680, the Mirror World mirror s 3030, the
  Bell Tower veils s 3200 and 3380.
- Tunnel: the vortex shell s 3789-4188.
- Soft landing zones: s 4500-4866, 0-160, 589-751 (the foot of the Melt Drop) and 2808-2910 (whale to nave).
- Checkpoints s 0, 700, 1450, 2250, 2900, 3640, 4190 with bonuses of 13-14 s; 28 s on the clock at GO.
- Pars: race 195 s (3:15, the shipped ratio to the field's pace), slalom 75/83/92, gauntlet 80/90/101. No person has raced the course:
  check the solo pars in a playtest.
- The Drop: armed when the leader is on lap 2 and passes main s 2650; it lands 4 s later, rounded up to the next bar line, in the nave.
  The Bloom: also armed on lap 2, at main s 4566 (300 m before the line); it lands 4 s later on a bar line, as the leader starts lap 3.
  (`triggerLap` counts from 1, as `RaceSession` does.)
- Zones from s 0, 1000, 2860 and 4030 (melt, mobius, cathedral, ego) with an 80 m blend; calm swell spots at s 4112, 4242 and 4412.
- The beat swell is full over at least 60 % of the lap and flat over at most 25 % (AC-25): routes opt out of flattening it.

## 4. Anchors

Every set piece is anchored to a named landmark in `ride/landmarks.ts` (`RIDE_LANDMARKS`, also exported as
`SYNESTHESIA_LANDMARKS`), not to a hard-coded distance. Some of them:

| landmark | main s | note |
| :-- | --: | :-- |
| startLine, startGantry | 0 | calm neon gantry over the lagoon |
| startGrid | 100 | front row; 50 m of straight before the first bend |
| lagoonLotus | 120 (u -48) | the giant counter lotus; secret I's petal ramp (s 70, u -18) and ledge are at its foot |
| lotusArchA / B / C | 60 / 330 / 660 | glowing arches, legs are the pylon obstacles |
| mouthRabbit | 440-505 | secret A |
| liftCrest | 560 | the water is 36 m up |
| mouthGrotto, fallsGrotto | 648-712, 680 | secret B, behind the painted falls |
| mobiusTwist, mouthUnderside | 1756, 1824 | secret D |
| mouthThirdEye | 2250 | secret C |
| whaleJaws, bellyOpens | 2605, 2690 | the jaws curtain, the belly hall |
| heartRamp, mouthHeart, heartLedge | 2708.5 (u +24.5), 2735, 2744.5 | secret E; the ledge starts 36 m past the ramp's centre and climbs to about 8 m |
| blowhole, roseWindow | 2841, 2860 | |
| organRamp, monoliths | 2897 (u +7), 2877-3200 | |
| mouthOrgan, dropSpeakers | 2950, 2960 | secret H (ledge from s 2956, u -18, 4 m up); the speakers are east of the nave |
| mouthMirror | 2996 | secret G |
| towerFoot, corridorStart | 3445, 3639 | |
| tubeEntry, tubeExit | 3789, 4188 | the vortex |
| lip, crest | 4412, 4430 | the Ego Lip |
| egoThirdEye | 4568 (u +2.5, h 82) | the air-only gold eye, see section 5 |
| splashdown | 4600 | mandala at 4566 + |

Scenery lists exported by the layout: `SYNESTHESIA_LANDMARKS`, `_SECTORS`, `_ARCHES`, `_MANDALAS` (radius 31, inner clear 26, spoke
passage at most 2 Hz), `_TUBE`, `_MONOLITHS`, `_OMIT_RANGES` (no terrain floor or walls where the course floats more than about 16 m
over the sea: main s 335-640, 1120-3330, 4182-4530 and most of the routes), `_MIN_CLEAR_HEIGHT` (24 m: no solid-looking geometry
lower than this inside any channel except the layout's own obstacles and another channel's thin deck), `_ZONES`, `_PORTALS`, `_WAVES`,
`_LAP_M`.

## 5. Measured headlessly (real physics and AI)

Two runs are recorded. Stage 4 ran on the owner's PC (Windows) on 2026-12-01; stage 5 ran in a cloud container (Linux, Node 22, 4
cores) on 2026-12-02. The numbers below are from stage 4 unless marked; `CLOUD-REPORT.md` has the stage 5 pass or fail of every
criterion. Every simulation here is chaotic: a different platform's floating point gives a different race, so a number of one race
is an example, and the rules are bounds.

- **Races** (AC-07 to AC-10; 12 boats, 3 laps, 3 seeds, full items): 12/12 finish, 0 resets, nobody under 10 kt for over 3 s after
  the first 5 s. AI 3-lap median at most 270 s and best at most 250 s (main-only measurements: median 253 and 258 s; stage 4: seed 3
  best/median 242/265 s; seed 1 best 249 s, one second under the limit). Wall events per race at most 520 (measured 323 and 426
  main-only; the shipped courses 198-264 and 484-537). The AI takes no secret: 0 boat-laps on any secret branch. (That check reads the boat's track cursor, and a rival's cursor is never
  moved onto a hidden route, so it cannot see a rival that physically sits on a ledge; only the 0 resets and the no-stall rule would.
  Feeder ramps are kept out of the AI's plan by `rampBarred`, tested on Solaris and a synthetic strip, not on the ride.)
- **Superjump** (AC-11; 216 flights, 9 hulls x 95/110/125 kt x offsets 0, +-8, +16 x Overdrive off/on, plus 48 vaulted): all fly, 0
  tumbles, all land in the channel, median airtime 4.2-5.0 s, 67 flights touch a wall in the air (limit 80). **The 430 m / 520 m landing
  limits hold for the design (wobble) pilot only**: landings 154/328/416 m un-vaulted and 313/446/494 m vaulted. A pilot that steers
  straight lands up to 504 m un-vaulted and 595 m vaulted, against the first bend at 604 m, and the test holds that envelope instead.
  With Overdrive on and a never-empty tank at 125 kt entry, vaulted flights land 422/620/726 m past the lip (not in a test): 726 m is
  about 120 m into the first bend, past the soft-wall start, a wall scrape with no tumble.
- **Ego's Third Eye** (AC-12): the gold eye is fitted at **u +2.5, h 82** (s 4568; the first guess was s 4540, u 0, h 70). **Its 70 %
  holds for the steady pilot: 46 of 48 vaulted flights touch it and 0 of 432 un-vaulted flights do. It does not hold for the design
  pilot (9 of 48)**, which steers at full lock for 100 m at a time and swings 25 m either side of the line, which no 3.8 m pickup can
  catch. The un-vaulted 0 holds for both.
- **Bass ramps** (AC-13): both pass the 360-run sweep. Heart Chamber entry off the ramp, measured on the owner's PC after the second
  ramp rework: 70 of 72 (36/36 with the ramp up, 34/36 with it down), 72 of 72 with a timed vault, no reset. Per-ramp launch figures
  are in `docs/review/RAMP-REVIEW.md`.
- **Vortex hairpin**: a no-braking pilot touches a wall before the lip in 157 of 216 flights (the shipped corner: 48). The AI takes it
  with 0 resets. Widen the tube if a playtest finds it rough.
- **Online** (AC-19, AC-26): an honest scripted run taking every route chain a lap allows passes the net checks (per lap credited /
  driven 4825/4636, 4866/4741, 4866/4100 in one run); a +300 m jump is refused; the two-client e2e race agrees on branch, laps, the
  catastrophes and broken props.

Not checked anywhere: anything on screen, how the course feels to a person, frame rate (no benchmark was run).

## 6. Simulation wiring

- Beat swell: `WaterField.beatSwellField` (joints = the mouths of every route that does not opt out, plus `calmAt` 4112, 4242, 4412).
  Secret routes opt out of flattening the swell on the main loop (`SecretDef.swellOptOut`).
- Bass ramps: each simulation writes `RampPose.height = beatRampHeight(def, time)` before the hulls step; the AI still plans on the peak.
- Catastrophes: `impactAt = nextBarTime(time + impactDelay)` (4 s) for the `drop` kind, so both land on a bar line. Two catastrophes on one
  course (the-drop, the-bloom), both with `triggerLap` 2 and different `triggerS` (2650 and 4566).
- Doorways: `TrackSpline.doorwayOpen`, read by `CollisionSystem` for the human's hull and by the chase camera's wall clamp. A route
  that a catastrophe has not opened keeps its wall shut.
- Cursor: `TrackSpline.project` mirrors into `TrackProjector.project`; they must change together. A cursor moves onto a hidden route only
  by its mouth (`RouteGuard`), and the opt-in grid-trap fix (`cursorAssist`) scores the cursor's own branch near the cursor.
- Net: `Allowance` is derived from the routes (`trackFacts.deriveAllowance`: skip <= 400 + 0.45 x drive, claim / drive <= 2.9, and the
  chain rule); Solaris and Ironvale get the old numbers.
- Pickups float with `WaterField.floatOffset` as before; there is no player big air on a beat course.

## Changes from the plan and from v0.2.0

- v0.2.0 had three side routes (Lotus Slipstream, Whale Throat, Mirror Aisle) and a 5160 m lap; both are gone. Nothing of the old
  layout survives but the effects, the zone names, the lip, the tube shell and the mandala hoops.
- The Third Eye (C) moved off the corkscrew coil (too tight: min radius 110 m) onto the coaster's interior; D, G and H were measured
  after the build at 480, 643 and 358 m (design 452, 615, 390).
- The Melt Drop and the other drops are gentle on purpose (19, 11 and 10 deg): steeper drafts threw boats 36 m into the walls.
- After v0.4.0, for the ramps: the fall into the whale starts about 60 m earlier and rolls in (the water at s 2600-2640 is 4 to
  7 m lower, the same 11 deg at its steepest), the heart ramp, its ledge and the first part of E and F are drawn again, the organ
  ramp is narrower, right of centre and turned left, the fallen pipe and petal ramps and the mouths of H and I are drawn again, and
  lotus arch B stands at s 330.
- The Eye (AC-12) moved from s 4540 / h 70 to s 4568 / u +2.5 / h 82 by a sweep.
- Foam: the cathedral-zone foam tint is `#ff4fd8` (was amber `#ffb000`), which read as mud at the foot of the Organ Pipes' drop.
- `tests/sim.golden.test.ts` and its snapshot are untouched (AC-23). It compares a recording made on Windows; on Linux it fails on
  v0.2.0 as well (see `CLOUD-REPORT.md`), so a pass there is a platform fact, not a regression test of this branch.

## 7. Authoring constraints

- Routes are anchored to the main loop's own distance or world points; nothing may renumber a branch silently (the omit ranges and
  the net facts key on branch index: A 1, B 2, C 3, D 4, E 5, F 6, G 7, H 8, I 9).
- A route's doorway sits on the OUTSIDE of a bend or behind a breakable; the opposite wall stays solid, and so does every other wall.
- Every route bend at least 45 m radius; a route is at least 4.5 m clear of the road it bypasses outside its mouth and merge.
- Any retune of the heart ramp (s 2708.5, u +24.5, peak 4.7 m), the bank or height of the main loop before it, ledge E, the Pearl
  doorway or the Mirror World mouth needs `tests/ride-main.test.ts`, `tests/ride-routes.test.ts`, `tests/ride-sweeps.test.ts`,
  `tests/synesthesia-ramps.test.ts` and `tests/net.sync.e2e.test.ts` rerun.
- Any change to items or physics needs `tests/ride-ai-race.test.ts` rerun: the AI time slack is thin (one seed's best was 249 s
  against the 250 s limit).
- Nothing on this course may be a screen overlay or filter: the psychedelia lives in world surfaces. Pulsing is allowed, strobing is
  not: every pattern that repeats is registered in `core/flashSafety` (`SYN_PATTERNS`, `rideArt:*`), slow (at most 2 Hz at 125 m/s),
  faint (contrast at most 0.095) or tiny (at most 2 % of the screen).
- Solaris Cove and Ironvale Spillway layout and scenery files stay byte-identical to v0.2.0.
