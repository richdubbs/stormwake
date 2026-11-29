/**
 * CSS of the settings drawer. Builds on the kit tokens/classes (sw-panel, sw-row, sw-seg, sw-key, ...).
 * Authored in 1280x720 reference px; only transform/opacity animate.
 */
export const SETTINGS_CSS = /* css */ `
/* ── shell ───────────────────────────────────────────────── */
/* Above every screen (carousels and cards use their own z-index) and the chrome toasts. */
.sw-set { z-index: 40; }
/* The drawer root also owns an invisible click-catcher to its left (so a click outside closes it) and a
   soft shadow that darkens the live scene next to the panel without hiding it. */
.sw-set::before { content: ""; position: absolute; top: 0; bottom: 0; right: 100%; width: 2600px; pointer-events: none;
  background: linear-gradient(to left, rgba(2,6,12,.62), rgba(2,6,12,.30) 200px, rgba(2,6,12,.08) 460px, transparent 640px); }
.sw-set[data-open="true"]::before { pointer-events: auto; }
.sw-set__panel { --cut: 26px; position: absolute; inset: 0; display: flex; flex-direction: column;
  clip-path: polygon(var(--cut) 0, 100% 0, 100% 100%, var(--cut) 100%, 0 calc(100% - var(--cut)), 0 var(--cut)); }
.sw-set__panel::before { inset: var(--bw) 0 var(--bw) var(--bw);
  background: linear-gradient(165deg, rgba(13,25,39,.97), rgba(4,9,16,.96));
  clip-path: polygon(calc(var(--cut) - .6px) 0, 100% 0, 100% 100%, calc(var(--cut) - .6px) 100%, 0 calc(100% - var(--cut) + .6px), 0 calc(var(--cut) - .6px)); }

/* ── header ──────────────────────────────────────────────── */
.sw-set__head { position: relative; display: flex; align-items: center; gap: 14px; padding: 24px 84px 14px 44px; flex: 0 0 auto; }
.sw-set__head::after { content: ""; position: absolute; left: 44px; right: 28px; bottom: 0; height: 2px;
  background: linear-gradient(90deg, var(--sw-cyan), rgba(25,227,255,.35) 55%, transparent); }
.sw-set__gear { color: var(--sw-cyan); filter: drop-shadow(0 0 8px var(--sw-cyan-glow)); display: flex; }
.sw-set__title { flex: 1 1 auto; margin: 0; font-size: 44px; line-height: 1; text-shadow: 0 2px 0 rgba(0,0,0,.5), 0 0 18px rgba(25,227,255,.28); }
.sw-set__close { position: absolute; right: 28px; top: 24px; z-index: 3; }
/* The gear button (UIRoot chrome) sits above the drawer in that corner: hide it while we are open, the X takes its place. */
.sw-gear { transition: transform .16s var(--sw-ease-spring), filter .16s, color .16s, opacity .2s; }
.sw-root:has(.sw-set[data-open="true"]) .sw-gear { opacity: 0; pointer-events: none; }

/* ── tabs ────────────────────────────────────────────────── */
.sw-set__tabs { display: flex; align-items: center; gap: 8px; padding: 14px 24px 10px 28px; flex: 0 0 auto; }
.sw-set__bump { flex: 0 0 auto; display: inline-flex; cursor: pointer; pointer-events: auto; padding: 4px 0; }
.sw-set__bump .sw-key { margin: 0; height: 28px; min-width: 28px; padding: 0 6px; font-size: 14px; transition: transform .14s var(--sw-ease-spring), filter .14s; }
.sw-set__bump:hover .sw-key { transform: translateY(-1px); filter: brightness(1.35); }
.sw-set__tablist { --tab: 0; position: relative; flex: 1 1 auto; display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.sw-set__hl { position: absolute; left: 0; top: 0; bottom: 0; width: calc((100% - 12px) / 4); pointer-events: none;
  transform: translateX(calc(var(--tab) * (100% + 4px))); transition: transform .34s var(--sw-ease-spring);
  background: linear-gradient(180deg, #86f6ff, #19b6d6); clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%); }
.sw-set__tab { position: relative; z-index: 1; height: 42px; display: flex; align-items: center; justify-content: center; pointer-events: auto; cursor: pointer;
  font-size: 16px; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; color: var(--sw-dim); white-space: nowrap;
  background: rgba(120,170,200,.11); clip-path: polygon(9px 0, 100% 0, calc(100% - 9px) 100%, 0 100%);
  transition: color .16s, background .16s; }
.sw-set__tab:hover, .sw-set__tab.is-focus { color: #fff; background: rgba(25,227,255,.26); }
.sw-set__tab.is-focus { transform: translateY(-1px) scale(1.04); transition: color .16s, background .16s, transform .18s var(--sw-ease-spring); }
.sw-set__tab::after { content: ""; position: absolute; left: 14px; right: 14px; bottom: 0; height: 4px; background: #fff; opacity: 0; transform: scaleX(.3);
  transition: opacity .14s, transform .22s var(--sw-ease-spring); }
.sw-set__tab.is-focus::after { opacity: 1; transform: none; }
.sw-set__tab[aria-selected="true"] { color: #031820; background: transparent; text-shadow: 0 1px 0 rgba(255,255,255,.35); }
.sw-set__tab[aria-selected="true"]::after { background: #04323f; }
.sw-set__tab[aria-selected="true"].is-focus { color: #000; }

/* ── pages ───────────────────────────────────────────────── */
.sw-set__pages { position: relative; flex: 1 1 auto; min-height: 0; }
.sw-set__page { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 9px; padding: 4px 24px 12px 28px; overflow: hidden auto;
  scrollbar-width: thin; scrollbar-color: rgba(25,227,255,.5) transparent; }
.sw-set__page[data-dir="next"] { animation: sw-in-right .34s var(--sw-ease-out) both; }
.sw-set__page[data-dir="prev"] { animation: sw-in-left .34s var(--sw-ease-out) both; }
.sw-set__page > * { flex: 0 0 auto; }
.sw-set__page[data-page="controls"] { overflow: hidden; padding-bottom: 8px; }
@keyframes sw-set-row { from { opacity: 0; transform: translateX(22px); } to { opacity: 1; transform: none; } }
.sw-set__page:not([data-dir="none"]) > .sw-row, .sw-set__page:not([data-dir="none"]) > .sw-set__spec {
  animation: sw-set-row .42s var(--sw-ease-out) backwards; animation-delay: calc(var(--i, 0) * 38ms + 40ms); }

.sw-set__group { display: flex; align-items: center; gap: 12px; margin: 14px 0 0; font-size: 15px; font-weight: 800; letter-spacing: .2em; text-transform: uppercase; color: var(--sw-dim); }
.sw-set__group:first-child { margin-top: 2px; }
.sw-set__group::before { content: ""; width: 10px; height: 10px; background: var(--sw-cyan); transform: skewX(-24deg); box-shadow: 0 0 8px var(--sw-cyan-glow); }
.sw-set__group::after { content: ""; flex: 1; height: 1px; background: linear-gradient(90deg, rgba(130,225,255,.45), transparent); }

/* ── rows ────────────────────────────────────────────────── */
.sw-set .sw-row { min-height: 58px; padding: 6px 16px 6px 20px; gap: 14px; }
.sw-set .sw-row__name { min-width: 0; font-size: 20px; line-height: 1.1; transition: color .14s; }
.sw-set .sw-row.is-focus .sw-row__name { color: #fff; text-shadow: 0 0 14px rgba(25,227,255,.5); }
.sw-row__sub { display: block; margin-top: 3px; text-wrap: balance; text-transform: none; letter-spacing: .01em; font-size: 15px; line-height: 1.25; color: var(--sw-dim); transition: color .14s; }
.sw-set .sw-row.is-focus .sw-row__sub { color: #cfe6f4; }
.sw-set .sw-value { min-width: 58px; font-size: 18px; color: var(--sw-cyan); text-shadow: 0 0 10px rgba(25,227,255,.35); }
.sw-set .sw-row.is-focus .sw-value { color: #fff; }

/* slider rows: name | LED-segment track | value */
.sw-set .sw-set__row--slider { min-height: 64px; }
.sw-set__row--slider .sw-row__name { flex: 0 0 150px; }
.sw-set__row--slider > div { flex: 1 1 auto; min-width: 0; }
.sw-set .sw-slider { width: auto; flex: 1 1 auto; height: 30px; cursor: pointer; touch-action: none; }
.sw-set .sw-slider__track { height: 10px; background: rgba(120,170,200,.2); }
.sw-set .sw-slider__track::after { content: ""; position: absolute; inset: 0; z-index: 1; pointer-events: none;
  background: repeating-linear-gradient(90deg, transparent 0, transparent calc(var(--seg, 10%) - 2px), rgba(6,13,21,.85) calc(var(--seg, 10%) - 2px), rgba(6,13,21,.85) var(--seg, 10%)); }
.sw-set .sw-slider__thumb { z-index: 2; width: 14px; height: 26px; margin: -13px 0 0 -7px; transition: transform .16s var(--sw-ease-spring); }
.sw-set .sw-row.is-focus .sw-slider__thumb { transform: scale(1.18); background: #fff; }

/* stacked slider row: name + caption on the first line, value at its right, full-width track below */
.sw-set__row--sliderstack { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: 14px; row-gap: 8px; padding-top: 10px; padding-bottom: 12px; }
.sw-set__row--sliderstack > div { display: contents !important; }
.sw-set__row--sliderstack .sw-row__name { grid-column: 1; grid-row: 1; }
.sw-set__row--sliderstack .sw-value { grid-column: 2; grid-row: 1; font-size: 24px; min-width: 70px; }
.sw-set__row--sliderstack .sw-slider { grid-column: 1 / -1; grid-row: 2; }

/* stacked segmented row: name (+ caption) above, full-width segments below */
.sw-set__row--stack { flex-wrap: wrap; row-gap: 9px; padding-top: 10px; padding-bottom: 12px; }
.sw-set__row--stack .sw-row__name { flex: 1 1 100%; }
.sw-set__row--stack .sw-seg { flex: 1 1 100%; width: 100%; gap: 4px; }
.sw-set .sw-seg__opt { flex: 1 1 0; min-width: 0; padding: 0 6px; height: 38px; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 800; }
.sw-set .sw-row.is-focus .sw-seg__opt[aria-checked="true"] { background: linear-gradient(180deg, #d2fcff, #4fdcf2); }
.sw-set .sw-row.is-focus .sw-seg__opt:not([aria-checked="true"]) { color: #d8f0fb; background: rgba(120,170,200,.2); }

/* toggle rows: ON / OFF word beside the switch */
.sw-set__onoff { font-family: var(--sw-mono); font-style: normal; font-weight: 800; font-size: 16px; letter-spacing: .06em; min-width: 34px; text-align: right; color: var(--sw-faint); transition: color .14s; }
.sw-set__onoff[data-on="true"] { color: var(--sw-cyan); }
.sw-set .sw-row.is-focus .sw-set__onoff[data-on="true"] { color: #fff; }
.sw-set .sw-toggle { flex: 0 0 auto; }

/* quality spec card */
.sw-set__spec { position: relative; display: flex; flex-direction: column; padding: 11px 16px 11px 20px; min-height: 116px; background: linear-gradient(90deg, rgba(25,227,255,.13), rgba(25,227,255,.04));
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
.sw-set__spec::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: linear-gradient(180deg, var(--sw-cyan), rgba(25,227,255,.2)); }
.sw-set__spec.is-flash > * { animation: sw-set-flash .36s var(--sw-ease-out) backwards; }
@keyframes sw-set-flash { from { opacity: .25; transform: translateY(5px); } to { opacity: 1; transform: none; } }
.sw-set__spechead { display: flex; align-items: center; gap: 12px; margin-bottom: 4px; }
.sw-set__specname { flex: 1 1 auto; font-size: 26px; font-weight: 800; line-height: 1; letter-spacing: .06em; text-transform: uppercase; color: var(--sw-cyan); text-shadow: 0 0 14px rgba(25,227,255,.45); }
.sw-set__tier { display: inline-flex; gap: 3px; align-items: center; }
.sw-set__tierlabel { margin-right: 6px; font-size: 14px; font-weight: 700; letter-spacing: .18em; color: var(--sw-dim); text-transform: uppercase; }
.sw-set__pip { width: 20px; height: 10px; background: rgba(120,170,200,.25); clip-path: polygon(3px 0, 100% 0, calc(100% - 3px) 100%, 0 100%); transition: background .2s; }
.sw-set__pip[data-on="true"] { background: linear-gradient(90deg, var(--sw-cyan-d), var(--sw-cyan)); }
.sw-set__specdesc { margin: 0; color: #d3e8f5; font-size: 15px; line-height: 1.35; }
.sw-set__spechint { margin: auto 0 0; padding-top: 7px; color: var(--sw-dim); font-size: 15px; line-height: 1.25; }
.sw-set__spechint::before { content: ""; display: inline-block; width: 7px; height: 7px; margin-right: 9px; background: var(--sw-amber); transform: skewX(-24deg); box-shadow: 0 0 6px rgba(255,178,26,.55); }

/* reset button */
.sw-set__reset { width: 100%; margin-top: 4px; font-size: 20px; min-height: 50px; }
/* full-width button: no scale-up on focus (it would spill past the page padding), the glow + shine carry it */
.sw-set__reset:hover, .sw-set__reset.is-focus { transform: none; }
.sw-set__reset[data-armed="true"] { animation: sw-set-armpulse .7s ease-in-out infinite; color: #fff; --edge: #ff8da0; }
.sw-set__reset[data-armed="true"]::before { background: linear-gradient(180deg, rgba(196,26,56,.96), rgba(112,10,30,.96)); }
.sw-set__reset[data-done="true"] { --edge: var(--sw-emerald); color: #d8ffec; }
.sw-set__reset[data-done="true"]::before { background: linear-gradient(180deg, rgba(14,110,70,.95), rgba(6,60,38,.95)); }
.sw-set__armbar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: #ffd5dc; transform-origin: left center; transform: scaleX(0); pointer-events: none; }
.sw-set__reset[data-armed="true"] .sw-set__armbar { animation: sw-set-arm var(--arm-ms, 3000ms) linear forwards; }
@keyframes sw-set-arm { from { transform: scaleX(1); } to { transform: scaleX(0); } }
@keyframes sw-set-armpulse { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(1.3); } }
.sw-set__resetnote { margin: 2px 4px 0; text-wrap: balance; font-size: 15px; line-height: 1.3; color: var(--sw-dim); }

/* ── controls page ───────────────────────────────────────── */
.sw-set__bindhead, .sw-set__bind { display: grid; grid-template-columns: minmax(0, 1fr) 168px 138px; column-gap: 6px; align-items: center; }
.sw-set__bindhead { flex: 0 0 auto; padding: 0 12px 0 16px; margin-right: 8px; font-size: 14px; font-weight: 800; letter-spacing: .2em; text-transform: uppercase; color: var(--sw-dim); }
.sw-set__bindhead > span { display: flex; align-items: center; gap: 8px; }
.sw-set__bindhead > span::after { content: ""; flex: 1; height: 1px; background: rgba(130,225,255,.3); }
.sw-set__listwrap { position: relative; flex: 1 1 auto; min-height: 0; }
/* scroll cue: the list fades out at an edge that has more rows behind it */
.sw-set__listwrap[data-down="true"] .sw-set__list { -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent); mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent); }
.sw-set__listwrap[data-up="true"] .sw-set__list { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 34px); mask-image: linear-gradient(to bottom, transparent, #000 34px); }
.sw-set__listwrap[data-up="true"][data-down="true"] .sw-set__list { -webkit-mask-image: linear-gradient(to bottom, transparent, #000 34px, #000 calc(100% - 34px), transparent); mask-image: linear-gradient(to bottom, transparent, #000 34px, #000 calc(100% - 34px), transparent); }
.sw-set__list { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; padding: 2px 8px 6px 0;
  scrollbar-width: thin; scrollbar-color: rgba(25,227,255,.55) rgba(120,170,200,.1); }
.sw-set__list > * { flex: 0 0 auto; }
.sw-set .sw-set__bind { min-height: 50px; cursor: default; padding: 3px 12px 3px 16px; gap: 0; column-gap: 6px; }
.sw-set__act { font-size: 17px; line-height: 1.08; letter-spacing: .03em; text-transform: uppercase; min-width: 0; text-wrap: balance; overflow-wrap: break-word; transition: color .14s; }
.sw-set__bind.is-focus .sw-set__act { color: #fff; text-shadow: 0 0 12px rgba(25,227,255,.5); }
.sw-set__caps, .sw-set__pads { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 5px; min-width: 0; }
.sw-set__caps .sw-key { margin: 0; min-width: 29px; height: 28px; font-size: 14px; padding: 0 7px; }
.sw-set__bind.is-focus .sw-key { border-color: rgba(200,245,255,.85); background: linear-gradient(180deg, #3b5775, #223750); }
.sw-set__none { color: var(--sw-faint); font-family: var(--sw-mono); font-style: normal; padding-left: 8px; }
.sw-pad { display: inline-flex; align-items: stretch; height: 28px; font-family: var(--sw-mono); font-style: normal; font-size: 13px; font-weight: 800; letter-spacing: 0; color: var(--sw-ink);
  background: linear-gradient(180deg, #243850, #15253a); border: 1px solid rgba(160,220,255,.42); border-radius: 14px; overflow: hidden; }
.sw-pad > span { display: flex; align-items: center; justify-content: center; gap: 4px; padding: 0 8px; min-width: 26px; white-space: nowrap; }
.sw-pad > span + span { border-left: 1px solid rgba(160,220,255,.3); background: rgba(255,255,255,.05); color: #c6e8fa; padding: 0 7px; }
.sw-pad__x:has(.sw-pad__disc) { padding: 0 4px 0 5px; }
.sw-pad__disc { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; font-style: normal; font-size: 13px; font-weight: 800; color: #04121c; background: var(--c); }
.sw-set__bind.is-focus .sw-pad { border-color: rgba(200,245,255,.85); }
.sw-set__sect { display: flex; align-items: center; gap: 12px; margin: 10px 0 0 0; font-size: 15px; font-weight: 800; letter-spacing: .2em; text-transform: uppercase; color: var(--sw-dim); }
.sw-set__sect::before { content: ""; width: 10px; height: 10px; background: var(--sw-amber); transform: skewX(-24deg); box-shadow: 0 0 8px rgba(255,178,26,.6); }
.sw-set__sect::after { content: ""; flex: 1; height: 1px; background: linear-gradient(90deg, rgba(255,178,26,.5), transparent); }
.sw-set__feel { flex: 0 0 auto; display: flex; gap: 14px; align-items: flex-start; margin-top: 8px; padding: 10px 16px 10px 20px; min-height: 66px;
  background: linear-gradient(90deg, rgba(25,227,255,.13), rgba(25,227,255,.04)); position: relative;
  clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px); }
.sw-set__feel::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--sw-cyan); }
.sw-set__feellabel { flex: 0 0 auto; padding-top: 2px; font-size: 14px; font-weight: 800; letter-spacing: .2em; color: var(--sw-cyan); text-transform: uppercase; }
.sw-set__feeltext { margin: 0; flex: 1 1 auto; min-width: 0; font-size: 15px; line-height: 1.35; color: #cfe6f4;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }

/* ── footer ──────────────────────────────────────────────── */
.sw-set__foot { flex: 0 0 auto; display: flex; align-items: center; padding: 11px 24px 16px 28px; border-top: 1px solid rgba(130,225,255,.2); }
.sw-set__foot .sw-hints { gap: 14px; font-size: 15px; letter-spacing: .06em; white-space: nowrap; }
.sw-set__foot .sw-key { height: 24px; min-width: 26px; font-size: 13px; margin-right: 6px; }
`;
