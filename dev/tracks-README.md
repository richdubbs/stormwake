# Tracks scenery harness (`dev/tracks.html`)

Renders the scenery runtime (`src/tracks/buildTrackRuntime.ts`) for visual QA, with a stand-in water ribbon, sky, fog,
sun and a real `WorldState`. While `buildTrackRuntime.ts` does not exist (or cannot be imported) the page falls back to
a debug stub that draws flat markers for rings/obstacles/ramps/pickups; the HUD then says `[STUB RUNTIME]` and
`window.__stub === true`. If the real runtime throws (import or build), the page does the same, logs a `console.error` (so smoke exits 1) and
puts the message in `window.__buildError`.

Files: `tracks.html`, `tracks.ts` (boot, loop, globals), `tracks-params.ts` (URL table), `tracks-views.ts` (cameras),
`tracks-env.ts` (sky/fog/sun), `tracks-water.ts` (stand-in water), `tracks-world.ts` (WorldState), `tracks-data.ts`
(SECTORS/LANDMARKS adapters), `tracks-stub.ts` (fallback runtime), `tracks-shots.mjs` (multi-shot `--steps` script).
(`tracks-fx.*`, `tracks-gameplay.*` and `tracks-terrain.*` are other agents' smoke pages, not part of this harness.)

## Quick commands

This container has no GPU: always pass `--no-webgpu` (WebGL2 fallback; WebGPU is NOT verified here).

```sh
# one shot
node scripts/smoke.mjs "dev/tracks.html?track=solaris&view=overview" --no-webgpu \
  --wait-for "window.__ready === true" --out artifacts/tracks/solaris-overview.png --timeout 180000

# every sector of BOTH tracks (overview + one view per SECTORS entry, or 10 spaced s: views) -> artifacts/tracks/*.png
TRACK_SHOTS_TRACKS=solaris,ironvale node scripts/smoke.mjs "dev/tracks.html" --no-webgpu \
  --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 900000

# ... plus the side/high alternate angle of every sector and landmark (suffix -alt)
TRACK_SHOTS_TRACKS=solaris,ironvale TRACK_SHOTS_ALT=1 node scripts/smoke.mjs "dev/tracks.html" --no-webgpu \
  --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 900000

# lap-2 aftermath, slalom rings, medium quality
TRACK_SHOTS_PARAMS="lap=2&mode=slalom&quality=medium" TRACK_SHOTS_TRACKS=solaris node scripts/smoke.mjs "dev/tracks.html" \
  --no-webgpu --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 900000

# catastrophe 0 frozen 60 % through its fall
node scripts/smoke.mjs "dev/tracks.html?track=solaris&view=lm:bargeImpact&cat=0&catT=0.6" --no-webgpu \
  --wait-for "window.__ready === true" --out artifacts/tracks/barge-mid-fall.png --timeout 180000
```

### Draw-call budget (spec: under 120 for the WHOLE game)

```sh
# per-view table (no PNGs) + artifacts/tracks/<track>-budget.json; "scenery" excludes the harness draws (sky, ribbon, sea + the tone-map output quad)
TRACK_SHOTS_BUDGET=1 TRACK_SHOTS_TRACKS=solaris,ironvale node scripts/smoke.mjs "dev/tracks.html" --no-webgpu \
  --wait-for "window.__ready === true" --steps dev/tracks-shots.mjs --timeout 900000

# a single view's numbers
node scripts/smoke.mjs "dev/tracks.html?track=ironvale&view=sector:spillway" --no-webgpu \
  --wait-for "window.__ready === true" --eval "window.__stats"
```

`window.__stats` = `{ drawCalls, sceneryDrawCalls, harnessDrawCalls, triangles, meshes, instances, geometries, textures, frameMs, backend }`
for the last rendered frame. With `shadows=1` the shadow pass draws are included in `drawCalls`. `frameMs` is software-GL time
(CPU+SwiftShader), only useful for relative comparisons.

## Views (`view=` or `window.__setView(spec)`)

| spec | meaning |
| :-- | :-- |
| `overview` | High plan view of every branch, -Z up the screen. `&tilt=<deg>` or `&alt=1` tilts it (40 deg). Fog is off by default here. |
| `s:<mainS>` | Chase camera on the main line at distance `mainS`: `&back=40 &up=12 &side=0 &look=60 &lookUp=1.5` |
| `b:<branch>:<s>` | Same on a branch; `branch` is an index or a name fragment (`b:ledge:100`). Extrapolates past the ends of open branches. |
| `lm:<name>` | Landmark from the layout's exported `*_LANDMARKS` (name, slug, substring or index). Uses the landmark's own camera hint if it has one, else a three-quarter view from behind at `&dist=90`; `&alt=1` from ahead on the other side and higher, `&alt=2` plan view. |
| `sector:<name>` | Sector from the layout's exported `SECTORS`: camera at the sector start looking along it. `&alt=1` side/high angle (right; `-1` left, `&side=` sets the lateral distance), `&alt=2` plan view, `&alt=3` high chase. |
| `flyover` | `runtime.flyover(&t=<seconds>)` |
| `cam:x,y,z,tx,ty,tz` | Explicit camera position and target |

`&fov=` overrides the field of view (default 62, overview 40), `&near=0.5 &far=9000`. `__setView("sector:colonnade&alt=1&up=30")` accepts
`&` extras; the per-view camera parameters revert to the page-load values on every call.

## World state

| param | default | meaning |
| :-- | :-- | :-- |
| `mode` | `arcade` | `arcade|slalom|gauntlet` (`runtime.setMode`, `world.mode`) |
| `lap` | `1` | `2` = every catastrophe at phase 2 (aftermath, impact 40 s before `time`, clamped to >= 0) |
| `cat` / `catT` / `catPhase` | `-1` / `0.5` / `1` | catastrophe index to force into `catPhase` (default 1 = falling); `catT` 0..1 = fraction through the fall at the current `world.time` |
| `gate` | `1` | `world.gateOpen` (0..1); `gate=auto` cycles each gate by its `period/openFraction` |
| `time` | `60` | base animation / world time (s). Frozen unless `run=1` |
| `run` | `0` | `1` = real-time rAF loop (time advances, catastrophes play on); orbit with drag + wheel |
| `live` | `0` | rAF loop and orbit without advancing time |
| `destroyed` / `taken` / `hazardsGone` | `0` | mark every destructible destroyed / pickups taken / hazards spent |
| `world` | `1` | `0` = pass `null` as the world (menu-backdrop behaviour) |

## Scene / look

| param | default | meaning |
| :-- | :-- | :-- |
| `track` | `solaris` | `solaris|ironvale` |
| `quality` | `high` | `ultra|high|medium|low`, passed to `buildTrackRuntime` |
| `materials` | `flat` | `flat` (FlatMaterialLibrary) or `forge` (`createForgeMaterialLibrary` once `src/rendering/ProceduralPBRForge.ts` exists) |
| `shadows` | `0` | sun shadow map (2048, follows the view target, +-220 m) |
| `hud` | `1` | text HUD (track, view, main s, draws, tris, meshes, build ms) |
| `bob` | `1` | stand-in water ripple (0 = dead flat surface) |
| `water` / `waterAlpha` | `1` / `0.8` | stand-in water ribbon on/off and opacity |
| `sea` | `auto` | huge sea plane: `auto` (lowest spline y), `off`, or a world y |
| `fog` | `-1` | fog distance multiplier; -1 = auto (1, off in overview), 0 = no fog |
| `exp` / `sun` | `1` / `1` | multipliers on the catalog exposure (ACES tone mapping) and sun intensity |
| `amb` | `-1` | hemisphere ambient multiplier; -1 = auto (2 calm, 3.5 storm) |
| `pr` / `warm` | `1` / `4` | pixel ratio / runtime.update warm-up steps after a view or param change |

Sun azimuth convention (harness choice): compass style, clockwise from above, 0 = toward -Z, 90 = +X. Direction TO the sun is
`(sin az cos el, sin el, -cos az cos el)`: Solaris az 145 is behind and to the right of boats heading -Z; Ironvale az 250 is to the left.

## Automation globals

`__ready`, `__buildMs` (runtime build only, excludes the module import `__importMs`), `__buildError`, `__stub`, `__errors` (console errors,
`error` and unhandled rejections), `__stats`, `__setView(spec)`, `__setParams(obj)` (async; `track`/`quality`/`materials`/`shadows`/... rebuild the
runtime in place), `__frame(n=1)` (async; n x [update + render], `info` reset each frame), `__info()` (branches, sectors, landmarks, layout counts),
`__viewList(n=10)` (default shot list).

## Shot script (`dev/tracks-shots.mjs`) env vars

`TRACK_SHOTS_VIEWS` (`;`- or comma-separated specs), `TRACK_SHOTS_TRACKS`, `TRACK_SHOTS_PARAMS` (query-style), `TRACK_SHOTS_ALT=1`,
`TRACK_SHOTS_FRAMES` (default 2), `TRACK_SHOTS_DIR`, `TRACK_SHOTS_BUDGET=1`, `TRACK_SHOTS_PNG=1`. Files: `artifacts/tracks/<track>-<view-slug>.png`.

## Budget measurement (`dev/tracks-budget.mjs`) and look check (`dev/tracks-budget-shots.mjs`)

The scenery budget is measured in CHASE views: a camera 12 m behind and 5 m above the main line looking 60 m ahead
(`view=s:<mainS>&back=12&up=5&look=60`, the game's chase camera) every 100 m of the main line, per lap (1 = intact, 2 = every
catastrophe in its aftermath). It records the renderer's own draw calls (`scenery` = without the harness' sky, stand-in water
ribbon, sea and tone-map quad; a transparent double-sided material counts twice unless `forceSinglePass`) and triangles, the
shadow-casting draws in the frustum, and a per-family breakdown; it prints median / p95 / max and writes
`artifacts/tracks/budget-<track>[-<label>].json`.

