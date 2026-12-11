// 部屋の背景（家具・小物・壁）を SVG で描き、public/img/room.svg に書き出す。
// 間取り（public/js/layout.js）を変えたら `npm run draw` で描き直す。
// 椅子の位置は layout.js の SEATS から取るので、クリックできる席と絵がずれない。

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AREAS, SEATS, ROOM_W, ROOM_H, ENTRANCE } from "../public/js/layout.js";

const C = {
  ink: "#4a3a2c",
  line: "#d8c8b2",
  wall: "#fffdf8",
  wood: "#e3c8a3",
  woodEdge: "#c9a67c",
  woodDark: "#b48b60",
  sage: "#9cbf86",
  sageDark: "#7da56a",
  sageLight: "#dfe9d3",
  cream: "#fbf6ee",
  pink: "#f1c9c0",
  tomato: "#e46d5c",
};

const out = [];
const add = (s) => out.push(s);
const g = (inner, attrs = "") => `<g ${attrs}>${inner}</g>`;

// 簡単な乱数（毎回同じ絵になるように種を固定）
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

// ---------- 小物 ----------
const shadow = (x, y, w, h, r = 8) =>
  `<rect x="${x + 2}" y="${y + 4}" width="${w}" height="${h}" rx="${r}" fill="#7a5a3a" opacity=".12"/>`;

function desk(x, y, w, h) {
  let grain = "";
  for (let i = 1; i < 4; i++) {
    const gy = y + (h * i) / 4 + (rand() - 0.5) * 3;
    grain += `<path d="M${x + 8} ${gy} q ${w / 4} ${(rand() - 0.5) * 4} ${w / 2} 0 t ${w / 2 - 16} 0" stroke="${C.woodEdge}" stroke-width="1" fill="none" opacity=".35"/>`;
  }
  return (
    shadow(x, y, w, h, 10) +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${C.wood}" stroke="${C.woodEdge}" stroke-width="1.5"/>` +
    grain
  );
}

function chair(x, y, face) {
  // face: 座った人が向く方向。背もたれは反対側
  const seat = `<rect x="${x - 15}" y="${y - 14}" width="30" height="28" rx="9" fill="${C.cream}" stroke="${C.line}" stroke-width="1.5"/>`;
  const back = {
    down: `<rect x="${x - 15}" y="${y - 19}" width="30" height="9" rx="4.5" fill="${C.woodDark}"/>`,
    up: `<rect x="${x - 15}" y="${y + 10}" width="30" height="9" rx="4.5" fill="${C.woodDark}"/>`,
    left: `<rect x="${x + 10}" y="${y - 14}" width="9" height="28" rx="4.5" fill="${C.woodDark}"/>`,
    right: `<rect x="${x - 19}" y="${y - 14}" width="9" height="28" rx="4.5" fill="${C.woodDark}"/>`,
  }[face];
  return shadow(x - 15, y - 14, 30, 28, 9) + seat + back;
}

function laptop(x, y, rot = 0) {
  return g(
    `<rect x="-17" y="-11" width="34" height="22" rx="3" fill="#dfe3e8" stroke="#b7bdc6" stroke-width="1.2"/>` +
      `<rect x="-14" y="-8" width="28" height="9" rx="1.5" fill="#c9ced6"/>` +
      `<rect x="-6" y="4" width="12" height="4" rx="1" fill="#cfd4db"/>` +
      `<circle cx="0" cy="-12.5" r="1" fill="#9ca3ad"/>`,
    `transform="translate(${x} ${y}) rotate(${rot})"`
  );
}

function notebook(x, y, rot = 0, color = "#ffffff") {
  let rings = "";
  for (let i = -9; i <= 9; i += 4.5) rings += `<circle cx="-10" cy="${i}" r="1.2" fill="#b9ad9d"/>`;
  return g(
    `<rect x="-11" y="-13" width="22" height="26" rx="2" fill="${color}" stroke="${C.line}" stroke-width="1"/>` +
      `<path d="M-6 -6h13M-6 -1h13M-6 4h9" stroke="#d9e3ee" stroke-width="1.2"/>` +
      rings,
    `transform="translate(${x} ${y}) rotate(${rot})"`
  );
}

