# STORMWAKE build architecture

`STORMWAKE_PROMPT.md` is the product spec and is authoritative for behaviour, numbers and look.
This file says how the build is split so many agents can work at once.

## Foundation (already written, tested; read before coding)

| File | What it is |
| :-- | :-- |
| `src/core/types.ts` | All shared data types and the **coordinate conventions** (bow = -Z, +X starboard, YXZ euler, +u right). |
| `src/core/contracts.ts` | The interface every module implements. |
| `src/core/EventBus.ts` | Gameplay/audio/VFX events. The header documents every payload. |
| `src/core/state.ts`, `math.ts`, `GameLoop.ts`, `SettingsStore.ts` | Factories, helpers, 120 Hz loop, persistence. |
| `src/core/FlatMaterialLibrary.ts` | Stand-in `MaterialLibrary` so scenery works before the PBR forge exists. |
| `src/tracks/TrackSpline.ts` | Track network: sampling, projection, branches, stacked channels. |
| `src/tracks/ramps.ts` | Ramp wedge geometry shared by physics and scenery. |
| `src/tracks/testTrack.ts` | Small course using every layout feature. Test against it. |
| `src/tracks/trackCatalog.ts` | All 5 tracks: metadata, water optics, atmosphere, wave spec. |
| `src/water/AnalyticalWaves.ts` | `WaterField`: CPU macro surface (Gerstner + Kelvin wakes + wave events). |
| `src/boats/boatCatalog.ts` | The 9 craft. |

## Work packages, file ownership and required exports

Only create or edit files your package owns. `src/main.ts` and `src/app/**` belong to integration.

| Package | Owns | Required exports |
| :-- | :-- | :-- |
| **sim** | `src/physics/**`, `src/game/**`, `src/ai/**` | `physics/Simulation.ts`: `createSimulation(opts: SimulationOptions): ISimulation`. `game/RaceSession.ts`: `createRaceSession(config: RaceConfig, deps: { layout: TrackLayout; spline: TrackSpline; water: WaterField; bus: EventBus }): IRaceSession`. `game/Championship.ts`: `startChampionship(cls: BoatClass, boat: BoatId, livery: number, gold: boolean, seed: number): IChampionship`, `loadChampionship(json: string): IChampionship \| null`. `game/config.ts`: `defaultRaceConfig(trackId: PlayableTrackId, mode: EventMode, boat: BoatId, livery: number): RaceConfig`. |
| **tracks** | `src/tracks/**` except the foundation files above | `tracks/layouts.ts`: `getTrackLayout(id: PlayableTrackId): TrackLayout`. `tracks/buildTrackRuntime.ts`: `buildTrackRuntime(opts: TrackRuntimeOptions): ITrackRuntime`. |
| **boats** | `src/boats/**` except `boatCatalog.ts` | `boats/BoatMeshBuilder.ts`: `createBoatVisual(spec: BoatSpec, opts: BoatVisualOptions): IBoatVisual`. `boats/BoatController.ts`: `class BoatController { constructor(state: BoatState, visual: IBoatVisual); sync(alpha: number, dt: number, time: number): void; readonly renderPosition: THREE.Vector3; readonly renderQuaternion: THREE.Quaternion }`. |
| **audio** | `src/audio/**` | `audio/AudioEngine.ts`: `createAudioSystem(bus: EventBus, mix: AudioMix): IAudioSystem`. |
| **ui** | `src/ui/**`, `src/camera/**`, `src/core/InputManager.ts` | `ui/UIRoot.ts`: `createUI(opts: UIOptions): IUI`. `camera/ChaseCameraRig.ts`: `createChaseCameraRig(camera: THREE.PerspectiveCamera, bus: EventBus): IChaseCameraRig`. `core/InputManager.ts`: `createInputManager(bus: EventBus, target: Window): IInputManager`. |
| **water** | `src/water/**` | `water/WaterSystem.ts`: `createWaterSystem(opts: WaterSystemOptions): IWaterSystem`. |
| **pipeline** | `src/rendering/RendererPipeline.ts`, `PostEffectsTSL.ts`, `Weather*.ts`, `Sky*.ts` | `rendering/RendererPipeline.ts`: `createRendererPipeline(container: HTMLElement, opts: RendererOptions): Promise<IRendererPipeline>`. |
| **materials** | `src/rendering/ProceduralPBRForge.ts`, `TriplanarTerrainMat.ts`, `forge/**` | `rendering/ProceduralPBRForge.ts`: `createForgeMaterialLibrary(renderer: THREE.WebGPURenderer, quality: QualityPreset): MaterialLibrary`. |
| **vfx** | `src/rendering/GPUVFXSystem.ts`, `vfx/**` | `rendering/GPUVFXSystem.ts`: `createVFXSystem(renderer: THREE.WebGPURenderer, quality: QualityPreset): IVFXSystem`. |

Each package may also own `dev/<package>*.html` (preview harness pages), `dev/<package>*.ts` and
`tests/<package>*.test.ts`.

## Rules

1. **Shared files are frozen.** If a foundation file is genuinely wrong or missing something, make the
   smallest *additive* change (never rename or remove) and record it in
   `docs/contract-changes/<package>.md` with the reason.
2. No new runtime dependencies. `three` is the only one. Do not edit `package.json`.
3. Import Three.js only from `three/webgpu`, `three/tsl` and `three/addons/...`. The installed version
   is r187: **read `node_modules/three` instead of trusting memory.** In r187 `ao()` lives in
   `three/addons/tsl/display/GTAONode.js` (not `AONode.js`) and `RenderPipeline` replaces
   `PostProcessing`. No `WebGLRenderer`, GLSL `ShaderMaterial` or `EffectComposer`.
4. TypeScript strict. Your files must pass `npm run typecheck`.
5. No allocations in per-tick or per-frame paths. No `Math.random` in anything the simulation reads
   (use `createRng`). Dispose everything you create.
6. Budgets (spec 11.2): under 120 draw calls per frame for the whole game; CPU sim + AI under 2.5 ms.
7. Ship working code. No TODO stubs in a required export. If something cannot be done, leave it out
   cleanly and say so in your report.

## Verification

```
npm install
npm run typecheck
npm test
node scripts/smoke.mjs dev/<page>.html --wait-for "window.__ready === true" --out artifacts/<name>.png
```

`scripts/smoke.mjs` starts its own Vite server, runs the page in Chrome, prints console errors, takes
a screenshot and always exits within `--timeout`. Look at your screenshots; a page with no console
errors can still render black. On a machine without Chrome run `npx playwright-core install chromium`
and set `CHROME_PATH` if needed. On a machine without a GPU pass `--no-webgpu` (Three falls back to
WebGL2); say in your report that WebGPU was not verified.

`dev/gpu-probe.html` is a minimal WebGPU render + compute check.

## Report

Finish by writing `docs/reports/<package>.md`: what is done, what is not, exactly how it was
verified, and known problems. Be candid; the integrator relies on it.
