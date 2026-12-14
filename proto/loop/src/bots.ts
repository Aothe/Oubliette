// Scripted delvers: the slice's ally bots and its headless autopilot, given a shard to belong to.
// A bot is an input producer and nothing more — it reads the state, it never writes it, its
// randomness is its own, and the simulation cannot tell a bot from a person. The log records
// what it pressed, so a replay needs none of this file.
//
// Like the slice's, a bot walks the rooms in order, keeps its distance from the nearest foe and
// circles it, steps away from bolts, stands on the plate and shoots from it, fights the Turnkey
// from his keep distance and drinks under 40 % of its health. Unlike the slice's, it uses its
// skill, and it is not a perfect reader of bolts: `skill` sets how late it notices one, how wide
// it watches, and how often its attention lapses. The red-team bench varies that, a Mend rule
// (A1), a recall rule (A2), the kit (B1) and what a bot does at the plate (C2).
import { type RunState, type Input, type Delver, type RunConfig, IDLE } from "./sim.ts";
import { Rng, hashInts } from "./rng.ts";
import { px, dist2, len, div, sign, abs } from "./fixed.ts";
import * as C from "./content.ts";
import { lineClear, onPlate } from "./world.ts";

export interface BotProfile {
  skill: number;        // 0–100: reaction and attention. A bot sees a bullet only once it is (100 - skill)
                        // ticks old, dodges inside a radius that shrinks with skill, and freezes in a lapse
                        // of half a second to a second and a half with a chance of (100 - skill) in 12,000
                        // a tick — about a quarter of the time at 35, one twentieth at 90
  mendAt: number;       // cast Mend when self or a neighbour is under this percent of max HP
  mendStagger: number;  // ticks before the first Mend, so a heal ball staggers its casts
  recallAt: number;     // hold recall under this percent HP while recall is open; 0 = never
  drinkBelow: number;   // drink under this percent HP; 0 = never. The slice's bots: 40
  jitter: number;       // aim jitter, px
  plateQuorum: number;  // leading the shard: step onto the plate once this percent of the living are at it
  platePatience: number;// ... or after waiting this many ticks at it
  rush: boolean;        // step onto the plate on arrival, whoever is missing (red team C2)
  runAhead: boolean;    // run the rooms without fighting, to be at the plate before the shard
  useSkill: boolean;    // false: never press the skill, as the slice's autopilot and allies never do
  dodgePct: number;     // how hard it steps away from a bolt, as a percent of full: the slice's allies are 55, 75 and 95
  reloadTicks: number;  // fire no faster than this, whatever the ring allows; 0 = as the ring allows. The slice's allies: 18–26
  restPct: number;      // percent of ticks its feet rest, to walk slower than the class does. The slice's allies walk a tenth slower
}
export const PROFILE: BotProfile = { skill: 75, mendAt: 70, mendStagger: 0, recallAt: 0, drinkBelow: C.POTION.drinkBelow, jitter: 6, plateQuorum: 80, platePatience: 600, rush: false, runAhead: false, useSkill: true, dodgePct: 100, reloadTicks: 0, restPct: 0 };

const FIGHT_RANGE = px(170), BOSS_RANGE = px(210), KEEP = px(72), KEEP_BOSS = px(92), BAND = px(15);
const SLIP_R2 = px(14) * px(14), SUNDER_R = px(90), WP_R = px(8), FOLLOW_R = px(190), PLATE_NEAR = px(150);

interface Foe { x: number; y: number; boss: boolean; shotY: number }

export class Bot {
  id: number;
  profile: BotProfile;
  rng: Rng;
  wp = 0;
  stillFor = 0; lastX = -1; lastY = -1; nudge = 0; nudgeAxis = 0; lapse = 0; lapses = 0; waited = 0; reload = 0; dir = 1;
  constructor(id: number, profile: BotProfile, seed: number) { this.id = id; this.profile = profile; this.rng = new Rng(seed); }

