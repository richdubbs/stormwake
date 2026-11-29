# STORMWAKE — Master AAA Game Design & Technical Implementation Prompt

> **Target Platform & Engine:** Browser-Playable WebGPU / Three.js (`three/webgpu` & `three/tsl`, r171+, TypeScript Strict Mode, Vite, WGSL Compute Shaders, Web Audio API `AudioWorklet`, Gamepad API)
> **Deliverable Scope:** Complete playable AAA-grade arcade transforming-powerboat racing game featuring **9 transforming watercraft**, **4 game modes**, **all 5 championship tracks fully designed below**, with **Tracks 1 & 2 (`Solaris Cove` and `Ironvale Spillway`) built and playable in full AAA visual & mechanical fidelity**, and **Tracks 3, 4 & 5 (`Frostmaw Fjord`, `Kowloon Deluge`, `Caldera Abyss`) integrated as complete data schemas and locked Phase-2 showcase cards in the Track Select UI** (do not construct 3D world geometry for Tracks 3–5 in this build).

---

## 1. Executive Vision & Creative Pillar: The Essence of `STORMWAKE`

You are tasked with engineering **`STORMWAKE`**, a visually ferocious, graphically intense, AAA-caliber arcade powerboat racing game that runs directly in a modern WebGPU-capable browser.

**`STORMWAKE` is NOT a slow nautical simulator and NOT a flat-water tech demo.** It is an explosive, roller-coaster-paced aquatic adrenaline spectacle where experimental, mechanically transforming jet-powered speedboats tear at **150 to 230+ knots** across living, violent, multi-elevation waterways packed with towering swells, dynamic rival wakes, plunging 70-meter dam spillways, sunlit limestone sea-caves, collapsing steel bridges, mid-race tsunami surges, and death-defying vertical shortcuts.

### The Five Non-Negotiable Core Pillars

1. **The Water Is Alive, Violent, and Playable:**
   The water surface is never a flat static plane. It is a churning, multi-layered 3D fluid battlefield driven by multi-cascade GPU spectral ocean waves, real-time shallow-water boat wakes, elevation-mapped river currents, steep waterfall chutes, and dynamic catastrophe swells. No two laps ever feel identical: rival boats carve towering V-wakes that jostle hulls, act as slipstreams in the trough, or double as improvised launch ramps when sliced obliquely.
2. **Kinetic Momentum & Interlocking Arcade Loop:**
   Every system feeds the next in an intoxicating high-risk loop:
   `Read Dynamic Waves & Carve Sweeping Arcs -> Snatch Glowing Surge Cells -> Ignite Overdrive (Hull Physically Transforms + Aegis Ramming Armor + Blinding Overspeed) -> Trigger Surge Vault Off Crests, Wakes, or Ramps -> Pitch Craft Mid-Air for Clean Skim Landings -> Access High-Altitude Shortcuts & Chain Overspeed.`
3. **Transforming High-Tech Watercraft:**
   Engaging Overdrive does not merely add speed lines—the craft **mechanically reconfigures in real time**. Carbon cowlings split open on hydraulic struts, hydrofoil stabilizer wings flare outward, forward canards dip, intake scoops glow incandescent, and multi-nozzle plasma/jet afterburners ignite with Mach-diamond exhaust cones, transforming an offshore powerboat into a low-flying aquatic fighter jet.
4. **Theme-Park Disaster Scale & Verticality:**
   Courses are grand, cinematic aquatic gauntlets built around jaw-dropping vertical elevation shifts, branching multi-tier architecture, secret waterfall caves, destructible barriers, and scripted mid-race environmental catastrophes (collapsing bridges, dropping cargo barges, floodgate sirens, tidal bores) that physically reshape the waves and race line on Laps 2 and 3.
5. **Uncompromising AAA WebGPU Visual & Acoustic Fidelity:**
   Every frame must look screenshot-worthy: physically based Beer-Lambert volumetric water absorption, backlit emerald/turquoise wave-crest subsurface scattering, chromatic refraction onto caustic-danced seabeds, crisp GGX solar sparkle highlights, Screen-Space Reflections (SSR), Ground Truth Ambient Occlusion (GTAO), Cascaded Shadow Maps (CSM), 100,000+ GPU-simulated spray & rooster-tail particles, gravity-dripping refractive camera-lens water droplets, booming stadium announcer callouts, and an `AudioWorklet`-synthesized roaring turbine/V8 + prop-cavitation soundscape.

---

## 2. Overall Game Feel ("Juice"), Core Mechanics & Controls Bible

The defining magic of `STORMWAKE` lies in its **tactile, heavy-yet-hyper-responsive arcade feel**. Realistic boat simulation feels sluggish and frustrating at 100+ knots; pure car physics feels dead and weightless on water. `STORMWAKE` fuses **authentic offshore hydroplane posture** (nose lifting on planing lift, hull banking deep into carved turns, stern slapping violently across chop, bow leaping clear off crests) with **razor-sharp arcade empowerment**.

### 2.1 Handling Philosophy & Water Feel
* **Weight Meets Planing Snap:** At low speed (0–45 kt), hulls sit deep in displacement mode, feeling weighty and planted. Above 55 kt, dynamic planing lift raises the bow 4°–7° so stepped V-hulls skim on their stern running pad and tunnel catamarans ride an aerodynamic ground-effect cushion.
* **Sweeping Arcs Over Hairpin Brakes:** Hard-turning at 140 kt carves the chines deeply into the water, throwing a towering wall of lateral whitewater spray and inducing controlled arcade slide/drift with progressive speed scrub. Mastering fast lines means entering wide, banking smoothly into the apex, and feathering Overdrive on exit to rocket out straight.
* **Living Surface Feedback:** Waves physically pitch, heave, and roll the craft. Novice hulls damp 65% of chop disturbance for confident learning; Expert outriggers transmit 95% of surface violence, demanding split-second micro-corrections as the boat skips from crest to crest on a knife's edge.

### 2.2 The Super Start Rhythm System
Every race begins on a rolling floating grid inside an energetic start bay (buoys bobbing, engines idling with low-frequency rumble, rival hulls pulsing with exhaust heat shimmer).
* **Classic Skill Rhythm + Visual Synchronization:**
  * During the `3 — 2 — 1 — GO!` countdown, a crisp diegetic arc gauge pulses around the stern/HUD synced to each numeral's shrink-fade beat:
    1. Hold **Brake** before `3` appears.
    2. As **`3`** begins to fade, snap to **Throttle**.
    3. As **`2`** begins to fade, snap back to **Brake**.
    4. As **`1`** begins to fade, slam **Throttle** through `GO!`.
  * **Alternative Accessibility Input:** Players who simply hold Throttle and nail a crisp **Boost Tap** inside the final 180ms emerald sweet-spot window on `GO!` earn a **Good Start (+3.0s Surge)**; nailing the full 3-2-1 cadence unlocks the iconic **SUPER START**!
* **Payoff:**
  * **Good Start:** Instant bow-lift acceleration burst + **+3.0s Surge**.
  * **PERFECT SUPER START:** The boat executes an explosive leaping forward hop clean over the starting wake, camera snaps back with radial motion blur, announcer bellows *"SUPER START!"*, and the tank immediately fills with **+6.0s to +9.0s of Overdrive fuel** (scaled by timing precision within ±90ms).

### 2.3 Surge Boost Economy, Transformation & Aegis Ramming
Boost is a finite, fiercely contested tactical resource—simultaneously your speed weapon, aerial jump fuel, and defensive battering ram.

#### Boost Pickups (Placed Along Risk-Reward Lines)
All canisters float dynamically on the live wave heightfield, bobbing and rotating inside holographic containment rings that cast real colored point-light sheen onto nearby water ripples:
1. **Blue Surge Cell (`+4.0 seconds` fuel):** Placed along primary racing lines, outer drift arcs, and wake troughs. Emits crisp cyan-blue energy pulses (`#00E5FF`).
2. **Crimson Overdrive Core (`+9.0 seconds` fuel):** Placed along high-risk lines—tight cliff chicanes, airborne ramp trajectories, behind breakable barriers, and inside narrow tunnel edges. Larger double-ring geometry pulsing volcanic crimson-orange (`#FF2A4B`).
3. **Apex Gold Core (`Full Tank + 2.5s Free Hyper-Surge`):** Hidden in high-altitude Surge Vault shortcuts or perched above waterfall crests. Radiant solar gold (`#FFD000`) with upward vertical beacon shaft visible from 350m away.
* **Generous High-Speed Magnet Grab:** Within `3.8m` laterally / `4.5m` vertically of a pickup's center, the canister magnetically arcs into the boat's intake scoop over `120ms`, triggering an ascending harmonic synth chime, brief HUD bar flash, and blue/crimson spark absorption trails.
* **Tank Capacity:** Maximum **12.0 seconds** stored (`0.0s` to `12.0s`). Collecting overflow canisters converts excess seconds directly into a temporary `+12%` Overdrive acceleration kick for 1.5s so grabs always feel rewarding.

#### Overdrive Transformation ("Morph State")
Pressing and holding **Boost** (`Shift` / `Right Bumper` / `B` / `Circle`) when fuel > `0.2s` ignites **Overdrive**:
* **0.35s Mechanical Transformation Choreography:** Using an under-damped spring-overshoot curve (`overshoot = 1.12`), hull panels, intake scoops, stabilizer wings, canards, and thruster irises physically articulate into aggressive flight-ready geometry. Emissive energy conduits along the hull ribs ignite from 0.2 → 4.5 HDR radiance; incandescent plasma cones with shimmering shock/Mach diamonds erupt from the stern nozzles; dynamic exhaust heat-haze warps the air behind the transom.
* **Aegis Breaker Hull (Offensive Ramming State):** While Overdrive is active, the craft enters an armored high-momentum state:
  * Effective collision mass multiplies by **`2.8x`**; frontal impact speed-loss reduction improves by **`80%`**.
  * Slamming into rival boats blasts them violently sideways in a shower of sparks and spray (`"AEGIS SMASH!"` callout + `+0.6s` bonus boost refund!).
  * Plowing straight through destructible wooden piers, floating debris rafts, hazard barricades, and ancient masonry gates shatters them cleanly into GPU-simulated flying fragments without bogging down your craft.
* **Overspeed & Cut-Off Feathering Mastery:**
  * Every boat has a **Base Max Water Speed** (e.g., 135–165 kt) and an **Overdrive Speed Ceiling** (e.g., 185–225 kt).
  * Firing Overdrive, plunging down a waterfall spillway, or launching cleanly off a giant ramp pushes velocity into **Overspeed** (highlighted by crackling electric-cyan digits on the speedometer).
  * **Crucial Skill Depth:** When you **release** the Boost button while in Overspeed, the boat does *not* slam into an artificial speed wall—instead, velocity coasts down smoothly along a realistic aerodynamic/planing decay curve (`-9 kt/sec` on calm water, `-4 kt/sec` airborne). Elite players watch the knot counter, pulse Overdrive to hit peak Overspeed, release to coast at 200+ kt, and conserve fuel for shortcuts and final-stretch duels!

### 2.4 Surge Vault (Active Jump, Air Control & Skim Landing)
Verticality turns racing lines into 3D aerial choreography. Beyond launching off physical ramps, wave crests, and rival wakes, every boat can execute an on-demand **Surge Vault** anywhere on water.

* **Dual Input Mastery:**
  1. **Dedicated Surge Vault Input (`Space` / Gamepad `A` or `Cross`):** Instantly compresses the stern into the water (`80ms` anticipation dip with whitewater burst) and fires downward/aft water-jets, launching the craft skyward. Consumes **`0.8s`** boost fuel (minimum `0.5s` required; if tank is empty, performs a tiny emergency `1.2m` hop over surface mines).
  2. **Classic Dive-and-Vault Combo (`Tap Brake -> Immediate Boost` within 180ms):** Forces an aggressive bow-dive compression followed by a spring rebound launch granting **`+18%` bonus vertical apex height** and **`+10%` horizontal carry**, rewarding arcade veterans with access to the highest secret ledges!
