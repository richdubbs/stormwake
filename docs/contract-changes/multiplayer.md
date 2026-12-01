# Contract changes: multiplayer

The new shared types live in `src/net/contracts.ts`, `src/net/uiTypes.ts` and `src/net/protocol/`.

## Changes to existing shared files

| File | Change |
| :-- | :-- |
| `src/core/types.ts` | `HudRival.human?`. |
| `src/core/contracts.ts` | `UIScreen` adds `'multiplayer'`, `'lobby'`, `'netMenu'`; `UIOptions.multiplayer?: MultiplayerUIActions`. No required member of `UIActions` or `IUI` changed. |
| `src/core/SettingsStore.ts` | `multiplayer` getter and `saveMultiplayer({name?, address?})`. The join code and host key are never stored. |
| `src/net/client/outbound.ts` | `setupMessage` returns null for a course that is not in `TRACK_IDS`. |
| `vite.config.ts` | Defines `__BUILD_ID__` (`scripts/build-id.mjs`), as `vite.server.config.ts` does. |
| `package.json` | Scripts `typecheck:server`, `build:server`, `host`, `package:win`, `mp:smoke` (the last two scripts' files belong to the packaging work). |
| `.gitignore` | `dist-server/`. |
| `tests/sim.golden.test.ts` | Golden single-player trace. Do not run it with `-u` to make a change pass. |

Dependency exception: `ws` is a build-time development dependency bundled into the host server only. The game gains
none.

## Host server and room (as built)

- `RoomOptions` also takes `tracks(track): TrackFacts` and `createAuthority`; `RoomPeer.authenticated?()` is optional.
- The authority interface is `src/net/room/authority.ts`.
- Command line: `--listen <ip>|all` and `--allow-dev-build`. `--port` alone listens on 127.0.0.1.
- A `reject` that is not about the version carries protocol 0 and an empty build.
- On resume during racing or results the room sends `go` again.
- Movement slack is 40 m per time window (not 8 m per record); a smash may be held up to 500 ms; `maxConnections` is 96.
- `RaceClock.plan` takes an optional fifth argument `localNowMs`; `SocketLike` has an optional readonly
  `bufferedAmount`.
