# FROSTMAW FJORD: layout reference (the Arctic technical ride)

Built in the "more tracks" job as a ride, not a loop of straights: the owner's complaint about the last course was "just a bunch of
straight aways ... you made a real race track instead of a theme park ride with hidden things to uncover". Frostmaw is real turns, real
climbs and drops, a different feel in every stretch, two big set pieces and a lap-2 catastrophe. The hidden routes are another agent's
(`src/tracks/layouts/frostmaw/secrets.ts` and `routes.ts`); this file covers the main loop and everything standing on it.

Authoring files: `src/tracks/layouts/frostmaw.ts` (`createFrostmawLayout()`, the assembly), and in `src/tracks/layouts/frostmaw/`:
`main.ts` (the planar plan, heights, widths, banks, waves), `landmarks.ts` (the named places everything else anchors on),
`items.ts` (pickups, rings, hazards, obstacles, ramps, destructibles, boosters, checkpoints, curtains, tunnels, the catastrophe and
the pars), `meta.ts` (`SECRET_COUNT`, `COURSE_PACE_ENTRY`), `routes.ts` (a stub that the secrets agent replaces wholesale). Distances
are real main-spline arc length `s` in metres, `u` is + right of travel (the lap turns LEFT, so + is the OUTSIDE of every corner),
heading 0 is north (-Z) and + turns left. The lap is **4858.0 m** (the catalogue says 4900, within 1%), 3 laps.

Tests: `tests/frostmaw-layout.test.ts` (the bar, closure, sectors, set pieces, items, SECRET_SPOTS clearance),
`tests/frostmaw-ai-race.test.ts` (12-boat, 3-lap AI races), `tests/frostmaw-playable.test.ts` (arcade, slalom and gauntlet end to
end, the pars, ramp and crest flights), plus the shared `tracks-layout`, `tracks-playable` and `tracks-gameplay` suites.

## 1. The bar and what the lap measures

The ride bar is measured by `tests/support/rideBar.ts` (`expectRideBar`) on the main loop alone:

| rule | bar | frostmaw |
| :-- | :-- | :-- |
| lap length | within 2% of the catalogue's 4900 m | 4858 m |
| radius over 400 m | at most 30% of the lap | 23.5% |
| near-straights over 300 m | none, except one named set piece of at most 700 m | one: Icebreaker Strait, 530 m at s 1979 |
| real turns (R 300 or less, 30 degrees or more) | at least 12 | 16 |
| climbs or drops of 8 m or more within 300 m | at least 3 | 2 climbs, 2 drops (relief 44.5 m, total climb 59 m) |

`barSummary` of the committed build: `lap 4858 m, over-400 share 23.5%, near-straights over 300 m 530@1979, longest 530 m, turns 16,
climbs 2 drops 2 (relief 44.5 m, total climb 59 m), rings 28, checkpoints 7, catastrophe laps 2`. The strait is authored as 470 m of
straight; the driven spline starts easing into the next bend about 40 m early, so it measures 530 m. That is the one long run, and it
is where the icebreaker is.

## 2. The ten sectors

`FROST_SECTORS` in `landmarks.ts` is the published stable table (the scenery and the secrets agent anchor on it; the layout test fails
when a boundary drifts more than 1.5 m from the geometry). Each starts where the last ends.

