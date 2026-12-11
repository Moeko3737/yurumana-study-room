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

// 今日の内訳の帯グラフ
export function todayBlock(stats) {
  const box = h("div", "today");
  const mocchi = h("img", "today-mocchi");
  mocchi.src = "/img/manamocchi-write.png";
  mocchi.alt = "";
  box.append(mocchi, h("div", "today-label", "今日のがんばり"));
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

export { areaInfo };
