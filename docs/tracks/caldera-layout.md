# CALDERA ABYSS: layout notes

Course id `caldera`, factory `createCalderaLayout()` (`src/tracks/layouts/caldera.ts`), catalog length 5450 m (the main loop is
5440 m), 3 laps, "Expert Endgame Finale", 4 stars. The owner's complaint about the last course was "just a bunch of straight
aways": Caldera is built as a ride. A lap is a run of named stretches that each feel different: a sweeping cape, a bay of S-bends
with geysers, a winding cave with two drops, a 270 degree whirlpool, a climb through basalt arches and a 36 m leap at the end.

Files (all mine): `src/tracks/layouts/caldera.ts`, `caldera/main.ts` (plan, elevation, widths, water fields), `caldera/landmarks.ts`
(everything the other agents anchor on), `caldera/items.ts` (objects, pars, clock), `caldera/meta.ts`, and the tests
`tests/caldera-layout.test.ts`, `tests/caldera-playable.test.ts`, `tests/caldera-ai-race.test.ts`. `caldera/routes.ts` is a stub
the secrets agent replaces; `caldera/secrets.ts` is theirs.

All distances below are real arc length `s` along the main loop (what `TrackSpline` and every test use), not the planar turtle
distance (`calderaSOfD` maps one to the other; they differ by about 11 m over the lap).

## 1. The bar (tests/support/rideBar.ts, `barSummary` of the shipped layout)

`caldera: lap 5440 m, over-400 share 26.7%, near-straights over 300 m 660@4900, longest 660 m, turns 16, climbs 2 drops 2 (relief
58.1 m, total climb 68 m), hidden routes 0, hiding kinds 0, rings 30, checkpoints 9, catastrophe laps 2`

| bar item | measured | limit |
|---|---|---|
| lap | 5440 m | 5450 +- 2% |
| share at radius over 400 m | 26.7% | 30% |
| near-straights over 300 m | one, 660 m at s 4900 (the Leap straight) | one set piece, 700 m |
| real turns | 16 | 12 |
| climbs or drops of 8 m or more within 300 m | 4 (+9.7 m at 1150, -15.8 m at 2180, +26.4 m at 3990, -36 m at 5040) | 3 |
| set pieces | 4 (`SET_PIECES`: Geyser Bay, Magma Tube Cavern, Whirlpool Slingshot, Magma Falls Leap) | 2 |
| catastrophe | rig collapse and maelstrom, `triggerLap: 2` | lap 2 |

The hidden-route numbers (0 routes) are the secrets agent's: `routes.ts` is a stub, so `tests/tracks-layout.test.ts -t caldera`
still fails "extra branches >= 3" and has an empty "shortcuts" suite until their routes are in.

## 2. The plan (real s)

Heading 0 is north (-Z), + is left. Net heading round the lap is +360: the sweep (+180), the whirl (+270) and the rim (-90) add up
to it and every other part nets zero. The loop is closed by two solved straights (`approach` 35 m, the lane change in `gauntA` 75 m),
closure error 1e-10 m, heading 1e-12 degrees; the module throws if a straight would drop under 5 m or the heading is off by 0.01.

| segment | s | what |
|---|---|---|
| grid | 0-120 | start basin, the grid at s 60 (`CALDERA_START_S`), the finish line at 0 |
| sweep | 120-670 | Cape Sweep: one 180 degree left at R 175, 80 to 90 m wide, sea level |
| bayA | 670-933 | Geyser Bay: +30 / -60 at R 150 round basalt arches |
| mound | 933-1118 | the only straight of the bay's first half: 185 m, the first mound (a small hop) |
| bayB | 1118-1461 | +60 / -60 at R 150; climbs 10 m onto the lava shelf |
| geyser | 1461-1723 | the Great Geyser straight, 262 m on the +10 m shelf |
| bayC | 1723-1801 | +30 at R 150 into the cave mouth |
| cavern | 1801-2597 | Magma Tube Cavern: six turns at R 125 (+40 -55 +55 -55 +55 -40), 25 m between them, 46 to 52 m wide; drops 14 m (1817-2064) and 15 m (2135-2438) |
| approach | 2597-2632 | the exit into the basin |
| whirl | 2632-3810 | Whirlpool Slingshot: 270 degrees at R 250, 88 m wide, basin floor -22 m |
| rim | 3810-4006 | -90 degrees at R 125 back onto the northbound leg |
| gauntA-C | 4006-4912 | Basalt Arch Gauntlet: a lane change, a weave, a weave and a last wiggle (R 130-150), 52 to 56 m wide, two climbs of 29 m with a flat terrace at +7 m between them (3936-4336 and 4426-4836) |
| plateau | 4912-5042 | the flat run-up at +36 m (the Leap straight is the plateau plus the finish run: 660 m) |
| leap | 5042-5440 | lip at 5042.2, a 29 degree eased face to the foot at 5151.3, then sea level to the line |

