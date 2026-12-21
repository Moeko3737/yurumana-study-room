// 画面の入口：ログイン・登録・デモ入室・プロフィール。部屋の中の処理は room.js。

import { fileToIcon } from "./image.js";
import { RoomView, applyFrame } from "./room.js";
import { Tutorial } from "./tutorial.js";
import { api, toast } from "./util.js";
import { loadStats, todayBlock, share, saveImage } from "./stats.js";
import { wireSlackLinks } from "./contact.js";

const $ = (sel, root = document) => root.querySelector(sel);

const state = { config: null, me: null, room: null };

async function boot() {
  try {
    const [config, me] = await Promise.all([api("/api/config"), api("/api/me")]);
    state.config = config;
    $("#boot").hidden = true;
    showQueryNotice();
    if (me.user) enterRoom(me.user);
    else if (me.pendingGoogle) showGoogleSignup();
    else showAuth();
  } catch (e) {
    $("#boot").textContent = "ひらけませんでした。通信を確認して、ページを再読み込みしてください。";
  }
}

// ---------- ログイン・登録 ----------

// Google から戻ってきたときなどの、URL についたお知らせ
function showQueryNotice() {
  const q = new URLSearchParams(location.search);
  const notes = {
    "auth=cancel": "Google でのログインをやめました",
    "auth=error": "Google でのログインがうまくいきませんでした。もう一度試してください",
    "auth=banned": "このアカウントは、管理人により利用できなくなっています",
    "google=linked": "✅ Google アカウントをつなぎました。次から「Google アカウントでログイン」で入れます",
    "google=taken": "その Google アカウントは、ほかのアカウントでもう使われています",
  };
  for (const [k, text] of Object.entries(notes)) {
    const [key, val] = k.split("=");
    if (q.get(key) === val) toast(text, 6000);
  }
  if (location.search) history.replaceState(null, "", "/");
}

function showAuth() {
  $("#app").hidden = true;
  $("#auth").hidden = false;
  document.querySelectorAll(".invite").forEach((el) => {
    el.hidden = !state.config.inviteRequired;
    el.querySelector("input").required = state.config.inviteRequired;
  });
  document.querySelectorAll(".google-btn, .google-note").forEach((el) => (el.hidden = !state.config.googleEnabled));
}

function showGoogleSignup() {
  showAuth();
  document.querySelectorAll(".auth .tabs, .auth [data-panel], #demo-btn, .tiny, .google-btn, .google-note").forEach((el) => (el.hidden = true));
  $("#google-form").hidden = false;
}

function setBusy(form, busy) {
  form.querySelectorAll("button, input").forEach((el) => (el.disabled = busy));
}

function initAuth() {
  // タブ切り替え
  document.querySelectorAll(".auth .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".auth .tab").forEach((t) => {
        t.classList.toggle("is-active", t === tab);
        t.setAttribute("aria-selected", String(t === tab));
      });
      document.querySelectorAll(".auth [data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== tab.dataset.tab));
    });
  });

  $("#demo-btn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const { user } = await api("/api/demo", { method: "POST" });
      enterRoom(user);
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  const loginForm = $("#login-form");
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(loginForm);
    const err = $(".form-error", loginForm);
    err.textContent = "";
    setBusy(loginForm, true);
    try {
      const { user } = await api("/api/login", {
        method: "POST",
        body: { loginId: f.get("loginId"), password: f.get("password") },
      });
      loginForm.reset();
      enterRoom(user);
    } catch (e2) {
      err.textContent = e2.message;
    } finally {
      setBusy(loginForm, false);
    }
  });

  const regForm = $("#register-form");
  let iconData = null;
  $('input[name="iconFile"]', regForm).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      iconData = await fileToIcon(file);
      $(".icon-preview", regForm).src = iconData;
    } catch (e2) {
      $(".form-error", regForm).textContent = e2.message;
    }
  });
  regForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(regForm);
    const err = $(".form-error", regForm);
    err.textContent = "";
    if (!iconData) {
      err.textContent = "アイコン画像を選んでください（Slackと同じ画像がおすすめです）";
      return;
    }
    setBusy(regForm, true);
    try {
      const { user } = await api("/api/register", {
        method: "POST",
        body: {
          loginId: f.get("loginId"),
          password: f.get("password"),
          name: f.get("name"),
          inviteCode: f.get("inviteCode") || undefined,
          icon: iconData,
        },
      });
      regForm.reset();
      enterRoom(user);
    } catch (e2) {
      err.textContent = e2.message;
    } finally {
      setBusy(regForm, false);
    }
  });
}

function initGoogleSignup() {
  const form = $("#google-form");
  let iconData = null;
  $('input[name="iconFile"]', form).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      iconData = await fileToIcon(file);
      $(".icon-preview", form).src = iconData;
    } catch (e2) {
      $(".form-error", form).textContent = e2.message;
    }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const err = $(".form-error", form);
    err.textContent = "";
    if (!iconData) {
      err.textContent = "アイコン画像を選んでください（Slackと同じ画像がおすすめです）";
      return;
    }
    setBusy(form, true);
    try {
      const { user } = await api("/api/register/google", {
        method: "POST",
        body: { name: f.get("name"), icon: iconData, inviteCode: f.get("inviteCode") || undefined },
      });
      enterRoom(user);
    } catch (e2) {
      err.textContent = e2.message;
    } finally {
      setBusy(form, false);
    }
  });
}

// ---------- 部屋に入る ----------

