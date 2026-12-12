// 1つの部屋のリアルタイム処理。
// WebSocket の「休止（Hibernation）」に対応するため、各参加者の状態は接続ごとの attachment に持たせ、
// 部屋が眠って起きたあとでも ctx.getWebSockets() から全員を復元できるようにしている。

import { applyAction, newMember, publicMember, restoreMember } from "./room-logic.js";

// ゲスト（ログインしていない見学の人）にはできないこと
const GUEST_BLOCKED = { chat: "チャット", goal: "今日やることを書く", cheer: "応援", attend: "「見る」", mic: "通話", pomo: "タイマーの操作" };
import { CHANNELS } from "../public/js/layout.js";
import { isValidOcc, tokyoDate } from "../public/js/live.js";
import { LIVE_CLASSES } from "./live-schedule.js";
import { splitByDay, summarize } from "./study-log.js";

const STATS_DAYS = 400; // 記録は1年ちょっと残す

const CHAT_KEEP_MS = 24 * 60 * 60 * 1000; // チャットは24時間で消える（保存期間は仮）
const CHAT_KEEP_COUNT = 50; // 1チャンネルあたり最新50件まで
export const POMO_GRACE_MS = 2 * 60 * 1000;
export const EMPTY_CLEAR_MS = 3 * 60 * 60 * 1000; // 誰もいなくなって3時間たったら、チャットを消す

