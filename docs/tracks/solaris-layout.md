# SOLARIS COVE: layout reference (track 1)

Authoring file: `src/tracks/layouts/solaris.ts` (`createSolarisLayout()`), tests in `tests/tracks-solaris.test.ts`
and the generic suite `tests/tracks-layout.test.ts`. All distances are **real main-spline arc length** `s` in metres
(`u` is the lateral offset, **+ right of travel**, so the port/left cliffs are at `u < 0`). World axes: x east, z
south (boats start at the origin heading -Z = north), y up. The lap is 4151.9 m (spec 4150 m, +0.05 %).

## 1. Plan view

An anticlockwise **elongated racetrack**: two straights about 350 m apart joined by two R 175 U-turns. The island
(limestone, villas, the Giant Arch, the Grotto) is the land between the legs, so it is always on the **left/port**
side of the boat.

```
 north  (z = -930)             x = -350 .......... x = 0
          .--- north U-turn R 175, centre (-175,-767) ---.
         /   Solar Arch (CP1) s1250                       \   <- Colonnade hump +8 m, banked S-curve (s 420-776)
        |    Giant Natural Arch (-349,-359) in the island  |      main bulges EAST, Inner Temple Run cuts WEST
   WEST LEG (south-bound)                          EAST LEG (north-bound)
   x ~ -330                                           x ~ 0
   s1382 reef ramp -> Grotto mouth (s1449, island side) start line / finish at (0,0), s = 0, 95 m runway
   s1427-2207 Grotto S-bulge (main swings 190 m west) cliffs + villas on the port (west) side of the bay
   s2252-2973 Harbor S-bulge (main swings 172 m east) s3794-4152 cove sprint (left apex, right apex)
   barge ramp / Breakwater Leap flume (west of bulge) s3563-3794 five 9 m plunge steps at x = 41
        |                                                  ^
         \   south U-turn R 175, centre (-134, 605) = the stone canal (+18 -> +45 m)   crest (41,570), s3563
          '---------- sluice s2700-3150 climbs 0 -> +18 ------------------------------'
 south  (z = +780)
```

Key world coordinates (from the spline; `branch`/`s`/`u` are what `SOLARIS_LANDMARKS` stores):

