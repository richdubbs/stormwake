# STORMWAKE Quick race: the lobby server

Quick race puts players into a shared room with no join code and no address to send to each other. It needs **one
lobby server that every copy of the game can reach**. This page says how to run one and how to point the game at it.

**No lobby server exists yet.** The game's built-in lobby address is empty. Hosting, the domain name (DNS), the
certificate and any router change are yours to do. Nothing in the steps below for a rented server, DNS, Caddy, a
router or a second PC **has been tried**. What has been tried is listed under "What was tested".

This is also **not in the released v0.2.0**. The website and the v0.2.0 zip have no Quick race until a build with it
is published.

## How matching works

- Opening "Online race" on the Quick race tab puts you in a room. A new player is put in the fullest room that is open.
  Rooms that are waiting and fit together are merged, so two players alone do not wait in two rooms.
- A room holds **12 players**. Computer boats fill the other places of the 12-boat race. (A private room, with a join
  code, still holds 8: the host and 7 guests.)
- Once **two or more** are in a room and **all are ready**, an 8 s countdown runs. A newcomer, who is not ready yet,
  stops it; it starts again when all are ready.
- The race is on a **random playable course** (today Solaris Cove, Ironvale Spillway or Synesthesia Rapids), 3 laps.
  The course is drawn when the countdown ends.
- **Nobody is the host.** No player can pick the course, start the race or remove anyone.
- Waiting is limited. It counts from when someone is first ready while someone else is not: after 40 s the room takes
  no newcomers, and after 60 s the players who are not ready are removed. Readying and un-readying does not restart the
  minute, and neither does merging rooms: a room that is keeping someone waiting moves only into one that has waited at
  least as long. Someone who un-readies after that minute is removed at once.
- A full room, or one that is racing, sends newcomers to another room. When the server has no room left, it says so.
- **One room per address.** All the players at one outside address (one home, usually) are in one room, at most 6 of
  them. A second one joins that room even while it races, and waits there for the next race. If it is full or about to
  start, they are told to try again; they are never put into another room.
- **A race does not wait for someone who is not taking part.** Loading takes 90 s at most, and only 30 s more once one
  player alone is still loading. After GO, a boat that gains less than 100 m of race distance in 60 s is out of the
  race. A player who did not load, or whose boat never got going at all, is also removed from the room. One who got
  going and then stopped keeps their seat.
- A race also has a **time limit**: 60 s plus the time its 3 laps take at 40 m/s, which today is 6 min 12 s on Solaris
  Cove, 6 min 52 s on Ironvale Spillway and 7 min 27 s on Synesthesia Rapids (a private race: 10 min). As in a private
  race, it can end sooner, 120 s after the first player finishes.
- After the results, the room reopens when everyone still in the race has pressed **Next race**, or after 30 s. Ready
  marks made on the results screen stay.
- A dropped player's seat is held 15 s outside a race and 60 s in one (once the race is over, 15 s from the drop). The
  game keeps trying for 60 s. If the seat has gone by then, it takes a new one, asks for the same craft again and says
  so; Ready has to be pressed again.

A private room ("Host a race") keeps v0.2.0's rules. None of the one-room, 30 s, no-headway or shorter time-limit
rules above apply to it: it waits up to 120 s for loading, ends a race after 10 min at the latest, and its host can
remove people.

## What the player does

1. On the course screen, choose "Online race".
2. On the **Quick race** tab, enter the lobby server's address (not needed if the build has one) and a name, then
   press **Find a race**. Next time, opening the screen connects at once.
3. Press "Ready up".

The game connects by itself only when you open the screen, you last used Quick race (or have chosen nothing yet and an
address is known), your name is saved and the address can be used. Leaving a room or a race returns to the multiplayer
screen without joining again, so "Join a friend" and "Host a race" stay within reach.

**Addresses** the field accepts:

| Typed | Connects to |
| :-- | :-- |
| `wss://lobby.example.com` | encrypted, port 443 |
| `wss://lobby.example.com:8443` | encrypted, port 8443 |
| `192.168.1.20` or `lobby.example.com` | `ws://`, not encrypted, port 24565 |
| `ws://192.168.1.20:5000` | `ws://`, port 5000 |

