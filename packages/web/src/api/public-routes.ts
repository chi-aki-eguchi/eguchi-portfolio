import { isDevelopOnlyPath } from "../shared/develop-structure";
import { EXHIBITION_LIST_PATH, exhibitionSlugFromPath } from "../shared/exhibitions";
import { isFilmPath } from "../shared/film";
import { isOneframePath } from "../shared/oneframe";
import { tokyoLangFromPath } from "../shared/tokyo-shoot";

const SPA_STATIC_PATHS = new Set([
  "/",
  "/gallery",
  "/series",
  // Work の棚（2026-08-31）。**ここに無いと HTTP 404 を返す。**画面は SPA が
  // 描くので開いても気づけず、本番で実際にそうなっていた（開発サーバは何でも
  // 200 を返すため、手元でも気づけない）。
  "/work",
  "/about",
  "/profile",
  "/contact",
  "/privacy",
  "/privacy/en",
  "/terms",
  "/terms/en",
  // /en/* は英語文未入力でも直接アクセスでJPフォールバック表示するため常に200
  "/en/about",
  "/en/contact",
  "/portfolio-kit",
  "/portfolio-kit/consult",
  "/portfolio-kit/guide",
  "/portfolio-kit/en",
  "/portfolio-kit/start",
  "/start",
  "/start/en",
  "/admin",
  "/admin/login",
  "/admin/pdf",
  // 新しい構成のページに出す写真を選ぶ画面（2026-10-11）。
  "/admin/pages",
  "/admin/words",
  // LPから誘導する公開デモ。未掲載だと直接アクセス/リロードがHTTP 404になり
  // 監視・リンク検査で「存在しないページ」扱いされる(Codexデバッグ 2026-07-20 P2)
  "/admin/demo",
]);

const CANONICAL_PATH_ALIASES: Record<string, string> = {
  "/profile": "/about",
  "/service": "/portfolio-kit",
  "/service/en": "/portfolio-kit/en",
  "/service/start": "/portfolio-kit/start",
  "/service/start/en": "/start/en",
  "/portfolio-kit/start/en": "/start/en",
};

