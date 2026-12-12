# API Endpoints

All endpoints are under `/api`. Responses are JSON unless otherwise noted.
Error responses use `{ error: string }`.

## Public

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/health` | Health check. Returns `{ status: "ok", build: string }` |
| GET | `/api/settings` | Site settings (theme, labels, feature flags) |
| GET | `/api/categories` | Published categories, sorted |
| GET | `/api/photos` | Published photos, sorted by gallerySortOrder setting |
| GET | `/api/photos?all=1` | All non-deleted photos with management fields (admin session required, otherwise same as above) |
| GET | `/api/photos/availability` | Published photo counts only: `{ total, standalone }` (standalone = not in a series/work) |
| GET | `/api/photos/:id` | One published photo + its published series/work + indexable `prev` / `next` |
| GET | `/api/hero-photos` | Hero carousel photos (published + non-deleted only) |
| GET | `/api/series` | Published series with cover URLs (`?kind=work` for the Work shelf) |
| POST | `/api/exhibition/notes` | 名刺の QR から来た人のひとこと。Body: `{ message }`（600字まで）。1つの IP から10分に6件まで。名前・連絡先・IP は保存しない |
| GET | `/api/series/:slug` | Single published series or work + its published photos |
| GET | `/api/pricing` | Published pricing plans |
| GET | `/api/note-posts` | note.com RSS posts (cached, when enabled) |
| GET | `/api/images/*` | Image proxy with optional resize (`?w=`, `?q=`) |
| GET | `/api/oneframe/rolls/:roll` | ひとコマ東京のラインナップ（公開中のロールだけ。閉じていれば 404）。`{ roll, total, shopUrl, price, frames[] }`。番号札は返さず、シークレットの写真は出たあとも `null` |
| GET | `/api/oneframe/frames/:serial` | QR の先の1コマ（番号札は 8 字、大文字・小文字どちらでも）。出たシークレットの写真もここでは返す。番号札の外れ（404）が1つの IP から10分に20回を超えると、窓が切れるまで 429（`/f/` のページと場所を残す道も同じ数え方） |
| POST | `/api/oneframe/frames/:serial/place` | 届いた場所を一度だけ残す。Body: `{ place }`（`JP-01`〜`JP-47` か国の記号）。1つの IP から10分に10回まで。箱の中・もう灯っていれば 409。名前・住所・IP は保存しない |

### Public photo shape

`/api/photos`, `/api/photos/:id`, `/api/series/:slug` and `/api/hero-photos` return the
same public photo object: the photo list columns plus `thumbUrl` / `mediumUrl` / `zoom`, without
the management fields `fileHash`, `thumbKey`, `mediumKey`, `zoomSize`, `isPublished`, `deletedAt`
and `shotAtSource`. `zoom` is `"<tile base URL>#<width>x<height>"` when the photo has
zoom tiles (see below), otherwise `null`. The source-file record (`shotAtDigitized`, `sourceWidth`,
`sourceHeight`, `sourceFormat`, `cameraMake`, `cameraModel`) is not part of any list
response. `packages/web/src/api/public-photo-response.api.test.ts` checks this on the
real routes.

### Image proxy

`GET /api/images/:key?w=800&q=85`

- `w` / `h`: size in px (each 50-3200, omit for original)
- `q`: quality 10-100 (default 90)
- Format: always negotiated. An explicit `fmt=avif|webp|jpeg` wins; otherwise the
  `Accept` header picks AVIF, then WebP, then JPEG (`Vary: Accept`). No environment
  variable is needed.
- Allowed key prefixes: `photos/`, `thumbs/`, `medium/`, `tiles/`, `hero/`, `profile/`, `fonts/`, `exhibition/` (`exhibition/` is read from the repository: `packages/web/assets/exhibition/`, listed names only)
- Responses are cached with `Cache-Control: public, max-age=31536000, immutable`

### Zoom tiles

The stored master is 3200px. When the uploaded source is more than 10% larger, the
upload also stores the detail as 1024px WebP tiles (`packages/web/src/shared/photo-zoom.ts`):
`tiles/<master name>/<level>/<col>_<row>.webp`. Level 0 is the finest (long edge up to
7680px, or the source size if smaller); each next level is half, and levels at or below
2000px are not stored. `photos.zoom_size` holds the level-0 size (`"7680x5760"`); the tile
keys are derived from the master key, so there is no key column. The viewer overlays only
the tiles in view, at the coarsest level that still fills the screen's pixels. Rotated
photos (`rotationDeg != 0`) do not use tiles.

## Auth

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/admin/login` | Login with `{ password }`. Sets httpOnly session cookie. Rate-limited: 10 attempts per IP per 15 min window |
| POST | `/api/admin/logout` | Clears session cookie |
| GET | `/api/admin/me` | Returns `{ authenticated: boolean }` |

## Admin (session required)

All admin endpoints require a valid session cookie (set by `/admin/login`).
Unauthorized requests receive `401 { error: "Unauthorized" }`.

### Settings

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/admin/exhibition-visits` | 名刺の QR を読んだ数（日ごとの `people`・`opens`）と、届いたひとこと（新しい順に300件）と総数 |
| POST | `/api/admin/settings` | Update settings. Body: `{ key: value, ... }`. Keys > 100 chars or values > 50KB are rejected (413) |

### ひとコマ東京

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/admin/oneframe/rolls/:roll` | ロールの全コマ（番号札・シークレットの写真・写真がサイトで公開か・消された写真か）と、選べるシリーズ |
| POST | `/api/admin/oneframe/rolls/:roll/setup` | シリーズの並びでロールを組む（3〜60コマ）。Body: `{ seriesId }`。出たコマがあれば 409。同じ写真が同じ番号のコマに残るときだけ番号札を使い回す。応答 `{ ok, frames, reprint, dropped }`（`reprint` は番号札が新しくなったコマの番号、`dropped` は外した写真の数） |
| POST | `/api/admin/oneframe/rolls/:roll` | Body: `{ isOpen?, shopUrl?, price? }`（`shopUrl` は https だけ、`price` は 100〜100,000 円、空で消す） |
| POST | `/api/admin/oneframe/frames/:serial` | Body: `{ state?: "home" \| "out", clearPlace? }`。箱に戻すと場所と日時も消える |

### Photos

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/admin/upload` | Upload image: the request body is the image itself, with `Content-Type` and a URL-encoded `X-Upload-Filename` header (multipart `file` is still accepted). The server spools it to a temp file and processes one image at a time, so memory stays flat regardless of file size. Returns `{ url, key, size, width, height, fileHash, zoomSize, shotAt, exifCamera, exifLens }` (`zoomSize` is `null` when no zoom tiles were made). Duplicates return `{ duplicate: true, fileHash, photoId, zoomAdded }`; when the already registered photo has no zoom tiles yet, they are made from this upload and `zoomAdded` is `true`. Max 300MB (`IMAGE_UPLOAD_MAX_BYTES` in `packages/web/src/shared/upload-limits.ts`), image MIME only |
| POST | `/api/admin/photos` | Create photo record. Body: `{ filename, url, title?, meta?, category?, camera?, lens?, filmType?, width?, height?, fileHash?, zoomSize?, shotAt? }` |
| PATCH | `/api/admin/photos/:id` | Update photo fields |
| DELETE | `/api/admin/photos/:id` | Soft-delete (move to trash) |
| POST | `/api/admin/photos/:id/restore` | Restore from trash |
| DELETE | `/api/admin/photos/:id/purge` | Permanent delete (removes from storage if no other reference) |
| POST | `/api/admin/photos/:id/duplicate` | Duplicate photo record (shares storage object). Copies every photo field, including the shot-date origin and the source-file record; the copy gets a new id, the last library position, a fresh `createdAt` and is not trashed |
| GET | `/api/admin/photos/trash` | List trashed photos. Auto-purges items older than 30 days |
| POST | `/api/admin/photos/reorder` | Reorder photos. Body: `{ ids: number[] }` |
| POST | `/api/admin/photos/batch` | Batch operation. Body: `{ ids, operation, value? }`. Operations: publish, unpublish, category, camera, lens, filmType, size, series, feature, unfeature |

### Hero Photos

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/admin/hero-photos` | List hero photo assignments |
| POST | `/api/admin/hero-photos` | Add photo to hero. Body: `{ photoId }`. Idempotent |
| DELETE | `/api/admin/hero-photos/:id` | Remove photo from hero (by photoId) |
| POST | `/api/admin/hero-photos/cleanup` | Remove dangling references. Body: `{ photoIds }` |
| POST | `/api/admin/hero-photos/reorder` | Reorder hero photos. Body: `{ photoIds }` |

### Categories

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/admin/categories` | Create category. Body: `{ slug, label }` |
| DELETE | `/api/admin/categories/:id` | Delete category (reassigns photos to uncategorized) |
| POST | `/api/admin/categories/reorder` | Reorder. Body: `{ ids }` |

### Series

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/admin/series` | List all series (including drafts) |
| POST | `/api/admin/series` | Create series. Body: `{ slug, title?, subtitle?, statement?, coverPhotoId?, isPublished? }` |
| PATCH | `/api/admin/series/:id` | Update series fields |
| DELETE | `/api/admin/series/:id` | Delete series (detaches photos) |
| POST | `/api/admin/series/reorder` | Reorder. Body: `{ ids }` |

### Pricing

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/admin/pricing` | List all pricing plans |
| POST | `/api/admin/pricing` | Create plan. Body: `{ title?, price?, description?, features?, note?, isPublished? }` |
| PATCH | `/api/admin/pricing/:id` | Update plan |
| DELETE | `/api/admin/pricing/:id` | Delete plan |
| POST | `/api/admin/pricing/reorder` | Reorder. Body: `{ ids }` |

### Uploads

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/admin/upload` | Photo upload (see Photos above) |
| POST | `/api/admin/hero/upload` | Hero image upload. Same limits as photo upload |
| POST | `/api/admin/profile/upload` | Profile photo upload. Same limits |
| POST | `/api/admin/fonts/upload` | Custom font upload. Max 2MB, woff2/woff/ttf/otf only |

## Non-API Routes

These are served by `server.ts`, not Hono:

| Path | Description |
| --- | --- |
| `/sitemap.xml` | Dynamic XML sitemap with image entries |
| `/robots.txt` | Robots with sitemap reference |
| `/*` | SPA with server-side OGP injection |