No path, query or user name. A game on an **https** web page (such as the website) can only use `wss://`.

## The server

It is the same one-file server that hosts private races, started with `--lobby`.

**It must be built from the same source as the game.** The build id is a hash of everything under `src/` and the
version of `three`; if the ids differ, players get "The lobby server runs build ...". After **any** game update,
build the server again and restart it.

```
npm ci
npm run build:server
node dist-server/stormwake-server.mjs --version
```

Copy the one file `dist-server/stormwake-server.mjs` to where it will run. It needs Node.js 22 or newer and nothing
else. (The Windows zip already holds a matching copy as `server\stormwake-server.mjs`.)

| Option | Effect |
| :-- | :-- |
| `--lobby` | Run a public lobby. No join code, no host. Port 24565. **Listens on 127.0.0.1 only** unless `--listen` says otherwise. |
| `--listen all` or `--listen IP` | Accept connections from other machines directly. |
| `--trust-proxy` | A reverse proxy **on this same machine** sets `X-Forwarded-For`; believe its last entry. A connection from this machine **without** the header then gets none of this PC's privileges. |
| `--allow-origin URL` | Also accept the game served from this web origin, for example `https://stormwake.digidice.net` (no final slash). Repeatable. The zip game (`http://localhost:4173`) is always accepted. |
| `--max-rooms N` | At most N rooms of 12 (default 4, at most 16). |
| `--port N` | Use another port. |

`--lobby` cannot be combined with `--code`, `--host-key` or `--open`, so it is **not** started with
`Host STORMWAKE.cmd`. Both use port 24565, so do not run a private host and a lobby on one PC at the same time (unless
one has another `--port`). Stop the server with Ctrl+C.

## Option A: a rented server, with wss (needed for website players)

The website is served over https, so its players can only reach a **wss://** server with a real certificate. The
simplest way is a small Linux server with a public IPv4 address, running Caddy in front of the lobby.

### Which host

Prices below were read from web pages on **2026-11-30**. Nothing was signed up for or bought, and no host was tested
with this game. Confirm price, location and renewal at checkout.

| Host | Price seen | Notes |
| :-- | :-- | :-- |
| RackNerd 1 GB sale VPS | about 16 USD a year | 1 shared vCPU, 3 TB traffic a month. Paid yearly, no refunds by default. The order page refused the check, so stock and location are unconfirmed. |
| Linode or Vultr 1 GB | 5 USD a month | About 1 TB traffic a month. Several US locations. |
| Oracle Cloud Always Free (Arm) | free | An ordinary VM. Oracle may reclaim one that sits idle, which a quiet lobby may well do. Sign-up asks for a phone and card. |

**Managed platforms (Railway, Fly.io, Render and the like) are not covered.** Their proxy runs on another machine, and
`--trust-proxy` only believes a proxy on the same one. Without that, every player counts as one address, and one
address gets only 6 seats.

The traffic of one full room is estimated by arithmetic at about 2 Mbit/s up, before network overhead. **Neither
traffic nor CPU per room has been measured**; the default of 4 rooms is a cautious guess.

### Steps

1. **DNS.** Add an `A` record for a name such as `lobby.example.com` pointing at the server's IPv4 address. Add an
   `AAAA` record only if the server's IPv6 really works.
2. **Ports.** Allow inbound TCP **80 and 443** (Caddy gets its certificate over them). Do **not** open 24565: the lobby
   listens on 127.0.0.1 and only Caddy talks to it.
3. **Node.js 22 or newer** and **Caddy**, installed from their own instructions. Copy `stormwake-server.mjs` to, say,
   `/opt/stormwake/`.
4. **Try it by hand:**
   ```
   node /opt/stormwake/stormwake-server.mjs --lobby --trust-proxy --allow-origin https://stormwake.digidice.net
   ```
5. **Caddyfile** (Caddy fetches and renews the certificate and passes WebSockets through):
   ```
   lobby.example.com {
       reverse_proxy 127.0.0.1:24565
   }
   ```
