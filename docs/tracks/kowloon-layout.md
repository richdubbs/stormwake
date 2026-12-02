# KOWLOON DELUGE: layout notes

Source of truth: `src/tracks/layouts/kowloon.ts` (assembly), `kowloon/main.ts` (the lap), `kowloon/landmarks.ts` (every place and
number the other agents anchor on), `kowloon/items.ts` (what lies on the water), `kowloon/meta.ts` (secret count, AI pace),
`kowloon/routes.ts` (a STUB: the secrets agent replaces it wholesale). Tests: `tests/kowloon-layout.test.ts`,
`tests/kowloon-ai-race.test.ts`, `tests/kowloon-playable.test.ts`, plus the shared `tests/tracks-*.test.ts`.

The owner's complaint was "a bunch of straight aways". This lap is a ride: sixteen turns of 30 degrees or more at R300 or tighter,
a 28 m waterfall, a 26 m climb up dead escalators, a spiral that drops 22 m under the road you just drove, a 12 m jump and a
set piece that falls on you on lap 3. The only near-straight is the Neon Boulevard (410 m), and it is the set piece.

NOTHING VISUAL WAS CHECKED. Everything below was measured on the spline, the physics rig and the AI; no frame was rendered and no
colour, light or prop was looked at. See "Notes for the scenery agent".

## 1. The lap

World: +Y up, heading 0 = -Z (north), + turn = left, `u` + = right of travel. The start line is the world origin. Lap 5149 m
(catalog 5150), start grid at s 100, 3 laps. The turtle plan (`KOWLOON_SEGMENTS`) is a list of arcs `a<R>,<deg>` and straights
`s<m>`; three FREE straights (A, B, C) are solved by Cramer's rule so the lap closes and has the planned length. After the planar
plan froze (commit "GEOMETRY READY") only widths, waves, walls, items and speeds moved.

| Ride (id) | s | Shape | Water y | What it feels like |
|---|---|---|---|---|
| Neon Boulevard (neonBoulevard) | 0-360 | s360 | 30 | flat out down eight lanes of neon, gantries every 95 m with a ring under each |
| Bus Jam Chicane (busJam) | 360-779 | L40 R80 L40 at R150 | 30 | between half-sunk buses; a smashable roadblock |
| Gantry Run (gantryRun) | 779-863 | S of 8 degrees at R300 | 30 | the last calm; hosts the Atrium Skylight secret |
| Collapsed Overpass (collapsedOverpass) | 863-1043 | R90 at R115 | 30 | broken piers; the fallen slab is a ramp at the exit |
| Metro Torrent (metroTorrent) | 1043-1346 | right 35 / left 35 at R230 | 30 to 2 | 28 m down a stairwell of white water at gradient 0.16 (9 degrees), penstock current |
| Flooded Metro Concourse (floodedConcourse) | 1346-1723 | L40, free C, R40 at R250 | 2 | roofed hall, derailed train on the RIGHT wall, pillars both walls, sunken railcar to hop |
| Escalator Rise (escalatorRise) | 1723-1914 | S of 9 degrees at R320 | 2 to 28 | 26 m up on jets, out of the hall into the sky |
| Market Viaduct (marketViaduct) | 1914-2015 | S of 9 degrees at R320 | 28 | level, narrow, high |
| Spiral Knot (spiralKnot) | 2015-2416 | L270 at R85 | 28 to 6 | a spiral that drops 22 m (gradient 0.045); inner apex holds a gold pod |
| Viaduct Underpass (underpass) | 2416-2542 | S of 12 degrees at R300 | 6 | the way out passes 19.6 m under the viaduct (the one stack) |
| Night Market Canals (nightMarket) | 2542-3266 | R90, s100, L90; L90, s50, R90 at R85 | 6 | narrow canals, awnings, bamboo scaffolds to smash; the Market-stall alley secret |
| Container Harbor (containerHarbor) | 3266-3577 | L45, s60, R45 at R160 | 6 to 14 | the walls fall away into the yard; climbs under the freighter |
| Freighter Deck (freighterDeck) | 3577-3697 | s120 | 14 | jets, a spray curtain, the 5.5 m barge ramp |
| Freighter Leap and Landing Basin (leapBasin) | 3697-4151 | free A, R90 at R200 | 14 to 2 | the 12 m jump, a soft basin, a wide right sweep on buoy lines |
| Crane Yard (craneYard) | 4151-4629 | R40 L40 (R150), free B, L30 R30 (R220) | 2 | S-bends under the cranes |
| Harbor Canal and Monorail (harborCanal) | 4629-4901 | L40 R40 at R180, s20 | 2 | tight S under the monorail; lap 3: the monorail falls in |
| Neon On-Ramp (onRamp) | 4901-5089 | R90 at R120 | 2 to 30 | a right turn up a 28 m ramp back onto the boulevard (tops out 35 m before the line) |
| (Neon Boulevard again) | 5089-5149 | s60 | 30 | the last 60 m of the lap belong to the boulevard |