* **Hold-Duration Loft Control:** Releasing the jump input early (`<100ms`) yields a fast, flat **Low Skim Hop** (`3m` apex) for dodging mines or skipping chop; holding for `250ms` yields a soaring **Apex Vault** (`9m–14m` apex off flat water, `20m–35m` off ramps/swells!).
* **Mid-Air Control & Pitch Alignment:**
  * While airborne, water steering ceases, replaced by responsive **aero-flap air control**: Left/Right applies gentle yaw + roll (`±22°/s`), Up/Down pitches bow (`-28°` nose-down to `+32°` nose-up).
  * Holding **Overdrive** mid-air fires the afterburners as raw horizontal rocket thrust, extending flight distance massively across land bridges and ravines.
* **Landing Evaluation & Chain-Bouncing:**
  When hull probes re-enter the water after `>0.6s` airtime, compute the relative angle $\Delta\theta$ between hull pitch and local water surface normal slope:
  * **CLEAN SKIM LANDING ($|\Delta\theta| \le 14^\circ$):** Crisp pressurized hiss + twin wing-spray arcs, **`97%` velocity retained**, `+0.5s` Surge reward, subtle cyan HUD flash (`"CLEAN SKIM!"`), and a **`220ms` Chain-Bounce Window**—triggering another Surge Vault inside this window performs a **Double Vault / Wake-Skip** with `105%` momentum preservation!
  * **HEAVY BELLY-FLOP ($14^\circ < |\Delta\theta| \le 26^\circ$ or high vertical fall $>18\text{ m/s}$):** Massive radial whitewater crown splash, loud sub-bass slamming thud, strong camera shake & lens droplets, `82%` velocity retained.
  * **NOSE-DIVE PLUNGE ($\Delta\theta < -26^\circ$ bow-down):** Bow buries beneath the wave crest, drenching the camera lens in heavy cascading water, violent rumble, `62%` velocity retained, before high-buoyancy recovery pops the bow back onto plane.

### 2.5 Wake Surfing (Slipstream) & Wake Vaulting
Every boat stamps a physical V-shaped Kelvin wake into both the CPU analytical wave field and the GPU toroidal SWE buffer:
* **Slipstream Trough Riding:** Staying inside the calm flattened center trough `12m–48m` directly behind a rival boat reduces hydrodynamic drag by `18%`, adds `+10 kt` slipstream pull, displays subtle inward cyan wind-streaks along the viewport edges, and trickle-recharges `+0.35s/sec` Surge fuel.
* **Oblique Wake Ramp:** Cutting laterally across the raised foaming wall of a rival's outer V-wake crest at `20°–50°` physically pitches the bow upward (`+3.5 m/s` vertical lift impulse), letting aggressive drivers use opponents' wakes as moving launch ramps (`"WAKE JUMP!"` bonus).

### 2.6 Controls Matrix & Accessibility

| Action | Keyboard (Primary / Alt) | Gamepad (Xbox / PlayStation) | Feel & Curve Tuning |
| :--- | :--- | :--- | :--- |
| **Throttle** | `W` / `Up Arrow` | `RT` / `R2` (Analog) | Progressive `x^1.25` curve for silky low-speed launch & instant full-power punch |
| **Brake / Reverse** | `S` / `Down Arrow` | `LT` / `L2` (Analog) | Water-brake flap deceleration + instant reverse thrust below 5 kt; feeds Super Start & Dive-Vault |
| **Steer / Air Roll-Yaw** | `A` / `D` or `Left` / `Right` | `Left Stick X` (Analog) | Exponential curve `sign(x) * |x|^1.65`, `0.08` deadzone, anti-twitch 45ms velocity smoothing |
| **Air Pitch (Bow Up/Down)** | `W`/`S` or `Up`/`Down` (Airborne) | `Left Stick Y` (Airborne) | Responsive pitch trim to align hull with water slope on landing |
| **Overdrive (Boost / Morph)** | `Shift` / `J` / `Right Ctrl` | `RB` / `R1` / `B` / `Circle` | Hold to engage Overdrive Morph + Aegis Hull; release cleanly to coast in Overspeed |
| **Surge Vault (Jump)** | `Space` / `K` | `A` / `Cross` | Tap for low hop, hold up to 250ms for max loft; works solo or chained with Brake→Boost |
| **Instant Track Reset** | `R` | `Y` / `Triangle` / `Back` | Zero-latency fade-snap back onto spline center facing forward (resets speed to 25 kt) |
| **Camera View Toggle** | `C` | `LB` / `L1` | Cycles: Dynamic Arcade Chase → Close Action Cam → Bow Waterline Cam |
| **Rear-View Lookback** | `V` / `Q` | `R3` (Right Stick Click) | Instant zero-lag 180° glance at trailing pack & wakes |
| **Pause / Photo Mode** | `Esc` / `P` | `Start` / `Options` | Freezes simulation; includes full Free-Orbit Photo Mode with depth-of-field & shutter freeze! |

### 2.7 Game Modes & Championship Structure

1. **ARCADE RACE (Core Flagship Mode):**
   * **12 Watercraft** on a packed rolling grid, **3 Laps** per course.
   * **Arcade Checkpoint Countdown Timer:** Race starts with a tense countdown clock (e.g., `28.0s`). Blasting through each floating holographic Checkpoint Arch awards instant bonus seconds (`+14.0s` to `+18.0s`) and triggers an electrifying synth chime + announcer `"CHECKPOINT!"`. Hitting `0.0s` triggers `"TIME EXTENDED FAIL — RACE OVER!"` (can be toggled to "Classic Unlimited Time" in Race Options for casual sessions, enabled by default for authentic arcade urgency).
   * Podium rewards: **Gold (1st)**, **Silver (2nd)**, **Bronze (3rd)** + Track Best Lap & Best Total Time saved in `localStorage`.
2. **RING SLALOM (Precision Line Mastery):**
   * Solo time-attack against medal par times (`Gold / Silver / Bronze`) across the course lined with **28–36 glowing floating & high-altitude aerial Plasma Rings**.
   * Threading a ring awards `+2.5s` Surge Boost, chimes up an ascending musical pitch scale, and increments a visual combo counter.
   * Missing a ring **instantly drains 100% of stored Surge Boost**, flashes crimson warning edges, and adds a **`+2.5s` time penalty**! Forces razor-sharp line discipline and mastery of aerial vaults.
3. **HAZARD GAUNTLET (Explosive Survival Time-Trial):**
   * Solo sprint through courses densely seeded with bobbing **spiked naval proximity mines**, **floating explosive fuel drums**, and **drifting debris chains** placed directly along optimal racing apexes.
   * Striking a mine/drum triggers a colossal fiery water-column detonation (injecting a violent shockwave ring into the GPU SWE water buffer!), launching your boat into a wild physics tumble and stripping velocity—making tight slalom precision and snappy `Reset` recovery critical.
4. **STORMWAKE CHAMPIONSHIP (Grand Prix Circuit):**
   * Sequential multi-event tour spanning all playable tracks across mixed Race, Ring Slalom, and Hazard Gauntlet heats against persistent named AI rivals accumulating points (`1st: 12 pts, 2nd: 9 pts, 3rd: 7 pts, 4th: 5 pts...`).
   * Winning the Pro or Expert Championship permanently unlocks the secret experimental hydrofoil prototype **`APEX PHANTOM`** and an exclusive **Iridescent Gold Championship Livery** for all boats.

---
## 3. Boat Hydrodynamics & Rigid-Body Physics Architecture (120Hz Core)

### 3.1 Fixed-Timestep Simulation & Zero-GC Loop
* Run physics, hydrodynamics, wave evaluation, AI steering, and collision resolution on a strict **120Hz fixed timestep (`FIXED_DT = 1 / 120`)** using an accumulator loop clamped to `maxFrameTime = 0.08s` (preventing spiral-of-death on tab switches).
* Store `prevPosition / prevQuaternion` and `currPosition / currQuaternion` on every dynamic entity; interpolate render transforms each frame using `alpha = accumulator / FIXED_DT` (`lerp` / `slerp`) so 60Hz, 120Hz, 144Hz, and 240Hz monitors display butter-smooth, zero-judder motion.
* **Zero Garbage Collection in Hot Loops:** Pre-allocate reusable `THREE.Vector3`, `THREE.Quaternion`, `THREE.Matrix4`, and `Float32Array` scratch pools. Zero `new` allocations per physics tick or render frame.

### 3.2 Zero-Stall Hybrid CPU ↔ GPU Water Height Synchronization
Never block the GPU with synchronous per-frame `GPUBuffer.mapAsync` readbacks. Instead, unify visual splendor and deterministic 120Hz buoyancy via a **Deterministic Analytical Macro-Surface + GPU High-Frequency Micro-Surface Hybrid**:

$$Y_{\text{water}}(x, z, t) = Y_{\text{spline}}(s, u) + H_{\text{swell}}(x, z, t) + H_{\text{wake}}(x, z, t) + H_{\text{event}}(x, z, t)$$

1. **Track Elevation & Bank Field $Y_{\text{spline}}(s, u)$:** Fast spatial-hash lookup onto the track's Catmull-Rom spline yielding base river/dam/waterfall elevation $y_0(s)$, cross-section banking slope, channel half-width, water current flow vector $\mathbf{V}_{\text{flow}}(s, u)$, and terrain seabed depth $D_{\text{bed}}(x, z)$.
2. **Macro Directional Swell Field $H_{\text{swell}}(x, z, t)$:** 8 dominant trochoidal Gerstner wave components (amplitude, wavelength, steepness $Q$, direction $\hat{\mathbf{d}}_i$, speed $\omega_i$) parameterized per track zone (calm cove vs. choppy bay vs. violent canyon storm) evaluated identically in TypeScript (`Float32Array` tight loop) and uploaded as a `UniformBuffer` into the GPU water vertex shader.
3. **Analytical Per-Boat Kelvin Wake Buffer $H_{\text{wake}}(x, z, t)$:** Each of the 12 boats maintains a ring buffer of its last 24 wake nodes `(posX, posZ, dirX, dirZ, speed, age)`. CPU queries compute each rival boat's physical V-wake ridge height and normal (Kelvin half-angle $\approx 19.47^\circ$, outer ridge amplitude scaling with boat displacement & speed, smooth calm slipstream trough behind the stern) in `<0.08ms` total—letting every boat physically jostle over, slipstream inside, and launch off rivals' wakes!
4. **Scripted Catastrophe Wave Impulses $H_{\text{event}}(x, z, t)$:** Traveling soliton/tsunami wave crests spawned by mid-race set-pieces (e.g., collapsing suspension bridge splashdown or dropping barge), defined analytically by propagating Gaussian-crested wave rings evaluated identically on CPU and GPU!
5. **GPU-Exclusive Ultra-High-Detail Layer:** On top of the synchronized macro surface, the GPU adds **3-cascade WebGPU Stockham FFT fine waves** + the **512×512 Toroidal Shallow Water Equation (SWE) ripple heightfield** + animated capillary normal maps for breathtaking visual intricacy without any CPU-GPU readback latency.

### 3.3 12-Point Distributed Hydrodynamic Hull Physics
Represent every watercraft's submerged hull using **12 hull-local hydrodynamic sample probes** (each storing local position $\mathbf{p}_i$, effective patch area $A_i$, outward surface normal $\hat{\mathbf{n}}_i$, and probe role: `BOW_KEEL`, `CHINE_L/R`, `STEP_L/R`, `SPONSON_L/R`, `TRANSOM_L/C/R`):

