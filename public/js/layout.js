// 部屋の間取り。サーバーと画面の両方がこのファイルを読み込む。
// 座標は「論理座標」（幅1000×高さ640）。画面側で端末の大きさに合わせて拡大縮小する。

export const ROOM_W = 1000;
export const ROOM_H = 640;

// 入口（初めて入ったときに立つ場所）
export const ENTRANCE = { x: 500, y: 350 };

export const AREAS = [
  {
    id: "study",
    name: "自習エリア",
    emoji: "📚",
    rect: { x: 20, y: 20, w: 460, h: 300 },
    note: "復習、創作、課題など、好きな作業をどうぞ。",
  },
  {
    id: "lounge",
    name: "談話室",
    emoji: "☕",
    rect: { x: 520, y: 20, w: 460, h: 250 },
    note: "入ると会話が聞こえます。マイクは自分でオンにしたときだけ使われます。",
  },
  {
    id: "pomodoro",
    name: "ポモドーロエリア",
    emoji: "🍅",
    rect: { x: 20, y: 380, w: 300, h: 240 },
    note: "集中と休憩を区切って作業する場所。タイマーは準備中です。",
  },
  {
    id: "video",
    name: "ビデオ視聴エリア",
    emoji: "🎬",
    rect: { x: 350, y: 380, w: 300, h: 240 },
    note: "オンデマンド動画や授業を見る場所。動画は各自のタブで開いてください。",
  },
  {
    id: "live",
    name: "ライブ授業エリア",
    emoji: "📡",
    rect: { x: 680, y: 310, w: 300, h: 310 },
    note: "ライブ授業を見る人が集まる場所。授業後は談話室でも話せます。",
  },
];

export const HALLWAY = { id: "hall", name: "通路", emoji: "🚶" };

// 座席。area は座席があるエリアの id。
export const SEATS = [
  // 自習エリア：長机2つ（上下に3席ずつ）
  ...[0, 1].flatMap((t) =>
    [130, 250, 370].flatMap((x, i) => [
      { id: `study-${t}-u${i}`, area: "study", x, y: t === 0 ? 70 : 200, table: t },
      { id: `study-${t}-d${i}`, area: "study", x, y: t === 0 ? 150 : 280, table: t },
    ])
  ),
  // 談話室：ソファ（上下）
  ...[620, 750, 880].flatMap((x, i) => [
    { id: `lounge-u${i}`, area: "lounge", x, y: 80 },
    { id: `lounge-d${i}`, area: "lounge", x, y: 215 },
  ]),
  // ポモドーロ：丸テーブルを囲む4席
  { id: "pomo-0", area: "pomodoro", x: 110, y: 470 },
  { id: "pomo-1", area: "pomodoro", x: 230, y: 470 },
  { id: "pomo-2", area: "pomodoro", x: 110, y: 570 },
  { id: "pomo-3", area: "pomodoro", x: 230, y: 570 },
  // ビデオ視聴：スクリーン前に4席
  ...[410, 470, 530, 590].map((x, i) => ({ id: `video-${i}`, area: "video", x, y: 540 })),
  // ライブ授業：2列×3席
  ...[750, 830, 910].flatMap((x, i) => [
    { id: `live-a${i}`, area: "live", x, y: 460 },
    { id: `live-b${i}`, area: "live", x, y: 560 },
  ]),
];

export const SEAT_BY_ID = new Map(SEATS.map((s) => [s.id, s]));

export function areaAt(x, y) {
  for (const a of AREAS) {
    const r = a.rect;
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return a.id;
  }
  return HALLWAY.id;
}

export function areaInfo(id) {
  return AREAS.find((a) => a.id === id) || HALLWAY;
}

// アイコンが部屋からはみ出さないように、端から少し内側に収める
const MARGIN = 24;
export function clampPos(x, y) {
  const nx = Math.min(ROOM_W - MARGIN, Math.max(MARGIN, Number(x)));
  const ny = Math.min(ROOM_H - MARGIN, Math.max(MARGIN, Number(y)));
  return { x: Math.round(nx), y: Math.round(ny) };
}

// チャットのチャンネル（全体＋エリアごと）
export const CHANNELS = ["all", ...AREAS.map((a) => a.id)];

export const LIMITS = {
  name: 30,
  goal: 40,
  chat: 300,
};
