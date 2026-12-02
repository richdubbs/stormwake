# What the track engine can express (for the Synesthesia Rapids "ride" redesign)

Repo read: `<repo>` (branch `synesthesia-ride`, v0.2.0). Nothing in it was edited; `git status` was clean after the experiments. Paths below are under `src/` unless they start with `tests/` or `scripts/`.

How to read the evidence:
- **[measured]**: a throwaway headless experiment in this folder ran the real spline, physics, race, AI, camera, terrain or anti-cheat code. Rerun with `node run.mjs eNN_name.ts` from this folder.
- **[code]**: read in the source, not run.
- Sizes of engine changes are **estimates**; none was built. S = local, a few files. M = several systems. L = a new representation across physics, water, camera, AI and net.
- Most drives used wave-free water and a simple autopilot (pure pursuit), not a person. Nothing was looked at on screen.

Verdict words: **TODAY** (works with layout data only, scenery may still need art), **CHANGE-S/M/L**, **NOT PRACTICAL**.

---

## 0. Bottom line for the designer

1. **A web of hidden routes is something this engine does well.** Over/under weaves, spiral lifts and drops, routes off routes, routes merging into routes, jump ledges, drop-off edges, breakable walls, burst-out-of-a-wall exits and lap-2 openings all work today in headless tests.
2. **The water is a height field with a straight, tilted cross-section.** No half-pipe, bowl, full tube, corkscrew or vertical loop can be driven. Draw them, or build a scripted "rail" section (L).
3. **There is one way into a side route at water level: an `open` wall.** `hard` and `soft` walls block it completely, even in the air.
4. **Fix the grid trap before building secrets behind open walls** (section 1). A boat that drifts through an open wall can be grabbed by an unrelated route, including one 60 m overhead.
5. **What gives secrets away today:** the minimap draws every route, and the AI takes routes and will lead the player to them. Both need a small "secret" flag.
6. **Online play limits how much a route may skip** (section 8.1). Record keys have no layout version (8.2). The tests allow at most 5 side routes (8.3); the engine's wire format allows 31 plus the main loop.
7. The current course, measured the same way as the others [measured, e22]:

| course | near-straight (R > 800 m) | R 150-300 | R < 150 | longest near-straight run | side routes |
|---|---|---|---|---|---|
| synesthesia | 56 % | 41 % | **0 %** | 1123 m | 3 |
| solaris | 22 % | 62 % | 5 % | 488 m | 3 |
| ironvale | 59 % | 8 % | 30 % | 1328 m | 3 |

---

## 1. TRAP: open walls can hand a boat to the wrong route [measured, e23b; new finding]

`TrackSpline.project` / `TrackProjector.project` score only the nodes registered in the boat's 32 m grid cell. A node registers out to `halfWidth + 18 m`. An `open` wall lets a hull go `halfWidth + 40 m`. If the only nodes in that cell belong to another route, that route wins however bad its score is (the +1000 "cannot climb from below" rule and the race-distance penalty only rank candidates, they never reject one). The all-branches fallback runs only for an **empty** cell.

Test: main half width 24, open wall, cell alignment chosen so the main's cells end 18.5 m past the edge. Another route centred 100 m right of the main centreline (near edge 62 m past the main edge), claiming a far-away race distance:

| other route height | result |
|---|---|
| 25 m above | grabbed at u = 89; the hull was launched from y 0 to y 27, onto it |
| 60 m above | grabbed at u = 89; hull rose to y 28 |
| level | grabbed |
| 20 m below | grabbed; hull dropped to y -18 |
| none | boat stopped at u = 62 (the normal containment) |

A projector walk-out switches from u = 42.5. With a luckier alignment (e23, main centred at x = 0) the same drift was not grabbed, so **whether it happens depends on where the course sits in the world**.

- **Fix, CHANGE-S:** when the cursor is valid, always score the cursor's own branch near `cursor.s` too (or fall back to all branches when the cell lacks it). Change `TrackSpline.project` and `physics/TrackProjector.ts` together (a test holds them equal).
- **Until fixed:** keep every unrelated route's footprint (half width + about 50 m of plan distance) away from any open edge.

---

## 2. Verdict table

