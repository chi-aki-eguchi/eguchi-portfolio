/**
 * ひとコマ東京の読み書き（shared/oneframe.ts）。写真の形を整える（公開の URL を付ける）のは index.ts の役目で、
 * ここは行をそのまま返す。
 */
import { randomInt } from "node:crypto";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { db, schema, withRetry } from "./database";
import { createMissLimiter } from "./security";
import {
  frameLabel,
  isSecretFrameNo,
  makeSerial,
  ROLL_MAX_FRAMES,
  ROLL_MIN_FRAMES,
  SERIAL_LENGTH,
  type FrameState,
} from "../shared/oneframe";

/**
 * 番号札の外れ（在るかを確かめて無かった回）を、IP ごとに 10 分で 20 回まで（2026-12-12 の見直し）。
 * API の GET・場所を残す POST・サーバーの /f/ の HTML で同じものを使う。どれかで超えた IP は、
 * 窓が切れるまで、在る番号札でも「見つかりませんでした」（API は 429）になる。
 */
export const oneframeMisses = createMissLimiter({ windowMs: 10 * 60 * 1000, max: 20 });

export type RollRow = typeof schema.oneframeRolls.$inferSelect;
export type FrameRow = typeof schema.oneframeFrames.$inferSelect;

/** コマと一緒に読む写真の列（公開の形にするのに要るものだけ）。 */
const FRAME_PHOTO_COLUMNS = {
  id: schema.photos.id,
  url: schema.photos.url,
  width: schema.photos.width,
  height: schema.photos.height,
  rotationDeg: schema.photos.rotationDeg,
  isPublished: schema.photos.isPublished,
  title: schema.photos.title,
} as const;

export type FramePhotoRow = {
  id: number;
  url: string;
  width: number | null;
  height: number | null;
  rotationDeg: number;
  isPublished: boolean;
  title: string;
};

export type FrameWithPhoto = FrameRow & { photo: FramePhotoRow | null };

export async function readRollRow(roll: string): Promise<RollRow | null> {
  const [row] = await withRetry(() =>
    db.select().from(schema.oneframeRolls).where(eq(schema.oneframeRolls.roll, roll)).limit(1),
  );
  return row ?? null;
}

/** ロールのコマを番号の順に、写真と一緒に読む（消した写真は photo が null）。 */
export async function readFrames(roll: string): Promise<FrameWithPhoto[]> {
  const rows = await withRetry(() =>
    db
      .select({ frame: schema.oneframeFrames, photo: FRAME_PHOTO_COLUMNS, deletedAt: schema.photos.deletedAt })
      .from(schema.oneframeFrames)
      .leftJoin(schema.photos, eq(schema.photos.id, schema.oneframeFrames.photoId))
      .where(eq(schema.oneframeFrames.roll, roll))
      .orderBy(asc(schema.oneframeFrames.frameNo)),
  );
  return rows.map((r) => ({
    ...r.frame,
    photo: r.photo && r.photo.id != null && r.deletedAt == null ? (r.photo as FramePhotoRow) : null,
  }));
}

/** 番号札から、そのコマと、ロールと、写真を読む。 */
export async function readFrameBySerial(
  serial: string,
): Promise<{ frame: FrameWithPhoto; roll: RollRow; total: number } | null> {
  const [row] = await withRetry(() =>
    db
      .select({ frame: schema.oneframeFrames, roll: schema.oneframeRolls, photo: FRAME_PHOTO_COLUMNS, deletedAt: schema.photos.deletedAt })
      .from(schema.oneframeFrames)
      .innerJoin(schema.oneframeRolls, eq(schema.oneframeRolls.roll, schema.oneframeFrames.roll))
      .leftJoin(schema.photos, eq(schema.photos.id, schema.oneframeFrames.photoId))
      .where(eq(schema.oneframeFrames.serial, serial))
      .limit(1),
  );
  if (!row) return null;
  const [count] = await withRetry(() =>
    db
      .select({ total: sql<number>`count(*)` })
      .from(schema.oneframeFrames)
      .where(eq(schema.oneframeFrames.roll, row.frame.roll)),
  );
  return {
    frame: {
      ...row.frame,
      photo: row.photo && row.photo.id != null && row.deletedAt == null ? (row.photo as FramePhotoRow) : null,
    },
    roll: row.roll,
    total: Number(count?.total ?? 0),
  };
}

