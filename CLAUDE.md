# Oubliette

A permadeath dungeon crawler in the Realm of the Mad God line — top-down pixel art, cooperative,
real-time — where gear is on chain and what you die wearing is no longer yours. Gear is minted by
burning the game token plus gas and equipped on chain as the wager. Bosses are piñatas. A
Grand-Exchange-style market makes delvers and merchants two loops in one game. Play-to-risk,
not play-to-earn: permadeath is the sink the genre never had.

**Source of truth: `SPEC.md`.** Read it in full before making changes — decisions already taken
(§2), the mechanism (§3), what is open (§4), verified-vs-assumed (§5), risks (§6), the v0 line
(§7), what happens next (§8), rejected alternatives (Appendix B).

**Orientation for a new session — read in this order:**
1. `SPEC.md` — what the system is, what has been decided, what has been shown.
2. `sim/economy.py`, then `sim/economy2.py` (v1) — the docstrings, then run them. The economy is the first unknown.
3. This file's "hard-won knowledge" — facts measured before this repo existed.

## Quick orientation

- Python 3.11 for the simulations (`requirements.txt`, venv at `.venv`); Node 22 for the probes,
  the art check, the slice's scripts and the loop prototype. No game engine, no service, no
  contracts yet. `contracts/` (Foundry) and `game/` come later and are not started.
- `proto/visual/` is the visual slice (2026-10-02): one self-contained `index.html`, no build, no
  dependencies, no image files — every sprite is a letter grid in the source, coloured from one
  35-entry palette and drawn at runtime. Placeholder art and invented names (class, boss, items);
  it decides nothing (SPEC §4, §5) and is not `game/`. It carries the operator's additions
  (SPEC §2): one skill per delver, a wagered item chosen in the entry hall and then locked
  (Slip / Mend / Sunder, Space); a three-second recall (R) that saves the wager but not the
  loot and is shut once the boss wakes; and the sealed boss door (2026-10-22): a portcullis two
  tiles before the Turnkey with a ready plate — three seconds on it and the door opens for those
  on it, any ally off it recalls with their wager, the door seals behind the party, and the
  Turnkey's health is measured to the head-count (hp × (0.4 + 0.15 n)). The door is never in the
  map array, so a seed's dungeon does not move. Every run now starts in the **Gatehouse**
  (2026-10-22): one hand-placed room, no combat, off the run's RNG, with six things to walk up
  to (Space, E or a tap) — the Strongbox (what you hold, safe), the Fettering post (what you
  wager, and the skill; both lock when the door seals), the Ledger (an honest placeholder: no
  exchange here), the shard door (its plate forms the shard in three seconds; nothing enters
  with nothing fettered), the Roll of the Forgotten (this session's deaths by name, kit, what
  returned, who killed them, the seed) and the Mint (a tier-I set for placeholder token + ETH).
  Death, extraction and recall all lead back to it. Healing is **potions** (2026-10-22, SPEC §2
  "Healing"): minted at the Mint (15 token, placeholder) or dropped by the Turnkey (three) and now
  and then by mobs, up to five in the pouch, drunk with Q or the HUD button for a third of max
  health over two seconds, one at a time; lost on death, kept on extraction, and on recall only
  the ones you brought; no regeneration for four seconds after a hit or a shot, half a point a
  second after; the ally bots carry two each. The ordinary mobs were tuned harder the same day
  (the operator: "a little bit too easy"): more health, faster and harder bolts, a shorter
  reload, a pack that wakes at 150 px and shoots from 190 — the numbers and the old ones are in
  `EDEF`; the Turnkey is unchanged. `node proto/visual/proxy.cjs` plays seeded runs with a
  headless autopilot (the ally logic: kite, dodge, drink under 40 %, no skill) and prints deaths
  per run — a proxy for a change to the mobs, never the target. Tuning pass two (2026-10-23, from
  the operator's play): bolts a quarter further (188 px/s for 54 ticks, was 178 for 46), feet 72
  px/s (was 64; allies 65, was 58), Sunder a third weaker (×2 damage a bolt, was ×3; 8 s cooldown,
  was 6). The rooms were then tuned harder again, the Turnkey held: the Forgotten and Shades lead
  their shots (`LEAD`), bolts 100 / 84 px/s for 11 / 10 (were 84 / 74 for 9), a Shade fan of five,
  a Gaoler ring of 14 at 60 px/s for 15, one more body in each early room, the last Gaoler always
  drops a potion; the Turnkey's bolts keep pace with the faster delvers (spirals +12 %, aimed
  volleys 104 / 112), nothing else — the proxy dies at him 16 of 80 runs before and after, and in
  the rooms 1 of 80 (was never). Open the file in a browser;
  `node proto/visual/shots.cjs` screenshots each game state into `proto/visual/out/` (gitignored).
