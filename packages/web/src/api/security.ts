import { createHash, timingSafeEqual } from "node:crypto";
import { IMAGE_UPLOAD_MAX_BYTES } from "../shared/upload-limits";

export const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/tiff",
  "image/x-tiff",
  "image/avif",
]);

const ALLOWED_IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
  "tif",
  "tiff",
  "avif",
]);

const EXTENSION_ONLY_IMAGE_EXTENSIONS = new Set(["tif", "tiff"]);

export const IMAGE_MAX_BYTES = IMAGE_UPLOAD_MAX_BYTES;
export const FONT_MAX_BYTES = 2 * 1024 * 1024;

export const IMAGE_PROXY_ALLOWED_PREFIXES = [
  "photos/",
  "thumbs/",
  "medium/",
  // 拡大用の高精細（shared/photo-zoom.ts）。
  "tiles/",
  "hero/",
  "profile/",
  "fonts/",
  // トップの展示の同梱写真（api/exhibition-assets.ts）。保存先ではなくリポジトリから読む。
  "exhibition/",
];

export function isAllowedImageKey(decodedKey: string): boolean {
  return IMAGE_PROXY_ALLOWED_PREFIXES.some((p) => decodedKey.startsWith(p));
}

export function isAllowedUploadImageFile(file: {
  name?: string;
  type?: string;
}): boolean {
  const type = file.type?.toLowerCase() ?? "";
  const ext = file.name?.split(".").pop()?.toLowerCase() ?? "";
  if (type && ALLOWED_IMAGE_TYPES.has(type)) return true;
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) return false;
  return (
    EXTENSION_ONLY_IMAGE_EXTENSIONS.has(ext) &&
    (!type || type === "application/octet-stream")
  );
}

// アップロードキーのベース名。R2 キー自体はほぼ任意の文字を受けるが、
// URL の区切り文字(# ? % & 等)が混ざるとプロキシ URL がその位置で
// 途切れ、アップロード成功後も画像が永遠に 404 になる(フォント
// アップロードは以前から別途サニタイズ済み)。日本語などの文字・数字は
// URL エンコードで安全に往復できるため残し、それ以外を "_" に置換する。
export function sanitizeUploadBaseName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[^\p{L}\p{N}._-]/gu, "_");
  return cleaned || "upload";
}

export function clientIpFrom(
  xForwardedFor: string | undefined,
  xRealIp: string | undefined,
): string {
  return (
    (() => {
      const parts = xForwardedFor?.split(",");
      return parts?.[parts.length - 1]?.trim();
    })() ||
    xRealIp ||
    "unknown"
  );
}

export function passwordMatches(
  input: unknown,
  adminPassword: string | undefined,
): boolean {
  if (!adminPassword || typeof input !== "string") return false;
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(adminPassword).digest();
  return timingSafeEqual(a, b);
}

// Public/private flags must be actual JSON booleans. JavaScript's truthiness
// would turn a string such as "false" into true and accidentally publish data.
export function parseStrictBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function isHttpsRequest(
  xForwardedProto: string | undefined,
  requestUrl: string,
): boolean {
  if (xForwardedProto) return xForwardedProto.split(",")[0].trim() === "https";
  try {
    return new URL(requestUrl).protocol === "https:";
  } catch {
    return false;
  }
}

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_MAX_FAILS = 10;

export function clampImageWidth(raw: string | undefined): number | null {
  const n = parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 50), 3200) : null;
}

export function clampImageHeight(raw: string | undefined): number | null {
  const n = parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 50), 3200) : null;
}

export function clampImageQuality(raw: string | undefined): number {
  const n = parseInt(raw ?? "", 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 10), 100) : 90;
}

/**
 * 外れた回（在るかを確かめて無かった回）だけを、IP ごとに数える（2026-12-12、ひとコマ東京の番号札）。
 * 超えた IP は、窓が切れるまで止める。在るものを開き直す人は数えないので止めない。
 * 覚える数が上限に達して捨てられないときは、数えない（止めない側に倒す。見るだけの道なので）。
 */
export function createMissLimiter({
  windowMs,
  max,
  maxKeys = 2000,
  now = Date.now,
}: {
  windowMs: number;
  max: number;
  maxKeys?: number;
  now?: () => number;
}): { blocked: (key: string) => boolean; miss: (key: string) => void } {
  const seen = new Map<string, { first: number; count: number }>();
  const live = (key: string, at: number) => {
    const entry = seen.get(key);
    if (entry && at - entry.first >= windowMs) {
      seen.delete(key);
      return undefined;
    }
    return entry;
  };
  return {
    blocked: (key) => {
      const entry = live(key, now());
      return !!entry && entry.count >= max;
    },
    miss: (key) => {
      const at = now();
      const entry = live(key, at);
      if (entry) {
        entry.count += 1;
        return;
      }
      if (seen.size >= maxKeys) {
        for (const [k, v] of seen) if (at - v.first >= windowMs) seen.delete(k);
        if (seen.size >= maxKeys) return;
      }
      seen.set(key, { first: at, count: 1 });
    },
  };
}

/**
 * 公開の書き込みの回数を、IP ごとに区切る。覚える数が増えすぎたら、窓の切れたものから捨てる。
 * サーバーの再起動で忘れるが、機械の連投を止めるにはこれで足りる。
 */
export function createWindowLimiter({
  windowMs,
  max,
  maxKeys = 2000,
  now = Date.now,
}: {
  windowMs: number;
  max: number;
  maxKeys?: number;
  now?: () => number;
}): (key: string) => boolean {
  const seen = new Map<string, { first: number; count: number }>();
  return (key) => {
    const at = now();
    const entry = seen.get(key);
    if (!entry || at - entry.first >= windowMs) {
      if (seen.size >= maxKeys) {
        for (const [k, v] of seen) if (at - v.first >= windowMs) seen.delete(k);
        if (seen.size >= maxKeys) return false;
      }
      seen.set(key, { first: at, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}