6. **Keep it running** with a service, for example `/etc/systemd/system/stormwake-lobby.service` (use the path that
   `command -v node` prints):
   ```
   [Unit]
   Description=STORMWAKE lobby server
   After=network-online.target
   Wants=network-online.target

   [Service]
   ExecStart=/usr/bin/node /opt/stormwake/stormwake-server.mjs --lobby --trust-proxy --allow-origin https://stormwake.digidice.net
   Restart=always
   RestartSec=5
   DynamicUser=yes
   NoNewPrivileges=yes

   [Install]
   WantedBy=multi-user.target
   ```
   Then `systemctl enable --now stormwake-lobby`, and `journalctl -u stormwake-lobby` to read its log.
7. In the game, enter `wss://lobby.example.com`.

**About `--trust-proxy`.** The proxy must be on the same machine and must **add the player's address to the end of
`X-Forwarded-For`**. The server reads only that last entry, and only on connections from its own machine. Caddy adds it
by default according to its documentation. With **nginx** you have to say so, and to pass the WebSocket upgrade on. A
complete server block would be this (**not tried**; use your own name and certificate paths):

```
server {
    listen 443 ssl;
    server_name lobby.example.com;
    ssl_certificate     /etc/letsencrypt/live/lobby.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/lobby.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:24565;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

What a wrong setup does:

- **The proxy hands on the player's own `X-Forwarded-For` without adding to it** (nginx without that line does this, as
  far as its defaults are understood; not tried): **anyone can choose their own address**, and so get past every limit
  per address. The server cannot detect this.
- **No `X-Forwarded-For` at all, with `--trust-proxy`:** every such connection counts as one forwarded address (12
  connections, 6 seats in one room), and the server logs "A connection from this PC came with no X-Forwarded-For ...".
  A game on the same PC that connects to the lobby directly, not through the proxy, is counted that way too.
- **A proxy without `--trust-proxy`:** if it keeps the public name in `Host`, or the player is on a web page that is not
  on their own PC, everyone behind it shares that one forwarded address and the server logs "A connection came through a
  forwarder ...". But a proxy that **rewrites `Host` to `127.0.0.1`** (nginx without the `Host` line) looks exactly like
  this PC to a program that also claims a local origin, which any program can. Such a player gets **this PC's
  privileges: no limit per address, and no log line.** The server cannot tell the two apart. So with any proxy, always
  use `--trust-proxy`.

Never use `--trust-proxy` without a proxy of your own in front: whoever can connect from this machine could then claim
any address.

## Option B: your own PC

The lobby runs only while the PC is on and awake and the window is open. Stop the PC from sleeping, do not click inside
the server window during a race (Windows can pause the program; press Esc if you did), and see "Who can reach it".

Run it from the unzipped game folder (or from this project with `dist-server/stormwake-server.mjs`).

**First, a test on this PC only** (nothing is opened to the network):

```
node server\stormwake-server.mjs --lobby
```

Start `Play STORMWAKE.cmd`, open the game in two browser windows, and use `127.0.0.1` as the lobby address with two
different names. The windows share saved settings, so type the second name before pressing "Find a race"; if the second
window has already joined by itself, press Leave first.

**(a) Players on your home network, using the zip:**

```
node server\stormwake-server.mjs --lobby --listen all
```

They enter one of the "(home network)" addresses the window shows, for example `192.168.1.20`. You enter `127.0.0.1`.
Whether Chrome and Edge let the page at `http://localhost:4173` open `ws://` to another PC is **still unproven**.

**(b) Players over the internet, using the zip only, not encrypted:** the same command, plus forwarding **TCP 24565**
on your router to this PC. They enter your public address. Website players cannot use this: it is not `wss://`.

**(c) Website players (and zip players), with wss:**

1. Get a DNS name that points at your home's public address. Home addresses can change (you then need the record
   updated, for example by a dynamic DNS service). Behind carrier-grade NAT, port forwarding does not work at all.
2. Install Caddy on the PC and use the Caddyfile above with your name.
3. Forward TCP **80 and 443** on the router to the PC, and let Windows Firewall allow Caddy. Do not forward 24565.
4. Run the lobby without `--listen` (Caddy reaches it on 127.0.0.1):
   ```
   node server\stormwake-server.mjs --lobby --trust-proxy --allow-origin https://stormwake.digidice.net
   ```
