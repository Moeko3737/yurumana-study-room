// アカウント・プロフィール・ログイン状態の保存。
// Durable Object の SQLite（ctx.storage.sql）を受け取って動く。テストでは Node の SQLite を渡す。

import { hashPassword, randomToken, safeEqual, sha256Hex } from "./crypto.js";
import { cleanLine } from "./room-logic.js";
import { LIMITS } from "../public/js/layout.js";

const DAY = 24 * 60 * 60 * 1000;
const SESSION_DAYS = 30;
const DEMO_HOURS = 24;
const MAX_ICON_BYTES = 150 * 1024;
const ICON_TYPES = ["image/jpeg", "image/png", "image/webp"];
const LOGIN_ID_RE = /^[a-zA-Z0-9_-]{3,20}$/;
const LOCK_AFTER = 10; // 連続で失敗したらしばらくロック
const LOCK_MS = 10 * 60 * 1000;

// 見学者の架空プロフィール（アイコン番号と名前の組）。1〜4 はデモ部屋に最初からいる架空の参加者が使う
const DEMO_PROFILES = [
  [5, "見学のとらねこ"],
  [6, "見学のはいいろねこ"],
  [7, "見学のうさぎ"],
  [8, "見学のペンギン"],
];

export class AccountsStore {
  constructor(sql, now = () => Date.now()) {
    this.sql = sql;
    this.now = now;
    sql.exec(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      login_id TEXT UNIQUE,
      pw_hash TEXT,
      pw_salt TEXT,
      name TEXT NOT NULL,
      icon BLOB,
      icon_type TEXT,
      icon_ver INTEGER NOT NULL DEFAULT 1,
      tutorial_done INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS login_failures (
      login_id TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      locked_until INTEGER NOT NULL DEFAULT 0
    )`);
  }

  rows(query, ...args) {
    return this.sql.exec(query, ...args).toArray();
  }

  first(query, ...args) {
    return this.rows(query, ...args)[0] || null;
  }

  summary(u) {
    if (!u) return null;
    const isDemo = u.is_demo === 1;
    return {
      id: u.id,
      name: u.name,
      icon: isDemo ? `/demo-icons/${u.icon_type.split(":")[1]}.svg` : `/api/icon/${u.id}?v=${u.icon_ver}`,
      isDemo,
      tutorialDone: u.tutorial_done === 1,
    };
  }

  checkIcon(icon) {
    if (!icon || !ICON_TYPES.includes(icon.type) || !icon.bytes) {
      return "アイコン画像（JPEG・PNG・WebP）を選んでください";
    }
    const size = icon.bytes.byteLength;
    if (size === 0 || size > MAX_ICON_BYTES) return "アイコン画像が大きすぎます";
    return null;
  }

  async newSession(userId) {
    const token = randomToken();
    const hash = await sha256Hex(token);
    this.sql.exec(
      "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
      hash,
      userId,
      this.now() + SESSION_DAYS * DAY
    );
    return token;
  }

  async register({ loginId, password, name, icon }) {
    loginId = typeof loginId === "string" ? loginId.trim() : "";
    if (!LOGIN_ID_RE.test(loginId)) {
      return { error: "ログインIDは半角英数字と _ - で3〜20文字にしてください" };
    }
    if (typeof password !== "string" || password.length < 8 || password.length > 128) {
      return { error: "パスワードは8文字以上にしてください" };
    }
    const cleanName = cleanLine(name, LIMITS.name);
    if (!cleanName) return { error: "表示名を入れてください" };
    const iconError = this.checkIcon(icon);
    if (iconError) return { error: iconError };

    const lower = loginId.toLowerCase();
    if (this.first("SELECT id FROM users WHERE login_id = ?", lower)) {
      return { error: "そのログインIDはすでに使われています" };
    }
    const { hash, salt } = await hashPassword(password);
    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO users (id, login_id, pw_hash, pw_salt, name, icon, icon_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      lower,
      hash,
      salt,
      cleanName,
      icon.bytes,
      icon.type,
      this.now()
    );
    const token = await this.newSession(id);
    return { token, user: this.summary(this.first("SELECT * FROM users WHERE id = ?", id)) };
  }

  async login({ loginId, password }) {
    const lower = typeof loginId === "string" ? loginId.trim().toLowerCase() : "";
    const fail = { error: "ログインIDかパスワードが違います" };
    if (!lower || typeof password !== "string") return fail;

    const f = this.first("SELECT * FROM login_failures WHERE login_id = ?", lower);
    if (f && f.locked_until > this.now()) {
      return { error: "失敗が続いたため、10分ほど待ってからもう一度試してください" };
    }

    const u = this.first("SELECT * FROM users WHERE login_id = ? AND is_demo = 0", lower);
    // ID が無いときも同じだけ時間をかけ、ID の有無を推測しにくくする
    const { hash } = await hashPassword(password, u ? u.pw_salt : "00".repeat(16));
    if (!u || !safeEqual(hash, u.pw_hash)) {
      const count = (f ? f.count : 0) + 1;
      const locked = count >= LOCK_AFTER ? this.now() + LOCK_MS : 0;
      this.sql.exec(
        `INSERT INTO login_failures (login_id, count, locked_until) VALUES (?, ?, ?)
         ON CONFLICT(login_id) DO UPDATE SET count = excluded.count, locked_until = excluded.locked_until`,
        lower,
        locked ? 0 : count,
        locked
      );
      return fail;
    }
    this.sql.exec("DELETE FROM login_failures WHERE login_id = ?", lower);
    const token = await this.newSession(u.id);
    return { token, user: this.summary(u) };
  }

  cleanupExpired() {
    const now = this.now();
    this.sql.exec("DELETE FROM sessions WHERE expires_at < ?", now);
    const old = this.rows("SELECT id FROM users WHERE is_demo = 1 AND expires_at < ?", now);
    for (const { id } of old) this.deleteUser(id);
  }

  async createDemo() {
    this.cleanupExpired();
    const [n, name] = DEMO_PROFILES[Math.floor(Math.random() * DEMO_PROFILES.length)];
    const id = "demo-" + crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO users (id, name, icon_type, is_demo, created_at, expires_at)
       VALUES (?, ?, ?, 1, ?, ?)`,
      id,
      name,
      `demo:${n}`,
      this.now(),
      this.now() + DEMO_HOURS * 60 * 60 * 1000
    );
    const token = await this.newSession(id);
    return { token, user: this.summary(this.first("SELECT * FROM users WHERE id = ?", id)) };
  }

