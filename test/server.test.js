import { test } from "node:test";
import assert from "node:assert/strict";

import { applyAction, newMember, cleanLine } from "../src/room-logic.js";
import { RoomCore, EMPTY_CLEAR_MS } from "../src/room-core.js";
import { AccountsStore } from "../src/accounts-store.js";
import { livekitToken } from "../src/livekit.js";
import { occurrences, isValidOcc, tokyoDate, classId } from "../public/js/live.js";
import { SEATS, AREAS, SEAT_BY_ID, ENTRANCE, areaAt } from "../public/js/layout.js";
import { WALLS, crossesWall, findPath, isFree } from "../public/js/walls.js";

// 何回かに分けて歩く（壁は入口からしか通れない）
function walk(m, ...points) {
  for (const [x, y] of points) {
    const r = applyAction(m, { t: "move", x, y });
    assert.ok(r.member, `(${x},${y}) に行けなかった`);
    m = r.member;
  }
  return m;
}
// 椅子のすぐそばに立っている人
function near(profile, seatId) {
  const s = SEAT_BY_ID.get(seatId);
  return { ...newMember(profile), x: s.x, y: s.y, area: s.area };
}
import { fakeSql, fakeRoomCtx, FakeSocket } from "./fakes.js";

const alice = { id: "u-alice", name: "ありす", icon: "/api/icon/u-alice?v=1" };
const bob = { id: "u-bob", name: "ぼぶ", icon: "/api/icon/u-bob?v=1" };

test("間取り：すべての席が自分のエリアの中にある", () => {
  for (const s of SEATS) assert.equal(areaAt(s.x, s.y), s.area, s.id);
  assert.equal(new Set(SEATS.map((s) => s.id)).size, SEATS.length);
  assert.equal(AREAS.length, 5);
});

test("移動：部屋の外は内側に収まり、席を立ち、入口を通るとエリアが変わる", () => {
  const m = { ...newMember(alice), seat: "study-0-u0" };
  const r = applyAction(m, { t: "move", x: 5000, y: m.y });
  assert.equal(r.member.x, 976);
  assert.equal(r.member.seat, null);
  assert.equal(walk(m, [210, 380], [200, 500]).area, "lounge");
  assert.equal(walk(m, [600, 185], [300, 185]).area, "ondemand");
  assert.ok(applyAction(m, { t: "move", x: "a", y: 1 }).error);
});

test("壁：横切る移動は断られ、入口からは入れる", () => {
  const m = newMember(alice);
  assert.equal(applyAction(m, { t: "move", x: 300, y: 300 }).reject, true); // オンデマンドの壁
  assert.equal(applyAction(m, { t: "move", x: 200, y: 500 }).reject, true); // 談話室の壁
  const inBooth = walk(m, [600, 185], [300, 185], [300, 110]); // ブース3へ
  assert.equal(applyAction(inBooth, { t: "move", x: 200, y: 110 }).reject, true); // 隣のブースへ仕切りごし
});

test("壁：入口から全部の椅子まで、壁を横切らない道が見つかる", () => {
  for (const s of SEATS) {
    assert.ok(isFree(s), `${s.id} が壁に近すぎる`);
    const path = findPath(ENTRANCE, s);
    assert.ok(path && path.length, `${s.id} への道がない`);
    let p = ENTRANCE;
    for (const q of path) {
      assert.equal(crossesWall(p, q), false, `${s.id} への道が壁を横切る`);
      p = q;
    }
    assert.ok(Math.hypot(p.x - s.x, p.y - s.y) < 1, `${s.id} に着かない`);
  }
  assert.ok(WALLS.length > 20);
});

test("着席：目標は空でも座れる。座っている席・遠い席には座れない", () => {
  const m = near(alice, "study-0-u1");
  assert.ok(applyAction(newMember(alice), { t: "sit", seat: "study-0-u1" }).error); // 入口からは遠い
  const r1 = applyAction(m, { t: "sit", seat: "study-0-u1", goal: "" });
  assert.equal(r1.member.seat, "study-0-u1");
  assert.equal(r1.member.goal, "");
  assert.equal(r1.member.area, "study");
  const r2 = applyAction(m, { t: "sit", seat: "study-0-u1", goal: "復習" }, new Set(["study-0-u1"]));
  assert.ok(r2.error);
  const r3 = applyAction(near(alice, "pomo-0"), { t: "sit", seat: "pomo-0", goal: "  授業の\n復習  " });
  assert.equal(r3.member.goal, "授業の 復習");
});

