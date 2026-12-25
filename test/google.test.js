import { test } from "node:test";
import assert from "node:assert/strict";

import { handle } from "../src/app.js";
import { AccountsStore } from "../src/accounts-store.js";
import { fakeSql } from "./fakes.js";

const ORIGIN = "https://yurumana.example";
const ICON = "data:image/png;base64,iVBORw0KGgo=";

function makeEnv() {
  const store = new AccountsStore(fakeSql());
  const room = {
    calls: [],
    updateProfile() {},
    kick(id) {
      this.calls.push(["kick", id]);
    },
    timeout(id, min) {
      this.calls.push(["timeout", id, min]);
      return { until: Date.now() + min * 60000 };
    },
    isInArea: () => false,
    stats: () => ({}),
  };
  return {
    store,
    GOOGLE_CLIENT_ID: "client-123.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "secret",
    ACCOUNTS: { idFromName: (n) => n, get: () => store },
    ROOM: { idFromName: (n) => n, get: () => room },
    room,
  };
}

// Google の「コードを ID トークンに交換」をまねる
function fakeGoogle(env, sub, overrides = {}) {
  const claims = { iss: "https://accounts.google.com", aud: env.GOOGLE_CLIENT_ID, sub, exp: Math.floor(Date.now() / 1000) + 3600, ...overrides };
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    const body = new URLSearchParams(init.body);
    assert.equal(body.get("client_secret"), "secret");
    assert.equal(body.get("redirect_uri"), `${ORIGIN}/api/auth/google/callback`);
    return new Response(JSON.stringify({ id_token: `${part({ alg: "RS256" })}.${part(claims)}.sig` }), { status: 200 });
  };
}

// ブラウザのように Cookie をためておく
function browser(env) {
  const jar = new Map();
  return async (path, { method = "GET", body, headers: extra = {} } = {}) => {
    const headers = new Headers({ origin: ORIGIN, ...extra });
    if (jar.size) headers.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    if (body) headers.set("content-type", "application/json");
    const res = await handle(new Request(ORIGIN + path, { method, headers, body: body && JSON.stringify(body) }), env);
    for (const c of res.headers.getSetCookie()) {
      const [kv, ...attrs] = c.split(";");
      const [k, v] = kv.split("=");
      if (/Max-Age=0/.test(attrs.join(";")) || v === "") jar.delete(k);
      else jar.set(k, v);
    }
    return res;
  };
}

test("Google：初めての人は登録画面へ。表示名とアイコンを入れると入室できる", async () => {
  const env = makeEnv();
  const go = browser(env);
  assert.equal((await (await go("/api/config")).json()).googleEnabled, true);

  const start = await go("/api/auth/google/start");
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get("location"));
  assert.equal(loc.host, "accounts.google.com");
  assert.equal(loc.searchParams.get("scope"), "openid"); // メールや本名はもらわない
  const state = loc.searchParams.get("state");

  fakeGoogle(env, "google-sub-1");
  const back = await go(`/api/auth/google/callback?state=${state}&code=abc`);
  assert.equal(back.headers.get("location"), "/?signup=google");
  const me = await (await go("/api/me")).json();
  assert.equal(me.user, null);
  assert.equal(me.pendingGoogle, true);

  assert.ok((await (await go("/api/register/google", { method: "POST", body: { name: "", icon: ICON } })).json()).error);
  const reg = await (await go("/api/register/google", { method: "POST", body: { name: "もえこ", icon: ICON } })).json();
  assert.equal(reg.user.name, "もえこ");
  assert.equal(reg.user.google, true);
  assert.equal(reg.user.hasPassword, false);
  assert.equal((await (await go("/api/me")).json()).user.name, "もえこ");

  // ログアウトして、もう一度 Google で入ると、そのまま入室
  await go("/api/logout", { method: "POST" });
  const s2 = new URL((await go("/api/auth/google/start")).headers.get("location")).searchParams.get("state");
  const back2 = await go(`/api/auth/google/callback?state=${s2}&code=abc`);
  assert.equal(back2.headers.get("location"), "/");
  assert.equal((await (await go("/api/me")).json()).user.name, "もえこ");
});

test("Google：state がちがう・キャンセル・宛先ちがいのトークンは断る", async () => {
  const env = makeEnv();
  const go = browser(env);
  await go("/api/auth/google/start");
  fakeGoogle(env, "x");
  assert.equal((await go("/api/auth/google/callback?state=wrong&code=abc")).headers.get("location"), "/?auth=error");

  const s = new URL((await go("/api/auth/google/start")).headers.get("location")).searchParams.get("state");
  assert.equal((await go(`/api/auth/google/callback?state=${s}&error=access_denied`)).headers.get("location"), "/?auth=cancel");

  const s2 = new URL((await go("/api/auth/google/start")).headers.get("location")).searchParams.get("state");
  fakeGoogle(env, "x", { aud: "someone-else" });
  assert.equal((await go(`/api/auth/google/callback?state=${s2}&code=abc`)).headers.get("location"), "/?auth=error");
  assert.equal((await (await go("/api/me")).json()).pendingGoogle, false);
});