  async getSession(token) {
    if (typeof token !== "string" || token.length < 20) return null;
    const hash = await sha256Hex(token);
    const s = this.first("SELECT * FROM sessions WHERE token_hash = ?", hash);
    if (!s || s.expires_at < this.now()) return null;
    return this.summary(this.first("SELECT * FROM users WHERE id = ?", s.user_id));
  }

  async logout(token) {
    if (typeof token !== "string") return;
    this.sql.exec("DELETE FROM sessions WHERE token_hash = ?", await sha256Hex(token));
  }

  updateProfile(userId, { name, icon }) {
    const u = this.first("SELECT * FROM users WHERE id = ?", userId);
    if (!u) return { error: "アカウントが見つかりません" };
    if (u.is_demo === 1) return { error: "デモの見学では、プロフィールは変更できません" };
    if (name !== undefined) {
      const cleanName = cleanLine(name, LIMITS.name);
      if (!cleanName) return { error: "表示名を入れてください" };
      this.sql.exec("UPDATE users SET name = ? WHERE id = ?", cleanName, userId);
    }
    if (icon !== undefined) {
      const iconError = this.checkIcon(icon);
      if (iconError) return { error: iconError };
      this.sql.exec(
        "UPDATE users SET icon = ?, icon_type = ?, icon_ver = icon_ver + 1 WHERE id = ?",
        icon.bytes,
        icon.type,
        userId
      );
    }
    return { user: this.summary(this.first("SELECT * FROM users WHERE id = ?", userId)) };
  }

  setTutorialDone(userId) {
    this.sql.exec("UPDATE users SET tutorial_done = 1 WHERE id = ?", userId);
  }

  getIcon(userId) {
    const u = this.first("SELECT icon, icon_type FROM users WHERE id = ? AND is_demo = 0", userId);
    if (!u || !u.icon) return null;
    return { type: u.icon_type, bytes: u.icon };
  }

  // アカウントとログイン状態をすべて消す（本人による削除・デモの期限切れ）
  deleteUser(userId) {
    this.sql.exec("DELETE FROM sessions WHERE user_id = ?", userId);
    this.sql.exec("DELETE FROM users WHERE id = ?", userId);
  }
}
