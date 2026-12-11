// 壁とブースの仕切り。歩いて通れるのは入口（すき間）だけ。
// サーバーは「壁を横切る移動」を断り、画面は壁をよけて歩く道を探す。

import { AREAS, BOOTHS, ROOM_W, ROOM_H } from "./layout.js";

// 線分 { a: {x,y}, b: {x,y} } の一覧
export const WALLS = (() => {
  const list = [];
  const seg = (x1, y1, x2, y2) => list.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
  // 1辺を、入口のすき間を空けて足す
  const edge = (x1, y1, x2, y2, door) => {
    if (!door) return seg(x1, y1, x2, y2);
    if (y1 === y2) {
      seg(x1, y1, door.at - door.w / 2, y2);
      seg(door.at + door.w / 2, y1, x2, y2);
    } else {
      seg(x1, y1, x2, door.at - door.w / 2);
      seg(x1, door.at + door.w / 2, x2, y2);
    }
  };
  for (const a of AREAS) {
    const { x, y, w, h } = a.rect;
    const d = a.door;
    edge(x, y, x + w, y, d.side === "top" && d);
    edge(x, y + h, x + w, y + h, d.side === "bottom" && d);
    edge(x, y, x, y + h, d.side === "left" && d);
    edge(x + w, y, x + w, y + h, d.side === "right" && d);
  }
  // ブースの仕切り（壁までつなげて、すき間から入れないようにする）
  const ondemand = AREAS.find((a) => a.id === "ondemand").rect;
  const seen = new Set();
  for (const b of BOOTHS) {
    for (const px of [b.x, b.x + b.w]) {
      const key = `${px}-${b.row}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (b.row === "top") seg(px, ondemand.y, px, b.y + b.h);
      else seg(px, b.y, px, ondemand.y + ondemand.h);
    }
  }
  return list;
})();

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

// 2つの線分が交わるか（端が触れるだけでも交わる扱い）
function intersects(p1, p2, q1, q2) {
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p, q, r) =>
    Math.min(p.x, r.x) <= q.x && q.x <= Math.max(p.x, r.x) && Math.min(p.y, r.y) <= q.y && q.y <= Math.max(p.y, r.y);
  if (d1 === 0 && on(q1, p1, q2)) return true;
  if (d2 === 0 && on(q1, p2, q2)) return true;
  if (d3 === 0 && on(p1, q1, p2)) return true;
  if (d4 === 0 && on(p1, q2, p2)) return true;
  return false;
}

// from から to へまっすぐ動くと、壁を横切るか
export function crossesWall(from, to) {
  return WALLS.some((w) => intersects(from, to, w.a, w.b));
}

function distToSeg(p, w) {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const len = dx * dx + dy * dy;
  let t = len ? ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (w.a.x + t * dx), p.y - (w.a.y + t * dy));
}

// アイコンの半径。壁からこれだけ離れていれば立てる
export const RADIUS = 13;
const EDGE = 24;

export function isFree(p, r = RADIUS) {
  if (p.x < EDGE || p.y < EDGE || p.x > ROOM_W - EDGE || p.y > ROOM_H - EDGE) return false;
  return WALLS.every((w) => distToSeg(p, w) >= r);
}

// まっすぐ歩いて、壁に近づきすぎずに行けるか
export function clearPath(a, b, r = RADIUS - 1) {
  if (crossesWall(a, b)) return false;
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!isFree({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, r)) return false;
  }
  return true;
}

// ---------- 道さがし（マス目の A*） ----------
const CELL = 8;
const COLS = Math.ceil(ROOM_W / CELL);
const ROWS = Math.ceil(ROOM_H / CELL);
let grid = null;

function buildGrid() {
  grid = new Uint8Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      grid[r * COLS + c] = isFree({ x: c * CELL + CELL / 2, y: r * CELL + CELL / 2 }) ? 1 : 0;
    }
  }
}

const center = (i) => ({ x: (i % COLS) * CELL + CELL / 2, y: Math.floor(i / COLS) * CELL + CELL / 2 });
const cellOf = (p) =>
  Math.min(ROWS - 1, Math.max(0, Math.floor(p.y / CELL))) * COLS + Math.min(COLS - 1, Math.max(0, Math.floor(p.x / CELL)));

// いちばん近い、立てるマス
function nearestFree(p) {
  const start = cellOf(p);
  if (grid[start]) return start;
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i]) continue;
    const c = center(i);
    const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
    if (d < bestD && !crossesWall(p, c)) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// from から to への道（曲がり角の点の配列。最後が行き先）。行けなければ null
export function findPath(from, to) {
  if (!grid) buildGrid();
  if (clearPath(from, to) && isFree(to)) return [{ x: Math.round(to.x), y: Math.round(to.y) }];

  const s = nearestFree(from);
  const g = nearestFree(to);
  if (s < 0 || g < 0) return null;

  const open = new Map([[s, 0]]);
  const cost = new Map([[s, 0]]);
  const prev = new Map();
  const goal = center(g);
  const h = (i) => {
    const c = center(i);
    return Math.hypot(c.x - goal.x, c.y - goal.y) / CELL;
  };
  const dirs = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
  ];
  let found = false;
  while (open.size) {
    let cur = -1;
    let best = Infinity;
    for (const [i, f] of open) if (f < best) (best = f), (cur = i);
    if (cur === g) {
      found = true;
      break;
    }
    open.delete(cur);
    const cc = cur % COLS;
    const cr = Math.floor(cur / COLS);
    for (const [dc, dr, w] of dirs) {
      const nc = cc + dc;
      const nr = cr + dr;
      if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS) continue;
      const n = nr * COLS + nc;
      if (!grid[n]) continue;
      if (dc && dr && (!grid[cr * COLS + nc] || !grid[nr * COLS + cc])) continue; // 角をすり抜けない
      const nextCost = cost.get(cur) + w;
      if (nextCost < (cost.get(n) ?? Infinity)) {
        cost.set(n, nextCost);
        prev.set(n, cur);
        open.set(n, nextCost + h(n));
      }
    }
  }
  if (!found) return null;

  const cells = [];
  for (let i = g; i !== undefined; i = prev.get(i)) cells.unshift(center(i));
  const end = isFree(to) && !crossesWall(goal, to) ? { x: to.x, y: to.y } : goal;
  const pts = [from, ...cells.slice(1), end];

  // まっすぐ行ける所はまとめて、カクカクしない道にする
  const out = [];
  let i = 0;
  while (i < pts.length - 1) {
    let j = pts.length - 1;
    while (j > i + 1 && !clearPath(pts[i], pts[j])) j--;
    out.push({ x: Math.round(pts[j].x), y: Math.round(pts[j].y) });
    i = j;
  }
  return out;
}