test("Google：ID＋パスワードの人がつなぐと、次から Google で入れる。ほかの人の Google はつなげない", async () => {
  const env = makeEnv();
  const go = browser(env);
  await go("/api/register", { method: "POST", body: { loginId: "kuro", password: "password1", name: "くろ", icon: ICON } });
  const s = new URL((await go("/api/auth/google/start?mode=link")).headers.get("location")).searchParams.get("state");
  fakeGoogle(env, "google-kuro");
  assert.equal((await go(`/api/auth/google/callback?state=${s}&code=abc`)).headers.get("location"), "/?google=linked");
  assert.equal((await (await go("/api/me")).json()).user.google, true);

  // 別の人
  const other = browser(env);
  await other("/api/register", { method: "POST", body: { loginId: "shiro", password: "password1", name: "しろ", icon: ICON } });
  const s2 = new URL((await other("/api/auth/google/start?mode=link")).headers.get("location")).searchParams.get("state");
  assert.equal((await other(`/api/auth/google/callback?state=${s2}&code=abc`)).headers.get("location"), "/?google=taken");

  // くろは Google でログインできる
  await go("/api/logout", { method: "POST" });
  const s3 = new URL((await go("/api/auth/google/start")).headers.get("location")).searchParams.get("state");
  await go(`/api/auth/google/callback?state=${s3}&code=abc`);
  assert.equal((await (await go("/api/me")).json()).user.name, "くろ");
});

test("Google：設定がないときはボタンを出さない", async () => {
  const env = makeEnv();
  delete env.GOOGLE_CLIENT_ID;
  const go = browser(env);
  assert.equal((await (await go("/api/config")).json()).googleEnabled, false);
  assert.equal((await go("/api/auth/google/start")).status, 404);
});

async function googleSignup(env, go, sub, name) {
  const st = new URL((await go("/api/auth/google/start")).headers.get("location")).searchParams.get("state");
  fakeGoogle(env, sub);
  const back = await go(`/api/auth/google/callback?state=${st}&code=abc`);
  if (back.headers.get("location") !== "/?signup=google") return back.headers.get("location");
  const r = await (await go("/api/register/google", { method: "POST", body: { name, icon: ICON } })).json();
  return r.user;
}

test("管理人：ADMIN_IDS の人だけが退室・削除できる。削除した Google アカウントでは登録し直せない", async () => {
  const env = makeEnv();
  const admin = browser(env);
  const troll = browser(env);
  const other = browser(env);
  const a = await googleSignup(env, admin, "sub-admin", "管理人");
  const t = await googleSignup(env, troll, "sub-troll", "あらし");
  await googleSignup(env, other, "sub-other", "ふつう");
  env.ADMIN_IDS = ` ${a.id} , someone-else`;

  assert.equal((await (await admin("/api/me")).json()).user.isAdmin, true);
  assert.equal((await (await other("/api/me")).json()).user.isAdmin, false);

  // 管理人でない人は使えない
  const no = await other("/api/admin/remove", { method: "POST", body: { id: t.id, mode: "timeout" } });
  assert.equal(no.status, 403);
  // 自分は選べない
  assert.equal((await admin("/api/admin/remove", { method: "POST", body: { id: a.id, mode: "timeout" } })).status, 400);

  const to = await (await admin("/api/admin/remove", { method: "POST", body: { id: t.id, mode: "timeout" } })).json();
  assert.ok(to.until > Date.now());
  assert.deepEqual(env.room.calls.at(-1), ["timeout", t.id, 60]);

  const del = await admin("/api/admin/remove", { method: "POST", body: { id: t.id, mode: "delete" } });
  assert.equal(del.status, 200);
  assert.deepEqual(env.room.calls.at(-1), ["kick", t.id]);
  assert.equal((await (await troll("/api/me")).json()).user, null); // ログイン状態も消える

  // 同じ Google アカウントで入り直そうとしても入れない
  assert.equal(await googleSignup(env, troll, "sub-troll", "あらし2"), "/?auth=banned");
  // ほかの人は今までどおり
  assert.equal((await (await other("/api/me")).json()).user.name, "ふつう");
});

test("登録・ゲスト入室は、同じ IP から1時間に20回まで", async () => {
  const env = makeEnv();
  const go = browser(env);
  let last;
  for (let i = 0; i < 21; i++) {
    last = await go("/api/demo", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.7" } });
  }
  assert.equal(last.status, 429);
  const other = await go("/api/demo", { method: "POST", headers: { "cf-connecting-ip": "198.51.100.2" } });
  assert.equal(other.status, 200);
});
