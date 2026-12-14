# The loop prototype

*SPEC §8 step 3, begun 2026-10-10 and ported on 2026-12-14 to the slice as it stood on 2026-10-23.
The slice's dungeon — one class, one dungeon, one boss, potions, the plate door — on a
deterministic fixed-point tick with an input log, so that the server of SPEC §3.4 exists in
miniature: inputs in, state out, and anyone can replay a run to the same deaths. Scripted delvers
play it headless; a browser client lets a person play it and save or replay any run. Everything
the slice invented is still invented (SPEC §4); it is a prototype of the server's core, not the
server, and nobody has played it.*

## Run it

```bash
cd proto/loop && npm ci          # TypeScript, esbuild and Node types; no runtime dependencies
npm run check                    # tsc --noEmit
npm test                         # node --test: the slice's numbers, determinism, replay, resume, settlement
npm run fuzz                     # garbage inputs and odd configurations must never throw or store a float
npm run parity                   # the port against the slice: dungeons, feet, the Turnkey hit for hit (needs playwright)
npm run engines                  # Node's logs replayed under Bun's JavaScriptCore, compared tick for tick (needs bun)
npm run bench -- --runs 240      # the red team's scenarios at the band setting, ~11 min; out/bench-*.json; --runs 60 for a look, ~3 min
npm run bench -- --runs 60 --danger 100 --scenario party4,shard20,impatient,runner   # the slice's own numbers
npm run bench -- --runs 80 --scenario proxy                           # the slice's own party, like for like
node --experimental-strip-types src/headless.ts scan --runs 20 --dangers 100,150,200,250,300,350,400
node --experimental-strip-types src/headless.ts play --scenario party4 --seed 3 --out out/run.json
npm run replay -- out/run.json   # replay a log and compare its hash
npm run build                    # bundles the client to dist/client.js (gitignored); then open index.html
node shots.cjs                   # screenshots into out/ and the in-browser replay check (needs playwright)
```

Node 22.6 or later runs the TypeScript directly (`--experimental-strip-types`; a no-op flag from
22.18). Outputs go to `out/` and the bundle to `dist/`; both are gitignored.

## What is deterministic, and how

- **Integers only.** Positions are in 1/256 px, angles in 1/1024 of a turn, trigonometry from a
  committed Q14 table (`src/sin-table.ts`, generated once by `tools/gen-sin.mjs`), hit points
  in tenths. Division is `Math.trunc` or `Math.floor`, exact below 2^52 because IEEE 754
  rounds the quotient correctly; `isqrt` corrects `Math.sqrt` by integer comparison. No
  `Math.sin`, `atan2`, `hypot` or `random` touches the state. `stateHash` throws on any
  non-integer, and the fuzzer feeds `NaN`, `Infinity`, fractions and strings as inputs.
- **Rolls from a committed secret** (`docs/chain.md` §3, red team D1): the stream for tick *t* is
  seeded from the run's secret, its entry block and *t*; settlement rolls from the secret and a
  block fixed afterwards. The dungeon layout comes from the public dungeon seed alone. The hash
  that stands in for keccak is a 32-bit mixer; nothing depends on which it is.
- **The input log is the run.** Every delver's input is recorded when it changes, bots' included,
  in its canonical form, with a state hash every 600 ticks and at the end; a replay needs no bot
  code and names the first checkpoint that disagrees. A log carries the version of the rules it
  was recorded under and is refused under any other.
- **A replay matches only on everything the log claims.** Every checkpoint; and at the end the
  tick, the reason and the hash, with the run ended there — a log cut short and stamped with the
  hash of the tick it was cut at is still playing, and does not match. A log that carries no hash
  matches nothing. One that is not in a recorder's form — frames by tick then by delver,
  checkpoints ascending, nothing past the end — is refused before a tick is played. The client
  and the command line judge a log with the same code (`Replayer` in `src/log.ts`).
