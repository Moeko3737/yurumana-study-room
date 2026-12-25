// アイコンの枠。もらう条件はサーバー（room-core.js）でも同じものを使う。
// 期間つきの枠は「期間中に、1日1分以上座った日」を数える。

export const FRAMES = [
  {
    id: "starter",
    name: "はじめての芽",
    src: "/img/frames/starter.png",
    how: "自習室に入るともらえます",
  },
  {
    id: "christmas",
    name: "クリスマス",
    src: "/img/frames/christmas.png",
    how: "12/14〜12/24 のあいだに3日勉強するともらえます（1日1分以上座った日）",
    window: { from: "2026-12-14", until: "2026-12-24", days: 3 },
  },
  {
    id: "newyear",
    name: "おもちまなもっち",
    src: "/img/frames/newyear.png",
    how: "12/26〜1/7 のあいだに3日勉強するともらえます（1日1分以上座った日）",
    window: { from: "2026-12-26", until: "2027-01-07", days: 3 },
    gift: "まなもっちが、おもちになりました。",
    // 飾りが大きくはみ出す絵なので、画像を大きめに置いて穴の大きさをほかの枠とそろえる
    scale: 1.111,
  },
];

export function frameInfo(id) {
  return FRAMES.find((f) => f.id === id) || null;
}
