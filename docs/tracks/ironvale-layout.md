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
        |                                   |       |    \  penstock cuts across the island
   start line (0,0) <--- final run          |       |     \________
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
the loop closes to < 1e-9 m in position and heading. Spline length 4680.07 m (target 4680, error 0.0015 %).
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
(centre (360, 548.8), R 700, +/-26 deg, crest y 76, base y -104 = 180 m tall, abutments at (53.1, -80.4) and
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
| PLUNGE B | 440-470 | 1870-1903 | 0.488 | 14.6 | slope override 1; sluice #4 mouth sits just above it (s 1840) |
| Baffle terrace T2 | 470-520 | 1903-1953 | 3.5 % | 1.75 | slope 0.5 -> 0.4 |
| Stilling basin | 520-849 | 1953-2280 | flat | 0 | +4 m, depth 14, mist |

1.8 + 39.0 + 10.8 + 14.6 + 1.75 = 68.0 m exactly (test: 1420 -> 2280 drop is 68 +/- 0.5). Peak spline gradient 0.50
(test bound 0.55, spec 26 deg = 0.488). The profile is rounded with a 30 m moving average so the Catmull-Rom spline does
not overshoot. Half-width 46 at the crest narrowing to 40 on the chute (80 m wide flume); walls hard; flow 15 m/s;
waves 0.9 -> 0.7. The four overflow-gate waterfalls are scenery beside the flume (`overflowGateA-D`, u = +/-76 and +/-118).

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
| 0 | Main | main | | | 4680.1 | 0 | 150 |
| 1 | Floodgate Sluice #4 | shortcut, `requiresBoost` | 1840 | 3200 | 1010.3 | 0.85 | 168 |
| 2 | Gantry Graveyard Inside Lane | alt | 790.6 | 1280 | 365.5 | 0.5 | 150 |
| 3 | Anvil Bend Flume | alt | 2322 | 2705 | 305.7 | 0.45 | 145 |

### Branch 1: floodgate sluice #4 and the penstock

* Entry: a raised ledge on the right (island) side of the chute at main s 1840, world (330, 261), 9.5 m above the water
  (y 31.0 vs 21.5). A Surge Vault from the chute (apex 9-14 m) reaches it; a boat on the water below is *not* on the branch
  (project() lip tolerance 2.5 m). Gate `sluice4` at branch s 8: width 24, height 12, period 14 s, `openFraction` 0.5
  (open 7 s, shut 7 s), plus a water curtain at s 16.
* Interior: steel penstock, tunnel kind `penstock` (height 16, s 12 -> end), half width 13, booster `penstock` s 40-420
  (8.5 m/s^2, max 175 kt), flow 10 m/s. It dives from +31 to +19.5 in the first 170 m, then runs at 1 % to the nozzle at +11.1.
* Route: ledge, a 28 deg S-bend to clear the chute edge, 235 m south, a 98 deg right-hander (R 200), 221 m west across the
  gorge island, then a 62 deg hook (R 55) into the nozzle at world (-190, 11.1, 775) heading ~20 deg west of north. It
  never overlaps the main channel except over the first ~100 m, where it is >= 7 m above it.
* Exit: the nozzle is a cliffside pressure nozzle on the N-leg just after corner 2 (the canyon hairpin). The shared
  ballistic test (78 m/s, 1.38 s, 108 m) lands at main s 3280, u = -10.8 of half width 32: dead centre of the N-leg,
  past the whole S-run / corner 1 / W-run (with the rail bridge) / corner 2 sequence. Apex Gold Cores at branch s 505
  (mid-pipe) and s 996 (nozzle lip); blue cells, a crimson core and a masonry barricade inside; curtain at the nozzle.
* Saving: main span 1360 vs pipe 1010 m (350 m = 4.5 s at 78 m/s). Simulating a 150 kt boat (77.2 m/s) through the booster
  and the 108 m flight against the same water on the main line gives **5.1 s** faster, matching the brief.
  (Test `saves about 5.1 s`.) The shortcut bypasses the lap-2 bridge collapse entirely, which makes it the safe line
  once the deck is down, but a boat that misses the open gate window pays for it.

### Branch 2: Gantry Graveyard Inside Lane (alt)

Cuts the inside of reservoir corner 2, 82 m inside the main centreline (R 68 around the same centre as the main R 150),
width 10, soft walls, threading two crane legs and a plank ramp. Saves 124 m (1.6 s) but is narrow and obstructed; the
main channel there is 130 m wide, so the AI is free to choose. Merges back onto the dam approach at main s ~1280.

### Branch 3: Anvil Bend Flume (alt)

A hard-walled inside gutter 52 m inside corner 1 of the gorge (R 58), width 10, saves 77 m (1 s), merges 75 m before the
rail bridge. Contains a crimson core.

Both alts leave the main channel at a bend, start outside the main channel width (so the cursor logic tells them apart) and
merge during their last <= 65 m, which the shared overlap test exempts as a junction.

## 7. Items and set pieces

* Barge-ramp jump (Sector 1, main s 1196): two `barge` ramps (left u -32 yaw +12, right u +32 yaw -12; 12 x 26 x 5.5 m)
  over a destructible timber `raft` boom (s 1228) with `debris` hazards across it and barge hulls behind it at s 1236.
  The right-hand jump carries a crimson core (+9 s) at s 1262, u 32, h 9.5, with the swinging crane hook anchor above it
  (`craneHook`) and an aerial ring through it.
* Gantry cranes (`crane` obstacles, 80 m): s 615, 790, 905, 1010, 1120, 1255, 1300 at |u| ~ 54; submerged `pylon`s s 760-1100.
* Spillway: baffle jump ramps down the spine at s 1640 / 1710 / 1780 (kind `baffle`, 10 x 16 x 3.2-3.4 m), baffle block
  obstacles alternating at |u| = 33 on T1 and 30 on T2, crimson core above the third ramp, gold core above the lip.
* Gorge: `railcar` ramp (s 2806, `catastrophe: 'bridgeCollapse'`), `wreck` obstacle for the tilted LEFT steel arch (s 2796,
  u -18, same catastrophe), bridge pylons as `pier` obstacles at u +/-31, listing fuel `barge`s, `rock`s, a `stone` apron.
* Rapids: eight fuel `drum` hazards, ALL `always: true`, s 3545-3790; oil `barge`s at s 3570 and 3705; `reef` ramp s 3600.
* Pickups 65: 52 blue, 10 crimson, 3 gold (2 in the penstock, 1 above the crest). Rings 34 (8 aerial: barge jump, crest,
  both plunges, four in the lift), radius 5-6.5. Hazards 23 (10 mines, 5 debris, 8 drums), none on the main line within 160 m
  of the grid (`startS` = 92). Obstacles 39, ramps 9, destructibles 7, curtains 6, tunnels 4 (intake 0-480, penstock,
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

## 11. Known limitations

* **Shared test bug (not edited, not caused by this layout):** `tests/tracks-layout.test.ts` "has a finish checkpoint at
  s=0, sorted checkpoints, and a fair arcade clock" sorts checkpoints by raw `s`, so the mandatory `s = 0` finish
  is processed FIRST on lap 1 with its position forced to `L` (end of lap); the simulated clock then loses a full lap
  (~84 s) before any bonus and always fails (`initialCountdown` is capped at 40 by another assertion in the same test).
  It cannot pass for any layout. The fix is to sort by `c.s === 0 ? L : c.s` (what `tests/tracks-ironvale.test.ts`
  does); with that ordering this layout passes with 9.6 s of minimum slack.
* The penstock exit lies past the rail bridge, so shortcut takers never meet the collapse (the bore travels upstream, away
  from the nozzle). Lap 2 and 3 therefore also make the sluice the safe line once the deck is down.
* The reservoir and gorge are one connected water body in the story but physically separate channels; the dam arch, monolith
  and silo are described only in `IRONVALE_STRUCTURES` and are not part of the splines.
* The sector 4 split (rapids 355 m, lift 726 m) is shorter on the rapids than the brief's ~430 m; the 4680 m lap and the
  1.25-turn R92 lift fix the budget.
* The lift is a 6.6 g planar demand at 150 kt (see section 5).
