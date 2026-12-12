/**
 * 新しい形「一冊の写真集」（volume）。表紙 → 作品の見開き → Film → 奥付 と、一冊の本のようにめくる。
 *
 * 2026-12-11、オーナー「ok」で、試作（scratch/site-next-20261209、2026-12-10 にオーナー「かなりかっこいい」）を
 * 本番の中に組み始めた。いまは下書き。住所に `?design=volume` を付け、管理画面にログインしている人にだけ
 * 見える（web/lib/volume-preview.ts）。ほかの人が見る公開サイトは今までのまま。
 *
 * ここは API の中身から本の中身を組む計算だけを置く。画面は web/pages/volume.tsx、
 * 動きは web/components/volume/volume-controller.ts、画面の決まった言葉は shared/volume-copy.ts。
 *
 * - 作品の章は、管理画面のシリーズの順（シリーズと仕事を sortOrder で混ぜる）。そのあとに公開中の展示。
 * - 本の表紙は、管理画面「ページの写真 → 表紙」で選んだ先頭の1枚。選んでいなければ最初の章の表紙。
 * - 期間（「2024–2025」）はデジタルの写真の撮影日からだけ組む。フィルムの `shotAt` は複写した日
 *   （shared/photo-alt.ts・web/lib/book.ts と同じ判断）。
 * - Film は FILM のページと同じ並び（shared/film.ts の filmFrames）。作品ごと、最後に「そのほか」。
 * - 撮影のご依頼（`/contact`）は、Film のあと・奥付の前の見開きから開く（2026-12-11 夜、オーナー「全体の構成とかは？」に
 *   「撮影のご依頼を本の一章にする」と答えた）。作例は Portrait と同じ写真（選んだ写真、無ければ分類が人物の写真）、
 *   料金・地域・流れ・よくある質問・相談の送り先は、今までの依頼のページ（web/pages/contact.tsx）と同じ設定から読む。
 * - 英語の本（2026-12-12、完成までの順の二）。住所は頭に `/en`（shared/volume-path.ts）。英語の欄
 *   （profileBioEn・contactIntroEn など）を読み、英語の欄が無い文は訳さない：作品・展示の題と詩は原題のまま
 *   （2026-12-12、オーナーが「日本語のままでOK」）。依頼の章の題は「Commissions」。料金は載せず（オーナー「英語版には
 *   料金を載せない」）、よくある質問は日本語の質問を英語にした物（shared/photography-inquiry.ts）。紹介の文は行ごとに
 *   言葉を見分け、日本語・英語・繁體中文の段に分ける（languageBlocks）。
 */
import { isPortfolioKitSubject } from "./contact-defaults";
import { usableContactEmail, usableContactEndpoint } from "./contact-settings";
import { developListPhotos } from "./develop-structure";
import { FILM_OTHER_SECTION, filmFrames, isFilmPhoto } from "./film";
import { orientedDimensions } from "./image-url";
import { monthlyReviewSubject } from "./monthly-review-inquiry";
import { photoAltText, photoAltTextEn, type AltTextPhoto } from "./photo-alt";
import { PHOTOGRAPHY_QUESTIONS_EN, photographyInquiryFor } from "./photography-inquiry";
import { profilePhotoLayout } from "./profile-photo";
import { PUBLIC_EN_CONTENT_KEYS } from "./public-english";
import { isServiceOwnerSite } from "./service-visibility";
import { VOLUME_COPY, VOLUME_DEFAULTS, kanjiNumber } from "./volume-copy";
import {
  VOLUME_CHAPTER_PATH,
  baseVolumePath,
  isVolumePath,
  volumeLangOf,
  volumePathFor,
  type VolumeLang,
} from "./volume-path";

export { isVolumePath, kanjiNumber, volumeLangOf, volumePathFor, type VolumeLang };

export const VOLUME_DESIGN = "volume" as const;

/** API の写真（公開の一覧・作品の詳細・本の表紙）。展示に同梱の写真も同じ形で渡す。 */
export type VolumeSourcePhoto = AltTextPhoto & {
  id: number;
  url: string;
  thumbUrl?: string | null;
  mediumUrl?: string | null;
  width?: number | null;
  height?: number | null;
  rotationDeg?: number | null;
  seriesId?: number | null;
  seriesIds?: readonly number[] | null;
  /** 分類（"portrait" など）。撮影のご依頼の作例を Portrait と同じ決まりで選ぶ。 */
  category?: string | null;
};

