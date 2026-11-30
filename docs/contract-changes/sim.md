# Contract notes from the `sim` package

No foundation file was edited. Everything below is additive or an observation.

## Additive / compatible

* `createSimulation(opts)` accepts `SimulationOptions & { seed?: number }`. `seed` feeds the deterministic RNG that the
  world systems use (explosion spins, ...). It is optional; `SimulationOptions` itself is unchanged.
* `createRaceSession` creates its own simulation; `IRaceSession.sim` exposes it as `ISimulation`.
* `src/physics/testing.ts` is a headless helper module (flat drag strip, steep-chute layout, rig builder, forced-GC
  helper). It is not imported by the game.

## Observations for the lead (foundation files left untouched)

* `TrackSpline.project()` creates a closure on every call (about 12 bytes/call on average once V8 has optimised it,
  more before). The hull solver therefore uses `src/physics/TrackProjector.ts`, an allocation-free twin whose results are
  asserted equal to `spline.project` on thousands of random queries (`tests/sim.physics.test.ts`). `WaterField.sample`
  and anything else that calls `spline.project` per frame still allocate; moving the `consider` closure into a private
  method with instance scratch fields (as TrackProjector does) would fix it with no API change. If the scoring in
  `TrackSpline.project` ever changes, `TrackProjector` must change with it (the equivalence test will fail).
* `WaterField.displacement()` calls `Math.hypot` per evaluation; with 12 boats x 13 swell evaluations per tick this is
  the main source of the ~50 bytes/tick of boxed doubles that remain in the whole simulation.
* The water must be evaluated at `sim.time` (== `world.time`, advanced by `dt` at the start of each `step`) so that
  scripted wave events (`WaterField.addEvent(spec, now)`) line up between physics and the GPU shader.