- **The config is part of the state.** A run keeps a frozen copy of its config, refuses one with
  a non-integer anywhere, a hole in an array, a dial out of bounds, an item in the wrong slot or
  nothing fettered, and hashes the seed, every dial and every delver's name with the rest, so
  two states with one hash step the same way under the same inputs. Settlement checks what it is
  given the same way: a fresh-drop budget that is not a whole number is refused, not read as no
  budget. `snapshot`/`restore` carry everything but the derived world; a snapshot is the server's
  own file, so `restore` checks its config and no more, and it carries no rules version.
- **Checked:** all 2,863 bench runs behind this page replay to their hash; a run killed at tick
  1,800 and resumed from its snapshot ends on the same hash in every scenario; 50 fuzz runs,
  129,000 ticks, 0 failures; headless Chromium replays the run it played to the same hash, calls
  the same log cut short diverged and a log with no hash in it nothing to check, and Node replays
  Chromium's log to the same hash. **A second engine agrees:** ten
  of Node's logs, 34,795 ticks of 1 to 20 delvers with garbage inputs mixed in, replay under
  Bun's JavaScriptCore to the same hash on every tick, with the same events, snapshots and
  settlements (`npm run engines`). SpiderMonkey has not run a log, and JavaScriptCore has not
  run one inside a browser — save a run here and load it in Firefox or Safari; the verdict line
  says whether they agree.
- **Cost** on this machine, the simulation alone: about 10, 50 and 550 µs a tick in Node for 4,
  20 and 85 delvers among 23, 75 and 299 enemies; 0.6–0.7 ms a tick at 85 in headless Chromium,
  about 4 % of a 60 Hz frame. One 20-delver run of 70 s logged 35,499 input frames: 4.5 MB as
  JSON, 214 KB under brotli. That is about eight times the 27 KB `docs/chain.md` §2 counts on,
  which assumes 100 ms batches and a compact encoding; neither is written here.

## The rules, and where each comes from

**The slice's, as it stood on 2026-10-23** (`proto/visual/index.html`; every number is in
`src/content.ts`, and `test/sim.test.ts` asserts each):

- The six rooms and their twenty-three bodies; the same seed gives the slice's dungeon tile for
  tile, door and plate included.
- **Healing is potions.** Up to five in the pouch; a drink heals a third of max health over 120
  ticks, one at a time, 45 ticks between; nothing regenerates within 240 ticks of a hit taken or
  a bolt fired, and half a point a second after. A mob's bag is a potion for a pouch with room;
  the pouch dies with its owner, goes home on extraction, and on recall only as many as were
  brought go back.
- **The mobs of both tuning passes.** Forgotten 40 health, a bolt every 1.05 s at 100 px/s for
  11; Shades 24, a fan of five every 1.5 s at 84 for 10; Gaolers 170, a ring of fourteen every
  2.3 s at 60 for 15; the Forgotten and Shades aim four fifths of the way to where a delver will
  be; a pack wakes at 150 px and shoots from 190; the last Gaoler always leaves a potion.
- **The delver.** 72 px/s; bolts at 188 px/s for 54 ticks; a reload of 16, 14, 12 or 10 ticks by
  ring; Slip, Mend, and Sunder at twice a bolt's damage on an eight-second cooldown; a recall of
  three seconds that a hit breaks.
- **The plate door.** A portcullis two tiles before the Turnkey's chamber and a plate in front of
  it. The clock runs while anyone stands on the plate; after three seconds it fires, whoever is
  on it goes through, and everyone else is recalled with the wager and no loot. Nobody who went
  through may recall. The Turnkey's health is 3,600 × (0.4 + 0.15 n) for the n inside.
- **The Turnkey.** His three phases with the bolt speeds of 2026-10-23; he drops a key, a tier 3,
  two tier 2 and three potions.
- **The gate.** Nothing enters with nothing fettered: a wager needs a piece of gear, and the
  skill item alone is not one.
- **The Roll.** A death records which kind of enemy fired the bolt.

**The red team's** (`docs/red-team.md`), as before the port:

- **A hard run length and a halt rule** (D5). Ten minutes; then the run ends where it stands,
  earlier deaths stand, the living leave with their wager and nothing they carried.
