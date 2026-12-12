/**
 * 「一冊の写真集」（shared/volume.ts）の画面の言葉。日本語の本と英語の本（2026-12-12）。
 *
 * 画面の部品（web/components/volume/volume-controller.ts）は、ここから本の言葉の組を引いて描く。
 * 設定に入っている文（紹介・依頼の文・作品の題）は設定から読み、ここには画面の決まった言葉だけを置く。
 * 校正（Gemini）で直すときも、このファイルだけを見ればよいように、言葉を一か所に集める。
 *
 * 英語の言葉は、今までの英語の依頼のページ（web/pages/contact.tsx）と同じ文を使えるところは同じにした。
 * 明朝の字体はサイトに出る字だけに減らしてあるので、日本語の言葉を足したら
 * scripts/fonts/aki-mincho-subset.ts で字が足りているかを確かめる（このファイルも数える）。
 */
import type { VolumeLang } from "./volume-path";

const KANJI_DIGITS = "〇一二三四五六七八九";

function kanjiUnder10000(n: number): string {
  let out = "";
  let rest = n;
  for (const [size, mark] of [
    [1000, "千"],
    [100, "百"],
    [10, "十"],
  ] as const) {
    const digit = Math.floor(rest / size);
    rest %= size;
    if (digit) out += (digit === 1 ? "" : KANJI_DIGITS[digit]) + mark;
  }
  return rest ? out + KANJI_DIGITS[rest] : out;
}

/**
 * 縦組みの中の数（章の番号・目次の枚数）。位取りで読む漢数字にする（「53」→「五十三」、「309」→「三百九」）。
 * 一字ずつの「五三」は年号の書き方で、枚数には使わない（2026-12-11、オーナー「日本語が不自然」）。
 * 横組みの添え書きの数は算用数字のまま（「53枚」）。
 */
export function kanjiNumber(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "";
  const n = Math.floor(value);
  if (n === 0) return "〇";
  const man = Math.floor(n / 10000);
  const rest = n % 10000;
  return (man ? `${kanjiUnder10000(man)}万` : "") + (rest ? kanjiUnder10000(rest) : "");
}

const ROMAN: ReadonlyArray<readonly [number, string]> = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

/** 英語の本の章の番号（日本語の本の漢数字にあたる。「I」「II」「IV」）。0 と負の数・4000 以上は空。 */
export function romanNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  let rest = Math.floor(value);
  if (rest < 1 || rest >= 4000) return "";
  let out = "";
  for (const [size, mark] of ROMAN) {
    while (rest >= size) {
      out += mark;
      rest -= size;
    }
  }
  return out;
}

/** 数に単位を添える（英語は 1 のときだけ単数）。 */
const counted = (singular: string, plural: string) => (n: number) => `${n} ${n === 1 ? singular : plural}`;

export type VolumeCopy = {
  /** この言葉の名前（もう一方の本から、この本へ移るリンクの字）。 */
  selfName: string;
  /* 骨組み */
  homeLabel: string;
  back: string;
  contents: string;
  viewer: string;
  nextPage: string;
  viewTitle: (title: string) => string;
  viewFilm: string;
  see: string;
  close: string;
  cover: string;
  profile: string;
  next: string;
  /* 数 */
  /** 章の番号（縦組みの背と目次）。 */
  chapterNo: (n: number) => string;
  /** 目次の枚数・コマ数（縦組みの日本語は漢数字）。 */
  tocPhotos: (n: number) => string;
  tocFrames: (n: number) => string;
  /** 横組みの添え書きの枚数・コマ数。 */
  photos: (n: number) => string;
  frames: (n: number) => string;
  /** 依頼の流れの段の番号。 */
  stepNo: (n: number) => string;
  /* 写真 */
  sheets: string;
  enlarge: (alt: string) => string;
  enlargePhoto: string;
  enlargeFrame: string;
  loadFailed: string;
  reload: string;
  /* 一枚の画面と Film */
  viewerScroll: string;
  toWhite: string;
  toBlack: string;
  prevPhoto: string;
  nextPhoto: string;
  smaller: string;
  larger: string;
  /* 撮影のご依頼 */
  askThis: string;
  toForm: string;
  examples: string;
  seeAsk: string;
  askByForm: string;
  cases: string;
  rates: string;
  areas: string;
  flow: string;
  faq: string;
  tokyo: string;
  /* 相談のフォーム */
  formTitle: string;
  honeypot: string;
  reference: string;
  remove: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  messageGuide: string;
  send: string;
  sending: string;
  sendAnother: string;
  mailFallback: string;
  mailSend: string;
  /* 下書きの案内（江口さんにだけ見える。英語の本でも日本語のまま） */
  draftNote: string;
  draftClassic: string;
};