/** ロールにできるシリーズの候補（写真の数つき）。並びは管理画面のシリーズの並び。 */
export async function readSeriesChoices(): Promise<{ id: number; title: string; isPublished: boolean; count: number }[]> {
  const rows = await withRetry(() =>
    db
      .select({
        id: schema.series.id,
        title: schema.series.title,
        isPublished: schema.series.isPublished,
        count: sql<number>`(SELECT count(*) FROM series_photos sp JOIN photos p ON p.id = sp.photo_id WHERE sp.series_id = ${schema.series.id} AND p.deleted_at IS NULL)`,
      })
      .from(schema.series)
      .orderBy(asc(schema.series.sortOrder), asc(schema.series.id)),
  );
  return rows.map((r) => ({ ...r, count: Number(r.count) }));
}

/** シリーズの写真を、シリーズの中の並び（管理画面で並べた順）で読む。 */
export async function readSeriesPhotosInOrder(seriesId: number): Promise<FramePhotoRow[]> {
  return withRetry(() =>
    db
      .select(FRAME_PHOTO_COLUMNS)
      .from(schema.seriesPhotos)
      .innerJoin(schema.photos, eq(schema.photos.id, schema.seriesPhotos.photoId))
      .where(and(eq(schema.seriesPhotos.seriesId, seriesId), isNull(schema.photos.deletedAt)))
      .orderBy(asc(schema.seriesPhotos.sortOrder), asc(schema.photos.id)),
  ) as Promise<FramePhotoRow[]>;
}

export type SetupResult =
  /** reprint は、組み直しで番号札が新しくなったコマ（刷ったカードは使えない）。dropped は、外れた写真の数。 */
  | { ok: true; frames: number; reprint: string[]; dropped: number }
  | { ok: false; status: 404 | 409 | 400; error: string };

/**
 * シリーズの写真の並びで、ロールのコマを組む（組み直す）。
 *
 * - 出たコマが1つでもあれば組み直さない（届いたカードと番号がずれる）。
 * - 前と同じ写真が同じコマの番号に残るときだけ、前の番号札を使う（刷ったカードがそのまま使える）。
 *   並びが変わったコマは、カードの「Frame 番号」と頭・終わり（シークレット）がずれるので、新しい番号札にして
 *   刷り直すコマとして返す（2026-12-12 の見直し）。長さが今と違う番号札も作り直す。
 * - 頭と終わりのコマがシークレット。
 */
export async function setupRoll(roll: string, seriesId: number, now = new Date()): Promise<SetupResult> {
  const [series] = await withRetry(() =>
    db.select({ id: schema.series.id }).from(schema.series).where(eq(schema.series.id, seriesId)).limit(1),
  );
  if (!series) return { ok: false, status: 404, error: "そのシリーズは見つかりませんでした。" };
  const photos = await readSeriesPhotosInOrder(seriesId);
  if (photos.length < ROLL_MIN_FRAMES)
    return { ok: false, status: 400, error: `ロールには写真が${ROLL_MIN_FRAMES}枚以上要ります（頭と終わりはシークレットになります）。` };
  if (photos.length > ROLL_MAX_FRAMES)
    return { ok: false, status: 400, error: `ロール1本は${ROLL_MAX_FRAMES}コマまでです。` };

  const existing = await withRetry(() =>
    db.select().from(schema.oneframeFrames).where(eq(schema.oneframeFrames.roll, roll)),
  );
  if (existing.some((f) => f.state === "out"))
    return { ok: false, status: 409, error: "もう出たコマがあるので、組み直せません。" };

  const keep = new Map(
    existing.filter((f) => f.serial.length === SERIAL_LENGTH).map((f) => [`${f.photoId}:${f.frameNo}`, f.serial]),
  );
  // ほかのロールの番号札とも重ならないように。
  const taken = new Set(
    (
      await withRetry(() =>
        db
          .select({ serial: schema.oneframeFrames.serial })
          .from(schema.oneframeFrames)
          .where(ne(schema.oneframeFrames.roll, roll)),
      )
    ).map((r) => r.serial),
  );
  for (const f of existing) taken.add(f.serial);
  const fresh = () => {
    for (;;) {
      const s = makeSerial((n) => randomInt(n));
      if (!taken.has(s)) {
        taken.add(s);
        return s;
      }
    }
  };
  const total = photos.length;
  const reprint: string[] = [];
  const serialFor = (photoId: number, frameNo: number) => {
    const kept = keep.get(`${photoId}:${frameNo}`);
    if (kept) return kept;
    // 初めて組むときは、まだ刷っていないので数えない。
    if (existing.length) reprint.push(frameLabel(frameNo));
    return fresh();
  };
  const values = photos.map((p, i) => ({
    serial: serialFor(p.id, i),
    roll,
    frameNo: i,
    photoId: p.id,
    secret: isSecretFrameNo(i, total),
    state: "home" as const,
    place: null,
    outAt: null,
    litAt: null,
  }));

  await withRetry(() =>
    db.transaction(async (tx) => {
      await tx.delete(schema.oneframeFrames).where(eq(schema.oneframeFrames.roll, roll));
      await tx.insert(schema.oneframeFrames).values(values);
      const [r] = await tx
        .select({ roll: schema.oneframeRolls.roll })
        .from(schema.oneframeRolls)
        .where(eq(schema.oneframeRolls.roll, roll))
        .limit(1);
      if (r) await tx.update(schema.oneframeRolls).set({ seriesId }).where(eq(schema.oneframeRolls.roll, roll));
      else await tx.insert(schema.oneframeRolls).values({ roll, seriesId, isOpen: false, createdAt: now.toISOString() });
    }),
  );
  const used = new Set(photos.map((p) => p.id));
  const dropped = existing.filter((f) => !used.has(f.photoId)).length;
  return { ok: true, frames: total, reprint, dropped };
}

