/**
 * Layout of the intake dressing: which stretches of the main branch are 'intake' tunnels, where the ribs and
 * bays sit, and the cross-section maths (roof height, inward normals) shared by every intake*.ts file.
 *
 * Section coordinates: u is lateral (+ right of travel), h is height above the local water, d runs along travel.
 * The tunnel is a straight-walled hall (springH) with an elliptical vault to the crown (`def.height`); the real
 * outline always comes from `ctx.terrain.tunnels[i].outline` so ribs hug the generic shell exactly.
 */
import type { BuildContext } from '../kit/types';
import type { TF, V3 } from './intakeKit';

export interface Shell {
  /** Crown height above the water (m). */
  H: number;
  /** Height where the wall turns into the vault (m). */
  spring: number;
  hwAt(s: number): number;
  /** n + 1 outline points (u, h pairs) from the left foot over the crown to the right foot, at distance s. */
  outlineUH(tf: TF, n: number, out: Float32Array): void;
}

export interface Run {
  id: 'intake' | 'rear';
  shell: Shell;
  s0: number;
  s1: number;
  /** Rib centres (spline distance). */
  ribs: number[];
  /** True for heavy main ribs. */
  main: boolean[];
  /** Straight in plan: long sweeps need only two rows. */
  straight: boolean;
  /** Spline distance samples for continuous sweeps. */
  rows: number[];
}

const RIB_COUNT = 42;

/** Elliptical roof height at lateral u (the 'vault' shell shape). */
export function roofAt(sh: Shell, hw: number, u: number): number {
  const k = Math.min(1, Math.abs(u) / hw);
  return sh.spring + (sh.H - sh.spring) * Math.sqrt(Math.max(0, 1 - k * k));
}

/** Inward unit normal (nu, nh) of the vault at lateral u, and the unit tangent (+u side), analytic. */
export function vaultNormal(sh: Shell, hw: number, u: number, out: { nu: number; nh: number }): void {
  const b = sh.H - sh.spring;
  const h = roofAt(sh, hw, u);
  // gradient of (u/hw)^2 + ((h-spring)/b)^2 = 1, pointing outward
  let gu = (2 * u) / (hw * hw);
  let gh = (2 * (h - sh.spring)) / (b * b);
  if (h <= sh.spring + 1e-6) { gu = Math.sign(u) || 1; gh = 0; }
  const l = Math.hypot(gu, gh) || 1;
  out.nu = -gu / l;
  out.nh = -gh / l;
}

function analyticShell(ctx: BuildContext, H: number, spring: number): Shell {
  return {
    H, spring,
    hwAt: (s) => ctx.frame(0, s, 0, 0).halfWidth,
    outlineUH(tf, n, out) {
      const hw = tf.hw;
      const hs = spring;
      const b = H - hs;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        let u: number; let h: number;
        if (t < 0.1) { u = -hw; h = (t / 0.1) * hs; } else if (t > 0.9) { u = hw; h = ((1 - t) / 0.1) * hs; } else {
          const phi = (Math.PI * (t - 0.1)) / 0.8;
          u = -hw * Math.cos(phi); h = hs + b * Math.sin(phi);
        }
        out[i * 2] = u; out[i * 2 + 1] = h;
      }
    },
  };
}

function shellFor(ctx: BuildContext, tunnelIndex: number, H: number): Shell {
  const info = ctx.terrain.tunnels[tunnelIndex];
  if (!info) return analyticShell(ctx, H, H * 0.52);
  const tmp = new Float32Array(3 * 256);
  return {
    H: info.def.height,
    spring: info.springH,
    hwAt: (s) => info.halfWidthAt(s),
    outlineUH(tf, n, out) {
      info.outline(tf.s, n, tmp);
      for (let i = 0; i <= n; i++) {
        const dx = tmp[i * 3]! - tf.x;
        const dz = tmp[i * 3 + 2]! - tf.z;
        out[i * 2] = dx * tf.rx + dz * tf.rz;
        out[i * 2 + 1] = tmp[i * 3 + 1]! - tf.y;
      }
    },
  };
}

function ribPlan(s0: number, s1: number, count: number, firstMain: number): { ribs: number[]; main: boolean[] } {
  const L = s1 - s0;
  const ribs: number[] = [];
  const main: boolean[] = [];
  for (let k = 0; k < count; k++) {
    ribs.push(s0 + (L * (k + 0.5)) / count);
    main.push(k % 4 === firstMain);
  }
  return { ribs, main };
}

/** The intake stretches: main-branch tunnels of kind 'intake'. Falls back to the layout's own numbers without the terrain pass. */
export function planRuns(ctx: BuildContext): Run[] {
  const runs: Run[] = [];
  const L = ctx.spline.mainLength;
  const defs = ctx.layout.tunnels.map((t, i) => ({ t, i })).filter((d) => d.t.branch === 0 && d.t.kind === 'intake');
  for (const { t, i } of defs) {
    const front = t.s0 < L * 0.5; // the tunnel that starts the lap vs the final approach before the seam
    const s0 = t.s0;
    const s1 = Math.min(t.s1, front ? t.s1 : L);
    const len = s1 - s0;
    const count = front ? RIB_COUNT : Math.max(3, Math.round(len / 11.4));
    const plan = ribPlan(s0, s1, count, front ? 1 : 0);
    const rows: number[] = [];
    const step = front ? len : 20;
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k <= n; k++) rows.push(s0 + (len * k) / n);
    runs.push({
      id: front ? 'intake' : 'rear', shell: shellFor(ctx, i, t.height), s0, s1, ribs: plan.ribs, main: plan.main,
      straight: front, rows,
    });
  }
  return runs;
}

export const intakeLane = (tf: TF, u: number, h: number, d = 0): V3 => tf.p(u, h, d);
