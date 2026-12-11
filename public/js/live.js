// ライブ授業の時間割の計算（サーバーと画面で共通）。時刻はすべて日本時間で扱う。

export const DAYS = ["日", "月", "火", "水", "木", "金", "土"];
const DAY_MS = 24 * 60 * 60 * 1000;

export function classId(c) {
  return `${c.day}-${c.start}-${c.title}`;
}

// 日本時間での日付 "YYYY-MM-DD"
export function tokyoDate(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function weekday(date) {
  return DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

function heldOn(c, date) {
  if (c.day !== weekday(date)) return false;
  if (c.from && date < c.from) return false;
  if (c.until && date > c.until) return false;
  if (Array.isArray(c.skip) && c.skip.includes(date)) return false;
  return true;
}

// 今から days 日先までの授業の回（終わったものは除く）を、始まる順に返す
export function occurrences(classes, now = new Date(), days = 7) {
  const list = [];
  for (let i = 0; i <= days; i++) {
    const date = tokyoDate(new Date(now.getTime() + i * DAY_MS));
    for (const c of classes) {
      if (!heldOn(c, date)) continue;
      const start = new Date(`${date}T${c.start}:00+09:00`);
      const end = new Date(`${date}T${c.end}:00+09:00`);
      if (end <= now) continue;
      list.push({ occ: `${classId(c)}@${date}`, cls: c, date, start, end });
    }
  }
  return list.sort((a, b) => a.start - b.start);
}

// 「見る」を押せる回かどうか（存在する授業で、日付が近いもの）
export function isValidOcc(classes, occ, now = new Date()) {
  if (typeof occ !== "string" || occ.length > 200) return false;
  const at = occ.lastIndexOf("@");
  if (at < 0) return false;
  const id = occ.slice(0, at);
  const date = occ.slice(at + 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const c = classes.find((x) => classId(x) === id);
  if (!c || !heldOn(c, date)) return false;
  const from = tokyoDate(new Date(now.getTime() - DAY_MS));
  const to = tokyoDate(new Date(now.getTime() + 8 * DAY_MS));
  return date >= from && date <= to;
}

export function hhmm(d) {
  return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" }).format(d);
}

export function dayLabel(date, now = new Date()) {
  const today = tokyoDate(now);
  const tomorrow = tokyoDate(new Date(now.getTime() + DAY_MS));
  const [, m, d] = date.split("-").map(Number);
  const base = `${m}/${d}（${weekday(date)}）`;
  if (date === today) return `今日 ${base}`;
  if (date === tomorrow) return `明日 ${base}`;
  return base;
}
