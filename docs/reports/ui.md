# Report: `ui` package (UI, HUD, controls, camera)

Branch `claude/ecstatic-turing-4tq1ae`, PR into `build/stormwake-game`. Owner files: `src/ui/**`, `src/camera/**`,
`src/core/InputManager.ts`, `dev/ui*`, `tests/ui*.test.ts`. No foundation file was edited; additive API and integration
assumptions are in `docs/contract-changes/ui.md` (read that first when wiring `main.ts`).

## Done

Required exports, all implemented:

| Export | File |
| :-- | :-- |
| `createUI(opts): UI` (`UI extends IUI` + `photoPanelOpen`) | `src/ui/UIRoot.ts` |
| `createChaseCameraRig(camera, bus): ChaseCameraRig` | `src/camera/ChaseCameraRig.ts` (+ `spring.ts`, `tuning.ts`, `TraumaShake.ts`, `noise.ts`) |
| `createInputManager(bus, target, options?): InputManager` | `src/core/InputManager.ts` |

**UI** (DOM + CSS + SVG + canvas 2D, no framework, no external fonts or network, no `innerHTML`):
- Shell: 1280x720 reference stage scaled with `transform` (identical layout 1280x720 to 4K, ultrawide gets extra width), shared
  kit (`kit/theme.ts` tokens + panels/buttons/rows, `kit/controls.ts`, `kit/nav.ts` spatial navigation, `kit/dom.ts` change-detecting
  cells), settings drawer reachable from every menu (gear, `O`, pause item), notices, telemetry readout, keyboard/pad glyph switching.
- Screens: title (hand-built bevelled chrome STORMWAKE emblem + caustic sweep + PRESS START / CLICK TO RACE), track & mode select
  (4 tabs, 5 procedurally painted cards, Tracks 3-5 behind a translucent PHASE II EXPANSION — COMING SOON lock and not launchable),
  boat select (9 craft, animated stat bars, class badges, 3 liveries + gold when unlocked, locked APEX PHANTOM, `[T]` Overdrive
  preview), loading, pause, photo mode, results/podium (medal stamp, fastest lap, 12-row standings, championship table, Phantom
  unlock notice, RACE AGAIN / NEXT TRACK / CHANGE CRAFT), settings drawer (quality, resolution scale, telemetry, 5 volumes,
  checkpoint timer, rumble, camera, full binding viewer incl. photo mode).
- HUD (spec 10.2): position badge with elastic pop, laps and timers, checkpoint clock (crimson pulse < 6 s, audible tick through
  `ctx.sound('tick')`, `+N.0s EXTENDED!`), spline minimap (dashed shortcuts, hazards that disappear on `explode`, catastrophes,
  rivals, chevron), curved speedometer with electric-cyan OVERSPEED and a segmented 0-12 s surge bar, callout feed (player only),
  3-2-1-GO Super Start arc gauge with measured beat length and sweet-spot window, slipstream edge streaks, ring combo / penalties /
  par pace, mode-specific readouts. Centre screen is clear in normal racing (only the 3-2-1 numeral and the Super Start result
  occupy it for ~3 s at the start).
- All navigation works by mouse, keyboard and gamepad through `navigate()`; Enter's confirm+start pair, double-press/double-click
  after a screen switch, arm-to-confirm buttons (quit/restart/abandon/reset) and hover-vs-keyboard focus fights are handled.

**Input** (spec 2.6 / 8.3): every binding, throttle x^1.25, steer `sign(x)|x|^1.65` with 0.08 deadzone and 45 ms smoothing,
airborne pitch mapping (`AIR_PITCH_UP_SIGN` flips it), standard-mapping gamepad, edge latching that survives fixed-step sampling
(sub-frame taps, zero-step frames via `endFrame(0)`, brake-then-boost ordering within 180 ms), sub-frame press/release timestamps
(`edges`), dual-motor haptic mixer via `vibrationActuator`, focus-loss release, photo-mode `look` axes, `P` = menu start.

**Camera** (spec 8.1 / 8.2): three modes (8.2/2.9, 6.0/2.1, bow waterline), spring arm stiffness 18 / damping 7.6 in closed form
(frame-rate independent), carve swing +-1.4 m and bank +-6 deg, airtime/chute framing (+2.8 m, 8-14 deg, reached by ~0.8 s),
FOV 66/76/89 with a single non-stacking 160 ms punch, layered noise trauma shake from bus events, instant look-back, photo/podium
orbit, never below water + 0.45 m, never through hard channel walls.

## Not done / declined / deferred

- **Not part of this package**: the diegetic transom LED boost strip (spec 10.2) belongs to boats; the 3D backdrops behind menus
  are the lead's integration (the harness uses a 2D stand-in).
- **"Press any key" on the title** was declined inside the UI (it would bypass the activation guard and double-fire with nav keys).
  Do it in the game loop: `if (ui.screen === 'title' && input.actions.anyPressed) ui.navigate('start')`.
- **FOV 89 is tied to speed** (`overdriveKt`), not to the Overdrive flag, so Overdrive at low speed does not widen the view; the
  ignition punch carries the feel. Documented in `src/camera/tuning.ts`; flip if you read the spec differently.
