// 部屋の中：描画・移動・着席・目標・参加者一覧・チャット・談話室の音声。

import { AREAS, SEATS, MASCOTS, ROOM_W, ROOM_H, ENTRANCE, areaAt, areaInfo, clampPos, REACTIONS } from "./layout.js";
import { Voice } from "./voice.js";
import { api, toast } from "./util.js";
import { occurrences, tokyoDate, hhmm, dayLabel } from "./live.js";
import { findPath, isFree, crossesWall } from "./walls.js";
import { soundSetting, setSoundSetting, unlockAudio, chime } from "./notify.js";
import { pomoPhase, mmss } from "./pomodoro.js";
import { Bgm, BGM_KINDS, bgmSetting, setBgmSetting } from "./bgm.js";
import { FRAMES, frameInfo } from "./frames.js";
import { activeSeason } from "./seasons.js";

// アイコンに枠を重ねる（wrap は .face-wrap）
export function applyFrame(wrap, id) {
  if (!wrap) return;
  const f = id && frameInfo(id);
  let img = wrap.querySelector(".frame");
  wrap.classList.toggle("has-frame", Boolean(f));
  if (!f) return img?.remove();
  if (!img) {
    img = document.createElement("img");
    img.className = "frame";
    img.alt = "";
    img.draggable = false;
    wrap.append(img);
  }
  if (img.getAttribute("src") !== f.src) img.src = f.src;
  img.style.transform = f.scale ? `translate(-50%, -50%) scale(${f.scale})` : "";
}
import { loadStats, renderStats, share, fmt, saveImage } from "./stats.js";

const IDLE_ASK_MS = 2 * 60 * 60 * 1000; // 座ったまま2時間なにも触らなかったら「まだいる？」
const IDLE_WAIT_MS = 15 * 60 * 1000; // 返事がなければ15分後に席を立つ

const SIT_SNAP = 24; // 椅子にこれだけ近づいて止まったら座る
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const $ = (sel, root = document) => root.querySelector(sel);
const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

const SPEED = 260; // 1秒に進む距離（論理座標）
const SEND_EVERY = 90; // 矢印キーで動くとき、位置を送る間隔（ミリ秒）
const MOBILE = window.matchMedia("(max-width: 760px)");

function storage(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    return null;
  }
}