  /** The nearest awake enemy in range that the bot can actually see; walls are not targets. */
  private target(s: RunState, d: Delver): Foe | null {
    const shut = s.door.phase !== "open";
    let best: Foe | null = null, bd = FIGHT_RANGE * FIGHT_RANGE;
    for (const e of s.enemies) {
      if (!e.awake) continue;
      const q = dist2(d.x, d.y, e.x, e.y);
      if (q < bd && lineClear(s.world, d.x, d.y - C.DELVER.boltY, e.x, e.y - C.ENEMY[e.kind].shotY, shut)) { bd = q; best = { x: e.x, y: e.y, boss: false, shotY: C.ENEMY[e.kind].shotY }; }
    }
    const b = s.boss;
    if (b.awake && !b.dead) {
      const q = dist2(d.x, d.y, b.x, b.y);
      if (q < BOSS_RANGE * BOSS_RANGE && (!best || q < bd)) best = { x: b.x, y: b.y, boss: true, shotY: C.BOSS.shotY };
    }
    return best;
  }
  /** This bot's own spot on the plate: its centre, spread so twenty fit. */
  private plateSpot(s: RunState): [number, number] {
    const [cx, cy] = s.world.door.plateCentre;
    return [cx + ((this.id % 2) * 2 - 1) * px(5), cy + ((div(this.id, 2) % 5) - 2) * px(8)];
  }

