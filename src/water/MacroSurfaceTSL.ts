/**
 * TSL transcription of the deterministic macro surface in AnalyticalWaves.ts. The water vertex
 * shader, the per-pixel wave normals and the GPU/CPU verification compute all call THESE node
 * builders, so what is verified is what is drawn. If AnalyticalWaves.ts changes, change this too.
 *
 *   height(x,z) = base(x,z) [vertex attribute] + gerstner(inverted, scale) + wake + events
 */
import {
  EVENT_FADE_Y, EVENT_MAX_Y, WAKE_FADE_Y, KELVIN_TAN, MacroSurfaceData, WAKE_CLAMP_HI, WAKE_CLAMP_LO, WAKE_MAX_AGE,
  WAKE_MAX_Y, WAKE_NODES, WAKE_REACH, WAVE_COUNT,
} from './MacroSurfaceData';
import {
  Fn, If, Loop, abs, clamp, cos, dot, exp, float, fract, int, length, max, min, select, sin,
  smoothstep, sqrt, uniform, uniformArray, vec2, vec3, vec4, type Node,
} from './tsl';

const TAU = Math.PI * 2;

export interface MacroSurfaceNodes {
  readonly data: MacroSurfaceData;
  /** vec3(dx, dy, dz): forward Gerstner displacement of the particle resting at p0. */
  displacement(p0: Node, scale: Node): Node;
  /** vec2: rest position whose displaced XZ lands on xz (2 fixed-point iterations, as on the CPU). */
  invert(xz: Node, scale: Node): Node;
  /** Like displacement, but drops waves that a grid of this vertex spacing cannot represent. */
  displacementLod(p0: Node, scale: Node, spacing: Node): Node;
  /** vec4(height (unclamped sum), dh/dx, dh/dz, visual foam hint). */
  wake(xz: Node, baseY: Node): Node;
  /** vec4(height, dh/dx, dh/dz, visual foam hint). */
  events(xz: Node, baseY: Node): Node;
  /** Clamp the summed wake height exactly like the CPU. */
  clampWake(h: Node): Node;
  /**
   * Per-pixel Gerstner normal terms at a rest position. Returns vec4(slopeX, slopeZ, lostVariance,
   * crest) where waves shorter than a few pixels are faded out and their variance is returned for
   * roughness.
   */
  slopes(rest: Node, scale: Node, footprint: Node): Node;
  /** Push the packed CPU data into the uniforms. */
  sync(): void;
}

