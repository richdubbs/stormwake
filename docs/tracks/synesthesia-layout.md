# SYNESTHESIA RAPIDS: layout reference (track 6)

Authoring file: `src/tracks/layouts/synesthesia.ts` (`createSynesthesiaLayout()`). Tests:
`tests/synesthesia-layout.test.ts` (course rules, headless flights and AI races on the real beat physics; about 3
minutes), plus the course's entry in `tests/tracks-layout.test.ts`, `tracks-water` and `tracks-playable`.
`tests/synesthesia-sim.test.ts` covers the beat physics itself. Distances are real main-spline arc length `s` in metres,
`u` is + right of travel, heading 0 is north (-Z) and + turns left. The lap is 5160.0 m (the catalog shows 5160),
3 laps.

The simulation side is wired in (section 7). Rendering, audio, UI and app integration belong to other packages.

## 1. Plan view

From the origin: north up the start basin, left through the Tie-Dye Bend, west down the spillway steps and the First
Drop straight, left up the Ascension into a sky S ribbon heading south, down The Fall, left into the cathedral heading
east, along the nave, left through the Kaleidoscope Vortex, then north up the light waterfall and off the Ego Lip back
into the start basin. The loop closes exactly: the length of the last straight is computed.

Authoring keys use planar turtle distance. Real `s` of the marks: lotusIn 130, ne0 301, ne1 654, hold1 734,
spill1 867, nw0 1338, nw1 1696, p1 1776, s1 1976, s2 2375, s3 2575, sw0 2932, sw1 3286, se0 3966, se1 4319,
superjump crest 4630 (y 52).

## 2. Main line profile

| stretch | s | y | half width | bank deg | waves x | walls in order |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| Start basin | 0-301 | 0..10.4 | 28-42 | 0..15 | 0.30-0.35 | soft, open (Lotus mouth), soft, hard |
| Tie-Dye Bend (R 225) | 301-654 | 10.4..15.5 | 28 | 15..28 | 0.30-0.40 | hard |
| Straight and three 5 m steps | 654-867 | 15.5..0 | 26-28 | 0..26 | 0.40-0.45 | hard |
| First Drop straight | 867-1338 | 0..11 | 26 | 0..12 | 0.30-0.45 | hard, open (basin), hard |
| Ascension (jets s1285-1560) | 1338-1696 | 11..50 | 26-56 | 0..28 | 0.30 | hard, soft |
| Sky lagoon | 1696-1976 | 50 | 50-57 | -4..0 | 0.30 | soft |
| S ribbon (min radius 180) | 1976-2575 | 50..46.7 (peak 53) | 36-64 | -2..8 | 0.25-0.29 | soft |
| The Fall and apron | 2575-2932 | 46.7..9.5 (low 2) | 27-55 | 0..7 | 0.20-0.25 | soft, open (Aisle mouth), hard |
| Rose Window corner | 2932-3286 | 9.5..15 | 27 | 7..28 | 0.21-0.34 | hard |
| Nave | 3286-3966 | 15 | 26-28 | -4..26 | 0.14-0.35 | hard |
| Vortex corner | 3966-4319 | 15 | 26 | -2..24 | 0.10-0.14 | hard |
| Light waterfall | 4319-4630 | 15..52 | 24-26 | 0..21 | 0.05-0.10 | hard |
| Superjump and splashdown | 4630-5160 | 52..0 | 24-42 | 0 | 0.05-0.35 | hard, soft from s4719 |

The Fall starts to roll over about 40 m before s3 and reaches y 2 near s2750. Steepest climb 17.5 deg (s 1390),
steepest face 35.5 deg (s 4727, flown over). Sea level 0. The lowest banked edge stays above it (tested, more than
0.2 m). No node higher than sea + 6 m has an open wall (tested).

## 3. Branches

