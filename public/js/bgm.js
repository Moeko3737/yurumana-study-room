// ポモドーロエリアの BGM（環境音）。音声ファイルは使わず、ブラウザの Web Audio でその場で作る。
// 設定は端末ごと（localStorage）。

const KEY = "ym-bgm";
export const BGM_KINDS = [
  { id: "off", label: "OFF" },
  { id: "rain", label: "🌧 雨の音" },
  { id: "noise", label: "🌬 しずかなノイズ" },
];

let memory = { kind: "off", vol: 0.5 };
export function bgmSetting() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    if (v && BGM_KINDS.some((k) => k.id === v.kind)) return { kind: v.kind, vol: Math.min(1, Math.max(0, Number(v.vol) || 0)) };
  } catch {}
  return memory;
}
export function setBgmSetting(v) {
  memory = v;
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {}
}

function noiseBuffer(ctx, seconds, brown) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    // つなぎ目でぷつっと鳴らないように、端を少しなじませる
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      d[len - fade + i] = d[len - fade + i] * (1 - t) + d[i] * t;
    }
  }
  return buf;
}

export class Bgm {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.nodes = [];
    this.kind = "off";
    this.dropTimer = null;
    this.vol = 0.5;
  }

  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  // ブラウザに止められていて、まだ音が出ていないか
  get blocked() {
    return Boolean(this.ctx) && this.kind !== "off" && this.ctx.state !== "running";
  }

  loop(buf, ...filters) {
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    let node = src;
    for (const f of filters) {
      node.connect(f);
      node = f;
    }
    node.connect(this.master);
    src.start();
    this.nodes.push(src, ...filters);
    return src;
  }

  filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  gain(v) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  play(kind, vol = this.vol) {
    this.vol = vol;
    if (kind === "off") return this.stop();
    const ctx = this.ensure();
    if (kind === this.kind && this.nodes.length) return this.setVolume(vol);
    this.clear();
    this.kind = kind;
    if (kind === "noise") {
      // 低めのやわらかいノイズ（ブラウンノイズ）
      this.loop(noiseBuffer(ctx, 6, true), this.filter("lowpass", 420), this.gain(1.1));
    } else if (kind === "rain") {
      // サーッという雨音＋遠くのゴーッ＋ぽつぽつ
      this.loop(noiseBuffer(ctx, 5, false), this.filter("highpass", 500), this.filter("lowpass", 5200), this.gain(0.16));
      this.loop(noiseBuffer(ctx, 6, true), this.filter("lowpass", 300), this.gain(0.6));
      const drop = noiseBuffer(ctx, 0.05, false);
      this.dropTimer = setInterval(() => {
        if (ctx.state !== "running") return;
        const n = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          const t = ctx.currentTime + Math.random() * 0.12;
          const src = ctx.createBufferSource();
          src.buffer = drop;
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.frequency.value = 1800 + Math.random() * 3200;
          bp.Q.value = 4;
          const g = ctx.createGain();
          const peak = 0.05 + Math.random() * 0.12;
          g.gain.setValueAtTime(0, t);
          g.gain.linearRampToValueAtTime(peak, t + 0.004);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04 + Math.random() * 0.05);
          src.connect(bp).connect(g).connect(this.master);
          src.start(t);
          src.stop(t + 0.12);
        }
      }, 120);
    }
    this.fadeTo(vol);
  }

  fadeTo(v, sec = 1.2) {
    if (!this.ctx) return;
    const g = this.master.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(v * v * 0.9, now + sec); // 耳の感じ方に合わせて2乗
  }

  setVolume(v) {
    this.vol = v;
    if (this.kind !== "off") this.fadeTo(v, 0.15);
  }

  clear() {
    clearInterval(this.dropTimer);
    this.dropTimer = null;
    for (const n of this.nodes) {
      try {
        n.stop?.();
      } catch {}
      try {
        n.disconnect();
      } catch {}
    }
    this.nodes = [];
  }

  stop() {
    if (!this.ctx || this.kind === "off") return;
    this.kind = "off";
    this.fadeTo(0, 0.8);
    const nodes = this.nodes;
    const timer = this.dropTimer;
    this.nodes = [];
    this.dropTimer = null;
    setTimeout(() => {
      clearInterval(timer);
      for (const n of nodes) {
        try {
          n.stop?.();
        } catch {}
        try {
          n.disconnect();
        } catch {}
      }
    }, 900);
  }
}