| landmark | br | s | u | main s | x | y | z |
| :-- | :-: | --: | --: | --: | --: | --: | --: |
| startGantry (start/finish line) | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| marinaDocks (starboard shore) | 0 | 170 | 58 | 170 | 58 | 0 | -170 |
| villaCliffs (port side, 110 m cliff) | 0 | 230 | -72 | 230 | -72 | 0 | -230 |
| harborMouthPillars (obstacles at u +-30, r 3.5) | 0 | 420 | 0 | 420 | 0 | 0 | -420 |
| colonnadeRuins / templeArches (3 arches at s 480, 600, 720) | 0 | 600 | 0 | 600 | 51 | 3.8 | -590 |
| innerTempleBridge (scaffold, Crimson behind at s 262) | 1 | 215 | 0 | 664 | -52 | 8.4 | -638 |
| solarArchCheckpoint (CP1) | 0 | 1250 | 0 | 1250 | -329 | 12.3 (gate top) | -851 |
| seaArchLagoon (first 90 m arch) | 0 | 1560 | 0 | 1560 | -390 | 0 | -555 |
| giantArch (stack at the S-bulge drift centre) | 0 | 1817 | -180 | 1817 | -349 | 0 | -359 |
| grottoMouth (+7.5 m) | 2 | 12 | 0 | 1467 | -300 | 7.6 | -644 |
| grottoSkylights (shafts at cave s ~180 and ~330) | 2 | 255 | 0 | 1825 | -293 | 8.9 (floor) | -401 |
| grottoCaveMid (Apex Gold) | 2 | 300 | 0 | 1891 | -292 | 9.5 | -356 |
| grottoExitChute (+13.5 .. +14 m) | 2 | 530 | 0 | 2230 | -289 | 13.5 | -126 |
| floatingRampA / B | 0 | 1590 / 1950 | 4 / -4 | 1590 / 1950 | -414 / -475 | 0 | -537 / -236 |
| colossusArch (Bronze archway, pylons u +-35.5) | 0 | 2300 | 0 | 2300 | -319 | 0 | 51 |
| harborCraneBarge (hangs 32 m up, Lap 1) | 0 | 2330 | 8 | 2330 | -314 | 0 (+32) | 83 |
| bargeImpact (splashdown) | 0 | 2318 | 12 | 2318 | -324 | 0 | 73 |
| bargeRamp (lodged barge, Laps 2-3) | 0 | 2290 | 20 | 2290 | -341 | 0 | 47 |
| dryDockPiers | 0 | 2560 | 0 | 2560 | -156 | 0 | 246 |
| aqueductStart (sluice foot) | 0 | 2700 | 0 | 2700 | -165 | 0 | 381 |
| aqueductGate (CP2) | 0 | 3100 | 0 | 3100 | -268 | 17.3 | 717 |
| aqueductEnd (top of sluice) | 0 | 3150 | 0 | 3150 | -231 | 18.0 | 750 |
| canalRun (mid canal) | 0 | 3330 | 0 | 3330 | -59 | 30.3 | 763 |
| brokenParapet (right-hand bank, u +20) | 0 | 3400 | 20 | 3400 | 11 | 39 | 735 |
| plungeCrest (lip) | 0 | 3563 | 0 | 3563 | 41 | 45.0 | 570 |
| plungeSteps | 0 | 3680 | 0 | 3680 | 41 | 27.1 (water) | 459 |
| plungePool | 0 | 3860 | 0 | 3860 | 38 | 0 | 288 |
| coveSprint | 0 | 3990 | 0 | 3990 | 8 | 0 | 161 |
| finishGantry (strobe arches) | 0 | 4125 | 0 | 4125 | 0 | 0 | 27 |
| yachtRow (starboard anchorage; also s 0-300) | 0 | 4020 | 62 | 4020 | 65 | 0 | 124 |

`SOLARIS_STRUCTURES` (world geometry the spline does not give): `giantArch` (centre -349, -359; opening faces
north-south; 78 m span, 96 m high, 46 m deep), `seaArchA` (-390, -555) and `seaArchB` (-356, -133) straddling the
channel, `solarArch`, `colossusArch` (62 m clear between the pylons, 50 m high), `aqueductGate`, `lowerBreakwater`
(rock mole under the Leap flight path, 215 m long, 7 m high), `leapFlume`, `villaCliffWall` (460 m, 110 m high,
just outside the left edge of the bay) and `plungeHeadwall`. Each is checked against its spline anchor in the tests.

## 2. Sector map and water profile (main line)

| sector | s | y | half width | waves x | depth | wall | notes |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| Start Bay, Marina Promenade | 0-420 | 0 | 47.5 (95 m runway), narrowing to 34 (68 m mouth, 37.2 at s 380) at the pillars | 0.55-0.6 | 10-9 | soft | villa cliffs port, docks and yachts starboard |
| Sunken Colonnade | 420-1280 | 0 -> +8 (s 770-1000) -> 0 | 34-46 | 0.45-0.5 | 4 | soft, hard from 1100 | banked S (6 deg), 4 m deep, CP1 at 1250 |
| Azure Sea-Arches | 1280-2250 | 0 | 46-57 (57 at the Grotto reef ramp, s 1400-1520) | 0.8-1.7 (1.45 m swells at s 1700-1900) | 26-30 | hard, open 1400-2180 | open lagoon, Grotto, floating ramps |
| Bronze Colossus Harbor | 2250-2700 | 0 | 44-36 | 0.8-0.4 | 20-14 | hard | quays, barge, cranes, dry docks |
| Aqueduct sluice | 2700-3150 | 0 -> +18 (accelerating) | 36-21 | 0.4-0.15 | 14-5 | hard | jets 2735-3150 (150 kt cap), flow 5-7 m/s, CP2 at 3100 |
| Stone canal | 3150-3563 | +18 -> +45 | 21-20 | 0.15-0.1 | 5 | hard | jets 3165-3500 (145 kt cap), flow 4 m/s, masonry gate 3335 |
| Stepped plunge | 3563-3794 | +45 -> 0 in five 9 m steps | 20-26 | 0.1-0.3 | 3 | hard | slope 1 on the drops, flow 7-10 m/s |
| Plunge pool + cove sprint | 3794-4152 | 0 | 44-55-47.5 | 1.0-0.55 | 5-21-10 | soft | landing zone 3843-4010, double apex |

