# Report: `boats` package (nine transforming craft)

Branch `claude/hopeful-mccarthy-8bk1f3`, PR into `build/stormwake-game`. Owner files: `src/boats/**` (except `boatCatalog.ts`),
`dev/boats*`, `tests/boats*.test.ts`. No frozen foundation file was edited (no entry needed in `docs/contract-changes/`).

## 1. What is done

| Deliverable | State |
| :-- | :-- |
| `createBoatVisual(spec, {livery, gold?, detail})` in `src/boats/BoatMeshBuilder.ts` | done; returns `BoatVisual` (an `IBoatVisual` plus `rig`, `state`, `meshes`, `stats()`, `maxStats()`, `build`) |
| `class BoatController` in `src/boats/BoatController.ts` | done: `constructor(state, visual)`, `sync(alpha, dt, time)`, `renderPosition`, `renderQuaternion`; lerp/slerp of prev to current, fills a preallocated `BoatVisualFrame` (`fuel01 = fuel / MAX_FUEL`, `speed01 = speed / overdrive speed`), applies the transform to `visual.root`, then `visual.update` |
| 9 craft, one file each (`src/boats/crafts/<id>.ts` + helpers) | done; every craft built by spline lofting (`hullLoft`, `fuselage`, `wing`, `tube`, `lathe`, bevelled plates), none is a box or wedge |
| Recessed smoked-glass fighter canopy, glowing dash, helmeted pilot | done, shared `canopy()` component (Corsair has its own faceted canopy in `corsair.cabin.ts`) |
| 12-segment transom boost-bar LED driven by `fuel01` | done on all nine (`ledBar()`; segment `i` lit when `(i + 0.5)/12 <= fuel01`, last segments warm, blinks below 14 % fuel) |
| Emissive conduits 0.2 to 4.5 HDR with the morph | done (`EmissiveCode.RAMP`, idle 0.2, peak 4.5 default; large volumes use lower peaks by design) |
| 6 to 10 independently rigged morph parts per craft, staggered hydraulic choreography, spring overshoot to about 1.12 | done (table in section 3); per-part window and easing, overshoot adds linearly above 1 |
| Overdrive plumes: layered additive cones, animated shock/Mach diamonds in the livery glow colour | done (`PlumeCode` layers; `shock` count per nozzle; soft plasma rings optional) |
| Heat shimmer | done for `hero` only: one extra mesh behind each nozzle re-samples the framebuffer (`viewportSharedTexture`) with an animated offset |
| `MeshPhysicalNodeMaterial` paint: clearcoat, `clearcoatRoughness` 0.03 (drenched) to 0.14 (dry) from wetness, metallic flake, iridescence, chrome, twill carbon, brushed titanium | done in TSL (`materials/boatMaterials.ts`); carbon weave / titanium brushing are procedural, not textures |
| Procedural liveries on canvas textures, 3 per craft + iridescent gold champion | done (`materials/liveryPainter.ts`, `liveryStyles.ts`, atlas contract `liveryAtlas.ts`): stripes, race numbers (flanks and deck, correct reading direction), vents, warning stencils, insignia, craft name |
| Headless (Node) construction without a canvas | done: livery textures fall back to a 4x4 `DataTexture`; whole visual builds and updates under vitest |
| Dev studio | done: `dev/boats.html?boat=<id>&morph=<0..1>&livery=<n>&view=<front|side|rear|top|three4>` (+ `detail`, `od`, `fuel`, `wet`, `anim`, `spin`, `bloom`, ...), `dev/boats-sheet.html` (all nine on one canvas), `dev/boats-liveries.html` (atlas viewer), `dev/boats-shots.mjs` (batch screenshots), `dev/boats-gpucheck.{html,ts,mjs}` (offscreen REAL WebGPU renders, close-ups) |
| Tests | `tests/boats-kit.test.ts` (30), `tests/boats.test.ts` (133), `tests/boats-liveries.test.ts` (29); whole repo: 204 tests pass, `npm run typecheck` clean |

## 2. Public API and integration notes (read before wiring)

