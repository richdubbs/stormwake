/**
 * The stand-in course of the DMT preview: sky dome, mock water, canyon walls, arches, floating creatures and
 * boats with wake ribbons, every surface painted by the library. It is a test stage, not the game's course.
 */
import * as THREE from 'three/webgpu';
import { T, type Node } from '../src/rendering/vfx/tsl';
import type { DmtDetail } from '../src/rendering/trip/dmt/core';
import { dmtDisplayNode, dmtJewelNode } from '../src/rendering/trip/dmt/palette';
import { dmtUVNode, dmtWakeNode, dmtWorldNode } from '../src/rendering/trip/dmt/mapping';
import type { DmtPatternId } from '../src/rendering/trip/dmt/patterns';
import { dmtSkyNode } from '../src/rendering/trip/dmt/sky';
import { dmtWaterHeightNode, dmtWaterNode } from '../src/rendering/trip/dmt/water';
import type { DmtUniforms } from '../src/rendering/trip/dmt/uniforms';

const COURSE_PERIOD = 760;
const HALF_WIDTH = 27;

/** Centre line of the stand-in course. */
export function courseX(z: number): number {
  return 30 * Math.sin((z * Math.PI * 2) / COURSE_PERIOD);
}

export interface DmtCourse {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sky: THREE.Mesh;
  water: THREE.Mesh;
  /** Everything that is not sky or water. */
  props: THREE.Group;
  /** Move the camera and boats to distance `travel` m and apply geometry pulses. */
  update(travel: number, pulse: number, time: number): void;
  /** Screen point (0..1, y up) of the course far ahead. */
  vanishing(): THREE.Vector2;
}

function surfaceMaterial(color: () => Node, side: THREE.Side = THREE.FrontSide): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial();
  material.fragmentNode = T.Fn(() => T.vec4(color(), 1))();
  material.side = side;
  return material;
}

/** Distance haze in a slowly turning jewel colour, so far geometry sinks into the trip rather than into grey. */
function haze(u: DmtUniforms, color: Node, start: number, end: number): Node {
  const distance = T.length(T.positionWorld.sub(T.cameraPosition));
  const tint = dmtJewelNode(u.hue.add(0.2).add(distance.mul(0.0009))).mul(0.1);
  return T.mix(color, tint, T.smoothstep(start, end, distance).mul(0.85));
}

