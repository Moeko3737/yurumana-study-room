// 季節の飾り（お正月）を、部屋と同じ 1000×640 の透明な SVG に描いて public/img/deco/newyear.svg に書き出す。
// 門松・しめ縄・鏡餅・梅の花。間取りは layout.js から取る。`node scripts/draw-deco-newyear.mjs`

import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AREAS, ROOM_W, ROOM_H } from "../public/js/layout.js";

const out = [];
const add = (s) => out.push(s);
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const RED = "#c8574a";
const PINE = "#3f6b45";
const PINE2 = "#5b8a55";
const BAMBOO = "#7fa36b";
const BAMBOO_D = "#5f8650";
const STRAW = "#d9b77e";
const STRAW_D = "#b8925a";
const WOOD = "#d9a55b";

// 門松（x, y は根元の中心、h は高さ）
function kadomatsu(x, y, h) {
  let s = `<ellipse cx="${x + 2}" cy="${y + 3}" rx="${h * 0.38}" ry="${h * 0.07}" fill="#7a5a3a" opacity=".16"/>`;
  const baseW = h * 0.62;
  const baseH = h * 0.34;
  // 竹（高い順に後ろから）
  const stalks = [
    [0, 1.0],
    [-0.17, 0.82],
    [0.17, 0.7],
  ];
  for (const [dx, k] of stalks) {
    const cx = x + dx * h;
    const top = y - baseH - h * 0.62 * k;
    const w = h * 0.12;
    s += `<path d="M${cx - w / 2} ${y - baseH + 4} L${cx - w / 2} ${top + w * 0.6} L${cx + w / 2} ${top} L${cx + w / 2} ${y - baseH + 4} Z" fill="${BAMBOO}" stroke="${BAMBOO_D}" stroke-width="1.4" stroke-linejoin="round"/>`;
    s += `<path d="M${cx - w / 2} ${top + w * 0.6} L${cx + w / 2} ${top} L${cx + w / 2 - 1.5} ${top + w * 0.35} L${cx - w / 2 + 1.5} ${top + w * 0.95} Z" fill="#e7efc8"/>`;
    // ふし
    s += `<line x1="${cx - w / 2}" y1="${y - baseH - h * 0.18 * k}" x2="${cx + w / 2}" y2="${y - baseH - h * 0.18 * k}" stroke="${BAMBOO_D}" stroke-width="1.2"/>`;
  }
  // 松
  for (const [dx, dy, r] of [
    [-0.24, -0.02, 0.11],
    [0.25, -0.03, 0.1],
    [-0.08, -0.06, 0.09],
    [0.1, -0.05, 0.08],
  ]) {
    const px = x + dx * h;
    const py = y - baseH + dy * h;
    for (let i = 0; i < 7; i++) {
      const a = Math.PI + (Math.PI * i) / 6;
      s += `<line x1="${px}" y1="${py}" x2="${(px + Math.cos(a) * r * h).toFixed(1)}" y2="${(py + Math.sin(a) * r * h).toFixed(1)}" stroke="${i % 2 ? PINE : PINE2}" stroke-width="2.2" stroke-linecap="round"/>`;
    }
  }
  // 南天の赤い実
  for (const [dx, dy] of [[-0.3, 0.01], [-0.27, -0.03], [-0.33, -0.02]]) s += `<circle cx="${x + dx * h}" cy="${y - baseH + dy * h}" r="2.3" fill="${RED}"/>`;
  // わらの台と縄
  s += `<rect x="${x - baseW / 2}" y="${y - baseH}" width="${baseW}" height="${baseH}" rx="4" fill="${STRAW}" stroke="${STRAW_D}" stroke-width="1.4"/>`;
  for (let i = 1; i < 6; i++) {
    const lx = x - baseW / 2 + (baseW / 6) * i;
    s += `<line x1="${lx}" y1="${y - baseH + 2}" x2="${lx}" y2="${y - 2}" stroke="${STRAW_D}" stroke-width=".8" opacity=".55"/>`;
  }
  for (const k of [0.3, 0.7]) s += `<rect x="${x - baseW / 2 - 1}" y="${y - baseH * (1 - k) - 2}" width="${baseW + 2}" height="4" rx="2" fill="#8a6a3e"/>`;
  return s;
}