- **Settlement as the §3.5 lottery** (B1–B3, B7, C1, A1). The Turnkey's drops are not bags to
  scramble for: finishers above a contribution bar (half the upper-median finisher's damage plus
  healing) share them by a roll weighted by the value they wagered. The dead's recycled third
  goes to the *next* run's pool, never the run it died in. Fresh drops come from the slice's
  table or, under `fresh: {mode: "budget"}`, only as far as a budget allows.
- **Per-run entry.** The kit and the pouch are fixed when the run is created.

**This prototype's own readings**, where the slice's one human became a shard:

- The door stays open until everyone who went through is past it, or three seconds, whichever
  comes first; then it seals and anyone who went through but is not yet past is pulled in, as
  the slice pulls its allies in behind the player.
- The Turnkey is measured when the plate fires and again when the door seals, to who is alive
  inside; he wakes for the first of them to cross his threshold.
- Wear is a fixed 8 points a run (red team D2); the slice rolls 6 to 12.
- Potions weigh nothing in a roll, are no part of the value wagered or destroyed, and are not
  pooled: found potions left behind on a recall are gone.
- The bench measures the rooms to the head-count by the Turnkey's own rule, 0.4 + 0.15 n of each
  of the slice's packs, rounded down, so four delvers meet the slice's rooms exactly, twenty meet
  75 bodies and eighty-five 299. The slice has no rule for it.

## Checked against the slice

`npm run parity` loads the slice in headless Chromium with four hooks added to a copy of it —
step a tick, walk, slip, log each hit — and compares it with the port:

| What | Slice | Port |
|---|---|---|
| 48 dungeons: rooms, all 7,680 tiles, door, plate | — | 48 identical |
| A delver walking for 20 ticks and slipping for 4, in each of the eight directions the keys give | 24.0 px and 22.0 px, whichever way | the same to 0.02 px |
| A delver with 80 health standing 70 px from the Turnkey, 16 seeds | dies at tick 549 after eight hits | the same hits in the same order, each within one tick, on all 16 |
| The same delver standing in room one among the Forgotten | 152 ticks to death, 16 runs | 156, 128 runs |
| The same delver walking right and left, a second each way | 289 ticks, 16 runs | 289, 128 runs |

The port has had two faults against the slice, and this test now holds both:

- **The spiral.** The first version kept the Turnkey's spiral angle in 1/1024 of a turn, which
  rounds 0.23 rad 1.3 % short; the arms fell a bolt's width behind the slice's within one turn
  and the Turnkey row failed on every seed. The angle is now kept 64 times finer.
- **The diagonal.** A delver's step was sized by an integer root, and the root of (1, 1) is 1:
  on a diagonal it walked, and slipped, 41 % further than the slice's. The test walked only
  right and left, so it passed; an independent review of the port found it. `toward` now
  stretches a short vector before it measures it, the feet row walks all eight directions and
  fails on the old code by 7 px, and every bench number on this page was measured again
  afterwards. The same rounding broke Sunder when it was given no aim — facing right it fired
  one bolt ahead and two straight up. With an aim, as the bots and the mouse always give one,
  it was right.

The slice has its own death-rate proxy (`node proto/visual/proxy.cjs`): an autopilot with a
tier-1 kit and three potions, and three ally bots with 80 health and 8 damage. The `proxy`
scenario is the same party as near as a legal wager allows, with the allies held to the slice's
by their bots (they step away from a bolt at 55, 75 and 95 % of full weight, fire every 18–26
ticks and rest their feet a tenth of the time), at the slice's own numbers:

| | Slice: `node proto/visual/proxy.cjs --runs 80` | Port: `npm run bench -- --runs 80 --scenario proxy` |
|---|---|---|
| The kitted delver dies | 17 runs of 80, 21 % | 5 of 80, 6 % |
| Allies dead at the end, of three | 1.8 | 1.14 |
| The Turnkey broken | 63 of 80 | 75 of 80 |
| A run | 129 s, the median of those finished | 103 s, the mean |

