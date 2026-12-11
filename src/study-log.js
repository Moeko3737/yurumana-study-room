// がんばり記録の計算（座っていた時間）。日付は日本時間で区切る。

const DAY = 24 * 60 * 60 * 1000;
const JST = 9 * 60 * 60 * 1000;
export const MIN_DAY_SEC = 60; // 1分以上座った日を「がんばった日」として数える

function dateOf(ms) {
  return new Date(ms + JST).toISOString().slice(0, 10);
}

// 座っていた区間 [start, end) を、日本時間の日付ごとの秒数に分ける（日付をまたいだ夜ふかしにも対応）
export function splitByDay(start, end) {
  const out = [];
  let t = start;
  while (t < end) {
    const nextMidnight = Math.floor((t + JST) / DAY) * DAY + DAY - JST;
    const stop = Math.min(end, nextMidnight);
    const sec = Math.floor((stop - t) / 1000);
    if (sec > 0) out.push({ date: dateOf(t), sec });
    t = stop;
  }
  return out;
}

function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

// rows: [{date, area, sec}] を、画面で見せる形にまとめる
export function summarize(rows, now = Date.now(), days = 14) {
  const today = dateOf(now);
  const byDate = new Map();
  for (const r of rows) {
    const d = byDate.get(r.date) || { date: r.date, total: 0, areas: {} };
    d.total += r.sec;
    d.areas[r.area] = (d.areas[r.area] || 0) + r.sec;
    byDate.set(r.date, d);
  }
  const recent = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    recent.push(byDate.get(date) || { date, total: 0, areas: {} });
  }
  // 連続日数：今日まだ座っていなくても、昨日まで続いていれば途切れていない扱い
  let streak = 0;
  let cursor = (byDate.get(today)?.total || 0) >= MIN_DAY_SEC ? today : addDays(today, -1);
  while ((byDate.get(cursor)?.total || 0) >= MIN_DAY_SEC) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  const allDays = [...byDate.values()].filter((d) => d.total >= MIN_DAY_SEC);
  return {
    today,
    todayTotal: byDate.get(today)?.total || 0,
    todayAreas: byDate.get(today)?.areas || {},
    recent,
    streak,
    weekTotal: recent.slice(-7).reduce((s, d) => s + d.total, 0),
    totalDays: allDays.length,
    grandTotal: allDays.reduce((s, d) => s + d.total, 0),
  };
}
