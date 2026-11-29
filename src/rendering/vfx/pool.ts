/**
 * One particle pool: four vec4 storage buffers (the WebGL2 transform-feedback limit) and the
 * compute kernel that spawns and integrates them.
 *
 *   posAge    xyz position (world), w age s
 *   velSeed   xyz velocity m/s,     w random seed 0..1
 *   meta      x lifetime s (0 = dead), y size m, z kind + 16*colourSlot,
 *             w glow (spray/mist/glow) or spin angle (debris)
 *   floorBuf  water plane under the particle: x + y*X + z*Z + w*swell(X,Z)
 */
import * as THREE from 'three/webgpu';
import { COMMAND_VEC4S, KIND_PHYSICS, MAX_COMMANDS, Shape, SprayKind, DebrisKind, GlowKind, type PoolName } from './constants';
import { CommandBuffer } from './commands';
import { T, type Node } from './tsl';
import { GPU_WAVES, type SharedUniforms } from './uniforms';

/** Fraction of landing spray that stays on the surface as a foam splat. */
const FOAM_FRACTION = 0.11;
export const FOAM_MAX_LIFE = 2.3;

export interface ParticlePool {
  readonly name: PoolName;
  readonly count: number;
  readonly posAge: Node;
  readonly velSeed: Node;
  readonly meta: Node;
  readonly floorBuf: Node;
  readonly commands: CommandBuffer;
  readonly uStart: Node;
  readonly uTotal: Node;
  readonly uCommandCount: Node;
  readonly kernel: Node;
  dispose(): void;
}

/** Height of the Gerstner swell above the base surface; mirrors WaterField (one inversion step). */
function swellNode(u: SharedUniforms, px: Node, pz: Node, scale: Node): Node {
  const { Fn, Loop, float, sin, cos } = T;
  return Fn(() => {
    const dx = float(0).toVar();
    const dz = float(0).toVar();
    Loop(GPU_WAVES, ({ i }: { i: Node }) => {
      const a = u.waveA.element(i);
      const b = u.waveB.element(i);
      const theta = a.z.mul(a.x.mul(px).add(a.y.mul(pz))).sub(a.w.mul(u.time)).add(b.z);
      const push = b.y.mul(b.x).mul(scale).mul(sin(theta));
      dx.subAssign(push.mul(a.x));
      dz.subAssign(push.mul(a.y));
    });
    const x0 = px.sub(dx).toVar();
    const z0 = pz.sub(dz).toVar();
    const height = float(0).toVar();
    Loop(GPU_WAVES, ({ i }: { i: Node }) => {
      const a = u.waveA.element(i);
      const b = u.waveB.element(i);
      const theta = a.z.mul(a.x.mul(x0).add(a.y.mul(z0))).sub(a.w.mul(u.time)).add(b.z);
      height.addAssign(b.x.mul(scale).mul(cos(theta)));
    });
    return height;
  })();
}

interface KernelInputs {
  name: PoolName;
  count: number;
  posAge: Node;
  velSeed: Node;
  meta: Node;
  floorBuf: Node;
  commandArray: Node;
  uStart: Node;
  uTotal: Node;
  uCommandCount: Node;
  physics: Node;
  u: SharedUniforms;
}

