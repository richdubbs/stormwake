/**
 * Shared look of STORMWAKE's UI: design tokens + the component classes every screen builds on.
 * Injected once by UIRoot as a <style> element. Screens add their own CSS (as a string exported from
 * their module and registered through ctx.addStyle) but must reuse these tokens and classes so the whole
 * UI reads as one piece.
 *
 * REFERENCE SIZE: everything is authored in CSS pixels for a 1280x720 stage. UIRoot scales the stage
 * with transform: scale(k) (k = min(w/1280, h/720)), so 1920x1080 is k=1.5 and 4K is k=3 and the
 * layout never changes. The stage is always >= 1280x720 reference px (wider/taller screens get extra
 * room), so anchor HUD to the stage edges and centre menu content with a max-width.
 * PHONES: a viewport whose short side is under 560 CSS px gets a compact stage instead (>= 960x540 landscape,
 * >= 540x900 portrait; see ui/touch/layout.ts) and `.sw-root[data-layout="compact-landscape|compact-portrait"]`.
 * The per-screen overrides for those live in ui/touch/phoneCss.ts. `--sw-tap` is 44 CSS px in reference px.
 *
 * PERFORMANCE RULES: no backdrop-filter in the HUD (it re-blurs the live 3D scene every frame).
 * Menus may use `.sw-panel` (blurred) sparingly. Animate transform/opacity only.
 */

export const FONT_DISPLAY =
  '"Bahnschrift","DIN Condensed","Avenir Next Condensed","Roboto Condensed","Oswald","Teko","Barlow Condensed",' +
  '"Arial Narrow","Liberation Sans Narrow","Helvetica Neue","Inter","Segoe UI",system-ui,sans-serif';
export const FONT_MONO =
  '"JetBrains Mono","Cascadia Mono","SF Mono","Roboto Mono",Consolas,"DejaVu Sans Mono","Liberation Mono",ui-monospace,monospace';