Banking is derived from curvature (into every turn, 6 deg max, `MAX_BANK_DEG` in the file) and is zero over the
open lagoon, the harbor basin and the two stretches where the Inner Temple Run touches the main corridor
(s 415-500 and 880-1000), so the two water sheets there are within 0.4 m. `slope` is only overridden on the plunge; elsewhere it is the
derived gradient value (0 on the sluice and canal).

## 3. Spec reconciliation: "+18 m aqueduct" vs "45 m canal and plunge"

Spec 6.3 Sector 3 says boats are lifted **+18 m** up the sluice; Sector 4 says the stone canal runs **45 m** above
the bay and ends in a **45 m stepped plunge** while still headed "Elev +18 -> 0". Both cannot hold at the same
place, so the layout keeps every number and orders them:

1. The sluice (s 2700-3150) climbs 0 -> **+18 m** and the surface is exactly +18 at the Sector 3 / Sector 4 border (s 3150).
2. The canal then keeps climbing on a second jet-boosted stage (s 3165-3500), 18 -> **+45 m** crest at s 3507.
3. A stone launch lip (`stone` ramp, 3.6 m over 32 m, s 3531-3563) sits on the crest; the **45 m plunge** is five
   9 m steps over s 3563-3794 (terraces 29 m, drops 14 m, `slope` 1 on the drops, max gradient 1.0).
4. The plunge pool and cove sprint are at 0 m. "+18 -> 0" is therefore honoured as "from the sector border
   lip height to the cove", and "45 m above the bay" as the canal crest. No channel overlaps another in plan.