test("目標は40文字まで", () => {
  assert.equal(Array.from(cleanLine("あ".repeat(60), 40)).length, 40);
});

test("マイクは談話室の中でだけオンにできる", () => {
  const m = newMember(alice);
  assert.equal(applyAction(m, { t: "mic", on: true }).member.mic, false);
  const inLounge = walk(m, [210, 380], [200, 520]);
  const on = applyAction(inLounge, { t: "mic", on: true }).member;
  assert.equal(on.mic, true);
  assert.equal(walk(on, [210, 380]).mic, false);
});

test("チャット：エリアチャットはそのエリアにいる人だけ", () => {
  const m = newMember(alice);
  assert.deepEqual(applyAction(m, { t: "chat", ch: "all", text: " やっほー " }).chat, { ch: "all", text: "やっほー" });
  assert.ok(applyAction(m, { t: "chat", ch: "lounge", text: "hi" }).error);
  assert.ok(applyAction(m, { t: "chat", ch: "all", text: "   " }).error);
  const inLounge = { ...m, area: "lounge" };
  assert.equal(applyAction(inLounge, { t: "chat", ch: "lounge", text: "hi" }).chat.ch, "lounge");
});

test("部屋：2人が入室して、位置・着席・目標・チャットが相手に届く", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const b = new FakeSocket();
  room.accept(a, alice, "main");
  room.accept(b, bob, "main");

  assert.equal(a.last("join").member.id, "u-bob");
  const welcomeB = b.sent[0];
  assert.equal(welcomeB.t, "welcome");
  assert.deepEqual(welcomeB.members.map((m) => m.id).sort(), ["u-alice", "u-bob"]);

  room.message(a, JSON.stringify({ t: "move", x: 800, y: 380 }));
  assert.deepEqual([b.last("update").member.x, b.last("update").member.y], [800, 380]);
  // 壁ごしの移動は、本人にだけ「元の位置」が返る
  const before = b.sent.length;
  room.message(a, JSON.stringify({ t: "move", x: 920, y: 200 }));
  assert.equal(a.last("update").force, true);
  assert.equal(b.sent.length, before);

  // 自習エリアには、左の入口から机のあいだの通路を通って入る
  for (const [x, y] of [[600, 380], [600, 170], [700, 170]]) room.message(a, JSON.stringify({ t: "move", x, y }));
  room.message(a, JSON.stringify({ t: "sit", seat: "study-1-u0", goal: "漫画のネームを描く" }));
  const upd = b.last("update").member;
  assert.equal(upd.seat, "study-1-u0");
  assert.equal(upd.goal, "漫画のネームを描く");

  // 同じ席に bob は座れない
  for (const [x, y] of [[600, 380], [600, 170], [700, 180]]) room.message(b, JSON.stringify({ t: "move", x, y }));
  room.message(b, JSON.stringify({ t: "sit", seat: "study-1-u0", goal: "" }));
  assert.equal(b.last().t, "error");

  room.message(b, JSON.stringify({ t: "chat", ch: "all", text: "こんばんは" }));
  const chat = a.last("chat").msg;
  assert.equal(chat.name, "ぼぶ");
  assert.equal(chat.text, "こんばんは");

  // 後から入った人にもチャット履歴が届く
  const c = new FakeSocket();
  room.accept(c, { id: "u-c", name: "しー", icon: "/x" }, "main");
  assert.equal(c.sent[0].chat.all.length, 1);
  assert.equal(c.sent[0].members.find((m) => m.id === "u-alice").goal, "漫画のネームを描く");

  room.close(b);
  b.closed = { code: 1000 };
  assert.equal(a.last("leave").id, "u-bob");
});

test("部屋：同じ人が別の端末で入り直すと、古い接続だけ閉じて退室扱いにしない", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const b1 = new FakeSocket();
  room.accept(a, alice, "main");
  room.accept(b1, bob, "main");
  const b2 = new FakeSocket();
  room.accept(b2, bob, "main");
  assert.equal(b1.closed.code, 4000);
  room.close(b1); // 古い接続の close 通知があとから届いても…
  assert.equal(a.sent.filter((m) => m.t === "leave").length, 0); // 退室は知らせない
  assert.equal(b2.sent[0].members.filter((m) => m.id === "u-bob").length, 1);
});

