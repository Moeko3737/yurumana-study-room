// ポモドーロエリアの共有タイマー。サーバーは「始めた時刻」だけを持ち、
// 今が集中か休憩か・残り何秒かは、みんなの画面がそれぞれ時計から計算する（ずれない・通信いらず）。
// 25分集中＋5分休憩を4回。4回目のあとだけ15分休憩。そのあとは最初に戻ってくり返す。

const MIN = 60 * 1000;
export const CYCLE = [
  { kind: "focus", ms: 25 * MIN },
  { kind: "break", ms: 5 * MIN },
  { kind: "focus", ms: 25 * MIN },
  { kind: "break", ms: 5 * MIN },
  { kind: "focus", ms: 25 * MIN },
  { kind: "break", ms: 5 * MIN },
  { kind: "focus", ms: 25 * MIN },
  { kind: "break", ms: 15 * MIN },
];
const CYCLE_MS = CYCLE.reduce((s, p) => s + p.ms, 0);

// started（ミリ秒）から見て、now がどの区切りか
export function pomoPhase(started, now = Date.now()) {
  let t = (((now - started) % CYCLE_MS) + CYCLE_MS) % CYCLE_MS;
  for (let i = 0; i < CYCLE.length; i++) {
    const p = CYCLE[i];
    if (t < p.ms) {
      return {
        index: i,
        kind: p.kind,
        round: Math.floor(i / 2) + 1, // 1〜4回目
        long: p.kind === "break" && p.ms > 5 * MIN,
        remain: Math.ceil((p.ms - t) / 1000), // 秒
        total: p.ms / 1000,
      };
    }
    t -= p.ms;
  }
}

export function mmss(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
