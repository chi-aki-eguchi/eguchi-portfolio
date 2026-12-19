import { resolve as pathResolve } from "node:path";
import app, { getOriginal, photoWithThumbs } from "./api";
import { db, withRetry, schema } from "./api/database";
import { runStartupMigrations } from "./api/database/migrate";
import { renderCardPage } from "./api/card-page";
import { recordCardScan } from "./api/exhibition-visits";
import { seriesMembership } from "./api/series-membership";
import { eq, and, isNull, inArray } from "drizzle-orm";
import {
  injectOgp,
  siteUrlFrom,
  BUILD_ID,
  ogCardTitleFrom,
  publicPageFallbackText,
} from "./api/ogp";
import { displayNameFrom } from "./api/site-defaults";
import { generateOgCardPng } from "./api/og-card";
import {
  canonicalHostRedirect,
  canonicalPortfolioKitPath,
  canonicalSpaRedirectUrl,
  htmlStatusForSpaPath,
  isSeriesDetailPath,
  photoDetailId,
  seriesDetailRoute,
  shouldRedirectEmptyWorkShelf,
} from "./api/public-routes";
import { contentTypeForStaticPath } from "./api/static-files";
import {
  developDoorCopy,
  developListPhotos,
  isDevelopDesignValue,
  type DevelopListKind,
} from "./shared/develop-structure";
import { bootThemeStyle } from "./api/boot-style";
import { bootSettingsScript } from "./api/boot-settings";
import { earlyPhotosScript } from "./shared/early-photos";
import {
  compressResponse,
  createCompressedAssetCache,
} from "./api/http-compression";
import { settingsVersion } from "./api/settings-version";
import { imageUrlWithParams } from "./shared/image-url";
import {
  heroGeneratedSrcSet,
  heroPreloadAllowed,
} from "./shared/hero-responsive";
import { IMAGE_UPLOAD_REQUEST_MAX_BYTES } from "./shared/upload-limits";
import { SERVER_IDLE_TIMEOUT_SECONDS } from "./api/serve-options";
import { containerMemoryLimitBytes, toMB } from "./api/process-diagnostics";
import { hasPublicEnglishContent } from "./shared/public-english";
import { buildSitemapXml } from "./api/sitemap-xml";
import {
  indexablePhotoIds,
  photoPageDescription,
  photoPageParagraphs,
  photoPageTitle,
} from "./shared/photo-page-text";
import { injectNoscriptFallback } from "./api/spa-fallback";
import {
  buildRoutePreloadTags,
  type ViteManifest,
} from "./api/route-preload";
import {
  isServiceOwnerSite,
  isServiceVisibilityGatedPath,
  resolveServiceVisibility,
} from "./shared/service-visibility";
import { TOKYO_PATHS, tokyoLangFromPath, tokyoPhotoIds } from "./shared/tokyo-shoot";
import { filmPageAvailable } from "./shared/film";
import { ONEFRAME_TITLE, rollFromPath, serialFromPath } from "./shared/oneframe";
import { isFrameOpen, isRollOpen, oneframeMisses } from "./api/oneframe";
import { clientIpFrom } from "./api/security";
import { PORTFOLIO_DISCOVERY_GUIDE } from "./shared/portfolio-guide";
import {
  EXHIBITION_CARD_COOKIE,
  EXHIBITION_CARD_COOKIE_MAX_AGE,
  EXHIBITION_DEFAULTS,
  exhibitionAutomatedVisit,
  exhibitionCardVisitor,
  exhibitionNeedsLibrary,
  exhibitionIsTop,
  exhibitionPhotoList,
  exhibitionShowsWall,
} from "./shared/exhibition";
import {
  EXHIBITION_LIST_PATH,
  EXHIBITION_NAV_LABEL,
  exhibitionDisplayTitle,
  exhibitionEntryPhotos,
  exhibitionPath,
  exhibitionSlugFromPath,
  publicExhibitions,
  type ExhibitionEntry,
} from "./shared/exhibitions";
import { srcFor, srcSetFor } from "./shared/image-presets";
import { INDEXABLE_POLICY_PATHS } from "./shared/policy-content";
import { publicContentVersion } from "./shared/public-content-version";
import {
  DYNAMIC_FAVICON_PATHS,
  generateFaviconAsset,
  type DynamicFaviconPath,
} from "./api/favicon";

// 配布版(DATABASE_PROVIDER=postgres)は起動時に空DBへ自動マイグレーション。
// 本番(turso)は Drizzle migration こそ走らせないが、ensureTursoColumns() が
// 既知カラムの存在確認と欠落時の ALTER TABLE ADD COLUMN を行う(no-op ではない)。
// 失敗時はサーバを起動せず loud に落とす。
try {
  await runStartupMigrations();
} catch {
  process.exit(1);
}

// Prevent unhandled errors from silently crashing the process (shows as
// Railway error page). Log the error and keep the server alive.
process.on("uncaughtException", (err) => {
  console.error("[FATAL] uncaughtException:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[FATAL] unhandledRejection:", reason);
});

const port = Number(process.env.PORT ?? 3000);
const distDir = pathResolve(import.meta.dir, "..", "dist");
const indexPath = `${distDir}/index.html`;

// Cache settings for OGP injection (refresh every 60s)
let settingsCache: Record<string, string> = {};
let settingsCacheTime = 0;
// settings書き込み(POST /admin/settings)で世代が上がると、TTL内でも失効させる。
// 差し替えで旧R2オブジェクトを削除した後のHTMLが最大60秒、削除済みURLを
// 出し続ける穴への対処(2026-07-14 codex-reviewer P2)。同一プロセス前提。
let settingsCacheVersion = -1;
const SETTINGS_TTL = 60_000;

type CachedFavicon = { body: Buffer; contentType: string };
const dynamicFaviconPaths = new Set<string>(DYNAMIC_FAVICON_PATHS);
const faviconCache = new Map<DynamicFaviconPath, CachedFavicon>();
let faviconCacheVersion = -1;

let ogCardCache: Buffer | null = null;
let ogCardCacheVersion = -1;

async function getFavicon(path: DynamicFaviconPath): Promise<CachedFavicon> {
  const version = settingsVersion();
  if (faviconCacheVersion !== version) {
    faviconCache.clear();
    faviconCacheVersion = version;
  }
  const cached = faviconCache.get(path);
  if (cached) return cached;

  const settings = await getSettings();
  const generated = await generateFaviconAsset(
    path,
    settings,
    async (key) => (await getOriginal(key)).buf,
    (error) =>
      console.error(
        "[favicon] profile image unavailable, using monogram:",
        error,
      ),
  );
  if (settingsVersion() !== version) return getFavicon(path);
  faviconCache.set(path, generated);
  return generated;
}

async function getOgCard(): Promise<Buffer> {
  const version = settingsVersion();
  if (ogCardCacheVersion !== version) {
    ogCardCache = null;
    ogCardCacheVersion = version;
  }
  if (ogCardCache) return ogCardCache;

  const settings = await getSettings();
  const generated = await generateOgCardPng(ogCardTitleFrom(settings));
  if (settingsVersion() !== version) return getOgCard();
  ogCardCache = generated;
  return generated;
}

// HTML に入れる設定（/api/settings と同じ中身、api/boot-settings.ts）。設定の版と 60 秒で控える。
let bootSettingsCache: { json: string; time: number; version: number } | null = null;
async function getBootSettingsJson(origin: string): Promise<string | null> {
  const now = Date.now();
  const version = settingsVersion();
  if (bootSettingsCache && now - bootSettingsCache.time < SETTINGS_TTL && bootSettingsCache.version === version)
    return bootSettingsCache.json;
  try {
    // 取り寄せ口そのものを呼ぶ。既定値の当て方まで同じになる。
    const res = await app.fetch(new Request(`${origin}/api/settings`));
    if (!res.ok) return null;
    const json = await res.text();
    const data: unknown = JSON.parse(json);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    bootSettingsCache = { json, time: now, version };
    return json;
  } catch {
    return null;
  }
}