test("アカウント：登録・ログイン・セッション・プロフィール変更・削除", async () => {
  const store = new AccountsStore(fakeSql());
  const icon = { type: "image/jpeg", bytes: new Uint8Array([1, 2, 3]).buffer };

  assert.ok((await store.register({ loginId: "a", password: "password1", name: "x", icon })).error);
  assert.ok((await store.register({ loginId: "moeko", password: "short", name: "x", icon })).error);
  assert.ok((await store.register({ loginId: "moeko", password: "password1", name: "", icon })).error);

  const r = await store.register({ loginId: "Moeko", password: "password1", name: "もえこ", icon });
  assert.equal(r.user.name, "もえこ");
  assert.match(r.user.icon, /^\/api\/icon\/.+\?v=1$/);
  assert.ok((await store.register({ loginId: "moeko", password: "password2", name: "別人", icon })).error);

  assert.equal((await store.getSession(r.token)).id, r.user.id);
  assert.ok((await store.login({ loginId: "moeko", password: "wrong-pass" })).error);
  const l = await store.login({ loginId: "MOEKO", password: "password1" });
  assert.equal(l.user.id, r.user.id);

  const u = store.updateProfile(r.user.id, { name: "もえこ🌙" });
  assert.equal(u.user.name, "もえこ🌙");
  store.updateProfile(r.user.id, { icon });
  assert.match((await store.getSession(l.token)).icon, /\?v=2$/);
  assert.equal(store.getIcon(r.user.id).type, "image/jpeg");

  await store.logout(l.token);
  assert.equal(await store.getSession(l.token), null);

  store.deleteUser(r.user.id);
  assert.equal(await store.getSession(r.token), null);
  assert.equal(store.getIcon(r.user.id), null);
});

test("アカウント：パスワードを10回まちがえると一時ロック", async () => {
  const store = new AccountsStore(fakeSql());
  const icon = { type: "image/png", bytes: new Uint8Array([1]).buffer };
  await store.register({ loginId: "kuro", password: "password1", name: "くろ", icon });
  for (let i = 0; i < 10; i++) await store.login({ loginId: "kuro", password: "nope-nope" });
  const r = await store.login({ loginId: "kuro", password: "password1" });
  assert.match(r.error, /10分/);
});

test("デモ：架空プロフィールで入れて、24時間で消える", async () => {
  let now = 1_000_000;
  const store = new AccountsStore(fakeSql(), () => now);
  const d = await store.createDemo();
  assert.equal(d.user.isDemo, true);
  assert.match(d.user.icon, /^\/demo-icons\/\d\.svg$/);
  assert.equal(store.updateProfile(d.user.id, { name: "x" }).error.includes("デモ"), true);
  now += 25 * 60 * 60 * 1000;
  await store.createDemo(); // 次のデモ作成時に古いものを片づける
  assert.equal(await store.getSession(d.token), null);
});

test("LiveKit の入室券：HS256 で署名され、部屋名と本人が入っている", async () => {
  const token = await livekitToken({
    apiKey: "APIkey",
    apiSecret: "secret-secret-secret",
    room: "yurumana-main-lounge",
    identity: "u-alice",
    name: "ありす",
  });
  const [h, p, s] = token.split(".");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  assert.equal(JSON.parse(Buffer.from(h, "base64url").toString()).alg, "HS256");
  assert.equal(payload.iss, "APIkey");
  assert.equal(payload.sub, "u-alice");
  assert.equal(payload.video.room, "yurumana-main-lounge");
  const { createHmac } = await import("node:crypto");
  const expected = createHmac("sha256", "secret-secret-secret").update(`${h}.${p}`).digest("base64url");
  assert.equal(s, expected);
});

test("席の id から座標を引ける", () => {
  assert.equal(SEAT_BY_ID.get("pomo-0").area, "pomodoro");
  assert.equal(SEATS.filter((s) => s.area === "ondemand").length, 10);
});

test("入室した人は通路に立つ（エリアの中に湧かない）", () => {
  for (let i = 0; i < 20; i++) assert.equal(newMember({ id: "x", name: "x", icon: "/x" }, i).area, "hall", String(i));
});

const CLASSES = [
  { day: "月", start: "16:00", end: "17:30", title: "メディア論" },
  { day: "水", start: "19:00", end: "20:30", title: "PM", until: "2026-12-31", skip: ["2026-12-16"] },
];