```sh
# both tracks, high quality, laps 1 and 2 (about 5 minutes; --size keeps the software GL cheap, the aspect stays 16:9)
node scripts/smoke.mjs "dev/tracks.html" --no-webgpu --size 640x360 --wait-for "window.__ready === true" \
  --steps dev/tracks-budget.mjs --timeout 3000000
# every preset, lap 1, results under another name
TRACK_BUDGET_QUALITY=ultra,high,medium,low TRACK_BUDGET_LAPS=1 TRACK_BUDGET_LABEL=presets node scripts/smoke.mjs "dev/tracks.html" \
  --no-webgpu --size 640x360 --wait-for "window.__ready === true" --steps dev/tracks-budget.mjs --timeout 3000000
# BEFORE / AFTER pictures: builds each track without the budget pass (window.__tracksBudget = { enabled: false }) and with it,
# writes [ before | after | difference x6 ] montages and difference statistics to artifacts/tracks/budget/shots/
node scripts/smoke.mjs "dev/tracks.html" --no-webgpu --size 640x360 --wait-for "window.__ready === true" \
  --steps dev/tracks-budget-shots.mjs --timeout 1500000
```

Env vars: `TRACK_BUDGET_TRACKS|QUALITY|LAPS|STEP|START|MODE|FRAMES|VIEW|PARAMS|LABEL|DIR|MAX` (see the header of
`tracks-budget.mjs`); `TRACK_BSHOTS_TRACKS|QUALITY|N|VIEW|EXTRA|DIR|PARAMS` for the look check. `window.__tracksBudget` takes any
`BudgetConfig` field (`src/tracks/scenery/runtime/budgetConfig.ts`) and applies to the NEXT runtime build.

