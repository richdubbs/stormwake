# STORMWAKE online play

How to build the Windows zip, host and join, sort out the network, and check it on two PCs. The player-facing version
is `README.txt` inside the zip (source: `packaging/windows/README.txt`).

This page is about **private races**: one player hosts, friends join with a code. **Quick race**, where a lobby server
puts players into rooms of 12 with no code or address to pass around, is in [`LOBBY.md`](./LOBBY.md). It is not in the
released v0.2.0, and no lobby server exists yet.

## Status when written (2026-12-01)

Online play is built: the game has an "Online race" button, and the host server runs the computer rivals, the course
and the official results. **It has never been tried on two real PCs**: not on a home network, over the internet or over
a VPN.

| Part | What was tested |
| :-- | :-- |
| Host server and lobby (`server/`, `src/net/room/`) | Unit and attack tests, and runs on loopback. |
| Sync (`src/net/client/`, `src/net/sync/`) | In one process: two-player races on all three courses through the real room and race authority, over a simulated link with delay and jitter (`tests/net.sync.e2e.test.ts`). |
| Server limits against honest play | AI races on all three courses (`tests/net.room.honest.test.ts`, `tests/net.attack.honest.test.ts`). |
| The game in a browser | Two headless pages on one PC with the built server passed every stage on 2026-12-01: Solaris Cove (`npm run mp:smoke`, below) and Synesthesia Rapids (2 laps with added delay). The Synesthesia run used a copy of the script, made before `--track synesthesia` was accepted. Ironvale Spillway was not rerun in a browser that day. |
| Two real PCs | **Never tried.** This includes whether the browser can connect to another PC at all (see below). |

Nobody has yet played an online race by hand. `npm run package:win` warns if the game in the zip does not use the
online client or the server cannot run a race.

## Test on one PC

```
npx vite build
npm run build:server
npm run mp:smoke
```

Both builds must come from the same `src/`. The test starts the built server and a game server on free `127.0.0.1`
ports, drives two headless Chrome pages (host and guest) on autopilot through lobby, race, dropped connections, results
and rematch, and writes a report. It races Solaris Cove unless told otherwise:
`npm run mp:smoke -- --track ironvale` (a closed course cannot be chosen). `npm run mp:smoke -- --help` lists the options, including
added network delay. It says nothing about two PCs, a firewall or a router, and nobody sees or hears the game.

## How it fits together

- Every player runs their own copy of the game from `http://localhost:4173/`, served by `serve.ps1` (Windows
  PowerShell, built in). So **a friend installs nothing**.
- Only the host also runs `server/stormwake-server.mjs` with Node.js 22 or newer. It is one self-contained file. It
  listens on TCP 24565 (see "Who can reach the host server"), accepts WebSocket game connections only, and serves no
  files.
- The host's browser connects to `localhost:24565` with the **host key**. Friends connect to the host's address with
  the **join code**. The host screen always uses port 24565.