test("時間割：日本時間で次の回が出る。終わった回・休講・期間外は出ない", () => {
  // 2026-12-14 は月曜。日本時間 15:00 = UTC 06:00
  const now = new Date("2026-12-14T06:00:00Z");
  const list = occurrences(CLASSES, now, 30);
  assert.equal(list[0].occ, "月-16:00-メディア論@2026-12-14");
  assert.equal(list[0].start.toISOString(), "2026-12-14T07:00:00.000Z");
  const pm = list.filter((o) => o.cls.title === "PM").map((o) => o.date);
  assert.deepEqual(pm, ["2026-12-23", "2026-12-30"]); // 16日は休講、1月は期間外
  // 授業が終わったあとは今日の回は出ない（日本時間 18:00）
  assert.notEqual(occurrences(CLASSES, new Date("2026-12-14T09:00:00Z"), 1)[0]?.date, "2026-12-14");
  // 日本時間の日付（UTC だと前日でも、日本ではもう翌日）
  assert.equal(tokyoDate(new Date("2026-12-14T16:00:00Z")), "2026-12-15");
});

test("時間割：「見る」は実在する近い回だけ", () => {
  const now = new Date("2026-12-14T06:00:00Z");
  assert.equal(isValidOcc(CLASSES, "月-16:00-メディア論@2026-12-14", now), true);
  assert.equal(isValidOcc(CLASSES, "月-16:00-メディア論@2026-12-15", now), false); // 曜日が違う
  assert.equal(isValidOcc(CLASSES, "月-16:00-メディア論@2027-02-01", now), false); // 遠すぎる
  assert.equal(isValidOcc(CLASSES, "水-19:00-PM@2026-12-16", now), false); // 休講
  assert.equal(isValidOcc(CLASSES, "なにか@2026-12-14", now), false);
});

test("部屋：「見る」を押すと全員に届き、あとから入った人にも見える", () => {
  const today = tokyoDate();
  const dayName = ["日", "月", "火", "水", "木", "金", "土"][new Date(`${today}T00:00:00Z`).getUTCDay()];
  const classes = [{ day: dayName, start: "23:58", end: "23:59", title: "テスト授業" }];
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx, classes);
  const a = new FakeSocket();
  const b = new FakeSocket();
  room.accept(a, alice, "main");
  room.accept(b, bob, "main");
  const occ = `${classId(classes[0])}@${today}`;
  room.message(a, JSON.stringify({ t: "attend", occ, on: true }));
  assert.equal(b.last("attend").who.name, "ありす");
  const c = new FakeSocket();
  room.accept(c, { id: "u-c", name: "しー", icon: "/x" }, "main");
  assert.equal(c.sent[0].attend[occ][0].uid, "u-alice");
  room.message(a, JSON.stringify({ t: "attend", occ, on: false }));
  assert.equal(b.last("attend").on, false);
  room.message(a, JSON.stringify({ t: "attend", occ: "うそ@2026-01-01", on: true }));
  assert.equal(a.last().t, "error");
});

test("自習エリア：入口のすぐ内側に椅子がない", () => {
  const study = AREAS.find((a) => a.id === "study");
  const inside = { x: study.rect.x + 24, y: study.door.at };
  for (const seat of SEATS) assert.ok(Math.hypot(seat.x - inside.x, seat.y - inside.y) > 60, seat.id);
});

test("つなぎ直し：元の席と今日やることに戻る。席が取られていたら入口のまま", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a1 = new FakeSocket();
  room.accept(a1, alice, "main");
  for (const [x, y] of [[600, 185], [300, 185], [300, 100]]) room.message(a1, JSON.stringify({ t: "move", x, y }));
  room.message(a1, JSON.stringify({ t: "sit", seat: "booth-3", goal: "メディア論 第6回" }));
  assert.equal(a1.last("update").member.seat, "booth-3");

  // 更新などで切れて、つなぎ直す
  room.close(a1);
  a1.closed = { code: 1012 };
  const a2 = new FakeSocket();
  room.accept(a2, alice, "main");
  room.message(a2, JSON.stringify({ t: "restore", seat: "booth-3", goal: "メディア論 第6回" }));
  const back = a2.last("update");
  assert.equal(back.instant, true);
  assert.equal(back.member.seat, "booth-3");
  assert.equal(back.member.goal, "メディア論 第6回");

  // 入ってすぐでないと「戻す」は使えない（ワープ防止）
  room.message(a2, JSON.stringify({ t: "restore", seat: "pomo-0" }));
  assert.equal(room.members("main")[0].seat, "booth-3");

  // 席がほかの人に取られていたら、今日やることだけ戻る
  const b = new FakeSocket();
  room.accept(b, bob, "main");
  room.message(b, JSON.stringify({ t: "restore", seat: "booth-3", goal: "課題" }));
  const bob2 = room.members("main").find((m) => m.id === "u-bob");
  assert.equal(bob2.seat, null);
  assert.equal(bob2.goal, "課題");
  assert.equal(bob2.area, "hall");
});

