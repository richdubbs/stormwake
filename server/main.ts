/**
 * Entry point of the host server (bundled to dist-server/stormwake-server.mjs). Run without options it listens for
 * friends on port 24565 on every interface; see cli.ts for the options.
 */
import { createRaceAuthority } from '../src/net/sync/AuthorityRace';
import { runCommand } from './cli';

const result = await runCommand(process.argv.slice(2), {
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
  // The race simulation: AI boats, catastrophes, standings and the course's state run here on the host.
  createAuthority: createRaceAuthority,
});

if (typeof result === 'number') {
  process.exitCode = result;
} else {
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    console.log('Closing: telling players.');
    void result.close().then(() => process.exit(0));
  };
  // Windows: Ctrl+C is SIGINT, Ctrl+Break SIGBREAK, and closing the console window SIGHUP.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) process.on(signal, stop);
}