Real turns (`s: direction heading / min radius`): 130 L204/149, 780 R57/142, 1120 L57/143, 1310 R57/144, 1730 L67/124,
1920 R50/119, 2060 L53/121, 2210 R50/118, 2350 L53/122, 2500 R36/120, 2640 L266/240, 3820 R133/122, 4220 L46/142, 4380 R48/136,
4540 L80/125, 4820 R31/124. The smallest radius anywhere is 118 m (the shared layout test wants over 70 m).

Lateral clearance: parts of the loop more than 300 m apart stay at least 136 m apart (nearest at s 2280 / 3970), so the drawn
cave shell and the arches never meet another stretch.

### Sectors (`SECTORS`, `STRETCHES` in landmarks.ts)

startBasin 0-120 (Ash Basin), emberSweep 120-670 (Cape Sweep), geyserBay 670-1801, magmaTubeCavern 1801-2632,
whirlpoolSlingshot 2632-4006, basaltArchGauntlet 4006-4912, lavaFallsApproach 4912-5022, magmaFallsLeap 5022-5440. The sectors tile
the lap with no gap (tested). `STRETCHES` names the places items anchor on (mound straight, Great Geyser straight, cavern mouth drop,
winding, deep drop, whirl entry, rim, the climbs, the run-up, the face, the landing).

## 3. Elevation, and what the engine does with it

Heights (`HEIGHTS`): sea level 0 for the start basin, sweep and first bay half; +10 m on the lava shelf (bayB climb, Great Geyser);
-4 m at the cave's first step; -22 m on the basin floor (whirl and rim); the gauntlet climbs to +36 m; the face falls back to 0.
Relief 58 m. A boat in a climb at 150 kt sees at most 6.2 degrees (the steepest grade before the Leap face is tested to stay under 15).

The rules this elevation was tuned by (ENGINE.md section 3.2, confirmed on the real physics here):