import { splitByDay, summarize } from "../src/study-log.js";

test("がんばり記録：日本時間の0時で日付を分ける", () => {
  // 日本時間 23:50 〜 翌 0:20（UTC 14:50 〜 15:20）
  const parts = splitByDay(Date.parse("2026-12-14T14:50:00Z"), Date.parse("2026-12-14T15:20:00Z"));
  assert.deepEqual(parts, [
    { date: "2026-12-14", sec: 600 },
    { date: "2026-12-15", sec: 1200 },
  ]);
});

test("がんばり記録：今日の内訳・連続日数・14日分", () => {
  const now = Date.parse("2026-12-16T03:00:00Z"); // 日本時間 12/16 12:00
  const rows = [
    { date: "2026-12-14", area: "ondemand", sec: 3600 },
    { date: "2026-12-15", area: "study", sec: 1800 },
    { date: "2026-12-16", area: "ondemand", sec: 2700 },
    { date: "2026-12-16", area: "lounge", sec: 600 },
    { date: "2026-12-10", area: "study", sec: 900 }, // 間があいている
  ];
  const s = summarize(rows, now);
  assert.equal(s.today, "2026-12-16");
  assert.equal(s.todayTotal, 3300);
  assert.deepEqual(s.todayAreas, { ondemand: 2700, lounge: 600 });
  assert.equal(s.streak, 3);
  assert.equal(s.recent.length, 14);
  assert.equal(s.recent.at(-1).date, "2026-12-16");
  // 今日まだ座っていなくても、昨日まで続いていれば連続は切れない
  assert.equal(summarize(rows.slice(0, 2), now).streak, 2);
});

test("部屋：座って立つと記録され、「〇分がんばった」が本人に届く", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  room.accept(a, alice, "main");
  for (const [x, y] of [[600, 185], [300, 185], [300, 100]]) room.message(a, JSON.stringify({ t: "move", x, y }));
  room.message(a, JSON.stringify({ t: "sit", seat: "booth-3", goal: "メディア論" }));
  // 25分前に座ったことにする
  a.attachment.member.sitAt = Date.now() - 25 * 60 * 1000;
  assert.equal(room.stats("u-alice").todayTotal >= 1499, true); // 座っている最中のぶんも見える
  room.message(a, JSON.stringify({ t: "stand" }));
  const stood = a.last("stood");
  assert.ok(stood.sec >= 1499 && stood.sec <= 1501);
  assert.equal(stood.area, "ondemand");
  const s = room.stats("u-alice");
  assert.equal(s.seated, false);
  assert.ok(Math.abs(s.todayAreas.ondemand - 1500) <= 1);
  assert.equal(s.streak, 1);
  // 立っている時間は数えない
  assert.ok(Math.abs(room.stats("u-alice").todayTotal - 1500) <= 1);
});

test("部屋：座ったまま閉じても記録される", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  room.accept(a, alice, "main");
  for (const [x, y] of [[600, 185], [300, 185], [300, 100]]) room.message(a, JSON.stringify({ t: "move", x, y }));
  room.message(a, JSON.stringify({ t: "sit", seat: "booth-3" }));
  a.attachment.member.sitAt = Date.now() - 10 * 60 * 1000;
  room.close(a);
  a.closed = { code: 1000 };
  assert.ok(Math.abs(room.stats("u-alice").todayTotal - 600) <= 1);
});

test("応援：目標に1人1回。本人に届き、目標を変えるとリセット", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const b = new FakeSocket();
  room.accept(a, alice, "main");
  room.accept(b, bob, "main");
  room.message(b, JSON.stringify({ t: "cheer", to: "u-alice" }));
  assert.equal(b.last().t, "error"); // 目標がないと応援できない
  room.message(a, JSON.stringify({ t: "goal", goal: "レポート2000字" }));
  room.message(b, JSON.stringify({ t: "cheer", to: "u-alice" }));
  room.message(b, JSON.stringify({ t: "cheer", to: "u-alice" })); // 2回目は数えない
  assert.equal(a.last("cheered").from.name, "ぼぶ");
  const upd = a.last("update").member;
  assert.equal(upd.id, "u-alice");
  assert.deepEqual(upd.cheers.map((c) => c.uid), ["u-bob"]);
  room.message(a, JSON.stringify({ t: "cheer", to: "u-alice" })); // 自分には押せない
  assert.equal(room.pub(room.members("main").find((m) => m.id === "u-alice")).cheers.length, 1);
  room.message(a, JSON.stringify({ t: "goal", goal: "レポート3000字" }));
  assert.equal(a.last("update").member.cheers.length, 0);
});

