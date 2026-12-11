// 初めて入る人向けの短い操作案内。画面の一部を光らせながら順番に説明する。

const $ = (sel, root = document) => root.querySelector(sel);
const touch = () => window.matchMedia("(pointer: coarse)").matches;
const phone = () => window.matchMedia("(max-width: 760px)").matches;

function steps() {
  return [
    {
      title: "ようこそ、ゆるまな自習室へ",
      body: "知っている人の気配を感じながら、それぞれ好きなことをする部屋です。使い方を30秒だけ案内しますね。",
    },
    {
      target: "#stage",
      title: "移動する",
      body: touch()
        ? "行きたい場所をタップすると、あなたのアイコンが入口を通って歩いていきます。"
        : "行きたい場所をクリックするか、矢印キーで自由に移動できます。壁は通れないので、各エリアには入口から入ってね。",
    },
    {
      target: ".seat:not(.is-taken)",
      pad: 10,
      title: "ブースや席に座る",
      body: "椅子まで歩くと、そのまま座れます（椅子を押してもOK）。メインは🎧オンデマンド授業エリアの個別ブース。座ると「何を見ますか？」と聞かれます。空欄のままでも大丈夫。立つときは画面下の「席を立つ」から。",
    },
    {
      target: "#me-avatar .avatar-body",
      pad: 14,
      title: "今日やること",
      body: "書いた内容は、アイコンのそばと参加者一覧に出ます。座ったあとも画面下の「目標を変える」から書き直せます。",
    },
    {
      target: phone() ? '#dock [data-dock="people"]' : ".people",
      title: "参加者一覧",
      body: phone()
        ? "下の「👥みんな」で、入室中の人の名前・いるエリア・目標が見渡せます。押すとその人の場所が光ります。「📍じぶん」で自分の場所に戻れます。"
        : "入室中の人が並びます。名前・いるエリア・目標が見渡せます。押すと、その人の場所が光ります。",
    },
    {
      target: phone() ? '#dock [data-dock="schedule"]' : ".board-btn",
      pad: phone() ? 4 : 8,
      title: "ライブ授業の時間割",
      body: "📡ライブ授業エリアの時間割ボードを押すと、1週間の予定が見られます。「見る」を押すと同じ授業を見る人がわかって、始まる10分前にはお知らせが出ます。",
    },
    {
      target: phone() ? '#dock [data-dock="mic"]' : "#chat-toggle",
      pad: 6,
      title: "話したくなったら",
      body: "☕談話室に入ると会話が聞こえます。マイクは自分でオンにしたときだけ使われます。文字なら💬チャットへ。静かに過ごしたいときは閉じたままでOKです。",
    },
  ];
}

export class Tutorial {
  constructor({ onDone }) {
    this.onDone = onDone;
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
    this.el.hidden = false;
    this.go(0);
    $('[data-act="next"]', this.el).focus();
  }

  go(i) {
    if (i >= this.list.length) return this.finish();
    this.i = i;
    const s = this.list[i];
    $(".tutorial-step", this.el).textContent = `${i + 1} / ${this.list.length}`;
    $("#tutorial-title").textContent = s.title;
    $(".tutorial-body", this.el).textContent = s.body;
    $('[data-act="next"]', this.el).textContent = i === this.list.length - 1 ? "はじめる" : "つぎへ";
    $('[data-act="skip"]', this.el).hidden = i === this.list.length - 1;

    const target = s.target && document.querySelector(s.target);
    this.ring.classList.toggle("no-target", !target);
    if (target) {
      target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      const r = target.getBoundingClientRect();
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
