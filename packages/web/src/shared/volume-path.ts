/**
 * 新しい形「一冊の写真集」（shared/volume.ts）で描く住所。
 *
 * 下書きの入口（web/components/volume/VolumeGate.tsx）は公開サイトの最初の読み込みに入るので、
 * 本の中身を組む計算（shared/volume.ts）とは分けて、ここには住所の判断だけを置く。
 *
 * 英語の本（2026-12-12）は、日本語の本の住所の頭に `/en` を付けた住所で開く（`/en`・`/en/series/:slug`・
 * `/en/film`・`/en/contact`）。プロフィールだけは今までの英語の住所 `/en/about`（日本語の本の `/info`）。
 * 言葉は住所で決める（docs/specs/i18n-en-spec.md の Phase 3 と同じ）。
 */
export const VOLUME_CHAPTER_PATH = /^\/(series|work|exhibition)\/([^/]+)$/;

export type VolumeLang = "ja" | "en";

/** 末尾の「/」を落とした住所（「/info/」→「/info」）。 */
export function tidyVolumePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** 住所の言葉（`/en` で始まれば英語の本）。 */
export function volumeLangOf(pathname: string): VolumeLang {
  const path = tidyVolumePath(pathname);
  return path === "/en" || path.startsWith("/en/") ? "en" : "ja";
}

/**
 * 言葉の印を外した住所（`/en/series/a` → `/series/a`、`/en/about` → `/info`、`/en` → `/`）。
 * 英語の本に `/en/info` は無いので、印を外さずに返す（本の住所にならない）。
 */
export function baseVolumePath(pathname: string): string {
  const path = tidyVolumePath(pathname);
  if (volumeLangOf(path) === "ja") return path;
  if (path === "/en") return "/";
  const rest = path.slice(3);
  if (rest === "/about") return "/info";
  return rest === "/info" ? path : rest;
}

/** 同じ頁の、その言葉の本の住所（`/info` を英語にすると `/en/about`）。 */
export function volumePathFor(pathname: string, lang: VolumeLang): string {
  const base = baseVolumePath(pathname);
  if (lang === "ja") return base;
  if (base === "/") return "/en";
  if (base === "/info") return "/en/about";
  return `/en${base}`;
}

/**
 * 新しい形で描く住所か（中身が届く前に決める）。ほかの住所は、下書きのあいだも今までの形で描く。
 * `/contact` は撮影のご依頼の章（2026-12-11 夜）。本に章が無いサイトでは、中身が届いてから今までの形に戻す。
 */
export function isVolumePath(pathname: string): boolean {
  const path = baseVolumePath(pathname);
  return path === "/" || path === "/info" || path === "/film" || path === "/contact" || VOLUME_CHAPTER_PATH.test(path);
}
