// The input log: the run's configuration and every change of any delver's input, by tick. It is
// the whole run — a bot's inputs are logged like a person's, so a replay needs no bot code — and
// with the final hash it is the replay artifact of SPEC §3.4: anyone who runs it through the same
// simulation gets the same deaths. Checkpoints every `checkEvery` ticks locate a divergence.
import { type Input, type RunConfig, type RunState, IDLE, createRun, step, stateHash, sanitize } from "./sim.ts";

/** A log replays only under the rules it was recorded with. 2 was the first port of the slice of
 *  2026-10-23, with `drink` in the input and no `ready`; 3 gives a diagonal step its true length
 *  (it was 41 % too long) and puts each delver's name in the hash. */
export const LOG_VERSION = 3;
export interface LogFrame { t: number; d: number; i: Input }
export interface InputLog {
  v: typeof LOG_VERSION;
  cfg: RunConfig;
  frames: LogFrame[];
  checkpoints: { t: number; h: string }[];
  end: { tick: number; hash: string; reason: string } | null;
}
export function inputsEqual(a: Input, b: Input): boolean {
  return a.mx === b.mx && a.my === b.my && a.aim === b.aim && a.ax === b.ax && a.ay === b.ay
    && a.fire === b.fire && a.skill === b.skill && a.recall === b.recall && a.drink === b.drink;
}
function copy(i: Input): Input {
  return { mx: i.mx, my: i.my, aim: i.aim, ax: i.ax, ay: i.ay, fire: i.fire, skill: i.skill, recall: i.recall, drink: i.drink };
}

export class Recorder {
  log: InputLog;
  last: Input[];
  lastTick = 0;
  checkEvery: number;
  /** Takes its own copy of the config, so the log is the run as created whatever the caller does later. */
  constructor(cfg: RunConfig, checkEvery = 600) {
    const own = structuredClone(cfg);
    this.log = { v: LOG_VERSION, cfg: own, frames: [], checkpoints: [], end: null };
    this.last = own.delvers.map(() => copy(IDLE));
    this.checkEvery = checkEvery;
  }
  /** Record the inputs for the tick about to be stepped — state.tick + 1 — in their canonical form,
   *  and return the array to step with. Call it once per tick, before `step`. */
  record(s: RunState, inputs: readonly (Input | undefined)[]): Input[] {
    const tick = s.tick + 1;
    if (s.phase !== "play") throw new Error(`record: the run has ended at tick ${s.tick}`);
    if (tick !== this.lastTick + 1) throw new Error(`record: tick ${tick} after ${this.lastTick}; one call per tick, in order`);
    this.lastTick = tick;
    for (let d = 0; d < this.last.length; d++) {
      const i = sanitize(inputs[d]);
      if (!inputsEqual(i, this.last[d])) { this.last[d] = i; this.log.frames.push({ t: tick, d, i: copy(i) }); }
    }
    return this.last;
  }
  /** Call after each step. */
  after(s: RunState): void {
    if (s.tick % this.checkEvery === 0) this.log.checkpoints.push({ t: s.tick, h: stateHash(s) });
    if (s.phase === "ended" && !this.log.end) this.log.end = { tick: s.tick, hash: stateHash(s), reason: s.reason };
  }
}

/** `ok` says every hash the log carries was reproduced, and that it carries at least one:
 *  `compared` counts them. A log with an end must also stop there, ended, for the reason it gives. */
export interface ReplayResult { state: RunState; hash: string; ok: boolean; divergedAt: number | null; ticks: number; compared: number }

/** A log's own shape, before a tick is spent on it: frames in the order a recorder writes them
 *  (by tick, then by delver, at most one a delver a tick), checkpoints ascending, nothing past the
 *  end. A log that is not in that form is refused, not guessed at. Returns the tick to play to. */