/** 本の中の写真1枚。大きさに合わせた画像の住所は画面で決める（shared/film.ts の filmThumbUrl・filmLargeUrl）。 */
export type VolumePhoto = {
  /** 写真の番号（展示に同梱の写真は負の数）。 */
  id: number;
  /** 回したあとの横・縦。分からなければ 4:5 として置く。 */
  w: number;
  h: number;
  url: string;
  thumbUrl: string | null;
  mediumUrl: string | null;
  rotationDeg: number | null;
  alt: string;
};

/** 公開の作品（`/api/series` と `/api/series?kind=work` の1件）。 */
export type VolumeShelf = {
  id: number;
  slug: string;
  title: string;
  subtitle?: string | null;
  statement?: string | null;
  kind?: string | null;
  sortOrder?: number | null;
  coverPhotoId?: number | null;
  coverUrl?: string | null;
  photoCount?: number | null;
};

export type VolumeExhibitionSource = {
  slug: string;
  title: string;
  dates: string;
  text: string;
  photos: readonly VolumeSourcePhoto[];
};

export type VolumeChapterKind = "series" | "work" | "exhibition" | "ask";

export type VolumeChapter = {
  kind: VolumeChapterKind;
  slug: string;
  /** 章のページの住所（今までのサイトと同じ住所。名刺・QR から来た人もそのまま開ける）。英語の本は頭に `/en`。 */
  path: string;
  title: string;
  /** 夜の地で見せる章（展示）。 */
  dark: boolean;
  cover: VolumePhoto | null;
  count: number;
  /** 見開きの小さな添え書き（副題・期間・枚数）。 */
  meta: string[];
  /** 作品の言葉・展示の文。 */
  text: string;
  /** 展示はここに写真がある。作品（シリーズ・仕事）の中の並びは作品の詳細にしか無いので、開くときに取り寄せる。 */
  photos: VolumePhoto[] | null;
};

export type VolumeFilmSection = { label: string; frames: VolumePhoto[] };

export type VolumeLink = { label: string; href: string };

/** 文の言葉（紹介の文は日本語・英語のほかに繁體中文の段がある）。 */
export type VolumeTextLang = "ja" | "en" | "zh-Hant";

/** 紹介の文の一つの言葉の段。 */
export type VolumeTextBlock = { lang: VolumeTextLang; lines: string[] };

export type VolumeProfile = {
  /** 紹介の文を言葉ごとに分けた段。本の言葉の段が先、ほかの言葉の段がそのあと（2026-12-12）。 */
  blocks: VolumeTextBlock[];
  /** 奥付に置くプロフィールの写真（設定の profilePhotoUrl）。「写真を出さない」（profileLayout = quiet）なら null。 */
  photo: string | null;
  links: VolumeLink[];
  askTitle: string;
  ask: string[];
  askHref: string;
};

/** 料金の案（`/api/pricing` の1件）。 */
export type VolumePlanSource = {
  title?: string | null;
  price?: string | null;
  description?: string | null;
  features?: string | null;
  note?: string | null;
};

export type VolumePlan = { title: string; price: string; points: string[]; description: string; note: string };

/** 相談のフォーム。送り先が無いサイトでは出さない。 */
export type VolumeAskForm = {
  /** 送り先（今までの Contact と同じ Formspree）。 */
  endpoint: string;
  /** 送れなかったときの逃げ道のメール。無ければ出さない。 */
  email: string;
  /** 参考作品の公開住所を組むときのサイトの住所。 */
  siteUrl: string;
  subjects: string[];
  note: string;
  /** 日本語の本の「English inquiries welcome.」（英語の本へのリンク）。英語の本では空。 */
  english: string;
  sent: string;
  error: string;
};

/** 撮影のご依頼。見開きと頁の頭は作品の章と同じ形（写真・題・添え書き・文）で、作例のあとに料金・相談を続ける。 */
export type VolumeAsk = VolumeChapter & {
  kind: "ask";
  plans: VolumePlan[];
  areas: string;
  /** 流れを段に分けたもの。分けられなければ空で、flowText をそのまま出す。 */
  flow: string[];
  flowText: string;
  faq: { q: string; a: string }[];
  /** 依頼で撮った作品（仕事）の章。 */
  cases: { title: string; path: string; count: number }[];
  form: VolumeAskForm | null;
  /** 東京の撮影プラン（江口秋の版だけ）へのリンクを出すか。 */
  tokyo: boolean;
};

export type VolumeBook = {
  /** 本の言葉（住所で決まる）。 */
  lang: VolumeLang;
  /**
   * もう一方の言葉の本へ移るリンクを出すか。英語の文を一つも入れていないサイトには出さない
   * （公開サイトのヘッダーの JP | EN と同じ決まり。shared/public-english.ts）。
   */
  bilingual: boolean;
  /** 本の中の住所（英語の本は `/en`・`/en/about`・`/en/film`）。 */
  paths: { home: string; info: string; film: string };
  name: string;
  nameEn: string;
  lead: VolumePhoto | null;
  chapters: VolumeChapter[];
  film: VolumeFilmSection[];
  filmCount: number;
  profile: VolumeProfile;
  /** 撮影のご依頼。送り先も依頼の文も無いサイトでは null（`/contact` は今までの形のまま）。 */
  ask: VolumeAsk | null;
};

