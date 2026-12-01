/**
 * Named stages with four outcomes, so that a half-wired game gives a useful report:
 *   PASS     it works
 *   MISSING  a part is not built or not connected yet (throw new Missing(what, where to fix it))
 *   FAIL     it is there and does the wrong thing
 *   SKIP     a stage it depends on did not pass
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export class Missing extends Error {
  constructor(what, todo = '') {
    super(what);
    this.name = 'Missing';
    this.todo = todo;
  }
}

const say = (line) => console.log(line);
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

export function createRunner({ outDir }) {
  mkdirSync(outDir, { recursive: true });
  const results = [];
  const byName = new Map();
  const warnings = [];
  let current = null;
  let capture = async () => [];

  const passed = (name) => byName.get(name)?.status === 'PASS';

  const banner = (record) => {
    const bar = '#'.repeat(78);
    say(`\n${bar}\n# MP-SMOKE ${record.status === 'FAIL' ? 'FAILED' : 'INCOMPLETE'} at step "${record.name}"`);
    for (const line of record.detail.split('\n')) say(`#   ${line}`);
    if (record.todo) say(`#   to do: ${record.todo}`);
    for (const shot of record.screenshots) say(`#   screenshot: ${shot}`);
    say(`${bar}\n`);
  };

  /** Screenshots and page state, taken while the failure is still on screen. */
  const takeEvidence = async (record, tag) => {
    try {
      const files = await Promise.race([capture(`${record.id}-${tag}`, tag !== 'ok'), delay(25_000, [])]);
      record.screenshots.push(...files);
    } catch (error) {
      record.notes.push(`could not take screenshots: ${error.message}`);
    }
  };

  async function stage(name, { needs = [], timeoutMs = 60_000 } = {}, work) {
    const id = `${String(results.length + 1).padStart(2, '0')}-${name}`;
    const record = { id, name, status: 'RUNNING', ms: 0, detail: '', todo: '', notes: [], screenshots: [] };
    results.push(record);
    byName.set(name, record);
    const blocker = needs.find((need) => !passed(need));
    if (blocker !== undefined) {
      record.status = 'SKIP';
      record.detail = `needs "${blocker}", which is ${byName.get(blocker)?.status ?? 'not run'}`;
      say(`[mp-smoke] ${id}: SKIP (${record.detail})`);
      return record;
    }

    let abandoned = false;
    const alive = () => {
      if (abandoned) throw new Error('stage abandoned');
    };
    const context = {
      name,
      note(text) {
        record.notes.push(text);
        say(`    - ${text}`);
      },
      warn(text) {
        warnings.push(`${name}: ${text}`);
        record.notes.push(`WARNING ${text}`);
        say(`    ! ${text}`);
      },
      async sleep(ms) {
        await delay(ms);
        alive();
      },
      /** Polls `probe` until it returns something truthy, and returns that. */
      async until(probe, { timeoutMs: limit = 15_000, everyMs = 200, what, detail }) {
        const deadline = Date.now() + limit;
        let lastError = null;
        for (;;) {
          alive();
          try {
            const value = await probe();
            if (value) return value;
            lastError = null;
          } catch (error) {
            if (error instanceof Missing) throw error;
            if (error.fatal) throw error;
            lastError = error;
          }
          if (Date.now() >= deadline) {
            let extra = lastError ? ` (last error: ${lastError.message})` : '';
            if (detail) extra += `\n${await Promise.resolve(detail()).catch((e) => `no detail: ${e.message}`)}`;
            throw new Error(`timed out after ${seconds(limit)} waiting for ${what}${extra}`);
          }
          await delay(everyMs);
        }
      },
      async shot(tag = 'ok') {
        await takeEvidence(record, tag);
      },
    };

    say(`[mp-smoke] ${id} ...`);
    current = record;
    const started = Date.now();
    let timer;
    try {
      const detail = await Promise.race([
        work(context),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`the stage did not finish within ${seconds(timeoutMs)}`)), timeoutMs);
        }),
      ]);
      record.status = 'PASS';
      record.detail = typeof detail === 'string' ? detail : '';
    } catch (error) {
      const missing = error instanceof Missing;
      record.status = missing ? 'MISSING' : 'FAIL';
      record.detail = error.message || String(error);
      record.todo = missing ? error.todo : '';
    } finally {
      abandoned = true;
      clearTimeout(timer);
      record.ms = Date.now() - started;
    }
    if (record.status !== 'PASS') {
      await takeEvidence(record, record.status);
      banner(record);
    }
    say(`[mp-smoke] ${id}: ${record.status} in ${seconds(record.ms)}${record.status === 'PASS' && record.detail ? `: ${record.detail}` : ''}`);
    current = null;
    return record;
  }

  function summary(extra = {}) {
    say(`\n${'='.repeat(78)}\nMP-SMOKE SUMMARY\n${'='.repeat(78)}`);
    for (const r of results) say(`  ${r.status.padEnd(8)} ${r.name}`);
    const of = (status) => results.filter((r) => r.status === status);
    if (warnings.length > 0) {
      say('\nWARNINGS');
      for (const w of warnings) say(`  - ${w}`);
    }
    if (of('FAIL').length > 0) {
      say('\nBROKEN');
      for (const r of of('FAIL')) say(`  - ${r.name}: ${r.detail.split('\n')[0]}`);
    }
    if (of('MISSING').length > 0) {
      say('\nWHAT IS LEFT');
      for (const r of of('MISSING')) say(`  - ${r.name}: ${r.detail.split('\n')[0]}${r.todo ? `\n      to do: ${r.todo}` : ''}`);
    }
    if (of('SKIP').length > 0) {
      say('\nNOT TESTED YET');
      for (const r of of('SKIP')) say(`  - ${r.name} (${r.detail})`);
    }
    const counts = ['PASS', 'MISSING', 'FAIL', 'SKIP'].map((s) => `${of(s).length} ${s}`).join(', ');
    say(`\n${counts}`);
    const report = join(outDir, 'report.json');
    writeFileSync(report, `${JSON.stringify({ ...extra, counts, warnings, stages: results }, null, 2)}\n`);
    say(`Report and screenshots: ${outDir}`);
  }

  return {
    outDir,
    results,
    stage,
    summary,
    passed,
    statusOf: (name) => byName.get(name)?.status ?? null,
    /** capture(tag, withDiagnostics) returns the files it wrote. */
    setCapture(fn) {
      capture = fn;
    },
    /** For the watchdog and Ctrl+C: name the step that was running and keep what can still be seen. */
    async interrupt(reason) {
      const record = current;
      if (!record) return;
      record.status = 'FAIL';
      record.detail = reason;
      await takeEvidence(record, 'INTERRUPTED');
      banner(record);
    },
    get currentStage() {
      return current?.name ?? null;
    },
    exitCode(allowMissing) {
      if (results.some((r) => r.status === 'FAIL')) return 1;
      if (results.some((r) => r.status === 'MISSING')) return allowMissing ? 0 : 3;
      return 0;
    },
  };
}
