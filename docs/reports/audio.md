# Audio package report (`src/audio/**`)

**Status: DONE.** Both independent spec-9 reviews are in (section 3, section 6) and their fixable findings are fixed. Typecheck and tests are green; the headless Chrome check is 180/180. The least certain part is the announcer's intelligibility (section 6): the independent measurements say the synthesised voice is *worse than a stock espeak voice*, so decide by ear and use the `speechSynthesis` opt-in if it falls short.

**Read this first: nobody has listened to any of this.** No human heard a single sample, and none of the
agents that built or reviewed it can hear. Everything below is *measured* (spectra, pitch tracks, envelopes,
levels, a speech recogniser) and shows that the sound is technically correct, bounded and behaves as designed.
It does **not** show that it sounds good, that the mix is balanced, or that the announcer is pleasant. Open
`dev/audio.html` and judge by ear before shipping; every level constant is tunable and listed under *Tuning*.

Branch `claude/vibrant-lovelace-ci32vs`, PR [richdubbs/stormwake#1](https://github.com/richdubbs/stormwake/pull/1)
into `build/stormwake-game`.

## 1. What is done

Everything is synthesised with Web Audio. No audio files, no network. `createAudioSystem(bus, mix)` in
`src/audio/AudioEngine.ts` returns an `IAudioSystem` (plus a few optional extras, section 4).

| Spec 9 item | Implementation | Where |
| :-- | :-- | :-- |
| 9.1.1 Multi-class engine synth | `AudioWorklet` `sw-engine`: **Novice V8** (firing = rpm/60·4, detuned saw/pulse, asymmetric clip, exhaust comb, supercharger whine, lopsided burble, throttle-lift crackle); **Pro V12/ramjet** (rpm/60·6, multi-saw growl, noise-excited high-Q intake band-pass 600 Hz→3.5 kHz); **Expert turbine** (dual-spool whine 800→4800 Hz tied to rpm + boost pressure, pink-noise jet thrust, combustor rumble). Class switches cross-fade in 40 ms. | `boat-engine-worklet.js` |
| 9.1.1 Prop cavitation | `unload` flares effective rpm **+2400** (overshoot), adds a hollow scream (2–5 kHz) and rushing wind. Splashdown (`slamSeq` counter) fires a **45–90 Hz** sub slam (pitch-dive 90→45 Hz) and an rpm snap-down under water load that recovers in ~0.6 s. If the sim never emits `land`/`slam`, an airborne→wet edge fires a fallback slam. | worklet + `EngineVoices.ts` |
| 9.1.2 Spray / carve bed | `sw-spray`: decorrelated stereo pink+white noise through **350 Hz** (churn) and **2.4 kHz** (chine hiss) band-passes, level from speed, hiss up with hard steering, killed by `air`, **panned by steer**. | worklet |
| 9.1.3 Overdrive | Rising edge: **55 Hz** sub-drop (110→55 Hz), hydraulic whine 300→1200 Hz over 0.30 s, **latch clank at 0.30–0.35 s**. Held: searing jet roar (starts ~0.42 s in so the clank is audible). Falling edge: **turbine spool-down whistle** ~4.7 kHz→1.1 kHz. | worklet |
| 9.1.4 HRTF + Doppler | Nearest **6** rivals each get an `AudioWorkletNode` → air-absorption low-pass → `PannerNode` (`HRTF`, `inverse`). Doppler is **computed here** (`spatial.ts`): f'/f = (c+v_listener→source)/(c+v_source away), c = 343 m/s, clamped 0.55–1.9, smoothed 60 ms, fed to the voice's `doppler` param. Hysteresis (15%) stops the 6th/7th boat flapping; a voice fades 70 ms before it changes boat. Spatial one-shots (klaxon, explosions, collapses, gates, splashes) use 10 pooled HRTF panners with speed-of-sound delay and live Doppler on long sounds. | `EngineVoices.ts`, `SfxPlayer.ts`, `spatial.ts` |
| Event sounds | Every `GameEventType` is routed (`eventRouter.ts`): boat 0 = centred, rivals/world = spatial and distance-culled; ring combo climbs a pentatonic scale; thunder delayed by intensity; catastrophes delayed by distance. 59 procedurally rendered samples (26 tonal, 33 physical) in `sfx/`. | `eventRouter.ts`, `sfx/*` |
| Rain / tunnel / waterfall | Rain bed from `frame.rain`; wind from speed/airborne; **tunnel convolution reverb** (procedural 2.3 s IR) + drips from `frame.inTunnel`; positional waterfall roar from `frame.waterfall`. | `Ambience.ts`, `graph.ts` |
| 9.2 Soundtrack | `AudioWorklet` `sw-music`, sample-accurate: **142 BPM**, E minor, 8-bar loop, 4 cumulative layers (title groove+pads / breakbeat+bass+stabs / distorted lead+FM arps+bells / final-lap frenzy), **state changes applied only on a bar line**, equal-power stem ramps, riser+crash on step-up, final lap **×1.06 tempo (150.5 BPM)** + double-time hats + brass hits. Overdrive escalates `race`→`intense` for ~2 bars. | `music-worklet.js`, `ReactiveMusicSynth.ts` |
| 9.3 Announcer | Klatt-style cascade/parallel **formant synthesiser** (pure TS, deterministic) with hand-scripted phoneme strings for all 18 cues, rendered at start-up; broadcast chain (90 Hz HPF, presence EQ, compressor 10:1, tanh saturation, **180 ms slapback**); **−4 dB music duck** (attack 30 ms, release 300 ms); priority + anti-spam queue (`AnnouncerQueue.ts`: critical countdown pre-empts, cooldowns, dedupe, expiry, max 3 queued); echo wet 0.13. Opt-in browser `speechSynthesis` mode (**off by default**). | `announcer/*`, `AnnouncerQueue.ts` |
| Master bus | Per-bus gains from `AudioMix` (slider² curve), **look-ahead brick-wall limiter worklet** (`sw-limiter`, 3 ms, ceiling 0.97, final hard clamp ⇒ the bound is unconditional), fallback compressor+clipper if worklets are unavailable. | `graph.ts`, `master-limiter-worklet.js` |
| Pause | Gameplay buses fade out, music low-passed to 700 Hz at 0.6×, UI sounds stay, announcer cut. | `AudioEngine.ts` |
| Dispose / churn | Removes the bus subscription, timers and listeners, stops sources, disconnects every node, closes the context it created. **Zero** audio nodes are created in steady-state `update()` (counted in Chrome). | all |

## 2. What is not done / deliberately left out

- **Not heard by anyone** (see top). Timbre, balance, taste, the announcer's pleasantness: all unjudged.
- **WebGPU / renderer untouched.** All verification used `--no-webgpu`; audio does not depend on the renderer.
- **Layer 3 "contesting 1st–3rd place"** cannot be derived: `AudioFrame` has no race position. The system escalates on the player's Overdrive only. The integrator must call `setMusic('intense')` for pack battles.
- **`photoFinish` and `newRecord` cues have no bus event.** The integrator calls `announce('photoFinish' | 'newRecord')` (and `'stormwake'`, `'chooseCraft'`, `'outOfMind'`).
- **Doppler is not applied to the 45–90 Hz slam or the 55 Hz boost punch**, only pitched layers.
- **No-AudioWorklet fallback is reduced:** simple saw-oscillator engines + compressor/clipper "limiter"; **no music and no spray bed**. (AudioWorklet needs a secure context: https or localhost.)
- Real browser TTS (`speechSynthesis`) was only exercised against a stubbed Web Speech API, never a real voice, and there is no Settings UI for the toggle (the integrator adds one).

## 3. How it was verified

All commands run from the repo root.

| Check | Result |
| :-- | :-- |
| `npm run typecheck` | clean |
| `npx vitest run` | **10 files, 578 passed, 1 skipped** (the skip is the env-gated WAV export). Audio: engine worklet 57, music 80, announcer 74, tonal SFX 88, physical SFX 222, logic 25, limiter 5, protocol 5, dsp 10. |
| `node scripts/smoke.mjs dev/audio-check.html --no-webgpu --wait-for "window.__ready === true" --eval "window.__summary" --timeout 590000` | **180/180 checks pass**, 0 console errors/warnings, exit code 0, ~170 s. Renders the *real* worklets, HRTF panners, convolver and limiter in `OfflineAudioContext` driven by `suspend()`. A failing check logs a console error so the smoke exit code is non-zero (it was 0 before review). |
| `node scripts/smoke.mjs dev/audio.html …` (page agent) | audition console loads, no console errors, every button wired; 48 end-to-end checks passed with stubs while DSP was still landing; re-verified with real modules by the check page's own use of the same API. |
| Production build (scratch Vite app importing `AudioEngine`) | `new URL('./x.js', import.meta.url)` emits `boat-engine-worklet-*.js`, `music-worklet-*.js`, `master-limiter-worklet-*.js` as separate assets; on the built app `unlock()` → context running, 3/3 worklets, 59/59 samples, 0 errors. |
| Autoplay policy (strict `document-user-activation-required`) | `unlock()` with **no gesture** resolves (≈1 s) with `ready=true`, `contextState='suspended'`; after a click + second `unlock()` the context is `running`, 0 worklet errors. (First version blocked on `await ctx.resume()`; fixed.) |

What the 180 headless checks measure (selected, real values from the final run):

- Each engine class (V8/V12/turbine), 9–10 s scenario: finite, peak ≤ 0.97, audible at idle, +9…12 dB at full rpm; cavitation raises 2–5 kHz by **6.5–7.4 dB**; splashdown adds **12 dB** at 40–100 Hz; Overdrive roar **+4.7…5.3 dB**; onset sub-drop **+17 dB**.
- Cavitation measured as a pitch ratio at constant rpm: **×1.6** (the +2400 rpm); isolated hull slam (`triggerSlam`, no sample): ≥12 dB burst that decays.
- Overdrive at idle: latch clank **+21.7 dB** over the build-up at 0.30–0.35 s; release whistle **3806 Hz → 1125 Hz**.
- **Doppler:** receding/approaching pitch ratio **0.622 measured vs 0.622 expected** for an 80 m/s pass; ~17 dB louder at closest approach; right-side rival louder in the right ear by 5 dB with an interaural difference that grows with frequency (head shadow, i.e. HRTF and not plain panning).
- 11 rivals ⇒ exactly **6 voices, and they are the six nearest**.
- All 18 cues non-silent, ≤1.0 after the chain, durations 0.62 s (ONE) … 1.72 s; music **ducks by −3.85 dB** and recovers (−0.002 dB).
- Music: tempo **142** (race, intense), **150** (final); lead layer enters at the bar line; all states −25.7…−27.5 dBFS RMS (race/intense/final within 0.2 dB, results 1.8 dB lower); final-lap lift survives a later `setMusic('race')`.
- Busy mix (11 rivals, Overdrive, stacked explosions, collapse, thunder, rain, tunnel, cue flurry, all faders default): peak exactly at the limiter ceiling 0.970, no NaN.
- Volume faders: master 0 = silence; engine/music/sfx/announcer faders each remove their own bus.
- Rain, tunnel reverb tail (+6 dB) and waterfall roar are each measurably present when `AudioFrame` asks for them.
- **Every one of the 36 event cases** produces audible output (or a cue) through the real `EventBus` path; `overdrive:off` is silent by design (the worklet's spool-down handles it).
- Pause: −42 dB, UI sound audible during pause, level returns on resume.
- Lifecycle/robustness: every API safe before unlock, after dispose, twice; `NaN`/`Infinity` in frames, events and volumes never throw and the output stays finite and audible afterwards; `dispose()` during `unlock()` logs nothing.
- No audio node created in steady-state `update()`.

DSP-level unit tests (Node, deterministic): firing fundamental within 1% (V8 60.4/100.5/268.3/536.3 Hz at 900/1500/4000/8000 rpm vs 60/100/266.7/533.3), turbine whine 800.5/2709/4798 Hz at 900/5000/9500 rpm, cavitation +160.8 Hz on the V8 (expected +160), slam +42 dB at 45–90 Hz, bar-aligned state changes exact to the sample, no heap growth, bit-for-bit determinism, fuzz (60–120 s of random params at 44.1/48/96 kHz: no NaN, peak ≤ 0.95).

### Independent reviews

1. **Spec 9.1/9.2/events review** (fresh agent, told only the spec and the code): 27-row checklist, **26 PASS, 1 PARTIAL** (waterfall position; see integration notes). It ran everything itself (typecheck, tests, headless check, a production build, edge-case pages) and found real defects, **all fixed** here: non-finite input could throw out of `update()`/`bus.emit()` (now sanitised + contained); announcer queue/duck only advanced inside `update()` (now also a 100 ms timer); barge catastrophe triggers played the bridge shriek (now a lower groan); final-lap lift lost on a later `setMusic('race')` (now latched); no fallback slam without a `land` event (added); `update()` degraded on a suspended context (now skipped); `dispose()` raced `unlock()` and the sample bank kept rendering (fixed); bad volume values (sanitised); `announce()` ignored pause and early calls (fixed). It also flagged that several of my checks were weak (vacuous baselines, a slam check confounded by the landing sample, an HRTF check that equal-power panning would pass, a transition tolerance too wide, exit code 0 on failure, no coverage of volumes/lifecycle/NaN/events/rain/tunnel): each was **replaced or added**, taking the check page from 136 to 180 checks. It also found, via the new volume split, that the wind and spray beds were louder than the engine at speed; rebalanced (section 5).
2. **Spec 9.3 announcer review** (fresh agent; re-ran the ASR with its own tools, spectrograms, the countdown echo question, 44.1/96 kHz, the queue and the speech path): requirements PASS apart from the queue (PARTIAL, minor) and intelligibility (weak, section 6). Fixed from it: echo wet 0.2 → 0.13, announcer bus trim 1.0 → 1.5, speech-mode stale-cancel callback ending the *next* cue (regression test added; verified failing without the fix), a gain step when `stop()` was followed within 50 ms by another call, `finish` position compared exactly (`=== 1`) → rounded, speech volume skipping the slider curve, two stale comments, and new queue/finish/speech tests. Not fixed (documented in section 7).

## 4. What the integrator must wire up

```ts
const audio = createAudioSystem(bus, settings.volumes);   // subscribes to the bus itself; do NOT call bus.clear() afterwards
// first user gesture (and every later gesture while audio.stats.contextState !== 'running'):
await audio.unlock();                                     // re-issues resume() on every call; ready ≠ audible
// every render frame, on every screen (menus: player = null, rivals inactive):
audio.update(dt, frame);                                  // AudioFrame: you own and mutate it, no allocation here
audio.setMusic('title' | 'race' | 'intense' | 'final' | 'results' | 'off');
audio.announce('stormwake' | 'chooseCraft' | 'outOfMind' | 'photoFinish' | 'newRecord' | …);
audio.uiSound('move' | 'select' | 'back' | 'lock' | 'tick');
audio.setVolumes(mix); audio.setPaused(p); audio.dispose();
```

1. **`unlock()`** may be called repeatedly. A first call without a gesture (gamepad) builds the graph and resolves with `stats.contextState === 'suspended'`; the next gesture's `unlock()` starts audio. Do not treat the resolved promise as "audible".
2. **Fill `AudioFrame` honestly:** `listener` = the camera (position, forward, up, velocity); rivals need *stable ids*, `cls`, `rpm`, `throttle`, velocity; `player.immersion`, `airborne`, `speed01`, `steer`; `rain`/`inTunnel`/`waterfall` 0..1. `waterfall` is a proximity with no position: the roar floats 25 m ahead of the listener unless you call the optional `setWaterfallEmitters(points)`.
3. **Events the sim must emit** (payloads per the `EventBus` header): `countdown` 3,2,1,0 (the `three/two/one/go` cues and beeps), `land` (value = 0 clean | 1 heavy | 2 nosedive, **value2 = airTime**) and `slam`, `overdrive:on/off`, `finish` (**value = 1-based position**; 1 ⇒ "FIRST PLACE", otherwise "RACE OVER"), `race:over`, `finallap`, `superstart` (0/1/2), `ring:pass` (value = combo), `catastrophe` (**`text` containing "barge"** picks the barge sounds), `gate`, `lightning`, `explode`, `splash`, …
4. **Music:** `finallap` for boat 0 latches the +6 % final-lap arrangement automatically (until the next `countdown` 3, `title`, `results` or `off`). `intense` for pack battles is the integrator's call (no place in `AudioFrame`).
5. **Optional extras** (additive, not in `IAudioSystem`): `context`, `bankComplete`, `stats` (incl. `contextState`, `workletErrors`, `voicedRivalIds`), `setAnnouncerMode('synth' | 'speech')`, `setWaterfallEmitters`, `playSfx/playSfxAt`, `triggerSlam`, `createAnalyser`. `createAudioSystem(bus, mix, { context?, seed?, announcerMode?, onWorkletError? })`.
6. **Start-up cost:** `unlock()` builds the graph, renders the 10 essential samples and the 18 announcer cues (`ready` ≈ 1.3 s on this slow box), then the rest of the 59-sample bank in the background (`bankComplete` ≈ 2.3 s). Total render CPU ≈ 1.6 s here, in slices; **single sounds can still make main-thread tasks of ~100–240 ms** (`bridge_collapse`, `barge_impact`, JIT warm-up). Call `unlock()` behind a loading state if the title backdrop must stay smooth.
7. `update()` is skipped while a live context is not running, and a throw anywhere in audio is caught (warned once) so it can never propagate into the sim's `emit()`.

No foundation file was changed (no `docs/contract-changes/audio.md` needed). No dependency was added.

## 5. Tuning (all by measurement, none by ear)

- `graph.ts` `BUS_TRIM` (engine 1.5, music 1.4, sfx 0.85, announcer 1.5, ui 0.9) and `DUCK_DB` (−4).
- `sfx/meta.ts` per-sample gains: calibrated from measured peaks to targets (impacts 0.4–0.7, stingers 0.25–0.45, callouts 0.12). Tonal samples are additionally loudness-equalised in `SfxBank.ts` (they were peak-normalised and spread over ~16 dB RMS).
- `Ambience.ts` `WIND_LEVEL` (0.45) and `EngineVoices.ts` `SPRAY_LEVEL` (0.5): at 1.0 / 1.0 the beds were louder than the engine at speed (measured 0.039 vs 0.023 RMS); now ≈ −8 dB under it.
- Worklet constants (`TRIM_*`, `SCR_*`, `ROAR`, `CLANK`, `WHISTLE`, `SP_*` in `boat-engine-worklet.js`; stem trims in `music-worklet.js`; chain parameters in `announcer/AnnouncerVoice.ts`).
- Default mix measured (RMS dBFS): engine ≈ −27, music ≈ −26…−27.5, announcer cues ≈ −27…−22 (peaks 0.35–0.4), spray+wind beds at full speed ≈ −34.5; one-shot peaks 0.11 (callouts) … 0.70 (biggest impacts).

## 6. Announcer: honest assessment

Evidence, not hearing. Pocketsphinx 5.1.1 (an ASR trained on natural speech, so a *proxy* only) was used by the builder, partly to *tune* the synth, so the dry scores are optimistic:

| voice | free decode | closed set (18 cues) | closed set + 64 near-miss distractors, top-1 |
| :-- | :-- | :-- | :-- |
| Klatt voice, dry | 10/54 | 53/54 (17 of 18 cues robust) | 33/54 |
| espeak-ng (calibration) | 5/54 | 54/54 | 37/54 |
| Klatt voice **after the real broadcast chain** | 3/54 | 42/54 (13/18 cues) | 22/54 |

The chain costs intelligibility (mostly the 180 ms echo, then compressor and saturation): EQ alone costs nothing. Shipped with slapback wet 0.2 (the brief said ≈0.25) and saturation drive 1.15 to limit that. Cues most at risk: TWO (T release), THREE (weak TH), word-final stops (START, SHORTCUT, LAP). Acoustic checks pass (vowel F1/F2 within ~6 %/1.5 %, F3 ≤ 9 %, fricative/plosive/nasal structure, durations THREE 0.53 s, TWO 0.52 s, ONE 0.49 s, GO 0.62 s), but they only prove the synth hits its own targets.

**Judgement:** probably intelligible in context to a human (countdown and common cues), and certainly *robotic*. If anyone finds a cue unintelligible by ear, flip to the browser voice: `audio.setAnnouncerMode('speech')` (opt-in, off by default). It cannot be compressed, slapped or time-aligned (browser TTS cannot be routed through Web Audio), the voice varies by OS, but it ducks the music. The 18 dry cues can be exported as WAVs for a listen: `STORMWAKE_EXPORT_DIR=<dir> npx vitest run tests/audio-announcer.test.ts -t export`.

### Independent measurement (spec-9.3 reviewer, with Whisper as well as Sphinx)

Run on 5 padding/noise/level conditions per cue (so out of 90 decodes, not 18). Whisper is also trained on natural speech and is weak on isolated words, so this is a *differential* measurement against espeak-ng, not human accuracy.

| signal | Whisper tiny, right of 90 | Whisper base, right of 90 | Sphinx closed-set / +distractors, of 54 |
| :-- | :-- | :-- | :-- |
| espeak-ng, dry | 63 | 72 | 52 / 42 |
| espeak-ng through the real chain | 52 | 67 | 48 / 20 |
| **Klatt voice, dry** | **35** | **46** | 53 / 33 |
| **Klatt voice through the real chain** | **26** | **45–47** | 42 / 22 |
| Klatt in a loud racing mix (matched SNR) | 27 | 40 | 27 / 14 |
| espeak-ng in the same mix | 36 | 44 | 38 / 20 |

- **The synthesised voice is clearly less recognisable than espeak-ng**, itself a low-grade TTS: character error rate (Whisper) 0.34 / 0.21 (tiny / base) against 0.11 / 0.09. The saturated Sphinx closed-set score (53/54) only means 18 phrases are easy to tell apart.
- Consistently worse than espeak, dry: STORMWAKE ("star wake"), CHOOSE YOUR CRAFT, MEGA AIR, SECRET SHORTCUT, NEW TRACK RECORD, CHECKPOINT ("share point"); AEGIS SMASH, FINAL LAP and SUPER START are also weak (partly because "aegis" is a word the ASR does not know; espeak scores 0/5 on it too). Fine under every test: GO, ONE, OVERDRIVE, FIRST PLACE, RACE OVER, PHOTO FINISH, YOU'RE OUT OF YOUR MIND.
- Pattern: velar and nasal place errors (k→p, g→d, lost/shifted nasals). Spectrograms look like speech and vowel formants sit where they should; global F0 and formant sweeps did not change the scores, so the cause is not isolated. Candidates for a tuning pass: velar bursts, nasal murmur strength.
- **Countdown TWO is the exposed cue**: Whisper tiny hears "[humming]" on 5/5 processed renders; Sphinx gets 0/3 for THREE and TWO after the chain (3/3 and 2/3 dry); THREE→"free" happens to espeak too. A human who knows the 3-2-1-GO context will likely cope; it is also the cue that matters most (spec 2.2).
- **The 180 ms echo is the single biggest cost** (≈ +0.10 CER at wet 0.2; no echo 31/54 vs 18–22/54 on the hard Sphinx task). Now wet 0.13. It does *not* mask the next countdown numeral (echo tail −42 dB re the next cue at 1 s spacing).
- **Headroom in a loud race**: in the reviewer's synthetic full-throttle scene the announcer sat only ≈ +3.6 dB over the rest in the 300 Hz–3.5 kHz band (+15 dB at idle) at announcer trim 1.0; raised to 1.5. A modest duck of engine/sfx under a cue (not in the spec, which ducks music only) would help further and was not added.

**Judgement.** Keep the synth as the default (it is the only path that carries the spec's compression/slapback/ducking, is deterministic, and has no latency). It is intelligible in context for the common cues but measurably worse than a basic TTS and certainly robotic. **Offer the browser voice as a visible opt-in** (`audio.setAnnouncerMode('speech')`; there is no UI for it yet, the integrator adds a Settings toggle): its engine is probably more intelligible, but it cannot take the broadcast chain, adds tens-to-hundreds of ms of start latency (bad for the 180 ms GO window), the voice varies by OS, and nobody could test a real browser voice here (headless Chrome has none). The better investment is a by-ear / ASR-in-the-loop tuning pass on the weak phonemes. The 18 dry cues can be exported as WAVs: `STORMWAKE_EXPORT_DIR=<dir> npx vitest run tests/audio-announcer.test.ts -t export`.

## 7. Known problems

- **Unheard**, see the top. Expect to retune levels, the hydraulic/clank/whistle design, the music mix and the announcer's tone.
- Announcer: see section 6. Five cues have a small extra energy hump on glides (`stormwake`, `outOfMind`, `checkpoint`, `megaAir`, `newRecord`).
- Announcer/queue details left as is (all low): GO (critical) cuts SUPER START if the sim emits `superstart` ≤ 180 ms before `countdown 0`; the 0.09 s gap between cues is shorter than the 180 ms slapback; a cue's cooldown survives `clear()` (a cue cleared by pause is suppressed if re-requested within it); noise calibration in the Klatt source drifts with sample rate (dry 2–8 kHz share −2.6…−5.6 dB at 96 kHz, +3.5…+6 dB at 22.05 kHz vs 48 kHz; ASR unchanged); cold `prepare()` slices reach ~60 ms; speech mode estimates cue duration (0.35 s + 0.075 s/char) and may pick a network voice on Linux Chrome.
- The `finish` event's `value` is the **1-based finishing position**; positions 2+ all say "RACE OVER!" (the spec lists no other cue).
- Turbine cavitation rise is only +8.5 dB (its own whine already sits in the scream band); slam peaks reach ~0.8–0.87 pre-limiter, so the limiter is working during big slams.
- Sub-bass (slam, Overdrive punch) will not reproduce on laptop speakers (a 2nd harmonic was added to the 55 Hz punch).
- Music: a request waits for the next bar line (up to ~1.7 s); `off` can take two bars; the riser only plays if the request arrives before step 12; results state has no bass; delay time slews ~120 ms at the final-lap tempo change (faint echo pitch wobble). Title tempo is not meaningful to a beat tracker (syncopated groove).
- `update()` JS cost ≈ 40 µs/frame at 11 rivals; V8's sampler shows ≈ 600 B/frame of short-lived garbage (no new objects/arrays/closures in the code; probably boxed doubles). Not nodes, not measurable as churn.
- `unlock()` failure is final (cached); `bus.clear()` removes the audio subscription for good.
- While paused: centred delayed one-shots (e.g. thunder) are muted, not stopped, and continue after resume; events during pause are dropped (a `finallap` during pause does not latch the lift).
- `loop_drips` has a longer gap at its loop point; `loop_rain` is dense and soft-clipped by design; `bridge_shriek`, `break_shatter`, droplet pitch rise and `wall_scrape` stick-slip are the sounds most likely to need a redo by ear.
- Dev tooling only (not in the build): `dev/audio-asr.py` needs a Python venv with `pocketsphinx`/`numpy`/`scipy`; the announcer worker installed `espeak-ng` with apt in the build container for calibration.