5. Many routers cannot reach their own public address from inside the home, so test from outside it.

With `--trust-proxy`, your own game on this PC that uses `127.0.0.1` as the lobby address is treated as a forwarded
player: it shares 6 seats, in one room, with anyone else who arrives without the header. That is enough for you.

The router and firewall notes in [`MULTIPLAYER.md`](./MULTIPLAYER.md) apply here too. Do not turn the firewall off,
and remove port forwards you no longer use.

### Who can reach it

A lobby has **no join code**: **anyone who can reach it can join.** With `--listen all` that means anyone on any network
the PC is on, including public Wi-Fi or a VPN. Without TLS (options a and b) traffic can be read or changed on the way.
A Windows Firewall allow rule for Node.js normally stays after the session and covers every program run with that
Node.js.

## Pointing the game at your lobby

- **Per player:** type the address into "Lobby server". It is remembered in that browser. Clearing the field brings
  the built-in address back.
- **Built into a copy of the game:** set `STORMWAKE_LOBBY_URL` when building. It must be `ws://` or `wss://` with no
  path, or the build stops. It does not change the build id.
  ```
  $env:STORMWAKE_LOBBY_URL = 'wss://lobby.example.com'      # PowerShell
  npm run package:win                                        # the zip
  npm run build                                              # the web build
  ```
- **The website:** the web build is made by `.github/workflows/publish.yml`. This change does not edit it. To build the
  address in, you would add it to the build step there:
  ```
        - run: npm run build
          env:
            STORMWAKE_LOBBY_URL: wss://lobby.example.com
  ```
  Remember that a push to `main` publishes the website, and that the lobby server has to be rebuilt from the same
  commit.

## Limits, and what they do not cover

| Bound | Value |
| :-- | :-- |
| Rooms | `--max-rooms`, default 4, at most 16. A room exists only while someone has a seat in it, and only racing rooms simulate. A race with nobody connected ends after 10 s. |
| Seats | 12 a room. One outside address holds at most 6, **all in one room**, and gets new ones in a burst of 8, then one every 5 s. |
| Not yet logged in | At most 48 connections, each dropped after 5 s. |
| Connections per outside address | 8 (3 not logged in). Through a proxy: counted by the player's address with `--trust-proxy`. |
| New connections per address | 2 a second, bursts of 12. |
| Messages | Per player and per connection, as for a private server. Also per outside address over all its seats: 600 messages a second (bursts of 7200) and 64 KiB a second (bursts of 576 KiB). Messages over a limit are dropped; a connection with too many dropped is closed. |
| Waiting | Loading 90 s, or 30 s more once one player alone is loading; a boat that goes nowhere 60 s; a race 6 min 12 s to 7 min 27 s; a player who is not ready 60 s; results 30 s; a lost seat outside a race 15 s (in a race 60 s). |
| Names | The same cleaning as private matches: 1 to 16 letters, numbers, spaces, `_`, `.` or `-`, made unique in the room. |

Honest gaps:

- **Cheating is not prevented**, and now strangers can meet. The server checks what is physically plausible; a modified
  client can still, for example, claim a finish without moving.
- The origin check keeps other web sites' pages out. It does **not** stop other programs, which can claim any origin.
- There is no chat, no word filter for names, and **no kick or ban**. Restarting the server is the only tool.
- **A few addresses can still keep a small lobby busy.** Because each address is in one room at a time, it takes **at
  least 4 addresses** to occupy all of the default 4 rooms (each racing against itself with 2 seats); filling all 4 to
  12 seats takes 8. A parked boat is out about a minute after GO, but a modified client that only claims to creep
  forward can hold a race until its time limit. Someone removed for not racing may join again. With `--max-rooms 1`,
  one address racing itself can keep the only room busy again and again; others get in between its races.