function enterRoom(user) {
  state.me = user;
  $("#auth").hidden = true;
  $("#app").hidden = false;
  $("#demo-badge").hidden = !user.isDemo;
  $("#me-btn img").src = user.icon;
  $("#logout-btn .lbl").textContent = user.isDemo ? "見学を終える" : "ログアウト";

  if (state.room) state.room.destroy();
  state.room = new RoomView({
    me: user,
    config: state.config,
    onRemoved: () => location.reload(),
  });

  const tutorial = new Tutorial({
    guest: user.isDemo,
    onDone: () => {
      if (!state.me.tutorialDone) {
        state.me.tutorialDone = true;
        api("/api/me/tutorial", { method: "POST" }).catch(() => {});
      }
    },
  });
  $("#help-btn").onclick = () => tutorial.start();
  $("#feedback-btn").onclick = () => $("#feedback-dialog").showModal();
  // 初めて入る人には案内を出す（部屋の描画が終わってから）
  if (!user.tutorialDone) state.room.ready.then(() => tutorial.start());
}

// ---------- プロフィール ----------

function initProfile() {
  const dialog = $("#me-dialog");
  const form = $("form", dialog);
  const err = $(".form-error", dialog);
  let newIcon = null;

  $("#me-btn").addEventListener("click", () => {
    const me = state.me;
    newIcon = null;
    err.textContent = "";
    dialog.classList.toggle("is-demo", me.isDemo);
    $(".icon-preview", dialog).src = me.icon;
    applyFrame($(".icon-pick .face-wrap", dialog), state.room?.myFrame());
    if (state.room) state.room.renderFramePicker($(".frame-pick", dialog), $(".icon-pick .face-wrap", dialog));
    form.elements.name.value = me.name;
    // ログイン方法
    const method = $(".login-method", dialog);
    method.replaceChildren();
    if (me.google) {
      method.append("✅ Google アカウントでログインできます");
    } else if (state.config.googleEnabled) {
      const a = document.createElement("a");
      a.className = "btn btn-google btn-small";
      a.href = "/api/auth/google/start?mode=link";
      a.textContent = "Google アカウントをつなぐ";
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "つなぐと、次からパスワードなしで入れます。";
      method.append(a, p);
    }
    const del = $('[data-act="delete"]', dialog);
    del.textContent = "アカウントを削除";
    del.dataset.armed = "";
    dialog.showModal();
  });

  $('input[name="iconFile"]', dialog).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      newIcon = await fileToIcon(file);
      $(".icon-preview", dialog).src = newIcon;
    } catch (e2) {
      err.textContent = e2.message;
    }
  });

  // Enter キーで「閉じる」が押されないように、保存として扱う
  form.elements.name.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      save();
    }
  });

  async function save() {
    const body = {};
    const name = form.elements.name.value.trim();
    if (name && name !== state.me.name) body.name = name;
    if (newIcon) body.icon = newIcon;
    if (!Object.keys(body).length) return dialog.close();
    try {
      const { user } = await api("/api/me", { method: "PATCH", body });
      state.me = { ...state.me, ...user };
      $("#me-btn img").src = user.icon;
      state.room?.setMe(state.me);
      dialog.close();
      toast("プロフィールを保存しました");
    } catch (e2) {
      err.textContent = e2.message;
    }
  }

  form.addEventListener("submit", (e) => {
    if (e.submitter?.value === "save") {
      e.preventDefault();
      save();
    }
  });

  $('[data-act="logout"]', dialog).addEventListener("click", async () => {
    await api("/api/logout", { method: "POST" }).catch(() => {});
    location.reload();
  });

  $('[data-act="end-demo"]', dialog).addEventListener("click", async () => {
    await api("/api/me", { method: "DELETE" }).catch(() => {});
    location.reload();
  });

  // 削除は2回押しで確定
  $('[data-act="delete"]', dialog).addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!btn.dataset.armed) {
      btn.dataset.armed = "1";
      btn.textContent = "本当に削除する（元に戻せません）";
      return;
    }
    try {
      await api("/api/me", { method: "DELETE" });
      location.reload();
    } catch (e2) {
      err.textContent = e2.message;
    }
  });
}

// ---------- ログアウト（見学のときは「見学を終える」） ----------

function initLogout() {
  const dialog = $("#logout-dialog");
  $("#logout-btn").addEventListener("click", () => {
    const demo = state.me?.isDemo;
    $(".dialog-title", dialog).textContent = demo ? "見学を終えますか？" : "今日もおつかれさま🌱 ログアウトしますか？";
    // 今日のがんばりを見せて、シェアもできるように
    const summary = $(".day-summary", dialog);
    summary.replaceChildren();
    loadStats()
      .then((stats) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-small btn-ghost";
        btn.textContent = "💬 Slackでシェア";
        btn.onclick = () => share(stats);
        const img = document.createElement("button");
        img.type = "button";
        img.className = "btn btn-small btn-ghost";
        img.textContent = "🖼 画像で保存";
        img.onclick = () => saveImage(stats);
        const row = document.createElement("div");
        row.className = "summary-actions";
        row.append(btn, img);
        summary.replaceChildren(todayBlock(stats), row);
      })
      .catch(() => {});
    $(".hint", dialog).textContent = demo
      ? "見学用の名前とアイコンは消えます。また見学するときは、最初の画面から入り直せます。"
      : state.me?.google
        ? "次も「Google アカウントでログイン」で入れます。"
        : "次に入るときは、ログインIDとパスワードが必要です。";
    $('button[value="ok"]', dialog).textContent = demo ? "見学を終える" : "ログアウトする";
    dialog.returnValue = "";
    dialog.showModal();
  });
  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "ok") return;
    if (state.me?.isDemo) await api("/api/me", { method: "DELETE" }).catch(() => {});
    else await api("/api/logout", { method: "POST" }).catch(() => {});
    location.reload();
  });
}

initAuth();
initGoogleSignup();
initProfile();
initLogout();
wireSlackLinks();
boot();
