# SYNESTHESIA RAPIDS, rebuilt as a theme-park ride: final build design

Status: design only, written by the lead designer after judging three drafts. Nothing in `src/` was changed. Branch `synesthesia-ride`, worktree `<repo>`, starting at v0.2.0.
Owner's words that this answers: "the synesthesia track is underwhelming, the effects and stuff are good but the track itself is just a bunch of straight aways, i like having all the secret shortcuts and stuff and this has basically none. you made a real race track instead of a "theme park ride" with hidden things to uncover."

All `s` are real main-loop metres, `u` is + right of travel, heights are water height in metres (sea 0), heading 0 is north (-Z), + turns are left.
Terms: "measured" means a headless run on the real spline, physics, AI or race code that I (the judge) ran on this layout. "Designer measured" means a draft author reported it and I did not rerun it. "Not verified" means nobody ran it. Nothing here was seen on screen and no person has driven it.

---

## 1. Verdict: which draft, and what was taken from the others

Three drafts were written against the same engine report. Evidence folders (scratch, may be cleared; everything needed is copied into the appendices):
- RIDE: `...\scratchpad\ride-design-ride` (14 distinct rides, 9 hidden routes)
- SECRETS: `...\scratchpad\ride-design-secrets` (the Great Lotus in the middle, 12 "Echoes")
- HYDRO: `...\scratchpad\ride-design-hydro` (hairpins plus 6 secrets, every entrance driven)
- Engine report: `...\scratchpad\ride-engine\ENGINE.md`. My own experiments: `...\scratchpad\ride-judge`.

| Owner's ask | RIDE | SECRETS | HYDRO |
| :-- | :-- | :-- | :-- |
| Ride-like spectacle | Best. 14 named rides: lift hill, drop, banked flume, 540 deg corkscrew, sky ribbon, swallowed by a whale, window fly-through, helix under its own entry, crypt, tube, jump. Three over/under crossings (51, 21, 23 m) | Strong centrepiece (the Great Lotus the road climbs round) but fewer distinct rides, long sky run | Strong hairpins, but tight R72-84 turns everywhere; 60 % of the lap under R150 and an AI median of 4:18 |
| Things to uncover | 9 routes in 8 kinds of hiding: false wall panel, false waterfall, timed iris, edge drop, beat-locked jump, nested membrane, mirror, lap-2 and lap-3 openings | 12 Echoes, best clue language and an in-world counter, but 11 routes none of which was driven and the whole build hangs on one new doorway | 6 routes plus pickups. Each entrance was driven and the beat lock was measured (0 of 36 at rest, 36 of 36 at the peak) |
| Hardly any plain straights | 20 % over R400 (25 % after the fix below), turning 1925 deg | 20 %, 2028 deg | 36 %, 1986 deg |
| Readable at speed | Not looked at; widths 22-38 m, bank under 22 deg | Not looked at; fairness contract is the best | Not looked at; hairpins at R72 are the hardest to read at 120+ kt |
| Buildable, verified | Main loop: 12 of 12 AI boats finish 3 laps in 3 seeds, 0 resets. Routes: cursor follows all nine, scripted drives 6/6 from the main | Main loop AI fine; routes geometry only | Main loop AI fine; every entrance driven; the unflagged AI took the Mirror in 25-28 of 36 boat-laps and the others in 2-16, which proves the secret flag is needed |

**Base: RIDE**, because it is the only draft that turns the whole lap into a sequence of distinct set pieces and still has a verified main loop plus nine verified-by-geometry routes.

**Grafted in:**
- From SECRETS: the clue language and the fairness contract (section 5), the in-world secret counter on the Splashdown lotus (no overlay), the air-only gold "third eye" above the superjump arc (it measured 126 of 144 vaulted flights, 0 of 36 un-vaulted), the optional extras list (bells, armour-only bridge).
- From HYDRO: the measured beat-lock idea and its numbers (re-measured here on the real belly geometry), the timed-gate behaviour (open: 6/6 in; closed: 0/6, 0 resets, no wedged boat), the "rivals that vanish into a wall are a hint" AI policy flag, the rule "level entry, a free fall cannot be steered into a tight curve", and the warning not to boost into a peak bass ramp.

**What I changed in RIDE after testing it (section 2 and appendix A):**
1. The superjump run-up was 88 m of straight water after the vortex. A sweep showed flights up to 88 m high and landings up to 631 m past the lip, which is inside the first bend. I added a 150 m straight "tomb corridor" to the end of the Sunken Crypt, giving the shipped-style 230 m climbing run-up. Measured result: normal flights peak 63 m, land 157-412 m past the lip, no tumbles; the old top wall hot spot at s 4100 disappeared.
2. The Third Eye coil was drawn at 42 m radius but built at 22-24 m, which is too tight for race speed. I moved the secret into the sky and made it a chord across the coaster interior: 404 m long, minimum radius 110 m, 6/6 scripted entries, 0 wall events.
3. The Heart Chamber beat lock now uses a 24 x 22 m ramp and a ledge 38 m past it, 8 m up: measured 23 of 36 arrivals get in when the ramp is up and 3 of 36 when it is down.
4. Added the in-world counter, the air-only gold eye, three caches, the clue and fairness rules, and the AI policy flag.

---

## 2. The ride in one page

You are the passenger of one continuous attraction, 14 rides in a loop of 4866 m with almost no plain straights. The same four zones, song and effects, a new shape and hidden routes you uncover.

| Measure | v0.2.0 | This design |
| :-- | --: | --: |
| Lap | 5160 m | 4866 m |
| Total turning per lap | 576 deg | 1931 deg |
| Share of lap with radius over 400 m | 58 % | 24.7 % |
| Share of lap with radius under 150 m | 0 % | 62.9 % |
| Longest radius-over-400 run | 1144 m | 822 m (the vortex exit, climb, jump flight, splash and basin: the superjump chain) |
| Other radius-over-400 runs over 100 m | 686, 682, 360 m | one: 140 m (tomb corridor). The next is the 86 m melt drop; nothing else is over 40 m |
| Tightest main radius | 190 m | 73 m (layout-test formula) |
| Places the lap passes over or under itself | 0 | 3 (50.9, 21.1, 22.6 m vertical gap) |
| Hidden routes | 0 (3 side routes, none hidden) | 9, plus 1 air-only prize and 3 caches |

All main-loop figures are measured by me on the built spline (appendix A).

### Lap plan (main loop, real s)

| # | Ride | s range | Plan | Water height | Half width | Bank | Notes |
| :-- | :-- | :-- | :-- | :-- | --: | --: | :-- |
| 1 | Splashdown Lagoon | 0-150 | straight | 0 | 34-40 | 0 | start gantry, giant lotus left, sky river 51 m overhead, grid at s 100, soft walls |
| 2 | Lotus Lift | 150-569 | L90 R145, L90 R120 | 0 to 36 (33 at exit) | 26-30 | 12 | lift jets s 207-540 (accel 6, max 118 kt); petals closing overhead above 24 m |
| 3 | Melt Drop | 569-661 | straight plunge | 33 to 14 | 26 | 0 | 19 deg flume plunge; soft landing zone 589-751; gentle on purpose (a steeper one threw the AI field into the walls) |
| 4 | Tie-Dye Half-Pipe | 661-1000 | R30 L60 R60 L30, all R108 | 14 to 12 | 24 | 22 | the half-pipe is a visual fake: canyon skirts curl over above 24 m; the water cross-section stays flat |
| 5 | Jellyfish Corkscrew | 1000-1756 | L540 at R80 | 12 to 54 | 25 | 22 | updraft jets s 1061-1529 (accel 6, max 125 kt); passes over the half-pipe and over its own first turn (21 m); a giant jellyfish fills the 55 m core |
| 6 | Mobius Sky Ribbon | 1756-2029 | R28 L56 R28 at R140 | 54-58 | 26-29 | 10 | twist rails and veil; mouth of secret D |
| 7 | Skywhale Coaster | 2029-2601 | R90, S, R90 at R130 | 50-56 | 26-30 | 18 | sky hills, whales cross; chord of secret C across the interior |
| 8 | Swallowed | 2601-2841 | S at R190 | 52 to 38 | 24-38 | 8 | through the jaws, ribbed gullet, 76 m wide belly; heart ramp s 2707 u +24 |
| 9 | Blowhole and Rose Window | 2841-2877 | straight | 38 to 32 | 28 | 0 | slide out and fly through a 72 m rose window (rim about 31 m up) |
| 10 | Organ Nave | 2877-3038 | S at R230 | 32 to 30 | 24-28 | 8 | organ ramp s 2897 u 0; equalizer monoliths; The Drop speakers; soft landing zone 2808-2910 |
| 11 | Bell Tower Helix | 3038-3529 | L360 at R78 | 30 to 5 | 25 | 14 | passes under its own entry (22.6 m); mouth of secret G on the outside of the first bend |
| 12 | Sunken Crypt and Tomb Corridor | 3529-3789 | S at R90 (110 m), then a 150 m straight corridor | 5 to 4 | 22-28 | 0 | quiet; the corridor is where secrets G and H come back out; column slalom |
| 13 | Kaleidoscope Vortex | 3789-4188 | R180 at R127, rising | 4 to 15 | 24 | 14 | existing tube shell (radius 40, axis +8) |
| 14 | Ego-Death Superjump | 4188-4866 | about 230 m light-waterfall climb (12 deg) to the Ego Lip at s 4412, flight, splash | 15 to 52 to 0 | 24-40 | 0 | lip, 12 deg climb and 35 deg fall face as v0.2.0; mandala hoops; soft landing zones 4500-4866 and 0-160 |

