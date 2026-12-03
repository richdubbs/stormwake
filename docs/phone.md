# Playing STORMWAKE on a phone

The game plays on a phone in a browser, with on-screen controls. Landscape is the racing orientation. In portrait the
menus work and a race shows a short "turn your phone sideways to race" line.

Nothing in this document was tried on a real phone. See "What was checked, and what was not" at the end.

## Quick start (same Wi-Fi as your computer)

On the computer, in the project folder, once: `npm ci`.

1. `npm run build`
2. `npm run preview -- --host` (serves the built game on port 4173 on every network address)
3. On the phone, open `http://<computer address>:4173/` in Chrome (Android) or Safari (iPhone). The computer address is
   what `preview` prints as "Network", for example `192.168.1.20`.

`npm run dev -- --host` (port 5173) also works and needs no build, but it loads many separate files and is slower on a
phone. Use `preview` to judge speed.

`npm run host` is not this. It starts the online-race server (a WebSocket server on port 24565) and serves no page.
For online play see "Online race from a phone".

To keep it like an app: Android Chrome, menu, "Add to Home screen" / "Install app"; iPhone Safari, Share, "Add to Home
Screen". The page then opens without browser bars (the page sets `apple-mobile-web-app-capable` and a theme colour).
There is no service worker, so it still needs the computer's server to be running.

### Plain http on a LAN address: what is missing

A page opened as `http://192.168.x.x:4173/` is not a "secure context". The browser then gives it:

- **WebGL2 only.** WebGPU needs https or `localhost`, so the game runs its WebGL2 fallback (reduced effects). A notice
  on the title screen says so.
- **No screen wake lock**, so the screen may dim during a long race: raise the phone's screen timeout.
- **No tilt steering.** Motion sensors need a secure context too. The Tilt row says so when you try it.

Fullscreen and vibration do not need a secure context. To get WebGPU, wake lock and tilt you need an https address
for the page (a tunnel or a certificate, or the public https build once it contains this change). That route was not
set up or tried here.

## Controls

Hands: left thumb steers, right thumb has the buttons. Everything is a compact, semi-transparent outline in the lower
corners, inside the safe area (notch, home bar) and out of the middle of the screen so the boat and the track ahead
stay visible.

| Control | How |
| --- | --- |
| Steer | Slide a thumb on the left bar. The middle is a dead zone. The steering smooths like a key press, not like a wheel. |
| Throttle | On by default (auto throttle). BRAKE stops the gas while it is held. |
| BOOST | Hold the BOOST button. |
| JUMP | Hold JUMP, let go to launch. |
| BRAKE | Hold BRAKE. |
| Pause | The pause button (small, left). Pause also happens by itself if the page goes to the background in a race. |
| Camera | Tap to change the camera; hold to look back. |
| Reset | Hold RESET until the ring fills. |
| Air pitch | Drag up or down on the steering area while the boat is airborne. |

Several fingers work at once (steer and boost and jump together). Nothing scrolls, zooms or pulls to refresh while you
play; long-press menus are off.

## Settings (Settings, GAMEPLAY, "Touch controls")

These rows appear only while the game is in touch mode.

- **Control size** 70% to 150%. Buttons and the steering bar scale; the layout keeps them clear of the middle.
- **Auto throttle** on by default. Off adds a GAS button.
- **Tilt steering** off by default. Switching it on asks the browser for the motion sensor from inside the tap (iPhone
  needs that). If the browser refuses, the switch goes back off and the row says why. The steering bar keeps working.
- **Hide controls** removes the on-screen buttons (the pause button stays), for tilt, a keyboard or a pad.
- **Left-handed layout** swaps the sides.
- **Fullscreen** (where the browser has it; not on iPhone Safari) hides the browser bars and tries to lock landscape.
- **Rumble / vibration** is the existing Rumble setting: on a phone it drives `navigator.vibrate` (Android; iPhone
  browsers have no vibration).

The CONTROLS page lists these controls instead of the keyboard table. Keyboard, mouse and gamepad keep working and
their key bindings did not change; a key press switches the hints back to keyboard.

## Touch mode

