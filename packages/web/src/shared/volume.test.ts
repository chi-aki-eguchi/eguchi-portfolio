import { describe, expect, test } from "bun:test";
import {
  buildVolumeBook,
  digitalYears,
  isLatinTitle,
  isVolumePath,
  kanjiNumber,
  volumeRoute,
  volumeShelfOrder,
  type VolumeExhibitionSource,
  type VolumeShelf,
  type VolumeSourcePhoto,
} from "./volume";

const photo = (id: number, extra: Partial<VolumeSourcePhoto> = {}): VolumeSourcePhoto => ({
  id,
  url: `/api/images/${id}.jpg`,
  thumbUrl: `/api/images/${id}-thumb.webp`,
  mediumUrl: `/api/images/${id}-medium.webp`,
  width: 3000,
  height: 2000,
  filmType: "デジタル",
  shotAt: "2025-05-01T00:00:00.000Z",
  ...extra,
});

const shelf = (id: number, slug: string, sortOrder: number, extra: Partial<VolumeShelf> = {}): VolumeShelf => ({
  id,
  slug,
  title: slug,
  sortOrder,
  ...extra,
});

describe("本の中の数と題", () => {
  test("縦組みの数は、位取りで読む漢数字にする", () => {
    expect(kanjiNumber(53)).toBe("五十三");
    expect(kanjiNumber(10)).toBe("十");
    expect(kanjiNumber(101)).toBe("百一");
    expect(kanjiNumber(309)).toBe("三百九");
    expect(kanjiNumber(1000)).toBe("千");
    expect(kanjiNumber(12000)).toBe("一万二千");
    expect(kanjiNumber(0)).toBe("〇");
    expect(kanjiNumber(-1)).toBe("");
    expect(kanjiNumber(Number.NaN)).toBe("");
  });

  test("英字だけの題を見分ける", () => {
    expect(isLatinTitle("SICF")).toBe(true);
    expect(isLatinTitle("Still, life")).toBe(true);
    expect(isLatinTitle("石垣島")).toBe(false);
    expect(isLatinTitle("indigo 青")).toBe(false);
  });
});

describe("章の順と期間", () => {
  test("シリーズと仕事を管理画面の並びで混ぜ、同じ作品は1回だけ", () => {
    const order = volumeShelfOrder(
      [shelf(2, "kyoto", 0), shelf(4, "ishigaki", 1), shelf(6, "sicf", 4)],
      [shelf(5, "rintaro", 3), shelf(4, "ishigaki", 1)],
    );
    expect(order.map((s) => s.slug)).toEqual(["kyoto", "ishigaki", "rintaro", "sicf"]);
  });

  test("並びが同じなら渡された順のまま", () => {
    const order = volumeShelfOrder([shelf(1, "a", 0), shelf(2, "b", 0)], [shelf(3, "c", 0)]);
    expect(order.map((s) => s.slug)).toEqual(["a", "b", "c"]);
  });

  test("期間はデジタルの写真の撮影日だけから組む（フィルムの日付は複写した日）", () => {
    expect(digitalYears([photo(1, { shotAt: "2024-03-01" }), photo(2, { shotAt: "2025-01-02" })])).toBe("2024–2025");
    expect(digitalYears([photo(1, { shotAt: "2024-03-01" })])).toBe("2024");
    expect(digitalYears([photo(1, { filmType: "フィルム", shotAt: "2026-12-10" })])).toBe("");
    expect(digitalYears([photo(1, { shotAt: null })])).toBe("");
  });
});

