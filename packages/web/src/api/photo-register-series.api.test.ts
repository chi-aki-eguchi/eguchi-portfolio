import { afterAll, beforeAll, expect, test } from "bun:test";
import { asc, eq, inArray } from "drizzle-orm";
import { photos, series, seriesPhotos } from "./database/schema";
import { startIsolatedApi, type IsolatedApi } from "./test-support/isolated-api";

// シリーズの画面から取り込んだ写真は、登録と同じ transaction でそのシリーズへ入る
// （2026-12-09）。あとから別の要求で入れていたときは、そのあいだ写真が「どこにも
// 入っていない公開の写真」として Gallery に出て、取り込みが途中で止まると出たままになった。

let api: IsolatedApi;
beforeAll(async () => { api = await startIsolatedApi(); }, 30000);
afterAll(async () => { await api?.stop(); });

const register = (body: Record<string, unknown>) =>
  api.adminRequest("/api/admin/photos", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const file = (name: string) => ({
  filename: `${name}.jpg`,
  url: `/api/images/photos/${name}.jpg`,
  fileHash: `hash-${name}`,
});

test("取り込み先を添えた登録は、応答の時点でそのシリーズに入っている", async () => {
  const [draft] = await api.db
    .insert(series)
    .values({ slug: "draft-roll", title: "非公開の組", isPublished: false })
    .returning();

  const first = await register({ ...file("a"), seriesId: draft!.id });
  expect(first.status).toBe(201);
  const a = ((await first.json()) as { photo: { id: number; seriesId: number | null } }).photo;
  expect(a.seriesId).toBe(draft!.id);

  const second = await register({ ...file("b"), seriesId: draft!.id });
  expect(second.status).toBe(201);
  const b = ((await second.json()) as { photo: { id: number } }).photo;

  // 別の要求を待たずに所属していて、取り込んだ順に並ぶ。代表のシリーズもそろっている。
  const members = await api.db
    .select({ photoId: seriesPhotos.photoId, sortOrder: seriesPhotos.sortOrder })
    .from(seriesPhotos)
    .where(eq(seriesPhotos.seriesId, draft!.id))
    .orderBy(asc(seriesPhotos.sortOrder));
  expect(members).toEqual([
    { photoId: a.id, sortOrder: 0 },
    { photoId: b.id, sortOrder: 1 },
  ]);
  const rows = await api.db
    .select({ id: photos.id, seriesId: photos.seriesId })
    .from(photos)
    .where(inArray(photos.id, [a.id, b.id]))
    .orderBy(asc(photos.id));
  expect(rows).toEqual([
    { id: a.id, seriesId: draft!.id },
    { id: b.id, seriesId: draft!.id },
  ]);

  // 公開の写真一覧でも、所属つきで返る（「どこにも入っていない写真」にならない）。
  const listed = (await (await api.request("/api/photos")).json()) as {
    photos: { id: number; seriesIds: number[] }[];
  };
  expect(listed.photos.filter((p) => p.id === a.id || p.id === b.id).map((p) => p.seriesIds)).toEqual([
    [draft!.id],
    [draft!.id],
  ]);

  // 同じ画像をもう一度登録しようとしても、増えず、所属も変わらない。
  const again = await register({ ...file("a"), seriesId: draft!.id });
  expect(again.status).toBe(200);
  expect(await again.json()).toEqual({ duplicate: true, photoId: a.id });
  expect(await api.db.select().from(seriesPhotos)).toHaveLength(2);
}, 30000);

test("取り込み先を添えない登録と、消えたシリーズを指した登録は、写真だけを登録する", async () => {
  const before = (await api.db.select().from(seriesPhotos)).length;

  const plain = await register(file("c"));
  expect(plain.status).toBe(201);
  const c = ((await plain.json()) as { photo: { id: number; seriesId: number | null } }).photo;
  expect(c.seriesId).toBeNull();

  for (const seriesId of [999999, 0, -1, "3", 1.5, null]) {
    const res = await register({ ...file(`d-${String(seriesId)}`), seriesId });
    expect(res.status).toBe(201);
    const d = ((await res.json()) as { photo: { id: number; seriesId: number | null } }).photo;
    expect(d.seriesId).toBeNull();
  }

  expect(await api.db.select().from(seriesPhotos)).toHaveLength(before);
  // ログインしていない要求は、取り込み先を添えても受け付けない。
  expect((await api.request("/api/admin/photos", { method: "POST", body: "{}" })).status).toBe(401);
}, 30000);