test("チャット：誰もいなくなって3時間たったら消える。その前に人が来たら消えない", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  room.accept(a, alice, "main");
  room.message(a, JSON.stringify({ t: "chat", ch: "all", text: "明日もいるね" }));
  room.close(a);
  a.closed = { code: 1000 };
  assert.ok(Math.abs(ctx.storage.alarm - (Date.now() + EMPTY_CLEAR_MS)) < 1000);

  // 3時間たつ前に人が来たら、予定は取り消し
  const b = new FakeSocket();
  room.accept(b, bob, "main");
  assert.equal(ctx.storage.alarm, null);
  assert.equal(b.sent[0].chat.all.length, 1);
  room.close(b);
  b.closed = { code: 1000 };

  // 予定の時刻：誰もいないので消える
  room.alarm();
  const c = new FakeSocket();
  room.accept(c, { id: "u-c", name: "しー", icon: "/x" }, "main");
  assert.equal(c.sent[0].chat.all.length, 0);

  // 誰かいるときに予定の時刻が来ても消さない
  room.message(c, JSON.stringify({ t: "chat", ch: "all", text: "こんばんは" }));
  room.alarm();
  const d = new FakeSocket();
  room.accept(d, { id: "u-d", name: "でぃー", icon: "/x" }, "main");
  assert.equal(d.sent[0].chat.all.length, 1);
});

import { LIVE_CLASSES } from "../src/live-schedule.js";

test("4Qの時間割：全49回。年末年始は休み、どの回にもテーマがある", () => {
  const all = occurrences(LIVE_CLASSES, new Date("2026-12-14T00:00:00Z"), 70);
  assert.equal(all.length, 49);
  assert.equal(all.filter((o) => o.date >= "2026-12-29" && o.date <= "2027-01-05").length, 0);
  for (const o of all) assert.ok(o.cls.sessions?.[o.date], `${o.date} ${o.cls.title} のテーマがない`);
  assert.equal(all.at(-1).date, "2027-02-09");
  assert.equal(occurrences(LIVE_CLASSES, new Date("2027-02-10T00:00:00Z"), 30).length, 0); // 4Qが終わったら出ない
});

const guest = { id: "demo-g1", name: "ゲストさん", icon: "/demo-icons/5.svg", guest: true };

test("ゲスト：同じ部屋に入って歩いたり座ったりできるが、チャット・目標・応援・通話はできない", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const g = new FakeSocket();
  room.accept(a, alice, "main");
  room.message(a, JSON.stringify({ t: "chat", ch: "all", text: "ひみつの話" }));
  room.message(a, JSON.stringify({ t: "goal", goal: "レポート" }));
  room.accept(g, guest);

  const welcome = g.sent[0];
  assert.equal(welcome.guest, true);
  assert.deepEqual(welcome.chat, {}); // チャットの履歴は届かない
  assert.equal(welcome.members.find((m) => m.id === "u-alice").goal, "レポート"); // 様子は見える
  assert.equal(a.last("join").member.guest, true); // みんなからはゲストと分かる

  for (const msg of [
    { t: "chat", ch: "all", text: "こんにちは" },
    { t: "goal", goal: "なにか" },
    { t: "cheer", to: "u-alice" },
    { t: "mic", on: true },
  ]) {
    room.message(g, JSON.stringify(msg));
    assert.match(g.last().message, /ログインすると/);
  }
  // 歩いて座れる（座るときに目標を書こうとしても入らない）
  for (const [x, y] of [[600, 185], [300, 185], [300, 100]]) room.message(g, JSON.stringify({ t: "move", x, y }));
  room.message(g, JSON.stringify({ t: "sit", seat: "booth-3", goal: "こっそり" }));
  const seated = room.members().find((m) => m.id === "demo-g1");
  assert.equal(seated.seat, "booth-3");
  assert.equal(seated.goal, "");

  // ほかの人のチャットもゲストには届かない
  const before = g.sent.filter((m) => m.t === "chat").length;
  room.message(a, JSON.stringify({ t: "chat", ch: "all", text: "またね" }));
  assert.equal(g.sent.filter((m) => m.t === "chat").length, before);
  assert.equal(a.last("chat").msg.text, "またね");
});