// 鏡餅（三方にのせて、てっぺんにみかん）
function kagami(x, y, r = 9) {
  let s = `<ellipse cx="${x + 1.5}" cy="${y + 3}" rx="${r * 1.5}" ry="${r * 0.4}" fill="#7a5a3a" opacity=".15"/>`;
  s += `<path d="M${x - r * 1.4} ${y - r * 0.6} L${x + r * 1.4} ${y - r * 0.6} L${x + r * 1.1} ${y + r * 0.3} L${x - r * 1.1} ${y + r * 0.3} Z" fill="${WOOD}" stroke="#b8803e" stroke-width="1"/>`;
  s += `<path d="M${x - r * 1.2} ${y - r * 0.7} L${x - r * 0.9} ${y - r * 1.15} L${x - r * 0.6} ${y - r * 0.7} L${x - r * 0.2} ${y - r * 1.15} L${x + r * 0.2} ${y - r * 0.7} L${x + r * 0.6} ${y - r * 1.15} L${x + r * 0.9} ${y - r * 0.7} L${x + r * 1.2} ${y - r * 1.15}" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>`;
  s += `<ellipse cx="${x}" cy="${y - r * 1.15}" rx="${r * 1.15}" ry="${r * 0.55}" fill="#fffdf6" stroke="#e5dccb" stroke-width="1"/>`;
  s += `<ellipse cx="${x}" cy="${y - r * 1.7}" rx="${r * 0.85}" ry="${r * 0.45}" fill="#fffdf6" stroke="#e5dccb" stroke-width="1"/>`;
  s += `<circle cx="${x}" cy="${y - r * 2.25}" r="${r * 0.38}" fill="#f0a24a" stroke="#d98a33" stroke-width=".8"/>`;
  s += `<ellipse cx="${x + r * 0.32}" cy="${y - r * 2.6}" rx="${r * 0.28}" ry="${r * 0.12}" fill="${PINE2}" transform="rotate(-25 ${x + r * 0.32} ${y - r * 2.6})"/>`;
  return s;
}

// 梅の花
function ume(x, y, r, color) {
  let s = "";
  for (let i = 0; i < 5; i++) {
    const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
    s += `<circle cx="${(x + Math.cos(a) * r * 0.62).toFixed(1)}" cy="${(y + Math.sin(a) * r * 0.62).toFixed(1)}" r="${(r * 0.5).toFixed(1)}" fill="${color}"/>`;
  }
  s += `<circle cx="${x}" cy="${y}" r="${(r * 0.28).toFixed(1)}" fill="#f6d36b"/>`;
  return `<g opacity=".92">${s}</g>`;
}

// しめ縄（壁の上にゆるくたらして、紙垂をさげる）
function shimenawa(x1, x2, y) {
  if (x2 - x1 < 40) return "";
  const mid = (x1 + x2) / 2;
  const sag = Math.min(9, (x2 - x1) / 30);
  let s = `<path d="M${x1} ${y} Q${mid} ${y + sag * 2} ${x2} ${y}" fill="none" stroke="${STRAW_D}" stroke-width="6" stroke-linecap="round"/>`;
  s += `<path d="M${x1} ${y} Q${mid} ${y + sag * 2} ${x2} ${y}" fill="none" stroke="${STRAW}" stroke-width="4" stroke-linecap="round" stroke-dasharray="5 3"/>`;
  const n = Math.max(1, Math.floor((x2 - x1) / 70));
  for (let i = 1; i <= n; i++) {
    const t = i / (n + 1);
    const px = x1 + (x2 - x1) * t;
    const py = y + 4 * t * (1 - t) * sag * 2 + 2;
    s += `<path d="M${px} ${py} l4 0 l-4 5 l4 0 l-4 5 l4 0 l-4 5" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="miter"/>`;
    s += `<path d="M${px} ${py} l4 0 l-4 5 l4 0 l-4 5 l4 0 l-4 5" fill="none" stroke="#d9d2c4" stroke-width=".6"/>`;
  }
  return s;
}

// 各エリアの上の壁にしめ縄（入口のところはあける）
for (const a of AREAS) {
  const { x, y, w } = a.rect;
  const top = y + 3;
  if (a.door.side === "top") {
    const l = a.door.at - a.door.w / 2 - 8;
    const r = a.door.at + a.door.w / 2 + 8;
    add(shimenawa(x + 14, l, top) + shimenawa(r, x + w - 14, top));
  } else {
    add(shimenawa(x + 14, x + w - 14, top));
  }
}

// 通路の両はしに門松と鏡餅
add(kadomatsu(52, 404, 56));
add(kagami(92, 400));
add(kadomatsu(968, 404, 56));
add(kagami(928, 400));

// 通路の床に梅の花をすこし
const blossoms = [];
for (let i = 0; i < 40 && blossoms.length < 16; i++) {
  const x = 130 + rand() * 740;
  const y = rand() < 0.6 ? 362 + rand() * 38 : 330 + rand() * 70;
  if (x > 560 && x < 640 && y > 355) continue; // 入口のまわりはあける
  if (y < 355 && (x < 590 || x > 615)) continue; // 壁の中には置かない
  if (blossoms.some(([bx, by]) => Math.hypot(bx - x, by - y) < 30)) continue;
  blossoms.push([x, y]);
  add(ume(Math.round(x), Math.round(y), 4 + Math.round(rand() * 2), rand() < 0.5 ? "#f2a7b4" : "#e3707e"));
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ROOM_W} ${ROOM_H}" width="${ROOM_W}" height="${ROOM_H}">${out.join("")}</svg>`;
mkdirSync(fileURLToPath(new URL("../public/img/deco/", import.meta.url)), { recursive: true });
const file = fileURLToPath(new URL("../public/img/deco/newyear.svg", import.meta.url));
writeFileSync(file, svg);
console.log("wrote", file);
