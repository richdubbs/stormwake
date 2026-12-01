import * as THREE from 'three/webgpu';
import {
  createTrackCursor, createTrackSample, MAX_BOATS, type BoatSpec, type BoatState, type HudModel,
} from './types';

export function createBoatState(id: number, spec: BoatSpec): BoatState {
  return {
    id, spec, liveryIndex: 0, pilot: '', isPlayer: id === 0,
    position: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
    velocity: new THREE.Vector3(), angularVelocity: new THREE.Vector3(),
    prevPosition: new THREE.Vector3(), prevQuaternion: new THREE.Quaternion(),
    yaw: 0, pitch: 0, roll: 0, speed: 0, forwardSpeed: 0, steer: 0, throttle: 0,
    airborne: false, airTime: 0, immersion: 1,
    fuel: 0, overdrive: false, hyperSurge: 0, morph: 0, morphVelocity: 0, aegis: false,
    overspeed: false, accelKick: 0,
    rpm: 900, wetness: 0.5, slamEnergy: 0, slipstream: 0, chainWindow: 0, vaultCharge: 0,
    tumble: 0, wallContact: 0, rubberBandKt: 0, stabilityAssist: 0,
    cursor: createTrackCursor(), sample: createTrackSample(), frozen: false, finished: false,
  };
}

export function createHudModel(): HudModel {
  return {
    mode: 'arcade', phase: 'grid', position: 1, racerCount: 1, lap: 1, lapCount: 3, lapTime: 0,
    totalTime: 0, bestLap: 0, checkpointTime: -1, speedKt: 0, baseKt: 140, overdriveKt: 190,
    overspeed: false, fuel: 0, overdrive: false, hyperSurge: 0, rpm01: 0, airborne: false,
    airTime: 0, slipstream: 0, countdown: -1, countdownT: 0, startExpect: 'none',
    startRating: 'none', ringsPassed: 0, ringsTotal: 0, ringCombo: 0, penaltyTime: 0,
    parGold: 0, parSilver: 0, parBronze: 0, playerX: 0, playerZ: 0, playerYaw: 0, mainS: 0,
    rivals: Array.from({ length: MAX_BOATS - 1 }, () => ({
      x: 0, z: 0, color: '#fff', position: 0, active: false,
    })),
    simTime: 0, hazardReadyAt: null,
  };
}
