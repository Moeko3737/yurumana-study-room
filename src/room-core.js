// 1つの部屋のリアルタイム処理。
// WebSocket の「休止（Hibernation）」に対応するため、各参加者の状態は接続ごとの attachment に持たせ、
// 部屋が眠って起きたあとでも ctx.getWebSockets() から全員を復元できるようにしている。

import { applyAction, newMember, publicMember, restoreMember } from "./room-logic.js";

// ゲスト（ログインしていない見学の人）にはできないこと
const GUEST_BLOCKED = { chat: "チャット", react: "リアクション", goal: "今日やることを書く", cheer: "応援", attend: "「見る」", mic: "通話", frame: "アイコンの枠" };
import { CHANNELS, REACTIONS } from "../public/js/layout.js";
import { isValidOcc, tokyoDate } from "../public/js/live.js";
import { LIVE_CLASSES } from "./live-schedule.js";
import { FRAMES, frameInfo } from "../public/js/frames.js";
import { MIN_DAY_SEC, splitByDay, summarize } from "./study-log.js";

const STATS_DAYS = 400; // 記録は1年ちょっと残す

const CHAT_KEEP_MS = 24 * 60 * 60 * 1000; // チャットは24時間で消える（保存期間は仮）
const CHAT_KEEP_COUNT = 50; // 1チャンネルあたり最新50件まで
export const EMPTY_CLEAR_MS = 3 * 60 * 60 * 1000; // 誰もいなくなって3時間たったら、チャットを消す