async function getSettings(): Promise<Record<string, string>> {
  const now = Date.now();
  if (
    now - settingsCacheTime < SETTINGS_TTL &&
    settingsCacheVersion === settingsVersion() &&
    Object.keys(settingsCache).length > 0
  ) {
    return settingsCache;
  }
  const version = settingsVersion();
  try {
    const rows = await withRetry(() => db.select().from(schema.siteSettings));
    const s: Record<string, string> = {};
    for (const r of rows) s[r.key] = r.value;
    settingsCache = s;
    settingsCacheTime = now;
    settingsCacheVersion = version;
  } catch (e) {
    console.error("[OGP] settings fetch failed:", e); /* use stale cache */
  }
  return settingsCache;
}

// The OGP/social share image: prefer the first (non-deleted) hero photo — the
// actual front-of-site image — since the legacy `heroPhotoUrl` setting is no longer
// written. Cached 60s; "" means "no hero, fall back to profile/default".
type ImageRef = {
  url: string;
  rotationDeg: number;
  preloadUrl?: string;
  preloadSrcSet?: string;
};
let heroOgCache: ImageRef | null = null;
let heroOgCacheTime = 0;
function socialSourceForPhoto(p: {
  url: string;
  thumbKey?: string | null;
  mediumKey?: string | null;
  width?: number | null;
  height?: number | null;
  rotationDeg?: number | null;
}): ImageRef {
  const rotationDeg = p.rotationDeg ?? 0;
  const mediumUrl = p.mediumKey ? `/api/images/${p.mediumKey}` : "";
  const generated = photoWithThumbs(p);
  return {
    url: mediumUrl || p.url,
    rotationDeg,
    preloadUrl:
      generated.mediumUrl ??
      (mediumUrl ? imageUrlWithParams(mediumUrl, { rotationDeg }) : undefined),
    preloadSrcSet: heroGeneratedSrcSet({
      url: p.url,
      thumbUrl: generated.thumbUrl,
      mediumUrl: generated.mediumUrl,
      width: p.width,
      height: p.height,
      rotationDeg,
    }),
  };
}
async function getHeroOgImage(): Promise<ImageRef> {
  const now = Date.now();
  if (heroOgCache !== null && now - heroOgCacheTime < SETTINGS_TTL)
    return heroOgCache;
  try {
    const heroRows = await withRetry(() =>
      db.select().from(schema.heroPhotos).orderBy(schema.heroPhotos.sortOrder),
    );
    let image: ImageRef = { url: "", rotationDeg: 0 };
    // ヒーロー行ごとの個別クエリ(N+1)を避け、参照写真を1クエリでまとめて引く。
    // 選択規則は従来どおり: sortOrder 順で最初の未削除写真。
    if (heroRows.length > 0) {
      const photoRows = await withRetry(() =>
        db
          .select()
          .from(schema.photos)
          .where(
            and(
              inArray(
                schema.photos.id,
                heroRows.map((hr) => hr.photoId),
              ),
              isNull(schema.photos.deletedAt),
              eq(schema.photos.isPublished, true),
            ),
          ),
      );
      const photoById = new Map(photoRows.map((p) => [p.id, p]));
      for (const hr of heroRows) {
        const p = photoById.get(hr.photoId);
        if (p) {
          image = socialSourceForPhoto(p);
          break;
        }
      }
    }
    heroOgCache = image;
    heroOgCacheTime = now;
  } catch (e) {
    console.error("[OGP] hero image fetch failed:", e); /* use stale/empty */
  }
  return heroOgCache ?? { url: "", rotationDeg: 0 };
}

// 非JSのクローラに渡すリンクの束。<noscript> にこれが無いと、そういう
// クローラから見たサイトはリンクが0本になり、sitemap を読まない限りシリーズの
// ページへ辿り着けない。60秒キャッシュ。失敗時は空（リンク無しで本文だけ出す）。
type NavSeries = { path: string; title: string };
let navSeriesCache: NavSeries[] | null = null;
let navSeriesCacheTime = 0;
async function getNavSeries(): Promise<NavSeries[]> {
  const now = Date.now();
  if (navSeriesCache !== null && now - navSeriesCacheTime < SETTINGS_TTL)
    return navSeriesCache;
  try {
    const rows = await withRetry(() =>
      db
        .select({
          slug: schema.series.slug,
          title: schema.series.title,
          kind: schema.series.kind,
        })
        .from(schema.series)
        .where(eq(schema.series.isPublished, true))
        .orderBy(schema.series.sortOrder),
    );
    navSeriesCache = rows.map((r) => ({
      path: `/${r.kind === "work" ? "work" : "series"}/${encodeURIComponent(r.slug)}`,
      title: r.title,
    }));
    navSeriesCacheTime = now;
  } catch (e) {
    console.error("[fallback] series nav fetch failed:", e);
  }
  return navSeriesCache ?? [];
}

let publishedWorkCache: { value: boolean; ts: number } | null = null;
async function getPublishedWorkAvailability(): Promise<boolean | null> {
  const now = Date.now();
  if (publishedWorkCache && now - publishedWorkCache.ts < SETTINGS_TTL)
    return publishedWorkCache.value;
  try {
    const [row] = await withRetry(() =>
      db
        .select({ id: schema.series.id })
        .from(schema.series)
        .where(
          and(
            eq(schema.series.isPublished, true),
            eq(schema.series.kind, "work"),
          ),
        )
        .limit(1),
    );
    const value = Boolean(row);
    publishedWorkCache = { value, ts: now };
    return value;
  } catch (e) {
    console.error("[work] availability fetch failed:", e);
    return null;
  }
}

// Per-series OGP so a shared /series/:slug link shows that series' own title,
// statement and cover image — not the generic site card. Cached per slug (60s);
// null = unknown/unpublished slug (caller falls back to the generic card).
type SeriesOg = {
  title: string;
  /** 検索結果に出る一文。200字で切る。 */
  desc: string;
  /** 作家の言葉の全文。**切らない**（本文は最初のHTMLに全部入れる）。 */
  body: string;
  image: string;
  imageRotationDeg: number;
  /** 棚。"work" の1本は `/work/:slug`、それ以外は `/series/:slug` にしか無い。 */
  shelf: "series" | "work";
};
const seriesOgCache = new Map<string, { data: SeriesOg | null; ts: number }>();
async function getSeriesOg(slug: string): Promise<SeriesOg | null> {
  const now = Date.now();
  const cached = seriesOgCache.get(slug);
  if (cached && now - cached.ts < SETTINGS_TTL) return cached.data;
  let data: SeriesOg | null = null;
  try {
    const [s] = await withRetry(() =>
      db
        .select()
        .from(schema.series)
        .where(
          and(
            eq(schema.series.slug, slug),
            eq(schema.series.isPublished, true),
          ),
        )
        .limit(1),
    );
    if (s) {
      let image = "";
      let imageRotationDeg = 0;
      if (s.coverPhotoId) {
        const [p] = await withRetry(() =>
          db
            .select()
            .from(schema.photos)
            .where(eq(schema.photos.id, s.coverPhotoId as number)),
        );
        if (p && !p.deletedAt) {
          const socialImage = socialSourceForPhoto(p);
          image = socialImage.url;
          imageRotationDeg = socialImage.rotationDeg;
        }
      }
      data = {
        title: s.title,
        desc: (s.statement || s.subtitle || "").slice(0, 200),
        body: s.statement || "",
        image,
        imageRotationDeg,
        shelf: s.kind === "work" ? "work" : "series",
      };
    }
  } catch (e) {
    console.error("[OGP] series fetch failed:", e); /* fall back to generic */
  }
  seriesOgCache.set(slug, { data, ts: now });
  return data;
}

