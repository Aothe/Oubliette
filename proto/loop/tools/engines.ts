#!/usr/bin/env node --experimental-strip-types
// One log, two engines. Records runs under Node, then replays them under each engine it can find
// and compares what they print, line for line: every tick's state hash folded into one word, the
// events, the same run resumed from snapshots along the way, the settlement, and the things that
// are computed with floats when the modules load (the angles in content.ts, isqrt, 300 dungeons).
//
//   npm run engines          Node (V8) records; Node and Bun (JavaScriptCore) replay.
//                            BUN=/path/to/bun if it is not on the PATH.
//   exits 1 on any difference, 2 when there is no second engine here to compare with
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRun, step, settle, stateHash, snapshot, restore, sanitize, freshKit, type RunConfig, type Input } from "../src/sim.ts";
import { Recorder, replay, type InputLog } from "../src/log.ts";
import { Rng, seedFrom, hashInts, hashString, mix32 } from "../src/rng.ts";
import { Squad, PROFILE } from "../src/bots.ts";
import { genWorld, mapDigest } from "../src/world.ts";
import * as C from "../src/content.ts";
import * as F from "../src/fixed.ts";

const self = fileURLToPath(import.meta.url), file = join(dirname(self), "..", "out", "engines-logs.json");
const RUNS = 10;

/** Bots of every party size, with a garbage input laid over one of them every forty ticks or so. */
function record(): InputLog[] {
  const logs: InputLog[] = [];
  for (let run = 0; run < RUNS; run++) {
    const n = [1, 4, 8, 20, 6][run % 5], kit = new Rng(hashInts(7, run)), junk = new Rng(hashInts(99, run));
    const delvers = Array.from({ length: n }, (_, i) => ({ name: "D" + i, wager: freshKit(((i + run) % 3) as C.SkillId, kit), potions: (i + run) % 6 }));
    const cfg: RunConfig = { seed: seedFrom(7000 + run), delvers, danger: [100, 300, 450][run % 3], packScale: [100, 140][run % 2] };
    const s = createRun(cfg), squad = new Squad(cfg, cfg.delvers.map(() => PROFILE), hashInts(0xb075, run)), rec = new Recorder(cfg, 300);
    while (s.phase === "play") {
      const inputs: (Input | undefined)[] = squad.inputs(s);
      if (junk.below(40) === 0) {
        inputs[junk.below(n)] = { mx: junk.below(3) - 1, my: junk.below(3) - 1, aim: junk.below(2) === 0, ax: (junk.below(2000000) - 1000000) * 20, ay: (junk.below(2000000) - 1000000) * 20,
          fire: junk.below(2) === 0, skill: junk.below(2) === 0, recall: junk.below(10) === 0, drink: junk.below(2) === 0 } as Input;
      }
      step(s, rec.record(s, inputs)); rec.after(s);
    }
    logs.push(rec.log);
  }
  return logs;
}

/** What an engine makes of the logs, as lines that must not differ from another engine's. */
function digest(logs: InputLog[]): string[] {
  const S = C.SHOT;
  const out = [["angles", C.SKILL.sunder.spread, C.SHADE_SPREAD, C.GAOLER_OFFSET, S.spiral1.turn, S.spiral3.turn, S.aim1.spread, S.aim2.spread, S.ring2.offset, S.big3.offset, F.rad(0.26), F.fineRad(0.23), C.DELVER.speed, C.DELVER.boltSpeed].join(" ")];
  let worlds = 0, roots = 0;
  for (let seed = 0; seed < 300; seed++) worlds = mix32(worlds, mapDigest(genWorld(seed)));
  for (let k = 0; k < 200000; k++) roots = mix32(roots, F.isqrt((k * 2654435761) % 9007199254740881));
  out.push(`worlds ${worlds.toString(16)} roots ${roots.toString(16)}`);
  logs.forEach((log, i) => {
    let ticks = 0, events = 0;
    const r = replay(log, (s) => {
      const h = stateHash(s);
      ticks = mix32(mix32(ticks, parseInt(h.slice(0, 8), 16)), parseInt(h.slice(8), 16));
      events = mix32(events, hashString(1, JSON.stringify(s.events)));
    });
    // the same run again, through a snapshot and back every 777 ticks
    let s = createRun(log.cfg), fi = 0;
    const cur: Input[] = log.cfg.delvers.map(() => sanitize(undefined));
    for (let t = 1; t <= log.end!.tick; t++) {
      while (fi < log.frames.length && log.frames[fi].t <= t) { const f = log.frames[fi++]; cur[f.d] = sanitize(f.i); }
      step(s, cur);
      if (t % 777 === 0) s = restore(snapshot(s));
    }
    const paid = JSON.stringify(settle(r.state, { poolIn: [{ id: "wand2", dur: 55 }, { id: "ring1", dur: 71 }], settleBlock: 123456789 + i, fresh: { mode: "budget", value: 2000 } }));
    out.push(`${i} ${r.ok ? "match" : "DIVERGED"} on ${r.compared} hashes, ${r.ticks} ticks, end ${r.hash}, every tick ${ticks.toString(16)}, events ${events.toString(16)}, resumed ${stateHash(s)}, snapshot ${hashString(2, snapshot(r.state)).toString(16)}, settled ${hashString(3, paid).toString(16)}`);
  });
  return out;
}

if (process.argv[2] === "digest") console.log(digest(JSON.parse(readFileSync(process.argv[3], "utf8")) as InputLog[]).join("\n"));
else {
  const logs = record();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(logs));
  console.log(`engines: ${logs.length} runs of 1 to 20 delvers recorded under Node ${process.version} (V8 ${process.versions.v8}), ${logs.reduce((a, l) => a + l.end!.tick, 0).toLocaleString("en-US")} ticks`);
  const run = (cmd: string, args: string[]): string[] => {
    const p = spawnSync(cmd, [...args, self, "digest", file], { encoding: "utf8", maxBuffer: 1 << 26 });
    if (p.status !== 0) { console.error(p.stderr || `${cmd} could not be run`); process.exit(1); }
    return p.stdout.trim().split("\n");
  };
  const node = run(process.execPath, ["--experimental-strip-types"]);
  if (node.length !== logs.length + 2 || !node.slice(2).every((l) => l.includes(" match on "))) { console.log("  Node does not replay its own logs:\n  " + node.join("\n  ")); process.exit(1); }
  const bun = process.env.BUN || "bun", ver = spawnSync(bun, ["--version"], { encoding: "utf8" });
  if (ver.status !== 0) { console.log("  Node replays them; there is no second engine here to compare with: install Bun, or set BUN to its path"); process.exit(2); }
  const other = run(bun, []);
  let at = -1;
  for (let k = 0; k < Math.max(node.length, other.length) && at < 0; k++) if (node[k] !== other[k]) at = k;
  if (at < 0) console.log(`  Bun ${ver.stdout.trim()} (JavaScriptCore) prints the same ${node.length} lines as Node: every tick's hash, the events, the resumed runs, the snapshots, the settlements`);
  else { console.log(`  DIFFERENT at line ${at}:\n  node  ${node[at]}\n  bun   ${other[at]}`); process.exit(1); }
}