On when the device is a phone or a tablet: its primary pointer is coarse (a finger), or it has no hover while it has
touch points, and it is not a desktop operating system (Windows, macOS, desktop Linux, ChromeOS; an iPad that says
"Macintosh" is told apart by its touch points). A touch on a laptop's or a Windows PC's touch screen never switches it on:
the phone controls do not appear on a desktop. Force it with `?touch=1` (the way to get it on a machine the game takes for
a desktop), turn it off with `?touch=0`. Menu hints that name keys or pad buttons are replaced by touch wording. Every button is at least
44 CSS px; the course and craft lists swipe sideways.

## Phone performance defaults

On the first launch on a phone or tablet only, and only for what you have not chosen yourself:

- Quality starts on LOW (MEDIUM where the browser itself reports at least 6 GB of memory and 8 cores; every iPhone starts
  on LOW). The HIGH QUALITY / HIGH PERFORMANCE switch is hidden on a phone title screen; use Settings.
- Resolution scale starts at 0.75 (LOW) or 0.85 (MEDIUM) on a phone, 0.9 on a tablet. The pixel ratio is capped at 1.5.
  The slider range is 0.6 to 1.25.

These numbers are cautious guesses, not measurements. Raise them in Settings, GRAPHICS.

## Online race from a phone

A phone can join; hosting stays on the computer.

1. Computer: `npm run build`, `npm run build:server`, then `npm run preview -- --host` in one window, and
   `node dist-server/stormwake-server.mjs --listen all` in another (see `README.md` and the SAFETY part of the zip's
   `README.txt` before listening on all interfaces). It prints the join code and the addresses.
2. Phone: open the game from the computer's `http://<address>:4173/` (an https page cannot reach the server).
3. Title, ONLINE RACE, type the computer's address and the join code on the phone's keyboard, CONNECT.

The form keeps the fields at the top of the screen (on the right in landscape) so the on-screen keyboard leaves them
in view, and the page does not rescale while the keyboard is open. An online race never pauses.

## Checking it

- `node dev/phone-shots.mjs --size 844x390 --screens title,track,boat --audit` screenshots the DOM menus of the UI
  harness in an emulated phone and lists tap targets under 44 CSS px and HUD parts that overlap a control. `--page ui-net`
  does the online screens. Sizes used: 844x390, 667x375, 390x844.
- `node dev/phone-check.mjs` opens the real game with `?touch=1&debug=1`, walks the menus by tap, starts a race, presses
  the controls with real multi-finger touch events and logs the input the simulation receives. It reports the frame rate it
  saw and judges nothing about it. Run it with `--headed` on a computer with a GPU, or with `--cdp` against a phone
  (Android, USB debugging; the flags are in the file header). `--passive` lets a person drive and only logs.
- Tests: `tests/touch-*.test.ts` (controller, layout, detection, tilt, merging into the sim's input, stage maths).

## What was checked, and what was not

Checked (emulated phone, headless Chrome on a computer, software WebGL2, no GPU):

- Unit tests of the control logic, layout rules, device classification, tilt maths, the merge into `BoatInput` (keyboard
  and pad behaviour unchanged), the stage fit and the carousel centring.
- The built page, opened with `?touch=1&debug=1&webgl=1` at 844x390: menus walked by tap only, a race started,
  the controls present, and real touch events changing the input the simulation receives; no page scroll or zoom.
- Screenshots of the DOM menus and HUD at 844x390, 667x375 and 390x844, with no horizontal overflow, tap targets at
  least 44 CSS px and no HUD part overlapping a control in those shots.

NOT checked:

- **A real phone**, of any kind. Nothing here ran on a phone.
- **Touch feel**: the dead zone, smoothing, button sizes, thumb reach, hold-to-release radii, how it plays with wet
  hands. These numbers are first guesses.
- **Performance**: no frame rate was measured on a phone, and the defaults above are unmeasured. Headless software
  rendering says nothing about a phone's speed, heat or battery.
- **iPhone Safari**: safe-area insets (the emulator has none), the address-bar and viewport behaviour, motion permission,
  audio start, home-screen mode, the edge-swipe back gesture, and the five-finger touch limit.
- **Tilt** on a real device: axis directions and calibration were tested in unit tests only.
- **WebGPU on a phone**, and everything that needs https (wake lock, tilt): not tried.
- **The on-screen keyboard** on the join form: the layout was designed for it, not tried with one.
- **Vibration, fullscreen and the landscape lock** on a device.
- **Visual quality**: what the 3D scene looks like under the controls on a phone is NOT VERIFIED.