A boat leaving the lip at 130-190 kt is airborne **4.0-4.5 s** (the spec's 4.2 s) and lands at s 3843-4010 in the
44-55 m wide pool and sprint (verified by ballistic flights in the tests). The rings and Apex Gold are placed on the
165 kt flight path.

## 4. Branches and how each shortcut is entered

| br | name | kind | length | main span | entry -> exit | risk | target kt |
| :-: | :-- | :-- | --: | :-- | :-- | --: | --: |
| 0 | Solaris Lap | main, closed | 4151.9 | | | 0 | 150 |
| 1 | Inner Temple Run | alt | 464.1 | 450 -> 962 (512) | left lane just past the harbor pillars -> left of the north U-turn | 0.55 | 125 |
| 2 | Grotto Vault | shortcut, requiresBoost | 575.4 | 1449 -> 2315 (866) | reef ramp, s 1382 (>= ~145 kt) or a Surge Vault 65-105 m before the mouth -> cave mouth s 1449 | 0.8 | 165 |
| 3 | Breakwater Leap | shortcut | 531.9 | 2302 -> 3065 (763) | barge ramp, s 2290 (Laps 2-3), or a Surge Vault onto its +8.5 m ledge | 0.9 | 170 |

* **Inner Temple Run.** Water level, no ramp: leave the main channel by its left lane at s ~446-450, just past the harbor
  pillars (u +-30, r 3.5) and ahead of the first column pair (s 480, u +-29.5; the main bends right there, so you
  simply keep going straight; the mouth is 18 m wide and narrows to 12-14). It is straight, leans west of the S-curve (which bulges 51 m east) and rejoins
  left of centre in the north U-turn at s ~962: about **0.6 s** shorter at 150 kt but slower (tight pier slalom).
  Its sheet is flat and equal to the main's (height and swell) wherever the corridors touch.
  Contains four fallen-pier obstacles, a mine, the destructible **scaffold bridge** (s 215) and the **Crimson core
  (+9 s)** behind it (s 262), two Blue cells.
* **Grotto Vault.** Raised +7.5 m sea cave cut through the island's west flank, **mouth on the inside-left wall
  (u -47)**, covered by a 25 m waterfall curtain (branch s 14). Two ways in:
  1. **Reef ramp, a real speed gate (>= ~145 kt).** Slanted mossy ramp on the left edge: centre s 1382, **u -46, 16 m wide,
     26 m long, lip only +2.6 m**, yaw -1.5 (toward the cave), 67 m ahead of the mouth. The mouth plane needs the boat at
     about +5 m (cave floor +7.5 less the 2.5 m projector tolerance) and the ramp only gives the speed-dependent range:
     with the analytic ballistic harness (`launch()` in the tests, 5 kt steps) the landing flips from the main bay
     (branch 0) to inside the cave (branch 2, |u| < 0.8 hw) at **135 kt** and stays in up to 190 kt. With the real physics
     (valkyrie, barracuda, phantom, throttle + boost from a 40 m run-up at s 1342) nobody gets in at 100-110 kt in any lane
     and the first speed that does is **120-130 kt in the outer lanes (u -52..-50), 120-150 kt around the ramp axis
     (u -48..-46) and 140-185 kt in the inner lanes (u -44..-42)**; lane u -40 and inside never gets in (the ramp
     ends at u -38). The old ramp (22 x 40, h 6.5, 50 m from the mouth) let boats in from 70-90 kt. The 120 kt edge of
     the outer lanes and the spread between hulls come from the sim's surface-hug spring, not from the layout;
     the test therefore asserts only 110 kt = out and 185 kt = in for lanes -52/-48/-44 and all three hulls.
  2. **Surge Vault, the low-speed way in.** A vault started 65-105 m before the mouth (s 1345-1385) from u -56..-36
     reaches the mouth at 90-130 kt (flown with the real physics for all three hulls, apex 11.5 m x hull loft); a vault
     later than s ~1400 comes down short.
  The flight lands in the cave 0-90 m in. The cave is a straight cathedral (half width 15 at the mouth, 20 in the nave),
  water +7.5 -> +14 at a constant 1.1 %, skylights at branch s ~180 and ~330, the **Apex Gold Core** at s 300,
  tunnel `cave` s 16-505. It ends in a cliffside chute (+14 m, bending 3 deg west) that flings the boat ~140 m onto the
  main bay at main s 2303-2348 (u -19..+6 across 140-190 kt). **Time saving.** The geometry saves 291 m (866 m of main
  S-bulge against 575 m of cave), i.e. **3.8 s at a constant 150 kt**; the test asserts the metres (190-330 m), not a
  time. The independent real-physics review measured **1.6-2.0 s at equal speed** (the climb, the two flights and the
  ramp gate cost speed the main line does not lose) and **3.4-6 s against the AI's main-line pace** (the main S-bulge
  drift arcs cap the AI at 110-145 kt); expect 2.5-4.5 s in play, the Gold Core's 2.5 s Hyper-Surge included.