describe("本の中身を組む", () => {
  const settings = {
    siteName: "江口秋",
    siteNameEn: "Aki Eguchi",
    profileBio: "写真を撮っています。\n\n京都と東京で。",
    profileInstagram: "https://instagram.example/aki",
    profileTwitter: "not a url",
    homeCtaTitle: "撮影のご依頼",
    homeCtaText: "ポートレート撮影 60分",
  };
  const photos = [
    photo(10, { seriesIds: [2] }),
    photo(11, { seriesIds: [2] }),
    photo(20, { seriesIds: [5], shotAt: "2024-08-01" }),
    photo(30, { seriesIds: [6], filmType: "フィルム", width: 2000, height: 3000 }),
    photo(31, { filmType: "フィルム" }),
  ];
  const exhibitions: VolumeExhibitionSource[] = [
    {
      slug: "2026-nichigei",
      title: "無題",
      dates: "2026年11月1日〜3日",
      text: "展示の文",
      photos: [photo(-1, { width: 2000, height: 2500 }), photo(-2)],
    },
    { slug: "2026-empty", title: "写真の無い展示", dates: "", text: "", photos: [] },
  ];
  const book = buildVolumeBook({
    settings,
    series: [
      shelf(2, "kyoto", 0, { title: "京都", coverPhotoId: 11, subtitle: "静物", photoCount: 2 }),
      shelf(6, "sicf", 4, { title: "SICF", coverPhotoId: null }),
      shelf(9, "empty", 1, { title: "空の作品", photoCount: 0 }),
    ],
    works: [shelf(5, "rintaro", 3, { title: "凜太郎", kind: "work", coverUrl: "/api/images/20.jpg" })],
    photos,
    hero: [photo(30, { seriesIds: [6], filmType: "フィルム", width: 2000, height: 3000 })],
    exhibitions,
  });

  test("作品の章は管理画面の並び、展示はそのあと。写真の無い作品・展示は載せない", () => {
    expect(book.chapters.map((c) => c.path)).toEqual([
      "/series/kyoto",
      "/work/rintaro",
      "/series/sicf",
      "/exhibition/2026-nichigei",
    ]);
    expect(book.chapters.map((c) => c.kind)).toEqual(["series", "work", "series", "exhibition"]);
  });

  test("章の表紙は、選んだ写真 → 表紙の住所 → 最初の1枚の順で決める", () => {
    expect(book.chapters[0]!.cover?.id).toBe(11);
    expect(book.chapters[1]!.cover?.id).toBe(20);
    expect(book.chapters[2]!.cover?.id).toBe(30);
  });

  test("添え書きは副題・期間・枚数。作品の写真は開くときに取り寄せる", () => {
    expect(book.chapters[0]!.meta).toEqual(["静物", "2025", "2枚"]);
    expect(book.chapters[1]!.meta).toEqual(["2024", "1枚"]);
    expect(book.chapters[2]!.meta).toEqual(["1枚"]);
    expect(book.chapters[0]!.photos).toBeNull();
    expect(book.chapters[0]!.dark).toBe(false);
  });

  test("展示は夜の地で、写真と文を持つ", () => {
    const show = book.chapters[3]!;
    expect(show.dark).toBe(true);
    expect(show.photos?.map((p) => p.id)).toEqual([-1, -2]);
    expect(show.cover?.id).toBe(-1);
    expect(show.meta).toEqual(["2026年11月1日〜3日", "2枚"]);
    expect(show.text).toBe("展示の文");
  });

  test("本の表紙は「ページの写真 → 表紙」の1枚。縦横は回したあとの大きさ", () => {
    expect(book.lead?.id).toBe(30);
    expect([book.lead?.w, book.lead?.h]).toEqual([2000, 3000]);
  });

  test("Film は FILM のページと同じまとめ方（作品ごと、最後にそのほか）", () => {
    expect(book.film.map((s) => [s.label, s.frames.map((f) => f.id)])).toEqual([
      ["SICF", [30]],
      ["そのほか", [31]],
    ]);
    expect(book.filmCount).toBe(2);
  });

  test("奥付：紹介は行ごと、リンクは https だけ、依頼の見出しと文", () => {
    expect(book.name).toBe("江口秋");
    expect(book.nameEn).toBe("Aki Eguchi");
    expect(book.profile.lines).toEqual(["写真を撮っています。", "京都と東京で。"]);
    expect(book.profile.links).toEqual([{ label: "Instagram", href: "https://instagram.example/aki" }]);
    expect(book.profile.askTitle).toBe("撮影のご依頼");
    expect(book.profile.ask).toEqual(["ポートレート撮影 60分"]);
    expect(book.profile.askHref).toBe("/contact");
  });

  test("表紙の写真を選んでいなければ、最初の章の表紙を使う", () => {
    const plain = buildVolumeBook({
      settings: {},
      series: [shelf(2, "kyoto", 0)],
      works: [],
      photos: [photo(10, { seriesIds: [2] })],
      hero: [],
      exhibitions: [],
    });
    expect(plain.lead?.id).toBe(10);
    expect(plain.name).toBe("江口秋");
    expect(plain.profile.askTitle).toBe("撮影のご依頼");
  });

  test("大きさの分からない写真は縦の 4:5 として置く", () => {
    const plain = buildVolumeBook({
      settings: {},
      series: [shelf(2, "kyoto", 0)],
      works: [],
      photos: [photo(10, { seriesIds: [2], width: null, height: null })],
      hero: [],
      exhibitions: [],
    });
    expect([plain.lead?.w, plain.lead?.h]).toEqual([2560, 3200]);
  });

  describe("住所から本のどこを開くか", () => {
    test("表紙・奥付・Film", () => {
      expect(volumeRoute("/", book.chapters)).toEqual({ view: "home", anchor: null });
      expect(volumeRoute("/info", book.chapters)).toEqual({ view: "home", anchor: "info" });
      expect(volumeRoute("/info/", book.chapters)).toEqual({ view: "home", anchor: "info" });
      expect(volumeRoute("/film", book.chapters)).toEqual({ view: "film" });
    });

    test("作品・仕事・展示は今までと同じ住所で開く", () => {
      const at = (path: string) => {
        const route = volumeRoute(path, book.chapters);
        return route?.view === "work" ? route.chapter.path : null;
      };
      expect(at("/series/kyoto")).toBe("/series/kyoto");
      expect(at("/work/rintaro")).toBe("/work/rintaro");
      expect(at("/exhibition/2026-nichigei")).toBe("/exhibition/2026-nichigei");
    });

    test("知らない作品・展示の住所に作品の名前・壊れた住所は、今までの形に任せる", () => {
      expect(volumeRoute("/series/nothing", book.chapters)).toBeNull();
      expect(volumeRoute("/exhibition/kyoto", book.chapters)).toBeNull();
      expect(volumeRoute("/series/%E0%A4%A", book.chapters)).toBeNull();
      expect(volumeRoute("/contact", book.chapters)).toBeNull();
    });

    test("新しい形で描く住所は、中身が届く前に決まる", () => {
      for (const path of ["/", "/info", "/film", "/series/a", "/work/b", "/exhibition/c", "/film/"])
        expect(isVolumePath(path)).toBe(true);
      for (const path of ["/contact", "/photo/12", "/series", "/admin", "/tokyo", "/series/a/b"])
        expect(isVolumePath(path)).toBe(false);
    });
  });
});
