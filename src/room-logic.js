// 部屋の中で起きること（移動・着席・目標・チャット・マイク）を判定する純粋な関数。
// 通信や保存とは切り離してあるので、Node のテストからそのまま呼べる。

import {
  ENTRANCE,
  SEAT_BY_ID,
  CHANNELS,
  LIMITS,
  areaAt,
  clampPos,
} from "../public/js/layout.js";
import { crossesWall, isFree } from "../public/js/walls.js";

const SIT_REACH = 60; // 椅子からこれ以上離れていると座れない

// 文字列を整える：前後の空白を取り、改行や連続空白をまとめ、文字数で切る
export function cleanLine(value, max) {
  if (typeof value !== "string") return "";
  const one = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(one).slice(0, max).join("");
}

export function cleanChat(value) {
  if (typeof value !== "string") return "";
  const t = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return Array.from(t).slice(0, LIMITS.chat).join("");
}

// 入室したばかりの人。入口の近くに少しずらして立たせる
export function newMember(profile, index = 0) {
  const angle = (index * 137.5 * Math.PI) / 180;
  const r = 8 + (index % 4) * 5; // 通路からはみ出さない範囲でばらす
  const pos = clampPos(ENTRANCE.x + Math.cos(angle) * r, ENTRANCE.y + Math.sin(angle) * r);
  return {
    id: profile.id,
    name: profile.name,
    icon: profile.icon,
    x: pos.x,
    y: pos.y,
    area: areaAt(pos.x, pos.y),
    seat: null,
    goal: "",
    mic: false,
  };
}

// 1つの操作を判定する。
//   member   : 操作した人の現在の状態
//   msg      : 画面から届いたメッセージ
//   occupied : ほかの人が座っている席の id の Set
// 戻り値: { member?: 新しい状態, chat?: {ch, text}, error?: 文言 }
export function applyAction(member, msg, occupied = new Set()) {
  if (!msg || typeof msg !== "object") return { error: "メッセージの形式が正しくありません" };

  switch (msg.t) {
    case "move": {
      const x = Number(msg.x);
      const y = Number(msg.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return { error: "移動先が正しくありません" };
      const pos = clampPos(x, y);
      // 壁を横切る移動は受け付けず、今の位置に戻してもらう
      if (crossesWall(member, pos)) return { reject: true };
      const area = areaAt(pos.x, pos.y);
      return {
        member: {
          ...member,
          x: pos.x,
          y: pos.y,
          area,
          seat: null, // 歩き出したら席を立つ
          mic: area === "lounge" ? member.mic : false,
        },
      };
    }

    case "sit": {
      const seat = SEAT_BY_ID.get(msg.seat);
      if (!seat) return { error: "その席は見つかりません" };
      if (occupied.has(seat.id)) return { error: "その席にはほかの人が座っています" };
      if (Math.hypot(seat.x - member.x, seat.y - member.y) > SIT_REACH || crossesWall(member, seat)) {
        return { error: "椅子の近くまで歩いてから座ってね" };
      }
      const goal = msg.goal === undefined ? member.goal : cleanLine(msg.goal, LIMITS.goal);
      return {
        member: {
          ...member,
          x: seat.x,
          y: seat.y,
          area: seat.area,
          seat: seat.id,
          goal,
          mic: seat.area === "lounge" ? member.mic : false,
        },
      };
    }

    case "stand": {
      if (!member.seat) return { member };
      // 席の少し手前に立つ
      const pos = clampPos(member.x, member.y + 30);
      const area = areaAt(pos.x, pos.y);
      return {
        member: { ...member, ...pos, area, seat: null, mic: area === "lounge" ? member.mic : false },
      };
    }

    case "goal": {
      return { member: { ...member, goal: cleanLine(msg.goal, LIMITS.goal) } };
    }

    case "mic": {
      const on = msg.on === true && member.area === "lounge";
      return { member: { ...member, mic: on } };
    }

    case "chat": {
      const ch = msg.ch;
      if (!CHANNELS.includes(ch)) return { error: "チャンネルが正しくありません" };
      if (ch !== "all" && ch !== member.area) {
        return { error: "エリアのチャットには、そのエリアにいるときに書き込めます" };
      }
      const text = cleanChat(msg.text);
      if (!text) return { error: "メッセージが空です" };
      return { chat: { ch, text } };
    }

    default:
      return { error: "知らない操作です" };
  }
}

// つなぎ直したとき、切れる前の場所・席・今日やることに戻す。
// 戻せないとき（席がほかの人に取られた、壁の中など）は、今日やることだけ戻して入口に立つ。
export function restoreMember(member, msg, occupied = new Set()) {
  const goal = msg.goal === undefined ? member.goal : cleanLine(msg.goal, LIMITS.goal);
  const seat = msg.seat ? SEAT_BY_ID.get(msg.seat) : null;
  if (msg.seat) {
    if (!seat || occupied.has(seat.id)) return { ...member, goal };
    return { ...member, x: seat.x, y: seat.y, area: seat.area, seat: seat.id, goal, mic: false };
  }
  const x = Number(msg.x);
  const y = Number(msg.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ...member, goal };
  const pos = clampPos(x, y);
  if (!isFree(pos)) return { ...member, goal };
  return { ...member, ...pos, area: areaAt(pos.x, pos.y), seat: null, goal, mic: false };
}

// 画面に送る公開用の形（余計な情報を混ぜない）
export function publicMember(m) {
  return {
    id: m.id,
    name: m.name,
    icon: m.icon,
    x: m.x,
    y: m.y,
    area: m.area,
    seat: m.seat,
    goal: m.goal,
    mic: m.mic,
    npc: m.npc === true || undefined,
  };
}

// 審査員用デモ部屋に最初からいる架空の参加者
export const DEMO_NPCS = [
  { id: "npc-1", name: "ことり", icon: "/demo-icons/1.svg", seat: "booth-1", goal: "機械翻訳 第8回" },
  { id: "npc-2", name: "たぬきち", icon: "/demo-icons/2.svg", seat: "booth-8", goal: "メディア論 第6回" },
  { id: "npc-3", name: "しろくま", icon: "/demo-icons/3.svg", seat: "study-0-d2", goal: "漫画のネームを描く" },
  { id: "npc-4", name: "うさぎ", icon: "/demo-icons/4.svg", seat: "live-a1", goal: "16時のライブ授業待ち" },
].map((n) => {
  const seat = SEAT_BY_ID.get(n.seat);
  return { ...n, x: seat.x, y: seat.y, area: seat.area, mic: false, npc: true };
});