The threat is the same, by the table above it; the parties are not, and the port's is still the
safer one. With the diagonal fault in place its kitted delver never died; with it fixed, 6 %
against the slice's 21 %. What is known to differ: here every delver is a player, so the allies
pick up dropped potions, which the slice's allies cannot, and their bolts fly at the class's
188 px/s where the slice's fly at 160; a run here goes on after the kitted delver dies, where
the slice's ends, so only the first row measures quite the same thing in both. Whether those
account for all of it has not been run down.

## The bench

Scripted delvers (`src/bots.ts`) are the slice's ally logic: walk the rooms in order behind a
leader, keep a distance from the nearest foe and circle it, step away from bolts, stand on the
plate and shoot from it, fight the Turnkey from his keep distance, drink under 40 %. Unlike the
slice's they use their skill, and their one knob is `skill`, 0–100: a bullet is seen only once it
is `100 − skill` ticks old, the dodge radius shrinks with skill, and a lapse of attention — the
feet stop for half a second to a second and a half — comes with a chance of `100 − skill` in
12,000 a tick. The bench's shards mix skills 90, 35, 60, 75 and 45, in tier-1 kits with two
potions each. Bots read exact positions, so their death rate is a dial, not a fact about people.

**At the slice's own numbers a kitted bot party does not die:** 0 of 240 delver-runs in the party
of four and 0 of 1,200 in the shard of twenty, sixty runs each. The run config's `danger` scales
every hit a delver takes — SPEC §4's one dial — and a scan (`headless.ts scan`, 20 runs × 20
delvers each) finds the band the economy needs, 7–14 % of delver-runs ending in a death, at
about ×3:

| danger | ×1 | ×1.5 | ×2 | ×2.5 | ×3 | ×3.5 | ×4 |
|---|---|---|---|---|---|---|---|
| delver-runs dying | 0 % | 0 % | 1.3 % | 3.3 % | 8.3 % | 17.5 % | 26.5 % |

So the bench runs at ×3. 240 seeded runs per scenario, twenty delvers unless noted; a run's
recycled gear feeds the next run's pool; "±" is one standard error across runs, which the
bench prints beside the death rate and the count shut out, and a difference under about three
of them is not a finding; "budget" is the fresh drop value when the budget is half the gear
value destroyed in the same run, against the slice's table, 3,405 token when the Turnkey breaks.

| scenario | Turnkey broken | he lasts | through the door | shut out | deaths / run | delver-runs dying | his share of deaths | gear value destroyed | budget | potions drunk |
|---|---|---|---|---|---|---|---|---|---|---|
| `party4` — the slice's four | 92 % | 23.1 s | 3.61 | 0.03 | 1.03 | 25.8 ± 1.9 % | 52 % | 16.4 % | 46 | 4.8 |
| `shard20` — twenty, seven casual Menders | 100 % | 12.9 s | 18.42 | 0.40 | 1.63 | 8.2 ± 0.4 % | 28 % | 5.6 % | 156 | 9.0 |
| `dry` — the same with empty pouches | 100 % | 12.9 s | 18.10 | 0.57 | 2.10 | 10.5 ± 0.5 % | 37 % | 6.8 % | 211 | 1.65 |
| `pouch5` — the same with five each | 100 % | 12.8 s | 18.39 | 0.53 | 1.45 | 7.3 ± 0.4 % | 26 % | 4.9 % | 129 | 9.0 |
| `nomend` (A1) — Slip and Sunder only | 100 % | 13.4 s | 16.09 | 0.53 | 5.40 | 27.0 ± 0.7 % | 37 % | 18.2 % | 717 | 20.3 |
| `healball` (A1) — six Menders at 85 %, staggered | 100 % | 12.8 s | 18.52 | 0.52 | 1.50 | 7.5 ± 0.4 % | 36 % | 4.9 % | 133 | 8.6 |
| `onepiece` (B1) — half wager a wand and the skill | 100 % | 13.9 s | 17.63 | 0.40 | 2.77 | 13.9 ± 0.5 % | 29 % | 8.1 % | 171 | 11.5 |
| `impatient` (C2) — one steps on the plate on arrival | 100 % | 12.9 s | 18.28 | 0.65 | 1.40 | 7.0 ± 0.4 % | 23 % | 4.6 % | 126 | 8.0 |
| `runner` (C2) — one runs the rooms alone for the plate | 100 % | 13.0 s | 17.48 | 0.46 | 2.46 | 12.3 ± 0.4 % | 17 % | 8.0 % | 235 | 9.5 |
| `cautious` (A2) — recall under 45 % HP | 100 % | 13.0 s | 17.34 | 0.45 | 1.38 | 6.9 ± 0.4 % | 27 % | 4.5 % | 107 | 8.5 |
| `shard85` — the realm cap, 3 runs, for the tick cost | 100 % | 11.2 s | 72.0 | 3.33 | 10.0 | 11.8 % | 3 % | 7.8 % | 1,580 | 30 |