| # | sector | s | water height | what happens |
| --: | :-- | :-- | :-- | :-- |
| 1 | Harbor Mouth | 0-519 | 0 m | wide black-cobalt water, brash ice drifting, three easy S-bends (L40 R80 L40 at R150): a warm-up with room to pass |
| 2 | Shelf Climb | 519-755 | 0 to 42 m | the first big bend (L90 at R150) with the water climbing the fjord wall on jets: the lap starts to lift |
| 3 | Blue Gorge | 755-1256 | 42 to 44.5 m | narrow hard-blue-ice walls, three tight S-bends at R120 and a drip curtain: technical, enclosed, loud |
| 4 | Calving Glacier | 1256-1491 | about 42 m | a sweeping left (L90 at R150) under the glacier face; on lap 2 the face lets go and the corner is full of ice |
| 5 | Terrace Steps | 1491-2011 | 42 to 26 m | two 8 m drops down meltwater terraces with S-bends between them: the first real fall |
| 6 | Icebreaker Strait | 2011-2481 | 26 m | the one long run: jets, a brash-ice field and a nuclear icebreaker alongside. Power and jumps |
| 7 | Aurora Cavern | 2481-3107 | 26 to 2 m | into the ice: a full R90 spiral that drops 24 m and passes under its own entry, aurora light on the walls |
| 8 | Skerry Bay | 3107-3762 | 2 to 16 m | out into open water: a wide corner and three sweeping S-bends (R200) between skerries while the water rises |
| 9 | Meltwater Cascade | 3762-4345 | 16 to 0 m | two R80 hairpins down a 16 m meltwater staircase and a waterfall between them |
| 10 | Home Glide | 4345-4858 | 0 m | the fast left onto the home straight, one last ice-floe jump and the harbor opening again |

The lap runs counter-clockwise on the map: north up the harbor, west along the gorge, south down the glacier wall (strait and
cavern), east across the bay, back north through the cascade and the glide home. The closing section (the glide) is solved at build
time so the loop closes to under 0.01 m. The cavern spiral crosses UNDER its own entry with an 18 m or better gap; no other part of
the lap crosses itself.

How it feels in the order of the lap (from `main.ts`): the width goes from 32-38 m half-width in the harbor down to about 25 m in the
gorge and back to 28-32 m at the glacier, walls are hard or soft ice (never `open`, so the hidden routes need explicit doorways),
banks reach 16 degrees in the bends, waves run 0.12-0.55 along the lap and `targetSpeedKt` is 120 on the main loop.

## 3. The two signature set pieces

**Nuclear Icebreaker (s 2200-2400, the strait).** A nuclear icebreaker ploughs the strait beside the racing line. Its hull is a row of
six barge obstacles along the left wall (s 2255-2330, lane -0.8, r 6, h 10). The bow wave (a 4 m reef ramp, s 2205, u +8) and the stern
wake (a 3 m reef ramp, s 2380, u -6) are two jumps on the open water beside the hull, and a three-slab brash-ice field (destructible
floes at 2095, 2125 and 2155) leads into it. A gold pod sits at each apex (s 2255 and s 2423, hung 4.8 m and 3.6 m up), with an
aerial ring over each. The stern wake lands in the soft zone 2415-2475, 30 m before the cave mouth. The strait jets (s 2035-2175,
accel 6, 125 kt) are the run-in.

**Calving Glacier (s 1120-1491, the glacier corner).** On lap 1 the glacier face only looms and the corner is open. On lap 2, when
the leader passes s 1120 (the end of the third gorge bend), the face calves: after 3.2 s a slab hits the water at the apex of the
corner (s 1390, u +12), two rings of waves run down the fjord (amplitude 4.2 m and 2.4 m), and from then on (laps 2 and 3) five
icebergs stand on the inside and in the middle of the corner and a 3 m slab ramp (slope 0.1; 1.8 m never left the water) rises in the middle of it. Everything that
exists only afterwards carries `catastrophe: 'calving'`. The corner is a R150 arc. The bergs stand on the inside and in the middle
(lanes -0.6 to +0.2, s 1295-1450) and the slab ramp is 14 m wide at u +4, so the outside 16 m of the corner stays clear for the
secrets agent's Calving Flank Channel (the layout test checks it). The pack has to thread the bergs at speed, which is where the
wall-contact hot spot of the AI races is (s 1400-1500).