* **Breakwater Leap.** From Lap 2 (barge ramp): the lodged barge (`barge` ramp, 22 x 28 m, 8 m tall,
  yaw +12.6, `catastrophe: 'barge-drop'`) sits on the right half of the harbor channel (u +20) pointing along the
  west-leg axis while the main line swings 172 m east. At 130-190 kt a boat is airborne 3.2-4.8 s over the lower
  breakwater and lands on the canal lip flume (branch s 209-452, +15 m) in the centre of the channel; the flume
  carries a jet booster (accel 9, 170 kt cap), climbs to +19 m and ends hanging 4.5-8 m **above** the sluice (a
  real stacked sheet: the water package flags any 0.4-4 m crossing), so a boat leaves it in a ~1.2 s drop onto the
  sluice at main s 3052-3079 (u -4..+4, clear of the gate pylons). **The flume shoals over its last 150 m** (depth
  5 at branch s 300, 3.0 at s 380, 2.4 at 440, 1.9 at 485, 1.5 at the end) because it hangs 7-9 m over the sluice there:
  at depth 5 its floor stood 2-4.8 m above the sluice water, inside the boat envelope (the scenery terrain probe
  `tests/tracks-terrain.test.ts` 'keeps 0.2-3 m of clear air above the aqueduct sluice water' failed; it passes with the
  depths above, and breaks again from about 3.8 / 3.2 / 2.6 / 2.0). Distance saving at 150 kt is **3.0 s** (the
  drop is part of it); it also skips the harbor S and the foot of the sluice. A Crimson core hangs in the flight (branch
  s 120, h 15) and an Apex Gold sits on the flume (s 390).
  The first ~205 m of this branch are a *ghost* surface at +8.5..+9.3 m (kept under the flight path on purpose).
  It is within Surge Vault reach (the sim's flat-water apex is 11.5 m, 13.6 m with a dive), so on Lap 1 a boat can
  vault onto it without the ramp, and the AI does (see section 8).

Landing from every branch exit was flown at 140-190 kt: the Grotto and Leap exits land on branch 0 inside the
channel; the Inner Temple Run exit merges at the same water level.

## 5. Catastrophe: Barge Drop (Lap 2)

`catastrophes[0]` id `barge-drop`, `triggerLap` 2, `triggerS` **2030** (was 2095), `impactDelay` 2.5 s (the 30 m fall).
The leader passes 2030, the cable snaps, and 2.5 s later the barge hits the harbor at world (-323.6, 0, 72.9) = main
s 2318, u +12 (288 m on). A 150 kt leader covers 193 m in the delay and is ~95 m short of the splash; in the 12-boat AI
races (seeds 11 and 23) the leader was at s 2218 / 2173 at the impact (100 / 145 m short), and an overspeed 225 kt
expert (289 m) reaches the splash exactly as it lands; with 2095 the splash would have been behind a pack
leader going faster than ~190 kt. Waves: a radial `ring` of **5.5 m** (speed 24 m/s, crest half
width 16, max radius 230, 11 s, `baseY` 0) plus a 2.4 m slosh ring (speed 15, 0.9 s delay, radius 150). Aftermath
(catastrophe-tagged): the barge **ramp** and two **obstacles** (`wreck` at s 2312 u 33, `barge` hull at s 2338 u 35).
A Lap-2 cave-taker lands at s 2303-2348, i.e. in the same pocket (s 2318, u +12) where the barge hits, and meets the
5.5 m wave: this is deliberate (the Grotto is the high-risk line on that lap), and the chute landing is not moved
because the 140-190 kt landing window (u -19..+6) is the one that fits the channel.

## 6. Items summary

* **Pickups 46** (33 Blue, 10 Crimson, 3 Gold): three alternating Blue in the start corridor (s 170/215/260), two on
  the Colonnade S, Crimson behind the scaffold (br 1), a cliff-chicane Crimson (s 1205, u -38), **two stacked Crimson
  cores over each floating ramp** (s 1638 u -15; s 2002 u +4; **h 5 and h 14**). The real physics flies the same ramp
  anywhere between a 3 m skim (barracuda, phantom at 110-150 kt) and a 9-17 m megaair (valkyrie 110-190 kt, phantom
  above 150 kt), so one core could not cover it: the 5 m core (a boat on the water is 4.5 m+ below it, no grab) takes
  flights above 0.5 m, the 14 m core those above 9.5 m, and the two 4.5 m magnet windows touch without overlapping.
  Flown with the real physics on the ramp axis (3 hulls x 3 lanes x 110-190 kt, 45 flights per ramp): 45/45 grabs on the
  first ramp, 43/45 on the second (the two misses are 4 m sideways, not vertical); a single core at 5 m got 10/15, 14/15, 15/15
  (valkyrie, barracuda, phantom) on the first ramp and 15/15, 13/15, 8/15 on the second (the valkyrie and the fast
  phantom fly above it), and one at 6.5 m 15/14/15 and 12/12/9. Also: Grotto Gold + Crimson, Leap Crimson + Gold, sluice and canal Blue lines, Crimson behind the masonry gate, Gold above
  the crest (s 3598, h 11) and Crimson mid-plunge (s 3695, h 29), five Blue at the cove apexes.
* **Rings 33**, all on the main line, in course order from s 170; 5 aerial (through the temple arch at s 1010,
  one over each floating ramp, two over the plunge at s 3652/3742 on the 150-190 kt path); radius 5-7.
* **Hazards 20** (mine/drum/debris), on the inside of each arc, none in s 50-250, none `always`.
* **Ramps 5**: reef (1382, u -46, 16 x 26, lip 2.6), wood x2 (1590 yaw -16, 1950), barge (2290, 22 x 28, catastrophe), stone crest lip (3547).
* **Obstacles 28**, **destructibles 5** (scaffold, raft, two wooden piers, masonry gate), **curtains 3** (Grotto mouth
  25 m, sea-arch fall at s 1905, footbridge fall at s 3212, u 0, 14 x 12 m: hangs from the arch whose soffit is 15.2 m at the crown, 14.4 m at u +-7; was a free-floating 12 x 12 m at s 3270 u +8), **tunnel** (Grotto cave), **boosters 3** (sluice jets
  8 m/s^2 capped at 150 kt, canal jets 6 m/s^2 capped at 145 kt, flume jets capped at 170 kt: the arcs they run through
  corner at ~140 kt), no gates.
* **Checkpoints** (s, bonus): 0 Finish Line +14, 1250 Solar Arch +15, 1900 Sea Arch Gate +14, 2520 Colossus Dock +14,
  3100 Aqueduct Gate +16, 3430 Canal Gate +14 (s = 0 is the finish line: `RaceSession` pays it when a lap completes and
  sorts it last). `initialCountdown` 28 s: a driver averaging 80 % of 132 kt (54.3 m/s)
  reaches CP1 with 6.7 s left, never runs out over 3 laps, and the minimum slack stays under 18 s.
* `startS` 90. Pars: race 155 s (2:35, average 156 kt over 3 laps), slalom [58, 64, 72] and gauntlet [60, 67, 76]
  for one lap.

## 7. Known limitations and notes for other teams

* The planar Turtle plan was solved for closure (see the header of `solaris.ts`); changing any arc breaks it
  (the test asserts closure < 1 cm). Real `s` is planar distance plus the vertical arc length, +15.8 m after the plunge.
* Banking: capped at 6 deg because the scenery terrain pass probes "terrain above banked water" within 5 cm and failed
  at 8.5 deg; set `MAX_BANK_DEG` to 0 for flat water.
* Branch 3's ghost surface (branch s < 205, y +8.5..+9.3) is a spline convenience, not water: the sim should treat
  it as breakwater rock/quay (it is deliberately below the flight path so a short jump hits it, not phantom water).
* `Grotto Vault` has `requiresBoost` (the reef ramp wants ~135-150 kt, see section 4); `Breakwater Leap` does not set it but only
  exists on Laps 2-3 and needs 130+ kt. AI `targetSpeedKt` for the main line (150) is optimistic through the R 172-180
  S-bulges and U-turns; a curvature-based AI speed limit is advisable.
* Only the Grotto has a `tunnel`; skylight positions are in `SOLARIS_LANDMARKS.grottoSkylights` (two shafts).
* The main-route / cave time difference quoted in the spec (4.2 s) is 3.8 s of pure distance at 150 kt here; measured
  end to end it is 1.6-2.0 s at equal speed and 3.4-6 s against the AI's main-line pace (section 4). The rest is speed
  loss in the main drift and the Gold Core's Hyper-Surge (a sim behaviour, not data).
* Overspeed boats from the crest (210 kt, 4.6 s of air) land near s 4077 about 41 m right of the track centre line, 75 m before
  the finish; at 225 kt they land at s 4126 (26 m before the line), still inside the channel. The sprint S moves the
  racing line 41 m west of the plunge axis, so fast jumpers steer in the air.

## 8. Integration findings (real sim, AI and water packages)

* **Water sheets** (`findChannelOverlaps`, tests/tracks-water.test.ts): returns none. The alt is flat and carries the main's
  `waves` multiplier at its ends and the main has no bank where they touch; the Leap flume is a clean stack (>= 4.5 m above
  the sluice over every overlap) instead of a merge.
* **Mouths**: Grotto mouth 4 m inside the main half width (main widened to 57 there), Leap mouth 18 m inside, both rise
  <= 9 m (vault reach) and both have a ramp; the alt mouth is level, ~1-4 m past the main's edge (the generic entry test
  needs it outside) and its corridor (18 m wide, tapering) overlaps the main so boats just drive in. Solaris has no gates.
  `CheckpointDef` s = 0 is the finish and matches `RaceSession` (it pays when a lap completes).
