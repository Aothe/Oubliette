// The bench: seeded batches of whole runs with scripted delvers, the measurements the red team
// asked for (docs/red-team.md, research agenda item 2), and the determinism checks — every log
// replayed to its hash, and one run per scenario killed and resumed from a snapshot.
import { type RunConfig, type RunState, type Input, createRun, step, settle, stateHash, snapshot, restore, freshKit, mkItem, IDLE, type RunResult } from "./sim.ts";
import { Recorder, replay, type InputLog } from "./log.ts";
import { Squad, PROFILE, type BotProfile } from "./bots.ts";
import { Rng, seedFrom, hashInts } from "./rng.ts";
import * as C from "./content.ts";
import { floorDiv } from "./fixed.ts";

export interface Scenario {
  name: string; title: string; delvers: number; packScale: number; danger?: number; plateTicks?: number;
  kit: (i: number, rng: Rng) => (C.Item | null)[];
  potions: (i: number) => number;
  profile: (i: number) => BotProfile;
}
const skills: C.SkillId[] = [0, 1, 2];
// Reaction skill across the shard: the weakest two fifths are under the lethal line for aimed shots.
const spread = (i: number): number => [90, 35, 60, 75, 45][i % 5];
/** The slice measures only the Turnkey to the head-count. The bench measures the rooms the same
 *  way — 0.4 + 0.15 n of the slice's bodies, so four delvers meet the slice's rooms exactly. */
export const roomsFor = (n: number): number => 40 + 15 * n;
const kitted = (i: number, rng: Rng): (C.Item | null)[] => freshKit(skills[i % 3], rng);
const two = (): number => 2;   // the slice's ally bots carry two potions each
const mixed = (i: number): BotProfile => ({ ...PROFILE, skill: spread(i) });
const twenty = { delvers: 20, packScale: roomsFor(20), kit: kitted, potions: two, profile: mixed };
export const SCENARIOS: Record<string, Scenario> = {
  party4: {
    name: "party4", title: "The slice's party of four: tier-1 kits, two potions each", delvers: 4, packScale: roomsFor(4),
    kit: kitted, potions: two, profile: (i) => ({ ...PROFILE, skill: [90, 35, 60, 90][i] }),
  },
  // The slice's own party, as near as a legal wager allows, for a like-for-like look at its
  // death-rate proxy (`node proto/visual/proxy.cjs`): one delver in a tier-1 kit with three
  // potions, and three allies with the slice's 80 health and 8 damage — a wager of the relic
  // alone gives exactly that — and two potions each. Nobody uses a skill; nobody's attention
  // lapses. The allies are held to the slice's by their bots, not by the rules: they step away
  // from a bolt at 55, 75 and 95 % of full weight, fire every 18–26 ticks and rest their feet a
  // tenth of the time. What still differs: their bolts fly at 188 px/s, the slice's allies' at 160.
  proxy: {
    danger: 100,   // the slice's own numbers: this one is a comparison with the slice
    name: "proxy", title: "The slice's own party: a kitted delver with three potions and three bare allies, no skills", delvers: 4, packScale: roomsFor(4),
    kit: (i, rng) => (i === 0 ? freshKit(0, rng) : [null, null, null, mkItem("key3", rng), { id: C.SKILL_ITEM[0], dur: 90 }]),
    potions: (i) => (i === 0 ? 3 : 2),
    profile: (i) => (i === 0 ? { ...PROFILE, skill: 100, useSkill: false, jitter: 0, dodgePct: 94 }
      : { ...PROFILE, skill: 100, useSkill: false, jitter: 6, dodgePct: [55, 75, 95][i - 1], reloadTicks: 22, restPct: 10 }),
  },
  shard20: { ...twenty, name: "shard20", title: "A v0 shard of twenty: mixed skills, tier-1 kits, two potions each" },
  dry: { ...twenty, name: "dry", title: "Potions: the same twenty with empty pouches", potions: () => 0 },
  pouch5: { ...twenty, name: "pouch5", title: "Potions: the same twenty with five each", potions: () => C.POTION.pouch },
  nomend: {
    ...twenty, name: "nomend", title: "A1 baseline: twenty with Slip and Sunder only, nobody heals",
    kit: (i, rng) => freshKit(i % 2 === 0 ? 0 : 2, rng),
  },
  healball: {
    ...twenty, name: "healball", title: "A1: twenty, six of them Menders on staggered timers",
    kit: (i, rng) => freshKit(i < 6 ? 1 : skills[i % 2 === 0 ? 0 : 2], rng),
    profile: (i) => ({ ...PROFILE, skill: spread(i), mendAt: i < 6 ? 85 : 0, mendStagger: i < 6 ? i * 90 : 0 }),
  },
  onepiece: {
    ...twenty, name: "onepiece", title: "B1: twenty, half of them wagering one piece and the skill — the cheapest kit the gate lets in",
    kit: (i, rng) => (i % 2 === 0 ? [mkItem("wand1", rng), null, null, null, { id: C.SKILL_ITEM[skills[i % 3]], dur: 90 }] : freshKit(skills[i % 3], rng)),
  },
  impatient: {
    ...twenty, name: "impatient", title: "C2: twenty, one of whom steps onto the plate the moment it arrives",
    profile: (i) => (i === 19 ? { ...PROFILE, skill: 90, rush: true } : mixed(i)),
  },
  runner: {
    ...twenty, name: "runner", title: "C2: twenty, one of whom runs the rooms alone to stand on the plate first",
    kit: (i, rng) => freshKit(i === 19 ? 0 : skills[i % 3], rng),
    profile: (i) => (i === 19 ? { ...PROFILE, skill: 90, rush: true, runAhead: true } : mixed(i)),
  },
  cautious: { ...twenty, name: "cautious", title: "A2: twenty who recall under 45 % HP while recall is open", profile: (i) => ({ ...mixed(i), recallAt: 45 }) },
  shard85: { ...twenty, name: "shard85", title: "The realm cap: eighty-five in one shard, for the tick cost", delvers: 85, packScale: roomsFor(85) },
};