function timeLabel(ts) {
  const d = new Date(ts);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export class RoomView {
  constructor({ me, config, onRemoved }) {
    this.me = me;
    this.config = config;
    this.guest = me.isDemo === true; // ゲスト：見るだけ（チャット・通話・目標・応援はログインが必要）
    this.onRemoved = onRemoved;
    this.isAdmin = me.isAdmin === true;
    if (me.isAdmin === undefined && !this.guest) {
      api("/api/me").then((r) => (this.isAdmin = r.user?.isAdmin === true), () => {});
    }
    this.members = new Map();
    this.avatars = new Map();
    this.chats = {};
    this.chatTab = "all";
    this.unread = 0;
    this.myArea = null;
    this.pomoSlot = null; // ポモドーロの今のコマ（切り替わりを見つける）
    this.frames = []; // 自分が持っている枠
    this.bgm = new Bgm();
    this.keys = new Set();
    this.lastLocalMove = 0;
    this.walkToken = 0;
    this.speakers = new Set();
    this.voiceState = "off";
    // 上のエリア案内をたたんでいるか（端末ごとに覚えておく）
    try {
      this.bannerHidden = localStorage.getItem("ym-banner") === "folded";
    } catch {
      this.bannerHidden = false;
    }
    this.destroyed = false;
    this.cleanups = [];
    this.ready = new Promise((r) => (this.resolveReady = r));

    this.room = $("#room");
    this.stage = $("#stage");
    this.app = $("#app");

    this.voice = new Voice({
      onState: (s, msg) => {
        if (s === "on" && this.voiceState !== "on") this.announce("音声につながりました。マイクはオフです。右下のマイクボタンでオンにできます");
        this.voiceState = s;
        if (s === "error" && msg) toast(msg);
        this.renderBanner();
      },
      onSpeakers: (ids) => {
        this.speakers = new Set(ids);
        $(".call-mic")?.classList.toggle("is-speaking", this.speakers.has(this.me.id) && this.voice.micOn);
        for (const [id, el] of this.avatars) el.classList.toggle("is-speaking", this.speakers.has(id));
      },
    });

    this.drawRoom();
    this.bindInput();
    this.bindChat();
    this.bindSeatBar();
    this.fit();
    this.connect();
    this.initLive();
    this.initStats();
    this.initIdle();
  }

  // ---------- 後片づけ ----------
  on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  destroy() {
    document.body.classList.remove("has-call");
    this.bgm.stop();
    this.destroyed = true;
    this.cleanups.forEach((f) => f());
    clearInterval(this.pingTimer);
    clearInterval(this.liveTimer);
    clearInterval(this.pomoTimer);
    clearInterval(this.idleTimer);
    clearTimeout(this.idleStandTimer);
    clearTimeout(this.retryTimer);
    cancelAnimationFrame(this.raf);
    this.voice.leave();
    if (this.ws) this.ws.close(1000);
    this.room.replaceChildren();
  }

  setMe(me) {
    this.me = me;
  }

  // ---------- 部屋の描画 ----------
  drawRoom() {
    const room = this.room;
    room.replaceChildren();

    // 家具・小物・壁は1枚の絵（scripts/draw-room.mjs で生成）
    const bg = h("img", "room-bg");
    bg.src = "/img/room.svg";
    bg.alt = "";
    bg.draggable = false;
    room.append(bg);

    // 季節の飾り（クリスマスなど）。期間中だけ重ねる
    const season = activeSeason(tokyoDate());
    if (season) {
      const deco = h("img", "room-bg room-deco");
      deco.src = season.src;
      deco.alt = "";
      deco.draggable = false;
      room.append(deco);
    }

    for (const a of AREAS) {
      const label = h("span", "area-label", `${a.emoji} ${a.name}`);
      label.setAttribute("aria-hidden", "true"); // 読み上げでは「一覧から移動」と上の案内でエリアを伝える
      const pos = a.label || { x: a.rect.x + 16, y: a.rect.y + 14 };
      Object.assign(label.style, { left: `${pos.x}px`, top: `${pos.y}px` });
      room.append(label);
    }

    // まなもっち（イラストをそのまま置く）
    for (const m of MASCOTS) {
      const img = h("img", "room-mascot");
      img.src = m.src;
      img.alt = m.label;
      img.draggable = false;
      Object.assign(img.style, { left: `${m.x}px`, top: `${m.y}px`, height: `${m.h}px` });
      room.append(img);
    }

    // ライブ授業エリアの時間割ボード（押すと一覧が開く）
    const board = h("button", "board-btn");
    board.type = "button";
    board.setAttribute("aria-label", "ライブ授業の時間割を見る");
    board.title = "ライブ授業の時間割";
    Object.assign(board.style, { left: "872px", top: "418px" });
    room.append(board);

    // ポモドーロの丸テーブルの上に出すタイマー（動いているときだけ見える）
    const clock = h("div", "pomo-clock");
    clock.setAttribute("aria-hidden", "true");
    clock.append(h("span", "pomo-clock-label"), h("span", "pomo-clock-time pomo-time"));
    Object.assign(clock.style, { left: "555px", top: "515px" });
    room.append(clock);
    this.startPomo();

    // 椅子は絵の上に重ねた、押せる透明のボタン
    for (const s of SEATS) {
      const el = h("button", `seat seat-${s.area}`);
      el.type = "button";
      el.dataset.seat = s.id;
      el.setAttribute("aria-label", `${areaInfo(s.area).name}の席`);
      // 読み上げでは46個の椅子を1つずつ読むより「📋 一覧から移動」が使いやすいので、椅子は読み上げ・Tab移動の対象から外す
      el.setAttribute("aria-hidden", "true");
      el.tabIndex = -1;
      Object.assign(el.style, { left: `${s.x}px`, top: `${s.y}px` });
      room.append(el);
    }
  }

  // 画面の大きさに合わせて部屋を拡大縮小する。スマホでは小さくしすぎず、横にスクロールできるようにする
  fit() {
    const resize = () => {
      const w = this.stage.clientWidth;
      const hgt = this.stage.clientHeight;
      if (!w || !hgt) return;
      const pad = 16;
      // スマホでは上にエリア案内が重なるので、そのぶん空ける
      const top = MOBILE.matches ? 62 : pad;
      // 1px ぶん小さめに：ぴったりだと端数でスクロールバーが出たり消えたりして、
      // （Windows ではスクロールバーが場所をとるので）大きさが変わり続けることがある
      let s = Math.min((w - pad * 2 - 1) / ROOM_W, (hgt - pad - top - 1) / ROOM_H);
      // 縦長のスマホでは高さいっぱいに大きく表示し、横はスクロールで見る（アイコンを押しやすくする）
      if (MOBILE.matches) s = Math.max(s, Math.min(1, (hgt - pad - top) / ROOM_H));
      this.scale = s;
      this.room.style.transform = `scale(${s})`;
      if (!this.sizer) {
        this.sizer = h("div", "sizer");
        this.stage.append(this.sizer);
        this.sizer.append(this.room);
      }
      const sw = ROOM_W * s;
      const sh = ROOM_H * s;
      Object.assign(this.sizer.style, {
        width: `${sw}px`,
        height: `${sh}px`,
        // スマホ・小さいタブレットの縦向きは、上の案内のすぐ下に寄せる（真ん中だと上がぽっかり空く）
        margin: `${MOBILE.matches ? top : Math.max(top, (hgt - sh) / 2)}px ${Math.max(pad, (w - sw) / 2)}px ${pad}px`,
      });
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(this.stage);
    this.cleanups.push(() => ro.disconnect());
  }

  toLogical(clientX, clientY) {
    const r = this.room.getBoundingClientRect();
    return { x: (clientX - r.left) / this.scale, y: (clientY - r.top) / this.scale };
  }

  // 自分が画面の外に出たら、見える位置までスクロールする
  follow(m, center = false) {
    const st = this.stage;
    const r = this.room.getBoundingClientRect();
    const sr = st.getBoundingClientRect();
    const px = r.left + m.x * this.scale;
    const py = r.top + m.y * this.scale;
    if (center) {
      st.scrollBy({ left: px - (sr.left + sr.width / 2), top: py - (sr.top + sr.height / 2), behavior: "smooth" });
      return;
    }
    const margin = 70;
    let dx = 0;
    let dy = 0;
    if (px < sr.left + margin) dx = px - (sr.left + margin);
    if (px > sr.right - margin) dx = px - (sr.right - margin);
    if (py < sr.top + margin) dy = py - (sr.top + margin);
    if (py > sr.bottom - margin) dy = py - (sr.bottom - margin);
    if (dx || dy) st.scrollBy({ left: dx, top: dy, behavior: "smooth" });
  }

  // ---------- 通信 ----------
  connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.retry = this.retry || 0;

    ws.onopen = () => {
      this.retry = 0;
      this.setConn("");
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ t: "ping" }), 25000);
    };
    ws.onmessage = (e) => {
      let data;
      try {
        data = JSON.parse(e.data);
      } catch {
        return;
      }
      this.receive(data);
    };
    ws.onclose = (e) => {
      clearInterval(this.pingTimer);
      if (this.destroyed || ws !== this.ws) return;
      this.voice.leave();
      if (e.code === 4000) {
        this.setConn("別の画面で入室したので、この画面は退室しました", "この画面で入り直す");
        return;
      }
      if (e.code === 4001) return this.onRemoved();
      if (e.code === 4003) {
        const t = this.timeoutUntil ? new Date(this.timeoutUntil).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }) : "";
        this.setConn(`管理人により退室になりました。${t ? `${t}ごろまで` : "しばらく"}入れません。`);
        return;
      }
      const wait = Math.min(15000, 1000 * 2 ** this.retry++);
      this.setConn("つなぎ直しています…");
      this.retryTimer = setTimeout(() => this.connect(), wait);
    };
  }

  setConn(text, action) {
    const el = $("#conn");
    el.replaceChildren();
    el.hidden = !text;
    if (!text) return;
    el.append(text);
    if (action) {
      const b = h("button", "btn btn-small", action);
      b.style.marginLeft = "8px";
      b.onclick = () => {
        this.setConn("つないでいます…");
        this.connect();
      };
      el.append(b);
    }
  }

  send(data) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(data));
  }

  receive(data) {
    switch (data.t) {
      case "welcome": {
        // つなぎ直しのときは、切れる前の自分の状態を覚えておいて、あとで戻してもらう
        const restore = this.lastSelf;
        this.restoring = Boolean(restore); // 入口の位置で「最後の状態」を上書きしない
        this.members.clear();
        for (const el of this.avatars.values()) el.remove();
        this.avatars.clear();
        for (const m of data.members) this.upsert(m, true);
        this.chats = data.chat || {};
        this.attend = data.attend || {};
        this.frames = data.frames || [];
        this.renderChat();
        this.renderPeople();
        this.renderSeats();
        this.onMyAreaChange();
        this.restoring = false;
        if (restore) {
          this.walkToken++;
          this.send({ t: "restore", ...restore });
        }
        const me = this.members.get(this.me.id);
        if (me) requestAnimationFrame(() => this.follow(me));
        this.resolveReady();
        break;
      }
      case "join":
        if (data.member.id !== this.me.id && !this.members.has(data.member.id)) {
          this.announce(`${data.member.name}さんが入室しました（${areaInfo(data.member.area).name}）`);
        }
      // fall through
      case "update":
        if (data.force || (data.instant && data.member.id === this.me.id)) {
          this.walkToken++; // 歩いている途中なら止める
          this.lastLocalMove = 0;
        }
        this.upsert(data.member, Boolean(data.instant));
        if ($("#member-dialog").open && this.memberOpen === data.member.id) this.fillMember(data.member);
        this.renderPeople();
        this.renderSeats();
        if (data.member.id === this.me.id) this.onMyAreaChange();
        break;
      case "leave": {
        const gone = this.members.get(data.id);
        if (gone && gone.id !== this.me.id) this.announce(`${gone.name}さんが退室しました`);
        this.members.delete(data.id);
        this.avatars.get(data.id)?.remove();
        this.avatars.delete(data.id);
        this.renderPeople();
        this.renderSeats();
        break;
      }
      case "chat":
        this.addChat(data.msg);
        break;
      case "react":
        this.updateReactions(data.id, data.reactions);
        break;
      case "timeout":
        this.timeoutUntil = data.until;
        break;
      case "purge":
        for (const ch of Object.keys(this.chats)) this.chats[ch] = this.chats[ch].filter((m) => m.uid !== data.uid);
        for (const occ of Object.keys(this.attend)) this.attend[occ] = this.attend[occ].filter((w) => w.uid !== data.uid);
        this.renderChat();
        break;
      case "stood":
        toast(`🌱 この席で ${fmt(data.sec)} がんばりました`);
        break;
      case "cheered":
        toast(`📣 ${data.from.name}さんが「${data.goal}」を応援してくれました！`, 6000);
        if (soundSetting() === "on") chime();
        break;
      case "attend": {
        const list = (this.attend[data.occ] || []).filter((w) => w.uid !== data.who.uid);
        if (data.on) list.push(data.who);
        this.attend[data.occ] = list;
        if ($("#schedule-dialog").open) this.renderSchedule();
        if (this.myArea === "live") this.renderBanner();
        break;
      }
      case "frames":
        this.frames = data.frames || [];
        for (const id of data.gifts || []) this.showGift(id);
        break;
      case "error": {
        toast(data.message);
        // 席に座れなかったときなどは、サーバーの状態に戻す
        const me = this.members.get(this.me.id);
        if (me) this.placeAvatar(me, true);
        break;
      }
    }
  }

  // ---------- アイコン ----------
  upsert(m, instant = false) {
    const prev = this.members.get(m.id);
    const isMe = m.id === this.me.id;
    // 自分が矢印キーで動いている最中は、少し遅れて届く自分の位置で巻き戻さない
    if (isMe && prev && performance.now() - this.lastLocalMove < 400) {
      m = { ...m, x: prev.x, y: prev.y };
    }
    this.members.set(m.id, m);
    if (isMe && !this.restoring) this.lastSelf = { x: m.x, y: m.y, seat: m.seat, goal: m.goal };

    let el = this.avatars.get(m.id);
    if (!el) {
      el = h("div", "avatar");
      el.setAttribute("aria-hidden", "true"); // だれがどこにいるかは、下の参加者一覧で読み上げる
      if (isMe) {
        el.classList.add("is-me");
        el.id = "me-avatar";
      }
      const body = h("div", "avatar-body");
      const img = h("img", "face");
      img.alt = "";
      img.draggable = false;
      const wrap = h("span", "face-wrap");
      wrap.append(img);
      body.append(h("div", "goal"), wrap, h("div", "name"));
      el.append(body);
      this.room.append(el);
      this.avatars.set(m.id, el);
      instant = true;
    }
    const img = $(".face", el);
    if (img.getAttribute("src") !== m.icon) img.src = m.icon;
    applyFrame($(".face-wrap", el), m.frame);
    $(".name", el).textContent = m.name;
    const goalEl = $(".goal", el);
    // 今日やること：1行で途中まで（全文はカードと、吹き出しにカーソルを乗せたとき）
    goalEl.replaceChildren();
    if (m.goal) {
      goalEl.append(h("span", "goal-text", m.goal));
      if (m.cheers?.length) goalEl.append(h("span", "cheer-count", `📣${m.cheers.length}`));
      goalEl.title = m.goal;
    }
    el.classList.toggle("is-seated", Boolean(m.seat));
    el.classList.toggle("is-speaking", this.speakers.has(m.id));
    // 談話室にいるあいだは、マイクのON／OFFをアイコンの右上に出す（ゲストさんは話せないので出さない）
    let mic = $(".mic", el);
    const showMic = m.area === "lounge" && !m.guest;
    if (showMic && !mic) {
      mic = h("span", "mic", "🎙");
      $(".avatar-body", el).append(mic);
    } else if (!showMic && mic) mic.remove();
    if (showMic) {
      mic.classList.toggle("is-off", !m.mic);
      mic.title = m.mic ? "マイクON" : "マイクOFF";
    }

    this.placeAvatar(m, instant, prev);
  }

  placeAvatar(m, instant, prev) {
    const el = this.avatars.get(m.id);
    if (!el) return;
    const from = prev || this.members.get(m.id);
    const dist = from ? Math.hypot(m.x - from.x, m.y - from.y) : 0;
    const dur = instant ? 0 : Math.min(2.2, Math.max(0.12, dist / SPEED));
    el.style.transitionDuration = `${dur}s`;
    el.style.transform = `translate(${m.x}px, ${m.y}px)`;
    el.style.zIndex = String(100 + Math.round(m.y));
  }

  // ---------- 操作 ----------
  bindInput() {
    // 床や椅子をタップ・クリック
    this.on(this.room, "click", (e) => {
      if (e.target.closest(".board-btn")) return this.openSchedule();
      const p = this.toLogical(e.clientX, e.clientY);
      const me = this.members.get(this.me.id);
      if (me && Math.hypot(p.x - me.x, p.y - me.y) < 24) return this.locate();
      for (const m of this.members.values()) {
        if (m.id !== this.me.id && Math.hypot(p.x - m.x, p.y - m.y) < 24) return this.openMember(m.id);
      }
      const seatEl = e.target.closest(".seat");
      if (seatEl) return this.goToSeat(seatEl.dataset.seat);
      this.walkTo(p.x, p.y);
    });

    // 矢印キー（入力欄にいるときは動かない）
    const isTyping = () => {
      const a = document.activeElement;
      return a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
    };
    const dirs = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    // 談話室では M キーでマイクを切り替える（通話アプリと同じ）
    this.on(window, "keydown", (e) => {
      if ((e.key !== "m" && e.key !== "M") || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping() || document.querySelector("dialog[open]") || !$("#tutorial").hidden) return;
      if (this.myArea !== "lounge" || this.guest || this.voiceState !== "on") return;
      e.preventDefault();
      this.toggleMic().then(() => toast(this.voice.micOn ? "🎙 マイクON" : "🔇 マイクOFF", 1200));
    });
    this.on(window, "keydown", (e) => {
      if (!dirs[e.key] || isTyping() || document.querySelector("dialog[open]")) return;
      if (!$("#tutorial").hidden) return;
      e.preventDefault();
      // 座っているあいだは矢印キーで動かない（うっかり席を立たないように）
      if (this.members.get(this.me.id)?.seat) {
        // 押すたびに案内して、「席を立つ」ボタンを光らせる（押しっぱなしの連続入力では出し直さない）
        if (!e.repeat) {
          toast("座っているあいだは動きません。下の「席を立つ」から立てます");
          const stand = $('#seat-bar [data-act="stand"]');
          stand.classList.remove("is-pulse");
          void stand.offsetWidth;
          stand.classList.add("is-pulse");
        }
        return;
      }
      if (!this.keys.size) {
        this.walkToken++; // タップで歩いている途中なら、矢印キーを優先
        this.startWalking();
      }
      this.keys.add(e.key);
    });
    this.on(window, "keyup", (e) => this.keys.delete(e.key));
    this.on(window, "blur", () => this.keys.clear());
  }

  startWalking() {
    let last = performance.now();
    let lastSent = 0;
    const step = (now) => {
      const me = this.members.get(this.me.id);
      if (!me) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!this.keys.size) {
        this.send({ t: "move", x: me.x, y: me.y });
        this.arrive();
        return;
      }
      let dx = 0;
      let dy = 0;
      for (const k of this.keys) {
        dx += { ArrowLeft: -1, ArrowRight: 1 }[k] || 0;
        dy += { ArrowUp: -1, ArrowDown: 1 }[k] || 0;
      }
      const len = Math.hypot(dx, dy) || 1;
      const delta = { x: (dx / len) * SPEED * dt, y: (dy / len) * SPEED * dt };
      // 壁や仕切りの角にぶつかったら、少し向きを変えてすべるように進む
      const ok = (p) => !crossesWall(me, p) && (isFree(p) || !isFree(me));
      let pos = { x: me.x, y: me.y };
      for (const deg of [0, 30, -30, 60, -60]) {
        const r = (deg * Math.PI) / 180;
        const c = clampPos(
          me.x + delta.x * Math.cos(r) - delta.y * Math.sin(r),
          me.y + delta.x * Math.sin(r) + delta.y * Math.cos(r)
        );
        if ((c.x !== me.x || c.y !== me.y) && ok(c)) {
          pos = c;
          break;
        }
      }
      const moved = { ...me, x: pos.x, y: pos.y, seat: null, area: areaAt(pos.x, pos.y) };
      this.members.set(me.id, moved);
      this.lastLocalMove = now;
      this.placeAvatar(moved, true);
      if (me.seat) this.renderSeatBar();
      if (moved.area !== this.myArea) this.onMyAreaChange();
      if (now - lastSent > SEND_EVERY) {
        this.send({ t: "move", x: pos.x, y: pos.y });
        lastSent = now;
        this.follow(moved);
      }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  // 壁をよけて、入口を通る道で歩く
  async walkTo(x, y) {
    const me = this.members.get(this.me.id);
    if (!me) return;
    const token = ++this.walkToken;
    const target = clampPos(x, y);
    const path = findPath(me, target);
    if (!path) return toast("そこには行けないみたい");
    let cur = me;
    for (const p of path) {
      if (token !== this.walkToken) return;
      const moved = { ...cur, x: p.x, y: p.y, seat: null, area: areaAt(p.x, p.y) };
      const dur = Math.min(2.2, Math.max(0.12, Math.hypot(p.x - cur.x, p.y - cur.y) / SPEED));
      this.members.set(me.id, moved);
      // 届いた自分の位置で巻き戻さないよう、歩き終わるまで自分の動きを優先する
      this.lastLocalMove = performance.now() + dur * 1000;
      this.placeAvatar(moved, false, cur);
      this.send({ t: "move", x: p.x, y: p.y });
      this.follow(moved);
      if (cur.seat) this.renderSeatBar();
      if (moved.area !== this.myArea) setTimeout(() => token === this.walkToken && this.onMyAreaChange(), dur * 500);
      cur = moved;
      await sleep(dur * 1000);
    }
    if (token === this.walkToken) {
      this.onMyAreaChange();
      this.arrive();
    }
  }

  // 止まった場所が空いている椅子の上なら、座る
  arrive() {
    const me = this.members.get(this.me.id);
    if (!me || me.seat) return;
    let best = null;
    let bestD = SIT_SNAP;
    for (const s of SEATS) {
      const d = Math.hypot(s.x - me.x, s.y - me.y);
      if (d <= bestD && !this.occupiedBy(s.id) && !crossesWall(me, s)) {
        best = s;
        bestD = d;
      }
    }
    if (best) this.sitAt(best);
  }

  // ---------- 画面読み上げ ----------
  // 読み上げソフトだけに届くお知らせ（見た目と音には出ない）
  announce(text) {
    const box = $("#sr-live");
    if (!box || !text) return;
    const p = document.createElement("p");
    p.textContent = text;
    box.append(p);
    while (box.childElementCount > 5) box.firstElementChild.remove();
    setTimeout(() => p.remove(), 15000);
  }

  // 場所の一覧：エリアごとの人数と空き席。選ぶと空いている席まで歩いて座る
  openPlaces() {
    const d = $("#places-dialog");
    const list = $(".places-list", d);
    list.replaceChildren();
    const me = this.members.get(this.me.id);
    const members = [...this.members.values()];
    const taken = new Set(members.filter((m) => m.seat).map((m) => m.seat));
    for (const a of AREAS) {
      const here = members.filter((m) => m.area === a.id);
      const seats = SEATS.filter((s) => s.area === a.id);
      const free = seats.filter((s) => !taken.has(s.id));
      const names = here.map((m) => (m.id === this.me.id ? "自分" : m.name)).join("、");
      const b = h("button", "btn place-btn");
      b.type = "button";
      const mine = me?.area === a.id;
      b.append(
        h("span", "place-name", `${a.emoji} ${a.name}${mine ? "（いまここ）" : ""}`),
        h("span", "place-meta", `${here.length}人${names ? `（${names}）` : ""}・空き${free.length}席`)
      );
      b.disabled = !free.length && !(me?.seat && seats.some((s) => s.id === me.seat));
      b.onclick = () => {
        d.close();
        if (me?.seat && seats.some((s) => s.id === me.seat)) return this.announce("もうこのエリアの席に座っています");
        // いまいる場所からいちばん近い空き席へ
        const target = free.slice().sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y))[0];
        if (!target) return;
        if (me?.seat) this.send({ t: "stand" });
        this.announce(`${a.name}の空いている席へ移動します`);
        this.walkTo(target.x, target.y);
      };
      list.append(b);
    }
    if (me?.seat) {
      const up = h("button", "btn btn-ghost place-btn", "🚶 席を立って通路へもどる");
      up.type = "button";
      up.onclick = () => {
        d.close();
        this.send({ t: "stand" });
        this.walkTo(ENTRANCE.x, ENTRANCE.y);
      };
      list.append(up);
    }
    d.showModal();
  }

  goToSeat(seatId) {
    const who = this.occupiedBy(seatId);
    if (who && who.id === this.me.id) return;
    if (who) return toast(`${who.name}さんが座っています`);
    const seat = SEATS.find((s) => s.id === seatId);
    this.walkTo(seat.x, seat.y);
  }

  sitAt(seat) {
    const me = this.members.get(this.me.id);
    this.send({ t: "sit", seat: seat.id });
    this.announce(seat.booth ? `ブース${seat.booth}に座りました` : `${areaInfo(seat.area).name}の席に座りました`);
    if (this.guest) return;
    const area = areaInfo(seat.area);
    this.openGoalDialog({
      title: area.prompt || "今日はここで、何をしますか？",
      placeholder: area.placeholder,
      ok: "決定",
      cancel: "あとで",
      goal: me.goal || "",
      onOk: (goal) => this.send({ t: "goal", goal }),
    });
  }

  occupiedBy(seatId) {
    for (const m of this.members.values()) if (m.seat === seatId) return m;
    return null;
  }

  openGoalDialog({ title, ok, goal, onOk, placeholder, cancel = "やめる" }) {
    const dialog = $("#sit-dialog");
    const input = $('input[name="goal"]', dialog);
    $('button[value="cancel"]', dialog).textContent = cancel;
    input.placeholder = placeholder || "例：授業の復習、漫画のネームを描く";
    $(".dialog-title", dialog).textContent = title;
    $('button[value="ok"]', dialog).textContent = ok;
    input.value = goal;
    const onKey = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        dialog.close("ok");
      }
    };
    input.addEventListener("keydown", onKey);
    dialog.addEventListener(
      "close",
      () => {
        input.removeEventListener("keydown", onKey);
        if (dialog.returnValue === "ok") onOk(input.value);
      },
      { once: true }
    );
    dialog.returnValue = "";
    dialog.showModal();
    input.focus();
  }

  bindSeatBar() {
    const bar = $("#seat-bar");
    this.on(bar, "click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      const me = this.members.get(this.me.id);
      if (!me) return;
      if (act === "stand") this.send({ t: "stand" });
      if (act === "goal") {
        this.openGoalDialog({
          title: "目標を変える",
          ok: "変える",
          cancel: "やめる",
          goal: me.goal || "",
          onOk: (goal) => this.send({ t: "goal", goal }),
        });
      }
    });
  }

  renderSeatBar() {
    const me = this.members.get(this.me.id);
    const bar = $("#seat-bar");
    bar.hidden = !(me && me.seat);
    $('[data-act="goal"]', bar).hidden = this.guest;
    if (me) $(".seat-goal", bar).textContent = me.goal ? `🎯 ${me.goal}` : "";
  }

  renderSeats() {
    const taken = new Set([...this.members.values()].filter((m) => m.seat).map((m) => m.seat));
    for (const el of this.room.querySelectorAll(".seat")) {
      el.classList.toggle("is-taken", taken.has(el.dataset.seat));
    }
    this.renderSeatBar();
  }

  // ---------- エリアが変わったとき ----------
  onMyAreaChange() {
    const me = this.members.get(this.me.id);
    if (!me) return;
    const area = me.area;
    if (area === this.myArea) return this.renderBanner();
    const before = this.myArea;
    this.myArea = area;
    if (before) {
      const others = [...this.members.values()].filter((m) => m.area === area && m.id !== this.me.id);
      this.announce(`${areaInfo(area).name}に入りました。${others.length ? `${others.map((m) => m.name).join("、")}さんがいます` : "ほかにはだれもいません"}`);
    }

    // 談話室に入ったら音声につなぎ、出たら切る
    if (this.config.voiceEnabled && !this.guest) {
      if (area === "lounge" && !this.voice.connected) {
        // サーバーが位置を受け取ってから入室券を頼む
        setTimeout(() => {
          if (this.myArea === "lounge") this.voice.join();
        }, 400);
      }
      if (before === "lounge" && area !== "lounge") this.voice.leave();
    }
    // ポモドーロエリアの BGM：入ったら流し、出たら止める
    if (area === "pomodoro") {
      const b = bgmSetting();
      if (b.kind !== "off") this.bgm.play(b.kind, b.vol);
    } else if (before === "pomodoro") {
      this.bgm.stop();
    }
    this.renderBanner();
    this.renderChatTabs();
    if (this.chatTab === "area") this.renderChat();
  }

  async toggleMic() {
    if (this.guest) return toast("通話は、ログインすると使えます");
    if (this.myArea !== "lounge") return toast("マイクは☕談話室の中で使えます");
    if (!this.config.voiceEnabled) return toast("音声はまだ準備中です");
    if (this.voiceState !== "on") return toast("音声につながってから使えます");
    const on = !this.voice.micOn;
    try {
      await this.voice.setMic(on);
      this.send({ t: "mic", on });
      this.announce(on ? "マイクをオンにしました。みんなに声が聞こえます" : "マイクをオフにしました");
    } catch (e) {
      toast(
        e && e.name === "NotAllowedError"
          ? "マイクの使用が許可されませんでした。ブラウザの設定を確認してください"
          : "マイクをオンにできませんでした"
      );
    }
    this.renderBanner();
  }

  renderBanner() {
    this.renderDock();
    const el = $("#area-banner");
    el.replaceChildren();
    if (!this.myArea) return;
    const a = areaInfo(this.myArea);
    // たたむ（︿）・ひらく（﹀）ボタン。たたんでもエリア名は見えるように
    const folded = this.bannerHidden;
    el.classList.toggle("is-folded", folded);
    const toggle = h("button", "icon-btn banner-toggle");
    toggle.type = "button";
    toggle.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    toggle.setAttribute("aria-label", folded ? "案内をひらく" : "案内をたたむ");
    toggle.setAttribute("aria-expanded", String(!folded));
    toggle.title = folded ? "案内をひらく" : "案内をたたむ";
    toggle.onclick = () => this.setBannerFolded(!folded);
    const title = h("button", "banner-title", `${a.emoji} ${a.name}`);
    title.type = "button";
    // たたんでいるときは押すとひらく。スマホでは押すと説明が開く
    title.onclick = () => (folded ? this.setBannerFolded(false) : el.classList.toggle("is-open"));
    const places = h("button", "btn btn-small btn-ghost places-open", "📋 一覧から移動");
    places.type = "button";
    places.onclick = () => this.openPlaces();
    el.append(toggle, title, places);
    if (folded) return;
    el.append(
      h(
        "div",
        "note",
        a.note ||
          (MOBILE.matches
            ? "行きたい場所をタップすると移動します。椅子まで行くと座れます。"
            : "行きたい場所をクリック、または矢印キーで移動します。椅子まで行くと座れます。")
      )
    );

    if (this.myArea === "live") el.append(this.liveBox());
    if (this.myArea === "pomodoro") el.append(this.pomoBox());

    if (this.myArea === "lounge") {
      const box = h("div", "voice");
      if (this.guest) {
        box.append(h("span", "voice-state", "🔇 通話とチャットは、ログインすると使えます"));
      } else if (!this.config.voiceEnabled) {
        box.append(h("span", "voice-state", "🔇 音声はまだ準備中です。チャットで話せます。"));
      } else {
        const s = this.voiceState;
        const label = {
          off: "🔇 音声につないでいません",
          connecting: "⏳ 音声につないでいます…",
          on: "🔊 会話が聞こえる状態です",
          blocked: "🔈 ブラウザが音声を止めています",
          error: "⚠️ 音声につながりませんでした",
        }[s];
        box.append(h("span", "voice-state", label));
        if (s === "blocked") {
          const b = h("button", "btn btn-small btn-primary", "音声を聞く");
          b.onclick = () => this.voice.resume();
          box.append(b);
        }
        if (s === "error" || s === "off") {
          const b = h("button", "btn btn-small", "もう一度つなぐ");
          b.onclick = () => this.voice.join();
          box.append(b);
        }
        if (s === "on") box.append(h("span", "voice-state", MOBILE.matches ? "マイクは右下の大きいボタンで切り替えます" : "マイクは右下の大きいボタンで切り替えます（Mキーでも）"));
      }
      el.append(box);
    }
  }

  // ---------- ポモドーロ ----------
  startPomo() {
    clearInterval(this.pomoTimer);
    this.pomoTimer = setInterval(() => this.tickPomo(), 1000);
    this.tickPomo();
  }

  bell() {
    if (soundSetting() === "off") return;
    chime();
    setTimeout(chime, 450);
  }

  tickPomo() {
    const p = pomoPhase();
    // 集中と休憩が切り替わったら、エリアにいる人に知らせる
    if (this.pomoSlot !== null && (p.slot !== this.pomoSlot.slot || p.kind !== this.pomoSlot.kind) && this.myArea === "pomodoro") {
      this.bell();
      toast(p.kind === "focus" ? "🍅 集中タイム。25分がんばろう！" : "☕ 休憩タイム。5分ひと息つきましょう", 5000);
    }
    this.pomoSlot = { slot: p.slot, kind: p.kind };
    for (const el of document.querySelectorAll(".pomo-time")) el.textContent = mmss(p.remain);
    for (const el of document.querySelectorAll(".pomo-label")) el.textContent = p.kind === "focus" ? "🍅 集中タイム" : "☕ 休憩タイム";
    const clock = $(".pomo-clock");
    if (clock) {
      clock.classList.toggle("is-break", p.kind === "break");
      clock.style.setProperty("--done", `${Math.round((1 - p.remain / p.total) * 360)}deg`);
      $(".pomo-clock-label", clock).textContent = p.kind === "focus" ? "集中" : "休憩";
    }
  }

  pomoBox() {
    const box = h("div", "pomo-box");
    box.append(h("span", "pomo-label"), h("b", "pomo-time pomo-big"));
    box.append(this.bgmBox());
    queueMicrotask(() => this.tickPomo());
    return box;
  }

  bgmBox() {
    const set = bgmSetting();
    const row = h("div", "bgm");
    row.append(h("span", "bgm-title", "🎧 BGM"));
    const seg = h("div", "bgm-seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "BGM");
    for (const k of BGM_KINDS) {
      const b = h("button", `bgm-opt ${set.kind === k.id ? "is-on" : ""}`, k.label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(set.kind === k.id));
      b.onclick = () => {
        setBgmSetting({ ...bgmSetting(), kind: k.id });
        this.bgm.play(k.id, bgmSetting().vol);
        this.renderBanner();
      };
      seg.append(b);
    }
    row.append(seg);
    if (set.kind !== "off") {
      const vol = h("input", "bgm-vol");
      Object.assign(vol, { type: "range", min: "0", max: "1", step: "0.05", value: String(set.vol) });
      vol.setAttribute("aria-label", "BGMの音量");
      vol.oninput = () => {
        const v = Number(vol.value);
        setBgmSetting({ ...bgmSetting(), vol: v });
        this.bgm.setVolume(v);
      };
      row.append(h("span", "bgm-vol-icon", "🔈"), vol);
      if (this.bgm.blocked) {
        const p = h("button", "btn btn-small btn-primary", "▶ 音を流す");
        p.type = "button";
        p.onclick = () => {
          this.bgm.ensure();
          setTimeout(() => this.renderBanner(), 200);
        };
        row.append(p);
      }
    }
    return row;
  }

  // ---------- アイコンの枠 ----------
  myFrame() {
    return this.members.get(this.me.id)?.frame || null;
  }

  wearFrame(id) {
    this.send({ t: "frame", id: id || null });
  }

  showGift(id) {
    const f = frameInfo(id);
    if (!f) return;
    const d = $("#gift-dialog");
    // チュートリアルやほかのダイアログが出ているときは、終わってから出す
    if (document.querySelector("dialog[open]") || !$("#tutorial").hidden) {
      if (!this.destroyed) setTimeout(() => this.showGift(id), 1000);
      return;
    }
    $(".gift-face img:not(.frame)", d).src = this.me.icon;
    applyFrame($(".gift-face", d), id);
    $(".gift-name", d).textContent = `「${f.name}」の枠`;
    $(".gift-how", d).textContent = f.gift || (f.id === "starter" ? "自習室へようこそ！ はじめての枠をどうぞ🌱" : `${f.how.replace("ともらえます", "")}、おめでとう！`);
    d.onclose = () => {
      if (d.returnValue === "wear") {
        this.wearFrame(id);
        toast(`「${f.name}」の枠をつけました`);
      }
      const next = (this.giftQueue || []).shift();
      if (next) setTimeout(() => this.showGift(next), 300);
    };
    d.showModal();
  }

  // プロフィール画面の枠えらび（app.js から呼ぶ）
  renderFramePicker(box, previewWrap) {
    box.replaceChildren();
    if (this.guest) return;
    box.append(h("p", "frame-pick-title", "アイコンの枠"));
    const list = h("div", "frame-list");
    const current = this.myFrame();
    const item = (id, label, owned, how) => {
      const b = h("button", `frame-opt ${current === id ? "is-on" : ""} ${owned ? "" : "is-locked"}`);
      b.type = "button";
      const face = h("span", "face-wrap small");
      const img = h("img");
      img.src = this.me.icon;
      img.alt = "";
      face.append(img);
      applyFrame(face, id);
      b.append(face, h("span", "frame-opt-name", owned ? label : `🔒 ${label}`));
      b.title = owned ? label : how;
      b.setAttribute("aria-pressed", String(current === id));
      b.onclick = () => {
        if (!owned) return toast(how, 4500);
        this.wearFrame(id);
        applyFrame(previewWrap, id);
        for (const o of list.children) o.classList.toggle("is-on", o === b);
      };
      return b;
    };
    list.append(item(null, "なし", true, ""));
    for (const f of FRAMES) {
      const owned = this.frames.includes(f.id);
      // 期間限定でまだ持っていない枠は、期間が終わったら一覧に出さない
      if (!owned && f.window && new Date().toISOString().slice(0, 10) > f.window.until) continue;
      list.append(item(f.id, f.name, owned, f.how));
    }
    box.append(list);
  }

  // ---------- 参加者一覧 ----------
  renderPeople() {
    const list = $("#people-list");
    const people = [...this.members.values()].sort((a, b) => {
      if (a.id === this.me.id) return -1;
      if (b.id === this.me.id) return 1;
      return a.name.localeCompare(b.name, "ja");
    });
    $("#people-count").textContent = String(people.length);
    $("#dock .dock-count").textContent = String(people.length);
    list.replaceChildren(
      ...people.map((m) => {
        const li = h("li");
        const b = h("div", `person ${m.id === this.me.id ? "is-me" : ""}`);
        b.setAttribute("role", "button");
        b.tabIndex = 0;
        const img = h("span", "face-wrap small");
        const face = h("img");
        face.src = m.icon;
        face.alt = "";
        img.append(face);
        applyFrame(img, m.frame);
        const a = areaInfo(m.area);
        const seat = m.seat && SEATS.find((s) => s.id === m.seat);
        const where = seat?.booth ? `${a.emoji} ブース${seat.booth}で視聴中` : `${a.emoji} ${a.short || a.name}${m.seat ? "・着席中" : ""}`;
        b.append(
          img,
          h("span", "p-name", `${m.name}${m.id === this.me.id ? "（自分）" : ""}${m.mic ? " 🎙" : m.area === "lounge" && !m.guest ? " 🔇" : ""}`),
          h("span", "p-area", where),
          this.goalLine(m)
        );
        const cheer = this.cheerButton(m, true);
        if (cheer) b.append(cheer);
        b.onclick = () => {
          if (MOBILE.matches) this.setPeopleOpen(false);
          this.pulse(m.id, true);
        };
        b.onkeydown = (e) => e.key === "Enter" && b.onclick();
        li.append(b);
        return li;
      })
    );
  }

  // ---------- チャット ----------
  bindChat() {
    const open = storage("ym-chat-open");
    // スマホでは最初はチャットを閉じて、部屋を広く見せる
    this.setChatOpen(MOBILE.matches ? false : open === null ? true : open === "1");
    this.bindDock();

    this.on($("#chat-toggle"), "click", () => this.setChatOpen(this.app.classList.contains("chat-closed")));
    this.on($(".chat-close"), "click", () => this.setChatOpen(false));
    this.on($(".chat-sound"), "click", () => this.setSound(soundSetting() !== "on"));
    this.on($("#sound-dialog"), "close", () => {
      const v = $("#sound-dialog").returnValue;
      this.setSound(v === "on", v !== "on");
    });
    // 通知音がオンなら、最初の操作で音を出せるよう準備する
    const unlock = () => {
      if (soundSetting() !== "off") unlockAudio(); // ポモドーロのベルにも使う
      if (this.bgm.blocked) {
        this.bgm.ensure();
        setTimeout(() => this.myArea === "pomodoro" && this.renderBanner(), 200);
      }
    };
    this.on(window, "pointerdown", unlock);
    this.on(window, "keydown", unlock);
    this.renderSoundBtn();

    for (const tab of document.querySelectorAll(".chat-tabs .tab")) {
      this.on(tab, "click", () => {
        if (tab.disabled) return;
        this.chatTab = tab.dataset.ch;
        this.renderChatTabs();
        this.renderChat();
      });
    }

    const form = $(".chat-form");
    const ta = $("textarea", form);
    const submit = () => {
      const text = ta.value.trim();
      if (!text) return;
      const ch = this.chatTab === "all" ? "all" : this.myArea;
      this.send({ t: "chat", ch, text });
      ta.value = "";
      ta.style.height = "";
      if (soundSetting() === null && !this.soundAsked) {
        this.soundAsked = true;
        setTimeout(() => $("#sound-dialog").showModal(), 300);
      }
    };
    this.on(form, "submit", (e) => {
      e.preventDefault();
      submit();
    });
    this.on(ta, "keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !MOBILE.matches) {
        e.preventDefault();
        submit();
      }
    });
    this.on(ta, "input", () => {
      ta.style.height = "";
      ta.style.height = `${Math.min(120, ta.scrollHeight)}px`;
    });
  }

  setSound(on, quiet = false) {
    setSoundSetting(on ? "on" : "off");
    if (on) {
      unlockAudio();
      setTimeout(chime, 60); // どんな音か1回鳴らす
      toast("🔔 新着チャットの通知音をオンにしました");
    } else if (!quiet) {
      toast("🔕 通知音をオフにしました");
    }
    this.renderSoundBtn();
  }

  renderSoundBtn() {
    const b = $(".chat-sound");
    const on = soundSetting() === "on";
    b.textContent = on ? "🔔" : "🔕";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? "通知音：オン（押すとオフ）" : "通知音：オフ（押すとオン）");
  }

  setChatOpen(open) {
    this.app.classList.toggle("chat-closed", !open);
    if (open && MOBILE.matches) this.app.classList.remove("people-open");
    this.renderDock();
    storage("ym-chat-open", open ? "1" : "0");
    if (open) {
      this.unread = 0;
      this.renderUnread();
      const log = $(".chat-log");
      log.scrollTop = log.scrollHeight;
    }
  }

  renderUnread() {
    for (const el of document.querySelectorAll("#chat-toggle .unread, #dock .unread")) {
      el.hidden = !this.unread;
      el.textContent = this.unread > 9 ? "9+" : String(this.unread);
    }
  }

  renderChatTabs() {
    const areaTab = $('.chat-tabs [data-ch="area"]');
    const hasAreaChat = this.myArea && this.myArea !== "hall";
    const info = areaInfo(this.myArea);
    areaTab.textContent = hasAreaChat ? `${info.emoji} ${info.short || info.name}` : "このエリア";
    for (const t of document.querySelectorAll(".chat-tabs .tab")) {
      t.classList.toggle("is-active", t.dataset.ch === this.chatTab);
      t.setAttribute("role", "tab");
      t.setAttribute("aria-selected", String(t.dataset.ch === this.chatTab));
    }
  }

  currentChannel() {
    if (this.chatTab === "all") return "all";
    return this.myArea && this.myArea !== "hall" ? this.myArea : null;
  }

  renderChat() {
    this.renderChatTabs();
    const log = $(".chat-log");
    const ta = $(".chat-form textarea");
    if (this.guest) {
      ta.disabled = true;
      ta.placeholder = "ログインすると書き込めます";
      const li = h("li", "chat-empty chat-locked", "💬 チャットは、ログインした人だけが読んだり書いたりできます。\n");
      const b = h("button", "btn btn-primary btn-small", "ログイン・登録する");
      b.type = "button";
      b.onclick = async () => {
        await fetch("/api/me", { method: "DELETE" }).catch(() => {});
        location.reload();
      };
      li.append(b);
      log.replaceChildren(li);
      return;
    }
    const ch = this.currentChannel();
    ta.disabled = !ch;
    ta.placeholder = ch ? (MOBILE.matches ? "メッセージ" : "メッセージ（Enterで送信）") : "エリアに入ると書き込めます";
    if (!ch) {
      log.replaceChildren(
        h("li", "chat-empty", "通路にはエリアのチャットがありません。エリアに入ると、そこにいる人と話せます。")
      );
      return;
    }
    const msgs = this.chats[ch] || [];
    if (!msgs.length) {
      log.replaceChildren(
        h(
          "li",
          "chat-empty",
          ch === "all"
            ? "まだメッセージはありません。\n「こんばんは」から始めてみる？\n\n🕒 誰もいなくなって3時間たつと、チャットは消えます"
            : "このエリアのチャットはまだ静かです。"
        )
      );
      return;
    }
    log.replaceChildren(...msgs.map((m) => this.chatItem(m)));
    log.scrollTop = log.scrollHeight;
  }

  chatItem(m) {
    const li = h("li", "msg");
    const img = h("img");
    img.src = m.icon;
    img.alt = "";
    const body = h("div");
    const head = h("div", "msg-head", m.name);
    const t = h("time", "", timeLabel(m.ts));
    t.dateTime = new Date(m.ts).toISOString();
    head.append(t);
    body.append(head, h("div", "msg-text", m.text), this.reactRow(m));
    li.dataset.id = m.id;
    li.append(img, body);
    return li;
  }

  // ---------- チャットのリアクション ----------
  reactRow(m) {
    const row = h("div", "msg-reacts");
    for (const [emoji, who] of Object.entries(m.reactions || {})) {
      if (!who.length) continue;
      const mine = who.some((w) => w.uid === this.me.id);
      const b = h("button", `react-chip ${mine ? "is-mine" : ""}`);
      b.type = "button";
      b.append(h("span", "react-emoji", emoji), h("span", "react-count", String(who.length)));
      b.title = who.map((w) => w.name).join("、");
      b.setAttribute("aria-label", `${emoji} ${who.length}人（${b.title}）${mine ? "。押すとはずします" : "。押すとつけます"}`);
      b.onclick = () => this.send({ t: "react", id: m.id, emoji });
      row.append(b);
    }
    const add = h("button", "react-add", "☺︎＋");
    add.type = "button";
    add.title = "リアクションする";
    add.setAttribute("aria-label", "リアクションする");
    add.setAttribute("aria-expanded", "false");
    add.onclick = () => {
      const open = row.querySelector(".react-pick");
      if (open) {
        open.remove();
        add.setAttribute("aria-expanded", "false");
        return;
      }
      const pick = h("div", "react-pick");
      for (const emoji of REACTIONS) {
        const e = h("button", "react-pick-btn", emoji);
        e.type = "button";
        e.setAttribute("aria-label", `${emoji} をつける`);
        e.onclick = () => {
          this.send({ t: "react", id: m.id, emoji });
          pick.remove();
          add.setAttribute("aria-expanded", "false");
        };
        pick.append(e);
      }
      row.append(pick);
      add.setAttribute("aria-expanded", "true");
      // いちばん下のメッセージなら、ピッカーが見えるようにスクロール
      const log = row.closest(".chat-log");
      if (log && log.scrollHeight - log.scrollTop - log.clientHeight < 80) log.scrollTop = log.scrollHeight;
    };
    row.append(add);
    return row;
  }

  updateReactions(id, reactions) {
    let found = null;
    for (const list of Object.values(this.chats)) {
      const m = list.find((x) => x.id === id);
      if (m) {
        m.reactions = reactions;
        found = m;
      }
    }
    if (!found) return;
    const li = document.querySelector(`.chat-log li[data-id="${id}"]`);
    if (li) $(".msg-reacts", li).replaceWith(this.reactRow(found));
  }

  addChat(m) {
    (this.chats[m.ch] ||= []).push(m);
    if (this.chats[m.ch].length > 100) this.chats[m.ch].shift();
    const visible = this.currentChannel() === m.ch;
    const chatOpen = !this.app.classList.contains("chat-closed");
    if (visible) this.renderChat();
    const relevant = m.ch === "all" || m.ch === this.myArea;
    if (relevant && m.uid !== this.me.id) this.announce(`チャット、${m.name}さん：${m.text}`);
    if (relevant && m.uid !== this.me.id && soundSetting() === "on" && Date.now() - (this.lastChime || 0) > 2500) {
      this.lastChime = Date.now();
      chime();
    }
    if (relevant && m.uid !== this.me.id && (!chatOpen || !visible)) {
      this.unread++;
      this.renderUnread();
    }
  }

  // ---------- ライブ授業 ----------
  initLive() {
    this.classes = [];
    this.attend = this.attend || {};
    this.notified = new Set();
    api("/api/schedule")
      .then((d) => {
        this.classes = d.classes || [];
        this.tickLive();
      })
      .catch(() => {});
    this.liveTimer = setInterval(() => this.tickLive(), 30000);
    this.on($("#schedule-dialog .schedule-list"), "click", (e) => {
      const btn = e.target.closest("[data-occ]");
      if (!btn) return;
      const on = btn.getAttribute("aria-pressed") !== "true";
      this.send({ t: "attend", occ: btn.dataset.occ, on });
    });
  }

  // 30秒ごと：始まる10分前のお知らせと、案内の「あと◯分」の更新
  tickLive() {
    const now = new Date();
    for (const o of occurrences(this.classes, now, 1)) {
      const min = (o.start - now) / 60000;
      if (min > 0 && min <= 10 && !this.notified.has(o.occ)) {
        this.notified.add(o.occ);
        toast(`📡 ${Math.ceil(min)}分後に「${o.cls.title}」のライブ授業が始まります`, 9000);
      }
    }
    if (this.myArea === "live") this.renderBanner();
  }

  liveBox() {
    const box = h("div", "voice live-next");
    const now = new Date();
    const today = tokyoDate(now);
    const next = occurrences(this.classes, now, 1).find((o) => o.date === today);
    let text;
    if (!this.classes.length) text = "📅 時間割はまだ登録されていません";
    else if (!next) text = "📅 今日のライブ授業はもうありません";
    else if (next.start <= now) text = `🔴 いま配信中：${next.cls.title}（〜${hhmm(next.end)}）`;
    else {
      const min = Math.ceil((next.start - now) / 60000);
      const wait = min < 60 ? `あと${min}分` : `あと${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ""}`;
      text = `⏰ このあと ${hhmm(next.start)}〜 ${next.cls.title}（${wait}）`;
    }
    box.append(h("span", "voice-state", text));
    const n = next ? (this.attend[next.occ] || []).length : 0;
    if (n) box.append(h("span", "voice-state", `👀 ${n}人が見る予定`));
    const b = h("button", "btn btn-small", "📅 時間割");
    b.onclick = () => this.openSchedule();
    box.append(b);
    return box;
  }

  openSchedule() {
    this.renderSchedule();
    $("#schedule-dialog").showModal();
  }

  renderSchedule() {
    const list = $("#schedule-dialog .schedule-list");
    const now = new Date();
    const items = occurrences(this.classes, now, 7);
    if (!items.length) {
      list.replaceChildren(
        h("li", "chat-empty", this.classes.length ? "この1週間のライブ授業はありません。" : "まだ時間割が登録されていません。")
      );
      return;
    }
    let lastDate = null;
    const nodes = [];
    for (const o of items) {
      if (o.date !== lastDate) {
        nodes.push(h("li", "schedule-day", dayLabel(o.date, now)));
        lastDate = o.date;
      }
      const li = h("li", "schedule-item");
      const live = o.start <= now;
      const time = h("div", "schedule-time", `${hhmm(o.start)}〜${hhmm(o.end)}`);
      if (live) time.append(h("span", "onair", "配信中"));
      const title = h("div", "schedule-title", o.cls.title);
      if (o.cls.url) {
        const a = h("a", "", "公式ページ ↗");
        a.href = o.cls.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        title.append(" ", a);
      }
      const theme = o.cls.sessions?.[o.date];
      if (theme) title.append(h("div", "schedule-theme", theme));
      const sub = h("div", "schedule-sub", [o.cls.teacher, o.cls.note].filter(Boolean).join("・"));
      if (o.cls.syllabus) {
        const a = h("a", "", "シラバス ↗");
        a.href = o.cls.syllabus;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        sub.append(sub.textContent ? "　" : "", a);
      }
      if (sub.textContent) title.append(sub);
      const who = this.attend[o.occ] || [];
      const mine = who.some((w) => w.uid === this.me.id);
      const faces = h("div", "schedule-faces");
      for (const w of who.slice(0, 6)) {
        const img = h("img");
        img.src = w.icon;
        img.alt = w.name;
        img.title = w.name;
        faces.append(img);
      }
      if (who.length > 6) faces.append(h("span", "", `+${who.length - 6}`));
      const btn = h("button", `btn btn-small ${mine ? "btn-primary" : "btn-ghost"}`, mine ? "👀 見る！" : "見る");
      btn.type = "button";
      btn.dataset.occ = o.occ;
      btn.setAttribute("aria-pressed", String(mine));
      if (this.guest) btn.hidden = true;
      li.append(time, title, faces, btn);
      nodes.push(li);
    }
    list.replaceChildren(...nodes);
  }

  // ---------- スマホの下のツールバー ----------
  bindDock() {
    this.on($("#dock"), "click", (e) => {
      const act = e.target.closest("[data-dock]")?.dataset.dock;
      if (act === "locate") this.locate();
      if (act === "people") this.setPeopleOpen(!this.app.classList.contains("people-open"));
      if (act === "chat") this.setChatOpen(this.app.classList.contains("chat-closed"));
      if (act === "mic") this.toggleMic();
      if (act === "schedule") this.openSchedule();
      if (act === "stats") this.openStats();
    });
    this.on($(".people-close"), "click", () => this.setPeopleOpen(false));
  }

  setPeopleOpen(open) {
    this.app.classList.toggle("people-open", open);
    if (open && MOBILE.matches) this.app.classList.add("chat-closed");
    this.renderDock();
  }

  setBannerFolded(folded) {
    this.bannerHidden = folded;
    try {
      localStorage.setItem("ym-banner", folded ? "folded" : "open");
    } catch {}
    this.renderBanner();
  }

  // ---------- 談話室の大きいマイクボタン（通話アプリのように） ----------
  renderCall() {
    const bar = $("#call-bar");
    if (!bar) return;
    // ポモドーロエリアで上の案内を閉じたときは、タイマーと BGM をここ（右下）に小さく出す
    const pomoMini = this.myArea === "pomodoro" && this.bannerHidden;
    bar.classList.toggle("is-pomo", pomoMini);
    if (pomoMini) {
      bar.hidden = false;
      bar.parentElement.classList.add("has-call");
      document.body.classList.add("has-call");
      const reopen = h("button", "icon-btn pomo-reopen", "ⓘ");
      reopen.type = "button";
      reopen.title = "上の案内を出す";
      reopen.setAttribute("aria-label", "上の案内を出す");
      reopen.onclick = () => this.setBannerFolded(false);
      bar.replaceChildren(this.pomoBox(), reopen);
      return;
    }
    const show = this.myArea === "lounge" && (this.guest || this.config.voiceEnabled);
    bar.hidden = !show;
    bar.parentElement.classList.toggle("has-call", show);
    document.body.classList.toggle("has-call", show);
    if (!show) return bar.replaceChildren();
    const s = this.guest ? "guest" : this.voiceState;
    const on = s === "on" && this.voice.micOn;
    const inLounge = [...this.members.values()].filter((m) => m.area === "lounge").length;

    const btn = h("button", `call-mic ${on ? "is-on" : "is-off"} ${this.speakers.has(this.me.id) && on ? "is-speaking" : ""}`);
    btn.type = "button";
    btn.append(h("span", "call-mic-icon", "🎙"));
    let label = on ? "マイクON" : "マイクOFF";
    let sub = on ? "押すとミュート" : "押すと話せます";
    if (s === "connecting") [label, sub] = ["つないでいます…", "少し待ってね"];
    if (s === "blocked") [label, sub] = ["音声が止まっています", "押すと聞こえます"];
    if (s === "error" || s === "off") [label, sub] = ["つながっていません", "押すとつなぎ直します"];
    if (s === "guest") [label, sub] = ["通話はログインした人だけ", "ゲストさんは使えません"];
    btn.disabled = s === "connecting" || s === "guest";
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", `${label}。${sub}`);
    btn.title = s === "on" ? "Mキーでも切り替えられます" : "";
    btn.onclick = () => {
      if (s === "blocked") return this.voice.resume();
      if (s === "error" || s === "off") return this.voice.join();
      btn.disabled = true;
      this.toggleMic();
    };
    const text = h("div", "call-text");
    text.append(h("b", "call-label", label), h("span", "call-sub", sub), h("span", "call-count", `☕ 談話室 ${inLounge}人`));
    bar.replaceChildren(btn, text);
  }

  renderDock() {
    this.renderCall();
    // 下からシートが出ているときは、お知らせをシートの上に出す（スマホ）
    document.body.classList.toggle(
      "sheet-open",
      this.app.classList.contains("people-open") || !this.app.classList.contains("chat-closed")
    );
    const dock = $("#dock");
    if (!dock) return;
    const btn = (k) => dock.querySelector(`[data-dock="${k}"]`);
    btn("people").classList.toggle("is-active", this.app.classList.contains("people-open"));
    btn("chat").classList.toggle("is-active", !this.app.classList.contains("chat-closed"));
    const mic = btn("mic");
    const usable = this.myArea === "lounge" && this.config.voiceEnabled && this.voiceState === "on";
    const on = usable && this.voice.micOn;
    mic.setAttribute("aria-disabled", String(!usable));
    mic.classList.toggle("is-on", on);
    mic.querySelector("em").textContent = on ? "マイクON" : "マイク";
  }

  // 自分の場所を真ん中に出して、光らせる
  locate() {
    this.pulse(this.me.id, true);
  }

  pulse(id, center) {
    const m = this.members.get(id);
    const el = this.avatars.get(id);
    if (!m || !el) return;
    this.follow(m, center);
    el.classList.remove("is-pulse");
    void el.offsetWidth;
    el.classList.add("is-pulse");
  }

  // ---------- 応援 ----------
  goalLine(m) {
    const line = h("span", "p-goal", m.goal ? `🎯 ${m.goal}` : "");
    if (m.goal && m.cheers?.length) line.append(h("span", "cheer-count", ` 📣${m.cheers.length}`));
    return line;
  }

  // 応援ボタン（自分・目標なしの人には出さない）
  cheerButton(m, small = false) {
    if (this.guest || m.id === this.me.id || !m.goal) return null;
    const done = (m.cheers || []).some((c) => c.uid === this.me.id);
    // 一覧のカードでは、目標の文字を読めるように 📣 だけの小さいボタンにする
    const label = small ? (done ? "📣✓" : "📣") : done ? "📣 応援済み" : "📣 応援";
    const b = h("button", `cheer ${small ? "cheer-small" : ""} ${done ? "is-done" : ""}`, label);
    b.type = "button";
    b.disabled = done;
    b.title = done ? "応援済み" : "応援する";
    b.setAttribute("aria-label", done ? `${m.name}さんを応援済み` : `${m.name}さんの目標を応援する`);
    b.onclick = (e) => {
      e.stopPropagation();
      this.send({ t: "cheer", to: m.id });
    };
    return b;
  }

  openMember(id) {
    const m = this.members.get(id);
    if (!m) return;
    this.memberOpen = id;
    this.fillMember(m);
    $("#member-dialog").showModal();
  }

  fillMember(m) {
    const d = $("#member-dialog");
    $(".member-head .face-wrap img:not(.frame)", d).src = m.icon;
    applyFrame($(".member-head .face-wrap", d), m.frame);
    $(".dialog-title", d).textContent = m.name;
    const a = areaInfo(m.area);
    const seat = m.seat && SEATS.find((s) => s.id === m.seat);
    $(".member-where", d).textContent = seat?.booth ? `${a.emoji} ブース${seat.booth}で視聴中` : `${a.emoji} ${a.name}${m.seat ? "・着席中" : ""}`;
    $(".member-goal", d).textContent = m.goal ? `🎯 ${m.goal}` : "今日やることは、まだ書かれていません。";
    const cheers = $(".member-cheers", d);
    cheers.replaceChildren();
    if (m.cheers?.length) {
      cheers.append(h("span", "", `📣 ${m.cheers.length}人が応援中`));
      for (const c of m.cheers.slice(0, 8)) {
        const img = h("img");
        img.src = c.icon;
        img.alt = c.name;
        img.title = c.name;
        cheers.append(img);
      }
    }
    const btn = $(".cheer-btn", d);
    const done = (m.cheers || []).some((c) => c.uid === this.me.id);
    btn.hidden = !m.goal || this.guest;
    btn.disabled = done;
    btn.textContent = done ? "📣 応援しました！" : "📣 応援する";
    btn.onclick = () => this.send({ t: "cheer", to: m.id });
    this.renderAdminTools(m);
  }

  // 管理人だけ：荒らしなどへの対応
  renderAdminTools(m) {
    const box = $("#member-dialog .admin-tools");
    box.replaceChildren();
    box.hidden = !this.isAdmin || m.id === this.me.id;
    if (box.hidden) return;
    box.append(h("p", "admin-title", "🛠 管理人メニュー（ほかの人には見えません）"));
    const make = (mode, label, confirmText) => {
      const b = h("button", `btn btn-small ${mode === "delete" ? "btn-danger" : "btn-ghost"}`, label);
      b.type = "button";
      let armed = false;
      b.onclick = async () => {
        if (!armed) {
          armed = true;
          b.textContent = confirmText;
          setTimeout(() => {
            armed = false;
            b.textContent = label;
          }, 4000);
          return;
        }
        b.disabled = true;
        try {
          await api("/api/admin/remove", { method: "POST", body: { id: m.id, mode } });
          toast(mode === "delete" ? `${m.name}さんのアカウントを削除しました` : `${m.name}さんを退室させました（1時間入れません）`, 5000);
          $("#member-dialog").close();
        } catch (err) {
          toast(err.message);
          b.disabled = false;
        }
      };
      return b;
    };
    const row = h("div", "admin-row");
    row.append(
      make("timeout", "退室させる（1時間）", "もう一度押すと退室させます"),
      ...(m.guest ? [] : [make("delete", "アカウントを削除", "もう一度押すと削除します（元に戻せません）")])
    );
    box.append(
      row,
      h(
        "p",
        "hint admin-hint",
        m.guest
          ? "ゲストさんは1時間入れなくなり、チャットはありません。"
          : "退室：1時間入れなくなり、その人のチャットが消えます。削除：記録もすべて消え、Google でログインしていた人は同じアカウントで登録し直せなくなります。"
      )
    );
  }

  // ---------- がんばりのきろく ----------
  initStats() {
    this.on($("#stats-btn"), "click", () => this.openStats());
    this.on($("#stats-dialog .share-btn"), "click", () => this.lastStats && share(this.lastStats));
    this.on($("#stats-dialog .save-img-btn"), "click", () => this.lastStats && saveImage(this.lastStats));
  }

  async openStats() {
    const body = $("#stats-dialog .stats-body");
    $("#stats-dialog").showModal();
    try {
      this.lastStats = await loadStats();
      renderStats(body, this.lastStats);
    } catch (e) {
      body.replaceChildren(h("p", "hint", e.message));
    }
  }

  // ---------- 座ったまま長いあいだ操作がないとき ----------
  initIdle() {
    this.lastActivity = Date.now();
    const touch = () => (this.lastActivity = Date.now());
    for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) this.on(window, ev, touch, { passive: true });
    const dialog = $("#still-dialog");
    this.on(dialog, "close", () => {
      clearTimeout(this.idleStandTimer);
      document.title = "ゆるまな自習室";
      this.lastActivity = Date.now();
      if (dialog.returnValue === "stand") this.send({ t: "stand" });
    });
    this.idleTimer = setInterval(() => {
      const me = this.members.get(this.me.id);
      if (!me?.seat || dialog.open || Date.now() - this.lastActivity < IDLE_ASK_MS) return;
      dialog.returnValue = "";
      dialog.showModal();
      document.title = "☕ まだがんばってる？｜ゆるまな自習室";
      if (soundSetting() === "on") chime();
      this.idleStandTimer = setTimeout(() => {
        dialog.close("stand");
        toast("しばらく返事がなかったので、席を立ちました");
      }, IDLE_WAIT_MS);
    }, 60 * 1000);
  }
}