// 新しい構成の扉（/portrait・/life）を共有したときの写真（2026-10-23）。それまでは
// どの扉も表紙の写真（本番は石の写真）で、Portrait の住所を X や note に貼っても人の写真が
// 出なかった。トップの扉の写真と同じく、そのページの最初の1枚にする（管理画面の並び、
// 選んだ写真があればその順。DevelopHome.tsx・develop-list.tsx と同じ developListPhotos）。
// 60秒キャッシュ。失敗・該当なしは null（呼び出し側は表紙の写真のまま）。
const doorOgCache = new Map<string, { data: ImageRef | null; ts: number }>();
async function getDoorOgImage(
  kind: DevelopListKind,
  picked: string | undefined,
): Promise<ImageRef | null> {
  const key = `${kind}:${picked ?? ""}`;
  const now = Date.now();
  const cached = doorOgCache.get(key);
  if (cached && now - cached.ts < SETTINGS_TTL) return cached.data;
  let data: ImageRef | null = null;
  try {
    const rows = await withRetry(() =>
      db
        .select({
          id: schema.photos.id,
          category: schema.photos.category,
          url: schema.photos.url,
          thumbKey: schema.photos.thumbKey,
          mediumKey: schema.photos.mediumKey,
          width: schema.photos.width,
          height: schema.photos.height,
          rotationDeg: schema.photos.rotationDeg,
        })
        .from(schema.photos)
        .where(
          and(
            isNull(schema.photos.deletedAt),
            eq(schema.photos.isPublished, true),
          ),
        )
        .orderBy(schema.photos.sortOrder, schema.photos.id),
    );
    const first = developListPhotos(kind, rows, picked)[0];
    data = first ? socialSourceForPhoto(first) : null;
  } catch (e) {
    console.error("[OGP] door photo fetch failed:", e); /* keep the cover photo */
  }
  doorOgCache.set(key, { data, ts: now });
  return data;
}

// 展示のトップの表紙（shared/exhibition.ts）。共有の写真と、HTML から先読みさせる写真の両方に使う。
// 同梱の写真には作り置きの小さい版が無いので、先読みは画面の <source type="image/avif"> と同じ候補を
// 指す（HeroPicture）。ライブラリの写真が先頭なら、いつもの表紙と同じ組み立て。60秒キャッシュ。
let exhibitionCoverCache: { key: string; data: ImageRef | null; ts: number } | null = null;
async function getExhibitionCover(ids: string | undefined, entry?: ExhibitionEntry): Promise<ImageRef | null> {
  const key = `${entry?.slug ?? ""}|${ids ?? ""}`;
  const now = Date.now();
  if (exhibitionCoverCache?.key === key && now - exhibitionCoverCache.ts < SETTINGS_TTL)
    return exhibitionCoverCache.data;
  let data: ImageRef | null = null;
  try {
    const rows = exhibitionNeedsLibrary(ids)
      ? await withRetry(() =>
          db
            .select({
              id: schema.photos.id,
              url: schema.photos.url,
              thumbKey: schema.photos.thumbKey,
              mediumKey: schema.photos.mediumKey,
              width: schema.photos.width,
              height: schema.photos.height,
              rotationDeg: schema.photos.rotationDeg,
            })
            .from(schema.photos)
            .where(and(isNull(schema.photos.deletedAt), eq(schema.photos.isPublished, true))),
        )
      : [];
    // 足した展示（shared/exhibitions.ts）はライブラリの写真だけ。同梱の展示は今までどおり。
    const first = (entry && !entry.builtIn ? exhibitionEntryPhotos(entry, rows) : exhibitionPhotoList(ids, rows))[0];
    if (first && first.id > 0) {
      data = socialSourceForPhoto(first as (typeof rows)[number]);
    } else if (first) {
      data = {
        url: first.url,
        rotationDeg: 0,
        preloadUrl: srcFor(first.url, 1024, 88, "avif"),
        preloadSrcSet: srcSetFor(first.url, "hero", "avif"),
      };
    }
  } catch (e) {
    console.error("[OGP] exhibition cover fetch failed:", e); /* keep the regular cover */
  }
  exhibitionCoverCache = { key, data, ts: now };
  return data;
}

// 写真1枚ぶんの OGP / 本文。公開写真それぞれに共有用のページを用意する。
// 名前を知らない人が最初に着くのは、たいてい画像のほう。
type PhotoOg = {
  title: string;
  desc: string;
  body: string[];
  image: string;
  imageRotationDeg: number;
  /** 人が固有の題と説明を付けた、検索入口として十分な代表作か。 */
  indexable: boolean;
};
const photoOgCache = new Map<number, { data: PhotoOg | null; ts: number }>();

let indexablePhotoIdCache: Set<number> | null = null;
let indexablePhotoIdCacheTime = 0;
async function getIndexablePhotoIds(): Promise<Set<number>> {
  const now = Date.now();
  if (
    indexablePhotoIdCache !== null &&
    now - indexablePhotoIdCacheTime < SETTINGS_TTL
  ) {
    return indexablePhotoIdCache;
  }
  try {
    const rows = await withRetry(() =>
      db
        .select({
          id: schema.photos.id,
          title: schema.photos.title,
          description: schema.photos.description,
        })
        .from(schema.photos)
        .where(
          and(
            isNull(schema.photos.deletedAt),
            eq(schema.photos.isPublished, true),
          ),
        ),
    );
    indexablePhotoIdCache = indexablePhotoIds(rows);
    indexablePhotoIdCacheTime = now;
  } catch (e) {
    // Failure is deliberately closed: a database problem must never make thin
    // photo pages indexable by accident.
    console.error("[SEO] photo indexability fetch failed:", e);
    indexablePhotoIdCache = new Set();
    indexablePhotoIdCacheTime = now;
  }
  return indexablePhotoIdCache;
}

async function getPhotoOg(id: number): Promise<PhotoOg | null> {
  const now = Date.now();
  const cached = photoOgCache.get(id);
  if (cached && now - cached.ts < SETTINGS_TTL) return cached.data;
  let data: PhotoOg | null = null;
  try {
    const [p] = await withRetry(() =>
      db
        .select()
        .from(schema.photos)
        .where(
          and(
            eq(schema.photos.id, id),
            isNull(schema.photos.deletedAt),
            eq(schema.photos.isPublished, true),
          ),
        )
        .limit(1),
    );
    if (p) {
      const searchablePhotoIds = await getIndexablePhotoIds();
      let seriesName: string | undefined;
      if (p.seriesId != null) {
        const [srow] = await withRetry(() =>
          db
            .select({ title: schema.series.title })
            .from(schema.series)
            .where(
              and(
                eq(schema.series.id, p.seriesId as number),
                eq(schema.series.isPublished, true),
              ),
            )
            .limit(1),
        );
        seriesName = srow?.title;
      }
      const settings = await getSettings();
      const ctx = {
        photographerName: displayNameFrom(settings),
        seriesName,
      };
      const social = socialSourceForPhoto(p);
      data = {
        title: photoPageTitle(p, ctx),
        desc: photoPageDescription(p, ctx),
        body: photoPageParagraphs(p, ctx),
        image: social.url,
        imageRotationDeg: social.rotationDeg,
        indexable: searchablePhotoIds.has(p.id),
      };
    }
  } catch (e) {
    console.error("[OGP] photo fetch failed:", e); /* fall back to generic */
  }
  photoOgCache.set(id, { data, ts: now });
  return data;
}

