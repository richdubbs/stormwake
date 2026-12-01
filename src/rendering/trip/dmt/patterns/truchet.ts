/**
 * Truchet flows: an endless woven knot of liquid ribbons.
 *
 * Hexagonal cells each join their six edge middles in one of three ways (three small bends, a straight run between
 * two bends, or three straights woven over and under), each turned at random, so the ribbons wander into loops,
 * braids and rosettes that never repeat. Every ribbon is built of nested jewel strands with eye beads travelling its
 * spine; light runs from every edge toward the middle of each run, so it meets itself across every join. Where
 * three bends leave a space, an eye-flower opens. The ground between is a second knot, three times finer: knots
 * within knots. The whole weave swims.
 *
 * p: one unit is one cell.
 */
import { T, type Node } from '../../../vfx/tsl';
import { TAU, bands, cellHash, dmtFn, hexCell, line, perDetail, resolve, rot, settle, tri } from '../core';

const THIRD = Math.PI / 3;
/** Radius of a bend: half the side of a hexagon of unit width. It is centred on a corner. */
const BEND = 0.5 / Math.sqrt(3);
const CORNER = 1 / Math.sqrt(3);

interface Strand {
  /** Distance from the ribbon's spine. */
  across: Node;
  /** 0 in the middle of the run, 1 where it leaves the cell. */
  out: Node;
}

/** The bend about the corner at angle `index` * 60 + 30 degrees: it joins edges `index` and `index` + 1. */
function bend(q: Node, index: number): Strand {
  const at = (index + 0.5) * THIRD;
  const rel = q.sub(T.vec2(Math.cos(at) * CORNER, Math.sin(at) * CORNER));
  const across = T.abs(T.length(rel).sub(BEND));
  // the angle seen from the corner, measured from its direction back toward the middle of the cell
  const swept = T.atan(
    rel.x.mul(Math.sin(at)).sub(rel.y.mul(Math.cos(at))),
    rel.x.mul(-Math.cos(at)).sub(rel.y.mul(Math.sin(at))),
  );
  return { across, out: T.min(T.abs(swept).div(THIRD), 1) };
}

/** The straight run between edges `index` and `index` + 3. */
function straight(q: Node, index: number): Strand {
  const at = index * THIRD;
  const along = q.x.mul(Math.cos(at)).add(q.y.mul(Math.sin(at)));
  const across = T.abs(q.y.mul(Math.cos(at)).sub(q.x.mul(Math.sin(at))));
  return { across, out: T.min(T.abs(along).mul(2), 1) };
}

/** Nearer of two strands as vec2(across, out). */
function nearer(first: Node, strand: Strand): Node {
  const second = T.vec2(strand.across, strand.out);
  return T.select(second.x.lessThan(first.x), second, first);
}

interface Weave {
  /** vec2(across, out) of the ribbon on top here. */
  strand: Node;
  /** Distance to a ribbon that passes OVER this one, large where none does. */
  over: Node;
  /** 1 on tiles of three bends, which leave their middle free. */
  open: Node;
  local: Node;
  key: Node;
}

function weave(p: Node, salt: number, half: Node | number): Weave {
  const cell = hexCell(p).toVar();
  const local = cell.xy.toVar();
  const key = T.floor(cell.zw.mul(T.vec2(2, 1.1547)).add(0.5)).toVar();
  const pickType = cellHash(key, salt);
  const kind = T.floor(pickType.mul(2.999)).toVar();
  const turned = T.floor(cellHash(key, salt + 5).mul(5.999)).toVar();
  const q = rot(local, turned.mul(-THIRD)).toVar();

  const strand = T.vec2(10, 0).toVar();
  const over = T.float(10).toVar();
  T.If(kind.lessThan(0.5), () => {
    strand.assign(nearer(nearer(nearer(strand, bend(q, 0)), bend(q, 2)), bend(q, 4)));
  }).ElseIf(kind.lessThan(1.5), () => {
    strand.assign(nearer(nearer(nearer(strand, straight(q, 0)), bend(q, 1)), bend(q, 4)));
  }).Else(() => {
    // three straights, each lying over the next: the first that covers a point is the one seen there
    const top = straight(q, 0);
    const middle = straight(q, 1);
    const bottom = straight(q, 2);
    const onTop = top.across.lessThan(half);
    const onMiddle = middle.across.lessThan(half);
    const rest = nearer(nearer(T.vec2(top.across, top.out), middle), bottom);
    strand.assign(T.select(
      onTop, T.vec2(top.across, top.out), T.select(onMiddle, T.vec2(middle.across, middle.out), rest),
    ));
    over.assign(T.select(onTop, T.float(10), T.select(onMiddle, top.across, T.min(top.across, middle.across))));
  });
  return { strand, over, open: T.step(kind, 0.5), local, key };
}