- `art/` is the art bank (2026-10-02): every sprite as data — `bank.js` (the palette, the loader,
  the tile generator), `creatures.js`, `items.js`, `world.js` — and `index.html`, a gallery that
  draws all of it. 99 sprites, 191 looks with recolours, five dungeon tilesets. Banked for
  dungeons after the first (SPEC §7, not-v0): wired into nothing, every name a placeholder. The
  slice does not load it and still carries its own copy of the 22 sprites it draws.
  `node art/check.cjs` validates the bank and fails if those copies drift;
  `node art/shots.cjs` screenshots the gallery into `art/out/` (gitignored).
- `proto/loop/` is the loop prototype (2026-10-10; ported 2026-12-14 to the slice of 2026-10-23),
  SPEC §8 step 3 and the core of the server in `docs/release.md`: TypeScript, no runtime
  dependencies. The slice's dungeon, mobs, potions and plate door on a deterministic 60 Hz
  fixed-point tick (`src/sim.ts`, numbers in `src/content.ts`: integers only, a committed sine
  table, rolls from a committed secret), an input log that replays to a hash (`src/log.ts`),
  scripted delvers with a reaction time (`src/bots.ts`), a bench of the red team's scenarios
  (`src/bench.ts`, `src/headless.ts`), a browser client that draws from `art/` and can save and
  replay any run (`index.html`, `src/client.ts`), and `tools/parity.ts`, which loads the slice
  and checks the port against it: dungeons tile for tile, a delver's feet in all eight
  directions, the Turnkey hit for hit. **When the slice's rules or numbers change, port them and
  run `npm run parity`**; when the kernel or the tick changes, `npm run engines` too, which
  replays Node's logs under Bun's JavaScriptCore. A replay matches only on every claim its log
  makes (`Replayer` in `src/log.ts`, shared by the client and the command line); a change to the
  rules bumps `LOG_VERSION`. Beyond the slice, from `docs/red-team.md`: the halt rule, and
  settlement as the §3.5 lottery with the dead paying a later run and a fresh-drop budget. The
  village and the Gatehouse are not in it: a hub does not run on this tick. The bench's danger
  dial (×3) is where its bots land in the economy's band, not a game number; at the slice's own
  numbers they do not die. The bench prints one standard error beside each death rate: cite 240
  runs, and treat a gap under about three errors as nothing. Nobody has played it.
  `npm run build` bundles the client into `dist/` (gitignored); `out/` holds bench output and
  screenshots (gitignored).
- `sim/` is the economy: agent-based, seeded, fast. `sim/out/` is gitignored.
- `probe/chain/` holds read-only measurements of RH Chain (2026-10-02/03): `census.mjs` (cadence,
  fees, finality, control, infrastructure), `randomness.mjs` (block-hash predictability, the
  EIP-2935 history window, drand on the BLS precompiles) and `gas/` (a measuring-stick contract
  set, not the contracts, with every action replayed live) and, from 2026-10-23, `pons.mjs` (three
  Pons v2 tokens: transfers, burn and the creator-payout redirect, every call simulated, nothing
  sent; `docs/launchpad.md` carries the reading). Outputs go to `probe/chain/out/` and
  `probe/chain/gas/out/` (gitignored). `docs/chain.md` is the reading.
- `docs/dungeons.md`, `docs/reentry.md`, `docs/chat-trade.md` and `docs/hub.md` are design research
  for the game after the first dungeon (2026-10-05) — bigger dungeons and interactables, re-entry
  after death, chat and trade, the hub: proposals with their verdicts first; the operator's
  decisions on them (2026-10-20) are in SPEC §2 and repeated at the end of each.
  `docs/*-web-notes.md` hold the sourced researcher output behind each, `docs/dungeons-layouts.txt`
  the sizing sketch.
  `docs/launchpad.md` (2026-10-22) is the quick check on whether a token launchpad is needed: not for
  the token, only for a public price without the operator owning liquidity; Pons v2 or Pools.trade.
  `docs/release.md` (2026-10-23) is the path to the one-dungeon release with a Pons-launched token:
  what ships, the cuts proposed, the launch step by step, the order of work.
  `docs/flows.md` (2026-10-23) is the plain-English map of the whole system — the pieces, where the
  money goes, the life of a run, the life of an item, who holds which power.