function pencil(x, y, rot = 0) {
  return g(
    `<rect x="-11" y="-1.6" width="18" height="3.2" rx="1" fill="#f0c85a"/>` +
      `<path d="M7 -1.6 L12 0 L7 1.6 Z" fill="#e9d2b0"/><circle cx="11.6" cy="0" r=".7" fill="${C.ink}"/>` +
      `<rect x="-13" y="-1.6" width="2.5" height="3.2" rx="1" fill="${C.pink}"/>`,
    `transform="translate(${x} ${y}) rotate(${rot})"`
  );
}

function mug(x, y, color = "#efe7dc", drink = "#8a5a3b") {
  return (
    `<circle cx="${x + 1}" cy="${y + 2}" r="7.5" fill="#7a5a3a" opacity=".12"/>` +
    `<rect x="${x + 5}" y="${y - 2.5}" width="6" height="5" rx="2.5" fill="none" stroke="${C.line}" stroke-width="2"/>` +
    `<circle cx="${x}" cy="${y}" r="7" fill="${color}" stroke="${C.line}" stroke-width="1.2"/>` +
    `<circle cx="${x}" cy="${y}" r="4.6" fill="${drink}"/>` +
    `<circle cx="${x - 1.5}" cy="${y - 1.5}" r="1.2" fill="#fff" opacity=".5"/>`
  );
}

function books(x, y, rot = 0) {
  const colors = [C.sage, "#f3e2c4", "#e9b8a8", "#b9cfe0", "#f5efe4"];
  let s = "";
  for (let i = 0; i < 3; i++) {
    const w = 26 - i * 3;
    s += `<rect x="${-w / 2 + (rand() - 0.5) * 3}" y="${-9 + i * 2 - i * 1}" width="${w}" height="18" rx="2" fill="${pick(colors)}" stroke="${C.line}" stroke-width="1" transform="rotate(${(rand() - 0.5) * 14})"/>`;
  }
  return g(s, `transform="translate(${x} ${y}) rotate(${rot})"`);
}

function lamp(x, y) {
  return (
    `<circle cx="${x}" cy="${y}" r="16" fill="url(#glow)"/>` +
    `<circle cx="${x}" cy="${y}" r="7.5" fill="#fff6da" stroke="#e6cf96" stroke-width="1.2"/>` +
    `<circle cx="${x}" cy="${y}" r="2.5" fill="#e8c36a"/>`
  );
}

function sticky(x, y, color, rot) {
  return `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" rx="1" fill="${color}" transform="rotate(${rot} ${x} ${y})" opacity=".95"/>`;
}

function plant(x, y, r = 22) {
  const greens = ["#8db479", "#a5c98f", "#729c63", "#98bf82"];
  let leaves = "";
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = (360 / n) * i + rand() * 25;
    const len = r * (0.75 + rand() * 0.35);
    leaves += `<ellipse cx="0" cy="${-len / 2}" rx="${r * 0.28}" ry="${len / 2}" fill="${pick(greens)}" stroke="#6b9259" stroke-width=".8" transform="rotate(${a})"/>`;
  }
  return (
    `<circle cx="${x + 2}" cy="${y + 4}" r="${r * 0.65}" fill="#7a5a3a" opacity=".12"/>` +
    `<circle cx="${x}" cy="${y}" r="${r * 0.55}" fill="#f4eee6" stroke="${C.line}" stroke-width="1.5"/>` +
    g(leaves, `transform="translate(${x} ${y})"`) +
    `<circle cx="${x}" cy="${y}" r="${r * 0.18}" fill="#6b9259"/>`
  );
}

