// 1つの部屋のリアルタイム処理。
// WebSocket の「休止（Hibernation）」に対応するため、各参加者の状態は接続ごとの attachment に持たせ、
// 部屋が眠って起きたあとでも ctx.getWebSockets() から全員を復元できるようにしている。

import { applyAction, newMember, publicMember, restoreMember, DEMO_NPCS } from "./room-logic.js";
import { CHANNELS } from "../public/js/layout.js";
import { isValidOcc, tokyoDate } from "../public/js/live.js";
import { LIVE_CLASSES } from "./live-schedule.js";

const CHAT_KEEP_MS = 24 * 60 * 60 * 1000; // チャットは24時間で消える（保存期間は仮）
const CHAT_KEEP_COUNT = 50; // 1チャンネルあたり最新50件まで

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

  members(kind) {
    const list = this.sockets().map((ws) => ws.deserializeAttachment().member);
    if (kind === "demo") list.push(...DEMO_NPCS);
    return list;
  }

  send(ws, data) {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      // 切れかけの接続には送れないことがある。気にせず続ける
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

  // 新しい接続を受け入れる。profile = { id, name, icon }, kind = "main" | "demo"
  accept(ws, profile, kind) {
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
    const member = newMember(profile, this.sockets().length);
    // fresh: 入ったばかり。最初のメッセージでだけ「元の場所に戻す」を受け付ける
    ws.serializeAttachment({ member, kind, connId: crypto.randomUUID(), fresh: true });

    this.send(ws, {
      t: "welcome",
      you: member.id,
      kind,
      members: this.members(kind).map(publicMember),
      chat: this.chatHistory(),
      attend: this.attendList(),
    });
    this.broadcast({ t: "join", member: publicMember(member) }, ws);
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
    if (msg && msg.t === "attend") return this.attend(ws, att.member, msg);

    if (msg && msg.t === "restore") {
      if (!att.fresh) return;
      const occupied = new Set(
        this.members(att.kind)
          .filter((m) => m.id !== att.member.id && m.seat)
          .map((m) => m.seat)
      );
      const member = restoreMember(att.member, msg, occupied);
      ws.serializeAttachment({ ...att, member, fresh: false });
      // 歩いて移動したのではないので、ほかの人の画面でもすっと置き直す
      this.broadcast({ t: "update", member: publicMember(member), instant: true });
      return;
    }
    if (att.fresh) {
      att.fresh = false;
      ws.serializeAttachment(att);
    }

    const occupied = new Set(
      this.members(att.kind)
        .filter((m) => m.id !== att.member.id && m.seat)
        .map((m) => m.seat)
    );
    const result = applyAction(att.member, msg, occupied);

    if (result.error) return this.send(ws, { t: "error", message: result.error });
    if (result.reject) return this.send(ws, { t: "update", member: publicMember(att.member), force: true });

    if (result.member) {
      ws.serializeAttachment({ ...att, member: result.member });
      this.broadcast({ t: "update", member: publicMember(result.member) });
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
      this.broadcast({
        t: "chat",
        msg: { id, ch: result.chat.ch, uid: m.id, name: m.name, icon: m.icon, text: result.chat.text, ts },
      });
    }
  }

  close(ws) {
    const att = ws.deserializeAttachment();
    if (!att || att.replaced) return;
    ws.serializeAttachment({ ...att, replaced: true });
    // 同じ人がまだ別の接続で部屋にいるなら「退室」は知らせない
    const stillHere = this.sockets().some((s) => s.deserializeAttachment().member.id === att.member.id);
    if (!stillHere) this.broadcast({ t: "leave", id: att.member.id });
  }

  // プロフィールが変わったら、部屋にいる人の表示も変える
  updateProfile(userId, name, icon) {
    for (const ws of this.ctx.getWebSockets(userId)) {
      const att = ws.deserializeAttachment();
      if (!att || att.replaced) continue;
      const member = { ...att.member, name, icon };
      ws.serializeAttachment({ ...att, member });
      this.broadcast({ t: "update", member: publicMember(member) });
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
    this.broadcast({ t: "purge", uid: userId });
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