| # | name | kind | length | main s | saves | notes |
| :-: | :-- | :-- | --: | :-- | --: | :-- |
| 1 | Lotus Slipstream | alt, 135 kt | 740 | 105 to 922 | 78 | water level, inside the bend, 24-30 m wide |
| 2 | Whale Throat | shortcut, needs boost, 165 kt | 522 | 1793 to 2458 | 143 | y 57.5 to 61, hard walls, Breach ramp at s1732 u-44 |
| 3 | Mirror Aisle | alt, 135 kt | 729 | 2754 to 3558 | 75 | y 2 to 15, inside the Rose Window corner, 24-28 m wide |

Both alternate lines leave the open left edge at an angle. A driver lines up on the backward extension of a route's
first tangent; when that tangent ran parallel to the edge, the AI (and a player) rode the left wall into the mouth.
The mouth itself has to stay on the edge: the track projector only hands a hull to a side route that is just outside
the main channel there.

## 4. Items

- 47 pickups (34 blue, 10 crimson, 3 gold), 33 rings (4 aerial, all on the main line), 21 hazards (7 of each kind,
  none `always`), 14 obstacles, 5 destructibles, no gates, one curtain (the whale jaws, branch 2 s14).
- Ramps in order: First Drop s958 u3 (30 x 30, peak 3.6, `beat {rest 1.2, offsetBeats 0}`), Breach s1732 u-44
  (22 wide x 26 x 3.4, static), Organ s3590 u2 (same schedule as First Drop), Ego Lip s4612 (40 wide x 32 x 2.4,
  static).
- Cathedral door columns at s2915 u+-22 (past the Aisle split), nave columns s3420 u+-23. Alternate-line obstacles:
  Aisle column s260 u10, Lotus rock s330 u-10.
- Booster s1285-1560 (7 m/s², 150 kt). Vortex tunnel s3940-4325 (shell radius 40, axis 8 m above centre water).
- Checkpoints 0, 720, 1460, 2220, 2960, 3720, 4420; 28 s on the clock at GO.
- Pars: race 170 s, slalom 64/71/79, gauntlet 65/73/82.
- The Drop: lap 2, armed at s2960, splash 2 s later (then rounded up to a bar line) at (-720.7, 15, 1088.5), which is
  s3470 u+40. Two ring waves.
- Zones from s 0, 1300, 2720, 4330 with an 80 m blend. Four visual portals. Two soft landing zones: s4700-5164
  (heavy fall 38, +8 deg) and s0-260 (40, +8 deg).

## 5. Anchors

| landmark | br | s | u | main s | x | water y | z |
| :-- | :-: | --: | --: | --: | --: | --: | --: |
| startGantry | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| lotusArchA | 0 | 290 | 0 | 290 | 0 | 8.9 | -290 |
| tieDyeCanyon | 0 | 480 | 0 | 480 | -68 | 15.5 | -461 |
| lotusTunnel | 1 | 370 | 0 | 514 | -132 | 0 | -446 |
| lotusArchB | 0 | 690 | 0 | 690 | -261 | 15.5 | -525 |
| spillwaySteps | 0 | 735 | 0 | 735 | -306 | 15.5 | -525 |
| firstDropRamp | 0 | 958 | 3 | 958 | -526 | 0 | -528 |
| ascensionFoot | 0 | 1285 | 0 | 1285 | -853 | 2.5 | -525 |
| breachRamp | 0 | 1732 | -44 | 1732 | -1086 | 50 | -264 |
| whaleJaws | 2 | 14 | 0 | 1811 | -1083 | 57.6 | -184 |
| skyLagoonArch | 0 | 2050 | 0 | 2050 | -1264 | 50 | 8 |
| mobiusTwist | 0 | 2180 | 0 | 2180 | -1299 | 53 | 131 |
| theFall | 0 | 2640 | 0 | 2640 | -1130 | 28.2 | 535 |
| aisleApron | 0 | 2790 | 0 | 2790 | -1130 | 2 | 682 |
| roseWindow | 0 | 3110 | 60 | 3110 | -1106 | 29.4 | 1026 |
| dropSpeakers | 0 | 3470 | 40 | 3470 | -721 | 15 | 1088 |
| organRamp | 0 | 3590 | 2 | 3590 | -601 | 15 | 1050 |
| vortexMouth | 0 | 3940 | 0 | 3940 | -251 | 15 | 1048 |
| egoLip | 0 | 4612 | 0 | 4612 | 0 | 51.4 | 534 |
| splashdown | 0 | 5040 | 0 | 5040 | 0 | 0 | 120 |

