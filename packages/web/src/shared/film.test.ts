import { expect, test } from "bun:test";
import {
  FILM_OTHER_SECTION,
  filmFrames,
  filmLargeUrl,
  filmPageAvailable,
  filmThumbUrl,
  fittedMediumEdge,
  isFilmPhoto,
} from "./film";

const film = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  filmType: "フィルム",
  width: 3000,
  height: 2000,
  ...extra,
});

test("フィルムの写真だけを拾う（デジタル・未設定は入れない）", () => {
  expect(isFilmPhoto({ filmType: "フィルム" })).toBe(true);
  expect(isFilmPhoto({ filmType: " フィルム " })).toBe(true);
  expect(isFilmPhoto({ filmType: "デジタル" })).toBe(false);
  expect(isFilmPhoto({ filmType: null })).toBe(false);
  expect(isFilmPhoto({})).toBe(false);
  const frames = filmFrames([film(1), { ...film(2), filmType: "デジタル" }, { ...film(3), filmType: null }], []);
  expect(frames.map((f) => f.photo.id)).toEqual([1]);
});

test("作品ごとにまとめ、作品の順は棚の順、中は渡された順のまま", () => {
  const shelves = [
    { id: 2, title: "京都" },
    { id: 6, title: "福岡" },
    { id: 5, title: "仕事" },
  ];
  const frames = filmFrames(
    [
      film(10, { seriesIds: [6] }),
      film(11, { seriesIds: [5] }),
      film(12, { seriesIds: [2] }),
      film(13, { seriesIds: [6] }),
      film(14, { seriesIds: [] }),
      film(15, { seriesId: 5, seriesIds: null }),
    ],
    shelves,
  );
  expect(frames.map((f) => [f.photo.id, f.section])).toEqual([
    [12, "京都"],
    [10, "福岡"],
    [13, "福岡"],
    [11, "仕事"],
    [15, "仕事"],
    [14, FILM_OTHER_SECTION],
  ]);
});

test("2つの作品に入っているコマは、棚の順で最初の作品に1回だけ出す", () => {
  const frames = filmFrames([film(1, { seriesIds: [6, 2] })], [
    { id: 2, title: "京都" },
    { id: 6, title: "福岡" },
  ]);
  expect(frames).toHaveLength(1);
  expect(frames[0]!.section).toBe("京都");
});

test("公開していない作品にだけ入っているコマは「そのほか」", () => {
  const frames = filmFrames([film(1, { seriesIds: [99] })], [{ id: 2, title: "京都" }]);
  expect(frames[0]!.section).toBe(FILM_OTHER_SECTION);
});

test("形は、回したあとの向きで決める。大きさの分からない写真は 3:2", () => {
  const [flat, turned, unknown] = filmFrames(
    [film(1), film(2, { rotationDeg: 90 }), film(3, { width: null, height: null })],
    [],
  );
  expect(flat!.aspect).toBeCloseTo(1.5);
  expect(turned!.aspect).toBeCloseTo(2 / 3);
  expect(unknown!.aspect).toBeCloseTo(1.5);
});

test("ページが在るのは、江口秋の版（新しい構成・見開き・本人のサイト）だけ", () => {
  const owner = { siteDesign: "develop", siteUrl: "https://akieguchi.com" };
  expect(filmPageAvailable(owner)).toBe(true);
  expect(filmPageAvailable({ ...owner, developTopStyle: "spread" })).toBe(true);
  expect(filmPageAvailable({ ...owner, developTopStyle: "doors" })).toBe(false);
  expect(filmPageAvailable({ ...owner, siteDesign: "classic" })).toBe(false);
  expect(filmPageAvailable({ siteDesign: "develop", siteUrl: "https://customer.example" })).toBe(false);
  // 基準の住所が空でも、本人のホストで開いていれば在る（画面側）。
  expect(filmPageAvailable({ siteDesign: "develop" }, "akieguchi.com")).toBe(true);
  expect(filmPageAvailable(undefined)).toBe(false);
  expect(filmPageAvailable(null, "akieguchi.com")).toBe(false);
});

test("大きな一枚は、足りる中でいちばん小さい段を頼む。足りなければ作り置きのまま", () => {
  expect(fittedMediumEdge(350, 3)).toBe(1280); // スマホ・横の写真：1050px
  expect(fittedMediumEdge(436, 3)).toBe(1600); // スマホ・縦の写真：1308px
  expect(fittedMediumEdge(390, 2)).toBe(960);
  expect(fittedMediumEdge(1012, 1)).toBe(1280); // パソコン（等倍）
  expect(fittedMediumEdge(1012, 2)).toBe(null); // 2024px は作り置き（1920px）をそのまま
  expect(fittedMediumEdge(0, 2)).toBe(null);
  expect(fittedMediumEdge(undefined, 2)).toBe(null);
});

test("コマ用の画像は Gallery と同じ URL（同じ控えを使う）。作り置きが無ければ元の画像から作る", () => {
  const made = { url: "/api/images/a.jpg", thumbUrl: "/api/images/thumb/a.webp", mediumUrl: "/api/images/medium/a.webp" };
  expect(filmThumbUrl(made, 240)).toBe("/api/images/thumb/a.webp?w=240&q=82&fmt=webp");
  expect(filmThumbUrl(made, null)).toBe("/api/images/thumb/a.webp");
  expect(filmThumbUrl({ url: "/api/images/a.jpg", rotationDeg: 90 }, null)).toBe("/api/images/a.jpg?w=640&q=82&fmt=webp&rot=90");
});

test("大きな一枚は、横の写真を幅で、縦の写真を高さで頼む", () => {
  const made = { url: "/api/images/a.jpg", thumbUrl: "/api/images/thumb/a.webp", mediumUrl: "/api/images/medium/a.webp" };
  expect(filmLargeUrl(made, 1280, true)).toBe("/api/images/medium/a.webp?w=1280&q=84&fmt=webp");
  expect(filmLargeUrl(made, 1600, false)).toBe("/api/images/medium/a.webp?h=1600&q=84&fmt=webp");
  expect(filmLargeUrl(made, null, true)).toBe("/api/images/medium/a.webp");
  expect(filmLargeUrl({ url: "/api/images/a.jpg" }, null, false)).toBe("/api/images/a.jpg?h=1920&q=84&fmt=webp");
});