* A flat-ended rise of `h` metres over `L` metres peaks at `6h/L^2` of vertical curvature, and a hull leaves the water on a crest where
  `v^2 * k` passes g. At 175 kt (90 m/s, Overdrive) that is 1.2e-3 per metre. The steepest crest of the lap (outside the Leap lip) is
  -1.14e-3 at s 1830-1850 (the cave's first drop); the tests keep every crest above -1.2e-3 and the Leap lip below the 125 kt limit.
* The first version had four terraces of 14 m over 150 m (3.7e-3): the AI field left the water at the top of every step (25 m
  flights at s 4680 and 4840). They are now two climbs of 29 m over 400 m (1.1e-3). The cave's drops were 14 m over 150 m and 18 m
  over 250 m and are now 14 m over 250 m and 15 m over 300 m.
* **Bank is not only decoration.** The surface is tilted by the bank, so a boat that drifts to the outer wall of a banked turn rides up
  the bank and leaves the water at the wall. With the first 16 degree camber the 12-boat field made 20-40 m flights off wall hits in the
  cave and the cave mouth; at 22 degrees it was worse (50 flights over 8 m); with the camber capped at 7 degrees (`MAX_BANK_DEG`,
  1100 degrees per rad/m) and the R125 cave the 12-boat field makes eight flights over 8 m outside the Leap in three laps (the
  highest 21.7 m and 3.8 s, off a wall hit at the end of bay B). Scenery must not add banked edges.
* Cave radius matters more than width: R 95-105 m with 15 m between the turns gave the field 230-320 wall events a race and one boat
  stuck against the wall for 6 s on seed 2. R 125 m arcs of 40 and 55 degrees with 25 m between them keep the same net displacement
  (so the loop still closes) and give 135-198 wall events and no stuck boat.

The Great Geyser hop and the arch hop are hops, not launchers (section 6). Wave direction in the catalog is 140 degrees, so the
north-bound stretches (gauntlet, plateau, Leap) are head seas and the south-bound ones (bay, cave, whirl) are following seas: a steep wave met head-on
adds vertical speed at a ramp (the derrick plank's census read 14-15 m/s of vertical speed until the whirl's waves were calmed to 0.6-0.7).

## 4. Water fields

Half width (m): 46 at the grid, 40 to 36 through the sweep, 32 to 36 in the bay, 30 on the approach to the cave, **23 to 26 in the
cave**, 28 to 44 into the basin, 44 across the whirl, 34 at the rim, 26 to 28 in the gauntlet, then 32 / 40 / 48 / 50 over the last
100 m of the plateau and the face, 46 on the landing. Waves (multiplier on the catalog set): 0.3 start, 0.55-0.95 sweep and bay, 1.1
at the Great Geyser, 0.4-0.45 in the cave, 0.6 in the whirl, 0.7 on the rim, 0.75 to 0.35 in the gauntlet, 0.2 on the plateau.
Current: 1.5 m/s in the bay, 3 in the cave, 5 to 9 m/s round the whirl, 3 on the rim, fading to 0 at the top of the gauntlet.
Walls: soft at the start, hard from the sweep to 90 m before the lip, soft again for the leap.

## 5. Objects

Main-loop counts: 52 pickups, 30 rings, 26 obstacles (23 standing and 3 that stand only after the collapse: two wrecks and the crane), 22 hazards, 4
destructibles, 5 ramps, 2 boosters, 0 gates, 5 curtains, 1 tunnel, 9 checkpoints, 1 catastrophe. `secretCount` is 5 (`SECRET_COUNT`
in meta.ts).

| thing | s | notes |
|---|---|---|
| ramp 0, first mound | 943, right of centre | 20 wide x 22 long, 2.2 m high (v0.4.0 had 1.0 m, which never left the water): a hop of a second or two (no jet: the straight is only 185 m) |
| ramp 1, Great Geyser | 1474, right of centre | 24 x 26 m, 2.4 m high: a hop of up to 1.8 s and 6.1 m, lands on its own straight (7 m past it at worst) |
| ramp 2, arch hop | 4212, right half | 18 x 20 m, 2.4 m high above the water at its lip, on the first gauntlet climb |
| ramp 3, the Leap | 5025-5059, the whole channel | 60 x 34 m, 2.0 m, lip at 5042 |
| ramp 4, derrick plank | 3186 | only after the rig collapse (`catastrophe: rigCollapse`), 12 x 26 m, inner third of the rim |
| booster, geyser jet | 1479-1505 | accel 14, to 170 kt |
| booster, vortex | 2750-3751 | accel 5, to 165 kt, the whole whirl |
| curtains | 1929, 2088, 2247, 2470 (waterfall), 4638 (veil) | 22 x 24 m in the cave, 26 x 26 m in the gauntlet |
| tunnel | 1825-2573, `cave`, 34 m | a drawn shell round a flat channel, no ceiling in the physics |
| destructibles | 505, 1762, 2295, 4787 | masonry |
| checkpoints | 0, 696, 1487, 2199, 2926, 3598, 4305, 4797, 4990 | +14 s each, 30 s at GO (`CALDERA_COUNTDOWN`) |
| pickups of note | 1500-1547 crimson chain above the Great Geyser; gold at 2175, 3221, 5162 (in the air of the Leap) | blue chains in every stretch; crimson on the plateau (4938, 4975) |

Rings (30, in course order): 257 422 587 762 881 1026 1221 1375 1508 1539 1623 1762 1897 2040 2215 2358 2517 2809 3103 3398 3669 3908
4118 4305 4590 4860 4959 5082 5147 5320. Two stand in the air of the Leap (5082, 5147).

The positions of ramps, boosters, curtains, tunnels and destructibles are also what `createCalderaLayout()` returns; the scenery
agent should read them from the layout, not from this table.

### The rig collapse (`CATASTROPHE`, `rigCollapse`)

Armed when the leader reaches lap 2 and `mainS >= 2614` (the middle of the approach); the rig falls 3 s later, 117-128 s into the
race with the three hulls measured. The splash is at s 2985 on the inner side of the whirl (u -30, y -24). Two rings (20 m/s, 3.4 m and
13 m/s, 2.6 m, the second 3.2 s later) cross the basin; a bore runs along the rim against the travel direction. After it: the wreck
(3138, 3280), a crane (3221) and the plank ramp (3186) stand on the inner third of the rim. The impact shove is local (60 m).

## 6. The Leap

The lip is at s 5042.2 (the plateau at +36 m runs flat to it), the face falls 36 m in 109 m (gradient 0.55 after a 36 m ease) to sea
level, and the landing zone runs from the foot of the face (5151.3) to the line and on over the start straight to s 120 (heavy fall
46 m/s and 38 m/s, +10 degrees of tolerance). A wedge ramp 34 x 60 m, 2 m high, ends exactly on the lip. The lip is 390 m before the
line: an earlier version with the lip 330 m before it sent Overdrive boats 447 m past the lip, over the line.

Sweep (a heading-hold pilot from the start of the approach, all nine hulls, 105 and 125 kt, with and without Overdrive, on the line
and 14 m to either side: 108 flights): every one flies (peak 32-39 m over the water, 3.2 to 3.4 s of air), lands 202-355 m past the
lip (zone 109 to 398 m past), grade 0 (clean), no tumble, inside the track (at least 29 m inside the edge), no wall touched. Fall speed at
touchdown at most 28 m/s. `tests/caldera-playable.test.ts` runs the same sweep.

## 7. Where secrets stand (`SECRET_SPOTS`, for the secrets agent)

Each spot has a mouth and a rejoin range (s and side). The main loop keeps ramps, obstacles, destructibles and hazards off the used
side of both ranges (tested); boosters and curtains are not checked, none stand in them.

| id | kind | mouth s | rejoin s | side |
|---|---|---|---|---|
| lavaTubeSkip | curtain | 285-422 | 560-696 | left |
| geyserLedge | jump | 1566-1670 | 1702-1801 | right |
| obsidianWall | panel | 4386-4508 | 4724-4850 | right |
| toppledRigSpur | event (opens after the collapse) | 2891-3103 | 3362-3633 | left |
| steamVentGate | timed | 952-1100 | 1461-1539 | left |

The ranges are wide (half width 26 m or more) and level, so a doorway can open in the wall there. Each spot's `hosts` text in
landmarks.ts says what the main loop looks like there. The clue (a named piece of scenery or paint at each mouth) is the scenery
agent's; the route and the clue names are the secrets agent's.

## 8. Pars, the clock, the AI field

**Race par 195 s.** The 12-boat AI race on seeds 1, 2 and 3 (`tests/support/aiRace.ts`, 3 laps, items on): 3-lap medians 254, 253
and 252 s, bests 230-234 s. The shipped courses set the race par at 0.77 of the field's median (170 s against 221 s, the ride 195 s
against 253 s): 0.77 x 253 = 195.

