// 談話室の音声（LiveKit Cloud）。
// 談話室に入ると会話が聞こえる状態でつながり、マイクは本人がオンにしたときだけ使う。
// 録音はしない。

import { api } from "./util.js";

const SDK_URL = "https://cdn.jsdelivr.net/npm/livekit-client@2/dist/livekit-client.umd.min.js";
let sdkPromise = null;

function loadSdk() {
  if (window.LivekitClient) return Promise.resolve(window.LivekitClient);
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SDK_URL;
      s.async = true;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(window.LivekitClient);
      s.onerror = () => {
        sdkPromise = null;
        reject(new Error("音声の部品を読み込めませんでした"));
      };
      document.head.appendChild(s);
    });
  }
  return sdkPromise;
}

export class Voice {
  // onState(state): "off" | "connecting" | "on" | "blocked"（ブラウザが自動再生を止めた）| "error"
  // onSpeakers(ids): 今しゃべっている人の id の配列
  constructor({ onState, onSpeakers }) {
    this.onState = onState;
    this.onSpeakers = onSpeakers;
    this.room = null;
    this.gen = 0; // 入退室が素早く続いたときに、古い処理を無視するための番号
    this.audioEls = new Set();
    this.micOn = false;
  }

  get connected() {
    return Boolean(this.room);
  }

  async join() {
    const gen = ++this.gen;
    this.onState("connecting");
    try {
      const LK = await loadSdk();
      const { url, token } = await api("/api/voice-token", { method: "POST" });
      if (gen !== this.gen) return;
      const room = new LK.Room({ adaptiveStream: false, dynacast: false });
      room
        .on(LK.RoomEvent.TrackSubscribed, (track) => {
          if (track.kind !== "audio") return;
          const el = track.attach();
          el.hidden = true;
          document.body.appendChild(el);
          this.audioEls.add(el);
        })
        .on(LK.RoomEvent.TrackUnsubscribed, (track) => {
          for (const el of track.detach()) {
            el.remove();
            this.audioEls.delete(el);
          }
        })
        .on(LK.RoomEvent.ActiveSpeakersChanged, (speakers) => {
          this.onSpeakers(speakers.map((p) => p.identity));
        })
        .on(LK.RoomEvent.AudioPlaybackStatusChanged, () => {
          this.onState(room.canPlaybackAudio ? "on" : "blocked");
        })
        .on(LK.RoomEvent.Disconnected, () => {
          if (this.room === room) {
            this.cleanup();
            this.onState("off");
          }
        });
      await room.connect(url, token, { autoSubscribe: true });
      if (gen !== this.gen) {
        room.disconnect();
        return;
      }
      this.room = room;
      this.onState(room.canPlaybackAudio ? "on" : "blocked");
    } catch (e) {
      if (gen === this.gen) {
        this.onState("error", e.message);
      }
    }
  }

  // 自動再生が止められたとき、ボタンを押してもらって再開する
  async resume() {
    if (!this.room) return;
    await this.room.startAudio();
    this.onState(this.room.canPlaybackAudio ? "on" : "blocked");
  }

  async setMic(on) {
    if (!this.room) throw new Error("談話室の音声につながっていません");
    await this.room.localParticipant.setMicrophoneEnabled(on);
    this.micOn = on;
  }

  cleanup() {
    for (const el of this.audioEls) el.remove();
    this.audioEls.clear();
    this.room = null;
    this.micOn = false;
    this.onSpeakers([]);
  }

  async leave() {
    this.gen++;
    const room = this.room;
    this.cleanup();
    this.onState("off");
    if (room) await room.disconnect();
  }
}
