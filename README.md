# Amberwick Farm

A 3D farm game built entirely by **Qwen 4 (35B-A3B)**: a Qwen orchestrator and a team of Qwen agents, with no stronger model helping. This repo is the final game, after round 21.

**Play it in your browser:** https://realcodebear.github.io/qwen-4-35b-swarm-amberwick-farm/

Cut the wheat, gather it, sell it at the trailer by the barn, and grow the farm: a bigger sack first, then the tractor, then the combine, more fields, animals, fishing, a skill tree, weather, and a full day and night.

## Why this exists

On my last two videos, lots of people asked the same thing: *what if Qwen was also the orchestrator?* Last time, Opus 5.5 gave the orders and six Qwen agents wrote the code. This time Opus is off the team completely. **Qwen planned it, Qwen built it, Qwen checked it.**

## The numbers

| | |
|---|---|
| Rounds | 21 |
| Wall-clock time | about 17 hours |
| Lines of game code | 53,610 |
| Agent sessions | 128 (all finished cleanly) |
| Turns | 22,240 |
| Screenshot runs | 5,348 |
| Agent time | 45.9 hours |
| Tokens | 4.19 billion in, 19.2 million out |

## How we ran it

1. **One prompt, nothing else.** I took the two farm games from my last videos (the one the team built and the one Opus built alone) and turned everything they had into one long prompt. That prompt is the only help Qwen got. **It's in this repo: [`PROMPT.md`](PROMPT.md)**, exactly as Qwen got it in round 1. Later, my three owner notes (below) were added at the top of it, word for word.
2. **A Qwen orchestrator.** It read the prompt, wrote a full design (it named the game Amberwick Farm), split the work into jobs and wrote a brief for each agent.
3. **Six Qwen agents, each with its own files:**
   - `core` runs the main loop
   - `land` builds the world
   - `crops` grows the fields
   - `farmer` is you
   - `life` is the animals and the weather
   - `hud` is every button on the screen
4. **Rounds.** After every round the orchestrator played the game, took screenshots, wrote down what looked wrong, and turned that into the next round's orders. From round 7 it made its own rule: a fix that passes the numbers but fails the screenshot counts as a fail.
5. **No hand-holding.** Nobody reviewed its plans, fixed its bugs, or told it when one of its fixes broke something else. Each agent ran in the Claude Code CLI, pointed at Qwen 4 35B-A3B served by vLLM on one rented GPU.

### The three things I touched (all logged with their times)

- **Runner fix (rounds 10–11):** the network between my Mac and the GPU dropped and agent sessions died. I patched the runner so that it waits for the model and resumes the same session. That code only runs the team, and none of it is in the game.
- **Owner notes (after rounds 14 and 15):** I played the game and left three notes: make the day 15 minutes and the night 2 minutes, the tractor can't get into the field, and the store doesn't scroll. Qwen found and fixed the causes itself: a time-warp setting, a fence gap about 1 m wide, and a mouse-wheel handler that blocked scrolling on the whole page.
- **One agent from round 16:** I cut the team down to the orchestrator plus a single agent, which the orchestrator named **Wright**. Wright's rounds were a bit faster, but it wrote much less code per round.

## Known bugs Qwen never noticed

These are left in on purpose. This is the raw result.

- **Trees in the fields.** In round 16, Wright added 26 tree clumps, and many of them landed inside the crop fields (lavender, wheat, carrots).
- **Sand instead of grass.** From round 17, the ground between the fields turned into flat sand. It looks fine from the player's height, but from high up it looks like a desert. Four more rounds ran after that and nobody caught it.

## What it cost

The model ran on a rented **H200 GPU** on Higgsfield at **134 credits an hour**. I had spare Higgsfield credits I wasn't using, so I spent them here.

| GPU session | Rounds | Credits |
|---|---|---|
| H200 #1 | 1–12 | 1,299.29 |
| H200 #2 | 13–21 | 799.40 |
| **Total** | **21** | **≈ 2,099** |

At Higgsfield's top-up prices (about $0.053–0.056 per credit), that comes to roughly **$110–117**, or about $7 per GPU hour.

**For a real project you don't need to rent anything.** Qwen 4 35B-A3B is an open-weights model. Run it on your own machine with a local server such as vLLM, llama.cpp or LM Studio, point your coding agent at it, and the whole run costs nothing but electricity. I rented a GPU only because I had leftover credits.

## Run it locally

The game is plain JavaScript modules and three.js, with no build step, no npm and no CDN. You need any static file server:

```bash
git clone https://github.com/realcodebear/qwen-4-35b-swarm-amberwick-farm.git
cd qwen-4-35b-swarm-amberwick-farm
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Controls

| Key | Action |
|---|---|
| Click | lock the mouse (drag also looks) |
| Mouse | look around |
| W A S D | walk, drive and steer |
| Shift | run |
| Space | jump; brake in a machine |
| Left mouse | swing the scythe |
| Right mouse | hold to gather grain |
| E | use: sell, shop, milk, pet, sleep, fish |
| Tab | skill tree |
| J | farm journal |
| P | photo mode |
| V | cycle the camera |
| M | music on and off |
| Esc | pause |
| 1 2 3 4 5 | jump to morning, noon, golden hour, sunset, night |

## Notes

- The code is exactly what Qwen wrote, with one change: short quotes from the prompt were removed from the code comments and replaced with `[...]`. The game itself is unchanged. The comments still refer to prompt sections (see `PROMPT.md`), rounds and design notes by number.
- `PROMPT.md` says to load three.js from `../../vendor/`. That was the folder layout during the run. In this repo it is `./vendor/`.
- `vendor/` holds the parts of [three.js](https://threejs.org) r187 the game uses (MIT licence, see `vendor/LICENSE`). The import map in `index.html` was changed to point at this local copy.

Made for the Code Bear YouTube channel.