Walls: soft from the start to about s 165, hard through the lift, half-pipe and corkscrew, soft on the sky ribbon and coaster, hard from the whale mouth to 80 m past the lip, soft after. No main-line wall is `open`; every way in is a one-sided doorway (section 6).
Calm spots for the beat swell: s 4112, 4242, 4412 (they keep the superjump honest; v0.2.0 flew only 89 of 144 without them).
Checkpoints (proposed, 7): s 0, 700, 1450, 2250, 2900, 3640, 4190, bonuses 13-14 s, `initialCountdown` 28. The clock slack test must be rerun.
Zones (same four keys and names): melt 0, mobius 1000, cathedral 2860, ego 4030 (the middle of the vortex; re-key to the new landmarks; the water shader has four slots).
`startS` 100. The first bend starts at s 150, so the grid has 50 m of run: the AI field handled it (0 resets); a person on a standing start is untested.

### The ride, beat by beat

1. **Splashdown Lagoon** (release). Start gantry, a lotus arch, the sky river 51 m overhead so the whole ride announces itself at GO. The lagoon lotus on the left is the secret counter (section 5).
2. **Lotus Lift** (anticipation). A hairpin lift under closing petals with vortex jets; the view opens as you rise. The cracked parapet at the top is secret A.
3. **Melt Drop** (drop). Over the crest into a running tie-dye flume.
4. **Tie-Dye Half-Pipe** (flow). Wall to wall bank into the canyon; straight ahead at the first bend is the falls of secret B.
5. **Jellyfish Corkscrew** (long build). One and a half turns, 42 m of climb, around a giant pulsing jellyfish with tentacle veils you drive through. You pass over the half-pipe and over your own first turn.
6. **Mobius Sky Ribbon** (vista). The twist rails; the whole park below. The right rail twists under: secret D.
7. **Skywhale Coaster** (anticipation). Sky hills; a huge whale turns, opens its mouth and waits. A closed jellyfish eye on the inner wall of the first bend is secret C.
8. **Swallowed** (dread then reveal). Jaws, a ribbed gullet, then the belly opens: 76 m wide, ribcage dome 30 m up, a heart on the right wall that pumps the ramp. Secrets E and F.
9. **Blowhole and Rose Window**. Out of the whale, a short slide, then through the window.
10. **Organ Nave** (spectacle). Live-FFT monoliths, the organ ramp, The Drop speakers; on lap 2 The Drop shatters the organ (secret H).
11. **Bell Tower Helix** (vertigo). 360 deg down inside a stained-glass tower, ending under where you began. The mirror on the outside of the first bend is secret G.
12. **Sunken Crypt and Tomb Corridor** (quiet). Short tight S, glowing tombs, then a corridor of columns where hidden routes G and H rejoin.
13. **Kaleidoscope Vortex** (rising build). The tube, climbing U-turn; the trip view roll sells the corkscrew.
14. **Ego-Death Superjump** (climax). Light waterfall, lip, four mandala hoops, splash. A gold "third eye" floats above the arc for a vault at the lip.

---

## 3. Hidden things: the list

Ten findable secrets (counted by the lotus), three caches (not counted). All hide in a different way.

| | Secret | Kind of hiding | How you get in | Pays | Route m | Claims s | Saves m |
| :-- | :-- | :-- | :-- | :-- | --: | :-- | --: |
| A | The Rabbit Hole | false wall: cracked parapet panel (breakable) | smash the panel at the top of the lift | 1 gold, 2 crimson | 473 | 446-866 | -53 |
| B | The Lava Lamp Grotto | false waterfall (doorway behind painted falls) | do not turn at the half-pipe's first bend | 1 gold, 3 blue | 321 | 652-972 | -1 |
| C | The Third Eye | timed: iris opens on the beat | drive in while the iris is open | gold in the pupil | 404 | 2255-2730 | +71 |
| D | The Mobius Underside | edge drop behind the twist veil | follow the right rail over the edge | 1 gold, 2 crimson | 452 | 1822-2190 | -84 |
| E | The Heart Chamber | beat-locked jump | hit the heart ramp when it is up (or vault) | 1 gold, 1 crimson | about 270 | 2745-2978 | about -35 |
| F | The Pearl | nested: breakable membrane inside E | brake and smash the pearly membrane | 2 gold, biggest callout | about 336 | about 2762-2976 | about -122 |
| G | The Mirror World | false wall: a mirror showing the nave | drive straight into your reflection | 1 gold, 2 blue | about 615 | 2996-3740 | about +130 |
| H | The Organ Pipes | event: lap 2 and 3 only | take the fallen-pipe ramp after The Drop | 1 gold | 390 | 2954-3724 | +380 |
| I | The Lotus Crown | event: final lap only | vault the petal ramp after the lotus blooms | 1 gold | 331 | 104-624 | +189 |
| J | Ego's Third Eye | air-only pickup | Surge Vault at the lip; a gold core 130 m past it, 70 m up | gold core | none | none | 0 |
| caches | three barricades | breakable, crimson pair behind | smash | 2 crimson each | none | none | 0 |

Positive "saves" = shorter than the road it replaces. Negative = a treasure detour that costs distance and pays fuel. Lengths and claims for A, B, C, D, H and I were measured by me on the built geometry on the 4866 m lap (H with its exit already in the tomb corridor, minimum radius 33 m). F and the draft figures for E are from the earlier build and move slightly with the new E mouth (about). G's exit moved after that run, so its figures are approximate and must be re-measured by Part 7.

Online skip limits (single route, `skip <= 400 + 0.45 * drive`, `claim / drive <= 2.9`): all nine pass by calculation (designer). No route ends at the finish. The most one lap can chain is H + C + I = 640 m, so the per-route allowance change in section 6 is required.

### 3.1 Each secret in detail

Where a mouth is level the entry is through a one-sided doorway (section 6, change 2). `u` positive is right. "Scripted" means three hulls (barracuda, valkyrie, spectre) at 70 and 95 kt, a pure-pursuit pilot, flat water, the doorway simulated with an open wall, started 150 m before the mouth.

**A. The Rabbit Hole (melt).** Outer (right) wall at the top of the Lotus Lift, doorway s 440-505. A parapet panel with a spiral pocket watch painted on it, and a neon rabbit that hops along the wall toward it each lap. Break the panel (a `barricade` destructible across the doorway; arcade respawns it). Inside: a steep flume (to 25 deg) down the outside of the lift through floating clocks, then back into the half-pipe at s 866. Scripted drive from the main: 6/6 (designer).

**B. The Lava Lamp Grotto (melt).** Left side at the foot of the Melt Drop, doorway s 652-712. A curtain of molten tie-dye falls where the canyon wall seems to be; the falls run downward everywhere except one strip that runs up. Do not turn; drive straight through. Inside a 44 m wide room of slow lava-lamp blobs rising on the mids; the exit bursts through the canyon wall with an 80 m parallel run-out (about s 900-972). Scripted: 6/6 (designer).

**C. The Third Eye (mobius), timed.** Right (inner) side of the coaster's east leg, doorway s 2250-2345. A closed iris on a giant jellyfish floating over the park interior. The iris is a gate: period 6.4 s (one four-bar phrase), open fraction 0.5, opening on the two drop bars; the gate phase must lock to the bar (change 7). A boat arriving closed is held, then let through (Hydro measured the same behaviour on a jaws gate: arriving open 6/6 in, arriving closed 0/6 in with 0 resets and no wedged boat). Inside: a hovering dome room across the interior, the park spread out below, a gold core in the pupil. The chord leaves at 22 deg, runs ESE then curves right and merges with an 80 m parallel run-out into the end of the second 90 deg turn. **Measured by me** at Δ = 150 m: length 404 m, claims s 2255-2730 (skip +71 m), minimum radius 110 m, cursor follow 0 of 200 samples on the wrong branch, scripted from the main 6/6 with median 0 wall events, rides out and rejoins; closest approach to another route 6.4 m (the heart chamber). The gate itself was not in this run.

**D. The Mobius Underside (mobius).** Right edge at the start of the sky ribbon, doorway s 1824-1880. The twist veil hides a gap: the right rail twists under and a light stream follows it. Follow the rail over the edge. Slides 20 m down onto the "other face" under the ribbon (about 18-20 m gap), jellyfish and whales overhead, crosses under to the left, a light geyser climbs back up and merges about s 2118-2190. Scripted (designer): 6/6 turning in 95 m ahead, only 3/6 (all 70 kt) at 55 m: make the doorway start 30 m earlier and require 5/6 at 70 m.

**E. The Heart Chamber (inside the whale), beat-locked.** The belly's right wall; the feeder is the heart ramp (s 2707, u +24, 24 wide x 22 long, rest 1.2 m, peak 3.6 m on the shipped bass schedule). The mouth is a ledge 38 m past the ramp centre (s 2745) and 8 m up, behind a rib, lit only when the heart beats (a lamp row on beats 5-8 of the 16-beat phrase, so the ramp is readable). **Measured by me** (3 hulls x 3 speeds x 8 music phases, 72 arrivals; ramp-only, no boost):

