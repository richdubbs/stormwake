# Report: `sim` package (physics, AI, race rules)

Branch `claude/optimistic-galileo-h0uunk`, PR into `build/stormwake-game`.
Owns: `src/physics/**`, `src/game/**`, `src/ai/**`, `tests/sim*.test.ts`. No foundation file was edited (`docs/contract-changes/sim.md`).

## Status

`npm run typecheck` is clean and `npm test` passes: **216 tests in 7 files, about 37 s** (physics 59, world 49, race 50, championship 23, AI 15, integration 8, plus the 12 foundation tests).
Built against `createTestLayout()` only; the real Solaris/Ironvale layouts were not available. Nothing was verified on a GPU or in a browser: this package is headless.

## Done

| Area | Where | Notes |
| :-- | :-- | :-- |
| `createSimulation` | `src/physics/Simulation.ts` | 120 Hz, tick order documented in `internal.ts`. Optional `seed` (extra field on `SimulationOptions`). |
| 12-probe hull | `BoatPhysics.ts`, `hulls.ts`, `HullWater.ts` | Buoyancy, planing lift, anisotropic drag, wave-entry slam (clamped), per-hull probe layouts for all 9 craft, wave damping (Novice 65% / Expert 5%), ramps as solid wedges. |
| Drive | `BoatPhysics.ts` | Speed-governed thrust: every craft reaches its base and Overdrive speed on flat water (all 9 within 1%). Thrust fades smoothly when the stern leaves the water, 65% afterburner in the air, +2400 rpm cavitation flare, vectored steering + inward bank (fitted to 28/33/38 deg), soft pitch/roll limits (-34/+42, +-52), self-righting within 1.4 s. |
| Overdrive | `OverdriveSystem.ts` | Under-damped 0.35 s morph spring peaking at 1.12, Aegis (2.8x mass, 80% less frontal loss, +0.6 s smash refund), overspeed decay -9 kt/s on water, -4 airborne (15% of it on a whitewater chute), overflow +12% kick, gold core (full tank + 2.5 s hyper-surge). |
| Surge Vault | `SurgeVaultSystem.ts` | Hold-duration loft (3 m at <100 ms, 9-14 m at 250 ms), Dive-Vault (+18% apex, +10% carry), double vault in the 220 ms chain window (105% momentum), emergency 1.2 m hop, air control (+-22 deg/s, pitch -28/+32), three landing grades with 97/82/62% speed kept and clean-skim +0.5 s. |
| Wakes | `Slipstream.ts`, `BoatPhysics.ts` | Every boat stamps `WaterField.recordWake`; slipstream (12-48 m behind a rival, +10 kt, +0.35 s/s fuel), oblique wake jump (20-50 deg, +3.5 m/s). |
| World | `WorldSystem.ts`, `CollisionSystem.ts`, `world/*` | Pickups (magnet 3.8/4.5 m, overflow, gold), boosters, timed gates, catastrophes (via `setLeaderProgress`, wave events pushed into `WaterField`, ramps/obstacles appearing after impact), mines/drums/debris with tumble + shockwave ring, destructibles, obstacles, walls (12% scrub), boat-boat impulses with Aegis smash, shortcut events. |
| Race session | `src/game/RaceSession.ts` etc. | Grid, 3-2-1-GO with the Super Start rhythm and the hold-throttle + boost-tap alternative, arcade clock with checkpoints (`s = 0` = finish line, paid at each lap completion except the last), laps/positions (wrap-safe), finish/fail, Ring Slalom, Hazard Gauntlet, medals from `layout.par`, HudModel every tick, `RaceResults`, attract mode. |
| Championship | `Championship.ts` | 4/5/6 round itineraries mixing Race/Slalom/Gauntlet over solaris and ironvale, points 12/9/7/5/4/3/2/1, 11 persistent named rivals, serialise/load with validation. |
| AI | `src/ai/*` | Four archetypes, minimum-curvature racing line + curvature speed profile, pure pursuit (`Ld = clamp(0.48 v, 16, 68)`), 3-probe avoidance, branch choice (hunter 40/75/95% by class, others 10/25/45%), boost logic, Surge-Vault planner for raised shortcut mouths, masked rubber banding (visibility probe, 90 m), stability assist beyond 220 m, stuck recovery. |