For each probe $i$ transformed into world space at 120Hz:
1. Sample water height $y_w$, surface normal $\hat{\mathbf{n}}_w$, and current flow velocity $\mathbf{v}_{\text{flow}}$ at $(p_{i,x}, p_{i,z})$.
2. Compute immersion depth $h_i = y_w - p_{i,y}$ and probe velocity relative to water $\mathbf{v}_{\text{rel}} = \mathbf{v}_{\text{boat}} + \boldsymbol{\omega} \times \mathbf{r}_i - \mathbf{v}_{\text{flow}}$.
3. If $h_i > 0$ (submerged):
   * **Archimedes Hydrostatic Buoyancy:**
     $$\mathbf{F}_{\text{buoy}, i} = \rho_w \cdot g \cdot \min(h_i, h_{\max}) \cdot A_i \cdot k_{\text{buoy}} \cdot \hat{\mathbf{y}}$$
   * **High-Speed Dynamic Planing Lift (Arcade-Exaggerated Savitsky Lift):**
     Ramps in smoothly above `45 kt` (`23 m/s`), lifting stepped V-hulls onto their stern running pads and generating ram-air tunnel lift on catamarans:
     $$\mathbf{F}_{\text{lift}, i} = C_{\text{lift}, i} \cdot A_i \cdot \max(0, \mathbf{v}_{\text{rel}} \cdot \hat{\mathbf{f}}_{\text{hull}})^2 \cdot \text{smoothstep}(18, 45, |\mathbf{v}_{\text{rel}}|) \cdot \hat{\mathbf{n}}_w$$
   * **Anisotropic Viscous & Chine Carving Drag:**
     Separate longitudinal skin friction ($C_{d,\text{fwd}}$ low for blistering speed, reduced further by stepped-hull ventilation) from lateral chine bite ($C_{d,\text{lat}}$ high so hulls carve arcs aggressively instead of skating sideways like ice cubes):
     $$\mathbf{F}_{\text{drag}, i} = -A_i \left( C_{d,\text{fwd}} v_{\text{fwd}} |\mathbf{v}_{\text{rel}}| \hat{\mathbf{f}} + C_{d,\text{lat}}(\text{drift}) v_{\text{lat}} |\mathbf{v}_{\text{rel}}| \hat{\mathbf{r}} + C_{d,\text{vert}} v_{\text{vert}} \hat{\mathbf{y}} \right)$$
   * **Wave-Entry Slamming Impulse:**
     When a probe transitions from dry ($h_{i,\text{prev}} \le 0$) to wet ($h_i > 0$) with downward normal velocity $v_{\downarrow} = \max(0, -\mathbf{v}_{\text{rel}} \cdot \hat{\mathbf{n}}_w) > 3.5\text{ m/s}$:
     $$\mathbf{F}_{\text{slam}, i} = k_{\text{slam}} \cdot A_i \cdot v_{\downarrow}^{1.6} \cdot \hat{\mathbf{n}}_w$$
     Clamp slamming impulse to prevent numerical explosion, and emit exact impact energy $E_{\text{slam}}$ to the GPU Splash Emitter, Audio Engine (sub-bass hull thud), Camera Shake, and Gamepad Rumble!

### 3.4 Propulsion, Steering, Cavitation & Arcade Stabilizers
* **Surface-Piercing Jet/Propeller Thrust:** Applied at the transom drive vector. When the stern probe leaves the water (`airborne == true`), water thrust drops smoothly to zero unless **Overdrive Afterburners** are active (which deliver 65% jet-rocket thrust even in mid-air!). Simultaneously, unloaded engine RPM spikes rapidly (`+2,400 RPM` cavitation flare) so the boat screams audibly in mid-air!
* **Vectored Jet Steering + Roll Banking:** Steering deflects the stern thrust vector AND applies a crisp roll-in banking torque (`up to 28°–38°` inward bank depending on boat class) so turns look and feel aggressively carved.
* **Anti-Blowover & Self-Righting Arcade Guardrails:**
  * Soft angular spring clamps pitch within `[-34°, +42°]` and roll within `[-52°, +52°]` during normal driving (temporarily relaxed during mine-explosion tumbles, followed by rapid damped self-righting within `1.4s`).
  * Boat-to-boat and boat-to-wall collisions apply elastic-plastic impulse deflection along wall normals so scraping a cliff wall showers blinding orange sparks and scrubs 12% speed instead of snagging or halting dead.

---

## 4. AAA WebGPU / Three.js Graphics & Rendering Architecture

> **Visual Mandate:** This must push WebGPU in the browser to its absolute artistic and technical ceiling. Every surface must be physically grounded (PBR), richly textured, atmospherically lit, dynamically wet near the waterline, and wrapped in cohesive cinematic post-processing.

### 4.1 Core Engine & Module Setup (`three/webgpu` & `three/tsl`)
* Strictly use modern WebGPU-first Three.js modules—**never mix legacy `WebGLRenderer`, raw `ShaderMaterial` GLSL strings, or legacy `EffectComposer`**:
  ```ts
  import * as THREE from 'three/webgpu';
  import {
    Fn, pass, mrt, output, emissive, normalView,
    positionLocal, positionWorld, normalWorld, uv, time, uniform,
    texture, storage, instancedArray, instanceIndex,
    float, vec2, vec3, vec4, mix, clamp, smoothstep, pow, exp, dot, max, normalize
  } from 'three/tsl';
  import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
  import { bloom } from 'three/addons/tsl/display/BloomNode.js';
  import { ssr } from 'three/addons/tsl/display/SSRNode.js';
  import { ao } from 'three/addons/tsl/display/AONode.js';
  ```
* Initialize `new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', forceWebGL: false })`, call `await renderer.init()`, enable `THREE.AgXToneMapping` (tuned exposure per track), `renderer.shadowMap.enabled = true`, `THREE.PCFSoftShadowMap`, and configure **Cascaded Shadow Maps (`CSMShadowNode`)** with 3 cascades (`0–35m`, `35–140m`, `140–550m`, `2048×2048` on Ultra, `1024×1024` on Medium) so both hull details and colossal distant cliffs/bridges cast razor-sharp shadows without shimmering.
* **Shader & Pipeline Pre-Warming:** During the stylized animated loading overlay, run `await renderer.compileAsync(scene, camera)` and dispatch initial compute warmup passes so the first race frame drops **zero frames** to shader compilation stutter.
* **Graceful Fallback & Diagnostics:** Detect `navigator.gpu`; if a browser lacks WebGPU, display a crisp non-blocking banner explaining automatic WebGL2 fallback mode and scale down compute particle counts & FFT cascades gracefully via TSL's dual backend.

### 4.2 The Crown Jewel: Unified AAA Water Rendering System

#### A. Hybrid Adaptive Water Geometry (Infinite Horizon + Elevated Rivers & Waterfalls)
1. **Track Channel Spline Mesh (Primary Playable Ribbon):** Continuously extruded along the track's 3D Catmull-Rom spline with dense adaptive subdivision (`0.75m` cross-section spacing near racing corridor, expanding smoothly outward) carrying per-vertex attributes: `splineDistance (s)`, `lateralOffset (u)`, `flowVelocity (vx, vz)`, `slopeFactor` (0 = flat, 1 = vertical waterfall), `seabedDepth`, and `shoreDistance`.
2. **Camera-Centered Radial/Clipmap Surrounding Ocean Mesh:** Concentric exponentially expanding polar rings (`64 rings × 128 angular segments`, extending to `8,000m` horizon) anchored to `(camera.x, seaLevel, camera.z)` and seamlessly stitched/depth-blended with coastal ocean bays so open vistas feel truly boundless.

#### B. 3-Cascade WebGPU Stockham FFT Spectral Ocean Compute Pipeline
Dispatch WGSL/TSL compute shaders every frame across **3 non-repeating spatial cascades**:
* **Cascade 0 (Macro Swells):** Patch length $L_0 = 240\text{ m}$, `128×128` grid — deep rolling ocean momentum.
* **Cascade 1 (Wind Waves):** Patch length $L_1 = 42\text{ m}$, `128×128` grid — aggressive racing chop and breaking peaks.
* **Cascade 2 (Capillary Detail):** Patch length $L_2 = 6.5\text{ m}$, `128×128` grid — shimmering wind streaks and high-frequency specular sun-glitter facets.
* **Pipeline Passes per Frame:**
  1. **JONSWAP / TMA Spectral Dispersion Pass:** Evolve initial Gaussian complex spectrum $\tilde{h}_0(\mathbf{k})$ using deep-water dispersion $\omega(k) = \sqrt{g \|\mathbf{k}\|}$ and directional spreading tuned per track weather preset.
  2. **Stockham Autosort 2D Inverse FFT Compute Pass:** Ping-pong radix-2 butterfly stages inside workgroup shared memory (`workgroupBarrier()`) to simultaneously transform vertical displacement $h$, choppy horizontal displacement $(D_x, D_z)$, and spatial slope derivatives $(\partial h/\partial x, \partial h/\partial z)$—zero bit-reversal overhead!
  3. **Jacobian Determinant & Persistent Advected Foam Pass:**
     Evaluate horizontal folding compression:
     $$J = 1 + \lambda \left(\frac{\partial D_x}{\partial x} + \frac{\partial D_z}{\partial z}\right) + \lambda^2 \left(\frac{\partial D_x}{\partial x}\frac{\partial D_z}{\partial z} - \frac{\partial D_x}{\partial z}\frac{\partial D_z}{\partial x}\right)$$
     Where $J < J_{\text{thresh}}$, inject crisp lacy whitecap foam into a persistent foam buffer that advects downwind/downstream and decays exponentially (`foam = max(newFoam, prevFoam * exp(-dt * 0.45))`) so breaking waves leave realistic drifting foam veins!

#### C. Toroidal Boat-Centered Shallow Water Equation (SWE) Dynamic Wake Compute Pass
* Maintain a double-buffered **`512×512` `rgba16float`** storage texture (`[height h, velX u, velZ v, wakeFoam f]`) covering a `160m × 160m` high-resolution window centered on the player boat (`0.3125m` per texel!).
* **Toroidal Modulo Wrapping:** Track integer `gridOffset (ix, iz)` as the player races forward; remap coordinates with `((coord % 512) + 512) % 512` and clear newly entering leading-edge strips so wakes never clip, stretch, or shimmer.
* **4 Compute Sub-Steps per Frame:**
  1. Inject hull displacement, outward lateral pressure velocity, stern thruster jet turbulence, and persistent foaming wake ribbons for the player AND all nearby rival boats inside the `160m` window, PLUS splash shockwave rings from landings, exploding mines, and collapsing set-pieces!
  2. Solve 2D explicit Shallow Water Equations:
     $$\frac{\partial h}{\partial t} = -H\left(\frac{\partial u}{\partial x} + \frac{\partial v}{\partial z}\right), \quad \frac{\partial u}{\partial t} = -g\frac{\partial h}{\partial x} - \mu u, \quad \frac{\partial v}{\partial t} = -g\frac{\partial h}{\partial z} - \mu v$$
  3. Output wake displacement, analytical normal perturbations, and churning creamy whitewater wake trails composited directly into the Master Water Shader!

#### D. Physically-Based Master Water Fragment Shader (TSL)
Combine all optical phenomena in linear HDR space:
1. **Dual-Phase Flow-Map Advection:** Along rivers and curved bays, blend two phase-shifted samples of micro-normals advected along `flowVelocity` so water rushes organically around cliff bends without texture sliding.
2. **Chromatic Screen-Space Refraction:** Sample the opaque scene color buffer behind the water surface at three slightly dispersed UV offsets (`R: 1.04x`, `G: 1.00x`, `B: 0.96x` along `viewNormal.xz * refractionStrength`), gated cleanly by depth comparison so foreground boat hulls never bleed into water refraction!
3. **Beer-Lambert Volumetric Absorption + Particulate Inscattering:**
   Using linear optical water depth $d = \max(0, \text{sceneLinearDepth} - \text{waterLinearDepth})$:
   $$\mathbf{T}(d) = \exp(-\mathbf{K}_t \cdot d), \quad \mathbf{C}_{\text{vol}} = \mathbf{C}_{\text{refracted}} \cdot \mathbf{T}(d) + \mathbf{C}_{\text{scatter}} \cdot (1 - \mathbf{T}(d))$$
   Each track specifies scientifically grounded $\mathbf{K}_t = (K_R, K_G, K_B)\text{ m}^{-1}$ (e.g., Solaris Cove crystal Aegean `[0.42, 0.06, 0.03]` vs. Ironvale Spillway stormy slate-emerald `[0.55, 0.28, 0.35]`).
4. **Projected Dual-Layer Underwater Caustics:** On submerged terrain, rocks, and sunken ruins (`worldPos.y < waterY`), project dual counter-scrolling cellular Voronoi caustic networks skewed by the sun vector, with subtle RGB dispersion and exponential depth fade (`fade = exp(-depth * 0.14)`).
5. **Backlit Wave-Crest Subsurface Scattering (SSS):**
   $$\text{SSS} = \text{pow}(\text{saturate}(\text{dot}(\mathbf{V}, -\mathbf{L} + \mathbf{N} \cdot 0.45)), 4.0) \cdot \text{smoothstep}(0.2, 2.2, \text{waveHeight}) \cdot I_{\text{sss}} \cdot \mathbf{C}_{\text{sss}}$$
   Makes towering crests glow radiant translucent emerald-cyan when racing toward the sun!
