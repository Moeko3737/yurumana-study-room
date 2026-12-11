// 部屋の中：描画・移動・着席・目標・参加者一覧・チャット・談話室の音声。

import { AREAS, SEATS, ENTRANCE, ROOM_W, ROOM_H, areaAt, areaInfo, clampPos } from "./layout.js";
import { Voice } from "./voice.js";
import { toast } from "./util.js";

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
    this.onRemoved = onRemoved;
    this.members = new Map();
    this.avatars = new Map();
    this.chats = {};
    this.chatTab = "all";
    this.unread = 0;
    this.myArea = null;
    this.keys = new Set();
    this.lastLocalMove = 0;
    this.speakers = new Set();
    this.voiceState = "off";
    this.bannerHidden = false;
    this.destroyed = false;
    this.cleanups = [];
    this.ready = new Promise((r) => (this.resolveReady = r));

    this.room = $("#room");
    this.stage = $("#stage");
    this.app = $("#app");

    this.voice = new Voice({
      onState: (s, msg) => {
        this.voiceState = s;
        if (s === "error" && msg) toast(msg);
        this.renderBanner();
      },
      onSpeakers: (ids) => {
        this.speakers = new Set(ids);
        for (const [id, el] of this.avatars) el.classList.toggle("is-speaking", this.speakers.has(id));
      },
    });

    this.drawRoom();
    this.bindInput();
    this.bindChat();
    this.bindSeatBar();
    this.fit();
    this.connect();
  }

  // ---------- 後片づけ ----------
  on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  destroy() {
    this.destroyed = true;
    this.cleanups.forEach((f) => f());
    clearInterval(this.pingTimer);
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

    for (const a of AREAS) {
      const el = h("div", `area area-${a.id}`);
      Object.assign(el.style, {
        left: `${a.rect.x}px`,
        top: `${a.rect.y}px`,
        width: `${a.rect.w}px`,
        height: `${a.rect.h}px`,
      });
      el.append(h("span", "area-label", `${a.emoji} ${a.name}`));
      room.append(el);
    }

    const furn = (cls, x, y, w, hgt, html) => {
      const el = h("div", `furn ${cls}`);
      Object.assign(el.style, { left: `${x}px`, top: `${y}px` });
      if (w) el.style.width = `${w}px`;
      if (hgt) el.style.height = `${hgt}px`;
      if (html) el.append(...html);
      room.append(el);
      return el;
    };

    // 自習エリア：長机2つと本棚
    furn("table", 90, 92, 320, 36);
    furn("table", 90, 222, 320, 36);
    furn("shelf", 300, 26, 160, 14);
    furn("plant", 450, 290);
    // 談話室：ソファ2つとローテーブル
    furn("sofa", 580, 62, 340, 36);
    furn("sofa", 580, 197, 340, 36);
    furn("table", 640, 126, 220, 34);
    furn("deco", 750, 143).textContent = "☕";
    furn("plant", 950, 245);
    // ポモドーロ：丸テーブル
    furn("table round", 128, 478, 84, 84);
    furn("deco", 170, 520).textContent = "🍅";
    // ビデオ：スクリーン
    furn("screen", 380, 410, 240, 62, [h("span", "", "▶ VIDEO")]);
    // ライブ授業：スクリーン
    const live = h("span", "live", "LIVE");
    furn("screen", 710, 350, 240, 66, [live]);
    furn("plant", 45, 350);

    const ent = h("div", "entrance", "入口");
    Object.assign(ent.style, { left: `${ENTRANCE.x}px`, top: `${ENTRANCE.y}px` });
    room.append(ent);

    for (const s of SEATS) {
      const el = h("button", `seat seat-${s.area}`);
      el.type = "button";
      el.dataset.seat = s.id;
      el.setAttribute("aria-label", `${areaInfo(s.area).name}の席`);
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
      let s = Math.min((w - pad * 2) / ROOM_W, (hgt - pad * 2) / ROOM_H);
      // 縦長のスマホでは高さに合わせて大きめに表示し、横はスクロールで見る（アイコンを押しやすくする）
      s = Math.max(s, Math.min(0.8, (hgt - pad * 2) / ROOM_H));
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
        margin: `${Math.max(pad, (hgt - sh) / 2)}px ${Math.max(pad, (w - sw) / 2)}px`,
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
  follow(m) {
    const st = this.stage;
    const r = this.room.getBoundingClientRect();
    const sr = st.getBoundingClientRect();
    const px = r.left + m.x * this.scale;
    const py = r.top + m.y * this.scale;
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
        this.members.clear();
        for (const el of this.avatars.values()) el.remove();
        this.avatars.clear();
        for (const m of data.members) this.upsert(m, true);
        this.chats = data.chat || {};
        this.renderChat();
        this.renderPeople();
        this.renderSeats();
        this.onMyAreaChange();
        const me = this.members.get(this.me.id);
        if (me) requestAnimationFrame(() => this.follow(me));
        this.resolveReady();
        break;
      }
      case "join":
      case "update":
        this.upsert(data.member);
        this.renderPeople();
        this.renderSeats();
        if (data.member.id === this.me.id) this.onMyAreaChange();
        break;
      case "leave":
        this.members.delete(data.id);
        this.avatars.get(data.id)?.remove();
        this.avatars.delete(data.id);
        this.renderPeople();
        this.renderSeats();
        break;
      case "chat":
        this.addChat(data.msg);
        break;
      case "purge":
        for (const ch of Object.keys(this.chats)) this.chats[ch] = this.chats[ch].filter((m) => m.uid !== data.uid);
        this.renderChat();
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

    let el = this.avatars.get(m.id);
    if (!el) {
      el = h("div", "avatar");
      if (isMe) {
        el.classList.add("is-me");
        el.id = "me-avatar";
      }
      const body = h("div", "avatar-body");
      const img = h("img", "face");
      img.alt = "";
      img.draggable = false;
      body.append(h("div", "goal"), img, h("div", "name"));
      el.append(body);
      this.room.append(el);
      this.avatars.set(m.id, el);
      instant = true;
    }
    const img = $(".face", el);
    if (img.getAttribute("src") !== m.icon) img.src = m.icon;
    $(".name", el).textContent = m.name;
    $(".goal", el).textContent = m.goal || "";
    el.classList.toggle("is-seated", Boolean(m.seat));
    el.classList.toggle("is-speaking", this.speakers.has(m.id));
    let mic = $(".mic", el);
    if (m.mic && !mic) {
      mic = h("span", "mic", "🎙");
      $(".avatar-body", el).append(mic);
    } else if (!m.mic && mic) mic.remove();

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
      const seatEl = e.target.closest(".seat");
      if (seatEl) return this.askSit(seatEl.dataset.seat);
      const p = this.toLogical(e.clientX, e.clientY);
      this.moveTo(p.x, p.y);
    });

    // 矢印キー（入力欄にいるときは動かない）
    const isTyping = () => {
      const a = document.activeElement;
      return a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
    };
    const dirs = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    this.on(window, "keydown", (e) => {
      if (!dirs[e.key] || isTyping() || document.querySelector("dialog[open]")) return;
      if (!$("#tutorial").hidden) return;
      e.preventDefault();
      if (!this.keys.size) this.startWalking();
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
        return;
      }
      let dx = 0;
      let dy = 0;
      for (const k of this.keys) {
        dx += { ArrowLeft: -1, ArrowRight: 1 }[k] || 0;
        dy += { ArrowUp: -1, ArrowDown: 1 }[k] || 0;
      }
      const len = Math.hypot(dx, dy) || 1;
      const pos = clampPos(me.x + (dx / len) * SPEED * dt, me.y + (dy / len) * SPEED * dt);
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

  moveTo(x, y) {
    const me = this.members.get(this.me.id);
    if (!me) return;
    const pos = clampPos(x, y);
    const moved = { ...me, ...pos, seat: null, area: areaAt(pos.x, pos.y) };
    this.members.set(me.id, moved);
    this.placeAvatar(moved, false, me);
    this.send({ t: "move", x: pos.x, y: pos.y });
    this.follow(moved);
    if (moved.area !== this.myArea) this.onMyAreaChange();
  }

  occupiedBy(seatId) {
    for (const m of this.members.values()) if (m.seat === seatId) return m;
    return null;
  }

  askSit(seatId) {
    const who = this.occupiedBy(seatId);
    if (who && who.id !== this.me.id) return toast(`${who.name}さんが座っています`);
    const me = this.members.get(this.me.id);
    this.openGoalDialog({
      title: "今日はここで、何をしますか？",
      ok: "座る",
      goal: me?.goal || "",
      onOk: (goal) => this.send({ t: "sit", seat: seatId, goal }),
    });
  }

  openGoalDialog({ title, ok, goal, onOk }) {
    const dialog = $("#sit-dialog");
    const input = $('input[name="goal"]', dialog);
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
    this.bannerHidden = false;

    // 談話室に入ったら音声につなぎ、出たら切る
    if (this.config.voiceEnabled) {
      if (area === "lounge" && !this.voice.connected) {
        // サーバーが位置を受け取ってから入室券を頼む
        setTimeout(() => {
          if (this.myArea === "lounge") this.voice.join();
        }, 400);
      }
      if (before === "lounge" && area !== "lounge") this.voice.leave();
    }
    this.renderBanner();
    this.renderChatTabs();
    if (this.chatTab === "area") this.renderChat();
  }

  renderBanner() {
    const el = $("#area-banner");
    el.replaceChildren();
    if (this.bannerHidden || !this.myArea) return;
    const a = areaInfo(this.myArea);
    const close = h("button", "icon-btn", "✕");
    close.setAttribute("aria-label", "案内を閉じる");
    close.style.cssText = "float:right;width:26px;height:26px;font-size:13px;margin:-4px -6px 0 6px";
    close.onclick = () => {
      this.bannerHidden = true;
      this.renderBanner();
    };
    el.append(close, h("b", "", `${a.emoji} ${a.name}`), h("br"));
    el.append(
      a.note ||
        (MOBILE.matches
          ? "行きたい場所をタップすると移動します。椅子を選ぶと座れます。"
          : "行きたい場所をクリック、または矢印キーで移動します。椅子を選ぶと座れます。")
    );

    if (this.myArea === "lounge") {
      const box = h("div", "voice");
      if (!this.config.voiceEnabled) {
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
        if (s === "on") {
          const on = this.voice.micOn;
          const b = h("button", `btn btn-small mic-btn ${on ? "is-on" : ""}`, on ? "🎙 マイクON（押すとOFF）" : "🎙 マイクをオンにする");
          b.onclick = async () => {
            b.disabled = true;
            try {
              await this.voice.setMic(!on);
              this.send({ t: "mic", on: !on });
            } catch (e) {
              toast(
                e && e.name === "NotAllowedError"
                  ? "マイクの使用が許可されませんでした。ブラウザの設定を確認してください"
                  : "マイクをオンにできませんでした"
              );
            }
            this.renderBanner();
          };
          box.append(b);
        }
      }
      el.append(box);
    }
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
    list.replaceChildren(
      ...people.map((m) => {
        const li = h("li");
        const b = h("button", `person ${m.id === this.me.id ? "is-me" : ""}`);
        b.type = "button";
        const img = h("img");
        img.src = m.icon;
        img.alt = "";
        const a = areaInfo(m.area);
        b.append(
          img,
          h("span", "p-name", `${m.name}${m.id === this.me.id ? "（自分）" : ""}${m.mic ? " 🎙" : ""}`),
          h("span", "p-area", `${a.emoji} ${a.name}${m.seat ? "・着席中" : ""}`),
          h("span", "p-goal", m.goal ? `🎯 ${m.goal}` : "")
        );
        b.onclick = () => {
          const el = this.avatars.get(m.id);
          if (!el) return;
          this.follow(m);
          el.classList.remove("is-pulse");
          void el.offsetWidth;
          el.classList.add("is-pulse");
        };
        li.append(b);
        return li;
      })
    );
  }

  // ---------- チャット ----------
  bindChat() {
    const open = storage("ym-chat-open");
    this.setChatOpen(open === null ? !MOBILE.matches : open === "1");

    this.on($("#chat-toggle"), "click", () => this.setChatOpen(this.app.classList.contains("chat-closed")));
    this.on($(".chat-close"), "click", () => this.setChatOpen(false));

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

  setChatOpen(open) {
    this.app.classList.toggle("chat-closed", !open);
    storage("ym-chat-open", open ? "1" : "0");
    if (open) {
      this.unread = 0;
      this.renderUnread();
      const log = $(".chat-log");
      log.scrollTop = log.scrollHeight;
    }
  }

  renderUnread() {
    const el = $("#chat-toggle .unread");
    el.hidden = !this.unread;
    el.textContent = this.unread > 9 ? "9+" : String(this.unread);
  }

  renderChatTabs() {
    const areaTab = $('.chat-tabs [data-ch="area"]');
    const hasAreaChat = this.myArea && this.myArea !== "hall";
    areaTab.textContent = hasAreaChat ? `${areaInfo(this.myArea).emoji} ${areaInfo(this.myArea).name}` : "このエリア";
    for (const t of document.querySelectorAll(".chat-tabs .tab")) {
      t.classList.toggle("is-active", t.dataset.ch === this.chatTab);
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
          ch === "all" ? "まだメッセージはありません。\n「こんばんは」から始めてみる？" : "このエリアのチャットはまだ静かです。"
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
    body.append(head, h("div", "msg-text", m.text));
    li.append(img, body);
    return li;
  }

  addChat(m) {
    (this.chats[m.ch] ||= []).push(m);
    if (this.chats[m.ch].length > 100) this.chats[m.ch].shift();
    const visible = this.currentChannel() === m.ch;
    const chatOpen = !this.app.classList.contains("chat-closed");
    if (visible) this.renderChat();
    const relevant = m.ch === "all" || m.ch === this.myArea;
    if (relevant && m.uid !== this.me.id && (!chatOpen || !visible)) {
      this.unread++;
      this.renderUnread();
    }
  }
}
