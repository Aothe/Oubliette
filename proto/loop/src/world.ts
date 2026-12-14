// The dungeon: six rooms on a 128 x 60 tile map, joined by L-shaped corridors, the last room an
// ellipse behind a door. Generated from the public dungeon seed alone, so the layout is the same
// for every delver in the shard and needs no secret. It is the slice's genMap draw for draw: the
// same seed gives the slice's rooms and tiles (test/sim.test.ts holds two of its dungeons).
//
// The door is the slice's (2026-10-22): a portcullis across the corridor two tiles before the
// Turnkey's chamber, with a ready plate two tiles deep in front of it. Like the slice's, it is
// never in the tile array, so a seed's dungeon does not move when the door's rule does.
import { TILE, TILE_PX, ONE, div } from "./fixed.ts";
import { Rng } from "./rng.ts";

export const MW = 128, MH = 60;
export const T_VOID = 0, T_FLOOR = 1, T_WALL = 2;
export interface Room { x: number; y: number; w: number; h: number; cx: number; cy: number; boss: boolean }
export interface Door {
  x: number; y0: number; y1: number;                              // the door's column and rows, in tiles
  plate: { x0: number; y0: number; x1: number; y1: number };      // units, half-open: [x0, x1) x [y0, y1)
  plateCentre: [number, number];                                  // units
  pastX: number;                                                  // a body is through once x - hw > pastX
}
export interface World {
  seed: number;
  tiles: Uint8Array;              // MW * MH of T_VOID, T_FLOOR, T_WALL
  rooms: Room[];
  door: Door;
  /** Waypoints in units from the hall to the Turnkey: corridor corners, room centres, the plate. */
  route: [number, number][];
  plateIndex: number;             // index in `route` of the plate
  spawn: [number, number];        // units: the hall's centre
  wake: { x: number; y0: number; y1: number };   // the Turnkey wakes for a delver past x between y0 and y1
}

export function tileAt(w: World, tx: number, ty: number): number {
  return tx < 0 || ty < 0 || tx >= MW || ty >= MH ? T_VOID : w.tiles[ty * MW + tx];
}
/** Whether a point (units) is blocked. The door blocks while `doorShut`. */
export function solidAt(w: World, x: number, y: number, doorShut: boolean): boolean {
  if (x < 0 || y < 0) return true;
  const tx = div(x, TILE), ty = div(y, TILE);
  if (doorShut && tx === w.door.x && ty >= w.door.y0 && ty <= w.door.y1) return true;
  return tileAt(w, tx, ty) !== T_FLOOR;
}
export function boxFree(w: World, x: number, y: number, hw: number, hh: number, doorShut: boolean): boolean {
  return !solidAt(w, x - hw, y - hh, doorShut) && !solidAt(w, x + hw, y - hh, doorShut)
    && !solidAt(w, x - hw, y + hh, doorShut) && !solidAt(w, x + hw, y + hh, doorShut);
}
/** A body already in the doorway when the door shuts may walk out of it either way. */
export function inDoorway(w: World, x: number, y: number, hw: number, hh: number): boolean {
  const D = w.door;
  return x + hw > D.x * TILE && x - hw < (D.x + 1) * TILE && y + hh > D.y0 * TILE && y - hh < (D.y1 + 1) * TILE;
}
export function onPlate(w: World, x: number, y: number): boolean {
  const p = w.door.plate;
  return x >= p.x0 && x < p.x1 && y >= p.y0 && y < p.y1;
}
/** Whether the whole body is past the door, not just its centre. */
export function pastDoor(w: World, x: number, hw: number): boolean { return x - hw > w.door.pastX; }
export function pastWake(w: World, x: number, y: number): boolean { return x > w.wake.x && y > w.wake.y0 && y < w.wake.y1; }
export function inRoom(r: Room, x: number, y: number): boolean {
  const tx = div(x, TILE), ty = div(y, TILE);
  return tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h;
}
/** Centre of a tile, in units. */
export function tileCentre(tx: number, ty: number): [number, number] { return [tx * TILE + TILE / 2, ty * TILE + TILE / 2]; }

function inEllipse(r: Room, tx: number, ty: number): boolean {
  // (u/rw)^2 + (v/rh)^2 <= 1.08 with u, v doubled to keep the half-tile offsets integer
  const ux = 2 * tx + 1 - (2 * r.x + r.w), vy = 2 * ty + 1 - (2 * r.y + r.h);
  return 100 * (ux * ux * r.h * r.h + vy * vy * r.w * r.w) <= 108 * r.w * r.w * r.h * r.h;
}

