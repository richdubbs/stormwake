#!/usr/bin/env node
/**
 * Writes a craft as the game builds it now to an OBJ named for src/boats/crafts/meshCraft.ts, plus a JSON of its rig
 * (part pivots and motion), anchors and size. A modelling reference, and the round-trip test of the mesh path.
 *
 *   node dev/boats-export.mjs valkyrie artifacts/blender/reference
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const [id = 'valkyrie', out = 'artifacts/blender/reference'] = process.argv.slice(2);
const server = await createServer({ logLevel: 'error', server: { middlewareMode: true, hmr: false } });
try {
  const { CraftBuilder } = await server.ssrLoadModule('/src/boats/kit/craftBuilder.ts');
  const { getCraft } = await server.ssrLoadModule('/src/boats/crafts/index.ts');
  const { BOAT_BY_ID } = await server.ssrLoadModule('/src/boats/boatCatalog.ts');
  const codes = await server.ssrLoadModule('/src/boats/kit/codes.ts');

  const spec = BOAT_BY_ID[id];
  const builder = new CraftBuilder(spec, 'hero');
  getCraft(id).build(builder);
  const build = builder.finalize();
  const parts = build.rig.parts;
  const nameOf = (table, value) => Object.keys(table).find((k) => table[k] === value) ?? `?${value}`;
  const tables = { paint: codes.PaintCode, trim: codes.TrimCode, emissive: codes.EmissiveCode, glass: { NONE: 0 } };

  let obj = `# ${id}: bow -Z, starboard +X, up +Y, waterline y = 0, metres\n`;
  let base = 1;
  const counts = {};
  for (const [group, table] of Object.entries(tables)) {
    const g = build.geometries[group];
    if (!g) continue;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const code = g.getAttribute('aCode');
    const part = g.getAttribute('aPart');
    const aux = g.getAttribute('aAux');
    const index = g.getIndex();
    const pieces = new Map();
    for (let t = 0; t < index.count; t += 3) {
      const a = index.getX(t);
      const codeName = group === 'glass' ? 'NONE' : nameOf(table, code.getX(a));
      if (group === 'emissive' && codeName === 'LED') continue; // the game adds the gauge itself
      const p = part.getX(a);
      let name = `${group}__${codeName}__${p === 0 ? 'root' : parts[p].name}`;
      if (group === 'emissive' && codeName === 'RAMP') name += `__${+aux.getX(a).toFixed(3)}_${+aux.getY(a).toFixed(3)}`;
      if (!pieces.has(name)) pieces.set(name, []);
      pieces.get(name).push(a, index.getX(t + 1), index.getX(t + 2));
    }
    for (const [name, ids] of pieces) {
      obj += `o ${name}\n`;
      const remap = new Map();
      for (const i of ids) {
        if (remap.has(i)) continue;
        remap.set(i, base++);
        obj += `v ${pos.getX(i).toFixed(5)} ${pos.getY(i).toFixed(5)} ${pos.getZ(i).toFixed(5)}\n`;
        obj += `vn ${nor.getX(i).toFixed(4)} ${nor.getY(i).toFixed(4)} ${nor.getZ(i).toFixed(4)}\n`;
      }
      for (let t = 0; t < ids.length; t += 3) {
        obj += `f ${[0, 1, 2].map((k) => `${remap.get(ids[t + k])}//${remap.get(ids[t + k])}`).join(' ')}\n`;
      }
      counts[name] = ids.length / 3;
    }
  }

  const dir = resolve(out);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, `${id}.obj`), obj);
  const round = (v) => (v && typeof v.toArray === 'function' ? v.toArray() : v);
  const rig = parts.map((p, i) => ({ index: i, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, round(v)])) }));
  writeFileSync(resolve(dir, `${id}.rig.json`), JSON.stringify({
    spec: { id: spec.id, length: spec.length, beam: spec.beam },
    bounds: { min: build.bounds.min.toArray(), max: build.bounds.max.toArray() },
    rig,
    anchors: build.anchors,
    plumes: build.plumes,
    triangles: counts,
  }, null, 1));
  console.log(`${id}: ${Object.keys(counts).length} pieces, ${Object.values(counts).reduce((a, b) => a + b, 0)} triangles -> ${dir}`);
} finally {
  await server.close();
}
