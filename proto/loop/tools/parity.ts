#!/usr/bin/env node --experimental-strip-types
// The port against the slice it was ported from. Loads `proto/visual/index.html` in headless
// Chromium, with hooks added to a copy of it under out/ (step a tick, walk, slip, log each hit
// on the player — nothing in the slice's rules is touched), and compares:
//
//   maps    the slice's dungeon for its first seeds against genWorld: every tile, the door, the plate
//   feet    the ground a delver covers in the hall, walking for twenty ticks and slipping for four,
//           in each of the eight directions the keys give
//   turnkey a lone delver with 80 health standing 70 px from the Turnkey: the hits, in order, by tick
//   stand   the same delver standing in room one among the Forgotten: mean ticks to death
//   walk    the same delver walking right and left, a second each way: mean ticks to death
//
// The Turnkey's patterns are deterministic, so that one is exact; the rooms' packs are placed by
// different streams in the two, so those two are means over many runs.
//
//   npm run parity [-- --seeds 16]        needs playwright (or PLAYWRIGHT_CORE and CHROME); exits 1 on a mismatch
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRun, step, IDLE, type RunState, type Input } from "../src/sim.ts";
import * as C from "../src/content.ts";
import { seedFrom } from "../src/rng.ts";
import { genWorld, mapDigest, tileCentre } from "../src/world.ts";
import { px } from "../src/fixed.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const N = parseInt(args[args.indexOf("--seeds") + 1] ?? "", 10) || 16;
const require = createRequire(import.meta.url);
function loadPlaywright(): any {
  if (process.env.PLAYWRIGHT_CORE) return require(process.env.PLAYWRIGHT_CORE);
  for (const name of ["playwright", "playwright-core"]) { try { return require(name); } catch { /* next */ } }
  throw new Error("playwright not found: npm i -g playwright, or set PLAYWRIGHT_CORE");
}
function harness(): string {
  let src = readFileSync(join(here, "..", "..", "visual", "index.html"), "utf8");
  const patch = (anchor: string, into: string): void => {
    if (src.split(anchor).length !== 2) throw new Error(`the slice has changed: expected exactly one "${anchor.slice(0, 50)}"`);
    src = src.replace(anchor, into);
  };
  patch("window.__oub={get G(){return G;},", "window.__oub={tick:function(n){for(let i=0;i<n;i++)update();},move:function(dx,dy){touchMode=false;touch=(dx||dy)?{id:-1,ox:0,oy:0,dx:dx,dy:dy}:null;},slip:function(){skillSel=0;skillHit=true;},get G(){return G;},");
  patch("function frame(now){requestAnimationFrame(frame);", "function frame(now){requestAnimationFrame(frame);if(window.__frozen){last=0;return;}");
  patch("function hurtDelver(t,dmg,src){", "function hurtDelver(t,dmg,src){if(t===G.player)(window.__hits=window.__hits||[]).push([G.tick,dmg]);");
  const out = join(here, "..", "out");
  mkdirSync(out, { recursive: true });
  // the copy sits beside nothing it needs: the slice is one self-contained file
  const file = join(out, "slice-parity.html");
  writeFileSync(file, src);
  return file;
}
interface SliceRun { seed: number; ticks: number; hits: [number, number][]; rooms: number[][]; door: number[]; digest: number }
/** Where the slice's delver stood in the hall, and for each direction what it covered: walking (x, y), then slipping (x, y), in pixels. */
interface SliceFeet { seed: number; x: number; y: number; feet: number[][] }
type Mode = "turnkey" | "stand" | "walk";
const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]] as const, WALK_TICKS = 20, SLIP_TICKS = 4;
async function slice(n: number): Promise<Record<Mode, SliceRun[]> & { feet: SliceFeet[] }> {
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"], ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  await page.goto("file://" + harness(), { waitUntil: "load" });
  await page.waitForFunction("window.__oub && window.__oub.G");
  await page.evaluate("window.__frozen = true");
  const out: Record<Mode, SliceRun[]> & { feet: SliceFeet[] } = { turnkey: [], stand: [], walk: [], feet: [] };
  for (const mode of ["turnkey", "stand", "walk"] as Mode[]) for (let k = 0; k < n; k++) {
    // each delve takes the slice's next seed; the wager is emptied so the delver has 80 health every time
    out[mode].push(await page.evaluate(`(() => {
      const o = window.__oub, w = o.wager(); for (let i = 0; i < 4; i++) w[i] = null;
      o.delve(); const G = o.G; window.__hits = [];
      for (const a of G.allies) { a.dead = true; a.gone = true; }
      G.pouch = 0; o.warp(${mode === "turnkey" ? 5 : 1});
      const m = o.mapdump(), start = G.tick; let t = 0;
      while (!G.player.dead && t < 6000) { ${mode === "walk" ? "o.move(Math.floor(t / 60) % 2 === 0 ? 1 : -1, 0);" : ""} o.tick(1); t++; }
      o.move(0, 0);
      const res = { seed: G.seed >>> 0, ticks: t, hits: window.__hits.map((h) => [h[0] - start, h[1]]), rooms: JSON.parse(m.rooms).map((r) => [r.x, r.y, r.w, r.h, r.cx, r.cy]),
        door: [G.door.x, G.door.y0, G.door.y1, G.door.px, G.door.py, G.door.pw, G.door.ph], digest: m.map.reduce((a, v) => (Math.imul(a, 31) + v) >>> 0, 7) };
      if (!G.player.dead) o.hurt(9999);
      o.tick(81); o.back();
      return res;
    })()`));
  }
  // the hall, where nothing shoots: from the same spot each time, so no wall is reached
  for (let k = 0; k < 2; k++) {
    out.feet.push(await page.evaluate(`(() => {
      const o = window.__oub, w = o.wager(); for (let i = 0; i < 4; i++) w[i] = null;
      o.delve(); const G = o.G, P = G.player, x0 = P.x, y0 = P.y, feet = [];
      for (const a of G.allies) { a.dead = true; a.gone = true; }
      const home = () => { P.x = x0; P.y = y0; P.dash = 0; P.scd = 0; };
      for (const [dx, dy] of ${JSON.stringify(DIRS)}) {
        home(); o.move(dx, dy); o.tick(${WALK_TICKS});
        const wx = P.x - x0, wy = P.y - y0;
        home(); o.slip(); o.tick(1);              // the key's tick is one more walking step; the dash starts on the next
        const x1 = P.x, y1 = P.y; o.tick(${SLIP_TICKS});
        feet.push([wx, wy, P.x - x1, P.y - y1]);
        o.move(0, 0); o.tick(12);
      }
      const res = { seed: G.seed >>> 0, x: x0, y: y0, feet };
      o.hurt(9999); o.tick(81); o.back();
      return res;
    })()`));
  }
  await browser.close();
  if (errors.length) throw new Error("script errors in the slice: " + errors.join("; "));
  return out;
}
function lone(seed: number, k: number): RunState {
  // the relic alone: 80 health, as the slice's delver with nothing in the armour slot
  return createRun({ seed: { ...seedFrom(1000 + k), dungeon: seed }, delvers: [{ name: "still", wager: [null, null, null, { id: "key3", dur: 90 }, null], potions: 0 }] });
}
function until(s: RunState, input: (t: number) => Input): { ticks: number; hits: [number, number][] } {
  const hits: [number, number][] = [], start = s.tick;
  while (s.delvers[0].status === "in" && s.tick - start < 6000) {
    step(s, [input(s.tick - start)]);
    for (const e of s.events) if (e.k === "hit") hits.push([s.tick - start, e.dmg / 10]);
  }
  return { ticks: s.tick - start, hits };
}
const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