Half widths (m): 36 on the boulevard, 33 in the bus jam, 22-26 through the overpass and torrent, 27 in the hall, 16-20 on the
stairs and viaduct, 15-18 in the market, 24-30 in the harbor, 32-36 at the freighter and the leap, 40-42 in the basin, 27-30 in
the crane yard, 24-26 on the canal and on-ramp, 36 back on the boulevard. Walls are hard everywhere except from the leap (0.3)
to the crane yard (0.9), where the basin's edge is soft. `KOWLOON_RIDES` and `KOWLOON_SECTORS` carry the table for the scenery.

## 2. The bar (`tests/support/rideBar.ts`, read from the built spline)

```
kowloon: lap 5149 m, over-400 share 23.5%, near-straights over 300 m 410@5099, longest 410 m, turns 16,
climbs 3 drops 3 (relief 28.0 m, total climb 62 m), hidden routes 0, hiding kinds 0, rings 29, checkpoints 8, catastrophe laps 3
```

Lap within 2% of 5150 (5149.4); 23.5% of the lap over R400 (limit 30%); one near-straight, the Neon Boulevard, named in
`SET_PIECES` (410 m, limit 700); 16 turns (limit 12); the climbs of 8 m or more within 300 m are the stairs, the harbor and the
on-ramp, the drops are the torrent, the knot and the leap. "hidden routes 0" is the secrets agent's.

Set pieces (`SET_PIECES`): Neon Boulevard (wraps the line, s 5089 to 360), Flooded Metro Concourse (1346-1813), Freighter Deck
Jump (3577-3836), and as extras the Metro Torrent and the Monorail Collapse. The Atrium Skylight is a SECRET and belongs to the
secrets agent.

## 3. What lies on the water (`items.ts`)

Counts: 57 pods (46 blue, 7 crimson, 4 gold), 29 rings (4 aerial), 23 hazards (8 mines, 8 drums, 7 debris, Hazard Gauntlet only),
45 obstacles, 9 smashables, 5 ramps (4 on the lap, the railcar on lap 3), 3 booster runs, 4 curtains, 2 tunnels, 8 checkpoints
(14 s each, clock 28 s at the start), 2 soft landing zones, the monorail catastrophe. The hidden routes add at most 7 rings.

- Obstacles are WALL ROWS: cylinders flush or near-flush to the wall on the outside of each bend, so the racing line stays free and
  no crack of 2-4 m is left that wedges a hull. The three derailed train cars (s 1380, 1405, 1430) are exactly flush (lane fraction
  1): at 0.85 the middle car left a 3 m crack and wedged a valkyrie for 3 s in the shared stall test.
- A barge at s 3645 once stood across the freighter ramp's approach. Every boat that took the ramp hit it (150 kt became 72 kt).
  The right barge is now a 3 m cylinder flush to the right wall (clear of the ramp by 2.8 m) and `tests/kowloon-playable.test.ts`
  pins "no obstacle within 45 m of a ramp's footprint".
- The aerial rings and the gold pods hang on the flight a boat really takes (section 6): rings at s 3740 (h 11, u 16), 3785 (h 17.5,
  u 14), 3830 (h 17.5, u 11.5), the gold pod at 3792 (h 18, u 15.5), the torrent ring at s 1050 (h 6, u -10) and its gold pod at 1062 (h 4).
  (Earlier they hung 5-15 m too low and no boat could reach them: the water falls 12 m from s 3727 and the flight clears it.)
- Monorail wreckage (lap 3 only) stands flush to the right wall past the railcar ramp (u 21, radius 4 and 4.5); the left half of the
  canal stays open.

## 4. The catastrophe (lap 3 only)

