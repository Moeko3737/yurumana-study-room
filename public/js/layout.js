// 部屋の間取り。サーバーと画面の両方がこのファイルを読み込む。
// 座標は「論理座標」（幅1000×高さ640）。画面側で端末の大きさに合わせて拡大縮小する。
// 背景の絵（public/img/room.svg）もこの間取りから描くので、変えたら `npm run draw` を実行する。

export const ROOM_W = 1000;
export const ROOM_H = 640;

// 入口（初めて入ったときに立つ場所）
export const ENTRANCE = { x: 600, y: 380 };

// door: 通路に面した入口（side と、その辺の上での位置 at）
// label: エリア名の札を置く場所（省略すると左上）
// prompt / placeholder: 席に座るときの質問
export const AREAS = [
  {
    id: "ondemand",
    name: "オンデマンド授業エリア",
    short: "オンデマンド",
    emoji: "🎧",
    rect: { x: 20, y: 20, w: 560, h: 330 },
    door: { side: "right", at: 185, w: 64 },
    label: { x: 36, y: 172 },
    note: "1人ずつの個別ブースで、それぞれ自分の授業を見よう。動画は各自のタブで開いてください。",
    prompt: "このブースで、何を見ますか？",
    placeholder: "例：メディア論 第6回、プロジェクトマネジメント",
  },
  {
    id: "study",
    name: "自習エリア",
    emoji: "📚",
    rect: { x: 620, y: 20, w: 360, h: 300 },
    // 入口は左側、2つの長机のあいだの通路に向けて開く（入ってすぐの所に椅子がない）
    door: { side: "left", at: 170, w: 64 },
    label: { x: 636, y: 6 }, // 机のあいだの通路は「今日やること」が出るので、上の壁の上に
    note: "復習、創作、課題など、好きな作業をどうぞ。",
  },
  {
    id: "lounge",
    name: "談話室",
    emoji: "☕",
    rect: { x: 20, y: 410, w: 380, h: 210 },
    door: { side: "top", at: 210, w: 70 },
    note: "入ると会話が聞こえます。マイクは自分でオンにしたときだけ使われます。",
    prompt: "ここで、何をしますか？",
    placeholder: "例：授業の感想を話したい、休憩中",
  },
  {
    id: "pomodoro",
    name: "ポモドーロエリア",
    emoji: "🍅",
    rect: { x: 430, y: 410, w: 250, h: 210 },
    door: { side: "top", at: 555, w: 64 },
    note: "時計にそろえて、25分集中＋5分休憩をくり返す場所。毎時00分と30分に集中がはじまります。",
  },
  {
    id: "live",
    name: "ライブ授業エリア",
    emoji: "📡",
    rect: { x: 710, y: 410, w: 270, h: 210 },
    door: { side: "top", at: 845, w: 64 },
    note: "ライブ授業は各自の画面で。授業の前に集まったり、終わったあとに話したりする場所です。",
    placeholder: "例：16時からのライブ授業待ち",
  },
];

export const HALLWAY = { id: "hall", name: "通路", emoji: "🚶" };

// 部屋に置く飾りのまなもっち（いまは置いていない。置くときは { src, x, y, h, label } を足す）
export const MASCOTS = [];

// オンデマンドの個別ブース（上下2列×5）
export const BOOTHS = [0, 1, 2, 3, 4].flatMap((i) => {
  const x = 40 + i * 104;
  return [
    { id: `booth-${i + 1}`, no: i + 1, row: "top", x, y: 30, w: 104, h: 115 },
    { id: `booth-${i + 6}`, no: i + 6, row: "bottom", x, y: 225, w: 104, h: 115 },
  ];
});

// 座席。area は座席があるエリアの id。
export const SEATS = [
  // オンデマンド：ブースに1席ずつ（机に向かって座る）
  ...BOOTHS.map((b) => ({
    id: b.id,
    area: "ondemand",
    x: b.x + b.w / 2,
    y: b.row === "top" ? 98 : 272,
    booth: b.no,
  })),
  // 自習エリア：長机2つ（上下に3席ずつ）。机と机のあいだが通路。
  // 向かい合う席は半分ずつ横にずらして、上下の人のアイコンと吹き出しが重ならないようにする
  ...[0, 1].flatMap((t) =>
    [0, 1, 2].flatMap((i) => [
      { id: `study-${t}-u${i}`, area: "study", x: 682 + i * 100, y: t === 0 ? 50 : 208, table: t },
      { id: `study-${t}-d${i}`, area: "study", x: 730 + i * 100, y: t === 0 ? 132 : 288, table: t },
    ])
  ),
  // 談話室：ソファ（上下）
  ...[110, 210, 310].flatMap((x, i) => [
    { id: `lounge-u${i}`, area: "lounge", x, y: 462 },
    { id: `lounge-d${i}`, area: "lounge", x, y: 572 },
  ]),
  // ポモドーロ：丸テーブルを囲む4席
  { id: "pomo-0", area: "pomodoro", x: 497, y: 468 },
  { id: "pomo-1", area: "pomodoro", x: 613, y: 468 },
  { id: "pomo-2", area: "pomodoro", x: 497, y: 565 },
  { id: "pomo-3", area: "pomodoro", x: 613, y: 565 },
  // ライブ授業：テーブルをはさんで3席ずつ
  ...[770, 845, 920].flatMap((x, i) => [
    { id: `live-a${i}`, area: "live", x, y: 478 },
    { id: `live-b${i}`, area: "live", x, y: 568 },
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

// チャットにつけられるリアクション
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🙏", "🌱"];

export const LIMITS = {
  name: 30,
  goal: 40,
  chat: 300,
};
