// The slice's content as integer data: items, kits, enemies, the boss, skills, potions, recall,
// the plate door. Every number is read off `proto/visual/index.html` as it stood on 2026-10-23
// (potions, two tuning passes, the sealed door) and every name and number is a placeholder
// (SPEC §4); token values are the red-team note's constants (tier 1 = 120 token, tier 2 about
// 3.25x, tier 3 about 10.75x). HP and damage are in tenths of a hit point; speeds in units per
// tick at 60 Hz; distances in units (256 = 1 px).
import { px, pps, rad, fineRad } from "./fixed.ts";

export const TICK_HZ = 60;
export type Slot = 0 | 1 | 2 | 3 | 4 | 5;             // weapon, armour, ring, relic, skill, consumable
export const SLOT_NAMES = ["Weapon", "Armour", "Ring", "Relic", "Skill", "Consumable"] as const;
export type Tier = 1 | 2 | 3;
export type SkillId = 0 | 1 | 2;                      // Slip, Mend, Sunder
export const SKILL_NAMES = ["Slip", "Mend", "Sunder"] as const;

export interface ItemDef {
  id: string; slot: Slot; tier: Tier; name: string; value: number;
  sprite: string; look: number;                       // art bank sprite id and look index
  skill?: SkillId;
}
export const TIER_VALUE: Record<Tier, number> = { 1: 120, 2: 390, 3: 1290 };
const defs: ItemDef[] = [
  { id: "wand1", slot: 0, tier: 1, name: "Tallow Wand", value: 120, sprite: "wand", look: 0 },
  { id: "wand2", slot: 0, tier: 2, name: "Ember Wand", value: 390, sprite: "wand", look: 1 },
  { id: "wand3", slot: 0, tier: 3, name: "Castellan's Brand", value: 1290, sprite: "wand", look: 2 },
  { id: "robe1", slot: 1, tier: 1, name: "Gaol-cloth Robe", value: 120, sprite: "armour", look: 0 },
  { id: "robe2", slot: 1, tier: 2, name: "Warder's Hauberk", value: 390, sprite: "armour", look: 1 },
  { id: "robe3", slot: 1, tier: 3, name: "Verdigris Plate", value: 1290, sprite: "armour", look: 2 },
  { id: "ring1", slot: 2, tier: 1, name: "Tin Band", value: 120, sprite: "ring", look: 0 },
  { id: "ring2", slot: 2, tier: 2, name: "Signet of the Watch", value: 390, sprite: "ring", look: 1 },
  { id: "ring3", slot: 2, tier: 3, name: "Ring of the Forgotten", value: 1290, sprite: "ring", look: 2 },
  { id: "key3", slot: 3, tier: 3, name: "The Turnkey's Key", value: 1290, sprite: "key", look: 0 },
  { id: "slip1", slot: 4, tier: 1, name: "Moth Feather", value: 120, sprite: "feather", look: 0, skill: 0 },
  { id: "mend1", slot: 4, tier: 1, name: "Moss Poultice", value: 120, sprite: "poultice", look: 0, skill: 1 },
  { id: "sunder1", slot: 4, tier: 1, name: "Breaker's Maul", value: 120, sprite: "maul", look: 0, skill: 2 },
  { id: "potion", slot: 5, tier: 1, name: "Potion", value: 15, sprite: "draught", look: 0 },   // burned on use, never gear
];
export const ITEMS: Record<string, ItemDef> = Object.fromEntries(defs.map((d) => [d.id, d]));
export const SKILL_ITEM: Record<SkillId, string> = { 0: "slip1", 1: "mend1", 2: "sunder1" };
export const BY_TIER: Record<Tier, string[]> = { 1: ["wand1", "robe1", "ring1"], 2: ["wand2", "robe2", "ring2"], 3: ["wand3", "robe3", "ring3"] };

/** An item instance: a definition id and its durability in percent. */
export interface Item { id: string; dur: number }
export const DUR_NEW_MIN = 70, DUR_NEW_SPREAD = 30;   // the slice: 70 + rng(30)
export const WEAR_PER_RUN = 8;                        // red team D2: a fixed number, by contract
export function itemValue(it: Item | null): number { return it ? ITEMS[it.id].value : 0; }

/** Kit stats by tier (index 0 = nothing in the slot). */
export const DMG_BY_WEAPON = [80, 120, 170, 240];     // tenths of HP per bolt
export const MAXHP_BY_ARMOUR = [800, 1000, 1300, 1700];
// The slice reloads in 0.26 / 0.22 / 0.19 / 0.16 s on a float timer that fires when it reaches
// zero or less, so the cadence is the ceiling in ticks.
export const FIRE_TICKS_BY_RING = [16, 14, 12, 10];
export const LIGHT_BY_RELIC = [88, 114];              // client only, px
export const DELVER = {
  speed: pps(72), recallSpeed: pps(36), hw: px(4), hh: px(3), hitR: px(3) + 128 /* 3.5 px */,
  boltSpeed: pps(188), boltLife: 54, boltY: px(5),    // bolts leave the chest and fly 169 px
  packMax: 8, pickupR2: px(12) * px(12),
};
/** Healing is potions (SPEC §2): up to five in the pouch, a third of max health over two seconds,
 *  one at a time; nothing regenerates within four seconds of a hit taken or a bolt fired, and
 *  half a point a second after. */