function checkLog(log: InputLog): number {
  const bad = (what: string): never => { throw new Error(`replay: ${what}`); };
  const isTick = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 1;
  if (!Array.isArray(log.frames) || !Array.isArray(log.checkpoints)) bad("a log has frames and checkpoints");
  const end = log.end ?? null, n = log.cfg.delvers.length;
  if (end !== null && (typeof end !== "object" || !isTick(end.tick) || typeof end.hash !== "string" || typeof end.reason !== "string")) bad("the end needs a tick, a hash and a reason");
  let ft = 0, fd = -1;
  for (let k = 0; k < log.frames.length; k++) {
    const f = log.frames[k];
    if (!f || !isTick(f.t) || !Number.isInteger(f.d) || f.d < 0 || f.d >= n) bad(`frame ${k} needs a tick from 1 and a delver from 0 to ${n - 1}`);
    if (f.t < ft || (f.t === ft && f.d <= fd)) bad(`frame ${k} is out of order: tick ${f.t}, delver ${f.d}, after tick ${ft}, delver ${fd}`);
    ft = f.t; fd = f.d;
  }
  let ct = 0;
  for (let k = 0; k < log.checkpoints.length; k++) {
    const c = log.checkpoints[k];
    if (!c || !isTick(c.t) || typeof c.h !== "string" || c.t <= ct) bad(`checkpoint ${k} needs a hash and a tick after ${ct}`);
    ct = c.t;
  }
  const last = Math.max(ft, ct);
  if (end && last > end.tick) bad(`the log runs to tick ${last}, past its end at ${end.tick}`);
  return end ? end.tick : last;
}

/** A log played back a tick at a time. `replay` runs one straight through and the client runs one
 *  at the pace of the screen, so there is one rule for what a matching replay is. A log without
 *  an end is played to its last frame or checkpoint, whichever is later, and must get there. */
export class Replayer {
  readonly log: InputLog;
  readonly state: RunState;
  readonly endTick: number;
  private cur: Input[];
  private fi = 0;
  private ci = 0;
  private compared = 0;
  private divergedAt: number | null = null;
  constructor(log: InputLog) {
    if (!log || log.v !== LOG_VERSION) throw new Error(`replay: log version ${String(log && log.v)}, this simulation plays version ${LOG_VERSION}`);
    this.state = createRun(log.cfg);
    this.endTick = checkLog(log);
    this.log = log;
    this.cur = log.cfg.delvers.map(() => copy(IDLE));
  }
  get done(): boolean { return this.state.phase !== "play" || this.state.tick >= this.endTick; }
  /** One tick: the frames stamped for it, the step, and its checkpoint if it has one. */
  tick(): void {
    if (this.done) return;
    const s = this.state, L = this.log, t = s.tick + 1;
    while (this.fi < L.frames.length && L.frames[this.fi].t <= t) { const f = L.frames[this.fi++]; this.cur[f.d] = sanitize(f.i); }
    step(s, this.cur);
    if (this.ci < L.checkpoints.length && L.checkpoints[this.ci].t === t) {
      this.compared++;
      if (this.divergedAt === null && stateHash(s) !== L.checkpoints[this.ci].h) this.divergedAt = t;
      this.ci++;
    }
  }
  /** The verdict, once done. The end is a claim like any checkpoint, and three claims at once:
   *  that the run stopped at that tick, for that reason, in that state. A log cut short and given
   *  the hash of the tick it was cut at is still playing there, and does not match. */
  result(): ReplayResult {
    if (!this.done) throw new Error("replay: the log has not been played to its end");
    const s = this.state, end = this.log.end, hash = stateHash(s);
    let at = this.divergedAt, compared = this.compared;
    if (end) {
      compared++;
      if (at === null && (s.tick !== end.tick || s.phase !== "ended" || s.reason !== end.reason || hash !== end.hash)) at = s.tick;
    } else if (at === null && s.tick !== this.endTick) at = s.tick;   // it stopped short of its own last frame or checkpoint
    return { state: s, hash, ok: at === null && compared > 0, divergedAt: at, ticks: s.tick, compared };
  }
}
/** Run the log through the simulation and compare every checkpoint and the end. */
export function replay(log: InputLog, onTick?: (s: RunState) => void): ReplayResult {
  const r = new Replayer(log);
  while (!r.done) { r.tick(); if (onTick) onTick(r.state); }
  return r.result();
}