**Slalom 71 / 80 / 90 s, gauntlet 79 / 88 / 99 s [gold, silver, bronze].** The rule of the other courses: 0.88 / 0.99 / 1.11 of the
median of the game AI's one-lap time with the ring penalties taken out. The AI ('apexCarver', as the player, solo, arcade physics)
drives all nine hulls round one lap in 76.5 to 88.7 s of slalom (median 80.8 s; sunrunner 77.9, valkyrie 78.6, kraken 86.2) and 80.5
to 94.7 s of gauntlet (median 89.3 s). No scripted keyboard player was run on this lap and no person has raced it: check the solo pars
in a playtest. `tests/caldera-playable.test.ts` keeps a light, a middle and a heavy hull between gold x 0.9 and bronze x 1.05.

**Clock.** 30 s at GO and +14 s at each of 9 checkpoints. The AI as the player in the 12-boat arcade race finishes with the clock
never under 14.4 s (sunrunner 15.5, barracuda 14.4, kraken 16.1) at the first checkpoint or the second.

**AI races (seeds 1, 2, 3).** 12 of 12 finish in 269-273 s of simulated time, zero resets, no boat stuck (0.0 s on all three), 135, 198 and
154 wall events (the ride's bar is 520), the busiest 100 m cell has 13 to 19, no rival on a hidden route. `COURSE_PACE_ENTRY` in meta.ts stays
neutral (`trimKt 0, catchShare 1`): the field is within 10% from first to last and nothing needs trimming.

## 9. Visibility, for the scenery agent (nothing here is verified by eye: NOT VERIFIED)

The brief's rule is that the game is clearly visible at all times, in the ember haze above all, with no overlay or filter: the sky,
fog and light are world surfaces. Where the layout needs lit markers and brightness floors:

* **The cave (1825-2573)** is the darkest stretch and the narrowest (46 to 52 m of water between walls that turn every 150 m at
  60-70 m/s). Lit edge markers on both walls at the half-width line (23-26 m) at least every 25 m, brighter than the shell; the four
  magma curtains (1929, 2088, 2247, 2470) emissive, never black slabs; an ambient floor under the shell so water and hull are readable
  at the entry (the mouth at 1801-1830 is also the first drop). Fog far plane at least 150 m inside the cave.
* **The whirlpool basin (floor -22 m, 2632-3810)** sits in a bowl: lit rim markers on the outer line (u about +-44 m) and the current's
  direction on the surface, a floor on the ambient light so the water is never black ('flat black water' in the start sector's text is
  a mood, not a luminance: keep the surface above a fixed minimum).
* **The Leap (4912-5440):** the plateau is the fastest stretch (Overdrive at 170 kt covers 260 m in 3 s), so fog far plane at least 400 m
  here; a lit lip stripe across the whole channel at s 5042, lit guide lights down the face, beacons at the foot of the face (5151) and
  along the landing zone to the finish gate. The rings in the air (5082, 5147) emissive.
* **Arches and pylons** of the bay and the gauntlet: lit tops; the arches over the S-bends are the only things to aim at in the haze.
* **The start basin** (the grid and the landing, "ash basin"): lit lane markers along both edges from s 5151 through the line to 120.
* **Route edges:** every secret mouth in section 7 needs its named clue lit at least as bright as the wall around it.
* Do not add bank to the scenery, do not add a banked drawn edge on the water: bank is part of the physics (section 3).
* Pulsing is fine, strobing is not: the flash-safety registry (`src/core/flashSafety.ts`) takes every new flashing pattern.

## 10. What was checked and what was not

Checked on the real physics: the bar numbers; plan closure and key order; clearance of every main-loop object from the secret spots;
the Leap sweep; the three hop ramps with Overdrive; the centre line's crests; three AI races; the arcade, slalom and gauntlet end to
end; the pars. Not checked: anything visual (no GPU here: every lit marker, haze, fog and colour in section 9 is **NOT VERIFIED**);
play by a person (the solo pars are the AI's, not a keyboard player's); the hidden routes (not built yet); online play and the
championship; the frame rate.

Shared files needing a change (not made here, the lead decides): `trackCatalog.ts` `parTime` for caldera ('--' now; the race par of
the layout is 195 s, 3:15), and `playable: true` when the course opens. The catalog wave set (wind direction 140 degrees) makes the
north-bound stretches head seas and the ramps there are the ones sensitive to wave phase; the course's own waves are kept low where a ramp stands.

## 11. Running the checks

```
npm run typecheck
npx vitest run tests/caldera-layout.test.ts tests/caldera-playable.test.ts tests/caldera-ai-race.test.ts
STORMWAKE_READY=caldera npx vitest run tests/tracks-layout.test.ts tests/tracks-playable.test.ts tests/tracks-gameplay.test.ts -t caldera
```

`caldera-ai-race` takes about 45 s and `caldera-playable` about 50 s. The shared run fails only the secrets agent's two items
(extra branches, the empty shortcuts suite) until `routes.ts` is theirs.