| Wanted | Verdict | Short evidence (details later) |
|---|---|---|
| Routes crossing over / under at different heights | **TODAY**, with rules (4) | 0 wrong-layer switches while driving at 4-8 m gaps; vaults can be captured below about 18 m; camera and terrain want more |
| Spiral descents / spiral lifts | **TODAY** | 3 turns, R 90-200, 3-20 m per turn: 0 layer jumps; AI R 100 and 150: 12/12 finish, 0 resets. Generic terrain needs 20 m per turn |
| Tight bends | **TODAY** | table in 3.1; AI handled R 70-130 S-bends with 0 resets |
| Steep climbs | **TODAY** | slope costs little speed; the crest is the limit (3.2) |
| Steep drops, cliff falls | **TODAY** | up to 200 m and about 86 deg: boat always drove on; landing penalties |
| Banking past 28 deg, up to about 40 | **TODAY** (looks only) | gives no cornering help; tests cap it (3.3) |
| Banking 45 deg and up, wall-riding | **NOT PRACTICAL** today | hull leaves the surface at 45-60, is flung at 70-80 |
| Bowls, half-pipes, quarter pipes | **CHANGE-L** | cross-section is one straight line (`TrackSpline.ts:150`) |
| Full tubes, corkscrews, vertical loops, inverted | **NOT PRACTICAL** as free driving; fake it, or **CHANGE-L** rail ride | loop test: boat never came out, flew to over 1000 m |
| Route branching off a side route | **TODAY** for players, needs explicit `entryS`/`exitS`; AI **CHANGE-S** | 5.4 |
| Side route rejoining another side route | **TODAY** (physics) | 9/9 at 12, 25, 40 deg |
| Route rejoining the main somewhere else / skipping a big part | **TODAY** offline; online limits, **CHANGE-S** | 1238 m skip ran cleanly in `RaceSession`; net refuses some (8.1) |
| Entry only by jumping | **TODAY** | 5.5 |
| Entry only with boost | Soft version **TODAY** (fuel + skill); strict version **CHANGE-S** | no height separates boosters from skilled non-boosters |
| Breakable wall hiding a route | **TODAY** (any boat breaks it) | 24/24; arcade respawns it for the next lap |
| Waterfall curtain hiding a route | Physics **TODAY**; neon art needed | curtain has no physics; neon theme draws whale jaws, no water |
| Opening that looks like solid wall | Rough **TODAY** (open wall + painted wall); proper **CHANGE-S** doorway | hard 0/24, soft 0/24, open 24/24 |
| One-way "burst out of the wall" exit | **TODAY** | 45/45 with an 80 m parallel run-out inside the main |
| Drop off an edge onto a route below | **TODAY** (open edge, lower route beside or partly beyond it) | caught 2.2 m past the edge, 2.1-2.5 s fall |
| Trapdoor in the middle of the floor | **CHANGE-M** | never captured |
| Teleporting portals | **CHANGE-M** (offline), bigger with online; or fake with an enclosed route **TODAY** | 7 |
| Timed doors (periodic) | **TODAY**; neon art needed | closed gate holds the boat, then lets it through |
| Door opening on lap 2 | **TODAY** but loud; quiet version **CHANGE-S** | ridden on laps 2 and 3 only |
| Door opened by a switch / target you hit | **CHANGE-S to M** | no such trigger exists |
| Moving obstacles (swinging, rotating) | **CHANGE-S to M** | poses are computed once (`physics/world/poses.ts`) |
| Water that rises, lifts, moving platforms | **CHANGE-L** | spline surface is static. Beat ramps (height follows the music) work today |
| Dive under the sea / underwater tunnel | **NOT PRACTICAL** without water-shader and terrain work | the sea sheet follows a low route down into an open trench; seabed at -14 |

---

## 3. Shape limits

### 3.1 Bends [measured, e01, e02]

Full lock, throttle (and Overdrive where needed) trying to hold a speed, flat open water, all nine hulls (settled radius at the speed the hull actually held):

| speed held | radius |
|---|---|
| 45-60 kt | 14-28 m |
| 67-93 kt | 52-73 m |
| 106-117 kt | 96-134 m |
| 133-157 kt | 162-197 m |

Full lock cannot hold 160 kt.

Smallest centreline radius through a **180 deg** hard-walled bend, no wall touch, speed kept at 86 % or more, **no braking** (Valkyrie / Barracuda / Spectre):

| half width | 100 kt | 130 kt | 160 kt |
|---|---|---|---|
| 14 | 80 / 90 / 110 | 150 / 165 / 200 | 225 / 250 / 400 |
| 20 | 80 / 90 / 100 | 150 / 150 / 180 | 200 / 225 / 300 |
| 28 | 90 / 100 / 100 | 150 / 165 / 180 | 200 / 200 / 300 |
| 40 | 100 / 110 / 110 | 165 / 180 / 180 | 225 / 225 / 300 |

At 90 deg, width helps a lot: half width 40 gives 60 / 60 / 60 at 100 kt and 70 / 100 / 120 at 130 kt.

With speed control (180 deg, half width 20, speed kept at 80 % or more): R 30 is clean at 60-70 kt, R 50 at 70-80, R 60 at 80-90, R 80 at 90-100, R 100 at 100-110, R 130 at 110-130.

