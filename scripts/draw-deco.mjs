// 季節の飾り（クリスマス）を、部屋と同じ 1000×640 の透明な SVG に描いて public/img/deco/xmas.svg に書き出す。
// 間取りは layout.js から取る。`node scripts/draw-deco.mjs`

import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AREAS, ROOM_W, ROOM_H } from "../public/js/layout.js";

const out = [];
const add = (s) => out.push(s);
let seed = 12;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const RED = "#c8574a";
const GREEN = "#3f6b45";
const GREEN2 = "#5b8a55";
const GOLD = "#e8c36a";
const CREAM = "#fff6da";
const BULBS = ["#e8c36a", "#e88b7c", "#9cc9e0", "#f3e2c4", "#b7d39f"];

function star(x, y, r, fill = GOLD) {
  let d = "";
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    d += `${i ? "L" : "M"}${(x + Math.cos(a) * rr).toFixed(1)} ${(y + Math.sin(a) * rr).toFixed(1)} `;
  }
  return `<path d="${d}Z" fill="${fill}" stroke="#c9a14a" stroke-width="1" stroke-linejoin="round"/>`;
}

// もみの木（x, y は根元の中心、h は高さ）
function tree(x, y, h) {
  const w = h * 0.62;
  let s = `<ellipse cx="${x + 2}" cy="${y + 3}" rx="${w * 0.55}" ry="${h * 0.08}" fill="#7a5a3a" opacity=".16"/>`;
  s += `<rect x="${x - h * 0.06}" y="${y - h * 0.14}" width="${h * 0.12}" height="${h * 0.14}" rx="2" fill="#9a6b45"/>`;
  const tiers = [
    [0.12, 1.0],
    [0.38, 0.78],
    [0.6, 0.56],
  ];
  for (const [t, k] of tiers) {
    const by = y - h * t - h * 0.06;
    const top = by - h * 0.36;
    const hw = (w / 2) * k;
    s += `<path d="M${x - hw} ${by} Q${x} ${by + 6} ${x + hw} ${by} L${x} ${top} Z" fill="${GREEN2}" stroke="${GREEN}" stroke-width="1.6" stroke-linejoin="round"/>`;
  }
  // ガーランド
  s += `<path d="M${x - w * 0.3} ${y - h * 0.32} Q${x} ${y - h * 0.24} ${x + w * 0.32} ${y - h * 0.38}" stroke="${CREAM}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`;
  s += `<path d="M${x - w * 0.2} ${y - h * 0.55} Q${x} ${y - h * 0.48} ${x + w * 0.2} ${y - h * 0.6}" stroke="${CREAM}" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
  // オーナメント
  const balls = [
    [-0.28, 0.2, RED], [0.05, 0.25, GOLD], [0.3, 0.22, "#9cc9e0"],
    [-0.15, 0.42, GOLD], [0.18, 0.45, RED], [-0.05, 0.64, "#9cc9e0"], [0.1, 0.7, GOLD],
  ];
  for (const [bx, by, c] of balls) s += `<circle cx="${x + w * bx}" cy="${y - h * by - h * 0.06}" r="${Math.max(2, h * 0.045)}" fill="${c}" stroke="#fff" stroke-width=".8"/>`;
  s += star(x, y - h * 0.98, h * 0.1);
  return s;
}

function present(x, y, w, h, box, ribbon) {
  return (
    `<rect x="${x + 1.5}" y="${y + 2.5}" width="${w}" height="${h}" rx="2.5" fill="#7a5a3a" opacity=".14"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5" fill="${box}" stroke="#fff" stroke-width="1"/>` +
    `<rect x="${x + w / 2 - 1.8}" y="${y}" width="3.6" height="${h}" fill="${ribbon}"/>` +
    `<rect x="${x}" y="${y + h / 2 - 1.8}" width="${w}" height="3.6" fill="${ribbon}"/>` +
    `<path d="M${x + w / 2} ${y} c-3 -4 -6 -1 0 0 c6 -1 3 -4 0 0" fill="none" stroke="${ribbon}" stroke-width="1.6"/>`
  );
}