// メッセージの大きさの上限（チャット300字でも余裕のある大きさ）
export const MAX_MESSAGE = 8 * 1024;
// 送れる回数：{ n 回 / ms ミリ秒 }。歩くときは 0.09 秒ごとに位置を送るので、全体は多めに
export const RATE_LIMITS = {
  any: { n: 80, ms: 5000 },
  chat: { n: 6, ms: 10000 },
  react: { n: 20, ms: 10000 },
  cheer: { n: 10, ms: 10000 },
};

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
    // アイコンの枠：もらった枠と、いま付けている枠
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS frames (
      uid TEXT NOT NULL,
      frame TEXT NOT NULL,
      ts INTEGER NOT NULL,
      PRIMARY KEY (uid, frame)
    )`);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS frame_sel (
      uid TEXT PRIMARY KEY,
      frame TEXT NOT NULL
    )`);
    // 管理人に退室させられた人（期限まで入れない）
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS timeouts (
      uid TEXT PRIMARY KEY,
      until INTEGER NOT NULL
    )`);
    // チャットへのリアクション（だれが・どの絵文字）
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS chat_react (
      msg INTEGER NOT NULL,
      uid TEXT NOT NULL,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL,
      PRIMARY KEY (msg, uid, emoji)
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
      this.checkFrames(ws, prev); // 勉強した日数でもらえる枠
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
    const reacts = this.reactionsByMsg();
    for (const list of Object.values(out)) for (const m of list) if (reacts[m.id]) m.reactions = reacts[m.id];
    return out;
  }

  // { msgId: { "👍": [{ uid, name }], ... } }
  reactionsByMsg(msgId = null) {
    const rows = msgId === null
      ? this.ctx.storage.sql.exec("SELECT msg, uid, name, emoji FROM chat_react ORDER BY rowid").toArray()
      : this.ctx.storage.sql.exec("SELECT msg, uid, name, emoji FROM chat_react WHERE msg = ? ORDER BY rowid", msgId).toArray();
    const out = {};
    for (const r of rows) ((out[r.msg] ||= {})[r.emoji] ||= []).push({ uid: r.uid, name: r.name });
    return out;
  }

  // 押すたびに、つける・はずすが切り替わる
  react(ws, member, msg) {
    const id = Number(msg.id);
    const emoji = String(msg.emoji || "");
    if (!Number.isInteger(id) || !REACTIONS.includes(emoji)) return;
    const sql = this.ctx.storage.sql;
    if (!sql.exec("SELECT id FROM chat WHERE id = ?", id).toArray().length) {
      return this.send(ws, { t: "error", message: "このメッセージはもう消えています" });
    }
    const had = sql.exec("SELECT msg FROM chat_react WHERE msg = ? AND uid = ? AND emoji = ?", id, member.id, emoji).toArray().length;
    if (had) sql.exec("DELETE FROM chat_react WHERE msg = ? AND uid = ? AND emoji = ?", id, member.id, emoji);
    else sql.exec("INSERT INTO chat_react (msg, uid, name, emoji) VALUES (?, ?, ?, ?)", id, member.id, member.name, emoji);
    this.broadcastMembersOnly({ t: "react", id, reactions: this.reactionsByMsg(id)[id] || {} });
  }

  // 消えたメッセージのリアクションを片づける
  pruneReactions() {
    this.ctx.storage.sql.exec("DELETE FROM chat_react WHERE msg NOT IN (SELECT id FROM chat)");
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

    // 管理人に退室させられている間は、入れない
    const until = this.timeoutUntil(profile.id);
    if (until) {
      ws.serializeAttachment({ replaced: true });
      this.send(ws, { t: "timeout", until });
      try {
        ws.close(4003, "timeout");
      } catch {}
      return;
    }
    // 人が来たので、チャットを消す予定は取りやめ
    this.ctx.storage.deleteAlarm?.();
    const guest = profile.guest === true;
    const member = {
      ...newMember(profile, this.sockets().length),
      ...(guest ? { guest: true } : { frame: this.selectedFrame(profile.id) }),
    };
    // fresh: 入ったばかり。最初のメッセージでだけ「元の場所に戻す」を受け付ける
    ws.serializeAttachment({ member, guest, connId: crypto.randomUUID(), fresh: true });

    this.send(ws, {
      t: "welcome",
      you: member.id,
      guest,
      members: this.members().map((m) => this.pub(m)),
      chat: guest ? {} : this.chatHistory(),
      attend: this.attendList(),
      frames: guest ? [] : this.ownedFrames(member.id),
    });
    this.broadcast({ t: "join", member: this.pub(member) }, ws);
    this.checkFrames(ws, member); // はじめての枠など
  }

  // ---------- アイコンの枠 ----------
  ownedFrames(uid) {
    return this.ctx.storage.sql
      .exec("SELECT frame FROM frames WHERE uid = ? ORDER BY ts", uid)
      .toArray()
      .map((r) => r.frame)
      .filter((id) => frameInfo(id));
  }

  // 条件を満たした枠をプレゼントする。新しくもらえた枠の id を返す
  grantFrames(uid, now = Date.now()) {
    const sql = this.ctx.storage.sql;
    const owned = new Set(this.ownedFrames(uid));
    const fresh = [];
    for (const f of FRAMES) {
      if (owned.has(f.id)) continue;
      let ok = !f.window;
      if (f.window) {
        const days = sql
          .exec(
            `SELECT date FROM study_log WHERE uid = ? AND date BETWEEN ? AND ?
             GROUP BY date HAVING SUM(sec) >= ?`,
            uid,
            f.window.from,
            f.window.until,
            MIN_DAY_SEC
          )
          .toArray().length;
        ok = days >= f.window.days;
      }
      if (ok) {
        sql.exec("INSERT OR IGNORE INTO frames (uid, frame, ts) VALUES (?, ?, ?)", uid, f.id, now);
        fresh.push(f.id);
      }
    }
    return fresh;
  }

  // もらえた枠があれば、本人に知らせる
  checkFrames(ws, member) {
    if (member.guest) return;
    const fresh = this.grantFrames(member.id);
    if (fresh.length) this.send(ws, { t: "frames", frames: this.ownedFrames(member.id), gifts: fresh });
  }

  setFrame(ws, att, msg) {
    const id = msg.id ? String(msg.id) : null;
    if (id && !this.ownedFrames(att.member.id).includes(id)) {
      return this.send(ws, { t: "error", message: "その枠はまだ持っていません" });
    }
    const sql = this.ctx.storage.sql;
    if (id) {
      sql.exec(
        "INSERT INTO frame_sel (uid, frame) VALUES (?, ?) ON CONFLICT(uid) DO UPDATE SET frame = excluded.frame",
        att.member.id,
        id
      );
    } else sql.exec("DELETE FROM frame_sel WHERE uid = ?", att.member.id);
    const member = { ...att.member, frame: id };
    ws.serializeAttachment({ ...att, member });
    this.broadcast({ t: "update", member: this.pub(member) });
  }

  selectedFrame(uid) {
    const r = this.ctx.storage.sql.exec("SELECT frame FROM frame_sel WHERE uid = ?", uid).toArray()[0];
    return r && this.ownedFrames(uid).includes(r.frame) ? r.frame : null;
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

  // 1つのつなぎで、短い時間に送れるメッセージの数（荒らし・いたずら対策）
  overLimit(ws, kind, now = Date.now()) {
    const lim = RATE_LIMITS[kind] || RATE_LIMITS.any;
    const all = (this.rates ||= new WeakMap());
    const mine = all.get(ws) || {};
    const list = (mine[kind] || []).filter((t) => now - t < lim.ms);
    if (list.length >= lim.n) {
      mine[kind] = list;
      all.set(ws, mine);
      return true;
    }
    list.push(now);
    mine[kind] = list;
    all.set(ws, mine);
    return false;
  }

  message(ws, raw) {
    const att = ws.deserializeAttachment();
    if (!att || att.replaced) return;
    const size = typeof raw === "string" ? raw.length : raw.byteLength;
    if (size > MAX_MESSAGE) return; // 大きすぎるものは読まない
    if (this.overLimit(ws, "any")) return; // 送りすぎは、だまって捨てる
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
    if (msg && (msg.t === "chat" || msg.t === "react" || msg.t === "cheer") && this.overLimit(ws, msg.t)) {
      return this.send(ws, { t: "error", message: "少しゆっくり送ってください🌱" });
    }
    if (msg && msg.t === "react") return this.react(ws, att.member, msg);
    if (msg && msg.t === "frame") return this.setFrame(ws, att, msg);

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
      this.pruneReactions();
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

  timeoutUntil(userId, now = Date.now()) {
    const r = this.ctx.storage.sql.exec("SELECT until FROM timeouts WHERE uid = ?", userId).toArray()[0];
    if (!r) return 0;
    if (r.until <= now) {
      this.ctx.storage.sql.exec("DELETE FROM timeouts WHERE uid = ?", userId);
      return 0;
    }
    return r.until;
  }

  // 管理人が退室させる：しばらく入れなくして、その人のチャットも消す（記録や枠は残す）
  timeout(userId, minutes = 60) {
    const until = Date.now() + minutes * 60 * 1000;
    this.ctx.storage.sql.exec(
      "INSERT INTO timeouts (uid, until) VALUES (?, ?) ON CONFLICT(uid) DO UPDATE SET until = excluded.until",
      userId,
      until
    );
    for (const ws of this.ctx.getWebSockets(userId)) {
      const att = ws.deserializeAttachment();
      if (!att || att.replaced) continue;
      this.send(ws, { t: "timeout", until });
      this.close(ws);
      try {
        ws.close(4003, "timeout");
      } catch {}
    }
    this.ctx.storage.sql.exec("DELETE FROM chat WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM chat_react WHERE uid = ?", userId);
    this.pruneReactions();
    this.broadcast({ t: "purge", uid: userId });
    return { until };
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
    this.ctx.storage.sql.exec("DELETE FROM chat_react WHERE uid = ?", userId);
    this.pruneReactions();
    this.ctx.storage.sql.exec("DELETE FROM attend WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM study_log WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM cheer WHERE uid = ? OR target = ?", userId, userId);
    this.ctx.storage.sql.exec("DELETE FROM frames WHERE uid = ?", userId);
    this.ctx.storage.sql.exec("DELETE FROM frame_sel WHERE uid = ?", userId);
    this.broadcast({ t: "purge", uid: userId });
  }

  // 予定の時刻になったとき：まだ誰もいなければ、チャットを消す
  alarm() {
    if (this.sockets().length > 0) return;
    this.ctx.storage.sql.exec("DELETE FROM chat");
    this.ctx.storage.sql.exec("DELETE FROM chat_react");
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