- A person with a better line and throttle lifts may beat these numbers; they are one autopilot's.
- AI [measured, e11]: S-bend courses R 70-130 (swings 45-75 deg), 12 boats, 2 laps: all finish, **0 resets**, 211-443 wall events.
- Tests demand radius over 70 m on the main loop and over 40 m on side routes (`tests/tracks-layout.test.ts:57-75`).
- [code] On a tight bend of a wide channel one point has two possible cross-sections (noted in `CollisionSystem.contain`). Keep half width plus water skirt well under the radius.
- Space control points evenly (about 10-40 m; use `layoutKit.Turtle`). The spline is uniform Catmull-Rom. My first AI rig joined 10 m spacing to roughly 350 m spacing and the AI reset hundreds of times at the join; after rebuilding with even Turtle points there were 0 resets (shape changed too, so the spacing cause is likely, not proven).

### 3.2 Climbs and drops [measured, e04, e05, e05b]

**Slope is nearly free.** At 135-200 kt, climbs of 10-55 deg were all made. Starting at 25 kt on the face, after 4 s: 100-123 kt on 10-30 deg, 73-114 kt on 35-50 deg. So a reset on a climb is not a stall.

**The crest is the limit**, and the rise matters as well as the rounding. "Ease" is the length of each rounded end. Speeds: Barracuda 140, Spectre 165, Barracuda Overdrive 195 kt. Heights are above the water after the crest.

| rise | climb | ease | result |
|---|---|---|---|
| 50 m | 12 deg | 60-220 | glued at all three |
| 50 m | 17 deg | 60 | 1.3 m, 0.3 s hop at 195 |
| 50 m | 17 deg | 100, 150 | glued |
| 50 m | 22 deg | 60 | 1.6 m hop at 165; **93 m launch** at 195 |
| 50 m | 22 deg | 100 | glued at 140 and 165; **still an 86 m launch at 195** |
| 50 m | 28 deg | 60 | **launches at all three** (74, 104, 168 m) |
| 150 m | 22 deg | 100-280 | glued at all three |
| 150 m | 28 deg | 100 | 2.5 m hop at 195 |
| 150 m | 28 deg | 160-280 | glued |
| 150 m | 35 deg | 100 | 3.4 m hop at 165; **196 m launch** at 195 |
| 150 m | 35 deg | 160 | glued at 140 and 165; 2.6 m, 1.2 s at 195 |

There is no simple safe-ease rule from these runs: test every steep crest, especially on short climbs in Overdrive. A short crest is a free giant launcher, useful on purpose and dangerous by accident. Where a flung boat lands was not checked.

**Drops** (smooth step, height over run, Barracuda unless noted):
- 48 m over 160 m (24 deg): hull stays on the water.
- 20 m over 40 m (37 deg): 2 s air, clean at 150 kt.
- 48 m over 60 / 24 / 8 m: 3-6 s air; "heavy" at 150 kt, "nose-dive" at 60 kt.
- 100 m over 40 or 10 m, 200 m over 60 m: the boat drove on every time (no stall; tumbles and resets were not logged). Speed afterwards fell as low as 9-27 kt from a 60 kt entry, and 53-103 kt from 150 kt.
- `LandingZone` (per route) forgives heavy landings; it does not change the nose-dive rule [code].

### 3.3 Banking, cross-sections, loops [measured, e03, e16]

- Surface = `centre height + u * tan(bank)`, flat across (`TrackSpline.ts:150`).
- **Banking does not help a boat turn.** Buoyancy is applied straight up; only the planing-lift share leans with the water (`physics/BoatPhysics.ts:183-190`). Smallest clean 180 deg radius at 130 kt, half width 20 (Valkyrie / Barracuda / Spectre):
  0 deg 135/150/180; 28 deg 165/180/180; 40 deg 165/200/200; 50 deg 200/200/225; 60 deg 180/225/250.