  /** Decide this tick's input. `leader` is who the shard follows; `leaderWp` how far it has got. */
  think(s: RunState, d: Delver, isLeader: boolean, leader: Delver | null, leaderWp: number): Input {
    const P = this.profile, w = s.world, route = w.route, door = s.door;
    const inp: Input = { ...IDLE };
    let mx = 0, my = 0;                       // a move vector in Q10
    const chestY = d.y - C.DELVER.boltY;
    // walk the route; nobody walks off the plate's waypoint while the door is shut
    while (this.wp < route.length - 1 && dist2(d.x, d.y, route[this.wp][0], route[this.wp][1]) < WP_R * WP_R) {
      if (this.wp === w.plateIndex && door.phase === "shut") break;
      this.wp++;
    }
    if (door.phase !== "shut" && this.wp <= w.plateIndex) this.wp = w.plateIndex + 1;
    const foe = this.target(s, d);
    const hpPct = div(d.hp * 100, Math.max(1, d.maxhp));
    const recalling = P.recallAt > 0 && hpPct < P.recallAt && !d.through && !s.portal && d.rlock <= 0;
    if (recalling) inp.recall = true;
    // the plate comes first: stand on it, shoot from it
    const [pcx, pcy] = w.door.plateCentre;
    const atPlate = door.phase === "shut" && this.wp >= w.plateIndex && dist2(d.x, d.y, pcx, pcy) < PLATE_NEAR * PLATE_NEAR;
    let gather = false;
    if (atPlate && !recalling) {
      this.waited++;
      let near = 0, alive = 0;
      for (const o of s.delvers) if (o.status === "in") { alive++; if (dist2(o.x, o.y, pcx, pcy) < PLATE_NEAR * PLATE_NEAR) near++; }
      const leaderOn = !isLeader && !!leader && onPlate(w, leader.x, leader.y);
      gather = P.rush || door.t > 0 || leaderOn || (isLeader && !foe && (near * 100 >= alive * P.plateQuorum || this.waited >= P.platePatience));
    }
    const hurry = P.runAhead && door.phase === "shut";   // a runner fights nothing on the way: it walks the route
    if (foe && !recalling) {
      const dx = foe.x - d.x, dy = foe.y - d.y, dd = len(dx, dy) || 1, keep = foe.boss ? KEEP_BOSS : KEEP;
      if (!gather && !hurry) {
        const ux = div(dx * 1024, dd), uy = div(dy * 1024, dd);
        if (dd > keep + BAND) { mx += ux; my += uy; } else if (dd < keep - BAND) { mx -= ux; my -= uy; }
        if (this.rng.below(100) < 1) this.dir = -this.dir;    // circle one way, and now and then the other, as the slice's allies
        mx += div(-uy * 7 * this.dir, 10); my += div(ux * 7 * this.dir, 10);
      }
      inp.aim = true;
      inp.ax = foe.x + this.rng.range(-px(P.jitter), px(P.jitter));
      inp.ay = foe.y - foe.shotY + this.rng.range(-px(P.jitter), px(P.jitter));
      if (this.reload > 0) this.reload--;
      if (this.reload <= 0) { inp.fire = true; if (P.reloadTicks > 0 && d.cd <= 0) this.reload = P.reloadTicks - 4 + this.rng.below(9); }
      if (P.useSkill && d.skill === 2 && d.scd <= 0 && dd < SUNDER_R) inp.skill = true;
    }
    if (!recalling && (gather || hurry || !foe)) {
      let tx: number, ty: number;
      if (gather) [tx, ty] = this.plateSpot(s);
      else if (atPlate) { tx = w.door.plate.x0 - px(14); ty = pcy + ((this.id % 5) - 2) * px(7); }   // wait just short of it
      else if (s.portal) { tx = s.boss.hx; ty = s.boss.hy; }
      else if (!isLeader && !hurry && leader && door.phase === "shut" && dist2(d.x, d.y, leader.x, leader.y) < FOLLOW_R * FOLLOW_R) {
        tx = leader.x + ((this.id % 3) - 1) * px(12); ty = leader.y + ((div(this.id, 3) % 3) - 1) * px(12);
        if (this.wp < leaderWp) this.wp = Math.min(leaderWp, this.wp + 1);
      } else [tx, ty] = route[this.wp];
      const dx = tx - d.x, dy = ty - d.y, slack = gather ? px(1) : px(2);
      mx = dx > slack ? 1024 : dx < -slack ? -1024 : 0; my = dy > slack ? 1024 : dy < -slack ? -1024 : 0;
      // a bag within reach and nothing awake: pick it up
      if (!foe && !gather && !hurry && !atPlate && (d.carried.length < C.DELVER.packMax || d.potions < C.POTION.pouch)) {
        for (const b of s.bags) {
          if (b.t < 24 || (b.item ? d.carried.length >= C.DELVER.packMax : d.potions >= C.POTION.pouch)) continue;
          if (dist2(d.x, d.y, b.x, b.y) < px(60) * px(60) && lineClear(w, d.x, d.y, b.x, b.y, door.phase !== "open")) { mx = sign(b.x - d.x) * 1024; my = sign(b.y - d.y) * 1024; break; }
        }
      }
    }
    // dodge what is coming — what the bot has noticed, within the radius it watches
    const latency = 100 - P.skill, dodgeR = px(10 + div(16 * P.skill, 100)), dodgeR2 = dodgeR * dodgeR;
    let nearest2 = Number.MAX_SAFE_INTEGER, nx = 0, ny = 0;
    for (const b of s.bullets) {
      if (!b.foe) continue;
      const age = (b.kind === "big" ? C.SHOT.big3.life : C.FOE_BULLET_LIFE) - b.life;
      if (age < latency) continue;
      const dx = d.x - b.x, dy = chestY - b.y, q = dx * dx + dy * dy;
      // on the plate a bot stands; in a hurry it gives a bolt a quarter of the room it otherwise would
      if (q < dodgeR2 && !gather) { const dd = len(dx, dy) || 1, wgt = hurry ? div(P.dodgePct, 4) : P.dodgePct; mx += div(dx * 1024 * 16 * wgt, dd * 1000); my += div(dy * 1024 * 16 * wgt, dd * 1000); }
      if (q < nearest2) { nearest2 = q; nx = dx; ny = dy; }
    }
    if (P.useSkill && d.skill === 0 && d.scd <= 0 && hurry && !gather && (mx !== 0 || my !== 0)) inp.skill = true;   // Slip is a sprint to a runner
    else if (P.useSkill && d.skill === 0 && d.scd <= 0 && nearest2 < SLIP_R2 && !recalling && !gather) { inp.skill = true; mx = sign(nx) * 1024; my = sign(ny) * 1024; }
    if (P.useSkill && d.skill === 1 && d.scd <= 0 && s.tick >= P.mendStagger && P.mendAt > 0 && !recalling) {
      let need = hpPct < P.mendAt;
      if (!need) for (const o of s.delvers) if (o.status === "in" && o.id !== d.id && dist2(d.x, d.y, o.x, o.y) <= C.SKILL.mend.radius * C.SKILL.mend.radius && div(o.hp * 100, Math.max(1, o.maxhp)) < P.mendAt) { need = true; break; }
      if (need) inp.skill = true;
    }
    if (P.drinkBelow > 0 && hpPct < P.drinkBelow && d.potions > 0 && d.dcd <= 0 && !recalling) inp.drink = true;
    // stuck? nudge sideways for a while
    if (d.x === this.lastX && d.y === this.lastY && (mx !== 0 || my !== 0) && !foe && !gather) this.stillFor++; else this.stillFor = 0;
    this.lastX = d.x; this.lastY = d.y;
    if (this.stillFor > 30 && this.nudge <= 0) { this.nudge = 20; this.nudgeAxis = this.rng.below(2); this.stillFor = 0; }
    if (this.nudge > 0) { this.nudge--; if (this.nudgeAxis === 0) { my = mx !== 0 ? (this.rng.below(2) ? 1024 : -1024) : my; mx = 0; } else { mx = my !== 0 ? (this.rng.below(2) ? 1024 : -1024) : mx; my = 0; } }
    inp.mx = abs(mx) > 300 ? sign(mx) : 0;
    inp.my = abs(my) > 300 ? sign(my) : 0;
    if (P.restPct > 0 && this.rng.below(100) < P.restPct) { inp.mx = 0; inp.my = 0; }
    if (recalling) { inp.fire = false; inp.aim = false; }
    // a lapse of attention: the feet stop, the skill hand too; aim and fire carry on
    if (this.lapse > 0) { this.lapse--; inp.mx = 0; inp.my = 0; if (d.skill !== 1) inp.skill = false; }
    else if (!recalling && !gather && !hurry && this.rng.below(12000) < 100 - P.skill) { this.lapse = 30 + this.rng.below(61); this.lapses++; }
    return inp;
  }
}