export const dmtTruchet = perDetail((detail) => dmtFn(`dmtTruchet_${detail}`, (p, px, a, b, c) => {
  const flow = a.x;
  const spin = a.z;
  const order = a.w;
  const morph = b.x;
  const pulse = c.x;

  // the whole knot swims
  const drift = T.vec2(
    T.sin(p.y.mul(1.9).add(morph.mul(1.1))).add(T.sin(p.x.mul(0.8).sub(morph.mul(0.7)))),
    T.cos(p.x.mul(1.7).sub(morph.mul(0.9))).add(T.sin(p.y.mul(0.9).add(morph.mul(0.8)))),
  ).mul(0.042);
  const q = p.add(drift).toVar();
  const half = T.float(0.138).add(pulse.mul(0.026)).add(T.sin(morph.mul(0.6)).mul(0.012)).toVar();
  const main = weave(q, 1, half);
  const d = main.strand.x.toVar();
  const out01 = main.strand.y.toVar();
  const ribbon = T.step(d, half).toVar();
  const wander = q.x.mul(0.11).add(q.y.mul(0.07));

  // ── strands inside a ribbon ──
  const run = out01.mul(1.5).sub(flow.mul(0.5)).toVar();
  const strands = bands(d, 0.034, 0.0052, 0.0044, px, T.sin(run.mul(TAU)).mul(0.26));
  const stream = tri(out01.mul(4.5).sub(flow).add(d.mul(9))).mul(2);
  const streamSharp = resolve(0.11, px, 2.5, 6);
  const ribbonHue = tri(out01.mul(0.9).sub(flow.mul(0.25))).mul(1.1).add(strands.index.mul(0.19)).add(wander.mul(2.4));
  const ribbonBody = strands.relief.mul(0.34).add(0.66).mul(T.mix(0.76, stream, streamSharp).mul(0.42).add(0.62));

  // ── the ground: the same weave, three times finer ──
  const fine = weave(q.mul(3.464), 7, 0.13);
  const fineD = fine.strand.x.div(3.464).toVar();
  const finePx = px;
  const fineRibbon = T.step(fineD, 0.037);
  const fineBand = bands(fineD, 0.0155, 0.0027, 0.0023, finePx, flow.mul(0.5));
  const fineHue = tri(fine.strand.y.sub(flow.mul(0.5)).mul(0.5)).mul(0.45).add(0.52)
    .add(q.x.sub(q.y).mul(0.07)).add(fineBand.index.mul(0.11));
  // the ground lies deep, so the great ribbons stand out of it
  const groundBody = T.mix(
    fineBand.relief.mul(0.34).add(0.1),
    tri(fine.strand.y.mul(2).sub(flow)).mul(0.9).add(0.35).mul(fineBand.relief.mul(0.4).add(0.6)),
    fineRibbon,
  );

  const hue = T.select(ribbon.greaterThan(0.5), ribbonHue, fineHue).toVar();
  const body = T.mix(groundBody, ribbonBody, ribbon).toVar();
  const filament = T.mix(
    line(T.abs(fineD.sub(0.037)), 0.0036, finePx), strands.thread.mul(0.7), ribbon,
  ).toVar();
  const ink = T.mix(
    T.max(fineBand.seam, line(T.abs(fineD.sub(0.048)), 0.007, finePx)), strands.seam, ribbon,
  ).toVar();

  // ribbon rims: black, gold, black, gold
  ink.assign(T.max(ink, line(T.abs(d.sub(half.add(0.016))), 0.016, px)));
  filament.assign(T.max(filament, line(T.abs(d.sub(half)), pulse.mul(0.0045).add(0.0078), px)));
  filament.assign(T.max(filament, line(T.abs(d.sub(half.add(0.04))), 0.0042, px)));
  ink.assign(T.max(ink, line(T.abs(d.sub(half.add(0.056))), 0.008, px)));
  // the ribbon passing over casts a black edge on the one below
  const shadow = line(T.abs(main.over.sub(half.add(0.018))), 0.022, px).mul(ribbon).toVar();
  ink.assign(T.max(ink, shadow));
  filament.mulAssign(T.float(1).sub(shadow));
  filament.assign(T.max(filament, line(T.abs(main.over.sub(half)), pulse.mul(0.003).add(0.007), px)));

  // ── eye beads travelling the spines ──
  const beadAlong = T.float(0.5).sub(tri(out01.mul(1.25).sub(flow.mul(0.5)))).mul(0.34);
  const bead = T.length(T.vec2(beadAlong, d)).toVar();
  const beadR = pulse.mul(0.019).add(0.058);
  const inBead = T.step(bead, beadR).toVar();
  const beadRings = bands(bead, 0.018, 0.0028, 0.0025, px, flow.negate());
  hue.assign(T.mix(hue, ribbonHue.add(0.45).add(beadRings.index.mul(0.2)), inBead));
  body.assign(T.mix(body, beadRings.relief, inBead));
  ink.assign(T.mix(ink, T.max(beadRings.seam, T.step(bead, 0.015)), inBead));
  filament.assign(T.mix(filament, beadRings.thread, inBead));
  filament.assign(T.max(filament, line(T.abs(bead.sub(beadR)), 0.0055, px)));
  ink.assign(T.max(ink, line(T.abs(bead.sub(beadR.add(0.012))), 0.0065, px)));

  // ── an eye-flower in every space three bends leave ──
  const local = main.local;
  const rl = T.length(local).toVar();
  const around = T.abs(T.atan(local.y, local.x));
  // an order that morphs: the angle is mirrored, so any number of petals is seamless
  const flower = rl.sub(
    T.abs(T.cos(around.mul(order.mul(0.75)).add(T.sin(spin).mul(2)))).mul(0.034).add(0.117).add(pulse.mul(0.02)),
  ).toVar();
  const inFlower = T.step(flower, 0).mul(main.open).toVar();
  const petals = bands(flower, 0.025, 0.0038, 0.0033, px, flow);
  const seed = cellHash(main.key, 13);
  hue.assign(T.mix(hue, seed.add(petals.index.mul(0.19)).add(0.2), inFlower));
  body.assign(T.mix(body, petals.relief, inFlower));
  ink.assign(T.mix(ink, petals.seam, inFlower));
  filament.assign(T.mix(filament, petals.thread, inFlower));
  filament.assign(T.max(filament, line(T.abs(flower), 0.007, px).mul(main.open)));
  ink.assign(T.max(ink, line(T.abs(flower.sub(0.015)), 0.008, px).mul(main.open)));
  const pupil = T.step(rl, pulse.mul(0.008).add(0.032)).mul(main.open);
  body.assign(T.mix(body, T.float(0.02), pupil));
  ink.assign(T.max(ink, pupil));
  filament.assign(T.max(filament, line(T.abs(rl.sub(pulse.mul(0.008).add(0.04))), 0.006, px).mul(main.open)));

  if (detail === 'high') {
    // chevrons pointing the way the light runs
    const chevron = tri(run.mul(5).add(d.mul(15)));
    const marks = line(chevron.div(5).mul(0.3), 0.0042, px).mul(ribbon).mul(T.float(1).sub(inBead))
      .mul(T.step(0.07, d)).mul(resolve(0.05, px, 3, 7));
    filament.assign(T.max(filament, marks.mul(0.7)));
  }

  const signal = T.vec4(hue, body, filament, ink);
  return settle(wander, signal, resolve(1, px, 6, 18));
}));
