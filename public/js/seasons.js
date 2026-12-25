// 季節の飾り。期間中（日本時間の日付）だけ、部屋の絵の上に重ねる。
// 絵は scripts/draw-deco.mjs で生成。
export const SEASONS = [
  { id: "xmas", from: "2026-12-01", until: "2026-12-25", src: "/img/deco/xmas.svg" },
  { id: "newyear", from: "2026-12-26", until: "2027-01-07", src: "/img/deco/newyear.svg" }, // 松の内まで
];

export function activeSeason(today) {
  return SEASONS.find((s) => s.from <= today && today <= s.until) || null;
}
