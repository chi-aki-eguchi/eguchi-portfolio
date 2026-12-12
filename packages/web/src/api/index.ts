import { parseSeriesContent, publicSeriesContent, hasTextIntroduction } from "../shared/series-content";
import { SPREAD_OTHER_TEXT_DEFAULT, developTopStyle } from "../shared/develop-structure";
import { Hono } from "hono";
import { portfolioPdfRoutes } from "./portfolio-pdf";
import { cors } from "hono/cors";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { db, withRetry, schema } from "./database";
import { buildReorderUpdate } from "./reorder-sql";
import {
  applyExactReorderIfCurrent,
  applyPhotoReorderIfCurrent,
} from "./photo-reorder-safety";
import {
  applyBatchPhotoMetadata,
  buildBatchPhotoMetadataPatch,
} from "./batch-photo-metadata";
import { uploadAllOrCleanup } from "./thumbnail-upload-integrity";
import {
  optimiseUploadedImage,
  UnreadableImageError,
  UNREADABLE_IMAGE_MESSAGE,
} from "./uploaded-image-processing";
import { buildPublicCoverPhotoFilter } from "./series-cover-visibility";
import { seriesMembership } from "./series-membership";
import { photoDetailId } from "./public-routes";
import { isShelfKind, normalizeShelfKind } from "../shared/shelf";
import { indexablePhotoNeighbours } from "../shared/photo-page-text";
import {
  buildFocalRotationByDelta,
  buildFocalRotationToAngle,
} from "./focal-rotation";
import { idListError, isJsonObject, parseIdList } from "./request-input";
import { uniqueUploadStorageKey } from "./upload-key";
import { readFile } from "node:fs/promises";
import { clearSpoolDirectory, spoolUpload } from "./upload-spool";
import { buildZoomTiles, runPooled } from "./photo-zoom-tiles";
import {
  ZOOM_KEY_PREFIX,
  formatZoomSize,
  parseZoomSize,
  zoomBaseKey,
  zoomStemFromTileKey,
} from "../shared/photo-zoom";
import { writeSettingsAtomic } from "./database/settings-write";
import {
  isSettingsPayload,
  partitionAllowedSettings,
} from "./settings-allowlist";
import {
  SETTINGS_IMAGE_CLEANUP_KEYS,
  createSettingsImageCleanupRunner,
  invalidImageSettingKeys,
} from "./settings-image-cleanup";
import { createSerialQueue } from "./serial-queue";
import {
  purgeEligibility,
  unsharedPhotoStorageKeys,
  uploadedPhotoStorageKeys,
  withUploadRegistrationCompensation,
  purgeDbThenStorage,
} from "./photo-integrity";
import { bumpSettingsVersion } from "./settings-version";
import {
  bumpPublicContentVersion,
  publicContentVersion,
} from "../shared/public-content-version";
import {
  contactDefaultsFor,
  CONTACT_INTRO_DEFAULT,
} from "../shared/contact-defaults";
import {
  isValidSiteUrlSetting,
  normalizeSiteUrlSetting,
} from "../shared/site-url-setting";
import {
  eq,
  sql,
  isNull,
  isNotNull,
  inArray,
  and,
  or,
  type SQL,
} from "drizzle-orm";
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import sharp from "sharp";
sharp.cache(false);
sharp.concurrency(2);
import exifReader from "exif-reader";
import { readPhotoDates, normalizePhotoDate } from "../shared/photo-dates";
import { createHash } from "node:crypto";
import {
  imageUrlWithParams,
  normalizeRotationDeg,
  parseRotationDeg,
} from "../shared/image-url";
import { imageTooLargeMessage } from "../shared/upload-limits";
import {
  invalidContactSettingKeys,
  normalizeContactSettingValue,
} from "../shared/contact-settings";
import { SETTINGS_PREVIEW_KEYS } from "../shared/settings-keys";
import {
  EXHIBITION_ASSET_KEYS,
  EXHIBITION_DEFAULTS,
  cleanExhibitionNote,
  exhibitionStatus,
} from "../shared/exhibition";
import { readExhibitionAsset } from "./exhibition-assets";
import { addExhibitionNote, readExhibitionVisits } from "./exhibition-visits";
import {
  lightFrame,
  oneframeMisses,
  readFrameBySerial,
  readFrames,
  readRollRow,
  readSeriesChoices,
  setupRoll,
  updateFrame,
  updateRoll,
  type FramePhotoRow,
} from "./oneframe";
import {
  cleanShopUrl,
  cleanPrice,
  frameLabel,
  isFrameState,
  isPlace,
  isRollId,
  normalizeSerial,
  publicFrameView,
  type OneframePhoto,
  type PublicFrame,
  type PublicRoll,
} from "../shared/oneframe";
import {
  StorageConfigError,
  STORAGE_NOT_CONFIGURED_CODE,
  STORAGE_NOT_CONFIGURED_MESSAGE,
  assertStorageConfigured,
  storageHealth,
} from "./storage-config";

// シリーズと写真の結びつき（多対多）。切り替え済みの schema で作る。
const {
  addPhotosToSeries,
  allMemberships,
  copyMemberships,
  deletePhotoMemberships,
  deleteSeriesMemberships,
  membershipsByPhoto,
  removePhotosFromSeries,
  reorderSeriesPhotos,
  replaceMemberships,
} = seriesMembership(schema);

/** 公開用の写真に「入っているシリーズ全部」を添える（多対多）。 */
async function withSeriesIds<T extends { id: number }>(rows: T[]): Promise<(T & { seriesIds: number[] })[]> {
  const byPhoto = await withRetry(() => membershipsByPhoto(db, rows.map((r) => r.id)));
  return rows.map((r) => ({ ...r, seriesIds: byPhoto.get(r.id) ?? [] }));
}

// Node's Buffer<ArrayBufferLike> isn't assignable to DOM BodyInit in TS lib
// types, though Bun's Response accepts it at runtime. The cast is contained
// here; using it keeps route handlers' inferred types clean (an error inside
// one handler degrades the whole chained AppType the typed client relies on).
const asBody = (buf: Buffer): BodyInit => buf as unknown as BodyInit;
import { parseNoteRss, type NotePost } from "./note-rss";
import { BUILD_ID } from "./ogp";
import { containerMemoryLimitBytes, toMB } from "./process-diagnostics";
import {
  SITE_DEFAULTS,
  displayNameEnFrom,
  displayNameFrom,
  isAllowedOrigin,
  siteDescriptionFrom,
} from "./site-defaults";
import {
  IMAGE_MAX_BYTES,
  FONT_MAX_BYTES,
  isAllowedImageKey,
  isAllowedUploadImageFile,
  clientIpFrom,
  createWindowLimiter,
  sanitizeUploadBaseName,
  passwordMatches as _passwordMatches,
  isHttpsRequest,
  LOGIN_WINDOW_MS,
  LOGIN_MAX_FAILS,
  clampImageWidth,
  clampImageHeight,
  clampImageQuality,
  parseStrictBoolean,
} from "./security";
import {
  normalizeShotAtSourceForInsert,
  normalizeSourceFormatForInsert,
  sourceMetadataFromSharpMetadata,
  type SourceFormat,
} from "./source-metadata";
import { buildShotAtPatchUpdate } from "./photo-shot-at-update";
import { duplicatedPhotoValues } from "./photo-duplicate";
import { errorDetailsForLog } from "./error-log";

/**
 * 公開の写真一覧（/api/photos、件数・ランダムの指定なし）の控え。
 *
 * 誰が見ても同じ中身なのに、毎回 DB を3回読んで写真の数だけ組み立てていた（本番
 * 2026-10-03: 353枚・約250KB で、サーバーの処理だけで約0.24秒、しばらく空いた後は約0.7秒）。
 * Gallery はこれが届くまで写真を1枚も置けない。
 *
 * 管理画面の書き込みが成功すると公開内容の版が進む（下の middleware）ので、版が変われば
 * 作り直す。公開側に書き込みの経路は無い。DB を管理画面の外から書き換えた場合に備えて、
 * 10分でも作り直す。60秒にしていたが、訪問がまばらなサイトでは次の人が来るまでに切れて、
 * 毎回作り直し（しばらく空いた後は約0.7秒）になっていた。
 */
const PUBLIC_PHOTO_LIST_TTL_MS = 10 * 60_000;
const publicPhotoList = (() => {
  let entry: { body: unknown; version: number; time: number } | null = null;
  return {
    get(): unknown {
      if (!entry) return null;
      if (entry.version !== publicContentVersion()) return null;
      if (Date.now() - entry.time >= PUBLIC_PHOTO_LIST_TTL_MS) return null;
      return entry.body;
    },
    set(body: unknown, version: number) {
      entry = { body, version, time: Date.now() };
    },
  };
})();

// Keep list responses stable when new database columns are added. The property
// order matches schema.ts so existing JSON key order stays unchanged.
const PHOTO_LIST_COLUMNS = {
  id: schema.photos.id,
  filename: schema.photos.filename,
  url: schema.photos.url,
  title: schema.photos.title,
  meta: schema.photos.meta,
  camera: schema.photos.camera,
  lens: schema.photos.lens,
  focalLength: schema.photos.focalLength,
  fNumber: schema.photos.fNumber,
  exposureTime: schema.photos.exposureTime,
  iso: schema.photos.iso,
  filmType: schema.photos.filmType,
  shotAt: schema.photos.shotAt,
  description: schema.photos.description,
  category: schema.photos.category,
  displaySize: schema.photos.displaySize,
  isPublished: schema.photos.isPublished,
  seriesId: schema.photos.seriesId,
  width: schema.photos.width,
  height: schema.photos.height,
  rotationDeg: schema.photos.rotationDeg,
  focalX: schema.photos.focalX,
  focalY: schema.photos.focalY,
  fileHash: schema.photos.fileHash,
  thumbKey: schema.photos.thumbKey,
  mediumKey: schema.photos.mediumKey,
  zoomSize: schema.photos.zoomSize,
  sortOrder: schema.photos.sortOrder,
  deletedAt: schema.photos.deletedAt,
  createdAt: schema.photos.createdAt,
  shotAtSource: schema.photos.shotAtSource,
} as const;

// ── In-memory image caches (byte-budgeted true-LRU) ─────
// The gallery has 100+ photos × ~5 srcset widths (~600 variants). The old
// 200-entry cap thrashed badly: most scrolls evicted entries that were about to
// be re-requested, so sharp re-encoded (and storage re-fetched) the same thumbnails
// over and over — the main cause of slow / blank images in production. A byte
// budget holds them all instead (thumbnails are small). Map insertion order is
// the LRU order: get() moves an entry to the back, eviction drops the front.
// コンテナのメモリ上限（/api/health に出す。読めないときは null）。
const memoryLimitBytes = containerMemoryLimitBytes();
// 上限が小さいサーバー（1GB以下）では、取っておく量も上限に合わせて減らす。
// 512MB なら縮小済み 64MB・元画像 32MB。取り込み中の変換（約150MB）の分を空けるため。
const cacheBudget = (bytes: number, share: number) =>
  memoryLimitBytes
    ? Math.max(16 * 1024 * 1024, Math.min(bytes, Math.floor(memoryLimitBytes / share)))
    : bytes;
const RESIZE_CACHE_BYTES = cacheBudget(128 * 1024 * 1024, 8); // resized thumbnails
const MEMORY_LIMIT_MB = memoryLimitBytes ? toMB(memoryLimitBytes) : null;
const resizeCache = new Map<string, { buf: Buffer; type: string }>();
let resizeBytes = 0;
type InFlightVariant = {
  promise: Promise<{ buf: Buffer; type: string }>;
  controller: AbortController;
  waiters: number;
};
const resizeInFlight = new Map<string, InFlightVariant>();
const MAX_ACTIVE_IMAGE_TRANSFORMS = Math.min(
  Math.max(
    parseInt(process.env.IMAGE_TRANSFORM_CONCURRENCY ?? "1", 10) || 1,
    1,
  ),
  4,
);
let activeImageTransforms = 0;
const imageTransformQueue: Array<{
  resolve: () => void;
}> = [];
const ORIGINAL_FETCH_TIMEOUT_MS = 15_000;
const IMAGE_VARIANT_TIMEOUT_MS = 30_000;

function cacheGet(key: string) {
  const entry = resizeCache.get(key);
  if (!entry) return null;
  resizeCache.delete(key);
  resizeCache.set(key, entry); // bump to most-recent
  return entry;
}

function cacheSet(key: string, buf: Buffer, type: string) {
  const prev = resizeCache.get(key);
  if (prev) {
    resizeBytes -= prev.buf.length;
    resizeCache.delete(key);
  }
  resizeCache.set(key, { buf, type });
  resizeBytes += buf.length;
  while (resizeBytes > RESIZE_CACHE_BYTES && resizeCache.size > 1) {
    const oldest = resizeCache.keys().next().value as string;
    resizeBytes -= resizeCache.get(oldest)!.buf.length;
    resizeCache.delete(oldest);
  }
}

function imageAbortError() {
  const err = new Error("Image request aborted");
  err.name = "AbortError";
  return err;
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`${label} timed out after ${ms}ms`)),
          ms,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function waitForAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) throw imageAbortError();
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        onAbort = () => reject(imageAbortError());
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

// 共有中の変換を1リクエストとして待つ。中断は「全wait者が去ったとき」だけ
// 共有側へ伝える — 最初の閲覧者のabort信号を共有Promiseへ直結すると、同じ
// 画像を待つ後続リクエストまで巻き込んで499になる(Codexデバッグ 2026-07-20 P1)。
async function joinInFlightVariant(
  entry: InFlightVariant,
  signal: AbortSignal,
): Promise<{ buf: Buffer; type: string }> {
  entry.waiters += 1;
  try {
    return await waitForAbort(entry.promise, signal);
  } catch (e) {
    if (signal.aborted) {
      entry.waiters -= 1;
      if (entry.waiters <= 0) entry.controller.abort();
    }
    throw e;
  }
}

