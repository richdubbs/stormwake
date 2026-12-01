#!/usr/bin/env node
/**
 * npm run package:win
 *
 * Builds the game and the host server and zips them with the Windows launchers and the third-party licence notices
 * in packaging/windows/ into release/STORMWAKE-v<version>-<build>-windows.zip. The build id is in the name because everyone in an online race
 * needs the same one, and so that an earlier release zip is not overwritten by a different game.
 *
 *   --skip-typecheck   package even if tsc has not passed
 *   --out <dir>        write the zip somewhere other than release/
 *
 * Nothing is installed or downloaded, dist/ and dist-server/ are left alone, and the one server started here (to
 * check the bundle) listens on 127.0.0.1 only.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { buildId } from './build-id.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCES = join(ROOT, 'packaging', 'windows');
const FOLDER = 'STORMWAKE';
const LAUNCHERS = ['Play STORMWAKE.cmd', 'Host STORMWAKE.cmd', 'serve.ps1', 'README.txt', 'THIRD-PARTY-NOTICES.txt'];
const SERVER_FILE = 'server/stormwake-server.mjs';
/** ws tries to load these native helpers and works without them. */
const OPTIONAL_IMPORTS = new Set(['bufferutil', 'utf-8-validate']);
const BUILD_ATTEMPTS = 3;

function parseArgs(argv) {
  const options = { typecheck: true, out: join(ROOT, 'release') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--skip-typecheck') options.typecheck = false;
    else if (argv[i] === '--out' && argv[i + 1]) options.out = resolve(argv[++i]);
    else throw new Error(`unknown option "${argv[i]}" (use --skip-typecheck or --out <dir>)`);
  }
  return options;
}