`CATASTROPHE` in `landmarks.ts`: id `monorailCollapse`, `triggerLap` 3, the leader passing s 4440 arms it, impact 2.7 s later, splash
at s 4755 (the middle of the canal S). Wired like Ironvale's rail bridge, kind 'bridge': a bore (speed 24 m/s, amplitude 5.5,
width 12) and a ring wave (speed 20, amplitude 3.2) in `waves`, a railcar ramp (`monorailSpan`, s 4772) and two wrecks that exist
only after the impact (`catastrophe` ramps and obstacles), two monorail piers at the channel edges that stand before and after.
`tests/kowloon-playable.test.ts` checks that a 3-lap race reaches the impact and that the one-lap modes never arm it.

## 5. For the secrets agent

`routes.ts` is a stub with this contract (keep names and shapes):

```
buildRoutes({ main, rampBase, catastropheIds }) -> { branches, items: RouteItems }
```

`rampBase` is `RAMP_SPOTS.length` (5): a route ramp's layout index is `rampBase + its index`. `catastropheIds` is
`['monorailCollapse']`: a route that opens after the collapse names it in `BranchDef.catastrophe`. `kowloon.ts` merges the items:
ramps after the main loop's, rings sorted by `mainSAt`, the rest appended. `SECRET_COUNT` is 5 (`meta.ts`).

Five stretches of the main loop are kept wide, level and clear (no ramp, obstacle, hazard, smashable, curtain, booster or ring, hard
walls; the layout test pins all of it) in `SECRET_SPOTS`:

| id | s | half width | water y | hosts |
|---|---|---|---|---|
| atriumSkylight | 782-860 | 28.4-30.5 | 30 | the Atrium Skylight off-ramp (the headline secret) |
| marketAlley | 2689-2770 | 17-18 | 6 | a route through the market stalls |
| rainCulvert | 1536-1622 | 27 | 2-2.6 | behind the concourse rain curtain |
| garageShutter | 3395-3447 | 28-30 | 10.5-13.6 | a roll-up shutter in either wall of the container yard |
| monorailGap | 4690-4745 | 26.5-28 | 7.9-11 | exists only after the collapse; keep to the LEFT bank (the wreckage is right) |

The one stack is `KOWLOON_STACKS`: the knot's exit (s 2466-2542) passes 19.6 m under the viaduct (s 1914-1965). The shared layout
rule asks for 18 m between main-loop stretches once secrets exist, so no route may cross either. The shared tests that need
secrets (3 extra branches, a catastrophe `triggerLap` of 2 or 3 and the hidden-route course rules) fail until `routes.ts` lands:
`builds splines with sane length and metadata` (needs 3 branches) and `has unique, consistent ids and references` (`triggerLap` is 3
on a layout that has no secrets yet, and the rule then wants 2). Both are expected and are not defects of the main loop.

## 6. The AI, the pars and the real physics

AI races (`tests/kowloon-ai-race.test.ts`, 12 boats, 3 laps, barracuda as boat 0, arcade clock off, seeds 1 to 3): 12 of 12 finish,
0 resets, no boat under 10 kt after the first 5 s, wall events 153-239 (the landing basin at s 4000 is the busiest place), 3-lap
median 266-277 s, best 247-252 s. The shared pack race (valkyrie player on the AI, 12 boats, seeds 101, 249 and 360) finishes all
twelve inside the 40 s grace; the slowest hull (the bruiser, boat 2) finishes 25-31 s behind the player, so the margin is about 10 s.
(The first pass had it 3 s late on seed 360: the obstacle rows cost the bruiser about 18 s a race, and wall-flush train cars, a
narrower harbor, basin and yard brought it inside. Treat that margin as thin: more obstacles in the fast stretches will break it.)