The other set pieces (`FROST_SET_PIECES`): the Aurora Cavern spiral (a `cave` tunnel around the R90 circle), the Meltwater Cascade
(two R80 hairpins around a 50 m waterfall straight, a penstock current under the second), the Terrace Steps (two 8 m drops of
7 degrees with a flat terrace between them) and the Floe Jump (a 3 m stone lip on the home straight landing in the soft zone
4745-4858). The Geothermal Ice-Bridge Vault is a SECRET and belongs to the secrets agent.

## 4. The vertical plan (main.ts `FROST_Y`)

All slopes are under 7-8 degrees with eases of 25-80 m, so the boat stays glued (ENGINE.md section 3.2 of the ride handoff), and the
only flights are the ramps' own. Keys, in order: harbor 0 m; a long climb up the shelf to 42 m (eased 60 m); the gorge crest 44.5 m;
the terraces step 42 to 34 to 26 m (two 8 m falls, eased 25 m); the strait flat at 26 m; the spiral drop to 2 m (24 m over the
566 m circle); the bay rising to 16 m; the cascade falling to 0 m; the glide flat. A crest and ramp census (cruise and Overdrive, three hulls, no
reset and no hard landing) is in `tests/frostmaw-playable.test.ts`. Overdrive pilots skim the gentle ramps (3-4 m over 48 m) and fly
nothing, so the apex gold is for boats at 100-135 kt.

## 5. The items

Counts of the assembled main layout: 63 pickups (49 blue, 11 crimson, 3 gold), 28 rings (4 aerial, h 6 or more), 23 hazards (8
mines, 7 drums, 8 debris), 25 obstacles (19 rocks, 6 barges), 5 ramps, 9 destructibles, 3 boosters, 4 curtains, 1 tunnel, 1
catastrophe, 3 landing zones, 7 checkpoints, no gates. `startS` is 100 (the front grid row; the first bend begins at s 80) and the
countdown is 27 s.

- **Pickups**: blue on the racing line, crimson behind the three caches (breakable strips on the wall), gold only where it costs
  something: the bow wave apex (s 2255), the stern wake apex (s 2423) and the floe apex (s 4732).
- **Rings** (the slalom): 24 ground rings from s 180 every 195 m, plus four aerial rings (h 6.5 or more, radius 7.5-8): the glacier
  apex (s 1420, u +9), over the bow wave (s 2255, h 7), over the stern wake (s 2423, h 6.5) and over the floe jump (s 4732, h 6.5).
  The main loop carries 28; **the hidden routes may add at most 8**, because the shared rule is 28-36 rings in total.
- **Hazards**: mines, drums and debris, none of them `always`, none in the start grid.
- **Obstacles**: wall-hugging pillars (lane +-0.92) in the gorge, terraces, cascade, harbor and bay so that no obstacle can stop a
  boat dead against a wall (the shared playable test counts them); six icebreaker barges; five post-calving icebergs.
- **Ramps** (`FROST_RAMPS`, the order matters: a route's ramp indices start at `FROST_RAMPS.length` = 5): calvingSlab (after the
  calving), bowWave, sternWake, skerryHop, floeJump. All sit on water with R above 190 (the gated slab needs R above 140 and a
  height of 2 m or less).
- **Checkpoints**: seven, at s 0, 690, 1380, 2050, 2760, 3450 and 4150, each +16 s. The clock slack at 80% of 132 kt is inside the
  shared 1.5-18 s rule and an AI-driven player never comes under 12.8 s of clock.
- **Boosters**: shelf jets (s 575-735, 118 kt), strait jets (2035-2175, 125 kt) and the cascade penstock (4150-4300, 112 kt).

## 6. SECRET_SPOTS (for the hidden routes)