How the budget is met (code: `src/tracks/scenery/kit/{SceneKit,fx,fxImpl}.ts`, `src/tracks/scenery/runtime/*.ts`):
 1. **Static kit** (`SceneKit.flush`): every triangle is re-assigned to a 250 m cell along the main line by its own position, the
    cells of a material are packed into chunks by a PLANNER (`ChunkPlanner.ts`) that tries several spans and keeps the one with the
    lowest modelled cost (draws + triangles / trisPerDraw) over the chase views (`viewModel.ts`); one tight mesh per
    (material, chunk, shadow flag). Emissive colours and every `fx.pulseStrip` drawn through `kit.custom()` share one palette material
    each; far-field geometry (> nearR from the line) uses one vertex-coloured LOD material.
 2. **Static merge** (`StaticMerge.ts`): meshes of the runtime group that are PROVEN static by a sweep (all modes, world null /
    phase 0 / 1 / 2 / everything spent, several cameras and times: world matrix, ancestor visibility, geometry buffers, material, flags
    never change) are merged per material into world-space chunks, or left alone when the view model says merging would not draw
    less. fx meshes (waterfall, beam, flame, mist, rainbow arcs, pulse strips) merge across tints / flows / intensities through
    PALETTE VARIANTS of their materials (`FxLibrary.mergeInfo`: same shader, parameters and object-space inputs read from
    per-vertex attributes `aFxP aFxC aLocal aOrigin`); cloth batches and unknown materials only when their matrix is the identity.
    Gameplay objects that also follow bus events (gates, checkpoints, rings, pickups) are never touched. Merged meshes belong to
    the runtime; the originals are detached and their geometry freed on dispose.
 3. **Visibility** (`Visibility.ts`, `BudgetPass.ts`): every other mesh and every instanced flock is hidden by distance (apparent
    size / importance class) without allocation; a draw governor keeps at most `governMax` small decorative objects drawn at once
    (big ones, > 80 px, are never dropped). The lower presets cull sooner, tessellate terrain coarser and drop the cosmetic families.