function buildKernel(k: KernelInputs): Node {
  const {
    Fn, If, Loop, Break, instanceIndex, uint, int, float, vec3, vec4, mix, sin, cos, abs, sqrt, pow, exp,
    floor, fract, max, normalize, hash,
  } = T;
  const { u } = k;

  const unitVector = (r1: Node, r2: Node): Node => {
    const z = r1.mul(2).sub(1);
    const phi = r2.mul(Math.PI * 2);
    const r = sqrt(max(float(1).sub(z.mul(z)), 0));
    return vec3(r.mul(cos(phi)), z, r.mul(sin(phi)));
  };

  const main = Fn(() => {
    const i = instanceIndex;
    const aRef = k.posAge.element(i);
    const bRef = k.velSeed.element(i);
    const cRef = k.meta.element(i);
    const dRef = k.floorBuf.element(i);
    // Work on copies and write once: transform feedback has no read-after-write.
    const a = vec4(aRef).toVar();
    const b = vec4(bRef).toVar();
    const c = vec4(cRef).toVar();
    const d = vec4(dRef).toVar();

    const rel = i.add(uint(k.count)).sub(k.uStart).mod(uint(k.count)).toVar();

    If(rel.lessThan(k.uTotal), () => {
      // ───────────── spawn ─────────────
      const relF = float(rel).toVar();
      const found = int(0).toVar();
      Loop(k.uCommandCount, ({ i: n }: { i: Node }) => {
        If(relF.lessThan(k.commandArray.element(n.mul(COMMAND_VEC4S)).w), () => {
          found.assign(n);
          Break();
        });
      });
      const base = found.mul(COMMAND_VEC4S).toVar();
      const read = (offset: number): Node => vec4(k.commandArray.element(base.add(offset))).toVar();
      const c0 = read(0);
      const c1 = read(1);
      const c2 = read(2);
      const c3 = read(3);
      const c4 = read(4);
      const c5 = read(5);
      const c6 = read(6);
      const c7 = read(7);

      const seed = i.mul(uint(1973)).add(u.frame.mul(uint(92821))).add(uint(177)).toVar();
      const random = (n: number): Node => hash(seed.add(uint(Math.imul(n, 0x2c1b3c6d) >>> 0))).toVar();
      const r1 = random(1);
      const r2 = random(2);
      const r3 = random(3);
      const r4 = random(4);
      const r5 = random(5);
      const r6 = random(6);
      const r7 = random(7);
      const r8 = random(8);
      const r9 = random(9);
      const r10 = random(10);

      const countF = max(c1.w, 1);
      const local = relF.sub(c0.w.sub(c1.w));
      const along = local.add(r1).div(countF).clamp(0, 1).toVar();
      const emitter = mix(c0.xyz, c1.xyz, along).toVar();
      const age0 = float(1).sub(along).mul(u.dt).toVar();

      const shape = c2.w.toVar();
      const colorSlot = floor(c3.w.div(16)).toVar();
      const kind = c3.w.sub(colorSlot.mul(16)).toVar();
      const ax = c3.xyz;
      const ay = c4.xyz;
      const speedA = c4.w;
      const speedB = c5.x;
      const jitter = c5.y;
      const radius = c5.z;

      const pos = vec3(emitter).toVar();
      const vel = vec3(c2.xyz).toVar();
      const ball = unitVector(r4, r5).toVar();
      const up = vec3(0, 1, 0);

      If(shape.equal(Shape.Jet), () => {
        const raw = r2.mul(2).sub(1);
        // Weighted toward the two edges: the fan opens into a V whose flanks stand either side of
        // the boat, which is what a camera chasing it can see.
        const s = raw.sign().mul(pow(abs(raw), 0.72)).toVar();
        pos.addAssign(ax.mul(s.mul(radius)).add(ball.mul(radius.mul(0.35))));
        // Fastest water in the middle of the fan gives the tail its pointed crest.
        const fan = float(1).sub(abs(s).mul(0.4));
        // Most of the water leaves fast, so the tail is densest along its crest, not at its root.
        const lift = mix(speedA, speedB, pow(r3, 0.46)).mul(fan);
        vel.addAssign(ay.mul(lift).add(ax.mul(s.mul(jitter).mul(1.9))).add(ball.mul(jitter.mul(0.4))));
      }).ElseIf(shape.equal(Shape.Sheet), () => {
        pos.addAssign(ax.mul(r4.mul(radius)).add(ball.mul(radius.mul(0.22))));
        // A slow wobble keeps neighbours together, so the spray reads as sheets and not as noise.
        const wobble = sin(u.time.mul(21).add(along.mul(3)).add(colorSlot)).mul(0.16).add(1);
        const side = speedA.mul(r2.mul(0.7).add(0.5)).mul(wobble);
        const lift = speedB.mul(r3.mul(r3).mul(0.95).add(0.22)).mul(wobble);
        vel.addAssign(ax.mul(side).add(ay.mul(lift)).add(ball.mul(jitter)));
      }).ElseIf(shape.equal(Shape.Ring), () => {
        const angle = r2.mul(Math.PI * 2);
        const dir = vec3(cos(angle), 0, sin(angle));
        // Jagged crown fingers.
        const phase = fract(c1.x.mul(0.137).add(c1.z.mul(0.071))).mul(Math.PI * 2);
        const finger = pow(abs(sin(angle.mul(4.5).add(phase))), 2.5).mul(0.85).add(0.45);
        pos.addAssign(dir.mul(radius.mul(sqrt(r3).mul(0.45).add(0.55))));
        pos.y.addAssign(r6.mul(0.4));
        const outward = dir.mul(speedA.mul(r4.mul(0.75).add(0.32)));
        const rise = up.mul(speedB.mul(r5.mul(0.72).add(0.28)).mul(finger));
        vel.addAssign(outward.add(rise).add(unitVector(r7, r8).mul(jitter)));
      }).ElseIf(shape.equal(Shape.Column), () => {
        const angle = r2.mul(Math.PI * 2);
        const dir = vec3(cos(angle), 0, sin(angle));
        const rr = sqrt(r3);
        pos.addAssign(dir.mul(rr.mul(radius)));
        pos.y.addAssign(r6.mul(radius).mul(0.7));
        const centre = float(1).sub(rr.mul(0.5));
        const rise = speedB.mul(pow(r4, 0.55).mul(0.82).add(0.18)).mul(centre);
        vel.addAssign(up.mul(rise).add(dir.mul(speedA.mul(r5))).add(ball.mul(jitter)));
      }).ElseIf(shape.equal(Shape.Sphere), () => {
        const raw = unitVector(r2, r3);
        const dir = vec3(raw.x, abs(raw.y).mul(0.85).add(raw.y.mul(0.15)), raw.z);
        pos.addAssign(dir.mul(radius.mul(r6)));
        vel.addAssign(dir.mul(mix(speedA, speedB, r4)).add(ball.mul(jitter)));
      }).ElseIf(shape.equal(Shape.Cone), () => {
        const dir = normalize(ay.add(unitVector(r2, r3).mul(jitter.mul(sqrt(r6)))));
        pos.addAssign(ball.mul(radius.mul(r7)));
        vel.addAssign(dir.mul(mix(speedA, speedB, r4)));
      }).Else(() => {
        const dir = unitVector(r2, r3);
        pos.addAssign(vec3(dir.x, dir.y.mul(0.45), dir.z).mul(radius.mul(sqrt(r6))));
        vel.addAssign(dir.mul(speedA.mul(r4)).add(up.mul(speedB.mul(r5))).add(ball.mul(jitter)));
      });

      const size = mix(c6.x, c6.y, pow(r7, 1.5)).toVar();
      const life = mix(c6.z, c6.w, r8).toVar();
      const extra = float(c5.w).toVar();

      if (k.name === 'spray') {
        // Resolve mixed emitters into dense clumps, droplet clusters and single streaking drops.
        const jetMix = kind.equal(SprayKind.JetMix);
        const sheetMix = kind.equal(SprayKind.SheetMix);
        const crownMix = kind.equal(SprayKind.CrownMix);
        If(jetMix, () => {
          If(r10.lessThan(0.27), () => {
            kind.assign(SprayKind.Clump);
            size.mulAssign(1.3);
          }).ElseIf(r10.lessThan(0.73), () => {
            kind.assign(SprayKind.Drop);
            size.mulAssign(0.66);
            life.mulAssign(0.92);
          }).Else(() => {
            kind.assign(SprayKind.Fine);
            size.mulAssign(0.2);
            life.mulAssign(0.84);
            vel.addAssign(ball.mul(3.4));
          });
        }).ElseIf(sheetMix, () => {
          If(r10.lessThan(0.56), () => {
            kind.assign(SprayKind.Sheet);
          }).ElseIf(r10.lessThan(0.84), () => {
            kind.assign(SprayKind.Drop);
            size.mulAssign(0.55);
          }).Else(() => {
            kind.assign(SprayKind.Fine);
            size.mulAssign(0.17);
            vel.addAssign(ball.mul(1.8));
          });
        }).ElseIf(crownMix, () => {
          If(r10.lessThan(0.3), () => {
            kind.assign(SprayKind.Clump);
            size.mulAssign(1.2);
          }).ElseIf(r10.lessThan(0.68), () => {
            kind.assign(SprayKind.Drop);
            size.mulAssign(0.6);
          }).Else(() => {
            kind.assign(SprayKind.Fine);
            size.mulAssign(0.17);
            vel.mulAssign(1.14);
          });
        });
      }
      if (k.name === 'debris') {
        extra.assign(r10.mul(Math.PI * 2));
      }

      // Sub-frame pre-integration keeps trails continuous at 110 m/s.
      const gravity = k.physics.element(int(kind)).x.mul(9.81);
      pos.addAssign(vel.mul(age0));
      vel.y.subAssign(gravity.mul(age0));

      a.assign(vec4(pos, age0));
      b.assign(vec4(vel, r9));
      c.assign(vec4(life, size, kind.add(colorSlot.mul(16)), extra));
      d.assign(c7);
    }).Else(() => {
      // ───────────── integrate ─────────────
      If(c.x.greaterThan(0), () => {
        const age = a.w.add(u.dt).toVar();
        If(age.greaterThanEqual(c.x), () => {
          c.x.assign(0);
        }).Else(() => {
          const colorSlot = floor(c.z.div(16)).toVar();
          const kind = c.z.sub(colorSlot.mul(16)).toVar();
          const phys = vec4(k.physics.element(int(kind))).toVar();
          const pos = vec3(a.xyz).toVar();
          const vel = vec3(b.xyz).toVar();
          const seed = b.w;

          const integrate = (): void => {
            const wind = u.wind.mul(phys.w);
            vel.y.subAssign(phys.x.mul(9.81).mul(u.dt));
            vel.assign(wind.add(vel.sub(wind).mul(exp(phys.y.negate().mul(u.dt)))));
            if (k.name !== 'debris') {
              const swirl = vec3(
                sin(pos.y.mul(1.9).add(u.time.mul(2.3)).add(seed.mul(17))),
                sin(pos.z.mul(1.4).add(u.time.mul(1.8)).add(seed.mul(29))),
                sin(pos.x.mul(1.6).add(u.time.mul(2.1)).add(seed.mul(41))),
              );
              vel.addAssign(swirl.mul(phys.z.mul(u.dt)));
            }
            pos.addAssign(vel.mul(u.dt));
          };

          const basePlane = (): Node => d.x.add(d.y.mul(pos.x)).add(d.z.mul(pos.z));
          const waterHeight = (): Node => basePlane().add(swellNode(u, pos.x, pos.z, d.w));

          if (k.name === 'spray') {
            If(kind.equal(SprayKind.Foam), () => {
              pos.x.addAssign(vel.x.mul(u.dt));
              pos.z.addAssign(vel.z.mul(u.dt));
              vel.mulAssign(exp(u.dt.mul(-2.4)));
              pos.y.assign(waterHeight().add(0.06));
            }).Else(() => {
              integrate();
              If(vel.y.lessThan(0).and(pos.y.lessThan(basePlane().add(2.6))), () => {
                const surface = waterHeight().toVar();
                If(pos.y.lessThan(surface), () => {
                  const pick = fract(seed.mul(7.31).add(0.137));
                  If(pick.lessThan(FOAM_FRACTION).and(age.greaterThan(0.22)), () => {
                    kind.assign(SprayKind.Foam);
                    pos.y.assign(surface.add(0.06));
                    vel.assign(vec3(vel.x.mul(0.1), 0, vel.z.mul(0.1)));
                    age.assign(0);
                    c.x.assign(mix(0.8, FOAM_MAX_LIFE, fract(seed.mul(13.7))));
                    c.y.assign(c.y.mul(1.05).add(0.3));
                    c.w.assign(0);
                  }).ElseIf(pos.y.lessThan(surface.sub(0.3)), () => {
                    c.x.assign(0);
                  });
                });
              });
            });
          } else if (k.name === 'mist') {
            integrate();
            If(pos.y.lessThan(basePlane().add(2.6)), () => {
              const surface = waterHeight().add(0.12).toVar();
              If(pos.y.lessThan(surface), () => {
                pos.y.assign(surface);
                vel.y.assign(max(vel.y, 0));
              });
            });
          } else if (k.name === 'glow') {
            integrate();
            If(vel.y.lessThan(0).and(pos.y.lessThan(basePlane().add(2.6))), () => {
              const surface = waterHeight().toVar();
              If(pos.y.lessThan(surface), () => {
                If(kind.equal(GlowKind.Spark), () => {
                  // Sparks skip off the water once or twice, then gutter out.
                  pos.y.assign(surface);
                  vel.assign(vec3(vel.x.mul(0.55), vel.y.mul(-0.3), vel.z.mul(0.55)));
                  age.addAssign(c.x.mul(0.22));
                }).Else(() => {
                  c.x.assign(0);
                });
              });
            });
          } else {
            const afloat = kind.greaterThanEqual(DebrisKind.WoodAfloat);
            If(afloat, () => {
              integrate();
              const surface = waterHeight();
              If(kind.equal(DebrisKind.WoodAfloat), () => {
                pos.y.assign(surface.add(0.03));
                vel.y.assign(0);
              });
              c.w.addAssign(u.dt.mul(0.35).mul(exp(age.negate())));
            }).Else(() => {
              integrate();
              c.w.addAssign(u.dt.mul(fract(seed.mul(3.7)).mul(11).add(3.5)));
              If(vel.y.lessThan(0).and(pos.y.lessThan(basePlane().add(2.6))), () => {
                const surface = waterHeight().toVar();
                If(pos.y.lessThan(surface), () => {
                  kind.addAssign(2);
                  pos.y.assign(surface);
                  vel.assign(vec3(vel.x.mul(0.3), vel.y.mul(0.05), vel.z.mul(0.3)));
                });
              });
            });
          }

          a.assign(vec4(pos, age));
          b.assign(vec4(vel, seed));
          c.z.assign(kind.add(colorSlot.mul(16)));
        });
      });
    });

    aRef.assign(a);
    bRef.assign(b);
    cRef.assign(c);
    dRef.assign(d);
  });

  return main().compute(k.count);
}