const S = await slice(N);
let bad = 0;
const fail = (what: string): void => { bad++; console.log("  MISMATCH: " + what); };

console.log(`maps: ${S.turnkey.length + S.stand.length + S.walk.length} of the slice's dungeons`);
let maps = 0;
for (const r of [...S.turnkey, ...S.stand, ...S.walk]) {
  const w = genWorld(r.seed), p = w.door.plate;
  const same = JSON.stringify(w.rooms.map((q) => [q.x, q.y, q.w, q.h, q.cx, q.cy])) === JSON.stringify(r.rooms) && mapDigest(w) === r.digest
    && JSON.stringify([w.door.x, w.door.y0, w.door.y1, p.x0 / 256, p.y0 / 256, (p.x1 - p.x0) / 256, (p.y1 - p.y0) / 256]) === JSON.stringify(r.door);
  if (same) maps++; else fail(`seed ${r.seed.toString(16)}: rooms, tiles, door or plate differ`);
}
console.log(`  ${maps} identical: rooms, all 7,680 tiles, the door and the plate`);

console.log(`feet: ${WALK_TICKS} ticks walking and ${SLIP_TICKS} slipping, eight directions, ${S.feet.length} of the slice's halls`);
let apart = 0;
for (const r of S.feet) {
  DIRS.forEach(([dx, dy], k) => {
    const s = createRun({ seed: { ...seedFrom(1000), dungeon: r.seed }, packScale: 0, delvers: [{ name: "feet", wager: [null, null, null, { id: "key3", dur: 90 }, { id: C.SKILL_ITEM[0], dur: 90 }], potions: 0 }] });
    const d = s.delvers[0], x0 = Math.round(r.x * 256), y0 = Math.round(r.y * 256), go: Input = { ...IDLE, mx: dx, my: dy };
    d.x = x0; d.y = y0;
    for (let t = 0; t < WALK_TICKS; t++) step(s, [go]);
    const walk = [(d.x - x0) / 256, (d.y - y0) / 256];
    d.x = x0; d.y = y0;
    step(s, [{ ...go, skill: true }]);
    const x1 = d.x, y1 = d.y;
    for (let t = 0; t < SLIP_TICKS; t++) step(s, [go]);
    const port = [...walk, (d.x - x1) / 256, (d.y - y1) / 256], sl = r.feet[k];
    const gap = Math.max(...port.map((v, i) => Math.abs(v - sl[i])));
    apart = Math.max(apart, gap);
    // the slice's own distances first: a wall in the way would make the comparison mean nothing
    const want = [(WALK_TICKS * 72) / 60, SLIP_TICKS * 5.5], got = [Math.hypot(sl[0], sl[1]), Math.hypot(sl[2], sl[3])];
    if (Math.abs(got[0] - want[0]) > 0.05 || Math.abs(got[1] - want[1]) > 0.05) fail(`seed ${r.seed.toString(16)}: the slice's delver covered ${got.map((v) => v.toFixed(2)).join(" and ")} px going (${dx}, ${dy}), not ${want.join(" and ")}: something was in the way`);
    else if (gap > 0.25) fail(`seed ${r.seed.toString(16)}: going (${dx}, ${dy}) the slice covers [${sl.map((v) => v.toFixed(2)).join(", ")}] px and the port [${port.map((v) => v.toFixed(2)).join(", ")}]`);
  });
}
console.log(`  the furthest apart on either axis, ${apart.toFixed(2)} px`);