- Hands off on a banked straight at 60-130 kt, the hull slides to the **low** wall within about 3-4 s (28-60 deg).
- Through an R 160 bend, hull height relative to the surface: 45 deg -4.6..+3.0 m; 60 deg -11..+19 m; 70 deg -25..+64 m; 80 deg -78..+182 m. Roll soft limit is 52 deg [code].
- tan(90 deg) is infinite and tan(180) is 0: inverted or vertical water cannot even be stored.
- Test caps: 42 deg in both layout suites; `synesthesia-layout.test.ts` also caps by radius (30 deg at R 210+, 20 at R 150+, 15 below, 35 on straights, never over 40).
- **Vertical loop** (radius 60): the spline accepts the shape, but the right vector degenerates at the vertical points, and the boat uses the entry as a ramp. At 120 and 190 kt it never came out and flew to about 1030-1160 m.
- **Half-pipe / bowl, CHANGE-L:** a profile `y(u)` must go into `TrackSpline.fill`, `TrackProjector`, `HullWater`, the water mesh and shader, walls and terrain, plus a real surface-normal force in the hull solver.
- **Loops and corkscrews as a real ride, CHANGE-L:** a scripted rail state (the sim carries the boat along a 3D curve, the camera takes the rail's up vector; the rig now aims with world-up). Not prototyped.
- **Fakes that exist today** [code]: the R 40 vortex shell around a flat channel (`scenery/synesthesia/vortex.ts`), the sky ribbon's visual half twist (`skyRibbon.ts`), `tunnels` entries with `custom` shells, and a view-only camera roll up to 15 deg on trip courses (`camera/tuning.ts` `trip.rollMaxDeg`).

---

## 4. Stacking routes

### 4.1 Driving [measured, e06]
- 600 m of route directly above another at gaps of 4, 5, 6, 8 m: **0 route switches** on either level.
- Spirals (above): 0 layer jumps, even at 3 m per turn. Vaulting inside a spiral caused many wall hits but still no layer jump.
- Water sheets 0.4-4 m apart cross each other on screen; `findChannelOverlaps` reported them at a 4 m gap and none at 5 m.

### 4.2 Jumping under a deck [measured, e06]
Surge Vault from flat water under an upper route (8 tries each). It matters what race distance the upper route **claims**:

| gap | 5-11 m | 13 m | 15 m | 18 m |
|---|---|---|---|---|
| same race distance, captured | 7-8 of 8 | 4 of 8 | 3-4 of 8 | 0 of 8 |
| claims +600 m away, captured | 0 | 0 | 0 | 0 |

Reason: switching costs 0.6 per metre of race-distance difference beyond 40 m (`TrackSpline.ts:196-205`).
Rule: **18 m or more of gap, or let the two layers claim clearly different race distances** (+600 m tested; by the formula far less should do, untested). Do not put ramps under decks: a ramp plus a vault reaches about 38 m (5.5); capture at those heights was not tested. The grid trap does not need a jump.

### 4.3 No ceilings
[code] Nothing collides overhead. Walls are infinitely tall; decks have no underside. A boat or the camera passes straight through a deck above. The camera collides only with water, hard walls and its own hull.

### 4.4 Camera [measured, e13]
- **Synesthesia has its own camera rule** (courses with a beat swell). A route running under the main at 6-8 m: camera 9.6 m above the boat and **above the upper deck in 100 % of frames**. At 10 m or more it was normal (2.6 m). Cause: `camera/tuning.ts:199` `beatCourse.overhead: 7`. A normal course was fine at every gap.
- Spiral at 6-14 m per turn: camera stayed about 3 m over the boat (steady driving, no jumps).
- Hairpins R 40-90: arm distance steady. 60 m cliff over 20 m: camera never under 2.1 m above the surface.

### 4.5 Terrain [measured, e14, e14b; synesthesia style with its omit ranges off]
- Under each channel is an opaque floor at `water - depth`. Over a lower route, clearance depends on `gap`, `depth` and the upper walls.
- Parallel stack: depth 12 with gap 8 put nothing in either air space (the upper floor sits under the lower water, so it must be hidden by it); depth 2 gap 8 and depth 4 gap 12 put solid geometry in the lower channel; depth 4 gap 16 added nothing beyond a one-channel control.
- Crossing: gap 14, depth 4 clean; gap 8 gave a ceiling from 5.9 m.
- Spiral: 12 m per turn let upper-turn geometry hang to 1.5 m over the water; **20 m per turn was clean**.
- "Clean" and "solid geometry in" above mean: triangles sampled 0.5-8 m above a channel's water, at least 1 m inside its edges.
- Escape hatch, TODAY: omit generic terrain over stacked stretches (`omitRow`, `SYNESTHESIA_OMIT_RANGES`) and build thin decks in scenery, as the sky river already does.
- Layout tests require 12 m between unrelated overlapping channels (and between stacked parts of one route more than 160 m apart), 4.5 m between a route and the stretch it bypasses.

---

## 5. Side routes

### 5.1 How a boat changes route (the one rule that matters) [code + measured]
Changing routes costs +1.5 in the score; being inside your current channel scores at most 0.4. So a hull changes route only when it is **about 0.3 m or more outside** its channel, or **about 8 m or more above** it (and near the other surface). It can never switch up to a surface more than 2.5 m above it (except via the section 1 trap).

Consequence: [measured, e07, e08]

| main wall at the mouth | mouth on the edge | mouth 8 m inside the edge |
|---|---|---|
| open | 24/24 | 24/24 |
| soft | 0/24 | 0/24 |
| hard | 0/24 | 0/24 |

- Airborne is no different: a ledge wholly beyond a hard wall was reached 0/12 times (the boat never passed u = 26.4 of 28).
- `wall` is one value per control point, for **both sides**. An open doorway also removes the opposite wall.
- Open means up to 40 m of invisible containment. A boat missing a mouth went 18 m into where scenery would be; on a lap-2 test it went 31 m into a still-closed route's space.
- Shortest doorway: 80 m of open wall gave 24/24 at 12 and 25 deg; 40 m gave 20/24 at 12 deg and 24/24 at 25 deg.
- A narrow 12 m wide route leaving at 25 deg: 24/24.
- A mouth separated from the open edge by 6-28 m: a steering boat found it 7/9 (remember section 1).
- `synesthesia-layout.test.ts` forbids open edges more than 6 m above the sea.
- **Doorway, CHANGE-S:** a one-sided, per-route window in a hard wall that lets a hull out only into the target route's footprint (`CollisionSystem.wallPenetration`, a layout field; check the camera's hard-wall clamp).

