# Contract changes: Synesthesia Rapids (shared foundation)

All additive and optional. Solaris, Ironvale and the old presets behave as before (`tests/sim.golden.test.ts`,
recorded before this change).

| File | Change |
| :-- | :-- |
| `src/core/types.ts` | `'synesthesia'` in `TrackId` and `PlayableTrackId`; `RampDef.beat?`; `CatastropheDef.kind` adds `'drop'`; `WaveSetSpec.beatSwell?`; `EnvironmentSpec.skyStyle?`; `TrackLayout.trip?` and `landingZones?`; re-exports `ZoneDef`, `PortalDef`, `TripSpec`, `LandingZone` (still defined once, in `core/trip.ts`). |
| `src/core/contracts.ts` | `UIActions` optional trip actions; `UIScreen` `'dropIn'`; `IUI.showDropIn?`; `UIOptions.trip?` with `TripHudSource` / `TripAudioStatus` / `TripAudioSource`; `IRendererPipeline.setTripMode?`, `setTripEffects?(effects, reduce?)`, `resetTripEffects?`, `setTrip?`; `IVFXSystem.setSpraySaturation?`, `setCourseSoftFx?`; `IChaseCameraRig.setTripView?`, `writeProbeView?`; `TrackRuntimeOptions.trip?`; `WaterSystemOptions.surfaceStyle?` and `tripWater?: {uniforms, zones, blendM}` (`tripWater` takes the place of the planned bare `trip` field). |
| `src/core/SettingsStore.ts` | `tripIntensity` (0..1, default .5) and `reduceFlashing` (`'auto'` or boolean); `resolveReduceFlashing(pref)`. |
| `src/tracks/ramps.ts` | `RampPose.height` (starts at `def.height`); `rampSurfaceHeight` reads it. The simulation must write it each tick for `def.beat` ramps, and `HullWater` must take its slope from it. |
| `src/tracks/trackCatalog.ts` | `soundtrack?`, `dropIn?`, `waterStyle?`; sixth entry with `playable: false`. |
| `layouts.ts`, `buildTrackRuntime.ts`, `terrain/index.ts`, `ui/art/trackCards.ts` | `Record<PlayableTrackId, ...>` tables instead of two-way ternaries. |
| `scenery/kit/types.ts`, `runtime/context.ts` | `BuildContext.trip?`, filled from the runtime options. |

`playable` becomes `true` only together with appending `'synesthesia'` to the net protocol's `TRACK_IDS`, after the
rendered flash check.

Update 2026-12-01: `playable` is `true` and `TRACK_IDS` includes `'synesthesia'`. The table above records the state
when the foundation was added.
