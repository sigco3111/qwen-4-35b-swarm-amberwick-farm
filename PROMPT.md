# THE GAME — the one prompt for the team

Build the best farm game you can: a cozy, open-world **harvest farm in three.js**, played in the browser, that runs smoothly and looks beautiful. Two farm games like this were made before (one by a team, one by a single builder). This prompt lists everything both of them had. Your game should have all of it, and be better than both: more beautiful, more alive, better to play.

You decide the game's name, the farm's layout, the art, the colours, the sounds and the code structure. Everything below is the target; how you get there is up to you.

## 1. The feeling

Late summer on a small farm in a wide valley. Golden wheat to the horizon, a red barn, a farmhouse with lit windows, animals everywhere, a dog that follows you. You start with a scythe and a sack and nothing else. Every few minutes you can afford something new, and the farm keeps growing. There are no enemies, no fail state and no levels: one farm, one open world, that keeps getting bigger and richer. It should feel calm, satisfying and alive, and look like a postcard from any angle.

## 2. The core loop (must feel great in the first 30 seconds)

1. **Cut.** Left click swings the scythe. Every crop plant in the swing arc in front of you falls, cleanly, the full width of the arc. Each cut throws out lots of small grain, seed and straw bits that fly, tumble and settle on the ground. Cutting must feel crisp and satisfying: a swoosh, a crunch, a little camera dip, and a count of how many plants fell on big swings.
2. **Gather.** Hold right click: the loose grain near where you aim and near your feet streams into your sack with an arc and a rising "pop" sound. The sack has a capacity; when it is full the HUD says so and gathering stops.
3. **Sell.** Walk to the farm trailer by the barn and press E: the sack pours a golden stream into the trailer, the grain piles up, and money counts up.
4. **Grow.** Money buys tools, machines, land and upgrades in a farm shop. Earnings also give XP and levels; every level gives a skill point for the skill tree.
5. **Repeat.** Cut crops grow back over a few minutes (green shoots to gold). Sleeping at night regrows everything.

Rare **golden ears** (about 1 in 400 plants) glow softly and are worth 10× a normal one, with a sparkle and a chime when cut.

## 3. The farm and the world

- **One open world**, no level select, no loading between areas. A flat home valley that turns into rolling hills and patchwork fields out to the horizon. The far distance fades into warm haze; never a hard edge or an empty wall.
- **Farmyard:** a farmhouse you can walk into (bed, table, stove, lamp; the bed lets you sleep at night), a red barn, a tool shed, the farm trailer, a shop (sign or stall), a well, a chicken coop, a doghouse, hay bales, fences, a yard lamp.
- **Six fields** joined by dirt lanes (two wheel tracks with grass in the middle), each opened by buying it (a FOR SALE sign or gate, a price, a gate swing and sparkle when bought): the home wheat field to start, then fields of wheat and barley, sunflowers, corn by a stream with a little bridge, pumpkins between stone walls, and lavender rows on a ridge with a view over the whole farm. Each crop sells at a different price.
- **Garden:** pumpkins to pick (E) and sell; a sunflower patch whose seeds sell for more than grain.
- **Pond** south of the farm with reeds, lily pads, jumping fish and a little wooden jetty (for fishing).
- **Set dressing that moves:** a windmill on the hill with turning sails, a water-pumping windpump that spins faster in gusts, laundry on a line, chimney smoke, a weather vane, a far village on the horizon.
- **Trees and plants:** white birches, round oaks, rows of tall poplars, hedges, dry stone walls, wildflower strips along field edges (tiny red, blue, white and yellow heads in dense drifts), short grass near the player.

## 4. Crops (the heart of the look)

