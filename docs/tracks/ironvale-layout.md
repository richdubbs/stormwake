# IRONVALE SPILLWAY: layout notes

Source of truth: `src/tracks/layouts/ironvale.ts` (data), `tests/tracks-ironvale.test.ts` (landmark checks) and the shared
acceptance suite `tests/tracks-layout.test.ts`. Numbers below were read from the built spline at authoring time
(all lengths are metres of spline distance `s` unless a coordinate is given). If a constant in `PLAN` changes, rerun the
tests: the loop still closes by construction but sector `s` values, the lap length and the penstock nozzle target move.

Exports: `createIronvaleLayout()`, `IRONVALE_SECTORS`, `IRONVALE_LANDMARKS`, `IRONVALE_STRUCTURES`, `IRONVALE_BRANCH`
(branch indices), `PLAN`, `SPEC`, `planMainLoop()`.

## 1. Coordinate frame and plan view

World: +Y up, heading 0 = -Z, +X east. On the plan below north (-Z) is up. `u` is lateral offset, + = RIGHT of travel,
so on the south-bound spillway `u > 0` is WEST and on the west-bound gorge run `u > 0` is NORTH.
The start line is the world origin, heading -Z (north), at +72 m.

```
 north (-Z)
                    reservoir (+72)  U-turn, 2 right-hand corners R150
              .-------------------------.
             /   .------------.           \
   doors (0,-480)            lane (alt)    \    crest (360,-151)  <- arch dam crown
        |                                   |       |
  start tunnel +72                          |   spillway chute 72 -> 4 m, 860 m
   x=0, z 0..-480                           |       |   sluice #4 mouth (330,261)
        |                                   |       |    \  penstock: 260 m beside the chute,
   start line (0,0) <--- final run          |       |     \_ then two R250 arcs across the island
        ^                                   |       |      island    \_ nozzle (-190,775)
   vortex silo, centre (-92,80)             |   basin end (360,698)       |
   R=92, 1.25 turns CCW, 0 -> 72 m          |       |                     |
        ^                                   |  S-run, corner 1 (flume alt)|
   lead-in (-92,172)                        |       |                     |
        ^                                   |       |                     |
   N-leg x=-228 (rapids, CP2)  <------ W-run along z=941 (rail bridge at x=56) ------
 south (+Z)
```

Topology: the main loop is a clockwise ring (tunnel N, reservoir U-turn, spillway S, canyon W then N) plus one
counter-clockwise curl (the Vortex Lift) west of the tunnel. The only planar self-crossings are inside the lift: its
final quarter-turn (and the 80 m final run along x = 0) pass directly over its first quarter-turn, 54-58 m higher.
Everything else keeps >= 12 m of vertical separation or has no plan overlap (shared test `never lets unrelated channels overlap`).

### Closure

`planMainLoop()` builds the path with the layoutKit `Turtle`; the W-run length closes x and the N-run length closes z, so
the loop closes to < 1e-9 m in position and heading. Spline length 4680.36 m (target 4680, error 0.008 %).
Tuning knob for length: `PLAN.sRun` (the S-run after the basin; moves length by 2 m per metre) and `PLAN.chute`
(spillway planar length, set so the basin ends at exactly s = 2280).

## 2. Sector map (main loop `s`)

| Sector | s0 | s1 | Elev | Plan |
| :-- | --: | --: | :-- | :-- |
| Start tunnel (turbine intake) | 0 | 480 | +72 | x 0, z 0 -> -480, 48 m wide, hard walls, 28 m vault |
| 1 Upper reservoir and gantry graveyard | 480 | 1420 | +72 | N stub, U-turn (R150 x2), 369 m south-bound approach |
| 2 Mega-spillway | 1420 | 2280 | +72 -> +4 | straight south on x = 360, z -151 -> 698 |
| 3 Flooded iron gorge | 2280 | 3520 | +4 -> 0 | S-run, corner 1 (R110), W-run (bridge), corner 2, N-leg x = -228 |
| 4a Outflow rapids | 3520 | 3874.3 | 0 | N-leg end, corner 3 (R110), lead-in |
| 4b Vortex Lift | 3874.3 | 4600.3 | 0 -> +72 | CCW spiral, R92, 450 deg, centre (-92, 80) |
| 4c Final run | 4600.3 | 4680.1 | +72 | straight north x = 0 into the tunnel mouth |