- Status: SPEC written 2026-09-25; `sim/economy.py` v0 exists and its 10,000-day, 5-seed sweep
  (`--sweep`, 228 runs) is in SPEC §5: supply is stable iff `(1 − s)·deaths > fresh drops` — flat
  at `s = 0`, `d0` 0.10–0.20; flat in circulation only at `s = ⅓` (nothing in v0 buys t2/t3);
  `s ≥ ⅔` and `d0 = 0.05` fail. No budget ever binds in v0, so the halving and the mint/repair
  costs move only balances and burn. `sim/economy2.py` is v1 (2026-09-27; v0 stays frozen as the
  artifact of its §5 row): closed token ledger asserted exact daily, binding budgets (39 % of
  runner-days priced out at baseline), explicit merchants, t2/t3 demand, the §3.5 lottery; its
  427-run `--sweep` is in SPEC §5. Nothing inflates once budgets bind; `s = ⅓` is viable at `d0`
  0.10 and robust at 0.20. The fee test is negative (0/90 cells): mint cost sets participation,
  repair is a near-free sink, the fee is paid by merchants. A 2× token-price move re-equilibrates
  but participation tracks the price. `sim/population.py` (2026-10-02) scans N 25–1,200 on v1:
  per-head flows are flat from ~50 delvers up, so results scale linearly; merchants do not
  scale. `docs/capital.md` sizes the money: the on-chain system needs no seed capital, the
  operator earns nothing as specified, and three budgets with break-even head-counts are given.
  `sim/operator_fee.py` (2026-10-03) measures the operator's main line on v1: 0.0012 ETH a
  repair pays $1,211 a month per 600 delvers for < 1 % of runs and survives a wallet / income
  stress; it is nearly free only because the model's delvers spend 11 % of their budgets.
  `sim/run_length.py` (2026-10-22, E1) measures run length on v1: a run twice / four times as long at
  today's per-run danger halves / quarters every flow per hour of play without killing minting (mint
  burn on the pre-registered floor at 2×, under it at 4×), per-run danger raised with length more
  than restores the sink (mints ×2, because boss drops are per run) at 13 % / 27 % of runs ending in
  death, and wear per stage restores repair burn and nothing else.
  The slice has the sealed boss door, the Gatehouse, potions, two tuning passes and the village
  (SPEC §5, played by the operator 2026-10-22/23). `proto/loop/` (2026-12-14) is that slice's loop
  on a deterministic fixed-point tick with a replayable log: 2,863 of 2,863 bench runs replay,
  JavaScriptCore agrees with V8 tick for tick, the Turnkey matches the slice hit for hit, and its
  bot bench finds that a kitted bot party does not die at the slice's numbers, that the Turnkey
  measured to twenty lasts 13 s, and that the plate's rule lets one delver's three seconds send
  the rest home, though no bench run of 300 did it (SPEC §5). Nothing else built. Next, in the
  order of `docs/release.md` §4: the thirty-run play test on the slice; the twelve rules on paper
  and counsel; the engine choice; the key's price simulated; then contracts, the server from
  `proto/loop/`, and the client port. Also open: what measures the Turnkey and the rooms to a
  shard of twenty, and the plate's rule for a shard (`proto/loop/README.md`); dungeon two under
  the band per hour (SPEC §2); a v2 sim for the gaps §8 step 2 lists (token cash-out, learned
  merchant spreads, a wealth effect on demand, real budgets).

