# STORMWAKE UI: build guide for package agents

You are building one piece of the `ui` package of STORMWAKE (browser WebGPU arcade powerboat racer, TypeScript strict,
Vite, no UI framework). The product spec is `STORMWAKE_PROMPT.md` (section 10 = UI, section 2 = mechanics). Read
`docs/ARCHITECTURE.md`, `src/core/types.ts`, `src/core/contracts.ts` (IUI, UIActions) and `src/core/EventBus.ts`.

## Ground rules

- Only create/edit the files your brief names. **Never edit** `src/ui/UIRoot.ts`, `src/ui/types.ts`, `src/ui/kit/*`,
  `src/ui/fixtures.ts`, `src/ui/hud/Hud.ts`, `dev/ui.ts`, `dev/ui.html`, `dev/uiBackdrop.ts` (the lead owns them). Need a
  kit change or a harness state? Do the extra CSS in your own module (`ctx.addStyle('your-key', css)`), build helpers in
  your own files, and list the gap in your final message.
- **No git commands that change state** (no add/commit/checkout/stash/reset/merge). The lead commits. Several agents are
  writing in the same checkout right now: `npm run typecheck` may show errors in files that are not yours; ignore those
  and fix only your own. Never "fix" someone else's file.
- Strict TS, no `any`, no `innerHTML` (build nodes with `el()`/`svg()` from `kit/dom.ts`), no external fonts, images or
  network. Everything is drawn with DOM + CSS + SVG + canvas 2D. No new dependencies. Never `Math.random` in anything that
  affects gameplay data (cosmetic animation is fine but prefer deterministic).
- Everything you create is disposed in `dispose()` (listeners, rAF subscriptions, timers). Screens subscribe to
  `ctx.frame` only while visible.
- Final message (the lead sees only this): what you built, exact files, anything not done, kit gaps / contract questions,
  and how you verified it.

## Architecture in one page

- `createUI` (UIRoot.ts) builds `.sw-root > .sw-stage`. The stage is a **1280x720 reference canvas scaled with
  `transform: scale(k)`** (k = min(w/1280, h/720)); stage size in reference px is always >= 1280x720. Author **all CSS in
  reference px** (a 22px font is 22px at 1280x720, 33px at 1080p, 66px at 4K, automatically). Anchor to the stage edges
  with a 32px safe margin (`--sw-safe`). Canvases: size the backing store with `ctx.pixelScale()` (device px per reference
  px) and redo it in `ctx.onResize`.
- Screens are factories `createXxxScreen(ctx: UIContext): XxxScreen` (types in `src/ui/types.ts`). UIRoot mounts
  `screen.el` (class `sw-screen`, pointer-events none), toggles its `hidden` attribute, and calls `show(...)`/`hide()`.
  The root `el` is `position:absolute; inset:0`. UIRoot adds the dark edge scrim for menu screens (not HUD/photo) and the
  settings gear button at the top-right (right 28px, top 24px, 42x42): **keep that corner free on menu screens**.
- **Flow belongs to the game.** Screens only call `ctx.actions.*` (UIActions) and never switch screens themselves
  (except internal state: tabs, carousel position, drawer pages). The harness wires the actions to plausible flow.
- `#ui` is `pointer-events:none`; interactive elements opt in with `pointer-events:auto` (kit controls and `.sw-panel`,
  `.sw-btn`, `.sw-row`, `.sw-focusable` already do). Full-screen hit areas must set it explicitly.
- **Navigation**: the game calls `ui.navigate(nav)` with UINav edges ('up','down','left','right','confirm','back','start',
  'tabLeft','tabRight','morph'). UIRoot routes: settings drawer -> `screen.onNav(nav)` (return true to consume) -> spatial
  navigation over every element made navigable with `navigable(el, handlers)` (`kit/nav.ts`) -> default 'back'
  (trackSelect/boatSelect -> actions.back(), pause -> resume, photo -> exitPhotoMode). Our own "current" element carries the
  class `is-focus` (NOT DOM focus; native Enter/Space/Tab never reach buttons). `navigable()` handlers: `confirm`,
  `left/right/up/down` (return true if consumed: sliders, carousels), `focus`, `blur`. Mouse hover moves `is-focus` too,
  so style `.is-focus` as well as `:hover`. Provide `defaultFocus()` to choose the initially focused element. Locked
  things stay navigable and answer confirm with `ctx.sound('lock')` + a `sw-shake`. Every control must work by mouse,
  keyboard and gamepad, and have a clearly visible focus state (not colour alone: also scale/brightness/bracket).
  Rebuild-in-place is fine; `NavScope` re-queries `[data-nav]` on every move.
- Use `kit/controls.ts` (`button`, `sliderRow`, `toggleRow`, `segmentedRow`, `hintBar`/`hint`, `classBadge`, `statBar`,
  `icon`) and `kit/dom.ts` (`el`, `svg`, `TextCell`, `ClassCell`, `StyleCell`, `AttrCell`, `Quantised`, `fmtTime`, `fmtGap`,
  `ordinal`, `retrigger`, `Disposer`). Hint bars show keyboard or gamepad glyphs automatically via `[data-input]`.