What the bench says, as far as bots can say it:

- **The Turnkey's measure does not reach twenty.** Measured to twenty he lasts 13 seconds;
  measured to four, 23 at the same dial. At the slice's own numbers it is 13 against 21, and at
  eighty-five, 11. His health per head falls from 900 at four to 612 at twenty while twenty
  shoot at once. He does half the killing of a party of four and a little over a quarter of a
  shard's; the rooms do the rest.
- **Two potions each take a fifth off the deaths, and most are not drunk.** Empty pouches
  10.5 %, two each 8.2 %; five each, 7.3 %, is not a difference this bench can tell from two. A
  shard that brings forty drinks nine; one that brings a hundred drinks nine. A bot that drinks
  under 40 % dies of a volley before it gets there.
- **Mend still does more than anything else:** no Mend 27.0 %, seven casual Menders 8.2 %. Six on
  staggered timers, 7.5 %, are no better within the error.
- **The weakest carry the deaths:** in `shard20` the two lowest skills, two fifths of the shard,
  take 70 % of them (169, 107, 56, 31, 29 across skills 35, 45, 60, 75, 90).
- **A value-weighted roll pays a thin wager its share and no more.** With the gate refusing a
  skill-only wager, the cheapest kit is one piece and the skill: half the stake of a full kit.
  Those wagers are a third of the value at risk and win 30.9 % of the prize value, dying 17.8 %
  against 9.9 %. A per-head roll would have paid them about half.
- **The plate, with twenty on it.** A shard whose leader waits for four fifths of it loses about
  half a delver of twenty a run to the plate: 0.40 to 0.57 across the seven scenarios that wait,
  each ± 0.07 at most. With one member who steps on the moment it arrives it is 0.65 ± 0.09,
  which this bench cannot tell from the others. In none of that scenario's 300 runs, 240 at
  this dial and 60 at the slice's, did the plate fire for one delver alone, and a member who ran
  the rooms alone to be first died in every one of its 300: the rooms guard the plate better
  than its three seconds do. The rule still allows it — `test/sim.test.ts` stands one delver on
  the plate and recalls the rest — and bots that keep together say little about people who do
  not.
- **A recall rule shows no clear effect:** recalling under 45 % health, 1.21 recalls a run, gives
  6.9 % against 8.2 %, a little over two standard errors apart and short of a finding.
- **The budget rule** pays under 5 % of the slice's piñata at this death rate, 156 token a run
  of 3,405; 717 with no healers.

## Not in here, and what is next

- Nobody has played it. Fun at $0 is the question the prototype exists to ask and bots cannot
  answer; the thirty-run play test is on the slice, and its death rate sets the dial here.
- The village, the Gatehouse desks and chat: a hub has no combat and does not run on this tick
  (SPEC §2 "The hub"). The client has an entry panel in their place.
- Signed input batches with receipts (red team D6): the log is unsigned, per tick, and JSON.
- A browser engine other than Chromium's: JavaScriptCore agrees under Bun, SpiderMonkey is
  untried, and the client saves and loads logs so Firefox and Safari can be tried by hand.
- Networking, prediction and interpolation in the renderer, touch controls, sound.
- The contribution formula is damage plus healing; the red team's B2 wants it attacked on paper.
- A rule for a shard at the plate. The slice's is one delver's three seconds; whether twenty
  should need a quorum, and what measures the Turnkey to twenty, are the operator's to decide.
