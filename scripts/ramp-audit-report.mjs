#!/usr/bin/env node
/**
 * Turns the JSON lines of tests/ramp-audit.audit.test.ts into tables.
 *   node scripts/ramp-audit-report.mjs <dir> [tag] [--min-air 0.8] [--md]
 * One row per ramp: pass rate against the bar for a player at 70 kt and up on the ramp's line, median air time at
 * three speeds, speed lost, where it lands, and the other groups (Overdrive, rivals, vault timing, beat phase).
 */
import { readdirSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const dir = args[0] ?? '/tmp/ramp-audit';
const tag = args[1] && !args[1].startsWith('--') ? args[1] : 'run';
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? Number(args[i + 1]) : d; };
const MIN_AIR = flag('--min-air', 0.8);
const MAX_LOSS = flag('--max-loss', 0.15);

const rows = [];
for (const f of readdirSync(dir)) {
  if (!f.endsWith(`.${tag}.jsonl`)) continue;
  for (const line of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) if (line.trim()) rows.push(JSON.parse(line));
}

const med = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const pct = (a) => (a.length ? Math.round((100 * a.filter(Boolean).length) / a.length) : NaN);
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');

/**
 * The bar. `minAir` is per ramp (set pieces ask for more). The whole jump counts: `faults` (tests/support/rampRig.ts
 * flightFaults) names whatever went wrong in the flight and the landing. The feeder ramp of a jump secret is held to
 * where it puts the boat (on the secret, cleanly), not to the length of the flight.
 */
export function works(r, minAir) {
  if (!r.launched || r.speedLoss > MAX_LOSS || r.missed || (r.faults ?? []).length) return false;
  return r.secretBranch >= 0 ? r.reachedSecret : r.airS >= minAir && r.landInside && !r.needsReset;
}

// a feeder that needs the Surge Vault gets a second row for the same grid driven without it, judged as an ordinary jump
for (const r of [...rows]) if (r.group === 'plain') rows.push({ ...r, group: 'human', row: ' no vault' });
const key = (r) => `${r.track}:${r.ramp}${r.row ?? ''}`;
const groups = new Map();
for (const r of rows) {
  if (!groups.has(key(r))) groups.set(key(r), []);
  groups.get(key(r)).push(r);
}

const lines = [];
lines.push(`| ramp | kind HxL | vmax kt | n | WORKS% (player, >=70 kt on line) | clean% | air@70 | air@100 | air@fast | fast kt | loss% | height@fast | OD air | rival air@100 | worst fails |`);
lines.push(`|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
for (const [k, g] of [...groups].sort()) {
  const sample = g[0];
  const onLine = g.filter((r) => r.group === 'human' && r.kt >= 70 && Math.abs(r.head ?? 0) <= 8 && !r.missed && r.onDeck !== false);
  const minAir = Number(process.env.MIN_AIR_OF?.split(',').find((x) => x.startsWith(k + '='))?.split('=')[1] ?? MIN_AIR);
  const ok = onLine.map((r) => works(r, minAir));
  const at = (kt, grp = 'human') => g.filter((r) => r.group === grp && r.kt === kt && !r.missed);
  const fastKt = Math.max(...g.filter((r) => r.group === 'human').map((r) => r.kt));
  const nearest = (kt, grp) => { const ks = g.filter((r) => r.group === grp).map((r) => r.kt); if (!ks.length) return kt; return ks.reduce((a, b) => (Math.abs(b - kt) < Math.abs(a - kt) ? b : a)); };
  const fails = onLine.filter((r) => !works(r, minAir));
  const why = new Map();
  for (const r of fails) {
    const w = !r.launched ? 'no launch' : r.secretBranch >= 0 ? (!r.reachedSecret ? 'missed secret' : r.faults?.[0]?.replace(/@.*| from .*/, '') ?? 'other')
      : r.airS < minAir ? 'short air' : r.speedLoss > MAX_LOSS ? 'slowed on deck' : r.faults?.length ? r.faults[0].replace(/@.*| from .*/, '') : 'other';
    why.set(w, (why.get(w) ?? 0) + 1);
  }
  const top = [...why].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w, n]) => `${w} x${n}`).join(', ');
  const clean = pct(onLine.map((r) => !(r.faults ?? []).length));
  lines.push(`| ${k} | ${sample.rampKind} ${Number(sample.rampHeight).toFixed(2)}x${sample.rampLength} | ${sample.vmax ?? '-'} | ${g.length} | ${pct(ok)} (n ${ok.length}) | ${clean} | ${f2(med(at(70).map((r) => r.airS)))} | ${f2(med(at(100).map((r) => r.airS)))} | ${f2(med(at(fastKt).map((r) => r.airS)))} | ${fastKt} | ${f1(100 * med(onLine.map((r) => r.speedLoss)))} | ${f1(med(at(fastKt).map((r) => r.heightM)))} | ${f2(med(g.filter((r) => r.group === 'overdrive').map((r) => r.airS)))} | ${f2(med(at(nearest(100, 'rival'), 'rival').map((r) => r.airS)))} | ${top} |`);
}
console.log(lines.join('\n'));