console.log(`turnkey: standing 70 px from him, ${S.turnkey.length} seeds`);
let seq = 0; const off: number[] = [];
for (const r of S.turnkey) {
  const s = lone(r.seed, 0), d = s.delvers[0];
  d.x = s.boss.hx - px(70); d.y = s.boss.hy; d.through = true; s.door.phase = "sealed"; s.door.n = 1; s.enemies = [];
  s.boss.maxhp = s.boss.hp = 36000;   // the slice's warp walks past the door, so he is never measured: 3,600
  const o = until(s, () => IDLE);
  const a = r.hits.map((h) => h[1]).join(","), b = o.hits.map((h) => h[1]).join(",");
  if (a === b) { seq++; for (let i = 0; i < r.hits.length; i++) off.push(Math.abs(o.hits[i][0] - r.hits[i][0])); }
  else fail(`seed ${r.seed.toString(16)}: slice [${r.hits.map((h) => h.join(":")).join(" ")}] port [${o.hits.map((h) => h.join(":")).join(" ")}]`);
}
const worst = off.length ? Math.max(...off) : 0;
console.log(`  ${seq} of ${S.turnkey.length} take the same hits in the same order; the furthest apart in time, ${worst} tick${worst === 1 ? "" : "s"}; the slice's delver dies at tick ${Math.round(mean(S.turnkey.map((r) => r.ticks)))}`);
if (worst > 2) fail(`a hit lands ${worst} ticks apart`);

for (const mode of ["stand", "walk"] as const) {
  const port: number[] = [];
  for (const r of S[mode]) for (let k = 0; k < 8; k++) {
    const s = lone(r.seed, k);
    [s.delvers[0].x, s.delvers[0].y] = tileCentre(s.world.rooms[1].cx, s.world.rooms[1].cy);
    port.push(until(s, (t) => (mode === "walk" ? { ...IDLE, mx: Math.floor(t / 60) % 2 === 0 ? 1 : -1 } : IDLE)).ticks);
  }
  const a = mean(S[mode].map((r) => r.ticks)), b = mean(port), gap = Math.round((1000 * Math.abs(a - b)) / a) / 10;
  console.log(`${mode}: room one among the Forgotten — slice ${Math.round(a)} ticks to death over ${S[mode].length} runs, port ${Math.round(b)} over ${port.length}: ${gap} % apart`);
  if (gap > 15) fail(`${mode}: the means are ${gap} % apart`);
}
console.log(bad ? `parity: ${bad} mismatch${bad === 1 ? "" : "es"}` : "parity: the port's dungeon and threat are the slice's");
process.exit(bad ? 1 : 0);