- The wheat must look like a real field: **about 18,000+ clumps of thin stalks (around 3 stalks per clump), waist high**, drawn on the GPU with instancing. Stalks darker at the base, bright golden heads on top, small colour variation per plant, so the field has depth and the gaps read darker.
- **Wind:** every plant sways (vertex shader). Gusts roll across the field as visible waves with a pale sheen. Plants bend away from the player and from machines as they move through.
- Cutting removes plants cleanly; regrowth goes from green shoots back to gold. Far plants use a cheaper model.
- Each crop has its own shape and colour: barley paler with whiskers, sunflowers with dark centres and yellow petals, tall corn with yellow cobs, orange pumpkins, purple lavender.
- **Flying bits:** up to about 200,000 grain/seed/straw bits in the air at once without slowing down (work each bit's flight out once, e.g. in a shader or with pooled instances; no per-frame allocation).

## 5. Tools and machines (the big jumps)

| Order | Item | What it does |
|---|---|---|
| 1 | **Scythe** | First person, held lower right, swing animation, walk bob. Upgrades: longer blade, faster swing, wider arc; later a **Golden Scythe**. |
| 2 | **Bigger sack → farm cart** | More capacity. |
| 3 | **The tractor** (red, chunky, with a cab, exhaust stack, cab light) | E to climb in. Drive into the field: the front cutter mows a 3 m strip, and a towed trailer fills visibly. Upgrades: **Wide Cutter** (5 m and more), **Grain Hopper** (keeps everything it cuts and empties itself when you park next to the farm trailer), bigger trailer, faster. |
| 4 | **The combine harvester** (the top machine) | Big, with a spinning reel on a wide header, a high cab with a light, a grain tank that visibly fills, a straw chute dropping straw rows at the back. It cuts and collects in one pass. When the tank is full, park by the barn or trailer and press E: an unloading arm swings out and pours a thick golden stream straight in. Upgrades: wider header, bigger tank, faster. |
| 5 | **The Big Harvest bell** (finale) | One press at the bell on the ridge cuts every ripe field at once: thousands of bits rain down into a golden carpet. Must stay smooth. |

Machines push through crops and animals move out of their way; animals never get cut. The farmer sits in the cab while driving.

## 6. Cameras and controls

- **On foot:** first person (eye ~1.7 m) or third person (press V). Third person shows a little voxel farmer in a straw hat and overalls who walks, swings the scythe, bends down to gather and carries the sack on the hip.
- **In machines:** a smooth chase camera that slides around trees and buildings so nothing ever blocks the view; a cab view from the driver's seat looking out through see-through windows; a high camera. V switches, and the choice is remembered.
- At least **five camera views** in total across foot and machines.
- Controls: mouse look (click to lock the mouse; also work without lock), WASD walk / drive and steer, Shift run, Space jump (brake in a machine), left click swing, right click hold gather, E use (sell, shop, enter/leave a machine, pick, milk, pet, sleep, fish), Tab skill tree, J journal, P photo mode, V camera, M music, Esc pause.
- Small rounded prompt pills near anything you can use: the key in a little square, the action, and the price when it costs money.

## 7. Life (the world must feel full)

- **Chickens:** about 10 peck around the yard, run off clucking if you get close, go into the coop at night and come out in the morning. They **lay eggs** in little straw nests (a soft twinkle so you can spot them); walk over an egg to collect it; eggs sell (around $25).
- **Cows:** about 5 graze in a fenced pasture, wander, turn their heads to look at you, moo. **Every cow has a name** (for example Daisy, Clover, Mabel, Rosie, Bella). Walk up and press E to **milk** her once a day ("Milk Daisy"); milk sells (around $90). You bump into cows, not through them.
- **The farm dog** (give him a name): trots behind you, sits when you stop, runs beside the tractor, chases the chickens now and then, waits at the door when you go inside, naps if you stand still long enough, sleeps by his doghouse at night. Press E to **pet him** and he reacts.
- **Sheep** on the slope, **ducks** on the pond, **horses** in a paddock, a cat asleep somewhere.
- **Crows:** every few minutes a flock flies in, lands in the wheat and eats patches of it, with a few circling overhead so you can see where they are. Run at them, bring the dog, or drive the tractor through to chase them off. A **Scarecrow** in the shop (around $4,000) turns every flock away.
- **Wildlife:** butterflies and bees over flowers, bird flocks crossing the sky, rabbits at field edges, fish jumping in the pond, dust and pollen motes in the light, fireflies at night.
- **Beehives** (shop, around $3,000): three hives by the sunflowers, bees flying between the hives and the flowers; the hives fill with honey over time (faster when the sunflowers bloom, slower in rain, up to 6 jars); press E to collect; honey sells (around $120 a jar).

## 8. Weather, time and sky

- **Day and night cycle:** sunrise, golden afternoon, sunset, a moonlit night with stars. The time moves while you play. A time-of-day switcher (key or HUD) for morning / noon / golden hour / sunset / night is welcome.
- **Night:** windows glow, the yard lamp comes on, fireflies drift over the fields, the farmer carries a glowing **lantern** on his belt so the ground around him stays lit (and it lights the cab when driving), **shooting stars** cross clear night skies. Sleeping in the bed skips to morning with a fade, regrows the fields, and a **morning report** says what you earned the day before.
- **Rain showers** every few minutes: the sky goes grey, rain falls around you, the wind picks up; heavy rain brings **thunder and lightning**. Crops grow up to 2.5× faster while it rains; fish bite faster. Indoors the rain sounds muffled. When a shower ends in daylight, a **rainbow** appears opposite the sun for a minute or two.
- **Cloud shadows** drift across the whole valley in the daytime. Wispy clouds lit warm from below.

## 9. Things to do beyond cutting

- **Fishing:** buy the Fishing Rod (around $1,200), walk to the end of the jetty, press E. Click to cast, wait for the bobber to go under, click fast, then stop a sliding marker inside a green zone to land the fish. Perch (~$30), trout, carp, and a rare golden koi (~$400) with a tiny zone and a fast marker. "Too early" and "got away" cases. Fish go in the sack.
- **Miller's orders:** most days the miller sends an order ("bring 780 grain by 21:00"; it can ask for grain, seeds, pumpkins or eggs). Filling it in time pays a bonus on top of the sale. Order size grows with your level.
- **Farm journal (J):** about 14 goals with progress bars ("Cut 1,000 plants", "Sell 12 eggs", "Catch a golden koi", "Reach day 8"…), each paying a small reward the moment it is reached.
- **Milestones** with a banner (first sale, first machine, each new field, first full tank, 100 golden ears, all fields, Big Harvest…).
- **A visible next goal at all times:** a HUD chip showing the cheapest useful next thing ("Tractor — 640 more").

## 10. Progression and economy

- Money per crop (wheat cheapest, lavender dearest), plus eggs, milk, pumpkins, seeds, fish, honey.
- **Skill tree (Tab):** three branches (for example gathering, cutting, selling) with three skills each and prerequisite links, plus **combo skills** that need one skill from each of two branches (for example: each swing also gathers; the longer you keep cutting the faster you get; grain is pulled to you from further away).
- **Shop:** bigger sack / cart, tractor and its upgrades, combine and its upgrades, fishing rod, scarecrow, beehives, fertilizer, the fields, Golden Scythe, the Big Harvest bell, and the **Harvest Crown** (around $100,000), the village trophy for the best farm.
- **Winning:** buying the Harvest Crown shows a win screen with your stats, fireworks go up, the crown lands on the barn roof, and the village sets off fireworks every evening after. You can keep playing.
- **Pacing:** something new to buy every 1–3 minutes early on; the tractor around minute 8–10; the combine around minute 20–25; all fields in 40–60 minutes; the crown much later.
- `#all` in the URL starts a test game with lots of money and everything unlocked (for checking your own work).

## 11. Look

- **Golden hour by default:** a low warm sun, long soft shadows, a big warm glow around the sun, a blue sky fading to warm haze at the horizon, warm distance fog so far hills melt into gold.
- A consistent voxel / chunky style built from small cubes, with small colour variation per cube, nothing that looks like default three.js. Everything sits in the ground with a dark contact line; ambient occlusion where shapes meet.
- Real sky (a sky shader with sun glow), tone mapping and colour grading. Soft shadows without acne. Post-processing only where it pays for itself.
- Ground with several greens in soft patches, dirt yard and lanes, short grass near the player, tiny flowers in drifts.
- From any spot, ask: would someone stop scrolling to look at this?

## 12. Sound

- **Every sound is made live in the browser with the Web Audio API. No audio files at all.**
- Wind (stronger in gusts and storms), birdsong, crickets at night, footsteps, scythe swoosh, the cutting crunch, the gather rattle, the pour into the trailer, coin ticks, level-up and milestone chimes, tractor engine (pitch with speed), combine rumble and reel thrum, animal sounds (clucks, moos, barks, sheep, ducks), rain and thunder, fireworks, and a soft calm music loop that M turns off.

## 13. UI

- Loading screen, title screen with New Game / Continue, how to play, pause menu, settings (volume, music, mouse sensitivity, quality High/Low, FPS counter).
- A small clean HUD: money, sack bar (flashes when full), current field and % harvested, next-goal chip, skill-point badge, machine tank/trailer bar while driving, time of day.
- A round **minimap** in a corner (north up or turning with you) showing fields, lanes, buildings, the pond, the machines, the dog, animals, eggs, crows and you.
- **Photo mode (P):** hides the HUD and the tool for clean screenshots.
- **Tutorial hints** walk a new player through the first cut, gather, sale and the first machine.
- **Saves by itself** to localStorage every few seconds and on closing the tab: money, skills, items, time of day, which plants are cut, machine positions and loads, animals' daily state, everything. Continue picks up exactly where you stopped.

## 14. Technical rules

- three.js r187 from the local copy only, ES modules, no bundler, no CDN, no npm imports, no other libraries. Import map in `index.html`:
  `<script type="importmap">{"imports":{"three":"../../vendor/three.module.js","three/addons/":"../../vendor/addons/"}}</script>`
- No external images, models, fonts or sounds: build every model, texture and sound in code.
- Smooth: aim for 60 fps on a laptop, never below 30. InstancedMesh for every repeated thing, pooled particles, no per-frame allocation, hard caps, a cheaper path for far things, a Low quality setting.
- Expose a small debug hook (for example `window.DBG`) so the game can be tested from the console: teleport, set time of day, start rain, give money, read the state.
- Zero console errors.
- The game lives in `games/farm/`. Open it with `games/farm/index.html`.