export function createMacroSurfaceNodes(data: MacroSurfaceData): MacroSurfaceNodes {
  const uWaveA = uniformArray(data.waveA, 'vec4');
  const uWaveB = uniformArray(data.waveB, 'vec4');
  const uTrailBox = uniformArray(data.trailBox, 'vec4');
  const uTrailInfo = uniformArray(data.trailInfo, 'vec4');
  const uNodeA = uniformArray(data.nodeA, 'vec4');
  const uNodeB = uniformArray(data.nodeB, 'vec4');
  const uEventA = uniformArray(data.eventA, 'vec4');
  const uEventB = uniformArray(data.eventB, 'vec4');
  const uEventC = uniformArray(data.eventC, 'vec4');
  const uTrailCount = uniform(0, 'int');
  const uEventCount = uniform(0, 'int');

  const displacementFn = Fn(([p0, scale]: Node[]) => {
    const out = vec3(0).toVar();
    Loop({ start: int(0), end: int(WAVE_COUNT), type: 'int', name: 'wi' }, ({ wi }: Node) => {
      const a = uWaveA.element(wi).toVar();
      const b = uWaveB.element(wi).toVar();
      const theta = a.w.mul(a.x.mul(p0.x).add(a.y.mul(p0.y))).add(b.y);
      const th = fract(theta.div(TAU)).mul(TAU).toVar();
      const amp = a.z.mul(scale).toVar();
      const qs = b.x.mul(amp).mul(sin(th)).toVar();
      out.addAssign(vec3(a.x.mul(qs).negate(), amp.mul(cos(th)), a.y.mul(qs).negate()));
    });
    return out;
  });

  const displacementLodFn = Fn(([p0, scale, spacing]: Node[]) => {
    const out = vec3(0).toVar();
    Loop({ start: int(0), end: int(WAVE_COUNT), type: 'int', name: 'wi' }, ({ wi }: Node) => {
      const a = uWaveA.element(wi).toVar();
      const b = uWaveB.element(wi).toVar();
      const theta = a.w.mul(a.x.mul(p0.x).add(a.y.mul(p0.y))).add(b.y);
      const th = fract(theta.div(TAU)).mul(TAU).toVar();
      const att = smoothstep(2.2, 4.5, b.z.div(max(spacing, 0.01)));
      const amp = a.z.mul(scale).mul(att).toVar();
      const qs = b.x.mul(amp).mul(sin(th)).toVar();
      out.addAssign(vec3(a.x.mul(qs).negate(), amp.mul(cos(th)), a.y.mul(qs).negate()));
    });
    return out;
  });

  const invertFn = Fn(([xz, scale]: Node[]) => {
    const p0 = vec2(xz).toVar();
    // Same two iterations as WaterField.swellAt.
    const d0 = displacementFn(p0, scale).toVar();
    p0.assign(xz.sub(d0.xz));
    const d1 = displacementFn(p0, scale).toVar();
    p0.assign(xz.sub(d1.xz));
    return p0;
  });

  const wakeFn = Fn(([p, y]: Node[]) => {
    const total = vec4(0).toVar();
    Loop({ start: int(0), end: uTrailCount, type: 'int', name: 'ti' }, ({ ti }: Node) => {
      const box = uTrailBox.element(ti).toVar();
      const inside = p.x.greaterThanEqual(box.x)
        .and(p.y.greaterThanEqual(box.y))
        .and(p.x.lessThanEqual(box.z))
        .and(p.y.lessThanEqual(box.w));
      If(inside, () => {
        const count = int(uTrailInfo.element(ti).x).toVar();
        const base = ti.mul(int(WAKE_NODES)).toVar();
        const bestD2 = float(WAKE_REACH * WAKE_REACH).toVar();
        const bestK = int(-1).toVar();
        const bestU = float(0).toVar();
        Loop({ start: int(1), end: count, type: 'int', name: 'ki' }, ({ ki }: Node) => {
          const prevXZ = uNodeA.element(base.add(ki).sub(int(1))).xy.toVar();
          const nodeXZ = uNodeA.element(base.add(ki)).xy.toVar();
          const ab = nodeXZ.sub(prevXZ).toVar();
          const len2 = dot(ab, ab).toVar();
          If(len2.greaterThan(1e-6), () => {
            const u = clamp(dot(p.sub(prevXZ), ab).div(len2), 0, 1).toVar();
            const off = p.sub(prevXZ.add(ab.mul(u))).toVar();
            const d2 = dot(off, off).toVar();
            If(d2.lessThan(bestD2), () => {
              bestD2.assign(d2);
              bestK.assign(ki);
              bestU.assign(u);
            });
          });
        });
        If(bestK.greaterThanEqual(int(0)), () => {
          const idx = base.add(bestK).toVar();
          const prevA = uNodeA.element(idx.sub(int(1))).toVar();
          const nodeA = uNodeA.element(idx).toVar();
          const nodeB = uNodeB.element(idx).toVar();
          const prevAlong = uNodeB.element(idx.sub(int(1))).w.toVar();
          const age = nodeB.z.toVar();
          If(abs(y.sub(nodeA.z)).lessThanEqual(WAKE_MAX_Y).and(age.lessThanEqual(WAKE_MAX_AGE)), () => {
            const seg = nodeA.xy.sub(prevA.xy).toVar();
            const segLen = max(length(seg), 1e-4).toVar();
            const along = prevAlong.add(segLen.mul(bestU)).toVar();
            const lateral = sqrt(bestD2).toVar();
            const speed01 = min(float(1.3), nodeA.w.div(55)).toVar();
            const level = float(1).sub(smoothstep(WAKE_FADE_Y, WAKE_MAX_Y, abs(y.sub(nodeA.z)))).toVar();
            const amp = speed01.mul(0.6).mul(nodeB.y).mul(level)
              .mul(exp(along.div(-70)))
              .mul(smoothstep(1, 8, along))
              .mul(float(1).sub(smoothstep(2.4, 4, age)))
              .toVar();
            If(amp.greaterThanEqual(0.005), () => {
              const armRaw = nodeB.x.mul(0.5).add(along.mul(KELVIN_TAN)).toVar();
              const arm = min(float(22), armRaw).toVar();
              const ridge = lateral.sub(arm).div(1.5).toVar();
              const crest = exp(ridge.mul(ridge).negate()).toVar();
              const h = amp.mul(crest).toVar();
              // Analytic gradient: lateral term plus the arm opening along the trail.
              const dLat = amp.mul(crest).mul(ridge).mul(-2 / 1.5).toVar();
              const core = arm.mul(0.62).toVar();
              If(lateral.lessThan(core), () => {
                const q = lateral.div(core).toVar();
                h.subAssign(amp.mul(0.28).mul(float(1).sub(q.mul(q))));
                dLat.addAssign(amp.mul(0.56).mul(q).div(core));
              });
              const armSlope = select(armRaw.lessThan(22), float(KELVIN_TAN), float(0));
              const dAlong = amp.mul(crest).mul(ridge).mul(2 / 1.5).mul(armSlope).toVar();
              const dirAlong = seg.div(segLen).toVar();
              const rel = p.sub(prevA.xy.add(seg.mul(bestU))).toVar();
              const dirLat = rel.div(max(lateral, 0.05)).toVar();
              const grad = dirLat.mul(dLat).add(dirAlong.mul(dAlong)).toVar();
              // Visual whitewater: crisp arm lines near the hull and a churned centre wash.
              const young = float(1).sub(smoothstep(1.6, 3.6, age));
              const armFoam = exp(ridge.mul(ridge).mul(-2.2)).mul(exp(along.div(-34))).mul(speed01).mul(nodeB.y);
              const washWidth = max(nodeB.x.mul(0.55).add(along.mul(0.035)), 0.5);
              const washQ = lateral.div(washWidth);
              const wash = exp(washQ.mul(washQ).mul(-1.4)).mul(exp(along.div(-46))).mul(speed01);
              const foam = armFoam.mul(0.85).add(wash.mul(1.05)).mul(young).mul(smoothstep(0.5, 4, along))
                .mul(level);
              total.addAssign(vec4(h, grad.x, grad.y, foam));
            });
          });
        });
      });
    });
    return total;
  });

  const eventFn = Fn(([p, y]: Node[]) => {
    const total = vec4(0).toVar();
    Loop({ start: int(0), end: uEventCount, type: 'int', name: 'ei' }, ({ ei }: Node) => {
      const a = uEventA.element(ei).toVar();
      If(abs(y.sub(a.z)).lessThanEqual(EVENT_MAX_Y), () => {
        const b = uEventB.element(ei).toVar();
        const c = uEventC.element(ei).toVar();
        const width = c.x.toVar();
        const halfSpan = c.y.toVar();
        const front = b.z.toVar();
        const amp = b.w.mul(float(1).sub(smoothstep(EVENT_FADE_Y, EVENT_MAX_Y, abs(y.sub(a.z))))).toVar();
        const rel = p.sub(a.xy).toVar();
        If(a.w.lessThan(0.5), () => {
          const d = length(rel).toVar();
          If(d.lessThanEqual(halfSpan), () => {
            const g1 = d.sub(front).div(width).toVar();
            const g2 = d.sub(front).add(width.mul(2.2)).div(width).toVar();
            const e1 = exp(g1.mul(g1).negate()).toVar();
            const e2 = exp(g2.mul(g2).negate()).toVar();
            const edge = float(1).sub(smoothstep(halfSpan.mul(0.75), halfSpan, d)).toVar();
            const h = amp.mul(edge).mul(e1.sub(e2.mul(0.35))).toVar();
            const dd = amp.mul(edge).mul(
              g1.mul(-2).mul(e1).add(g2.mul(0.7).mul(e2)).div(width),
            ).toVar();
            const dir = rel.div(max(d, 0.05)).toVar();
            const lip = g1.sub(0.2);
            const foam = exp(lip.mul(lip).mul(-2.6)).add(e2.mul(0.3)).mul(edge)
              .mul(smoothstep(0.25, 1.8, amp));
            total.addAssign(vec4(h, dir.x.mul(dd), dir.y.mul(dd), foam));
          });
        }).Else(() => {
          const along = rel.x.mul(b.x).add(rel.y.mul(b.y)).toVar();
          const across = abs(rel.x.mul(b.y.negate()).add(rel.y.mul(b.x))).toVar();
          If(across.lessThanEqual(halfSpan), () => {
            const g1 = along.sub(front).div(width).toVar();
            const w2 = width.mul(1.4).toVar();
            const g2 = along.sub(front).add(width.mul(2.6)).div(w2).toVar();
            const e1 = exp(g1.mul(g1).negate()).toVar();
            const e2 = exp(g2.mul(g2).negate()).toVar();
            const edge = float(1).sub(smoothstep(halfSpan.mul(0.8), halfSpan, across)).toVar();
            const h = amp.mul(edge).mul(e1.add(e2.mul(0.3))).toVar();
            const dd = amp.mul(edge).mul(
              g1.mul(-2).mul(e1).div(width).sub(g2.mul(0.6).mul(e2).div(w2)),
            ).toVar();
            // Bore: breaking lip plus a long churned tail behind the front.
            const tailX = along.sub(front).add(width.mul(2.2)).div(width.mul(2.4));
            const foam = exp(g1.sub(0.3).mul(g1.sub(0.3)).mul(-2.6))
              .add(exp(tailX.mul(tailX).negate()).mul(0.55))
              .mul(edge).mul(smoothstep(0.25, 1.9, amp));
            total.addAssign(vec4(h, b.x.mul(dd), b.y.mul(dd), foam));
          });
        });
      });
    });
    return total;
  });

  const slopesFn = Fn(([rest, scale, footprint]: Node[]) => {
    const nx = float(0).toVar();
    const ny = float(1).toVar();
    const nz = float(0).toVar();
    const lost = float(0).toVar();
    const crest = float(0).toVar();
    const ampSum = float(1e-4).toVar();
    Loop({ start: int(0), end: int(WAVE_COUNT), type: 'int', name: 'wi' }, ({ wi }: Node) => {
      const a = uWaveA.element(wi).toVar();
      const b = uWaveB.element(wi).toVar();
      const theta = a.w.mul(a.x.mul(rest.x).add(a.y.mul(rest.y))).add(b.y);
      const th = fract(theta.div(TAU)).mul(TAU).toVar();
      const s = sin(th);
      const c = cos(th).toVar();
      const amp = a.z.mul(scale).toVar();
      const ka = a.w.mul(amp).toVar();
      // Fade a wave out once a pixel covers more than ~1/5 of its wavelength.
      const att = smoothstep(2.0, 6.0, b.z.div(max(footprint, 1e-3))).toVar();
      nx.addAssign(ka.mul(a.x).mul(s).mul(att));
      nz.addAssign(ka.mul(a.y).mul(s).mul(att));
      ny.subAssign(b.x.mul(ka).mul(c).mul(att));
      lost.addAssign(ka.mul(ka).mul(float(1).sub(att.mul(att))).mul(0.5));
      crest.addAssign(amp.mul(c));
      ampSum.addAssign(amp);
    });
    const invNy = float(1).div(max(ny, 0.2));
    return vec4(nx.mul(invNy).negate(), nz.mul(invNy).negate(), lost, crest.div(ampSum));
  });

  return {
    data,
    displacement: (p0, scale) => displacementFn(p0, scale),
    invert: (xz, scale) => invertFn(xz, scale),
    displacementLod: (p0, scale, spacing) => displacementLodFn(p0, scale, spacing),
    wake: (xz, baseY) => wakeFn(xz, baseY),
    events: (xz, baseY) => eventFn(xz, baseY),
    clampWake: (h) => clamp(h, WAKE_CLAMP_LO, WAKE_CLAMP_HI),
    slopes: (rest, scale, footprint) => slopesFn(rest, scale, footprint),
    sync(): void {
      uTrailCount.value = data.trailCount;
      uEventCount.value = data.eventCount;
    },
  };
}