- Keyboard digital throttle is no longer a slow ramp (0.5 on the first poll, full within ~25 ms) but it is still not literally
  instantaneous; analog triggers pass through x^1.25 untouched.
- Championship tab in track select shows the arcade record for the focused track and "START TOUR" (the tour itself is the game's).
- Photo toast says "CAPTURED" even though `capturePhoto()` returns void (no success signal exists).
- Minimap plate is square; narrow courses leave empty side margins. Pace pips in slalom/gauntlet show a second time next to the
  top-left timer (they differ by penalties).
- Under `prefers-reduced-motion` the slipstream streaks and flashes disappear (meaning is still carried by text).

## How it was verified

- `npm run typecheck` clean, `npm test` 463 tests pass in 11 files (`tests/ui*.test.ts`: input curves, edges, brake-then-boost
  ordering, haptics with mock pads; camera stability / NaN / frame-rate independence / water + wall clamping / FOV punch; HUD
  logic; settings / results / track / boat / title logic; kit navigation maths). Mutation checks were done by the builders
  (breaking the code makes the intended tests fail). `npm run build` succeeds.
- Harness `dev/ui.html?screen=<name>` shows every screen and HUD state with realistic fake data over a stand-in background;
  `dev/uiGallery.steps.mjs` screenshots all 38 states. All were viewed at **1280x720 and 1920x1080** (plus 2560x1080, 1024x576 and
  3840x2160 spot checks, 4K speedometer crop is crisp) with 0 console errors via `scripts/smoke.mjs --no-webgpu`.
- Menus driven with the **real keyboard** through the real InputManager (`dev/uiKeyboard.steps.mjs`: title, track tabs/carousel,
  locked track, boat roster, preview, locked Phantom, confirm, loading, HUD, pause, settings, resume) and per-screen steps scripts
  (`uiBoat`, `uiTrack`, `uiTitle`, `uiSettings`, `uiResults`, `uiHudA`, `uiHudB`) all pass on the final tree (hundreds of assertions).
- HUD cost: 0 DOM mutations over 300 frames of an unchanged model for all 8 parts, ~0.01-0.02 ms per `updateHUD`, no layout reads
  in per-frame paths, no leaks over 600 `showHUD`/`hideAll` cycles, NaN/Infinity robustness sweep. Title emblem script cost
  ~200 -> ~15 ms/s after review.
- **Independent critical design review** by three fresh reviewer agents (menus; overlays + navigation; HUD + camera + input), ~70
  findings in total (no blockers). All were applied except the declined / deferred items above; each fix was re-verified with the
  affected steps script and screenshots.

## Known issues / caveats

- **No GPU here**: nothing in this package uses WebGPU, but the camera visual check ran on the WebGL2 fallback only, and the UI was
  only seen over a 2D stand-in backdrop. Contrast was pixel-sampled against that backdrop (bright Solaris + dark Ironvale); the
  real 3D scene may differ. `backdrop-filter` panels and 4K compositing cost were not measured on a real GPU.
- **Fonts**: this machine has no Bahnschrift / DIN Condensed, screenshots use a wider Inter fallback. Layouts were checked
  conservatively (truncation with tooltips on the longest tier lines); the intended condensed fonts will be narrower.
- **Real gamepad not tested**: pads, haptics and stick navigation were verified against mocks; pad taps shorter than a frame are
  invisible (pads are sampled once per poll).
- `TrackSpline.project` (foundation) allocates a closure per call (~90 us); the camera calls it once per frame.
- The bow-camera mount is a constant (`CAMERA.bow`) because the rig cannot see `IBoatVisual.cockpitAnchor`; retune with real hulls.
- The Super Start gauge measures the countdown beat from `countdownT`; the window colour follows `startExpect`
  (assumed brake / throttle / brake for beats 3 / 2 / 1).
- The kit panels use `backdrop-filter`; content is not clipped to the chamfered corners (keep content out of the 16 px cuts).
- `dev/ui.ts` harness note: callouts in animated HUD mode come from a demo loop; `window.__actions` keeps the last 400 calls.

## Integration checklist for `main.ts`

1. `const ui = createUI({ root: #ui, bus, actions, settings })`; call `ui.navigate(n)` for every `input.actions.nav` edge, then `input.endFrame(stepsRun)`.
2. `input.setContext('drive' | 'menu' | 'photo')` to match `ui.screen`; `input.setLookEnabled(!ui.photoPanelOpen)` in photo mode;
   feed `rig.orbit(...)` from `input.look`; `ui.updateHUD(race.hud, frameDt)` every frame while racing; `ui.setTelemetry(stats)` ~4 Hz.
3. `rig.update(dt, time, boat, renderPos, renderQuat, spline, water)` each frame; `rig.snap()` after resets; `rig.setLookBack(actions.lookBack)`.
4. Simulation must clear `boat.reset` after consuming it; `sim` may use `input.edges` for sub-frame Super Start judging.
5. Menu backdrops: `actions.hoverTrack/hoverBoat/previewMorph` tell you what to render behind the UI.
