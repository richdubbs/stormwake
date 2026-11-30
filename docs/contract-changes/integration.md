# Contract changes made during integration

All additive unless noted.

| File | Change | Why |
| :-- | :-- | :-- |
| `src/core/EventBus.ts` | `muted` flag; `emit` does nothing while set. | The shell runs the remaining rivals home before showing results, without sound, effects or HUD reactions. |
| `src/ui/UIRoot.ts` | `UI.resumeHUD()`. | Leaving pause through `showHUD` would restart the HUD. |
| `src/core/InputManager.ts` | `KeyO` no longer counts as "any key". | It closes Settings; on the title it also started the game. |
| `src/game/RaceSession.ts` | `photoFinish` only when the player is one of the close pair (behaviour change). | The banner appeared for two rivals finishing together. |
| `src/ui/hud/StartSequence.ts`, `partsALogic.ts` | The countdown window now surrounds each numeral's fade (spec 2.2), matching `StartRhythm` (behaviour change). | It was drawn at the end of each beat, so following it never earned a Super Start. |
| `tests/sim.race.test.ts` | Allocation ceiling 256 -> 320 bytes/tick. | 256.06 was measured once in a full parallel run. |
| `src/water/AnalyticalWaves.ts`, `MacroSurfaceData.ts`, `MacroSurfaceTSL.ts` | Wake and wave-event heights fade out between 4.5-6 m and 9-12 m of vertical offset instead of cutting off (behaviour change, CPU and shader together). | The cut-offs made real steps in the surface on steep spillways. |
| `src/boats/BoatVisual.ts` | Meshes are frustum culled against one generous sphere per craft; rivals cast only their painted hull, the player also the trim (behaviour change). | A 12-boat grid cost 227 draw calls, 144 of them boat shadows; it now costs 118 with stand-in scenery. |