function cookies(x, y) {
  return (
    `<circle cx="${x}" cy="${y}" r="11" fill="#fff" stroke="${C.line}" stroke-width="1.2"/>` +
    `<circle cx="${x - 4}" cy="${y - 2}" r="4" fill="#d9a46a"/><circle cx="${x + 4}" cy="${y - 1}" r="4" fill="#c98f55"/><circle cx="${x}" cy="${y + 4}" r="4" fill="#e0b27c"/>` +
    `<circle cx="${x - 4.5}" cy="${y - 2.5}" r=".9" fill="#6b4630"/><circle cx="${x + 4.5}" cy="${y - 1.5}" r=".9" fill="#6b4630"/>`
  );
}

function tomatoTimer(x, y) {
  return (
    `<circle cx="${x + 1}" cy="${y + 3}" r="15" fill="#7a5a3a" opacity=".15"/>` +
    `<circle cx="${x}" cy="${y}" r="15" fill="${C.tomato}" stroke="#c4513f" stroke-width="1.5"/>` +
    `<path d="M${x} ${y - 6} l4 -6 l-1 7 l7 -1 l-7 4 l3 6 l-6 -5 l-6 5 l3 -6 l-7 -4 l7 1 l-1 -7 z" fill="#7fb06a"/>` +
    `<circle cx="${x - 7}" cy="${y + 4}" r="3" fill="#fff" opacity=".35"/>`
  );
}

// ゆるまなの、芽が生えたおもちの子（お昼寝中）
function mochi(x, y, s = 1) {
  return g(
    `<ellipse cx="2" cy="20" rx="34" ry="6" fill="#7a5a3a" opacity=".13"/>` +
      `<path d="M-32 18 C-34 4 -22 -14 0 -14 C22 -14 34 2 33 18 C30 22 22 21 18 19 C14 22 -12 22 -18 19 C-22 22 -30 22 -32 18 Z" fill="#fff" stroke="#3b2f28" stroke-width="2.4" stroke-linejoin="round"/>` +
      `<path d="M-13 2 q4 3 8 0 M5 2 q4 3 8 0" stroke="#3b2f28" stroke-width="2" fill="none" stroke-linecap="round"/>` +
      `<path d="M-3 8 q3 2.5 6 0" stroke="#3b2f28" stroke-width="1.8" fill="none" stroke-linecap="round"/>` +
      `<path d="M0 -14 q0 -6 -1 -9" stroke="#3b2f28" stroke-width="2" fill="none" stroke-linecap="round"/>` +
      `<path d="M-1 -22 c-6 -8 -16 -7 -17 -2 c4 5 12 5 17 2 z" fill="${C.sage}" stroke="#3b2f28" stroke-width="1.8" stroke-linejoin="round"/>` +
      `<path d="M-1 -22 c4 -9 14 -10 17 -5 c-3 6 -12 7 -17 5 z" fill="${C.sage}" stroke="#3b2f28" stroke-width="1.8" stroke-linejoin="round"/>` +
      `<text x="26" y="-12" font-size="11" fill="#9b8a78" font-family="sans-serif">z</text><text x="33" y="-20" font-size="8" fill="#9b8a78" font-family="sans-serif">z</text>`,
    `transform="translate(${x} ${y}) scale(${s})"`
  );
}

function sprout(x, y, s = 1) {
  return g(
    `<path d="M0 6 q0 -6 0 -9" stroke="#5f8650" stroke-width="2" fill="none" stroke-linecap="round"/>` +
      `<path d="M0 -3 c-5 -7 -13 -6 -14 -2 c3 4 10 4 14 2 z" fill="${C.sage}" stroke="#5f8650" stroke-width="1.4"/>` +
      `<path d="M0 -3 c3 -8 11 -8 14 -4 c-2 5 -10 6 -14 4 z" fill="${C.sage}" stroke="#5f8650" stroke-width="1.4"/>`,
    `transform="translate(${x} ${y}) scale(${s})"`
  );
}