The brief's rapids end at ~3950; here they end at 3874 because the 1.25-turn lift at R92 needs 726 m of the 1160 m left in
the sector (plan closure: see section 5).

## 3. World coordinates of key points

`s` / world x, z / water y / channel half-width / heading (deg, 0 = north, + left):

| Point | s | x | z | y | half-w | heading |
| :-- | --: | --: | --: | --: | --: | --: |
| start line / finish gantry | 0 | 0 | 0 | 72.0 | 24 | 0 |
| front grid row (`startS`) | 92 | 0 | -92 | 72.0 | 24 | 0 |
| blast doors | 480 | 0 | -480 | 72.0 | 24 | 0 |
| reservoir corner 1 apex | 638 | 44 | -626 | 72.0 | 65 | -45 |
| reservoir corner 2 apex | 933 | 316 | -626 | 72.0 | 65 | -135 |
| barge ramps / debris boom | 1196 / 1228 | 360 | -375 / -343 | 72.0 | 64 | 180 |
| CP1 spillway lip gantry | 1380 | 360 | -191 | 72.0 | 55 | 180 |
| spillway crest | 1420 | 360 | -151 | 71.9 | 46 | 180 |
| plunge A mid | 1550 | 360 | -25 | 52.4 | 41 | 180 |
| sluice #4 (main s) | 1840 | 360 | 261 | 21.5 | 40 | 180 |
| plunge B mid | 1876 | 360 | 296 | 16.3 | 40 | 180 |
| stilling basin end | 2280 | 360 | 698 | 4.0 | 39 | 180 |
| gorge corner 1 apex | 2500 | 327 | 909 | 3.6 | 36 | 135 |
| RAIL BRIDGE / collapse point | 2780 | 56 | 941 | 2.8 | 37 | 90 (west) |
| gorge corner 2 apex | 3040 | -196 | 909 | 2.0 | 33 | 45 |
| CP2 canyon steel arch | 3480 | -228 | 478 | 0.1 | 32 | 0 |
| rapids start | 3520 | -228 | 438 | 0.0 | 32 | 0 |
| vortex entry | 3874 | -92 | 172 | 1.2 | 23 | -85 (east) |
| vortex quarter / half / three-quarter | 4055 / 4237 / 4418 | -7 / -157 / -128 | 45 / 15 / 165 | 19.6 / 39.2 / 58.8 | 21 | 22 / 135 / -113 |
| vortex exit | 4600 | 0 | 80 | 72.0 | 22 | -5 |
| tunnel mouth (seam, s = 4680 = 0) | 4680 | 0 | 0 | 72.0 | 24 | 0 |

Canyon directions: south-bound on x = 360 (spillway, S-run); west-bound on z = 941 (W-run, bridge); north-bound on
x = -228 (N-leg, rapids); then east-bound for the lead-in; the lift turns counter-clockwise and leaves heading north.
Bridge: canyon axis (travel) direction (-1, 0); deck centre (55.7, 941.1), deck ends (55.7, 881.1) and (55.7, 1001.1) at
y = 26.8 (24 m over the river), 120 m span, canyon half width 37.1 m, pylons at u = +/-31.

All landmark anchors (branch, s, u, h, note) are in `IRONVALE_LANDMARKS`; `IRONVALE_STRUCTURES` adds the arch dam
(centre (360, 548.8), R 700, +/-26 deg, crest deck y 142.5 over the 100.5 m plateau, base y -37.5 = 180 m nominal height with the
foundation; the face seen from the stilling basin is ~138 m, as built by the spillway module; abutments at (53.1, -80.4) and
(666.9, -80.4)), the intake monolith (x -72..72, z -520..12), the spillway flume extents (plunges and terraces in `s`),
the vortex silo (centre (-92, 80), R 92, base -8, top 104, 1.25 turns), the bridge, the gorge island and the penstock
mouth/nozzle poses.

