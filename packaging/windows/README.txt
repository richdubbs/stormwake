STORMWAKE (Windows)
Build {{BUILD}}
{{ONLINE_STATUS}}
WHAT IS IN THIS FOLDER
  Play STORMWAKE.cmd    play on your own, join a friend, or quick race
  Host STORMWAKE.cmd    host a race for friends (needs Node.js on this PC)
  README.txt            this file
  serve.ps1, game, server    files that the two .cmd files use

BEFORE YOU START
- Unzip the whole folder first. Do not run anything from inside the zip.
- Windows may warn you because the files came from the internet.
  Only continue if you got this zip from someone you trust.
- Use Chrome or Edge.
- Everyone in a race needs the same zip. After a game update, everyone needs
  the new zip.

PLAY ON YOUR OWN
1. Double-click "Play STORMWAKE.cmd".
2. The game opens in your browser. If it opens in another browser, paste
   http://localhost:4173/ into Chrome or Edge.
3. Keep the black window open while you play. Close it to quit.
The first load can take up to a minute on some computers.
The game starts on HIGH PERFORMANCE every time. You can switch to
HIGH QUALITY in the menus or with the G key.

QUICK RACE
Quick race puts you into a room with whoever else is waiting. There is no
join code, and you send nobody an address. It needs a LOBBY SERVER that
somebody runs. STORMWAKE does not come with one on the internet, so you need
its address, unless your copy already has one filled in.
1. Double-click "Play STORMWAKE.cmd".
2. On the course screen, choose "Online race".
3. On the "Quick race" tab, type the lobby server's address and your name.
   Press "Find a race". After that, opening this screen joins at once.
4. In the room, press "Choose craft" to pick a boat, then "Ready up".
5. When two or more players are in the room and all are ready, the race
   starts after a short countdown, on a random course, with 3 laps. Computer
   boats fill the other places. A room holds 12 players and has no host.
6. If some are ready and others are not, the room waits one minute, then
   goes on without those who are not ready.
   A race does not wait either: someone who does not load in time, or whose
   boat goes nowhere for a minute after the start, is out. A race also has
   a time limit of about six to eight minutes.
   Players who share one internet address share one room.
7. After the race, press "Next race". The room opens again when everyone has,
   or after 30 seconds.
The lobby server and every player need the same version of STORMWAKE. A
lobby has no password: you may race people you do not know. There is no chat.

RUN A LOBBY SERVER (needs Node.js 22 or newer on this PC)
Do not use "Host STORMWAKE.cmd" for this. Open a command window in this
folder and type:
    node server\stormwake-server.mjs --lobby
That lobby can only be reached from this PC (the address is 127.0.0.1).
For players on your home network, add:  --listen all
and give them one of the addresses the window shows. ANYONE who can reach it
can then join: a lobby has no join code, and the connection is not encrypted.
The FIREWALL and SAFETY notes below apply to it too. Players on a web page
that starts with https:// need an encrypted (wss://) lobby, which takes more
setting up. That is described in docs/LOBBY.md in the game's source code.

JOIN A FRIEND'S RACE
You do not need to install anything, and you do not need to change your
firewall or router. The one exception: if the host uses a VPN such as
Tailscale, you need that VPN too.
1. Ask the host for two things: an address and the join code.
2. Double-click "Play STORMWAKE.cmd".
3. On the course screen, choose "Online race".
4. On the "Join a friend" tab, type your name, the host's address and the
   join code. Press Connect.
5. In the lobby, press "Choose craft" to pick a boat, then "Ready up".
6. The host starts the race.
Join with this downloaded copy. A copy of the game on a web page that starts
with https:// cannot join a friend's race.

HOST A RACE
Only the host needs Node.js, version 22 or newer. Get the LTS version from
https://nodejs.org
1. Close any other STORMWAKE window.
2. Double-click "Host STORMWAKE.cmd". Nothing is built or downloaded.
3. Two black windows start. The host window shows your join code, your
   addresses and a host key. The other one, minimised, runs the game.
   Keep both open.
4. If Windows Firewall asks about Node.js, allow it (see FIREWALL).
5. The game opens in your default browser. Use Chrome or Edge. If another
   browser opens, copy the whole "Host page" line from the host window into
   Chrome or Edge.
6. You should see "Online race" on the "Host a race" tab. If you do not,
   choose "Online race" on the course screen, pick "Host a race" and paste
   the host key from the host window.
7. Type your name and press Host.
8. Send your friend one address and the join code.
9. Pick the course and the number of laps. Press "Start race" when everyone
   is ready.
Up to 8 people can race: you and 7 friends. Computer rivals fill the other
places.

WHILE YOU HOST
- Do not click or select text inside the host window during a race. Windows
  can pause the program while text is selected. If you did, press Esc.
- Stop the PC from going to sleep.
- To remove a player, press "Kick" next to their name in the lobby. Their
  address is then refused until you restart the host server. This cannot
  stop someone who comes through a tunnel or changes address. To shut them
  out, restart the host server: you get a new join code. (A code you chose
  yourself with --code stays the same.)
- Afterwards, close both black windows. If you opened a port on your router
  and will not use it again, remove it.

THE JOIN CODE
- Eight letters and numbers, shown as two groups of four.
- You get a new one every time you start the host server.
- Capitals, spaces and dashes do not matter. The letter O is read as zero,
  and the letters I and L are read as one.