6. **Schlick Fresnel & Hybrid Reflections:**
   $$F = 0.02 + 0.98 \cdot (1 - \max(\mathbf{N} \cdot \mathbf{V}, 0))^5$$
   Blend refracted volumetric water with reflections combining **half-res Screen-Space Reflections (SSR)** (reflecting cliffs, dams, neon beacons, explosions, and rival boat hulls!) seamlessly falling back to real-time **PMREM SkyMesh Environment IBL**, topped with a **dual-lobe GGX specular highlight** (tight blinding solar core + broader glittering wave-facet sparkle sheen).
7. **Multi-Source Foam & Steep-Slope Waterfall Override:**
   Composite Jacobian whitecap foam + SWE boat-wake foam trails + depth-intersection shoreline foam (`smoothstep(1.2, 0.0, d)` modulated by scrolling cellular froth). Wherever `slopeFactor > 0.35` (dam spillways & waterfalls), automatically blend into vertical rushing whitewater ribbons, aerated blue-white foam streaks, and boiling plunge-pool mist!

### 4.3 GPU Compute Particle & Volumetric VFX Engine
Simulate **65,000 to 130,000 live GPU particles** (scalable by graphics preset) via WebGPU compute shaders (`instancedArray` / `StorageBufferNode`) with zero CPU iteration:
* **Colossal Rooster-Tail Plumes:** Continuous surface-piercing water jet shooting `6m–18m` high behind every speeding craft, dynamically curving with steering yaw, thinning to misty vapor when airborne, and illuminating softly with Overdrive thruster glow (`#00E5FF` / `#FF5500`)!
* **Twin Chine Spray Sheets & Carve Walls:** High-velocity fan arcs erupting sideways from the hull chines, doubling in height and density during aggressive banked drifts.
* **Violent Impact Splash Crowns:** 800–2,000 ballistic water droplets & mist puffs bursting radially upon jump landings, wave slams, mine explosions, and set-piece collapses.
* **Volumetric Waterfall Mist & Storm Rain:** Depth-softened (`softParticleDepthFade`) billowing mist clouds hugging waterfall bases and canyon gorges, plus GPU parallax storm rain sheets on Track 2.
* **Overdrive Afterburner Plumes & Sparks:** Layered additive shader Mach-diamond plasma cones + trailing plasma embers + bright orange directional sparks when hulls scrape rock or concrete walls.

### 4.4 Camera Lens Water-Droplet & Atmospheric Post-Processing Pipeline (TSL)
Build a unified **`PostProcessing` / `RenderPipeline`** node graph reading a single **MRT Scene Pass** (`output`, `emissive`, `normalView`, `depth`, `roughness/metalness`):
1. **Half-Res GTAO (`ao()`):** Crisp ambient occlusion grounding dock pilings, hull intakes, canyon crevices, and ruined columns.
2. **Half-Res SSR (`ssr()`):** Real-time reflections across churning water, wet brutalist concrete, and glossy wet boat clearcoats.
3. **Selective HDR Bloom (`bloom()`):** Soft cinematic halation on sun-water glints, Overdrive plasma cones, glowing Surge Cells, red warning beacons, and lightning arcs (`threshold: 0.92, strength: 0.48, radius: 0.52`).
4. **Volumetric Crepuscular Sunbeams / Atmospheric Scattering:** Track-tuned exponential height-fog (`fogHeightDensity`) + sun-aligned screen-space/cone volumetric light shafts piercing limestone sea arches (Track 1) and floodlight beams slicing through rain mist (Track 2).
5. **Dynamic Velocity Radial Motion Blur & Boost Chromatic Fringe:** Clean center-weighted peripheral speed blur + subtle RGB edge split (`0.002`–`0.007`) scaling smoothly above 150 kt and pulsing on Overdrive ignition.
6. **Screen-Space Camera Lens Water-Droplet Shader (Signature AAA Touch!):**
   * Driven by a `wetnessImpulse` uniform fed whenever the boat slams a wave, blasts through a waterfall curtain, drives through rain, or sits in a rival's rooster tail.
   * Procedural Voronoi/grid droplet cells bead across the lens, distort background pixels via spherical refraction normals, catch HDR bloom highlights, and slide downward under gravity leaving thin glistening trails before evaporating smoothly over `2.2s`!
7. **AgX Filmic Tone Mapping + Subtle Per-Track Color Grading + Vignette.**

### 4.5 Procedural AAA PBR Asset & Material Forge (Zero Bloated External Downloads)
To ensure rapid browser startup (<4 seconds) AND breathtaking AAA visual richness without depending on external broken URLs or gigabyte packs, engineer a **Boot-Time Procedural PBR Material & Geometry Forge**:
* **Procedural 1024×1024 / 2048×2048 PBR Texture Atlas Generator (GPU/OffscreenCanvas):** Synthesizes tileable `albedo`, `normal` (Sobel from multi-octave fBM/Worley height), `roughness`, `metalness`, and `AO` maps at startup (cached in IndexedDB/memory):
  * Stratified Mediterranean sun-bleached limestone & travertine marble blocks.
  * Weathered brutalist poured concrete with vertical water-stain streaks & expansion seams.
  * Oxidized riveted industrial steel, yellow/black hazard chevrons, weathered dock timber.
  * Tight twill carbon-fiber weave, brushed anodized titanium, metallic flake clearcoat hull paint.
  * Custom crisp vector racing liveries (`2048×1024` per boat: bold geometric racing stripes, hull number badges, carbon intake vents, warning stencils, team insignias!).
* **Dynamic Wet-Shoreline Triplanar Terrain Material (TSL):**
  * World-space triplanar projection (`blend = pow(abs(N), 4.0)`) eliminates UV stretching on sheer 150m cliffs and dam walls.
  * Automatically reads `worldPos.y - localWaveHeight`: surfaces within `+2.2m` above the waterline dynamically darken albedo by `38%`, crush roughness down to `0.08`, and inject downward-trickling micro-normal wetness streaks!
* **Wet Clearcoat Boat Material (`MeshPhysicalNodeMaterial`):**
  * `clearcoat: 1.0`, animated `clearcoatRoughness` modulated by live spray wetness (`0.03` drenched → `0.14` sun-dried in mid-air!), subtle `sheen` and high-contrast metallic flake reflections.
* **Draw-Call Discipline via `BatchedMesh` & `InstancedMesh`:**
  * Pack architectural cliff modules, arches, girders, floodlights, pine trees, buoys, floating mines, crates, and spectators into `BatchedMesh` and `InstancedMesh` groups targeting **<120 total draw calls per frame**!

---
## 5. Transforming Watercraft Roster & Parametric 3D Craft Architecture

Every craft in `STORMWAKE` is a sculptural mechanical beast—never a primitive box or generic wedge. Build each boat via a **Modular Parametric Lofting & Articulated Rig System** combining spline-lofted stepped-V / catamaran / 3-point outrigger hulls, recessed smoked-glass fighter canopies (with visible interior glowing dash & helmeted pilot silhouette), sculpted air intakes, articulated surface-piercing drives/jet nozzles, glowing diegetic transom boost-bar LEDs, and **6–10 independently rigged moving transformation sub-meshes** that mechanically unfold during Overdrive!

### 5.1 Complete 9-Craft Roster & Handling Matrix

| # | Craft Name | Class | Hull Architecture | Base / Overdrive Speed (kt) | Accel | Handling | Weight / Armor | Boost Efficiency | Visual Livery & Signature Overdrive Morph |
| :-: | :--- | :---: | :--- | :---: | :-: | :-: | :-: | :-: | :--- |
| **01** | **`VALKYRIE GT`** | **Novice** | Deep-V Stepped Offshore Hull | 136 / 186 | 7.5 | 9.2 | 7.8 | 8.8 | Pearl white, royal cobalt, gold carbon trim (`07`). Rear spoiler splits into twin swept aero-fins; flank intakes slide wide glowing electric cyan; twin exhaust nozzles telescope aft. |
| **02** | **`IRONCLAD MK-IV`** | **Novice** | Heavy Armored Intercept Cutter | 132 / 182 | 7.0 | 8.5 | **10.0** | 8.2 | Brushed gunmetal titanium, hazard safety-orange stripes (`04`). Reinforced bow plates slide forward & lock into an illuminated **Aegis Wedge Ram**; twin dorsal turbine pods rise from the rear deck. |
| **03** | **`SUNRUNNER`** | **Novice** | Lightweight Twin-Step Sport V | 140 / 190 | 8.4 | 9.0 | 6.2 | 9.0 | Metallic sunset tangerine, pearl cream, matte carbon (`12`). Curved gull-winglet sponsons pivot outward from mid-hull; central dorsal cowling splits open exposing a bright amber jet core. |
| **04** | **`BARRACUDA X`** | **Pro** | Twin-Step Canard Interceptor | 152 / 206 | 8.6 | 8.4 | 7.2 | 8.5 | Electric metallic emerald, raw weave carbon, neon-lime (`17`). Forward aero-canards angle downward; dorsal spine lifts on hydraulic struts exposing glowing twin ramjet chambers & tall twin rudder fins. |
| **05** | **`TRIDENT ZERO`** | **Pro** | Wide Offshore Tunnel Catamaran | 156 / 212 | 8.2 | 7.8 | 8.0 | 8.4 | Gloss crimson red, liquid silver, gold foil heat-shields (`09`). Twin needle sponsons hydraulically widen laterally by `0.55m` expanding the ground-effect air tunnel; triple center plasma nozzles lift vertically. |
| **06** | **`CORSAIR V12`** | **Pro** | Stealth-Faceted Jet Cutter | 154 / 208 | 9.0 | 8.0 | 7.5 | 8.0 | Matte stealth obsidian, glowing volcanic magenta veins (`22`). Faceted radar-stealth rear panels fold open like fighter thrust-vector petals; twin magenta-white plasma rings ignite with roaring shock diamonds. |
| **07** | **`SPECTRE APEX`** | **Expert** | 3-Point Outrigger Unlimited Hydroplane | **166 / 228** | 9.4 | 6.4 *(Twitchy)* | 5.5 | 7.6 | Liquid mirror-chrome, cyan plasma conduits, fighter bubble canopy (`01`). Detached front sponsons flare and cant inward; high rear horizontal stabilizer rises on pistons; colossal central jet iris blossoms open into blinding white-cyan Mach-diamond thrust! |
| **08** | **`KRAKEN-9`** | **Expert** | Twin-Turbine Heavy Cyber-Cat | **164 / 224** | 9.2 | 6.8 | 9.0 | 7.4 | Iridescent violet-black metallic, industrial hazard yellow (`99`). Two colossal side-mounted jet nacelles swivel outward on heavy gantries with spinning glowing intake blades and twin crimson-orange incandescent afterburners. |
| **09** | **`APEX PHANTOM`** *(Unlockable)* | **Expert** | Experimental Hydrofoil Ground-Effect Prototype | **170 / 234** | **9.8** | 7.4 | 6.8 | 8.6 | Iridescent pearlescent white ceramic armor, radiant championship gold (`00`). Full swept-forward hydrofoil wings unfold from both flanks, raising the craft cleanly higher above the chop for record-shattering jumps and elite Overspeed coasting! |

### 5.2 Class-Differentiated Arcade Feel
* **Novice Class (Boats 01–03):** 65% wave-disturbance damping, generous chine lateral grip, ultra-forgiving landing angle tolerance (`±19°` Clean Skim window), high stability through choppy wakes. Ideal for learning tracks and chaining jumps cleanly.
* **Pro Class (Boats 04–06):** The "Gold Standard" balance—snappy carving drift that kicks out cleanly on wide bends, visceral wave toss that rewards active counter-steering, thrilling aerial agility, and blazing top speed capable of reaching every track shortcut.
* **Expert Class (Boats 07–09):** Raw unhinged adrenaline! Selecting an Expert craft triggers the announcer shouting *"YOU'RE OUT OF YOUR MIND!"* Razor-sharp twitch steering, minimal wave damping (the hull skips violently across crests like a missile), colossal jump loft, blinding 225+ kt Overspeed, and heavy controller rumble fighting your inputs!

---

## 6. The Five Race Tracks — Complete Architectural Design Bible