let observedPublicContentVersion = publicContentVersion();
function syncPublicContentCaches(): void {
  const version = publicContentVersion();
  if (version === observedPublicContentVersion) return;
  observedPublicContentVersion = version;
  heroOgCache = null;
  heroOgCacheTime = 0;
  navSeriesCache = null;
  navSeriesCacheTime = 0;
  publishedWorkCache = null;
  seriesOgCache.clear();
  photoOgCache.clear();
  indexablePhotoIdCache = null;
  indexablePhotoIdCacheTime = 0;
  // 管理画面の保存（設定以外の経路で設定が変わることもある）のあと、HTML に入れる設定も読み直す。
  bootSettingsCache = null;
}

async function buildSitemap(fallbackOrigin: string): Promise<string> {
  const settings = await getSettings();
  const siteUrl = siteUrlFrom(settings, fallbackOrigin);
  const paths = [
    "/",
    "/gallery",
    "/series",
    "/about",
    "/contact",
    // 新しい構成（siteDesign = "develop"）を保存しているサイトだけ、その扉を載せる。
    ...(isDevelopDesignValue(settings.siteDesign) ? ["/portrait", "/life", "/works", "/info"] : []),
    // 展示の欄（一覧と1件ずつ）。公開中の展示があるサイトだけ。
    ...(() => {
      const shows = publicExhibitions(settings, siteUrl);
      return shows.length > 0 ? [EXHIBITION_LIST_PATH, ...shows.map((show) => exhibitionPath(show.slug))] : [];
    })(),
    ...INDEXABLE_POLICY_PATHS,
    // i18n Phase 3: 英語文が入力済みのサイトのみ /en/* を sitemap に載せる
    // （配布テンプレート既定では日本語のままの英語URLを検索対象にしない）
    ...(hasPublicEnglishContent(settings) ? ["/en/about", "/en/contact"] : []),
    ...(resolveServiceVisibility(settings.servicePageMode, siteUrl, "")
      ? ["/portfolio-kit", "/portfolio-kit/en", "/portfolio-kit/guide"]
      : []),
    // 東京の撮影プラン（3言語）。オーナー本人のサイトだけ。
    ...(isServiceOwnerSite(siteUrl, "") ? Object.values(TOKYO_PATHS) : []),
    ...(isServiceOwnerSite(siteUrl, "")
      ? ["/tools/photo-select-bin.html", "/tools/photo-select-bin/guide.html", "/tools/photo-select-bin/request.html", "/tools/small-work/index.html", "/tools/small-work/ledger.html", "/tools/small-work/classroom.html", "/tools/small-work/gallery.html", "/tools/small-work/audit.html", "/workroom/index.html", "/workroom/small-jobs.html", "/workroom/product-data.html", "/workroom/shop-menu.html", "/workroom/announcement.html", "/workroom/build.html", "/workroom/care.html", "/workroom/site-brief.html", "/workroom/customize.html", "/workroom/exhibition-site.html", "/workroom/review.html", "/workroom/monthly.html", "/workroom/notes.html", "/workroom/print-budget.html", "/workroom/photo-files.html", "/workroom/site-check.html", "/workroom/materials.html"]
      : []),
  ];
  // Include each published series detail page so crawlers discover the actual
  // work, not just the section index. Failure → static paths only (never throw).
  let seriesPaths: string[] = [];
  let seriesIdBySlugPath = new Map<string, number>();
  type SitemapSeries = { title: string; coverPhotoId: number | null };
  let seriesById = new Map<number, SitemapSeries>();
  try {
    const rows = await withRetry(() =>
      db
        .select({
          id: schema.series.id,
          slug: schema.series.slug,
          title: schema.series.title,
          coverPhotoId: schema.series.coverPhotoId,
          kind: schema.series.kind,
        })
        .from(schema.series)
        .where(eq(schema.series.isPublished, true))
        .orderBy(schema.series.sortOrder),
    );
    // 棚（2026-08-31）。1本ぶんのURLは棚で変わる（`/series/x` と `/work/x`）。
    // **ここを棚で分けないと、Work の1本が `/series/x` として sitemap に載り、
    // 開いた先は 404 になる。**
    const pathOf = (r: { slug: string; kind?: string | null }) =>
      `/${r.kind === "work" ? "work" : "series"}/${encodeURIComponent(r.slug)}`;
    seriesPaths = rows.map(pathOf);
    seriesIdBySlugPath = new Map(rows.map((r) => [pathOf(r), r.id]));
    // 棚の入口は、その棚に中身があるときだけ載せる。空の棚を検索結果に出さない。
    if (rows.some((r) => r.kind === "work")) seriesPaths.unshift("/work");
    seriesById = new Map(
      rows.map((r) => [
        r.id,
        { title: r.title, coverPhotoId: r.coverPhotoId },
      ]),
    );
  } catch (e) {
    console.error("[sitemap] series fetch failed:", e);
  }

  // Image sitemap entries — Google Image Search is a real discovery channel for
  // a photographer, but only for images that carry words. Every published photo
  // used to be attached to /gallery; measured 2026-08-14 that was 569 entries
  // with **zero** titles (photos.title is empty), which cannot rank and scatters
  // single frames out of the sequence they were edited into. Owner decision
  // (2026-08-14): promote a small curated set instead — each series cover and
  // the profile portrait — and always give them text.
  // Note this reduces promotion, not exposure: Google may still index images it
  // finds by crawling /gallery. Failure → page entries only.
  type SitemapPhoto = {
    id: number;
    url: string;
    title: string;
    description: string | null;
    seriesId: number | null;
    seriesIds?: number[];
    createdAt: Date | null;
    shotAt: string | null;
    filmType: string | null;
    category: string;
  };
  let livePhotos: SitemapPhoto[] = [];
  try {
    livePhotos = await withRetry(() =>
      db
        .select({
          id: schema.photos.id,
          url: schema.photos.url,
          title: schema.photos.title,
          description: schema.photos.description,
          seriesId: schema.photos.seriesId,
          createdAt: schema.photos.createdAt,
          shotAt: schema.photos.shotAt,
          // フィルムの shotAt は複写した時刻。これが無いと sitemap の説明文
          // だけが「○年○月に撮影」と言い続ける。
          filmType: schema.photos.filmType,
          // 新しい構成の Portrait・Life の中身を、画面と同じ規則で選ぶため。
          category: schema.photos.category,
        })
        .from(schema.photos)
        .where(
          and(
            isNull(schema.photos.deletedAt),
            eq(schema.photos.isPublished, true),
          ),
        )
        .orderBy(schema.photos.sortOrder, schema.photos.id),
    );
    // シリーズのページに載せる写真は、結びつきの表から（1枚が複数のシリーズに入れる）。
    const bySeries = await withRetry(() => seriesMembership(schema).membershipsByPhoto(db));
    livePhotos = livePhotos.map((p) => ({ ...p, seriesIds: bySeries.get(p.id) ?? [] }));
  } catch (e) {
    console.error("[sitemap] photos fetch failed:", e);
  }
  return buildSitemapXml({
    siteUrl,
    paths,
    seriesPaths,
    // 全写真に共有用URLはあるが、sitemap-xml側の安全弁が、人の題と説明を
    // 持つ重複のない代表作だけを検索入口として残す。
    photoPaths: livePhotos.map((p) => `/photo/${p.id}`),
    seriesIdBySlugPath,
    seriesById,
    photos: livePhotos,
    profilePhotoUrl: settings.profilePhotoUrl,
    photographerName: settings.profileName || settings.siteName || "",
    // 新しい構成の Portrait・Life に出ている写真（画面・扉・共有カードと同じ developListPhotos）。
    pagePhotoIds: isDevelopDesignValue(settings.siteDesign)
      ? new Map([
          ["/portrait", developListPhotos("portrait", livePhotos, settings.developPortraitIds).map((p) => p.id)],
          ["/life", developListPhotos("life", livePhotos, settings.developLifeIds).map((p) => p.id)],
        ])
      : undefined,
  });
}