### 5.2 Exits through a solid wall [measured, e17, e17b]
A route may come in through a **hard** main wall and join one way. Make its last about 80 m run parallel **inside** the main channel: 45/45 at 15, 30, 45 deg. Ending while still angled: 6/9 at 15 deg, 5/9 at 30, 0/9 at 45. Main-line boats hugging that wall were never pulled in backwards (0/9 in each of four cases).

### 5.3 Skipping parts of the lap [measured, e09; code]
- A route's race distance runs evenly from `entryS` to `exitS`: `span = (exitS - entryS) mod lap` (`TrackSpline.ts:89-93`).
- A route 1423 m long claiming 2661 m (skips 1238 m): `RaceSession` lap counting, order of progress and checkpoints worked, with no backward steps. The largest one-tick gain was about 22 m.
- Checkpoints are distances, not gates: skipped ones all pay out (`game/RaceSession.ts` `playerRules`).
- [code, not run] `exitS` **behind** `entryS` makes `span` nearly a whole lap: effectively a free lap. Never rejoin earlier than you left. `exitS == entryS` freezes progress.
- Any single-tick change over half a lap reads as backwards (see 7).
- **No wrong-way detection exists.** Progress simply never decreases (`RaceSession.advanceDistance`).
- **Reset** puts the boat at the centreline of its current route at its current distance, 25 kt (`Simulation.resetBoat`). A missed jump resets on the route you were still on.

### 5.4 Routes off routes, and merges [measured, e09, e11, e12, e21]
- A route off a side route works. **You must set `entryS`** to `parentSpline.mainSAt(parent, junction)` and a matching `exitS`. With automatic values the child was **never** entered (auto uses the nearest main-line node). The parent needs an open wall at the fork.
- A route ending inside another side route (parent walls hard): handed over 9/9 at 12, 25, 40 deg and reached the main 9/9, progress never backwards. Give it the same 80 m parallel run-out (the only shape tested).
- **AI:** it plans routes only while on the main line (`ai/Racer.ts:1194`), and past the end of any route it steers for the main at `exitMainS`. In a test that made a child route look attractive, main-line AI planned approaches to it 46 times in six races (211 boat-seconds, 17.6 against walls). All boats still finished the e11 web runs. **CHANGE-S:** AI skips non-main-parent and secret routes. AI on merge routes was not tested.

### 5.5 Jump-only and boost-only entrances [measured, e08c, beat-course rules as on Synesthesia]
Ledge strip overlapping the main's footprint. Figures are the share of 9 hull/speed cases that landed, with the best of six mouth positions and, for vaults, **the best of several press timings** (a skilled driver):

| method | 5 m | 8 m | 11 m | 14 m | 17 m | 20 m |
|---|---|---|---|---|---|---|
| vault only, no ramp, no boost | 100 | 100 | 100 | 33 | 0 | 0 |
| ramp 3.4 h x 26 long, nothing else | 89 | 89 | 56 | 0 | 0 | 0 |
| same ramp + Overdrive | 100 | 100 | 100 | 78 | 33 | 0 |
| same ramp + timed vault, no Overdrive | 100 | 100 | 100 | 100 | 100 | 100 |
| same ramp + vault + Overdrive | 100 | 100 | 100 | 100 | 100 | 100 |
| steep ramp 4.9 x 18, nothing else | 100 | 100 | 100 | 100 | 100 | 100 |