/** The bench's danger when a scenario names none; `--danger` on the command line sets it. At the
 *  slice's own numbers (100) a bot shard does not die, so there is nothing to compare; 300 is
 *  where this one lands in the economy's band (`headless.ts scan`). */
export let DANGER = 300;
export function setDanger(d: number): void { DANGER = d; }
export function configFor(sc: Scenario, run: number): RunConfig {
  const seed = seedFrom(hashInts(0x5ce, run, sc.name.length, ...sc.name.split("").map((c) => c.charCodeAt(0))));
  const kitRng = new Rng(hashInts(0x1c17, run));
  const delvers = [];
  for (let i = 0; i < sc.delvers; i++) delvers.push({ name: `D${i}`, wager: sc.kit(i, kitRng), potions: sc.potions(i) });
  const cfg: RunConfig = { seed, delvers, packScale: sc.packScale, danger: sc.danger ?? DANGER };
  if (sc.plateTicks !== undefined) cfg.plateTicks = sc.plateTicks;
  return cfg;
}
export function squadFor(sc: Scenario, cfg: RunConfig, run: number): Squad {
  return new Squad(cfg, cfg.delvers.map((_, i) => sc.profile(i)), hashInts(0xb075, run));
}

interface Group { n: number; wagered: number; prizes: number; deaths: number }
export interface RunStats {
  run: number; reason: string; ticks: number; bossKilled: boolean; through: number;
  plateAt: number; wakeAt: number; bossTicks: number;   // when the plate fired, when the Turnkey woke, and how long he lasted (0 = he did not die)
  firstDead: boolean;                                   // whether delver 0 died: the slice's proxy counts only its player
  lastFate: string;                                     // delver n-1's end: the one who rushes the plate in the C2 scenarios
  alone: boolean;                                       // the plate fired for one delver
  deaths: number; recalls: number; sealedOut: number; extracts: number; halted: number; finishers: number; qualified: number;
  causes: Record<C.Killer, number>;
  valueWagered: number; valueDestroyed: number; valueRecycled: number; valueLeft: number;
  freshTable: number; freshBudget: number; awardedTable: number; awardedBudget: number; prizesTable: number;
  potionsBrought: number; potionsDrunk: number; potionsLost: number;
  mends: number; healed: number; shots: number; dealt: number; taken: number;
  replayOk: boolean; simMs: number; replayMs: number; frames: number;
  deathsBySkill: Record<string, number>;
  // B1: delvers who wager one piece and the skill against full kits — what they stake, win and lose
  thin: Group; full: Group;
}
/** Play one run to the end with the scenario's squad; returns the state, its log and the stats. */
export function playRun(sc: Scenario, run: number, poolIn: C.Item[], snapshotAt = 0): { state: RunState; log: InputLog; stats: RunStats; result: RunResult; snap: string | null } {
  const cfg = configFor(sc, run);
  const s = createRun(cfg);
  const squad = squadFor(sc, cfg, run);
  const rec = new Recorder(cfg);
  let snap: string | null = null, plateAt = 0, wakeAt = 0;
  const t0 = Date.now();
  while (s.phase === "play") {
    const inputs = rec.record(s, squad.inputs(s));
    step(s, inputs);
    rec.after(s);
    if (!plateAt && s.door.phase !== "shut") plateAt = s.tick;
    if (!wakeAt && s.boss.awake) wakeAt = s.tick;
    if (snapshotAt && s.tick === snapshotAt) snap = snapshot(s);
  }
  const simMs = Date.now() - t0;
  const table = settle(s, { poolIn, settleBlock: hashInts(0xb10c, run, 1), fresh: { mode: "table" } });
  const budget = settle(s, { poolIn, settleBlock: hashInts(0xb10c, run, 1), fresh: { mode: "budget", value: floorDiv(table.valueDestroyed, 2) } });
  const t1 = Date.now();
  const rp = replay(rec.log);
  const replayMs = Date.now() - t1;
  let mends = 0, healed = 0, shots = 0, dealt = 0, taken = 0;
  const deathsBySkill: Record<string, number> = {};
  const thin: Group = { n: 0, wagered: 0, prizes: 0, deaths: 0 }, full: Group = { n: 0, wagered: 0, prizes: 0, deaths: 0 };
  for (const d of s.delvers) {
    mends += d.mends; healed += d.healed; shots += d.shots; dealt += d.dealt; taken += d.taken;
    if (d.status === "dead") { const k = String(sc.profile(d.id).skill); deathsBySkill[k] = (deathsBySkill[k] ?? 0) + 1; }
    const pieces = d.wager.slice(0, 4).filter(Boolean).length;
    const g = pieces >= 3 ? full : thin;
    const r = table.delvers[d.id];
    g.n++; g.wagered += r.wagered; g.deaths += d.status === "dead" ? 1 : 0;
    for (const it of r.awarded) g.prizes += C.itemValue(it);
  }
  const stats: RunStats = {
    run, reason: s.reason, ticks: s.tick, bossKilled: s.boss.dead, through: table.through,
    plateAt, wakeAt, bossTicks: s.boss.dead && wakeAt ? s.boss.deadAt - wakeAt : 0, firstDead: s.delvers[0].status === "dead",
    lastFate: s.delvers[s.delvers.length - 1].status, alone: table.through === 1,
    deaths: table.deaths, recalls: table.recalls, sealedOut: table.sealedOut, extracts: table.extracts, halted: table.halted, finishers: table.finishers, qualified: table.qualified,
    causes: table.causes,
    valueWagered: table.valueWagered, valueDestroyed: table.valueDestroyed, valueRecycled: table.valueRecycled, valueLeft: table.valueLeft,
    freshTable: table.freshValue, freshBudget: budget.freshValue, awardedTable: table.awarded, awardedBudget: budget.awarded, prizesTable: table.prizes,
    potionsBrought: table.potionsBrought, potionsDrunk: table.potionsDrunk, potionsLost: table.potionsLost,
    mends, healed, shots, dealt, taken, replayOk: rp.ok, simMs, replayMs, frames: rec.log.frames.length, deathsBySkill, thin, full,
  };
  return { state: s, log: rec.log, stats, result: table, snap };
}
/** Continue a run from a snapshot taken at `at`, driving it with the log's inputs; true if the hash matches the log's end. */
export function resumeCheck(log: InputLog, snap: string, at: number): boolean {
  const s = restore(snap);
  if (s.tick !== at) return false;
  const cur: Input[] = log.cfg.delvers.map(() => ({ ...IDLE }));
  let fi = 0;
  while (fi < log.frames.length && log.frames[fi].t <= at) { const f = log.frames[fi++]; cur[f.d] = { ...f.i }; }
  const endTick = log.end ? log.end.tick : 0;
  for (let t = at + 1; t <= endTick && s.phase === "play"; t++) {
    while (fi < log.frames.length && log.frames[fi].t <= t) { const f = log.frames[fi++]; cur[f.d] = { ...f.i }; }
    step(s, cur);
  }
  return !!log.end && stateHash(s) === log.end.hash && s.tick === log.end.tick;
}

