// 問い合わせ先（もえこの Slack DM）。押すと Slack アプリで DM を開き、
// アプリが入っていなくて開かなかったときは、ブラウザで Slack のプロフィールを開く。

export const SLACK_DM = {
  team: "T085SRUUM8W", // ワークスペースID（T から始まる）。空にするとブラウザのリンクだけを使う
  user: "U08G31WDFQD",
  web: "https://zen-student.slack.com/team/U08G31WDFQD",
};

export function openSlackDm(e) {
  if (!SLACK_DM.team) return; // ふつうのリンクとして開く
  e.preventDefault();
  let left = false;
  const onHide = () => (left = true);
  window.addEventListener("blur", onHide, { once: true });
  document.addEventListener("visibilitychange", onHide, { once: true });
  location.href = `slack://user?team=${encodeURIComponent(SLACK_DM.team)}&id=${encodeURIComponent(SLACK_DM.user)}`;
  setTimeout(() => {
    window.removeEventListener("blur", onHide);
    document.removeEventListener("visibilitychange", onHide);
    if (!left) window.open(SLACK_DM.web, "_blank", "noopener");
  }, 1500);
}

// data-slack-dm がついたリンクに、まとめてつける
export function wireSlackLinks(root = document) {
  for (const a of root.querySelectorAll("a[data-slack-dm]")) a.addEventListener("click", openSlackDm);
}
