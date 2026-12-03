// Drives the player's hull over every ramp of the chosen courses in the REAL game on a machine with a GPU and writes a
// frame sequence per ramp, so a person can LOOK at each ramp: is the deck drawn where the hull climbs it, does the lip
// match the place the hull leaves, is the landing where the picture says.
//
//   node scripts/smoke.mjs /index.html?debug --steps dev/ramp-capture.mjs --size 1280x720 --timeout 3000000
//   RAMP_COURSES=frostmaw,kowloon,caldera,synesthesia RAMP_KT=100 RAMP_ONLY=frostmaw:3,caldera:3 \
//     node scripts/smoke.mjs /index.html?debug --steps dev/ramp-capture.mjs --timeout 3000000
//
// Output (RAMP_OUT, default artifacts/ramp-capture): <course>-r<ramp>-<frame>.png for every frame, ramp-capture.json (the
// hull's position, speed and airborne flag at every frame) and index.html (a contact sheet, one row per ramp).
//
// The run: window.__sw.rampRun starts a solo race, lets its countdown run out, puts the hull on the ramp's axis up to 70 m
// before its foot (less where the channel bends away from the axis) at RAMP_KT, bow along the ramp, and holds the race there;
// the script then drives it on 0.15 s at a time (window.__sw.rampDrive: holds RAMP_KT, steers down the axis to the lip and
// along the middle of the channel after it), taking a screenshot after each step. The race never moves between steps, so the
// frames are evenly spaced however long a screenshot takes. It is a plain run at the ramp, not the line of a player
// (tests/support/rampRig.ts drives that), and it presses no Surge Vault.
//
// WHAT THIS CANNOT SAY. The numbers in the JSON come from the simulation; what only your eyes can check is:
//   - the ramp's deck (the mesh) stands where the hull climbs: the hull's keel meets the surface as it goes up, no gap, no sinking
//     into a wedge;
//   - the lip is where the hull leaves the surface (frame of the first airborne=true);
//   - a wedge that stands in a wave trough does not show its body or a step at its foot (the scenery wedge is drawn from the
//     same grade-fitted definition as the collider, but the deck's run-on behind the foot is physics only);
//   - the flight is not cut by scenery (a curtain, a gantry, a cable);
//   - the landing is on the water the picture shows, not on a wall or in the air;
//   - catastrophe ramps (calving slab, monorail span, rig plank, fallen pipe, petal) are drawn in place after the event, and the
//     route ramps of the hidden routes (Ice-Bridge Vault, Atrium Skylight, Geyser Ledge) show where they put the hull.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const COURSES = (process.env.RAMP_COURSES || 'frostmaw,kowloon,caldera,synesthesia').split(',');
const KT = Number(process.env.RAMP_KT || 100);
const OUT = resolve(process.env.RAMP_OUT || 'artifacts/ramp-capture');
const ONLY = process.env.RAMP_ONLY ? new Set(process.env.RAMP_ONLY.split(',')) : null;
const STEP_S = Number(process.env.RAMP_STEP || 0.15);
const FRAMES = Number(process.env.RAMP_FRAMES || 36);

export default async function ({ page, log }) {
  mkdirSync(OUT, { recursive: true });
  await page.waitForFunction('window.__ready === true && window.__sw', null, { timeout: 240000 });
  const report = [];
  for (const course of COURSES) {
    // how many ramps: ask the game for the layout through a throwaway rampRun on ramp 0, then probe upward until it says no
    for (let ramp = 0; ramp < 24; ramp++) {
      if (ONLY && !ONLY.has(`${course}:${ramp}`)) {
        const probe = await page.evaluate(`window.__sw.rampRun('${course}', ${ramp}, ${KT})`);
        if (typeof probe === 'string' && probe.startsWith('no ramp')) break;
        continue;
      }
      const res = await page.evaluate(`window.__sw.rampRun('${course}', ${ramp}, ${KT})`);
      if (res !== 'ok') { if (String(res).startsWith('no ramp')) break; log(`${course}:${ramp} ${res}`); continue; }
      const frames = [];
      for (let f = 0; f < FRAMES; f++) {
        await page.evaluate(`window.__sw.rampDrive(${STEP_S})`);
        const snap = await page.evaluate('window.__sw.snapshot()');
        const file = `${course}-r${ramp}-${String(f).padStart(2, '0')}.png`;
        await page.screenshot({ path: resolve(OUT, file) });
        frames.push({ file, t: snap.time, speedKt: snap.speedKt, pos: snap.pos, branch: snap.branch, airborne: snap.airborne, finite: snap.finite });
        if (!snap.finite) { log(`${course}:${ramp} NON-FINITE state at frame ${f}`); break; }
      }
      report.push({ course, ramp, kt: KT, frames });
      log(`${course}:${ramp} ${frames.length} frames, ${frames.filter((x) => x.airborne).length} airborne, peak y ${Math.max(...frames.map((x) => x.pos[1])).toFixed(1)}, start ${frames[0]?.speedKt} kt, end ${frames.at(-1)?.speedKt} kt`);
    }
  }
  writeFileSync(resolve(OUT, 'ramp-capture.json'), JSON.stringify(report, null, 1));
  const rows = report.map((r) => `<h3>${r.course} ramp ${r.ramp} at ${r.kt} kt</h3><div style="display:flex;flex-wrap:wrap;gap:2px">` +
    r.frames.map((f) => `<figure style="margin:0;width:240px"><img src="${f.file}" width="240"><figcaption style="font:10px monospace">t ${f.t} ${f.speedKt} kt y ${f.pos[1]}${f.airborne ? ' AIR' : ''}</figcaption></figure>`).join('') + '</div>').join('\n');
  writeFileSync(resolve(OUT, 'index.html'), `<!doctype html><meta charset="utf-8"><title>ramp capture</title><body style="background:#111;color:#ddd;font:14px sans-serif">${rows}</body>`);
  log(`wrote ${report.length} ramp runs to ${OUT}. The pictures say nothing until someone has looked: see the list at the top of dev/ramp-capture.mjs.`);
}