export interface Summary {
  scenario: string; title: string; runs: number; delvers: number; danger: number;
  bossKillPct: number; bossSeconds: number; plateSeconds: number; firstDeadPct: number; lastDeadPct: number; alonePct: number; aloneWonPct: number; throughPerRun: number; deathsPerRun: number; deathPctPerDelver: number; deathPctSe: number; turnkeyPctOfDeaths: number;
  recallsPerRun: number; sealedOutPerRun: number; sealedOutSe: number; extractPct: number; haltPct: number;
  meanTicks: number; destroyedPctOfWagered: number; valueDestroyedPerRun: number; freshTablePerRun: number; freshBudgetPerRun: number;
  potionsDrunkPerRun: number; potionsLostPerRun: number; mendsPerRun: number; healedPerRun: number;
  replaysOk: number; resumeOk: boolean | null; msPerRun: number;
  causes: Record<C.Killer, number>;
  deathsBySkill: Record<string, number>;
  thinShare: { n: number; wagerPct: number; prizePct: number; deathPct: number; fullDeathPct: number } | null;
}
export function summarize(sc: Scenario, runs: RunStats[], resumeOk: boolean | null): Summary {
  const n = runs.length || 1, sum = (f: (r: RunStats) => number): number => runs.reduce((a, r) => a + f(r), 0);
  const pct = (x: number, of: number): number => (of ? Math.round((1000 * x) / of) / 10 : 0);
  const per = (x: number): number => Math.round((100 * x) / n) / 100;
  const deathsBySkill: Record<string, number> = {};
  for (const r of runs) for (const k in r.deathsBySkill) deathsBySkill[k] = (deathsBySkill[k] ?? 0) + r.deathsBySkill[k];
  const causes: Record<C.Killer, number> = { forgotten: 0, shade: 0, gaoler: 0, turnkey: 0 };
  for (const r of runs) for (const k of Object.keys(causes) as C.Killer[]) causes[k] += r.causes[k];
  const tn = sum((r) => r.thin.n), tw = sum((r) => r.thin.wagered), fw = sum((r) => r.full.wagered), tp = sum((r) => r.thin.prizes), fp = sum((r) => r.full.prizes);
  const thinShare = tn ? { n: tn, wagerPct: pct(tw, tw + fw), prizePct: pct(tp, tp + fp), deathPct: pct(sum((r) => r.thin.deaths), tn), fullDeathPct: pct(sum((r) => r.full.deaths), sum((r) => r.full.n)) } : null;
  const deaths = sum((r) => r.deaths);
  // one standard error of a per-run count across the runs: the runs are independent, the delvers inside one are not
  const seOf = (f: (r: RunStats) => number): number => { const mu = sum(f) / n; return runs.length > 1 ? Math.sqrt(sum((r) => (f(r) - mu) ** 2) / (n * (n - 1))) : 0; };
  const se = seOf((r) => r.deaths);
  return {
    scenario: sc.name, title: sc.title, runs: runs.length, delvers: sc.delvers, danger: sc.danger ?? DANGER,
    bossKillPct: pct(sum((r) => (r.bossKilled ? 1 : 0)), n),
    bossSeconds: Math.round((10 * sum((r) => r.bossTicks)) / (60 * Math.max(1, sum((r) => (r.bossTicks ? 1 : 0))))) / 10,
    plateSeconds: Math.round((10 * sum((r) => r.plateAt)) / (60 * Math.max(1, sum((r) => (r.plateAt ? 1 : 0))))) / 10,
    firstDeadPct: pct(sum((r) => (r.firstDead ? 1 : 0)), n), lastDeadPct: pct(sum((r) => (r.lastFate === "dead" ? 1 : 0)), n),
    alonePct: pct(sum((r) => (r.alone ? 1 : 0)), n), aloneWonPct: pct(sum((r) => (r.alone && r.lastFate === "extracted" ? 1 : 0)), n), throughPerRun: per(sum((r) => r.through)), deathsPerRun: per(deaths), deathPctPerDelver: pct(deaths, n * sc.delvers), deathPctSe: Math.round((1000 * se) / sc.delvers) / 10,
    turnkeyPctOfDeaths: pct(causes.turnkey, deaths),
    recallsPerRun: per(sum((r) => r.recalls)), sealedOutPerRun: per(sum((r) => r.sealedOut)), sealedOutSe: Math.round(100 * seOf((r) => r.sealedOut)) / 100, extractPct: pct(sum((r) => r.extracts), n * sc.delvers), haltPct: pct(sum((r) => (r.reason === "halt" ? 1 : 0)), n),
    meanTicks: Math.round(sum((r) => r.ticks) / n), destroyedPctOfWagered: pct(sum((r) => r.valueDestroyed), sum((r) => r.valueWagered)), valueDestroyedPerRun: per(sum((r) => r.valueDestroyed)),
    freshTablePerRun: per(sum((r) => r.freshTable)), freshBudgetPerRun: per(sum((r) => r.freshBudget)),
    potionsDrunkPerRun: per(sum((r) => r.potionsDrunk)), potionsLostPerRun: per(sum((r) => r.potionsLost)),
    mendsPerRun: per(sum((r) => r.mends)), healedPerRun: per(sum((r) => r.healed)), replaysOk: sum((r) => (r.replayOk ? 1 : 0)), resumeOk, msPerRun: Math.round(sum((r) => r.simMs) / n),
    causes, deathsBySkill, thinShare,
  };
}
export function runScenario(sc: Scenario, runs: number, onRun?: (st: RunStats) => void): { runs: RunStats[]; summary: Summary } {
  const out: RunStats[] = [];
  let pool: C.Item[] = [];
  let resumeOk: boolean | null = null;
  for (let i = 0; i < runs; i++) {
    const r = playRun(sc, i, pool, i === 0 ? 1800 : 0);
    pool = r.result.poolOut;
    if (i === 0 && r.snap) resumeOk = resumeCheck(r.log, r.snap, 1800);
    out.push(r.stats);
    if (onRun) onRun(r.stats);
  }
  return { runs: out, summary: summarize(sc, out, resumeOk) };
}
