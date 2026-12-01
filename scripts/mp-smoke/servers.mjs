/**
 * What the smoke test runs against: the two builds (checked, never made here), the host server as a child process,
 * and a static server for the game. Both servers listen on 127.0.0.1 only, on ports Windows picks, so they cannot
 * collide with (or reach) a copy of the game that is already being played on 4173 or 24565.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { buildId } from '../build-id.mjs';

const LOOPBACK = '127.0.0.1';
/** A sentence only the online client has (src/net/client/endMessages.ts), so it shows the client is in the bundle. */
const CLIENT_MARKER = 'could not get it back within 60 seconds';
/** What the server prints while it can only hold a lobby (server/cli.ts). */
const NO_AUTHORITY = 'no race simulation authority';

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

export function sourceBuildId(root) {
  const override = process.env.STORMWAKE_BUILD_ID;
  delete process.env.STORMWAKE_BUILD_ID;
  try {
    return buildId(root);
  } finally {
    if (override !== undefined) process.env.STORMWAKE_BUILD_ID = override;
  }
}

export function inspectServerBuild(serverFile) {
  if (!existsSync(serverFile)) {
    throw new Error(`the host server is not built: ${serverFile} does not exist.\nBuild it with: npm run build:server`);
  }
  const run = spawnSync(process.execPath, [serverFile, '--version'], { encoding: 'utf8', timeout: 20_000 });
  const match = /protocol (\d+), build (\S+)/.exec(run.stdout ?? '');
  if (run.status !== 0 || !match) {
    throw new Error(`"${serverFile} --version" failed (exit ${run.status}):\n${run.stdout}${run.stderr}`.trim());
  }
  return { protocol: Number(match[1]), build: match[2], builtAt: statSync(serverFile).mtime };
}

/** `serverBuild` may be null when there is no server build to compare with. */
export function inspectGameBuild(gameDir, serverBuild) {
  const index = join(gameDir, 'index.html');
  if (!existsSync(index)) {
    throw new Error(`the game is not built: ${index} does not exist.\n`
      + 'Build it with: npm run build (or "npx vite build" to skip the typecheck)');
  }
  const html = readFileSync(index, 'utf8');
  const absent = [...html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"?#]+)"/g)]
    .map((m) => m[1]).filter((file) => !existsSync(join(gameDir, file)));
  if (absent.length > 0) throw new Error(`${index} refers to files that are not there: ${absent.join(', ')}`);
  let hasClient = false;
  let hasServerId = false;
  for (const file of listFiles(gameDir)) {
    if (!file.endsWith('.js')) continue;
    const code = readFileSync(file, 'utf8');
    hasClient ||= code.includes(CLIENT_MARKER);
    hasServerId ||= serverBuild !== null && code.includes(serverBuild);
  }
  return { hasClient, hasServerId, builtAt: statSync(index).mtime };
}

/** Starts the built server on a free loopback port and reads what it prints for the host. */
export async function startHostServer(serverFile, { timeoutMs = 30_000 } = {}) {
  const child = spawn(process.execPath, [resolve(serverFile), '--listen', LOOPBACK, '--port', '0'],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (data) => {
      output += data;
      if (output.length > 400_000) output = output.slice(-200_000);
    });
  }
  let exited = null;
  const closed = new Promise((done) => child.once('close', (code, signal) => {
    exited = { code, signal };
    done();
  }));
  const killOnExit = () => child.kill();
  process.once('exit', killOnExit);
  const stop = async () => {
    process.off('exit', killOnExit);
    if (!exited) child.kill();
    await Promise.race([closed, delay(5000)]);
  };

  const deadline = Date.now() + timeoutMs;
  while (!output.includes('Press Ctrl+C') && !exited && Date.now() < deadline) await delay(50);
  await delay(250); // the note about a missing authority follows the start-up lines
  const port = /Listening only on 127\.0\.0\.1, port (\d+)\./.exec(output)?.[1];
  const code = /Join code:\s+([0-9A-Z]{4}-[0-9A-Z]{4})/.exec(output)?.[1];
  const hostKey = /Host key:\s+([0-9a-f]{32})/.exec(output)?.[1];
  if (!port || !code || !hostKey || exited) {
    await stop();
    throw new Error(`the host server did not start properly (port ${port ?? '?'}, `
      + `exit ${exited ? exited.code : 'none'}):\n${output.trim()}`);
  }
  const startup = output;
  return {
    port: Number(port),
    code,
    hostKey,
    hasAuthority: !startup.includes(NO_AUTHORITY),
    /** The server window, with this run's secrets removed. */
    log: () => output.replaceAll(hostKey, '<host key>').replaceAll(code, '<join code>'),
    get exited() {
      return exited;
    },
    stop,
  };
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

/** The built game, read only, from this folder only. */
export async function startStaticServer(directory) {
  const root = resolve(directory);
  const server = createServer((request, response) => {
    let path;
    try {
      path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (path === '/favicon.ico') {
      response.writeHead(204).end();
      return;
    }
    const file = resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`);
    let info = null;
    try {
      if (file.startsWith(root + sep)) info = statSync(file);
    } catch {
      info = null;
    }
    if (!info?.isFile()) {
      response.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(response);
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen({ host: LOOPBACK, port: 0 }, done);
  });
  const url = `http://${LOOPBACK}:${server.address().port}`;
  const probe = await fetch(`${url}/index.html`, { signal: AbortSignal.timeout(5000) });
  if (!probe.ok) throw new Error(`the static server answered ${probe.status} for index.html`);
  await probe.arrayBuffer();
  return {
    url,
    close: () => new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}