Scenery exports: `SYNESTHESIA_LANDMARKS`, `_SECTORS`, `_ARCHES`, `_MANDALAS` (radius 31, inner clear 26, spoke
passage at most 2 Hz), `_TUBE`, `_MONOLITHS`, `_OMIT_RANGES` (no terrain floor or walls: main s1500-2750, all of the
Throat, main s4362-4700), `_MIN_CLEAR_HEIGHT` (24 m: no other solid-looking geometry lower than this inside any
channel), `_ZONES`, `_PORTALS`, `_WAVES`, `_MARKS_S`, `_LAP_M`. `_SECTORS.aisleApron` is now s2716-2881.
Scenery still hard-codes the cathedral door arch at s2820 (`COLUMN_ARCHES` in `scenery/synesthesia/cathedral.ts`);
its two columns now stand at s2915 u+-22.

## 6. Measured headlessly (real beat physics)

Measured on 2026-11-30 against the physics and AI in the working tree at about 23:30 (both still being changed by
other teams; rerun after they land).

- **Walls**, 18 seeded 12-boat arcade races, two per craft, same physics and AI for both layouts. Original layout to
  this one, means per race: wall events 548 to 232 (range 429-661 to 149-292), separate contacts 233 to 114, hard
  contacts 131 to 54, boat-seconds against a wall 123 to 53, the player boat's events 63 to 26, resets 1 to 0 over the
  18 races. All boats finished in all 36 races; lowest clock left to the player 11.7 s (was 10.1). For scale, nine
  races each on the shipped courses gave 283 (Solaris) and 484 (Ironvale) events. Most of what is left is at the foot
  of The Fall (s2600-2800, about 41 a race, was 91).
- **Superjump**, 360 runs, nine craft, keyboard-style inputs: 110-220 kt with and without Overdrive and a heading
  error up to 8 deg all flew (4.6-4.9 s, 54-62 m clearance) and landed inside the channel; no tumbles or resets. With
  hands off, throttle lifted or brake held they grade clean (a few heavy); holding the nose down is a nose-dive. Lanes
  8 m off centre launch 36 of 36 times, 16 m off 25 of 36 (a miss still flies off the crest). A vault at the lip flies
  5.8-7 s, up to 89 m up, and lands inside the channel.
- **Bass ramps**, both ramps, nine craft, 100-210 kt at four points of the music (360 runs): all flew and landed
  inside the channel, no tumble, reset or airborne wall hit. Only a held-down nose makes nose-dives. A vault off the
  Organ ramp touched a wall in the air in 13 of 36 runs (about the same as before).
- **Whale Throat**, 324 scripted approaches (nine craft, four speeds, lane and heading errors, Overdrive lit after
  the Ascension crest): 227 got in (original layout 107). By craft: Ironclad 94 %, Valkyrie 92 %, Sunrunner 86 %,
  Trident 81 %, Barracuda 67 %, Corsair 67 %, Phantom 53 %, Spectre 50 %, Kraken 42 %. Most misses never reach the
  ramp. A miss costs wall contact along the left side of the lagoon, with no reset. Overdrive held all the way up
  the Ascension throws a hull off the crest and past the ramp.
- **AI solo**, nine craft: every run finished with no resets (tested). Gauntlet 71.6-78.5 s. Slalom raw time
  72.9-80.6 s; the AI does not chase rings.
- **Arcade clock** with scripted players at three levels plus the AI (36 races): all finished; the least time left at a
  gate was 9.3 s (Solaris 2.0 s, Ironvale 4.0 s for the same drivers), so the clock is unchanged and generous.

Not checked: anything on screen and how the course feels to a person.

