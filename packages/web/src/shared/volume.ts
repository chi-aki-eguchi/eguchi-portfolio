/**
 * 新しい形「一冊の写真集」（volume）。表紙 → 作品の見開き → Film → 奥付 と、一冊の本のようにめくる。
 *
 * 2026-12-11、オーナー「ok」で、試作（scratch/site-next-20261209、2026-12-10 にオーナー「かなりかっこいい」）を
 * 本番の中に組み始めた。いまは下書き。住所に `?design=volume` を付け、管理画面にログインしている人にだけ
 * 見える（web/lib/volume-preview.ts）。ほかの人が見る公開サイトは今までのまま。
 *
 * ここは API の中身から本の中身を組む計算だけを置く。画面は web/pages/volume.tsx、
 * 動きは web/components/volume/volume-controller.ts。
 *
 * - 作品の章は、管理画面のシリーズの順（シリーズと仕事を sortOrder で混ぜる）。そのあとに公開中の展示。
 * - 本の表紙は、管理画面「ページの写真 → 表紙」で選んだ先頭の1枚。選んでいなければ最初の章の表紙。
 * - 期間（「2024–2025」）はデジタルの写真の撮影日からだけ組む。フィルムの `shotAt` は複写した日
 *   （shared/photo-alt.ts・web/lib/book.ts と同じ判断）。
 * - Film は FILM のページと同じ並び（shared/film.ts の filmFrames）。作品ごと、最後に「そのほか」。
 * - 撮影のご依頼（`/contact`）は、Film のあと・奥付の前の見開きから開く（2026-12-11 夜、オーナー「全体の構成とかは？」に
 *   「撮影のご依頼を本の一章にする」と答えた）。作例は Portrait と同じ写真（選んだ写真、無ければ分類が人物の写真）、
 *   料金・地域・流れ・よくある質問・相談の送り先は、今までの依頼のページ（web/pages/contact.tsx）と同じ設定から読む。
 */
import { isPortfolioKitSubject } from "./contact-defaults";
import { usableContactEmail, usableContactEndpoint } from "./contact-settings";
import { developListPhotos } from "./develop-structure";
import { filmFrames, isFilmPhoto } from "./film";
import { orientedDimensions } from "./image-url";
import { monthlyReviewSubject } from "./monthly-review-inquiry";
import { photoAltText, type AltTextPhoto } from "./photo-alt";
import { photographyInquiryFor } from "./photography-inquiry";
import { profilePhotoLayout } from "./profile-photo";
import { isServiceOwnerSite } from "./service-visibility";
import { VOLUME_CHAPTER_PATH, isVolumePath, tidyVolumePath } from "./volume-path";

export { isVolumePath };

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
  /** 章のページの住所（今までのサイトと同じ住所。名刺・QR から来た人もそのまま開ける）。 */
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

