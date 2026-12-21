// がんばりのきろく：表示とシェア

import { AREAS, areaInfo } from "./layout.js";
import { api, toast } from "./util.js";

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

const AREA_COLORS = {
  ondemand: "#9cbf86",
  study: "#e3c8a3",
  lounge: "#f1b8a8",
  pomodoro: "#e88b7c",
  live: "#b9a6d6",
};

export function fmt(sec) {
  if (sec < 60) return "1分未満";
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}分`;
  const hrs = Math.floor(m / 60);
  return m % 60 ? `${hrs}時間${m % 60}分` : `${hrs}時間`;
}

export function loadStats() {
  return api("/api/stats");
}

function areaList(areas) {
  return AREAS.filter((a) => areas[a.id] >= 60).map((a) => ({ a, sec: areas[a.id] }));
}

// "2026-12-21" → "12月21日（月）"
export function dayLabel(date) {
  const [y, m, d] = date.split("-").map(Number);
  const wd = "日月火水木金土"[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${m}月${d}日（${wd}）`;
}

// 今日の内訳の帯グラフ
export function todayBlock(stats) {
  const box = h("div", "today");
  const mocchi = h("img", "today-mocchi");
  mocchi.src = "/img/manamocchi-write.png";
  mocchi.alt = "";
  box.append(mocchi, h("div", "today-label", `${dayLabel(stats.today)}のがんばり`));
  const big = h("div", "today-total", stats.todayTotal >= 60 ? fmt(stats.todayTotal) : "まだこれから🌱");
  box.append(big);
  const list = areaList(stats.todayAreas);
  if (list.length) {
    const bar = h("div", "area-bar");
    for (const { a, sec } of list) {
      const seg = h("span");
      seg.style.flex = String(sec);
      seg.style.background = AREA_COLORS[a.id];
      seg.title = `${a.name} ${fmt(sec)}`;
      bar.append(seg);
    }
    const legend = h("ul", "area-legend");
    for (const { a, sec } of list) {
      const li = h("li");
      const dot = h("i");
      dot.style.background = AREA_COLORS[a.id];
      li.append(dot, `${a.emoji} ${a.short || a.name}`, h("b", "", fmt(sec)));
      legend.append(li);
    }
    box.append(bar, legend);
  }
  return box;
}

export function renderStats(container, stats) {
  container.replaceChildren();
  container.append(todayBlock(stats));

  const chips = h("div", "stat-chips");
  const chip = (label, value) => {
    const c = h("div", "stat-chip");
    c.append(h("span", "", label), h("b", "", value));
    return c;
  };
  chips.append(
    chip("🔥 連続", stats.streak ? `${stats.streak}日` : "—"),
    chip("📅 この7日", stats.weekTotal >= 60 ? fmt(stats.weekTotal) : "—"),
    chip("🌱 これまで", `${stats.totalDays}日`)
  );
  container.append(chips);

  // この14日のグラフ
  const max = Math.max(3600, ...stats.recent.map((d) => d.total));
  const chart = h("div", "week-chart");
  chart.setAttribute("aria-label", "この14日の記録");
  for (const d of stats.recent) {
    const col = h("div", `day ${d.date === stats.today ? "is-today" : ""}`);
    const stack = h("div", "stack");
    stack.title = `${d.date.slice(5).replace("-", "/")} ${d.total >= 60 ? fmt(d.total) : "0分"}`;
    for (const { a, sec } of areaList(d.areas)) {
      const seg = h("span");
      seg.style.height = `${(sec / max) * 100}%`;
      seg.style.background = AREA_COLORS[a.id];
      stack.append(seg);
    }
    col.append(stack, h("small", "", String(Number(d.date.slice(8)))));
    chart.append(col);
  }
  container.append(h("div", "chart-label", "この14日"), chart);
}

export function shareText(stats) {
  const parts = areaList(stats.todayAreas).map(({ a, sec }) => `${a.emoji}${a.short || a.name} ${fmt(sec)}`);
  const lines = [
    stats.todayTotal >= 60
      ? `今日はゆるまな自習室で ${fmt(stats.todayTotal)} がんばりました🌱`
      : "今日もゆるまな自習室にいます🌱",
  ];
  if (parts.length) lines.push(parts.join(" / "));
  if (stats.streak >= 2) lines.push(`🔥 ${stats.streak}日連続`);
  lines.push(location.origin);
  return lines.join("\n");
}

