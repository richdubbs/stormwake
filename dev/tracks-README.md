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