export function normalizeSpaPathname(pathname: string): string {
  if (pathname === "/") return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

export function canonicalPortfolioKitPath(pathname: string): string {
  const normalized = normalizeSpaPathname(pathname);
  return CANONICAL_PATH_ALIASES[normalized] ?? normalized;
}

/** Empty Work shelves are not useful landing pages. Keep the route temporary:
 * it starts working automatically as soon as the first published Work exists. */
export function shouldRedirectEmptyWorkShelf(
  pathname: string,
  hasPublishedWork: boolean | null,
): boolean {
  return normalizeSpaPathname(pathname) === "/work" && hasPublishedWork === false;
}

export function canonicalSpaRedirectUrl(
  requestUrl: string,
  publicOrigin: string,
  pathname: string,
): string {
  const redirectUrl = new URL(requestUrl);
  const origin = new URL(publicOrigin);
  redirectUrl.protocol = origin.protocol;
  redirectUrl.host = origin.host;
  redirectUrl.pathname = normalizeSpaPathname(pathname);
  return redirectUrl.toString();
}

export function isSeriesDetailPath(pathname: string): boolean {
  // 棚が2つ（`series` / `work`）。1本ぶんのURLは棚で変わるが、**扱いは同じ**
  // ——実在すれば 200、無ければ 404。
  return /^\/(series|work)\/[^/]+$/.test(normalizeSpaPathname(pathname));
}

/**
 * `/photo/:id` を写真のidに割る。写真ページでなければ null。
 *
 * **なぜ増やしたか。**画像検索や共有から、一覧ではなく該当する1枚へ直接
 * 着地できるようにするため。検索対象にする条件は別の安全弁で管理する。
 */
export function photoDetailId(pathname: string): number | null {
  // Reject alternate spellings such as `/photo/01`: accepting them would make
  // the same database row indexable at multiple self-canonical URLs.
  const match = normalizeSpaPathname(pathname).match(
    /^\/photo\/([1-9]\d{0,8})$/,
  );
  if (!match) return null;
  const id = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function isPhotoDetailPath(pathname: string): boolean {
  return photoDetailId(pathname) !== null;
}

/** 展示の一覧（/exhibition）か、1件のページ（/exhibition/:slug）。 */
export function isExhibitionPath(pathname: string): boolean {
  const normalized = normalizeSpaPathname(pathname);
  return normalized === EXHIBITION_LIST_PATH || exhibitionSlugFromPath(normalized) !== null;
}

/** 東京の旅行者向け撮影プラン（/tokyo・/tokyo/en・/tokyo/ja、shared/tokyo-shoot.ts）。 */
export function isTokyoShootPath(pathname: string): boolean {
  return tokyoLangFromPath(normalizeSpaPathname(pathname)) !== null;
}

export function isKnownSpaPath(pathname: string): boolean {
  const normalized = normalizeSpaPathname(pathname);
  return (
    SPA_STATIC_PATHS.has(normalized) ||
    isTokyoShootPath(normalized) ||
    isFilmPath(normalized) ||
    isOneframePath(normalized) ||
    isExhibitionPath(normalized) ||
    isSeriesDetailPath(normalized) ||
    isPhotoDetailPath(normalized)
  );
}

export function htmlStatusForSpaPath(
  pathname: string,
  options: {
    seriesFound?: boolean;
    photoFound?: boolean;
    /** 保存されている構成が新しい構成（siteDesign = "develop"）か。 */
    developStructure?: boolean;
    /** 展示の一覧なら公開中の展示が1件でもあるか、1件のページならその展示が公開中か。 */
    exhibitionFound?: boolean;
    /** オーナー本人のサイト（akieguchi.com）か。本人の撮影プランのページはここにだけ在る。 */
    ownerSite?: boolean;
    /** FILM のページが在るサイトか（shared/film.ts の filmPageAvailable）。 */
    filmPage?: boolean;
    /** ひとコマ東京のラインナップ・QR の先なら、そのロールが公開中か（shared/oneframe.ts）。 */
    oneframeFound?: boolean;
  } = {},
): number {
  const normalized = normalizeSpaPathname(pathname);
  // 東京の撮影プランはオーナー本人の案内。Portfolio Kit を買った人のサイトでは無いページ。
  if (isTokyoShootPath(normalized)) return options.ownerSite ? 200 : 404;
  // FILM は江口秋の版にだけ在る（shared/film.ts）。
  if (isFilmPath(normalized)) return options.filmPage ? 200 : 404;
  // ひとコマ東京は、公開中のロールのページだけが在る（組む前・公開する前は無いページ）。
  if (isOneframePath(normalized)) return options.oneframeFound ? 200 : 404;
  // `/portrait`・`/life`・`/info` は新しい構成のサイトにだけ在る。今までの構成の
  // サイトでは、無いページを 200 で返さない。
  if (isDevelopOnlyPath(normalized)) return options.developStructure ? 200 : 404;
  // 展示の欄は、公開中の展示があるサイトにだけ在る（shared/exhibitions.ts）。
  if (isExhibitionPath(normalized)) return options.exhibitionFound ? 200 : 404;
  if (isSeriesDetailPath(normalized)) return options.seriesFound ? 200 : 404;
  // 存在しない写真のidを 200 で返さない。**シリーズで一度やった失敗**
  // （棚を足したときに `/work/:slug` が 404 で返っていた件）の裏返しで、
  // こちらは「無いものを有ると言う」側の事故になる。
  if (isPhotoDetailPath(normalized)) return options.photoFound ? 200 : 404;
  return SPA_STATIC_PATHS.has(normalized) ? 200 : 404;
}

/**
 * `/series/:slug` / `/work/:slug` を「棚」と「slug」に割る。詳細ページでなければ null。
 *
 * server.ts はここを `/series/` だけで見ていたので、**Work 棚に置いた1本は
 * `/work/:slug` が HTTP 404・noindex・タイトル "Not Found" で返る状態だった**。
 * 画面そのものは正しく描画されるので、ブラウザで見ている限り気づけない。
 * 判定を1か所に集めて、棚が増えても取りこぼさないようにする。
 */
export function seriesDetailRoute(
  pathname: string,
): { shelf: "series" | "work"; slug: string } | null {
  const match = normalizeSpaPathname(pathname).match(
    /^\/(series|work)\/([^/]+)$/,
  );
  if (!match) return null;
  return { shelf: match[1] as "series" | "work", slug: match[2] };
}

/**
 * www とアポックス（www 無し）のどちらか一方へ寄せるためのリダイレクト先。
 * 寄せる必要が無ければ null。
 *
 * **なぜ要るか。**基準URL（`settings.siteUrl` / `SITE_URL`）が空のとき、
 * `siteUrlFrom` はリクエストのホストをそのまま基準にする。その結果
 * `www.akieguchi.com` は canonical も og:url も sitemap も JSON-LD も
 * **自分自身（www）を指す完全な別サイト**として応答していた（2026-09-01 実測）。
 * apex 側も自分を指すので、互いを指さない2つのサイトが並ぶ。検索側から見て
 * 中身が同じ2サイトで、評価がそこで割れる。
 *
 * **安全弁: 「www が付いているかどうかだけが違う、同じホスト」しか飛ばさない。**
 * 基準URLに無関係な値や打ち間違いが入っていても、存在しないホストへ飛ばして
 * サイトを開けなくすることが無い。基準URLが空のときは何もしない（空のときに
 * リクエスト元へ飛ばすと自分自身へのループになる）。
 */
export function canonicalHostRedirect(
  requestUrl: string,
  canonicalOrigin: string | undefined,
): string | null {
  if (!canonicalOrigin) return null;
  let target: URL;
  let current: URL;
  try {
    target = new URL(canonicalOrigin);
    current = new URL(requestUrl);
  } catch {
    return null;
  }
  if (!target.host || target.host === current.host) return null;
  const strip = (h: string) => h.replace(/^www\./i, "");
  // 同じ登録ドメインで、www の有無だけが違うときに限る。
  if (strip(target.host) !== strip(current.host)) return null;
  current.protocol = target.protocol;
  current.host = target.host;
  return current.toString();
}
