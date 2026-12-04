/** Uniforms shared by the compute kernels and the particle materials. */
import * as THREE from 'three/webgpu';
import { safeRgbLinear } from '../../core/flashSafety';
import { DEG, saturate } from '../../core/math';
import type { EnvironmentSpec } from '../../core/types';
import {
  COLOR_AMBER, COLOR_FIRE, COLOR_NEUTRAL, COLOR_PICKUP_BLUE, COLOR_PICKUP_CRIMSON, COLOR_PICKUP_GOLD, COLOR_SLOTS,
  COLOR_SPARK, COLOR_WOOD_DUST,
} from './constants';
import { T, type Node } from './tsl';

export const GPU_WAVES = 8;
/** A spray sprite's widest size and longest motion stretch, as shares of its distance from the lens. */
export const SPRAY_CAP = 0.13;
export const SPRAY_STRETCH = 0.075;
/** The particle clock wraps at this many seconds; anything periodic in it must divide it exactly. */
export const CLOCK_PERIOD = 64;

export function createSharedUniforms() {
  const { uniform, uniformArray } = T;
  const waveA = Array.from({ length: GPU_WAVES }, () => new THREE.Vector4(1, 0, 0.1, 1));
  const waveB = Array.from({ length: GPU_WAVES }, () => new THREE.Vector4(0, 0, 0, 0));
  const boatColors = Array.from({ length: COLOR_SLOTS }, () => new THREE.Color('#00e5ff'));
  boatColors[COLOR_SPARK]!.set('#ff8a1e');
  boatColors[COLOR_FIRE]!.set('#ff5a14');
  boatColors[COLOR_WOOD_DUST]!.set('#8a6a46');
  boatColors[COLOR_NEUTRAL]!.set('#ffffff');
  boatColors[COLOR_PICKUP_BLUE]!.set('#00e5ff');
  boatColors[COLOR_PICKUP_CRIMSON]!.set('#ff2a4b');
  boatColors[COLOR_PICKUP_GOLD]!.set('#ffd000');
  boatColors[COLOR_AMBER]!.set('#ff9b26');

  const dt: Node = uniform(1 / 60);
  const time: Node = uniform(0);
  /** Sum of the simulated steps, wrapped. Ages advance on this clock, so clock - age is fixed. */
  const clock: Node = uniform(0);
  const frame: Node = uniform(0, 'uint');
  const wind: Node = uniform(new THREE.Vector3(5, 0, 2));
  const camVel: Node = uniform(new THREE.Vector3());

  const sunDir: Node = uniform(new THREE.Vector3(0.4, 0.5, -0.6).normalize());
  const sunRad: Node = uniform(new THREE.Color(1, 0.86, 0.66));
  const skyRad: Node = uniform(new THREE.Color(0.3, 0.45, 0.62));
  const groundRad: Node = uniform(new THREE.Color(0.1, 0.2, 0.24));
  const foamTint: Node = uniform(new THREE.Color(0.9, 0.95, 1));
  const fogColor: Node = uniform(new THREE.Color('#9ed6ee'));
  const fogRange: Node = uniform(new THREE.Vector2(320, 3200));
  const flash: Node = uniform(0);
  /** The course's factors on airborne water (EnvironmentSpec.sprayVeil): opacity and size, 1 unless a course asks. */
  const sprayOpacity: Node = uniform(1);
  const spraySize: Node = uniform(1);
  /** The rest of EnvironmentSpec.sprayVeil; these values are the shipped look. */
  const sprayNear: Node = uniform(0);
  const sprayCap: Node = uniform(SPRAY_CAP);
  const sprayStretch: Node = uniform(SPRAY_STRETCH);
  const sprayCorridor: Node = uniform(0);

  /** Player boat position and colour slot, so the chase camera can see through the player's own spray. */
  const playerPos: Node = uniform(new THREE.Vector3(0, -1e5, 0));
  const playerSlot: Node = uniform(-1);
  /** 0..1 strength of that see-through; 0 for photo mode and cinematic cameras. */
  const clearing: Node = uniform(1);
  /** The course's own share of the spray's cover, and of the spray cleared off the course ahead (EnvironmentSpec.spray). */
  const cover: Node = uniform(1);
  const courseClearing: Node = uniform(COURSE_CLEARING);

  return {
    dt, time, clock, frame, wind, camVel,
    sunDir, sunRad, skyRad, groundRad, foamTint, fogColor, fogRange, flash,
    sprayOpacity, spraySize, sprayNear, sprayCap, sprayStretch, sprayCorridor,
    playerPos, playerSlot, clearing, cover, courseClearing,
    waveData: { a: waveA, b: waveB },
    waveA: uniformArray(waveA, 'vec4') as Node,
    waveB: uniformArray(waveB, 'vec4') as Node,
    boatColorData: boatColors,
    boatColors: uniformArray(boatColors, 'color') as Node,
  };
}