## 4. Spillway reconciliation (68 m at 26 deg in 860 m)

A pure 26 degree plunge drops 68 m in only ~140 m. The sector is 860 m, so the profile is compound (planar offsets
from the crest; spline `s` runs ~13 m longer because the plunges add arc length):

| Reach | Planar offset | s range | Gradient | Drop | Notes |
| :-- | --: | --: | :-- | --: | :-- |
| Crest approach | 0-90 | 1420-1510 | 2 % | 1.8 | gold core above the lip, flow ramps to 15 m/s |
| PLUNGE A | 90-170 | 1510-1599 | 0.488 (26 deg) | 39.0 | slope override 1, hero plunge |
| Baffle terrace T1 | 170-440 | 1599-1870 | 4 % | 10.8 | staggered baffle blocks (edges), jump ramps on the spine, slope 0.6 |
| PLUNGE B | 440-470 | 1870-1903 | 0.488 authored, ~0.43 (23 deg) built | 14.6 | slope override 1; sluice #4 mouth sits just above it (s 1840); the 30 m reach is shortened by the 30 m smoothing window |
| Baffle terrace T2 | 470-520 | 1903-1953 | 3.5 % | 1.75 | slope 0.5 -> 0.4 |
| Stilling basin | 520-849 | 1953-2280 | flat | 0 | +4 m, depth 14, mist |

1.8 + 39.0 + 10.8 + 14.6 + 1.75 = 68.0 m exactly (test: 1420 -> 2280 drop is 68 +/- 0.5). Peak spline gradient 0.50
(test bound 0.55, spec 26 deg = 0.488). The profile is rounded with a 30 m moving average so the Catmull-Rom spline does
not overshoot. Half-width 46 at the crest narrowing to 40 on the chute (80 m wide flume); walls hard; flow 15 m/s;
waves 0.9 -> 0.7. The four overflow-gate bays are scenery on the plateau beside the chute walls: `overflowGateA-D` are read from the built gates in `src/tracks/scenery/ironvale/spillwayGates.ts` (left wall s 1472 / 1594, right wall s 1506 / 1634, u = +/-(half-width + 6), ~99.5 m up).

## 5. Vortex Lift

* Plan: left-hand circle, radius 92 m (all arc nodes measure 86-100 m; shared test minimum is 70 m), 450 deg = 1.25 turns,
  axis at world (-92, 80), entered heading east at (-92, 172), exited heading north at (0, 80). Planar length 722.6 m,
  spline length 726 m.
* Rise: 72 m (y = 0 at entry, 72 at exit, a 90 m rounding window softens both ends). Mean gradient 10 %, peak 11 %.
* Stacking: the lift overlaps itself over the last 90 deg of the circle. Overlapping turns are >= 40 m apart vertically
  (test requires 12 m; the first and last passes differ by 58 m).
* Channel: half width 21 (22-24 blending into the tunnel mouth), `wall` hard, `depth` 6 m, bank +28 deg (positive: raises
  the right/outside side of a left-hander), `flow` 12 m/s along the tangent, `waves` 0.3.
* Booster `vortex` from vortex entry + 40 to exit - 20: 7 m/s^2, max 178 kt. Tunnel kind `vortex` over the whole lift
  (height 26), then an `intake` tunnel over the final run (4600 -> 4680).
* Drivability: 150 kt through R = 92 m is a 6.6 g planar demand, 28 deg of bank covers only 0.53 g of it. Like the rest of the
  arcade hull model this relies on the sim's lateral grip and the booster flow, so physics should expect ~120-140 kt through
  the spiral. If that is too hot, raise `PLAN.vortexR` (the loop re-closes automatically) and re-tune `PLAN.sRun` so the
  lap is again 4680.