function buildRobots(siteUrl: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /admin\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

function publicOriginFromRequest(request: Request): string {
  const requestUrl = new URL(request.url);
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    requestUrl.protocol.replace(/:$/, "");
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    requestUrl.host;
  return `${proto}://${host}`.replace(/\/+$/, "");
}

// Baseline security headers for document/static responses. Framing is restricted
// to same-origin: the only legitimate framer is the admin live-preview iframe
// (src="/"), which is same-origin, so SAMEORIGIN / frame-ancestors 'self' allows
// it while blocking cross-origin clickjacking of /admin. (The previous ALLOWALL /
// frame-ancestors * was a Runable dashboard-preview workaround; Runable was
// decommissioned in the 2026-06 Railway migration.) HSTS is set only when the
// original request arrived over HTTPS (x-forwarded-proto behind the proxy).
// CSP report-only: observe violations without breaking anything. The inline
// gtag script requires 'unsafe-inline' for script-src; Tailwind's runtime
// styles need 'unsafe-inline' for style-src. Once violations are reviewed and
// addressed, this can graduate to an enforcing Content-Security-Policy header.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  // 'wasm-unsafe-eval': PDF 作品集がフォントを減らす HarfBuzz（WebAssembly）に要る。
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: https:",
  "font-src 'self' https://fonts.gstatic.com",
  "connect-src 'self' https://formspree.io https://photo-work-pricing.chi-aki-18.chatgpt.site https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self' https://formspree.io https://buy.stripe.com",
].join("; ");

function withSecurityHeaders(res: Response, request: Request): Response {
  const headers = new Headers(res.headers);
  headers.set("X-Build", BUILD_ID);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  headers.set("Content-Security-Policy", "frame-ancestors 'self'");
  headers.set("Content-Security-Policy-Report-Only", CSP_REPORT_ONLY);
  if (!headers.has("Referrer-Policy"))
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), serial=()",
  );
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (proto === "https")
    headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

const privatePhotobookPaths = new Set<string>();
const configuredPhotobookPath = process.env.PRIVATE_PHOTOBOOK_PATH ?? "";
if (
  /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(configuredPhotobookPath) &&
  canonicalPortfolioKitPath(configuredPhotobookPath) === configuredPhotobookPath &&
  htmlStatusForSpaPath(configuredPhotobookPath, {
    ownerSite: true, developStructure: true, exhibitionFound: true, filmPage: true,
  }) === 404
) {
  privatePhotobookPaths.add(configuredPhotobookPath);
  privatePhotobookPaths.add(configuredPhotobookPath + "/");
}

function privatePhotobookEntry(method: string): Response {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  });
  const configured = process.env.PRIVATE_PHOTOBOOK_URL ?? "";
  const url = URL.canParse(configured) ? new URL(configured) : null;
  if (
    !url ||
    !/^https:\/\//i.test(configured) ||
    url.protocol !== "https:" ||
    url.username || url.password || url.port ||
    !(url.hostname === "chatgpt.site" || url.hostname.endsWith(".chatgpt.site"))
  ) {
    return new Response(null, { status: 404, headers });
  }
  if (method !== "GET" && method !== "HEAD") {
    headers.set("Allow", "GET, HEAD");
    return new Response(null, { status: 405, headers });
  }
  headers.set("Location", url.href);
  return new Response(null, { status: 302, headers });
}

// ビルド時の manifest。**起動時に一度だけ読む。** 中身はビルドで固定なので
// 再読込は要らず、無くても（dev / manifest 未生成）先読みが出ないだけで
// ページは普通に動く。
const viteManifest: ViteManifest | null = await (async () => {
  try {
    const file = Bun.file(`${distDir}/.vite/manifest.json`);
    if (!(await file.exists())) return null;
    return (await file.json()) as ViteManifest;
  } catch (e) {
    console.error("[preload] manifest read failed:", e);
    return null;
  }
})();

const compressedAssets = createCompressedAssetCache();

const server = Bun.serve({
  port,
  hostname: process.env.HOST || "0.0.0.0",
  maxRequestBodySize: IMAGE_UPLOAD_REQUEST_MAX_BYTES,
  // 既定の10秒では、写真の取り寄せ・変換の途中で接続が切れて 502 になる（serve-options.ts）。
  idleTimeout: SERVER_IDLE_TIMEOUT_SECONDS,
  async fetch(request) {
    try {
      const url = new URL(request.url);

      // API is handled by Hono (its own CORS + cookies). Don't add the security
      // headers here — but do compress, because API JSON is `no-store` and so
      // is re-fetched on every visit, unlike the hashed assets. compressResponse
      // returns Hono's own response object untouched for anything carrying
      // Set-Cookie, for the image proxy's binary bodies, and for 304/499, so
      // multi-value headers still pass through as before.
      if (url.pathname.startsWith("/api")) {
        return compressResponse(await app.fetch(request), request);
      }

      // Compress before the security headers so `Vary` and `Content-Encoding`
      // are copied along with the rest. Measured 2026-08-23: nothing in front
      // of this origin compresses anything, so first load shipped 687KB of
      // plain text. See api/http-compression.ts.
      return withSecurityHeaders(
        await compressResponse(
          await serveNonApi(request, url),
          request,
          compressedAssets,
        ),
        request,
      );
    } catch (err) {
      console.error("[server] request handler crash:", err);
      return new Response("Internal Server Error", { status: 500 });
    }
  },
});