> ### CRITICAL IMPLEMENTATION SCOPE MANDATE
> * **ALL 5 TRACKS** are fully designed below as the complete `STORMWAKE` World Championship roster.
> * **BUILD & SHIP PLAYABLE IN FULL AAA 3D FIDELITY (2 TRACKS ONLY):**
>   1. **Track 1 — `SOLARIS COVE`** *(Sun-Drenched Mediterranean Archipelago & Sunken Colonnade)*
>   2. **Track 2 — `IRONVALE SPILLWAY`** *(Storm-Lashed Megastructure Hydroelectric Dam & Flooded Canyon)*
> * **BLUEPRINT ONLY — DO NOT CONSTRUCT 3D LEVEL GEOMETRY (3 TRACKS):**
>   3. **Track 3 — `FROSTMAW FJORD`**
>   4. **Track 4 — `KOWLOON DELUGE`**
>   5. **Track 5 — `CALDERA ABYSS`**
>   Include Tracks 3, 4, and 5 inside the Track Registry data schema (`src/tracks/trackCatalog.ts`) and display all 5 tracks cleanly in the **Track Select Showcase UI** with custom procedural stylized card banners, environmental telemetry specs, and a crisp **`PHASE II EXPANSION — LOCKED`** indicator on Tracks 3–5 so the entire 5-track championship vision is tangibly present while 100% of 3D level-building effort achieves unmatched AAA perfection on Tracks 1 and 2!

---

### TRACK 1 [BUILD PLAYABLE — FULL AAA FIDELITY]: `SOLARIS COVE`
**Subtitle:** *Sun-Drenched Aegean Archipelago & Sunken Colonnade*
**Difficulty Tier:** Tier 1 — Coastal Showcase | **Length:** `4,150 m` / Lap | **Laps:** `3` | **Par Race Time:** `2:35`

#### Atmosphere, Lighting & Water Optics Specification
* **Sky & Sun (`SkyMesh`):** Radiant Mediterranean late-afternoon golden sun (`Elevation: 26°`, `Azimuth: 145°`), warm solar color `#FFF0D4` (`5400K`), intensity `4.2`, crisp azure-cerulean zenith sky (`turbidity: 3.2`, `rayleigh: 1.65`, `mieCoefficient: 0.004`, `mieDirectionalG: 0.82`). Real-time PMREM environment map updated from `SkyMesh` for dazzling sky reflections.
* **Atmospheric Fog & God-Rays:** Subtle warm sunlit coastal marine haze (`#9ED6EE`, low-density distance start `320m`, horizon blend `3,200m`). Dramatic volumetric crepuscular sunbeams slicing through overhead ruined limestone arches and the skylight of the hidden Sea-Cave!
* **Beer-Lambert Water Optics:** Crystal-clear Aegean coastal water:
  * Extinction $\mathbf{K}_t = (0.42, 0.06, 0.03)\text{ m}^{-1}$ (shallow sandy/marble shelves glow vivid electric turquoise `#00D4C8`; deep cove trenches plunge into jewel-toned royal sapphire `#032A5C`).
  * Particulate Inscatter: `(0.03, 0.16, 0.22)`.
  * Wave-Crest SSS Tint: Vibrant sunlit aquamarine `#2BFFDC` (`intensity: 1.35`).
  * Seabed Caustics: High-contrast shimmering dual Voronoi caustics clearly visible across the sunken mosaic floor and marble pillars down to `14m` depth!
* **Wave Spectrum:** Moderate playful coastal swells (Wind `11 m/s`, Cascade 0 amplitude `0.85m`, Cascade 1 chop `0.38m`, Choppiness $\lambda = 1.15$), intensifying to `1.45m` swells in the exposed outer cliffside bay!

#### Sector-by-Sector Architectural Walkthrough & Gameplay Beats

* **START BAY — MARINA PROMENADE (`0m – 420m`, Elev `0m`):**
  * Floating carbon-and-steel starting gantry draped in fluttering cyan/gold racing banners (`InstancedMesh` cloth shader), flanked by anchored luxury white yachts rocking gently on the live swells, cheering spectator docks, and whitewashed terracotta Mediterranean cliffside villas climbing `110m` up the sun-baked limestone cliffs on the port side.
  * **Pacing Beat:** Wide `95m` runway for explosive Super Start jockeying! Three alternating **Blue Surge Cells (+4s)** line the launch corridor, leading directly toward a monumental twin-pillar marble harbor mouth.

* **SECTOR 1 — THE SUNKEN COLONNADE (`420m – 1,280m`, Elev `0m -> +8m -> 0m`):**
  * Racers scream through the partially submerged ruins of an ancient classical temple rising out of shallow `4m`-deep crystal turquoise water—shimmering marble flagstones, toppled fluted Corinthian columns, and bronze braziers visible right beneath your keel through chromatic refraction and dancing caustics!
  * **Branching Choice:**
    * *Main Channel (Wide Right):* Sweeping banked S-curve threading between towering sunlit marble archways lined with 2 Blue Surge Cells.
    * *Inner Temple Run (Tight Left):* Narrower straighter line through fallen colonnade piers containing a **Crimson Overdrive Core (+9s)** guarded by a destructible wooden scaffolding bridge (smash cleanly through it while in Overdrive/Aegis form!).
  * **Checkpoint 1 (`1,250m`):** Floating solar-arch gate awarding `+15.0s`.

* **SECTOR 2 — AZURE SEA-ARCHES & THE WATERFALL CAVE SHORTCUT (`1,280m – 2,250m`, Elev `0m` / Shortcut `+12m`):**
  * The course opens into a breathtaking turquoise coastal lagoon carved through colossal 90-meter natural limestone sea-arches draped in hanging coastal pines and cascading cliffside waterfalls catching rainbow mist halos!
  * **SIGNATURE SECRET SHORTCUT — THE GROTTO VAULT (`1,460m`):** On the inside left cliff wall, a shimmering 25-meter coastal waterfall curtain conceals a recessed elevated limestone sea-cave (`+7.5m` above sea level) fronted by a slanted mossy rock reef ramp.
    * *Execution:* Hit the angled reef lip at >145 kt OR trigger a **Surge Vault** straight *through* the blinding waterfall curtain (drenching the camera lens in heavy droplets!). Inside the dimly glowing cathedral sea-cave, overhead skylight holes pierce the turquoise cavern water with volumetric god-rays, guiding you across a straight line packed with an **Apex Gold Core** before shooting you out a dramatic cliffside chute `14m` in the air straight back onto the main bay (`-4.2 seconds` shaved off lap time!).
  * **Main Route:** Wide sweeping drift around the Giant Natural Arch through choppy `1.5m` rolling ocean swells, featuring two wooden floating jump ramps aligned with suspended **Crimson Overdrive Cores** mid-air!

* **SECTOR 3 — BRONZE COLOSSUS HARBOR & DYNAMIC BARGE DROP (`2,250m – 3,150m`, Elev `0m -> +18m` Aqueduct Climb):**
  * Racers carve past a massive weathered bronze harbor archway flanked by ancient cranes and sun-bleached dry-dock piers, then surge up an accelerating **inclined water-sluice aqueduct** powered by roaring whitewater booster jets lifting boats `+18m` high onto an elevated cliffside stone canal overlooking the entire sparkling archipelago!
  * **DYNAMIC MID-RACE CATASTROPHE (LAP 2 & LAP 3):**
    * On **Lap 1**, a rusted steel crane perched on the harbor archway suspends a massive `28m` wooden-and-steel cargo barge high overhead, groaning loudly as cables snap sparks.
    * At the start of **Lap 2**, the cables violently sever! The colossal cargo barge plummets `30m` into the harbor channel right as the lead pack approaches—spawning a **real physical 5.5m radial tsunami shockwave** (`H_event` + GPU SWE impulse + towering 20m splash particle column!) that tosses boats skyward! On **Lap 2 and Lap 3**, the half-sunken angled barge remains lodged across the right-hand channel, transforming permanently into a **colossal tilted steel mega-ramp** that launches daring racers clean over the lower breakwater directly onto the elevated canal lip!
  * **Checkpoint 2 (`3,100m`):** Elevated aqueduct gate awarding `+16.0s`.

* **SECTOR 4 — THE CLIFFSIDE SPILLWAY PLUNGE & COVE SPRINT (`3,150m – 4,150m`, Elev `+18m -> 0m`):**
  * Racing along the narrow, breathtaking sun-lit stone aqueduct `45m` above the bay (water spilling dramatically over the broken parapet edges in sunlit ribbons), players hit a massive **45-meter stepped cliffside waterfall plunge**!
  * **Peak Thrill Moment:** Flying completely weightless off the waterfall crest (`4.2 seconds` of soaring airtime over the roaring turquoise plunge pool, camera tilting slightly down to frame the breathtaking horizon and tiny yachts below!), aligning bow pitch for a buttery **Clean Skim Landing** into the churning mist cauldron at **210+ knots Overspeed**, then threading a final sweeping double-apex sprint flanked by anchored spectator yachts and blazing finish-line strobe arches!

---

### TRACK 2 [BUILD PLAYABLE — FULL AAA FIDELITY]: `IRONVALE SPILLWAY`
**Subtitle:** *Storm-Lashed Megastructure Hydroelectric Dam & Flooded Canyon*
**Difficulty Tier:** Tier 2 — Industrial Storm Gauntlet | **Length:** `4,680 m` / Lap | **Laps:** `3` | **Par Race Time:** `2:50`

#### Atmosphere, Lighting & Water Optics Specification
* **Sky & Weather (`SkyMesh` + Storm Dome):** Brooding bruised twilight Category-4 storm sky (`Elevation: 6°` occluded behind dense slate-indigo storm clouds `#1A2433`), ambient cold steel-blue skylight `#4A6585` (`intensity: 1.3`), punctuated by **dynamic volumetric sheet-lightning discharges every 8–16 seconds** that momentarily flash the sky to blinding `6500K` electric white-blue (`intensity: 7.5`), casting dramatic razor-sharp temporary CSM shadows across the entire brutalist gorge followed by rolling stereo-panned rumble!
* **Hero Artificial Lighting:** Towering industrial amber sodium-vapor floodlight towers (`#FF9B26`), rotating crimson floodgate alarm beacons (`#FF1A2B`), and cold cyan turbine diagnostic strip lights (`#00F0FF`) reflecting intensely across dark wet concrete and churning waves via half-res **SSR** and selective **HDR Bloom**!
* **Heavy Rain & Lens Immersion:** Continuous GPU parallax angled storm rain sheets + dense canyon spray mist + heightened `wetnessImpulse` feeding glistening gravity-sliding droplets across the camera lens.
* **Beer-Lambert Water Optics:** Deep, turbulent, aerated glacial-industrial reservoir water:
  * Extinction $\mathbf{K}_t = (0.55, 0.28, 0.35)\text{ m}^{-1}$ (churning dark North-Atlantic emerald-slate `#071A21`, brightening to frothy aerated jade-white `#5CC8B8` in aerated spillways and shallow rapids).
  * Particulate Inscatter: `(0.02, 0.07, 0.08)`.
  * Wave-Crest SSS Tint: Stormy seafoam jade `#38A89A` (`intensity: 0.95`, popping vividly when backlit by amber floodlights and lightning!).
* **Wave Spectrum:** Aggressive, violent storm chop (Wind `22 m/s`, Cascade 0 swells `1.65m`, Cascade 1 steep wind chop `0.78m`, Choppiness $\lambda = 1.48$, heavy Jacobian whitecaps streaming downwind!).

#### Sector-by-Sector Architectural Walkthrough & Gameplay Beats

* **START TUNNEL — TURBINE INTAKE CONDUIT (`0m – 480m`, Elev `+72m`):**
  * Racers launch *inside* a colossal flooded brutalist concrete turbine-intake tunnel (`48m` wide, `28m` tall vaulted ribs) dripping with water curtains and lit by pulsing amber warning strips reflecting like liquid neon in the dark canal!
  * Blasting out of the massive steel blast doors into the storm-lashed reservoir triggers an instant blinding lightning flash, rushing wind roar, and dramatic reveal of the towering 180-meter concrete arch dam rim stretching across the canyon!