export function genWorld(seed: number): World {
  const rng = new Rng(seed);
  rng.next(); rng.next(); rng.next();   // the slice draws three before the map, where its first kit was once minted
  const tiles = new Uint8Array(MW * MH);
  const rooms: Room[] = [];
  const sizes = [[9, 7], [11, 9], [13, 9], [11, 11], [13, 9], [21, 15]];
  let x = 4, cy = 30;
  for (let i = 0; i < 6; i++) {
    const w = sizes[i][0], h = sizes[i][1];
    if (i) cy += rng.below(15) - 7;
    cy = Math.max(5 + (h >> 1), Math.min(MH - 6 - (h >> 1), cy));
    rooms.push({ x, y: cy - (h >> 1), w, h, cx: x + (w >> 1), cy, boss: i === 5 });
    x += w + 4 + rng.below(3);
  }
  for (const r of rooms) for (let ty = r.y; ty < r.y + r.h; ty++) for (let tx = r.x; tx < r.x + r.w; tx++) {
    if (r.boss && !inEllipse(r, tx, ty)) continue;
    tiles[ty * MW + tx] = T_FLOOR;
  }
  for (let i = 0; i < 5; i++) {
    const a = rooms[i], b = rooms[i + 1];
    for (let tx = a.cx; tx <= b.cx; tx++) for (let k = -1; k <= 1; k++) tiles[(a.cy + k) * MW + tx] = T_FLOOR;
    const y0 = Math.min(a.cy, b.cy), y1 = Math.max(a.cy, b.cy);
    for (let ty = y0; ty <= y1; ty++) for (let k = -1; k <= 1; k++) tiles[ty * MW + b.cx + k] = T_FLOOR;
  }
  for (let ty = 0; ty < MH; ty++) for (let tx = 0; tx < MW; tx++) {
    if (tiles[ty * MW + tx] !== T_VOID) continue;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = tx + dx, ny = ty + dy;
      if (nx >= 0 && ny >= 0 && nx < MW && ny < MH && tiles[ny * MW + nx] === T_FLOOR) { near = true; break; }
    }
    if (near) tiles[ty * MW + tx] = T_WALL;
  }
  // The door: the corridor's only tiles at the column two before the chamber, rows r4.cy - 1 .. r4.cy + 1.
  const r4 = rooms[4], br = rooms[5], dcol = br.x - 2;
  const plate = { x0: (dcol - 2) * TILE, y0: (r4.cy - 1) * TILE, x1: dcol * TILE, y1: (r4.cy + 2) * TILE };
  const door: Door = {
    x: dcol, y0: r4.cy - 1, y1: r4.cy + 1, plate,
    plateCentre: [(dcol - 1) * TILE, r4.cy * TILE + TILE / 2], pastX: (dcol + 1) * TILE,
  };
  const route: [number, number][] = [tileCentre(rooms[0].cx, rooms[0].cy)];
  for (let i = 0; i < 4; i++) {
    const p = rooms[i], q = rooms[i + 1];
    route.push(tileCentre(q.cx, p.cy));
    route.push(tileCentre(q.cx, q.cy));
  }
  route.push(door.plateCentre);
  const plateIndex = route.length - 1;
  // past the door, then down the last corridor 40 px short of the Turnkey's home, as the slice's autopilot walks it
  const stand = br.cx * TILE + TILE / 2 - 40 * ONE;
  route.push([(dcol + 2) * TILE + TILE / 2, r4.cy * TILE + TILE / 2]);
  route.push([stand, r4.cy * TILE + TILE / 2]);
  route.push([stand, br.cy * TILE + TILE / 2]);
  return {
    seed, tiles, rooms, door, route, plateIndex, spawn: tileCentre(rooms[0].cx, rooms[0].cy),
    wake: { x: (br.x + 1) * TILE, y0: br.y * TILE, y1: (br.y + br.h) * TILE },
  };
}

/** Whether the segment between two points (units) crosses no solid tile, sampled every half tile. */
export function lineClear(w: World, x0: number, y0: number, x1: number, y1: number, doorShut: boolean): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.max(1, div(Math.max(dx < 0 ? -dx : dx, dy < 0 ? -dy : dy), TILE / 2));
  for (let i = 1; i < n; i++) if (solidAt(w, x0 + div(dx * i, n), y0 + div(dy * i, n), doorShut)) return false;
  return !solidAt(w, x1, y1, doorShut);
}

/** Breadth-first reachability over floor tiles, for the tests. */
export function reachable(w: World, from: [number, number], to: [number, number]): boolean {
  const seen = new Uint8Array(MW * MH);
  const q: number[] = [from[1] * MW + from[0]];
  seen[q[0]] = 1;
  const goal = to[1] * MW + to[0];
  for (let qi = 0; qi < q.length; qi++) {
    const i = q[qi];
    if (i === goal) return true;
    const tx = i % MW, ty = (i - tx) / MW;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = tx + dx, ny = ty + dy;
      if (nx < 0 || ny < 0 || nx >= MW || ny >= MH) continue;
      const j = ny * MW + nx;
      if (seen[j] || w.tiles[j] !== T_FLOOR) continue;
      seen[j] = 1; q.push(j);
    }
  }
  return false;
}
/** The slice's own digest of a tile array, so a dungeon can be compared with one of its dumps. */
export function mapDigest(w: World): number {
  let h = 7;
  for (let i = 0; i < w.tiles.length; i++) h = (Math.imul(h, 31) + w.tiles[i]) >>> 0;
  return h;
}
export { TILE_PX as _TILE_PX };
