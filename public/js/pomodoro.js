// ポモドーロエリアのタイマー。時計にそろえて、ずっと動いている（ボタンも通信もいらない）。
// 毎時 00分〜25分 と 30分〜55分 が集中、25分〜30分 と 55分〜00分 が休憩。

const HALF = 30 * 60; // 秒
const FOCUS = 25 * 60;

export function pomoPhase(now = Date.now()) {
  const t = Math.floor(now / 1000) % HALF; // 日本時間は UTC から9時間ちょうどずれるだけなので、分・秒はそのまま使える
  const focus = t < FOCUS;
  return {
    kind: focus ? "focus" : "break",
    remain: focus ? FOCUS - t : HALF - t, // 秒
    total: focus ? FOCUS : HALF - FOCUS,
    slot: Math.floor(now / 1000 / HALF), // 何コマ目か（切り替わりを見つけるため）
  };
}

export function mmss(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
