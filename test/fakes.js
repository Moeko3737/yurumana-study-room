// テスト用の「にせ Cloudflare」。Durable Object の SQLite と WebSocket の動きを Node で真似する。

import { DatabaseSync } from "node:sqlite";

function bind(args) {
  return args.map((a) => (a instanceof ArrayBuffer ? new Uint8Array(a) : a));
}

export function fakeSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...args) {
      const stmt = db.prepare(query);
      const isRead = /^\s*(SELECT|WITH|PRAGMA)/i.test(query);
      const rows = isRead ? stmt.all(...bind(args)).map((r) => ({ ...r })) : (stmt.run(...bind(args)), []);
      return {
        toArray: () => rows,
        one: () => {
          if (rows.length !== 1) throw new Error("expected one row");
          return rows[0];
        },
      };
    },
  };
}

export class FakeSocket {
  constructor() {
    this.sent = [];
    this.attachment = null;
    this.tags = [];
    this.closed = null;
  }
  send(text) {
    if (this.closed) throw new Error("closed");
    this.sent.push(JSON.parse(text));
  }
  close(code, reason) {
    this.closed = { code, reason };
  }
  serializeAttachment(v) {
    this.attachment = structuredClone(v);
  }
  deserializeAttachment() {
    return structuredClone(this.attachment);
  }
  last(type) {
    return [...this.sent].reverse().find((m) => !type || m.t === type);
  }
}

export function fakeRoomCtx() {
  const sockets = [];
  return {
    sockets,
    storage: {
      sql: fakeSql(),
      alarm: null,
      setAlarm(t) {
        this.alarm = t;
      },
      deleteAlarm() {
        this.alarm = null;
      },
    },
    acceptWebSocket(ws, tags) {
      ws.tags = tags;
      sockets.push(ws);
    },
    getWebSockets(tag) {
      return sockets.filter((s) => !s.closed && (!tag || s.tags.includes(tag)));
    },
  };
}