### Pars

Race stays 170 s (arcade medals come from finishing position; 170 over the field median is about the same share as on
Solaris and Ironvale). Solo pars were reset against two kinds of headless driver run on all three courses on the main
line only: the game's AI, and scripted keyboard-style players with a reaction delay at three skill levels.

- **Gauntlet 65/73/82** (was 64/71/80). Giving each driver's Synesthesia median the same share of the par that the
  shipped pars are of that driver's median on Solaris and Ironvale gives about 65/73/83 (the average of the AI, three
  scripted players and two steering models). The AI makes bronze with all nine craft (tested; worst 78.5 s).
- **Slalom 64/71/79** (was 66/73/81). Ring chasing is where scripted drivers are weakest, so this was set from clean
  runs (every ring counted as passed: its fuel granted and no penalty). Matching Solaris and Ironvale would give
  about 60/67/75; slalom is left 4 s easier.
- These are estimates. No person has raced the course; check the solo pars in a playtest.

## 7. Simulation wiring (done)

- Beat swell: `WaterField.beatSwellField` (joints = side-branch mouths plus `BEAT_SWELL_CALM_S`), in
  `WaterField.sample` and in the undamped base channel of `HullWater`. The water mesh must use that same object.
- Calm spots at s4250, 4380 and 4612 flatten the swell from the vortex exit over the Ego Lip. Without them only 89
  of 144 superjumps flew: the lip's deck starts 1.3 m above the water, the long flight comes from the hull meeting that
  step from below, and a swell under it let the hull slide up the deck and hop.
- Bass ramps: each simulation writes `RampPose.height = beatRampHeight(def, time)` before the hulls step. No
  deck-velocity term; AI still plans on the peak.
- The Drop: `impactAt = nextBarTime(time + 2)`. Soft landing zones: heavy-fall limit and clean-skim tolerance only.
- Pickups: on this course the grab test floats with `WaterField.floatOffset`.
- Depends on physics: this course gets no player "big air" (`BoatPhysics.bigAirLimit` skips beat courses); the
  superjump and bass ramps are tuned under the launch ceiling. Giving beat courses big air would need the sweeps
  rerun. A hands-off superjump from a crawl (about 90 kt, only after a crash) grades as a nose-dive; the soft zones do
  not change the nose-dive rule.

## Changes from the planned layout

- Sky-lagoon arch legs moved from u +-30 to +-33. At 30 the 4 m gap to the wall slowed a Valkyrie to under 8 kt for
  1.9 s; 33 leaves a 1 m gap like the other arches.
- `beatSwell.calmAt` added to the wave set (above).
- Race-quality retune (wall contacts). Banked roll-ins and crest eases on 50-130 m wide water were throwing the
  field into the air and into the walls:
  - Longer lifts and bank roll-ins at the Tie-Dye Bend and Rose Window; longer rounded ends on the Ascension; The
    Fall rolls over gently and its narrowing is spread out.
  - The sky S is only lightly tilted (-4/+8, was -18/+20), and the vortex no longer rolls -22, +28, +6, +28: it eases
    in to 19 deg and is 26 m half width.
  - The side routes leave at an angle, are 4-6 m wider, and their two mid-channel obstacles moved to the side.
  - Cathedral door columns moved from s2820 to s2915: in the Aisle mouth they trapped boats (5 resets at s2805 in
    18 races).
  - Breach ramp 16 to 22 m wide, Ego Lip 30 to 40 m wide.

## 8. Authoring constraints

The list at the top of the layout file is the one to keep: sorted envelope keys, unbanked sky lagoon and third sky
arc, a Throat that keeps climbing about 1 %, open alt mouths (Lotus s94-214, Aisle s2730-2881) that the routes leave
at an angle, no other raised open edge, no obstacles in the landing zones, no extra sky-straight ramp, the 2.4 m Ego
Lip, no bank above 28 deg, bank roll-ins of 150 m or more, and eased-run ends no longer than rise / gradient
(`easedRun` throws).