function wallGeometry(side: number): THREE.BufferGeometry {
  const rows = 640;
  const columns = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const z = 80 - r * 3;
    for (let c = 0; c <= columns; c++) {
      const h = c / columns;
      const bulge = Math.sin(h * Math.PI) * 2.2 + Math.sin(z * 0.045 + h * 4) * 2.4;
      const x = courseX(z) + side * (HALF_WIDTH + h * h * 9 + bulge);
      positions.push(x, h * (15 + 5 * Math.sin(z * 0.021 + side)) - 0.6, z);
      uvs.push(r * 0.2, h);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      const i = r * (columns + 1) + c;
      index.push(i, i + columns + 1, i + 1, i + 1, i + columns + 1, i + columns + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

function hullGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-1.25, -2.1);
  shape.lineTo(1.25, -2.1);
  shape.lineTo(1.05, 0.9);
  shape.quadraticCurveTo(0.6, 2.7, 0, 3.4);
  shape.quadraticCurveTo(-0.6, 2.7, -1.05, 0.9);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.55, bevelEnabled: true, bevelSize: 0.18, bevelThickness: 0.18, bevelSegments: 2,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();
  return geometry;
}

export function buildCourse(u: DmtUniforms, detail: DmtDetail): DmtCourse {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.3, 3000);
  const props = new THREE.Group();
  scene.add(props);

  // ── sky ──
  const axis = T.uniform(new THREE.Vector3(0, 0.3, -1));
  const skyMaterial = surfaceMaterial(() => {
    const dir = T.normalize(T.positionWorld.sub(T.cameraPosition));
    const sky = dmtSkyNode({ uniforms: u, dir, axis, detail });
    return sky.color.mul(0.92).add(sky.glow.mul(0.12));
  }, THREE.BackSide);
  skyMaterial.depthWrite = false;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1400, 48, 24), skyMaterial);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  // ── water ──
  const boatAt = T.uniform(new THREE.Vector2(0, 0));
  const waterGeometry = new THREE.PlaneGeometry(520, 1100, 260, 550);
  waterGeometry.rotateX(-Math.PI / 2);
  const waterMaterial = new THREE.MeshBasicNodeMaterial();
  waterMaterial.positionNode = T.Fn(() => {
    const world = T.modelWorldMatrix.mul(T.vec4(T.positionLocal, 1)).xyz;
    const fade = T.smoothstep(260, 60, T.length(world.xz.sub(T.cameraPosition.xz)));
    return T.positionLocal.add(T.vec3(0, dmtWaterHeightNode(world.xz, u).mul(fade).mul(1.6), 0));
  })();
  waterMaterial.fragmentNode = T.Fn(() => {
    const position = T.positionWorld.toVar();
    // the wake behind the player excites the water
    const back = position.z.sub(boatAt.y).toVar();
    const lateral = position.x.sub(boatAt.x).toVar();
    const spread = T.max(back.mul(0.2).add(1.6), 0.5);
    const excite = T.smoothstep(1, 0.2, T.abs(T.abs(lateral).sub(spread.mul(0.7))).div(spread.mul(0.55)))
      .mul(T.smoothstep(0, 4, back)).mul(T.smoothstep(46, 12, back));
    const water = dmtWaterNode({ uniforms: u, xz: position.xz, excite, detail });
    const N = water.normal.toVar();
    const V = T.normalize(T.cameraPosition.sub(position));
    const facing = T.max(T.dot(N, V), 0);
    const fresnel = T.min(T.pow(T.float(1).sub(facing), 5).mul(0.9).add(0.03), 0.32).toVar();
    // a cheap stand-in for the environment reflection: jewel bands of the reflected ray
    const R = T.reflect(V.negate(), N);
    const band = T.fract(R.y.mul(6).add(T.atan(R.x, R.z.negate()).mul(1.4)).sub(u.a.x.mul(0.2)));
    const mirror = dmtJewelNode(u.hue.add(R.y.mul(1.2)).add(T.atan(R.x, R.z.negate()).mul(0.16)))
      .mul(T.smoothstep(0.35, 0.95, T.abs(band.sub(0.5)).mul(2)).mul(0.85).add(0.12));
    const sun = T.pow(T.max(T.dot(R, T.normalize(T.vec3(0.1, 0.32, -1))), 0), 320).mul(0.35);
    const color = water.color.add(water.glow.mul(0.12)).mul(T.float(1).sub(fresnel.mul(0.55)))
      .add(mirror.mul(fresnel.mul(0.8))).add(mirror.add(0.4).mul(sun));
    return T.vec4(haze(u, color, 170, 520), 1);
  })();
  const water = new THREE.Mesh(waterGeometry, waterMaterial);
  water.frustumCulled = false;
  scene.add(water);

  // ── canyon walls: world space, a different geometry on each side ──
  const wallPatterns: [number, DmtPatternId, DmtPatternId, number][] = [
    [-1, 'girih', 'eyes', 4.6],
    [1, 'lattice', 'entity', 4.6],
  ];
  for (const [side, tiling, faces, metres] of wallPatterns) {
    const material = surfaceMaterial(() => {
      const tiles = dmtWorldNode(tiling, u, { metres, detail, hueOffset: side * 0.18 });
      // every so often a stretch of wall opens into watching faces
      const station = T.fract(T.positionWorld.z.div(150).add(side > 0 ? 0.35 : 0));
      const portrait = T.smoothstep(0.62, 0.64, station).mul(T.smoothstep(0.97, 0.95, station));
      const picture = dmtWorldNode(faces, u, { metres: metres * 1.25, detail, hueOffset: 0.4 });
      const color = T.mix(tiles.color.add(tiles.glow.mul(0.14)), picture.color.add(picture.glow.mul(0.14)), portrait);
      return haze(u, color, 190, 640);
    }, THREE.DoubleSide);
    const wall = new THREE.Mesh(wallGeometry(side), material);
    wall.frustumCulled = false;
    props.add(wall);

    // a line of light along the top of each wall
    const points: THREE.Vector3[] = [];
    for (let z = 80; z > -1840; z -= 12) {
      const top = 15 + 5 * Math.sin(z * 0.021 + side) - 0.6;
      points.push(new THREE.Vector3(courseX(z) + side * (HALF_WIDTH + 9 + Math.sin(z * 0.045 + 4) * 2.4), top, z));
    }
    const rail = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 900, 0.35, 6),
      surfaceMaterial(() => dmtJewelNode(u.hue.add(T.positionWorld.z.mul(0.004)).add(side * 0.25))
        .mul(u.c.x.mul(2.2).add(1.1))),
    );
    rail.frustumCulled = false;
    props.add(rail);
  }

  // ── arches: UV mapped, swelling on every beat ──
  const archPatterns: DmtPatternId[] = ['eyes', 'mandala', 'truchet', 'phyllotaxis', 'fractal', 'cymatics'];
  const arches: THREE.Mesh[] = [];
  const archGeometry = new THREE.TorusGeometry(HALF_WIDTH + 1, 2.6, 28, 180, Math.PI);
  const archMaterials = archPatterns.map((id, i) => surfaceMaterial(() => {
    const arc = Math.PI * (HALF_WIDTH + 1);
    const round = Math.PI * 2 * 2.6;
    const tiles = 3;
    const coords = T.uv().mul(T.vec2((arc / round) * tiles, tiles)).add(T.vec2(u.a.x.mul(0.15), 0.5));
    const radial = id === 'mandala' || id === 'phyllotaxis' || id === 'fractal';
    // a radial pattern repeats as a chain of blooms along the arch
    const uvNode = radial
      ? T.vec2(T.mod(coords.x, 2.4).sub(1.2), T.abs(T.mod(coords.y, 3).sub(1.5)).sub(0.2))
      : coords;
    const paint = dmtUVNode(id, uvNode, u, { detail, hueOffset: i * 0.17, scale: 1 });
    return haze(u, paint.color.add(paint.glow.mul(0.2)), 220, 660);
  }));
  for (let i = 0; i < 18; i++) {
    const z = -46 - i * 78;
    const arch = new THREE.Mesh(archGeometry, archMaterials[i % archMaterials.length]!);
    arch.position.set(courseX(z), 0, z);
    arch.rotation.y = Math.atan((courseX(z - 1) - courseX(z + 1)) / 2);
    arch.frustumCulled = false;
    arches.push(arch);
    props.add(arch);
  }

  // ── creatures floating beside the course ──
  const creatures: THREE.Mesh[] = [];
  const creatureKinds: [THREE.BufferGeometry, DmtPatternId, number][] = [
    [new THREE.SphereGeometry(7, 64, 32, 0, Math.PI * 2, 0, Math.PI * 0.62), 'phyllotaxis', 2.6],
    [new THREE.TorusKnotGeometry(5.5, 1.7, 220, 32), 'quasicrystal', 2.2],
    [new THREE.IcosahedronGeometry(6.5, 6), 'entity', 4.6],
  ];
  for (let i = 0; i < 9; i++) {
    const [geometry, id, metres] = creatureKinds[i % 3]!;
    const material = surfaceMaterial(() => {
      const paint = dmtWorldNode(id, u, {
        metres, detail, hueOffset: i * 0.11, position: T.positionLocal, normal: T.normalLocal,
      });
      const V = T.normalize(T.cameraPosition.sub(T.positionWorld));
      const rim = T.pow(T.float(1).sub(T.abs(T.dot(T.normalWorld, V))), 2.5);
      return haze(u, paint.color.add(paint.glow.mul(0.2)).add(dmtJewelNode(u.hue.add(0.5)).mul(rim.mul(1.6))), 220, 620);
    }, THREE.DoubleSide);
    const creature = new THREE.Mesh(geometry, material);
    const z = -92 - i * 96;
    const side = i % 2 === 0 ? 1 : -1;
    creature.position.set(courseX(z) + side * (HALF_WIDTH - 5), 21 + (i % 3) * 4, z);
    creature.frustumCulled = false;
    creatures.push(creature);
    props.add(creature);
  }

  // ── boats and their wakes ──
  const hull = hullGeometry();
  const boats: THREE.Group[] = [];
  const boatSpecs: [number, number, number, DmtPatternId, DmtPatternId][] = [
    [0, 10.5, 0, 'truchet', 'lattice'],
    [-8, 30, 0.33, 'girih', 'mandala'],
    [7, 55, 0.66, 'eyes', 'quasicrystal'],
  ];
  const wakeLength = 40;
  for (const [, , tone, skin, wakePattern] of boatSpecs) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(hull, surfaceMaterial(() => {
      const paint = dmtWorldNode(skin, u, {
        metres: 1.5, detail, hueOffset: tone, position: T.positionLocal, normal: T.normalLocal,
      });
      const V = T.normalize(T.cameraPosition.sub(T.positionWorld));
      const rim = T.pow(T.float(1).sub(T.abs(T.dot(T.normalWorld, V))), 3);
      const light = T.normalWorld.y.mul(0.4).add(0.68);
      return paint.color.mul(light).add(dmtJewelNode(u.hue.add(tone + 0.5)).mul(rim.mul(1.8)));
    }));
    body.position.y = 0.45;
    group.add(body);
    const canopy = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.5),
      surfaceMaterial(() => T.vec3(0.01, 0.0, 0.03).add(dmtJewelNode(T.normalWorld.y.mul(0.7).add(u.hue).add(tone))
        .mul(T.pow(T.float(1).sub(T.max(T.normalWorld.y, 0)), 2).mul(1.4)))),
    );
    canopy.position.set(0, 1.2, 0.2);
    canopy.scale.set(1, 0.8, 1.9);
    group.add(canopy);

    const ribbon = new THREE.PlaneGeometry(1, wakeLength, 24, 80);
    ribbon.rotateX(-Math.PI / 2);
    const p = ribbon.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const back = p.getZ(i) + wakeLength / 2;
      p.setX(i, p.getX(i) * (2.6 + back * 0.2));
      p.setZ(i, back + 2.1);
    }
    const wakeMaterial = new THREE.MeshBasicNodeMaterial();
    wakeMaterial.transparent = true;
    wakeMaterial.depthWrite = false;
    wakeMaterial.positionNode = T.Fn(() => {
      const world = T.modelWorldMatrix.mul(T.vec4(T.positionLocal, 1)).xyz;
      return T.positionLocal.add(T.vec3(0, dmtWaterHeightNode(world.xz, u).mul(1.6).add(0.16), 0));
    })();
    wakeMaterial.fragmentNode = T.Fn(() => {
      const across = T.uv().x;
      const along = T.float(1).sub(T.uv().y).oneMinus().mul(wakeLength);
      const width = along.mul(0.2).add(2.6);
      const wake = dmtWakeNode(wakePattern, across, along, u, { width: 4.4, detail, hueOffset: tone });
      // two bright arms with a thinner, translucent middle
      const arms = T.smoothstep(0.02, 0.2, T.abs(across.sub(0.5))).mul(0.45).add(0.55);
      const alpha = wake.edge.mul(arms).mul(T.smoothstep(wakeLength, 6, along)).mul(T.smoothstep(0, 1.2, along))
        .mul(T.smoothstep(0.1, 2, width));
      return T.vec4(wake.color.mul(1.15).add(wake.glow.mul(0.35)), alpha.mul(0.95));
    })();
    const wake = new THREE.Mesh(ribbon, wakeMaterial);
    wake.renderOrder = 2;
    wake.frustumCulled = false;
    group.add(wake);
    boats.push(group);
    props.add(group);
  }

  const far = new THREE.Vector3();
  const centre = new THREE.Vector2(0.5, 0.5);
  return {
    scene, camera, sky, water, props,
    update(travel, pulse, time) {
      const z = -(travel % COURSE_PERIOD);
      const heading = (courseX(z - 24) - courseX(z)) / 24;
      camera.position.set(courseX(z) - heading * 2, 4.6 + Math.sin(time * 2.1) * 0.18, z + 1);
      camera.lookAt(courseX(z - 34), 3.4, z - 34);
      camera.rotateZ(Math.sin(time * 0.7) * 0.025 - heading * 0.12);
      camera.updateMatrixWorld();
      sky.position.copy(camera.position);
      water.position.set(Math.round(camera.position.x / 2) * 2, 0, Math.round((z - 470) / 2) * 2);
      boats.forEach((boat, i) => {
        const [lane, ahead, tone] = boatSpecs[i]!;
        const bz = z - ahead - Math.sin(time * 0.6 + tone * 9) * 2.2;
        const bx = courseX(bz) + lane + Math.sin(time * 0.9 + tone * 7) * 1.6;
        boat.position.set(bx, 0.12 + Math.sin(time * 5.3 + i) * 0.06, bz);
        boat.rotation.set(0, Math.atan((courseX(bz + 2) - courseX(bz - 2)) / 4), Math.sin(time * 0.9 + tone * 7) * -0.08);
        if (i === 0) boatAt.value.set(bx, bz);
      });
      // geometry pulses with the beat
      for (const arch of arches) arch.scale.setScalar(1 + pulse * 0.045);
      creatures.forEach((creature, i) => {
        creature.scale.setScalar(1 + pulse * 0.13);
        creature.rotation.set(Math.sin(time * 0.3 + i) * 0.5, time * 0.22 + i, 0);
      });
      const aheadZ = z - 260;
      (axis.value as THREE.Vector3).set((courseX(aheadZ) - camera.position.x) / 260, 0.27, -1).normalize();
    },
    vanishing() {
      const z = camera.position.z - 120;
      far.set(courseX(z), 3, z).project(camera);
      return centre.set(far.x * 0.5 + 0.5, far.y * 0.5 + 0.5);
    },
  };
}

/** Show a linear HDR texture through the DMT tone curve. */
export function displayQuad(texture: THREE.Texture): THREE.QuadMesh {
  const material = new THREE.NodeMaterial();
  material.fragmentNode = T.vec4(dmtDisplayNode(T.texture(texture, T.uv()).rgb), 1);
  material.depthTest = false;
  material.depthWrite = false;
  return new THREE.QuadMesh(material);
}