export type VolumeProfile = {
  lines: string[];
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

/** 英字だけの題（字の組み方を変える）。 */
export function isLatinTitle(title: string): boolean {
  return /^[\x20-\x7e]+$/.test(title);
}

/** 大きさの分からない写真は、縦の 4:5 として置く。 */
const FALLBACK_SIZE = { w: 2560, h: 3200 };

export function volumePhoto(
  photo: VolumeSourcePhoto,
  context: { photographerName?: string | null; seriesName?: string | null } = {},
): VolumePhoto {
  const size = orientedDimensions(photo.width, photo.height, photo.rotationDeg);
  const known = !!size.width && !!size.height;
  return {
    id: photo.id,
    w: known ? size.width! : FALLBACK_SIZE.w,
    h: known ? size.height! : FALLBACK_SIZE.h,
    url: photo.url,
    thumbUrl: photo.thumbUrl ?? null,
    mediumUrl: photo.mediumUrl ?? null,
    rotationDeg: photo.rotationDeg ?? null,
    alt: photoAltText(photo, context),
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

function profileOf(settings: SettingsLike): VolumeProfile {
  const lines = text(settings, "profileBio")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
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
  const ask = [text(settings, "homeCtaText")].filter(Boolean);
  const photo = text(settings, "profilePhotoUrl");
  return {
    lines,
    photo: photo && profilePhotoLayout(text(settings, "profileLayout")) !== "quiet" ? photo : null,
    links,
    askTitle: text(settings, "homeCtaTitle") || "撮影のご依頼",
    ask,
    askHref: "/contact",
  };
}

/**
 * 流れの文を段に分ける（「ご相談 → 日程と場所のすり合わせ → 撮影 → 1週間でデータ納品、という流れです。」→ 4段）。
 * 矢印で2段以上に分けられないときは空（文のまま出す）。
 */
export function flowSteps(value: string): string[] {
  const parts = value
    .split(/\s*(?:→|⇒|➡|->)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [];
  const last = parts.length - 1;
  parts[last] = parts[last]!.replace(/[、,，]?\s*(?:という|の)流れです。?$/, "").replace(/[。.]$/, "").trim();
  return parts.filter(Boolean);
}

/** 相談の用件。サイト制作（Portfolio Kit）と月々点検の用件は外し、英語の名前は日本語にする。 */
const SUBJECT_JA: Record<string, string> = {
  Shooting: "撮影",
  撮影依頼: "撮影",
  "Press / Media": "取材",
  Collaboration: "コラボレーション",
  Other: "その他",
};
const DEFAULT_SUBJECTS = ["撮影", "取材", "コラボレーション", "その他"];
export function askSubjects(value: unknown): string[] {
  const raw = typeof value === "string" && value.trim() ? value.split(",") : DEFAULT_SUBJECTS;
  const skip = new Set([monthlyReviewSubject("ja"), monthlyReviewSubject("en")]);
  const out = [
    ...new Set(
      raw
        .map((option) => option.trim())
        .filter((option) => option && !isPortfolioKitSubject(option) && !skip.has(option))
        .map((option) => SUBJECT_JA[option] ?? option),
    ),
  ];
  return out.length ? out : DEFAULT_SUBJECTS;
}

/** 相談のフォームの確かめ（今までの Contact と同じ決まり）。足りない欄ごとの文を返す。 */
export function inquiryErrors(fields: { get(name: string): unknown }): Partial<Record<"name" | "email" | "message", string>> {
  const value = (name: string) => String(fields.get(name) ?? "").trim();
  const errors: Partial<Record<"name" | "email" | "message", string>> = {};
  if (!value("name")) errors.name = "お名前を入力してください。";
  const email = value("email");
  if (!email) errors.email = "メールアドレスを入力してください。";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "メールアドレスの形式をご確認ください。";
  if (!value("message")) errors.message = "ご相談の内容を入力してください。";
  return errors;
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
};

export function buildVolumeBook(input: VolumeInput): VolumeBook {
  const name = text(input.settings, "siteName") || text(input.settings, "profileName") || "江口秋";
  const nameEn = text(input.settings, "siteNameEn") || text(input.settings, "profileNameEn");
  const photographerName = name;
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
    chapters.push({
      kind: shelf.kind === "work" ? "work" : "series",
      slug: shelf.slug,
      path: `/${shelf.kind === "work" ? "work" : "series"}/${encodeURIComponent(shelf.slug)}`,
      title: shelf.title,
      dark: false,
      cover: volumePhoto(coverSource, { photographerName, seriesName: shelf.title }),
      count,
      meta: [(shelf.subtitle ?? "").trim(), years, `${count}枚`].filter(Boolean),
      text: (shelf.statement ?? "").trim(),
      photos: null,
    });
  }
  for (const show of input.exhibitions) {
    if (show.photos.length === 0) continue;
    const photos = show.photos.map((photo) => volumePhoto(photo, { photographerName, seriesName: show.title }));
    chapters.push({
      kind: "exhibition",
      slug: show.slug,
      path: `/exhibition/${encodeURIComponent(show.slug)}`,
      title: show.title,
      dark: true,
      cover: photos[0] ?? null,
      count: photos.length,
      meta: [show.dates.trim(), `${photos.length}枚`].filter(Boolean),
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
    const last = film[film.length - 1];
    const photo = volumePhoto(frame.photo, { photographerName, seriesName: frame.section });
    if (last && last.label === frame.section) last.frames.push(photo);
    else film.push({ label: frame.section, frames: [photo] });
  }

  const heroSource = input.hero.find((photo) => byId.has(photo.id)) ?? input.hero[0];
  const lead = heroSource ? volumePhoto(heroSource, { photographerName }) : (chapters[0]?.cover ?? null);

  return {
    name,
    nameEn,
    lead,
    chapters,
    film,
    filmCount: frames.length,
    profile: profileOf(input.settings),
    ask: askOf(input, chapters, shelves, photographerName),
  };
}

/** 撮影のご依頼の章。今までの依頼のページ（web/pages/contact.tsx・develop-list.tsx の Portrait）と同じ設定から組む。 */
function askOf(
  input: VolumeInput,
  chapters: readonly VolumeChapter[],
  shelves: readonly VolumeShelf[],
  photographerName: string,
): VolumeAsk | null {
  const settings = input.settings;
  const siteUrl = text(settings, "siteUrl");
  const endpoint = usableContactEndpoint(settings?.formspreeUrl);
  const lead = text(settings, "homeCtaText");
  if (!endpoint && !lead) return null;
  const title = text(settings, "homeCtaTitle") || "撮影のご依頼";
  // 作例は Portrait のページと同じ写真（管理画面で選んだ写真。無ければ分類が人物の写真）を、管理画面の並びで。
  const examples = developListPhotos(
    "portrait",
    [...input.photos],
    typeof settings?.developPortraitIds === "string" ? settings.developPortraitIds : null,
  ).map((photo) =>
    // 代替文の作品名は、その写真が入っている作品（「撮影のご依頼」という作品は無い）。
    volumePhoto(photo, { photographerName, seriesName: shelves.find((shelf) => inShelf(photo, shelf.id))?.title ?? null }),
  );
  const plans = (input.plans ?? []).map(planOf).filter((plan): plan is VolumePlan => !!plan);
  const owner = isServiceOwnerSite(siteUrl || undefined, undefined);
  const inquiry = photographyInquiryFor(siteUrl || undefined);
  const flowText = text(settings, "contactFlow");
  return {
    kind: "ask",
    slug: "contact",
    path: "/contact",
    title,
    dark: false,
    cover: examples[0] ?? null,
    count: examples.length,
    // 見開きと頁の頭の添え書きは、料金の名前と値段（無ければ依頼の一文）。
    meta: plans.length ? plans.map((plan) => [plan.title, plan.price].filter(Boolean).join(" ")) : lead ? [lead] : [],
    // 公開サイトはフォームの下にこの一文を置くが、本では章の頭に置き、フォームは章の終わりにある。
    text: inquiry ? inquiry.intro.replace("このフォームから", "下のフォームから") : text(settings, "contactIntro"),
    photos: examples,
    plans,
    areas: text(settings, "contactAreas"),
    flow: flowSteps(flowText),
    flowText,
    faq: inquiry ? inquiry.questions.map(({ q, a }) => ({ q, a })) : [],
    cases: chapters
      .filter((chapter) => chapter.kind === "work")
      .map((chapter) => ({ title: chapter.title, path: chapter.path, count: chapter.count })),
    form: endpoint
      ? {
          endpoint,
          email: usableContactEmail(settings?.contactEmail),
          siteUrl,
          subjects: askSubjects(settings?.contactSubjectOptions),
          note: text(settings, "contactNote"),
          english: text(settings, "contactEnglishNote"),
          sent: text(settings, "contactSentMessage") || "送信しました。",
          error: text(settings, "contactErrorMessage") || "送信できませんでした。もう一度お試しください。",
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
 */
export function volumeRoute(
  pathname: string,
  chapters: readonly VolumeChapter[],
  ask: VolumeAsk | null = null,
  search = "",
): VolumeRoute | null {
  const path = tidyVolumePath(pathname);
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
