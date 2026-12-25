// アカウント・プロフィール・ログイン状態の保存。
// Durable Object の SQLite（ctx.storage.sql）を受け取って動く。テストでは Node の SQLite を渡す。

import { hashPassword, randomToken, safeEqual, sha256Hex } from "./crypto.js";
import { cleanLine } from "./room-logic.js";
import { LIMITS } from "../public/js/layout.js";

const DAY = 24 * 60 * 60 * 1000;
const SESSION_DAYS = 30;
const DEMO_HOURS = 24;
const MAX_ICON_BYTES = 150 * 1024;
const HOUR = 60 * 60 * 1000;
export const SIGNUP_LIMIT = 20; // 同じ IP から1時間に20回まで（家族や寮で同じ回線でも困らない数）
const ICON_TYPES = ["image/jpeg", "image/png", "image/webp"];
const LOGIN_ID_RE = /^[a-zA-Z0-9_-]{3,20}$/;
const LOCK_AFTER = 10; // 連続で失敗したらしばらくロック
const LOCK_MS = 10 * 60 * 1000;

// ゲスト（見学の人）のプロフィール（アイコン番号と名前の組）
const DEMO_PROFILES = [
  [5, "ゲストさん"],
  [6, "ゲストさん"],
  [7, "ゲストさん"],
  [8, "ゲストさん"],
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
      expires_at INTEGER,
      google_sub TEXT
    )`);
    // あとから足した列（前からある部屋には列を追加する。すでにあれば何もしない）
    try {
      sql.exec("ALTER TABLE users ADD COLUMN google_sub TEXT");
    } catch {}
    sql.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub)");
    // Google で確認できたけれど、まだ表示名とアイコンを登録していない人
    // 管理人が削除したアカウントの Google ID（同じ Google アカウントでは登録し直せない）
    sql.exec(`CREATE TABLE IF NOT EXISTS banned_google (
      sub TEXT PRIMARY KEY,
      at INTEGER NOT NULL
    )`);
    // 登録・ゲスト入室の回数制限（IP アドレスそのものは保存せず、ハッシュだけを1時間）
    sql.exec(`CREATE TABLE IF NOT EXISTS signup_rate (
      key TEXT NOT NULL,
      ts INTEGER NOT NULL
    )`);
    sql.exec(`CREATE TABLE IF NOT EXISTS pending_google (
      token_hash TEXT PRIMARY KEY,
      sub TEXT NOT NULL,
      expires_at INTEGER NOT NULL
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
      google: Boolean(u.google_sub),
      hasPassword: Boolean(u.pw_hash),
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

  // ---------- Google でログイン ----------
  // 登録済みならログイン。まだなら「登録待ち」の券を出す
  // 同じ場所（IP）から1時間に limit 回まで。超えたら false
  allowSignup(key, limit = SIGNUP_LIMIT) {
    if (!key) return true;
    const now = this.now();
    this.sql.exec("DELETE FROM signup_rate WHERE ts < ?", now - HOUR);
    const n = this.first("SELECT COUNT(*) AS n FROM signup_rate WHERE key = ?", key)?.n || 0;
    if (n >= limit) return false;
    this.sql.exec("INSERT INTO signup_rate (key, ts) VALUES (?, ?)", key, now);
    return true;
  }

  isBanned(sub) {
    return Boolean(this.first("SELECT sub FROM banned_google WHERE sub = ?", sub));
  }

  async loginGoogle(sub) {
    if (typeof sub !== "string" || !sub) return { error: "Google の確認に失敗しました" };
    if (this.isBanned(sub)) return { error: "banned" };
    const u = this.first("SELECT * FROM users WHERE google_sub = ?", sub);
    if (u) return { token: await this.newSession(u.id), user: this.summary(u) };
    const pending = randomToken();
    this.sql.exec("DELETE FROM pending_google WHERE expires_at < ?", this.now());
    this.sql.exec(
      "INSERT INTO pending_google (token_hash, sub, expires_at) VALUES (?, ?, ?)",
      await sha256Hex(pending),
      sub,
      this.now() + 30 * 60 * 1000
    );
    return { pending };
  }

  async pendingGoogle(token) {
    if (typeof token !== "string" || token.length < 20) return null;
    const p = this.first("SELECT * FROM pending_google WHERE token_hash = ?", await sha256Hex(token));
    return p && p.expires_at >= this.now() ? p : null;
  }

  async registerGoogle({ pending, name, icon }) {
    const p = await this.pendingGoogle(pending);
    if (!p) return { error: "時間がたってしまいました。もう一度「Googleでログイン」からやり直してください" };
    const cleanName = cleanLine(name, LIMITS.name);
    if (!cleanName) return { error: "表示名を入れてください" };
    const iconError = this.checkIcon(icon);
    if (iconError) return { error: iconError };
    if (this.isBanned(p.sub)) return { error: "このアカウントは利用できません" };
    if (this.first("SELECT id FROM users WHERE google_sub = ?", p.sub)) {
      return { error: "この Google アカウントはもう登録されています。ログインしてください" };
    }
    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO users (id, name, icon, icon_type, created_at, google_sub) VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      cleanName,
      icon.bytes,
      icon.type,
      this.now(),
      p.sub
    );
    this.sql.exec("DELETE FROM pending_google WHERE token_hash = ?", p.token_hash);
    const token = await this.newSession(id);
    return { token, user: this.summary(this.first("SELECT * FROM users WHERE id = ?", id)) };
  }

  // ID＋パスワードの人が、Google アカウントをつなぐ
  linkGoogle(userId, sub) {
    const u = this.first("SELECT * FROM users WHERE id = ?", userId);
    if (!u || u.is_demo === 1) return { error: "demo" };
    const other = this.first("SELECT id FROM users WHERE google_sub = ?", sub);
    if (other && other.id !== userId) return { error: "taken" };
    this.sql.exec("UPDATE users SET google_sub = ? WHERE id = ?", sub, userId);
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

  // 管理人による削除：Google でログインしていた人は、同じ Google アカウントで登録し直せなくする
  banUser(userId) {
    const u = this.first("SELECT google_sub FROM users WHERE id = ?", userId);
    if (u?.google_sub) {
      this.sql.exec("INSERT OR IGNORE INTO banned_google (sub, at) VALUES (?, ?)", u.google_sub, this.now());
    }
    this.deleteUser(userId);
  }

  // アカウントとログイン状態をすべて消す（本人による削除・デモの期限切れ）
  deleteUser(userId) {
    this.sql.exec("DELETE FROM sessions WHERE user_id = ?", userId);
    // users の行ごと消すので、つないでいた Google の ID も一緒に消える
    this.sql.exec("DELETE FROM users WHERE id = ?", userId);
  }
}