* **AI** (12 AI boats, 3 laps on the real layout, no crashes, race finishes in ~190 s; solo lap 2 about 66-70 s): the AI
  takes the Inner Temple Run often and the Leap by Surge Vault (the Grotto is not used by the AI at all, see below); 0 stuck
  resets solo, 9-18 per 12-boat race (the s 380-520 funnel: a 95 m bay squeezes into the harbor mouth and the Inner Temple Run fork). The mouth is now 34 half
  width with pillars at u +-30 r 3.5 and columns at +-29.5, and the alt mouth sits at s 446 (18 m wide): over 3 seeds of 12-boat
  3-lap races, impacts >= 0.3 at s 380-520 fell from 61-77 to 38-49 per race, stuck resets there from ~20-25 to 6-12, light buoy
  scrapes from ~680 to 200-370, and the alt, previously never entered (0 boat-samples), is now driven 450-590 samples per race.
  (The old 25.4 / r 4 pillars left a 21 m half gap against the AI's 24.6 m line cap; the wider mouth leaves 26 m.) It ignores catastrophe-gated ramps as feeding
  ramps, so it never uses the barge ramp itself.
* **Pace**: corners of R 150-180 (about 2.4 km of the lap) cap corner speed at 110-145 kt, so an AI lap is ~66 s against a
  51.7 s/lap race par (155 s for 3 laps). Par is the catalogue's number; human drifting or a looser plan (larger U-turn
  radii) would be needed to hit it.