* **SECTOR 1 — UPPER RESERVOIR & GANTRY GRAVEYARD (`480m – 1,420m`, Elev `+72m`):**
  * Churning dark reservoir waves hammer the hull as players weave between rusted 80-meter shipyard gantry cranes, submerged concrete intake pylons, and bobbing yellow hazard-buoy chains.
  * Two half-submerged rusted steel maintenance barges act as twin angled jump ramps over a floating timber debris boom—nailing the right-hand barge jump snatches a suspended **Crimson Overdrive Core (+9s)** hanging beneath a swinging crane hook!
  * **Checkpoint 1 (`1,380m`):** Red-and-amber floodlit spillway lip gantry (`+16.0s`).

* **SECTOR 2 — THE 70-METER MEGA-SPILLWAY CHUTE (`1,420m – 2,280m`, Elev `+72m -> +4m`):**
  * The single most electrifying vertical set-piece in the game! Racers roar straight over the colossal concrete dam spillway crest and **plunge down a steep `26°` roaring whitewater concrete chute dropping 68 vertical meters** alongside four parallel deafening waterfall overflow gates!
  * **Physics & Visual Spectacle:** Steep-slope waterfall shader transforms the channel into blistering streaky roaring foam; gravity accelerates boats past **`225+ knots` Overspeed**; volumetric mist billows upward from the boiling plunge basin below; giant staggered concrete baffle blocks jut out of the chute (acting as deadly obstacles on the edges or blistering jump ramps down the center spine!).
  * **SIGNATURE SECRET SHORTCUT — FLOODGATE SLUICE #4 (`1,840m`):** Halfway down the spillway, an auxiliary illuminated crimson steel floodgate cycles open and closed every `14 seconds` accompanied by wailing klaxon sirens and flashing beacons! Threading a high-speed **Surge Vault** cleanly through the raised gate dives into an interior high-pressure steel penstock pipe glowing with emergency blue strips, blasting racers out of a cliffside pressure nozzle with an **Apex Gold Core** directly past the entire lower canyon hairpin (`-5.1 seconds` saved!).

* **SECTOR 3 — FLOODED IRON GORGE & THE COLLAPSING RAIL BRIDGE (`2,280m – 3,520m`, Elev `+4m -> 0m`):**
  * At the base of the dam, the river turns violently into a tight, echoing brutalist canyon lined with rain-slicked concrete retaining walls, streaming drainage pipes, listing fuel barges, and towering steel lattice truss towers.
  * **DYNAMIC MID-RACE CATASTROPHE (LAP 2 & LAP 3):**
    * Spanning the canyon at `2,780m` sits a massive rusted steel freight suspension bridge carrying derelict rail cars, illuminated by blinding orange emergency flares.
    * On **Lap 1**, debris impacts weaken the left suspension pylon—steel rivets pop and bright welding-arc sparks shower down onto the water!
    * On **Lap 2**, as the lead boats approach `2,600m`, a deafening metallic shriek echoes across the canyon: the **entire 120-meter steel bridge deck shears off its cables and crashes violently into the river**, sending up a colossal **35-meter foaming wall of water** and unleashing a **massive 7-meter curling tidal bore wave (`H_event`)** that races *upstream/downstream* directly through the pack—forcing every racer to launch vertically off the oncoming tsunami crest!
    * On **Lap 2 & Lap 3**, the collapsed bridge truss lies half-submerged across the canyon floor—players must either weave sharply under the jagged tilted left steel arch OR hit the submerged railcar deck at full Overdrive to **vault clean over the flaming wreckage**!
  * **Checkpoint 2 (`3,480m`):** Canyon industrial steel arch (`+16.0s`).

* **SECTOR 4 — OUTFLOW RAPIDS, EXPLODING FUEL BARGES & ELEVATOR LOCK RETURN (`3,520m – 4,680m`, Elev `0m -> +72m` Vortex-Lift Conduit):**
  * A chaotic final gauntlet through roaring whitewater rapids past listing oil barges surrounded by floating explosive red fuel drums (shoot through in Aegis Overdrive or carve razor-tight slalom arcs!).
  * Racers blast into a massive glowing subterranean **High-Pressure Vortex Lift Tunnel** (an exhilarating sweeping spiral ascending ramp bathed in neon-cyan turbine lighting and rushing jet-booster currents that visually & physically rockets craft smoothly back up to the `+72m` Upper Intake Start Tunnel!) to scream across the booming neon Finish Gantry!

---

### TRACK 3 [BLUEPRINT ONLY — DO NOT BUILD 3D GEOMETRY; LOCKED PHASE-2 UI ENTRY]: `FROSTMAW FJORD`
**Subtitle:** *Sub-Zero Glacial Trench & Aurora Ice Cavern*
**Difficulty Tier:** Tier 2/3 — Arctic Technical | **Length:** `4,900 m` / Lap | **Laps:** `3` | **Status:** `LOCKED — PHASE II EXPANSION`

* **Visual Identity & Optics:** Polar twilight under undulating emerald-and-violet **Aurora Borealis** volumetric sky ribbons reflected across glassy black-cobalt glacial meltwater ($\mathbf{K}_t = (0.38, 0.09, 0.02)\text{ m}^{-1}$, icy cyan SSS `#4CF2FF`). Towering 160m translucent blue glacier cliffs rendered with **Triplanar Parallax Occlusion Mapping (POM)** and 3D Voronoi internal ice fractures. Dense floating brash-ice slabs physically shatter and scatter across the water surface upon hull impact.
* **Signature Layout & Set-Pieces:**
  * Starts beside a steaming polar research harbor before plunging into a winding cathedral fjord carved between vertical blue ice walls.
  * **Nuclear Icebreaker Set-Piece:** A colossal orange-and-black nuclear icebreaker cuts dynamically through a frozen strait down the center of Sector 2, cleaving massive ice floes apart and carving an enormous permanent **4-meter rideable wake wave** racers can draft or vault off!
  * **Lap 2 Catastrophe — Calving Glacier Avalanche:** A 90-meter shelf of sapphire glacier cracks with seismic acoustic reverb and collapses into the wide bay, spawning a colossal tidal swell and reshaping the bay with drifting iceberg obstacles on Laps 2–3.
  * **Secret Shortcut — Geothermal Ice-Bridge Vault:** A high crystalline glacial arch requires chaining a Double Surge Vault off an ice ramp into a glowing steaming geothermal hot-spring ice cavern filled with backlit cyan icicles and an Apex Gold Core.

---

### TRACK 4 [BLUEPRINT ONLY — DO NOT BUILD 3D GEOMETRY; LOCKED PHASE-2 UI ENTRY]: `KOWLOON DELUGE`
**Subtitle:** *Submerged Neon Megacity & Typhoon Canal Network*
**Difficulty Tier:** Tier 3 — Urban Storm Chaos | **Length:** `5,150 m` / Lap | **Laps:** `3` | **Status:** `LOCKED — PHASE II EXPANSION`

* **Visual Identity & Optics:** Midnight Category-5 super-typhoon flooding a hyper-dense East Asian cyberpunk harbor! Ink-black churning typhoon water ($\mathbf{K}_t = (0.70, 0.45, 0.55)\text{ m}^{-1}$) acting like hammered liquid obsidian mirror soaked in vivid **SSR reflections** of towering holographic magenta, cyan, gold, and crimson neon skyscrapers, drifting paper lanterns, rain-lashed elevated expressways, and sweeping helicopter searchlights!
* **Signature Layout & Set-Pieces:**
  * Launch down a flooded 8-lane neon boulevard weaving between half-submerged double-decker buses and glowing traffic gantries.
  * **Flooded Metro Concourse:** Plunge down a cascading torrent straight into an underground fluorescent-lit subway station, carving inches above submerged escalators and speeding past a parked metro train!
  * **Tight Market Canals & Container Ship Jump:** Narrow twisting bamboo-scaffolding canals (destructible stalls showering wood & neon sparks!) opening onto a raging container harbor where racers vault straight over the slanted cargo deck of a capsized 300-meter freighter.
  * **Lap 3 Catastrophe — Monorail Collapse:** A typhoon gust snaps a towering skyscraper crane, sending an elevated neon monorail span crashing into the main harbor canal in a shower of electrical transformer arcs and tidal spray!
  * **Secret Shortcut — Shopping Atrium Skylight:** Vault off a tilted highway off-ramp clean *through* the shattering glass roof of a flooded luxury mall atrium, carving past a giant suspended neon dragon sculpture before blasting out the front foyer doors.

---

### TRACK 5 [BLUEPRINT ONLY — DO NOT BUILD 3D GEOMETRY; LOCKED PHASE-2 UI ENTRY]: `CALDERA ABYSS`
**Subtitle:** *Erupting Volcanic Archipelago & Obsidian Sea-Basin*
**Difficulty Tier:** Tier 4 — Expert Endgame Finale | **Length:** `5,450 m` / Lap | **Laps:** `3` | **Status:** `LOCKED — PHASE II EXPANSION`

* **Visual Identity & Optics:** Apocalyptic ember-choked volcanic twilight! Ash-grey storm skies underlit by blinding incandescent magma orange (`#FF4500`), reflecting fiercely across boiling dark sulfurous emerald-obsidian water ($\mathbf{K}_t = (0.60, 0.25, 0.40)\text{ m}^{-1}$, toxic emerald-gold SSS). Towering backlit white steam plumes billow violently wherever glowing lava waterfalls plunge straight into the sea; glowing volcanic embers drift upward across the camera lens.
* **Signature Layout & Set-Pieces:**
  * Launch across a jagged basalt sea-arch bay dodging **superheated underwater geysers** that erupt periodically (riding a rising geyser plume blasts boats 40 meters skyward toward an aerial chain of Crimson Overdrive Cores!).
  * **Magma Tube Cavern:** Blast inside a pitch-black volcanic sea cave lit exclusively by molten orange lava fissures glowing *beneath* translucent boiling water and cascading magma curtains dripping from stalactites!
  * **Lap 2 Catastrophe — Geothermal Rig Collapse & Maelstrom:** An offshore geothermal drilling rig fractures from a volcanic tremor and topples into the central caldera, opening a roaring spinning **whirlpool vortex** whose swirling tangential water currents violently whip boats around its rim (ride the outer wall for insane slingshot velocity, or get dragged inward!).
  * **Final Signature Jump — The Magma Falls Leap:** On the final straight, a roaring cascade of molten lava drops straight across the lower channel—racers must engage full Overdrive and execute a towering ramp-boosted leap clean *over* the blinding river of fire directly into the ocean finish gate!

---
## 7. AI Racers, Pack Dynamics & Masked Rubber-Banding