## Commands

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python sim/economy.py                        # s x d0 grid, 2,000 days, summary table
.venv/bin/python sim/economy.py --days 10000           # the long run
.venv/bin/python sim/economy.py --single --s 0.33 --d0 0.1 --halve-at 1000 --plot   # one config + figure
.venv/bin/python sim/economy.py --sweep                # SPEC §8 step 2: 228 runs x 10,000 days, ~7 min on 8 workers; tail -f sim/out/sweep.log
.venv/bin/python sim/economy2.py --sweep               # v1: budgets, merchants, fees, coupling, lottery; 427 runs x 10,000 days, ~10 min; tail -f sim/out/sweep2.log
.venv/bin/python sim/economy2.py --single --s 0.33 --d0 0.1 --fee 0.05   # one v1 config, 2,000 days, summary line
node probe/chain/census.mjs > probe/chain/out/census.txt   # live RH Chain census, read-only, ~2 min
node probe/chain/randomness.mjs > probe/chain/out/randomness.txt   # block-hash predictability, history window, drand
cd probe/chain/gas && npm ci && node gas.mjs               # per-action gas, local EVM + live replay, ~2 min
.venv/bin/python sim/population.py                     # minimum viable population on v1: 150 runs, ~5 min on 4 workers; tail -f sim/out/population.log; --repro 6 s
.venv/bin/python sim/operator_fee.py                   # operator ETH fee on repair, patched v1: 335 runs, ~30 min on 3 workers; tail -f sim/out/operator_fee.log; --repro 23 s, --report, --check
.venv/bin/python sim/treadmill.py                      # red team A1/A2: organisation x mastery x fresh-drop budget on v1, pre-registered; 210 runs x 10,000 days, ~20 min on 3 workers; tail -f sim/out/treadmill.log; --repro, --report
.venv/bin/python sim/run_length.py                     # E1/E4 (docs/dungeons.md): run length x per-run danger x wear on v1, pre-registered; 80 runs x 10,000 days, ~4 min on 3 workers; tail -f sim/out/run_length.log; --repro, --report
node probe/chain/pons.mjs > probe/chain/out/pons.txt       # Pons v2 token: transfers, burn, payout redirect, all simulated read-only on three launched tokens, ~1 min
cd proto/loop && npm ci && npm run check && npm test && npm run fuzz   # the loop prototype: typecheck, the slice's numbers and determinism, garbage-input fuzz; Node >= 22.6
npm run parity                                         # the port against the slice in headless Chromium: 48 dungeons, feet in eight directions, the Turnkey hit for hit, under a minute; needs playwright
npm run engines                                        # ten of Node's logs replayed under Bun's JavaScriptCore and compared tick for tick; needs bun (BUN=/path), exits 2 without it
npm run bench -- --runs 240                            # the red team's scenarios on scripted delvers at danger x3, ~11 min (--runs 60 for a look, ~3 min); out/bench-*.json; --danger 100 for the slice's numbers; `scan` sweeps the dial
npm run build && open index.html                       # bundle the client (dist/, gitignored) and play; save a run, load it in another browser, read the verdict
node shots.cjs                                         # screenshots into out/ and the in-browser replay check (needs playwright)
```

## Working agreements

1. Branches: `feat/`, `fix/`, `update/`, `chore/`. Single-line commit subjects. Small PRs, one
   thing each.
2. `SPEC.md` stays the source of truth. Operator additions get a SPEC section in the same PR.
   Every finding — positive or negative — goes into the §5 table with the script or source that
   proves it. A claim not in §5 as *verified* does not go on any public surface.
3. **The game must be fun at $0.** Any mechanic whose fun depends on the token price is a casino
   with sprites and is rejected on that ground alone (SPEC §2).
4. **The game never pays out its own token.** Sinks burn it; the ETH side of fees buys what
   bosses drop. No emissions, ever (SPEC §3.2).
5. **Scope is the risk.** v0 is one class, one dungeon, one boss, one shard (SPEC §7). Anything
   not in v0 goes in the SPEC's not-v0 list, not in the code.
6. Simulations are seeded; a result you cannot reproduce is not a result.
7. Never log or commit secrets. Outputs and data are never committed.

## Hard-won knowledge — measured before this repo existed, do not re-learn

- **RH Chain randomness (measured live on 4663, 2026-09-25).** `block.number` is the Ethereum
  L1 block number and syncs every 13–15 s; `blockhash()` is an L1-keyed pseudo-random value
  that matches no L2 block; `prevrandao` is the constant 1. **Use
  `ArbSys(0x64).arbBlockHash(n)`** — real L2 hashes, one per ~0.1 s block, verified equal to
  the RPC's, readable on chain for the last 256 blocks and off chain forever. Seeding a
  deterministic simulation per tick from `blockhash` would silently give one value per ~14 s.
  **Re-measured 2026-10-02/03 (`probe/chain/`, `docs/chain.md`):** a block's hash is computable in
  advance by whoever is alone in it (impractical for a player, free for the sequencer), so rolls
  mix in a server secret committed before the run; the **EIP-2935 history contract**
  `0x0000F90827F1C53a10cb7A02335B175320002935` serves hashes for ~393,000 blocks (~10.9 h), so
  the 256-block window is no constraint on end-of-run rolls; **BLS12-381 precompiles are live**
  and drand quicknet verifies on chain; no VRF vendor is deployed; the sequencer feed is closed
  to anonymous clients; every transaction pays exactly the base fee (0.02–0.04 gwei); the chain
  has sequencer-level transaction filtering switched on and a 7/8 upgrade multisig with no
  delay. `eth_simulateV1` with state overrides replays actions on the live chain to the gas unit.
- **RH Chain stock tokens transfer freely today.** SNDK
  (`0xb90a19ff0af67f7779aff50a882a9cff42446400`) is a beacon proxy whose implementation has no
  blocklist / whitelist / freeze logic; simulated transfers to never-seen addresses succeed from
  a pool and from an EOA. It is **upgradeable via the beacon and pausable** — hold stock for one
  hop, pay out promptly, never warehouse it.
- **The RH Chain RPC honours `eth_call` state overrides** — inject runtime bytecode at any
  address and call it. Probe contracts need no deploy and no key.
- **Full recycling of dead gear removes the only sink** and the economy inflates to nothing;
  partial recycling plus durability is the design (SPEC §3.5). The sim exists to set the numbers.
- **Sharded simulation, global world.** A bullet-hell with a thousand players on screen is
  unplayable and a single global shard is MMO-scale netcode. ~50–85 per shard, pooled world
  boss, one loot pool, one ledger (SPEC §3.3).
- **A deterministic fixed-tick server with an input log is easier than a typical MMO, not
  harder**, and it is the anti-cheat, the verification artifact and the spectator feed at once
  (SPEC §3.4). Fixed-point maths; clients are renderers.
- **RotMG is top-down, not isometric.** Top-down is cheaper and deterministic by construction.
- **"Stock buckets" = otcdesks.cash:** a coin paired with one stock or a basket of up to ten,
  fees converted into it and paid to holders; desks are burned-deposit NFTs that earn nothing
  until activated — the exact lineage of mint-then-equip.
- Sandbox egress blocked when this was written: `docs.arbitrum.io`, `api.github.com`, most
  journals. Reachable: `raw.githubusercontent.com`, `github.com` (git), `storage.googleapis.com`,
  the RH Chain RPC (via curl; Python `urllib` fails the proxy handshake — use curl or requests).
  **Re-measured 2026-10-01: much looser** — `api.github.com` works (`gh pr create`/`merge` used
  for PRs #1–2), `pypi.org` + `bootstrap.pypa.io` install packages, and web search/fetch
  succeed (the §5 RotMG row and the Appendix A name scan came from it). Re-test before relying
  on a specific host; the list above is the historical floor.

## Hard guardrails

- **The operator holds no privileged information about drops or dungeon releases** and no
  position that benefits from either. Release information is public and simultaneous (SPEC §3.1).
- **No emissions of the game token** (agreement 4). **No upgrades to gear** — repair only.
- **Nothing hand-tuned to the token price.** The economy is denominated in it; the fun is not.
- One counsel pass before any payout contract is written: permadeath + tradeable value +
  dice-roll drops has the lottery shape (SPEC §6).
- **The death rate is a treadmill, not a dial** (`docs/red-team.md` A1–A2): organisation and
  mastery push deaths under the band with no cheat. Any rule that keys off deaths per run
  (the 7–14 % band, a fresh-drop budget) must count value destroyed, not heads, and fresh drops
  must be budgeted against gear actually destroyed — by contract, not by the server.
- **Burns and sales on chain cannot be undone.** Settlement may touch only items a player
  entered into that run; loot is claimed, never pushed; a server secret is committed before
  every run; a halt rule and a hard run length are written before the server is.

## Related

- **Tracking-tracker** (`Aothe/Tracking-tracker`) — where this was designed;
  `docs/plans/permadeath-mmo.md` is the record, `docs/plans/rh-chain-venture-ideas.md` Round 7
  / B19 the pointer; the A1 listing-forensics rig is what to point at the in-game exchange.
- **Upwind** (`Aothe/upwind`) — the connectome arena; shares the `arbBlockHash` primitive and
  the convert-on-receipt rule for stock.
- **Vector** (`Aothe/vector`) — the Arc launch factory; its fee splitter is the exchange-fee
  pattern.