Why the closing leg works: the plan is a clockwise ring plus one left curl placed outside the ring on the tunnel side, so
the lift's exit leg arrives at the tunnel mouth heading north at +72 m with the correct heading; the seam is continuous
in position, tangent and height (test `closes in position, heading and height`).

## 6. Branches

| # | Name | Kind | Entry main s | Exit main s | Length | Risk | Target kt |
| --: | :-- | :-- | --: | --: | --: | --: | --: |
| 0 | Main | main | | | 4680.4 | 0 | 150 |
| 1 | Floodgate Sluice #4 | shortcut, `requiresBoost` | 1840 | 3215 | 1022.1 | 0.85 | 168 |
| 2 | Gantry Graveyard Inside Lane | alt | 790.6 | 1280 | 365.5 | 0.5 | 150 |
| 3 | Anvil Bend Flume | alt | 2322 | 2705 | 305.7 | 0.45 | 145 |

### Branch 1: floodgate sluice #4 and the penstock

* Entry: a raised ledge on the right (island) side of the chute at main s 1840, world (334.5, 261), **8.5 m** above the water
  (y 30.0 vs 21.5; 9 m twelve metres on as the chute drops). The whole mouth strip (centre u +25.5, half width 13.5, so u 12..39)
  lies inside the 40 m chute half-width: no part of it pokes through the main wall, so a vault from the chute lands on it and
  `project()` hands the hull over (a boat on the water below stays on the main line: lip tolerance 2.5 m). 8.5 m is inside
  every class's vault reach (apex 11.5 m x loft 0.92 / 1.0 / 1.14, `src/physics/tuning.ts`; the novice AI uses a Dive-Vault for
  it); no feeder ramp is needed and none is authored. The strip stays inside x 312-350, the window the spillway scenery
  test reserves for the floating ledge (underside 5.4 m over the flume).
* Gate `sluice4` at branch s 8: width 26.2 (2 x (13.5 - 0.4): the widest the shared footprint test allows, 0.4 m each side),
  height 16 (= the penstock tunnel height), period 14 s, `openFraction` 0.5. `src/physics/world/gates.ts` opens a gate while
  `(t + index * 0.37 * period) % period < openFraction * period`; there is one gate (index 0), so it is open 0-7 s, shut
  7-14 s of every 14 s, eased over 0.35 s, "passable" at openness >= 0.5. `src/ai` uses the same rule. A water curtain at s 16.
* Interior: steel penstock, tunnel kind `penstock` (height 16, s 12 -> end), half width 13.5 at the mouth narrowing to 13,
  booster `penstock` s 40-420 (12 m/s^2, cap 180 kt; `src/physics/world/boosters.ts` pushes along the 3D tangent, fading
  out within 4 m/s of the cap), flow 10 m/s. It dives from +30 to +19.5 between s 60 and 260, then runs at ~1.5 % to +7.5.
* Route: 260 m straight ahead above the right half of the chute (room for 130-225 kt flights to touch down: the AI wants a
  landing within 165 m of the mouth, a human at 225 kt flies ~330 m and comes down on the start of the first arc), then a
  45 deg right arc (R 250), a 185 m straight and a 109 deg right arc (R 200) across the gorge island into the nozzle at world
  (-190, 7.5, 775), 6 m over the river, heading **26 deg** west of north (it was 36 deg and threw boats into the left wall),
  just outside the main channel's right edge. The booster ends at s 420, before the R 200 arc, so a boat is down to ~160 kt
  there (v^2/R = 32 m/s^2); the first draft's R 55 hook scraped the walls at speed. A smaller exit angle needs a nozzle further
  north (a gorge wall rib stands at z <= 750) or further south (the W-run is 62 m away), so the last arc is the tighter one.