- An IPv6 address counts as its /64. Someone given a larger block counts as many addresses.
- Everyone behind one public address (a school, a mobile carrier's shared address) is one address here: 6 seats, in
  one room.
- A slow first load can lose its place: once everyone else has loaded, one player alone has 30 s more. How long a first
  load takes on a slow PC has not been measured.
- CPU and memory per room under real load are unmeasured.

## When something goes wrong

| Message on the Quick race tab | What it means |
| :-- | :-- |
| No lobby server is set ... | The build has no address and none was typed. |
| That is not a lobby server address ... | See the address table above. |
| This https page can only use a wss:// lobby address. | The website cannot use `ws://`. Use `wss://`, or the zip. |
| Could not reach the lobby server ... | Server not running, wrong address, firewall or router, a certificate problem, or (website) `--allow-origin` is missing. The browser does not say which. |
| The lobby server runs build ... | Rebuild the server from the game's source and restart it, or get the current game. |
| That is a private host, not a lobby server ... | The address is a "Host a race" server. Use "Join a friend". |
| The lobby server has no free place ... | `--max-rooms` is reached, and every room is full, racing or about to start (a room that has waited 40 s takes nobody new). |
| The lobby server is not taking another player from this address ... | The 6-seat or join-rate limit, or the room this address is in is full or about to start. With a proxy, check that `--trust-proxy` is set **and** that the proxy adds `X-Forwarded-For`; if either is missing, all its players count as one address. |
| The room went on without you ... | You were not ready within the minute, did not load in time, or your boat never got going after GO. |
| Your boat made no headway for a minute ... | It gained under 100 m in 60 s. You keep your seat. |
| SERVER CLOSED ... | The lobby server was stopped. |

## What was tested

- **Matching, limits and flags:** unit tests with a fake clock, and real sockets on 127.0.0.1
  (`tests/net.match.test.ts`, `server/test/lobby.test.ts`).
- **The screens and the app's flow:** `tests/uiNet.test.ts`, `tests/app-match.test.ts`, `tests/net.client.test.ts`,
  and the scripted screen check `dev/uiNet.steps.mjs` (including 12 rows in a room, at 1280x720).
- **In browsers, after the one-room, loading, headway, time-limit, merge, reconnect and message-limit changes
  (2026-12-01):** two headless Chrome pages on one PC and the built lobby server on 127.0.0.1, each page reaching it
  through its own local link proxy (so the server saw both as this PC, which has no limits per address).
  - Opening the screen put both in one room. The craft screen said "Random course".
  - One link was cut for 22 s. No seat was promised meanwhile; the player came back to a new seat with the chosen
    craft, and was told to ready up.
  - A 3-lap autopilot race on Ironvale Spillway (the course drawn): both finished, at 235.5 s and 244.8 s against the
    412 s limit, with the same results on both pages and nobody retired.
  - The room reopened; the player who did not ready was left out after the minute, with the whole message in view.
- **In browsers, before those changes, 2026-12-01:** three headless Chrome pages on one PC, with the built lobby server
  on 127.0.0.1 and a game built with its address.
  - A new player typed a name; two with a saved name were put in the same room by opening the screen.
  - One got the dry dock's notice. All readied, and the 8 s countdown arrived in 1 s steps.
  - A 3-lap autopilot race on Solaris Cove (the course drawn) gave the same results on all three pages.
  - The room reopened with the ready marks kept. One player left; the other two raced again on Synesthesia Rapids,
    which they left during the race.
  - Opening the screen again meanwhile joined a second room. The messages for no server and for a private host showed.
- **A private host-and-code race** (two pages, 1 lap, Ironvale Spillway) behaved as before: lobby, results buttons,
  return to the lobby and leaving.
- In the first of these browser runs the server started its race (Synesthesia Rapids) about 7 s later than the 8 s
  countdown predicts. That run did not record the lobby messages, and the cause is unknown. In the next run the
  countdown took 8 s for Solaris Cove, and the server's log showed 8 s for Synesthesia Rapids.
- **Only in unit and socket tests, not in a browser:** removing a player who never loads or never gets going, the race
  time limit, the one-room rule, merging, and the limits per address (with scripted traffic, not six real games).
- **Not tested:** a real `wss://` connection, Caddy or nginx and their headers (including the nginx block above), the
  https website against a lobby, two real PCs or the internet, anyone playing by hand, 12 real players, CPU and
  bandwidth per room, and whether the loading limits (90 s, or 30 s more for the last player) suit a slow first load.
