# Part 1 review: are the ramps drawn where they collide?

Scope: every ramp of Frostmaw Fjord (6), Kowloon Deluge (7), Caldera Abyss (7) and Synesthesia Rapids (5), 25 in all. Solaris Cove and
Ironvale Spillway were not reviewed (their scenery is byte-identical to before: same triangle count and hash at two phases).
Branch `worktree-agent-aac02a3ded52c3e7e`, regression test `tests/ramp-scenery.test.ts` (helpers in `tests/support/rampScenery.ts`).

## Verdict

- **Every one of the 25 decks is drawn on its collider.** No ramp is mirrored, turned, shifted, mis-sized, missing, buried, drawn twice or
  drawn where there is none. Deck height matches `rampSurfaceHeight` within 5 cm over the whole footprint for all six kinds
  (reef within 1.3 cm away from its edges; Synesthesia's neon decks exactly), at `high` and `low` quality, with yaw and `h` lift.
- The five catastrophe ramps are hidden at phases 0 and 1 and shown at phase 2, as `Simulation.rampActive` collides with them.
  The two Synesthesia bass ramps follow `beatRampHeight` at every beat and every step of a 16-beat phrase.
- **Four things were drawn that the simulation does not collide with** (a drawn dam, a ridge, floes and a wreck in the take-off line).
  All four are fixed in the scenery, with a regression test each.
- **The real mismatches left are in the layout, not the scenery**: the wedge starts from the water at the ramp's *centre*, so on a
  sloping or banked channel the foot of 12 of the 25 ramps stands up to 2.56 m over the water or lies up to 2.2 m under it (beyond 0.5 m / 1.0 m). The drawn
  deck agrees with the collider, so the picture shows the same wrong ramp the boats feel. See "For the ramp lead".

## How it was checked (no GPU)

The real scenery of each course is built (`buildTrackRuntime`, flat materials, an observer camera far above so every chunk shows), every
visible triangle of every mesh (instances included) is read back in world space, and vertical rays are cast over the footprint of each
ramp (pose from `createRampPose`, live lip height from `beatRampHeight` for bass ramps). "Ramp-owned" triangles are found by a
differential build: the same course with `layout.ramps = []` is built too, and what only the first has was drawn because of a ramp.
Nothing in the test names a ramp: sizes, poses, kinds, catastrophes and beats come from the layout. The only documented exceptions are
`KNOWN_WATER` (the layout-owned water relation) and the Caldera geyser vents in the whole-course differential.

Checks and tolerances (each with its reason, in the test header):

| check | tolerance | why |
|---|---|---|
| deck on the collider plane, whole footprint | -5 cm .. +8 cm; reef samples start 1 m (low: 1.5 m) inside the edge | 5 cm is the module contract; the Frostmaw ice swell lies 7 cm over its mound by design; a reef mound rounds off at its edge |
| nothing solid over the deck (to 6 m) | ramp lit strips/lamps <= 0.4 m (measured 0.35); pickups; other modules' scenery <= 3% of the deck (measured 1.4%); never terrain or floes | a hull rides higher than a lamp strip; anything else is a drawn obstacle |
| deck-like surface past the footprint | 2.5 m (a boat's beam), reef 6 m (measured 5.0); a stone wing only where the gap to the bank is <= 4 m | a drawn deck a boat could drive onto but the collider is not there |
| take-off line (20 m past the lip, footprint width) | no ramp-owned surface 0.3 m or more over the lip plane | a wall the airborne boat flies through |
| visibility | catastrophe ramp: phase 2 only; others: every phase | `Simulation.rampActive` |
| bass ramp | deck and lip within tolerance at 64+ phrase times incl. every step edge | `beatRampHeight` |
| whole-course differential | nothing ramp-owned (non-emissive) farther than 20 m from every footprint (measured max 14.8 m: wrecks) | a ramp drawn where there is none |
| water: foot step / submerged | 0.5 m / 1.0 m, plus the documented `KNOWN_WATER` bounds | boats run into a standing foot or float over a sunken one |

Mutation checks (temporary breaks, then reverted): rotating the wood ramps' yaw by 0.3 rad, showing catastrophe ramps from phase 1,
lifting the wing limit to 100 m, scaling the neon beat deck by 0.8, and restoring the old swell grid each fail the test with a readable
message (23 failures for the first four; the swell grid as `paleIce x372 at 0.13..0.55 m over the deck`).

## Per ramp

Deck = worst |drawn - collider plane| over the footprint (all samples covered unless said). "Water" is the collider foot against the
course's base water at the same (s, u): foot range (m, + above the water), and how far the deck lies under it. Water numbers are the
same before and after the fixes (layout-owned).

### Frostmaw Fjord

| # | kind, W x L x H | drawn vs collider | what was wrong | status |
|---|---|---|---|---|
| 0 | stone 14x30x1.8, calving (phase 2) | deck 4.5 cm; hidden at 0/1, shown at 2 | stone wing walls paved 30 m (left, search cap) and 23 m (right) of channel at +0.4 m over the plane, no collider. Water: foot -2.09..+1.25 m, 24% of the deck under water | wings fixed (reach now 1 m); water is layout. Looks as shared paved stone, not ice: NOT VERIFIED |
| 1 | reef 18x48x4 | deck 1 cm (inside 1 m of the edges) | the ice swell's 1.3 m shoulder ridge intruded up to 1.6 m into the lane: 19% of the lane stood 0.08-1.33 m over the collider. Lip rounds off (last 0.5 m up to 43 cm low). Water ok | swell fixed; lip rounding not fixed (cosmetic, shared mound) |
| 2 | reef 18x48x3 | deck 1.3 cm | same swell ridge; 33 floe samples 0.08-0.47 m over the deck | swell and floes fixed |
| 3 | wood 16x30x2 | deck 4 cm | lit strips 0.10-0.30 m over the deck (allowed dressing). Water: foot +0.34..+1.41 m | water is layout |
| 4 | stone 24x36x3 | deck 4.5 cm | wings 27 m each side. Lamps 0.11-0.31 m. Water ok | wings fixed |
| 5 | stone 22x26x3.4 | deck 4.5 cm | wings 30 m right (search cap), 6 m left. Water: foot -0.52..+2.56 m (banked channel) | right wing removed; the left wing is kept on purpose (3.5 m gap to the bank is too narrow for a boat); water is layout |

### Kowloon Deluge

| # | kind, W x L x H | drawn vs collider | what was wrong | status |
|---|---|---|---|---|
| 0 | stone 11x20x2.4 | deck 4.5 cm | wings 12.5 m / 30 m. Water: foot -0.60..+0.44 m | wings fixed |
| 1 | railcar 12x28x1.8, yaw -6 | deck 1 cm | a wreck nosed in right behind the lip: 22 triangles 3-7 m past the lip, up to 1.3 m over it. Water: foot -0.43..+0.23 m | wreck moved beside the line |
| 2 | wood 10x18x1.8 | deck 4 cm | Water: foot +0.07..+0.79 m | water is layout |
| 3 | barge 18x36x5.5 | deck 1 cm | nothing (solid hull, height >= 5) | ok |
| 4 | railcar 14x30x1.8, yaw -8, monorailCollapse | deck 1 cm; hidden 0/1, shown 2 | same wreck in the take-off line (22 triangles, 1.3 m). Pickups float 2.3-3.9 m over it (gameplay). Water: foot +0.76..+0.78 m, lip only 0.72-1.16 m over the local water (nominal 1.8) | wreck fixed; water is layout |
| 5 | stone 12x18x4.9 | deck 4.5 cm | wings 30 m / 14 m. Water: foot -0.53..+0.42 m | wings fixed |
| 6 | railcar 12x20x2.2 | deck 1 cm | wreck in the take-off line (10 triangles, 0.9 m). Water: foot +0.38..+0.42 m | wreck fixed |

### Caldera Abyss

| # | kind, W x L x H | drawn vs collider | what was wrong | status |
|---|---|---|---|---|
| 0 | reef 20x22x1 | deck 1 cm | lip rounds off. Water: foot -0.56..+0.84 m, lip 0.40-1.32 m over the water (nominal 1) | lip rounding not fixed; water is layout |
| 1 | reef 24x26x2.4 | deck 1.3 cm | same. Water: foot -0.60..+1.04 m | as above |
| 2 | stone 18x20x1.8 | deck 4.5 cm | wings 13.5 m / 27.5 m. Water: foot +0.38..+1.37 m, lip 0.26-1.55 m over the water (nominal 1.8) | wings fixed; water is layout |
| 3 | stone 60x34x2 | deck 4.5 cm | wings 17.5 m each side. Water ok | wings fixed |
| 4 | railcar 12x26x1.6, yaw 10, rigCollapse | deck 1 cm; hidden 0/1, shown 2 | wreck in the take-off line (30 triangles up to 1.5 m). Water: foot -0.30..+0.60 m | wreck fixed |
| 5 | railcar 12x22x3, rigCollapse | deck 1 cm; hidden 0/1, shown 2 | nothing (the lip is above the wreck). Water ok | ok |
| 6 | stone 14x24x5.2 | deck 4.5 cm | wings 30 m / 10.5 m. Water ok | wings fixed |

Caldera's geysers and decorative vents are planned from the layout's stone ramps (`caldera/sites.ts`), so a ramp-free build differs all
over the course in `kit:surface:rock`; the whole-course differential ignores that mesh on Caldera only.

### Synesthesia Rapids

| # | kind, W x L x H | drawn vs collider | what was wrong | status |
|---|---|---|---|---|
| 0 | stone 40x32x2.4 | deck exact | Water: foot +1.25 m (sloping channel) | water is layout |
| 1 | wood 26x30x3.6, bass | exact at the peak and at every beat/step of the phrase | an emissive structure of another module rises at the foot corners (42 samples up to 5.6 m over the deck; not ramp-owned, it is in the ramp-free build too). Water: foot 1.10-1.34 m under, 19% of the deck | pylons left (other module); water is layout |
| 2 | wood 24x22x3.6, bass | same | a `syn:deck` mesh (another module's deck) pokes 0.1-0.4 m over the plane at the foot (2-3 samples, not ramp-owned). Water: foot 1.93-2.18 m under, 28% of the deck | left; water is layout |
| 3 | wood 20x22x4.5, yaw -8, the-drop (pipe) | exact; hidden 0/1, shown 2 | Water: foot 0.49-0.89 m under | water is layout |
| 4 | reef 22x22x4.5, yaw -10, the-bloom (petal) | exact; hidden 0/1, shown 2 | nothing | ok |

### Kinds the layouts do not use

The six `RampDef` kinds (wood, reef, barge, stone, railcar, baffle) at the layout's size, at 0.6 x the size and half the height, and at
5.2+ m high (solid hull) with 12 degrees of yaw and 0.4 m of lift were built one at a time on Frostmaw (shared builder) and on
Synesthesia (neon builder), and bass variants of every kind on Synesthesia at rest and at the peak. All pass the deck, over, reach
and take-off checks, so `baffle` and every untested size and pose of the others is drawn on its collider too.

## What was fixed (scenery only)

1. `src/tracks/scenery/dynamic/ramps.ts`, stone ramps: the paved wing walls closed the gap to the channel bank on every course, up to 30+ m
   each side, 0.4 m over the plane, with no collider. They are drawn now only where the gap to the bank is at most `WING_MAX_GAP` (4 m),
   up to the bank + `WING_OVER_BANK`. Solaris and Ironvale keep theirs (their ramps close narrow lanes; output unchanged).
2. `src/tracks/scenery/frostmaw/strait.ts`, `swell()`: the displacement grid straddled the footprint's edges, so interpolation lifted
   the shoulder ridge over the lane. The grid lines now run through the edges (`gridLines`).
3. `strait.ts`, `floeSites()`: floe sites that overlap a ramp footprint are skipped (the random draws are unchanged, every other floe stays).
4. `dynamic/ramps.ts`, `railcarRamp()`: the third wreck stood 8.5 m behind the lip on the centre line; it now lies beside the line on the side
   with more room (Ironvale keeps its composition, output unchanged).

## For the ramp lead (collider / layout problems found, not fixed: not mine to change)

1. **The wedge begins at the water of the ramp's centre** (`createRampPose`: `y = q.y + h` at (s, u)), while the channel slopes along the
   ramp and banks across it. Measured collider foot against the base water (the spline's `y` at each point's own s and u):

   | ramp | foot over (+) / under (-) the water, m | deck under water |
   |---|---|---|
   | frostmaw 0 | -2.09 .. +1.25 | 24% of the deck, up to 2.09 m |
   | frostmaw 3 | +0.34 .. +1.41 | |
   | frostmaw 5 | -0.52 .. +2.56 | 2% |
   | kowloon 2 | +0.07 .. +0.79 | |
   | kowloon 4 | +0.76 .. +0.78 | |
   | caldera 0 | -0.56 .. +0.84 | 12% |
   | caldera 1 | -0.60 .. +1.04 | 6% |
   | caldera 2 | +0.38 .. +1.37 | |
   | caldera 4 | -0.30 .. +0.60 | 4% |
   | synesthesia 0 | +1.25 .. +1.25 | |
   | synesthesia 1 (bass) | -1.34 .. -1.10 | 19%, up to 1.34 m |
   | synesthesia 2 (bass) | -2.18 .. -1.93 | 28%, up to 2.18 m |

   A foot that stands over the water is a step the picture shows as a deck: `HullWater.probe` takes a ramp surface only where it is less
   than 1.6 m above the hull point, so a foot 2.56 m up (frostmaw 5) is not collided with at its high side, while the low side
   catches the boat. A foot under the water means the boat floats over the first metres and meets the deck where the plane crosses the
   surface. What the boats feel there is for the physics side to judge; the drawn deck matches the collider everywhere.
   `tests/ramp-scenery.test.ts` carries these as `KNOWN_WATER` bounds (measured + 0.1 m): a ramp that gets worse fails, one that is
   fixed leaves a "stale" warning to tighten. The table lists the 12 ramps beyond the limits (0.5 m over / 1.0 m under); the 13 others are
   inside them (kowloon 0, 1, 5, 6 and synesthesia 3 stand 0.4-0.9 m off the water, the rest within a centimetre).
2. **Lips lower than nominal over the local water**: the lip stands 0.72-1.16 m over the water at kowloon 4 (nominal 1.8), 0.26-1.55 m at
   caldera 2 (1.8), 0.82-3.15 m at frostmaw 0 (1.8), 0.40-1.32 m at caldera 0 (1), 1.06-1.58 m at kowloon 2 (1.8), because of the same
   base. The launch height differs by about 1 m across the width of the ramp.
3. The reef mound's lip row falls short of the collider (0.5 m in: 9 cm low, the very edge up to 43 cm; 'low' quality: 20 cm at 1 m in).
   Cosmetic (boats ride the collider), and it is in the builder Solaris shares, so left alone.
4. Ironvale's railcar ramp (`ironvale` main s 2806, catastrophe) still has its third wreck in the take-off line (out of scope here).
5. Narrow channels: synesthesia 0 (W40, 4 m to each bank), synesthesia 3 and 4 (2.7 / 3.5 m), synesthesia 2 (2.0 m to its right bank) and
   kowloon 6 (5 m each side) leave almost no water beside the ramp. Intended or not is a layout call.

## NOT VERIFIED (needs a GPU)

- How any of it looks: materials, colours, lighting, shadows, bloom of the lit strips and lamps, the neon decks, the six kinds' art.
- Depth fighting: the Frostmaw ice swell sits 7 cm over the reef mound; Synesthesia decks lie exactly on the plane; stacked deck layers
  (paving, inlays, strips) on every kind.
- The water over the deck foot where the foot is under water (frostmaw 0, synesthesia 1-3) and the foam ribbons (`ramp:i:surf`, blended:
  left out of the solid analysis) along the sides of the ramps.
- What the stone ramps look like with open water beside the take-off now that the wing dams are gone (frostmaw 0/4/5, kowloon 0/5,
  caldera 2/3/6), and the one wing kept at frostmaw 5.
- The railcar wreck in its new place (it may stand partly in the bank on narrow channels, kowloon 6) and the flames, smoke and point
  lights registered around the cars.
- The ice swell after the grid change, and the shore with fewer floes near ramps.
- The Frostmaw calving ramp is drawn as the shared paved stone, not as ice.
- Bass-ramp animation as rendered: the renderer draws at `sim.time - (1 - alpha) * dt` (up to one tick behind the physics that
  collides at `time`), instance matrix and lamp colour uploads, and the lamp fade over the 0.12 s steps.
- The catastrophe reveal as rendered (the neon trim unfurls over the deck; `visible` flips in one frame), and the sim-to-scenery timing.
- Culling and popping: the test uses an observer camera far above, so every chunk is visible. Whether a ramp is hidden by the visibility
  manager's distance culling while a boat is on it or pops in late is not checked.
- Quality presets `medium`, `ultra` and `extreme` (only `high` and `low` were built).
- Solaris Cove and Ironvale Spillway (not in scope).

## Limits of the method

- "Ramp-owned" is a differential, so a module that reads the layout's ramps changes with them (Caldera's geysers and vents, lit posts):
  emissive meshes are left out of the whole-course differential, and Caldera's `kit:surface:rock` too.
- Waves and the swell are not in the water reference (the spline's `y`); the boat is never simulated, only the deck and the plane.
- Foam, glow and haze (blended or additive meshes) are not solid and are left out of every deck, over and reach check.