export const UI_CSS = /* css */ `
.sw-root, .sw-root * { box-sizing: border-box; }
.sw-root {
  position: absolute; inset: 0; overflow: hidden; pointer-events: none; user-select: none; -webkit-user-select: none;
  --sw-cyan: #19e3ff; --sw-cyan-d: #0b8fb4; --sw-cyan-glow: rgba(25,227,255,.55);
  --sw-amber: #ffb21a; --sw-amber-d: #b86b00;
  --sw-crimson: #ff2a4b; --sw-crimson-d: #9c0f27;
  --sw-emerald: #27e08f; --sw-gold: #ffd000; --sw-gold-d: #a87a00; --sw-violet: #8a5cff;
  --sw-silver: #cfd9e4; --sw-bronze: #d98a4a; --sw-electric: #7df9ff;
  --sw-ink: #eaf6ff; --sw-dim: #b0cadd; --sw-faint: #86a3b8;
  --sw-carbon: 7, 13, 21;
  --sw-panel: rgba(7,13,21,.60);
  --sw-panel-solid: #08111b;
  --sw-edge: rgba(130,225,255,.42);
  --sw-display: ${FONT_DISPLAY};
  --sw-mono: ${FONT_MONO};
  --sw-ease-spring: cubic-bezier(.22,1.38,.36,1);
  --sw-ease-out: cubic-bezier(.16,1,.3,1);
  --sw-safe: 32px;
  font-family: var(--sw-display); font-weight: 700; font-style: italic; font-stretch: condensed;
  font-variation-settings: "wdth" 75; letter-spacing: .02em; color: var(--sw-ink);
  -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision;
}
.sw-stage { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; }
.sw-root [hidden] { display: none !important; }
.sw-layer { position: absolute; inset: 0; pointer-events: none; isolation: isolate; } /* each layer is its own stacking context: z-indexes inside a part never leak over other layers */
.sw-screen { position: absolute; inset: 0; pointer-events: none; }
.sw-screen[data-state="out"] { opacity: 0; transition: opacity .18s ease-in; }

/* Legibility scrims: darken the edges, leave the centre of the live 3D scene clear. */
.sw-scrim { position: absolute; inset: 0; pointer-events: none;
  background:
    radial-gradient(120% 90% at 50% 45%, transparent 52%, rgba(2,6,12,.62) 100%),
    linear-gradient(to bottom, rgba(2,6,12,.55), transparent 22%, transparent 70%, rgba(2,6,12,.66)); }
.sw-scrim--soft { background: radial-gradient(130% 100% at 50% 50%, transparent 60%, rgba(2,6,12,.45) 100%); }
.sw-scrim--side-l { background: linear-gradient(to right, rgba(2,6,12,.72), rgba(2,6,12,.25) 38%, transparent 62%); }
.sw-scrim--side-r { background: linear-gradient(to left, rgba(2,6,12,.72), rgba(2,6,12,.25) 38%, transparent 62%); }

/* ── typography ───────────────────────────────────────── */
.sw-num, .sw-mono { font-family: var(--sw-mono); font-style: normal; font-weight: 700; font-variant-numeric: tabular-nums;
  font-variation-settings: normal; letter-spacing: 0; font-stretch: normal; }
.sw-display { font-family: var(--sw-display); }
.sw-upper { text-transform: uppercase; }
.sw-h1 { font-size: 46px; line-height: .95; font-weight: 800; text-transform: uppercase; letter-spacing: .03em; margin: 0; }
.sw-h2 { font-size: 30px; line-height: 1; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; margin: 0; }
.sw-h3 { font-size: 20px; line-height: 1.05; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; margin: 0; }
.sw-label { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: .16em; color: var(--sw-dim); }
.sw-body { font-style: normal; font-weight: 500; font-size: 15px; line-height: 1.35; color: var(--sw-dim); letter-spacing: .01em; font-stretch: normal; font-variation-settings: normal; }
.sw-dim { color: var(--sw-dim); } .sw-faint { color: var(--sw-faint); }
.sw-cyan { color: var(--sw-cyan); } .sw-amber { color: var(--sw-amber); } .sw-crimson { color: var(--sw-crimson); }
.sw-emerald { color: var(--sw-emerald); } .sw-gold { color: var(--sw-gold); }
.sw-glow-cyan { text-shadow: 0 0 14px var(--sw-cyan-glow), 0 0 2px rgba(25,227,255,.9); }
.sw-shadow { text-shadow: 0 2px 0 rgba(0,0,0,.55), 0 0 18px rgba(0,0,0,.65); }

/* ── bevelled panel: chamfered corners, 1.5px gradient edge, frosted-carbon fill ───
   Structure: ::before = translucent fill (with the real backdrop blur), ::after = hollow edge ring.
   Neither the panel itself nor any ancestor uses clip-path/mask/filter, otherwise the element becomes a
   backdrop root and backdrop-filter would blur nothing. Content is therefore NOT clipped to the chamfer:
   keep content out of the 16px corner cuts (use padding). */
.sw-panel { --cut: 16px; --bw: 1.5px; --edge: var(--sw-cyan); --k: .62px; position: relative; isolation: isolate; pointer-events: auto; }
.sw-panel::before { content: ""; position: absolute; inset: var(--bw); z-index: -1; pointer-events: none;
  background: linear-gradient(160deg, rgba(14,26,40,.80), rgba(5,10,17,.72));
  -webkit-backdrop-filter: blur(10px) saturate(1.3); backdrop-filter: blur(10px) saturate(1.3);
  clip-path: polygon(calc(var(--cut) + var(--k) - var(--bw)) 0, 100% 0, 100% calc(100% - var(--cut) - var(--k) + var(--bw)), calc(100% - var(--cut) - var(--k) + var(--bw)) 100%, 0 100%, 0 calc(var(--cut) + var(--k) - var(--bw))); }
.sw-panel::after { content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  background: linear-gradient(135deg, var(--edge) 0%, rgba(255,255,255,.14) 22%, var(--edge) 55%, rgba(255,255,255,.06) 80%, var(--edge) 100%);
  clip-path: polygon(evenodd,
    var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut), var(--cut) 0,
    calc(var(--cut) + var(--k)) var(--bw), calc(100% - var(--bw)) var(--bw), calc(100% - var(--bw)) calc(100% - var(--cut) - var(--k)),
    calc(100% - var(--cut) - var(--k)) calc(100% - var(--bw)), var(--bw) calc(100% - var(--bw)), var(--bw) calc(var(--cut) + var(--k)), calc(var(--cut) + var(--k)) var(--bw)); }
.sw-panel--amber { --edge: var(--sw-amber); } .sw-panel--crimson { --edge: var(--sw-crimson); }
.sw-panel--gold { --edge: var(--sw-gold); } .sw-panel--emerald { --edge: var(--sw-emerald); }
.sw-panel--flat::before { backdrop-filter: none; -webkit-backdrop-filter: none; }
.sw-panel--clear { pointer-events: none; }
.sw-panel__pad { padding: 18px 22px; }

/* Flat translucent plate (HUD and anything that must not blur the live scene). */
.sw-plate { position: relative; background: linear-gradient(160deg, rgba(10,20,32,.62), rgba(4,9,15,.50));
  border: 1px solid rgba(130,225,255,.28); border-left: 3px solid var(--sw-cyan);
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px); }

/* ── buttons ───────────────────────────────────────────── */
.sw-btn { --cut: 12px; --edge: var(--sw-cyan); position: relative; isolation: isolate; pointer-events: auto; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-height: 46px; padding: 0 28px;
  border: 0; margin: 0; color: var(--sw-ink); font: inherit; font-size: 22px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase;
  background: linear-gradient(135deg, var(--edge), rgba(255,255,255,.18) 30%, var(--edge) 60%, rgba(255,255,255,.08));
  clip-path: polygon(var(--cut) 0, 100% 0, 100% calc(100% - var(--cut)), calc(100% - var(--cut)) 100%, 0 100%, 0 var(--cut));
  transition: transform .16s var(--sw-ease-spring), filter .16s, color .16s; -webkit-tap-highlight-color: transparent; }
.sw-btn::before { content: ""; position: absolute; inset: 1.5px; z-index: -1;
  background: linear-gradient(180deg, rgba(16,30,46,.94), rgba(6,12,20,.94));
  clip-path: polygon(calc(var(--cut) - .6px) 0, 100% 0, 100% calc(100% - var(--cut) + .6px), calc(100% - var(--cut) + .6px) 100%, 0 100%, 0 calc(var(--cut) - .6px));
  transition: background .16s; }
.sw-btn::after { content: ""; position: absolute; inset: 0; z-index: -1; opacity: 0; pointer-events: none;
  background: linear-gradient(105deg, transparent 35%, rgba(255,255,255,.55) 50%, transparent 65%); transform: translateX(-120%); }
.sw-btn:hover, .sw-btn.is-focus { transform: translateY(-1px) scale(1.035); --edge: #bff6ff; color: #fff; }
.sw-btn.is-focus::before, .sw-btn:hover::before { background: linear-gradient(180deg, rgba(25,95,120,.92), rgba(8,40,58,.94)); box-shadow: inset 0 0 18px rgba(25,227,255,.5); }
.sw-btn.is-focus::after { opacity: 1; animation: sw-shine 1.6s var(--sw-ease-out) infinite; }
.sw-btn:active { transform: scale(.985); }
.sw-btn--primary { --edge: #7df4ff; color: #04202a; }
.sw-btn--primary::before { background: linear-gradient(180deg, #5ff0ff, #14b6d6); }
.sw-btn--primary.is-focus::before, .sw-btn--primary:hover::before { background: linear-gradient(180deg, #b6fbff, #38d6f0); }
.sw-btn--primary.is-focus, .sw-btn--primary:hover { color: #031820; --edge: #fff; }
.sw-btn--amber { --edge: var(--sw-amber); } .sw-btn--amber.is-focus, .sw-btn--amber:hover { --edge: #ffe19a; }
.sw-btn--amber.is-focus::before, .sw-btn--amber:hover::before { background: linear-gradient(180deg, rgba(120,70,0,.92), rgba(48,26,0,.94)); box-shadow: inset 0 0 18px rgba(255,178,26,.5); }
.sw-btn--danger { --edge: var(--sw-crimson); } .sw-btn--danger.is-focus, .sw-btn--danger:hover { --edge: #ff9aa9; }
.sw-btn--danger.is-focus::before, .sw-btn--danger:hover::before { background: linear-gradient(180deg, rgba(120,12,32,.92), rgba(48,4,14,.94)); box-shadow: inset 0 0 18px rgba(255,42,75,.5); }
.sw-btn--ghost::before { background: rgba(6,12,20,.55); }
.sw-btn--ghost.is-focus, .sw-btn--ghost:hover { --edge: #fff; }
.sw-btn--ghost.is-focus::before, .sw-btn--ghost:hover::before { background: linear-gradient(180deg, rgba(25,150,180,.95), rgba(10,70,95,.95)); }
.sw-btn--lg { min-height: 60px; font-size: 28px; padding: 0 44px; --cut: 16px; }
.sw-btn--sm { min-height: 34px; font-size: 16px; padding: 0 16px; --cut: 8px; letter-spacing: .1em; }
.sw-btn--icon { min-height: 42px; width: 42px; padding: 0; --cut: 9px; }
.sw-btn[data-locked] { color: var(--sw-faint); --edge: #4b6070; }
.sw-btn[data-locked].is-focus { transform: none; }

/* Generic focus affordance for non-button navigables (cards, rows, swatches): bright bracket + glow. */
[data-nav].sw-focusable { position: relative; pointer-events: auto; cursor: pointer; transition: transform .18s var(--sw-ease-spring), filter .18s; }
[data-nav].sw-focusable.is-focus { filter: drop-shadow(0 0 12px var(--sw-cyan-glow)); }

/* ── badges, chips, keycaps ───────────────────────────── */
.sw-badge { display: inline-flex; align-items: center; height: 24px; padding: 0 12px; font-size: 14px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase;
  color: #021018; background: var(--sw-cyan); clip-path: polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%); }
.sw-badge--novice { background: var(--sw-emerald); } .sw-badge--pro { background: var(--sw-cyan); } .sw-badge--expert { background: #d4143a; color: #fff; }
.sw-badge--gold { background: linear-gradient(180deg, #ffe680, #d9a000); } .sw-badge--locked { background: #3a4b5a; color: #b5c6d3; }
.sw-badge--amber { background: var(--sw-amber); }
.sw-key { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 24px; padding: 0 7px; margin: 0 6px 0 0;
  font-family: var(--sw-mono); font-style: normal; font-size: 12px; font-weight: 800; letter-spacing: .02em; color: var(--sw-ink);
  background: linear-gradient(180deg, #2a3d52, #172636); border: 1px solid rgba(160,220,255,.45); border-bottom-width: 3px; border-radius: 4px; }
.sw-hints { display: flex; gap: 22px; align-items: center; font-size: 15px; letter-spacing: .12em; text-transform: uppercase; color: var(--sw-dim); }
.sw-hints > span { display: inline-flex; align-items: center; white-space: nowrap; }
.sw-root[data-input="kb"] .sw-pad-only, .sw-root[data-input="pad"] .sw-kb-only { display: none !important; }
/* touch: no key or pad glyphs at all; the touch-only hints show only here */
.sw-root[data-input="touch"] .sw-kb-only, .sw-root[data-input="touch"] .sw-pad-only, .sw-root:not([data-input="touch"]) .sw-touch-only, .sw-root[data-input="touch"] .sw-no-touch { display: none !important; }
/* touch: the key / pad prompt strips mean nothing, so the strips and the page-bumper keys go too */
.sw-root[data-input="touch"] :is(.ts-hints, .bs-bottom__l, .sw-pause__hints, .rs-hints, .tr-drop__hints, .nm__hints, .lb-hints, .mp-hints, .sw-set__foot, .sw-set__bump) { display: none !important; }

/* ── stat bars ─────────────────────────────────────────── */
.sw-bar { position: relative; height: 12px; background: rgba(120,170,200,.16); clip-path: polygon(4px 0, 100% 0, calc(100% - 4px) 100%, 0 100%); overflow: hidden; }
.sw-bar__fill { position: absolute; left: 0; top: 0; bottom: 0; width: calc(var(--v, 0) * 100%);
  background: linear-gradient(90deg, var(--sw-cyan-d), var(--sw-cyan) 70%, #c8fbff); transition: width .55s var(--sw-ease-spring); }
.sw-bar__fill::after { content: ""; position: absolute; inset: 0; background: repeating-linear-gradient(90deg, transparent 0 14px, rgba(2,10,16,.55) 14px 16px); }

/* ── form controls (custom: keyboard/pad drive them through NavHandlers) ─── */
.sw-row { display: flex; align-items: center; gap: 16px; min-height: 44px; padding: 4px 14px; position: relative; pointer-events: auto; cursor: pointer;
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); background: rgba(120,170,200,.07); transition: background .14s; }
.sw-row.is-focus, .sw-row:hover { background: linear-gradient(90deg, rgba(25,227,255,.30), rgba(25,227,255,.08)); }
.sw-row.is-focus::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--sw-cyan); box-shadow: 0 0 10px var(--sw-cyan); }
.sw-row__name { flex: 1 1 auto; font-size: 20px; letter-spacing: .08em; text-transform: uppercase; }
.sw-slider { position: relative; width: 220px; height: 22px; display: flex; align-items: center; }
.sw-slider__track { position: relative; width: 100%; height: 8px; background: rgba(120,170,200,.22); clip-path: polygon(3px 0, 100% 0, calc(100% - 3px) 100%, 0 100%); }
.sw-slider__fill { position: absolute; inset: 0 auto 0 0; width: calc(var(--v, 0) * 100%); background: linear-gradient(90deg, var(--sw-cyan-d), var(--sw-cyan)); }
.sw-slider__thumb { position: absolute; top: 50%; left: calc(var(--v, 0) * 100%); width: 12px; height: 22px; margin: -11px 0 0 -6px; background: #e7fbff; box-shadow: 0 0 10px var(--sw-cyan-glow);
  clip-path: polygon(30% 0, 100% 0, 70% 100%, 0 100%); }
.sw-value { font-family: var(--sw-mono); font-style: normal; font-size: 15px; min-width: 56px; text-align: right; color: var(--sw-cyan); font-variation-settings: normal; letter-spacing: 0; }
.sw-toggle { position: relative; width: 62px; height: 26px; background: rgba(120,170,200,.2); clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%); transition: background .16s; }
.sw-toggle::after { content: ""; position: absolute; top: 3px; left: 3px; width: 28px; height: 20px; background: #9bb6c8; clip-path: polygon(5px 0, 100% 0, calc(100% - 5px) 100%, 0 100%);
  transition: transform .2s var(--sw-ease-spring), background .16s; }
.sw-toggle[aria-checked="true"] { background: rgba(25,227,255,.35); }
.sw-toggle[aria-checked="true"]::after { transform: translateX(28px); background: #eafcff; box-shadow: 0 0 10px var(--sw-cyan); }
.sw-seg { display: inline-flex; gap: 4px; pointer-events: auto; }
.sw-seg__opt { padding: 6px 16px; min-width: 70px; text-align: center; font-size: 17px; letter-spacing: .1em; text-transform: uppercase; cursor: pointer; color: var(--sw-dim);
  background: rgba(120,170,200,.12); clip-path: polygon(7px 0, 100% 0, calc(100% - 7px) 100%, 0 100%); transition: background .14s, color .14s, transform .16s var(--sw-ease-spring); }
.sw-seg__opt:hover { color: var(--sw-ink); }
.sw-seg__opt[aria-checked="true"] { color: #031820; background: linear-gradient(180deg, #7df4ff, #1db9d8); }

/* ── drawer ────────────────────────────────────────────── */
.sw-drawer { position: absolute; top: 0; right: 0; bottom: 0; width: 560px; transform: translateX(104%); transition: transform .34s var(--sw-ease-out); pointer-events: auto; }
.sw-drawer[data-open="true"] { transform: translateX(0); }

/* ── animation vocabulary ──────────────────────────────── */
@keyframes sw-shine { 0% { transform: translateX(-120%); } 55%, 100% { transform: translateX(120%); } }
@keyframes sw-pop { 0% { transform: scale(.4); opacity: 0; } 55% { transform: scale(1.18); opacity: 1; } 100% { transform: scale(1); } }
@keyframes sw-slam { 0% { transform: scale(2.4) rotate(-14deg); opacity: 0; } 60% { transform: scale(.94) rotate(-6deg); opacity: 1; } 100% { transform: scale(1) rotate(-6deg); } }
@keyframes sw-in-left { from { transform: translateX(-40px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes sw-in-right { from { transform: translateX(40px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes sw-in-up { from { transform: translateY(28px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes sw-in-down { from { transform: translateY(-28px); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes sw-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes sw-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
@keyframes sw-pulse-scale { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.06); } }
@keyframes sw-shake { 0%, 100% { transform: translateX(0); } 20% { transform: translateX(-7px); } 40% { transform: translateX(6px); } 60% { transform: translateX(-4px); } 80% { transform: translateX(3px); } }
.sw-in-left { animation: sw-in-left .45s var(--sw-ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
.sw-in-right { animation: sw-in-right .45s var(--sw-ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
.sw-in-up { animation: sw-in-up .45s var(--sw-ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
.sw-in-down { animation: sw-in-down .45s var(--sw-ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
.sw-fade { animation: sw-fade .4s ease-out both; }
.sw-shake { animation: sw-shake .32s ease-out; }

@media (prefers-reduced-motion: reduce) {
  .sw-root *, .sw-root *::before, .sw-root *::after { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; }
}
`;
