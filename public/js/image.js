// 選んだ画像を、正方形に切り抜いた小さな JPEG（192×192）にする。
// Slack のアイコンをそのまま選んでも、サーバーに送るのは軽い画像だけになる。

const SIZE = 192;

async function loadBitmap(file) {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file);
    } catch {}
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function fileToIcon(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error("画像ファイルを選んでください");
  let bmp;
  try {
    bmp = await loadBitmap(file);
  } catch {
    throw new Error("この画像は読み込めませんでした。PNG か JPEG で試してください");
  }
  const w = bmp.width;
  const h = bmp.height;
  const side = Math.min(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // 透過 PNG の背景を白に
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIZE, SIZE);
  return canvas.toDataURL("image/jpeg", 0.86);
}
