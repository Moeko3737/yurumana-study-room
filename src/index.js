// Cloudflare Workers の入口。
// - Accounts : アカウント・プロフィール・ログイン状態（全体で1つ）
// - Room     : 部屋ごとのリアルタイム処理（部屋は "main" ひとつ。ゲストさんも同じ部屋）

import { DurableObject } from "cloudflare:workers";
import { handle } from "./app.js";
import { AccountsStore } from "./accounts-store.js";
import { RoomCore } from "./room-core.js";

export class Accounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new AccountsStore(ctx.storage.sql);
  }
  register(input) {
    return this.store.register(input);
  }
  login(input) {
    return this.store.login(input);
  }
  createDemo() {
    return this.store.createDemo();
  }

  allowSignup(key) {
    return this.store.allowSignup(key);
  }
  getSession(token) {
    return this.store.getSession(token);
  }
  logout(token) {
    return this.store.logout(token);
  }
  updateProfile(userId, changes) {
    return this.store.updateProfile(userId, changes);
  }
  setTutorialDone(userId) {
    return this.store.setTutorialDone(userId);
  }
  loginGoogle(sub) {
    return this.store.loginGoogle(sub);
  }
  pendingGoogle(token) {
    return this.store.pendingGoogle(token).then(Boolean);
  }
  registerGoogle(input) {
    return this.store.registerGoogle(input);
  }
  linkGoogle(userId, sub) {
    return this.store.linkGoogle(userId, sub);
  }
  getIcon(userId) {
    return this.store.getIcon(userId);
  }
  deleteUser(userId) {
    return this.store.deleteUser(userId);
  }

  banUser(userId) {
    return this.store.banUser(userId);
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.core = new RoomCore(ctx);
    // 生存確認の ping には、部屋を起こさずに自動で返事する
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch(request) {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("WebSocket only", { status: 426 });
    }
    const profile = {
      id: request.headers.get("x-user-id"),
      name: decodeURIComponent(request.headers.get("x-user-name") || ""),
      icon: request.headers.get("x-user-icon"),
      guest: request.headers.get("x-user-guest") === "1",
    };
    const pair = new WebSocketPair();
    this.core.accept(pair[1], profile);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  webSocketMessage(ws, message) {
    this.core.message(ws, message);
  }

  webSocketClose(ws, code) {
    this.core.close(ws);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
    } catch {}
  }

  webSocketError(ws) {
    this.core.close(ws);
  }

  alarm() {
    this.core.alarm();
  }

  updateProfile(userId, name, icon) {
    this.core.updateProfile(userId, name, icon);
  }

  timeout(userId, minutes) {
    return this.core.timeout(userId, minutes);
  }

  kick(userId) {
    this.core.kick(userId);
  }

  isInArea(userId, area) {
    return this.core.isInArea(userId, area);
  }

  stats(userId) {
    return this.core.stats(userId);
  }
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