* Exit: the shared ballistic test (78 m/s, 1.10 s, 86 m) lands at main s 3260, u = -2.1 of half width 32, on the centre
  line. Scripted novice/pro/expert boats leaving the pipe at 140-180 kt land at s 3214-3244, u -4..+24 (heavier and slower boats
  land to the right of centre), and lose 2-9 kt in the next 25 m in 26 of 27 runs (one run that left the pipe off-line lost 30 kt; the earlier layout lost
  35-60 kt in every run to a rock, the stone apron, a barge and the left wall). Main s 3225-3305 is kept free of obstacles, hazards and ramps (test `nozzle landing zone`). Gold
  Cores at branch s 511 (mid-pipe) and s 1008 (nozzle lip); blue cells, a crimson core, a masonry barricade; curtain at the nozzle.
* Saving: main span 1375 (3215 - 1840) vs pipe 1022 m; ~5.2 s faster at 150 kt including the booster (landing 3260 on the
  main route vs the pipe plus 86 m of flight; test `saves about 5 s`). The nozzle is past the rail bridge, so shortcut takers
  never meet the lap-2 collapse; a boat that arrives while the gate is shut bounces off it (see section 12).
* Scenery coupling: the nozzle position keeps the gorge-wall props (`tests/tracks-ironvale-gorge.test.ts`) clear.

### Branch 2: Gantry Graveyard Inside Lane (alt)

Cuts the inside of reservoir corner 2, 82 m inside the main centreline (R 68 around the same centre as the main R 150),
width 10, soft walls, threading two crane legs and a plank ramp. Saves 124 m (1.6 s) but is narrow and obstructed; the
main channel there is 130 m wide, so the AI is free to choose. Merges back onto the dam approach at main s ~1280.

### Branch 3: Anvil Bend Flume (alt)

A hard-walled inside gutter 52 m inside corner 1 of the gorge (R 58), width 10, saves 77 m (1 s), merges 75 m before the
rail bridge. Contains a crimson core.

Both alts leave the main channel at a bend, start outside the main channel half-width (so the cursor logic tells them
apart) and merge during their last <= 65 m, which the shared overlap test exempts as a junction. Because a hull cannot
leave the main channel through a hard or soft wall, **the main wall is `open` at their mouths**: planar d 760-850 for the lane
(reservoir inside corner) and d 2290-2380 for the gutter (a gap in the concrete wall of the S-run). `open` contains hulls
40 m beyond the channel edge, which is enough to reach the strip (verified with the AI, section 12).

## 7. Items and set pieces

* Barge-ramp jump (Sector 1, main s 1196): two `barge` ramps (left u -32 yaw +12, right u +32 yaw -12; 12 x 26 x 5.5 m)
  over the DEBRIS BOOM at s 1228: eight collidable `raft` destructibles (14.5 x 4 m, u +/-12.75, 27.25, 41.75, 56.25) cover the
  channel bank to bank except an 11 m gap on the centre line (u -5.5..5.5). Boats vault it from the barge ramps (their lips are
  19 m upstream), smash it in Overdrive, or pay the speed; the AI mostly threads the gap (a few take a barge ramp or smash a
  raft). The scenery's boom has to leave the same gap. `debris` hazards sit just behind it (s 1238) and the half-sunk barge
  hulls at (s 1244, u +/-44).
  The right-hand jump carries a crimson core (+9 s) at s 1248, u 30, h 8, with the swinging crane hook anchor above it
  (`craneHook`) and an aerial ring through it. The sim's ramp model throws a 150 kt boat 7.6 m high, a 210 kt boat 14 m; the
  core sits where every 130-210 kt flight passes within the pickup magnet (3.8 m lateral, 4.5 m vertical).
* Gantry cranes (`crane` obstacles, 80 m): s 615, 790, 905, 1010, 1120, 1255, 1300 at |u| ~ 54; submerged `pylon`s s 760-1100.
* Spillway: baffle jump ramps down the left-of-centre spine at s 1700 / 1750 / 1800, u -10 (kind `baffle`, 10 x 16 x
  3.2-3.4 m; they throw a boat 24-48 m high and 280-530 m, down to the basin), baffle block obstacles alternating at |u| = 33
  on T1 and 30 on T2, crimson core above the last ramp, gold core above the lip. They sit left of the spine on purpose: the AI
  reads any ramp whose axis leads to a branch mouth (<= 260 m ahead, across <= 14 + 0.12 x along) as that branch's feeder and
  then drives it instead of vaulting; with the mouth centre at u +25.5 the ramps at u -10 (s 1700-1800) stay clear of that rule.