export type SharedUniforms = ReturnType<typeof createSharedUniforms>;

/** How much spray is thinned over the course ahead in the chase view (0 = not at all). */
export const COURSE_CLEARING = 0.62;

/** How far the course neon is pushed away from grey, relative to the course foam colour. */
export const NEON_CHROMA_GAIN = 3;

/** Radiance gain of the particles from daylight (dusk 0) to storm twilight (dusk 1). */
export const lightMatch = (dusk: number): number => 1.55 - 0.43 * dusk;

/** Lighting inputs, kept on the CPU so partial updates (sun only, flash only) compose. */
export class LightingState {
  private readonly sunColor = new THREE.Color('#fff0d4');
  private sunIntensity = 4.2;
  private readonly ambient = new THREE.Color('#a9d4f5');
  private ambientIntensity = 0.9;
  private scale = 1;
  /** The course's share of the light on its particles (EnvironmentSpec.spray.light). */
  private courseLight = 1;
  /** The course foam colour as given; null until one is set. */
  private foam: THREE.Color | null = null;
  private foamSaturation = 0;
  /** The course's own sun colour for particles (EnvironmentSpec.particleLight); null: the scene's. */
  private sunOverride: THREE.Color | null = null;

  constructor(private readonly u: SharedUniforms) {
    this.apply();
  }

  setSun(direction: THREE.Vector3, color: THREE.Color, intensity: number): void {
    (this.u.sunDir.value as THREE.Vector3).copy(direction).normalize();
    this.sunColor.copy(this.sunOverride ?? color);
    this.sunIntensity = intensity;
    this.apply();
  }

  setAmbient(color: THREE.Color | string, intensity: number): void {
    this.ambient.set(color);
    this.ambientIntensity = intensity;
    this.apply();
  }

  setFog(color: THREE.Color | string, near: number, far: number): void {
    (this.u.fogColor.value as THREE.Color).set(color);
    (this.u.fogRange.value as THREE.Vector2).set(near, Math.max(near + 1, far));
  }

  /** Overall multiplier on the sun and sky the particles receive, for matching a scene's lighting. */
  setLightScale(scale: number): void {
    this.scale = Math.max(0, scale);
    this.apply();
  }

  setFlash(intensity: number): void {
    this.u.flash.value = Math.max(0, intensity);
  }

  setFoamTint(color: THREE.Color | string): void {
    (this.foam ??= new THREE.Color()).set(color);
    this.applyFoam();
  }

  /** 0 (default) keeps the shipped clamp; 1 lets the spray take the course colour at full neon chroma. */
  setSpraySaturation(amount: number): void {
    this.foamSaturation = Number.isFinite(amount) ? saturate(amount) : 0;
    this.applyFoam();
  }