type SettingsLike = Record<string, unknown> | null | undefined;

/** 英字だけの題（字の組み方を変える）。 */
export function isLatinTitle(title: string): boolean {
  return /^[\x20-\x7e]+$/.test(title);
}

/** 漢字・かなを含むか。 */
const CJK_TEXT = /[\p{Script=Han}\u3040-\u30ff]/u;

/** 大きさの分からない写真は、縦の 4:5 として置く。 */
const FALLBACK_SIZE = { w: 2560, h: 3200 };

export function volumePhoto(
  photo: VolumeSourcePhoto,
  context: { photographerName?: string | null; seriesName?: string | null; lang?: VolumeLang } = {},
): VolumePhoto {
  const size = orientedDimensions(photo.width, photo.height, photo.rotationDeg);
  const known = !!size.width && !!size.height;
  const { lang, ...altContext } = context;
  return {
    id: photo.id,
    w: known ? size.width! : FALLBACK_SIZE.w,
    h: known ? size.height! : FALLBACK_SIZE.h,
    url: photo.url,
    thumbUrl: photo.thumbUrl ?? null,
    mediumUrl: photo.mediumUrl ?? null,
    rotationDeg: photo.rotationDeg ?? null,
    alt: lang === "en" ? photoAltTextEn(photo, altContext) : photoAltText(photo, altContext),
  };
}

function inShelf(photo: VolumeSourcePhoto, shelfId: number): boolean {
  return photo.seriesId === shelfId || (photo.seriesIds ?? []).includes(shelfId);
}

/** デジタルの写真の撮影日から期間を組む（「2024–2025」「2024」）。読めなければ空。 */
export function digitalYears(photos: readonly VolumeSourcePhoto[]): string {
  const years = new Set<string>();
  for (const photo of photos) {
    if (isFilmPhoto(photo)) continue;
    const shot = photo.shotAt instanceof Date ? photo.shotAt.toISOString() : (photo.shotAt ?? "");
    const year = String(shot).slice(0, 4);
    if (/^\d{4}$/.test(year)) years.add(year);
  }
  const sorted = [...years].sort();
  if (sorted.length === 0) return "";
  return sorted.length === 1 ? sorted[0]! : `${sorted[0]}–${sorted[sorted.length - 1]}`;
}

/** シリーズと仕事を、管理画面の並び（sortOrder）で1列にする。同じ値なら渡された順。 */
export function volumeShelfOrder(series: readonly VolumeShelf[], works: readonly VolumeShelf[]): VolumeShelf[] {
  const seen = new Set<number>();
  const all: VolumeShelf[] = [];
  for (const shelf of [...series, ...works]) {
    if (seen.has(shelf.id)) continue;
    seen.add(shelf.id);
    all.push(shelf);
  }
  return all
    .map((shelf, index) => ({ shelf, index }))
    .sort((a, b) => (a.shelf.sortOrder ?? 0) - (b.shelf.sortOrder ?? 0) || a.index - b.index)
    .map((entry) => entry.shelf);
}

const text = (settings: SettingsLike, key: string): string => {
  const value = settings?.[key];
  return typeof value === "string" ? value.trim() : "";
};

/** 英語の欄から、漢字・かなの行を外す（今までの英語の依頼のページ web/pages/contact.tsx の englishOnly と同じ決まり）。 */
function latinOnly(value: string): string {
  return value
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !CJK_TEXT.test(line))
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

/**
 * 英語の文の、欧字に挟まれたまっすぐな「'」を組版の「’」にする（2026-12-12）。管理画面で打った英語（「You're」
 * 「aren't」）だけがまっすぐで、本の決まった言葉（shared/volume-copy.ts）とよくある質問の「’」と同じ頁に混ざっていた。
 * 本に出すときだけ替え、設定の文は変えない。頭の「'」（「'90s」）と「"」は替えない。
 */