* Gorge: `railcar` ramp (s 2806, height 1.6 m: a 90-200 m hop that lands before the corner; `catastrophe: 'bridgeCollapse'`), `wreck` obstacle for the tilted LEFT steel arch (s 2796,
  u -18, same catastrophe). The wreck is a solid cylinder of r 9, so "weave under the left arch" is realised as weaving
  around it (the lane on the right stays open and holds the railcar ramp). Bridge pylons as `pier` obstacles at u +/-31, listing
  fuel `barge`s, `rock`s and a `stone` apron (s 3330, u +10, right of the sluice nozzle's landing line).
* Placement rule (test `item placement`): pickups, hazards, obstacles, destructibles and ramps of different kinds never overlap
  within their footprints (pickups floating at h >= 2.5 m excepted), and no two hazards or pickups share a spot; four blue
  cells, a mine and the nozzle rock were moved for it.
* Rapids: eight fuel `drum` hazards, ALL `always: true`, s 3545-3790; oil `barge`s at s 3570 and 3705; `reef` ramp s 3540 (a hop over the drum field).
* Pickups 65: 52 blue, 10 crimson, 3 gold (2 in the penstock, 1 above the crest). Rings 34 (8 aerial: barge jump, crest,
  both plunges, four in the lift), radius 5-6.5. Hazards 23 (10 mines, 5 debris, 8 drums), none on the main line within 160 m
  of the grid (`startS` = 92). Obstacles 38, ramps 9, destructibles 14 (8 of them the boom), curtains 6, tunnels 4 (intake 0-480, penstock,
  vortex, final intake).

## 8. Lap-2 bridge collapse (`bridgeCollapse`)

`triggerLap` 2, `triggerS` 2455, `impactDelay` 2.7 s. A leader at 85 m/s travels 230 m during the delay, so the deck hits
the water 95 m before the bridge point (2780). Splashdown (55.7, 2.8, 941.1), `dir` = canyon direction (-1, 0).
Waves: a 7 m `bore` at the bridge travelling east (UPSTREAM, opposite the race direction), width 14, speed 26 m/s,
`halfSpan` 40 (canyon half width 37), duration 14 s; and a `ring` splash of amplitude 3.6 m, width 9, max radius 150.
The bore runs back up the W-run into corner 1 and dies at the stilling basin (it only affects water within +/-12 m of
its `baseY`, 2.8 m). The wreck obstacle and the railcar ramp appear when the catastrophe lands (laps 2 and 3).

## 9. Checkpoints and the arcade clock

`initialCountdown` 28, `startS` 92. Six checkpoints per lap: finish s 0 (+14, 'Turbine Intake Finish Gantry'), 780 (+14),
1380 (+16 'Spillway Lip Gantry'), 2280 (+14), 3480 (+16 'Canyon Steel Arch'), 3880 (+14 'Vortex Mouth Arch').
A driver averaging 80 % of the slowest base speed (132 kt, 54.3 m/s) never times out over three laps; the tightest arrival is
9.6 s of slack at CP2 on lap 1 (limit window 1.5-18 s). 88 s of bonus per lap against an 86 s lap.
Pars: race 170 s (2:50), slalom 62 / 69 / 78, gauntlet 66 / 74 / 84.

## 10. Environment fields

Reservoir `waves` up to 1.7, `wall` soft in the open middle; tunnels 0.25; chute `flow` 15; gorge 4; rapids 8 with `waves`
1.45; lift 12; banks -8 to -16 on the right-hand corners and +28 on the lift (all <= 35); depth 45 m in the reservoir,
2.5-3 m on the chute, 14 m in the basin, 3.5 m in the rapids.

## 11. Known limitations (and see section 12)

* The shared finish-checkpoint clock test used to sort `s = 0` first and could not pass; the lead has since fixed it to sort the
  finish last (`src/game/RaceSession.ts` does the same: a finish checkpoint pays out when a lap completes, `cpTotal` is one
  less because the last lap's finish ends the race). With it this layout has 9.6 s of minimum slack.
* The penstock exit lies past the rail bridge, so shortcut takers never meet the collapse (the bore travels upstream, away
  from the nozzle). Laps 2 and 3 therefore also make the sluice the safe line once the deck is down.
* The reservoir and gorge are one connected water body in the story but physically separate channels; the dam arch, monolith
  and silo are described only in `IRONVALE_STRUCTURES` and are not part of the splines.
* The sector 4 split (rapids 355 m, lift 726 m) is shorter on the rapids than the brief's ~430 m; the 4680 m lap and the
  1.25-turn R92 lift fix the budget.
* The lift is lateral-grip limited (section 12 f): boats and the AI average ~95 kt in it, not the 150 kt of the straights, so
  a lap takes ~72-85 s for the AI. The shared par times (race 170 s, slalom 62-78 s, gauntlet 66-84 s) were set from the brief
  and assume a human using Overdrive and clean lines; the spiral alone costs ~5 s against a 150 kt line.
* The two alt mouths need `open` walls (section 6): scenery that reads `wall` (terrain channel generator) shows a gap there.
* Scenery coupling of the integration pass: (1) the penstock strip (u 12..39) now hangs over the right half of the chute for
  260 m, so the menu flyover camera (28 +/- 14 m over the water, +/-16 m lateral drift) is lifted by the terrain safety net at
  s ~1980 (a 4 m step, `tests/tracks-runtime.test.ts` limit 3 m; the same test also sees a 3.7 m clamp in the vortex at s 4360
  that does not depend on this layout); (2) the spillway test's "floating ledge" window (x 312-350, underside > 5 m) is met
  by the 8.5 m ledge, strip x 321-348; (3) the gorge-wall prop test is only clean with the nozzle at (-190, 775): a nozzle at
  z <= 750 lands inside a wall rib's footprint; (4) the boom is now 8 rafts with a gap: `tests/tracks-ironvale-reservoir.test.ts`
  "lays the debris boom bank to bank around the layout raft" still expects the single 16 m raft.

## 12. Sim and AI verification (integration pass)

Checked against `src/physics` and `src/ai` with headless rigs (scripted boats and the AI director on the real layout and
`TRACK_BY_ID.ironvale.waves`). The repeatable parts are in `tests/tracks-ironvale.test.ts` ("integration with the sim and AI rules").

* **(a) Vault reach.** Plain Surge Vault (hold 0.27 s, apex 11.5 m x loft) vs an 8.5 m ledge. Scripted boats (Valkyrie novice,
  Barracuda pro, Spectre expert) at 130 / 160 / 190 / 225 kt, pressing 100-220 m before the mouth, starting at u 14 / 22 / 30
  with -3 / 0 / +3 deg of heading (36 combinations per cell): 16-23 of 36 ended on branch 1 without a tumble (novice and pro
  21-23, expert 21 at 130 kt falling to 16 at 225 kt). The misses are the edge cases (u 14 with 3 deg of left drift leaves the
  strip, u 30 with right drift hits the main wall, or an expert's very long 225 kt flight); aimed at the strip centre (u 22,
  0 deg) it lands from every press distance at 130-190 kt for all three classes: the window is about +/-6 m wide and 120 m
  long. The first draft (mouth +9.5 m, S-bend after 30 m) worked for humans but the AI aborted every attempt; see (b).
* **(b) Mouth inside the main channel.** The AI plans a "corridor" to a branch mouth and refuses a vault whose strip pokes through
  the main wall (it must be 4.2 m above the ledge when it crosses the wall plane). With the strip at u 12..39 inside the 40 m
  half-width it vaults on its own: over 16 AI laps (four shortcut-hunter runs; spectre, valkyrie, barracuda) it entered the pipe 3 times
  (3 vaults started, 2 landed on the strip, 1 fell short), crossed it in ~14 s and left the nozzle at ~151-153 kt without a
  tumble (the AI's tumbles are the rapids drums); the other approaches were refused by its own timing checks (shut gate, late
  press), not by geometry. It also reads any ramp leading to the mouth as a feeder; hence the spine
  ramps at u -10 (section 7).
* **(c) Gate.** Boxes in the sim are `width` across x 1.6 m along x `height` from the branch water, blocking while openness < 0.5.
  Width 26.2 / height 16 spans the 27 m x 16 m cross-section. A scripted boat arriving at t = 8.5 s into the cycle hit the shut
  gate and was thrown back to 33 kt on the chute edge; one arriving in the open window went through at 166 kt. A boat flying high off a baffle ramp over the strip is also handed to
  the branch and meets the gate in whatever state it is in (one such flight was bounced off a shut gate at 30 kt). The AI only
  attempts the vault if the gate stays open over its arrival window (+/-0.9 s).
* **(d) Ramps (sim ramp model, Barracuda, boats settled on chop):** right barge: 150 kt apex 7.6 m, 2.1 s, lands 175 m on (main
  s 1281); 210 kt apex 14 m, 3.4 s, lands s 1450 (still on the flat crest approach). Left barge (yawed the other way) is wilder
  above 180 kt. Baffle spine ramps: 24-48 m apex, 4-5 s, landing in the basin 280-530 m on at 107-145 kt (inside the channel
  at u -9..-13, no tumble). Railcar (after the collapse, height 1.6 m): 1-2.4 s hops landing at s 2884-3007, before or in the
  first metres of corner 2. Stone apron (s 3330): lands 3367-3518. Reef (s 3540): lands 3597-3720.
* **(e) Finish checkpoint.** `RaceSession` sorts checkpoints by `s > 0 ? s : lapLength`, so the `s = 0` entry is the lap-end finish that
  pays its bonus when a lap completes (not on the last lap). That is exactly what the clock simulation assumes.
* **(f) Vortex.** Boosters (`src/physics/world/boosters.ts`) add accel x fade (6 m ramp-in, 8 % taper) x room (fades inside 4 m/s
  of the cap) along the 3D tangent while |u| <= half width on the booster's branch: the 7 m/s^2 booster is far more than the
  ~1 m/s^2 needed for a 10 % climb at speed, so the lift is climbable at any speed. The limit is lateral: the hull aLat is
  20 + 1.8 x handling + 0.28 x (baseKt - 136) m/s^2 (x class gripCap 0.84-1.18), ~30-38 m/s^2, so v_max = sqrt(a R) = 52-59 m/s
  (100-115 kt) at R = 92 m. The AI measures min 76-83 / mean 94-98 / max 112-114 kt through the lift (all classes). Raising
  `PLAN.vortexR` to 110 would add ~10 % (and 18 m of spiral length to be recovered from `PLAN.sRun`).
* **Water overlap.** `findChannelOverlaps(spline)` returns [] for Ironvale (the sluice ledge is 8 m above the chute, the
  penstock never shares ground with another branch within 4 m of its surface; tests/tracks-water.test.ts).
* **Alt lines.** The AI now enters both: over 25 laps of several archetypes it took the Anvil Bend gutter 14 times (exit ~95-118 kt)
  and the inside lane 3 times (exit ~105-113 kt), none of them stuck (before the `open` wall gaps every attempt aborted
  against the wall).

## Playability notes (integration pass)

* Chute baffle blocks sit at u +-36.55 and the gorge / rapids barges at u +-(half width - radius - 0.45): flush against the walls, because a
  2-4 m crack behind an obstacle wedges wide hulls (the Kraken sat at 0 kt for 12 s on the 0.63 chute slope in the headless AI race).
