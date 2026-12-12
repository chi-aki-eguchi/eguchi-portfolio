/**
 * 新しい形「一冊の写真集」の画面と動き（2026-12-11）。試作 scratch/site-next-20261209/app.js を、
 * 本番の写真と住所で動くように移した。中身の組み立ては shared/volume.ts、骨組みは web/pages/volume.tsx。
 *
 * 合言葉：現れるときは現像、選んだら大きくなる。写真には色・ぼかし・ずらしを掛けない。
 * 位置を毎コマ動かすのはブラウザのスクロールと CSS（Web Animations）に任せ、スクリプトが毎コマ変えるのは
 * 濃さだけにする（現像の WebGL は、現れるあいだだけ紙から写真への濃さを描く）。動きの決まりはルートの CLAUDE.md。
 *
 * - 住所は今までのサイトと同じ（`/`・`/info`・`/series/:slug`・`/work/:slug`・`/exhibition/:slug`・`/film`）。
 *   本の中のリンクは React の navigate で移り、移った先を route() で開く。目次は `#mokuji`。
 * - 英語の本（2026-12-12）は同じ住所の頭に `/en`（プロフィールは `/en/about`）。言葉は本（book.lang）が持ち、
 *   画面の言葉は shared/volume-copy.ts から引く。帯と目次の「English」「日本語」で、同じ頁の別の言葉の本へ移る。
 * - 表紙（ホーム）は開いたまま、作品と Film はその上に重ねる。戻ると見開きの位置へ戻る。
 * - 一枚の画面は履歴を1つ積む（スマホの「戻る」で閉じる）。
 */
import { buildFailoverMailto } from "../../../shared/contact-failover";
import { contactReferenceValue, workPublicUrl, workSlugFromSearch } from "../../../shared/contact-reference";
import { filmLargeUrl, filmThumbUrl, fittedMediumEdge } from "../../../shared/film";
import { fittedThumbWidth } from "../../../shared/thumb-fit";
import { NOWRAP_MAX as JA_NOWRAP_MAX, NUMBER as JA_NUMBER, jaPhrases } from "../JaPhrases";
import {
  inquiryErrors,
  isLatinTitle,
  volumePathFor,
  volumeRoute,
  type VolumeAsk,
  type VolumeAskForm,
  type VolumeBook,
  type VolumeChapter,
  type VolumeLang,
  type VolumePhoto,
} from "../../../shared/volume";
import { VOLUME_COPY, VOLUME_DEFAULTS, type VolumeCopy } from "../../../shared/volume-copy";

/** state は履歴に残す印（`voIn`：本の中から移ってきた。「戻る」で履歴を一つ戻ればよい）。 */
export type VolumeNavigate = (path: string, options?: { replace?: boolean; state?: { voIn: 1 } | null }) => void;

export type VolumeDeps = {
  /** 住所を移る（wouter の navigate）。 */
  navigate: VolumeNavigate;
  /** 作品の写真を、作品の中の並びで取り寄せる。 */
  photosOf: (chapter: VolumeChapter) => Promise<VolumePhoto[]>;
  /** 相談のフォームを送る（今までの Contact と同じ送り先へ）。送れたら true。 */
  sendInquiry: (endpoint: string, body: FormData) => Promise<boolean>;
  /** 計測の合図（今までの Contact と同じ名前）。 */
  track?: (name: "contact_submit_start" | "contact_submit_success") => void;
};

export type VolumeController = {
  route: (path: string) => void;
  destroy: () => void;
};

const EASE = "cubic-bezier(.3,.12,.22,1)";
const FLY = "cubic-bezier(.32,.06,.14,1)";
const MOBILE_MAX = 760;
const PAPER = [250 / 255, 249 / 255, 246 / 255];
const NIGHT = [19 / 255, 19 / 255, 18 / 255];

const dprNow = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));
/** 表紙の現像を最後まで見せたか（このページを開いているあいだ）。ほかのページから戻ってきたときは繰り返さない。 */
let openingSeen = false;
/**
 * 言葉を切り替えたときに、どこを見ていたか（2026-12-12）。切り替えると本を組み直して始め直すので
 * （web/pages/volume.tsx が新しい言葉の本で startVolume を呼び直す）、新しい言葉の本は同じ所から開く：
 * 表紙と見開きは同じ見開き、作品と Film は同じ送り位置（撮影のご依頼で相談のフォームを見ていたらフォーム）、
 * Film の大きさと地の色もそのまま。表紙と頭の写真の現像は繰り返さない。
 */
type LangHandoff = {
  view: "home" | "work" | "film";
  section: number;
  top: number;
  form: boolean;
  filmSize: number;
  filmDark: boolean;
};
let langHandoff: LangHandoff | null = null;
const isMobile = () => window.innerWidth < MOBILE_MAX;

/** 大きく出す画像。作り置き（長辺1920px）を、描く大きさの段に縮めて頼む（shared/film.ts と同じ段）。 */
export function volumeLargeUrl(photo: VolumePhoto, cssLongEdge: number): string {
  return filmLargeUrl(photo, fittedMediumEdge(cssLongEdge, dprNow()), photo.w >= photo.h);
}

/** 一覧の小さい画像。作り置き（長辺640px）を、枠の幅の段に縮めて頼む（shared/thumb-fit.ts）。 */
export function volumeThumbUrl(photo: VolumePhoto, cssWidth: number): string {
  return filmThumbUrl(photo, fittedThumbWidth(cssWidth, dprNow()));
}

/** 表紙の写真を描く長辺（volume.css の .vo-cover .vo-lead と同じ式）。先に読み始めるときにも同じ住所になる。 */
export function volumeLeadLongEdge(photo: VolumePhoto): number {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ratio = photo.w / photo.h;
  const inset = Math.min(64, Math.max(20, vw * 0.052));
  const width = vw < MOBILE_MAX ? Math.min(vw - inset * 1.6 - 44, 0.68 * vh * ratio) : Math.min(0.78 * vh * ratio, 0.56 * vw);
  return Math.max(width, width / ratio);
}

export function volumeLeadUrl(book: VolumeBook): string | null {
  return book.lead ? volumeLargeUrl(book.lead, volumeLeadLongEdge(book.lead)) : null;
}

const esc = (value: string) =>
  String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
/**
 * 日本語の文を、文節の切れ目でだけ折る（2026-12-11）。公開サイトの JaPhrases.tsx と同じ組み方を、文字列の HTML で作る
 * （BudouX の文節のあいだに <wbr>、包む .ja-phrases が keep-all、短い文節と桁区切りの数字は折らない箱）。
 * スマホの奥付で「ご相談く／ださい」「撮って／いる。」と語の途中で折れていた。
 * かなを含む行だけ分ける（奥付の中国語の紹介文に、日本語の区切りを当てない）。改行は行ごとに分けて残す。
 */
const KANA = /[\u3040-\u30ff]/;
function phrased(text: string): string {
  if (text.includes("\n")) return text.split("\n").map(phrased).join("\n");
  if (!KANA.test(text)) return esc(text);
  const phrases = jaPhrases(text);
  if (phrases.length < 2) return esc(text);
  const box = (part: string) => `<span class="ja-phrase">${esc(part)}</span>`;
  const body = phrases
    .map((phrase, i) => {
      const inner = phrase.length <= JA_NOWRAP_MAX ? box(phrase) : phrase.split(JA_NUMBER).map((part, j) => (j % 2 ? box(part) : esc(part))).join("");
      return `${i ? "<wbr>" : ""}${inner}`;
    })
    .join("");
  return `<span class="ja-phrases">${body}</span>`;
}
/**
 * 題の欧字（2026-12-12）。「Still,life京都」のように和文に欧字が混ざる題では、欧字にも和文の広い字間（.34em）が
 * 掛かり、「S t i l l ,」とばらけて見えた（全部欧字の「Ishigaki Island」は欧文の字体で詰めて組んでいる）。
 * 欧字の連なりだけを .vo-lat で包み、全部欧字の題（.is-latin）と同じ字体・字間にそろえる。数字だけの連なりは包まない。
 */