async function withImageTransformLimit<T>(
  signal: AbortSignal,
  fn: () => Promise<T>,
): Promise<T> {
  if (signal.aborted) throw imageAbortError();
  if (activeImageTransforms >= MAX_ACTIVE_IMAGE_TRANSFORMS) {
    let entry: (typeof imageTransformQueue)[number] | undefined;
    let onAbort: (() => void) | undefined;
    await new Promise<void>((resolve, reject) => {
      entry = { resolve };
      onAbort = () => {
        const idx = entry ? imageTransformQueue.indexOf(entry) : -1;
        if (idx >= 0) imageTransformQueue.splice(idx, 1);
        reject(imageAbortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      imageTransformQueue.push(entry);
    }).finally(() => {
      if (onAbort) signal.removeEventListener("abort", onAbort);
    });
  }
  if (signal.aborted) throw imageAbortError();
  activeImageTransforms += 1;
  try {
    return await fn();
  } finally {
    activeImageTransforms -= 1;
    imageTransformQueue.shift()?.resolve();
  }
}

// Short-lived cache of the original storage object. Without it, the ~5 srcset widths
// for one photo each do their own GetObject (1–2MB) on a cold load — 5× the storage
// round-trips. Caching the original for a minute collapses that burst into one.
const ORIG_CACHE_BYTES = cacheBudget(48 * 1024 * 1024, 16);
const ORIG_TTL_MS = 60_000;
const origCache = new Map<string, { buf: Buffer; type: string; ts: number }>();
let origBytes = 0;

const origInFlight = new Map<string, Promise<{ buf: Buffer; type: string }>>();

export async function getOriginal(
  key: string,
): Promise<{ buf: Buffer; type: string }> {
  // 同梱の写真は保存先に無い。リポジトリから読む（変換と控えは、ほかの写真と同じ）。
  if (EXHIBITION_ASSET_KEYS.has(key)) return readExhibitionAsset(key);
  const now = Date.now();
  const cached = origCache.get(key);
  if (cached && now - cached.ts < ORIG_TTL_MS) {
    origCache.delete(key);
    origCache.set(key, cached); // LRU bump
    return cached;
  }
  const pending = origInFlight.get(key);
  if (pending) return pending;
  // 見出しと本文を合わせて ORIGINAL_FETCH_TIMEOUT_MS で打ち切る。打ち切ったら本文の
  // 流れも閉じる——Bun では abortSignal も Promise の打ち切りも本文の受信を止めず、
  // 諦めた後も裏でストレージから受け取り続けていた（2026-10-14 実測: 打ち切りの
  // 6秒後もつながったまま。本文を destroy すると即座に切れる）。
  const fetchOnce = async () => {
    const controller = new AbortController();
    let body: { destroy?: (error?: Error) => void } | undefined;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      body?.destroy?.();
    }, ORIGINAL_FETCH_TIMEOUT_MS);
    try {
      const obj = await s3.send(
        new GetObjectCommand({ Bucket: BUCKET, Key: key }),
        { abortSignal: controller.signal },
      );
      body = obj.Body as typeof body;
      if (timedOut) body?.destroy?.();
      const bytes = await withTimeout(
        obj.Body!.transformToByteArray(),
        ORIGINAL_FETCH_TIMEOUT_MS,
        `storage body ${key}`,
      );
      return { bytes, contentType: obj.ContentType };
    } catch (err) {
      if (timedOut) {
        const timeout = new Error(
          `storage object ${key} timed out after ${ORIGINAL_FETCH_TIMEOUT_MS}ms`,
        );
        timeout.name = "TimeoutError";
        throw timeout;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
  const p = (async () => {
    // Lightbox reported intermittent "画像を読み込めませんでした" — a single
    // failed GetObject (transient R2/network blip) used to be a permanent
    // failure for that request (no retry existed here, unlike DB's withRetry).
    // One retry absorbs the common transient case; genuine outages still fail
    // through to the client's own retry/reload (see Lightbox.tsx).
    let result: { bytes: Uint8Array; contentType: string | undefined };
    try {
      result = await fetchOnce();
    } catch (err) {
      // AbortError (client navigated away) and NoSuchKey (the object genuinely
      // isn't in the bucket) are permanent — retrying wastes a round-trip and
      // just delays the 404 the client is going to get either way.
      // TimeoutError も取り直さない。15秒待った後にもう15秒待つと、写真1枚の
      // 打ち切り（IMAGE_VARIANT_TIMEOUT_MS = 30秒）を使い切り、遅いストレージへの
      // 取り寄せを倍に増やすだけになる。
      if (
        err instanceof Error &&
        (err.name === "AbortError" ||
          err.name === "NoSuchKey" ||
          err.name === "TimeoutError")
      )
        throw err;
      await new Promise((r) => setTimeout(r, 250));
      result = await fetchOnce();
    }
    const buf = Buffer.from(result.bytes);
    const entry = { buf, type: result.contentType ?? "image/jpeg", ts: now };
    // 期限切れは、もう一度見に来られるまで残り続け、48MiB の枠を埋めたままになる。
    // 入れるたびに捨てる（多くて数百件の見回り）。
    const stale = Date.now() - ORIG_TTL_MS;
    for (const [k, v] of origCache) {
      if (v.ts < stale) {
        origBytes -= v.buf.length;
        origCache.delete(k);
      }
    }
    const prev = origCache.get(key);
    if (prev) {
      origBytes -= prev.buf.length;
      origCache.delete(key);
    }
    origCache.set(key, entry);
    origBytes += buf.length;
    while (origBytes > ORIG_CACHE_BYTES && origCache.size > 1) {
      const oldest = origCache.keys().next().value as string;
      origBytes -= origCache.get(oldest)!.buf.length;
      origCache.delete(oldest);
    }
    return entry;
  })();
  origInFlight.set(key, p);
  try {
    return await p;
  } finally {
    origInFlight.delete(key);
  }
}

/** ストレージに写真そのものが無い（消えた・鍵が違う）。一時的な失敗とは分ける。 */
export function isMissingStorageObject(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "NoSuchKey" || err.name === "NotFound") return true;
  const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata
    ?.httpStatusCode;
  return status === 404;
}

// S3-compatible storage client (Cloudflare R2 in current prod; Railway Storage for template experiments).
const s3 = new S3Client({
  region: process.env.S3_REGION ?? "auto",
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle:
    process.env.S3_FORCE_PATH_STYLE === "1" ||
    process.env.S3_FORCE_PATH_STYLE === "true",
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  },
});

// site_settings に保存してよいキーの許可リスト(Q-5 / audit-2026-07.md P2-3)。
// 正本は SETTINGS_PREVIEW_KEYS(shared/settings-keys.ts) — 新キー追加時は §0 の
// 4箇所同期にこの許可リストが自動的に含まれる(台帳を直接参照するため)。
const ALLOWED_SETTINGS_KEYS = new Set<string>(SETTINGS_PREVIEW_KEYS);

const BUCKET = process.env.S3_BUCKET!;

// profile/hero画像差し替えの read→write→再確認→delete 一式(Q-4 /
// 2026-07-14 codex-reviewer P1)。実行順序のロジックは
// settings-image-cleanup.ts 側にあり、ここでは実DB/R2を注入するだけ。
// プロセス内キューで足りるのは Railway が単一インスタンス構成のため。
const runSettingsImageCleanup = createSettingsImageCleanupRunner({
  queue: createSerialQueue(),
  readManagedValues: async () => {
    const rows = await withRetry(() =>
      db
        .select()
        .from(schema.siteSettings)
        .where(
          inArray(schema.siteSettings.key, [...SETTINGS_IMAGE_CLEANUP_KEYS]),
        ),
    );
    return new Map(rows.map((row) => [row.key, row.value]));
  },
  write: async (entries) => {
    await withRetry(() =>
      writeSettingsAtomic(db, schema.siteSettings, [...entries]),
    );
    bumpSettingsVersion();
  },
  deleteObject: async (key) => {
    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
  },
});
const R2_PUBLIC_URL = (process.env.R2_PUBLIC_URL ?? "").replace(/\/+$/, "");
const PRIVATE_MEDIA_ACCESS = process.env.PRIVATE_MEDIA_ACCESS === "1";
if (PRIVATE_MEDIA_ACCESS && R2_PUBLIC_URL) {
  throw new Error("PRIVATE_MEDIA_ACCESS requires a private bucket without R2_PUBLIC_URL");
}
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
// NOTE: Do NOT throw at module load — a missing env var would crash the whole
// process on startup (502). Instead we validate lazily inside the login route.
if (!ADMIN_PASSWORD) {
  console.error(
    "[WARN] ADMIN_PASSWORD env var is not set — admin login will be disabled.",
  );
}
const SESSION_KEY = "admin_session";
// Derive the session token from ADMIN_PASSWORD so the cookie value is secret and
// cannot be forged. A hardcoded constant would let anyone set the cookie by hand
// and bypass login entirely. Empty password → unguessable random value (login is
// disabled in that case anyway, so no valid cookie is ever issued).
const SESSION_VALUE = ADMIN_PASSWORD
  ? createHash("sha256")
      .update(`eguchi-portfolio::session::${ADMIN_PASSWORD}`)
      .digest("hex")
  : createHash("sha256")
      .update(`disabled::${Math.random()}::${Date.now()}`)
      .digest("hex");

// ── Upload-time resize config ───────────────────────────
// Store only one version: 3200px long-edge, quality 92, mozjpeg, full chroma.
// 3200 gives retina / full-bleed / lightbox-zoom enough detail to downscale from;
// 4:4:4 chroma keeps fine colour edges (skin, foliage, saturated tones) crisp —
// 4:2:0 visibly softens these on photographic content.
const UPLOAD_MAX_PX = 3200;
const UPLOAD_QUALITY = 92;

// 写真行と共有R2オブジェクトの整合性に関わる変更を直列化する。同じ画像を
// 参照する duplicate / register / purge が同一プロセス内で割り込まないための
// 補助で、DB側のtransactionと組み合わせて使う。
const runPhotoIntegrityMutation = createSerialQueue();
// Keep non-photo ordered lists from interleaving the read/compare/write cycle
// inside this process, just as photo order already does.
const runOrderedListMutation = createSerialQueue();

type PurgeResult =
  | { status: "not-found" | "not-trashed" | "restored" }
  | { status: "purged"; storageKeys: string[] };

async function purgePhotoFromDb(
  id: number,
  expiredBefore?: Date,
): Promise<PurgeResult> {
  return withRetry(() =>
    db.transaction(async (tx) => {
      // This read happens inside the same transaction as deletion. In particular,
      // lazy retention must not trust the earlier candidate list: a restore may
      // have happened after that list was built.
      const [photo] = await tx
        .select()
        .from(schema.photos)
        .where(eq(schema.photos.id, id))
        .limit(1);
      if (!photo) return { status: "not-found" } as const;
      const eligibility = purgeEligibility(photo, expiredBefore);
      if (eligibility !== "eligible") return { status: eligibility } as const;

      // DB is the source of truth: remove the row and its references atomically.
      // Storage cleanup is deliberately deferred until this transaction commits.
      await tx.delete(schema.photos).where(eq(schema.photos.id, id));
      await tx
        .delete(schema.heroPhotos)
        .where(eq(schema.heroPhotos.photoId, id));
      await deletePhotoMemberships(tx, [id]);
      await tx
        .update(schema.series)
        .set({ coverPhotoId: null })
        .where(eq(schema.series.coverPhotoId, id));

      const [sharer] = await tx
        .select({ id: schema.photos.id })
        .from(schema.photos)
        .where(eq(schema.photos.url, photo.url))
        .limit(1);
      const storageKeys = unsharedPhotoStorageKeys(photo, !!sharer);
      return { status: "purged", storageKeys } as const;
    }),
  );
}

async function deleteStorageKeys(keys: readonly string[]) {
  for (const key of keys) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    } catch (error) {
      // DB deletion has already committed. A leftover object is safer than a DB
      // photo whose image disappeared; the orphan audit can remove it later.
      console.error(`[purge] storage cleanup failed for ${key}:`, error);
    }
  }
}

async function deleteUnreferencedStorageKeys(keys: readonly string[]) {
  const unreferenced: string[] = [];
  for (const key of keys) {
    // 高精細の四角は、保存する1枚を通して参照される（鍵を列に持たない）。
    const zoomStem = zoomStemFromTileKey(key);
    const [reference] = await withRetry(() =>
      db
        .select({ id: schema.photos.id })
        .from(schema.photos)
        .where(
          zoomStem
            ? eq(schema.photos.url, keyToProxyUrl(`photos/${zoomStem}.jpg`))
            : or(
                eq(schema.photos.url, keyToProxyUrl(key)),
                eq(schema.photos.thumbKey, key),
                eq(schema.photos.mediumKey, key),
              ),
        )
        .limit(1),
    );
    if (!reference) unreferenced.push(key);
  }
  await deleteStorageKeys(unreferenced);
}

// Upload size guards and MIME whitelist imported from ./security

// ── note RSS (J1) — server-side fetch + in-memory cache ─
// Fetch note.com's per-user RSS, parse to a small post list, and cache so we
// don't hammer note (or block page render) on every request. Must never throw:
// on failure the section simply renders empty.
const NOTE_CACHE_TTL_MS = 30 * 60_000; // 30 min
const NOTE_NEG_TTL_MS = 2 * 60_000; // 2 min — short cooldown after a failed fetch
const noteCache = new Map<string, { posts: NotePost[]; ts: number }>();
// Last-failure timestamp per username. Without it, a misconfigured username or a
// note.com outage makes every cold request pay the full (up to 8s) fetch timeout.
const noteFailTs = new Map<string, number>();

async function fetchNotePosts(
  username: string,
  limit: number,
): Promise<NotePost[]> {
  const cached = noteCache.get(username);
  const now = Date.now();
  if (cached && now - cached.ts < NOTE_CACHE_TTL_MS)
    return cached.posts.slice(0, limit);
  // No usable cache and a recent failure → skip the slow refetch for a short window.
  const failTs = noteFailTs.get(username);
  if (!cached && failTs && now - failTs < NOTE_NEG_TTL_MS) return [];
  try {
    const res = await fetch(
      `https://note.com/${encodeURIComponent(username)}/rss`,
      {
        headers: { "User-Agent": "Mozilla/5.0 (portfolio-site note-feed)" },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) throw new Error(`RSS ${res.status}`);
    const xml = await res.text();
    const posts = parseNoteRss(xml);
    noteCache.set(username, { posts, ts: now });
    noteFailTs.delete(username); // recovered — clear the cooldown
    return posts.slice(0, limit);
  } catch (e) {
    console.error(
      "[note] RSS fetch failed:",
      e instanceof Error ? e.message : e,
    );
    noteFailTs.set(username, now);
    // Serve stale cache if present; otherwise empty. Never throw.
    return cached ? cached.posts.slice(0, limit) : [];
  }
}

const THUMB_WIDTH = 640;
const THUMB_QUALITY = 82;
const MEDIUM_WIDTH = 1920;
const MEDIUM_QUALITY = 85;

async function generateWebP(
  input: Buffer,
  maxWidth: number,
  quality: number,
): Promise<Buffer> {
  return sharp(input)
    .rotate()
    .resize({ width: maxWidth, withoutEnlargement: true })
    .webp({ quality })
    .toBuffer();
}

/**
 * 公開応答から管理専用の6列を落とす。**剥がす場所はここ1か所だけにする。**
 *
 * 2か所に増やすと、片方に列を足し忘れて `fileHash` などが公開側へ漏れる。
 * `photo-list-columns.test.ts` がこの関数を名指しで見張っている。
 */
export function toPublicPhoto<
  T extends {
    fileHash?: unknown;
    thumbKey?: unknown;
    mediumKey?: unknown;
    zoomSize?: unknown;
    isPublished?: unknown;
    deletedAt?: unknown;
    shotAtSource?: unknown;
  },
>(row: T) {
  const {
    fileHash: _fileHash,
    thumbKey: _thumbKey,
    mediumKey: _mediumKey,
    zoomSize: _zoomSize,
    isPublished: _isPublished,
    deletedAt: _deletedAt,
    shotAtSource: _shotAtSource,
    ...pub
  } = row;
  return pub;
}

export function photoWithThumbs<
  T extends {
    thumbKey?: string | null;
    mediumKey?: string | null;
    rotationDeg?: number | null;
    url?: string | null;
    zoomSize?: string | null;
  },
>(
  p: T,
): T & { thumbUrl: string | null; mediumUrl: string | null; zoom: string | null } {
  const rotationDeg = normalizeRotationDeg(p.rotationDeg);
  const rotated = rotationDeg !== 0;
  // 拡大用の高精細: 「置き場所#大きさ」。四角は作り置きなので、回した写真には出さない
  //（回した向きの四角は無い。今までどおり保存する1枚から拡大する）。
  const zoomSize = parseZoomSize(p.zoomSize);
  const zoomBase = zoomSize && !rotated && p.url
    ? zoomBaseKey(p.url.replace("/api/images/", ""))
    : null;
  return {
    ...p,
    zoom: zoomSize && zoomBase
      ? `${keyToPublicUrl(zoomBase)}#${formatZoomSize(zoomSize)}`
      : null,
    thumbUrl: p.thumbKey
      ? rotated
        ? keyToProxyUrl(p.thumbKey, { rotationDeg })
        : keyToPublicUrl(p.thumbKey)
      : null,
    mediumUrl: p.mediumKey
      ? rotated
        ? keyToProxyUrl(p.mediumKey, { rotationDeg })
        : keyToPublicUrl(p.mediumKey)
      : null,
  };
}

function keyToPublicUrl(key: string): string {
  if (R2_PUBLIC_URL) return `${R2_PUBLIC_URL}/${key}`;
  return keyToProxyUrl(key);
}

function thumbKeyFrom(originalKey: string): string {
  const name = originalKey.replace(/^photos\//, "").replace(/\.[^.]+$/, "");
  return `thumbs/${name}.webp`;
}

function mediumKeyFrom(originalKey: string): string {
  const name = originalKey.replace(/^photos\//, "").replace(/\.[^.]+$/, "");
  return `medium/${name}.webp`;
}

async function generateAndUploadThumbnails(
  optimisedBuf: Buffer,
  originalKey: string,
): Promise<{ thumbKey: string; mediumKey: string }> {
  const tKey = thumbKeyFrom(originalKey);
  const mKey = mediumKeyFrom(originalKey);
  // 2枚を同時に作らず、表示用の変換とも重ねない（メモリの小さいサーバーのため）。
  const [thumbBuf, mediumBuf] = await withImageTransformLimit(
    UPLOAD_NEVER_ABORTED,
    async () => [
      await generateWebP(optimisedBuf, THUMB_WIDTH, THUMB_QUALITY),
      await generateWebP(optimisedBuf, MEDIUM_WIDTH, MEDIUM_QUALITY),
    ],
  );
  await uploadAllOrCleanup(
    [
      uploadToStorage(tKey, thumbBuf, "image/webp").then(() => tKey),
      uploadToStorage(mKey, mediumBuf, "image/webp").then(() => mKey),
    ],
    deleteStorageKeys,
  );
  return { thumbKey: tKey, mediumKey: mKey };
}

async function generateAndUploadThumb(
  optimisedBuf: Buffer,
  originalKey: string,
): Promise<{ thumbKey: string }> {
  const tKey = thumbKeyFrom(originalKey);
  const thumbBuf = await generateWebP(optimisedBuf, THUMB_WIDTH, THUMB_QUALITY);
  await uploadToStorage(tKey, thumbBuf, "image/webp");
  return { thumbKey: tKey };
}

async function generateAndUploadMedium(
  optimisedBuf: Buffer,
  originalKey: string,
): Promise<{ mediumKey: string }> {
  const mKey = mediumKeyFrom(originalKey);
  const mediumBuf = await generateWebP(
    optimisedBuf,
    MEDIUM_WIDTH,
    MEDIUM_QUALITY,
  );
  await uploadToStorage(mKey, mediumBuf, "image/webp");
  return { mediumKey: mKey };
}

/**
 * 元のファイルから拡大用の高精細を作り、保存先へ置く。作らなかったときは null。
 * 元の長辺が保存する1枚（{@link UPLOAD_MAX_PX}）を1割以上超えないなら作らない
 *（保存する1枚からの拡大と見分けがつかない）。
 */
async function generateAndUploadZoomTiles(
  sourcePath: string,
  originalKey: string,
): Promise<string | null> {
  const base = zoomBaseKey(originalKey);
  // 四角から元の写真をたどるとき（非公開の判定・片付け）は「photos/<名前>.jpg」と決めて引く。
  // それ以外の鍵を持つ古い写真には作らない。
  if (!base || !/^photos\/[^/]+\.jpg$/.test(originalKey)) return null;
  const built = await withImageTransformLimit(UPLOAD_NEVER_ABORTED, () =>
    buildZoomTiles(sourcePath, { minSourcePx: Math.round(UPLOAD_MAX_PX * 1.1) }),
  );
  if (!built) return null;
  const uploaded: string[] = [];
  try {
    await runPooled(built.tiles, 6, async (tile) => {
      const key = `${base}/${tile.rel}`;
      await uploadToStorage(
        key,
        await readFile(tile.path),
        "image/webp",
      );
      uploaded.push(key);
    });
    return formatZoomSize(built.size);
  } catch (error) {
    // 途中まで置いた四角を残さない（欠けたまま公開すると、拡大した先に穴が開く）。
    await deleteStorageKeys(uploaded);
    throw error;
  } finally {
    await built.cleanup();
  }
}

async function uploadToStorage(key: string, buf: Buffer, contentType: string) {
  assertStorageConfigured();
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: buf,
      ContentType: contentType,
    }),
  );
}

function keyToProxyUrl(
  key: string,
  params: { w?: number | null; q?: number | null; rotationDeg?: unknown } = {},
) {
  return imageUrlWithParams(`/api/images/${key}`, params);
}

