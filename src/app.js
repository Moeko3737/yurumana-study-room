// HTTP リクエストの振り分け（サーバー側の入口）。
// Durable Object の本体は index.js にあり、ここでは env.ACCOUNTS / env.ROOM を通して呼び出す。

import { livekitToken } from "./livekit.js";
import { googleEnabled, authUrl, exchangeCode } from "./google.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { LIVE_CLASSES } from "./live-schedule.js";
import { classId } from "../public/js/live.js";

const COOKIE = "ym_session";
const OAUTH_COOKIE = "ym_oauth"; // Google から戻ってきたときの確認用（10分）
const PENDING_COOKIE = "ym_pending"; // Google で確認できて、表示名とアイコンを登録する前（30分）
const SESSION_DAYS = 30;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

function fail(message, status = 400) {
  return json({ error: message }, status);
}

function getCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

function sessionCookie(token, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

function tempCookie(name, value, url, maxAge, path = "/") {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function redirect(location, cookies = []) {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 302, headers });
}

function clearCookie(url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

// ほかのサイトから勝手に送られたリクエストを断る
function sameOrigin(request, url) {
  const origin = request.headers.get("origin");
  return !origin || origin === url.origin;
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// "data:image/jpeg;base64,..." を { type, bytes } に変える
function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { type: m[1], bytes: bytes.buffer };
}

export function accounts(env) {
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName("global"));
}

// 部屋はひとつ。ゲスト（見学の人）も、みんなと同じ部屋に入る
export function room(env) {
  return env.ROOM.get(env.ROOM.idFromName("main"));
}

// 登録・ゲスト入室を、同じ場所から短い時間にたくさんされないように（IP はハッシュにしてから渡す）
const TOO_MANY = "短い時間に登録が続いています。少し時間をおいてから試してください";
async function signupAllowed(env, request) {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return true;
  return accounts(env).allowSignup(await sha256Hex(`signup:${ip}`));
}