| Ramp / ledge | Ramp-only, ramp up | Ramp-only, ramp low | With a well-timed vault |
| :-- | :-- | :-- | :-- |
| 24 x 22, ledge +38 m, 8 m up (chosen) | 23 / 36 | 3 / 36 | 65 / 72 |
| 24 x 22, ledge +45 m, 8.4 m up | 12 / 36 | 2 / 36 | 66 / 72 |
| 24 x 22, ledge +53 m, 7 m up | 9 / 36 | 1 / 36 | 66 / 72 |
| 18 x 26 (draft), ledge +35 m, 8 m up | 15 / 36 | 3 / 36 | 65 / 72 |

(These are the design's measurements of the ramp as first built. It now stands at s 2705.5, rests at 2.4 m and peaks at 4.7 m: see section 3 of `synesthesia-layout.md`.)

So the music genuinely gates the entry (64 % with the ramp up against 8 % with it down) and a vault opens it with fuel. Inside: the heart room, walls contracting on the kick, out through the whale's flank into the nave (about s 2928-2978). AI must not use this ramp (AI probe: all 12 boats were willing to drive it and a ramp hop can land on the ledge). Hydro's warning applies: boosting into the peak ramp at 160-190 kt throws hulls 114-283 m.

**F. The Pearl (inside E), nested.** A pearly membrane (a destructible) on the far side of the heart room that reads as chamber wall and is only visible from inside E. A child route of E with explicit `entryS`/`exitS` taken from E. Brake to about 70 kt, smash it, turn in. A wide lens through an oyster hall around a 10 m pearl and back into E. Scripted from the parent (designer): 3/6, every 70 kt run made it, every 95 kt run missed the fork. Accept 5 of 6 at 70 kt and a miss that simply continues along E.

**G. The Mirror World (cathedral).** Outside of the Bell Tower's first bend, right (west) side, doorway s 2996-3062. A tall mirror that shows the nave; in the reflection the monoliths move half a beat late. Drive straight into your reflection while the main turns left. An enclosed route through the nave upside down (monoliths hanging from 24 m or more up), a mirrored 360 deg carousel falling 22 m, and out through a second mirror. **Change from the draft:** the exit now merges into the tomb corridor (anchors s 3700-3760) instead of the vortex mouth, which the new corridor moved south. Scripted (designer, old exit): 6/6. Its tail and carousel were built at 30-35 m radius and must be rebuilt from denser anchors to 45 m or more.

**H. The Organ Pipes (lap 2 and 3 only).** Left (east) side of the nave; the route does not exist on lap 1 (`catastrophe: 'the-drop'`; the existing loud announcement is the clue). After The Drop shatters the organ, take the fallen-pipe ramp (s 2928, u -15) and vault to a ledge from s 2954, 8 m up, into the broken pipe, then up over the Bell Tower to y 50 and a plunge down a pipe into the tomb corridor (exit anchors s 3660-3724). Ride-out scripted from just inside the mouth: 6/6 (designer); the entry jump is untested. Move `DROP_POINT` and the trigger so the impact lands while the leader is in the nave.

**I. The Lotus Crown (final lap only).** Splashdown lagoon, left. A new second catastrophe `the-bloom` (`kind: 'drop'`, `triggerLap: 2`, `triggerS` about 300 m before the line, so the lotus blooms as the leader crosses the line into lap 3). The great lotus opens and a petal becomes a ramp (s 74, u -20); ledge from s 104, u -22, 7 m up. Through the flower, across the inside of the lift hill, landing on the lip of the Melt Drop (claims s 104-624). The sim already loops over every catastrophe (`physics/world/catastrophes.ts`) and the net layer carries them by index; two together were not run.

**J. Ego's Third Eye (air only).** A gold core 130 m past the lip and 70 m above the water in the upper half of a mandala hoop. SECRETS measured 126 of 144 vaulted flights touching it and 0 of 36 un-vaulted flights on its prototype. The new layout's flight differs (peak 63 m un-vaulted, 86 m vaulted in my sweep, landing up to 485 m past the lip), so the exact distance and height must be refitted by a sweep (acceptance AC-12).

**Caches (three).** Breakable barricades, each with 2 crimson pods behind: Lotus Lift inner rail near s 250, the coaster apex outside edge near s 2300, and the Rose Window slide's left wall near s 2860.

---

## 4. The corkscrew, event density and the main-line things to uncover

The corkscrew is one 755 m turn and the Bell Tower one 491 m turn. To keep a new thing coming every few seconds inside them, place: in the corkscrew the updraft booster start (s 1061), two jellyfish tentacle veils to drive through (curtain style `veil`, s 1250 and 1500), a cache on the outer wall near s 1380 and a pod trail that leaps up toward the upper turn; in the Bell Tower two stained-glass veils (curtain style `veil`, s 3200 and 3380) and a cache near s 3300. The shipped course had a 624 m longest gap between events; the target is 450 m (AC-06).

---

## 5. How discovery works: the clues, the counter, the rules

### 5.1 One clue language, learnable on lap 1
1. Stray notes. Every way in sheds glowing motes that drift along the water into it.
2. Echo hum. A positional chime from about 120 m; each secret has its own note.
3. Lotus sigil. Each mouth carries a lotus mark with N lit petals matching its petal on the counter.
4. Dead surfaces lie. Every real wall breathes with the kick; a fake one does not.
5. Each secret also has its own tell (above): panel crack and rabbit, one upward strip in the falls, a rail that twists under, a lamp row, a late reflection, a bloom.

### 5.2 The counter, in the world, no overlay
The giant lotus in the Splashdown Lagoon has ten petals. Each secret you have ever found lights one petal, saved. Each unlit petal carries a small pictogram of its hiding place. The lift circles it every lap. On lap 3 the same lotus blooms for secret I.
Also: an in-race callout in the existing callout feed ("SECRET FOUND 3/10  THE THIRD EYE"), a line on the results screen and the track card, saved in the existing save under stable ids (`secrets.synesthesia: string[]`).

### 5.3 Fairness contract (requirements for every builder)
- Every mouth is readable at least 150 m (about 2 s) before the commit point and is 18 m wide or more.
- A missed secret costs at most a wall scrape. No kill zones, no forced reset.
- No dead ends. Every room has an exit that rejoins ahead of where you left.
- Every room is at least as bright as the main river; the water and boat are always clearly visible. Ceilings are at least 24 m over water. No fog banks.
- No screen overlay or filter of any kind; the Mirror World is real inverted geometry. Pulsing is fine, strobing is not (clue pulses at most 2 Hz, registered in `core/flashSafety.ts`). No text anywhere about the visuals.
- Rivals (AI) never take, target or lead you to a secret (flag `ai: 'never'`; the `hunter` setting is built but off).

### 5.4 Optional extras (not required; listed so nothing is lost)
Rainbow Bridge boost-only barrier (armour-only gate, small engine change), Golden Sanctum with three bells (a switch door), seven watching eyes as collectibles, a choir voice per secret in the song, cosmetic milestones (aurora wake at 4, lotus livery at 8, gold heart at 10).

---

## 6. Engine changes

Sizes: S = a few files, M = several systems. Nothing large: no curved water, loops, rails or teleports (the engine report calls those not practical). All new behaviour is opt-in through new optional data, so Solaris and Ironvale cannot change.

| # | Change | Size | Files | Needed by |
| :-- | :-- | :-: | :-- | :-- |
| 1 | **Grid-trap fix**: when a hull's cursor is valid, always score the cursor's own branch near `cursor.s` too. Behind a layout flag (any branch with `secret` or `doorway`) so Solaris and Ironvale project exactly as now. Do first. | S | `tracks/TrackSpline.ts`, `physics/TrackProjector.ts` (a test holds them equal) | every doorway and stack |
| 2 | **One-sided doorway**: a window in a hard or soft wall that lets a hull out only into the target route's footprint (half width + 2 m); the opposite wall stays solid; the camera's hard-wall clamp honours it; AI sees an ordinary wall | S-M | `core/types.ts`, `physics/CollisionSystem.ts`, `camera/ChaseCameraRig.ts` | all nine |
| 3 | **`secret` flag**: off the minimap until found; AI never plans it, ignores routes off routes, and keeps off feeder ramps (heart ramp, fallen-pipe ramp, petal ramp); `ai: 'never' | 'hunter'` | S | `core/types.ts`, `ai/AIWorld.ts`, `ai/Racer.ts`, `ui/hud/partsBMapDraw.ts` | all |
| 4 | **Discovery**: a `secret` event with the route name for any secret branch (today only `kind: 'shortcut'` fires), n/10 count, saved, shown in results and track card, one chime | S-M | `physics/world/shortcuts.ts`, `core/EventBus.ts`, `ui/hud/partsALogic.ts`, `audio/eventRouter.ts`, `core/SettingsStore.ts`, `ui/screens/ResultsScreen.ts`, `ui/art/resultsLogic.ts` | all |
| 5 | **Hide a closed route's water until its catastrophe lands** (hull projector already hides it; the water mesh is drawn from the start) | S | `water/WaterMeshBuilder.ts`, `water/WaterSystem.ts`, `physics/Simulation.ts` | H, I |
| 6 | **Beat swell per-route opt-out** (secret routes do not flatten the swell on the main loop); recheck mouth and ramp sweeps | S, M risk | `water/AnalyticalWaves.ts`, `core/beatClock.ts` | keeps the music swell: with today's rule 9 routes would flatten most of the lap |
| 7 | **Gate phase field** `phaseBeats`, so the iris locks to the bar line (today phase is by list index only) | S | `core/types.ts`, `physics/world/gates.ts` | C |
| 8 | **Record key version** for this track only (`synesthesia@2:mode`); new `lengthM`, par, medal pars, checkpoint bonuses | S | `core/SettingsStore.ts`, `tracks/trackCatalog.ts` | the new lap |
| 9 | **Neon curtain styles** (`jaws`, `waterfall`, `veil`, `mirror`) and neon iris gate art, chosen per curtain/gate (today every curtain here becomes whale jaws) | S (art) | `tracks/scenery/dynamic/neon/curtains.ts`, `neon/gates.ts` (new), `neon/index.ts` | B, C, corkscrew |
| 10 | **Set pieces anchored by named layout landmarks**, not hard-coded distances | S-M | `tracks/layouts/ride/landmarks.ts` plus about 12 scenery files | the effects |
| 11 | **Interior shell builders** (whale belly and heart, pearl hall, grotto, jellyfish, rabbit flume, mirror hall, organ pipes, bell tower, crypt, half-pipe skirts). A tunnel entry draws nothing on this course by itself | M-L (art) | `tracks/scenery/synesthesia/interiors/*`, `.../ride/*` | the ride |
| 12 | **Net allowances derived from the layout** (`skip <= 400 + 0.45 * drive`, `claim / drive <= 2.9`, and the chain rule), and the finish estimate | S | `net/room/checks.ts`, `net/room/trackFacts.ts` | big skips online |
| 13 | **Test rule changes** (rules, not engine limits): side-route cap 5 to 9 for courses with secrets; two catastrophes with different `triggerLap`; `secret` routes exempt from "shorter than the bypass", the mouth-device rule, the gold rule and the raised-mouth rule; wider junction excuse (80 m parallel run-outs are intended); child routes exempt from "ballistic exit lands on the main"; another channel's own thin deck exempt from the 24 m clearance rule (the two over/under gaps are 21.1 and 22.6 m); retire tests pinned to the old course | M | `tests/*` (section 9, part 3) | 9 routes |
| 14 | Optional: armour-only barrier, bells switch, collectible eyes | S-M | later | extras |

### 6.1 Contract types (written once, by part 1; everyone else codes against these names)

```ts
// core/types.ts (additions, all optional so other courses are untouched)
export interface DoorwayDef { s0: number; s1: number; side: -1 | 1 }   // main-s (or parent-s) range on the parent branch
export interface SecretDef {
  id: string; name: string; petal: number;        // stable id for saves; 0..9
  ai?: 'never' | 'hunter';                         // default 'never'
  parent?: number;                                  // branch index of the parent for a route off a route
  feederRamps?: number[];                           // indices into layout.ramps the AI must not plan on
  swellOptOut?: boolean;                            // default true for secrets
}
// BranchDef gains:  secret?: SecretDef;  doorway?: DoorwayDef;
// GateDef gains:    phaseBeats?: number; style?: 'floodgate' | 'iris' | 'jaws';
// CurtainDef gains: style?: 'jaws' | 'waterfall' | 'veil' | 'mirror';
// TrackLayout gains: recordVersion?: number; secretCount?: number;
// EventBus gains the event 'secret' (value = petal, other = branch).
```

---

## 7. Where each liked effect goes

Nothing is a screen overlay or filter. All patterns that repeat go through `core/flashSafety.ts`.

| Existing piece | New anchor (named landmark) |
| :-- | :-- |
| Lotus arches and pylon obstacles | s 60, s 300, foot of the Melt Drop s 660 |
| Petal tunnel (`lotus.ts`, branch 1 today) | inside secret I; re-key from branch number to route id |
| Tie-dye canyon walls (`canyon.ts`, hard-coded 236-884) | s 600-1000, reshaped into the half-pipe silhouette |
| Jellyfish swarm | the corkscrew core s 1000-1756, strays along the sky |
| Whale fly-bys (`whales.ts`, four whales) | coaster s 2030-2600 |
| Host whale and jaws | the belly, s 2601-2841 (jaws curtain on the main line at s 2605); new interior shell |
| Mobius twist rails and veil | s 1756-2029; a mirrored copy over secret D |
| Mirror portals | nave and vortex mouth; one becomes the Mirror World frame |
| Rose window | fly-through about s 2860 |
| Equalizer monoliths | nave s 2877-3038, continuing outside the tower to about 3200 |
| Speaker cones and The Drop (`DROP_POINT` is a world x/y/z) | east side of the nave; trigger about s 2650 on lap 2 |
| Kaleidoscope Vortex tube (`SYNESTHESIA_TUBE`) | `tunnels` entry s 3789-4188 |
| Light-waterfall ribbons, launch fins | s 4182-4412 |
| Mandala hoops, aerial rings, air pickups | along the new flight from the lip s 4412; heights refitted by the sweep |
| Sky dome, DMT water, edge rims, wakes, boat rims, lens guard, song, banners, HUD | follow the layout |
| Bass ramps and the beat swell | heart ramp (s 2707) and organ ramp (s 2897), two as today |

Hard-coded places to move (from the current-course report): `canyon.ts` 236-884, `lotus.ts` branch 1 and s 96, `whales.ts` four whales and the host on branch 2, `skyRibbon.ts` mouth light, `cathedral.ts` arches and windows, `guide.ts` giant mandala at s 2150, `rendering/trip/stage.ts` superjump window, `water/TripWaterStyle.ts` Ego Lip, funnel fade and splash mandala, `app/App.ts` DROP IN orbit, `tracks/trackCatalog.ts` length, par and highlights, terrain omit ranges (keyed by branch index and s; adding routes must not renumber existing ones silently).

---

## 8. Acceptance criteria (measurable; "gate" means the build is not done until it passes)

Shape and pace (script test `tests/ride-main.test.ts`)
- AC-01 Lap length 4866 m within 1 % (4817-4915); catalog `lengthM` within 1 % of the measured value.
- AC-02 Total turning at least 1850 deg; share of lap with radius over 400 m at most 28 %; the longest such run at most 850 m and it is the vortex-exit-to-basin superjump chain; every other run at most 160 m (design: 140 m and 86 m).
- AC-03 Minimum main radius at least 70 m by the `tracks-layout` formula (design 73.1); share under R150 at least 55 % (design 62.9 %).
- AC-04 The lap passes over or under itself in 3 places with vertical gaps 50.9, 21.1, 22.6 m (within 2 m); no main-over-main pair under 18 m; all gaps at or above 18 m, which keeps vault capture away and satisfies the beat-course camera (route under main at least 10 m).
- AC-05 Bank at most 22 deg; lowest banked edge at least 0.3 m over the sea; climb at most 13 deg; fall at most 20 deg except the superjump face (35.3 deg).
- AC-06 Event density. An event is a turn onset, a slope of 5 % or more and 3 m or more, a ramp, a fork or rejoin, an enclosed entry or exit, a booster start, a curtain or a smashable; events within 30 m count once; pickups, rings, hazards and look-only set pieces do not count. Longest gap between events on the main loop at most 450 m (about 5 s; v0.2.0 had 624 m) and median at most 120 m; the corkscrew s 1000-1756 holds at least 4 events and the Bell Tower s 3038-3529 at least 3.

AI, pace and the field (`tests/ride-ai-race.test.ts`, slow)
- AC-07 Gate. 12 boats, 3 laps, 3 seeds, real physics, real AI, real beat swell, full item set: 12 of 12 finish in every seed, 0 resets, no boat under 10 kt for more than 3 s after the first 5 s.
- AC-08 3-lap median at most 270 s and best at most 250 s (measured on the main loop with ramps and boosters only, 2 seeds: median 253 and 258 s, best 238 and 243 s; shipped course on the same rig 221-223 s).
- AC-09 Wall events per race at most 520 (measured 323 and 426 with no hazards or obstacles; shipped 198-264; Ironvale 484-537).
- AC-10 AI never uses a secret: 0 boat-laps on any secret branch in 3 seeds x 3 laps with `ai: 'never'`, and no boat launched onto a ledge by a feeder ramp.

Superjump, ramps and the lock (`tests/ride-sweeps.test.ts`)
- AC-11 Gate. Superjump sweep on the final layout, 9 hulls x entry 95/110/125 kt at the vortex start x lateral offsets 0, +-8, +16 m x Overdrive off and on (216 flights) plus 48 vaulted flights: every flight flies, 0 tumbles, every one lands in the channel, no landing past the first bend (no-vault at most 430 m past the lip, vault at most 520 m), un-vaulted peak at most 70 m, in-air wall contacts at most 80 of 216 (shipped course on the same pilot 66; this layout 67), median airtime 4.2-5.0 s; the shipped 360-run superjump test adapted to the new lip passes.
- AC-12 The air-only gold eye is fitted so that at least 70 % of vaulted flights touch it and 0 un-vaulted flights do.
- AC-13 Both bass ramps (heart 24 x 22 at s 2707 u +24, organ 26 x 30 at s 2897) pass the 360-run sweep: all fly, land inside the channel, no tumble or reset. Heart lock: ramp-only entry at least 55 % with the ramp up and at most 15 % with it down (design 64 % and 8 %); with a timed vault at least 85 % (design 90 %).

Secrets (`tests/ride-routes.test.ts`, one `tests/ride-interior-<name>.test.ts` each)
- AC-14 Nine hidden routes exist with the names in section 3, all `kind: 'alt'` with a `secret` record, at least 6 different kinds of hiding, at least one nested, at least one timed, two event-gated, one beat-locked. Each has the pickups listed; every route that skips main rings has one ring on it.
- AC-15 Gate. A scripted driver reaches every route. Level secrets (A, B, C, D, G) from the main, 3 hulls x {70, 95} kt: all 6 at 70 kt and at least 5 of 6 at 95 kt. E per AC-13. F from E: at least 5 of 6 at 70 kt. C: boats that arrive closed wait at most 3.2 s and get through, 24 of 24, 0 resets. H and I: 0 of 24 enter before their catastrophe, at least 22 of 24 after it.
- AC-16 Gate. Escapable without a reset: the scripted driver exits all nine with 0 resets and rejoins the main with progress never decreasing and laps counted correctly; a hands-off boat entering at 60 kt reaches the rejoin or stops against a wall within 25 s, never in a dead end; minimum radius of every route at least 45 m (the draft's 53 m on A and 49 m on I already drove 6/6 at 95 kt; the scripted results are the real test); separation between a route and the stretch it bypasses at least 4.5 m outside its mouth and merge run-out; no wrong-branch handover in a cursor-follow of each route end to end or in a weaving main-line cursor.
- AC-17 Hidden and doorway: before discovery no secret appears on the minimap; a boat driven at the wall at 5 positions outside each doorway: 0 of 24 get out; inside a doorway at least 23 of 24 get out; the opposite wall of the main stays solid.
- AC-18 Discovery: a named callout once per secret per profile; saved under `secrets.synesthesia`; reload shows the lit petals; results screen shows the count; clearing the profile clears it; nothing appears on Solaris or Ironvale.
- AC-19 Online allowances: scripted honest runs taking every chain of routes a lap allows (including H plus C plus I) are accepted by `net/room/checks`; a dishonest +300 m jump is refused.

Clear view and the owner's visual rules
- AC-20 Gate. A screenshot sheet from at least 40 fixed stations (every 120 m of the main, inside each of the nine routes, at each doorway) shows in every frame the water, the boat and at least the next 150 m of course; no full-screen overlay or filter; at every interior station mean luminance is at least 0.9 of the main river's at the matching speed; every interior ceiling at least 24 m over its water (`synesthesia-scenery` clearance test).
- AC-21 Every new repeating pattern (heart, ribs, iris, petals, mirror, lamp row, notes) is registered in `core/flashSafety.ts` at 2 Hz or slower; `tests/synesthesia-flash.test.ts` plus new cases pass; no strobe; a grep finds no warning text about visuals.
- AC-22 `tests/synesthesia-post.test.ts` passes unchanged; the Mirror World uses no screen flip.

Engine safety, online, records, build
- AC-23 Gate. Solaris and Ironvale are untouched: `git diff` is empty for `src/tracks/layouts/solaris.ts`, `src/tracks/layouts/ironvale.ts`, `src/tracks/scenery/solaris/`, `src/tracks/scenery/ironvale/`; `tests/sim.golden.test.ts` passes with no snapshot change; every `tracks-solaris*` and `tracks-ironvale*` test passes; a differential test of `TrackSpline.project` and `TrackProjector.project` over 100000 random queries on both courses is identical with the new code and the old; their record keys are unchanged.
- AC-24 Grid trap: a regression test reproduces the engine-report capture (an unrelated deck 25 m and 60 m above, level, and 20 m below an open edge) and shows 0 captures with the fix.
- AC-25 Beat swell: at least 60 % of the lap with full swell and at most 25 % flat (a rough designer estimate with route opt-outs is 87 % and 10 %, not re-measured); the calm spots s 4112, 4242, 4412 kept.
- AC-26 Gate. Multiplayer: the rest of the net suite passes; `tests/net.room.honest.test.ts` plus a new chain case passes; `tests/net.sync.e2e.test.ts` gets a Synesthesia case where one client takes E then F and a lap-2 catastrophe fires, and both clients agree on branch, laps, catastrophe and broken props; `scripts/mp-smoke.mjs` passes bound to 127.0.0.1 on a port that is not 4173 or 24565.
- AC-27 Records: the new key `synesthesia@2:<mode>`; the old Synesthesia record does not appear on the new course; Solaris and Ironvale keys are byte-identical to before.
- AC-28 Gate. `npm run typecheck`, `npm test` (full) and `npm run build` pass. `tests/tracks-budget.test.ts` passes for Synesthesia (median draws at most 65, at most 800k triangles). No frame-rate benchmark is run (owner may be playing).

---

## 9. Build parts, ordered, with exact file ownership

Rules for every part: edit only files you own; if you need a change to a file you do not own, put a helper in a file you own and say so. New files are listed in full. Parts with the same order number run at the same time and share no file. A later order may edit files owned by an earlier one. No part runs git commands that change state; none publishes, installs or sends anything; servers bind 127.0.0.1 only and never use ports 4173 or 24565; no frame-rate benchmark. Temporary files go in the scratchpad.

Dependency picture: order 1 is the contract, the main loop and the test rules. Order 2 is engine behaviour, hidden-route data, items, assembly, effect re-anchoring and the art infrastructure. Order 3 is the nine interiors and the main-line set pieces, fully in parallel. Order 4 is sweeps, tuning and multiplayer. Order 5 is the release gate.

### Order 1

**Part 1. Engine core (types, projector, doorway, gates, camera).** Owns: `src/core/types.ts`, `src/core/EventBus.ts`, `src/tracks/TrackSpline.ts`, `src/physics/TrackProjector.ts`, `src/physics/CollisionSystem.ts`, `src/physics/Simulation.ts`, `src/physics/world/gates.ts`, `src/camera/ChaseCameraRig.ts`, new `tests/ride-engine-core.test.ts`.
Do: contract types (6.1); change 1 behind the flag; change 2; gate `phaseBeats`; a route hidden until its catastrophe stays hidden to the projector (already true) and exposes a `routeOpen(i)` for the water layer; AC-17, AC-23 (differential), AC-24.

**Part 2. Main loop geometry and landmarks.** Owns: new `src/tracks/layouts/ride/main.ts`, `src/tracks/layouts/ride/landmarks.ts`, `tests/ride-main.test.ts`, `tests/ride-ai-race.test.ts`.
Do: port appendix B exactly (turtle program, keys, 150 m tomb corridor); export `buildRideMain()` and `RIDE_LANDMARKS` (named s for every ride, ramp, lip, mouth, crossing); AC-01 to AC-06; the AI race helper for AC-07 to AC-10 (3 seeds, main loop first, items later).

**Part 3. Test rules.** Owns: `tests/tracks-layout.test.ts`, `tests/synesthesia-layout.test.ts`, `tests/synesthesia-scenery.test.ts`, `tests/synesthesia-sim.test.ts`, `tests/tracks-playable.test.ts`, `tests/tracks-budget.test.ts`, `tests/tracks-water.test.ts`.
Do: change 13 exactly. Keep every rule intact for Solaris and Ironvale. Rewrite `synesthesia-layout.test.ts` as invariants from this document (names, counts, the 3 crossings, AC-14 data checks, the superjump and bass-ramp sweeps adapted, the lap-2 and lap-3 catastrophe checks). These go red until later parts land; that is intended.

### Order 2

**Part 4. AI and minimap.** Owns: `src/ai/AIWorld.ts`, `src/ai/Racer.ts`, `src/ui/hud/partsBMapDraw.ts`, new `tests/ride-ai-secrets.test.ts`.
Do: change 3 (AI ignores `secret` routes, routes off routes and feeder ramps; `hunter` built, off); minimap hides secret routes until found, then draws them dashed.

**Part 5. Discovery, saves, results, records.** Owns: `src/physics/world/shortcuts.ts`, `src/ui/hud/partsALogic.ts`, `src/audio/eventRouter.ts`, `src/core/SettingsStore.ts`, `src/ui/screens/ResultsScreen.ts`, `src/ui/art/resultsLogic.ts`, new `tests/ride-discovery.test.ts`.
Do: change 4, change 8 (record key); AC-18, AC-27.

**Part 6. Online allowances and beat swell.** Owns: `src/net/room/checks.ts`, `src/net/room/trackFacts.ts`, `src/water/AnalyticalWaves.ts`, `src/core/beatClock.ts`, new `tests/ride-net-allowances.test.ts`.
Do: change 12, change 6; AC-19, AC-25.

**Part 7. The nine hidden routes (data).** Owns: new `src/tracks/layouts/ride/routes.ts`, `src/tracks/layouts/ride/routeBuild.ts`, `tests/ride-routes.test.ts`.
Do: build the nine routes from appendix C (centripetal Catmull-Rom through anchors, even 16 m spacing, relaxation to the minimum radius), doorways, gates, secret records, child route F with explicit `entryS`/`exitS`, catastrophes `the-drop` (H) and `the-bloom` (I), route pickups and rings, `RIDE_ROUTE_ITEMS`; export `buildRideRoutes()`. Include the scripted drive harness (a port of the pure-pursuit driver in appendix A) and AC-14 to AC-16. Rebuild G's tail and carousel and F's lens from denser anchors to meet 45 m.

**Part 8. Items, assembly and catalogue.** Owns: new `src/tracks/layouts/ride/items.ts`, `src/tracks/layouts/synesthesia.ts`, `src/tracks/layouts.ts`, `src/tracks/trackCatalog.ts`, `src/ui/art/trackCardSynesthesia.ts`, `tests/ride-items.test.ts`.
Do: main-line pickups (about 47 including route payouts), 28-36 rings in course order (at least 4 aerial; the 24 m rule), about 21 hazards and 14 obstacles on the wide water (none in landing zones or doorways), destructibles for A and F plus the three caches and three on the main, boosters, ramps (heart, organ, lip), curtains (jaws on the main line s 2605, waterfall B, veils s 1250 and 1500, mirrors G), checkpoints, landing zones, zones and portals, `SYNESTHESIA_*` exports with the old names so importers keep working, omit ranges, calm spots, `lengthM`, pars (race about 195 s; slalom and gauntlet re-derived from scripted players), highlights, track card text. Assemble `createSynesthesiaLayout()` from Parts 2 and 7.

**Part 9. Effects re-anchor, zones 1 and 2.** Owns: `src/tracks/scenery/synesthesia/canyon.ts`, `lotus.ts`, `whales.ts`, `skyRibbon.ts`, `guide.ts`, `edges.ts`.
Do: move set pieces to landmarks (section 7); `edges.ts` must leave every doorway range open and unmarked; `lotus.ts` re-keys the petal tunnel by route id.

**Part 10. Effects re-anchor, zones 3 and 4, and stage.** Owns: `src/tracks/scenery/synesthesia/cathedral.ts`, `monoliths.ts`, `dropSet.ts`, `ego.ts`, `vortex.ts`, `src/rendering/trip/stage.ts`, `src/water/TripWaterStyle.ts`, `src/app/App.ts`.
Do: re-anchor arches and windows, monoliths, The Drop (`DROP_POINT` and trigger), the tube, the light waterfall and fins, hoops and the splashdown mandala by lip offsets, `EGO_LIP_S` s 4412, funnel fade and the stage superjump window, the DROP IN menu orbit.

**Part 11. Neon art set.** Owns: `src/tracks/scenery/dynamic/neon/curtains.ts`, `neon/destructibles.ts`, `neon/gates.ts` (new), `neon/ramps.ts`, `neon/index.ts`.
Do: change 9; panel, petal, mirror and membrane skins for destructibles; petal ramp and fallen-pipe ramp; iris gate; waterfall, veil and mirror curtains; all pulses within the flash rules.

**Part 12. Interior kit, registry, terrain omits, water hide.** Owns: `src/tracks/scenery/synesthesia/synKit.ts`, `terrainStyle.ts`, `index.ts`, new `src/tracks/scenery/synesthesia/interiors/kit.ts`, `interiors/index.ts` and nine stub files `rabbit.ts`, `grotto.ts`, `thirdEye.ts`, `underside.ts`, `heart.ts`, `pearl.ts`, `mirror.ts`, `organ.ts`, `bloom.ts`; new `src/tracks/scenery/synesthesia/ride/index.ts` and six stubs `halfPipe.ts`, `jelly.ts`, `counter.ts`, `belly.ts`, `tower.ts`, `crypt.ts`; `src/water/WaterMeshBuilder.ts`, `src/water/WaterSystem.ts`.
Do: shell builder (ribbed shell with lit water-edge rims, ceiling at least 24 m, brightness rule), omit ranges keyed by route id not index, registration of every stub, route water visible only once its catastrophe has landed (change 5), thin-deck skirt for the two stacks, a budget helper that culls interiors by distance (acceptance AC-28).

### Order 3 (all parallel; each owns only the files named)

**Part 13. Secret A, Rabbit Hole.** Owns `interiors/rabbit.ts`, `tests/ride-interior-rabbit.test.ts`. Panel, rabbit, flume of clocks, toadstool glows.
**Part 14. Secret B, Lava Lamp Grotto.** Owns `interiors/grotto.ts`, `tests/ride-interior-grotto.test.ts`. Falls with the upward strip, lava-lamp room, wall burst exit.
**Part 15. Secret C, Third Eye.** Owns `interiors/thirdEye.ts`, `tests/ride-interior-thirdEye.test.ts`. Jellyfish dome, iris, pupil gold, the park below.
**Part 16. Secret D, Mobius Underside.** Owns `interiors/underside.ts`, `tests/ride-interior-underside.test.ts`. Twisting rail, upside-down jellyfish, light geyser.
**Part 17. Secrets E and F, Heart Chamber and Pearl.** Owns `interiors/heart.ts`, `interiors/pearl.ts`, `tests/ride-interior-heart.test.ts`. Rib and lamp row, heart room, pearl and oyster hall, flank exit.
**Part 18. Secret G, Mirror World.** Owns `interiors/mirror.ts`, `tests/ride-interior-mirror.test.ts`. Mirror frame, inverted hall, carousel, second mirror, corridor exit.
**Part 19. Secret H, Organ Pipes.** Owns `interiors/organ.ts`, `tests/ride-interior-organ.test.ts`. Shatter reveal on lap 2, fallen pipe, pipe interior, plunge.
**Part 20. Secret I and the counter, Lotus Crown.** Owns `interiors/bloom.ts`, `ride/counter.ts`, `tests/ride-interior-bloom.test.ts`. Bloom on lap 3 and the ten-petal counter lotus (reads saved secrets, no overlay).
**Part 21. Main-line set pieces, zones 1 and 2.** Owns `ride/halfPipe.ts`, `ride/jelly.ts`, `tests/ride-setpieces-a.test.ts`. Half-pipe skirts above 24 m, the corkscrew jellyfish with veils and pods.
**Part 22. Main-line set pieces, zone 3.** Owns `ride/belly.ts`, `ride/tower.ts`, `ride/crypt.ts`, `tests/ride-setpieces-b.test.ts`. Whale belly and heart, stained-glass tower, crypt and tomb corridor with the column slalom.

### Order 4

**Part 23. Sweeps and tuning.** Owns: `tests/ride-sweeps.test.ts`, and may edit `src/tracks/layouts/ride/main.ts`, `items.ts`, `routes.ts`. Do AC-11, AC-12, AC-13 on the assembled course, fit the air-only eye and mandala heights, refit bass ramps, rerun AI races with the full item set (AC-07 to AC-10) and tune width, bank and obstacles until they pass. Also resolve the merge overlaps listed in risk 1.
**Part 24. Multiplayer.** Owns: `tests/net.room.honest.test.ts`, `tests/net.sync.e2e.test.ts`, `scripts/mp-smoke.mjs`. Do AC-26.

### Order 5

**Part 25. Release gate.** Owns: `docs/tracks/synesthesia-layout.md` (rewrite for the new course), `tests/synesthesia-flash.test.ts`, `tests/synesthesia-post.test.ts` (new cases only), and the screenshot sheet script `dev/tracks-full-shots.mjs`. Do AC-20 to AC-22, AC-23, AC-27 (check), AC-28, and report every acceptance item pass or fail with the evidence. Fix only by calling back the owning part; do not patch other parts' files.

---

## 10. Risks and open work

1. **Merges and mouths are the main unfinished work.** The shipped overlap rule applied exactly flags 7 route pairs (long merge run-outs on A, B, C, D, G, I and the Pearl against its parent). Water sheets cross 0.4-4 m apart at most mouths and merges. My check of the nine routes (with the new Third Eye and the tomb corridor) still shows "under 12 m" at every mouth and merge: 4.0-6.4 m at most of them, 0.4 m for G at the crypt end (a symptom of its old exit anchors) and 0.1 m for F against its parent E. Reshape so levels match before they touch, or part by 4.5 m or more; widen the junction excuse as in change 13.
2. **Tight bends under the 40 m floor** (designer measured): the Pearl 26 m, the Mirror World 35 m, the Organ Pipes 33 m in my re-run. Rebuild with denser anchors; acceptance is 45 m.
3. **Wall contacts about double the shipped course** (323 and 426 a race main-only here; shipped 198-264; Ironvale 484-537). Hazards and obstacles will add some. Widen the whale mouth and the first coaster bend first.
4. **Length.** AI 3-lap median 253-258 s (shipped course 221-223 s on the same rig); a person's time is not measured, estimated 3:20-3:50. The first trim, if needed, is one coaster bend or the tomb corridor straight (it is there for the jump, so trim the coaster first).
5. **Drops are gentle** (19, 11, 10 deg). A steeper first draft threw boats up to 36 m into the half-pipe walls. Try steeper in a playtest, one at a time.
6. **Vortex hairpin.** A no-braking pilot hits walls in the R127 vortex (156 of 216 flights touch a wall before the lip, against 48 of 216 on the shipped corner). That is the tube asking you to brake, and the AI takes it with 0 resets, but a person on a first run may find it rough: if a playtest says so, widen the tube to half width 28 or raise its radius.
7. **Bass ramps need about 200 m of nearly straight water after them** or the AI treats them as obstacles and slows to 14 kt (a draft found this). Keep the heart ramp and organ ramp runs gentle.
8. **Vaulted flights.** My sweep landed vaulted flights up to 485 m past the lip with 604 m of straight water before the first bend, so it fits, but a vault plus Overdrive was not swept past 125 kt entry. Run it in AC-11.
9. **Two catastrophes together** are supported by the code read (the sim loops over all, the net layer carries them by index) but were not run. Part 7 and Part 24 must test it. Fallback: make the lap-3 opening a second `drop` entry in the same list with its own id; if it still misbehaves, the Lotus Crown opens on lap 2 like H.
10. **Interior build size** is the long pole (Solaris's one grotto is about 2900 lines). Hence the kit and nine parallel parts. If something is cut, the lotus counter reads out of what shipped (`secretCount`).
11. **Performance, untested.** Nine route water meshes instead of three, about 78 % more side-route water, many interiors. Cull by distance and run the budget test; no benchmark.
12. **Camera.** This course's camera sits high: a route under the main needs at least 10 m (D has 18-20 m; E's ledge is 8-9 m over the belly edge, so check boats passing beneath it; nothing collides overhead).
13. **Doorway fallback.** If change 2 slips, an `open` wall works for prototypes but also removes the opposite wall and leaves 40 m of invisible containment; it must not ship.
14. **Not verified at all:** anything on screen, any person's driving, sight distances and clue readability, slalom and gauntlet modes on this course, hazard and obstacle placement, a live network race, frame rate, the vitest suite on the new layout.

---

## Appendix A. What I ran (all headless, repo untouched, real engine code)

Folder: `...\scratchpad\ride-judge` (scripts `sj.mjs`, `race.mjs`, `jump-heart.mjs`, `drive-secrets.mjs`, `check-main.mjs`, `check-secrets.mjs`, `runs.mjs`, `marks.mjs`). Run with `node --import file:///.../loader.mjs <script>`. `RIDE_DELTA=150` selects the tomb corridor.

**Main loop, original draft vs. with the corridor.**

| | 4566 m draft | 4866 m (chosen) |
| :-- | --: | --: |
| Total turning | 1925 deg | 1931 deg |
| Share R > 400 m | 20.0 % | 24.7 % |
| Longest R > 400 run | 522 m | 822 m (wraps the line) |
| Min radius (test formula) | 73.1 m | 73.1 m |
| Stack gaps (50.9 / 21.1 / 22.6 m) | same | same |
| AI, 12 boats, 3 laps, seed 1 | 12/12, 0 resets, median 244 s, best 234 s, 375 walls | 12/12, 0 resets, median 253 s, best 238 s, 323 walls |
| AI, seed 2 | 12/12, 0 resets, 243 s, 229 s, 462 walls | 12/12, 0 resets, 258 s, 243 s, 426 walls |
| Top wall hot spot | s 4100: 53-60 | gone (top is s 2600, 36 and s 2100, 56) |

**Superjump sweeps** (216 flights: 9 hulls x entry 95/110/125 kt at the vortex start x offset 0, +-8, +16 m x Overdrive off/on; 48 vaulted flights; a constant-throttle pilot that never brakes):

| Layout | Un-vaulted peak (median / max) | Landing past lip (min / median / max) | Vaulted landing | Flights with a wall touch in the air | Flights with a wall touch before the lip |
| :-- | :-- | :-- | :-- | --: | --: |
| Shipped v0.2.0 | 57 / 65 m | 289 / 358 / 477 m | 404-519 m | 66 | 48 |
| Draft (approach +0) | 56 / 88 m | 60 / 323 / 631 m (past the first bend) | 245-598 m | 110 | 162 |
| +60 m | 55 / 69 m | 60 / 310 / 531 m | 299-535 m | 81 | 159 |
| +100 m | 55 / 69 m | 60 / 320 / 455 m | 305-490 m | 83 | 153 |
| **+150 m (chosen)** | **55 / 63 m** | **157 / 325 / 412 m** | **313-485 m** | **67-68** | **156** |

No tumbles in any run. The extra approach is also what stops the wall hot spot at s 4100. The wall touches before the lip are the vortex hairpin for a pilot that never brakes (13 of 108 without Overdrive after the vortex exit).

**Third Eye.** 404 m, minimum radius 110 m, claims s 2255-2730, steepest -13 deg, heights 39-56 m. Cursor follow 0 of 200. Scripted from the main (3 hulls x 70 and 95 kt): entered 6/6, through 6/6, rejoined 6/6, median wall events 0. (An earlier try that left the inside of the right-hand turn at 31 deg failed 0/6, boats pinned on the main wall: a straight-out route leaves from the outside of a turn; leave tangentially from the outer-turning leg instead.)

**Heart chamber lock.** Table in section 3.1.

**Not rerun by me:** the other seven scripted drives, the other routes' lengths and clearances beyond the table printed by `check-secrets.mjs` (all nine cursor-follow tests 0 wrong-branch samples; G and H were run with their old anchors under the new lap, so their numbers are indicative only).

## Appendix B. Main loop authoring data (port exactly)

Turtle program (planar metres; `s` = straight, `a` = arc radius and degrees, + left). The straight at the end of the crypt is the 150 m tomb corridor; the closing straight is 150 m longer for it.

```js
// start (x 0, z 0, heading 0); Turtle(0,0,0); straights step 10 m, arcs step 12 deg
export const SEGMENTS = [
  { name: 'basin',      ops: [['s', 150]] },
  { name: 'lotusLiftA', ops: [['a', 145, 90]] },
  { name: 'lotusLiftB', ops: [['a', 120, 90]] },
  { name: 'meltDrop',   ops: [['s', 90]] },
  { name: 'halfPipe',   ops: [['a', 108, -30], ['a', 108, 60], ['a', 108, -60], ['a', 108, 30]] },
  { name: 'corkscrew',  ops: [['a', 80, 540]] },
  { name: 'skyMobius',  ops: [['a', 140, -28], ['a', 140, 56], ['a', 140, -28]] },
  { name: 'skyTurnA',   ops: [['a', 130, -90]] },
  { name: 'skyEast',    ops: [['a', 130, 18], ['a', 130, -36], ['a', 130, 18]] },
  { name: 'skyTurnB',   ops: [['a', 130, -90]] },
  { name: 'whale',      ops: [['a', 190, 18], ['a', 190, -36], ['a', 190, 18]] },
  { name: 'roseFall',   ops: [['s', 36]] },
  { name: 'nave',       ops: [['a', 230, -10], ['a', 230, 20], ['a', 230, -10]] },
  { name: 'bellLoop',   ops: [['a', 78, 360]] },
  { name: 'crypt',      ops: [['a', 90, -35], ['a', 90, 35], ['s', 150]] },   // 150 = tomb corridor
  { name: 'vortex',     ops: [['a', 127.1, -180]] },
  { name: 'lightfall',  ops: [['s', 80]] },
  { name: 'superjump',  ops: [['s', 580]] },                                   // 430 + 150; closes the loop exactly
];
```
Closure measured: dx 0.00, dz -0.05, heading error 0.00, planar total 4840 m (real lap 4866 m).

Planar distances `d` of each segment end (for the keys below): basin 150, lotusLiftA 378, lotusLiftB 566, meltDrop 656, halfPipe 996, corkscrew 1750, skyMobius 2023, skyTurnA 2227, skyEast 2391, skyTurnB 2595, whale 2834, roseFall 2870, nave 3030, bellLoop 3520, crypt 3780, vortex 4180, lightfall 4260, superjump 4840. In the keys, `at(name, f)` is the planar distance a fraction `f` along that segment. Keys must stay strictly sorted; heights use the layout's `pchip` and `easedRun` (same as `layouts/synesthesia.ts`; `easedRun` throws if an ease is longer than rise / gradient).

```js
// superjump re-anchor: crest 422 planar m before the line, 12 deg climb from y 15 over about 244 m
const CREST_D = LAP_PLANAR - 422;
const CLIMB_LEN = 37 / Math.tan(12 * Math.PI / 180) + 70;   // about 244 m
const CLIMB_D = CREST_D - CLIMB_LEN;                         // begins at the vortex exit with the corridor

function yKeys() {
  const k = [];
  k.push([0, 0], [at('lotusLiftA', 0.08), 0]);
  k.push(...easedRun(at('lotusLiftA', 0.1), 0, 36, 0.132, 80).slice(1));
  k.push([at('lotusLiftB', 0.86), 36], [at('lotusLiftB', 0.96), 34.8], [at('meltDrop', 0.15), 29],
         [at('meltDrop', 0.55), 19.5], [at('meltDrop', 0.88), 14.2], [at('meltDrop', 1) + 15, 13.2]);
  k.push([at('halfPipe', 0.05), 13], [at('halfPipe', 0.45), 12], [at('halfPipe', 0.97), 12]);
  k.push(...easedRun(at('corkscrew', 0.03), 12, 54,
         42 / ((M.corkscrew.d1 - M.corkscrew.d0) * 0.95 - 100), 100).slice(1));
  k.push([at('skyMobius', 0.15), 54], [at('skyMobius', 0.7), 58], [at('skyTurnA', 0.5), 50],
         [at('skyEast', 0.5), 56], [at('skyTurnB', 0.8), 52]);
  k.push([at('whale', 0.04), 52], [at('whale', 0.3), 43], [at('whale', 0.55), 40], [at('whale', 0.86), 40],
         [at('roseFall', 0.2), 37], [at('nave', 0.12), 30.4]);
  k.push([at('nave', 0.9), 30]);
  k.push(...easedRun(at('bellLoop', 0.02), 30, 5,
         25 / ((M.bellLoop.d1 - M.bellLoop.d0) * 0.97 - 80), 80).slice(1));
  k.push([at('crypt', 0.9), 4], [at('vortex', 0.15), 4]);
  k.push([CLIMB_D - 14, 14.6]);
  const climb = easedRun(CLIMB_D, 15, 52, Math.tan(12 * Math.PI / 180), 70);
  k.push(...climb);
  const top = climb[climb.length - 1][0];
  k.push([top + 6, 51.9]);
  k.push(...easedRun(top + 14, 51.8, 0, 0.7, 34).slice(1));
  k.push([LAP_PLANAR, 0]);
  return k;
}
function wKeys() {   // half width
  const top = CREST_D;
  return [
    [0, 40], [90, 34], [at('lotusLiftA', 0.2), 27], [at('lotusLiftB', 0.9), 26], [at('meltDrop', 0.5), 26],
    [at('halfPipe', 0.1), 24], [at('halfPipe', 0.9), 24], [at('corkscrew', 0.1), 25], [at('corkscrew', 0.9), 25],
    [at('skyMobius', 0.2), 26], [at('skyTurnA', 0.5), 30], [at('skyEast', 0.8), 26], [at('skyTurnB', 0.6), 30],
    [at('whale', 0.1), 27], [at('whale', 0.4), 38], [at('whale', 0.62), 38], [at('whale', 0.84), 24],
    [at('roseFall', 0.5), 28], [at('nave', 0.2), 28], [at('nave', 0.85), 24],
    [at('bellLoop', 0.1), 25], [at('bellLoop', 0.9), 25], [at('crypt', 0.5), 22], [at('vortex', 0.15), 24],
    [at('vortex', 0.85), 24], [top, 24], [top + 70, 32], [LAP_PLANAR - 160, 38], [LAP_PLANAR, 40],
  ];
  // part 2 may widen the corridor (add [at('crypt',0.75),28]) for the two merging routes
}
function bankKeys() {  // + raises the right side (bank a left turn positive)
  return [
    [0, 0], [at('lotusLiftA', 0.15), 0], [at('lotusLiftA', 0.75), 12], [at('lotusLiftB', 0.55), 12], [at('lotusLiftB', 0.98), 0],
    [at('meltDrop', 0.98), 0],
    [at('halfPipe', 0.125), -18], [at('halfPipe', 0.375), 22], [at('halfPipe', 0.625), -22], [at('halfPipe', 0.875), 18],
    [at('halfPipe', 1), 6], [at('corkscrew', 0.25), 22], [at('corkscrew', 0.78), 22], [at('corkscrew', 1), 0],
    [at('skyMobius', 0.17), -8], [at('skyMobius', 0.5), 10], [at('skyMobius', 0.83), -8],
    [at('skyTurnA', 0.5), -18], [at('skyEast', 0.2), 8], [at('skyEast', 0.5), -10], [at('skyEast', 0.82), 8], [at('skyTurnB', 0.5), -18],
    [at('skyTurnB', 1), 0], [at('whale', 0.2), 8], [at('whale', 0.5), -6], [at('whale', 0.75), 0], [at('nave', 0.15), 0],
    [at('nave', 0.5), 8], [at('nave', 0.85), 0], [at('bellLoop', 0.3), 14], [at('bellLoop', 0.65), 10], [at('bellLoop', 0.9), 0],
    [at('vortex', 0.1), 0], [at('vortex', 0.4), 12], [at('vortex', 0.65), 14], [at('vortex', 0.9), 0], [LAP_PLANAR, 0],
  ];
}
function wavesKeys() {
  return [
    [0, 0.35], [at('lotusLiftA', 0.3), 0.25], [at('meltDrop', 0.2), 0.3], [at('halfPipe', 0.3), 0.45], [at('corkscrew', 0.1), 0.2],
    [at('skyMobius', 0.5), 0.28], [at('whale', 0.4), 0.35], [at('nave', 0.5), 0.25], [at('bellLoop', 0.3), 0.15],
    [at('vortex', 0.4), 0.1], [CREST_D, 0.05], [CREST_D + 120, 0.2], [LAP_PLANAR, 0.35],
  ];
}
function wallKeys() {
  return [[0, 'soft'], [at('lotusLiftA', 0.1), 'hard'], [at('skyMobius', 0.05), 'soft'], [at('whale', 0.02), 'hard'], [CREST_D + 80, 'soft']];
}
// toPoints(stations, { w: wKeys(), waves: wavesKeys(), wall: wallKeys(), depth: [[0, 12]] }, { closed: true });
// then per point: y = round(pchip(yKeys, d) * 100) / 100; bank = round(ramp(bankKeys, d) * 10) / 10.
// Branch: { name: 'Synesthesia Rapids', kind: 'main', closed: true, risk: 0, targetSpeedKt: 140 }.
```
Measured landmarks on this lap: lip s 4412, crest s 4430, climb start s 4182; ramps heart s 2707 u +24, organ s 2897 u 0, lip s 4412; boosters s 207-540 and s 1061-1529; soft landing zones 4500-4866, 0-160, 589-751, 2808-2910; calm spots 4112, 4242, 4412.
Items that stood in for the real ones in the races (the real set is Part 8's): heart ramp 24 x 22 x 3.6 (rest 1.2, `beat {rest:1.2, offsetBeats:0}`), organ ramp 26 x 30 x 3.6 (same beat), lip 40 x 32 x 2.4 `stone`; boosters accel 6, max 118 and 125 kt, kind `vortex`; one pickup every 118 m; checkpoints 0, 700, 1400, 2100, 2850, 3560, 4250 (the final set is in section 2).

## Appendix C. Hidden route anchors

`{m:[s, u, dy]}` sits on the main at main distance `s`, lateral `u`, `dy` m above the main water; `{p:[x, z, y]}` is a world point; `{r:[routeKey, fraction, u]}` sits on another route. `w` is half width (per-anchor overrides by index), `door` is the doorway `[s0, s1, side]` (+1 right). Centripetal Catmull-Rom, resampled to 16 m, relaxed to `minR`. Routes with first anchor on the main enter through the doorway or ledge; free anchors are world coordinates for the lap before the crypt corridor (the corridor does not move anything before s 3639).

```js
A rabbit    level  door [440,505,+1]  w 11
  m[446,8] m[478,24] p[-272,-264,29] p[-304,-242,20] p[-322,-205,15.5] p[-329,-155,14] p[-328,-100,13.2]
  p[-322,-50,12.8] p[-312,-10,12.4] m[786,12] m[830,10] m[866,9]
B grotto    level  door [648,712,-1]  w 12, widths {3:20,4:22,5:18}
  m[652,-9] m[684,-17] p[-246,-32,12.4] p[-235,8,11.5] p[-228,48,11] p[-231,88,11.4] p[-243,116,11.8]
  m[896,-13] m[936,-11] m[972,-10]
C eye       level, gate (period 6.4 s, open 0.5, phaseBeats from the bar line)  door [2250,2345,+1]  w 10  minR 60
  m[2255,8] m[2290,24] p[95,-128,54.5] p[145,-106,54] p[192,-78,53.5] p[232,-42,53] p[262,-8,52.5]
  m[2650,14] m[2690,12] m[2730,10]                       // measured 6/6, 404 m, min radius 110 m
D underside level  door [1824,1880,+1] (start 30 m earlier, see D)  w 11
  m[1822,8] m[1848,24] p[-74,128,46] p[-72,92,37] p[-86,58,36] p[-112,30,36] p[-142,8,36.5]
  p[-166,-24,40] p[-170,-62,46] p[-155,-94,50] m[2118,-16] m[2152,-13] m[2190,-11]
E heart     jump (ramp s 2707 u +24, 24 x 22, ledge 8 m)  doorway [2735,2790,+1]  w 12, widths {2:16,3:16,4:15}
  m[2745,24,8] p[264,142,49.5] p[236,168,49.5] p[216,202,48] p[214,236,43] p[226,266,36] p[244,292,31]
  m[2928,15] m[2954,13] m[2978,12]
F pearl     child of E, entryAt world (262,132), exitAt (262,318), w 9, widths {3:13,4:13,5:13}  minR 46
  r[heart,0.08,-4] r[heart,0.18,-8] p[206,140,49.5] p[170,168,49.5] p[155,213,47] p[166,258,43]
  p[197,291,38] r[heart,0.91,-7] r[heart,0.99,-4]
G mirror    level  door [2996,3062,+1]  w 11, widths {5:16,6:16,7:16}
  m[2996,6] m[3026,16] p[245,434,29] p[223.5,484.3,27] p[196.4,509.1,24.3] p[159.7,507.5,21.5]
  p[134.9,480.4,18.8] p[136.5,443.7,16] p[163.6,418.9,13.3] p[200.3,420.5,10.5] p[225.1,447.6,7.8]
  p[223.5,484.3,5]
  exit (changed): m[3700,14] m[3730,13] m[3760,12]       // into the tomb corridor; was m[3736..3796]
H organ     jump, lap 2+ (catastrophe the-drop), ramp s 2928 u -15  doorway [2950,3000,-1]  w 10
  m[2954,-17,8] p[314,352,40] p[345,372,45] p[374,402,49] p[392,440,50] p[398,484,46] p[388,524,34]
  p[362,548,21] p[326,550,11] p[298,532,6] m[3660,-13] m[3692,-12] m[3724,-11]
I bloom     jump, lap 3 (catastrophe the-bloom, triggerLap 2, drop kind), ramp s 74 u -20  doorway [90,140,-1]  w 12, widths {3:20,4:20}
  m[104,-22,7] p[-34,-131,9] p[-66,-158,13] p[-104,-177,18] p[-145,-191,24] p[-190,-208,30]
  p[-224,-212,33] p[-245,-198,34.5] m[574,-13] m[598,-11] m[624,-9]
```
Range and anchor values for A, B, D, E (apart from the first anchor), F, G (apart from the exit), H and I are the draft's; the tails of F, G and H need rebuilding (risk 2). C and E's first anchor and ramp are the values I measured.