  private applyFoam(): void {
    const foam = this.foam;
    if (!foam) return;
    const tint = this.u.foamTint.value as THREE.Color;
    // Keep the tint subtle: spray is white water, not paint.
    tint.r = 0.55 + 0.45 * foam.r;
    tint.g = 0.55 + 0.45 * foam.g;
    tint.b = 0.55 + 0.45 * foam.b;
    const k = this.foamSaturation;
    if (k <= 0) return;
    // The neon: brightest channel kept at full, the others pushed away from it, then the red clamp.
    const top = Math.max(foam.r, foam.g, foam.b, 1e-4);
    const push = (c: number): number => Math.max(0, 1 - NEON_CHROMA_GAIN * (1 - c / top));
    const neon = safeRgbLinear({ r: push(foam.r), g: push(foam.g), b: push(foam.b) }, { r: 0, g: 0, b: 0 });
    tint.r += (neon.r - tint.r) * k;
    tint.g += (neon.g - tint.g) * k;
    tint.b += (neon.b - tint.b) * k;
  }

  /** Sun direction follows the three.js SkyMesh convention (elevation above horizon, azimuth). */
  setEnvironment(env: EnvironmentSpec): void {
    const phi = (90 - env.sunElevationDeg) * DEG;
    const theta = env.sunAzimuthDeg * DEG;
    (this.u.sunDir.value as THREE.Vector3).setFromSphericalCoords(1, phi, theta);
    this.sunOverride = env.particleLight ? new THREE.Color(env.particleLight.sun) : null;
    this.u.sprayOpacity.value = saturate(env.sprayVeil?.opacity ?? 1);
    this.u.spraySize.value = saturate(env.sprayVeil?.size ?? 1);
    this.u.sprayNear.value = Math.max(0, env.sprayVeil?.nearM ?? 0);
    this.u.sprayCap.value = Math.max(0.01, env.sprayVeil?.cap ?? SPRAY_CAP);
    this.u.sprayStretch.value = Math.max(0.005, env.sprayVeil?.stretch ?? SPRAY_STRETCH);
    this.u.sprayCorridor.value = saturate(env.sprayVeil?.corridor ?? 0);
    this.sunColor.set(env.particleLight?.sun ?? env.sunColor);
    this.sunIntensity = env.sunIntensity;
    this.ambient.set(env.particleLight?.ambient ?? env.ambientColor);
    this.ambientIntensity = env.ambientIntensity;
    this.setFog(env.fogColor, env.fogNear, env.fogFar);
    this.courseLight = Math.max(0, env.spray?.light ?? 1);
    this.u.cover.value = saturate(env.spray?.cover ?? 1);
    this.u.courseClearing.value = saturate(env.spray?.clearing ?? COURSE_CLEARING);
    this.apply();
  }

  private apply(): void {
    // 0 in daylight, 1 in storm twilight.
    const dusk = 1 - saturate((this.sunIntensity - 0.9) / 2.4);
    // White water is the brightest thing on the sea even under heavy cloud, so lift it at dusk,
    // but not so far that it seems to glow.
    const lift = 1 + dusk * 0.9;
    // Calibrated inside the game's pipeline (full-strength sun, physical sky, AgX), where sunlit white
    // water has to hold its own against the sky and a white hull. The storm needs far less help.
    const match = lightMatch(dusk) * this.scale * this.courseLight;
    const sun = this.u.sunRad.value as THREE.Color;
    sun.copy(this.sunColor).multiplyScalar(this.sunIntensity * 0.215 * lift * match);
    const sky = this.u.skyRad.value as THREE.Color;
    sky.copy(this.ambient).multiplyScalar(this.ambientIntensity * 0.68 * lift * match);
    // A neutral floor keeps storm spray grey-white instead of navy.
    sky.r += 0.06 * dusk * this.scale * this.courseLight;
    sky.g += 0.07 * dusk * this.scale * this.courseLight;
    sky.b += 0.08 * dusk * this.scale * this.courseLight;
    const ground = this.u.groundRad.value as THREE.Color;
    ground.setRGB(sky.r * 0.34, sky.g * 0.48, sky.b * 0.52);
  }
}