export function createPool(name: PoolName, count: number, u: SharedUniforms): ParticlePool {
  const { instancedArray, uniform, uniformArray } = T;
  const posAge: Node = instancedArray(count, 'vec4').setName(`${name}PosAge`);
  const velSeed: Node = instancedArray(count, 'vec4').setName(`${name}VelSeed`);
  const meta: Node = instancedArray(count, 'vec4').setName(`${name}Meta`);
  const floorBuf: Node = instancedArray(count, 'vec4').setName(`${name}Floor`);

  const commands = new CommandBuffer(MAX_COMMANDS[name], count);
  const commandArray: Node = uniformArray(commands.vectors, 'vec4');
  const uStart: Node = uniform(0, 'uint');
  const uTotal: Node = uniform(0, 'uint');
  const uCommandCount: Node = uniform(0, 'int');

  const table = Array.from({ length: 16 }, (_, i) => {
    const row = KIND_PHYSICS[name][i] ?? [1, 0.5, 0, 0];
    return new THREE.Vector4(row[0], row[1], row[2], row[3]);
  });
  const physics: Node = uniformArray(table, 'vec4');

  const kernel = buildKernel({
    name, count, posAge, velSeed, meta, floorBuf, commandArray, uStart, uTotal, uCommandCount, physics, u,
  });
  kernel.setName(`vfx.${name}`);

  return {
    name, count, posAge, velSeed, meta, floorBuf, commands, uStart, uTotal, uCommandCount, kernel,
    dispose(): void {
      kernel.dispose();
      posAge.value.dispose();
      velSeed.value.dispose();
      meta.value.dispose();
      floorBuf.value.dispose();
    },
  };
}
