// 新着チャットの通知音。音声ファイルは使わず、ブラウザの Web Audio で「ぽろん♪」と鳴らす。
// 設定は端末ごと（localStorage）。"on" / "off"、まだ聞いていなければ null。

const KEY = "ym-chat-sound";
let memory = null; // localStorage が使えないブラウザ用
let ctx = null;

export function soundSetting() {
  try {
    return localStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

export function setSoundSetting(value) {
  memory = value;
  try {
    localStorage.setItem(KEY, value);
  } catch {}
}

// ブラウザは、ユーザーが何か操作したあとでないと音を出させてくれない。操作のたびに呼んで準備しておく
export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
  } catch {}
}

export function chime() {
  if (!ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;
  // 2つの音を少しずらして重ねる
  [
    [880, 0],
    [1318.5, 0.11],
  ].forEach(([freq, delay]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + delay);
    gain.gain.linearRampToValueAtTime(0.12, now + delay + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.45);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + 0.5);
  });
}