- Sounds: `ctx.sound('move'|'select'|'back'|'lock'|'tick')`; kit controls and NavScope already play them on interaction.
- Settings: `ctx.settings` (SettingsStore): `settings.settings`, `.update(patch)`, `.record(track, mode)`, `.unlocks`.
- Catalogs: `BOATS`, `BOAT_BY_ID` (`src/boats/boatCatalog.ts`), `TRACKS`, `TRACK_BY_ID` (`src/tracks/trackCatalog.ts`).

## Design language (match the kit; the whole UI must read as one piece)

Polished modern AAA arcade: **bold italic condensed caps** display type (`var(--sw-display)`; uppercase, tracking .02-.16em)
paired with **crisp monospace tabular numerals** (`.sw-num`, `var(--sw-mono)`). Frosted-carbon panels with **chamfered
corners** and a 1.5px **cyan** gradient edge (amber for rewards/warnings, crimson for danger/urgent, emerald for novice/
success, gold/silver/bronze for medals). Hard diagonal cuts, thin bright rules, small keycap hints, light-sweep shine,
snappy spring entrances (`--sw-ease-spring`, staggered with `--i`), pop/slam on value changes. Think Wipeout / Forza
Horizon / Hydro Thunder menus, not a web form. Tokens and classes live in `kit/theme.ts` (read it): `sw-panel`,
`sw-plate`, `sw-btn(--primary|--amber|--danger|--lg|--sm|--icon)`, `sw-badge`, `sw-key`, `sw-bar`, `sw-row`,
`sw-h1/h2/h3`, `sw-label`, `sw-num`, `sw-body`, animation classes `sw-in-left|right|up|down`, `sw-pop`, `sw-shake`.

Hard requirements:
- **The live 3D scene shows through every menu.** Never fill the screen with an opaque background. Keep the middle of
  the screen (the hero boat / track flyover) clear; use side/bottom panels. Panels are translucent; limit
  `backdrop-filter` to a few large panels (never in the HUD). The backdrop behind your panel may be bright sunlit water
  or a dark storm: test both (`hoverTrack` in the harness swaps them) and make text legible on both (panel fill + text-shadow).
- Typography never collides or overflows: test the longest strings (`IRONVALE SPILLWAY`, `Storm-Lashed Megastructure
  Hydroelectric Dam & Flooded Canyon`, `APEX PHANTOM`, `Iridescent Gold Champion`, 12-character pilot names). Numerals
  that change (timers, counts) use tabular mono with a fixed width so they never jitter.
- Minimum text size 13px at reference scale; body copy >= 15px; no contrast under ~4.5:1 against the panel fill.
- Respect `prefers-reduced-motion` (kit already shortens animations; do not rely on motion alone for meaning).
- 1280x720 is the minimum design target and must be clean at 1920x1080 and 3840x2160 (identical layout, crisp text).
  Ultrawide gives extra width: centre content with a max-width or anchor it to edges.
- Performance: animate only `transform`/`opacity`; do not read layout (`offsetWidth`, `getBoundingClientRect`) in
  per-frame code; HUD parts update the DOM only when a displayed value changed (cells), no allocations per frame, no
  `backdrop-filter`, no big canvases redrawn needlessly, no `filter: blur` on big areas.

## Verifying your work (you MUST look at screenshots)

```
# one screen, 1280x720 and 1920x1080 (Chrome comes preinstalled; no GPU needed with --no-webgpu)
node scripts/smoke.mjs 'dev/ui.html?screen=<name>&still=1' --no-webgpu --size 1280x720  --wait-for "window.__ready === true" --wait 900 --out artifacts/<you>-<name>-720.png
node scripts/smoke.mjs 'dev/ui.html?screen=<name>&still=1' --no-webgpu --size 1920x1080 --wait-for "window.__ready === true" --wait 900 --out artifacts/<you>-<name>-1080.png
# scripted interaction (keyboard/clicks) with screenshots: --steps dev/ui<Area>.steps.mjs  (default export async ({ page, log }) => {...})
```
Then **open the PNGs with the Read tool and critique them honestly** (alignment, clipping, contrast on bright and dark
backdrops, hierarchy, empty areas, anything that looks like a default web page). Iterate until it looks like a shipped
console racer. The console error count printed by smoke must be 0 (a 404 for `/src/core/InputManager.ts` while that
module is still being written is expected and harmless).

Harness (`dev/ui.ts`, read its header): `?screen=` title | track | track-ironvale | track-slalom | track-champ |
track-locked | boat | boat-valkyrie | boat-morph | boat-phantom | boat-phantom-unlocked | loading | pause | settings |
results | results-p5 | results-failed | results-photo | results-slalom | results-champ | results-champ-won | photo | notice |
hud-`<scenario>` (scenarios in `src/ui/fixtures.ts`: racing lowtime extended overdrive overspeed countdown3 countdown2
countdown1 go slalom gauntlet slipstream airborne finalLap first noclock). Flags: `still=1` freezes backdrop+HUD time,
`unlocked=1` unlocks Phantom + gold livery, `fresh=1` clears records, `log=1` shows the action log. In a steps script you
have `window.__ui` (IUI), `window.__nav(nav)`, `window.__show(name)`, `window.__bus` (EventBus, emit demo events),
`window.__actions` (log of UIActions calls), `window.__settings`. Keyboard events sent by Playwright reach the real
InputManager (menu context) once it exists, so `page.keyboard.press('ArrowRight')` is a valid test; `__nav('right')` always is.
