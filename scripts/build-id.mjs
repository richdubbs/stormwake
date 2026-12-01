/**
 * The build id that the game and the host server must share. It is the first 12 hex characters of a SHA-256 over
 * every file under src/ (sorted by posix path; path and content, with CRLF read as LF) plus the installed version of
 * the 'three' package. Set STORMWAKE_BUILD_ID to override it, e.g. to give two builds made in one go the same id.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const SENDABLE = /^[\x20-\x7e]{1,32}$/; // the protocol refuses any other 'build' string

/** Posix paths, relative to rootDir, of every file below `directory`. */
function listFiles(rootDir, directory, out) {
  for (const entry of readdirSync(join(rootDir, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) listFiles(rootDir, path, out);
    else out.push(path);
  }
  return out;
}

export function buildId(rootDir) {
  const override = process.env.STORMWAKE_BUILD_ID;
  if (override) {
    if (!SENDABLE.test(override)) throw new Error('STORMWAKE_BUILD_ID must be 1 to 32 printable ASCII characters');
    return override;
  }
  const hash = createHash('sha256');
  for (const path of listFiles(rootDir, 'src', []).sort()) {
    // latin1 maps every byte to one character and back, so only the line endings change.
    const content = readFileSync(join(rootDir, path), 'latin1').replaceAll('\r\n', '\n');
    // The NUL separators keep a path and its content from running into each other.
    hash.update(path, 'utf8').update('\0').update(content, 'latin1').update('\0');
  }
  const three = JSON.parse(readFileSync(join(rootDir, 'node_modules/three/package.json'), 'utf8'));
  hash.update(`three@${three.version}`);
  return hash.digest('hex').slice(0, 12);
}