/** The shard's bots. Index i is delver i; a null profile marks a person whose input the caller
 *  supplies, though a bot stands behind every seat so a person can hand theirs over (`human`). */
export class Squad {
  bots: Bot[];
  humans: Set<number>;
  humanWp = 0;
  constructor(cfg: RunConfig, profiles: (BotProfile | null)[], seed: number) {
    this.bots = cfg.delvers.map((_, i) => new Bot(i, profiles[i] ?? PROFILE, hashInts(seed, i, 0xb07)));
    this.humans = new Set(cfg.delvers.map((_, i) => i).filter((i) => !profiles[i]));
  }
  /** Give a seat to a person or back to its bot. */
  human(id: number, on: boolean): void { if (on) this.humans.add(id); else this.humans.delete(id); }
  /** Inputs for every delver this tick; `human` fills the people's seats (the same input for each). */
  inputs(s: RunState, human: Input = IDLE): Input[] {
    const route = s.world.route;
    let leader: Delver | null = null, leaderWp = 0, leaderIsHuman = false;
    for (const d of s.delvers) {
      if (d.status !== "in") continue;
      if (this.humans.has(d.id)) { leader = d; leaderIsHuman = true; break; }
      if (!leader) leader = d;
    }
    if (leader) {
      if (leaderIsHuman) {
        while (this.humanWp < route.length - 1 && dist2(leader.x, leader.y, route[this.humanWp][0], route[this.humanWp][1]) < px(24) * px(24)) this.humanWp++;
        leaderWp = this.humanWp;
      } else leaderWp = this.bots[leader.id].wp;
    }
    return s.delvers.map((d) => {
      if (this.humans.has(d.id)) return human;
      if (d.status !== "in") return IDLE;
      return this.bots[d.id].think(s, d, leader === d, leader === d ? null : leader, leaderWp);
    });
  }
}