// スマホなら共有メニュー（Slack を選べる）、PC ならコピー
export async function share(stats) {
  const text = shareText(stats);
  const phone = window.matchMedia("(max-width: 760px)").matches;
  if (phone && navigator.share) {
    try {
      await navigator.share({ text });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("📋 コピーしました！Slack の times に貼り付けてね");
  } catch {
    toast("コピーできませんでした。もう一度押してみてください");
  }
}

// ---------- 今日のがんばりを画像で保存 ----------
const loadImg = (src) =>
  new Promise((ok, ng) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = ng;
    im.src = src;
  });

function roundRect(ctx, x, y, w, hgt, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + hgt, r);
  ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
  ctx.arcTo(x, y + hgt, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 1200×630（Slack や SNS に貼りやすい横長）のカードを描く
export async function drawCard(stats) {
  const W = 1200;
  const H = 630;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d");
  const font = getComputedStyle(document.body).fontFamily;
  const f = (weight, size) => `${weight} ${size}px ${font}`;
  if (document.fonts?.ready) await document.fonts.ready;

  // 背景とカード
  ctx.fillStyle = "#f4ecdf";
  ctx.fillRect(0, 0, W, H);
  roundRect(ctx, 40, 40, W - 80, H - 80, 36);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#ebdfcd";
  ctx.stroke();

  // まなもっち
  try {
    const m = await loadImg("/img/manamocchi-write.png");
    const mh = 250;
    const mw = (m.width / m.height) * mh;
    ctx.drawImage(m, W - 100 - mw, 170, mw, mh);
  } catch {}

  const left = 100;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#8b7a68";
  ctx.font = f(800, 34);
  ctx.fillText(`${dayLabel(stats.today)}のがんばり`, left, 135);

  ctx.fillStyle = "#5f8650";
  ctx.font = f(900, 96);
  ctx.fillText(stats.todayTotal >= 60 ? fmt(stats.todayTotal) : "まだこれから🌱", left, 250);

  // 内訳の帯
  const list = areaList(stats.todayAreas);
  const barW = 700;
  if (list.length) {
    const total = list.reduce((s, x) => s + x.sec, 0);
    ctx.save();
    roundRect(ctx, left, 290, barW, 34, 17);
    ctx.clip();
    let x = left;
    for (const { a, sec } of list) {
      const w = (sec / total) * barW;
      ctx.fillStyle = AREA_COLORS[a.id];
      ctx.fillRect(x, 290, w + 1, 34);
      x += w;
    }
    ctx.restore();
    // 凡例（2列まで）
    ctx.font = f(700, 28);
    list.slice(0, 4).forEach(({ a, sec }, i) => {
      const lx = left + (i % 2) * 360;
      const ly = 385 + Math.floor(i / 2) * 52;
      roundRect(ctx, lx, ly - 22, 24, 24, 6);
      ctx.fillStyle = AREA_COLORS[a.id];
      ctx.fill();
      ctx.fillStyle = "#4a3a2c";
      const nm = `${a.emoji} ${a.short || a.name.replace(/エリア$|授業エリア$/, "")}`;
      ctx.fillText(nm, lx + 36, ly);
      const lw = ctx.measureText(nm).width;
      ctx.font = f(900, 28);
      ctx.fillText(fmt(sec), lx + 48 + lw, ly);
      ctx.font = f(700, 28);
    });
  }

  // 連続日数
  if (stats.streak >= 2) {
    ctx.font = f(800, 30);
    ctx.fillStyle = "#c8574a";
    ctx.fillText(`🔥 ${stats.streak}日連続`, left, 520);
  }

  // フッター
  ctx.font = f(800, 28);
  ctx.fillStyle = "#5f8650";
  const brand = "🌱 ゆるまな自習室";
  ctx.fillText(brand, W - 100 - ctx.measureText(brand).width, 545);
  return cv;
}

// スマホは共有メニュー（写真に保存・Slack など）、PC はダウンロード
export async function saveImage(stats) {
  try {
    const cv = await drawCard(stats);
    const blob = await new Promise((ok) => cv.toBlob(ok, "image/png"));
    const name = `ゆるまな自習室_${stats.today}.png`;
    const file = new File([blob], name, { type: "image/png" });
    const phone = window.matchMedia("(max-width: 760px)").matches;
    if (phone && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e && e.name === "AbortError") return;
      }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("🖼 画像を保存しました");
  } catch {
    toast("画像を作れませんでした。もう一度押してみてください");
  }
}

export { areaInfo };
