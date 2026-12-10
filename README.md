# STORMWAKE

Arcade racing in powerboats that change shape. This page describes version 0.7.0.

## Play in your browser

**https://stormwake.digidice.net/**

The web version is single-player. It cannot host or join an online race. Use Chrome or Edge on a computer. It now also
has touch controls for phones; they have been tried only on an emulated phone, never a real one. See
[`docs/phone.md`](./docs/phone.md).

## Play online with friends

Online play needs the **downloaded Windows zip** (`STORMWAKE-v0.7.0-<build>-windows.zip`). You can also play alone
with it.

- Every player needs the same zip.
- Only the host needs Node.js (version 22 or newer). Friends do not need it. If the host uses a VPN such as Tailscale,
  friends need that VPN too.
- Online play is Arcade Race only, on any of the five open courses, 1 to 5 laps. Up to 8 people can race. Computer boats
  fill the other places in a 12-boat field.
- To play over the internet, the host usually forwards TCP port 24565 on their router, or both players use a VPN.
- The steps are in `README.txt` inside the zip. Read its SAFETY part before you host.

### Quick race (new in 0.3.0, needs a lobby server)

Quick race puts everyone on the multiplayer screen into a shared room, with no join code. When two or more players in a
room are all ready, it races on a random course. A room holds 12 players, and computer boats fill the other places.

It needs a **lobby server**, and **none exists yet**: the game's built-in lobby address is empty. Someone has to run
one and, for players on the website, give it a `wss://` address. See [`docs/LOBBY.md`](./docs/LOBBY.md). It has been
tried only with headless browsers and a server on one PC.

## What is in the game

### Six courses

- **Solaris Cove:** sunny Greek-island waters with a sunken colonnade.
- **Ironvale Spillway:** a storm-lashed hydroelectric dam and a flooded canyon.
- **Frostmaw Fjord** (new in 0.4.0): a glacier fjord under the aurora, with an icebreaker and a calving glacier.
- **Kowloon Deluge** (new in 0.4.0): a flooded neon city in a night typhoon, with a monorail collapse.
- **Caldera Abyss** (new in 0.4.0): a volcanic sea basin with geysers, a rig collapse and a leap over magma falls.
- **Synesthesia Rapids** (**closed for now:** its card is on the course select, but it cannot be raced): a
  psychedelic theme-park ride that reacts to the music, with nine hidden routes.

The three newest courses each have five hidden routes. They have been checked by automated tests and computer drivers,
with very little hands-on play.

### Four modes

- **Arcade Race:** you against 11 computer boats over 3 laps, with a checkpoint clock.
- **Ring Slalom:** a one-lap solo time trial through rings. Each ring you miss adds 2.5 seconds.
- **Hazard Gauntlet:** a one-lap solo time trial past mines, fuel drums and drifting debris.
- **Championship:** a fixed tour of 5, 7 or 9 events, depending on your boat class, on the five courses other than
  Synesthesia Rapids.

Arcade Race, Ring Slalom and Hazard Gauntlet work on all five open courses.

### Ten boats

There are Novice, Pro and Expert boats. The newest, the Manta (Pro), is open from the start: a wide manta-ray hull
whose wingtips fold up into twin fins in Overdrive. Computer rivals do not drive it. To unlock the Apex Phantom, win the
Pro or Expert Championship.

### Graphics switch: HIGH PERFORMANCE / HIGH QUALITY

The game starts on **HIGH PERFORMANCE** every time you open it. (A Low or Medium choice made in Settings is kept.)
To switch, click the control or press **G** on the title, course, boat or pause screen. HIGH QUALITY asks much more of
your graphics card. It needs WebGPU; without it, the game runs as High Performance.

## Not tested yet

- **Online play on two real PCs.** It has not been tried on a home network, over the internet or over a VPN.
- **A gamepad.** The game has gamepad controls, but they have not been tried with a real gamepad.

---

## For developers

You need Node.js 22 or newer (`npm run package:win` needs 22.2 or newer).

```
npm ci
npm run dev                 # the game, with live reload
npm run build               # type check, then the web build in dist/
npm test
npm run typecheck           # game, tests and dev pages
npm run typecheck:server    # multiplayer host server
npm run build:server        # host server in dist-server/
npm run package:win         # Windows zip in release/
npm run mp:smoke            # two players on one PC; first run: npx vite build, npm run build:server
```

A push to `main` builds the web version and publishes it (`.github/workflows/publish.yml`).

- **Stack:** TypeScript (strict), Vite, Three.js (`three/webgpu` and `three/tsl`) with a WebGL2 fallback, GPU compute
  written in TSL, Web Audio (including `AudioWorklet`) and the Gamepad API. The multiplayer host server runs on Node.js
  and uses `ws`.
- **Water and rendering:** a spectral FFT ocean, a boat-centred shallow-water simulation for wakes, absorption,
  refraction, caustics, screen-space reflections and ambient occlusion, cascaded shadow maps, GPU spray particles and
  water droplets on the camera lens. The graphics presets differ in how much of this they use. For example, the ocean
  has 3 cascades and the wake grid is 512×512 on High and above, and the spray budget passes 100,000 particles only
  on Ultra and HIGH QUALITY.
- **Boats:** Valkyrie GT, Ironclad Mk-IV and Sunrunner (Novice); Barracuda X, Trident Zero, Corsair V12 and the Manta
  (Pro); Spectre Apex, Kraken-9 and the unlockable Apex Phantom (Expert). The Manta is modelled in Blender
  (`dev/blender/`) and packed into the game with `dev/boats-bake.mjs`.
- [`STORMWAKE_PROMPT.md`](./STORMWAKE_PROMPT.md): the original design and build specification. It designs five
  courses; Synesthesia Rapids is a bonus beyond them.
- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md): how the first build was split into modules, and what each one
  exports.
- [`docs/MULTIPLAYER.md`](./docs/MULTIPLAYER.md): building the zip, hosting, networking and the two-PC checklist.
- [`docs/LOBBY.md`](./docs/LOBBY.md): running a Quick race lobby server.
- [`docs/tracks/`](./docs/tracks/): course notes.
