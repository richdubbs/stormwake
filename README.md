# STORMWAKE

**AAA Browser-Playable Arcade Transforming-Powerboat Racing — Master Specification & Build Prompt**

This repository contains the complete, production-grade design and WebGPU / Three.js technical implementation prompt for **`STORMWAKE`**: [`STORMWAKE_PROMPT.md`](./STORMWAKE_PROMPT.md).

## Overview

- **Target Stack:** TypeScript (Strict), Vite, Three.js (`three/webgpu` & `three/tsl`), WGSL Compute Shaders, Web Audio API (`AudioWorklet`), Gamepad API.
- **Core Visual Architecture:** 3-cascade Stockham FFT spectral ocean compute, 512×512 toroidal Shallow Water Equation (SWE) live boat wakes, Beer-Lambert volumetric water optics, chromatic refraction, wave-crest subsurface scattering, dual-layer Voronoi caustics, half-res SSR & GTAO, Cascaded Shadow Maps, 100k+ GPU spray/rooster-tail particles, and screen-space gravity-dripping camera lens water droplets.
- **Watercraft Roster:** 9 procedurally lofted, mechanically transforming watercraft across Novice, Pro, and Expert classes (`Valkyrie GT`, `Ironclad Mk-IV`, `Sunrunner`, `Barracuda X`, `Trident Zero`, `Corsair V12`, `Spectre Apex`, `Kraken-9`, and unlockable `Apex Phantom`).
- **Track Scope (5 Designed / 2 Playable Built):**
  1. **Solaris Cove** *(Playable Build — Sun-Drenched Aegean Archipelago & Sunken Colonnade)*
  2. **Ironvale Spillway** *(Playable Build — Storm-Lashed Megastructure Hydroelectric Dam & Flooded Canyon)*
  3. **Frostmaw Fjord** *(Designed Blueprint — Locked Phase II UI Showcase)*
  4. **Kowloon Deluge** *(Designed Blueprint — Locked Phase II UI Showcase)*
  5. **Caldera Abyss** *(Designed Blueprint — Locked Phase II UI Showcase)*

## Usage

Read or feed [`STORMWAKE_PROMPT.md`](./STORMWAKE_PROMPT.md) directly into an engineering workflow or autonomous coding agent to build the playable game.
