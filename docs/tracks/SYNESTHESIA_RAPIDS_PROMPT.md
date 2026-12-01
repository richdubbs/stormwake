# SYNESTHESIA RAPIDS: track brief

The owner supplied this prompt on 2026-11-30 (written with Gemini) as the brief for a new track.
It reads as a standalone WebGL game. In STORMWAKE it is built as a new playable track that uses
this game's engine, boats, controls, modes and HUD. The text below is the brief as supplied.

---

Build a playable, high-speed 3D arcade speedboat racing game in Three.js / WebGL inspired by Hydro Thunder, set on a surreal, music-reactive psychedelic acid-trip track called "SYNESTHESIA RAPIDS."

1. Core Architecture & Performance

* Use Three.js with `EffectComposer` post-processing (`UnrealBloomPass` + a custom full-screen `ShaderPass` for dynamic chromatic aberration, radial speed-warp, subtle kaleidoscope edge-folding, and hue-cycling during boost).
* Target crisp 60fps: use `InstancedMesh` for repeating scenery/equalizer columns, custom GLSL shaders for water/sky/portals, and lightweight procedural geometry so the scene stays fast without heavy external model dependencies.

2. Built-In Audio Engine & Real-Time Music Reactivity (Web Audio API)

* Include a built-in procedural Web Audio psychedelic acid-breakbeat / trance synthesizer (kick, snare, hi-hat, resonant 303 acid bassline, and arpeggiated synth) that starts when the user clicks "RACE", plus an option to drop in a local `.mp3`/`.wav` file or use microphone input.
* Feed audio through an `AnalyserNode` and expose smoothed, normalized uniforms every frame: `uBass` (sub/kick), `uMids` (synths/melody), `uHighs` (hats/snares), `uBeatImpulse` (sharp beat-detection spike), and a 32-band frequency texture/array.
* Drive both visuals and track physics from these audio bands.

3. Spline-Based Impossible Track & Zone Morphing

* Build a dramatic closed-loop 3D spline (`CatmullRomCurve3`) with wide banking turns, steep vertical climbs, huge drops, floating sky-river stretches, and a twisting gravity-defying banked/inverted water-tunnel section.
* Generate a high-resolution ribbon/trough water mesh along the spline with smooth local Up-vectors so the boat can ride banked walls and curved water tubes.
* Divide the loop into 4 distinct visual zones that seamlessly crossfade shader palettes as you cross them (with glowing arcade zone banners):
   1. The Melting Spillway: Swirling tie-dye canyon walls and glowing lotus arches.
   2. The Möbius Rapids: The river detaches into a floating sky-ribbon surrounded by translucent neon wireframe whales/sky-jellyfish pulsing to `uMids`.
   3. The Kaleidoscope Cathedral: Towering instanced equalizer monoliths lining the track whose heights map directly to live FFT frequency bins, plus floating mirror-portals that trigger brief screen-space prism flashes when driven through.
   4. The Ego-Death Superjump: A steep upward light-waterfall launching the boat off a huge ramp through rotating neon mandala rings back down into the start basin.

4. Custom GLSL Trippy Water Shader (The Centerpiece)

* Vertex Shader: Layered Gerstner/simplex waves combined with travelling `uBass`-driven shockwave swells (heavy bass hits physically raise wave ramps across the track) plus a real-time boat wake displacement trail.
* Fragment Shader: Continuously morph the water material across the track between iridescent oil-slick thin-film Fresnel rainbows, liquid mercury, glowing bioluminescent plasma, and translucent neon stained glass. Flash sparkling chromatic caustics and specular ripples on `uHighs` / `uBeatImpulse`.

5. Hydro Thunder Arcade Boat Feel & Boost System

* Build a sleek futuristic hydroplane with responsive arcade controls (`WASD`/Arrows to steer/throttle, `Space`/`Shift` for Hydro Boost, `R` to reset).
* Add punchy water-surface physics: banking into turns, hull pitching over waves, real launch height off ramps and bass swells, air-time hang, and splashdown camera shake + glowing neon spray particles.
* Place classic floating glowing Blue & Red Boost Pods along risky lines and elevated jumps. Activating Hydro Boost widens camera FOV, extends dual rainbow plasma wake ribbons, cranks up bloom + chromatic aberration + kaleidoscope tunnel warp, and pushes the boat to absurd speed.

6. Skybox, Polish & Arcade HUD

* Custom GLSL psychedelic sky dome: warping fractal nebula, spinning starfield trails, and glowing upward-flowing waterfall ribbons in the background.
* Sleek neon arcade HUD: MPH speedometer, segmented Hydro Boost bar, lap counter/timer, live mini audio-spectrum visualizer, mute/upload-track button, and a "Trip Intensity" slider (from "Groovy" to "Full Ego Death").
* Start on an attract-mode camera orbiting the trippy water with a big glowing "DROP IN" button (which unlocks Web Audio cleanly).