/** 下書きの案内は江口さんに宛てた文なので、どちらの本でも日本語で出す（lang="ja"）。 */
const DRAFT_NOTE = "これは下書きです。江口さんにだけ見えていて、公開中のサイトは変わっていません。";
const DRAFT_CLASSIC = "いまのサイトを見る";

const JA: VolumeCopy = {
  selfName: "日本語",
  homeLabel: "表紙と作品",
  back: "戻る",
  contents: "目次",
  viewer: "写真",
  nextPage: "次のページへ",
  viewTitle: (title) => `${title}を見る`,
  viewFilm: "Film を見る",
  see: "見る",
  close: "閉じる",
  cover: "表紙",
  profile: "プロフィール",
  next: "次",
  chapterNo: kanjiNumber,
  // 縦組みの数だけだと頁の番号に見えるので、単位を添える（「五十三枚」）。
  tocPhotos: (n) => `${kanjiNumber(n)}枚`,
  tocFrames: (n) => `${kanjiNumber(n)}コマ`,
  photos: (n) => `${n}枚`,
  frames: (n) => `${n}コマ`,
  stepNo: kanjiNumber,
  sheets: "ベタ焼き",
  enlarge: (alt) => `${alt}（大きく見る）`,
  enlargePhoto: "写真を大きく見る",
  enlargeFrame: "コマを大きく見る",
  loadFailed: "写真を読み込めませんでした。",
  reload: "もう一度読み込む",
  viewerScroll: "写真（左右の矢印キーでめくれます）",
  toWhite: "背景を白に",
  toBlack: "背景を黒に",
  prevPhoto: "前の写真",
  nextPhoto: "次の写真",
  smaller: "小さく",
  larger: "大きく",
  askThis: "この作品を添えて相談する",
  toForm: "相談のフォームへ",
  examples: "作例",
  seeAsk: "作例と料金を見る",
  askByForm: "フォームで相談する",
  cases: "撮影の実例",
  rates: "料金",
  areas: "地域",
  flow: "流れ",
  faq: "よくある質問",
  tokyo: "旅行で東京に来る方へ",
  formTitle: "ご相談",
  honeypot: "この欄は空けておいてください",
  reference: "参考にする作品",
  remove: "外す",
  name: "お名前",
  email: "メールアドレス",
  subject: "ご用件",
  message: "ご相談の内容",
  messageGuide: "用途・希望の時期・場所・参考にしたい作品。決まっていないことは「未定」で大丈夫です。",
  send: "送る",
  sending: "送っています",
  sendAnother: "もう一通送る",
  mailFallback: "うまく送れないときは、メールでも受け付けています。",
  mailSend: "メールで送る",
  draftNote: DRAFT_NOTE,
  draftClassic: DRAFT_CLASSIC,
};

const photographs = counted("photograph", "photographs");
const frames = counted("frame", "frames");