test("ポモドーロ：毎時00分と30分に集中がはじまり、25分で休憩に切り替わる", async () => {
  const { pomoPhase } = await import("../public/js/pomodoro.js");
  const at = (hm) => new Date(`2026-12-14T${hm}+09:00`).getTime();
  assert.deepEqual([pomoPhase(at("13:00:00")).kind, pomoPhase(at("13:00:00")).remain], ["focus", 1500]);
  assert.deepEqual([pomoPhase(at("13:24:59")).kind, pomoPhase(at("13:24:59")).remain], ["focus", 1]);
  assert.deepEqual([pomoPhase(at("13:25:00")).kind, pomoPhase(at("13:25:00")).remain], ["break", 300]);
  assert.deepEqual([pomoPhase(at("13:30:00")).kind, pomoPhase(at("13:30:00")).remain], ["focus", 1500]);
  assert.equal(pomoPhase(at("13:57:30")).kind, "break");
  assert.notEqual(pomoPhase(at("13:00:00")).slot, pomoPhase(at("13:30:00")).slot);
});

test("アイコンの枠：入るとはじめての枠がもらえて付け替えられる。期間中に3日勉強でクリスマス枠", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  room.accept(a, alice);
  assert.deepEqual(a.sent[0].frames, []);
  const gift = a.last("frames");
  assert.deepEqual(gift.gifts, ["starter"]);
  assert.deepEqual(gift.frames, ["starter"]);

  // 持っていない枠は付けられない
  room.message(a, JSON.stringify({ t: "frame", id: "christmas" }));
  assert.match(a.last("error").message, /まだ持っていません/);
  const b = new FakeSocket();
  room.accept(b, bob);
  room.message(a, JSON.stringify({ t: "frame", id: "starter" }));
  assert.equal(b.last("update").member.frame, "starter");

  // 入り直しても、付けた枠のまま。2回目はプレゼントされない
  room.close(a);
  const a2 = new FakeSocket();
  room.accept(a2, alice);
  assert.equal(a2.sent[0].members.find((m) => m.id === "u-alice").frame, "starter");
  assert.equal(a2.last("frames"), undefined);

  // 期間中に3日（1日1分以上）座ったら、クリスマス枠
  const sql = ctx.storage.sql;
  for (const [date, sec] of [["2026-12-14", 600], ["2026-12-15", 30], ["2026-12-20", 120]]) {
    sql.exec("INSERT INTO study_log (uid, date, area, sec) VALUES (?, ?, 'study', ?)", "u-alice", date, sec);
  }
  assert.deepEqual(room.grantFrames("u-alice"), []); // 12/15 は30秒なので数えない
  sql.exec("INSERT INTO study_log (uid, date, area, sec) VALUES ('u-alice', '2026-12-24', 'lounge', 90)");
  assert.deepEqual(room.grantFrames("u-alice"), ["christmas"]);
  room.message(a2, JSON.stringify({ t: "frame", id: null }));
  assert.equal(b.last("update").member.frame, undefined); // 枠なし

  // ゲストさんは枠を持たない
  const g = new FakeSocket();
  room.accept(g, guest);
  assert.equal(g.last("frames"), undefined);
  room.message(g, JSON.stringify({ t: "frame", id: "starter" }));
  assert.match(g.last().message, /ログインすると/);
});

test("管理人の退室：その人はすぐ部屋から出て、チャットが消え、1時間は入れない", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const b = new FakeSocket();
  room.accept(a, alice);
  room.accept(b, bob);
  room.message(b, JSON.stringify({ t: "chat", ch: "all", text: "あらしです" }));
  room.message(a, JSON.stringify({ t: "chat", ch: "all", text: "こんにちは" }));

  const { until } = room.timeout("u-bob", 60);
  assert.ok(until > Date.now() + 59 * 60 * 1000);
  assert.equal(b.last("timeout").until, until);
  assert.equal(b.closed?.code ?? b.closeCode, 4003);
  assert.equal(a.last("purge").uid, "u-bob");
  assert.ok(!room.members().some((m) => m.id === "u-bob"));

  // 入り直そうとしても入れない
  const b2 = new FakeSocket();
  room.accept(b2, bob);
  assert.equal(b2.last("timeout").until, until);
  assert.ok(!room.members().some((m) => m.id === "u-bob"));
  // チャットはもえこの分だけ残る
  const c = new FakeSocket();
  room.accept(c, { id: "u-c", name: "しー", icon: "/x" });
  assert.deepEqual(c.sent[0].chat.all.map((m) => m.text), ["こんにちは"]);

  // 1時間たったら入れる
  assert.equal(room.timeoutUntil("u-bob", until + 1), 0);
  const b3 = new FakeSocket();
  room.accept(b3, bob);
  assert.ok(room.members().some((m) => m.id === "u-bob"));
});

