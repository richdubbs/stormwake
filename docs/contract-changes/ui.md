# Contract notes: `ui` package

No foundation file (`src/core/types.ts`, `contracts.ts`, `EventBus.ts`, catalogs, spline) was edited. Everything below is
**additive** to the interfaces in `src/core/contracts.ts`, plus assumptions the integrator must honour.

## `createInputManager(bus, target, options?)` -> `InputManager extends IInputManager`

| Addition | Why |
| :-- | :-- |
| `endFrame(stepsRun?: number)` | `endFrame()` = the frame's fixed steps ran. **`endFrame(0)` when no fixed step ran** keeps the `boat.*` latches so a tap is never lost on 240 Hz displays. Compatible with the interface. |
| `look: { yaw, pitch, zoom }` (readonly, mutated in place) | Continuous orbit axes in the `'photo'` context (zeros elsewhere). yaw +1 = right input, pitch +1 = up input, zoom +1 = dolly OUT. Feed `rig.orbit(...)` from it. |
| `context: 'drive' \| 'menu' \| 'photo'` | Read the current context. **Default is `'menu'`: call `setContext('drive')` at race start.** |
| `edges: { throttlePressAt, throttleReleaseAt, brakePressAt, brakeReleaseAt, boostPressAt }` (readonly, ms on the `KeyboardEvent.timeStamp` clock, -Infinity when none) | Sub-frame press/release timestamps so the Simulation can judge the Super Start (+-90 ms) and the 180 ms brake->boost combo precisely. Keys stamp at event time; pad at poll time. |
| `setLookEnabled(on)` / `lookEnabled` | Zeroes the photo-mode `look` axes (nav edges still flow). Wire `input.setLookEnabled(!ui.photoPanelOpen)` each frame so the orbit does not fight the photo settings sliders. Restored to enabled when leaving the photo context. |
| `releaseAll()` | Same as a focus loss (zeros `boat`, drops latches, stops rumble). |
| `options.now` | Test clock (ms) for events lacking `timeStamp`. |
| exports | `AIR_PITCH_UP_SIGN` (flip bow-up sign for W/Up and stick-up in one place), tuning constants, curve helpers. |

Loop contract: `poll(frameDt, player.airborne)` once per rendered frame -> N fixed steps (`sim.step([im.boat, ...])`; the Simulation
must clear `boat.reset` after consuming it) -> `endFrame(stepsRun)` -> `updateHaptics(frameDt, player)` (pass `null` in menus).
In menus `P` emits nav `'start'` (pause screen resumes on it); pad Start is also `'start'`. Menu/photo nav edges are in `actions.nav` (cleared in `endFrame`): feed each to `ui.navigate(nav)`. One Enter press emits
`'confirm'` then `'start'`; `UIRoot.navigate` drops the redundant `'start'` after a consumed `'confirm'`.
Digital throttle: a press jumps to 0.5 on the first poll and reaches 1.0 within ~25 ms (full power next frame at 60 fps); release fades in 50 ms. Analog triggers pass straight through x^1.25.

## `createChaseCameraRig(camera, bus)` -> `ChaseCameraRig extends IChaseCameraRig`

Additive getters for tests/debug: `currentFov`, `targetFov`, `trauma`, `shakeOffset`, `basePosition`, `baseQuaternion` (pre-shake pose),
`springOffset`, `bankDeg`, `framing`, `pitchDownDeg`, `clearanceShift`, `lookingBack`, `orbiting`; methods `setOrbitFov(deg)` and
`addTrauma(0..1)`. Events are matched against the `boat.id` last passed to `update()` (default 0). `update()` ends with
`camera.updateMatrixWorld()`. All tunables are in `src/camera/tuning.ts` (`CAMERA`). `orbit()` is ignored unless the orbit was
started (`updateOrbit` auto-starts it). The bow-camera mount is a constant (the rig cannot see `IBoatVisual.cockpitAnchor`).

## `createUI(opts)` -> `UI extends IUI`

Unchanged contract, plus `readonly photoPanelOpen: boolean` (true while the photo settings panel owns directional input). Integration notes:
- Flow belongs to the game: screens only call `UIActions`; the game decides which `show*` comes next.
- Call `ui.navigate(nav)` for every `actions.nav` edge from the InputManager; it returns `true` when consumed.
- Optional "press any key" on the title: while `ui.screen === 'title'` the game loop may call `ui.navigate('start')` when `input.actions.anyPressed` is true (the title ignores everything else; it starts exactly once per activation).
- `ui.setTelemetry(stats)` renders only while `settings.showTelemetry` is on; call it at ~4 Hz.
- HUD events consumed from the bus (player = `boat` 0, or -1 for table-wide): `callout`, `checkpoint`, `timeout`, `finallap`, `lap`,
  `finish`, `superstart`, `ring:pass`, `ring:miss`, `pickup`, `collide:wall`, `catastrophe`.
- The Super Start gauge assumes **each countdown beat lasts 1 s** (`BEAT_SEC` in `src/ui/hud/partsALogic.ts`; sweet-spot window = last 0.18 of `countdownT`).
- `HudModel.yaw` convention (0 faces -Z, positive turns left) is used for the minimap chevron; the minimap is north-up with world -Z up.