const EN: VolumeCopy = {
  selfName: "English",
  homeLabel: "Cover and works",
  back: "Back",
  contents: "Contents",
  viewer: "Photograph",
  nextPage: "Next page",
  viewTitle: (title) => `View ${title}`,
  viewFilm: "View Film",
  see: "View",
  close: "Close",
  cover: "Cover",
  profile: "About",
  next: "Next",
  chapterNo: romanNumber,
  tocPhotos: photographs,
  tocFrames: frames,
  photos: photographs,
  frames,
  stepNo: (n) => String(n),
  sheets: "Contact sheets",
  enlarge: (alt) => `${alt} (view larger)`,
  enlargePhoto: "View photograph larger",
  enlargeFrame: "View frame larger",
  loadFailed: "Couldn’t load the photographs.",
  reload: "Try again",
  viewerScroll: "Photographs. Use the left and right arrow keys to turn.",
  toWhite: "White background",
  toBlack: "Black background",
  prevPhoto: "Previous photograph",
  nextPhoto: "Next photograph",
  smaller: "Smaller",
  larger: "Larger",
  askThis: "Ask about a shoot like this",
  toForm: "Go to the form",
  examples: "Examples",
  seeAsk: "See examples",
  askByForm: "Send an inquiry",
  cases: "Commissioned work",
  rates: "Rates",
  areas: "Areas",
  flow: "How it works",
  faq: "Questions",
  tokyo: "Visiting Tokyo?",
  formTitle: "Get in touch",
  honeypot: "Leave this field empty",
  reference: "Reference work",
  remove: "Remove",
  name: "Name",
  email: "Email",
  subject: "Subject",
  message: "Message",
  // 今までの英語の依頼のページ（web/pages/contact.tsx）と同じ案内。
  messageGuide:
    "What the photos are for, rough timing, location, and any work of mine you have in mind. “Not decided yet” is a fine answer.",
  send: "Send",
  sending: "Sending…",
  sendAnother: "Send another",
  mailFallback: "Still not going through? Email works too:",
  mailSend: "Send by email",
  draftNote: DRAFT_NOTE,
  draftClassic: DRAFT_CLASSIC,
};

export const VOLUME_COPY: Record<VolumeLang, VolumeCopy> = { ja: JA, en: EN };

/** 本の中身（shared/volume.ts）が使う、設定に無いときの言葉。 */
export const VOLUME_DEFAULTS: Record<
  VolumeLang,
  {
    askTitle: string;
    /** 奥付の依頼の一文（英語の本。日本語の本は設定の homeCtaText）。 */
    askLead: string;
    /** 依頼の頭の文（英語の本で contactIntroEn が空のとき）。 */
    askIntro: string;
    /** フォームの添え書き（英語の本で contactNoteEn が空のとき）。 */
    askNote: string;
    filmOther: string;
    sent: string;
    error: string;
    subjects: string[];
    errors: { name: string; email: string; emailFormat: string; message: string };
  }
> = {
  ja: {
    askTitle: "撮影のご依頼",
    askLead: "",
    askIntro: "",
    askNote: "",
    filmOther: "そのほか",
    sent: "送信しました。",
    error: "送信できませんでした。もう一度お試しください。",
    subjects: ["撮影", "取材", "コラボレーション", "その他"],
    errors: {
      name: "お名前を入力してください。",
      email: "メールアドレスを入力してください。",
      emailFormat: "メールアドレスの形式をご確認ください。",
      message: "ご相談の内容を入力してください。",
    },
  },
  en: {
    askTitle: "Commissions",
    // 今までの英語のプロフィール（web/components/InquiryCta.tsx）と同じ一文。
    askLead: "Portraits, editorial work, and collaborations are welcome.",
    // 今までの英語の依頼のページ（web/pages/contact.tsx）の控えの文と同じ。
    askIntro: "For assignments, interviews, or collaborations, feel free to get in touch.",
    askNote: "You are welcome to write even if the details are still taking shape.",
    filmOther: "Other",
    sent: "Thank you. Your message has been sent.",
    error: "Your message couldn’t be sent. Please try again.",
    subjects: ["Shooting", "Press / Media", "Collaboration", "Other"],
    errors: {
      name: "Please enter your name.",
      email: "Please enter your email address.",
      emailFormat: "Please check the format of your email address.",
      message: "Please enter your message.",
    },
  },
};