/** Runs one of the project's own tools with this Node, so that no shell or .cmd shim is involved. */
function runTool(script, args, env = process.env) {
  const result = spawnSync(process.execPath, [join(ROOT, 'node_modules', script), ...args],
    { cwd: ROOT, env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${script} ${args.join(' ')} failed`);
}

function typecheck() {
  try {
    runTool('typescript/bin/tsc', ['--noEmit']);
    runTool('typescript/bin/tsc', ['--noEmit', '-p', 'server/tsconfig.json']);
  } catch (error) {
    throw new Error(`${error.message}\nFix the type errors, or pass --skip-typecheck `
      + '(npm run package:win -- --skip-typecheck) if they are only in tests or dev pages.');
  }
}

/** The id of what is in src/ right now, ignoring any STORMWAKE_BUILD_ID override. */
function sourceId() {
  const override = process.env.STORMWAKE_BUILD_ID;
  delete process.env.STORMWAKE_BUILD_ID;
  try {
    return buildId(ROOT);
  } finally {
    if (override !== undefined) process.env.STORMWAKE_BUILD_ID = override;
  }
}

/** Builds the game and the server under one id. Returns the id. */
function buildBoth(folder) {
  for (let attempt = 1; ; attempt++) {
    const before = sourceId();
    const id = buildId(ROOT); // the override if there is one (this also validates it), else `before`
    const env = { ...process.env, STORMWAKE_BUILD_ID: id };
    runTool('vite/bin/vite.js', ['build', '--outDir', join(folder, 'game'), '--emptyOutDir'], env);
    runTool('vite/bin/vite.js',
      ['build', '--config', 'vite.server.config.ts', '--outDir', join(folder, 'server'), '--emptyOutDir'], env);
    // Both builds carry the same id, so they must have been made from the same files.
    if (sourceId() === before) return id;
    if (attempt === BUILD_ATTEMPTS) throw new Error('src/ changed during every build. Try again once edits stop.');
    console.warn('\nsrc/ changed during the build; building both again.\n');
  }
}

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** serve.ps1 must know the content type of everything the game build emits: a module with the wrong one will not load. */
function checkContentTypes(gameFiles) {
  const script = readFileSync(join(SOURCES, 'serve.ps1'), 'utf8');
  const known = new Set([...script.matchAll(/^\s*'(\.[a-z0-9]+)'\s*=/gm)].map((match) => match[1]));
  const unknown = gameFiles.filter((file) => !known.has(extname(file).toLowerCase()));
  if (unknown.length > 0) {
    throw new Error(`packaging/windows/serve.ps1 has no content type for:\n  ${unknown.join('\n  ')}`);
  }
}

/** Imports that would need a node_modules folder on the host's PC. */
function foreignImports(code) {
  const patterns = [
    /^(?:import|export)\b[^\n"']*?\bfrom\s*["']([^"'\n]+)["']/gm,
    /^import\s*["']([^"'\n]+)["']/gm,
    /\b(?:__require|require|import)\(\s*["']([^"'\n]+)["']\s*\)/g,
  ];
  const names = patterns.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1]));
  return [...new Set(names)].filter((name) => !isBuiltin(name) && !OPTIONAL_IMPORTS.has(name));
}

/**
 * Runs the staged server from the staged folder, which has no node_modules: it must report the build id and start on
 * 127.0.0.1 (on any free port). Returns whether it can run a race, as opposed to only a lobby.
 */
async function checkServer(folder, id) {
  const foreign = foreignImports(readFileSync(join(folder, SERVER_FILE), 'utf8'));
  if (foreign.length > 0) throw new Error(`the server bundle imports packages it does not contain: ${foreign.join(', ')}`);

  const version = spawnSync(process.execPath, [SERVER_FILE, '--version'],
    { cwd: folder, encoding: 'utf8', timeout: 20_000 });
  if (version.status !== 0 || !version.stdout.trim().endsWith(`build ${id}`)) {
    throw new Error(`the bundled server did not report build ${id}:\n${version.stdout}${version.stderr}`);
  }

  const child = spawn(process.execPath, [SERVER_FILE, '--listen', '127.0.0.1', '--port', '0'],
    { cwd: folder, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = new Promise((done) => child.once('close', done));
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; });
  try {
    const deadline = Date.now() + 20_000;
    while (!output.includes('Press Ctrl+C') && child.exitCode === null && Date.now() < deadline) await delay(50);
    await delay(300); // any note about what is missing follows the start-up lines
    if (!/Listening only on 127\.0\.0\.1, port \d+\./.test(output)) {
      throw new Error(`the bundled server did not start:\n${output}`);
    }
  } finally {
    child.kill();
    await closed;
  }
  return !output.includes('no race simulation authority');
}

/** Lines for the README when this copy cannot yet do what the rest of it describes; '' when it can. */
function onlineStatus(gameConnects, serverRaces) {
  if (gameConnects && serverRaces) return '';
  const lines = ['', '*** ONLINE RACING IS NOT FINISHED IN THIS COPY ***'];
  if (!gameConnects) {
    lines.push('- The game is not connected to online play yet, so you cannot host or join', '  a race from its menus.');
  }
  if (!serverRaces) {
    lines.push('- The host server cannot run a race yet. It can only hold a lobby.');
  }
  lines.push('The notes below on hosting and joining describe the finished feature.');
  return `${lines.join('\n')}\n`;
}

/** Copies the launchers with CRLF endings (cmd.exe can miss labels in LF files; the checkout is LF). */
function writeLaunchers(folder, id, status) {
  for (const name of LAUNCHERS) {
    let text = readFileSync(join(SOURCES, name), 'utf8').replaceAll('\r\n', '\n');
    if (name === 'README.txt') {
      text = text.replace('{{BUILD}}', () => id).replace('{{ONLINE_STATUS}}\n', () => `${status}\n`);
    }
    // Windows PowerShell and cmd.exe read these in the PC's own code page.
    if (/[^\t\n\x20-\x7e]/.test(text)) throw new Error(`packaging/windows/${name} must be plain ASCII`);
    writeFileSync(join(folder, name), text.replaceAll('\n', '\r\n'));
  }
}

/** A plain deflate zip with '/' in its names (Compress-Archive in Windows PowerShell writes '\'). */
function writeZip(zipPath, entries) {
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const signature = (value) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const files = [];
  const directory = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    // The 26 bytes that the local and central headers share.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0); // version needed
    shared.writeUInt16LE(0x0800, 2); // names are UTF-8
    shared.writeUInt16LE(8, 4); // deflate
    shared.writeUInt16LE(dosTime, 6);
    shared.writeUInt16LE(dosDate, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBytes.length, 22);
    const file = Buffer.concat([signature(0x04034b50), shared, nameBytes, packed]);
    const tail = Buffer.alloc(14); // comment, disk and attributes are zero
    tail.writeUInt32LE(offset, 10);
    // 20 = made by: MS-DOS, format 2.0
    directory.push(Buffer.concat([signature(0x02014b50), Buffer.from([20, 0]), shared, tail, nameBytes]));
    files.push(file);
    offset += file.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  // Written aside and renamed, so a failed run never leaves half a zip under the real name.
  writeFileSync(`${zipPath}.tmp`, Buffer.concat([...files, central, end]));
  renameSync(`${zipPath}.tmp`, zipPath);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (typeof crc32 !== 'function') throw new Error('packaging needs Node 22.2 or newer');
  if (options.typecheck) typecheck();
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

  const stage = mkdtempSync(join(tmpdir(), 'stormwake-package-'));
  try {
    const folder = join(stage, FOLDER);
    const id = buildBoth(folder);

    const gameFolder = join(folder, 'game');
    // The host server and serve.ps1 read this to tell one copy of the game from another.
    writeFileSync(join(gameFolder, 'build.txt'), `${id}\n`);
    const gameFiles = listFiles(gameFolder);
    checkContentTypes(gameFiles);
    // Only the online client uses the build id, so a bundle without it cannot join anything.
    const gameConnects = gameFiles.some((file) => file.endsWith('.js') && readFileSync(file, 'utf8').includes(id));
    const serverRaces = await checkServer(folder, id);
    writeLaunchers(folder, id, onlineStatus(gameConnects, serverRaces));

    const entries = listFiles(folder)
      .map((file) => ({ name: relative(stage, file).split(sep).join('/'), data: readFileSync(file) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    // The id goes into a file name, and an override may hold characters that Windows refuses there.
    const zipName = `STORMWAKE-v${version}-${id.replace(/[^A-Za-z0-9._-]/g, '_')}-windows.zip`;
    mkdirSync(options.out, { recursive: true });
    const zipPath = join(options.out, zipName);
    writeZip(zipPath, entries);

    console.log(`\nPackaged ${entries.length} files, build ${id}:\n  ${zipPath}`);
    console.log(`  ${(readFileSync(zipPath).length / 1024 / 1024).toFixed(2)} MB. The bundled server started on 127.0.0.1.`);
    if (!gameConnects) {
      console.warn('\nWARNING: online play is not connected in the game build (it never uses the build id).');
    }
    if (!serverRaces) {
      console.warn('\nWARNING: the host server has no race authority. Online races cannot run in this zip.');
    }
    if (!gameConnects || !serverRaces) console.warn('The README.txt in the zip says so.');
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`\nPackaging failed: ${error.message}`);
  process.exitCode = 1;
});