// reorder 系の ids は `as { ids: number[] }` キャストだけでは実行時検証に
// ならない(配列以外で TypeError → 500)。batch エンドポイントと同じ基準で
// 整数のみに絞る。
function parseFocalPoint(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

type RawExecutor = {
  execute?: (query: SQL) => Promise<unknown>;
  run?: (query: SQL) => Promise<unknown>;
};

async function executeRaw(
  query: SQL,
  executor: RawExecutor = db as unknown as RawExecutor,
) {
  if (typeof executor.execute === "function") return executor.execute(query);
  if (typeof executor.run === "function") return executor.run(query);
  throw new Error("Database raw execution is not supported.");
}

function passwordMatches(input: unknown): boolean {
  return _passwordMatches(input, ADMIN_PASSWORD);
}

const loginFails = new Map<string, { count: number; first: number }>();
/** 展示のひとことは、1つの IP から10分に6件まで（機械の連投を止める）。 */
const allowExhibitionNote = createWindowLimiter({ windowMs: 10 * 60 * 1000, max: 6 });
/** ひとコマ東京の「灯す」は、1つの IP から10分に10回まで（番号札の総当たりを止める）。 */
const allowOneframeLight = createWindowLimiter({ windowMs: 10 * 60 * 1000, max: 10 });

/** ひとコマ東京のコマの写真を、公開の形にする（管理専用の列は出さない）。 */
function oneframePhoto(p: FramePhotoRow | null): OneframePhoto | null {
  return p ? { url: p.url, width: p.width, height: p.height, rotationDeg: p.rotationDeg } : null;
}
function clientIp(c: any): string {
  return clientIpFrom(
    c.req.header("x-forwarded-for"),
    c.req.header("x-real-ip"),
  );
}

function isHttps(c: any): boolean {
  return isHttpsRequest(c.req.header("x-forwarded-proto"), c.req.url);
}

// 送られた画像を一時ファイルへ置く（upload-spool.ts）。断る理由は呼び出し側が返す。
void clearSpoolDirectory().catch(() => {});
const UPLOAD_NEVER_ABORTED = new AbortController().signal;
async function receiveImageUpload(req: Request) {
  const result = await spoolUpload(req, {
    maxBytes: IMAGE_MAX_BYTES,
    accept: isAllowedUploadImageFile,
  });
  if (result.ok) return result;
  if (result.reason === "type")
    return {
      ok: false as const,
      status: 415 as const,
      error: "許可されていないファイル形式です。",
    };
  if (result.reason === "too-large")
    return { ok: false as const, status: 413 as const, error: imageTooLargeMessage() };
  return { ok: false as const, status: 400 as const, error: "No file" };
}

// Auth middleware
const requireAdmin = async (c: any, next: any) => {
  const session = getCookie(c, SESSION_KEY);
  if (session !== SESSION_VALUE) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
};

const app = new Hono()
  .basePath("api")
  .onError((err, c) => {
    if (err.message?.includes("JSON")) {
      return c.json({ error: "Invalid request body" }, 400);
    }
    // 保存先設定不足は「サーバの一時的な設定問題」であって呼び出し側の
    // バグではないので、汎用500に潰さず変数名だけを503で返す(値は含めない)。
    // uploadToStorage は認証済み admin ルートからしか呼ばれない。
    if (err instanceof StorageConfigError) {
      console.error("[api] storage not configured:", err.message);
      return c.json(
        {
          error: STORAGE_NOT_CONFIGURED_MESSAGE,
          code: STORAGE_NOT_CONFIGURED_CODE,
          missing: err.missing,
        },
        503,
      );
    }
    if (err instanceof UnreadableImageError) {
      return c.json({ error: UNREADABLE_IMAGE_MESSAGE }, 422);
    }
    console.error("[api] unhandled error:", errorDetailsForLog(err));
    return c.json({ error: "Internal server error" }, 500);
  })
  .use(
    cors({
      // Same-origin requests (no Origin header) need no ACAO; cross-origin is allowed
      // only for known origins. Everything else gets no CORS grant.
      origin: (origin) => (isAllowedOrigin(origin) ? origin : ""),
      credentials: true,
    }),
  )
  // Stop browsers MIME-sniffing JSON/error bodies into something executable.
  // no-store keeps proxies from ever caching API JSON — during the 06-13 gzip
  // incident the edge cached compressed bodies and replayed them post-fix, so
  // dynamic responses must stay uncacheable. Images keep their own immutable
  // caching (they were never compressed).
  .use(async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    if (!c.req.path.startsWith("/api/images/"))
      c.header("Cache-Control", "no-store");
  })
  // 書き込みの入口で本文の「形」だけを検査する。`null`・配列・数値が届くと
  // 各ルートの分解代入が TypeError になり、呼び出し側の誤りなのに 500 で
  // 返っていた。ここで 400 に落とす。Hono は解析結果を使い回すので、
  // 各ルートの `c.req.json()` が二重に読むことはない。
  // アップロード(multipart)など JSON 以外の本文には触れない。content-type を
  // 名乗らない本文もここでは読まない — 読むとアップロード経路の
  // `parseBody()` を壊しかねないため、意図的に対象外にしている。
  // (`lib/api.ts` の型付きクライアントは常に application/json を付ける)
  .use(async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    if (!(c.req.header("content-type") ?? "").includes("application/json"))
      return next();
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid request body" }, 400);
    }
    if (!isJsonObject(body))
      return c.json({ error: "リクエスト本文の形式が正しくありません。" }, 400);
    return next();
  })
  // Any successful admin mutation can change public HTML, OGP, navigation or
  // image selection. Advance one shared generation after the response succeeds;
  // server.ts clears only its in-memory public caches on the next page request.
  .use(async (c, next) => {
    await next();
    const mutates = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
    if (
      mutates &&
      c.req.path.startsWith("/api/admin/") &&
      c.res.status >= 200 &&
      c.res.status < 300
    ) {
      bumpPublicContentVersion();
    }
  })

  // ── Health ──────────────────────────────────────────────
  .get("/health", (c) => {
    const rss = process.memoryUsage.rss();
    return c.json(
      {
        status: "ok",
        build: BUILD_ID,
        // 本番で実際に動いている版。セキュリティ更新が届いたかを外から確かめるため（2026-10-25）。
        runtime: {
          // 開発サーバー（Vite）は Node で動くので、Bun が無いこともある。
          bun: typeof Bun === "undefined" ? null : Bun.version,
          sharp: sharp.versions.sharp,
          vips: sharp.versions.vips,
        },
        mem: {
          rssMB: Math.round(rss / 1024 / 1024),
          resizeCacheMB: Math.round(resizeBytes / 1024 / 1024),
          resizeCacheEntries: resizeCache.size,
          resizeInFlightEntries: resizeInFlight.size,
          activeImageTransforms,
          queuedImageTransforms: imageTransformQueue.length,
          origCacheMB: Math.round(origBytes / 1024 / 1024),
          origCacheEntries: origCache.size,
          origInFlightEntries: origInFlight.size,
          // コンテナの上限（読めないときは null）。rss がどれだけ近いかを見るため。
          limitMB: MEMORY_LIMIT_MB,
        },
      },
      200,
    );
  })

  // ── Image proxy (storage → optional thumbnail resize → cache) ─
  // Storage holds UPLOAD_MAX_PX (3200px) optimised images (~1-3MB), so
  // on-the-fly resize works from an already-small source and is fast
  // (resizing a few MB, not a ~60MB camera original).
  .on(["GET", "HEAD"], "/images/*", async (c) => {
    const headOnly = c.req.raw.method === "HEAD";
    const imageResponse = (
      buf: Buffer,
      type: string,
      extraHeaders: Record<string, string> = {},
    ) =>
      new Response(headOnly ? null : asBody(buf), {
        headers: {
          "Content-Type": type,
          "Content-Length": String(buf.length),
          "Cache-Control": PRIVATE_MEDIA_ACCESS ? "private, no-store" : "public, max-age=31536000, immutable",
          ...extraHeaders,
        },
      });
    const key = c.req.path.replace("/api/images/", "");
    // 不正な % エンコード(例: "%zz")で decodeURIComponent が throw すると
    // onError 経由の 500 になる。存在しないキーと同じ扱い(404)に落とす。
    let decodedKey: string;
    try {
      decodedKey = decodeURIComponent(key);
    } catch {
      return c.json({ error: "Not found" }, 404);
    }
    if (!isAllowedImageKey(decodedKey)) {
      return c.json({ error: "Not found" }, 404);
    }
    // New isolated customer sites check visibility BEFORE reading any cached bytes.
    // Existing sites opt in separately; their already published URLs are not silently changed.
    if (PRIVATE_MEDIA_ACCESS && getCookie(c, SESSION_KEY) !== SESSION_VALUE) {
      c.header("Cache-Control", "private, no-store");
      let visible = false;
      if (/^(photos|thumbs|medium)\//.test(decodedKey)) {
        const rows = await withRetry(() => db.select({ id: schema.photos.id }).from(schema.photos).where(and(
          eq(schema.photos.isPublished, true), isNull(schema.photos.deletedAt),
          or(eq(schema.photos.url, keyToProxyUrl(decodedKey)), eq(schema.photos.thumbKey, decodedKey), eq(schema.photos.mediumKey, decodedKey)),
        )).limit(1));
        visible = rows.length > 0;
      } else if (decodedKey.startsWith(ZOOM_KEY_PREFIX)) {
        const stem = zoomStemFromTileKey(decodedKey);
        if (stem) {
          const rows = await withRetry(() => db.select({ id: schema.photos.id }).from(schema.photos).where(and(
            eq(schema.photos.isPublished, true), isNull(schema.photos.deletedAt),
            eq(schema.photos.url, keyToProxyUrl(`photos/${stem}.jpg`)),
          )).limit(1));
          visible = rows.length > 0;
        }
      } else if (/^(hero|profile)\//.test(decodedKey)) {
        const rows = await withRetry(() => db.select({ key: schema.siteSettings.key }).from(schema.siteSettings).where(and(
          inArray(schema.siteSettings.key, ["heroPhotoUrl", "profilePhotoUrl"]), eq(schema.siteSettings.value, keyToProxyUrl(decodedKey)),
        )).limit(1));
        visible = rows.length > 0;
      } else if (decodedKey.startsWith("fonts/")) {
        // Uploaded web fonts are public presentation resources, never photo originals.
        visible = true;
      }
      if (!visible) return c.json({ error: "Not found" }, 404);
    }
    const width = clampImageWidth(c.req.query("w"));
    const height = clampImageHeight(c.req.query("h"));
    const quality = clampImageQuality(c.req.query("q"));
    const rotationDeg = parseRotationDeg(c.req.query("rot"));
    if (rotationDeg === null) {
      return c.json({ error: "Invalid rotation" }, 400);
    }

    // Format selection: explicit `fmt` query param (for <picture> sources) takes
    // priority; otherwise Accept-header negotiation picks the best the browser
    // supports. Always on — the old env-var gate was a Runable-era precaution.
    const fmtParam = c.req.query("fmt");
    const fmt: "jpeg" | "webp" | "avif" =
      fmtParam === "avif"
        ? "avif"
        : fmtParam === "webp"
          ? "webp"
          : fmtParam === "jpeg"
            ? "jpeg"
            : (() => {
                const accept = c.req.header("accept") ?? "";
                return accept.includes("image/avif")
                  ? ("avif" as const)
                  : accept.includes("image/webp")
                    ? ("webp" as const)
                    : ("jpeg" as const);
              })();
    const ctypeOf: Record<string, string> = {
      jpeg: "image/jpeg",
      webp: "image/webp",
      avif: "image/avif",
    };
    const requestSignal = c.req.raw.signal;

    const cacheKey = `${decodedKey}__w${width ?? "orig"}__h${height ?? "auto"}__q${quality}__${fmt}__rot${rotationDeg}`;
    const etag = `"${createHash("md5").update(cacheKey).digest("hex")}"`;

    const ifNoneMatch = c.req.header("if-none-match");
    if (ifNoneMatch === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": PRIVATE_MEDIA_ACCESS ? "private, no-store" : "public, max-age=31536000, immutable",
          ...(!fmtParam ? { Vary: "Accept" } : {}),
        },
      });
    }

    const cached = cacheGet(cacheKey);
    if (cached) {
      return imageResponse(cached.buf, cached.type, {
        ETag: etag,
        ...(!fmtParam ? { Vary: "Accept" } : {}),
        "X-Cache": "HIT",
      });
    }

    // 同じ写真を待つ人は、作った人と同じ失敗を受け取る。ログで見分けられるように
    // 覚えておく（同じ時刻に同じ失敗が2行並ぶのは、変換の二重実行とは限らない）。
    let joined = false;
    try {
      const pending = resizeInFlight.get(cacheKey);
      if (pending) {
        joined = true;
        const waited = await joinInFlightVariant(pending, requestSignal);
        return imageResponse(waited.buf, waited.type, {
          ETag: etag,
          ...(!fmtParam ? { Vary: "Accept" } : {}),
          "X-Cache": "WAIT",
        });
      }

      const controller = new AbortController();
      const created = (async () => {
        const original = await getOriginal(decodedKey);

        if (!width && !height && rotationDeg === 0) {
          // No resize — return the already optimised original from the short-lived
          // original cache rather than copying it into the resized variant cache.
          return { buf: original.buf, type: original.type };
        }

        const out = await withImageTransformLimit(controller.signal, async () => {
          let base = sharp(original.buf).rotate();
          if (rotationDeg !== 0) base = base.rotate(rotationDeg);
          if (width || height) {
            base = base.resize({
              width: width ?? undefined,
              height: height ?? undefined,
              fit: width && height ? "cover" : "inside",
              withoutEnlargement: true,
            });
          }
          if (fmt === "avif") {
            // AVIF quality scale runs ~10-20 points lower than JPEG for equivalent
            // perceptual quality; effort bounded to avoid blocking the request.
            return base
              .avif({ quality: Math.max(40, quality - 10), effort: 4 })
              .toBuffer();
          }
          if (fmt === "webp") {
            return base.webp({ quality }).toBuffer();
          }
          // Full chroma for large/focal renders (gallery tiles, hero, lightbox);
          // 4:2:0 is fine for small thumbnails and keeps their bytes down.
          return base
            .jpeg({
              quality,
              mozjpeg: true,
              chromaSubsampling: !width || width >= 1000 ? "4:4:4" : "4:2:0",
            })
            .toBuffer();
        });

        const result = { buf: out, type: ctypeOf[fmt] };
        cacheSet(cacheKey, result.buf, result.type);
        return result;
      })();

      const timedCreated = withTimeout(
        created,
        IMAGE_VARIANT_TIMEOUT_MS,
        `image variant ${cacheKey}`,
      );
      const inFlight: InFlightVariant = {
        promise: timedCreated,
        controller,
        waiters: 0,
      };
      resizeInFlight.set(cacheKey, inFlight);
      // 掃除は共有Promiseの決着に紐づける。最初のリクエストの応答完了で消すと、
      // 変換継続中にエントリが消えて後続が同じ変換を二重に始めてしまう。
      // 決着時は必ずabortし、timeout・失敗後も変換枠の待ち行列に残った処理を
      // 打ち切る(Codexレビュー 2026-07-20 P1)。実行中のsharpは中断APIが無く
      // 従来どおり完走してcacheに入る。成功後のabortは全listener解除済みのno-op
      void timedCreated
        .catch(() => {})
        .finally(() => {
          controller.abort();
          if (resizeInFlight.get(cacheKey) === inFlight) {
            resizeInFlight.delete(cacheKey);
          }
        });
      const result = await joinInFlightVariant(inFlight, requestSignal);
      return imageResponse(result.buf, result.type, {
        ETag: etag,
        ...(!fmtParam ? { Vary: "Accept" } : {}),
        "X-Cache": "MISS",
      });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") {
        return new Response(null, { status: 499 });
      }
      // 本当に無い写真だけを 404 にする。取り寄せの遅れ・一時的な失敗まで 404 に
      // していたので、ブラウザや中継に「この写真は無い」と覚えられ得た。
      // 一時的な失敗は 503（保存させない・少し置けば取り直せる）。
      const missing = isMissingStorageObject(e);
      console.error(
        `[image] proxy failed${joined ? " (waited on a shared request)" : ""}:`,
        e instanceof Error ? e.message : e,
      );
      if (missing) return c.json({ error: "Not found" }, 404);
      return c.json({ error: "Temporarily unavailable" }, 503, {
        "Cache-Control": "no-store",
        "Retry-After": "5",
      });
    }
  })

  // ── Admin Auth ──────────────────────────────────────────
  .post("/admin/login", async (c) => {
    if (!ADMIN_PASSWORD) {
      return c.json(
        { error: "サーバー設定エラー (ADMIN_PASSWORD 未設定)" },
        500,
      );
    }
    const ip = clientIp(c);
    const rec = loginFails.get(ip);
    const now = Date.now();
    // 遅延削除(同一IP再訪時のみ)だけでは多数IPからの試行でエントリが溜まり
    // 続けるため、肥大したらウィンドウ切れをまとめて掃除する。
    if (loginFails.size > 500) {
      for (const [k, v] of loginFails) {
        if (now - v.first >= LOGIN_WINDOW_MS) loginFails.delete(k);
      }
    }
    // Drop the record once its window has elapsed.
    if (rec && now - rec.first >= LOGIN_WINDOW_MS) loginFails.delete(ip);
    const active = loginFails.get(ip);
    if (active && active.count >= LOGIN_MAX_FAILS) {
      return c.json(
        { error: "試行回数が多すぎます。しばらくしてから再度お試しください。" },
        429,
      );
    }

    const { password } = await c.req
      .json()
      .catch(() => ({ password: undefined }));
    if (!passwordMatches(password)) {
      const cur = loginFails.get(ip);
      if (cur) cur.count += 1;
      else loginFails.set(ip, { count: 1, first: now });
      return c.json({ error: "パスワードが違います" }, 401);
    }
    loginFails.delete(ip); // success clears the counter
    setCookie(c, SESSION_KEY, SESSION_VALUE, {
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 7,
      path: "/",
      sameSite: "Lax",
      secure: isHttps(c), // Secure over HTTPS (prod); off for http://localhost (dev)
    });
    return c.json({ ok: true }, 200);
  })

  .post("/admin/logout", async (c) => {
    deleteCookie(c, SESSION_KEY, { path: "/" });
    return c.json({ ok: true }, 200);
  })

  .get("/admin/me", async (c) => {
    const session = getCookie(c, SESSION_KEY);
    return c.json({ authenticated: session === SESSION_VALUE }, 200);
  })

  .route("/admin/pdf", portfolioPdfRoutes(requireAdmin, getOriginal, withImageTransformLimit))

  // ── Admin: Setup health (read-only) ─────────────────────
  // 「はじめに」画面が写真を選ぶ前に保存先の未接続へ気づけるようにする。
  // 環境変数の有無だけを見る純粋な判定で、ストレージへの読み書きや
  // 接続テストは行わない。値(秘密情報)は返さない。
  .get("/admin/setup-health", requireAdmin, (c) => {
    return c.json(storageHealth(), 200);
  })

  // ── Site Settings ───────────────────────────────────────
  .get("/settings", async (c) => {
    const rows = await withRetry(() => db.select().from(schema.siteSettings));
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;
    // 設定が空のときに出る Contact の文は、持ち主のサイトと、買った人のサイトで
    // 分ける。約束の数字（返信日数・納品期間）を、自分で決めていない人の名前で
    // 出さないため。akieguchi.com の表示は変わらない。
    const contactDefaults = contactDefaultsFor(settings.siteUrl);
    return c.json(
      {
        siteName: settings.siteName ?? displayNameFrom(settings),
        siteNameEn: settings.siteNameEn ?? displayNameEnFrom(settings),
        heroSubtitle: settings.heroSubtitle ?? "Photography",
        heroPhotoUrl: settings.heroPhotoUrl ?? "",
        profilePhotoUrl: settings.profilePhotoUrl ?? "",
        siteDescription:
          settings.siteDescription ?? siteDescriptionFrom(settings),
        metaDescriptionHome: settings.metaDescriptionHome ?? "",
        metaDescriptionGallery: settings.metaDescriptionGallery ?? "",
        metaDescriptionAbout: settings.metaDescriptionAbout ?? "",
        metaDescriptionSeries: settings.metaDescriptionSeries ?? "",
        metaDescriptionContact: settings.metaDescriptionContact ?? "",
        profileName: settings.profileName ?? displayNameFrom(settings),
        profileNameKata:
          settings.profileNameKata ?? SITE_DEFAULTS.profileNameKata,
        profileNameEn: settings.profileNameEn ?? displayNameEnFrom(settings),
        profileBio: settings.profileBio ?? SITE_DEFAULTS.profileBio,
        // i18n Phase 3: English counterpart. Empty = ProfilePage falls back to profileBio.
        profileBioEn: settings.profileBioEn ?? "",
        profileInstagram: settings.profileInstagram ?? "",
        profileTwitter: settings.profileTwitter ?? "",
        profileNote: settings.profileNote ?? "",
        // 名刺の QR のページに足す行き先。住所が空なら並ばない。
        cardExtraLabel: settings.cardExtraLabel ?? "",
        cardExtraUrl: settings.cardExtraUrl ?? "",
        themeBg: settings.themeBg ?? "",
        themeText: settings.themeText ?? "",
        // B-21: 暗い表示用の色。空なら styles.css の [data-theme="dark"] 既定へ戻す。
        // 明るい表示用の色を暗い表示へ流用すると読めなくなるため、別のキーで持つ。
        themeBgDark: settings.themeBgDark ?? "",
        themeTextDark: settings.themeTextDark ?? "",
        navOpacity: settings.navOpacity ?? "",
        navSize: settings.navSize ?? "",
        bodySize: settings.bodySize ?? "",
        headingSize: settings.headingSize ?? "",
        sectionLabelSize: settings.sectionLabelSize ?? "",
        sectionLabelOpacity: settings.sectionLabelOpacity ?? "",
        heroNameSize: settings.heroNameSize ?? "",
        heroNameColor: settings.heroNameColor ?? "",
        heroNameEnSize: settings.heroNameEnSize ?? "",
        heroNameEnColor: settings.heroNameEnColor ?? "",
        heroSubSize: settings.heroSubSize ?? "",
        heroSubColor: settings.heroSubColor ?? "",
        footerOpacity: settings.footerOpacity ?? "",
        footerSize: settings.footerSize ?? "",
        snsOpacity: settings.snsOpacity ?? "",
        fontJa: settings.fontJa ?? "Shippori Mincho",
        fontEn: settings.fontEn ?? "Cormorant Garamond",
        customFontJaName: settings.customFontJaName ?? "",
        customFontJaUrl: settings.customFontJaUrl ?? "",
        customFontEnName: settings.customFontEnName ?? "",
        customFontEnUrl: settings.customFontEnUrl ?? "",
        customFontJaCategory: settings.customFontJaCategory ?? "",
        customFontEnCategory: settings.customFontEnCategory ?? "",
        // ── A3: font weights（"" = CSS 既定: ヒーロー名700 / 本文400）──
        heroNameWeight: settings.heroNameWeight ?? "",
        bodyWeight: settings.bodyWeight ?? "",
        // ── A1: letter-spacing ──
        heroNameTracking: settings.heroNameTracking ?? "",
        heroNameEnTracking: settings.heroNameEnTracking ?? "",
        navTracking: settings.navTracking ?? "",
        sectionLabelTracking: settings.sectionLabelTracking ?? "",
        bodyTracking: settings.bodyTracking ?? "",
        // ── A2: line-height ──
        bodyLeading: settings.bodyLeading ?? "",
        sectionLeading: settings.sectionLeading ?? "",
        // ── D4: global scale + link styling ──
        globalFontScale: settings.globalFontScale ?? "",
        linkHoverColor: settings.linkHoverColor ?? "",
        linkUnderline: settings.linkUnderline ?? "",
        // ── D3: meta value presets (JSON arrays) ──
        metaPresetsCamera: settings.metaPresetsCamera ?? "",
        metaPresetsLens: settings.metaPresetsLens ?? "",
        // Empty default — Layout then renders "© <current year> <siteName>" with an
        // auto-updating year. A hardcoded default here would pin the year forever.
        footerText: settings.footerText ?? "",
        contactIntro: settings.contactIntro ?? CONTACT_INTRO_DEFAULT,
        // i18n Phase 3: English counterpart for /en/contact. Empty = falls back to contactIntro.
        contactIntroEn: settings.contactIntroEn ?? "",
        // 2026-07-08 動線改善(トーンA・オーナー承認済み): 依頼の心理的ハードルを
        // 下げる添え書き・流れの説明。空文字を保存すれば非表示にできる。
        contactNote: settings.contactNote ?? contactDefaults.contactNote,
        contactNoteEn: settings.contactNoteEn ?? "",
        // 撮影を受ける地域。**既定は空**——contact-defaults.ts と同じ理由で、
        // 持ち主の活動範囲を、Kit を買った人のサイトに出してはいけない。
        contactAreas: settings.contactAreas ?? "",
        contactAreasEn: settings.contactAreasEn ?? "",
        contactFlow: settings.contactFlow ?? contactDefaults.contactFlow,
        contactFlowEn: settings.contactFlowEn ?? "",
        // i18n Phase 3: always-visible "English welcome" note on /contact and /en/contact,
        // shown regardless of language toggle. Empty = hidden.
        contactEnglishNote:
          settings.contactEnglishNote ?? "English inquiries welcome.",
        contactMessagePlaceholder:
          settings.contactMessagePlaceholder ??
          "例: 希望する撮影の内容 / 希望日・場所 / 参考にしたい雰囲気(あれば)",
        contactEmail: settings.contactEmail ?? "",
        formspreeUrl: settings.formspreeUrl ?? "",
        // ── Labels / Text ──
        navLabelTop: settings.navLabelTop ?? "TOP",
        navLabelGallery: settings.navLabelGallery ?? "Gallery",
        navLabelWork: settings.navLabelWork ?? "Work",
        navLabelAbout: settings.navLabelAbout ?? "About",
        navLabelContact: settings.navLabelContact ?? "Contact",
        snsLabelInstagram: settings.snsLabelInstagram ?? "Instagram",
        snsLabelTwitter: settings.snsLabelTwitter ?? "X",
        snsLabelNote: settings.snsLabelNote ?? "note",
        worksLabel: settings.worksLabel ?? "Works",
        viewAllLabel: settings.viewAllLabel ?? "View all →",
        viewAllCtaLabel: settings.viewAllCtaLabel ?? "すべての作品を見る",
        galleryLabel: settings.galleryLabel ?? "Gallery",
        filterAllLabel: settings.filterAllLabel ?? "All",
        profileLabel: settings.profileLabel ?? "Profile",
        contactLabel: settings.contactLabel ?? "Contact",
        contactSentMessage:
          settings.contactSentMessage ?? contactDefaults.contactSentMessage,
        contactSendAnother: settings.contactSendAnother ?? "Send another",
        contactFormName: settings.contactFormName ?? "Name",
        contactFormEmail: settings.contactFormEmail ?? "Email",
        contactFormSubject: settings.contactFormSubject ?? "Subject",
        contactSubjectOptions:
          settings.contactSubjectOptions ?? contactDefaults.contactSubjectOptions,
        contactFormMessage: settings.contactFormMessage ?? "Message",
        // 既定は空にする。1つの値を日英で使い回すので、どちらかの言語で必ず
        // 間違うことになる。空なら、画面側が表示中の言語に合う文を出す。
        contactErrorMessage: settings.contactErrorMessage ?? "",
        contactSendButton: settings.contactSendButton ?? "Send",
        contactSendingButton: settings.contactSendingButton ?? "Sending...",
        // ── E1: hero display mode ──
        heroMode: settings.heroMode ?? "carousel", // "carousel" | "single" | "quiet-grid" | "editorial" | "immersive"
        heroMotionSpeed: settings.heroMotionSpeed ?? "standard", // slow | standard | quick
        heroRevealOrder: settings.heroRevealOrder ?? "photo-first", // text-first | photo-first | together
        heroHeight: settings.heroHeight ?? "", // vh number, e.g. "70"
        heroOverlay: settings.heroOverlay ?? "on", // "on" | "off"
        // EE: accent colour for hover/active/focus (empty = per-spot fallbacks)
        accentColor: settings.accentColor ?? "",
        // BB: nav position / hover effect (defaults = current look)
        navPosition: settings.navPosition ?? "top", // top | left | bottom
        navHoverEffect: settings.navHoverEffect ?? "fade", // fade | underline | dot | blur
        // ページ最上部でのヘッダーの地。solid | fade | none
        headerBackground: settings.headerBackground ?? "solid",
        // About の構成。side（写真左・既定）| stack（写真を上に大きく）|
        // quiet（写真なし・文章主体）。写真が未設定のときは quiet で描く
        profileLayout: settings.profileLayout ?? "side",
        // Contact の構成。center（中央・細い1列・既定）| left（左寄せ）|
        // split（説明を左・フォームを右。説明が空なら left へ倒す）
        contactLayout: settings.contactLayout ?? "center",
        // シリーズ一覧の札。caption（表紙の下に題名・既定）| overlay（題名を
        // 表紙へ重ねる）| wide（3:2 の横長）
        seriesCardStyle: settings.seriesCardStyle ?? "caption",
        // フッターの並べ方。center（中央・既定）| left（左寄せ）| split（SNSを左・著作表示を右）
        footerLayout: settings.footerLayout ?? "center",
        // 各ページの見出しの型。label（小さな大文字・中央・既定）| left | display | hidden
        pageTitleStyle: settings.pageTitleStyle ?? "label",
        // サイト全体の骨格。classic（既定・従来どおり）| book（写真集の試作）
        siteDesign: settings.siteDesign ?? "classic",
        // 写真集のトップの写真。空 = 自動
        bookCoverPhotoId: settings.bookCoverPhotoId ?? "",
        // 写真中心のトップの形。cover-selection（既定）| cover-only
        photoTopLayout: settings.photoTopLayout ?? "cover-selection",
        // TOP に作家ステートメントを出す位置。off（既定）| before-works | after-works
        homeStatement: settings.homeStatement ?? "off",
        // 写真ビューアの壁。wall（白い展示壁・既定）| cinema（暗室）| paper（生成りの紙）
        viewerStyle: settings.viewerStyle ?? "wall",
        // 写真を開いたときに写真が占める大きさ。full（既定・従来どおり
        // 画面いっぱい）| soft（少し余白）| framed（額装）。壁の色を選べる
        // のに、写真が画面高の94%まで広がって壁が見えていなかった。
        viewerMat: settings.viewerMat ?? "full",
        // DD: 紙質感テクスチャ（none = 現状どおり何も乗せない）
        bgTexture: settings.bgTexture ?? "none", // none | grain-fine | grain-coarse | paper | marble | mist
        bgTextureOpacity: settings.bgTextureOpacity ?? "", // 0–0.15, CSS default 0.06
        // 写真のフェードイン方式 — fade(既定) | none | rise | scale
        photoRevealEffect: settings.photoRevealEffect ?? "fade",
        // 写真の見せ方。fill（既定・枠に合わせて切り抜く。従来どおり）|
        // whole（切り抜かずに元の縦横比のまま全体を見せる）。HERO・表紙・
        // シリーズの札と帯に効く。切り抜きが名前になっている3配置
        //（すべて正方形 / 縦長4:5 / 横長3:2）はこの設定に従わない。
        photoCrop: settings.photoCrop ?? "fill",
        // Search Console の HTML タグ検証（content 値のみ）。server の OGP 注入で出力
        googleSiteVerification: settings.googleSiteVerification ?? "",
        // 公開オリジン。sitemap/canonical/og:url/JSON-LD の基底。空 = SITE_URL/default
        siteUrl: settings.siteUrl ?? "",
        // CC: section spacing multipliers (empty = 1.0 = current rhythm)
        spacingHeroBottom: settings.spacingHeroBottom ?? "",
        spacingSectionGap: settings.spacingSectionGap ?? "",
        spacingPageTop: settings.spacingPageTop ?? "",
        spacingFooterTop: settings.spacingFooterTop ?? "",
        // AA: hero presentation — defaults keep the pre-AA look unchanged
        heroDisplayMode: settings.heroDisplayMode ?? "normal", // "normal" | "fullscreen"
        heroTitlePosition: settings.heroTitlePosition ?? "center", // center | bottom-left | bottom-right | top-left | top-right
        heroScrollEffect: settings.heroScrollEffect ?? "none", // none | fade | sink | parallax
        // ── E5: About / Profile foundation (empty-safe) ──
        profileStatement: settings.profileStatement ?? "",
        // i18n Phase 3: English counterpart. Empty = ProfilePage falls back to profileStatement.
        profileStatementEn: settings.profileStatementEn ?? "",
        profileGear: settings.profileGear ?? "",
        // ── E6: optional, low-key contact lead-in (off when empty) ──
        footerCtaLabel: settings.footerCtaLabel ?? "",
        templateCreditLabel:
          settings.templateCreditLabel ?? "Site template by Aki Eguchi",
        templateCreditUrl:
          settings.templateCreditUrl ??
          "https://akieguchi.com/portfolio-kit",
        // ── 撮影依頼 CTA — a closing "work with me" band on Top / Gallery / Series ──
        homeCtaEnabled: settings.homeCtaEnabled ?? "off", // "on" | "off"
        homeCtaTitle: settings.homeCtaTitle ?? "撮影のご依頼",
        homeCtaText:
          settings.homeCtaText ??
          "ポートレート・作品撮り・取材など、お気軽にご相談ください。",
        homeCtaButton: settings.homeCtaButton ?? "お問い合わせ",
        // 見開きのトップ（新しい構成）。Works の側の相談の文は、空で保存すると出さない。
        homeCtaOtherText: settings.homeCtaOtherText ?? SPREAD_OTHER_TEXT_DEFAULT,
        developTopStyle: developTopStyle(settings.developTopStyle),
        // ── homeGalleryCount: トップ Works 欄の初期表示枚数 ──
        homeGalleryCount: settings.homeGalleryCount ?? "12",
        // ── G: gallery controlled-random layout (JS-driven; see lib/gallery-layout) ──
        // Allowed ranges live in shared/setting-ranges.ts — do not restate them
        // here; the copies drifted from the real clamps once already.
        galleryGapScale: settings.galleryGapScale ?? "1",
        galleryEmptyRate: settings.galleryEmptyRate ?? "0.1",
        gallerySizeVariation: settings.gallerySizeVariation ?? "0.5",
        galleryColumns: settings.galleryColumns ?? "3", // W: a *maximum*; the rendered count steps down with width
        gallerySizeScale: settings.gallerySizeScale ?? "1", // X: tile size multiplier
        // スマホ専用の最大列数。空 = PC の値に従う（従来どおりの動き）。
        galleryColumnsMobile: settings.galleryColumnsMobile ?? "",
        // X: top (Works) overrides — empty string = inherit the gallery values
        topWorksColumns: settings.topWorksColumns ?? "",
        topWorksColumnsMobile: settings.topWorksColumnsMobile ?? "",
        topWorksSizeScale: settings.topWorksSizeScale ?? "",
        topWorksGapScale: settings.topWorksGapScale ?? "",
        gallerySeed: settings.gallerySeed ?? "1", // integer
        // ── P: series grid (Works series view) — JS-driven, like the gallery grid ──
        seriesGridColumns: settings.seriesGridColumns ?? "3", // PC
        seriesGridColumnsMobile: settings.seriesGridColumnsMobile ?? "2", // mobile
        // HERO のランダム: "off" | "shuffle"（選んだ写真の順だけ） | "any"（公開写真全体から）
        heroRandom: settings.heroRandom ?? "off",
        // ギャラリーにシリーズ所属の写真を出すか: "off"（出す・従来） | "on"（出さない）
        galleryExcludeSeries: settings.galleryExcludeSeries ?? "off",
        // ── TOP のシリーズ帯（横に流れる） ──
        topSeriesStream: settings.topSeriesStream ?? "after-works", // "off" | "before-works" | "after-works"
        topSeriesStreamLabel: settings.topSeriesStreamLabel ?? "Series",
        topSeriesStreamCaption: settings.topSeriesStreamCaption ?? "on", // "on" | "off"
        topSeriesStreamSpeed: settings.topSeriesStreamSpeed ?? "34", // px/秒
        topSeriesStreamHeight: settings.topSeriesStreamHeight ?? "260", // px
        // ── N: per-page grid layout type (JS-driven) — mosaic|grid|scroll(|…) ──
        galleryLayout: settings.galleryLayout ?? "mosaic",
        seriesLayout: settings.seriesLayout ?? "mosaic",
        topWorksLayout: settings.topWorksLayout ?? "stagger",
        // トップ Works の写真選択 — auto(並び順) | random | manual(topWorksIds)
        topWorksMode: settings.topWorksMode ?? "auto",
        topWorksIds: settings.topWorksIds ?? "",
        // 新しい構成の Portrait／Life に出す写真（選んだ順）。空なら分類から出す（shared/develop-structure.ts）。
        developPortraitIds: settings.developPortraitIds ?? "",
        developLifeIds: settings.developLifeIds ?? "",
        // 東京の撮影プラン（/tokyo）の作例。空なら、コードにある仮の並び（shared/tokyo-shoot.ts）。
        tokyoPhotoIds: settings.tokyoPhotoIds ?? "",
        // 扉の名前と添え書き（JSON。空なら初めの値）。読み方は shared/develop-structure.ts。
        developDoors: settings.developDoors ?? "",
        // トップを展示にするか。既定は off（shared/exhibition.ts の exhibitionStatus）。展示そのものは /exhibition に在る。
        // 題・会期は保存値があれば空でもそのまま（空にすれば出さない）。
        exhibitionOnTop: exhibitionStatus(settings.exhibitionOnTop, settings.siteUrl),
        exhibitionTitle: settings.exhibitionTitle ?? EXHIBITION_DEFAULTS.title,
        exhibitionDates: settings.exhibitionDates ?? EXHIBITION_DEFAULTS.dates,
        exhibitionText: settings.exhibitionText ?? EXHIBITION_DEFAULTS.text,
        exhibitionThanks: settings.exhibitionThanks ?? EXHIBITION_DEFAULTS.thanks,
        exhibitionPhotoIds: settings.exhibitionPhotoIds ?? "",
        exhibitionCaptions: settings.exhibitionCaptions ?? "",
        // 足した展示（前の展示・次の展示）。読み方は shared/exhibitions.ts。
        exhibitionArchive: settings.exhibitionArchive ?? "",
        // ── O6: smart albums (admin-only) — JSON array of saved photo filters ──
        smartAlbums: settings.smartAlbums ?? "[]",
        // ── I: series navigation toggle (JS-driven, like gallery) ──
        // "auto" (default) = show the Series nav link iff published series exist;
        // "on" = always show; "off" = always hide. Default avoids the trap where
        // created/published series stay invisible because nav was never enabled.
        seriesNavEnabled: settings.seriesNavEnabled ?? "auto", // "auto" | "on" | "off"
        // Work の棚をナビに出すか。シリーズと同じ3択で、既定は auto
        // （1本でも公開されていれば出る）。棚が空のうちは出ない。
        workNavEnabled: settings.workNavEnabled ?? "auto", // "auto" | "on" | "off"
        // ── 機能8: 並び順独立設定 ──
        gallerySortOrder: settings.gallerySortOrder ?? "manual", // "manual" | "date_desc" | "date_asc" | "upload_desc"
        seriesSortOrder: settings.seriesSortOrder ?? "manual", // "manual" | "date_desc" | "date_asc" | "upload_desc"
        // ── J: note RSS integration ──
        noteUsername: settings.noteUsername ?? "",
        noteShowCount: settings.noteShowCount ?? "3",
        noteEnabled: settings.noteEnabled ?? "off", // "on" | "off"
        // ── K: print sales (external store link) ──
        printStoreUrl: settings.printStoreUrl ?? "",
        printStoreLabel: settings.printStoreLabel ?? "プリントを購入する",
        printEnabled: settings.printEnabled ?? "off", // "on" | "off"
        printDescription: settings.printDescription ?? "",
        servicePageMode: settings.servicePageMode ?? "", // "" (legacy host check) | "on" | "off"
        servicePageConfig: settings.servicePageConfig ?? "",
        // admin初回導線: 「はじめに」を最後まで終えたかどうか。"true"以外は未完了扱い。
        setupCompleted: settings.setupCompleted ?? "false",
      },
      200,
    );
  })

  // ── Categories ──────────────────────────────────────────
  .get("/categories", async (c) => {
    const cats = await withRetry(() =>
      db.select().from(schema.categories).orderBy(schema.categories.sortOrder),
    );
    return c.json({ categories: cats }, 200);
  })

  // ── Photos ──────────────────────────────────────────────
  // `?all=1` returns unpublished photos too (admin grid) — but only with a valid
  // admin session. For anyone else the flag is silently ignored, otherwise any
  // visitor could read unpublished/draft photos off the public API.
  .get("/photos", async (c) => {
    const isAdmin = getCookie(c, SESSION_KEY) === SESSION_VALUE;
    const includeUnpublished = isAdmin && c.req.query("all") === "1";
    const where = includeUnpublished
      ? isNull(schema.photos.deletedAt)
      : and(
          isNull(schema.photos.deletedAt),
          eq(schema.photos.isPublished, true),
        );
    const rawLimit = parseInt(c.req.query("limit") ?? "", 10);
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(rawLimit, includeUnpublished ? 1000 : 60)
        : null;
    const useRandomOrder = c.req.query("order") === "random" && limit !== null;
    const loadList = async () => {
      // 機能8: gallerySortOrder 設定に従って並び順を変える
      const [[sortRow]] = [
        await withRetry(() =>
          db
            .select({ value: schema.siteSettings.value })
            .from(schema.siteSettings)
            .where(eq(schema.siteSettings.key, "gallerySortOrder"))
            .limit(1),
        ),
      ];
      const gallerySortOrder = sortRow?.value ?? "manual";
      const orderExpr = useRandomOrder
        ? sql`random()`
        : gallerySortOrder === "date_desc"
          ? sql`${schema.photos.shotAt} DESC NULLS LAST, ${schema.photos.sortOrder} ASC`
          : gallerySortOrder === "date_asc"
            ? sql`${schema.photos.shotAt} ASC NULLS LAST, ${schema.photos.sortOrder} ASC`
            : gallerySortOrder === "upload_desc"
              ? sql`${schema.photos.createdAt} DESC`
              : schema.photos.sortOrder;
      const photos = await withRetry(() => {
        const q = db
          .select(PHOTO_LIST_COLUMNS)
          .from(schema.photos)
          .where(where)
          .orderBy(orderExpr);
        return limit ? q.limit(limit) : q;
      });
      // どのシリーズに入っているか（多対多、シリーズの並び順）。1回で全部読む。
      const seriesByPhoto = await withRetry(() => membershipsByPhoto(db));
      return photos.map((p) => ({
        ...photoWithThumbs(p),
        seriesIds: seriesByPhoto.get(p.id) ?? [],
      }));
    };
    // 管理画面は `?all=1` で来るので、そちらは今までどおり全部返す（控えない）。
    if (includeUnpublished) return c.json({ photos: await loadList() }, 200);
    // 公開サイトには管理用の列を送らない。実測（2026-08-08・写真497枚）で
    // この応答は 400KB / 2.6秒 あり、公開サイトはどのページでも最初にこれを
    // 待つ。内訳の上位が fileHash 38.8KB・mediumKey 25.3KB・thumbKey 24.8KB で、
    // どれも公開側は読んでいない（URLは photoWithThumbs が上で作り終えている）。
    // isPublished と deletedAt はこの分岐では常に true / null の定数。
    const toPublicBody = (list: Awaited<ReturnType<typeof loadList>>) => ({
      photos: list.map(toPublicPhoto),
    });
    type PublicBody = ReturnType<typeof toPublicBody>;
    // 件数・ランダムの指定が無い公開の一覧は、誰が見ても同じ。控えがあればそれを返す
    // （publicPhotoList の説明）。版は組み立てを始める前に読む。途中で管理画面の書き込みが
    // あれば、古い中身は古い版で控えられ、次の要求で作り直される。
    const cacheable = !c.req.query("limit") && !c.req.query("order");
    const cached = cacheable ? (publicPhotoList.get() as PublicBody | null) : null;
    if (cached) return c.json(cached, 200);
    const listVersion = publicContentVersion();
    const body = toPublicBody(await loadList());
    if (cacheable) publicPhotoList.set(body, listVersion);
    return c.json(body, 200);
  })

  // 公開写真の件数だけ。**一覧そのものは返さない。**
  //
  // 共通ナビは全ページに出るので、Gallery の入口を出すかどうかを決めるために
  // 写真一覧（実測 2026-08-08・497枚で 400KB）をどのページでも読ませるわけには
  // いかない。数える場所はここ1つにして、どう使うかは呼ぶ側が決める——
  // `galleryExcludeSeries` が `on` のときの Gallery は `standalone` の並びで、
  // `off` のときは `total` の並びになる（規則は `pages/gallery.tsx` にある）。
  //
  // `:id` より前に置く。あとに置くと `/photos/availability` が
  // 「id = availability」として読まれ、404 になる。
  .get("/photos/availability", async (c) => {
    const [row] = await withRetry(() =>
      db
        .select({
          total: sql<number>`count(*)`,
          // どのシリーズにも結びついていない写真（多対多の表で数える）。
          standalone: sql<number>`sum(case when not exists (select 1 from series_photos sp where sp.photo_id = ${schema.photos.id}) then 1 else 0 end)`,
        })
        .from(schema.photos)
        .where(
          and(
            isNull(schema.photos.deletedAt),
            eq(schema.photos.isPublished, true),
          ),
        ),
    );
    // PostgreSQL の count(*)/sum() は bigint で、ドライバは文字列で返す。
    return c.json(
      {
        total: Number(row?.total ?? 0),
        standalone: Number(row?.standalone ?? 0),
      },
      200,
    );
  })

  // 写真1枚ぶんの公開データ。
  //
  // 画像検索や共有から該当する1枚へ直接着地できるよう、`/photo/:id` 用の
  // 公開データだけを返す。
  //
  // `prev` / `next` を返すのは**クローラの通り道**を作るため。これがあると、
  // 前後へ辿れる一方、1枚のページのために一覧（`/photos`）全体は読ませない。
  .get("/photos/:id", async (c) => {
    const id = photoDetailId(`/photo/${c.req.param("id")}`);
    if (id == null) return c.json({ error: "Not found" }, 404);
    const visible = and(
      isNull(schema.photos.deletedAt),
      eq(schema.photos.isPublished, true),
    );
    const [row] = await withRetry(() =>
      db
        .select(PHOTO_LIST_COLUMNS)
        .from(schema.photos)
        .where(and(eq(schema.photos.id, id), visible))
        .limit(1),
    );
    if (!row) return c.json({ error: "Not found" }, 404);

    // 前後リンクも sitemap / robots と同じ「編集済み代表作」だけに限る。
    // noindex の共有ページ同士を連鎖させると、代表作1枚から全公開写真を巡回
    // できてしまい、薄いページを検索エンジンへ大量に案内することになる。
    const ordered = await withRetry(() =>
      db
        .select({
          id: schema.photos.id,
          title: schema.photos.title,
          description: schema.photos.description,
        })
        .from(schema.photos)
        .where(visible)
        .orderBy(schema.photos.sortOrder, schema.photos.id),
    );
    const { prev, next } = indexablePhotoNeighbours(ordered, row.id);

    let series: { title: string; slug: string; kind: string } | null = null;
    if (row.seriesId != null) {
      const [s] = await withRetry(() =>
        db
          .select({
            title: schema.series.title,
            slug: schema.series.slug,
            kind: schema.series.kind,
          })
          .from(schema.series)
          .where(
            and(
              eq(schema.series.id, row.seriesId as number),
              eq(schema.series.isPublished, true),
            ),
          )
          .limit(1),
      );
      if (s) series = { ...s, kind: s.kind === "work" ? "work" : "series" };
    }

    return c.json(
      { photo: (await withSeriesIds([toPublicPhoto(photoWithThumbs(row))]))[0], series, prev, next },
      200,
    );
  })

  // ── Admin: Settings update ──────────────────────────────
  // 名刺の QR から来た人のひとこと。名前・連絡先・IP は保存しない。
  .post("/exhibition/notes", async (c) => {
    if (!allowExhibitionNote(clientIp(c))) {
      return c.json({ error: "少し時間をおいて、もう一度お願いします。" }, 429);
    }
    const body = (await c.req.json().catch(() => null)) as { message?: unknown; _gotcha?: unknown } | null;
    // 人には見えない欄が埋まっていたら機械なので、受け取ったふりだけする。
    if (typeof body?._gotcha === "string" && body._gotcha.trim()) return c.json({ ok: true });
    const message = cleanExhibitionNote(body?.message);
    if (!message) return c.json({ error: "ひとことが空です。" }, 400);
    if (!(await addExhibitionNote(message))) {
      return c.json({ error: "いまは受け付けられません。" }, 429);
    }
    return c.json({ ok: true });
  })
  .get("/admin/exhibition-visits", requireAdmin, async (c) => c.json(await readExhibitionVisits()))

  // ── ひとコマ東京（shared/oneframe.ts）────────────────────
  // ラインナップ。公開中のロールだけ。番号札は出さない（番号札を持つ人だけが灯せる）。
  .get("/oneframe/rolls/:roll", async (c) => {
    c.header("Cache-Control", "no-store");
    const roll = c.req.param("roll");
    if (!isRollId(roll)) return c.json({ error: "見つかりませんでした。" }, 404);
    const row = await readRollRow(roll);
    if (!row?.isOpen) return c.json({ error: "見つかりませんでした。" }, 404);
    const frames = await readFrames(roll);
    const body: PublicRoll = {
      roll,
      total: frames.length,
      shopUrl: row.shopUrl ?? null,
      price: row.price ?? null,
      frames: frames.map((f) => publicFrameView(f, oneframePhoto(f.photo))),
    };
    return c.json(body, 200);
  })
  // QR の先。番号札のコマ1つ。
  .get("/oneframe/frames/:serial", async (c) => {
    c.header("Cache-Control", "no-store");
    const ip = clientIp(c);
    // 番号札の外れを確かめ続ける IP は止める（在るものを開き直す人は数えない）。
    if (oneframeMisses.blocked(ip)) return c.json({ error: "少し時間をおいて、もう一度お願いします。" }, 429);
    const serial = normalizeSerial(c.req.param("serial"));
    const found = serial ? await readFrameBySerial(serial) : null;
    if (!found?.roll.isOpen) {
      if (serial) oneframeMisses.miss(ip);
      return c.json({ error: "見つかりませんでした。" }, 404);
    }
    // 番号札を持つ人のページなので、出たシークレットの写真も見せる。
    const view = publicFrameView(found.frame, oneframePhoto(found.frame.photo), { holder: true });
    const body: PublicFrame = { roll: found.roll.roll, total: found.total, ...view };
    return c.json(body, 200);
  })
  // 届いた人が場所を残す（任意）。名前・住所・連絡先・IP は保存しない。
  .post("/oneframe/frames/:serial/place", async (c) => {
    const ip = clientIp(c);
    if (oneframeMisses.blocked(ip) || !allowOneframeLight(ip)) {
      return c.json({ error: "少し時間をおいて、もう一度お願いします。" }, 429);
    }
    const serial = normalizeSerial(c.req.param("serial"));
    const body = (await c.req.json().catch(() => null)) as { place?: unknown; _gotcha?: unknown } | null;
    // 人には見えない欄が埋まっていたら機械なので、受け取ったふりだけする。
    if (typeof body?._gotcha === "string" && body._gotcha.trim()) return c.json({ ok: true, place: null });
    if (!serial) return c.json({ error: "見つかりませんでした。" }, 404);
    if (!isPlace(body?.place)) return c.json({ error: "場所を選んでください。" }, 400);
    const result = await lightFrame(serial, body.place);
    if (result === "missing") {
      oneframeMisses.miss(ip);
      return c.json({ error: "見つかりませんでした。" }, 404);
    }
    if (result === "not-out") return c.json({ error: "このコマは、まだ箱の中にあります。" }, 409);
    if (result === "already") return c.json({ error: "このコマは、もう灯っています。" }, 409);
    return c.json({ ok: true, place: body.place }, 200);
  })
  // 持ち主の画面。シークレットも番号札も、写真が公開かどうかも出す。
  .get("/admin/oneframe/rolls/:roll", requireAdmin, async (c) => {
    const roll = c.req.param("roll");
    if (!isRollId(roll)) return c.json({ error: "ロールの番号が正しくありません。" }, 400);
    const [row, frames, series] = await Promise.all([readRollRow(roll), readFrames(roll), readSeriesChoices()]);
    return c.json(
      {
        roll: row
          ? { roll: row.roll, seriesId: row.seriesId, isOpen: row.isOpen, shopUrl: row.shopUrl ?? null, price: row.price ?? null }
          : null,
        frames: frames.map((f) => ({
          ...publicFrameView(f, oneframePhoto(f.photo)),
          // 持ち主にはシークレットの写真も見せる。
          photo: oneframePhoto(f.photo),
          serial: f.serial,
          photoId: f.photoId,
          photoMissing: !f.photo,
          photoPublished: !!f.photo?.isPublished,
          photoTitle: f.photo?.title ?? "",
          outAt: f.outAt,
          litAt: f.litAt,
          label: frameLabel(f.frameNo),
        })),
        series,
      },
      200,
    );
  })
  .post("/admin/oneframe/rolls/:roll/setup", requireAdmin, async (c) => {
    const roll = c.req.param("roll");
    if (!isRollId(roll)) return c.json({ error: "ロールの番号が正しくありません。" }, 400);
    const body = (await c.req.json().catch(() => null)) as { seriesId?: unknown } | null;
    const seriesId = typeof body?.seriesId === "number" && Number.isSafeInteger(body.seriesId) ? body.seriesId : null;
    if (seriesId == null) return c.json({ error: "シリーズを選んでください。" }, 400);
    const result = await setupRoll(roll, seriesId);
    if (!result.ok) return c.json({ error: result.error }, result.status);
    return c.json({ ok: true, frames: result.frames, reprint: result.reprint, dropped: result.dropped }, 200);
  })
  .post("/admin/oneframe/rolls/:roll", requireAdmin, async (c) => {
    const roll = c.req.param("roll");
    if (!isRollId(roll)) return c.json({ error: "ロールの番号が正しくありません。" }, 400);
    const body = (await c.req.json().catch(() => null)) as { isOpen?: unknown; shopUrl?: unknown; price?: unknown } | null;
    const patch: { isOpen?: boolean; shopUrl?: string | null; price?: number | null } = {};
    if (body?.isOpen !== undefined) {
      if (typeof body.isOpen !== "boolean") return c.json({ error: "公開の指定が正しくありません。" }, 400);
      patch.isOpen = body.isOpen;
    }
    if (body?.shopUrl !== undefined) {
      const url = cleanShopUrl(body.shopUrl);
      if (url === undefined) return c.json({ error: "売り場の住所は https:// で始まる形で入れてください。" }, 400);
      patch.shopUrl = url;
    }
    if (body?.price !== undefined) {
      const price = cleanPrice(body.price);
      if (price === undefined) return c.json({ error: "値段は 100〜100,000 円の数字で入れてください。" }, 400);
      patch.price = price;
    }
    if (!(await updateRoll(roll, patch))) return c.json({ error: "先にロールを組んでください。" }, 404);
    return c.json({ ok: true }, 200);
  })
  .post("/admin/oneframe/frames/:serial", requireAdmin, async (c) => {
    const serial = normalizeSerial(c.req.param("serial"));
    if (!serial) return c.json({ error: "見つかりませんでした。" }, 404);
    const body = (await c.req.json().catch(() => null)) as { state?: unknown; clearPlace?: unknown } | null;
    const patch: { state?: "home" | "out"; clearPlace?: boolean } = {};
    if (body?.state !== undefined) {
      if (!isFrameState(body.state)) return c.json({ error: "状態の指定が正しくありません。" }, 400);
      patch.state = body.state;
    }
    if (body?.clearPlace === true) patch.clearPlace = true;
    if (!(await updateFrame(serial, patch))) return c.json({ error: "見つかりませんでした。" }, 404);
    return c.json({ ok: true }, 200);
  })
  .post("/admin/settings", requireAdmin, async (c) => {
    const body = await c.req.json();
    if (!isSettingsPayload(body))
      return c.json({ error: "Invalid settings payload" }, 400);
    // Defensive bounds: settings are admin-only, but an unbounded key/value write
    // could bloat the DB (a stray multi-MB paste, a buggy client). Validate the
    // whole payload before writing anything so an oversized value can't leave a
    // partial update. 50KB is generous even for long bios/statements.
    const MAX_KEY_LEN = 100;
    const MAX_VALUE_LEN = 50_000;
    // 許可リスト外のキーは無視する(Q-5 / audit-2026-07.md P2-3)。400にはしない —
    // 既存クライアントが将来のキーを送ってきても壊れないようにするため。無視した
    // キー名はレスポンスで可視化し、正当キーが黙って保存されない事故に気づけるようにする。
    const { allowed, ignoredKeys, invalidKeys } = partitionAllowedSettings(
      body,
      ALLOWED_SETTINGS_KEYS,
    );
    const contactInvalidKeys = invalidContactSettingKeys(
      Object.fromEntries(allowed),
    );
    // 公開サイトの基準URL。この1つから canonical・OGP・サイトマップ・言語
    // alternate が組み立てられるので、壊れた値を保存させない（画面は普通に
    // 見えるため、気づくのは検索結果やSNSの見え方が崩れてからになる）。
    const siteUrlInvalid =
      Object.prototype.hasOwnProperty.call(Object.fromEntries(allowed), "siteUrl") &&
      !isValidSiteUrlSetting(Object.fromEntries(allowed).siteUrl)
        ? ["siteUrl"]
        : [];
    const allInvalidKeys = [
      ...invalidKeys,
      ...contactInvalidKeys,
      ...siteUrlInvalid,
    ];
    if (allInvalidKeys.length > 0)
      return c.json(
        { error: "Invalid settings values", invalidKeys: allInvalidKeys },
        400,
      );
    const entries: Array<[string, string]> = [];
    for (const [key, value] of allowed) {
      const normalizedValue =
        key === "contactEmail" || key === "formspreeUrl"
          ? normalizeContactSettingValue(value)
          : key === "siteUrl"
            ? normalizeSiteUrlSetting(value)
            : value;
      if (key.length > MAX_KEY_LEN || normalizedValue.length > MAX_VALUE_LEN) {
        return c.json({ error: "設定値が大きすぎます。" }, 413);
      }
      entries.push([key, normalizedValue]);
    }
    // profile/hero画像キーは自分専用のアップロードprefixのURLしか受け付けない
    // (Q-4 / codex-reviewer P1再指摘: 削除済みの旧URLを別キーへ書き戻す
    // 「入れ替え」をAPI境界で不可能にする)。UIはアップロード直後の新URLしか
    // 書かないため、正規の操作はこの検証に掛からない。
    const badImageKeys = invalidImageSettingKeys(entries);
    if (badImageKeys.length > 0) {
      return c.json(
        {
          error: `画像設定の値が不正です(${badImageKeys.join(", ")})。画像アップロードで発行されたURL、または空文字(解除)のみ保存できます。`,
        },
        400,
      );
    }
    // 1トランザクションで一括反映(Q-3 / audit-2026-07.md P2-1)。
    // 途中の1件が失敗しても、それ以前に実行された insert/update ごと
    // ロールバックされる(settings-write.test.ts で libsql 実トランザクション
    // により検証済み)。書き込み成功ごとに世代を上げ、server.ts のOGP用
    // settingsキャッシュを即失効させる(codex-reviewer P2)。
    if (!entries.some(([key]) => SETTINGS_IMAGE_CLEANUP_KEYS.has(key))) {
      await withRetry(() =>
        writeSettingsAtomic(db, schema.siteSettings, entries),
      );
      bumpSettingsVersion();
      return c.json({ ok: true, ignoredKeys }, 200);
    }
    // Q-4 案A(2026-07-14 オーナー承認): profile/hero画像の差し替えで参照が
    // 外れた旧R2オブジェクトを片付ける。順序保証と削除ガードの本体は
    // settings-image-cleanup.ts(書き込みも runner 経由で同じatomic実装を使う)。
    await runSettingsImageCleanup(entries);
    return c.json({ ok: true, ignoredKeys }, 200);
  })

  // ── Admin: Server-side upload (resize → storage) ───────
  // Client sends raw file; server optimises (3200px/mozjpeg q92) and stores it.
  .post("/admin/upload", requireAdmin, async (c) => {
    // 保存先が未設定なら、sharp での縮小や DB 照会を始める前に止める。
    // 変数は名前だけ返し、値は返さない(§0 / セキュリティ)。
    const storage = storageHealth();
    if (!storage.storageConfigured) {
      return c.json(
        {
          error: STORAGE_NOT_CONFIGURED_MESSAGE,
          code: STORAGE_NOT_CONFIGURED_CODE,
          missing: storage.missingStorageVariables,
        },
        503,
      );
    }
    const received = await receiveImageUpload(c.req.raw);
    if (!received.ok) return c.json({ error: received.error }, received.status);
    const file = received.upload;
    try {
      // 元の画像はファイルから順に読み、1枚ずつ処理する（表示用の変換とも重ねない）。
      const optimised = await withImageTransformLimit(UPLOAD_NEVER_ABORTED, () =>
        optimiseUploadedImage(file.path, UPLOAD_MAX_PX, UPLOAD_QUALITY),
      );

      // C1: content hash of the optimised bytes (sharp is deterministic for the
      // same input/params, so the same source image re-uploads to the same hash).
      const fileHash = createHash("sha256").update(optimised).digest("hex");
      const [dup] = await withRetry(() =>
        db
          .select({
            id: schema.photos.id,
            url: schema.photos.url,
            zoomSize: schema.photos.zoomSize,
          })
          .from(schema.photos)
          .where(
            sql`${eq(schema.photos.fileHash, fileHash)} AND ${isNull(schema.photos.deletedAt)}`,
          )
          .limit(1),
      );
      if (dup) {
        // 登録済みの写真に拡大用の高精細がまだ無ければ、いま届いた元のファイルから足す。
        // 高精細の仕組みより前に入れた写真は、元のファイルをもう一度入れるだけで揃う
        //（サーバーには縮めた1枚しか残っていないので、ほかに作る手段が無い）。
        let zoomAdded = false;
        if (!dup.zoomSize) {
          try {
            const zoomSize = await generateAndUploadZoomTiles(
              file.path,
              dup.url.replace("/api/images/", ""),
            );
            if (zoomSize) {
              // 同じ実体を指す写真（複製）にもそろえて付ける。
              await runPhotoIntegrityMutation(() =>
                withRetry(() =>
                  db
                    .update(schema.photos)
                    .set({ zoomSize })
                    .where(eq(schema.photos.url, dup.url)),
                ),
              );
              zoomAdded = true;
            }
          } catch (e) {
            console.error("[upload] zoom tile backfill failed:", e);
          }
        }
        // Skip storage upload + DB insert entirely; client counts it as a duplicate.
        // photoId は、シリーズの画面から取り込んだとき、登録済みの写真をそのシリーズへ
        // 入れるために返す（2026-10-01。以前は何も起きず「すでに登録」とだけ出ていた）。
        return c.json({ duplicate: true, fileHash, photoId: dup.id, zoomAdded }, 200);
      }

      // Capture intrinsic dimensions so the client can reserve aspect-ratio (CLS)
      const { width = null, height = null } = await sharp(optimised).metadata();

      // Read source metadata before the website JPEG loses it. Camera clock
      // values remain timezone-less. For film, DateTimeOriginal is interpreted
      // as camera scan time, not as the original film exposure date.
      let shotAt: string | null = null;
      let exifDateDigitized: string | null = null;
      let sourceWidth: number | null = null;
      let sourceHeight: number | null = null;
      let sourceFormat: SourceFormat = null;
      let exifCamera: string | null = null;
      let exifMake: string | null = null;
      let exifModel: string | null = null;
      let exifLens: string | null = null;
      let exifFocalLength: string | null = null;
      let exifFNumber: string | null = null;
      let exifExposureTime: string | null = null;
      let exifIso: string | null = null;
      try {
        // One metadata read from the original bytes supplies EXIF, the original
        // file format, and dimensions after applying EXIF orientation.
        const originalMetadata = await sharp(file.path).metadata();
        ({
          sourceWidth,
          sourceHeight,
          sourceFormat,
        } = sourceMetadataFromSharpMetadata(originalMetadata));
        const exif =
          originalMetadata.exif ??
          (originalMetadata.format === "tiff"
            ? // TIFF は撮影情報がファイルのどこにあるか決まっていないので全体を読む。
            // 画像の変換と重ならない順番で読む。
            await withImageTransformLimit(UPLOAD_NEVER_ABORTED, async () =>
              await readFile(file.path),
            )
            : null);
        if (exif) {
          const tags = exifReader(exif);
          const dt = tags?.Photo?.DateTimeOriginal;
          if (dt instanceof Date && !Number.isNaN(dt.getTime()))
            shotAt = dt.toISOString().slice(0, 19);
          const dtDigitized = tags?.Photo?.DateTimeDigitized;
          if (dtDigitized instanceof Date && !Number.isNaN(dtDigitized.getTime()))
            exifDateDigitized = dtDigitized.toISOString().slice(0, 19);
          const make =
            typeof tags?.Image?.Make === "string"
              ? tags.Image.Make.trim()
              : "";
          const model =
            typeof tags?.Image?.Model === "string"
              ? tags.Image.Model.trim()
              : "";
          exifMake = make || null;
          exifModel = model || null;
          if (model)
            exifCamera =
              make && !model.startsWith(make) ? `${make} ${model}` : model;
          const lensModel =
            (tags?.Photo?.LensModel as string | undefined)?.trim() ?? "";
          if (lensModel) exifLens = lensModel;
          const fl = tags?.Photo?.FocalLength;
          if (fl != null && Number.isFinite(Number(fl)))
            exifFocalLength = `${Math.round(Number(fl))}mm`;
          const fn = tags?.Photo?.FNumber;
          if (fn != null && Number.isFinite(Number(fn)))
            exifFNumber = `f/${Number(fn)}`;
          const et = tags?.Photo?.ExposureTime;
          if (et != null && Number.isFinite(Number(et))) {
            const v = Number(et);
            exifExposureTime = v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}s`;
          }
          const iso =
            tags?.Photo?.ISOSpeedRatings ?? tags?.Photo?.PhotographicSensitivity;
          if (iso != null) exifIso = `ISO ${Array.isArray(iso) ? iso[0] : iso}`;
        }
      } catch {
        /* EXIFなし・壊れたEXIF → null のまま（手入力可） */
      }

      // libvips can return no EXIF buffer for TIFF even when its IFDs contain
      // dates. Parse the source container directly, also supporting XMP dates.
      try {
        const dates = await readPhotoDates(file.path);
        shotAt = dates.original ?? shotAt;
        exifDateDigitized = dates.digitized ?? exifDateDigitized;
      } catch { /* Unreadable metadata must not prevent importing the image. */ }

      const key = uniqueUploadStorageKey(
        "photos",
        `${sanitizeUploadBaseName(file.name)}.jpg`,
      );
      await uploadToStorage(key, optimised, "image/jpeg");

      let thumbKey: string | null = null;
      let mediumKey: string | null = null;
      try {
        const keys = await generateAndUploadThumbnails(optimised, key);
        thumbKey = keys.thumbKey;
        mediumKey = keys.mediumKey;
      } catch (e) {
        console.error("[upload] thumbnail generation failed:", e);
      }

      // 拡大用の高精細。失敗しても取り込みは続ける（拡大が今までどおりになるだけ）。
      let zoomSize: string | null = null;
      try {
        zoomSize = await generateAndUploadZoomTiles(file.path, key);
      } catch (e) {
        console.error("[upload] zoom tile generation failed:", e);
      }

      const proxyUrl = keyToProxyUrl(key);
      return c.json(
        {
          url: proxyUrl,
          key,
          size: optimised.length,
          width,
          height,
          fileHash,
          thumbKey,
          mediumKey,
          zoomSize,
          shotAt,
          exifDateDigitized,
          sourceWidth,
          sourceHeight,
          sourceFormat,
          exifCamera,
          exifMake,
          exifModel,
          exifLens,
          exifFocalLength,
          exifFNumber,
          exifExposureTime,
          exifIso,
        },
        201,
      );
    } finally {
      await file.cleanup();
    }
  })

  // ── Admin: Hero image upload (resize → storage) ─────────
  .post("/admin/hero/upload", requireAdmin, async (c) => {
    const received = await receiveImageUpload(c.req.raw);
    if (!received.ok) return c.json({ error: received.error }, received.status);
    const file = received.upload;
    let optimised: Buffer;
    try {
      optimised = await withImageTransformLimit(UPLOAD_NEVER_ABORTED, () =>
        optimiseUploadedImage(file.path, UPLOAD_MAX_PX, UPLOAD_QUALITY),
      );
    } finally {
      await file.cleanup();
    }

    const key = uniqueUploadStorageKey(
      "hero",
      `${sanitizeUploadBaseName(file.name)}.jpg`,
    );
    await uploadToStorage(key, optimised, "image/jpeg");

    const proxyUrl = keyToProxyUrl(key);
    return c.json({ url: proxyUrl, key, size: optimised.length }, 201);
  })

  // ── Admin: Profile photo upload (resize → storage) ───────
  .post("/admin/profile/upload", requireAdmin, async (c) => {
    const received = await receiveImageUpload(c.req.raw);
    if (!received.ok) return c.json({ error: received.error }, received.status);
    const file = received.upload;
    let optimised: Buffer;
    try {
      optimised = await withImageTransformLimit(UPLOAD_NEVER_ABORTED, () =>
        optimiseUploadedImage(file.path, UPLOAD_MAX_PX, UPLOAD_QUALITY),
      );
    } finally {
      await file.cleanup();
    }

    const key = uniqueUploadStorageKey(
      "profile",
      `${sanitizeUploadBaseName(file.name)}.jpg`,
    );
    await uploadToStorage(key, optimised, "image/jpeg");

    const proxyUrl = keyToProxyUrl(key);
    return c.json({ url: proxyUrl, key, size: optimised.length }, 201);
  })

  // ── Admin: Upload custom font ────────────────────────────
  .post("/admin/fonts/upload", requireAdmin, async (c) => {
    const formData = await c.req.formData();
    const file = formData.get("file") as File | null;
    if (!file) return c.json({ error: "No file" }, 400);

    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const allowed = ["woff2", "woff", "ttf", "otf"];
    if (!allowed.includes(ext))
      return c.json(
        { error: "Invalid format. Use woff2, woff, ttf, or otf." },
        400,
      );
    if (file.size > FONT_MAX_BYTES)
      return c.json({ error: "フォントは2MBまでです。" }, 413);

    const mimeMap: Record<string, string> = {
      woff2: "font/woff2",
      woff: "font/woff",
      ttf: "font/ttf",
      otf: "font/otf",
    };

    const arrayBuf = await file.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    // Sanitise the original name before it becomes part of the storage key.
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const key = uniqueUploadStorageKey("fonts", safeName);
    await uploadToStorage(key, buf, mimeMap[ext] ?? "application/octet-stream");

    const proxyUrl = keyToProxyUrl(key);
    return c.json({ url: proxyUrl, key, size: buf.length }, 201);
  })

  // ── Admin: Add photo ────────────────────────────────────
  .post("/admin/photos", requireAdmin, async (c) => {
    const body = await c.req.json();
    const uploadedKeys = uploadedPhotoStorageKeys(body);
    // シリーズの画面から取り込んだ写真は、登録と同じ transaction でそのシリーズへ入れる
    // （2026-12-09）。あとから別の要求で入れると、そのあいだ写真は「どこにも入っていない
    // 公開の写真」として Gallery に出て、取り込みが途中で止まると出たままになる。
    const intoSeriesId =
      Number.isInteger(body.seriesId) && body.seriesId > 0
        ? (body.seriesId as number)
        : null;
    const result = await withUploadRegistrationCompensation(
      uploadedKeys,
      () => runPhotoIntegrityMutation(() =>
        withRetry(() =>
          db.transaction(async (tx) => {
            // The upload endpoint's early check is only an optimisation. This
            // transaction-time check is authoritative for simultaneous uploads.
            if (typeof body.fileHash === "string" && body.fileHash) {
              const [duplicate] = await tx
                .select({ id: schema.photos.id })
                .from(schema.photos)
                .where(
                  and(
                    eq(schema.photos.fileHash, body.fileHash),
                    isNull(schema.photos.deletedAt),
                  ),
                )
                .limit(1);
              if (duplicate)
                return { duplicate: true, photoId: duplicate.id } as const;
            }
            const [photo] = await tx
              .insert(schema.photos)
              .values({
          filename: body.filename,
          url: body.url,
          // Opt-in for new customer installations. Existing sites keep their current default.
          isPublished: process.env.UPLOAD_DEFAULT_VISIBILITY !== "private",
          title: body.title ?? "",
          meta: body.meta ?? "",
          category: body.category ?? "", // default to uncategorized, not a phantom slug
          camera:
            typeof body.camera === "string" && body.camera ? body.camera : null,
          lens: typeof body.lens === "string" && body.lens ? body.lens : null,
          focalLength:
            typeof body.focalLength === "string" && body.focalLength
              ? body.focalLength
              : null,
          fNumber:
            typeof body.fNumber === "string" && body.fNumber
              ? body.fNumber
              : null,
          exposureTime:
            typeof body.exposureTime === "string" && body.exposureTime
              ? body.exposureTime
              : null,
          iso: typeof body.iso === "string" && body.iso ? body.iso : null,
          filmType:
            typeof body.filmType === "string" && body.filmType
              ? body.filmType
              : null,
          width: typeof body.width === "number" ? body.width : null,
          height: typeof body.height === "number" ? body.height : null,
          fileHash: typeof body.fileHash === "string" ? body.fileHash : null,
          thumbKey:
            typeof body.thumbKey === "string" && body.thumbKey
              ? body.thumbKey
              : null,
          mediumKey:
            typeof body.mediumKey === "string" && body.mediumKey
              ? body.mediumKey
              : null,
          // 形の合うものだけ受け取る（"7680x5760"）。合わなければ高精細なし。
          zoomSize: parseZoomSize(body.zoomSize)
            ? (body.zoomSize as string)
            : null,
          shotAt:
            typeof body.shotAt === "string" && body.shotAt ? body.shotAt : null,
          shotAtSource: normalizeShotAtSourceForInsert(body.shotAtSource),
          shotAtDigitized:
            typeof body.shotAtDigitized === "string" &&
            body.shotAtDigitized
              ? body.shotAtDigitized
              : null,
          sourceWidth:
            typeof body.sourceWidth === "number" ? body.sourceWidth : null,
          sourceHeight:
            typeof body.sourceHeight === "number" ? body.sourceHeight : null,
          sourceFormat: normalizeSourceFormatForInsert(body.sourceFormat),
          cameraMake:
            typeof body.cameraMake === "string" && body.cameraMake
              ? body.cameraMake
              : null,
          cameraModel:
            typeof body.cameraModel === "string" && body.cameraModel
              ? body.cameraModel
              : null,
          // Atomic next sort order — avoids duplicate values when concurrent
          // uploads insert in parallel (SQLite serializes writes).
          sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM photos)`,
              })
              .returning();
            if (intoSeriesId != null && photo) {
              // 取り込みのあいだにシリーズが消されていたら、写真だけを登録する。
              const [target] = await tx
                .select({ id: schema.series.id })
                .from(schema.series)
                .where(eq(schema.series.id, intoSeriesId))
                .limit(1);
              if (target) {
                await addPhotosToSeries(tx, intoSeriesId, [photo.id]);
                // 新しい写真の所属はこの1本だけなので、代表のシリーズも同じになる。
                return {
                  duplicate: false,
                  photo: { ...photo, seriesId: intoSeriesId },
                } as const;
              }
            }
            return { duplicate: false, photo } as const;
          }),
        ),
      ),
      deleteUnreferencedStorageKeys,
    );
    if (result.duplicate) {
      await deleteUnreferencedStorageKeys(uploadedKeys);
      return c.json({ duplicate: true, photoId: result.photoId }, 200);
    }
    return c.json({ photo: result.photo }, 201);
  })

  // ── Admin: Update photo ─────────────────────────────────
  .patch("/admin/photos/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json();
    const update: Record<string, unknown> = {};
    if (body.title !== undefined) update.title = body.title;
    if (body.meta !== undefined) update.meta = body.meta;
    if (body.camera !== undefined)
      update.camera =
        typeof body.camera === "string" && body.camera.trim()
          ? body.camera
          : null;
    if (body.lens !== undefined)
      update.lens =
        typeof body.lens === "string" && body.lens.trim() ? body.lens : null;
    if (body.focalLength !== undefined)
      update.focalLength =
        typeof body.focalLength === "string" && body.focalLength.trim()
          ? body.focalLength
          : null;
    if (body.fNumber !== undefined)
      update.fNumber =
        typeof body.fNumber === "string" && body.fNumber.trim()
          ? body.fNumber
          : null;
    if (body.exposureTime !== undefined)
      update.exposureTime =
        typeof body.exposureTime === "string" && body.exposureTime.trim()
          ? body.exposureTime
          : null;
    if (body.iso !== undefined)
      update.iso =
        typeof body.iso === "string" && body.iso.trim() ? body.iso : null;
    if (body.filmType !== undefined)
      update.filmType =
        typeof body.filmType === "string" && body.filmType.trim()
          ? body.filmType
          : null;
    // U2: 撮影日 — "" / null clears it back to unset.
    if (body.shotAt !== undefined) {
      Object.assign(
        update,
        buildShotAtPatchUpdate(body.shotAt, {
          shotAt: schema.photos.shotAt,
          shotAtSource: schema.photos.shotAtSource,
        }),
      );
    }
    if (body.shotAtSource !== undefined) {
      if (!normalizePhotoDate(body.shotAt) || !["exif_original", "exif_digitized"].includes(body.shotAtSource)) {
        return c.json({ error: "Invalid recovered photo date" }, 400);
      }
      update.shotAtSource = body.shotAtSource;
    }
    if (body.description !== undefined) update.description = body.description;
    if (body.category !== undefined) update.category = body.category;
    if (body.displaySize !== undefined) update.displaySize = body.displaySize;
    if (body.rotationDeg !== undefined) {
      const rotationDeg = parseRotationDeg(body.rotationDeg);
      if (rotationDeg === null)
        return c.json({ error: "Invalid rotationDeg" }, 400);
      update.rotationDeg = rotationDeg;
      // 焦点も一緒に回す。呼び出し側が焦点そのものを送ってきたときは、
      // このあとの代入がこれを上書きする（明示指定を優先する）。
      Object.assign(
        update,
        buildFocalRotationToAngle(schema.photos, rotationDeg),
      );
    }
    if (body.focalX !== undefined) {
      const focalX = parseFocalPoint(body.focalX);
      if (focalX === null) return c.json({ error: "Invalid focalX" }, 400);
      update.focalX = focalX;
    }
    if (body.focalY !== undefined) {
      const focalY = parseFocalPoint(body.focalY);
      if (focalY === null) return c.json({ error: "Invalid focalY" }, 400);
      update.focalY = focalY;
    }
    if (body.isPublished !== undefined) {
      const isPublished = parseStrictBoolean(body.isPublished);
      if (isPublished === null)
        return c.json({ error: "Invalid isPublished" }, 400);
      update.isPublished = isPublished;
    }
    // I1: series assignment — "" / null clears membership. いつもの構成の画面は
    // 1枚1シリーズなので、送られた1本に「置き換える」（series-membership.ts）。
    const seriesChange =
      body.seriesId === undefined
        ? undefined
        : body.seriesId === null || body.seriesId === ""
          ? null
          : Number(body.seriesId);
    if (seriesChange !== undefined && seriesChange !== null && !Number.isInteger(seriesChange))
      return c.json({ error: "Invalid seriesId" }, 400);
    const found = await withRetry(() =>
      db.transaction(async (tx) => {
        const alive = and(eq(schema.photos.id, id), isNull(schema.photos.deletedAt));
        const [row] =
          Object.keys(update).length > 0
            ? await tx
                .update(schema.photos)
                .set(update)
                .where(alive)
                .returning({ id: schema.photos.id })
            : await tx.select({ id: schema.photos.id }).from(schema.photos).where(alive).limit(1);
        if (!row) return false;
        if (seriesChange !== undefined) await replaceMemberships(tx, [id], seriesChange);
        return true;
      }),
    );
    if (!found) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true }, 200);
  })

  // ── Admin: Duplicate a photo (O1) ───────────────────────
  // New row inheriting the photo's information, pointing at the SAME stored image
  // (no copy) — so one photo can live in multiple categories / series cheaply.
  // What is inherited and what the new row decides is listed in photo-duplicate.ts.
  .post("/admin/photos/:id/duplicate", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const row = await runPhotoIntegrityMutation(() =>
      withRetry(() =>
        db.transaction(async (tx) => {
          const [orig] = await tx
            .select()
            .from(schema.photos)
            .where(and(eq(schema.photos.id, id), isNull(schema.photos.deletedAt)))
            .limit(1);
          if (!orig) return null;
          const [created] = await tx
            .insert(schema.photos)
            .values({
              ...duplicatedPhotoValues(orig),
              sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM photos)`,
            })
            .returning();
          if (created) await copyMemberships(tx, orig.id, created.id);
          return created;
        }),
      ),
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json({ photo: row }, 201);
  })

  // ── Admin: Soft-delete photo (moves to trash) ──────────
  .delete("/admin/photos/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const [row] = await runPhotoIntegrityMutation(() =>
      withRetry(() =>
        db
          .update(schema.photos)
          .set({ deletedAt: new Date() })
          .where(eq(schema.photos.id, id))
          .returning({ id: schema.photos.id }),
      ),
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true }, 200);
  })

  // ── Admin: Restore photo from trash ────────────────────
  .post("/admin/photos/:id/restore", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const [row] = await runPhotoIntegrityMutation(() =>
      withRetry(() =>
        db
          .update(schema.photos)
          .set({ deletedAt: null })
          .where(eq(schema.photos.id, id))
          .returning({ id: schema.photos.id }),
      ),
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true }, 200);
  })

  // ── Admin: Permanently delete photo from trash ─────────
  .delete("/admin/photos/:id/purge", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const result = await runPhotoIntegrityMutation(() => purgePhotoFromDb(id));
    if (result.status === "not-found")
      return c.json({ error: "Not found" }, 404);
    if (result.status === "not-trashed")
      return c.json({ error: "Photo is not in trash" }, 400);
    if (result.status !== "purged")
      return c.json({ error: "Photo was restored" }, 409);
    await purgeDbThenStorage(async () => result, deleteStorageKeys);
    return c.json({ ok: true }, 200);
  })

  // ── Admin: List trashed photos ─────────────────────────
  .get("/admin/photos/trash", requireAdmin, async (c) => {
    // Listing trash is read-only. Permanent deletion requires an explicit action.
    const photos = await withRetry(() =>
      db
        .select(PHOTO_LIST_COLUMNS)
        .from(schema.photos)
        .where(isNotNull(schema.photos.deletedAt))
        .orderBy(schema.photos.deletedAt),
    );
    return c.json({ photos, automaticDeletion: false }, 200);
  })

  // ── Admin: Reorder photos ───────────────────────────────
  .post("/admin/photos/reorder", requireAdmin, async (c) => {
    const rawBody = (await c.req.json()) as {
      ids?: unknown;
      expectedIds?: unknown;
    };
    const body = {
      ids: rawBody.ids,
      expectedIds: rawBody.expectedIds,
    };
    const result = await runPhotoIntegrityMutation(() =>
      withRetry(() =>
        db.transaction(async (tx) => {
          const currentRows = await tx
            .select({
              id: schema.photos.id,
              sortOrder: schema.photos.sortOrder,
            })
            .from(schema.photos)
            .where(isNull(schema.photos.deletedAt))
            .orderBy(schema.photos.sortOrder, schema.photos.id);
          // The current-order check and the single-statement rank update share
          // this transaction and the photo-integrity queue. Upload, duplicate,
          // trash, restore, purge, and another reorder cannot interleave here.
          return applyPhotoReorderIfCurrent(
            body,
            currentRows,
            async (ids) => {
              await executeRaw(
                buildReorderUpdate("photos", "id", ids),
                tx as unknown as RawExecutor,
              );
            },
          );
        }),
      ),
    );
    if (!result.ok) {
      if (result.status === 409) return c.json(result, 409);
      return c.json(result, 400);
    }
    return c.json({ ok: true }, 200);
  })

  // ── Admin: Batch operations on photos (M2) ──────────────
  // One request for a multi-photo edit instead of N PATCHes. Operations:
  // publish / unpublish / series / category / size update the photos rows;
  // feature / unfeature add or remove hero_photos membership.
  .post("/admin/photos/batch", requireAdmin, async (c) => {
    const { ids, operation, value } = (await c.req.json()) as {
      ids: number[];
      operation: string;
      value?: unknown;
    };
    const parsed = parseIdList(ids);
    if (!parsed.ok) return c.json({ error: idListError(parsed.reason) }, 400);
    const cleanIds = parsed.ids;
    if (cleanIds.length === 0) return c.json({ error: "No valid ids" }, 400);

    switch (operation) {
      case "publish":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ isPublished: true })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "unpublish":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ isPublished: false })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "category": {
        if (value !== undefined && typeof value !== "string")
          return c.json({ error: "Invalid category" }, 400);
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ category: value ?? "" })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      }
      // O2: all metadata fields from one dialog save together. One UPDATE is
      // atomic, so an outage cannot leave camera saved while lens/film failed.
      case "metadata": {
        const metadata = buildBatchPhotoMetadataPatch(value);
        if (!metadata)
          return c.json({ error: "No valid metadata changes" }, 400);
        await withRetry(() =>
          applyBatchPhotoMetadata(db, schema.photos, cleanIds, metadata),
        );
        break;
      }
      // Backward-compatible single-field operations for older clients.
      case "camera":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({
              camera: typeof value === "string" && value.trim() ? value : null,
            })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "lens":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({
              lens: typeof value === "string" && value.trim() ? value : null,
            })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "filmType":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({
              filmType:
                typeof value === "string" && value.trim() ? value : null,
            })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "shotAt_missing_only": {
        const date = typeof value === "string" ? value.trim() : "";
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
          return c.json({ error: "Invalid date" }, 400);
        const parsed = new Date(`${date}T00:00:00Z`);
        if (
          Number.isNaN(parsed.getTime()) ||
          parsed.toISOString().slice(0, 10) !== date
        )
          return c.json({ error: "Invalid date" }, 400);
        const updated = await withRetry(() =>
          db
            .update(schema.photos)
            .set({ shotAt: date, shotAtSource: "manual" })
            .where(
              and(
                inArray(schema.photos.id, cleanIds),
                sql`(${schema.photos.shotAt} IS NULL OR TRIM(${schema.photos.shotAt}) = '')`,
              ),
            )
            .returning({ id: schema.photos.id }),
        );
        return c.json({ ok: true, count: updated.length }, 200);
      }
      // フィルムはR2に保存された時点でEXIFが完全に失われているため「EXIFから
      // 再読込」は不可能（マスターJPEGはmetadata非保持でエンコードされる）。
      // 代わりに、誤って入った撮影日をクリアして「未設定」に戻し、既存の
      // shotAt_missing_only（一括手動設定）で拾い直せるようにする救済操作。
      case "shotAt_clear":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ shotAt: null, shotAtSource: "none" })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "size": {
        const size =
          value === "S" || value === "M" || value === "L" ? value : "M";
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ displaySize: size })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      }
      // 回転と焦点は同じ UPDATE で動かす。別々に書くと、途中で失敗したとき
      // 「写真は回ったのに焦点は元のまま」という中途半端な状態が残る。
      case "rotate_left":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({
              rotationDeg: sql`(${schema.photos.rotationDeg} + 270) % 360`,
              ...buildFocalRotationByDelta(schema.photos, 270),
            })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "rotate_right":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({
              rotationDeg: sql`(${schema.photos.rotationDeg} + 90) % 360`,
              ...buildFocalRotationByDelta(schema.photos, 90),
            })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "reset_rotation":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ rotationDeg: 0 })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "reset_focal_point":
        await withRetry(() =>
          db
            .update(schema.photos)
            .set({ focalX: 50, focalY: 50 })
            .where(inArray(schema.photos.id, cleanIds)),
        );
        break;
      case "series": {
        // いつもの構成の画面: 1本に置き換える。
        const seriesId =
          value === undefined || value === null || value === ""
            ? null
            : Number(value);
        if (seriesId !== null && !Number.isInteger(seriesId))
          return c.json({ error: "Invalid series" }, 400);
        await withRetry(() =>
          db.transaction((tx) => replaceMemberships(tx, cleanIds, seriesId)),
        );
        break;
      }
      case "series_add":
      case "series_remove": {
        // 写真家サイトの管理画面: ほかの所属はそのままに、1本へ足す／外す。
        const seriesId = Number(value);
        if (!Number.isInteger(seriesId))
          return c.json({ error: "Invalid series" }, 400);
        await withRetry(() =>
          db.transaction((tx) =>
            operation === "series_add"
              ? addPhotosToSeries(tx, seriesId, cleanIds)
              : removePhotosFromSeries(tx, seriesId, cleanIds),
          ),
        );
        break;
      }
      case "feature": {
        // All additions must succeed together. Otherwise a retry after an error
        // could leave only part of the selected photos featured.
        await withRetry(() =>
          db.transaction(async (tx) => {
            const existing = await tx
              .select({ photoId: schema.heroPhotos.photoId })
              .from(schema.heroPhotos)
              .where(inArray(schema.heroPhotos.photoId, cleanIds));
            const have = new Set(existing.map((r) => r.photoId));
            for (const id of cleanIds.filter((id) => !have.has(id))) {
              await tx.insert(schema.heroPhotos).values({
                photoId: id,
                sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM hero_photos)`,
              });
            }
          }),
        );
        break;
      }
      case "unfeature":
        await withRetry(() =>
          db
            .delete(schema.heroPhotos)
            .where(inArray(schema.heroPhotos.photoId, cleanIds)),
        );
        break;
      default:
        return c.json({ error: "Unknown operation" }, 400);
    }
    return c.json({ ok: true, count: cleanIds.length }, 200);
  })

  // ── Admin: Categories CRUD ──────────────────────────────
  .post("/admin/categories", requireAdmin, async (c) => {
    const { slug, label } = await c.req.json();
    const existing = await withRetry(() => db.select().from(schema.categories));
    const [cat] = await withRetry(() =>
      db
        .insert(schema.categories)
        .values({
          slug,
          label,
          sortOrder: existing.length,
        })
        .returning(),
    );
    return c.json({ category: cat }, 201);
  })

  .delete("/admin/categories/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    // Reassign this category's photos to "uncategorized" so they don't become
    // orphans (a category slug that no longer exists = unfilterable on the site).
    await withRetry(() =>
      db.transaction(async (tx) => {
        const [cat] = await tx
          .select({ slug: schema.categories.slug })
          .from(schema.categories)
          .where(eq(schema.categories.id, id))
          .limit(1);
        if (!cat) return;
        await tx
          .update(schema.photos)
          .set({ category: "" })
          .where(eq(schema.photos.category, cat.slug));
        await tx.delete(schema.categories).where(eq(schema.categories.id, id));
      }),
    );
    return c.json({ ok: true }, 200);
  })

  // ── Admin: Reorder categories (controls gallery filter order) ──
  .post("/admin/categories/reorder", requireAdmin, async (c) => {
    const body = (await c.req.json()) as {
      ids: unknown;
      expectedIds: unknown;
    };
    const result = await runOrderedListMutation(() =>
      withRetry(() =>
        db.transaction(async (tx) => {
          const currentRows = await tx
            .select({
              id: schema.categories.id,
              sortOrder: schema.categories.sortOrder,
            })
            .from(schema.categories)
            .orderBy(schema.categories.sortOrder, schema.categories.id);
          return applyExactReorderIfCurrent(body, currentRows, async (ids) => {
            await executeRaw(
              buildReorderUpdate("categories", "id", ids),
              tx as unknown as RawExecutor,
            );
          });
        }),
      ),
    );
    if (!result.ok) return c.json(result, result.status);
    return c.json({ ok: true }, 200);
  })

  // ── Series (public) — I1 ────────────────────────────────
  // Published series only, in sortOrder. Resolves each cover photo's URL so the
  // list page can render thumbnails without an extra round-trip.
  .get("/series", async (c) => {
    // 棚（2026-08-30）。`?kind=work` のときだけ Work の棚を返す。指定なし・
    // 知らない値はこれまでどおりシリーズ——**既存の呼び出し側は何も変えなくて
    // よい**（TOPの帯・ギャラリー・詳細の前後移動が全部この経路を使っている）。
    const kind = normalizeShelfKind(c.req.query("kind"));
    const rows = await withRetry(() =>
      db
        .select()
        .from(schema.series)
        .where(
          sql`${eq(schema.series.isPublished, true)} AND ${eq(schema.series.kind, kind)}`,
        )
        .orderBy(schema.series.sortOrder),
    );
    const coverIds = rows
      .map((s) => s.coverPhotoId)
      .filter((v): v is number => typeof v === "number");
    const covers = coverIds.length
      ? await withRetry(() =>
          db
            .select({
              id: schema.photos.id,
              url: schema.photos.url,
              rotationDeg: schema.photos.rotationDeg,
              focalX: schema.photos.focalX,
              focalY: schema.photos.focalY,
              // 「切り抜かずに全体を見せる」を選んだときに表紙の枠の高さを
              // 写真から決めるために要る。読み込み後に測ると版がずれる（CLS）。
              width: schema.photos.width,
              height: schema.photos.height,
            })
            .from(schema.photos)
            .where(buildPublicCoverPhotoFilter(schema.photos, coverIds)),
        )
      : [];
    const coverMap = new Map(covers.map((p) => [p.id, p]));
    // P5: a series whose cover is unset (or points at a deleted photo) falls back
    // to its first published photo so the grid tile is never blank. One query
    // grabs the lead photo for every series; we read it only when the cover misses.
    const needFallback = rows.filter(
      (s) => !s.coverPhotoId || !coverMap.get(s.coverPhotoId),
    );
    const firstBySeries = new Map<
      number,
      {
        url: string;
        rotationDeg: number;
        focalX: number;
        focalY: number;
        width: number | null;
        height: number | null;
      }
    >();
    if (needFallback.length) {
      const leadPhotos = await withRetry(() =>
        db
          .select({
            url: schema.photos.url,
            rotationDeg: schema.photos.rotationDeg,
            focalX: schema.photos.focalX,
            focalY: schema.photos.focalY,
            width: schema.photos.width,
            height: schema.photos.height,
            seriesId: schema.seriesPhotos.seriesId,
            sortOrder: schema.seriesPhotos.sortOrder,
          })
          .from(schema.seriesPhotos)
          .innerJoin(schema.photos, eq(schema.photos.id, schema.seriesPhotos.photoId))
          .where(
            sql`${inArray(
              schema.seriesPhotos.seriesId,
              needFallback.map((s) => s.id),
            )} AND ${isNull(schema.photos.deletedAt)} AND ${eq(schema.photos.isPublished, true)}`,
          )
          .orderBy(schema.seriesPhotos.sortOrder),
      );
      // orderBy sortOrder asc → the first row seen per series is its lead photo.
      for (const p of leadPhotos)
        if (p.seriesId != null && !firstBySeries.has(p.seriesId))
          firstBySeries.set(p.seriesId, p);
    }
    // 一覧の札に「規模と時期」を出すための集計。押す前に、その作品群が
    // 5点なのか59点なのかが分かる。1クエリで全シリーズぶんまとめて取る。
    // shotAt は ISO 文字列なので min/max の辞書順が時系列順と一致する。
    const stats = rows.length
      ? await withRetry(() =>
          db
            .select({
              seriesId: schema.seriesPhotos.seriesId,
              photoCount: sql<number>`count(*)`,
              shotAtFirst: sql<string | null>`min(${schema.photos.shotAt})`,
              shotAtLast: sql<string | null>`max(${schema.photos.shotAt})`,
            })
            .from(schema.seriesPhotos)
            .innerJoin(schema.photos, eq(schema.photos.id, schema.seriesPhotos.photoId))
            .where(
              sql`${inArray(
                schema.seriesPhotos.seriesId,
                rows.map((s) => s.id),
              )} AND ${isNull(schema.photos.deletedAt)} AND ${eq(schema.photos.isPublished, true)}`,
            )
            .groupBy(schema.seriesPhotos.seriesId),
        )
      : [];
    // PostgreSQL の count(*) は bigint で、ドライバは文字列で返す。
    const statMap = new Map(
      stats
        .filter((r) => r.seriesId != null)
        .map((r) => [r.seriesId as number, r]),
    );

    const list = rows
      .map((s) => {
        const cover =
          (s.coverPhotoId ? coverMap.get(s.coverPhotoId) : undefined) ??
          firstBySeries.get(s.id) ??
          null;
        const stat = statMap.get(s.id);
        return {
          ...s,
          content: null, // The index never returns a project's saved draft/body.
          hasIntroduction: hasTextIntroduction(s.content),
          coverUrl: cover?.url ?? null,
          coverRotationDeg: cover?.rotationDeg ?? 0,
          coverFocalX: cover?.focalX ?? 50,
          coverFocalY: cover?.focalY ?? 50,
          coverWidth: cover?.width ?? null,
          coverHeight: cover?.height ?? null,
          photoCount: Number(stat?.photoCount ?? 0),
          shotAtFirst: stat?.shotAtFirst ?? null,
          shotAtLast: stat?.shotAtLast ?? null,
        };
      })
      // 写真も紹介本文も無い作品群は、公開の棚に並べない。並べると灰色の札
      // になり、押しても「まだ写真がありません」で行き止まる。本番では
      // シリーズ3件のうち2件がそれで、唯一中身のある組の「Next」も空の組を
      // 指していた（2026-09-15）。公開状態・URL・管理画面の一覧は変えない。
      // 写真を公開すれば、そのまま棚・ナビ・TOPの帯・「Next」に戻る。
      .filter((s) => s.photoCount > 0 || s.hasIntroduction);
    return c.json({ series: list }, 200);
  })

  // Single published series + its (non-deleted) photos.
  .get("/series/:slug", async (c) => {
    const slug = c.req.param("slug");
    const [s] = await withRetry(() =>
      db
        .select()
        .from(schema.series)
        .where(
          sql`${eq(schema.series.slug, slug)} AND ${eq(schema.series.isPublished, true)}`,
        )
        .limit(1),
    );
    if (!s) return c.json({ error: "Not found" }, 404);
    // 機能8: seriesSortOrder に従ってシリーズ内写真を並べる。
    // themeConfig に上書き値があればそちらを優先。
    let sortKey = "manual";
    try {
      const tc = s.themeConfig
        ? (JSON.parse(s.themeConfig) as Record<string, string>)
        : null;
      sortKey = tc?.photoOrder ?? "inherit";
    } catch {
      /* ignore malformed JSON */
    }
    if (sortKey === "inherit" || sortKey === "manual_inherit") {
      const [[row]] = [
        await withRetry(() =>
          db
            .select({ value: schema.siteSettings.value })
            .from(schema.siteSettings)
            .where(eq(schema.siteSettings.key, "seriesSortOrder"))
            .limit(1),
        ),
      ];
      sortKey = row?.value ?? "manual";
    }
    const seriesOrderExpr =
      sortKey === "date_desc"
        ? sql`${schema.photos.shotAt} DESC NULLS LAST, ${schema.photos.sortOrder} ASC`
        : sortKey === "date_asc"
          ? sql`${schema.photos.shotAt} ASC NULLS LAST, ${schema.photos.sortOrder} ASC`
          : sortKey === "upload_desc"
            ? sql`${schema.photos.createdAt} DESC`
            : schema.seriesPhotos.sortOrder;
    // シリーズの中の並びは結びつきの表が持つ（写真ごとの全体の並びとは別）。
    const photos = await withRetry(() =>
      db
        .select(PHOTO_LIST_COLUMNS)
        .from(schema.seriesPhotos)
        .innerJoin(schema.photos, eq(schema.photos.id, schema.seriesPhotos.photoId))
        .where(
          sql`${eq(schema.seriesPhotos.seriesId, s.id)} AND ${isNull(schema.photos.deletedAt)} AND ${eq(schema.photos.isPublished, true)}`,
        )
        .orderBy(seriesOrderExpr, schema.photos.id),
    );
    // 公開一覧・写真1枚と同じ公開用の形で返す（管理用の列は送らない）。
    return c.json(
      {
        series: { ...s, content: publicSeriesContent(s.content, new Set(photos.map(p => p.id))) },
        photos: await withSeriesIds(photos.map((p) => toPublicPhoto(photoWithThumbs(p)))),
      },
      200,
    );
  })

  // ── Admin: Series ───────────────────────────────────────
  // Full list incl. drafts, for the admin tab.
  .get("/admin/series", requireAdmin, async (c) => {
    const rows = await withRetry(() =>
      db.select().from(schema.series).orderBy(schema.series.sortOrder),
    );
    return c.json({ series: rows }, 200);
  })

  .post("/admin/series", requireAdmin, async (c) => {
    const body = await c.req.json();
    let content: string | null = null;
    try {
      const parsed = parseSeriesContent(body.content);
      if (parsed) content = JSON.stringify(parsed);
    } catch (error) { return c.json({ error: error instanceof Error ? error.message : "Invalid introduction" }, 400); }
    const isPublished =
      body.isPublished === undefined
        ? true
        : parseStrictBoolean(body.isPublished);
    if (isPublished === null)
      return c.json({ error: "Invalid isPublished" }, 400);
    const [row] = await withRetry(() =>
      db
        .insert(schema.series)
        .values({
          slug: body.slug,
          content,
          title: body.title ?? "",
          subtitle: body.subtitle ?? "",
          statement: body.statement ?? "",
          coverPhotoId:
            typeof body.coverPhotoId === "number" ? body.coverPhotoId : null,
          isPublished,
          // 棚（2026-08-30）。知らない値は既定のシリーズへ倒す——**送られて
          // きた文字列をそのまま入れない。** 一度でも変な値が入ると、その1本は
          // どちらの一覧にも出ず、管理画面からも探せなくなる。
          kind: normalizeShelfKind(body.kind),
          // Atomic next sort order — avoids duplicates on concurrent inserts.
          sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM series)`,
        })
        .returning(),
    );
    return c.json({ series: row }, 201);
  })

  .patch("/admin/series/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json();
    const update: Record<string, unknown> = {};
    if (body.slug !== undefined) update.slug = body.slug;
    if (body.title !== undefined) update.title = body.title;
    if (body.subtitle !== undefined) update.subtitle = body.subtitle;
    if (body.statement !== undefined) update.statement = body.statement;
    if (body.coverPhotoId !== undefined)
      update.coverPhotoId =
        body.coverPhotoId === null || body.coverPhotoId === ""
          ? null
          : Number(body.coverPhotoId);
    if (body.isPublished !== undefined) {
      const isPublished = parseStrictBoolean(body.isPublished);
      if (isPublished === null)
        return c.json({ error: "Invalid isPublished" }, 400);
      update.isPublished = isPublished;
    }
    if (body.content !== undefined) {
      if (!(body.expectedContent === null || typeof body.expectedContent === "string"))
        return c.json({ error: "Reload the introduction before saving" }, 400);
      try {
        const parsed = parseSeriesContent(body.content);
        update.content = parsed ? JSON.stringify(parsed) : null;
      } catch (error) { return c.json({ error: error instanceof Error ? error.message : "Invalid introduction" }, 400); }
    }
    // 機能9: themeConfig (JSON string | null)
    if (body.themeConfig !== undefined)
      update.themeConfig = body.themeConfig === "" ? null : body.themeConfig;
    // 棚を移す。ここでも知らない値は受け付けない（400 で断る）——黙って
    // シリーズへ倒すと、Work へ移したつもりの1本が戻っていて混乱する。
    if (body.kind !== undefined) {
      if (!isShelfKind(body.kind))
        return c.json({ error: "Invalid kind" }, 400);
      update.kind = body.kind;
    }
    const [row] = await withRetry(() =>
      db
        .update(schema.series)
        .set(update)
        .where(body.content === undefined ? eq(schema.series.id, id) : sql`${eq(schema.series.id, id)} AND ${body.expectedContent === null ? isNull(schema.series.content) : eq(schema.series.content, body.expectedContent)}`)
        .returning({ id: schema.series.id }),
    );
    if (!row) return body.content !== undefined
      ? c.json({ error: "紹介文が別の画面で変わりました。下書きを残して、最新の内容を読み直してください。" }, 409)
      : c.json({ error: "Not found" }, 404);
    return c.json({ ok: true }, 200);
  })

  .delete("/admin/series/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    // Detaching photos and deleting their series are one data-integrity change.
    // If either write fails, the transaction leaves both tables untouched rather
    // than creating photos that point at a series which no longer exists.
    await withRetry(() =>
      db.transaction(async (tx) => {
        await tx.delete(schema.series).where(eq(schema.series.id, id));
        await deleteSeriesMemberships(tx, id);
      }),
    );
    return c.json({ ok: true }, 200);
  })

  .post("/admin/series/reorder", requireAdmin, async (c) => {
    const body = (await c.req.json()) as {
      ids: unknown;
      expectedIds: unknown;
    };
    const result = await runOrderedListMutation(() =>
      withRetry(() =>
        db.transaction(async (tx) => {
          const currentRows = await tx
            .select({
              id: schema.series.id,
              sortOrder: schema.series.sortOrder,
            })
            .from(schema.series)
            .orderBy(schema.series.sortOrder, schema.series.id);
          return applyExactReorderIfCurrent(body, currentRows, async (ids) => {
            await executeRaw(
              buildReorderUpdate("series", "id", ids),
              tx as unknown as RawExecutor,
            );
          });
        }),
      ),
    );
    if (!result.ok) return c.json(result, result.status);
    return c.json({ ok: true }, 200);
  })

  // ── Pricing plans (public) — H1 ─────────────────────────
  // ── Admin: シリーズと写真の結びつき（多対多、2026-09-26） ──────────
  // 全部の結びつき。管理画面は写真一覧と一緒に読み、どの写真がどのシリーズに
  // 入っているかを手元で組み立てる。
  .get("/admin/series-photos", requireAdmin, async (c) => {
    const memberships = await withRetry(() => allMemberships(db));
    return c.json({ memberships }, 200);
  })

  // シリーズへ写真を足す・外す（ほかのシリーズの所属はそのまま）。
  .post("/admin/series/:id/photos", requireAdmin, async (c) => {
    const seriesId = Number(c.req.param("id"));
    if (!Number.isInteger(seriesId)) return c.json({ error: "Invalid id" }, 400);
    const body = (await c.req.json()) as { add?: unknown; remove?: unknown };
    const add = body.add === undefined ? { ok: true as const, ids: [] } : parseIdList(body.add);
    const remove =
      body.remove === undefined ? { ok: true as const, ids: [] } : parseIdList(body.remove);
    if (!add.ok) return c.json({ error: idListError(add.reason) }, 400);
    if (!remove.ok) return c.json({ error: idListError(remove.reason) }, 400);
    const [series] = await withRetry(() =>
      db.select({ id: schema.series.id }).from(schema.series).where(eq(schema.series.id, seriesId)).limit(1),
    );
    if (!series) return c.json({ error: "Not found" }, 404);
    await withRetry(() =>
      db.transaction(async (tx) => {
        await addPhotosToSeries(tx, seriesId, add.ids);
        await removePhotosFromSeries(tx, seriesId, remove.ids);
      }),
    );
    return c.json({ ok: true }, 200);
  })

  // シリーズの中の並び。送るのはそのシリーズの写真全部（食い違えば 409）。
  .post("/admin/series/:id/photos/reorder", requireAdmin, async (c) => {
    const seriesId = Number(c.req.param("id"));
    if (!Number.isInteger(seriesId)) return c.json({ error: "Invalid id" }, 400);
    const body = (await c.req.json()) as { ids?: unknown };
    const parsed = parseIdList(body.ids);
    if (!parsed.ok) return c.json({ error: idListError(parsed.reason) }, 400);
    const result = await withRetry(() =>
      db.transaction((tx) => reorderSeriesPhotos(tx, seriesId, parsed.ids)),
    );
    if (!result.ok) return c.json({ error: result.error }, 409);
    return c.json({ ok: true }, 200);
  })

  .get("/pricing", async (c) => {
    const rows = await withRetry(() =>
      db
        .select()
        .from(schema.pricingPlans)
        .where(eq(schema.pricingPlans.isPublished, true))
        .orderBy(schema.pricingPlans.sortOrder),
    );
    return c.json({ plans: rows }, 200);
  })

  // ── Admin: Pricing plans ────────────────────────────────
  .get("/admin/pricing", requireAdmin, async (c) => {
    const rows = await withRetry(() =>
      db
        .select()
        .from(schema.pricingPlans)
        .orderBy(schema.pricingPlans.sortOrder),
    );
    return c.json({ plans: rows }, 200);
  })

  .post("/admin/pricing", requireAdmin, async (c) => {
    const body = await c.req.json();
    const isPublished =
      body.isPublished === undefined
        ? true
        : parseStrictBoolean(body.isPublished);
    if (isPublished === null)
      return c.json({ error: "Invalid isPublished" }, 400);
    const [row] = await withRetry(() =>
      db
        .insert(schema.pricingPlans)
        .values({
          title: body.title ?? "",
          price: body.price ?? "",
          description: body.description ?? "",
          features: body.features ?? "",
          note: body.note ?? "",
          isPublished,
          sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM pricing_plans)`,
        })
        .returning(),
    );
    return c.json({ plan: row }, 201);
  })

  .patch("/admin/pricing/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json();
    const update: Record<string, unknown> = {};
    for (const k of [
      "title",
      "price",
      "description",
      "features",
      "note",
    ] as const) {
      if (body[k] !== undefined) update[k] = body[k];
    }
    if (body.isPublished !== undefined) {
      const isPublished = parseStrictBoolean(body.isPublished);
      if (isPublished === null)
        return c.json({ error: "Invalid isPublished" }, 400);
      update.isPublished = isPublished;
    }
    const [row] = await withRetry(() =>
      db
        .update(schema.pricingPlans)
        .set(update)
        .where(eq(schema.pricingPlans.id, id))
        .returning({ id: schema.pricingPlans.id }),
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json({ ok: true }, 200);
  })

  .delete("/admin/pricing/:id", requireAdmin, async (c) => {
    const id = Number(c.req.param("id"));
    await withRetry(() =>
      db.delete(schema.pricingPlans).where(eq(schema.pricingPlans.id, id)),
    );
    return c.json({ ok: true }, 200);
  })

  .post("/admin/pricing/reorder", requireAdmin, async (c) => {
    const body = (await c.req.json()) as {
      ids: unknown;
      expectedIds: unknown;
    };
    const result = await runOrderedListMutation(() =>
      withRetry(() =>
        db.transaction(async (tx) => {
          const currentRows = await tx
            .select({
              id: schema.pricingPlans.id,
              sortOrder: schema.pricingPlans.sortOrder,
            })
            .from(schema.pricingPlans)
            .orderBy(schema.pricingPlans.sortOrder, schema.pricingPlans.id);
          return applyExactReorderIfCurrent(body, currentRows, async (ids) => {
            await executeRaw(
              buildReorderUpdate("pricing_plans", "id", ids),
              tx as unknown as RawExecutor,
            );
          });
        }),
      ),
    );
    if (!result.ok) return c.json(result, result.status);
    return c.json({ ok: true }, 200);
  })

  // ── note posts (public, cached RSS) — J1 ────────────────
  .get("/note-posts", async (c) => {
    const rows = await withRetry(() =>
      db
        .select()
        .from(schema.siteSettings)
        .where(
          inArray(schema.siteSettings.key, [
            "noteUsername",
            "noteEnabled",
            "noteShowCount",
          ]),
        ),
    );
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    const enabled = (map.noteEnabled ?? "off") === "on";
    const username = (map.noteUsername ?? "").trim();
    const count = Math.max(
      1,
      Math.min(12, parseInt(map.noteShowCount ?? "3", 10) || 3),
    );
    if (!enabled || !username) return c.json({ posts: [] }, 200);
    const posts = await fetchNotePosts(username, count);
    return c.json({ posts }, 200);
  })

  // ── Hero Photos (public) ────────────────────────────────
  .get("/hero-photos", async (c) => {
    const rows = await withRetry(() =>
      db.select().from(schema.heroPhotos).orderBy(schema.heroPhotos.sortOrder),
    );
    // Join with photos table to get URL etc — fetch only the referenced rows
    const photoIds = rows.map((r) => r.photoId);
    if (photoIds.length === 0) return c.json({ heroPhotos: [] }, 200);
    // 写真一覧と同じ列・同じ公開用の形。以前は全列を読み、元ファイルの情報や
    // 保存キーまでトップページへ送っていた。
    const heroRows = await withRetry(() =>
      db
        .select(PHOTO_LIST_COLUMNS)
        .from(schema.photos)
        .where(
          sql`${inArray(schema.photos.id, photoIds)} AND ${isNull(schema.photos.deletedAt)} AND ${eq(schema.photos.isPublished, true)}`,
        ),
    );
    const photoMap = new Map(
      (await withSeriesIds(heroRows.map((p) => toPublicPhoto(photoWithThumbs(p))))).map((p) => [
        p.id,
        p,
      ]),
    );
    // Hero framing is an assignment-level override.  It intentionally replaces
    // the public focal point only in this response: Gallery, series covers and
    // every other use of the photo retain the photo's own composition.
    const result = rows
      .map((r) => {
        const photo = photoMap.get(r.photoId);
        if (!photo) return undefined;
        return {
          ...photo,
          focalX: r.focalX ?? photo.focalX,
          focalY: r.focalY ?? photo.focalY,
        };
      })
      .filter(Boolean);
    return c.json({ heroPhotos: result }, 200);
  })

  // ── Admin: Hero Photos CRUD ─────────────────────────────
  .get("/admin/hero-photos", requireAdmin, async (c) => {
    const rows = await withRetry(() =>
      db.select().from(schema.heroPhotos).orderBy(schema.heroPhotos.sortOrder),
    );
    return c.json({ heroPhotos: rows }, 200);
  })

  .post("/admin/hero-photos", requireAdmin, async (c) => {
    const { photoId } = (await c.req.json()) as { photoId: number };
    // Idempotent: a fast double-click (or two tabs) must not add the same photo
    // twice, which would make it appear twice in the carousel.
    const [existing] = await withRetry(() =>
      db
        .select({ id: schema.heroPhotos.id })
        .from(schema.heroPhotos)
        .where(eq(schema.heroPhotos.photoId, photoId))
        .limit(1),
    );
    if (existing) return c.json({ ok: true, duplicate: true }, 200);
    await withRetry(() =>
      db.insert(schema.heroPhotos).values({
        photoId,
        // Atomic next sort order — avoids duplicate values on concurrent adds
        sortOrder: sql`(SELECT COALESCE(MAX(sort_order), -1) + 1 FROM hero_photos)`,
      }),
    );
    return c.json({ ok: true }, 201);
  })

  .delete("/admin/hero-photos/:id", requireAdmin, async (c) => {
    const photoId = Number(c.req.param("id"));
    await withRetry(() =>
      db
        .delete(schema.heroPhotos)
        .where(eq(schema.heroPhotos.photoId, photoId)),
    );
    return c.json({ ok: true }, 200);
  })

  // Change the composition of one Hero assignment without changing the photo's
  // base focal point.  Sending null for either coordinate clears the override.
  .patch("/admin/hero-photos/:id", requireAdmin, async (c) => {
    const photoId = Number(c.req.param("id"));
    if (!Number.isInteger(photoId) || photoId < 1)
      return c.json({ error: "Invalid photo id" }, 400);
    const body = (await c.req.json()) as {
      focalX?: unknown;
      focalY?: unknown;
    };
    const update: { focalX?: number | null; focalY?: number | null } = {};
    for (const key of ["focalX", "focalY"] as const) {
      if (body[key] === undefined) continue;
      if (body[key] === null) {
        update[key] = null;
        continue;
      }
      const focal = parseFocalPoint(body[key]);
      if (focal === null) return c.json({ error: `Invalid ${key}` }, 400);
      update[key] = focal;
    }
    if (Object.keys(update).length === 0)
      return c.json({ error: "No Hero composition supplied" }, 400);
    const changed = await withRetry(() =>
      db
        .update(schema.heroPhotos)
        .set(update)
        .where(eq(schema.heroPhotos.photoId, photoId))
        .returning({ id: schema.heroPhotos.id }),
    );
    if (changed.length === 0) return c.json({ error: "Hero photo not found" }, 404);
    return c.json({ ok: true }, 200);
  })

  // Batch-remove dangling hero references (e.g. photos trashed/purged after
  // being picked). Accepts any photoIds regardless of whether those photos
  // still exist in the photos table — no existence check, no 404.
  .post("/admin/hero-photos/cleanup", requireAdmin, async (c) => {
    const { photoIds } = (await c.req.json()) as { photoIds: number[] };
    const parsed = parseIdList(photoIds, { positiveOnly: true });
    if (!parsed.ok) return c.json({ error: idListError(parsed.reason) }, 400);
    const cleanIds = parsed.ids;
    if (cleanIds.length > 0) {
      await withRetry(() =>
        db
          .delete(schema.heroPhotos)
          .where(inArray(schema.heroPhotos.photoId, cleanIds)),
      );
    }
    return c.json({ ok: true }, 200);
  })

  .post("/admin/hero-photos/reorder", requireAdmin, async (c) => {
    const rawBody = (await c.req.json()) as {
      photoIds: unknown;
      expectedIds: unknown;
    };
    const body = {
      ids: rawBody.photoIds,
      expectedIds: rawBody.expectedIds,
    };
    const result = await runOrderedListMutation(() =>
      withRetry(() =>
        db.transaction(async (tx) => {
          const currentRows = await tx
            .select({
              id: schema.heroPhotos.photoId,
              sortOrder: schema.heroPhotos.sortOrder,
            })
            .from(schema.heroPhotos)
            .orderBy(schema.heroPhotos.sortOrder, schema.heroPhotos.photoId);
          return applyExactReorderIfCurrent(body, currentRows, async (ids) => {
            await executeRaw(
              buildReorderUpdate("hero_photos", "photo_id", ids),
              tx as unknown as RawExecutor,
            );
          });
        }),
      ),
    );
    if (!result.ok) return c.json(result, result.status);
    return c.json({ ok: true }, 200);
  })

  // ── Admin: Batch-generate thumbnails for existing photos ──
  .post("/admin/generate-thumbnails", requireAdmin, async (c) => {
    const rawVariant = c.req.query("variant");
    const variant =
      rawVariant === "thumb" || rawVariant === "medium" ? rawVariant : "all";
    const limitParam = Number(c.req.query("limit") ?? "25");
    const limit = Math.min(
      50,
      Math.max(1, Number.isFinite(limitParam) ? Math.floor(limitParam) : 25),
    );
    const photos = await withRetry(() =>
      db
        .select({
          id: schema.photos.id,
          url: schema.photos.url,
          thumbKey: schema.photos.thumbKey,
          mediumKey: schema.photos.mediumKey,
        })
        .from(schema.photos)
        .where(isNull(schema.photos.deletedAt))
        .orderBy(schema.photos.sortOrder),
    );
    const pending = photos.filter((p) => {
      if (variant === "thumb") return !p.thumbKey;
      if (variant === "medium") return !p.mediumKey;
      return !p.thumbKey || !p.mediumKey;
    });
    if (pending.length === 0)
      return c.json(
        {
          ok: true,
          processed: 0,
          failed: 0,
          remaining: 0,
          total: photos.length,
        },
        200,
      );

    let processed = 0;
    let failed = 0;
    for (const p of pending.slice(0, limit)) {
      const r2Key = p.url.replace("/api/images/", "");
      try {
        const obj = await s3.send(
          new GetObjectCommand({ Bucket: BUCKET, Key: r2Key }),
          { abortSignal: AbortSignal.timeout(ORIGINAL_FETCH_TIMEOUT_MS) },
        );
        const buf = Buffer.from(await obj.Body!.transformToByteArray());
        if (variant === "thumb") {
          const keys = await generateAndUploadThumb(buf, r2Key);
          await withRetry(() =>
            db
              .update(schema.photos)
              .set({ thumbKey: keys.thumbKey })
              .where(eq(schema.photos.id, p.id)),
          );
        } else if (variant === "medium") {
          const keys = await generateAndUploadMedium(buf, r2Key);
          await withRetry(() =>
            db
              .update(schema.photos)
              .set({ mediumKey: keys.mediumKey })
              .where(eq(schema.photos.id, p.id)),
          );
        } else {
          const keys = await generateAndUploadThumbnails(buf, r2Key);
          await withRetry(() =>
            db
              .update(schema.photos)
              .set({ thumbKey: keys.thumbKey, mediumKey: keys.mediumKey })
              .where(eq(schema.photos.id, p.id)),
          );
        }
        processed++;
        console.log(
          `[thumbnails] ${processed}/${pending.length} done: id=${p.id}`,
        );
      } catch (e) {
        failed++;
        console.error(`[thumbnails] failed id=${p.id}:`, e);
      }
    }
    return c.json(
      {
        ok: true,
        processed,
        failed,
        remaining: Math.max(0, pending.length - processed),
        total: photos.length,
      },
      200,
    );
  });

export type AppType = typeof app;
export default app;
