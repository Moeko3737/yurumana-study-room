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
];

export function frameInfo(id) {
  return FRAMES.find((f) => f.id === id) || null;
}