export async function updateRoll(
  roll: string,
  patch: { isOpen?: boolean; shopUrl?: string | null; price?: number | null },
): Promise<boolean> {
  const row = await readRollRow(roll);
  if (!row) return false;
  const set: Partial<RollRow> = {};
  if (patch.isOpen !== undefined) set.isOpen = patch.isOpen;
  if (patch.shopUrl !== undefined) set.shopUrl = patch.shopUrl;
  if (patch.price !== undefined) set.price = patch.price;
  if (Object.keys(set).length)
    await withRetry(() => db.update(schema.oneframeRolls).set(set).where(eq(schema.oneframeRolls.roll, roll)));
  return true;
}

/**
 * 持ち主がコマの状態を変える。箱へ戻すと、灯った場所も消える（別の人へ出ることがあるので）。
 * clearPlace は、灯りだけを消す（間違えて灯したとき）。
 */
export async function updateFrame(
  serial: string,
  patch: { state?: FrameState; clearPlace?: boolean },
  now = new Date(),
): Promise<boolean> {
  const [row] = await withRetry(() =>
    db.select().from(schema.oneframeFrames).where(eq(schema.oneframeFrames.serial, serial)).limit(1),
  );
  if (!row) return false;
  const set: Partial<FrameRow> = {};
  if (patch.state === "home") Object.assign(set, { state: "home", place: null, outAt: null, litAt: null });
  else if (patch.state === "out" && row.state !== "out") Object.assign(set, { state: "out", outAt: now.toISOString() });
  if (patch.clearPlace) Object.assign(set, { place: null, litAt: null });
  if (Object.keys(set).length)
    await withRetry(() => db.update(schema.oneframeFrames).set(set).where(eq(schema.oneframeFrames.serial, serial)));
  return true;
}

export type LightResult = "lit" | "missing" | "not-out" | "already";

/**
 * 届いた人が場所を残す。公開中のロールの、出たコマに一度だけ。
 * 「まだ灯っていない」を条件に書くので、同時に2回届いても先の1回だけが残る。
 */
export async function lightFrame(serial: string, place: string, now = new Date()): Promise<LightResult> {
  const found = await readFrameBySerial(serial);
  if (!found || !found.roll.isOpen) return "missing";
  if (found.frame.state !== "out") return "not-out";
  if (found.frame.place) return "already";
  const res = await withRetry(() =>
    db
      .update(schema.oneframeFrames)
      .set({ place, litAt: now.toISOString() })
      .where(
        and(
          eq(schema.oneframeFrames.serial, serial),
          eq(schema.oneframeFrames.state, "out"),
          isNull(schema.oneframeFrames.place),
        ),
      )
      .returning({ serial: schema.oneframeFrames.serial }),
  );
  return res.length ? "lit" : "already";
}

/** ロールが公開中か（サーバーが HTML の状態を決めるのに使う）。 */
export async function isRollOpen(roll: string): Promise<boolean> {
  const row = await readRollRow(roll);
  return !!row?.isOpen;
}

/** 番号札のコマが、公開中のロールにあるか。 */
export async function isFrameOpen(serial: string): Promise<boolean> {
  const found = await readFrameBySerial(serial);
  return !!found?.roll.isOpen;
}