Each Arcade Race puts **11 AI rivals** on the grid alongside the player, driving the full boat roster with distinct visual liveries and persistent racer names (e.g., *Vance, Kurosawa, Novak, Reyes, Halvorsen, Chen, D'Angelo, Morales, Lindqvist, Sato, Mercer*).

### 7.1 Multi-Spline Routing & Personality Profiles
* Each playable track defines a **Primary Centerline Spline** plus **2–4 Branching / Shortcut Splines** (with metadata tags: `targetSpeed`, `channelWidth`, `jumpTriggerZone`, `requiresBoost`, `riskLevel`).
* Assign each AI one of 4 behavioral archetypes:
  * **Aggressive Bruiser:** Prefers heavy boats, deliberately steers laterally to bump rivals when in Overdrive, takes high-risk inner lines.
  * **Shortcut Hunter:** Hoards Surge fuel specifically to attempt elevated Surge Vault shortcuts (`40%` chance on Novice, `75%` on Pro, `95%` on Expert).
  * **Draft Tactician:** Actively aligns behind the leader's stern wake trough to slipstream, then pops Overdrive to slingshot past in the final sector.
  * **Apex Carvers:** Hugs clean wide sweeping lines prioritizing maximum corner exit speed.

### 7.2 Pure-Pursuit Steering, 3-Probe Avoidance & Boost/Jump Logic
* Compute speed-scaled look-ahead distance $L_d = \text{clamp}(0.48 \cdot v_{\text{curr}}, 16\text{ m}, 68\text{ m})$ along the active spline.
* Cast 3 forward spatial checks (`Center`, `Left-30°`, `Right-30°`) against rival craft, hazards, and collapsing set-pieces; adjust lateral target offset smoothly across `[-0.82 * halfWidth, +0.82 * halfWidth]` to overtake cleanly instead of driving on rails!
* AI craft genuinely run through the **same 12-point hydrodynamic physics model** (with a lightweight stability assist at long distance >220m from player to save CPU), fire Overdrive with full mechanical hull transformations and roaring plasma plumes, execute Surge Vaults at ramps/shortcuts, and stamp live Kelvin wakes into the water field!

### 7.3 Fair, Masked Asymmetric Rubber-Banding
Keep races heart-pounding through the final stretch without ever feeling cheap or visibly broken:
$$\Delta v_{\text{rubber}} = \text{clamp}\left( K_{\text{diff}} \cdot (s_{\text{player}} - s_{\text{ai}}),\ -V_{\text{slowCap}},\ +V_{\text{catchCap}} \right)$$
* **Screen-Space Occlusion Masking:** Whenever an AI boat is visible inside the player's camera frustum and within `90m`, smoothly damp any artificial rubber-band boost to `0`—AI can only gain speed on-screen via genuine drafting, boost pickups, or superior lines!
* **Leader Reward:** A player driving flawlessly and chaining shortcuts can still pull a well-earned `3–6 second` victory margin; a player who crashes gets a fighting chance to claw back through the pack on Lap 3.

---

## 8. Dynamic Camera System, Sense of Speed & Haptic Feedback

### 8.1 Three Selectable Cameras
1. **Dynamic Arcade Chase (Default):** Critically damped spring-arm (`stiffness = 18.0`, `damping = 7.6`) trailing `8.2m` aft and `2.9m` above the stern.
   * **Carve Swing:** Swings subtly outward (`±1.4m` lateral lag) and banks `±6°` into high-speed turns so the player sees the sculpted side profile of their boat throwing walls of whitewater!
   * **Jump & Waterfall Framing:** During airtime `>0.4s` or steep downhill spillways, smoothly pulls back `+2.8m` and pitches downward `8°–14°` so the landing zone and water slope are unmistakably readable.
2. **Close Action Chase:** Lower, tighter (`6.0m` aft, `2.1m` high) for visceral wave-height intimidation and massive screen-filling spray.
3. **Bow Waterline Cam:** Mounted just ahead of the cockpit canopy (`0.9m` above bow) with aggressive wave pitch, blinding surface-level speed sensation, and intensified lens water-droplets!

### 8.2 Manufactured Sense of Speed & Impact "Juice"
* **Dynamic FOV Warp:** Base vertical FOV `66°` (idle) → `76°` (base max speed) → **`89°` (Overdrive & 215+ kt Overspeed)** with elastic `160ms` snap-punch on Overdrive ignition!
* **Procedural Micro-Shake:** Layered Perlin camera trauma driven by wave slamming energy $E_{\text{slam}}$, Aegis ramming impacts (`45ms` punch + directional kick), mine detonations, and bridge collapse shockwaves.
* **World-Space Speed Cues:** Streaking high-speed water droplets whipping past the camera frustum edges above `150 kt`, crisp high-contrast shoreline rocks/buoys rushing past peripheral vision, and peripheral radial blur + chromatic fringe.

### 8.3 Gamepad API Dual-Motor Haptic Curves
Whenever a controller is connected (`navigator.getGamepads()` + `vibrationActuator.playEffect('dual-rumble', ...)`):
* **Continuous Water Texture:** Light high-frequency motor (`weakMagnitude: 0.08–0.28`) proportional to speed & wave chop height; drops instantaneously to `0.0` the moment the hull lifts airborne (creating an electrifying sensory contrast upon launch!).
* **Overdrive Ignition & Sustain:** Heavy pulse (`strong: 0.85, 140ms`) transitioning into a tight turbine thrum (`strong: 0.30, weak: 0.45`).
* **Landing Slam / Aegis Smash / Explosion:** Heavy low-frequency impact burst (`strong: 1.0, weak: 0.7, 180ms–320ms`) scaled by impact magnitude.

---

## 9. AAA Procedural & Spatial Audio Architecture (Web Audio API)

Deliver a seismic, chest-rattling arcade soundscape with zero external copyright risk or megabyte download lag using a dedicated **`AudioWorklet` DSP Engine + Spatial `PannerNode` Mixer**:

### 9.1 `AudioWorklet` Real-Time Watercraft & Fluid Synthesis
1. **Multi-Class Engine & Turbine Synth (`boat-engine-worklet.js`):**
   * *Novice V8 / Supercharged Drives:* Dual detuned sawtooth/pulse firing oscillators (`firingHz = (RPM / 60) * 4`) shaped through asymmetric soft-clipping `WaveShaper` distortion + resonant exhaust comb filter + subtle supercharger whine.
   * *Pro V12 / Ramjet Interceptors:* Higher-harmonic multi-oscillator growl paired with rising high-Q bandpass intake resonance.
   * *Expert Jet Turbines:* Screaming dual-stage compressor turbine whine (`800Hz -> 4,800Hz` coupled to RPM + boost pressure) layered with roaring broadband pink-noise jet thrust!
   * **Signature Prop-Cavitation Acoustic Cue:** The instant the stern probe leaves the water, unload the engine physics so RPM flares `+2,400 RPM` with an unmistakable high-pitched hollow scream + rushing wind filter; upon splashdown, fire a deep `45Hz–90Hz` sub-bass hull-slam transient followed by engine RPM snapping back down under heavy water load!
2. **Dynamic Water Spray & Hull-Carve Bed:** Continuous stereo-widened pink/white noise routed through dual velocity-controlled bandpass filters (`350Hz` roaring wake churn + `2,400Hz` sharp chine hiss), panning dynamically left/right as you bank hard into turns!
3. **Overdrive Sonic Boom & Afterburner:** Sub-bass `55Hz` drop punch + metallic hydraulic latch clank (matching the 0.35s hull morph!) + searing high-energy jet roar + crisp turbine spool-down whistle when releasing boost.
4. **3D HRTF Spatial Audio & Real-Time Doppler Shift:** Attach `PannerNode` (`panningModel: 'HRTF'`, `distanceModel: 'inverse'`) to the nearest 6 rival boats, cascading waterfalls, clanging floodgate klaxons, and collapsing set-pieces—updating world position and velocity vectors so rival boats roar past with authentic physical Doppler pitch drops!

### 9.2 Reactive High-Adrenaline Arcade Soundtrack
Compose a procedural Web Audio multi-stem dynamic music synthesizer (clock-locked step sequencer + FM/subtractive synths + punchy synthesized breakbeat drum kit + distorted electric bass & brassy saw-lead riffs) with **4 seamless real-time intensity layers**:
* **Layer 1 (Title / Marina Select):** Pumping syncopated surf-industrial bass groove & shimmering synth pads.
* **Layer 2 (Standard Racing):** Full high-BPM (`142 BPM`) aggressive breakbeat drums, driving bassline, and punchy rhythm stabs.
* **Layer 3 (Overdrive / Pack Battle):** Unlocks soaring distorted synth-guitar lead melody & shimmering arpeggios whenever boosting or contesting 1st–3rd place!
* **Layer 4 (Final Lap Frenzy):** Pitches intensity up (`+6%` tempo lift / double-time hi-hats & urgent brass hits) on Lap 3!

### 9.3 Booming Arcade Announcer System
Build an iconic, hype-inducing arcade announcer pipeline (synthesized multi-formant broadcast voice or crisp pre-rendered lightweight Web Audio clips processed through aggressive broadcast dynamics compression + subtle `180ms` stadium slapback reverb + automatic `-4dB` music ducking):
* Essential Callouts: **`"STORMWAKE!"`** (Title), **`"CHOOSE YOUR CRAFT!"`** (Select), **`"YOU'RE OUT OF YOUR MIND!"`** (Selecting an Expert boat), **`"THREE... TWO... ONE... GO!"`**, **`"SUPER START!"`**, **`"OVERDRIVE!"`**, **`"CHECKPOINT!"`**, **`"MEGA AIR!"`**, **`"SECRET SHORTCUT!"`**, **`"AEGIS SMASH!"`**, **`"FINAL LAP!"`**, **`"FIRST PLACE!"`**, **`"PHOTO FINISH!"`**, **`"NEW TRACK RECORD!"`**.

---

## 10. High-Gloss Arcade UI, 3D Showcase Menus & Racing HUD

The UI must radiate polished modern AAA arcade energy—razor-sharp geometric typography (italicized condensed display font like *Teko / Chakra Petch / Orbitron* paired with crisp monospace telemetry numerals), translucent frosted-carbon panels with beveled cyan/amber accent edges, snappy spring transitions, and **live 3D WebGPU rendering running behind every single menu screen!**

### 10.1 Menu Flow & 3D Interactive Showcases
1. **Title & Attract Screen:**
   * Full-screen live 3D camera sweeping dramatically across sunlit **Solaris Cove** and storm-lashed **Ironvale Spillway** as AI boats tear past in full Overdrive throwing towering rooster tails!
   * Bold metallic-beveled **`STORMWAKE`** chrome emblem with animated water-caustic reflection sweep + crisp **`PRESS START / CLICK TO RACE`** prompt (unlocks Web Audio context cleanly on first user interaction).
2. **Track & Mode Select Showcase (All 5 Tracks Presented!):**
   * Top mode tabs: `ARCADE RACE` | `RING SLALOM` | `HAZARD GAUNTLET` | `CHAMPIONSHIP`.
   * Horizontal cinematic 5-track carousel displaying ALL FIVE courses:
     * **Track 1 (`SOLARIS COVE`)** & **Track 2 (`IRONVALE SPILLWAY`)**: Fully interactive! Hovering/selecting switches the live 3D background camera immediately to a cinematic aerial flyover of that actual track, displaying length, lap count, best time, medal earned, difficulty stars, and weather telemetry.
     * **Track 3 (`FROSTMAW FJORD`)**, **Track 4 (`KOWLOON DELUGE`)**, **Track 5 (`CALDERA ABYSS`)**: Rich custom-generated stylized preview artwork cards displaying each track's full subtitle, biome specs, water optical profile, and signature hazard summary behind an authentic translucent **`PHASE II EXPANSION — COMING SOON`** lock overlay (unselectable for launch, keeping the entire 5-track universe visible and cohesive).
3. **Interactive 3D Dry-Dock Boat Select Carousel:**
   * Displays each of the **9 transforming craft** floating live on gently undulating sunlit marina water with real reflections!
   * **Live Overdrive Preview Button (`[T]` / UI Toggle):** Pressing it triggers the boat's full mechanical **Overdrive Morph transformation** and ignites its glowing plasma thrusters right inside the selection bay so players can inspect every unfolding wing and intake before racing!
   * Crisp animated bar charts (`TOP SPEED`, `ACCELERATION`, `HANDLING`, `ARMOR MASS`, `BOOST EFFICIENCY`), Class Badge (`NOVICE` emerald / `PRO` cyan / `EXPERT` crimson), 3 selectable color liveries per boat, and unlock status indicator on `APEX PHANTOM`.
4. **Graphics, Audio & Controls Settings Drawer (Accessible Everywhere):**
   * Quality Presets: **`ULTRA`** (3-cascade FFT, 512×512 SWE, SSR + GTAO + Bloom + 130k particles, 2048 CSM) | **`HIGH`** (3-cascade FFT, 512×512 SWE, SSR + Bloom + 80k particles) | **`MEDIUM`** (2-cascade FFT, 256×256 SWE, Bloom + 40k particles, 1024 CSM) | **`LOW`** (analytical waves + light bloom + 15k particles).
   * Dynamic Resolution Scale slider (`0.6x` – `1.25x`), FPS / GPU Frame-Time Telemetry toggle, Master/SFX/Engine/Music/Announcer volume sliders, Checkpoint Timer On/Off toggle, and full keyboard/gamepad binding viewer.

### 10.2 Razor-Sharp In-Race Arcade HUD
Zero visual clutter—keep center screen completely unobstructed for reading incoming waves and ramps:
* **Top-Left:** Oversized stylized **Position Badge** (`1st` / `12` with gold/silver/bronze metallic sheen and elastic pop animation whenever position changes) + **Lap Counter** (`LAP 2 / 3`) + Current Lap & Total Race Timer.
* **Top-Center:** High-contrast **Checkpoint Countdown Clock** (`24.8s`), turning urgent pulsing crimson below `6.0s` with audible tick; dramatic floating `+15.0s EXTENDED!` banner on gate pass.
* **Top-Right:** Crisp translucent **2D Spline Track Minimap** showing the primary circuit, dashed shortcut paths, active hazard/catastrophe markers, colored rival dots, and glowing player directional chevron.
* **Bottom-Right:** Sculpted curved **Tachometer / Knot Speedometer** (flashing blazing electric-cyan with heat glow when exceeding natural top speed in **OVERSPEED!**) fused with a segmented glowing **Surge Boost Bar** (`0s – 12s`) pulsing bright when ready for Overdrive or Surge Vault.
* **Diegetic On-Boat Telemetry:** Glowing LED boost-level strip built physically into the rear transom of every craft + glowing plasma intake glow so players never even need to take their eyes off their hull!
* **Center-Upper Dynamic Callout Feed:** Snappy arcade banners fading cleanly without blocking the waterline: `SUPER START +9s!`, `OVERDRIVE!`, `MEGA AIR — 118m!`, `CLEAN SKIM +0.5s`, `WAKE JUMP!`, `AEGIS SMASH!`, `SHORTCUT DISCOVERED!`.
* **Post-Race Podium & Photo-Finish Overlay:** Slow-motion camera orbit around the winning boat throwing celebratory rooster tails, full 12-boat standings table with gap times, medal award stamp, fastest lap callout, and instant one-click **`RACE AGAIN` / `NEXT TRACK` / `CHANGE CRAFT`**.

---

## 11. Software Architecture, Performance Budgets & Verification Protocol

### 11.1 Modular Project Structure (TypeScript Strict + Vite)
Organize the codebase cleanly with strict separation between headless simulation, WebGPU rendering, procedural content generation, audio, and UI:

```text
stormwake/
├── index.html
├── package.json              # vite, typescript, three (>=0.171), @types/three
├── tsconfig.json             # strict: true, noUnusedLocals, target: ES2022
├── vite.config.ts
└── src/
    ├── main.ts               # App bootstrap, WebGPU check, loading screen, pipeline pre-warm
    ├── core/
    │   ├── GameLoop.ts       # Fixed 120Hz physics accumulator + interpolated render alpha
    │   ├── InputManager.ts   # Keyboard + Gamepad API curves, anti-twitch filter, haptics
    │   ├── StateMachine.ts   # Title -> TrackSelect -> BoatSelect -> Loading -> Race -> Podium
    │   ├── SettingsStore.ts  # Quality presets, audio mix, localStorage records/unlocks
    │   └── EventBus.ts       # Zero-alloc typed gameplay/audio/VFX event dispatcher
    ├── water/
    │   ├── WaterSystem.ts        # Unified water coordinator (CPU + GPU sync)
    │   ├── AnalyticalWaves.ts    # CPU/GPU-mirrored Gerstner swells, Kelvin wakes, tsunami events
    │   ├── OceanFFTCompute.ts    # 3-cascade JONSWAP + Stockham radix-2 WGSL/TSL compute + Jacobian foam
    │   ├── ToroidalSWECompute.ts # 512x512 boat-centered Shallow Water Equations wake compute
    │   ├── WaterMeshBuilder.ts   # Spline river/spillway/waterfall mesh + radial horizon ocean grid
    │   └── MasterWaterShader.ts  # TSL Beer-Lambert, chromatic refraction, SSS, caustics, SSR, foam, waterfalls
    ├── physics/
    │   ├── BoatPhysics.ts        # 12-point distributed hull probes, planing lift, drag, slamming
    │   ├── OverdriveSystem.ts    # Boost fuel, morph spring curve, Overspeed decay, Aegis ramming
    │   ├── SurgeVaultSystem.ts   # Active jump, Dive-Vault combo, air pitch, Clean Skim & Chain-Bounce
    │   └── CollisionSystem.ts    # Wall deflection, boat-boat impulse, destructible barriers, pickups
    ├── rendering/
    │   ├── RendererPipeline.ts   # WebGPURenderer, CSMShadowNode, SkyMesh, PMREM, MRT PostProcessing
    │   ├── PostEffectsTSL.ts     # Bloom, SSR, GTAO, radial speed blur, chromatic fringe, Lens Water Droplets
    │   ├── ProceduralPBRForge.ts # Boot-time 2K seamless albedo/normal/roughness/livery generator
    │   ├── TriplanarTerrainMat.ts# World-space triplanar cliffs/concrete + live wet-shoreline band
    │   └── GPUVFXSystem.ts       # 100k+ compute spray, rooster-tail, splash crown, mist, rain, sparks
    ├── boats/
    │   ├── boatCatalog.ts        # Full stat, handling, livery & morph definitions for all 9 craft
    │   ├── BoatMeshBuilder.ts    # Parametric lofted hulls, cockpits, drives, 6-10 morph rig parts
    │   └── BoatController.ts     # Integrates physics, visual morph springs, diegetic lights, audio hooks
    ├── tracks/
    │   ├── trackCatalog.ts       # Full metadata & optical profiles for ALL 5 TRACKS (2 playable, 3 locked)
    │   ├── TrackSpline.ts        # Catmull-Rom 3D elevation/width/banking/flow & shortcut network
    │   ├── TrackBuilderBase.ts   # Shared terrain sculpting, BatchedMesh/InstancedMesh props, checkpoints, rings, mines
    │   ├── SolarisCoveTrack.ts   # PLAYABLE TRACK 1: Aegean arches, sunken colonnade, cave shortcut, barge drop, 45m plunge
    │   └── IronvaleSpillwayTrack.ts # PLAYABLE TRACK 2: Storm dam, lightning, 70m spillway, floodgate sluice, bridge collapse
    ├── ai/
    │   ├── AIRacerController.ts  # Multi-spline Pure Pursuit, 3-probe avoidance, shortcut & boost AI
    │   └── RubberBandDirector.ts # Clamped asymmetric rubber-banding with frustum occlusion masking
    ├── camera/
    │   └── ChaseCameraRig.ts     # 3 camera modes, spring-damper carve swing, jump framing, FOV warp, shake
    ├── audio/
    │   ├── AudioEngine.ts        # Master Web Audio bus, HRTF PannerNode Doppler, music ducking
    │   ├── boat-engine-worklet.js# AudioWorklet V8/V12/Turbine + prop-cavitation + spray synth
    │   ├── ReactiveMusicSynth.ts # 4-stem procedural adrenaline arcade soundtrack
    │   └── AnnouncerSystem.ts    # Broadcast-compressed stadium announcer voice cues
    └── ui/
        ├── HUDController.ts      # Crisp DOM/Canvas racing HUD, spline minimap, callouts, timers
        ├── MenuOverlay.ts        # Title screen, 5-track showcase (2 playable / 3 locked), 3D boat carousel
        └── PhotoModeUI.ts        # Free-orbit pause photo mode controls
```

### 11.2 Strict Performance & Quality Budgets
* **Framerate Targets:**
  * `ULTRA` Preset: **≥60 FPS** at `1920×1080` on mid-range WebGPU GPUs (e.g., RTX 3060 / RX 6700 / Apple M2 Pro).
  * `MEDIUM` Preset: **≥60 FPS** at `1920×1080` on modern integrated GPUs (Apple M1/M2 / Intel Arc / Radeon 780M).
* **Draw Call & Geometry Budgets:**
  * Total draw calls: **`< 120` per frame** (enforced via `BatchedMesh` & `InstancedMesh` merging).
  * Visible triangles: **`< 1.6M`** on Ultra, **`< 650k`** on Medium.
  * CPU Simulation + AI tick budget: **`< 2.5 ms`** total per frame.
* **Memory Hygiene:** Full `.dispose()` cleanup of geometries, materials, textures, storage buffers, and audio nodes when switching tracks—zero memory leaks across 10+ consecutive race restarts!

### 11.3 Recommended Phased Build Order
Execute development in clean, verifiable vertical slices:
1. **Phase A — Core WebGPU Engine & Unified Ocean:** Boot Vite/TS + `WebGPURenderer` + `SkyMesh` + `PostProcessing` (MRT + Bloom + AgX) + 3-cascade Stockham FFT Ocean + Toroidal SWE wake compute + Beer-Lambert/SSS/Fresnel/Caustics Master Water Shader. Verify silky 60+ FPS wave rendering before adding track props.
2. **Phase B — 120Hz Boat Physics, Controls & Parametric Transforming Craft:** Implement the 12-point hydrodynamic hull solver, CPU-GPU water sync, Super Start, Overdrive Morph, Aegis Hull, Overspeed feathering, Surge Vault, Clean Skim landing, GPU compute rooster-tail/spray particles, Camera Rig, and all 9 craft builders + liveries.
3. **Phase C — Playable Track 1 (`SOLARIS COVE`) & Playable Track 2 (`IRONVALE SPILLWAY`):** Build the Track Spline elevation/waterfall framework, Procedural PBR Texture Forge, dynamic wet-shoreline triplanar cliffs/concrete, complete sector-by-sector landmarks, shortcuts, destructibles, Lap 2 catastrophes (Barge Drop + Collapsing Rail Bridge with real tsunami waves), dynamic lightning/rain on Track 2, plus Ring Slalom & Hazard Gauntlet overlays.
4. **Phase D — AI Pack Racing, AudioWorklet Soundscape & Full Arcade UI:** Wire 11 AI racers with spline shortcuts & masked rubber-banding, full `AudioWorklet` engine/cavitation/Doppler + 4-stem soundtrack + announcer, 3D Title Attract screen, 5-Track Showcase UI (Tracks 1–2 playable, Tracks 3–5 locked Phase-2 showcase cards), 3D Boat Select Carousel with live Morph preview, HUD, Photo Mode, and Championship persistence.
5. **Phase E — AAA Visual Polish, Profiling & Automated Verification:** Tune lighting/color-grading, screen-space camera lens water droplets, SSR/GTAO half-res scaling, zero-stutter shader pre-warming, and full end-to-end QA.

### 11.4 Mandatory Acceptance & Verification Checklist
Before declaring the build complete, verify EVERY item below against a live running WebGPU browser session:
- [ ] **Zero Console / Shader Errors:** Zero WGSL/TSL compilation errors, zero uncaught TypeScript exceptions, zero NaN physics states across both playable tracks.
- [ ] **Strict 2-of-5 Track Scope Compliance:** Track Select displays all 5 named courses (`Solaris Cove`, `Ironvale Spillway`, `Frostmaw Fjord`, `Kowloon Deluge`, `Caldera Abyss`); Tracks 1 & 2 launch into complete, richly detailed playable 3-lap races; Tracks 3–5 clearly render as styled locked Phase-2 expansion cards.
- [ ] **Visual AAA Verification (Screenshot Audited):**
  - *Title & 3D Boat Select:* Glossy wet hull clearcoat, live animated Overdrive Morph unfolding cleanly on demand.
  - *Solaris Cove:* Blinding sunlit Aegean turquoise water, visible seabed caustics through sunken marble ruins, glowing emerald wave-crest SSS, volumetric sea-cave waterfall shortcut, Lap 2 cargo barge drop tsunami & 45m spillway jump!
  - *Ironvale Spillway:* Dramatic storm clouds + lightning flash, glowing amber floodlights & crimson beacons reflecting on dark jade waves via SSR, rain sheets + gravity-dripping refractive camera-lens droplets, 70m foaming mega-spillway chute, Floodgate Sluice #4 shortcut, and Lap 2 collapsing steel rail bridge tsunami!
- [ ] **Gameplay Feel Verification:** Super Start launches with instant boost; Overdrive visibly transforms the craft, triggers Aegis ramming & Overspeed coasting; Surge Vault launches cleanly off flat water, wakes, and ramps with Clean Skim detection; AI pack stays competitive across all 3 laps; Ring Slalom, Hazard Gauntlet, and Championship modes all complete end-to-end with saved times/medals.
- [ ] **Performance & Audio Verification:** Sustained `≥60 FPS` on target GPU at `1080p`, `<120` draw calls, roaring engine + airborne prop-cavitation pitch flare + Doppler rival passes + announcer callouts + reactive 4-stem soundtrack verified crisp with zero audio clipping.

---

*Build `STORMWAKE` to look, sound, and feel like an unforgettable modern AAA arcade landmark—blinding sunlight and violent storms, roaring turbines and transforming carbon hulls, towering dynamic wakes and breathtaking vertical plunges, running natively at 60+ FPS right in the browser.*