function rug(x, y, w, h, fill, border, r = 18) {
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>` +
    `<rect x="${x + 6}" y="${y + 6}" width="${w - 12}" height="${h - 12}" rx="${r - 4}" fill="none" stroke="${border}" stroke-width="1.6" stroke-dasharray="5 5"/>`
  );
}

function sofa(x, y, w, h, backSide) {
  const back =
    backSide === "top"
      ? `<rect x="${x}" y="${y - 8}" width="${w}" height="16" rx="8" fill="${C.sageDark}"/>`
      : `<rect x="${x}" y="${y + h - 8}" width="${w}" height="16" rx="8" fill="${C.sageDark}"/>`;
  return (
    shadow(x, y - 8, w, h + 16, 14) +
    back +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${C.sage}" stroke="${C.sageDark}" stroke-width="1.5"/>` +
    `<rect x="${x - 8}" y="${y - 6}" width="14" height="${h + 12}" rx="7" fill="${C.sageDark}"/>` +
    `<rect x="${x + w - 6}" y="${y - 6}" width="14" height="${h + 12}" rx="7" fill="${C.sageDark}"/>`
  );
}

function cushion(x, y, color) {
  return `<rect x="${x - 16}" y="${y - 15}" width="32" height="30" rx="10" fill="${color}" stroke="#ffffff" stroke-width="1.5" opacity=".95"/>`;
}