* **Review round 2** (independent real-physics rig + AI director; layout changes and what the sim owners still hold):
  * Reef ramp retuned from 22 x 40 / lip 6.5 at s 1388 u -44 to **16 x 26 / lip 2.6 at s 1382 u -46** (footprint 54.3 of
    the 55.4 m usable half width): gate 135 kt analytic, 120-185 kt real by lane/hull, nothing in at 110 kt; the Surge Vault
    route (vault at s 1345-1385) is verified from 90 kt. Two tests (`gates the reef ramp by speed with the real physics`,
    `keeps the Surge Vault route into the Grotto open`) and the `launch()` flip scan guard it.
  * Leap flume depth 5 -> 3.0 / 2.4 / 1.9 / 1.5 over its last 150 m (floor was 2-4.8 m over the sluice water, now >= 5.4 m
    at s 2880-2980); the terrain probe test passes; geometry, landings (barge flights 130-190 kt land on flume s 217-480),
    merge/exit and `findChannelOverlaps` are unchanged.
  * Barge ramp 22 x 28 (was 30 long; the Leap chord origin moved 1 m with the lip), `triggerS` 2095 -> 2030, one start-corridor
    Blue removed (s 345), Crimson cores doubled over both floating ramps (h 5 and 14), landmark note and lap length corrected.
  * **Not layout, reported to the sim owners:** the AI never uses the Grotto (`Racer.assessRamps` rejects ramps whose flight
    leaves 0.6 x half width of the ramp's branch; `rampsUsed` stays 0 in 12-boat races) and `world.destroyed[]` is never
    reset, so the Temple Run scaffold is one-shot for the whole race.

## Playability notes (integration pass)

* The main channel's wall is `open` over s 428-520 (`mainEnvelope`): the Inner Temple Run leaves through the left bank there, and
  `project()` only hands a hull to a branch once it is outside the main channel, so a solid buoy line made the shortcut unreachable
  (the AI pack piled up against it). The opening clock is 34 s (first gate Solar Arch at 1250 m).