- Peak hull heights: vault about 13-16 m; low ramp 10-14 m; low ramp + Overdrive 16-23 m; steep ramp 32 m; low ramp + vault 38-42 m.
- A vault itself needs 0.5 s of boost fuel and spends 0.8 s (with less, only a 1.2 m hop), so a "vault-only" door is already a fuel gate. **Ramp shape and ledge height tune difficulty well; they cannot require Overdrive itself.**
- The existing Whale Throat is this pattern.
- The ledge **must overlap the main footprint** (5.1), and its own walls start there.
- On non-beat courses the player also gets "big air" (`BoatPhysics.ts:593` disables it on beat courses).
- **Strict boost-only, CHANGE-S:** a barrier that stays solid unless the hull is armoured (Aegis/Overdrive). `requiresBoost` today affects **only the AI** and test expectations.

### 5.6 Breakables, curtains, drop-offs [measured, e07, e08]
- **Destructible across a mouth:** 24/24 got through. A plain hit keeps 70 % of speed (80 kt fell to 56), an Overdrive hit 97 %. Any boat breaks it, and it is then open for everyone. In arcade it returns after 20 s once the player is 150 m past and no boat is within 40 m (`physics/world/respawn.ts`); in slalom and gauntlet it stays broken. Its box sizes freely, but tests require it to fit inside the channel width.
- **Curtain:** no physics, 24/24. The shared builder draws water; **the neon theme draws the whale jaws with no water sheet** (`scenery/dynamic/neon/curtains.ts`), so a waterfall needs new art.
- **Drop-off:** main raised 30 m with an open right edge, route 20 m below with half width 16 centred at u = 20, 30 or 40 (half width of main 28): caught 2.2 m past the edge, landed on the lower route. Centred at u = 0: never. A hole in the middle of the floor: never.
- Water is continuous in physics along every route. `DRY_RANGES` (`water/WaterMeshBuilder.ts:90`) only stops **drawing** it.

### 5.7 Doors and lap-based openings [measured, e07, e19; code]
- **Gates:** open and shut on `period` / `openFraction` only, phase set by list index. A closed one on a mouth held boats (down to 0 kt) until it opened; 24/24 got through eventually. Synesthesia would show the industrial floodgate art (`neon/index.ts` reuses the shared builder).
- **Lap 2:** give the route `catastrophe: id` and a catastrophe with `triggerLap: 2`. Ridden on laps 2 and 3 only. This is how the Solaris Breakwater Leap works. Caveats [code]: armed by the race leader, once; it announces itself (minimap marker, sound, camera shake within 280 m, splash effects); the hidden route's **water and terrain are drawn from the start** (only the hull projector hides it, `Simulation.updateRoutes:324`), so scenery must cover it; put hazards and ramps behind the same condition where the type allows.
- **Quiet unlock, CHANGE-S:** a silent flag plus hiding the route's water ribbon until open.
- **Switch door, CHANGE-S/M:** a new world-state trigger, replicated online.

---

## 6. Other systems the design touches

**Minimap** [code]: draws every route (alternates solid, shortcuts amber dashed), fits the plate to all of them, ignores hidden state (`ui/hud/partsBMapDraw.ts:83-103`). Gauntlet hazards on a secret route show too. Stacked routes overlap on the plate. **CHANGE-S:** `secret` flag (optionally reveal after discovery).

**Discovery reward already built** [code]: 0.6 s on a `kind: 'shortcut'` route gives "SHORTCUT DISCOVERED!", a chime and the secret-shortcut voice cue; it can fire again on each visit.

**AI** [code unless noted]: a mouth more than 1.5 m above the main needs a vault solution or a ramp it can auto-detect (lip within 260 m, roughly aligned). For a level route that saves over 15 m it starts from an 85 % chance to take it, trimmed by `risk` (less for shortcut hunters); for raised or boost routes the chance is 10-95 % by class and personality, before fuel checks. `risk` cannot forbid a route. Stuck boats reset to their current route. AI has no notion of doorways, switches or portals. Before committing to a route it checks the timing only of a gate near that route's start.

**Slalom rings** [measured, e19]: main-line rings bypassed by a route **with no ring on it** all count as missed (57 misses in 3 laps in the test; each costs 2.5 s and empties the tank). **One ring on the route** makes the bypassed ones skippable (misses fell to 3 in the same test). Put at least one ring on every route that skips rings.

**Items and levels** [code]: pickups grab within 3.8 m sideways and 4.5 m vertically; boats collide only within 1.8 m vertically; obstacles, breakables and hazards test height. Boat wakes reach 6 m vertically, wave events 12 m, so The Drop can ripple a nearby deck. Boosters are per route and push along the 3D tangent up to `maxKt`.

**Water cost** [measured size only, e20]: one mesh and draw call per route. Today: main 545k vertices; the 520-740 m side routes 29-42k vertices and 56-72k full-detail triangles each. No frame-rate or sim-cost measurement was made. Check `tests/tracks-budget` and the scenery budget test (median draws 65 or fewer, 800k triangles or fewer).

