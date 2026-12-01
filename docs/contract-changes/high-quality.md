# Contract changes: HIGH QUALITY / HIGH PERFORMANCE (shared foundation)

| File | Change |
| :-- | :-- |
| `src/core/types.ts` | `QualityPreset` adds `'extreme'` (HIGH QUALITY). `'high'` is HIGH PERFORMANCE. |
| preset tables | `'extreme'` rows equal `'ultra'`: water, shadows, forge sizes and anisotropy, VFX budgets, light pool, settings labels. Knobs are applied by call-time resolvers (`core/quality.ts`), not by these rows. |
| `scenery/runtime/context.ts` | Scenery is built from `baseQuality(quality)`, so `'extreme'` builds Ultra scenery. `BuildContext.quality` and `QualityScale.quality` are typed `BasePreset`. |
| `src/core/contracts.ts` | Optional: `IRendererPipeline.sunShadows?`, `gpuCaps?`, `onGpuFailure?`, `gpuTimeMs?`; `RendererOptions.trackTimestamp?`; `GpuFailure`; `IWaterSystem.setSunShadows?`; `BoatVisualOptions.playerExtras?`. |
| `src/core/SettingsStore.ts` | Behaviour change (owner requirement): every launch starts on HIGH PERFORMANCE. On load **and** on save, the quality goes through `startupQuality()`: `low` and `medium` are kept, everything else becomes `high`. `extreme` and `ultra` last for the session. |

Decisions: no heavy-start guard (owner). The plan's `{quality: 'ultra', extreme: true}` save form is not needed
under the startup rule. A saved resolution scale is still limited to 0.6..1.25 on load: with no start-up guard, a
launch should not begin heavier than before.
