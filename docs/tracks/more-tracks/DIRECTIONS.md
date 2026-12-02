# Creative direction for the three courses

Starting points, not orders. The owner's complaint was a plain circuit; the bar in `BRIEF.md` section 2 is measured by tests, so the
shape has to be a ride. Each course is a string of **named stretches with a different feel each**, joined by turns, climbs and drops,
with the set pieces and hidden things the spec promises. Choose what the engine can drive (`ENGINE.md`): no loops, tubes or corkscrews;
fake an enclosed place with a scenery shell around a flat channel. For the AI (12 boats, 3 laps, zero resets) the main loop needs room:
keep the main channel half width at 14 m or more outside a few deliberate squeezes, keep drops and crests where the AI is known to cope
(ENGINE 3.2), and measure early with `tests/support/aiRace.ts`.

Each course needs: 12 or more real turns, at least three big climbs/drops, two signature set pieces, its catastrophe, five hidden
routes (four is the minimum) with at least three hiding kinds, and a clue for each.

## FROSTMAW FJORD (`frostmaw`, 4900 m, Arctic Technical, 3 stars): "a technical cold ride"

Feel: precise, glassy black-cobalt water, blue ice walls, aurora overhead, steam where the earth is warm. Stretches (suggested order):
1. **Research harbor start**: wide quay, steaming vents, icebreaker docked, a first sweeping S off the grid.
2. **Cathedral fjord**: winding gorge between vertical ice walls, S-bends and a hairpin, a long climb up a glacial step.
3. **Nuclear Icebreaker strait** (set piece): a wide frozen strait; the icebreaker (orange and black hull, an obstacle in the middle) has
   cleaved floes and left a permanent rideable 4 m wake wave on each side (two long low ramps flanking the hull); brash ice slabs are
   breakables. Draft or vault off the wake.
4. **Aurora ice cavern**: a drawn ice tunnel with a spiral descent, tight lit turns, icicles, aurora light through the roof.
5. **Calving Glacier bay** (set piece and catastrophe): a wide bay under a 90 m sapphire shelf. Lap 2: the shelf cracks (a tell on laps 1 to
   2), collapses, a tidal swell crosses the bay (a catastrophe with wave events) and iceberg obstacles stay on laps 2 and 3.
6. **Meltwater switchbacks**: steep descent of hairpins down a meltwater cascade, then a long glide back to the harbor.
Hidden routes (suggested kinds): the **Geothermal Ice-Bridge Vault** (jump: a double Surge Vault off an ice ramp onto a crystalline arch
and into a steaming hot-spring cavern with backlit icicles and an Apex Gold Core; clue: a steam plume and a glowing arch); a crevasse
behind a cracked ice wall (panel); a meltwater fall veil over a cave mouth (curtain); a flank channel the calving opens on lap 2 (event;
clue: the crack on the face); an icebreaker lock or frozen-lead gate that opens on a timer (timed) or a hot-spring spur inside the cavern
secret (nested).

## KOWLOON DELUGE (`kowloon`, 5150 m, Urban Storm Chaos, 3 stars): "a midnight typhoon chase through a drowned city"

Feel: dense, loud, neon-drenched, verticality (flyovers, rooftops, escalators), rain. **Visibility is the risk**: floors on ambient light
and emissive route edges, lit lane markers, lit boat; the typhoon is rain and spray in the world, never a screen layer; lightning obeys
the flash rules. Stretches:
1. **Neon Boulevard**: a flooded 8-lane boulevard weaving between half-submerged double-decker buses (obstacles) and traffic gantries
   (rings hang from them); a chicane around a bus jam; a collapsed overpass ramp.
2. **Flooded Metro Concourse** (set piece): a cascading torrent drop of about 30 m into a fluorescent station (a drawn tunnel shell), over
   submerged escalators, past a parked metro train, out up a stair-ramp.
3. **Tight market canals**: narrow twisting bamboo-scaffold canals, destructible stalls (wood and neon sparks), 90 degree and hairpin turns,
   a viaduct crossing over a lower canal (stack with the 18 m rule).
4. **Container harbor and the Freighter Deck Jump** (set piece): a raging basin; a huge ramp up the slanted deck of a capsized 300 m
   freighter and a long leap into the basin (a landing zone).
5. **Crane yard and the harbor canal** (catastrophe): lap 3 a typhoon gust snaps a crane and an elevated monorail span crashes into the
   canal (arcing transformers, tidal spray, a wave event), leaving wreckage to vault or weave.
Hidden routes (suggested kinds): the **Shopping Atrium Skylight** (jump: vault off a tilted off-ramp through a shattering glass roof into a
flooded mall, past a suspended neon dragon, out the front foyer; clue: a lit skylight and the tilted off-ramp); a back alley behind a
breakable market-stall wall (panel); a drain culvert behind a rain curtain (curtain); a parking-garage shutter that opens on a timer
(timed); a lap-3 gap opened by the monorail collapse (event) or a rooftop drop-off (edge).

## CALDERA ABYSS (`caldera`, 5450 m, Expert Endgame Finale, 4 stars): "the hardest ride, ends on the biggest jump"

Feel: vast, hot, dangerous; basalt arches, boiling emerald water lit from below by magma, steam, embers drifting in the world. The
**ember haze is the visibility risk**: keep the route edges, boat and the track ahead readable (lit edge markers, brightness floors, fog
caps). Stretches:
1. **Geyser Bay** (set piece): a jagged basalt sea-arch bay with S-bends between arches. Geysers erupt on a timer (mounds that act as steep
   ramps with a jet booster at the crest, an aerial chain of Crimson Overdrive Cores above); rise on a plume for a 40 m skyward line.
2. **Magma Tube Cavern**: a drawn sea cave shell around a winding channel, lit by fissures glowing beneath translucent water and magma
   curtains from stalactites, tight turns and a drop.
3. **Whirlpool Slingshot** (set piece): a big sweeping basin turn (about 270 degrees, large radius) with a current (flow, vortex booster)
   that rewards the outer rim; the lap-2 catastrophe (a geothermal rig topples into the caldera) wrecks it into a roaring maelstrom
   with wave rings and wreck obstacles.
4. **Basalt arch gauntlet and the lava falls approach**: climbing, twisting, arches, a climb to the final plateau.
5. **The Magma Falls Leap** (set piece, the one deliberate near-straight of at most 700 m): the final straight with a roaring lava falls
   across the lower channel; a huge ramp, a long leap over the river of fire into the ocean finish gate (landing zone, no wall scrape).
Hidden routes (suggested kinds): a lava-tube skip behind a magma curtain (curtain); a geyser-launched ledge (jump) to a ridge route;
a breakable obsidian wall under a basalt arch (panel); a toppled-rig spur into the caldera that exists after the lap-2 collapse (event);
a steam-vent gate to a sulfur cavern on a timer (timed) or a spur inside the tube secret (nested).

## Shared notes

- The three catastrophes use `kind` `barge` / `bridge` / `drop` of `CatastropheDef`; read how Solaris (barge), Ironvale (bridge) and the
  ride (drop) wire the waves, the ramps that stand only after it (`RampDef.catastrophe`), the obstacles (`ObstacleDef.catastrophe`) and the
  scenery (`scenery/ironvale/gorgeBridge*.ts`, `scenery/solaris/plunge*.ts`, `scenery/synesthesia/dropSet.ts`).
- Check every steep crest and every ramp on the real physics with Overdrive; a free giant launcher is dangerous by accident.
- Everything about a hidden route (entry, clue, escape, pickups, ring, minimap hiding, discovery save, net allowance) is the ride's pattern;
  copy the pattern, not the Synesthesia art.