- The server and every game must have the same **build id** (in the zip's name, its README and `game/build.txt`).
- The `https://` web build cannot host or join by code: a browser does not let a secure page open a plain `ws://`
  connection to another PC. The game says so on those two tabs and does not try to connect. Quick race can work there,
  with a `wss://` lobby server only ([`LOBBY.md`](./LOBBY.md); not tried).
- **Unproven assumption:** that Chrome and Edge let the page at `http://localhost:4173` open `ws://` to another PC.
  Only a try with two PCs can settle it. If the browser blocks it, online play needs a different transport.

## Who can reach the host server

- The host server listens on **ALL of the PC's network connections (IPv4 and IPv6)** on **TCP 24565**. That includes
  any network the PC is on at the time, such as public Wi-Fi, a VPN or a public address.
- **Anyone who can reach it can try to join. They need the join code.** A router, a firewall or the network itself may
  stop them from reaching it.
- **Close the host window to stop it** (Ctrl+C also works).
- If Windows Firewall creates an allow rule for Node.js, that rule **normally stays after the session**. It applies to
  the **Node.js program, not only STORMWAKE**, so it also covers anything else run with that program. It can be unticked
  under "Allow an app through firewall".
- The testing options `--port` and `--listen` change this: `--port` alone listens on 127.0.0.1 only.

## Build the zip

```
npm run package:win
npm run package:win -- --skip-typecheck     # type errors only in tests or dev pages
npm run package:win -- --out some\folder    # default: release\
```

It writes `release/STORMWAKE-v<version>-<build>-windows.zip`. It installs nothing and leaves `dist/` and
`dist-server/` alone. It:

1. type-checks the game and the server;
2. builds both under one build id in a temporary folder, and builds again if `src/` changes meanwhile;
3. checks that the server bundle imports only Node's own modules, reports that id, and starts on 127.0.0.1;
4. checks that `serve.ps1` knows the content type of every game file;
5. adds the launchers and the text files below with Windows line endings, then zips.

| In the zip, under `STORMWAKE/` | Purpose |
| :-- | :-- |
| `Play STORMWAKE.cmd` | Play alone, or join. Same file as v0.1.0. |
| `Host STORMWAKE.cmd` | Host: game window, host server, then opens the game with the host key. |
| `serve.ps1` | Serves `game/` to this PC only. |
| `game/`, `server/` | The built game and the bundled server. |
| `README.txt` | Plain-English instructions. |
| `THIRD-PARTY-NOTICES.txt` | Licence texts of the libraries inside the download. |

Compared with the v0.1.0 `serve.ps1`, this one:

- refuses requests that do not come from this PC. In a test, the v0.1.0 script served a connection made to this PC's
  network address with a faked `Host: localhost` header (it sends only the game files; Windows Firewall was not part
  of the test);
- answers 404, not an empty 200, to a path Windows cannot read;
- if port 4173 is taken, opens the browser only when the copy already there is the same build;
- has `-Check` and `-WaitSeconds`, which the host launcher uses.

**Give every player the same zip, the host included.** After any change to the game, everyone needs the new one.
To force an id, set `STORMWAKE_BUILD_ID` (the game and server then claim that id whatever their contents).

## Host

1. Install Node.js 22 or newer (host only). Unzip the whole zip. Close any older STORMWAKE windows.
2. Double-click `Host STORMWAKE.cmd`. Keep the host window and the minimised game window open.
3. Allow Node.js if Windows Firewall asks.
4. Use Chrome or Edge. If another browser opened, copy the whole "Host page" line into Chrome or Edge.
5. On "Online race", "Host a race" tab: enter a name (and the host key if empty), press Host.
6. Send the friend one address and the join code. The host window says what kind each address is; the lobby lists them
   without that. Pick the course and laps; press "Start race" when all are ready.

Do not select text in the host window during a race (press Esc if you did), and stop the PC sleeping. Afterwards
close both windows.

## Join

Unzip the same zip, double-click `Play STORMWAKE.cmd`, use Chrome or Edge, choose "Online race" on the course screen,
then "Join a friend": name, host address, join code, Connect. Choose a craft and "Ready up".

The join code is new each time the server starts. Case, spaces and dashes are ignored; O reads as 0, and I and L as 1.
Never share the host key, or a picture of the host window.

## Removing a player

The host presses "Kick" next to a name in the lobby, then confirms. The player's saved seat stops working, and **their
address is refused until the server restarts**. This **cannot stop someone who comes through a tunnel or changes
address**; someone coming through a tunnel can rejoin at once with the same code. **To shut them out, restart the
server to get a new join code** (a code fixed with `--code` stays the same, so leave that option out).

- The ban is by address, so others who share it (the same home connection, or the same IPv6 `/64`) are refused too if
  they try to join or reconnect.
- The restart also clears the list of refused addresses. The server keeps the last 64.
- The game tells a refused player to try again in 10 minutes. That is right after five wrong codes, not after a kick.

## Network

| Route | Friend enters | Needs |
| :-- | :-- | :-- |
| Same home network | the host's "(home network)" address (the label is given only to `10.x`, `172.16`-`172.31` and `192.168.x`) | Host firewall allows Node.js. |
| VPN (for example Tailscale) | the host's VPN address (Tailscale: `100.x`) | VPN on **both** PCs, each allowed to see the other. |
| Internet, port forward | the host's public IP | Fixed LAN address for the host; forward TCP 24565 to it. |
| IPv6 | `[address]` in square brackets | Working IPv6 at both ends; inbound allowed by the router. |

- **Firewall (host):** allow Node.js on the profile in use (Private; Public only if Windows classes that network or VPN
  adapter as Public). If the prompt was cancelled, fix it under Windows Security, Firewall & network protection, "Allow
  an app through firewall". Do not turn the firewall off. The friend changes nothing. An allow rule for Node.js
  normally stays after the session and applies to the Node.js program, not only STORMWAKE.
- **Carrier-grade NAT:** if the router's WAN address differs from the public IP, or is in `100.64`-`100.127`, a port
  forward will not work. Use a VPN or IPv6.
- A host may be unable to reach their own public IP from inside the home. Test from the friend's side.
- **Connection test** (friend, host server running): `Test-NetConnection ADDRESS -Port 24565` in PowerShell.
  `TcpTestSucceeded : True` shows that the port answers, not that the browser will connect.
- Remove the port forward when it is no longer needed.

## Server options

Anything after the file name is passed on: `"Host STORMWAKE.cmd" --code <8 characters>`.

| Option | Effect |
| :-- | :-- |
| `--code X` | Keep one join code instead of a new random one. Weak codes are refused. |
| `--host-key HEX32` | Keep one host key. |
| `--version`, `--help` | Print and exit (run with `node server\stormwake-server.mjs`). |
| `--port N`, `--listen IP\|all` | For testing. `--port` alone listens on 127.0.0.1 only, and the host screen still expects 24565. |
| `--allow-dev-build` | For testing a server built without a build id. |
| `--lobby`, `--trust-proxy`, `--allow-origin URL`, `--max-rooms N` | A public lobby instead of a private host: see [`LOBBY.md`](./LOBBY.md). `--lobby` takes no `--code`, `--host-key` or `--open`, so do not pass it to `Host STORMWAKE.cmd`. |

## When something goes wrong

| Message or symptom | What to do |
| :-- | :-- |
| Could not reach the host | Server running? Address right? Firewall, port forward or VPN? Run the connection test. |
| The host did not accept the join code | Codes change at every server start. Get the new one. |
| The host runs build ... / a different version | Give both PCs the same zip, then restart both windows. |
| The host did not accept the host key | Copy it again from the host window on this PC. |
| The host is refusing this address for now | Five wrong codes in a minute: wait ten minutes. Kicked: the address is refused until the server restarts, whatever the message says (see "Removing a player"). |
| The match is full | The host and seven guests are already in. |
| Port 24565 is already in use | Close the other host window. |
| Windows refused port 24565 | `netsh int ipv4 show excludedportrange protocol=tcp` shows reserved ranges. |
| Port 4173 is already in use | Close the other STORMWAKE window (often an older copy). |
| "Hosting and joining by code cannot work from this https web page" | That is the website. Use the zip: run `Play STORMWAKE.cmd`. |
| No "Online race" button | That copy is older than online play (v0.1.0 has none). Use the current zip. |

## Limits

- Arcade race only, on any open course (Synesthesia Rapids is closed for now), 1 to 5 laps. The host picks the course
  and laps in the lobby. A private race takes up to 8 people (the host and 7 guests), with computer rivals in the other
  places of a 12-boat field. (A Quick race room takes 12: see [`LOBBY.md`](./LOBBY.md).)
- Synesthesia Rapids has no DROP IN screen online: the race loads straight from the lobby.
- A dropped connection is retried, and the seat is held, for 60 s. Reloading or closing the page leaves the race.
  Late joiners wait in the lobby for the next race. No spectating, host migration or chat.
- Out of scope: online Ring Slalom, Hazard Gauntlet and Championship; Firefox, Safari, phones; non-Windows launchers.
- Traffic is **not encrypted** (`ws://`). Use a VPN where that matters.
- Play with people you trust. The server checks what is physically plausible; it does not prevent cheating. A modified
  client can still claim a finish without moving (checked against the server's checks on all three courses on
  2026-12-01).
- Earlier attack tests on one PC also found that someone attacking from many addresses can stop new joins and
  reconnects.

## Two-PC checklist

Not yet done. Record the build id, route, ping, browsers and PCs with the results.

**Setup**

- [ ] Both PCs run the same zip; build ids match.
- [ ] The friend's PC has no Node.js, and joining needs no install (apart from a VPN, if used).
- [ ] First hosting shows the firewall prompt; after allowing it, the friend connects.
- [ ] Chrome and Edge let the friend's `http://localhost:4173` page connect to the host (the unproven assumption).
- [ ] Session on the home network.
- [ ] Session over the internet (port forward) or VPN.
- [ ] A wrong code and a different zip each give a clear message.
- [ ] Lobby: names, craft, ready, course and laps agree on both screens; kick works.

**Racing**

- [ ] Both start on the same GO; each tries the Super Start.
- [ ] Ramming, side contact, drafting and Aegis hits: note what each screen showed.
- [ ] Pickups, smashed objects, hazards and the catastrophe agree.
- [ ] A close finish: both screens end with the same official order and times.
- [ ] Rematch, then each of the other two courses.
- [ ] Synesthesia Rapids: both players hear the soundtrack, and The Drop (lap 2) hits both at the same moment.

**Interruptions** (once for the host, once for the friend)

- [ ] Alt-tab for 10 s, then minimise for 90 s.
- [ ] Wi-Fi off for 5 s (rejoins), and for more than 60 s (out of the race, with a clear message).
- [ ] Open the race menu: the race keeps running.
- [ ] Close the host window in the lobby and in a race: the friend is told.

**Afterwards**

- [ ] Both windows closed, port forward removed, single player still plays as before.