function screen(x, y, w, h, label, live) {
  return (
    shadow(x, y, w, h, 8) +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="#3f3a40" stroke="#2c282d" stroke-width="2"/>` +
    `<rect x="${x + 6}" y="${y + 6}" width="${w - 12}" height="${h - 12}" rx="4" fill="url(#screenGlow)"/>` +
    (live
      ? `<rect x="${x + w / 2 - 22}" y="${y + h / 2 - 10}" width="44" height="20" rx="5" fill="#e0473c"/><text x="${x + w / 2}" y="${y + h / 2 + 5}" text-anchor="middle" font-size="12" font-weight="800" fill="#fff" font-family="sans-serif">LIVE</text>`
      : `<path d="M${x + w / 2 - 7} ${y + h / 2 - 10} l18 10 l-18 10 z" fill="#ffffff" opacity=".85"/>`) +
    `<text x="${x + 14}" y="${y + h - 12}" font-size="10" fill="#ffffff" opacity=".6" font-family="sans-serif">${label}</text>`
  );
}

// ---------- 壁（入口のすき間つき） ----------
const DOORS = {
  study: { side: "bottom", at: 260, w: 70 },
  lounge: { side: "bottom", at: 720, w: 70 },
  pomodoro: { side: "top", at: 170, w: 70 },
  video: { side: "top", at: 500, w: 70 },
  live: { side: "left", at: 345, w: 60 },
};

function walls(a) {
  const { x, y, w, h } = a.rect;
  const d = DOORS[a.id];
  const wallPath = `M${x} ${y} h${w} v${h} h${-w} Z`;
  // 入口の部分は床と同じ模様でふさがない（すき間）
  let door = "";
  if (d.side === "bottom" || d.side === "top") {
    const dy = d.side === "bottom" ? y + h : y;
    door = `<rect x="${d.at - d.w / 2}" y="${dy - 7}" width="${d.w}" height="14" fill="url(#planks)"/>` +
      `<rect x="${d.at - d.w / 2 + 8}" y="${dy - 5}" width="${d.w - 16}" height="10" rx="5" fill="${C.sageLight}" stroke="${C.sage}" stroke-width="1"/>`;
  } else {
    const dx = d.side === "left" ? x : x + w;
    door = `<rect x="${dx - 7}" y="${d.at - d.w / 2}" width="14" height="${d.w}" fill="url(#planks)"/>` +
      `<rect x="${dx - 5}" y="${d.at - d.w / 2 + 8}" width="10" height="${d.w - 16}" rx="5" fill="${C.sageLight}" stroke="${C.sage}" stroke-width="1"/>`;
  }
  return (
    `<path d="${wallPath}" fill="none" stroke="#e2d4bf" stroke-width="11" stroke-linejoin="round"/>` +
    `<path d="${wallPath}" fill="none" stroke="${C.wall}" stroke-width="7" stroke-linejoin="round"/>` +
    door
  );
}

const FLOORS = {
  study: "#f7f0e4",
  lounge: "#f8ece4",
  pomodoro: "url(#tiles)",
  video: "#e9edf0",
  live: "#ece8f1",
};

// ---------- 組み立て ----------
add(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ROOM_W} ${ROOM_H}" width="${ROOM_W}" height="${ROOM_H}">`);
add(`<defs>
  <pattern id="planks" width="180" height="56" patternUnits="userSpaceOnUse">
    <rect width="180" height="56" fill="#f1e5d2"/>
    <path d="M0 27.5h180M0 55.5h180" stroke="#e5d5bd" stroke-width="1.2"/>
    <path d="M60 0v28M150 28v28" stroke="#e5d5bd" stroke-width="1.2"/>
  </pattern>
  <pattern id="tiles" width="24" height="24" patternUnits="userSpaceOnUse">
    <rect width="24" height="24" fill="#faeee8"/><rect width="12" height="12" fill="#f6e3db"/><rect x="12" y="12" width="12" height="12" fill="#f6e3db"/>
  </pattern>
  <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
    <circle cx="8" cy="8" r="1.6" fill="#e9c9b8"/>
  </pattern>
  <radialGradient id="glow"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".75"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient>
  <linearGradient id="screenGlow" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6d7d93"/><stop offset="1" stop-color="#4a5466"/></linearGradient>
  <radialGradient id="sun" cx=".15" cy=".1" r=".9"><stop offset="0" stop-color="#fffaf0" stop-opacity=".55"/><stop offset="1" stop-color="#fffaf0" stop-opacity="0"/></radialGradient>
</defs>`);

// 床
add(`<rect width="${ROOM_W}" height="${ROOM_H}" fill="url(#planks)"/>`);

// エリアの床
for (const a of AREAS) {
  const { x, y, w, h } = a.rect;
  add(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${FLOORS[a.id]}"/>`);
}

// --- 自習エリア ---
add(rug(60, 52, 380, 248, C.sageLight, "#c6d8b5"));
add(`<rect x="290" y="26" width="170" height="16" rx="4" fill="#c9a67c"/>`);
{
  let bx = 294;
  const spines = [C.sage, "#f3e2c4", "#e9b8a8", "#b9cfe0", "#f5efe4", "#d8c3e6", C.sageDark, "#f0c85a"];
  while (bx < 452) {
    const bw = 6 + Math.floor(rand() * 7);
    add(`<rect x="${bx}" y="28" width="${bw}" height="12" rx="1.5" fill="${pick(spines)}"/>`);
    bx += bw + 1.5;
  }
}
add(desk(88, 90, 324, 42));
add(desk(88, 220, 324, 42));

// 自習エリアの机の上（席ごとに少しずつ違う小物）
const deskKits = [
  (x, y, up) => laptop(x - 4, y, up ? 0 : 180) + mug(x + 26, y + (up ? -2 : 2), "#f6efe6"),
  (x, y, up) => notebook(x - 6, y, up ? -8 : 172) + pencil(x + 14, y, up ? 30 : 210) + sticky(x - 28, y - 4, "#fde68a", 8),
  (x, y, up) => books(x + 22, y) + notebook(x - 8, y, up ? 6 : 186, "#f4fbf0") + lamp(x - 34, y),
  (x, y, up) => laptop(x + 2, y, up ? 0 : 180) + cookies(x - 30, y),
  (x, y, up) => notebook(x, y, up ? 0 : 180) + mug(x - 26, y, "#e7efe0") + sticky(x + 24, y + 2, "#fbcfe8", -10),
  (x, y, up) => books(x - 20, y) + pencil(x + 10, y, up ? -20 : 160) + mug(x + 28, y, "#f3e0d8"),
];
let kit = 0;
for (const s of SEATS.filter((s) => s.area === "study")) {
  const isUpper = s.id.includes("-u");
  add(chair(s.x, s.y, isUpper ? "down" : "up"));
  const deskY = s.table === 0 ? 111 : 241;
  // 向かい合う席の小物がぶつからないよう、少し小さくして左右にずらす
  const itemY = isUpper ? deskY - 10 : deskY + 10;
  const itemX = s.x + (isUpper ? -10 : 10);
  add(g(deskKits[kit++ % deskKits.length](itemX, itemY, isUpper), `transform="translate(${itemX} ${itemY}) scale(.72) translate(${-itemX} ${-itemY})"`));
}
add(plant(42, 300, 22));
add(plant(458, 298, 20));
add(plant(42, 44, 18));

// --- 談話室 ---
add(rug(556, 46, 392, 206, "#f6e0d4", "#e9c3b0"));
add(`<rect x="562" y="52" width="380" height="194" rx="14" fill="url(#dots)" opacity=".7"/>`);
add(sofa(580, 62, 340, 36, "top"));
add(sofa(580, 197, 340, 36, "bottom"));
const cushionColors = ["#fbf6ee", "#f1c9c0", "#f3e2c4", "#fbf6ee", "#dfe9d3", "#f1c9c0"];
SEATS.filter((s) => s.area === "lounge").forEach((s, i) => add(cushion(s.x, s.y, cushionColors[i])));
add(shadow(650, 126, 200, 40, 20));
add(`<rect x="650" y="126" width="200" height="40" rx="20" fill="${C.wood}" stroke="${C.woodEdge}" stroke-width="1.5"/>`);
add(mug(680, 146, "#f6efe6") + mug(705, 140, "#e7efe0", "#b5835a") + cookies(745, 146) + books(790, 146, 90) + mug(822, 147, "#f3e0d8", "#d98c6b"));
add(mochi(906, 150, 0.62));
add(plant(958, 250, 20));
add(plant(958, 42, 16));
// コーヒーカウンター
add(shadow(532, 120, 22, 70, 6) + `<rect x="532" y="118" width="22" height="74" rx="6" fill="${C.woodDark}"/>`);
add(`<rect x="535" y="124" width="16" height="18" rx="3" fill="#6f6a70"/><circle cx="543" cy="150" r="5" fill="#f6efe6" stroke="${C.line}"/><circle cx="543" cy="166" r="5" fill="#e7efe0" stroke="${C.line}"/><circle cx="543" cy="181" r="5" fill="#f3e0d8" stroke="${C.line}"/>`);

// --- ポモドーロ ---
add(`<circle cx="172" cy="523" r="52" fill="#7a5a3a" opacity=".12"/>`);
add(`<circle cx="170" cy="520" r="50" fill="${C.wood}" stroke="${C.woodEdge}" stroke-width="1.5"/>`);
for (const s of SEATS.filter((s) => s.area === "pomodoro")) {
  const face = s.x < 170 ? "right" : "left";
  add(chair(s.x, s.y, face));
}
add(tomatoTimer(170, 520));
add(notebook(140, 497, -30) + mug(198, 496, "#f6efe6") + pencil(142, 545, 30) + sticky(200, 548, "#fde68a", -12));
add(plant(44, 598, 20) + plant(296, 404, 18));
// 壁の砂時計
add(`<g transform="translate(290 600)"><path d="M-7 -10 h14 l-7 10 l7 10 h-14 l7 -10 z" fill="#fff6da" stroke="#c9a67c" stroke-width="1.5"/><path d="M-3 7 h6 l-3 -4 z" fill="#e8c36a"/></g>`);

// --- ビデオ ---
add(screen(380, 400, 240, 62, "on demand", false));
add(rug(370, 500, 260, 100, "#dde4ea", "#c4cfd9"));
for (const s of SEATS.filter((s) => s.area === "video")) {
  // ビーズクッション
  add(`<circle cx="${s.x + 2}" cy="${s.y + 4}" r="19" fill="#7a5a3a" opacity=".12"/>`);
  add(`<circle cx="${s.x}" cy="${s.y}" r="19" fill="${pick(["#b9cfe0", "#f3e2c4", "#dfe9d3", "#f1c9c0"])}" stroke="#ffffff" stroke-width="2"/>`);
}
add(`<g transform="translate(500 587)"><path d="M-9 -8 h18 l-3 14 h-12 z" fill="#f05d5e" stroke="#c94445" stroke-width="1"/><circle cx="-4" cy="-9" r="4" fill="#fff6da"/><circle cx="3" cy="-10" r="4" fill="#fff6da"/><circle cx="0" cy="-12" r="3.5" fill="#fff6da"/></g>`);
add(plant(372, 604, 16) + plant(628, 604, 16));

// --- ライブ授業 ---
add(screen(710, 330, 240, 72, "live class", true));
add(desk(722, 416, 216, 26) + desk(722, 516, 216, 26));
for (const s of SEATS.filter((s) => s.area === "live")) {
  add(chair(s.x, s.y, "up"));
  const dy = s.id.includes("-a") ? 429 : 529;
  add(pick([notebook(s.x, dy, 90), mug(s.x + 14, dy, "#f6efe6") + pencil(s.x - 8, dy, 0), sticky(s.x - 10, dy, "#fde68a", 6) + mug(s.x + 12, dy, "#e7efe0")]));
}
add(plant(960, 600, 18) + plant(700, 600, 16));

// --- 通路 ---
// 入口のマット（ゆるまなの芽）
add(`<rect x="${ENTRANCE.x - 58}" y="${ENTRANCE.y - 20}" width="116" height="40" rx="20" fill="${C.sageLight}" stroke="${C.sage}" stroke-width="2"/>`);
add(sprout(ENTRANCE.x - 32, ENTRANCE.y + 2, 0.8));
add(`<text x="${ENTRANCE.x + 8}" y="${ENTRANCE.y + 6}" text-anchor="middle" font-size="15" font-weight="800" fill="#5f8650" font-family="'Hiragino Maru Gothic ProN','Zen Maru Gothic',sans-serif">ゆるまな</text>`);
add(mochi(600, 352, 0.55));
add(plant(500, 296, 16) + plant(664, 290, 15) + plant(500, 618, 14));

// 壁（最後に描いて、家具より手前に）
for (const a of AREAS) add(walls(a));

// 外壁と窓からの光
add(`<rect x="4" y="4" width="${ROOM_W - 8}" height="${ROOM_H - 8}" rx="18" fill="none" stroke="#e2d4bf" stroke-width="10"/>`);
add(`<rect x="4" y="4" width="${ROOM_W - 8}" height="${ROOM_H - 8}" rx="18" fill="none" stroke="${C.wall}" stroke-width="6"/>`);
add(`<rect width="${ROOM_W}" height="${ROOM_H}" fill="url(#sun)" pointer-events="none"/>`);

add(`</svg>\n`);

const target = fileURLToPath(new URL("../public/img/room.svg", import.meta.url));
writeFileSync(target, out.join("\n"));
console.log("wrote", target);

// ロゴやログイン画面で使う、芽とおもちの子の単体画像
const one = (name, w, hgt, inner) => {
  const file = fileURLToPath(new URL(`../public/img/${name}.svg`, import.meta.url));
  writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-w / 2} ${-hgt / 2} ${w} ${hgt}" width="${w}" height="${hgt}">${inner}</svg>\n`);
};
one("sprout", 32, 24, sprout(0, 4, 1));
one("mochi", 96, 72, mochi(-4, 6, 1));