## How it was verified

* `npx vitest run` (all of the above) and `npm run typecheck`.
* Flat-water speeds, per craft, within 5% (measured within 1%): `tests/sim.physics.test.ts` "speeds on flat water".
* 12-boat 3-lap arcade race, real AI, real world: `tests/sim.integration.test.ts` (no NaN, no backwards progress, all finish, rivals' standings consistent, stuck resets <= 2) and `tests/sim.ai.test.ts` pack test (finish 92-113 s vs par 110, 0 resets).
* Every mode end to end: arcade, slalom, gauntlet, attract, clock-expiry fail (integration + race tests).
* Determinism: identical results and event streams for a fixed seed (`physics`, `ai`, `race`, `integration`).
* **Cost** (this container, other work running): whole 12-boat `fixedStep` (rules + AI + world + hull) **0.45 ms per 120 Hz tick** (budget 1.2). Parts: AI `update()` 55-65 us, world hooks 13 us, session rules/HUD about 4 us, hull the rest.
* **Allocation**: no objects, arrays or closures per tick in the hot paths. Measured with a forced GC: 3-35 bytes/tick for the whole step. That residue is V8 boxing doubles through non-inlined `Math.hypot`/helpers (mostly inside the frozen `WaterField.displacement`). `TrackSpline.project()` allocates a closure per call, so the hull uses `src/physics/TrackProjector.ts`, an allocation-free twin asserted equal to it on thousands of random queries.
* Two independent reviews (hull physics vs spec 2.1-2.6/3.1-3.4, race rules vs spec 2.2/2.7/7/10.2) were run by fresh agents; their findings were fixed (list below).

## Review findings fixed

Physics: thrust gating in chop (boats skipping waves lost 30-60% speed), chop skips no longer graded or refunded as landings (flights must rise 1.5 m; vault refunds capped at the vault's cost; natural flights pay at most every 3 s), heave damping no longer rectifies into a drift, low-speed viscous drag, Overdrive no longer flickers on trickle fuel (needs a fresh press), reset and grid placement stay in the boat's own channel, ramp side/back faces are not launchers, bow trim now 4-7 deg and class bank angles reached, wake cache cleared on teleport, `ceil`/`dt` guards, ramp+vault launch capped near 35 m.
Race: results are provisional until `resultsFinal`, DNF rows ordered by estimated finish time (gaps agree with positions), Super Start requires the cadence to be held (mashing no longer scores), `Championship.record()` only accepts the round it issued (no unloadable saves), livery normalised, loader rejects impossible point totals, ring finish tick settles every ring, a ring miss also drains hyper-surge.

## What the integrator must wire up

1. **Race loop**: `const s = createRaceSession(config, { layout, spline, water, bus })`; `s.begin()` when the track is ready; per fixed tick `s.fixedStep(playerInput, FIXED_DT)` (the session builds AI inputs, steps the simulation, applies rules, fills `s.hud`). Render from `s.sim.boats` (`prevPosition/prevQuaternion` are set every tick for interpolation).
2. **Water clock**: the water shader and `WaterField.sample` must use `s.sim.time` (== `world.time`), otherwise scripted wave events (catastrophes) will not line up between CPU physics and GPU.
3. **Results**: `results()` is available as soon as the player finishes, but rivals' times are estimates until `(s as RaceSession).resultsFinal` is true (all rivals finished or 40 s elapsed). Show the results screen immediately if you like, but call `IChampionship.record(results)` and trust `photoFinish` only once `resultsFinal` is true. `resultsFinal` is an additive member of the `RaceSession` class (not of `IRaceSession`).
4. **Championship**: pass `championship.nextConfig()` straight into `createRaceSession`; `record()` ignores any result whose seed was not issued by `nextConfig()`.
5. **Visibility probe**: `s.setVisibilityProbe(boat => frustumTest)`; without it, rubber banding treats boats within 90 m as visible.
6. **Attract mode**: `config.attract = true` makes boat 0 an AI; the session emits no rule events (no countdown/announcer) and never finishes. Call `begin()` yourself.
7. **Events** are emitted with the EventBus header payloads. Extras you may ignore: `lap`, `finish`, `timeout`, `superstart` also carry a position; `finish` is emitted for every boat that finishes; `vault` carries the apex in `value2`; `splash` is also used for the Surge Vault stern burst and the catastrophe splashdown; `launch`/`land` only fire for real hops (`land` needs 0.8 m of clearance).
8. **State semantics for visuals/audio**: `BoatState.position` rides about 0.1 m above the waterline at speed (planing); `morph` overshoots to 1.12; `airborne` can flicker true for a few hundred ms on chop (Expert/Pro skip waves by design), `airTime` only counts real flights; `rpm` already includes the cavitation flare; `accelKick`, `hyperSurge`, `chainWindow`, `vaultCharge`, `slipstream`, `slamEnergy`, `wetness` are all live.
9. **Destructibles stay destroyed** for the rest of a race (`world.destroyed`); obstacles/ramps tagged with a `catastrophe` id exist only once that catastrophe is in phase 2.
10. **Layout assumptions for the real tracks** (so the other session can author to them): shortcut mouths must lie inside the main channel's half-width or be covered by a stacked branch (walls come from the projected branch); gates should span the channel width; `h` on pickups/hazards/destructibles/gates is height above the base water surface; elevated shortcuts need the branch start within vault reach (about +9 m at base speed) or a ramp on the approach; `CheckpointDef.s = 0` is the finish line; steep chutes work (26 deg, 74 m drop tested) and a ramp's footprint should leave room for the flight inside the channel (the AI only uses a ramp when the whole flight stays in the channel).

## Known issues and deviations

* **Expert craft in violent water.** On the Ironvale wave spec at nominal amplitude Experts average roughly 125-132 kt (base 166-170) and at 1.7x swell 86-94 kt, because real 5-14 m flights end in heavy landings; Solaris-like waves keep the class order (135 / 149 / 156 / 160 kt). Overdrive recovers most of it. If Ironvale feels too punishing, the levers are `CLASS_FEEL.hug` and `LAND_*` in `src/physics/tuning.ts`.
* **AI lap times**: Experts are close to but not clearly faster than Novices on the tight R = 150 test track (second laps 30.2-34.4 s for all craft; par 36.7). Expert handling is intentionally slidey. Experts also touch walls a little more.
* **AI Ledge vault** (raised shortcut): 16/16 vault attempts landed on the test Ledge over the test seeds, but only about 60-70% of approaches result in an attempt; on choppy water the press window needs a planted hull. Dive-Vault and ramp-assisted entries, Bruiser ramming, the catastrophe danger zone and closed-gate braking are implemented but not covered by tests (the test layout has no feature that needs them).
* **Spec deviations**: heavy-landing fall speed limit 24 m/s instead of 18 (so 20-35 m ramp jumps can land clean); Super Start snap window +-0.18 s (spec says +-90 ms precision scaling; precision is scaled over 0-90 ms inside that window); mine clearance 0.7 m (the 1.2 m emergency hop clears it); fuel burn per second of Overdrive is 0.92-1.0 depending on boost efficiency; lateral hull drag is carried by the chine-grip term (not a separate larger probe drag coefficient); slipstream's "18% drag cut" is an acceleration bonus (thrust already cancels hull drag at top speed); arcade silver/bronze HUD pars are `par.race x 1.06 / 1.14` (medals are by position).
* `REFERENCE_PARS` in `Championship.ts` (solo-event rival times) are placeholders; align them with the final `layout.par` values.
* The world system treats thin (< 1.6 m) wave bores as passable between 120 Hz samples (real catastrophe widths are 6-20 m).
* `src/ai/types.ts` still says `racing` is false when finished; the session sends true while rivals can still finish (the AI idles finished boats via `progress[i].finished`).