**Beat swell** [code]: flattened within 80 m of **every** side-route mouth, fully back by 150 m (`core/beatClock.ts:40-42`, `water/AnalyticalWaves.swellJoints`). Many mouths will leave little swell on the main loop. Per-route opt-out is CHANGE-S, but ramp and mouth consistency would need rechecking.

**Below sea level** [measured mask value + code]: at the middle of a route diving to -10 m the sea-sheet mask reads base height -10, so the sheet goes down with it. Expect an open trench in the sea. Synesthesia's seabed is at -14.

**Scenery is welded to this layout** [code]: at least 10 files in `tracks/scenery/synesthesia/` import layout constants; terrain omit ranges are keyed by **branch index** and distance. A new layout means re-anchoring the set pieces (the effects the owner likes), and reordering branches silently moves omit ranges.

---

## 7. Teleporting portals [measured, e10, e13, e15; no physics today]

`trip.portals` are drawn only. I faked a teleport by moving the boat between ticks (lap 4582 m):
- +800 m and +1900 m: counted correctly, checkpoints paid.
- +2800 m (over half a lap): counted as no gain, lap timing broke.
- -500 m: progress held until driven again.
- Camera: after a straight, same-heading jump of 40, 70 or 300 m the camera-to-boat distance never changed on any frame (the rig snaps for jumps over 60 m). A portal that turns the boat was not tested.
- Online, today: a 100 m move with no distance gain was accepted; 200 m was refused (`jump`, allowance 150 m); 140 m with a 100 m gain was refused (`distance`: an instant gain above about 60 m is not allowed).

**CHANGE-M:** a link type (entry volume to route/distance/lateral); a world system that moves the hull, turns velocity and heading, sets the cursor, resets probe filters and wake (much of `Simulation.resetBoat`); gains forward and under half a lap; an explicit camera snap for turned exits; ring tracker must not treat the jump as a plane crossing; AI treats it as a route; net needs the server to know the links.

**Today instead:** a continuous route inside an enclosed shell with a portal mouth. The world can look completely different inside and outside. Its skip is set by `entryS`/`exitS`.

---

## 8. Online, records, tests