- Five wrong tries within a minute block that address for ten minutes.
- Give it only to people you trust.
- The HOST KEY is different. It is only for you. Never send it, and never
  send a picture of the host window. The "Host page" line contains it too.

WHICH ADDRESS DOES THE HOST SEND?
- Same home network (same router or Wi-Fi): an address the host window marks
  "(home network)". These often start 192.168. or 10. If there are several,
  use the one for the Wi-Fi or Ethernet you are really using. An address
  marked "not a private address" may be a public one, or a VPN one.
- With a VPN: the host's VPN address. Tailscale addresses start 100.
- Over the internet without a VPN: the host's PUBLIC address, usually shown
  on the router's status page. This needs the router step below.
- IPv6, if you both have it working: put the address in square brackets, for
  example [2001:db8::1]. The host window does not list IPv6 addresses.
The port is 24565. You do not need to type it.

FIREWALL (host only)
- The first time, Windows Firewall may ask about Node.js. Allow it on
  Private networks. Tick Public as well only if Windows treats the network
  or VPN adapter you are using as Public.
- If you pressed Cancel, or the friend cannot get in, open Windows Security,
  Firewall & network protection, "Allow an app through firewall". Press
  "Change settings" and tick Node.js for the network type you use. If
  Node.js is listed more than once, check each entry.
- Do not turn the firewall off.

ROUTER (only for internet play without a VPN)
1. In your router's settings, give the host PC a fixed local address. This is
   often called a DHCP reservation or address reservation.
2. Forward TCP port 24565 to that address.
3. Send your friend your public address.
4. Remove the forward when you have finished with it.
Some internet providers share one public address between many homes
(carrier-grade NAT). Then port forwarding does not work. Signs: the router's
internet (WAN) address is not the same as the address a "what is my IP"
website shows, or it starts with 100.64 to 100.127. Use a VPN or IPv6.
Many routers cannot reach their own public address from inside the home, so
test it from outside, with your friend.

VPN (instead of changing the router)
A VPN such as Tailscale lets two PCs reach each other as if they were on one
network. It must be installed on BOTH PCs, and the two PCs must be allowed
to see each other (follow the VPN's instructions for adding or sharing a
device). Then the host sends the VPN address.

SAFETY
- While you host, the host server listens on ALL of your PC's network
  connections (IPv4 and IPv6) on TCP port 24565. Anyone who can reach it can
  try to join. They need the join code. Close the host window to stop it.
- If Windows Firewall creates an allow rule for Node.js, that rule normally
  stays after your session. It applies to the Node.js program, not only to
  STORMWAKE. To switch it off later, untick Node.js under "Allow an app
  through firewall" (see FIREWALL). That also affects any other program
  that runs on the same Node.js.
- The connection is not encrypted. Someone on the network path could read or
  change the join code and race data. Use a VPN if that matters to you.
- The host server shares no files. It only accepts game connections.
- The part that serves the game answers only your own PC.
- Players are trusted: someone who has the join code could cheat.

IF SOMETHING GOES WRONG
"Could not reach the host"
    Is the host window still open? Is the address right? Check the host's
    firewall, and check the port forward, or that you share a network or VPN.
    To test the connection while the host window is open, the friend can
    open Windows PowerShell and type this, with the host's address:
        Test-NetConnection ADDRESS -Port 24565
    "TcpTestSucceeded : True" means something on that address answers on the
    port. "False" means the address, firewall, router or VPN is the problem.
"The host did not accept the join code"
    The code changes every time the host server starts. Ask for it again.
"The host runs a different version" (or "build")
    Both players must use the same zip.
"The host is refusing this address for now"
    After five wrong codes: wait ten minutes. The host can also restart the
    host server, which makes a new join code. If the host removed you with
    "Kick", waiting does not help, whatever the message says: your address
    is refused until the host restarts the host server.
"The match is full"
    There are already 8 players.
"Port 24565 is already in use" (host window)
    Another host window is still open. Close it and try again.
"Windows refused port 24565" (host window)
    Run the command that the window shows to see why.
"Port 4173 is already in use"
    Another STORMWAKE window is still open, perhaps from an older copy.
    Close it and try again.
"Could not reach the lobby server" (Quick race)
    Is the lobby server running, and is the address right? If you run it,
    check its firewall, and that you started it with --listen all if the
    player is on another PC.
"The lobby server runs build ..."
    The lobby server and the game are different versions.
"That is a private host, not a lobby server"
    That address is somebody's "Host a race". Use "Join a friend".
"The lobby server has no free place" or "is not taking another player from
this address"
    The server is full, or too many players or joins came from your address.
    Try again in a minute or two.
There is no "Online race" button
    This copy cannot play online.
The connection dropped
    The game tries to reconnect for up to a minute. If you reload or close
    the page during a race, you are out of that race.
You joined while a race was running
    Wait in the lobby. You can join the next race.

Online play is a normal arcade race. Ring Slalom, Hazard Gauntlet and
Championship are single player only. There is no chat.

CONTROLS (keyboard)
Throttle      W or Up
Brake         S or Down
Steer         A / D or Left / Right
Air pitch     W / S or Up / Down
Overdrive     Shift, J or Right Ctrl
Surge Vault   Space or K
Reset         R
Camera        C
Look back     V or Q
Pause         Esc or P
Settings      O (in menus)
Graphics      G (switches HIGH PERFORMANCE / HIGH QUALITY, in menus)