export class RoomCore {
  constructor(ctx, classes = LIVE_CLASSES) {
    this.ctx = ctx;
    this.classes = classes;
    // ライブ授業の「見る」
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS attend (
      occ TEXT NOT NULL,
      date TEXT NOT NULL,
      uid TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT NOT NULL,
      PRIMARY KEY (occ, uid)
    )`);
    // がんばり記録（座っていた秒数。日本時間の日付×エリアごと）
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS study_log (
      uid TEXT NOT NULL,
      date TEXT NOT NULL,
      area TEXT NOT NULL,
      sec INTEGER NOT NULL,
      PRIMARY KEY (uid, date, area)
    )`);
    // 応援（誰が、誰の、どの目標を応援したか）
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS cheer (
      target TEXT NOT NULL,
      goal TEXT NOT NULL,
      uid TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT NOT NULL,
      ts INTEGER NOT NULL,
      PRIMARY KEY (target, goal, uid)
    )`);
    // ポモドーロの共有タイマー（始めた時刻だけ。1行だけのテーブル）
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS pomo (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      started INTEGER NOT NULL,
      by TEXT NOT NULL,
      empty_since INTEGER
    )`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS chat (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ch TEXT NOT NULL,
      uid TEXT NOT NULL,
      name TEXT NOT NULL,
      icon TEXT NOT NULL,
      text TEXT NOT NULL,
      ts INTEGER NOT NULL
    )`);
  }

  // いま部屋にいる人（同じ人が別の画面で入り直した古い接続は除く）
  sockets() {
    return this.ctx.getWebSockets().filter((ws) => {
      const a = ws.deserializeAttachment();
      return a && !a.replaced;
    });
  }

  members() {
    return this.sockets().map((ws) => ws.deserializeAttachment().member);
  }

  // 画面に送る形。今の目標への応援もつける
  pub(m) {
    const out = publicMember(m);
    out.cheers = m.goal
      ? this.ctx.storage.sql
          .exec("SELECT uid, name, icon FROM cheer WHERE target = ? AND goal = ? ORDER BY ts", m.id, m.goal)
          .toArray()
      : [];
    return out;
  }

  // 座っていた時間を記録する。記録した秒数を返す
  logSit(member, now = Date.now()) {
    if (!member.seat || !member.sitAt || member.npc) return 0;
    let total = 0;
    for (const { date, sec } of splitByDay(member.sitAt, now)) {
      this.ctx.storage.sql.exec(
        `INSERT INTO study_log (uid, date, area, sec) VALUES (?, ?, ?, ?)
         ON CONFLICT(uid, date, area) DO UPDATE SET sec = sec + excluded.sec`,
        member.id,
        date,
        member.area,
        sec
      );
      total += sec;
    }
    return total;
  }

  // 席が変わったときの記録まわり（立った・座った）
  seatChange(ws, prev, next, now = Date.now()) {
    if (prev.seat && prev.seat !== next.seat) {
      const sec = this.logSit(prev, now);
      if (sec >= 60) this.send(ws, { t: "stood", sec, area: prev.area });
      next = { ...next, sitAt: null };
    }
    if (next.seat && next.seat !== prev.seat) next = { ...next, sitAt: now };
    if (prev.goal !== next.goal) {
      // 目標を書き換えたら、前の目標への応援はおしまい
      this.ctx.storage.sql.exec("DELETE FROM cheer WHERE target = ? AND goal <> ?", next.id, next.goal);
    }
    return next;
  }

  stats(userId, now = Date.now()) {
    const from = new Date(now - STATS_DAYS * 24 * 60 * 60 * 1000 + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM study_log WHERE date < ?", from);
    const rows = sql.exec("SELECT date, area, sec FROM study_log WHERE uid = ?", userId).toArray();
    // 今座っているぶんも足す
    let seated = null;
    for (const ws of this.ctx.getWebSockets(userId)) {
      const a = ws.deserializeAttachment();
      if (a && !a.replaced && a.member.seat && a.member.sitAt) seated = a.member;
    }
    if (seated) for (const { date, sec } of splitByDay(seated.sitAt, now)) rows.push({ date, area: seated.area, sec });
    return { ...summarize(rows, now), seated: Boolean(seated) };
  }

  cheer(ws, member, msg) {
    if (typeof msg.to !== "string" || msg.to === member.id) return;
    const target = this.members().find((m) => m.id === msg.to);
    if (!target || !target.goal) return this.send(ws, { t: "error", message: "目標を書いている人だけ応援できます" });
    const sql = this.ctx.storage.sql;
    const before = sql.exec("SELECT COUNT(*) AS n FROM cheer WHERE target = ? AND goal = ? AND uid = ?", target.id, target.goal, member.id).one().n;
    if (before) return; // 1人1回まで
    sql.exec(
      "INSERT INTO cheer (target, goal, uid, name, icon, ts) VALUES (?, ?, ?, ?, ?, ?)",
      target.id,
      target.goal,
      member.id,
      member.name,
      member.icon,
      Date.now()
    );
    this.broadcast({ t: "update", member: this.pub(target) });
    // 応援された本人に知らせる
    for (const tws of this.ctx.getWebSockets(target.id)) {
      const a = tws.deserializeAttachment();
      if (a && !a.replaced) this.send(tws, { t: "cheered", from: { name: member.name, icon: member.icon }, goal: target.goal });
    }
  }

  send(ws, data) {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      // 切れかけの接続には送れないことがある。気にせず続ける
    }
  }

  // ログインした人にだけ送る（チャットはゲストに見せない）
  broadcastMembersOnly(data) {
    const text = JSON.stringify(data);
    for (const ws of this.sockets()) {
      if (ws.deserializeAttachment().guest) continue;
      try {
        ws.send(text);
      } catch {}
    }
  }

  broadcast(data, except) {
    const text = JSON.stringify(data);
    for (const ws of this.sockets()) {
      if (ws === except) continue;
      try {
        ws.send(text);
      } catch {}
    }
  }

  chatHistory() {
    const cutoff = Date.now() - CHAT_KEEP_MS;
    const out = {};
    for (const ch of CHANNELS) {
      out[ch] = this.ctx.storage.sql
        .exec(
          "SELECT id, ch, uid, name, icon, text, ts FROM chat WHERE ch = ? AND ts >= ? ORDER BY id DESC LIMIT ?",
          ch,
          cutoff,
          CHAT_KEEP_COUNT
        )
        .toArray()
        .reverse();
    }
    return out;
  }

  // 新しい接続を受け入れる。profile = { id, name, icon, guest }
  accept(ws, profile) {
    // 同じ人の古い接続があれば、置き換える
    for (const old of this.ctx.getWebSockets(profile.id)) {
      const a = old.deserializeAttachment();
      if (!a || a.replaced) continue;
      old.serializeAttachment({ ...a, replaced: true });
      try {
        old.close(4000, "replaced");
      } catch {}
    }

    this.ctx.acceptWebSocket(ws, [profile.id]);
    // 人が来たので、チャットを消す予定は取りやめ
    this.ctx.storage.deleteAlarm?.();
    const guest = profile.guest === true;
    const member = { ...newMember(profile, this.sockets().length), ...(guest ? { guest: true } : {}) };
    // fresh: 入ったばかり。最初のメッセージでだけ「元の場所に戻す」を受け付ける
    ws.serializeAttachment({ member, guest, connId: crypto.randomUUID(), fresh: true });

    this.send(ws, {
      t: "welcome",
      you: member.id,
      guest,
      members: this.members().map((m) => this.pub(m)),
      chat: guest ? {} : this.chatHistory(),
      attend: this.attendList(),
      pomo: this.pomoState(),
    });
    this.broadcast({ t: "join", member: this.pub(member) }, ws);
  }

  // ---------- ポモドーロ ----------
  // 接続が切れて誰もいなくなったときは、すぐには止めず2分待つ（再読み込みやつなぎ直しで止まらないように）
  pomoState(now = Date.now()) {
    const sql = this.ctx.storage.sql;
    const r = sql.exec("SELECT started, by, empty_since FROM pomo WHERE id = 1").toArray()[0];
    if (!r) return null;
    if (r.empty_since && now - r.empty_since > POMO_GRACE_MS) {
      sql.exec("DELETE FROM pomo");
      this.broadcast({ t: "pomo", pomo: null, event: "empty" });
      return null;
    }
    return { started: r.started, by: r.by };
  }

  pomo(ws, member, msg) {
    if (member.area !== "pomodoro") {
      return this.send(ws, { t: "error", message: "タイマーは🍅ポモドーロエリアの中で操作できます" });
    }
    const sql = this.ctx.storage.sql;
    if (msg.op === "start") {
      if (this.pomoState()) return this.send(ws, { t: "pomo", pomo: this.pomoState() });
      sql.exec("INSERT INTO pomo (id, started, by) VALUES (1, ?, ?)", Date.now(), member.name);
      this.broadcast({ t: "pomo", pomo: this.pomoState(), event: "start" });
    } else if (msg.op === "stop") {
      if (!this.pomoState()) return;
      sql.exec("DELETE FROM pomo");
      this.broadcast({ t: "pomo", pomo: null, event: "stop", by: member.name });
    }
  }

  // エリアに誰もいなくなったら、タイマーは止める。歩いて出たときはすぐ、接続が切れたときは2分後
  pomoCheckEmpty(soft = false) {
    if (!this.pomoState()) return;
    const sql = this.ctx.storage.sql;
    if (this.members().some((m) => m.area === "pomodoro")) {
      sql.exec("UPDATE pomo SET empty_since = NULL");
      return;
    }
    if (soft) {
      sql.exec("UPDATE pomo SET empty_since = COALESCE(empty_since, ?)", Date.now());
      return;
    }
    sql.exec("DELETE FROM pomo");
    this.broadcast({ t: "pomo", pomo: null, event: "empty" });
  }

  // 昨日より前の「見る」は片づける
  attendList() {
    const sql = this.ctx.storage.sql;
    const yesterday = tokyoDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
    sql.exec("DELETE FROM attend WHERE date < ?", yesterday);
    const out = {};
    for (const r of sql.exec("SELECT occ, uid, name, icon FROM attend ORDER BY rowid").toArray()) {
      (out[r.occ] ||= []).push({ uid: r.uid, name: r.name, icon: r.icon });
    }
    return out;
  }

  attend(ws, member, msg) {
    if (!isValidOcc(this.classes, msg.occ)) {
      return this.send(ws, { t: "error", message: "その授業は見つかりません" });
    }
    const sql = this.ctx.storage.sql;
    const on = msg.on === true;
    if (on) {
      const date = msg.occ.slice(msg.occ.lastIndexOf("@") + 1);
      sql.exec(
        "INSERT OR REPLACE INTO attend (occ, date, uid, name, icon) VALUES (?, ?, ?, ?, ?)",
        msg.occ,
        date,
        member.id,
        member.name,
        member.icon
      );
    } else {
      sql.exec("DELETE FROM attend WHERE occ = ? AND uid = ?", msg.occ, member.id);
    }
    this.broadcast({ t: "attend", occ: msg.occ, on, who: { uid: member.id, name: member.name, icon: member.icon } });
  }

  message(ws, raw) {
    const att = ws.deserializeAttachment();
    if (!att || att.replaced) return;
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return this.send(ws, { t: "error", message: "メッセージを読み取れませんでした" });
    }
    // ゲストにはできないこと
    if (att.guest && msg && GUEST_BLOCKED[msg.t]) {
      return this.send(ws, { t: "error", message: `${GUEST_BLOCKED[msg.t]}は、ログインすると使えます` });
    }
    if (att.guest && msg && msg.goal !== undefined) delete msg.goal; // 座るときの目標も書けない
    if (msg && msg.t === "attend") return this.attend(ws, att.member, msg);
    if (msg && msg.t === "cheer") return this.cheer(ws, att.member, msg);
    if (msg && msg.t === "pomo") return this.pomo(ws, att.member, msg);

    if (msg && msg.t === "restore") {
      if (!att.fresh) return;
      const occupied = new Set(
        this.members()
          .filter((m) => m.id !== att.member.id && m.seat)
          .map((m) => m.seat)
      );
      let member = restoreMember(att.member, msg, occupied);
      if (member.seat) member = { ...member, sitAt: Date.now() };
      ws.serializeAttachment({ ...att, member, fresh: false });
      if (member.area === "pomodoro") this.pomoCheckEmpty(true); // 戻ってきたので待ちを取り消す
      // 歩いて移動したのではないので、ほかの人の画面でもすっと置き直す
      this.broadcast({ t: "update", member: this.pub(member), instant: true });
      return;
    }
    if (att.fresh) {
      att.fresh = false;
      ws.serializeAttachment(att);
    }

    const occupied = new Set(
      this.members()
        .filter((m) => m.id !== att.member.id && m.seat)
        .map((m) => m.seat)
    );
    const result = applyAction(att.member, msg, occupied);

    if (result.error) return this.send(ws, { t: "error", message: result.error });
    if (result.reject) return this.send(ws, { t: "update", member: this.pub(att.member), force: true });

    if (result.member) {
      const next = this.seatChange(ws, att.member, result.member);
      ws.serializeAttachment({ ...att, member: next });
      this.broadcast({ t: "update", member: this.pub(next) });
      if (att.member.area === "pomodoro" && next.area !== "pomodoro") this.pomoCheckEmpty();
      if (next.area === "pomodoro" && att.member.area !== "pomodoro") this.pomoCheckEmpty(true);
    }

    if (result.chat) {
      const m = att.member;
      const ts = Date.now();
      const sql = this.ctx.storage.sql;
      sql.exec(
        "INSERT INTO chat (ch, uid, name, icon, text, ts) VALUES (?, ?, ?, ?, ?, ?)",
        result.chat.ch,
        m.id,
        m.name,
        m.icon,
        result.chat.text,
        ts
      );
      const id = sql.exec("SELECT last_insert_rowid() AS id").one().id;
      sql.exec("DELETE FROM chat WHERE ts < ?", ts - CHAT_KEEP_MS);
      this.broadcastMembersOnly({
        t: "chat",
        msg: { id, ch: result.chat.ch, uid: m.id, name: m.name, icon: m.icon, text: result.chat.text, ts },
      });
    }
  }

  close(ws) {
    const att = ws.deserializeAttachment();
    if (!att || att.replaced) return;
    ws.serializeAttachment({ ...att, replaced: true });
    this.logSit(att.member); // 座ったまま閉じたぶんも記録
    // 同じ人がまだ別の接続で部屋にいるなら「退室」は知らせない
    const stillHere = this.sockets().some((s) => s.deserializeAttachment().member.id === att.member.id);
    if (!stillHere) this.broadcast({ t: "leave", id: att.member.id });
    this.pomoCheckEmpty(true);
    // 最後の1人が出たら、3時間後にチャットを消す予定を入れる
    if (this.sockets().length === 0) this.ctx.storage.setAlarm?.(Date.now() + EMPTY_CLEAR_MS);
  }

  // プロフィールが変わったら、部屋にいる人の表示も変える
  updateProfile(userId, name, icon) {
    for (const ws of this.ctx.getWebSockets(userId)) {
      const att = ws.deserializeAttachment();
      if (!att || att.replaced) continue;
      const member = { ...att.member, name, icon };
      ws.serializeAttachment({ ...att, member });
      this.broadcast({ t: "update", member: this.pub(member) });
    }
  }

  // アカウント削除などで部屋から出す
  kick(userId) {
    for (const ws of this.ctx.getWebSockets(userId)) {
      const att = ws.deserializeAttachment();
      if (!att || att.replaced) continue;
      this.close(ws);
      try {
        ws.close(4001, "removed");
      } catch {}
    }
    // その人のチャットも消す
    this.ctx.storage.sql.exec("DELETE FROM chat WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM attend WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM study_log WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM cheer WHERE uid = ? OR target = ?", userId, userId);
    this.broadcast({ t: "purge", uid: userId });
  }

  // 予定の時刻になったとき：まだ誰もいなければ、チャットを消す
  alarm() {
    if (this.sockets().length > 0) return;
    this.ctx.storage.sql.exec("DELETE FROM chat");
  }

  isInArea(userId, area) {
    return this.ctx
      .getWebSockets(userId)
      .some((ws) => {
        const a = ws.deserializeAttachment();
        return a && !a.replaced && a.member.area === area;
      });
  }
}