### 8.1 Anti-cheat (`net/room/checks.ts`) [measured, e10: synthetic honest reports fed to `SlotTracker` and `judgeFinish`; no live network race]
A shortcut where the boat drives `drive` m at `v` m/s and is credited `drive + skip` m:
- Refused `pace` when `skip > 400 + drive * (175 / v - 1)`. All 18 one-shortcut cases agreed with this and the next rule.
- Refused `distance` when the claimed rate `v * (drive + skip) / drive` stays above 350 m/s long enough (more than 60 m over it).
- Examples at 106 m/s (206 kt): drive 600 skip 580 OK; skip 900 refused. Drive 1400 skip 1240 OK at 106, refused at 120.
- 2 to 4 shortcuts per lap, each skipping 350 m over 400 m with 300 m of normal course between, passed at 90 and 115 m/s.
- A shortcut ending **at the finish line** can get the finish refused (`unreachable`): about when `(drive + skip) / 175 > drive / v + 0.5`. Drive 400 / credit 800: accepted at 90 m/s, refused at 106.
- Refused reports are dropped; what that looks like to other players was not tested.
- **Design rule without a net change:** both `skip <= 400 + 0.45 * drive` and `(drive + skip) / drive <= 2.9` (derived from the two limits above for 120 m/s, about the fastest boat's Overdrive rating of 234 kt; boosters, vault chains and falls can exceed it), and keep fast shortcuts away from the finish.
- **CHANGE-S:** derive per-route allowances (and the finish estimate) from the layout; `trackFacts.ts` already loads it.
- The wire carries the branch index up to 31 (`net/protocol/wire.ts:70`). `trackFacts` needs only lap length, branch count, item positions and the grid. The 40 m path slack covers containment snaps at route changes; it was not retested on new geometry.
- Host and client must be the same build (hash of `src/`, `scripts/build-id.mjs`), so a new layout cannot mix with old clients.

### 8.2 Records [code]
Saved under `` `${track}:${mode}` `` (`core/SettingsStore.ts:208-221`) with **no layout version**: old best laps, totals and medals will sit on the new course. **CHANGE-S:** version the key for this track only (Solaris and Ironvale keys must stay). Also update `lengthM` (tests want within 3 %), `parTime`, pars and clock bonuses.

### 8.3 Tests that will push back (test rules, not engine limits) [code; the suite was not run]
- Both layout suites: **3 to 5 side routes** (at least one shortcut and one alt); `synesthesia-layout.test.ts` pins the current names, lengths and savings.
- Shared shortcut rules: claimed span 100-1500 m; shorter than the bypass by over 120 m (shortcut) or 15 m (alt); a ballistic exit must land **on the main** (fails merge-into-route designs); every `kind: 'shortcut'` mouth must sit **more than 3 m up** (`tests/tracks-layout.test.ts`, "is enterable and exits onto the main line"), so a level secret must be an `alt` (no discovery banner) or the test must change; each shortcut needs a ramp, gate or curtain within 70 m of the mouth, a gold pickup, and a 117-585 m saving.
- Cursor-following tests along every route, stack heights (4.5), radius (3.1), bank (3.3), raised-open-edge rule (5.1).
- 5-9 checkpoints with 12-18 s bonuses; 28-36 rings in course order; superjump, Whale Throat and AI race tests tied to today's geometry.

---

## 9. Suggested engine work, in order

| # | change | size | unlocks |
|---|---|---|---|
| 1 | Grid-trap fix (section 1) | S | safe secrets behind open walls and near stacks |
| 2 | One-sided **doorway** in a hard wall | S | fake walls, hidden openings, no invisible 40 m margin |
| 3 | `secret` flag: off the minimap, ignored by AI; AI ignores routes off routes | S | secrets that stay secret |
| 4 | Quiet unlock + hide water until open | S | lap-2 and event doors without fanfare |
| 5 | Armour-only barrier | S | true boost-only entrances |
| 6 | Net allowances from the layout | S | big skips online |
| 7 | Record key version | S | clean records |
| 8 | Switch triggers; time-driven obstacles | S-M each | "hit this to open that", swinging things |
| 9 | Teleport portals | M (more online) | real portals |
| 10 | Rail rides (loops, barrel rolls) | L | the biggest theme-park moments |
| 11 | Curved cross-sections | L | drivable half-pipes and bowls |

Items 1-7 are all small; the ride can be largely designed around them plus what works today. Items 10 and 11 should not be assumed.

---

## 10. Quick authoring sheet

- Set-piece vocabulary available now: tight S-bends, hairpins, spiral lifts and drops, over/under weaves, launch crests, cliff drops, ledge routes, drop-off edges, routes inside routes, merges, wall bursts, breakables, periodic gates, lap-2 openings, beat ramps, boosters, enclosed tunnels with any look.
- Side route into the main at water level: open wall for 80 m at the mouth, route overlapping or just past the edge.
- Wall-burst exit: last 80 m parallel inside the main.
- Child route: explicit `entryS`, `exitS`. Never rejoin behind where you left. Keep each claimed jump under half a lap.
- Stacks: 18 m or more where vaults happen (or race distances far apart); 10 m or more for any route under the main on this course; 20 m per spiral turn unless you build your own decks; no ramps under decks.
- Climb crests: 17 deg or less with 100 m ends stayed glued; steeper ones depend on rise and speed (table in 3.2), so test each unless a launch is intended.
- Bank 28 deg or less near tight corners; it is decoration.
- At least one ring on every ring-skipping route; a ramp, gate or curtain plus a gold pickup at shortcuts.
- Nothing unrelated within about halfWidth + 50 m beyond an open edge until fix 1 lands.

---

## 11. Not verified

- Nothing was seen on screen: camera framing as a person sees it, water and terrain appearance, clipping through decks.
- No human has driven any of this; feel and fairness are unknown. The autopilot is simple.
- Swell and beat swell were off in the shape and route experiments (beat-course **rules** were on where stated). Entry success may differ on moving water.
- No performance or frame-rate measurement. No live multiplayer session. The repo test suite was not run.
- Not run: dead-end routes (a route that never rejoins), rejoin-behind-entry, capture at ramp+vault heights under decks, turned-exit portals, AI on merges, doorways, stacks and new ledge heights, remote boats on new geometry.
- The change sizes are judgement calls; no engine change was prototyped (the teleport was faked from outside).

## Experiment index (this folder)
`run.mjs` (Vite loader, caches under this folder), `lib.ts`, `netweb.ts`; e00/e22 curvature; e01/e02 bends; e03 banking; e04/e05/e05b climbs, drops; e06 spirals, stacks; e07/e18 mouths, doorway length; e08/e08c jumps, drop-offs (use e08c for jump figures; e08 ran with non-beat big air and coarser timing; its hard-wall-ledge and drop-off sections are the ones quoted); e09 route web and progress; e10 anti-cheat; e11/e12 AI; e13 camera; e14/e14b terrain, sea mask; e15 teleport; e16 loop; e17/e17b wall exits; e19 lap-2 door, rings; e20 water mesh size; e21 merges; e23/e23b grid trap.
