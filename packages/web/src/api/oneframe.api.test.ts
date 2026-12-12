import { afterAll, beforeAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { oneframeFrames, photos, series, seriesPhotos } from "./database/schema";
import { startIsolatedApi, type IsolatedApi } from "./test-support/isolated-api";

let api: IsolatedApi;
beforeAll(async () => { api = await startIsolatedApi(); }, 30000);
afterAll(async () => { await api?.stop(); });

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

test("ひとコマ東京: 組む・公開する・出る・灯る。シークレットと番号札は外へ出さない", async () => {
  const [s] = await api.db.insert(series).values({ slug: "roll-01", title: "Roll 01", isPublished: false }).returning();
  const made = await api.db
    .insert(photos)
    .values(
      Array.from({ length: 5 }, (_, i) => ({
        filename: `f${i}.jpg`,
        url: `/api/images/photos/f${i}.jpg`,
        isPublished: false,
        width: 3000,
        height: 2000,
      })),
    )
    .returning();
  // シリーズの並び（sort_order）は写真の id と逆にして、並びがシリーズで決まることを見る。
  await api.db.insert(seriesPhotos).values(made.map((p, i) => ({ seriesId: s!.id, photoId: p.id, sortOrder: 10 - i })));

  // 組む前は、誰にも無い。
  expect((await api.request("/api/oneframe/rolls/01")).status).toBe(404);
  expect((await api.request("/api/admin/oneframe/rolls/01")).status).toBe(401);
  expect((await api.request("/api/admin/oneframe/rolls/01/setup", json({ seriesId: s!.id }))).status).toBe(401);

  const setup = await api.adminRequest("/api/admin/oneframe/rolls/01/setup", json({ seriesId: s!.id }));
  expect(setup.status).toBe(200);
  const admin = await (await api.adminRequest("/api/admin/oneframe/rolls/01")).json();
  expect(admin.frames.map((f: { photoId: number }) => f.photoId)).toEqual([...made].reverse().map((p) => p.id));
  expect(admin.frames.map((f: { secret: boolean }) => f.secret)).toEqual([true, false, false, false, true]);
  const serials: string[] = admin.frames.map((f: { serial: string }) => f.serial);
  expect(new Set(serials).size).toBe(5);

  // 公開する前は、ラインナップも QR の先も無い。
  expect((await api.request("/api/oneframe/rolls/01")).status).toBe(404);
  expect((await api.request(`/api/oneframe/frames/${serials[1]}`)).status).toBe(404);
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01", json({ isOpen: true }))).status).toBe(200);

  const lineup = await (await api.request("/api/oneframe/rolls/01")).json();
  const text = JSON.stringify(lineup);
  for (const serial of serials) expect(text).not.toContain(serial);
  expect(lineup.frames[0].photo).toBeNull();
  expect(lineup.frames[4].photo).toBeNull();
  expect(lineup.frames[1].photo.url).toBe(made[3]!.url);
  expect(text).not.toContain("isPublished");

  // まだ箱の中のコマは灯せない。
  expect((await api.request(`/api/oneframe/frames/${serials[1]}/place`, json({ place: "JP-27" }))).status).toBe(409);
  // 出たことにして、灯す。
  expect((await api.adminRequest(`/api/admin/oneframe/frames/${serials[0]}`, json({ state: "out" }))).status).toBe(200);
  expect((await api.request(`/api/oneframe/frames/${serials[0]}/place`, json({ place: "nowhere" }))).status).toBe(400);
  expect((await api.request(`/api/oneframe/frames/${serials[0]}/place`, json({ place: "JP-27" }))).status).toBe(200);
  // 一度だけ。
  expect((await api.request(`/api/oneframe/frames/${serials[0]}/place`, json({ place: "TW" }))).status).toBe(409);
  const frame = await (await api.request(`/api/oneframe/frames/${serials[0].toLowerCase()}`)).json();
  expect(frame).toMatchObject({ roll: "01", no: 0, secret: true, status: "lit", place: "JP-27", total: 5 });
  expect(frame.photo.url).toBe(made[4]!.url);
  const after = await (await api.request("/api/oneframe/rolls/01")).json();
  expect(after.frames[0]).toMatchObject({ status: "lit", place: "JP-27" });
  // ラインナップでは、出たシークレットの写真も伏せたまま（中身は引いた人だけのもの）。
  expect(after.frames[0].photo).toBeNull();
  // 箱の中のシークレットは、番号札があっても見せない。
  expect((await (await api.request(`/api/oneframe/frames/${serials[4]}`)).json()).photo).toBeNull();

  // 出たコマがあると組み直せない。箱に戻すと場所も消える。
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01/setup", json({ seriesId: s!.id }))).status).toBe(409);
  expect((await api.adminRequest(`/api/admin/oneframe/frames/${serials[0]}`, json({ state: "home" }))).status).toBe(200);
  const [row] = await api.db.select().from(oneframeFrames).where(eq(oneframeFrames.serial, serials[0]!));
  expect(row).toMatchObject({ state: "home", place: null, litAt: null, outAt: null });

  // 組み直しても、同じ写真が同じ番号のコマに残れば、番号札は変わらない（刷り直すカードは無い）。
  const redo = await api.adminRequest("/api/admin/oneframe/rolls/01/setup", json({ seriesId: s!.id }));
  expect(redo.status).toBe(200);
  expect(await redo.json()).toMatchObject({ frames: 5, reprint: [], dropped: 0 });
  const again = await (await api.adminRequest("/api/admin/oneframe/rolls/01")).json();
  expect(again.frames.map((f: { serial: string }) => f.serial)).toEqual(serials);

  // 頭に1枚足すと、後ろのコマはみな番号がずれるので、番号札が新しくなり、刷り直すコマとして返る。
  const [extra] = await api.db
    .insert(photos)
    .values({ filename: "x.jpg", url: "/api/images/photos/x.jpg", isPublished: false, width: 3000, height: 2000 })
    .returning();
  await api.db.insert(seriesPhotos).values({ seriesId: s!.id, photoId: extra!.id, sortOrder: 1 });
  const shifted = await api.adminRequest("/api/admin/oneframe/rolls/01/setup", json({ seriesId: s!.id }));
  expect(await shifted.json()).toMatchObject({ frames: 6, reprint: ["00", "01", "02", "03", "04", "05"], dropped: 0 });
  const moved = await (await api.adminRequest("/api/admin/oneframe/rolls/01")).json();
  const movedSerials: string[] = moved.frames.map((f: { serial: string }) => f.serial);
  for (const serial of serials) expect(movedSerials).not.toContain(serial);
  // 前の番号札は、もう開けない（刷ったカードが別のコマを指さない）。
  expect((await api.request(`/api/oneframe/frames/${serials[1]}`)).status).toBe(404);

  // 足した1枚を外して組み直すと、外した分を数え、残りのコマの番号はまたずれる。
  await api.db.delete(seriesPhotos).where(eq(seriesPhotos.photoId, extra!.id));
  const back = await api.adminRequest("/api/admin/oneframe/rolls/01/setup", json({ seriesId: s!.id }));
  expect(await back.json()).toMatchObject({ frames: 5, reprint: ["00", "01", "02", "03", "04"], dropped: 1 });

  // 売り場の住所は https だけ。
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01", json({ shopUrl: "http://x.example" }))).status).toBe(400);
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01", json({ shopUrl: "https://shop.example/items/1" }))).status).toBe(200);
  expect((await (await api.request("/api/oneframe/rolls/01")).json()).shopUrl).toBe("https://shop.example/items/1");

  // 値段は 100〜100,000 円。空にすると消える。
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01", json({ price: 50 }))).status).toBe(400);
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01", json({ price: "1,800" }))).status).toBe(200);
  expect((await (await api.request("/api/oneframe/rolls/01")).json()).price).toBe(1800);
  expect((await api.adminRequest("/api/admin/oneframe/rolls/01", json({ price: "" }))).status).toBe(200);
  expect((await (await api.request("/api/oneframe/rolls/01")).json()).price).toBeNull();
}, 60000);

test("ひとコマ東京: 番号札の外れを確かめ続ける IP は、しばらく止める", async () => {
  const headers = { "x-forwarded-for": "203.0.113.77" };
  for (let i = 0; i < 20; i++) {
    expect((await api.request("/api/oneframe/frames/ZZZZZZZZ", { headers })).status).toBe(404);
  }
  expect((await api.request("/api/oneframe/frames/ZZZZZZZZ", { headers })).status).toBe(429);
  expect((await api.request("/api/oneframe/frames/ZZZZZZZZ/place", { ...json({ place: "JP-13" }), headers: { ...headers, "Content-Type": "application/json" } })).status).toBe(429);
  // ほかの IP は止めない。
  expect((await api.request("/api/oneframe/frames/ZZZZZZZZ", { headers: { "x-forwarded-for": "203.0.113.78" } })).status).toBe(404);
});