test("チャットのリアクション：押すとつき、もう一度押すとはずれる。履歴にも残り、ゲストさんは使えない", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const b = new FakeSocket();
  room.accept(a, alice);
  room.accept(b, bob);
  room.message(a, JSON.stringify({ t: "chat", ch: "all", text: "おはよう" }));
  const id = a.last("chat").msg.id;

  room.message(b, JSON.stringify({ t: "react", id, emoji: "👍" }));
  room.message(a, JSON.stringify({ t: "react", id, emoji: "👍" }));
  room.message(b, JSON.stringify({ t: "react", id, emoji: "🌱" }));
  assert.deepEqual(a.last("react").reactions, {
    "👍": [{ uid: "u-bob", name: "ぼぶ" }, { uid: "u-alice", name: "ありす" }],
    "🌱": [{ uid: "u-bob", name: "ぼぶ" }],
  });
  room.message(b, JSON.stringify({ t: "react", id, emoji: "🌱" })); // はずす
  assert.deepEqual(Object.keys(b.last("react").reactions), ["👍"]);

  // 決まった絵文字以外・ないメッセージは受け付けない
  const n = a.sent.length;
  room.message(b, JSON.stringify({ t: "react", id, emoji: "💩" }));
  assert.equal(a.sent.length, n);
  room.message(b, JSON.stringify({ t: "react", id: 9999, emoji: "👍" }));
  assert.match(b.last("error").message, /消えています/);

  // あとから来た人の履歴にもついている。ゲストさんには届かない・押せない
  const c = new FakeSocket();
  room.accept(c, { id: "u-c", name: "しー", icon: "/x" });
  assert.equal(c.sent[0].chat.all[0].reactions["👍"].length, 2);
  const g = new FakeSocket();
  room.accept(g, guest);
  room.message(g, JSON.stringify({ t: "react", id, emoji: "👍" }));
  assert.match(g.last().message, /ログインすると/);
  room.message(a, JSON.stringify({ t: "react", id, emoji: "🎉" }));
  assert.equal(g.sent.filter((m) => m.t === "react").length, 0);

  // 退室させられた人のリアクションは消える
  room.timeout("u-bob", 60);
  const d = new FakeSocket();
  room.accept(d, { id: "u-d", name: "でぃー", icon: "/x" });
  assert.deepEqual(d.sent[0].chat.all[0].reactions["👍"].map((w) => w.uid), ["u-alice"]);
});

test("お正月の枠：12/26〜1/7 に3日勉強するともらえる", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const sql = ctx.storage.sql;
  for (const [date, sec] of [["2026-12-25", 600], ["2026-12-26", 600], ["2026-12-31", 120]]) {
    sql.exec("INSERT INTO study_log (uid, date, area, sec) VALUES ('u-n', ?, 'study', ?)", date, sec);
  }
  assert.ok(!room.grantFrames("u-n").includes("newyear")); // 12/25 は期間外
  sql.exec("INSERT INTO study_log (uid, date, area, sec) VALUES ('u-n', '2027-01-03', 'pomodoro', 90)");
  assert.ok(room.grantFrames("u-n").includes("newyear"));
});

test("荒らし対策：大きすぎるメッセージは読まず、チャットの連投は止める", () => {
  const ctx = fakeRoomCtx();
  const room = new RoomCore(ctx);
  const a = new FakeSocket();
  const b = new FakeSocket();
  room.accept(a, alice);
  room.accept(b, bob);
  room.message(a, JSON.stringify({ t: "chat", ch: "all", text: "x".repeat(9000) }));
  assert.equal(b.sent.filter((m) => m.t === "chat").length, 0);
  for (let i = 0; i < 8; i++) room.message(a, JSON.stringify({ t: "chat", ch: "all", text: `れんとう${i}` }));
  assert.equal(b.sent.filter((m) => m.t === "chat").length, 6);
  assert.match(a.last("error").message, /ゆっくり/);
  // 歩く位置の送信（0.09秒ごと）くらいでは止まらない
  const c = new FakeSocket();
  room.accept(c, { id: "u-c", name: "しー", icon: "/x" });
  for (let i = 0; i < 55; i++) room.message(c, JSON.stringify({ t: "move", x: 600, y: 380 + (i % 5) }));
  assert.equal(c.sent.filter((m) => m.t === "error").length, 0);
});
