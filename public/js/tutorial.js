// 初めて入る人向けの短い操作案内。画面の一部を光らせながら順番に説明する。

const $ = (sel, root = document) => root.querySelector(sel);
const phone = () => window.matchMedia("(max-width: 760px)").matches;

const WELCOME = {
  mascot: "/img/manamocchi-read.png",
  title: "ようこそ、ゆるまな自習室へ🌱",
  body: "知っている人の気配を感じながら、それぞれ好きなことをする部屋です。使い方を30秒だけ案内しますね。",
};

// PC：クリックと矢印キーで操作。参加者一覧やチャットは画面に出しっぱなし
const PC_STEPS = [
  WELCOME,
  {
    target: "#stage",
    title: "移動する",
    body: "行きたい場所をクリックするか、矢印キーで歩けます。壁は通れないので、各エリアには入口から入ってね。",
  },
  {
    target: ".seat:not(.is-taken)",
    pad: 10,
    title: "ブースや席に座る",
    body: "椅子まで歩くと、そのまま座れます（椅子をクリックしてもOK）。メインは🎧オンデマンド授業エリアの個別ブース。座っているあいだは矢印キーでは動かず、画面下の「席を立つ」で立ちます。",
  },
  {
    target: "#me-avatar .avatar-body",
    pad: 14,
    title: "今日やること",
    body: "座ると「何を見ますか？」「何をしますか？」と聞かれます。書いた内容はアイコンのそばと参加者一覧に出て、ほかの人から📣応援が届くことも。座っていた時間は右上の📊きろくにたまっていきます。",
  },
  {
    target: ".people",
    title: "参加者一覧",
    body: "入室中の人が並びます。名前・いるエリア・目標が見渡せます。押すと、その人の場所が光ります。",
  },
  {
    target: ".board-btn",
    pad: 8,
    title: "ライブ授業の時間割",
    body: "📡ライブ授業エリアの時間割ボードを押すと、1週間の予定が見られます。「見る」で同じ授業を見る人がわかって、始まる10分前にはお知らせが出ます。",
  },
  {
    target: ["#chat-toggle", ".chat"],
    pad: 6,
    title: "話したくなったら",
    body: "☕談話室に入ると会話が聞こえます。マイクは自分でオンにしたときだけ使われます。文字なら右のチャットへ。静かに過ごしたいときは💬で閉じておけます。",
  },
];

// スマホ：タップで操作。よく使うものは下のツールバーにまとめてある
const PHONE_STEPS = [
  WELCOME,
  {
    target: "#stage",
    title: "タップで移動",
    body: "行きたい場所をタップすると、あなたのアイコンが入口を通って歩いていきます。部屋は左右にスクロールして見渡せます。",
  },
  {
    target: ".seat:not(.is-taken)",
    pad: 10,
    title: "椅子をタップして座る",
    body: "椅子をタップすると、歩いていって座ります。メインは🎧オンデマンド授業エリアの個別ブース。座ると「何を見ますか？」と聞かれます（空欄でもOK）。立つときは「席を立つ」から。",
  },
  {
    target: "#dock",
    pad: 2,
    title: "下のボタンで操作",
    body: "よく使うものは画面下に。📍じぶん で自分の場所に戻り、👥みんな で入室中の人と目標が見られます（📣で応援も）。📊きろく には座っていた時間がたまっていきます。",
  },
  {
    target: '#dock [data-dock="mic"]',
    pad: 4,
    title: "談話室で話す",
    body: "☕談話室に入ると会話が聞こえます。話したいときだけ 🎙マイク を押してオンに。外に出ると自動でオフになります。",
  },
  {
    target: ['#dock [data-dock="chat"]', '#dock [data-dock="schedule"]'],
    pad: 4,
    title: "チャットと時間割",
    body: "💬チャットで文字でも話せます。📅時間割ではライブ授業の予定が見られて、「見る」を押すと同じ授業の人がわかります。始まる10分前にはお知らせが出ます。",
  },
];

function steps() {
  return phone() ? PHONE_STEPS : PC_STEPS;
}

// 光らせる場所（複数のときは、まとめて囲む）
function targetRect(target) {
  const sels = Array.isArray(target) ? target : [target];
  const rects = sels
    .map((sel) => document.querySelector(sel))
    .filter((el) => el && el.offsetParent !== null)
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return { left, top, width: right - left, height: bottom - top, el: document.querySelector(sels[0]) };
}

export class Tutorial {
  constructor({ onDone, guest = false }) {
    this.onDone = onDone;
    this.guest = guest;
    this.el = $("#tutorial");
    this.ring = $(".tutorial-ring", this.el);
    this.card = $(".tutorial-card", this.el);
    $('[data-act="next"]', this.el).addEventListener("click", () => this.go(this.i + 1));
    $('[data-act="skip"]', this.el).addEventListener("click", () => this.finish());
    window.addEventListener("resize", () => {
      if (!this.el.hidden) this.go(this.i);
    });
    document.addEventListener("keydown", (e) => {
      if (this.el.hidden) return;
      if (e.key === "Escape") this.finish();
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        this.go(this.i + 1);
      }
    });
  }

  start() {
    this.list = steps();
    if (this.guest) {
      // ゲストは、最後の「話したくなったら」を、ログインの案内に差し替える
      this.list = [
        ...this.list.slice(0, -1),
        {
          target: phone() ? "#dock" : ".chat",
          pad: 4,
          title: "ゲストさんへ",
          body: "ゲストさんは、部屋を歩いたり座ったりして、みんなの様子を見られます。チャット・通話・今日やること・応援は、Google アカウントなどでログインすると使えます。",
        },
      ];
    }
    this.el.hidden = false;
    this.go(0);
    $('[data-act="next"]', this.el).focus();
  }

  go(i) {
    if (i >= this.list.length) return this.finish();
    this.i = i;
    const s = this.list[i];
    $(".tutorial-step", this.el).textContent = `${i + 1} / ${this.list.length}`;
    // 最初と最後はまなもっちが案内
    const mascot = $(".tutorial-mocchi", this.el);
    const src = s.mascot || (i === this.list.length - 1 ? "/img/manamocchi-wave.png" : "");
    mascot.hidden = !src;
    if (src) mascot.src = src;
    $("#tutorial-title").textContent = s.title;
    $(".tutorial-body", this.el).textContent = s.body;
    $('[data-act="next"]', this.el).textContent = i === this.list.length - 1 ? "はじめる" : "つぎへ";
    $('[data-act="skip"]', this.el).hidden = i === this.list.length - 1;

    let r = s.target && targetRect(s.target);
    if (r) {
      r.el?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      r = targetRect(s.target);
    }
    this.ring.classList.toggle("no-target", !r);
    if (r) {
      const pad = s.pad ?? 4;
      Object.assign(this.ring.style, {
        left: `${r.left - pad}px`,
        top: `${r.top - pad}px`,
        width: `${r.width + pad * 2}px`,
        height: `${r.height + pad * 2}px`,
        borderRadius: pad >= 10 ? "50%" : "18px",
      });
      // 光らせる場所が画面の下半分なら、説明カードは上に出す
      this.card.classList.toggle("at-top", r.top + r.height / 2 > window.innerHeight * 0.55);
    } else {
      // 光らせる場所がないときは、画面全体を暗くするだけ
      Object.assign(this.ring.style, {
        left: "50%",
        top: "40%",
        width: "0px",
        height: "0px",
        borderRadius: "50%",
      });
      this.card.classList.remove("at-top");
    }
  }

  finish() {
    this.el.hidden = true;
    this.onDone();
  }
}