function wreath(x, y, r = 11) {
  let s = `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${GREEN2}" stroke-width="5"/>`;
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI * 2 * i) / 10;
    s += `<ellipse cx="${x + Math.cos(a) * r}" cy="${y + Math.sin(a) * r}" rx="3.2" ry="1.8" fill="${GREEN}" transform="rotate(${(a * 180) / Math.PI + 90} ${x + Math.cos(a) * r} ${y + Math.sin(a) * r})"/>`;
  }
  s += `<circle cx="${x - 3}" cy="${y + r}" r="2.4" fill="${RED}"/><circle cx="${x + 2}" cy="${y + r + 1}" r="2.4" fill="${RED}"/>`;
  s += `<path d="M${x} ${y - r - 1} l-5 -4 l0 7 z M${x} ${y - r - 1} l5 -4 l0 7 z" fill="${RED}"/>`;
  return s;
}

// 壁にそった電飾（x1→x2、y の線の上）
function lights(x1, x2, y) {
  if (x2 - x1 < 30) return "";
  const n = Math.floor((x2 - x1) / 26);
  const step = (x2 - x1) / n;
  let d = `M${x1} ${y}`;
  for (let i = 0; i < n; i++) d += ` Q${x1 + step * (i + 0.5)} ${y + 7} ${x1 + step * (i + 1)} ${y}`;
  let s = `<path d="${d}" stroke="#6b5a48" stroke-width="1" fill="none" opacity=".55"/>`;
  for (let i = 0; i < n; i++) {
    const bx = x1 + step * (i + 0.5);
    const c = BULBS[i % BULBS.length];
    s += `<ellipse cx="${bx.toFixed(1)}" cy="${y + 6.5}" rx="2.6" ry="3.4" fill="${c}" stroke="#fff" stroke-width=".7"/>`;
  }
  return s;
}

const wreaths = [];
// 各エリアの上の壁に電飾（入口のところはあける）
for (const a of AREAS) {
  const { x, y, w } = a.rect;
  const top = y + 4;
  if (a.door.side === "top") {
    const l = a.door.at - a.door.w / 2 - 6;
    const r = a.door.at + a.door.w / 2 + 6;
    add(lights(x + 14, l, top) + lights(r, x + w - 14, top));
    // 入口の横にリース
    add(wreath(l - 2, y - 14));
    wreaths.push([l - 2, y - 14]);
  } else {
    add(lights(x + 14, x + w - 14, top));
  }
}

// 通路の左はしに大きいツリーとプレゼント、右はしに小さいツリー
add(tree(52, 404, 58));
add(present(72, 388, 14, 12, "#e88b7c", CREAM) + present(86, 392, 11, 9, "#9cc9e0", RED) + present(28, 392, 12, 10, CREAM, RED));
add(tree(968, 404, 64));
add(present(934, 392, 13, 11, RED, GOLD) + present(948, 396, 10, 8, "#b7d39f", RED));

// 通路の床に、雪の結晶をすこし
function flake(x, y, r) {
  let s = "";
  for (let i = 0; i < 3; i++) s += `<path d="M${x} ${y - r} L${x} ${y + r}" transform="rotate(${i * 60} ${x} ${y})"/>`;
  return `<g stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity=".9">${s}</g>`;
}
for (let i = 0; i < 18; i++) {
  const x = 120 + rand() * 760;
  const y = rand() < 0.5 ? 362 + rand() * 36 : 330 + rand() * 70;
  if (x > 560 && x < 640 && y > 360) continue; // 入口のまわりはあける
  if (y < 355 && (x < 600 || x > 620)) continue; // 壁の中には置かない
  if (wreaths.some(([wx, wy]) => Math.hypot(wx - x, wy - y) < 24)) continue; // リースと重ねない
  add(flake(Math.round(x), Math.round(y), 3 + Math.round(rand() * 3)));
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ROOM_W} ${ROOM_H}" width="${ROOM_W}" height="${ROOM_H}">${out.join("")}</svg>`;
const file = fileURLToPath(new URL("../public/img/deco/xmas.svg", import.meta.url));
mkdirSync(fileURLToPath(new URL("../public/img/deco/", import.meta.url)), { recursive: true });
writeFileSync(file, svg);
console.log("wrote", file);