How the pars were set (the way the ride's were; `kowloonPars()` in `items.ts`):

- Race 209 s: 0.77 of the field's 3-lap median (277, 271 and 266 s on seeds 1 to 3, median 271; 0.77 is the shipped ratio).
  Silver and bronze are the session's own 1.06 and 1.14 of it.
- Slalom 78/88/98 and gauntlet 85/96/107: 0.88, 0.99 and 1.11 of the game AI's one-lap median. Every one of the nine craft was
  driven one lap by the AI on seed 101 (`tests/zz-kw-pars` scratch rig, not committed): slalom laps with ring penalties left out
  85.0-91.6 s (median 88.6), gauntlet laps 93.9-101.1 s (median 96.8). No scripted keyboard player ran this lap and no person has raced
  it: check the solo pars in a playtest. The AI-driven valkyrie finishes the one-lap modes at 131 s (slalom, with penalties) and 96.8 s
  (gauntlet), so it never takes gold alone, and `kowloon-playable.test.ts` pins that.

Real physics (`tests/kowloon-playable.test.ts`, one boat, a scripted pilot that holds a lane, Overdrive held from 110 kt, a valkyrie
and a spectre at 60, 110 and 150 kt on two wave phases): the 28 m torrent drop, the slab, the railcar hop, the escalator crest,
the knot descent, the container lid, the freighter leap, the crane yard climb and the fallen monorail never reset a boat, never hold
it under 8 kt for 1.5 s, never land it nose first and never keep it in the air over 4.5 s. The torrent flight lasts 0.7-2.4 s
and lands clean (a 12-run sample of the torrent window gave one heavy landing, grade 1, and none nose first). From the freighter
ramp's centre line every speed flies about 3 s, lands clean and passes all three aerial rings and the gold pod (valkyrie; the spectre
at 150 kt flies farther right and higher and misses the last two rings, which is a skill line, not a fault).

## 7. Commands run and results

```
npm run typecheck                                               clean
npx vitest run tests/kowloon-layout.test.ts                     8 passed
npx vitest run tests/kowloon-ai-race.test.ts                    3 passed (seeds 1, 2, 3; about 90 s)
npx vitest run tests/kowloon-playable.test.ts                   16 passed
STORMWAKE_READY=kowloon npx vitest run tests/tracks-layout.test.ts tests/tracks-playable.test.ts \
  tests/tracks-gameplay.test.ts -t kowloon                      17 passed, 2 failed (the two secrets-dependent ones in section 5)
```

## 8. Notes for the scenery agent

The ride is a night ride in a Category-5 typhoon. Nothing may be an overlay or a filter: every light is a thing in the world.

- LIT EDGE MARKERS belong on every wall run that has no architecture of its own, and on every bend: neon-tube rail posts every
  20-30 m on the outside wall of each turn (the wall rows of obstacles are already placed there), and lit channel buoys on the
  basin's soft edge (s 3836-4151). The harbor, basin and crane yard are the widest water (up to 84 m across) and the darkest places
  in the plan: they need the most light.
- BRIGHTNESS FLOORS: the boulevard (s 5089-360) and the concourse hall (s 1356-1715, a roofed tunnel) must never fall under the
  value a player can read the water edge and the next 150 m of line by; the torrent (s 1043-1346) and the stairs (s 1723-1914)
  need the line lit at the crest of each fall; the crane yard under its cranes should not go black (search-lights through the rain).
- Gantries stand at s 190, 330 and 5120 (`KOWLOON_GANTRIES`); the rings under them are the first, second and last of the lap.
- The aerial rings and the gold pod over the leap hang 11-18 m above the water: they need to read from 120 m away in the rain.
- Anchors for props: `KOWLOON_RIDES`, `SET_PIECES`, `SECRET_SPOTS`, `kowloonWorldAt(s, u, h)`, and the item tables in `items.ts`.

## 9. Open items and `NEEDS SHARED CHANGE`

- NEEDS SHARED CHANGE (`src/tracks/trackCatalog.ts`, the integrator): `kowloon.parTime` is `'—'`; the race par is 209 s, so `'3:29'`.
  `playable` is still `false` (the integrator flips it). `lengthM` 5150 stays (the lap is 5149.4).
- `src/ui/SettingsStore` `RECORD_VERSIONS` has no kowloon entry; the layout therefore sets no `recordVersion`. If the integrator adds
  one, the layout should carry it.
- `COURSE_PACE_ENTRY` in `meta.ts` is neutral (`{ trimKt: 0, catchShare: 1 }`); a +3 kt trim on the bruiser did not change its lap.
- Not checked: any rendering, any colour, the secret routes (none exist yet), a keyboard player on the pars, and how the lap feels
  to a human at 150 kt. The pilot in the physics checks holds a lane with a proportional steer; it is cruder than a person, which
  is why a few of its numbers (min speed on bends) are conservative.