async function serveNonApi(request: Request, url: URL): Promise<Response> {
  syncPublicContentCaches();
  const publicOrigin = publicOriginFromRequest(request);
  // 入口を1つに寄せる。**www と apex の両方が 200 を返し、それぞれが自分を
  // canonical と名乗る**状態だと、中身が同じ2つのサイトとして評価が割れる
  // （2026-09-01 実測）。canonical タグより 301 のほうが強く、www が巡回
  // されること自体を止められる。基準URLが未設定なら何もしない。
  const canonicalOrigin =
    (await getSettings()).siteUrl || process.env.SITE_URL || "";
  const hostRedirect = canonicalHostRedirect(request.url, canonicalOrigin);
  if (hostRedirect) return Response.redirect(hostRedirect, 301);
  // These are the owner's products and services, separate from Kit customers.
  if (
    (url.pathname === "/tools/photo-select-bin.html" ||
      url.pathname.startsWith("/tools/photo-select-bin/") ||
      url.pathname === "/tools/small-work" ||
      url.pathname.startsWith("/tools/small-work/") ||
      url.pathname === "/workroom" ||
      url.pathname.startsWith("/workroom/")) &&
    !isServiceOwnerSite(canonicalOrigin, url.hostname)
  ) {
    return new Response("Not found", { status: 404 });
  }
  if (url.pathname === "/tools/small-work" || url.pathname === "/tools/small-work/") {
    return new Response(null, {
      status: 308,
      headers: { Location: "/tools/small-work/index.html" },
    });
  }
  if (url.pathname === "/workroom" || url.pathname === "/workroom/") {
    return new Response(null, {
      status: 308,
      headers: { Location: "/workroom/index.html" },
    });
  }
  if (privatePhotobookPaths.has(url.pathname)) {
    return privatePhotobookEntry(request.method);
  }
  const routePathname = canonicalPortfolioKitPath(url.pathname);
  if (routePathname !== url.pathname && !url.pathname.includes(".")) {
    return Response.redirect(
      canonicalSpaRedirectUrl(request.url, publicOrigin, routePathname),
      308,
    );
  }
  if (
    routePathname === "/work" &&
    shouldRedirectEmptyWorkShelf(
      routePathname,
      await getPublishedWorkAvailability(),
    )
  ) {
    return Response.redirect(
      canonicalSpaRedirectUrl(request.url, publicOrigin, "/series"),
      302,
    );
  }
  // F: SEO endpoints
  if (url.pathname === "/sitemap.xml") {
    return new Response(await buildSitemap(publicOrigin), {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }
  if (url.pathname === "/robots.txt") {
    return new Response(
      buildRobots(siteUrlFrom(await getSettings(), publicOrigin)),
      {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      },
    );
  }

  // Service Worker must not be cached (browsers require fresh checks)
  if (url.pathname === "/sw.js") {
    const file = Bun.file(`${distDir}/sw.js`);
    if (await file.exists())
      return new Response(file, {
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache, no-store, must-revalidate",
        },
      });
  }
  // Web App Manifest
  if (
    url.pathname === "/manifest.json" ||
    url.pathname === "/manifest.webmanifest"
  ) {
    const file = Bun.file(`${distDir}/manifest.json`);
    if (await file.exists())
      return new Response(file, {
        headers: {
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
  }
  // Offline fallback
  if (url.pathname === "/offline.html") {
    const file = Bun.file(`${distDir}/offline.html`);
    if (await file.exists())
      return new Response(file, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
  }

  // 配布先で静的なオーナー写真を出さないため、同名のdistファイルより常に優先する。
  if (dynamicFaviconPaths.has(url.pathname)) {
    const favicon = await getFavicon(url.pathname as DynamicFaviconPath);
    return new Response(favicon.body as unknown as BodyInit, {
      headers: {
        "Cache-Control": "no-cache, must-revalidate",
        "Content-Type": favicon.contentType,
      },
    });
  }

  if (url.pathname === "/og-default.png") {
    const card = await getOgCard();
    return new Response(card as unknown as BodyInit, {
      headers: {
        "Cache-Control": "no-cache, must-revalidate",
        "Content-Type": "image/png",
      },
    });
  }

  // Serve legacy favicon aliases from dist (no-cache to bust CDN)
  if (
    url.pathname.startsWith("/favicon") ||
    url.pathname === "/apple-touch-icon.png" ||
    url.pathname.startsWith("/icon-")
  ) {
    const file = Bun.file(`${distDir}${url.pathname}`);
    if (await file.exists())
      return new Response(file, {
        headers: {
          "Cache-Control": "no-cache, must-revalidate",
          "Content-Type": url.pathname.endsWith(".svg")
            ? "image/svg+xml"
            : url.pathname.endsWith(".ico")
              ? "image/x-icon"
              : "image/png",
        },
      });
  }

  // 名刺の QR の行き先は /card.html（印刷済み）。読んだ人が行き先を選ぶページを設定から組む
  // （Website・Instagram・X・足した行き先。api/card-page.ts、2026-11-10）。
  // トップを展示にしている間だけは、今までどおりトップへ通す（展示まで来てもらうため）。
  // QR の数と、読んだ人の印（Cookie）は、どちらの場合も同じに付ける。
  if (url.pathname === "/card.html") {
    const settings = await getSettings();
    const cardSite = siteUrlFrom(settings, publicOrigin);
    const headers = request.headers;
    const automated = exhibitionAutomatedVisit(
      headers.get("user-agent") ?? "",
      headers.get("sec-purpose") ?? headers.get("purpose") ?? "",
    );
    // 数え損ねても、QR の先は止めない。
    if (request.method === "GET" && !automated) {
      void recordCardScan(!exhibitionCardVisitor(headers.get("cookie") ?? "", "")).catch((e) =>
        console.warn("[card] QR の数を保存できません:", e),
      );
    }
    const cardCookie = `${EXHIBITION_CARD_COOKIE}=1; Path=/; Max-Age=${EXHIBITION_CARD_COOKIE_MAX_AGE}; SameSite=Lax`;
    if (exhibitionIsTop(settings, cardSite)) {
      return new Response(null, {
        status: 302,
        headers: { Location: "/", "Cache-Control": "no-store", "Set-Cookie": cardCookie },
      });
    }
    return new Response(request.method === "HEAD" ? null : renderCardPage(settings, cardSite), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Set-Cookie": cardCookie,
      },
    });
  }

  // Always inject OGP for HTML pages (root and SPA routes)
  const isHtmlRequest = url.pathname === "/" || !url.pathname.includes(".");
  if (!isHtmlRequest) {
    const filePath = getStaticFilePath(url.pathname);
    const file = Bun.file(filePath);
    if (await file.exists()) {
      const headers: Record<string, string> = {};
      const contentType = contentTypeForStaticPath(url.pathname);
      if (contentType) headers["Content-Type"] = contentType;
      // Hashed assets (e.g. /assets/index-Bzsuqb-e.js) — cache forever
      const immutable = url.pathname.startsWith("/assets/");
      if (contentType?.startsWith("text/html")) {
        headers["Cache-Control"] = "no-store";
      } else if (immutable) {
        headers["Cache-Control"] = "public, max-age=31536000, immutable";
      } else {
        // Non-hashed static files (og-image.jpg, etc.) can't be immutable, but
        // still deserve a revalidatable hour of browser/edge caching rather than
        // the no-header heuristic default.
        headers["Cache-Control"] = "public, max-age=3600";
      }
      return new Response(file, { headers });
    }
    // A request for a file with an extension that doesn't exist is a genuine 404
    // (a missing asset / stale chunk) — don't fall through to serving index.html,
    // which would return HTML (200) for a missing .png/.js and confuse caches.
    return new Response("Not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  // Serve index.html with dynamic OGP injection
  const index = Bun.file(indexPath);
  if (await index.exists()) {
    const html = await index.text();
    const settings = await getSettings();
    // 展示のトップでは、表紙（共有の写真・先読み）は展示の先頭の写真。トップだけ差し替える。
    // 展示の欄（/exhibition と /exhibition/:slug、shared/exhibitions.ts）。
    const exhibitionShows = publicExhibitions(settings, siteUrlFrom(settings, publicOrigin));
    const exhibitionSlug = exhibitionSlugFromPath(routePathname);
    const exhibitionPage = exhibitionSlug ? exhibitionShows.find((show) => show.slug === exhibitionSlug) : undefined;
    const exhibitionFound = routePathname === EXHIBITION_LIST_PATH ? exhibitionShows.length > 0 : Boolean(exhibitionPage);
    const exhibitionTop = routePathname === "/" && exhibitionIsTop(settings, siteUrlFrom(settings, publicOrigin));
    // 展示の画面（トップが展示のとき・展示の1件のページ）。共有の写真と先読みは、その展示の先頭の写真。
    const exhibitionOn = exhibitionTop || Boolean(exhibitionPage);
    const exhibitionCover = exhibitionPage
      ? await getExhibitionCover(exhibitionPage.photoIds, exhibitionPage)
      : exhibitionTop
        ? await getExhibitionCover(settings.exhibitionPhotoIds)
        : null;
    const heroImg = exhibitionCover ?? (await getHeroOgImage());
    // 壁の配置を出す間は大きな表紙が無いので、表紙の写真を先読みさせない（共有の写真には使う）。
    const exhibitionWall =
      exhibitionPage?.fixed === true ||
      ((exhibitionTop || exhibitionPage?.builtIn === true) && exhibitionShowsWall(settings.exhibitionPhotoIds));
    const heroPreload = heroPreloadAllowed(settings.heroRandom) && !exhibitionWall;
    const serviceUnavailable =
      isServiceVisibilityGatedPath(routePathname) &&
      !resolveServiceVisibility(
        settings.servicePageMode,
        siteUrlFrom(settings, publicOrigin),
        "",
      );
    // Per-series OGP for /series/:slug so shared links carry that series' card.
    let override:
      | {
          title?: string;
          desc?: string;
          body?: string;
          bodyParagraphs?: string[];
          image?: string;
          imageRotationDeg?: number | null;
          indexable?: boolean;
        }
      | undefined;
    let seriesFound = false;
    // 棚（2026-09-01）。ここが `/series/` しか見ていなかったので、**Work 棚に
    // 1本でも置いた瞬間、その `/work/:slug` は HTTP 404・noindex・タイトル
    // "Not Found" で返る**。画面そのものは正しく描画されるのでブラウザでは
    // 気づけず、sitemap には載るので、検索側にだけ「登録した先が404」に見える。
    // 棚が食い違うURL（work の1本を `/series/x` で開く）は SPA 側が 404 を出す
    // ので、ここでも実在しない扱いのままにする。
    // 写真1枚ぶんのページ。存在しない id は 404 のままにする（無いものを
    // 200 で返さない）。
    let photoFound = false;
    const photoId = photoDetailId(routePathname);
    if (photoId != null) {
      const og = await getPhotoOg(photoId);
      if (og) {
        photoFound = true;
        override = {
          title: og.title,
          desc: og.desc,
          bodyParagraphs: og.body,
          image: og.image || undefined,
          imageRotationDeg: og.imageRotationDeg,
          indexable: og.indexable,
        };
      }
    }
    const detail = seriesDetailRoute(routePathname);
    if (detail) {
      const og = await getSeriesOg(decodeURIComponent(detail.slug));
      if (og && og.shelf === detail.shelf) {
        seriesFound = true;
        override = {
          title: og.title,
          desc: og.desc,
          body: og.body,
          image: og.image || undefined,
          imageRotationDeg: og.imageRotationDeg,
        };
      }
    }
    // 新しい構成の扉は、共有の写真をそのページの物にする（getDoorOgImage の説明）。Info は
    // トップの扉と同じプロフィールの写真。題名と説明は今までどおり ogp.ts が決める。
    if (!override && isDevelopDesignValue(settings.siteDesign)) {
      if (routePathname === "/portrait" || routePathname === "/life") {
        const door = await getDoorOgImage(
          routePathname === "/portrait" ? "portrait" : "life",
          routePathname === "/portrait"
            ? settings.developPortraitIds
            : settings.developLifeIds,
        );
        if (door?.url)
          override = { image: door.url, imageRotationDeg: door.rotationDeg };
      } else if (routePathname === "/info" && settings.profilePhotoUrl) {
        override = { image: settings.profilePhotoUrl };
      }
    }
    // 東京の撮影プランは、共有したときの写真をそのページの表紙にする（題と説明は ogp.ts が言語ごとに決める）。
    if (
      !override &&
      tokyoLangFromPath(routePathname) &&
      isServiceOwnerSite(siteUrlFrom(settings, publicOrigin), "")
    ) {
      const coverId = tokyoPhotoIds(settings.tokyoPhotoIds)[0];
      const cover = coverId != null ? await getPhotoOg(coverId) : null;
      if (cover?.image)
        override = { image: cover.image, imageRotationDeg: cover.imageRotationDeg };
    }
    // ひとコマ東京（shared/oneframe.ts）。公開中のロールのページだけが在る。試しのあいだ検索には出さない。
    // 共有の写真はサイトの物のまま（シークレットや、まだ箱の中のコマを共有の絵に出さない）。
    let oneframeFound = false;
    const oneframeRoll = rollFromPath(routePathname);
    const oneframeSerial = serialFromPath(routePathname);
    if (oneframeRoll || oneframeSerial) {
      // 番号札の外れを確かめ続ける IP には、在る番号札でも「見つかりませんでした」（API と同じ数え方）。
      const ip = clientIpFrom(request.headers.get("x-forwarded-for") ?? undefined, request.headers.get("x-real-ip") ?? undefined);
      const blocked = !!oneframeSerial && oneframeMisses.blocked(ip);
      try {
        if (!blocked) oneframeFound = oneframeRoll ? await isRollOpen(oneframeRoll) : await isFrameOpen(oneframeSerial!);
        if (oneframeSerial && !blocked && !oneframeFound) oneframeMisses.miss(ip);
      } catch (e) {
        console.warn("[oneframe] ページの有無を確かめられませんでした:", e);
      }
      if (oneframeFound)
        override = {
          title: oneframeRoll ? `${ONEFRAME_TITLE} Roll ${oneframeRoll}` : ONEFRAME_TITLE,
          desc: oneframeRoll
            ? "フィルム1本のコマを、1回ずつ引いて届ける試み。どのコマも、お売りするプリントは1枚だけ。"
            : "このコマをお売りするのは、この一枚だけです。",
          indexable: false,
        };
    }
    // 共有したときの説明にも展示の名前を出す。会期が過ぎても読める、記録の形の文。
    if (!override && exhibitionOn) {
      const show = exhibitionPage
        ? [exhibitionPage.title, exhibitionPage.dates].filter(Boolean)
        : [
            settings.exhibitionTitle ?? EXHIBITION_DEFAULTS.title,
            settings.exhibitionDates ?? EXHIBITION_DEFAULTS.dates,
          ].filter(Boolean);
      const desc = `${settings.siteName || displayNameFrom(settings)}の写真。${show.length > 0 ? `${show.join("、")}。` : ""}`;
      // 1件のページは題名もその展示の物に（トップは今までどおりサイトの題名）。
      override = exhibitionPage
        ? {
            title: exhibitionDisplayTitle(exhibitionPage),
            desc,
            // 添える文（詩）は、JavaScript を動かさない読み手への本文にもなる。
            body: exhibitionPage.text || undefined,
            image: exhibitionCover?.url,
            imageRotationDeg: exhibitionCover?.rotationDeg,
          }
        : show.length > 0
          ? { desc }
          : undefined;
    }
    let injected = injectOgp(
      html,
      settings,
      routePathname,
      heroImg.url,
      override,
      publicOrigin,
      heroImg.rotationDeg,
      heroPreload ? heroImg.preloadUrl : undefined,
      heroPreload ? heroImg.preloadSrcSet : undefined,
      heroPreload,
    );
    // 文字の太さを最初の描画から設定どおりに（boot-style.ts）。管理画面は別の書体なので書かない。
    const bootStyle = routePathname.startsWith("/admin") ? "" : bootThemeStyle(settings);
    if (bootStyle)
      injected = injected.replace("</head>", () => `  ${bootStyle}\n  </head>`);
    // 設定そのものも入れて、画面のプログラムが取り寄せを待たずに描けるように（boot-settings.ts）。
    const bootSettings = routePathname.startsWith("/admin") ? null : await getBootSettingsJson(url.origin);
    if (bootSettings)
      injected = injected.replace("</head>", () => `  ${bootSettingsScript(bootSettings)}\n  </head>`);
    // その経路のチャンクを先読みさせる。lazy import なので、これが無いと
    // `index.js` が動くまで発見されない（実測で2波・往復1回ぶんの遅れ）。
    const routePreload = serviceUnavailable
      ? ""
      : buildRoutePreloadTags(viteManifest, routePathname);
    if (routePreload)
      injected = injected.replace(
        "</head>",
        () => `  ${routePreload}\n  </head>`,
      );
    // Gallery は写真の一覧（/api/photos）が届くまで1枚も置けない。画面のプログラムが
    // 動いてから頼むと遅いので、HTML の先頭で取り寄せを始め、画面がその結果を使う
    // （shared/early-photos.ts、2026-10-03）。スタイルシートより前に置かないと、
    // スタイルシートが届くまで動かない。
    //
    // 写真そのものは HTML から先読みさせない（2026-10-02 にやめた）。以前は先頭8枚を
    // 先読みさせていたが、並びがランダム・作品の写真を外す設定では画面に出ない8枚
    // （約620KB）を毎回読ませていた。画面と同じ8枚に直しても、写真が一覧の取り寄せと
    // 回線を取り合ってタイルを置くのが遅れ、見えるのはかえって約0.1秒遅かった。
    if (routePathname === "/gallery")
      injected = injected.replace(
        '<meta charset="UTF-8" />',
        (charset) => `${charset}\n    ${earlyPhotosScript()}`,
      );
    const htmlStatus = serviceUnavailable
      ? 404
      : htmlStatusForSpaPath(routePathname, {
          seriesFound: isSeriesDetailPath(routePathname)
            ? seriesFound
            : undefined,
          photoFound: photoId != null ? photoFound : undefined,
          developStructure: isDevelopDesignValue(settings.siteDesign),
          exhibitionFound,
          ownerSite: isServiceOwnerSite(siteUrlFrom(settings, publicOrigin), ""),
          filmPage: filmPageAvailable({ ...settings, siteUrl: siteUrlFrom(settings, publicOrigin) }, ""),
          oneframeFound,
        });
    // 実在するページにだけ本文を入れる。404 の <noscript> に本文と
    // リンクを並べると、無いページを「中身のあるページ」として配ることになる。
    if (htmlStatus === 200) {
      const text = publicPageFallbackText(
        settings,
        routePathname,
        override,
        publicOrigin,
      );
      const isIndexPage =
        routePathname === "/" ||
        routePathname === "/series" ||
        routePathname === "/work";
      const siteLabel = settings.siteName || settings.siteNameEn || "Home";
      const navSeries = await getNavSeries();
      const hasWorkShelf = navSeries.some((n) => n.path.startsWith("/work/"));
      const fallbackIsEnglish =
        routePathname.startsWith("/en/") || routePathname.endsWith("/en");
      // 新しい構成のサイトでは、画面のメニューと同じ扉を並べる（2026-10-24。それまでは
      // 今までの構成のメニューのままで、Portrait・Life・Info へのリンクが1本も無かった）。
      // 英語のページは英語の扉がまだ無いので、今までどおり。
      const doors =
        !fallbackIsEnglish && isDevelopDesignValue(settings.siteDesign)
          ? developDoorCopy(settings.developDoors)
          : null;
      const sectionLinks = (
        doors
          ? [
              { href: "/", label: siteLabel },
              { href: "/portrait", label: doors.portrait.label },
              { href: "/life", label: doors.life.label },
              { href: "/works", label: "Works" },
              { href: "/series", label: doors.series.label },
              ...(hasWorkShelf ? [{ href: "/work", label: "Work" }] : []),
              ...(exhibitionShows.length > 0 ? [{ href: EXHIBITION_LIST_PATH, label: EXHIBITION_NAV_LABEL }] : []),
              { href: "/info", label: doors.info.label },
              { href: "/gallery", label: "Gallery" },
            ]
          : [
              { href: "/", label: fallbackIsEnglish ? "Home" : siteLabel },
              { href: "/gallery", label: "Gallery" },
              { href: "/series", label: "Series" },
              ...(hasWorkShelf ? [{ href: "/work", label: "Work" }] : []),
              {
                href: fallbackIsEnglish ? "/en/about" : "/about",
                label: "About",
              },
              {
                href: fallbackIsEnglish ? "/en/contact" : "/contact",
                label: "Contact",
              },
            ]
      ).filter((l) => l.href !== routePathname);
      const shelfLinks =
        routePathname === "/work"
          ? navSeries.filter((n) => n.path.startsWith("/work/"))
          : routePathname === "/series"
            ? navSeries.filter((n) => n.path.startsWith("/series/"))
            : navSeries;
      const fallbackLinks = routePathname === "/portfolio-kit/guide"
        ? [
            ...sectionLinks,
            ...PORTFOLIO_DISCOVERY_GUIDE.links.map((link) => ({
              href: link.href,
              label: link.label,
            })),
          ]
        : routePathname === "/portfolio-kit"
          ? [...sectionLinks, { href: "/portfolio-kit/guide", label: PORTFOLIO_DISCOVERY_GUIDE.title }]
        : sectionLinks;
      // 東京の撮影プラン（オーナー本人のサイトだけ）。画面ではサイトのどこからも遠いページなので、
      // JavaScript を動かさない読み手（検索など）にも、どのページからも辿れる道を1本置く。
      const tokyoLinks = isServiceOwnerSite(siteUrlFrom(settings, publicOrigin), "")
        ? [
            { href: TOKYO_PATHS["zh-Hant"], label: "東京旅拍" },
            { href: TOKYO_PATHS.en, label: "Tokyo sessions for travelers" },
          ].filter((link) => link.href !== routePathname)
        : [];
      injected = injectNoscriptFallback(injected, {
        ...text,
        // シリーズの一覧を全ページに繰り返さない。束ねているページにだけ置く。
        links: isIndexPage
          ? [
              ...fallbackLinks,
              ...tokyoLinks,
              ...shelfLinks.map((n) => ({ href: n.path, label: n.title })),
            ]
          : [...fallbackLinks, ...tokyoLinks],
        noticeJa: "このサイトの閲覧には JavaScript が必要です。",
        noticeEn: "Please enable JavaScript to view this portfolio.",
      });
    }
    return new Response(injected, {
      status: htmlStatus,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...(oneframeSerial ? { "Referrer-Policy": "no-referrer" } : {}),
        // HTML must never be cached: it carries the current hashed asset URLs,
        // so a stale HTML = stale app even though assets are immutable. The two
        // CDN-* variants override Cache-Control specifically at the edge
        // (Cloudflare), which otherwise may cache HTML independent of the
        // browser-facing Cache-Control. See 2026-06-13 gzip/cache incident.
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "CDN-Cache-Control": "no-store",
        "Cloudflare-CDN-Cache-Control": "no-store",
        Pragma: "no-cache",
        Expires: "0",
      },
    });
  }

  return new Response("Build output not found. Run `bun run build` first.", {
    status: 500,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

console.log(`Web server listening on http://localhost:${server.port}`);

// 起動と終了の記録（2026-10-14）。配布先で約10分に9回の起動が記録されたが、異常終了か、
// 再デプロイ・手動の再起動かを、ログから見分けられなかった。
//  - 起動時: build・pid・メモリの上限を1行
//  - SIGTERM（Railway の停止・再デプロイ・再起動）: 受けたことを1行残してから終わる。
//    この行が無いまま次の起動が来たら、強制終了（メモリ超過の SIGKILL など）を疑う。
const memoryLimit = containerMemoryLimitBytes();
const memoryLimitLabel = memoryLimit ? `${toMB(memoryLimit)}MB` : "unknown";
console.log(
  `[boot] build=${BUILD_ID} bun=${Bun.version} pid=${process.pid} memoryLimit=${memoryLimitLabel}`,
);
process.once("SIGTERM", () => {
  console.log(
    `[shutdown] SIGTERM received after ${Math.round(process.uptime())}s rss=${toMB(process.memoryUsage.rss())}MB`,
  );
  // 既定の終わり方（シグナルによる終了＝143）を保つ。再起動の方針の判定を変えない。
  process.exit(143);
});

// Log memory usage every 5 minutes so Railway logs capture OOM trends.
setInterval(() => {
  const rss = process.memoryUsage.rss();
  console.log(`[mem] rss=${toMB(rss)}MB limit=${memoryLimitLabel}`);
}, 5 * 60_000);

function getStaticFilePath(pathname: string) {
  const cleanPath = decodeURIComponent(pathname)
    .replace(/^\/+/, "")
    .replaceAll("..", "");

  if (!cleanPath) return indexPath;
  const resolved = pathResolve(distDir, cleanPath);
  if (!resolved.startsWith(distDir)) return indexPath;
  return resolved;
}