// 管理人（ADMIN_IDS に書いたユーザーID。カンマ区切り。wrangler secret で登録）
export function isAdmin(env, user) {
  if (!user || user.isDemo) return false;
  return String(env.ADMIN_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(user.id);
}

export async function currentUser(request, env) {
  const token = getCookie(request, COOKIE);
  if (!token) return null;
  return await accounts(env).getSession(token);
}

export async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method !== "GET" && method !== "HEAD" && !sameOrigin(request, url)) {
    return fail("このリクエストは受け付けられません", 403);
  }

  // 画面が最初に読む設定
  if (path === "/api/config" && method === "GET") {
    return json({
      inviteRequired: Boolean(env.INVITE_CODE),
      voiceEnabled: Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET),
      googleEnabled: googleEnabled(env),
    });
  }

  // ---------- Googleでログイン ----------
  if (path === "/api/auth/google/start" && method === "GET") {
    if (!googleEnabled(env)) return fail("Google ログインはまだ設定されていません", 404);
    const mode = url.searchParams.get("mode") === "link" ? "link" : "login";
    if (mode === "link" && !(await currentUser(request, env))) return redirect("/?auth=error");
    const state = randomToken(24);
    return redirect(authUrl(env, url, state), [
      tempCookie(OAUTH_COOKIE, `${state}.${mode}`, url, 600, "/api/auth/google"),
    ]);
  }

  if (path === "/api/auth/google/callback" && method === "GET") {
    const clearOauth = tempCookie(OAUTH_COOKIE, "", url, 0, "/api/auth/google");
    const [state, mode] = (getCookie(request, OAUTH_COOKIE) || "").split(".");
    if (url.searchParams.get("error")) return redirect("/?auth=cancel", [clearOauth]);
    if (!state || state !== url.searchParams.get("state") || !url.searchParams.get("code")) {
      return redirect("/?auth=error", [clearOauth]);
    }
    let sub;
    try {
      sub = await exchangeCode(env, url, url.searchParams.get("code"));
    } catch {
      return redirect("/?auth=error", [clearOauth]);
    }
    if (mode === "link") {
      const me = await currentUser(request, env);
      if (!me) return redirect("/?auth=error", [clearOauth]);
      const r = await accounts(env).linkGoogle(me.id, sub);
      return redirect(r.error === "taken" ? "/?google=taken" : r.error ? "/?auth=error" : "/?google=linked", [clearOauth]);
    }
    const r = await accounts(env).loginGoogle(sub);
    if (r.error === "banned") return redirect("/?auth=banned", [clearOauth]);
    if (r.error) return redirect("/?auth=error", [clearOauth]);
    if (r.pending) return redirect("/?signup=google", [clearOauth, tempCookie(PENDING_COOKIE, r.pending, url, 1800)]);
    return redirect("/", [clearOauth, sessionCookie(r.token, url)]);
  }

  if (path === "/api/register/google" && method === "POST") {
    if (!(await signupAllowed(env, request))) return fail(TOO_MANY, 429);
    const body = await readJson(request);
    if (!body) return fail("入力を読み取れませんでした");
    if (env.INVITE_CODE && body.inviteCode !== env.INVITE_CODE) return fail("招待コードが違います");
    const result = await accounts(env).registerGoogle({
      pending: getCookie(request, PENDING_COOKIE),
      name: body.name,
      icon: parseDataUrl(body.icon),
    });
    if (result.error) return fail(result.error);
    const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    headers.append("set-cookie", sessionCookie(result.token, url));
    headers.append("set-cookie", tempCookie(PENDING_COOKIE, "", url, 0));
    return new Response(JSON.stringify({ user: result.user }), { headers });
  }

  if (path === "/api/register" && method === "POST") {
    if (!(await signupAllowed(env, request))) return fail(TOO_MANY, 429);
    const body = await readJson(request);
    if (!body) return fail("入力を読み取れませんでした");
    if (env.INVITE_CODE && body.inviteCode !== env.INVITE_CODE) {
      return fail("招待コードが違います");
    }
    const icon = parseDataUrl(body.icon);
    const result = await accounts(env).register({
      loginId: body.loginId,
      password: body.password,
      name: body.name,
      icon,
    });
    if (result.error) return fail(result.error);
    return json({ user: result.user }, 200, { "set-cookie": sessionCookie(result.token, url) });
  }

  if (path === "/api/login" && method === "POST") {
    const body = await readJson(request);
    if (!body) return fail("入力を読み取れませんでした");
    const result = await accounts(env).login({ loginId: body.loginId, password: body.password });
    if (result.error) return fail(result.error, 401);
    return json({ user: result.user }, 200, { "set-cookie": sessionCookie(result.token, url) });
  }

  if (path === "/api/demo" && method === "POST") {
    if (!(await signupAllowed(env, request))) return fail(TOO_MANY, 429);
    const result = await accounts(env).createDemo();
    return json({ user: result.user }, 200, { "set-cookie": sessionCookie(result.token, url) });
  }

  if (path === "/api/logout" && method === "POST") {
    const token = getCookie(request, COOKIE);
    if (token) await accounts(env).logout(token);
    return json({ ok: true }, 200, { "set-cookie": clearCookie(url) });
  }

  // ここから先はログインが必要
  const user = await currentUser(request, env);

  if (path === "/api/me" && method === "GET") {
    // Google で確認できて、まだ登録していない人には、登録画面を出してもらう
    const pendingGoogle = !user && Boolean(await accounts(env).pendingGoogle(getCookie(request, PENDING_COOKIE)));
    return json({ user: user && { ...user, isAdmin: isAdmin(env, user) }, pendingGoogle });
  }

  if (!user) return fail("ログインしてください", 401);

  if (path === "/api/me" && method === "PATCH") {
    const body = await readJson(request);
    if (!body) return fail("入力を読み取れませんでした");
    const changes = {};
    if (body.name !== undefined) changes.name = body.name;
    if (body.icon !== undefined) {
      changes.icon = parseDataUrl(body.icon);
      if (!changes.icon) return fail("アイコン画像（JPEG・PNG・WebP）を選んでください");
    }
    const result = await accounts(env).updateProfile(user.id, changes);
    if (result.error) return fail(result.error);
    await room(env).updateProfile(user.id, result.user.name, result.user.icon);
    return json({ user: result.user });
  }

  if (path === "/api/me" && method === "DELETE") {
    await room(env).kick(user.id);
    await accounts(env).deleteUser(user.id);
    return json({ ok: true }, 200, { "set-cookie": clearCookie(url) });
  }

  // 管理人だけ：荒らしなどを退室させる・アカウントを消す
  if (path === "/api/admin/remove" && method === "POST") {
    if (!isAdmin(env, user)) return fail("管理人だけが使えます", 403);
    const body = await readJson(request);
    const id = typeof body?.id === "string" ? body.id : "";
    if (!id || id === user.id) return fail("相手を選んでください");
    if (body.mode === "timeout") {
      const r = await room(env).timeout(id, 60);
      return json({ ok: true, until: r.until });
    }
    if (body.mode === "delete") {
      await room(env).kick(id);
      await accounts(env).banUser(id);
      return json({ ok: true });
    }
    return fail("やり方を選んでください");
  }

  // 自分のがんばり記録（本人だけが見られる）
  if (path === "/api/stats" && method === "GET") {
    const stats = await room(env).stats(user.id);
    return json(stats);
  }

  // ライブ授業の時間割（ログインした人だけが見られる）
  if (path === "/api/schedule" && method === "GET") {
    return json({ classes: LIVE_CLASSES.map((c) => ({ ...c, id: classId(c) })) });
  }

  if (path === "/api/me/tutorial" && method === "POST") {
    await accounts(env).setTutorialDone(user.id);
    return json({ ok: true });
  }

  const iconMatch = /^\/api\/icon\/([A-Za-z0-9-]+)$/.exec(path);
  if (iconMatch && method === "GET") {
    const icon = await accounts(env).getIcon(iconMatch[1]);
    if (!icon) return new Response("Not found", { status: 404 });
    return new Response(icon.bytes, {
      headers: {
        "content-type": icon.type,
        // URL に ?v=版 が付くので長くキャッシュしてよい。ログインした人だけが見られるので private
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      },
    });
  }

  if (path === "/api/voice-token" && method === "POST") {
    if (!(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET)) {
      return fail("音声はまだ設定されていません", 503);
    }
    if (user.isDemo) return fail("通話は、ログインすると使えます", 403);
    // 談話室にいる人だけに入室券を出す
    const inLounge = await room(env).isInArea(user.id, "lounge");
    if (!inLounge) return fail("談話室に入ってから参加してください", 403);
    const token = await livekitToken({
      apiKey: env.LIVEKIT_API_KEY,
      apiSecret: env.LIVEKIT_API_SECRET,
      room: "yurumana-main-lounge",
      identity: user.id,
      name: user.name,
    });
    return json({ url: env.LIVEKIT_URL, token });
  }

  if (path === "/ws") {
    if (request.headers.get("upgrade") !== "websocket") return fail("WebSocket で接続してください", 426);
    if (!sameOrigin(request, url)) return fail("このリクエストは受け付けられません", 403);
    const headers = new Headers(request.headers);
    headers.set("x-user-id", user.id);
    headers.set("x-user-name", encodeURIComponent(user.name));
    headers.set("x-user-icon", user.icon);
    headers.set("x-user-guest", user.isDemo ? "1" : "0");
    return room(env).fetch(new Request(request.url, { headers }));
  }

  return fail("見つかりません", 404);
}
