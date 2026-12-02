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

## Quick race (matchmaking lobby), after v0.2.0

Player and operator guide: [`../LOBBY.md`](../LOBBY.md).

**Protocol 2.** `LobbyInfo.match: { startsIn, waitLeft } | null` (null: a private room); up to 12 players in a lobby
and 12 humans on a grid; server notice `idle` and close code 4011. A lobby client sends the ordinary `hello` with an
empty code and host key. `hello` and `reject` keep their shapes.

**Server.** New `src/net/room/Matchmaker.ts` and `matchRules.ts`; `Room` has a "matched" mode (`RoomOptions.matched`,
which makes `code`, `hostKey` and `hostInfo` optional). Options `--lobby`, `--trust-proxy`, `--allow-origin`,
`--max-rooms`. Private rooms still seat the host and 7 guests.

**Matched rooms only** (private races keep v0.2.0's rules): `RaceRunOptions.rules` (`RaceRules`: load limit, 30 s for
the last loader, 100 m of new distance every 60 s, a time limit scaled to the course); retire reason `idle`; a player
who did not load, or never got going, is removed with notice `idle`; all of an outside address's seats are in one room
(`Room.admitsFellow` lets a second one join during a race); a merge never moves a waiting room into a younger wait; one
600 messages/s and 64 KiB/s allowance per outside address (`ADDRESS_RATES`, `Room.connect`'s optional fourth
argument). With `--trust-proxy`, a loopback connection without `X-Forwarded-For` counts as forwarded.

**Client and UI.**

| Where | Change |
| :-- | :-- |
| `src/net/uiTypes.ts` | `ConnectForm.mode` adds `'quick'`; `ConnectForm.lobby?`, `MultiplayerFormView.secure?`, `NetResultsView.matched?`. `blocked` now blocks join and host only. `NetOverlayModel.tags` holds 11. |
| `src/net/client/types.ts` | `ConnectParams.lobby?`; `EndReason` adds `'idle'`. |
| `src/net/client/` | `canonicalServerUrl` also takes `wss:`. New `lobbyDefault.ts`. `endMessages.ts` words endings for a lobby server (`LOBBY_TEXT`). A matched room returning from a race calls `aborted('')`. |
| `src/net/protocol/text.ts` | `parseLobbyAddress`. `parseAddress` accepts what it did before. |
| `src/core/SettingsStore.ts` | `MultiplayerPrefs` adds `lobby` and `mode`. |
| `src/app/MatchController.ts` | Two optional constructor arguments: the saved prefs and the built-in lobby address. `MatchHost.lobbyCraft` takes `randomCourse`. In a matched room the craft is sent again after a reconnect. |
| `src/core/contracts.ts` | `showBoatSelect`'s context adds the optional `courseLabel`. |
| `src/net/client/MatchSession.ts` | `newSeat`: whether the latest reconnect got a new seat. |
| `vite.config.ts` | Defines `__LOBBY_URL__` from `STORMWAKE_LOBBY_URL` (empty by default). It is not part of the build id. |