* **Origin and axes**: origin = design waterline amidships, bow -Z, +X starboard, +Y up. Hull z extent and overall beam are within 4 to 11 % of `spec.length` / `spec.beam` at morph 0 (table below).
* **Draw calls**: `rival` = 5 meshes (paint, trim, glass, emissive, plume; the plume mesh is hidden outside Overdrive, so 4 when stowed). `hero` = 6 (adds the heat-shimmer mesh). Budgets are 5 and 20.
* **Per-object state, shared materials**: all meshes of a craft share one `BoatShaderState` in `mesh.userData.bv`; materials are shared across instances (one paint material per livery texture, one each of trim/glass/emissive/plume/haze) and read morph, wetness, fuel, colours and the rig matrices through per-object uniforms (`onObjectUpdate`). So twelve boats share pipelines. Do not mutate the shared materials.
* **Rig on the GPU**: the CPU evaluates up to 16 part matrices per frame (`kit/rig.ts`) and uploads them as a per-object `uniformArray`; vertices carry a part id. Anchors follow their part on the CPU. `frustumCulled` is off on the meshes because parts swing outside the rest bounds. Shadows follow the morph (`castShadowPositionNode`); plume and haze do not cast.
* **Anchors**: `nozzles[]` (exhaust anchors; the anchor's local +Z is the exhaust direction and rotates with its rig part), `sternAnchor`, `chineLeft/Right`, `cockpitAnchor`. Nozzle count varies: Valkyrie 2, Ironclad 4 (indices 0-1 stern, 2-3 the turbine pods, which rise with the morph), Sunrunner 2, Barracuda 2, Trident 3, Corsair 2, Spectre 1, Kraken 2 (on the swivelling nacelles), Phantom 1. Phantom's hull rises 0.4 to 0.6 m at morph 1 and its cockpit/chine/stern anchors are bound to that part, so they follow it.
* **Wetness** drives clearcoat roughness (0.14 dry, 0.03 drenched). **`setLivery(index, gold)`** swaps the shared texture/material (ref-counted); `dispose()` releases geometries, materials and textures and is idempotent.
* **Lighting**: chrome, titanium and clearcoat need `scene.environment` (a PMREM map) to look right; the dev pages build one. Emissive values above 1 expect the pipeline's bloom.
* **Per-frame cost**: `update()` evaluates at most 16 matrices and a few anchors; no allocations. The plume/haze meshes hide themselves when the plume is off.
* Call `renderer.compileAsync(scene, camera)` (or the pipeline's `compile()`) once the roster is in the scene to avoid first-use hitches.

## 3. The nine craft

Triangles are the worst case (every mesh visible, Overdrive), measured by `BoatVisual.maxStats()`.

| Craft | rival tris / draws | hero tris / draws | morph parts (+ spin-only) | parts incl. root | length / beam built vs spec (m) | Morph (reproduces `spec.morph`) |
| :-- | :-: | :-: | :-: | :-: | :-- | :-- |
| 01 Valkyrie GT | 17.9k / 5 | 33.8k / 6 | 10 | 11 | 8.74 / 8.4, 2.63 / 2.6 | spoiler halves part, slide out and hinge up ~66 deg into swept twin fins on rails; flank intake modules slide 0.62 m out and flare with emissive cyan louvre panels; twin nozzles telescope aft in two stages (0.42 + 0.34 m) |
| 02 Ironclad MK-IV | 17.0k / 5 | 44.7k / 6 | 10 (+2 fans) | 13 | 9.21 / 9.0, 3.08 / 3.0 | four nested bow plates telescope forward in sequence into a ~4.2 m illuminated Aegis wedge ram (tip locks last); deck-well leaves fold, twin turbine pods rise 1.15 m on hydraulic pylons with spinning fans and afterburner plumes |
| 03 Sunrunner | 17.4k / 5 | 37.7k / 6 | 9 (+1) | 11 | 8.20 / 7.6, 2.66 / 2.4 | gull-winglet sponsons swing out on arms and roll from flush fairings to upswept wings (~5 m span); dorsal clamshell hood opens ~117 deg exposing an amber jet core on pistons; nozzles telescope |
| 04 Barracuda X | 17.9k / 5 | 40.0k / 6 | 9 (+2 vanes) | 12 | 8.97 / 8.8, 2.51 / 2.5 | canards swing out and droop; dorsal spine lifts 0.55 m on four braced struts exposing glowing twin ramjets; ram-air lip pops; twin rudder fins flip up 135 deg into tall fins; ramjets telescope |
| 05 Trident Zero | 16.8k / 5 | 31.2k / 6 | 9 | 10 | 9.59 / 9.4, 3.62 / 3.6 | sponsons slide 0.275 m each on telescoping cross-arms: overall beam +0.550 m exactly (3.620 to 4.170); tunnel conduits/floor ignite; three plasma barrels lift and pitch on pistons (centre highest) |
| 06 Corsair V12 | 13.6k / 5 | 34.2k / 6 | 10 | 11 | 9.79 / 9.2, 3.09 / 2.9 | faceted rear petals around each nozzle (top, outer, inner, bottom) open in a staggered ripple, nozzle collars slide 0.42 m aft, plasma rings and shock diamonds ignite, foredeck panels flip to wings |
| 07 Spectre Apex | 17.2k / 5 | 41.0k / 6 | 10 | 11 | 9.10 / 9.0, 4.17 / 4.2 | detached front sponsons cant ~43 deg and toe out ~26 deg on swept pylons; T-tail stabiliser rises 0.58 m on two-stage pistons; 12-petal jet iris (six hinged pairs) blossoms open; collar telescopes |
| 08 Kraken-9 | 16.9k / 5 | 37.5k / 6 | 10 (+2 fans) | 13 | 9.82 / 9.8, 4.35 / 4.0 | beaks crack open, truss gantries swing the two colossal nacelles ~28 deg outward, nacelles telescope aft, spinning glowing fan blades, armour gill doors open, crimson afterburners |
| 09 Apex Phantom | 17.1k / 5 | 45.3k / 6 | 10 | 11 | 9.03 / 9.0, 3.63 / 3.4 | swept-forward hydrofoil wings unfold in two stages on telescoping struts (outer panels slide out), rear foils slide out, the hull rises 0.6 m last on the lengthening struts |

Windows are staggered per craft (for example Valkyrie intakes 0 to 0.42, sleeves 0.12 to 0.55, pylons 0.22 to 0.62, bells 0.38 to 0.90, fins 0.42 to 1.0); the full lists are in each craft file. Every morph part moves at least 0.26 m or a comparable rotation (the test requires more than 0.12 m).

## 4. How it was verified

1. **Unit and integration tests** (Node, no GPU, no canvas): kit geometry (finite, outward-facing, consistent winding, watertight with creases, mirror), rig maths (stagger, overshoot, parenting), and for every craft at both detail levels: draw-call and triangle budgets, length/beam, anchors present and sensible, 6 to 10 morph parts that all move, at least three distinct windows, morph drives the rig through 1.12 and returns to rest, plumes only in Overdrive, nozzle anchors follow their part, hostile frames (NaN-safe), determinism, shared materials, dispose and texture release, livery swapping, `BoatController` interpolation. 204 tests pass repo-wide.
2. **Real WebGPU shader path**: headless Chrome in the cloud container has a SwiftShader WebGPU adapter. Presenting to a canvas fails there (screenshots of a WebGPU canvas are black), but rendering to a render target and reading it back works with `--no-sandbox --in-process-gpu`. `dev/boats-gpucheck.mjs` does exactly that, so the generated WGSL, the per-object matrix uniform arrays, the clearcoat/iridescence materials, additive plumes and the framebuffer-sampling haze were exercised on the real WebGPU backend. No shader or pipeline errors were reported. The same pages also render on the WebGL2 fallback (`dev/boats-shots.mjs`, `dev/boats.html`).
3. **Visual review**: every craft was looked at stowed and deployed from front, side, rear, top and three-quarter, at morph 0, 0.3, 0.6, 1 and the 1.12 overshoot, hero and rival, all four liveries, with close-ups on joints, nozzles, canopies and seams. After each craft agent's own iterations there were **two rounds of independent review** (three fresh reviewers per round, three craft each, review-only, hostile art-director brief) and the findings were fixed by the craft owners or centrally in the kit and shaders.
4. Findings that came out of review and were fixed centrally: `hullLoft` left an unjoined strip along every crease and `lathe` crease flags disconnected rows (both now watertight, with tests); `wing()` had no root cap; the dash screens were buried inside the dash hood on every craft; pilot helmets were black-on-black on dark liveries (new `PaintCode.HELMET`, tinted suit, better figure, pilot scales to the glass); large emissives, LED bar, nozzle throats and plumes clipped to flat white or lemon (hue-preserving soft knee); plume shock-diamond count was ignored; the gold champion livery read as an oil slick (iridescence toned down); spinning parts could strobe (rate cap 14 rad/s); cockpit/chine anchors could not follow a moving hull (optional part argument).

## 5. Not done, deviations and honest limits

* **No physical GPU was available.** WebGPU was verified on SwiftShader through offscreen render targets only: canvas presentation, real GPU frame times, the cost of the framebuffer copy behind `viewportSharedTexture` (hero haze, only while Overdrive plumes are visible), and the interaction with the pipeline package's real bloom/post graph are unverified. `dev/boats.html` itself was checked on the WebGL2 fallback with the studio's own bloom.
* **Triangle headroom on `rival` is thin** for Valkyrie, Barracuda, Ironclad, Sunrunner, Spectre and Kraken (all under 18 000, several within 100 to 600 triangles). Further rival detail needs trimming elsewhere.
* **Hero triangle counts** range 31k to 45k (README aim 35 to 60k); Trident (31k) and Corsair (34k) are at the low end.
* **Dimensions**: built within 4 to 11 % of the spec (largest: Sunrunner +8 % length and +11 % beam, Kraken +9 % beam, Corsair +6 %, Phantom +7 % beam, from tips of folded parts); tests allow 15 %.
* **Spectre**: the 12-petal iris hinges as six petal pairs because a rig part has a single rotation axis; it closes as a spiral and opens as a six-pair starburst.
* **Sunrunner**: the "heat shimmer" fins are glowing blades only; the real distortion effect is the hero-only haze mesh.
* **Corsair**: the foredeck canards that flip to wings are not in its spec (they echo Barracuda's canards); kept as a design choice.
* **Livery art**: made by the painter against an assumed hull envelope; stencils, craft names and badges are placed by rule and may overlap sculpted details on a few craft. Paint above y = 1.1 m samples a clamped atlas row, so tall parts use flat paint codes. Gold champion iridescence is deliberately subtle.
* The craft-side `strut()` helper cannot telescope under a morph (several craft built their own sleeve-and-rod pairs).
* Integration reminder: `visual.nozzles.length` is not always 2 (Ironclad 4, Trident 3, Spectre and Phantom 1); consumers such as the VFX package should iterate the array rather than assume a pair.

## 6. Known issues per craft (remaining after two review rounds)

* **Valkyrie**: stepped bottom is below the waterline (invisible except as chine kinks); the deployed intake module reads best from the side and rear quarter, small head-on.
* **Ironclad**: stowed side silhouette is a long low slab (character is in the stepped prow, casemate and hoop); pod rods end ~0.13 m below the keel at morph 0 (visible only airborne).
* **Sunrunner**: gull curve is subtle from above; the jet core reads as stacked bands; the hood opens 117 degrees (reduced from 120 to avoid deck clipping at overshoot).
* **Barracuda**: lifted spine is still a smooth shell on (now braced) rods; fins and canards are slim when seen dead astern or ahead; ramjet mid-glow leans yellow-lime at peak.
* **Trident**: the 0.55 m widen is spec-exact but subtle from the chase camera (sold by rams, tunnel glow and winglets); side view is a long slab.
* **Corsair**: reads mid-grey in the studio's bright lighting (obsidian under darker light); plume core can read as a white disc end-on; canard underside inlay is a saturated pink panel.
* **Spectre**: starburst iris (above); chrome reads as low-contrast silver under a neutral environment.
* **Kraken**: afterburner reads coral-red over bright backgrounds (crimson-orange over darker scenes); stern is chunky from behind; open jaws are large dark masses.
* **Phantom**: transom is a plain panel between the detail pieces; against a bright backdrop the wing tops blow out and can look detached (they are connected in close-ups).
* **Shared**: the pilot is a stylised figure; metals and carbon depend on the environment map; the dev checker prints one harmless 404 (missing favicon).

## 7. Files and how to run

```
src/boats/BoatMeshBuilder.ts, BoatVisual.ts, BoatController.ts
src/boats/kit/        spline, grid (mesher), hull (hullLoft), shapes, rig, craftBuilder, components, codes
src/boats/materials/  boatMaterials (TSL), liveryPainter, liveryStyles, liveryStyle, liveryAtlas
src/boats/crafts/     index + one file per craft (+ helpers); README at src/boats/README.md (authoring guide)
dev/boats.html, boats-sheet.html, boats-liveries.html, boats-gpucheck.html and their .ts / .mjs
tests/boats-kit.test.ts, boats.test.ts, boats-liveries.test.ts
```
```
npm run typecheck && npm test
export CHROME_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome        # cloud container
node dev/boats-gpucheck.mjs --boat all --morph 0,1 --views three4,rear --detail hero --out artifacts/gpu   # real WebGPU, offscreen
node dev/boats-shots.mjs --boat valkyrie,kraken --morph 0,1 --views three4,side --out artifacts/boats      # studio, WebGL2
node dev/boats-shots.mjs --sheet --morph 0,1 --views three4 --out artifacts/boats                         # all nine on one sheet
npm run dev   # then /dev/boats.html?boat=trident&morph=1&view=three4&livery=3&anim=1
```