export const POTION = { pouch: 5, ticks: 120, cooldown: 45, value: 15, drinkBelow: 40 /* percent: the slice's bots */ };
export const REGEN = { calmTicks: 240, every: 12, amount: 1 };   // +0.1 HP every 12 ticks = 0.5 HP/s
export const SKILL = {
  slip: { cd: 150, ticks: 8, speed: 1408 },           // 5.5 px per tick for 8 ticks, untouchable
  mend: { cd: 540, heal: 350, radius: px(64) },
  sunder: { cd: 480, bolts: 5, spread: rad(0.11), speed: pps(200), life: 52, mult: 2 },
};
export const RECALL = { ticks: 180, lock: 30 };       // hold three seconds; a hit breaks it

export type EnemyKind = "forgotten" | "shade" | "gaoler";
/** Who fired the bolt that killed, for the Roll of the Forgotten. */
export type Killer = EnemyKind | "turnkey";
export const KILLER_NAMES: Record<Killer, string> = { forgotten: "one of the Forgotten", shade: "a Shade", gaoler: "a Gaoler", turnkey: "the Turnkey" };
export interface EnemyDef {
  hp: number; speed: number; keep: number; hitR: number; shotY: number;
  fire: number;                // ticks between shots, before the 80–120 % jitter
  boltSpeed: number; dmg: number;
  fan?: number;                // a Shade fires 2 * fan + 1 bolts
  ring?: number;               // a Gaoler fires a ring of this many
}
export const ENEMY: Record<EnemyKind, EnemyDef> = {
  forgotten: { hp: 400, speed: pps(26), keep: px(62), hitR: px(6), shotY: px(6), fire: 63, boltSpeed: pps(100), dmg: 110 },
  shade: { hp: 240, speed: pps(50), keep: px(48), hitR: px(5), shotY: px(6), fire: 90, boltSpeed: pps(84), dmg: 100, fan: 2 },
  gaoler: { hp: 1700, speed: pps(17), keep: px(44), hitR: px(7), shotY: px(6), fire: 138, boltSpeed: pps(60), dmg: 150, ring: 14 },
};
export const WAKE = px(150), REACH = px(190);         // a pack wakes together, and shoots from further
export const LEAD_NUM = 4, LEAD_DEN = 5;              // the Forgotten and Shades aim 0.8 of the way ahead
export const SHADE_SPREAD = rad(0.22);
export const GAOLER_OFFSET = rad(0.6);                // a ring starts at a random angle under this
export type BulletKind = "bolt" | "bolt_heavy" | "bone" | "purple" | "red" | "orange" | "big";
export const FOE_BULLET_R = px(2);
export const FOE_BULLET_LIFE = 300;
/** The Turnkey's bolts, as tuned 2026-10-23 to keep pace with the faster delvers. */
export const SHOT = {
  spiral1: { speed: pps(56), dmg: 90, every: 8, turn: fineRad(0.23) },      // fine angle: it accumulates
  aim1: { speed: pps(104), dmg: 120, n: 5, spread: rad(0.17), every: 170, at: 90 },
  ring2: { speed: pps(52), dmg: 100, n: 18, every: 72, offset: rad(0.1745) },
  aim2: { speed: pps(112), dmg: 120, n: 3, spread: rad(0.12), every: 110, at: 55 },
  shades2: { every: 540, at: 200, cap: 3, n: 2, dx: px(40) },
  spiral3: { speed: pps(62), dmg: 90, every: 7, turn: fineRad(0.19) },
  big3: { speed: pps(34), dmg: 200, r: px(3), n: 10, every: 150, life: 420, offset: rad(1) },
  phase: { speed: pps(56), dmg: 90, n: 24 },
};
/** Rooms 1–4 of the slice: [kind, count] pairs per room, scaled by `packScale` percent. */
export const PACKS: [EnemyKind, number][][] = [
  [],
  [["forgotten", 5]],
  [["forgotten", 3], ["shade", 3]],
  [["gaoler", 1], ["forgotten", 3], ["shade", 2]],
  [["gaoler", 2], ["shade", 4]],
];
/** What a mob leaves, as percent thresholds on one roll: a potion below `potion`, gear below `gear`. */
export const DROPS: Record<EnemyKind, { potion: number; gear: number; tier2: number }> = {
  gaoler: { potion: 20, gear: 100, tier2: 70 },       // under 20 a potion, under 70 tier 2, else tier 1; the last Gaoler a potion too
  forgotten: { potion: 6, gear: 14, tier2: 0 },
  shade: { potion: 5, gear: 5, tier2: 0 },
};
export const BOSS = {
  hp: 36000, hitR: px(13), hw: px(10), hh: px(6), shotY: px(12), speed: 77,
  wanderX: px(46), wanderY: px(26), wanderAx: 1001, wanderAy: 1418,     // angle = t * k / 1024
  portalAfter: 100, portalR2: 120 * 256 * 256,
  phase2: 66, phase3: 33,                             // percent of health
};
/** The Turnkey's health is measured to the head-count through the door: hp x (0.4 + 0.15 n). */
export function bossHp(base: number, n: number): number { return Math.floor((base * (40 + 15 * Math.max(1, n))) / 100); }
/** The plate door: the clock runs while anyone stands on the plate, three seconds like recall. */
export const DOOR = { plateTicks: 180, openTicks: 180 };
export const HARD_TICKS = 36000;                      // ten minutes, then the halt rule
/** The piñata's fresh drops in the slice: a key, a tier 3, two tier 2 and three potions. */
export const BOSS_TABLE: ("key3" | "t3" | "t2" | "potion")[] = ["key3", "t3", "t2", "t2", "potion", "potion", "potion"];
export const POOL_MAX = 7;
