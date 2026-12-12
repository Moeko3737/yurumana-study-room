// 季節の飾り。期間中（日本時間の日付）だけ、部屋の絵の上に重ねる。
// 絵は scripts/draw-deco.mjs で生成。
export const SEASONS = [
  { id: "xmas", from: "2026-12-01", until: "2026-12-25", src: "/img/deco/xmas.svg" },
];

export function activeSeason(today) {
  return SEASONS.find((s) => s.from <= today && today <= s.until) || null;
}