`FROST_SECRET_SPOTS` in `landmarks.ts` lists five candidate places, not commitments. Each range is wide and level, has no ramp,
obstacle or hazard of the main loop within 40 m (the layout test checks it, lateral-aware: the outer 16 m on the spot's side),
sits on a hard or soft wall (never `open`) and lies outside the cavern spiral. Sides: +1 is the right of travel, the OUTSIDE of every
left corner.

| id | name | mouth s | rejoin s | side |
| :-- | :-- | :-- | :-- | :-- |
| vault | Geothermal Ice-Bridge Vault | 3235-3335 | 3690-3762 | -1 (inside of the bay corner) |
| crevasse | Crevasse | 1900-1975 | 2250-2330 | +1 (right wall, terrace exit to strait) |
| veil | Meltwater Veil | 3790-3860 | 4290-4345 | +1 (outside of the first cascade hairpin) |
| flank | Calving Flank Channel | 1262-1330 | 1440-1491 | +1, opens only after the calving (`catastrophe: 'calving'`) |
| harbor | Drydock Pocket | 150-300 | 470-519 | -1 (inside of the first S-bend, an easy find) |

The routes contract is in the header of `routes.ts`: `buildRoutes({ main, rampBase, catastropheIds })` returns the `BranchDef`s and the
`RouteItems`. A hidden route is a `BranchDef` with `secret`, `doorway`, `kind: 'alt'` and `ai: 'never'`; main-line walls stay
`hard` or `soft` so a doorway is the only way in. The secrets agent must keep the total ring count at most 36 (the main loop has 28)
and must deliver as many hidden routes as `SECRET_COUNT` in `meta.ts` (5), which the layout reports as `secretCount`.

## 7. The AI and the pace

The AI drives the whole lap (`tests/frostmaw-ai-race.test.ts`, the shared `tests/support/aiRace.ts` rig, 12 boats, 3 laps, full
physics, the catalog waves). Measured on the committed build:

| run | finished | 3-lap best / median | wall events | resets | stuck |
| :-- | :-- | :-- | :-- | :-- | :-- |
| bare loop, seed 1 (no items) | 12/12 | 229 / 245 s | 308 | 0 | 0.0 s |
| full, seed 1 | 12/12 | 240 / 250 s | 457 | 0 | 0.3 s |
| full, seed 2 | 12/12 | 234 / 253 s | 356 | 0 | 0.0 s |
| full, seed 3 | 12/12 | 232 / 246 s | 408 | 0 | 0.0 s |

No boat took a hidden route (rivals never do). The hot spots for wall contact are the glacier exit into the first terrace S-bend
(s 1400-1500) and the terrace exit (s 1800); the test caps wall events at 700 per race.

`COURSE_PACE_ENTRY` in `meta.ts` is `{ trimKt: 0, catchShare: 1 }`: neutral. An AI-driven PLAYER boat in a 12-boat arcade race places
4-6th with the Valkyrie, 7-10th with the Kraken and 1-4th with the Barracuda against these rivals (finish 237-263 s, best rival 230-237 s),
which is mid-pack, so no trim was applied. If a person finds the field too fast or too slow, change the trim there, not the AI.

## 8. Medal pars (how they were set)

`layout.par` is `{ race: 193, slalom: [73, 82, 92], gauntlet: [74, 84, 94] }` (`frostPars()` in `items.ts`). They follow the rule the
shipped courses' pars were set by, from scripted driver runs, not from a person:

- **Race par 193 s (3:13)** = 0.77 of the AI field's three-lap median. The four 12-boat races above had medians of 245, 250, 253
  and 246 s (about 250 s), so 0.77 x 250 = 193. The catalogue's `parTime` is still the placeholder `'—'`: the integrator sets it from `layout.par.race`.
- **Slalom and gauntlet [gold, silver, bronze]** = 0.88, 0.99 and 1.11 of the game AI's one-lap time on the main line, driving the
  player's boat solo through `RaceSession` for each of the nine hulls. Gauntlet: 79.6-89.8 s, median 84.5 s, gives 74/84/94. Slalom:
  79.1-88.3 s clean, median 82.4 s, gives 73/82/91. The slalom lap is judged WITHOUT the +2.5 s a missed ring costs, because the
  headless driver chases no rings. All 18 runs finished with no reset. (After the ramp review the slalom laps run 76.9-91.3 s,
  median 82.3, so the slalom bronze went from 91 to 92; the gauntlet pars were left alone.)
- `tests/frostmaw-playable.test.ts` pins these: the fastest (Sunrunner), a middle (Barracuda) and the two slowest (Spectre, Kraken)
  hulls all finish a one-lap solo run under the bronze par and over the gold par. NO PERSON HAS RACED THIS LAP: check the solo pars in a
  playtest. A scripted driver that neither boosts nor aims is not a gold medal; a good player with Overdrive and the rings should beat it.

## 9. Bright edge markers (nothing may be an overlay or filter)

The dark fjord water and the white glacier walls need the edge of the water to read at speed. Edge markers must be REAL GEOMETRY in
the world, lit by the scene lights or self-lit (emissive meshes, light buoys, pylons, ice poles with a glow material), never a screen
overlay, a post-process filter or a decal drawn over the frame. Where they belong, by real `s`:

- Gorge bend apexes (about s 850, 1005 and 1165): the outside wall of each S-bend, both edges at the 25 m half-width pinch.
- The Glacier corner (s 1250-1490): the OUTSIDE rail, which is the glacier face; after the calving also a light on each iceberg.
- Terrace crests (the lips of the two 8 m drops, about s 1600-1650 and 1760-1810): a row of poles at each lip, because the water
  falls away and the next bend is hidden.
- The strait (s 2011-2481): the left wall behind the icebreaker hull and a pair of buoys at each ramp lip (s 2205, 2380).
- The cave mouth and exit (s 2481 and 3107), the spiral's inside edge on the descent and the crossing point under the entry (about s
  2511 and 3077).