const LATIN_RUN = /[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?/g;
function titled(title: string): string {
  if (isLatinTitle(title)) return esc(title);
  let out = "";
  let at = 0;
  for (const m of title.matchAll(LATIN_RUN)) {
    if (!/[A-Za-z]/.test(m[0])) continue;
    const end = m.index + m[0].length;
    out += `${esc(title.slice(at, m.index))}<span class="vo-lat${end < title.length ? " is-before" : ""}">${esc(m[0])}</span>`;
    at = end;
  }
  return out + esc(title.slice(at));
}
const ratio = (photo: { w: number; h: number }) => (photo.w / photo.h).toFixed(4);

/** 漢字・かな（英語の本の中の、日本語の題・催しの名前・詩）。 */
const CJK_TEXT = /[\p{Script=Han}\u3040-\u30ff]/u;
const CJK_RUN = /[\p{Script=Han}\u3040-\u30ff\u3000-\u303f\uff01-\uff60]+/gu;
/** 英語の本の中で、漢字・かなを含む言葉の要素に付ける日本語の印（読み上げを日本語の声にする）。 */
const jaMark = (value: string, lang: VolumeLang) => (lang === "en" && CJK_TEXT.test(value) ? ' lang="ja"' : "");
/** 英語の本の添え書き（「日藝祭, 1–3 November 2026」）の中の、漢字・かなの連なりだけに日本語の印を付ける。 */
function mixed(value: string, lang: VolumeLang): string {
  if (lang !== "en") return esc(value);
  let out = "";
  let at = 0;
  for (const m of value.matchAll(CJK_RUN)) {
    out += `${esc(value.slice(at, m.index))}<span lang="ja">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + esc(value.slice(at));
}
/**
 * 添え書きの一行（副題・期間・枚数）。日本語の本は全角の空白で、英語の本は中黒でつなぐ。中黒は読み上げないので、
 * 前後に空白を置く（空白が無いと「2024–2025」と「53 photographs」が一続きに読まれた）。
 */
function metaLine(meta: readonly string[], lang: VolumeLang): string {
  if (lang !== "en") return meta.map(esc).join("　");
  return meta.map((m) => mixed(m, lang)).join(' <span class="vo-sep" aria-hidden="true">·</span> ');
}

/** 相談のフォーム。欄・確かめ・送り先は今までの Contact（web/pages/contact.tsx）と同じ。言葉は本の言葉にする。 */
function askFormHtml(form: VolumeAskForm, copy: VolumeCopy): string {
  const field = (id: string, label: string, control: string, guide = "") =>
    `<div class="vo-a-f"><label for="vo-a-${id}">${label}</label>${guide}${control}<span class="vo-a-e" id="vo-a-${id}-e"></span></div>`;
  // 日本語の本の「English inquiries welcome.」は、英語の本の相談のフォームへ（本の中で移る）。
  return `<section class="vo-a-form" id="vo-form" aria-labelledby="vo-form-h"><h2 id="vo-form-h">${esc(copy.formTitle)}</h2>
${form.note ? `<p class="vo-a-note">${phrased(form.note)}</p>` : ""}${form.english ? `<p class="vo-a-en" lang="en"><a href="${volumePathFor("/contact", "en")}#form" hreflang="en">${esc(form.english)}</a></p>` : ""}
<form class="vo-a-fm" novalidate>
<div class="vo-a-hp" aria-hidden="true"><label>${esc(copy.honeypot)}<input name="_gotcha" tabindex="-1" autocomplete="off"></label></div>
<div class="vo-a-ref" hidden><span>${esc(copy.reference)}</span><b></b><button type="button" class="vo-a-ref-x">${esc(copy.remove)}</button><input type="hidden" name="reference" disabled></div>
${field("name", esc(copy.name), `<input id="vo-a-name" name="name" autocomplete="name" aria-describedby="vo-a-name-e">`)}
${field("email", esc(copy.email), `<input id="vo-a-email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" aria-describedby="vo-a-email-e">`)}
<fieldset class="vo-a-f vo-a-sub"><legend>${esc(copy.subject)}</legend><div>${form.subjects
    .map((subject, i) => `<label><input type="radio" name="subject" value="${esc(subject)}"${i ? "" : " checked"}><span>${esc(subject)}</span></label>`)
    .join("")}</div></fieldset>
${field(
    "message",
    esc(copy.message),
    `<textarea id="vo-a-message" name="message" rows="7" aria-describedby="vo-a-message-g vo-a-message-e"></textarea>`,
    `<span class="vo-a-g" id="vo-a-message-g">${phrased(copy.messageGuide)}</span>`,
  )}
<div class="vo-a-send"><button type="submit">${esc(copy.send)}</button></div>
<div class="vo-a-status" role="status" aria-live="polite"></div>
</form>
<div class="vo-a-done" tabindex="-1" hidden><p>${phrased(form.sent)}</p><button type="button" class="vo-a-again">${esc(copy.sendAnother)}</button></div></section>`;
}

/**
 * 東京の撮影プラン（`/tokyo`）の三つの言葉の頁。日本語の本は今までの順（台湾から来る方の繁體中文が先）、
 * 英語の本は英語の頁を先に置く。
 */
const TOKYO_PAGES: ReadonlyArray<{ href: string; lang: "zh-Hant" | "en" | "ja"; label: string }> = [
  { href: "/tokyo", lang: "zh-Hant", label: "東京旅拍" },
  { href: "/tokyo/en", lang: "en", label: "Portrait sessions in Tokyo" },
  { href: "/tokyo/ja", lang: "ja", label: "東京での撮影" },
];

/** 撮影のご依頼の頁の、作例のあとに続く所（撮影の実例・料金・地域・流れ・よくある質問・相談・旅行の方へ）。 */
function askSectionsHtml(ask: VolumeAsk, copy: VolumeCopy, lang: VolumeLang): string {
  const cases = ask.cases.length
    ? `<p class="vo-a-cases"><span>${esc(copy.cases)}</span>${ask.cases
        .map(
          (c) =>
            `<a href="${esc(c.path)}"${isLatinTitle(c.title) ? ' class="is-latin"' : ""}><span${jaMark(c.title, lang)}>${titled(c.title)}</span><small>${esc(copy.photos(c.count))}</small></a>`,
        )
        .join("")}</p>`
    : "";
  const plans = ask.plans
    .map(
      (plan) =>
        `<div class="vo-a-plan"><p class="vo-a-pt"><b>${esc(plan.title)}</b><span>${esc(plan.price)}</span></p>${
          plan.points.length ? `<p class="vo-a-pp">${plan.points.map((point) => `<span>${esc(point)}</span>`).join("")}</p>` : ""
        }${plan.description ? `<p>${phrased(plan.description)}</p>` : ""}${plan.note ? `<p class="vo-a-pn">${phrased(plan.note)}</p>` : ""}</div>`,
    )
    .join("");
  const flow = ask.flow.length
    ? `<ol class="vo-a-flow">${ask.flow.map((step, i) => `<li><span class="vo-a-n">${esc(copy.stepNo(i + 1))}</span>${phrased(step)}</li>`).join("")}</ol>`
    : ask.flowText
      ? `<p>${phrased(ask.flowText)}</p>`
      : "";
  const facts = (
    [
      [copy.rates, plans],
      [copy.areas, ask.areas ? `<p>${phrased(ask.areas)}</p>` : ""],
      [copy.flow, flow],
    ] as const
  ).filter(([, body]) => body);
  const faq = ask.faq.length
    ? `<section class="vo-a-faq" aria-labelledby="vo-a-faq-h"><h2 id="vo-a-faq-h">${esc(copy.faq)}</h2>${ask.faq
        .map((item) => `<details><summary>${phrased(item.q)}</summary><p>${phrased(item.a)}</p></details>`)
        .join("")}</section>`
    : "";
  const pages = lang === "en" ? [...TOKYO_PAGES.filter((page) => page.lang === "en"), ...TOKYO_PAGES.filter((page) => page.lang !== "en")] : TOKYO_PAGES;
  const tokyo = ask.tokyo
    ? `<div class="vo-a-tokyo"><p>${phrased(copy.tokyo)}</p><p>${pages
        .map((page) => `<a href="${page.href}" hreflang="${page.lang}" data-vo-native${page.lang === lang ? "" : ` lang="${page.lang}"`}>${esc(page.label)}</a>`)
        .join("")}</p></div>`
    : "";
  return `<div class="vo-a">${cases}${facts.length ? `<dl class="vo-a-facts">${facts.map(([term, body]) => `<div><dt>${esc(term)}</dt><dd>${body}</dd></div>`).join("")}</dl>` : ""}${faq}${ask.form ? askFormHtml(ask.form, copy) : ""}${tokyo}</div>`;
}
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html != null) node.innerHTML = html;
  return node;
}

/* ── 現像の進み方。暗いところが始めからすぐ浮かび、明るいところはゆっくり追いつく（2026-12-10、オーナー「何も無い画面がちょっと長い」） ── */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 22; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-5) break;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}
const devCurve = bezier(0.2, 0.3, 0.25, 1);
const VS =
  "attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = a_pos; gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0); v_uv.y = 1.0 - v_uv.y; }";
// 紙の上では暗いところから、夜の地では明るいところから現れる。縁にだけ細かな粒が立つ（現像液の中の像）。
const FS = `precision highp float;
varying vec2 v_uv; uniform sampler2D u_img; uniform float u_p, u_t, u_seed, u_dir; uniform vec3 u_paper; uniform vec2 u_res;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main(){
  vec3 c = texture2D(u_img, v_uv).rgb;
  float L = dot(c, vec3(0.299, 0.587, 0.114));
  float n = fbm(v_uv * vec2(u_res.x / u_res.y, 1.0) * 3.2 + u_seed);
  float key = clamp(mix(L, 1.0 - L, u_dir) * 0.78 + n * 0.22, 0.0, 1.0);
  const float R = 0.42;
  float a = clamp((u_p * (1.0 + R) - key) / R, 0.0, 1.0);
  a = a * a * (3.0 - 2.0 * a);
  float edge = a * (1.0 - a) * 4.0;
  float g = hash(floor(gl_FragCoord.xy / 1.5) + floor(u_t * 24.0)) - 0.5;
  a = clamp(a + g * 0.18 * edge, 0.0, 1.0);
  gl_FragColor = vec4(mix(u_paper, c, a), 1.0);
}`;

/** fit：縦横の比が分からない写真（奥付のプロフィールの写真）。届いたら、その比に枠を合わせる。 */
type Plate = { photo: VolumePhoto; long?: () => number; fit?: boolean };

type ViewerState = {
  open: boolean;
  busy: boolean;
  list: VolumePhoto[];
  i: number;
  imgs: Map<number, HTMLImageElement>;
  tileOf: ((index: number) => HTMLImageElement | null) | null;
  pushed: boolean;
  go: (delta: number) => void;
};

export function startVolume(
  root: HTMLElement,
  book: VolumeBook,
  deps: VolumeDeps,
  initialPath: string,
): VolumeController {
  let destroyed = false;
  const offs: Array<() => void> = [];
  const listen = (
    target: EventTarget,
    type: string,
    fn: (event: Event) => void,
    options?: AddEventListenerOptions | boolean,
  ) => {
    target.addEventListener(type, fn, options);
    offs.push(() => target.removeEventListener(type, fn, options));
  };
  const observers: Array<IntersectionObserver> = [];
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const html = document.documentElement;
  html.classList.add("vo-on");
  const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const themeBefore = themeMeta?.content ?? null;

  const lang = book.lang;
  const copy = VOLUME_COPY[lang];
  const en = lang === "en";
  const paths = book.paths;
  /** もう一方の言葉の本。リンクの字はその言葉で書く（日本語の本に「English」、英語の本に「日本語」）。 */
  const other: VolumeLang = en ? "ja" : "en";
  /**
   * 同じ頁の、もう一方の言葉の本の住所。添えた参考作品（`?work=`）は持っていき、下書きの印（`?design=`）は
   * 持っていかない（印はこの窓のあいだ残っている。web/lib/volume-preview.ts）。
   */
  const langHref = (path: string) => {
    const query = new URLSearchParams(window.location.search);
    query.delete("design");
    const rest = query.toString();
    return volumePathFor(path, other) + (rest ? `?${rest}` : "");
  };
  const langLink = (cls: string) =>
    book.bilingual
      ? `<a class="${cls}" href="${esc(langHref(initialPath))}" hreflang="${other}" lang="${other}" data-vo-lang>${esc(VOLUME_COPY[other].selfName)}</a>`
      : "";
  /** 本の名前（英語の本は英語の名前を主に、日本語の名前を添える）。 */
  const mainName = en ? book.nameEn || book.name : book.name;
  const subName = en ? (book.nameEn ? book.name : "") : book.nameEn;
  const subNameLang = en ? ' lang="ja"' : ' lang="en"';

  root.classList.add("vo");
  root.classList.toggle("is-en", en);
  root.lang = lang;
  root.innerHTML = `<div class="vo-ground" aria-hidden="true"></div>
<main class="vo-screen vo-home" tabindex="-1" aria-label="${esc(copy.homeLabel)}"></main>
<div class="vo-screen vo-work is-off" tabindex="-1" hidden></div>
<div class="vo-screen vo-film is-off" tabindex="-1" hidden></div>
<header class="vo-band"><a class="vo-name" href="${esc(paths.home)}">${esc(mainName)}</a><a class="vo-back" href="${esc(paths.home)}" data-vo-back hidden>${esc(copy.back)}</a><span class="vo-here" aria-live="polite"></span><span class="vo-band-r">${langLink("vo-lang")}<a class="vo-menu" href="#mokuji">${esc(copy.contents)}</a></span></header>
<ol class="vo-marks" aria-hidden="true"></ol>
<nav class="vo-toc" hidden aria-label="${esc(copy.contents)}"></nav>
<div class="vo-viewer" hidden role="dialog" aria-modal="true" aria-label="${esc(copy.viewer)}"></div>`;
  const $ = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = root) =>
    scope.querySelector(selector) as T;
  const $$ = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = root) =>
    [...scope.querySelectorAll(selector)] as T[];
  const home = $(".vo-home");
  const workPg = $(".vo-work");
  const filmPg = $(".vo-film");
  const band = $(".vo-band");
  const marks = $(".vo-marks");
  const toc = $(".vo-toc");
  const viewer = $(".vo-viewer");

  /* ── 画像 ── */
  const ready = new Set<string>();
  const load = (url: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.decoding = "async";
      im.onload = () => {
        const done = () => {
          ready.add(url);
          resolve(im);
        };
        if (im.decode) im.decode().then(done, done);
        else done();
      };
      im.onerror = () => reject(new Error(url));
      im.src = url;
    });
  const plates = new WeakMap<Element, Plate>();
  const tiles = new WeakMap<Element, VolumePhoto>();
  const plateUrl = (plate: HTMLElement) => {
    const info = plates.get(plate);
    if (!info) return "";
    if (info.long) return volumeLargeUrl(info.photo, info.long());
    const rect = plate.getBoundingClientRect();
    const long = Math.max(rect.width, rect.height) || Math.max(window.innerWidth, window.innerHeight) * 0.8;
    return volumeLargeUrl(info.photo, long);
  };
  const plateHtml = (photo: VolumePhoto, cls = "vo-plate") =>
    `<div class="${cls}" style="--r:${ratio(photo)}"><img alt="${esc(photo.alt)}" width="${photo.w}" height="${photo.h}" decoding="async"></div>`;
  const registerPlate = (plate: Element | null, photo: VolumePhoto | null, long?: () => number) => {
    if (plate && photo) plates.set(plate, { photo, long });
  };
  /** 比の分からない写真が届いたら、枠をその比にする（切り取らない）。 */
  const fitPlate = (plate: HTMLElement, im: HTMLImageElement) => {
    const info = plates.get(plate);
    if (!info?.fit || !im.naturalWidth || !im.naturalHeight) return;
    info.photo.w = im.naturalWidth;
    info.photo.h = im.naturalHeight;
    plate.style.setProperty("--r", ratio(info.photo));
  };
  /** プロフィールの写真が読めなかったら、枠ごと外して文だけの奥付にする（壊れた画像の枠を見せない）。 */
  const dropPortrait = (plate: HTMLElement) => {
    const fig = plate.closest<HTMLElement>(".vo-portrait");
    fig?.closest(".vo-colophon")?.classList.remove("has-portrait");
    fig?.remove();
  };

  /* ── 現像（WebGL） ── */
  function settle(plate: HTMLElement) {
    const img = $<HTMLImageElement>("img", plate);
    if (img && !img.getAttribute("src")) {
      img.src = plateUrl(plate);
      if (plates.get(plate)?.fit) img.decode().then(() => fitPlate(plate, img), () => dropPortrait(plate));
    }
    plate.dataset.state = "1";
    plate.classList.add("is-done");
  }

  async function develop(plate: HTMLElement, ms: number, dark: boolean): Promise<void> {
    if (plate.dataset.state) return;
    plate.dataset.state = "1";
    const img = $<HTMLImageElement>("img", plate);
    if (!img) return;
    img.src = plateUrl(plate);
    const ok = await img.decode().then(
      () => true,
      () => false,
    );
    if (destroyed) return;
    if (ok) fitPlate(plate, img);
    else if (plates.get(plate)?.fit) return dropPortrait(plate);
    const rect = plate.getBoundingClientRect();
    if (!ok || reduce || rect.width < 2 || plate.classList.contains("is-done")) {
      plate.classList.add("is-done");
      return;
    }
    const fade = () =>
      img
        .animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms * 0.6, easing: EASE, fill: "forwards" })
        .finished.then(() => plate.classList.add("is-done"));
    const canvas = document.createElement("canvas");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(2, Math.round(rect.width * dpr));
    canvas.height = Math.max(2, Math.round(rect.height * dpr));
    const opts = { alpha: false, antialias: false, premultipliedAlpha: false };
    const g = (canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts)) as
      | WebGL2RenderingContext
      | WebGLRenderingContext
      | null;
    if (!g) {
      await fade();
      return;
    }
    try {
      const gl2 = typeof WebGL2RenderingContext !== "undefined" && g instanceof WebGL2RenderingContext;
      const shader = (type: number, source: string) => {
        const s = g.createShader(type);
        if (!s) throw new Error("shader");
        g.shaderSource(s, source);
        g.compileShader(s);
        if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? "compile");
        return s;
      };
      const program = g.createProgram();
      if (!program) throw new Error("program");
      g.attachShader(program, shader(g.VERTEX_SHADER, VS));
      g.attachShader(program, shader(g.FRAGMENT_SHADER, FS));
      g.linkProgram(program);
      if (!g.getProgramParameter(program, g.LINK_STATUS)) throw new Error("link");
      g.useProgram(program);
      const u = (name: string) => g.getUniformLocation(program, name);
      g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), g.STATIC_DRAW);
      const loc = g.getAttribLocation(program, "a_pos");
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
      g.bindTexture(g.TEXTURE_2D, g.createTexture());
      let source: TexImageSource = img;
      if (!gl2) {
        // WebGL1 は2の累乗の大きさでないと縮小の段（mipmap）が作れない。
        const pot = (n: number) => Math.min(2048, 2 ** Math.round(Math.log2(n)));
        const c = document.createElement("canvas");
        c.width = pot(img.naturalWidth);
        c.height = pot(img.naturalHeight);
        c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
        source = c;
      }
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
      g.generateMipmap(g.TEXTURE_2D);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.viewport(0, 0, canvas.width, canvas.height);
      g.uniform3fv(u("u_paper"), dark ? NIGHT : PAPER);
      g.uniform2f(u("u_res"), canvas.width, canvas.height);
      g.uniform1f(u("u_seed"), Math.random() * 40);
      g.uniform1f(u("u_dir"), dark ? 1 : 0);
      const up = u("u_p");
      const ut = u("u_t");
      g.uniform1f(up, 0);
      g.uniform1f(ut, 0);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      plate.appendChild(canvas);
      const t0 = performance.now();
      await new Promise<void>((done) => {
        const step = (now: number) => {
          if (destroyed) return done();
          const x = plate.classList.contains("is-done") ? 1 : Math.min(1, (now - t0) / ms);
          g.uniform1f(up, devCurve(x));
          g.uniform1f(ut, (now - t0) / 1000);
          g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
          if (x < 1) requestAnimationFrame(step);
          else done();
        };
        requestAnimationFrame(step);
      });
      plate.classList.add("is-done");
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          canvas.remove();
          g.getExtension("WEBGL_lose_context")?.loseContext();
        }),
      );
    } catch {
      canvas.remove();
      await fade();
    }
  }

  /* 文字を一字ずつ */
  function chars(node: HTMLElement) {
    const text = node.textContent ?? "";
    node.setAttribute("aria-label", text);
    node.textContent = "";
    node.classList.add("vo-chars");
    for (const ch of text) {
      const span = el("span");
      span.setAttribute("aria-hidden", "true");
      span.textContent = ch;
      node.appendChild(span);
    }
    return [...node.children] as HTMLElement[];
  }
  const showChars = (spans: HTMLElement[], delay: number, step: number, duration: number) =>
    spans.forEach((span, i) =>
      span.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: delay + i * step,
        duration,
        easing: EASE,
        fill: "both",
      }),
    );

  /* 選んだ写真が、その場所から大きくなる（戻るときは逆）。大きいほうの大きさで描いて、変形だけで動かす。 */
  type Box = { left: number; top: number; width: number; height: number };
  async function flyer(url: string, a: Box, b: Box) {
    const base = a.width >= b.width ? a : b;
    const f = el("img", "vo-fly");
    f.alt = "";
    f.src = url;
    try {
      await f.decode();
    } catch {
      // 読めなくても動かす（その場合は今の絵のまま）
    }
    f.style.width = `${base.width}px`;
    f.style.height = `${base.height}px`;
    const t = (r: Box) =>
      `translate(${r.left}px,${r.top}px) scale(${r.width / base.width},${r.height / base.height})`;
    f.style.transform = t(a);
    root.appendChild(f);
    return {
      f,
      go: (ms: number) =>
        f.animate([{ transform: t(a) }, { transform: t(b) }], { duration: ms, easing: FLY, fill: "forwards" })
          .finished,
    };
  }
  /** 動かす絵：行き先の大きさの画像が届いていればそれ、無ければ今見えている絵。 */
  const best = (photo: VolumePhoto, node: HTMLImageElement, to: Box) => {
    const url = volumeLargeUrl(photo, Math.max(to.width, to.height));
    return ready.has(url) ? url : node.currentSrc || node.src;
  };
  const onScreen = (r: DOMRect) => r.width > 2 && r.bottom > 0 && r.top < window.innerHeight;

  /* ── 一覧のコマ：近づいたら、枠の大きさに合う画像を読む ── */
  function tileUrl(tile: HTMLElement, photo: VolumePhoto) {
    const rect = tile.getBoundingClientRect();
    const width = rect.width || 160;
    const long = Math.max(rect.width, rect.height);
    // 作り置きの小さい画像（長辺640px）で足りない大きな枠だけ、大きい画像にする。
    if (long * dprNow() > 640 * 1.15) return volumeLargeUrl(photo, long);
    return volumeThumbUrl(photo, width);
  }
  /**
   * 写真ごとに、もう届いている画像と、それで足りる枠の大きさ（画素）。Film の「大きく／小さく」で組み直しても、
   * 届いている絵をすぐ置き、足りないときだけ鮮明な画像を読み終えてから替える（2026-12-11、押すとコマが一度
   * ぜんぶ消えて出直していた）。
   */
  const tileHave = new Map<number, { url: string; px: number }>();
  const tileNeed = (tile: HTMLElement) => {
    const rect = tile.getBoundingClientRect();
    return Math.max(rect.width, rect.height) * dprNow();
  };
  /** 届いている絵があれば、フェードせずにすぐ置く。 */
  function placeTile(tile: HTMLElement): HTMLImageElement | null {
    const have = tiles.get(tile) ? tileHave.get(tiles.get(tile)!.id) : undefined;
    const now = tile.firstChild as HTMLImageElement | null;
    if (now || !have) return now;
    const im = el("img");
    im.alt = "";
    im.decoding = "async";
    im.src = have.url;
    im.classList.add("is-in");
    tile.appendChild(im);
    return im;
  }
  function fillTile(tile: HTMLElement, soon: boolean) {
    const photo = tiles.get(tile);
    if (!photo) return;
    const need = tileNeed(tile);
    const have = tileHave.get(photo.id);
    const url = tileUrl(tile, photo);
    const im = placeTile(tile);
    if (have && (have.url === url || have.px >= need)) return;
    const done = () => {
      const now = tileHave.get(photo.id);
      if (!now || now.px < need) tileHave.set(photo.id, { url, px: need });
    };
    if (!im) {
      const first = el("img");
      first.alt = "";
      first.decoding = "async";
      if (!soon) first.setAttribute("fetchpriority", "low");
      first.addEventListener(
        "load",
        () => {
          first.classList.add("is-in");
          done();
        },
        { once: true },
      );
      first.src = url;
      tile.appendChild(first);
      return;
    }
    // 今の絵を置いたまま、鮮明な画像を読み終えてから替える（消えて出直さない）。
    const next = new Image();
    next.decoding = "async";
    if (!soon) next.setAttribute("fetchpriority", "low");
    next.onload = () => {
      const swap = () => {
        if (im.isConnected) im.src = url;
        done();
      };
      next.decode().then(swap, swap);
    };
    next.src = url;
  }
  function watchTiles(scope: HTMLElement, screen: HTMLElement, selector: string) {
    const io = new IntersectionObserver(
      (entries) => {
        // 見えているコマから先に頼む。その先（少し下・上）の分は、見えている分のあとで、低い順位で。
        const gap = (r: DOMRectReadOnly) => (r.bottom < 0 ? -r.bottom : r.top > window.innerHeight ? r.top - window.innerHeight : 0);
        const near = entries.filter((entry) => entry.isIntersecting);
        near.sort((a, b) => gap(a.boundingClientRect) - gap(b.boundingClientRect));
        for (const entry of near) {
          io.unobserve(entry.target);
          fillTile(entry.target as HTMLElement, gap(entry.boundingClientRect) === 0);
        }
      },
      { root: screen, rootMargin: "900px 0px" },
    );
    observers.push(io);
    $$(selector, scope).forEach((tile) => {
      // 届いている絵はすぐ置く（見張りの知らせは次のコマになるので、そのあいだ空の枠を見せない）。
      placeTile(tile);
      io.observe(tile);
    });
    return io;
  }
  /** 押す前に、大きな一枚の画像を読み始めておく。 */
  const warm = (event: Event) => {
    const tile = (event.target as Element).closest?.("[data-vo-tile]");
    const photo = tile ? tiles.get(tile) : undefined;
    if (photo) load(volumeLargeUrl(photo, Math.max(fit(photo).width, fit(photo).height))).catch(() => {});
  };

  /* ── 表紙と見開き ── */
  let sections: HTMLElement[] = [];
  let current = 0;
  let view: "home" | "work" | "film" = "home";
  let shown = "home";
  let curWork: VolumeChapter | null = null;
  let flyFrom: HTMLImageElement | null = null;
  let filmDark = true;
  /** 言葉を切り替えて始め直したときの、作品・Film の送り位置（始めるところで langHandoff から受け取る）。 */
  let resume: LangHandoff | null = null;
  /**
   * 作品と Film の頁で、送った向きを読む起点（いちばん最近の送り位置）。下へ送ると帯が隠れ、上へ戻すと出る。
   * プログラムで送り位置を変えたとき（言葉を切り替えて同じ所から開く、相談のフォームへ送る、作品の頭へ戻す）は、
   * 着いた所を起点にする。起点が前のまま（はじめは 0）だと、次の小さな送りを「下へ大きく送った」と読み、
   * 言葉を切り替えた1秒ほどあとに帯が消えていた（2026-12-12、本番で確かめて見つけた）。
   */
  const lastTop = new WeakMap<HTMLElement, number>();
  function settleBand(pg: HTMLElement) {
    lastTop.set(pg, pg.scrollTop);
  }
  const filmAll = book.film.flatMap((section) => section.frames);

  function ground() {
    const dark =
      view === "home"
        ? !!sections[current]?.dataset.dark
        : view === "work"
          ? !!curWork?.dark
          : filmDark;
    root.classList.toggle("is-dark", dark);
    html.classList.toggle("vo-dark", dark);
    if (themeMeta) themeMeta.content = dark ? "#131312" : "#faf9f6";
  }
  function setView(next: "home" | "work" | "film") {
    view = next;
    root.dataset.view = next;
    band.classList.remove("is-away");
    // 作品と Film のページでは、帯の左を「戻る」にする（名前を押すと戻る、では分からない。2026-12-11、オーナー「もっと直感的に」）。
    $(".vo-name", band).hidden = next !== "home";
    $(".vo-back", band).hidden = next === "home";
    const here = $(".vo-here", band);
    here.textContent = next === "work" && curWork ? curWork.title : next === "film" ? "Film" : "";
    if (jaMark(here.textContent, lang)) here.lang = "ja";
    else here.removeAttribute("lang");
    ground();
    syncInert();
  }
  /** 見えていない画面と、目次・一枚の画面の下になった画面には、キーボードと読み上げで入らない。 */
  function syncInert() {
    const over = V.open || tocOpen;
    home.inert = over || view !== "home";
    workPg.inert = over || view !== "work";
    filmPg.inert = over || view !== "film";
    band.inert = over;
    toc.inert = V.open;
  }

  function buildHome() {
    const lead = book.lead;
    const cover = el("section", "vo-sec vo-cover");
    cover.innerHTML = `${lead ? `<figure class="vo-lead" style="--r:${ratio(lead)}">${plateHtml(lead)}</figure>` : ""}
<div class="vo-colo"><h1 class="vo-nm">${esc(mainName)}</h1>${subName ? `<p class="vo-en"${subNameLang}>${esc(subName)}</p>` : ""}</div><button type="button" class="vo-hint" aria-label="${esc(copy.nextPage)}"></button>`;
    if (lead) registerPlate($(".vo-plate", cover), lead, () => volumeLeadLongEdge(lead));
    home.appendChild(cover);
    book.chapters.forEach((chapter, i) => {
      const s = el("section", `vo-sec vo-spread${i % 2 ? " is-alt" : ""}`);
      if (chapter.dark) s.dataset.dark = "1";
      s.dataset.path = chapter.path;
      const latin = isLatinTitle(chapter.title) ? " is-latin" : "";
      s.innerHTML = `${chapter.cover ? `<a class="vo-fig" href="${esc(chapter.path)}" style="--r:${ratio(chapter.cover)}" aria-label="${esc(copy.viewTitle(chapter.title))}">${plateHtml(chapter.cover)}</a>` : ""}
<div class="vo-spine"><span class="vo-no">${esc(copy.chapterNo(i + 1))}</span><span class="vo-rule"></span><h2 class="vo-ttl${latin}"${jaMark(chapter.title, lang)}>${titled(chapter.title)}</h2></div>
<p class="vo-meta">${chapter.meta.map((m) => `<span>${mixed(m, lang)}</span>`).join("")}<a class="vo-go" href="${esc(chapter.path)}" tabindex="-1" aria-hidden="true">${esc(copy.see)}</a></p>`;
      registerPlate($(".vo-plate", s), chapter.cover);
      home.appendChild(s);
    });
    if (filmAll.length) {
      const fs = el("section", `vo-sec vo-spread vo-film-sp${book.chapters.length % 2 ? " is-alt" : ""}`);
      fs.dataset.dark = "1";
      fs.innerHTML = `<a class="vo-fig vo-sheet" href="${esc(paths.film)}" aria-label="${esc(copy.viewFilm)}"></a>
<div class="vo-spine"><span class="vo-no">${esc(copy.chapterNo(book.chapters.length + 1))}</span><span class="vo-rule"></span><h2 class="vo-ttl is-latin">Film</h2></div>
<p class="vo-meta"><span>${esc(copy.sheets)}</span><span>${esc(copy.frames(filmAll.length))}</span><a class="vo-go" href="${esc(paths.film)}" tabindex="-1" aria-hidden="true">${esc(copy.see)}</a></p>`;
      home.appendChild(fs);
    }
    // 撮影のご依頼：Film のあと・奥付の前の見開き。作品の章と同じ形で、番号は付けない（作品ではないので目次の数に入れない）。
    const ask = book.ask;
    if (ask) {
      const before = book.chapters.length + (filmAll.length ? 1 : 0);
      const s = el("section", `vo-sec vo-spread vo-ask-sp${before % 2 ? " is-alt" : ""}`);
      s.dataset.path = ask.path;
      const latin = isLatinTitle(ask.title) ? " is-latin" : "";
      s.innerHTML = `${ask.cover ? `<a class="vo-fig" href="${esc(ask.path)}" style="--r:${ratio(ask.cover)}" aria-label="${esc(copy.viewTitle(ask.title))}">${plateHtml(ask.cover)}</a>` : ""}
<div class="vo-spine"><span class="vo-rule"></span><h2 class="vo-ttl${latin}">${esc(ask.title)}</h2></div>
<p class="vo-meta">${ask.meta.map((m) => `<span>${mixed(m, lang)}</span>`).join("")}<a class="vo-go" href="${esc(ask.path)}" tabindex="-1" aria-hidden="true">${esc(copy.see)}</a></p>`;
      registerPlate($(".vo-plate", s), ask.cover);
      home.appendChild(s);
    }
    const P = book.profile;
    const colo = el("section", "vo-sec vo-colophon");
    colo.dataset.info = "1";
    // 奥付の写真（プロフィールの写真。公開サイトの Info と同じ物、2026-12-12）。縦横の比は設定に無いので、
    // 5:4 で場所を取り、届いたらその比に合わせる（切り取らない）。
    const portrait: VolumePhoto | null = P.photo
      ? { id: 0, w: 5, h: 4, url: P.photo, thumbUrl: null, mediumUrl: null, rotationDeg: null, alt: mainName }
      : null;
    if (portrait) colo.classList.add("has-portrait");
    // 紹介の文は言葉ごとの段（2026-12-12）。本の言葉の段のあとに、ほかの言葉の段（繁體中文など）を少し離して置く。
    const bio = P.blocks
      .map(
        (block) =>
          `<p class="vo-bio${block.lang === lang ? "" : " is-alt"}"${block.lang === lang ? "" : ` lang="${block.lang}"`}>${block.lines
            .map((line) => `<span class="vo-line">${phrased(line)}</span>`)
            .join("")}</p>`,
      )
      .join("");
    colo.innerHTML = `${portrait ? `<figure class="vo-portrait">${plateHtml(portrait)}</figure>` : ""}<div class="vo-colo-text"><h2>${esc(mainName)}${subName ? `<small${subNameLang}>${esc(subName)}</small>` : ""}</h2>
${bio ? `<div class="vo-bios">${bio}</div>` : ""}
${P.links.length ? `<p class="vo-links">${P.links.map((l) => `<a href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("")}</p>` : ""}
<div class="vo-ask"><b>${esc(P.askTitle)}</b>${P.ask.length ? `<p>${P.ask.map((line) => `<span class="vo-line">${phrased(line)}</span>`).join("")}</p>` : ""}${
      ask
        ? `<p class="vo-ask-go"><a href="${esc(ask.path)}">${esc(copy.seeAsk)}</a>${ask.form ? `<a href="${esc(ask.path)}#form">${esc(copy.askByForm)}</a>` : ""}</p>`
        : `<p><a href="${esc(P.askHref)}">${esc(copy.askByForm)}</a></p>`
    }</div>
<p class="vo-note"${en ? ' lang="ja"' : ""}>${phrased(copy.draftNote)}<a href="${en ? "/en/about" : "/"}?design=classic" data-vo-native>${esc(copy.draftClassic)}</a></p></div>`;
    if (portrait) plates.set($(".vo-plate", colo), { photo: portrait, fit: true });
    home.appendChild(colo);
    sections = $$<HTMLElement>(".vo-sec", home);
    marks.innerHTML = sections.map(() => "<li></li>").join("");
    // 画面の半分より多くを占めた見開きに入る。奥付のように画面より長い頁も、占める高さで数える。
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const height = entry.rootBounds?.height || window.innerHeight;
          if (entry.isIntersecting && entry.intersectionRect.height >= height * 0.55)
            enter(sections.indexOf(entry.target as HTMLElement));
        }
      },
      { root: home, threshold: [0, 0.25, 0.5, 0.55, 0.75, 1] },
    );
    observers.push(io);
    sections.forEach((s) => io.observe(s));
  }

  function enter(i: number) {
    if (i < 0) return;
    current = i;
    if (view === "home") ground();
    $$("li", marks).forEach((li, k) => li.classList.toggle("is-on", k === i));
    const s = sections[i];
    if (!s || !i || s.classList.contains("is-on")) return;
    const plate = $(".vo-plate", s);
    if (plate) void develop(plate, 1400, !!s.dataset.dark);
    if (s.classList.contains("vo-film-sp")) fillSheet(s);
    ahead(i);
    setTimeout(() => s.classList.add("is-on"), plate ? 650 : 100);
  }

  /* 次の見開き2つの写真を先に読んでおく（送ったときに紙のまま待たせない）。表紙の写真が出たあとだけ。 */
  const fetched = new Set<string>();
  function ahead(i: number) {
    if (!root.classList.contains("is-ready")) return;
    for (const s of sections.slice(i + 1, i + 3)) {
      const plate = $(".vo-plate", s);
      if (!plate) continue;
      const url = plateUrl(plate);
      if (!url || fetched.has(url)) continue;
      fetched.add(url);
      load(url).then((im) => fitPlate(plate, im), () => {});
    }
  }

  /* Film の見開きは、一枚ではなく小さなベタ焼き。コマが順に現れる。 */
  function fillSheet(s: HTMLElement) {
    const fig = $(".vo-sheet", s);
    if (!fig || fig.dataset.done) return;
    fig.dataset.done = "1";
    const n = Math.min(isMobile() ? 24 : 40, filmAll.length);
    const pick: VolumePhoto[] = [];
    for (let i = 0; i < n; i++) pick.push(filmAll[Math.floor((i * filmAll.length) / n)]!);
    const cell = (fig.getBoundingClientRect().width || window.innerWidth) / (isMobile() ? 4 : 8);
    fig.innerHTML = pick.map((p) => `<span><img alt="" decoding="async" src="${esc(volumeThumbUrl(p, cell))}"></span>`).join("");
    $$("img", fig).forEach((im, i) =>
      im.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 150 + i * 45, duration: 700, easing: EASE, fill: "both" }),
    );
  }

  async function opening(skip: boolean) {
    const cover = sections[0];
    if (!cover) return;
    const plate = $(".vo-plate", cover);
    const subEl = $(".vo-en", cover);
    const spans = chars($(".vo-nm", cover));
    if (reduce || skip || openingSeen || !plate) {
      if (plate) settle(plate);
      spans.forEach((span) => (span.style.opacity = "1"));
      if (subEl) subEl.style.opacity = "1";
      root.classList.add("is-ready");
      return;
    }
    // 写真は届きしだい現像する（字体を待たない）。名前は写真がほぼ出てから、字体が届いていれば明朝で出す。
    // 見せてから名乗る：写真が届くまでは名前も出さない（回線が遅くても、名前だけが先に浮かばないように）。
    const img = $<HTMLImageElement>("img", plate);
    if (img) {
      img.src = plateUrl(plate);
      await img.decode().catch(() => {});
    }
    if (destroyed) return;
    const DEV = 2200;
    const developing = develop(plate, DEV, false);
    const fonts = Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), wait(1200)]);
    void Promise.all([fonts, wait(DEV * 0.7)]).then(() => {
      if (destroyed) return;
      showChars(spans, 0, 150, 900);
      subEl?.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 650, duration: 1000, easing: EASE, fill: "forwards" });
    });
    await developing;
    await wait(500);
    if (destroyed) return;
    root.classList.add("is-ready");
    openingSeen = true;
  }

  /* ── 目次（日本語の本は縦組み、英語の本は横組み） ── */
  let tocOpen = false;
  let tocPushed = false;
  function buildToc() {
    const rows = book.chapters.map((chapter, i) => ({
      href: chapter.path,
      no: copy.chapterNo(i + 1),
      title: chapter.title,
      count: copy.tocPhotos(chapter.count),
      photo: chapter.cover,
    }));
    if (filmAll.length)
      rows.push({ href: paths.film, no: copy.chapterNo(book.chapters.length + 1), title: "Film", count: copy.tocFrames(filmAll.length), photo: null });
    toc.innerHTML = `<button type="button" class="vo-close">${esc(copy.close)}</button><div class="vo-peek" aria-hidden="true"></div>
<div class="vo-cols"><h2>${esc(copy.contents)}</h2><ol>${rows
      .map(
        (r, n) =>
          `<li style="--n:${n}"><a href="${esc(r.href)}" data-peek="${n}"><span class="vo-no">${esc(r.no)}</span><span class="vo-tt${isLatinTitle(r.title) ? " is-latin" : ""}"${jaMark(r.title, lang)}>${titled(r.title)}</span><span class="vo-dots"></span><span class="vo-ct">${esc(r.count)}</span></a></li>`,
      )
      .join("")}</ol></div>
<div class="vo-more"><a href="${esc(paths.home)}">${esc(copy.cover)}</a><a href="${esc(paths.info)}">${esc(copy.profile)}</a>${book.ask ? `<a href="${esc(book.ask.path)}">${esc(book.ask.title)}</a>` : `<a href="${esc(paths.info)}">${esc(VOLUME_DEFAULTS[lang].askTitle)}</a>`}${langLink("vo-lang")}</div>`;
    listen($(".vo-close", toc), "click", leaveToc);
    const peek = $(".vo-peek", toc);
    const shownPeek = new Map<number, HTMLImageElement>();
    listen(toc, "pointerover", (event) => {
      const a = (event.target as Element).closest?.("li a") as HTMLElement | null;
      if (!a || isMobile()) return;
      const n = Number(a.dataset.peek);
      const photo = rows[n]?.photo;
      if (!photo) return;
      if (!shownPeek.has(n)) {
        const im = el("img");
        im.alt = "";
        im.decoding = "async";
        im.src = volumeLargeUrl(photo, window.innerHeight * 0.62);
        peek.appendChild(im);
        shownPeek.set(n, im);
      }
      requestAnimationFrame(() => {
        for (const [key, im] of shownPeek) im.classList.toggle("is-on", key === n);
      });
    });
  }
  function leaveToc() {
    if (tocPushed) {
      tocPushed = false;
      history.back();
      return;
    }
    history.replaceState(history.state, "", window.location.pathname + window.location.search);
    void closeToc();
  }
  async function openToc() {
    if (tocOpen) return;
    tocOpen = true;
    toc.hidden = false;
    band.classList.add("is-away");
    syncInert();
    await frame();
    await frame();
    if (tocOpen) toc.classList.add("is-on");
    $<HTMLButtonElement>(".vo-close", toc)?.focus({ preventScroll: true });
  }
  async function closeToc() {
    if (!tocOpen) return;
    tocOpen = false;
    tocPushed = false;
    const hadFocus = toc.contains(document.activeElement);
    toc.classList.remove("is-on");
    band.classList.remove("is-away");
    syncInert();
    // 目次の中にいた注目は、開いた「目次」へ戻す（キーボードで閉じても迷わない）。
    if (hadFocus) $(".vo-menu", band).focus({ preventScroll: true });
    await wait(480);
    if (!tocOpen) toc.hidden = true;
  }

  /* ── 作品のページ：少ないときは一枚ずつ大きく、多いときは行に組む ── */
  function layoutRows(box: HTMLElement, photos: VolumePhoto[]) {
    const m = isMobile();
    const n = photos.length;
    const pat: Array<number | "F" | "L" | "R"> =
      n <= 8
        ? m
          ? ["F", "L", "F", "R"]
          : ["F"]
        : n <= 24
          ? m
            ? ["F", 2, "L", 3, 2, "R", 2]
            : [3, "F", 2, 4, "F", 3, 2]
          : m
            ? [3, 2, 3, "F", 2, 3, 3, "L", 3, 2, 3, "R"]
            : [4, 3, 5, "F", 3, 4, 2, 4, 3];
    box.classList.toggle("is-few", n <= 8);
    let i = 0;
    let k = 0;
    let idx = 1;
    while (i < n) {
      let kind = pat[k++ % pat.length]!;
      let c = typeof kind === "number" ? Math.min(kind, n - i) : 1;
      if (typeof kind === "number" && n - i - c === 1) c += 1;
      if (typeof kind === "number" && c === 1) kind = "F";
      const row = el(
        "div",
        `vo-row${kind === "F" ? " is-full" : kind === "L" ? " is-solo" : kind === "R" ? " is-solo is-r" : ""}`,
      );
      for (let j = 0; j < c; j++) {
        const photo = photos[i++]!;
        const t = el("button", "vo-t");
        t.type = "button";
        t.style.setProperty("--r", ratio(photo));
        t.dataset.i = String(idx++);
        t.dataset.voTile = "";
        t.setAttribute("aria-label", photo.alt ? copy.enlarge(photo.alt) : copy.enlargePhoto);
        tiles.set(t, photo);
        row.appendChild(t);
      }
      box.appendChild(row);
    }
  }

  let workList: VolumePhoto[] = [];
  let workTiles: IntersectionObserver | null = null;
  /** 本の順で次に読む所（章 → Film → 撮影のご依頼 → 奥付）。 */
  function nextAfter(chapter: VolumeChapter | "film"): { href: string; title: string } {
    const ask = book.ask;
    if (chapter !== "film" && chapter.kind === "ask") return { href: paths.info, title: copy.profile };
    if (chapter !== "film") {
      const next = book.chapters[book.chapters.indexOf(chapter) + 1];
      if (next) return { href: next.path, title: next.title };
      if (filmAll.length) return { href: paths.film, title: "Film" };
    }
    return ask ? { href: ask.path, title: ask.title } : { href: paths.info, title: copy.profile };
  }
  function buildWork(chapter: VolumeChapter) {
    const index = book.chapters.indexOf(chapter);
    const isAsk = chapter.kind === "ask";
    const c = chapter.cover;
    const latin = isLatinTitle(chapter.title) ? " is-latin" : "";
    const mark = jaMark(chapter.title, lang);
    const next = nextAfter(chapter);
    // 依頼で撮った作品（仕事）の頁から、その作品を添えて相談できる（今までの作品ページの「この作品について相談する」と同じ）。
    const askThis =
      chapter.kind === "work" && book.ask?.form
        ? `<p class="vo-w-ask"><a href="${esc(book.ask.path)}?work=${encodeURIComponent(chapter.slug)}">${esc(copy.askThis)}</a></p>`
        : "";
    // 撮影のご依頼の頁は長いので、頭から相談のフォームへ一押しで行ける。
    const toForm = isAsk && book.ask?.form ? `<p class="vo-w-ask"><a href="#vo-form" data-vo-jump>${esc(copy.toForm)}</a></p>` : "";
    // 英語の本の中の日本語の詩・言葉（展示の文など）は、日本語の組み方のまま（lang="ja"）。
    workPg.innerHTML = `<div class="vo-inner"><div class="vo-w-top">${c ? plateHtml(c) : ""}
<div class="vo-spine">${index >= 0 ? `<span class="vo-no">${esc(copy.chapterNo(index + 1))}</span>` : ""}<span class="vo-rule"></span><h2 class="vo-ttl${latin}"${mark}>${titled(chapter.title)}</h2></div>
<div class="vo-w-head"><h1 class="${latin.trim()}"${mark}>${titled(chapter.title)}</h1><p>${metaLine(chapter.meta, lang)}</p>${chapter.text ? `<div class="vo-w-text"${jaMark(chapter.text, lang)}>${phrased(chapter.text)}</div>` : ""}${askThis}${toForm}</div></div>
${isAsk && chapter.count > 0 ? `<h2 class="vo-a-ex">${esc(copy.examples)}<small>${esc(copy.photos(chapter.count))}</small></h2>` : ""}<div class="vo-rows" aria-busy="true"></div>
${isAsk && book.ask ? askSectionsHtml(book.ask, copy, lang) : ""}
<div class="vo-w-end"><a class="vo-back" href="${esc(paths.home)}" data-vo-back>${esc(copy.back)}</a><a class="vo-next" href="${esc(next.href)}"><small>${esc(copy.next)}</small><b${jaMark(next.title, lang)}>${titled(next.title)}</b></a></div></div>`;
    const plate = $(".vo-w-top .vo-plate", workPg);
    registerPlate(plate, c);
    return plate;
  }
  function fillWorkRows(chapter: VolumeChapter, photos: VolumePhoto[]) {
    if (curWork !== chapter || destroyed) return;
    const c = chapter.cover;
    const coverIndex = c ? photos.findIndex((p) => p.id === c.id) : -1;
    workList = coverIndex >= 0 ? [photos[coverIndex]!, ...photos.filter((_, i) => i !== coverIndex)] : c ? [c, ...photos] : photos;
    const rows = $(".vo-rows", workPg);
    if (!rows) return;
    rows.innerHTML = "";
    rows.removeAttribute("aria-busy");
    layoutRows(rows, workList.slice(1));
    workTiles?.disconnect();
    workTiles = watchTiles(rows, workPg, "[data-vo-tile]");
  }
  const workTileOf = (n: number) =>
    n === 0 ? $<HTMLImageElement>(".vo-w-top .vo-plate img", workPg) : $<HTMLImageElement>(`.vo-t[data-i="${n}"] img`, workPg);

  async function openWork(chapter: VolumeChapter) {
    const from =
      flyFrom &&
      flyFrom.isConnected &&
      view === "home" &&
      (flyFrom.closest(".vo-spread") as HTMLElement | null)?.dataset.path === chapter.path &&
      onScreen(flyFrom.getBoundingClientRect())
        ? flyFrom
        : null;
    flyFrom = null;
    // 言葉を切り替えて開き直したときは、頭の写真を現像し直さず、見ていた送り位置へ戻す（langHandoff）。
    const back = resume?.view === "work" ? resume : null;
    resume = null;
    const key = `w-${chapter.path}`;
    shown = key;
    if (view === "work" && !reduce) {
      const inner = $(".vo-inner", workPg);
      if (inner) inner.style.opacity = "0";
      await wait(420);
    }
    if (shown !== key || destroyed) return;
    curWork = chapter;
    workList = chapter.cover ? [chapter.cover] : [];
    const plate = buildWork(chapter);
    workPg.hidden = false;
    workPg.scrollTop = 0;
    settleBand(workPg);
    workPg.classList.remove("is-off");
    filmPg.classList.add("is-off");
    const photos = chapter.photos ? Promise.resolve(chapter.photos) : deps.photosOf(chapter);
    photos.then(
      (list) => {
        fillWorkRows(chapter, list);
        if (!back || curWork !== chapter || destroyed) return;
        // 写真の並びが決まってから送る（並ぶ前は頁が短い）。言葉で頁の長さが変わる撮影のご依頼は、
        // 相談のフォームを見ていたならフォームへ。
        if (back.form && $("#vo-form", workPg)) showForm(false);
        else {
          workPg.scrollTop = back.top;
          settleBand(workPg);
        }
      },
      () => {
        const rows = $(".vo-rows", workPg);
        if (rows && curWork === chapter) {
          rows.removeAttribute("aria-busy");
          rows.innerHTML = `<p class="vo-w-error" role="alert">${esc(copy.loadFailed)}<a href="${esc(chapter.path)}" data-vo-native>${esc(copy.reload)}</a></p>`;
        }
      },
    );
    if (from && plate && chapter.cover) {
      workPg.classList.add("is-pre");
      setView("work");
      settle(plate);
      await frame();
      const a = from.getBoundingClientRect();
      const b = plate.getBoundingClientRect();
      const fl = await flyer(best(chapter.cover, from, b), a, b);
      from.style.visibility = "hidden";
      home.classList.add("is-off");
      await fl.go(680);
      workPg.classList.remove("is-pre");
      await frame();
      await frame();
      fl.f.remove();
      from.style.visibility = "";
    } else {
      home.classList.add("is-off");
      setView("work");
      await frame();
      if (plate && back) settle(plate);
      else if (plate) void develop(plate, 1300, chapter.dark);
    }
    if (shown !== key || destroyed) return;
    if (chapter.kind === "ask") {
      applyReference();
      // 奥付の「フォームで相談する」（/contact#form）から来たときは、相談のフォームから見せる。
      if (window.location.hash === "#form") {
        jumpToForm(false);
        return;
      }
    }
    workPg.focus({ preventScroll: true });
  }

  /* ── 撮影のご依頼：相談のフォーム（欄・確かめ・送り先・計測は今までの Contact と同じ） ── */
  /** 作品の頁の「この作品を添えて相談する」（/contact?work=…）から来たら、その作品を参考作品として添える。 */
  function applyReference() {
    const form = book.ask?.form;
    const box = $(".vo-a-ref", workPg);
    if (!form || !box) return;
    const slug = workSlugFromSearch(window.location.search);
    const work = slug ? book.chapters.find((chapter) => chapter.kind === "work" && chapter.slug === slug) : undefined;
    const input = $<HTMLInputElement>('input[name="reference"]', box);
    box.hidden = !work;
    input.disabled = !work;
    if (!work) return;
    $("b", box).textContent = work.title;
    input.value = contactReferenceValue(work.title, workPublicUrl(form.siteUrl || undefined, window.location.origin, work.slug));
  }
  /**
   * 相談のフォームの頭（「ご相談」）を、上の帯のすぐ下へ送る。帯が出ていても、帯の字が見出しや文に重ならない
   * （帯の高さぶん空けると、帯の下にはよくある質問との間の余白だけが来る）。
   */
  function showForm(smooth: boolean) {
    const section = $("#vo-form", workPg);
    if (!section) return;
    const top = section.getBoundingClientRect().top - workPg.getBoundingClientRect().top + workPg.scrollTop - band.offsetHeight - 8;
    const glide = smooth && !reduce;
    workPg.scrollTo({ top: Math.max(0, top), behavior: glide ? "smooth" : "auto" });
    // すぐ着く送り（言葉を切り替えて開き直したときなど）は、着いた所を帯の起点に。なめらかに送るときは、
    // 人が下へ送ったのと同じく、送る向きで帯が隠れる。
    if (!glide) settleBand(workPg);
  }
  /** 相談のフォームへ送る。読み上げとキーボードの注目は、フォームの見出しへ。 */
  function jumpToForm(smooth: boolean) {
    showForm(smooth);
    const heading = $("#vo-form-h", workPg);
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  let sendingAsk = false;
  async function sendAsk(formEl: HTMLFormElement, form: VolumeAskForm) {
    if (sendingAsk) return;
    const fields = new FormData(formEl);
    const status = $(".vo-a-status", formEl);
    const done = () => {
      formEl.hidden = true;
      const box = $(".vo-a-done", workPg);
      box.hidden = false;
      // フォームが消えて頁が縮むので、「ご相談」と送れたことの文を帯の下に出す。
      showForm(false);
      box.focus({ preventScroll: true });
    };
    // 人には見えない欄が埋まっていたら機械の送信。送ったふりをして、何も送らない（今までの Contact と同じ）。
    if (String(fields.get("_gotcha") ?? "").trim()) {
      done();
      return;
    }
    const errors = inquiryErrors(fields, lang);
    let first: HTMLElement | null = null;
    for (const key of ["name", "email", "message"] as const) {
      const input = $<HTMLInputElement | HTMLTextAreaElement>(`[name="${key}"]`, formEl);
      const message = errors[key] ?? "";
      input.setAttribute("aria-invalid", String(!!message));
      $(`#vo-a-${key}-e`, formEl).textContent = message;
      if (message && !first) first = input;
    }
    if (first) {
      first.focus();
      return;
    }
    sendingAsk = true;
    const button = $<HTMLButtonElement>(".vo-a-send button", formEl);
    button.setAttribute("aria-disabled", "true");
    button.textContent = copy.sending;
    status.innerHTML = "";
    deps.track?.("contact_submit_start");
    let ok = false;
    try {
      ok = await deps.sendInquiry(form.endpoint, fields);
    } catch {
      ok = false;
    }
    sendingAsk = false;
    button.removeAttribute("aria-disabled");
    button.textContent = copy.send;
    if (destroyed) return;
    if (ok) {
      deps.track?.("contact_submit_success");
      formEl.reset();
      applyReference();
      done();
      return;
    }
    // 送れなかったら、書いた文を持ったままメールで送れる逃げ道を出す（今までの Contact と同じ）。
    const mailto = buildFailoverMailto(form.email, fields);
    status.innerHTML = `<p>${phrased(form.error)}</p>${
      // 英語の本は、文とリンクの間に文字の空白も置く（見た目の間は CSS の margin。読み上げ・写しで語がつながらないように）。
      mailto ? `<p>${phrased(copy.mailFallback)}${en ? " " : ""}<a href="${esc(mailto)}" data-vo-native>${esc(copy.mailSend)}</a></p>` : ""
    }`;
  }

  /* 表紙へ戻るときは、作品の一枚が見開きの場所へ戻る */
  async function showHome(target: "info" | "top" | null) {
    const prev = view;
    const w = curWork;
    shown = "home";
    setView("home");
    home.classList.remove("is-off");
    let back: { top: HTMLImageElement; img: HTMLImageElement; a: DOMRect } | null = null;
    if (prev === "work" && w && !target) {
      const sec = sections.find((s) => s.dataset.path === w.path);
      const top = $<HTMLImageElement>(".vo-w-top .vo-plate img", workPg);
      if (sec) {
        home.scrollTop = sec.offsetTop;
        const plate = $(".vo-plate", sec);
        const img = plate ? $<HTMLImageElement>("img", plate) : null;
        if (plate && !plate.classList.contains("is-done")) {
          settle(plate);
          sec.classList.add("is-on");
        }
        const a = top ? top.getBoundingClientRect() : null;
        if (a && top && img && onScreen(a) && !reduce) back = { top, img, a };
      }
    }
    if (target === "info") home.scrollTop = $(".vo-colophon", home).offsetTop;
    else if (target === "top") home.scrollTop = 0;
    workPg.classList.add("is-off");
    filmPg.classList.add("is-off");
    setTimeout(() => {
      if (view === "home" && !destroyed) {
        workPg.hidden = true;
        filmPg.hidden = true;
      }
    }, 560);
    const returnTo =
      prev === "work" && w && !target
        ? sections.find((s) => s.dataset.path === w.path)?.querySelector<HTMLElement>("a.vo-fig")
        : null;
    if (back && w?.cover) {
      const b = back.img.getBoundingClientRect();
      const fl = await flyer(best(w.cover, back.top, b), back.a, b);
      back.img.style.visibility = "hidden";
      back.top.style.visibility = "hidden";
      await fl.go(620);
      back.img.style.visibility = "";
      await frame();
      await frame();
      fl.f.remove();
    }
    if (view === "home" && !destroyed && prev !== "home") (returnTo ?? home).focus({ preventScroll: true });
  }

  /* ── 一枚の画面：選んだ写真がその場所から大きくなり、送ると前後が溶け合う ── */
  const V: ViewerState = { open: false, busy: false, list: [], i: 0, imgs: new Map(), tileOf: null, pushed: false, go: () => {} };
  /** 画面の下の安全な余白（iPhone のホームバー）。volume.css の --sab。 */
  const safeBottom = () => parseFloat(getComputedStyle(root).getPropertyValue("--sab")) || 0;
  function fit(p: VolumePhoto): Box {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const m = isMobile();
    const padX = m ? 0 : 72;
    // 上は帯と同じ高さの「題・背景・閉じる」、下は「‹ 2 / 5 ›」の分をあける。
    const top = m ? 58 : 76;
    const bot = (m ? 62 : 72) + safeBottom();
    const W = vw - padX * 2;
    const H = vh - top - bot;
    const r = p.w / p.h;
    let w = W;
    let h = w / r;
    if (h > H) {
      h = H;
      w = h * r;
    }
    return { left: (vw - w) / 2, top: top + (H - h) / 2, width: w, height: h };
  }
  function stageImg(k: number) {
    if (k < 0 || k >= V.list.length) return null;
    const have = V.imgs.get(k);
    if (have) return have;
    const p = V.list[k]!;
    const f = fit(p);
    const big = volumeLargeUrl(p, Math.max(f.width, f.height));
    const im = el("img");
    im.alt = p.alt;
    im.decoding = "async";
    Object.assign(im.style, { left: `${f.left}px`, top: `${f.top}px`, width: `${f.width}px`, height: `${f.height}px` });
    if (ready.has(big)) im.src = big;
    else {
      // 届くまでは一覧で見えていた絵（小さい画像）を置いておき、届いたら鮮明な画像に替える。
      const tile = V.tileOf?.(k);
      im.src = tile?.currentSrc || tile?.src || volumeThumbUrl(p, 480);
      load(big)
        .then(() => {
          if (im.isConnected) im.src = big;
        })
        .catch(() => {});
    }
    $(".vo-v-stage", viewer).appendChild(im);
    V.imgs.set(k, im);
    return im;
  }
  const smooth = (x: number) => x * x * (3 - 2 * x);
  function setPos(pos: number) {
    const last = V.list.length - 1;
    const k = Math.max(0, Math.min(last, Math.floor(pos + 1e-4)));
    const f = smooth(Math.max(0, Math.min(1, pos - k)));
    for (const [j, im] of V.imgs)
      if (j < k - 2 || j > k + 3) {
        im.remove();
        V.imgs.delete(j);
      }
    for (let j = k - 1; j <= k + 2; j++) stageImg(j);
    for (const [j, im] of V.imgs) im.style.opacity = j === k ? String(1 - f) : j === k + 1 ? String(f) : "0";
    const cur = Math.max(0, Math.min(last, Math.round(pos)));
    if (cur !== V.i) count(cur);
  }
  /** 「2 / 5」と下の線。開いた瞬間から出す（写真が大きくなり終わるまで数が空いていた）。 */
  function count(cur: number) {
    const last = V.list.length - 1;
    V.i = cur;
    $(".vo-v-n", viewer).textContent = `${cur + 1} / ${V.list.length}`;
    $(".vo-v-line", viewer).style.transform = `scaleX(${(cur + 1) / V.list.length})`;
    $(".vo-v-prev", viewer).setAttribute("aria-disabled", String(cur === 0));
    $(".vo-v-next", viewer).setAttribute("aria-disabled", String(cur === last));
  }
  const groundLabel = (night: boolean) => (night ? copy.toWhite : copy.toBlack);
  async function openViewer(
    list: VolumePhoto[],
    i: number,
    fromEl: HTMLImageElement | null,
    title: string,
    tileOf: (index: number) => HTMLImageElement | null,
  ) {
    if (V.open || V.busy || !list[i]) return;
    Object.assign(V, { open: true, busy: true, list, i, tileOf, pushed: false });
    V.imgs.clear();
    syncInert();
    const night = root.classList.contains("is-dark");
    viewer.classList.toggle("is-night", night);
    // 「閉じる」は目次と同じ右上。めくる「‹ ›」は親指の届く下に置く（2026-12-11、オーナー「もっと直感的に」）。
    viewer.innerHTML = `<div class="vo-v-bg"></div><div class="vo-v-stage"></div><div class="vo-v-scroll" tabindex="0" aria-label="${esc(copy.viewerScroll)}">${list.map(() => '<div class="vo-v-snap"></div>').join("")}</div>
<div class="vo-v-top"><span class="vo-v-ttl"${jaMark(title, lang)}>${esc(title)}</span><span class="vo-v-tools"><button type="button" class="vo-v-ground">${esc(groundLabel(night))}</button><button type="button" class="vo-v-close">${esc(copy.close)}</button></span></div>
<div class="vo-v-pager"><button type="button" class="vo-v-prev" aria-label="${esc(copy.prevPhoto)}"></button><span class="vo-v-n"></span><button type="button" class="vo-v-next" aria-label="${esc(copy.nextPhoto)}"></button></div><div class="vo-v-line"></div>`;
    count(i);
    viewer.hidden = false;
    // 下の頁の帯（「戻る」「目次」）は先に消す。一枚の画面の上の字（題・閉じる）と重ねて見せない。
    root.classList.add("is-viewing");
    const sc = $(".vo-v-scroll", viewer);
    sc.scrollLeft = i * sc.clientWidth;
    let raf = 0;
    // 続けて押したときは、送っている途中の行き先から数える（途中で押した分が消えないように）。
    let want = -1;
    sc.addEventListener(
      "scroll",
      () => {
        if (!raf)
          raf = requestAnimationFrame(() => {
            raf = 0;
            if (!V.open || V.busy) return;
            const pos = sc.scrollLeft / sc.clientWidth;
            setPos(pos);
            if (want >= 0 && Math.abs(pos - want) < 0.01) want = -1;
          });
      },
      { passive: true },
    );
    const go = (d: number) => {
      const next = Math.max(0, Math.min(list.length - 1, (want >= 0 ? want : V.i) + d));
      if (next === (want >= 0 ? want : V.i)) return;
      want = next;
      sc.scrollTo({ left: next * sc.clientWidth, behavior: reduce ? "auto" : "smooth" });
    };
    V.go = go;
    let wheelAt = 0;
    sc.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
          // 横に送っているのは見る人の手。送っている途中の行き先は忘れる。
          want = -1;
          return;
        }
        e.preventDefault();
        const now = performance.now();
        if (now - wheelAt < 420 || Math.abs(e.deltaY) < 8) return;
        wheelAt = now;
        go(e.deltaY > 0 ? 1 : -1);
      },
      { passive: false },
    );
    const inside = (e: MouseEvent) => {
      const r = fit(V.list[V.i]!);
      return e.clientX >= r.left && e.clientX <= r.left + r.width && e.clientY >= r.top && e.clientY <= r.top + r.height;
    };
    // 写真の右半分を押すと次、左半分で前（スマホでも）。写真の外を押すと閉じる。
    sc.addEventListener("click", (e) => {
      if (!inside(e)) return leaveViewer();
      go(e.clientX > window.innerWidth / 2 ? 1 : -1);
    });
    sc.addEventListener("mousemove", (e) => {
      sc.style.cursor = !inside(e) ? "zoom-out" : e.clientX > window.innerWidth / 2 ? "e-resize" : "w-resize";
    });
    // 下へはらうと閉じる（スマホの写真の見方と同じ）。写真は指に付いて動かさず、離したら一覧の場所へ戻る。
    let touch: { x: number; y: number; at: number } | null = null;
    sc.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches[0];
        touch = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY, at: performance.now() } : null;
        want = -1;
      },
      { passive: true },
    );
    sc.addEventListener(
      "touchend",
      (e) => {
        const t = e.changedTouches[0];
        const start = touch;
        touch = null;
        if (!start || !t || V.busy) return;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (dy > 64 && dy > Math.abs(dx) * 1.4 && performance.now() - start.at < 900) leaveViewer();
      },
      { passive: true },
    );
    $(".vo-v-prev", viewer).addEventListener("click", () => go(-1));
    $(".vo-v-next", viewer).addEventListener("click", () => go(1));
    $(".vo-v-close", viewer).addEventListener("click", leaveViewer);
    $(".vo-v-ground", viewer).addEventListener("click", (e) => {
      const isNight = viewer.classList.toggle("is-night");
      (e.currentTarget as HTMLElement).textContent = groundLabel(isNight);
    });
    try {
      history.pushState({ ...history.state, voViewer: 1 }, "");
      V.pushed = true;
    } catch {
      V.pushed = false;
    }
    const p = list[i]!;
    const target = fit(p);
    load(volumeLargeUrl(p, Math.max(target.width, target.height))).catch(() => {});
    if (fromEl && !reduce) {
      const a = fromEl.getBoundingClientRect();
      const fl = await flyer(best(p, fromEl, target), a, target);
      fromEl.style.visibility = "hidden";
      viewer.classList.add("is-on");
      await fl.go(600);
      V.busy = false;
      setPos(i);
      const im = V.imgs.get(i);
      if (im) await im.decode().catch(() => {});
      await frame();
      await frame();
      fl.f.remove();
      fromEl.style.visibility = "";
    } else {
      V.busy = false;
      setPos(i);
      await frame();
      viewer.classList.add("is-on");
    }
    if (V.open) sc.focus({ preventScroll: true });
  }
  function leaveViewer() {
    if (V.pushed) history.back();
    else void closeViewer();
  }
  async function closeViewer() {
    if (!V.open) return;
    V.open = false;
    V.busy = true;
    V.pushed = false;
    syncInert();
    const tile = V.tileOf ? V.tileOf(V.i) : null;
    const im = V.imgs.get(V.i);
    if (tile) {
      const r = tile.getBoundingClientRect();
      if (r.top < 60 || r.bottom > window.innerHeight - 20) tile.scrollIntoView({ block: "center" });
    }
    viewer.classList.remove("is-on");
    if (tile && im && !reduce) {
      const a = im.getBoundingClientRect();
      const b = tile.getBoundingClientRect();
      const fl = await flyer(im.currentSrc || im.src, a, b);
      im.style.opacity = "0";
      tile.style.visibility = "hidden";
      await fl.go(560);
      tile.style.visibility = "";
      await frame();
      await frame();
      fl.f.remove();
    } else await wait(460);
    viewer.hidden = true;
    viewer.innerHTML = "";
    root.classList.remove("is-viewing");
    V.imgs.clear();
    V.busy = false;
    if (view === "film" && tile) {
      $$(".vo-fr.is-cur", filmPg).forEach((x) => x.classList.remove("is-cur"));
      tile.closest(".vo-fr")?.classList.add("is-cur");
    }
    const back = tile?.closest("button") as HTMLButtonElement | null;
    back?.focus({ preventScroll: true });
  }

  /* ── Film：ベタ焼き。開いたときはシートだけ。コマは選ぶまで開かない ── */
  let filmBuilt = false;
  let filmSize = 1;
  let filmTiles: IntersectionObserver | null = null;
  function layoutFilm() {
    const box = $(".vo-rolls", filmPg);
    // 組み直しても、いちばん上に見えていたコマを同じ高さに残す（大きさを変えても、見ていた所から離れない）。
    let anchor: { i: string; top: number } | null = null;
    if (filmPg.scrollTop > 0) {
      const edge = band.offsetHeight;
      for (const t of $$(".vo-fr", box)) {
        const r = t.getBoundingClientRect();
        if (r.bottom > edge) {
          anchor = { i: t.dataset.i ?? "", top: r.top };
          break;
        }
      }
    }
    box.innerHTML = "";
    const m = isMobile();
    const h = (m ? [40, 60, 96] : [64, 100, 156])[filmSize]!;
    const W = filmPg.clientWidth - 2 * Math.min(64, Math.max(20, window.innerWidth * 0.052));
    let n = 0;
    for (const section of book.film) {
      const sec = el(
        "section",
        "vo-roll",
        `<h2><b${jaMark(section.label, lang)}>${esc(section.label)}</b><span>${esc(copy.frames(section.frames.length))}</span></h2><div class="vo-strip" style="--fh:${h}px"></div>`,
      );
      const strip = $(".vo-strip", sec);
      let row: VolumePhoto[] = [];
      let sum = 0;
      const flush = (last: boolean) => {
        const r = el("div", `vo-srow${last ? " is-last" : ""}`);
        for (const photo of row) {
          const b = el("button", "vo-fr");
          b.type = "button";
          b.style.setProperty("--r", ratio(photo));
          b.dataset.i = String(n++);
          b.dataset.voTile = "";
          b.setAttribute("aria-label", photo.alt ? copy.enlarge(photo.alt) : copy.enlargeFrame);
          tiles.set(b, photo);
          r.appendChild(b);
        }
        strip.appendChild(r);
        row = [];
        sum = 0;
      };
      for (const photo of section.frames) {
        row.push(photo);
        sum += photo.w / photo.h;
        if (sum * h + (row.length - 1) * 3 >= W) flush(false);
      }
      if (row.length) flush(true);
      box.appendChild(sec);
    }
    if (anchor) {
      const t = $(`.vo-fr[data-i="${anchor.i}"]`, box);
      if (t) filmPg.scrollTop += t.getBoundingClientRect().top - anchor.top;
    }
    filmTiles?.disconnect();
    filmTiles = watchTiles(box, filmPg, "[data-vo-tile]");
  }
  function buildFilm() {
    // 「大きさ」「地の色」では押すと何が起きるか分からないので、起きることをそのまま書く（2026-12-11）。
    const next = nextAfter("film");
    filmPg.innerHTML = `<div class="vo-f-head"><div><h1>Film</h1><p>${metaLine([copy.sheets, copy.frames(filmAll.length)], lang)}</p></div><div class="vo-f-tools"><button type="button" class="vo-f-smaller">${esc(copy.smaller)}</button><button type="button" class="vo-f-larger">${esc(copy.larger)}</button><button type="button" class="vo-f-ground">${esc(groundLabel(filmDark))}</button></div></div>
<div class="vo-rolls"></div><div class="vo-w-end"><a class="vo-back" href="${esc(paths.home)}" data-vo-back>${esc(copy.back)}</a><a class="vo-next" href="${esc(next.href)}"><small>${esc(copy.next)}</small><b${jaMark(next.title, lang)}>${esc(next.title)}</b></a></div>`;
    layoutFilm();
    const sizeButtons = () => {
      $(".vo-f-smaller", filmPg).setAttribute("aria-disabled", String(filmSize === 0));
      $(".vo-f-larger", filmPg).setAttribute("aria-disabled", String(filmSize === 2));
    };
    sizeButtons();
    const resize = (d: number) => {
      const next = Math.max(0, Math.min(2, filmSize + d));
      if (next === filmSize) return;
      filmSize = next;
      layoutFilm();
      sizeButtons();
    };
    $(".vo-f-smaller", filmPg).addEventListener("click", () => resize(-1));
    $(".vo-f-larger", filmPg).addEventListener("click", () => resize(1));
    $(".vo-f-ground", filmPg).addEventListener("click", (e) => {
      filmDark = !filmDark;
      (e.currentTarget as HTMLElement).textContent = groundLabel(filmDark);
      ground();
    });
    const tileOf = (n: number) => $<HTMLImageElement>(`.vo-fr[data-i="${n}"] img`, filmPg);
    filmPg.addEventListener("click", (e) => {
      const t = (e.target as Element).closest(".vo-fr") as HTMLElement | null;
      if (t && t.firstChild) void openViewer(filmAll, Number(t.dataset.i), t.firstChild as HTMLImageElement, "Film", tileOf);
    });
  }
  async function openFilm() {
    shown = "film";
    setView("film");
    filmPg.hidden = false;
    home.classList.add("is-off");
    workPg.classList.add("is-off");
    if (!filmBuilt) {
      filmBuilt = true;
      buildFilm();
    }
    // 言葉を切り替えて開き直したときは、見ていた送り位置へ（コマの並びは言葉で変わらない）。
    if (resume?.view === "film") {
      filmPg.scrollTop = resume.top;
      settleBand(filmPg);
    }
    resume = null;
    await frame();
    if (view !== "film") return;
    filmPg.classList.remove("is-off");
    filmPg.focus({ preventScroll: true });
  }

  /* ── 行き来 ── */
  let currentPath = initialPath;
  function route(path: string) {
    if (destroyed) return;
    currentPath = path;
    // 帯と目次の「English」「日本語」は、いま開いている頁の、もう一方の言葉の住所へ。
    for (const link of $$<HTMLAnchorElement>("[data-vo-lang]", root)) link.setAttribute("href", langHref(path));
    if (V.open) void closeViewer();
    if (window.location.hash === "#mokuji") void openToc();
    else void closeToc();
    const r = volumeRoute(path, book.chapters, book.ask, window.location.search);
    if (!r) return;
    if (r.view === "film") {
      if (shown !== "film") void openFilm();
      return;
    }
    if (r.view === "work") {
      if (shown !== `w-${r.chapter.path}`) void openWork(r.chapter);
      return;
    }
    if (shown === "home") {
      const top = r.anchor === "info" ? $(".vo-colophon", home).offsetTop : 0;
      if (r.anchor === "info" || home.scrollTop > 0)
        home.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
      return;
    }
    void showHome(r.anchor === "info" ? "info" : null);
  }

  /**
   * 表紙と見開きを一枚めくる（ブラウザのスクロールで送る）。続けて押したときは、めくっている途中の行き先から数える
   * （途中で押した分が消えないように）。最後の頁（奥付）が画面より長いときは、その中を送る。
   */
  let turnTo = -1;
  let turnAt = 0;
  function turn(d: number) {
    const from = turnTo >= 0 && performance.now() - turnAt < 900 ? turnTo : current;
    const i = Math.max(0, Math.min(sections.length - 1, from + d));
    const behavior: ScrollBehavior = reduce ? "auto" : "smooth";
    if (i === from) {
      if (d > 0) home.scrollBy({ top: home.clientHeight * 0.8, behavior });
      return;
    }
    turnTo = i;
    turnAt = performance.now();
    home.scrollTo({ top: sections[i]!.offsetTop, behavior });
  }
  /** 「戻る」：本の中から来たなら履歴を一つ戻る（スマホの「戻る」と同じ）。住所から直接来たなら本の見開きへ。 */
  function goBack() {
    if ((history.state as { voIn?: number } | null)?.voIn) history.back();
    else deps.navigate(paths.home);
  }

  // 本の中のリンク：ページを読み込み直さずに移る。目次の中から移るときは、目次の履歴を置き換える。
  listen(root, "click", (event) => {
    const e = event as MouseEvent;
    const target = e.target as Element;
    let a = target.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a && view === "home" && !tocOpen && !e.defaultPrevented && e.button === 0) {
      // 見開きの題と添え書きも、写真と同じくその作品を開く。表紙は押すと一枚めくる。
      const spread = target.closest?.(".vo-spread");
      if (spread && target.closest(".vo-spine, .vo-meta")) a = spread.querySelector<HTMLAnchorElement>("a.vo-fig");
      else if (target.closest?.(".vo-cover .vo-lead, .vo-cover .vo-colo, .vo-hint")) {
        turn(1);
        return;
      }
    }
    if (!a) return;
    if (a.hasAttribute("data-vo-jump")) {
      // 頁の中の移動（撮影のご依頼の頭から相談のフォームへ）。住所と履歴は変えない（「戻る」が一つ前の頁へ戻るように）。
      e.preventDefault();
      jumpToForm(true);
      return;
    }
    const href = a.getAttribute("href") ?? "";
    if (!href.startsWith("/") || href.startsWith("//") || a.target === "_blank" || a.hasAttribute("data-vo-native")) return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (a.hasAttribute("data-vo-back")) {
      goBack();
      return;
    }
    const fromToc = tocOpen;
    if (a.hasAttribute("data-vo-lang")) {
      // 言葉の切り替え：同じ頁の、もう一方の言葉の本へ。本を組み直して始め直すので、見ていた所を渡す。
      // 移った先の「戻る」は、その言葉の本の表紙へ（本の中から来た印は付けない）。
      const form = $("#vo-form", workPg);
      langHandoff = {
        view,
        section: current,
        top: view === "work" ? workPg.scrollTop : view === "film" ? filmPg.scrollTop : 0,
        form: view === "work" && !!form && form.getBoundingClientRect().top < window.innerHeight * 0.6,
        filmSize,
        filmDark,
      };
      deps.navigate(href, { replace: fromToc, state: null });
      return;
    }
    // 見開きの写真か「見る」を押したら、その見開きの写真が作品の頭へ移る（openWork）。
    flyFrom = a.closest(".vo-spread")?.querySelector<HTMLImageElement>("a.vo-fig .vo-plate img") ?? null;
    if (href === currentPath) {
      // 同じ住所：表紙なら頭（または奥付）へ送るだけ。
      if (fromToc) leaveToc();
      route(href);
      return;
    }
    // 目次の中から移るときは、目次（#mokuji）の履歴を置き換える。「戻る」で目次が開き直さないように。
    // 移った先に「本の中から来た」印を残す（目次を住所から直接開いたときは、戻る先が無いので付けない）。
    const behind = fromToc ? tocPushed : true;
    deps.navigate(href, { replace: fromToc, state: behind ? { voIn: 1 } : null });
  });
  // キーボードで動かしているあいだだけ、注目している所に枠を出す（volume.css の [data-kbd]）。
  const KEYS = new Set(["Tab", "Enter", " ", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
  listen(window, "keydown", (event) => {
    if (KEYS.has((event as KeyboardEvent).key)) root.dataset.kbd = "1";
  }, true);
  listen(window, "pointerdown", () => {
    delete root.dataset.kbd;
  }, true);
  listen(window, "hashchange", () => {
    if (window.location.hash === "#mokuji") {
      tocPushed = true;
      void openToc();
    } else void closeToc();
  });
  listen(window, "popstate", () => {
    if (V.open && !(history.state as { voViewer?: number } | null)?.voViewer) void closeViewer();
  });
  // 表紙と見開きは、↓・→・PageDown・スペースで一枚めくる（↑・←・PageUp・Shift+スペースで戻る）。
  // パソコンで開いてすぐキーを押しても、何も動かなかった（2026-12-11 の見直し）。
  const TURN: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, " ": 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 };
  listen(window, "keydown", (event) => {
    const e = event as KeyboardEvent;
    if (V.open) {
      if (e.key === "Escape") leaveViewer();
      else if (e.key === "ArrowRight") {
        e.preventDefault();
        V.go(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        V.go(-1);
      }
      return;
    }
    if (tocOpen) {
      if (e.key === "Escape") leaveToc();
      return;
    }
    if (view !== "home" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as Element | null;
    if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
    // スペースは、押せる物（リンク・ボタン）の上ではそれを押す役に残す。
    if (e.key === " " && target?.closest?.("a, button, summary")) return;
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      turn(e.key === "Home" ? -sections.length : sections.length);
      return;
    }
    const d = TURN[e.key];
    if (!d) return;
    e.preventDefault();
    turn(e.key === " " && e.shiftKey ? -1 : d);
  });
  for (const pg of [workPg, filmPg]) {
    listen(
      pg,
      "scroll",
      () => {
        const y = pg.scrollTop;
        const last = lastTop.get(pg) ?? 0;
        if (Math.abs(y - last) < 6) return;
        band.classList.toggle("is-away", y > last && y > 90);
        lastTop.set(pg, y);
      },
      { passive: true },
    );
    listen(pg, "pointerdown", warm, { passive: true });
  }
  listen(home, "pointerdown", (event) => {
    const fig = (event.target as Element).closest?.("a.vo-fig");
    const plate = fig ? $(".vo-plate", fig) : null;
    if (plate) load(plateUrl(plate)).catch(() => {});
  }, { passive: true });
  // 作品のページの写真を押したとき
  listen(workPg, "click", (event) => {
    if (!curWork) return;
    const target = event.target as Element;
    if (target.closest(".vo-a-again")) {
      // 送ったあとの「もう一通送る」：空のフォームに戻し、名前の欄から書ける。
      const formEl = $<HTMLFormElement>(".vo-a-fm", workPg);
      $(".vo-a-done", workPg).hidden = true;
      $(".vo-a-status", formEl).innerHTML = "";
      formEl.hidden = false;
      $<HTMLInputElement>('[name="name"]', formEl).focus();
      return;
    }
    if (target.closest(".vo-a-ref-x")) {
      // 添えた参考作品を外す（今までの Contact と同じ）。
      const box = $(".vo-a-ref", workPg);
      box.hidden = true;
      $<HTMLInputElement>('input[name="reference"]', box).disabled = true;
      $<HTMLInputElement>('[name="message"]', workPg).focus();
      return;
    }
    const t = target.closest(".vo-t") as HTMLElement | null;
    if (t && t.firstChild) {
      void openViewer(workList, Number(t.dataset.i), t.firstChild as HTMLImageElement, curWork.title, workTileOf);
      return;
    }
    const plate = (event.target as Element).closest(".vo-w-top .vo-plate") as HTMLElement | null;
    if (plate?.classList.contains("is-done") && workList.length)
      void openViewer(workList, 0, $<HTMLImageElement>("img", plate), curWork.title, workTileOf);
  });
  listen(workPg, "submit", (event) => {
    const formEl = (event.target as Element).closest?.("form.vo-a-fm") as HTMLFormElement | null;
    const form = book.ask?.form;
    if (!formEl || !form) return;
    event.preventDefault();
    void sendAsk(formEl, form);
  });
  // 書き直したら、その欄の「入力してください」を消す（直したのに赤いまま、にしない）。
  listen(workPg, "input", (event) => {
    const input = event.target as HTMLElement;
    if (input.getAttribute?.("aria-invalid") !== "true") return;
    input.setAttribute("aria-invalid", "false");
    const name = input.getAttribute("name");
    if (name) {
      const message = $(`#vo-a-${name}-e`, workPg);
      if (message) message.textContent = "";
    }
  });
  let wasMobile = isMobile();
  let resizeTimer = 0;
  const relayout = () => {
    if (destroyed) return;
    if (filmBuilt && view === "film") layoutFilm();
    if (wasMobile !== isMobile()) {
      wasMobile = isMobile();
      if (view === "work" && curWork) {
        const rows = $(".vo-rows", workPg);
        if (rows && workList.length) {
          rows.innerHTML = "";
          layoutRows(rows, workList.slice(1));
          workTiles?.disconnect();
          workTiles = watchTiles(rows, workPg, "[data-vo-tile]");
        }
      }
    }
  };
  // 窓の大きさを変えているあいだは組み直さない（Film の 300 コマを毎回組み直すと重い）。
  listen(window, "resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(relayout, 160);
  });

  buildHome();
  buildToc();
  root.dataset.view = "home";
  ground();
  const start = volumeRoute(initialPath, book.chapters, book.ask, window.location.search);
  const deep = !!start && !(start.view === "home" && start.anchor === null);
  // 言葉を切り替えて始め直したときは、見ていた所から開く（langHandoff）。
  const handoff = langHandoff;
  langHandoff = null;
  if (handoff) {
    filmSize = handoff.filmSize;
    filmDark = handoff.filmDark;
    resume = handoff.view !== "home" && start?.view === handoff.view ? handoff : null;
  }
  if (window.location.hash === "#mokuji") void openToc();
  // 先読みは表紙の写真が出てから（表紙の写真と回線を取り合わない）。
  void opening(deep || !!handoff).then(() => {
    if (!destroyed) ahead(0);
  });
  const backTo = handoff?.view === "home" && start?.view === "home" ? sections[handoff.section] : undefined;
  if (backTo) {
    // 見ていた見開き。写真は現像し直さず、そのまま出す。
    const plate = $(".vo-plate", backTo);
    if (plate) settle(plate);
    if (backTo.classList.contains("vo-film-sp")) fillSheet(backTo);
    backTo.classList.add("is-on");
    home.scrollTop = backTo.offsetTop;
  } else if (start?.view === "home" && start.anchor === "info") home.scrollTop = $(".vo-colophon", home).offsetTop;
  else if (deep) route(initialPath);

  return {
    route,
    destroy() {
      destroyed = true;
      window.clearTimeout(resizeTimer);
      for (const off of offs.splice(0)) off();
      for (const io of observers.splice(0)) io.disconnect();
      workTiles?.disconnect();
      filmTiles?.disconnect();
      html.classList.remove("vo-on", "vo-dark");
      if (themeMeta && themeBefore !== null) themeMeta.content = themeBefore;
      root.innerHTML = "";
      root.classList.remove("vo", "is-dark", "is-ready", "is-en");
      root.removeAttribute("lang");
      delete root.dataset.kbd;
      delete root.dataset.view;
    },
  };
}