### Where the budget stands (chase views every 100 m, `scenery` draws; before -> after)

| track / preset | draws median / p95 / max | triangles median / p95 (k) | shadow casters in view median / max |
| :-- | :-- | :-- | :-- |
| Solaris high, lap 1 | 169 / 333 / 355 -> 70 / 102 / 107 | 450 / 648 -> 540 / 575 | 56 / 137 -> 26 / 42 |
| Solaris high, lap 2 | 168 / 347 / 369 -> 69 / 110 / 118 | 450 / 645 -> 538 / 572 | 56 / 145 -> 24 / 50 |
| Ironvale high, lap 1 | 202 / 418 / 443 -> 70 / 122 / 128 | 524 / 642 -> 586 / 621 | 54 / 116 -> 18 / 23 |
| Ironvale high, lap 2 | 218 / 421 / 459 -> 71 / 120 / 126 | 524 / 646 -> 587 / 621 | 58 / 122 -> 19 / 26 |

The product target (median <= 55, p95 <= 80 draws at high) is not met. What is left in a median view (Solaris: ~28 static kit
draws + ~40 animated / gameplay; Ironvale: ~25 + ~45): the static kit is one draw per material present near the camera (~40
(material, chunk) meshes per track, down from 170-230), ~15 families are always on (pickups x3, pennants, lamp / strip meshes, gantry
and gate pieces), the rest are the set pieces' own animated meshes (each sector module owns 5-25 TSL meshes: waterfalls, mist, beams,
flames, yachts, destructibles) which can only shrink by merging them inside the modules. `tests/tracks-budget.test.ts` prints the list of
same-material / same-layout meshes that could be merged (`budget: ... merge candidates`).