- Skerry Bay apexes (about s 3395, 3553 and 3711) on the skerry side, and the first hairpin of the cascade (about s 3890) and the second
  (about s 4190) on their OUTSIDE rails, with the waterfall line at s 4040 lit.
- The Floe Jump lip at s 4690 and the soft landing zone 4745-4858: yellow poles at the lip, a green row on the landing.

## 10. What needs a shared change

- The catalogue's `parTime` for frostmaw is the placeholder `'—'` in `trackCatalog.ts`: the integrator sets it from `layout.par.race`
  (3:13).
- WAVES live in `src/tracks/trackCatalog.ts`, which the course agents do not own. The catalogue's frostmaw waves (wind 8, swell 0.6)
  were used for every measurement above (the AI races, the flights, the pars). If playtests find the strait too flat for the wake
  ramps or the bay too choppy, the change is there, not in the layout, and the pars should be re-measured.

## 11. NOT VERIFIED

Nothing visual was checked; the course has not been looked at in a browser or raced by a person. Not checked: how the ramps, the
curtains, the cave and the calving READ on screen; whether the walls and bergs look right; the feel of the climbs and drops at human
speeds; whether the human-feel pars (above) are right; the bright edge markers (above); the scenery agent's world; and the hidden
routes (not built yet: the stub `routes.ts` has no branches, so the shared "extra branches" rule and the wiring test "hidden finds 0
vs 5" fail until the secrets agent lands). Physics checks (AI races, solo runs, the Overdrive flight census) pass headlessly.

## Ramp heights are above the water at the lip (since the ramp review)

`RampDef.height` of the three v0.4.0 courses is fitted to the track under the ramp when the layout is assembled (`fitRampsToGrade`,
`src/tracks/ramps.ts`): the wedge starts flush with the water at its foot and `height - grade` is what the lip stands above the
water at the lip (`footDy` and `grade` are written on the def). The tables in `landmarks.ts` still hold the authored lip height
above the water. See `docs/review/RAMP-REVIEW.md`.