function curlyApostrophes(value: string): string {
  return value.replace(/([A-Za-z])'(?=[A-Za-z])/g, "$1’");
}

/** 英語の本に出す英語の欄の文（漢字・かなの行を外し、「'」を「’」に）。 */
function englishText(value: string): string {
  return curlyApostrophes(latinOnly(value));
}

const KANA_TEXT = /[\u3040-\u30ff]/;
const CJK_CHAR = /[\p{Script=Han}\u3040-\u30ff]/gu;
const LATIN_CHAR = /[A-Za-z]/g;
/**
 * 繁體中文にだけ使う字と、中国語の句読点（，；）。日本語の文には出ない（日本語は「学」「芸」「歳」、句読点は「、」）。
 * 「個」「時間」のように日本語でも使う字は入れない。
 */
const ZH_HANT_MARK = /[，；們這裡麼嗎呢吧啊沒從對與樣關歡經發號國會實臺灣歲來數寫攝藝學讀說]/;

/**
 * 一行の言葉。欧字が漢字・かなの倍以上なら英語、かながあれば日本語、繁體中文の字があれば繁體中文。
 * 漢字だけで決められない行（「日本大学芸術学部写真学科在学中。」）は null（前後の行と同じ言葉にする）。
 */
export function lineLang(line: string): VolumeTextLang | null {
  const latin = line.match(LATIN_CHAR)?.length ?? 0;
  const cjk = line.match(CJK_CHAR)?.length ?? 0;
  if (latin > 0 && latin >= cjk * 2) return "en";
  if (cjk === 0) return null;
  if (KANA_TEXT.test(line)) return "ja";
  if (ZH_HANT_MARK.test(line)) return "zh-Hant";
  return null;
}

/**
 * 文を言葉ごとの段に分ける（2026-12-12）。設定の紹介（profileBio）は日本語の3行のすぐあとに繁體中文の3行が
 * 続いていて、本では一つの段に混ざって見えた。行ごとに言葉を見分け、続く同じ言葉の行を一つの段にまとめる。
 * 見分けられない行は前の行の言葉（頭の行なら、あとで最初に見分けられた言葉。どれも無ければ fallback）。
 */
export function languageBlocks(value: string, fallback: VolumeTextLang): VolumeTextBlock[] {
  const lines = value
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const found = lines.map(lineLang);
  const firstKnown = found.find((lang): lang is VolumeTextLang => !!lang) ?? fallback;
  const blocks: VolumeTextBlock[] = [];
  let previous: VolumeTextLang | null = null;
  lines.forEach((line, i) => {
    const lang: VolumeTextLang = found[i] ?? previous ?? firstKnown;
    previous = lang;
    const last = blocks[blocks.length - 1];
    if (last && last.lang === lang) last.lines.push(line);
    else blocks.push({ lang, lines: [line] });
  });
  return blocks;
}

function profileOf(settings: SettingsLike, lang: VolumeLang): VolumeProfile {
  const en = lang === "en";
  const bioEn = text(settings, "profileBioEn");
  const blocks = en
    ? bioEn
      ? languageBlocks(bioEn, "en")
      : // 英語の紹介が無いサイトは、日本語の紹介のうち日本語でない段（英語・繁體中文）だけを出す。
        languageBlocks(text(settings, "profileBio"), "ja").filter((block) => block.lang !== "ja")
    : languageBlocks(text(settings, "profileBio"), "ja");
  // 本の言葉の段を先に。ほかの言葉の段は、書いた順のままそのあとに。英語の段の「'」は「’」に。
  const typeset = blocks.map((block) => (block.lang === "en" ? { ...block, lines: block.lines.map(curlyApostrophes) } : block));
  const ordered = [...typeset.filter((block) => block.lang === lang), ...typeset.filter((block) => block.lang !== lang)];
  const links: VolumeLink[] = [];
  for (const [urlKey, labelKey, fallback] of [
    ["profileInstagram", "snsLabelInstagram", "Instagram"],
    ["profileTwitter", "snsLabelTwitter", "X"],
    ["profileNote", "snsLabelNote", "note"],
  ] as const) {
    const href = text(settings, urlKey);
    if (/^https?:\/\//.test(href)) links.push({ label: text(settings, labelKey) || fallback, href });
  }
  // 地域・流れは撮影のご依頼の頁に移した（2026-12-11 夜）。奥付には一行だけ残し、頁へのリンクを置く。
  // 依頼の一文（homeCtaText）は日本語の欄しか無いので、英語の本は今までの英語のプロフィールと同じ一文にする。
  const lead = text(settings, "homeCtaText");
  const ask = en ? [VOLUME_DEFAULTS.en.askLead] : [lead].filter(Boolean);
  const photo = text(settings, "profilePhotoUrl");
  return {
    blocks: ordered,
    photo: photo && profilePhotoLayout(text(settings, "profileLayout")) !== "quiet" ? photo : null,
    links,
    askTitle: askTitleOf(settings, lang),
    ask,
    askHref: volumePathFor("/contact", lang),
  };
}

/** 撮影のご依頼の題。英語の本は、設定の題が欧字だけのときだけ使う（日本語の題を英語の本に出さない）。 */
function askTitleOf(settings: SettingsLike, lang: VolumeLang): string {
  const own = text(settings, "homeCtaTitle");
  if (lang === "en") return own && !CJK_TEXT.test(own) ? own : VOLUME_DEFAULTS.en.askTitle;
  return own || VOLUME_DEFAULTS.ja.askTitle;
}

/**
 * 流れの文を段に分ける（「ご相談 → 日程と場所のすり合わせ → 撮影 → 1週間でデータ納品、という流れです。」→ 4段）。
 * 英語の文も同じ（「The usual flow: initial consultation → … → final images delivered within one week.」→ 4段。
 * 頭の「The usual flow:」を外し、段の頭を大文字にする）。矢印で2段以上に分けられないときは空（文のまま出す）。
 */
export function flowSteps(value: string): string[] {
  const parts = value
    .split(/\s*(?:→|⇒|➡|->)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [];
  parts[0] = parts[0]!.replace(/^[^:：]{1,40}[:：]\s*/, "");
  const last = parts.length - 1;
  parts[last] = parts[last]!.replace(/[、,，]?\s*(?:という|の)流れです。?$/, "").replace(/[。.]$/, "").trim();
  return parts.map((part) => part.replace(/^[a-z]/, (c) => c.toUpperCase())).filter(Boolean);
}

/** 相談の用件。サイト制作（Portfolio Kit）と月々点検の用件は外し、名前は本の言葉にそろえる。 */
const SUBJECT_NAMES: Record<VolumeLang, Record<string, string>> = {
  ja: {
    Shooting: "撮影",
    撮影依頼: "撮影",
    "Press / Media": "取材",
    Collaboration: "コラボレーション",
    Other: "その他",
  },
  // 今までの英語の依頼のページ（web/pages/contact.tsx の EN_SUBJECT_TRANSLATIONS）と同じ名前。
  en: {
    撮影: "Shooting",
    撮影依頼: "Shooting",
    取材: "Press / Media",
    コラボレーション: "Collaboration",
    その他: "Other",
  },
};
export function askSubjects(value: unknown, lang: VolumeLang = "ja"): string[] {
  const fallback = VOLUME_DEFAULTS[lang].subjects;
  const raw = typeof value === "string" && value.trim() ? value.split(",") : fallback;
  const skip = new Set([monthlyReviewSubject("ja"), monthlyReviewSubject("en")]);
  const names = SUBJECT_NAMES[lang];
  const out = [
    ...new Set(
      raw
        .map((option) => option.trim())
        .filter((option) => option && !isPortfolioKitSubject(option) && !skip.has(option))
        .map((option) => names[option] ?? option)
        // 英語の本では、訳の無い日本語の用件を出さない。
        .filter((option) => lang === "ja" || !CJK_TEXT.test(option)),
    ),
  ];
  return out.length ? out : [...fallback];
}

/** 相談のフォームの確かめ（今までの Contact と同じ決まり）。足りない欄ごとの文を返す。 */
export function inquiryErrors(
  fields: { get(name: string): unknown },
  lang: VolumeLang = "ja",
): Partial<Record<"name" | "email" | "message", string>> {
  const words = VOLUME_DEFAULTS[lang].errors;
  const value = (name: string) => String(fields.get(name) ?? "").trim();
  const errors: Partial<Record<"name" | "email" | "message", string>> = {};
  if (!value("name")) errors.name = words.name;
  const email = value("email");
  if (!email) errors.email = words.email;
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = words.emailFormat;
  if (!value("message")) errors.message = words.message;
  return errors;
}

/** 英語の本で、日本語の文の中の地名だけを英語にする。訳の分かっている地名だけ。 */
const PLACE_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["東京", "Tokyo"],
  ["京都", "Kyoto"],
  ["大阪", "Osaka"],
  ["福岡", "Fukuoka"],
  ["台北", "Taipei"],
  ["臺北", "Taipei"],
];
/** 地名を英語にして、漢字・かなが残らなければその形に（「Still,life 東京」→「Still,life Tokyo」）。残るなら原文のまま（「京都にて」）。 */
function englishPlaces(value: string): string {
  const out = PLACE_NAMES.reduce((text, [ja, en]) => text.split(ja).join(en), value);
  return CJK_TEXT.test(out) ? value : out;
}

/** 依頼の地域を英語の本の書き方に（今までの英語の依頼のページの englishAreasFrom と同じ。「Tokyo / Fukuoka / Taipei」）。 */
function englishAreas(value: string): string {
  const own = latinOnly(value);
  if (own) return own;
  return PLACE_NAMES.map(([ja, en]) => ({ en, at: value.indexOf(ja) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(({ en }) => en)
    .filter((en, i, all) => all.indexOf(en) === i)
    .join(" / ");
}

const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** 会期の日付（「2026年11月1日〜3日」「11月30日（土）〜12月2日（月）」）。年は無くてもよい。 */
const JA_DATE_RANGE =
  /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*[（(][^）)]{1,3}[）)])?(?:\s*[〜~～\-–—]\s*(?:(\d{4})\s*年\s*)?(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*日(?:\s*[（(][^）)]{1,3}[）)])?)?/;

type Day = { y: number | null; m: number; d: number };
const dayText = (day: Day, withMonth: boolean, withYear: boolean) =>
  [day.d, withMonth ? MONTHS_EN[day.m - 1] : null, withYear && day.y ? day.y : null].filter((part) => part != null).join(" ");

/**
 * 展示の会期を英語の本の書き方にする（「日藝祭 2026年11月1日〜3日」→「日藝祭, 1–3 November 2026」）。
 * 日付と分かっている地名（東京など）だけを英語にし、催しの名前は訳さずに原文のまま残す。
 * 日付が読めなければ、地名だけを英語にして返す。
 */
export function englishDates(value: string): string {
  const source = value.trim();
  const match = source.match(JA_DATE_RANGE);
  if (!match || match.index === undefined) return englishPlaces(source);
  const [whole, y1, m1, d1, y2, m2, d2] = match;
  const start: Day = { y: y1 ? Number(y1) : null, m: Number(m1), d: Number(d1) };
  const end: Day | null = d2 ? { y: y2 ? Number(y2) : start.y, m: m2 ? Number(m2) : start.m, d: Number(d2) } : null;
  if ([start.m, end?.m ?? 1].some((m) => m < 1 || m > 12)) return englishPlaces(source);
  let date: string;
  if (!end || (end.y === start.y && end.m === start.m && end.d === start.d)) date = dayText(start, true, true);
  else if (end.y !== start.y) date = `${dayText(start, true, true)} – ${dayText(end, true, true)}`;
  else if (end.m !== start.m) date = `${dayText(start, true, false)} – ${dayText(end, true, true)}`;
  else date = `${start.d}–${dayText(end, true, true)}`;
  const before = englishPlaces(source.slice(0, match.index).trim());
  const after = englishPlaces(source.slice(match.index + whole.length).trim());
  return [before, [date, after].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

function planOf(source: VolumePlanSource): VolumePlan | null {
  const trim = (value: string | null | undefined) => (value ?? "").trim();
  const plan = {
    title: trim(source.title),
    price: trim(source.price),
    points: trim(source.features)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    description: trim(source.description),
    note: trim(source.note),
  };
  return plan.title || plan.price ? plan : null;
}

export type VolumeInput = {
  settings: SettingsLike;
  /** 公開のシリーズ（`/api/series`）。 */
  series: readonly VolumeShelf[];
  /** 公開の仕事（`/api/series?kind=work`）。 */
  works: readonly VolumeShelf[];
  /** 公開の写真の一覧。管理画面で並べた順（web/lib/photo-sort.ts の "manual"）で渡す。 */
  photos: readonly VolumeSourcePhoto[];
  /** 「ページの写真 → 表紙」で選んだ写真（`/api/hero-photos`）。 */
  hero: readonly VolumeSourcePhoto[];
  /** 公開中の展示（shared/exhibitions.ts の publicExhibitions と exhibitionEntryPhotos）。 */
  exhibitions: readonly VolumeExhibitionSource[];
  /** 公開している料金の案（`/api/pricing`）。読めなければ空。 */
  plans?: readonly VolumePlanSource[];
  /** 本の言葉（住所の `/en` で決まる。shared/volume-path.ts の volumeLangOf）。無ければ日本語。 */
  lang?: VolumeLang;
};

export function buildVolumeBook(input: VolumeInput): VolumeBook {
  const lang = input.lang ?? "ja";
  const copy = VOLUME_COPY[lang];
  const name = text(input.settings, "siteName") || text(input.settings, "profileName") || "江口秋";
  const nameEn = text(input.settings, "siteNameEn") || text(input.settings, "profileNameEn");
  // 代替文の撮影者は本の言葉の名前（英語の本は「Aki Eguchi」）。
  const photographerName = lang === "en" ? nameEn || name : name;
  const byId = new Map(input.photos.map((photo) => [photo.id, photo]));
  const byUrl = new Map(input.photos.map((photo) => [photo.url, photo]));

  const shelves = volumeShelfOrder(input.series, input.works);
  const chapters: VolumeChapter[] = [];
  for (const shelf of shelves) {
    const members = input.photos.filter((photo) => inShelf(photo, shelf.id));
    const coverSource =
      (shelf.coverPhotoId != null ? byId.get(shelf.coverPhotoId) : undefined) ??
      (shelf.coverUrl ? byUrl.get(shelf.coverUrl) : undefined) ??
      members[0];
    const count = typeof shelf.photoCount === "number" && shelf.photoCount > 0 ? shelf.photoCount : members.length;
    if (count === 0 || !coverSource) continue;
    const years = digitalYears(members);
    const kind = shelf.kind === "work" ? "work" : "series";
    chapters.push({
      kind,
      slug: shelf.slug,
      path: volumePathFor(`/${kind}/${encodeURIComponent(shelf.slug)}`, lang),
      title: shelf.title,
      dark: false,
      cover: volumePhoto(coverSource, { photographerName, seriesName: shelf.title, lang }),
      count,
      meta: [(shelf.subtitle ?? "").trim(), years, copy.photos(count)].filter(Boolean),
      text: (shelf.statement ?? "").trim(),
      photos: null,
    });
  }
  for (const show of input.exhibitions) {
    if (show.photos.length === 0) continue;
    const photos = show.photos.map((photo) => volumePhoto(photo, { photographerName, seriesName: show.title, lang }));
    const dates = show.dates.trim();
    chapters.push({
      kind: "exhibition",
      slug: show.slug,
      path: volumePathFor(`/exhibition/${encodeURIComponent(show.slug)}`, lang),
      title: show.title,
      dark: true,
      cover: photos[0] ?? null,
      count: photos.length,
      meta: [lang === "en" ? englishDates(dates) : dates, copy.photos(photos.length)].filter(Boolean),
      text: show.text.trim(),
      photos,
    });
  }

  const film: VolumeFilmSection[] = [];
  const frames = filmFrames(
    input.photos,
    shelves.map((shelf) => ({ id: shelf.id, title: shelf.title })),
  );
  for (const frame of frames) {
    const other = frame.section === FILM_OTHER_SECTION;
    const label = other ? VOLUME_DEFAULTS[lang].filmOther : frame.section;
    const last = film[film.length - 1];
    // 「そのほか」は作品の名前ではないので、代替文に作品として入れない（「そのほかシリーズより」にしない）。
    const photo = volumePhoto(frame.photo, { photographerName, seriesName: other ? null : frame.section, lang });
    if (last && last.label === label) last.frames.push(photo);
    else film.push({ label, frames: [photo] });
  }

  const heroSource = input.hero.find((photo) => byId.has(photo.id)) ?? input.hero[0];
  const lead = heroSource ? volumePhoto(heroSource, { photographerName, lang }) : (chapters[0]?.cover ?? null);

  return {
    lang,
    bilingual: PUBLIC_EN_CONTENT_KEYS.some((key) => text(input.settings, key) !== ""),
    paths: { home: volumePathFor("/", lang), info: volumePathFor("/info", lang), film: volumePathFor("/film", lang) },
    name,
    nameEn,
    lead,
    chapters,
    film,
    filmCount: frames.length,
    profile: profileOf(input.settings, lang),
    ask: askOf(input, chapters, shelves, photographerName, lang),
  };
}

/** 撮影のご依頼の章。今までの依頼のページ（web/pages/contact.tsx・develop-list.tsx の Portrait）と同じ設定から組む。 */
function askOf(
  input: VolumeInput,
  chapters: readonly VolumeChapter[],
  shelves: readonly VolumeShelf[],
  photographerName: string,
  lang: VolumeLang,
): VolumeAsk | null {
  const settings = input.settings;
  const en = lang === "en";
  const words = VOLUME_DEFAULTS[lang];
  const siteUrl = text(settings, "siteUrl");
  const endpoint = usableContactEndpoint(settings?.formspreeUrl);
  const lead = text(settings, "homeCtaText");
  if (!endpoint && !lead) return null;
  // 作例は Portrait のページと同じ写真（管理画面で選んだ写真。無ければ分類が人物の写真）を、管理画面の並びで。
  const examples = developListPhotos(
    "portrait",
    [...input.photos],
    typeof settings?.developPortraitIds === "string" ? settings.developPortraitIds : null,
  ).map((photo) =>
    // 代替文の作品名は、その写真が入っている作品（「撮影のご依頼」という作品は無い）。
    volumePhoto(photo, { photographerName, seriesName: shelves.find((shelf) => inShelf(photo, shelf.id))?.title ?? null, lang }),
  );
  // 英語の本には料金を載せない（2026-12-12、オーナー「英語版には料金を載せない」）。英語で書いた案があっても出さない。
  // 値段の代わりに、よくある質問の3つめで見積もりの頼み方を伝える。
  const plans = en ? [] : (input.plans ?? []).map(planOf).filter((plan): plan is VolumePlan => !!plan);
  const owner = isServiceOwnerSite(siteUrl || undefined, undefined);
  // 撮影の相談の案内（頭の文・よくある質問）は shared/photography-inquiry.ts。英語の本は、よくある質問だけ英語にした物を出し、
  // 頭の文は管理画面の英語の欄（contactIntroEn）を使う。どちらも持ち主のサイトだけ。
  const inquiry = en ? null : photographyInquiryFor(siteUrl || undefined);
  const faq: ReadonlyArray<{ q: string; a: string }> = en ? (owner ? PHOTOGRAPHY_QUESTIONS_EN : []) : (inquiry?.questions ?? []);
  const flowText = en ? englishText(text(settings, "contactFlowEn")) : text(settings, "contactFlow");
  const areas = en ? englishText(text(settings, "contactAreasEn")) || englishAreas(text(settings, "contactAreas")) : text(settings, "contactAreas");
  const intro = en
    ? englishText(text(settings, "contactIntroEn")) || words.askIntro
    : inquiry
      ? // 公開サイトはフォームの下にこの一文を置くが、本では章の頭に置き、フォームは章の終わりにある。
        inquiry.intro.replace("このフォームから", "下のフォームから")
      : text(settings, "contactIntro");
  // 見開きと頁の頭の添え書きは、料金の名前と値段（無ければ依頼の一文。英語の本は撮影する地域）。
  const meta = plans.length
    ? plans.map((plan) => [plan.title, plan.price].filter(Boolean).join(" "))
    : en
      ? [areas].filter(Boolean)
      : [lead].filter(Boolean);
  return {
    kind: "ask",
    slug: "contact",
    path: volumePathFor("/contact", lang),
    title: askTitleOf(settings, lang),
    dark: false,
    cover: examples[0] ?? null,
    count: examples.length,
    meta,
    text: intro,
    photos: examples,
    plans,
    areas,
    flow: flowSteps(flowText),
    flowText,
    faq: faq.map(({ q, a }) => ({ q, a })),
    cases: chapters
      .filter((chapter) => chapter.kind === "work")
      .map((chapter) => ({ title: chapter.title, path: chapter.path, count: chapter.count })),
    form: endpoint
      ? {
          endpoint,
          email: usableContactEmail(settings?.contactEmail),
          siteUrl,
          subjects: askSubjects(settings?.contactSubjectOptions, lang),
          note: en ? englishText(text(settings, "contactNoteEn")) || words.askNote : text(settings, "contactNote"),
          english: en ? "" : text(settings, "contactEnglishNote"),
          sent: (en ? englishText(text(settings, "contactSentMessage")) : text(settings, "contactSentMessage")) || words.sent,
          error: (en ? englishText(text(settings, "contactErrorMessage")) : text(settings, "contactErrorMessage")) || words.error,
        }
      : null,
    tokyo: owner,
  };
}

export type VolumeRoute =
  | { view: "home"; anchor: "info" | null }
  | { view: "work"; chapter: VolumeChapter }
  | { view: "film" };

/**
 * 住所から、本のどこを開くか。知らない作品なら null（今までの形の「見つかりませんでした」に任せる）。
 * `/contact` は撮影のご依頼の章。章が無いサイトと、月々点検の相談（`?inquiry=monthly-review`）は今までの形に任せる。
 * 英語の本の住所（`/en/...`）も同じ決まりで読む（本は住所の言葉で組んで渡す。web/pages/volume.tsx）。
 */
export function volumeRoute(
  pathname: string,
  chapters: readonly VolumeChapter[],
  ask: VolumeAsk | null = null,
  search = "",
): VolumeRoute | null {
  if (!isVolumePath(pathname)) return null;
  const path = baseVolumePath(pathname);
  if (path === "/") return { view: "home", anchor: null };
  if (path === "/info") return { view: "home", anchor: "info" };
  if (path === "/film") return { view: "film" };
  if (path === "/contact") {
    let monthly = false;
    try {
      monthly = new URLSearchParams(search).get("inquiry") === "monthly-review";
    } catch {
      monthly = false;
    }
    return ask && !monthly ? { view: "work", chapter: ask } : null;
  }
  const match = path.match(VOLUME_CHAPTER_PATH);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[2]!);
  } catch {
    return null;
  }
  const exhibition = match[1] === "exhibition";
  const chapter = chapters.find((entry) => entry.slug === slug && (entry.kind === "exhibition") === exhibition);
  return chapter ? { view: "work", chapter } : null;
}
