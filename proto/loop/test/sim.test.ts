import { test } from "node:test";
import assert from "node:assert/strict";
import { isqrt, sin, cos, toward, towardTurned, rotate, TURN, Q14, div, len, px, pps, TILE } from "../src/fixed.ts";
import { Rng, seedFrom, hashInts } from "../src/rng.ts";
import { genWorld, reachable, mapDigest, onPlate, pastDoor, pastWake, tileAt, T_FLOOR, T_WALL, MW, MH } from "../src/world.ts";
import { createRun, step, stateHash, snapshot, restore, settle, freshKit, IDLE, type RunConfig, type RunState, type Input, type Enemy, type SettleOpts } from "../src/sim.ts";
import { Recorder, replay, LOG_VERSION, type InputLog } from "../src/log.ts";
import { SCENARIOS, squadFor, playRun, resumeCheck, roomsFor } from "../src/bench.ts";
import * as C from "../src/content.ts";

const DIRS: [-1 | 0 | 1, -1 | 0 | 1][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

test("fixed: isqrt is the exact floor and the sine table keeps its symmetries", () => {
  for (const n of [0, 1, 2, 3, 4, 15, 16, 17, 999999, 2 ** 40 + 12345, 2 ** 52 - 1]) {
    const r = isqrt(n);
    assert.ok(r * r <= n && (r + 1) * (r + 1) > n, `isqrt(${n})`);
  }
  assert.equal(sin(0), 0); assert.equal(sin(TURN / 4), Q14); assert.equal(cos(0), Q14); assert.equal(sin(TURN / 2), 0);
  for (let a = 0; a < TURN; a += 7) {
    assert.equal(sin(a) + sin(a + TURN / 2), 0);
    assert.equal(cos(a), sin(a + TURN / 4));
    const s2 = sin(a) * sin(a) + cos(a) * cos(a);
    assert.ok(Math.abs(s2 - Q14 * Q14) < 2 * Q14 + 2, `unit circle at ${a}`);
  }
  const [vx, vy] = toward(300, -400, 1000);
  assert.ok(Math.abs(len(vx, vy) - 1000) <= 2);
  // a short vector keeps its length and its angle: the root of (1, 1) is 1, and a diagonal step measured by it is 41 % too long
  for (const [dx, dy] of DIRS) {
    const [ux, uy] = toward(dx, dy, 307);
    assert.ok(Math.abs(ux * ux + uy * uy - 307 * 307) <= 2 * 307, `toward(${dx}, ${dy}) covers ${Math.hypot(ux, uy).toFixed(1)}, not 307`);
  }
  assert.deepEqual(toward(1, 1, 307), [217, 217]);
  for (const face of [1, -1]) {
    const fan = [-2, -1, 0, 1, 2].map((i) => towardTurned(face, 0, i * 20, 1000));
    assert.ok(fan.every(([fx, fy]) => fx * face > 900 && Math.abs(len(fx, fy) - 1000) <= 2), "a unit vector turned a few degrees still points where it did");
    assert.equal(new Set(fan.map((v) => v.join())).size, 5);
  }
  const [rx, ry] = rotate(10000, 0, TURN / 4);
  assert.ok(Math.abs(rx) <= 1 && Math.abs(ry - 10000) <= 1);
  assert.equal(div(-7, 2), -3); assert.equal(div(7, 2), 3);
});

test("rng: a stream is reproducible and below(n) stays in range", () => {
  const a = new Rng(42), b = new Rng(42);
  for (let i = 0; i < 1000; i++) { const x = a.below(97); assert.equal(x, b.below(97)); assert.ok(x >= 0 && x < 97); }
  assert.notEqual(new Rng(1).next(), new Rng(2).next());
  assert.deepEqual(seedFrom(5), seedFrom(5));
});

test("world: every seed yields a dungeon where the hall reaches the plate, and the door alone stands before the Turnkey", () => {
  for (let seed = 0; seed < 60; seed++) {
    const w = genWorld(hashInts(0x77, seed));
    const D = w.door, r4 = w.rooms[4], br = w.rooms[5];
    assert.equal(w.rooms.length, 6);
    assert.equal(D.x, br.x - 2); assert.equal(D.y0, r4.cy - 1); assert.equal(D.y1, r4.cy + 1);
    for (let ty = D.y0; ty <= D.y1; ty++) assert.equal(tileAt(w, D.x, ty), T_FLOOR, `seed ${seed}: the door stands on floor`);
    assert.equal(tileAt(w, D.x, D.y0 - 1), T_WALL); assert.equal(tileAt(w, D.x, D.y1 + 1), T_WALL);   // the corridor's only tiles at that column
    assert.ok(reachable(w, [w.rooms[0].cx, w.rooms[0].cy], [D.x - 1, r4.cy]), `seed ${seed}: the plate is unreachable`);
    assert.ok(reachable(w, [D.x + 1, r4.cy], [br.cx, br.cy]), `seed ${seed}: the Turnkey is unreachable from the door`);
    assert.ok(onPlate(w, ...D.plateCentre));
    assert.ok(!onPlate(w, D.plate.x1, D.plateCentre[1]) && !onPlate(w, D.plate.x0 - 1, D.plateCentre[1]));
    assert.deepEqual(w.route[w.plateIndex], D.plateCentre);
    const [ix, iy] = w.route[w.plateIndex + 1];
    assert.ok(pastDoor(w, ix, C.DELVER.hw) && !pastWake(w, ix, iy), "the first waypoint inside is past the door and short of the threshold");
    assert.ok(pastWake(w, ...w.route[w.route.length - 1]));
  }
});

// Two of the slice's own dungeons, read out of proto/visual/index.html through its __oub.mapdump() hook.
const SLICE = [
  { seed: 0x0b11e77e, rooms: [[4, 27, 9, 7, 8, 30], [18, 20, 11, 9, 23, 24], [34, 21, 13, 9, 40, 25], [53, 20, 11, 11, 58, 25], [70, 20, 13, 9, 76, 24], [88, 20, 21, 15, 98, 27]], door: [86, 23, 25], plate: [1344, 368, 32, 48], boss: [1576, 440], floor: 882, wall: 310, digest: 4057461311 },
  { seed: 0x89e1e8c5, rooms: [[4, 27, 9, 7, 8, 30], [18, 32, 11, 9, 23, 36], [33, 30, 13, 9, 39, 34], [51, 23, 11, 11, 56, 28], [66, 31, 13, 9, 72, 35], [83, 22, 21, 15, 93, 29]], door: [81, 34, 36], plate: [1264, 544, 32, 48], boss: [1496, 472], floor: 917, wall: 318, digest: 431514616 },
];
test("world: the same seed gives the slice's dungeon tile for tile, door and plate included", () => {
  for (const f of SLICE) {
    const w = genWorld(f.seed), p = w.door.plate;
    assert.deepEqual(w.rooms.map((r) => [r.x, r.y, r.w, r.h, r.cx, r.cy]), f.rooms);
    assert.deepEqual([w.door.x, w.door.y0, w.door.y1], f.door);
    assert.deepEqual([p.x0 / 256, p.y0 / 256, (p.x1 - p.x0) / 256, (p.y1 - p.y0) / 256], f.plate);
    assert.equal(w.tiles.reduce((a, v) => a + (v === T_FLOOR ? 1 : 0), 0), f.floor);
    assert.equal(w.tiles.reduce((a, v) => a + (v === T_WALL ? 1 : 0), 0), f.wall);
    assert.equal(mapDigest(w), f.digest, "every one of the 7,680 tiles");
    const s = createRun({ seed: { ...seedFrom(1), dungeon: f.seed }, delvers: [{ name: "a", wager: freshKit(0, new Rng(1)) }] });
    assert.deepEqual([s.boss.x / 256, s.boss.y / 256], f.boss);
  }
});

function party(seedN: number, n = 4, extra: Partial<RunConfig> = {}): RunConfig {
  const rng = new Rng(seedN);
  const delvers = [];
  for (let i = 0; i < n; i++) delvers.push({ name: "T" + i, wager: freshKit((i % 3) as C.SkillId, rng), potions: 2 });
  return { seed: seedFrom(seedN), delvers, hardTicks: 6000, ...extra };
}
const idle = (n: number): Input[] => Array.from({ length: n }, () => IDLE);
const hold = (o: Partial<Input>): Input => ({ ...IDLE, ...o });
/** An empty dungeon: no packs, so a test can place exactly the enemies it wants. */
function empty(seedN: number, n = 1, extra: Partial<RunConfig> = {}): RunState { return createRun(party(seedN, n, { packScale: 0, ...extra })); }
function place(s: RunState, kind: C.EnemyKind, x: number, y: number, over: Partial<Enemy> = {}): Enemy {
  const D = C.ENEMY[kind];
  const e: Enemy = { id: s.nextId++, kind, x, y, hp: D.hp, maxhp: D.hp, awake: true, cd: 1, dir: 1, face: 1, flash: 0, ph: 0, ...over };
  s.enemies.push(e);
  return e;
}
function toPlate(s: RunState, ids: number[]): void { const [x, y] = s.world.door.plateCentre; for (const i of ids) { s.delvers[i].x = x; s.delvers[i].y = y; } }

test("determinism: the same seed and inputs give the same hash, and a different seed does not", () => {
  const cfg = party(1);
  const a = createRun(cfg), b = createRun(cfg);
  const sa = squadFor(SCENARIOS.party4, cfg, 1), sb = squadFor(SCENARIOS.party4, cfg, 1);
  for (let t = 0; t < 900; t++) { step(a, sa.inputs(a)); step(b, sb.inputs(b)); }
  assert.equal(stateHash(a), stateHash(b));
  const c = createRun(party(2));
  const sc = squadFor(SCENARIOS.party4, c.cfg, 2);
  for (let t = 0; t < 900; t++) step(c, sc.inputs(c));
  assert.notEqual(stateHash(a), stateHash(c));
});

test("replay: a whole run replays from its log to the same hash, checkpoints included", () => {
  const r = playRun(SCENARIOS.party4, 3, [], 600);
  assert.ok(r.log.end, "the run ended");
  assert.ok(r.log.frames.length > 100, "inputs were logged");
  assert.ok(r.stats.replayOk, "replay matched");
  const rp = replay(r.log);
  assert.equal(rp.hash, r.log.end!.hash);
  // tamper with the inputs from a third of the way in and the replay must diverge
  const tampered = JSON.parse(JSON.stringify(r.log));
  const from = tampered.frames[Math.floor(tampered.frames.length / 3)].t;
  for (const f of tampered.frames) if (f.t >= from) f.i.fire = !f.i.fire;
  const bad = replay(tampered);
  assert.equal(bad.ok, false);
  assert.ok(bad.divergedAt !== null && bad.divergedAt >= from);
  assert.throws(() => replay({ ...r.log, v: 2 as unknown as typeof LOG_VERSION }), /version/, "a log from the older rules is refused, not replayed wrong");
});

test("replay: a log is judged on every claim it makes, and one that makes none is not a match", () => {
  const r = playRun(SCENARIOS.party4, 7, [], 600);
  const copy = (): InputLog => JSON.parse(JSON.stringify(r.log));
  const full = replay(r.log);
  assert.ok(full.ok); assert.equal(full.compared, r.log.checkpoints.length + 1, "every checkpoint and the end");
  assert.ok(r.log.checkpoints.length >= 3, `${r.log.checkpoints.length} checkpoints`);
  // cut short and stamped with the hash of the tick it was cut at: the run is still playing there
  const cut = copy(), at = cut.checkpoints[1];
  cut.frames = cut.frames.filter((f) => f.t <= at.t); cut.checkpoints = cut.checkpoints.slice(0, 2); cut.end = { tick: at.t, hash: at.h, reason: r.log.end!.reason };
  const c = replay(cut);
  assert.equal(c.ok, false, "a truncated log does not match"); assert.equal(c.state.phase, "play"); assert.equal(c.divergedAt, at.t);
  const ragged = copy(); ragged.end = { tick: at.t, hash: at.h, reason: r.log.end!.reason };
  assert.throws(() => replay(ragged), /past its end/, "frames after the end are not a recorder's log");
  // the reason is part of the end
  const why = copy(); why.end!.reason = why.end!.reason === "wiped" ? "cleared" : "wiped";
  assert.equal(replay(why).ok, false, "the same hash under another reason does not match");
  // nothing compared is nothing shown
  const bare = copy(); bare.end = null; bare.checkpoints = [];
  const b = replay(bare);
  assert.equal(b.ok, false); assert.equal(b.compared, 0); assert.equal(b.divergedAt, null, "it did not diverge: it claimed nothing");
  assert.equal(replay({ v: LOG_VERSION, cfg: r.log.cfg, frames: [], checkpoints: [], end: null }).ok, false, "the empty log");
  // the name is the only identity a result carries: the same run under swapped names is another run
  const named = copy(); [named.cfg.delvers[0].name, named.cfg.delvers[1].name] = [named.cfg.delvers[1].name, named.cfg.delvers[0].name];
  assert.equal(replay(named).ok, false);
  // a log out of a recorder's form is refused before a tick is spent on it
  const swap = copy(); [swap.checkpoints[0], swap.checkpoints[1]] = [swap.checkpoints[1], swap.checkpoints[0]];
  assert.throws(() => replay(swap), /checkpoint 1/);
  const zero = copy(); zero.checkpoints.unshift({ t: 0, h: "00" });
  assert.throws(() => replay(zero), /checkpoint 0/);
  const who = copy(); who.frames.push({ t: who.end!.tick, d: 99, i: IDLE });
  assert.throws(() => replay(who), /delver from 0 to 3/);
  const late = copy(); late.frames.push({ ...late.frames[0] });
  assert.throws(() => replay(late), /out of order/);
  const twice = copy(); twice.frames.splice(1, 0, { ...twice.frames[0] });
  assert.throws(() => replay(twice), /out of order/, "one frame a delver a tick");
  const holed = copy(); delete (holed.frames as unknown[])[2];
  assert.throws(() => replay(holed), /frame 2/);
  assert.throws(() => replay({ ...copy(), end: { tick: 0, hash: "", reason: "" } }), /end/);
});

test("resume: a run killed at tick 600 and restored from its snapshot ends on the same hash", () => {
  const r = playRun(SCENARIOS.party4, 4, [], 600);
  assert.ok(r.snap, "snapshot taken");
  assert.ok(resumeCheck(r.log, r.snap!, 600));
  const s = restore(r.snap!);
  assert.equal(s.tick, 600);
  assert.equal(stateHash(s), stateHash(restore(snapshot(s))));
});

test("resume: a snapshot taken with the door open, and one in the middle of the Turnkey's fight, both end on the same hash", () => {
  const first = playRun(SCENARIOS.party4, 7, []);
  assert.ok(first.stats.plateAt > 0 && first.stats.wakeAt > first.stats.plateAt && first.stats.bossTicks > 400, `plate ${first.stats.plateAt}, wake ${first.stats.wakeAt}, fight ${first.stats.bossTicks}`);
  for (const at of [first.stats.plateAt + 5, first.stats.wakeAt + 300]) {
    const r = playRun(SCENARIOS.party4, 7, [], at);
    assert.equal(r.log.end!.hash, first.log.end!.hash, "the same run");
    const s = restore(r.snap!);
    assert.equal(s.tick, at);
    if (at === first.stats.plateAt + 5) assert.equal(s.door.phase, "open"); else assert.ok(s.boss.awake && s.boss.hp < s.boss.maxhp && s.bullets.length > 0);
    assert.ok(resumeCheck(r.log, r.snap!, at), `resumed from tick ${at}`);
  }
});

test("integers: garbage inputs never put a non-integer into the state or a delver off the map", () => {
  const cfg = party(9, 3);
  const s = createRun(cfg);
  const rng = new Rng(3);
  const junk = [NaN, Infinity, -Infinity, 0.25, 1e300, -1e300, null, undefined] as unknown[];
  for (let t = 0; t < 2000 && s.phase === "play"; t++) {
    const inputs = cfg.delvers.map((): Input => ({
      mx: (rng.below(3) - 1) as -1 | 0 | 1, my: (rng.below(3) - 1) as -1 | 0 | 1, aim: true,
      ax: rng.below(10) === 0 ? (junk[rng.below(junk.length)] as number) : rng.below(MW * TILE), ay: rng.below(10) === 0 ? (junk[rng.below(junk.length)] as number) : rng.below(MH * TILE),
      fire: true, skill: rng.below(8) === 0, recall: rng.below(40) === 0, drink: rng.below(3) === 0,
    }));
    step(s, inputs);
    if (t % 50 === 0) stateHash(s);
    for (const d of s.delvers) assert.ok(d.x >= 0 && d.y >= 0 && d.x < MW * TILE && d.y < MH * TILE);
  }
  stateHash(s);
});

test("settlement: every wagered item of the dead is burned or pooled exactly once; prizes go only to qualified finishers", () => {
  const s = createRun(party(11, 4));
  for (let t = 0; t < 10; t++) step(s, idle(4));
  // hand-build an ending: 0 extracted and strong, 1 extracted and weak, 2 dead to a Shade, 3 recalled with loot left behind
  s.delvers[0].status = "extracted"; s.delvers[0].dealt = 5000; s.delvers[0].carried = [{ id: "ring2", dur: 50 }];
  s.delvers[1].status = "extracted"; s.delvers[1].dealt = 100;
  s.delvers[2].status = "dead"; s.delvers[2].fate = ["burn", "pool", "burn", "", "pool"]; s.delvers[2].cause = "shade"; s.delvers[2].drank = 1; s.delvers[2].potions = 1;
  s.delvers[3].status = "recalled"; s.delvers[3].potionsLeft = 2; s.leftBehind.push({ id: "wand2", dur: 40 });
  s.boss.dead = true; s.phase = "ended"; s.reason = "cleared";
  const poolIn = [{ id: "robe3", dur: 33 }];
  const r = settle(s, { poolIn, settleBlock: 1, fresh: { mode: "table" } });
  assert.equal(r.deaths, 1); assert.equal(r.extracts, 2); assert.equal(r.recalls, 1); assert.equal(r.sealedOut, 0);
  assert.deepEqual(r.causes, { forgotten: 0, shade: 1, gaoler: 0, turnkey: 0 });
  const dead = r.delvers[2];
  assert.equal(dead.cause, "shade");
  assert.deepEqual(dead.wager.map((w) => w.fate), ["burn", "pool", "burn", "pool"]);
  assert.deepEqual(dead.potions, { brought: 2, drunk: 1, kept: 0, lost: 1, left: 0 }, "the pouch dies with its owner");
  assert.deepEqual(r.delvers[3].potions, { brought: 2, drunk: 0, kept: 2, lost: 0, left: 2 });
  assert.equal(r.potionsBrought, 8); assert.equal(r.potionsDrunk, 1); assert.equal(r.potionsLost, 1);
  assert.equal(r.valueDestroyed, 120 * 2); assert.equal(r.valueRecycled, 120 * 2);
  assert.equal(r.valueWagered, 4 * 480, "potions are no part of the value wagered");
  assert.equal(r.poolOut.length, 2, "the dead's pooled items wait for a later run");
  assert.equal(r.finishers, 2);
  assert.equal(r.qualified, 1, "the weak finisher is under the bar");
  assert.equal(r.bar, 2500, "half the upper-median finisher: contributions 100 and 5000");
  assert.equal(r.freshItems, 7, "a key, a tier 3, two tier 2 and three potions");
  assert.equal(r.freshValue, 1290 + 1290 + 390 + 390 + 3 * 15);
  assert.equal(r.prizes, 7 + 1 + 1);
  assert.equal(r.awarded, 9);
  assert.equal(r.delvers[0].awarded.length, 9);
  assert.equal(r.delvers[0].awarded.filter((it) => it.id === "potion").length, 3);
  assert.equal(r.delvers[1].awarded.length, 0);
  assert.deepEqual(r.delvers[0].vaulted, [{ id: "ring2", dur: 50 }]);
  assert.equal(r.delvers[0].wager[0].item.dur, s.delvers[0].wager[0]!.dur - C.WEAR_PER_RUN);
  // under a budget of half the value destroyed (120), only the potions fit
  const b = settle(s, { poolIn, settleBlock: 1, fresh: { mode: "budget", value: 120 } });
  assert.equal(b.freshValue, 45); assert.equal(b.freshItems, 3);
  // what a settlement is given is checked: a budget that is not a number must not mint the whole table
  assert.equal(settle(s, { poolIn, settleBlock: 1, fresh: { mode: "budget", value: 0 } }).freshValue, 0);
  for (const bad of [{ fresh: { mode: "budget", value: NaN } }, { fresh: { mode: "budget" } }, { fresh: { mode: "budget", value: -1 } }, { fresh: { mode: "budget", value: 0.5 } }, { fresh: { mode: "all" } }, { fresh: null },
    { settleBlock: 1.5 }, { settleBlock: undefined }, { settleBlock: -1 }, { poolIn: null }, { poolIn: [{ id: "constructor", dur: 1 }] }, { poolIn: [{ id: "potion", dur: 100 }] }, { poolIn: [{ id: "robe3", dur: 33.5 }] }, { poolIn: [null] }]) {
    assert.throws(() => settle(s, { poolIn, settleBlock: 1, fresh: { mode: "table" }, ...bad } as unknown as SettleOpts), /^Error: settle: /, JSON.stringify(bad));
  }
  // nobody extracted: the gear carries over, the potions do not
  for (const i of [0, 1]) { s.delvers[i].status = "dead"; s.delvers[i].fate = ["burn", "burn", "burn", "", "burn"]; }
  const n = settle(s, { poolIn, settleBlock: 1, fresh: { mode: "table" } });
  assert.equal(n.awarded, 0);
  assert.equal(n.poolOut.length, 2 + 4 + 1 + 1);
  assert.ok(n.poolOut.every((it) => it.id !== "potion"), "the pool holds gear, never consumables");
});

test("config: a run is a frozen copy of its config, the config is in the hash, and a bad config is refused", () => {
  const cfg = party(21, 2);
  const a = createRun(cfg);
  cfg.danger = 999; cfg.seed.secret[0] ^= 1; cfg.delvers[0].wager[0] = null;   // the caller's object, after the fact
  const b = createRun(party(21, 2));
  for (let t = 0; t < 300; t++) { step(a, idle(2)); step(b, idle(2)); }
  assert.equal(stateHash(a), stateHash(b), "mutating the caller's config never reaches a live run");
  assert.throws(() => { (a.cfg as { danger?: number }).danger = 5; }, "the run's config is frozen");
  for (const dial of [{ danger: 400 }, { plateTicks: 60 }, { openTicks: 60 }, { bossHp: 1000 }, { packScale: 50 }, { hardTicks: 99 }]) {
    assert.notEqual(stateHash(createRun(party(21, 2, dial))), stateHash(createRun(party(21, 2))), `a run that differs only in ${Object.keys(dial)[0]} hashes differently at tick 0`);
  }
  for (const bad of [{ danger: 0.5 }, { hardTicks: Infinity }, { bossHp: NaN }, { packScale: "300" as unknown as number }, { plateTicks: 0 }, { openTicks: -1 },
    { bossHp: 2 ** 52 }, { packScale: 1e9 }, { danger: -1 }, { hardTicks: 1e12 }]) assert.throws(() => createRun(party(21, 2, bad)), JSON.stringify(bad));
  assert.throws(() => createRun({ ...party(21, 2), seed: { ...seedFrom(21), dungeon: -1 } }), "a seed word is a uint32");
  assert.throws(() => createRun(party(21, 256)), /delvers/, "a shard has a size");
  assert.throws(() => createRun({ ...party(21, 2), delvers: [{ name: "x", wager: [{ id: "constructor", dur: 50 }, null, null, null, null] }] }), /unknown item/, "an item id is looked up among the items, not on the object's prototype");
  assert.throws(() => createRun({ ...party(21, 2), delvers: [{ name: "x", wager: [{ id: "wand1", dur: 101 }, null, null, null, null] }] }));
  assert.throws(() => createRun({ ...party(21, 2), seed: { ...seedFrom(21), secret: [1.5] } }));
  assert.throws(() => createRun({ ...party(21, 2), delvers: [{ name: "x", wager: [null, null, null, null, { id: "wand1", dur: 50 }] }] }), "an item in the wrong slot");
  assert.throws(() => createRun({ ...party(21, 2), delvers: [{ name: "x", wager: [null, null, null, null, { id: "slip1", dur: 90 }] }] }), /nothing fettered/, "the skill alone is not a wager: the slice's gate lets nothing in with nothing fettered");
  assert.throws(() => createRun({ ...party(21, 2), delvers: [{ name: "x", wager: freshKit(0, new Rng(1)), potions: 6 }] }), /pouch/);
  assert.throws(() => new Rng(1).below(1 << 21), "below() refuses what it cannot draw exactly");
  // a hole in an array reads as nothing, hashes as zero and comes back from JSON as null: it is refused where it is made
  const noWord = party(21, 2); noWord.seed.secret = [...noWord.seed.secret, 0, 5]; delete (noWord.seed.secret as unknown[])[noWord.seed.secret.length - 2];
  assert.throws(() => createRun(noWord), /seed\.secret\[\d+\]/, "a hole in the secret is not a zero");
  const noDelver = party(21, 3); delete (noDelver.delvers as unknown[])[1];
  assert.throws(() => createRun(noDelver), /delver 1/);
  const noSlot = party(21, 2); delete (noSlot.delvers[0].wager as unknown[])[3];
  assert.throws(() => createRun(noSlot), /slot 3/, "an empty slot is null, as JSON writes it");
  assert.throws(() => createRun({ ...party(21, 2), delvers: [{ name: "x".repeat(65), wager: freshKit(0, new Rng(1)) }] }), /name/, "the name is hashed, so it has a length");
  const swapped = party(21, 2); [swapped.delvers[0].name, swapped.delvers[1].name] = [swapped.delvers[1].name, swapped.delvers[0].name];
  assert.notEqual(stateHash(createRun(swapped)), stateHash(createRun(party(21, 2))), "who is who is in the hash");
});

test("log: the recorder keeps canonical inputs and refuses out-of-order ticks; the replay refuses a stamp before the first tick", () => {
  const cfg = party(22, 2);
  const s = createRun(cfg);
  const rec = new Recorder(cfg);
  const junk = { mx: 1, my: 0, aim: true, ax: NaN, ay: 1e30, fire: true, skill: false, recall: false, drink: false } as unknown as Input;
  for (let t = 0; t < 120; t++) step(s, rec.record(s, [junk, IDLE]));
  assert.equal(rec.log.frames.length, 1, "a NaN aim is canonical after the first frame, so it logs once");
  assert.equal(rec.log.frames[0].i.ax, 0);
  assert.throws(() => rec.record({ ...s, tick: s.tick + 5 }, idle(2)), "a skipped tick is refused");
  cfg.delvers[0].name = "changed";
  assert.equal(rec.log.cfg.delvers[0].name, "T0", "the log holds its own copy of the config");
  const r = playRun(SCENARIOS.party4, 6, []);
  const shifted = JSON.parse(JSON.stringify(r.log));
  shifted.frames[0].t = 0;                                   // no recorder stamps a frame before tick 1
  assert.throws(() => replay(shifted), /frame 0/);
  const noEnd = JSON.parse(JSON.stringify(r.log)); noEnd.end = null;
  assert.equal(replay(noEnd).ok, true, "a log without an end replays to its last checkpoint or frame");
});

test("the slice's numbers: feet, bolts, reload, Sunder, the mobs and the Turnkey's measure", () => {
  assert.equal(C.DELVER.speed, pps(72)); assert.equal(C.DELVER.boltSpeed, pps(188)); assert.equal(C.DELVER.boltLife, 54);
  assert.deepEqual(C.FIRE_TICKS_BY_RING, [16, 14, 12, 10]);
  assert.equal(C.SKILL.sunder.cd, 480); assert.equal(C.SKILL.sunder.mult, 2);
  assert.deepEqual([C.ENEMY.forgotten.hp, C.ENEMY.forgotten.fire, C.ENEMY.forgotten.boltSpeed, C.ENEMY.forgotten.dmg], [400, 63, pps(100), 110]);
  assert.deepEqual([C.ENEMY.shade.hp, C.ENEMY.shade.fire, C.ENEMY.shade.boltSpeed, C.ENEMY.shade.dmg, C.ENEMY.shade.fan], [240, 90, pps(84), 100, 2]);
  assert.deepEqual([C.ENEMY.gaoler.hp, C.ENEMY.gaoler.fire, C.ENEMY.gaoler.boltSpeed, C.ENEMY.gaoler.dmg, C.ENEMY.gaoler.ring], [1700, 138, pps(60), 150, 14]);
  assert.equal(C.WAKE, px(150)); assert.equal(C.REACH, px(190));
  assert.equal(C.PACKS.flat().reduce((a, [, n]) => a + n, 0), 23, "the slice's rooms hold twenty-three");
  assert.equal(createRun(party(1)).enemies.length, 23);
  assert.equal(roomsFor(4), 100, "four delvers meet the slice's rooms exactly");
  assert.equal(C.bossHp(C.BOSS.hp, 4), 36000, "3,600 for four, as the slice measures him");
  assert.equal(C.bossHp(C.BOSS.hp, 1), 19800); assert.equal(C.bossHp(C.BOSS.hp, 3), 30600); assert.equal(C.bossHp(C.BOSS.hp, 20), 122400);
  // a tier-1 ring reloads in 0.22 s, which the slice's float timer makes fourteen ticks
  const s = empty(40);
  const aim = { aim: true, ax: s.delvers[0].x + px(50), ay: s.delvers[0].y, fire: true };
  for (let t = 0; t < 60; t++) step(s, [hold(aim)]);
  assert.equal(s.delvers[0].shots, 5, "ticks 1, 15, 29, 43 and 57");
  // Sunder: five bolts at twice a bolt's damage, then eight seconds
  const k = empty(41, 3);
  step(k, [IDLE, IDLE, hold({ aim: true, ax: k.delvers[2].x + px(50), ay: k.delvers[2].y, skill: true })]);
  const heavy = k.bullets.filter((b) => b.kind === "bolt_heavy");
  assert.equal(heavy.length, 5); assert.ok(heavy.every((b) => b.dmg === 240 && b.life === 51));
  assert.equal(k.delvers[2].scd, 480);
  // with no aim it goes the way the delver faces, still five, fanned about the facing
  for (const face of [1, -1] as const) {
    const u = empty(42, 3); u.delvers[2].face = face;
    step(u, [IDLE, IDLE, hold({ skill: true })]);
    const fan = u.bullets.filter((b) => b.kind === "bolt_heavy");
    assert.equal(fan.length, 5, `facing ${face}`);
    assert.ok(fan.every((b) => b.vx * face > 0 && Math.abs(b.vy) < Math.abs(b.vx)));
    assert.equal(new Set(fan.map((b) => b.vy)).size, 5);
  }
});

test("feet: a delver covers the same ground in every direction, walking or slipping", () => {
  for (const [mx, my] of DIRS) {
    const s = empty(46), d = s.delvers[0], x0 = d.x, y0 = d.y;
    for (let t = 0; t < 20; t++) step(s, [hold({ mx, my })]);
    const walked = Math.hypot(d.x - x0, d.y - y0), want = 20 * C.DELVER.speed;
    assert.ok(Math.abs(walked - want) <= want / 100, `walking (${mx}, ${my}): ${(walked / 256).toFixed(2)} px in 20 ticks, not ${(want / 256).toFixed(2)}`);
    assert.equal(Math.sign(d.x - x0), mx); assert.equal(Math.sign(d.y - y0), my);
    // Slip: the skill is delver 0's; the dash starts the tick after the key
    step(s, [hold({ mx, my, skill: true })]);
    assert.equal(d.dash, C.SKILL.slip.ticks);
    const x1 = d.x, y1 = d.y;
    for (let t = 0; t < 4; t++) step(s, [hold({ mx, my })]);
    const slipped = Math.hypot(d.x - x1, d.y - y1), far = 4 * C.SKILL.slip.speed;
    assert.ok(Math.abs(slipped - far) <= far / 100, `slipping (${mx}, ${my}): ${(slipped / 256).toFixed(2)} px in 4 ticks, not ${(far / 256).toFixed(2)}`);
  }
});

test("potions: a third of max health over two seconds, one at a time, and no regeneration in a fight", () => {
  const s = empty(30);
  const d = s.delvers[0];
  assert.equal(d.potions, 2); assert.equal(d.maxhp, 1000);
  d.hp = 500;
  step(s, [hold({ drink: true })]);
  assert.equal(d.potions, 1); assert.equal(d.drank, 1); assert.equal(d.drink, 119); assert.equal(d.dcd, 165);
  step(s, [hold({ drink: true })]);
  assert.equal(d.potions, 1, "one at a time");
  for (let t = 0; t < 118; t++) step(s, idle(1));
  assert.equal(d.drink, 0);
  assert.equal(d.hp, 500 + 333, "exactly a third, floored, after 120 ticks");
  // not again for forty-five ticks after the last of it
  for (let t = 0; t < 45; t++) step(s, [hold({ drink: true })]);
  assert.equal(s.tick, 165); assert.equal(d.potions, 1); assert.equal(d.dcd, 1);
  step(s, [hold({ drink: true })]);
  assert.equal(d.potions, 0, "the second drink starts 165 ticks after the first");
  step(s, [hold({ drink: true })]);
  assert.equal(d.drank, 2); assert.equal(d.potions, 0, "an empty pouch pours nothing");
  // the regen rule: nothing within four seconds of a bolt fired, half a point a second after
  const r = empty(31), e = r.delvers[0];
  step(r, [hold({ aim: true, ax: e.x + px(50), ay: e.y, fire: true })]);
  assert.equal(e.calmAt, 1);
  e.hp = 500;
  for (let t = 0; t < 240; t++) step(r, idle(1));
  assert.equal(e.hp, 500, "nothing for 240 ticks after the shot");
  for (let t = 0; t < 120; t++) step(r, idle(1));
  assert.equal(e.hp, 510, "then a tenth of a point every twelve ticks: half a point a second");
  // a full pouch leaves a potion on the floor; a potion bag fills a pouch with room
  const b = empty(32, 2, { delvers: [{ name: "full", wager: freshKit(0, new Rng(1)), potions: 5 }, { name: "room", wager: freshKit(0, new Rng(2)), potions: 4 }] });
  b.delvers[1].x = b.delvers[0].x + px(40);
  b.bags.push({ id: b.nextId++, x: b.delvers[0].x, y: b.delvers[0].y, vx: 0, vy: 0, item: null, t: 30 });
  b.bags.push({ id: b.nextId++, x: b.delvers[1].x, y: b.delvers[1].y, vx: 0, vy: 0, item: null, t: 30 });
  step(b, idle(2));
  assert.equal(b.delvers[0].potions, 5); assert.equal(b.delvers[1].potions, 5); assert.equal(b.bags.length, 1);
});

test("potions: a recall brings back only as many as were brought; death takes the pouch", () => {
  const s = empty(33);
  const d = s.delvers[0];
  d.potions = 4;                                            // brought two, found two
  for (let t = 0; t < C.RECALL.ticks; t++) step(s, [hold({ recall: true })]);
  assert.equal(d.status, "recalled"); assert.equal(d.potions, 2); assert.equal(d.potionsLeft, 2);
  const r = settle(s, { poolIn: [], settleBlock: 1, fresh: { mode: "table" } });
  assert.deepEqual(r.delvers[0].potions, { brought: 2, drunk: 0, kept: 2, lost: 0, left: 2 });
  assert.equal(r.reason, "empty");
});

test("the mobs: the Forgotten lead their shots, a Shade fans five, a Gaoler rings fourteen and the last one leaves a potion", () => {
  const s = empty(50);
  const d = s.delvers[0];
  place(s, "forgotten", d.x, d.y - px(40), { cd: 3 });
  for (let t = 0; t < 3; t++) step(s, [hold({ mx: 1 })]);   // walking right as the bolt leaves
  const bone = s.bullets.filter((b) => b.kind === "bone");
  assert.equal(bone.length, 1);
  assert.equal(bone[0].src, "forgotten"); assert.equal(bone[0].dmg, 110);
  assert.ok(bone[0].vx > 0 && bone[0].vy > 0, "aimed ahead of the delver, not at it");
  assert.ok(Math.abs(len(bone[0].vx, bone[0].vy) - pps(100)) <= 2);
  // standing still, the same shot goes straight down
  const still = empty(50);
  place(still, "forgotten", still.delvers[0].x, still.delvers[0].y - px(40));
  step(still, idle(1));
  assert.equal(still.bullets[0].vx, 0);
  const f = empty(51);
  place(f, "shade", f.delvers[0].x, f.delvers[0].y - px(40));
  step(f, idle(1));
  const fan = f.bullets.filter((b) => b.kind === "purple");
  assert.equal(fan.length, 5); assert.ok(fan.every((b) => b.dmg === 100 && b.src === "shade"));
  assert.equal(new Set(fan.map((b) => b.vx)).size, 5, "five different directions");
  const g = empty(52);
  const first = place(g, "gaoler", g.delvers[0].x, g.delvers[0].y - px(40));
  const last = place(g, "gaoler", g.delvers[0].x + px(30), g.delvers[0].y - px(40), { cd: 500 });
  step(g, idle(1));
  const ring = g.bullets.filter((b) => b.kind === "red");
  assert.equal(ring.length, 14); assert.ok(ring.every((b) => b.dmg === 150 && b.src === "gaoler"));
  // kill both: only the last Gaoler is sure to leave a potion
  first.hp = 1; last.hp = 1; g.bullets = [];
  const at = (e: Enemy): Input => hold({ aim: true, ax: e.x, ay: e.y - C.ENEMY.gaoler.shotY, fire: true });
  for (let t = 0; t < 40 && g.enemies.includes(first); t++) step(g, [at(first)]);
  assert.ok(!g.enemies.includes(first) && g.enemies.includes(last));
  const before = g.bags.filter((b) => b.item === null).length;
  for (let t = 0; t < 40 && g.enemies.includes(last); t++) step(g, [at(last)]);
  assert.equal(g.enemies.length, 0);
  assert.ok(g.bags.filter((b) => b.item === null).length > before, "the last Gaoler always leaves a potion");
});

test("the plate: three seconds on it, whoever is on it goes through, the rest recall, and the Turnkey is measured to the head-count", () => {
  const s = empty(60, 4);
  const [a, b, c, out] = s.delvers;
  c.potions = 5;                                            // c brought two and found three
  toPlate(s, [0, 1]);
  for (let t = 0; t < 100; t++) step(s, idle(4));
  assert.equal(s.door.t, 100); assert.equal(s.door.n, 2); assert.equal(s.door.phase, "shut");
  // stepping off resets the clock: both walk left off the plate
  for (let t = 0; t < 30; t++) step(s, [hold({ mx: -1 }), hold({ mx: -1 }), IDLE, IDLE]);
  assert.ok(!onPlate(s.world, a.x, a.y)); assert.equal(s.door.t, 0); assert.equal(s.door.n, 0);
  toPlate(s, [0, 1, 2]);
  for (let t = 0; t < C.DOOR.plateTicks - 1; t++) step(s, idle(4));
  assert.equal(s.door.phase, "shut"); assert.equal(s.door.t, 179);
  // no recall trick on the way in: c holds recall as the plate fires
  step(s, [IDLE, IDLE, hold({ recall: true }), IDLE]);
  assert.equal(s.door.phase, "open"); assert.equal(s.door.n, 3);
  assert.ok(a.through && b.through && c.through);
  assert.equal(out.status, "recalled"); assert.ok(out.sealedOut, "the one not on the plate is recalled with the wager and no loot");
  assert.equal(s.boss.maxhp, C.bossHp(C.BOSS.hp, 3)); assert.equal(s.boss.hp, 30600);
  assert.ok(!s.boss.awake);
  // a walks through and stops short of the threshold; b and c stand still, and are pulled in when the three seconds are up
  let ticks = 0;
  while (s.door.phase === "open" && ticks < 400) { step(s, [ticks < 40 ? hold({ mx: 1 }) : IDLE, IDLE, hold({ recall: true }), IDLE]); ticks++; }
  assert.equal(ticks, C.DOOR.openTicks, "the door waits three seconds for those who went through, no longer");
  assert.ok(pastDoor(s.world, a.x, C.DELVER.hw) && !pastWake(s.world, a.x, a.y), "a walked through on its own feet");
  assert.equal(s.door.phase, "sealed"); assert.equal(s.door.n, 3);
  for (const d of [a, b, c]) { assert.ok(pastDoor(s.world, d.x, C.DELVER.hw), `${d.name} is inside`); assert.equal(d.status, "in"); }
  assert.equal(c.recall, 0, "no recall once through the door");
  // the Turnkey sleeps until one of them crosses his threshold
  assert.ok(!s.boss.awake);
  a.x = s.world.wake.x + px(2); a.y = s.world.rooms[5].cy * TILE;
  step(s, idle(4));
  assert.ok(s.boss.awake);
  const r = settle(s, { poolIn: [], settleBlock: 1, fresh: { mode: "table" } });
  assert.equal(r.sealedOut, 1); assert.equal(r.recalls, 0); assert.equal(r.through, 3);
});

test("the plate: the door seals as soon as everyone who went through is past it, and measures the Turnkey to who is inside", () => {
  const s = empty(61, 2);
  toPlate(s, [0, 1]);
  for (let t = 0; t < C.DOOR.plateTicks; t++) step(s, idle(2));
  assert.equal(s.door.phase, "open"); assert.equal(s.boss.maxhp, C.bossHp(C.BOSS.hp, 2));
  s.delvers[1].hp = 0; s.delvers[1].status = "dead";        // one falls in the doorway
  let ticks = 0;
  while (s.door.phase === "open" && ticks < 400) { step(s, [hold({ mx: 1 }), IDLE]); ticks++; }
  assert.ok(ticks < 60, `sealed after ${ticks} ticks, as soon as the one left was through`);
  assert.equal(s.door.n, 1); assert.equal(s.boss.maxhp, C.bossHp(C.BOSS.hp, 1));
  // sealed for good: nothing walks back out
  for (let t = 0; t < 120; t++) step(s, [hold({ mx: -1 }), IDLE]);
  assert.ok(pastDoor(s.world, s.delvers[0].x, C.DELVER.hw));
});

test("the Roll: a death records who fired the bolt, and the result names the killer", () => {
  const s = empty(70);
  const d = s.delvers[0];
  d.hp = 50; d.carried = [{ id: "ring2", dur: 44 }];
  place(s, "shade", d.x, d.y - px(30));
  for (let t = 0; t < 120 && d.status === "in"; t++) step(s, idle(1));
  assert.equal(d.status, "dead"); assert.equal(d.cause, "shade");
  assert.equal(s.phase, "ended"); assert.equal(s.reason, "wiped");
  assert.ok(s.bags.some((b) => b.item?.id === "ring2"), "what was carried stays where it fell");
  const r = settle(s, { poolIn: [], settleBlock: 1, fresh: { mode: "table" } });
  assert.equal(r.delvers[0].cause, "shade"); assert.equal(r.causes.shade, 1);
  assert.equal(C.KILLER_NAMES[r.delvers[0].cause as C.Killer], "a Shade");
  assert.equal(r.delvers[0].potions.lost, 2);
  assert.equal(r.valueDestroyed + r.valueRecycled, 480);
});

test("a shard: bots reach the plate, go through together and wake the Turnkey measured to them", () => {
  const r = playRun(SCENARIOS.party4, 5, []);
  assert.ok(r.result.through >= 1, `through ${r.result.through}, ${r.state.reason}`);
  assert.equal(r.state.door.phase, "sealed");
  assert.ok(r.state.boss.awake || r.state.reason === "wiped");
  assert.equal(r.state.boss.maxhp, C.bossHp(C.BOSS.hp, r.state.door.n));
  assert.equal(r.result.deaths + r.result.extracts + r.result.sealedOut + r.result.recalls + r.result.halted, 4, "every delver has exactly one fate");
});
export {};
