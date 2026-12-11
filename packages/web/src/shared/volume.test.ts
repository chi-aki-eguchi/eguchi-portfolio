import { describe, expect, test } from "bun:test";
import {
  askSubjects,
  buildVolumeBook,
  digitalYears,
  flowSteps,
  inquiryErrors,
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

  test("奥付の写真はプロフィールの写真。「写真を出さない」を選んでいれば出さない", () => {
    const portrait = (profileLayout?: string) =>
      buildVolumeBook({
        settings: { profilePhotoUrl: "/api/images/profile/me.jpg", ...(profileLayout ? { profileLayout } : {}) },
        series: [],
        works: [],
        photos: [],
        hero: [],
        exhibitions: [],
      }).profile.photo;
    expect(portrait()).toBe("/api/images/profile/me.jpg");
    expect(portrait("stack")).toBe("/api/images/profile/me.jpg");
    expect(portrait("quiet")).toBeNull();
    expect(book.profile.photo).toBeNull();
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
      for (const path of ["/", "/info", "/film", "/contact", "/contact/", "/series/a", "/work/b", "/exhibition/c", "/film/"])
        expect(isVolumePath(path)).toBe(true);
      for (const path of ["/photo/12", "/series", "/admin", "/tokyo", "/en/contact", "/series/a/b"])
        expect(isVolumePath(path)).toBe(false);
    });
  });
});

describe("撮影のご依頼", () => {
  const settings = {
    siteName: "江口秋",
    siteUrl: "https://akieguchi.com",
    homeCtaTitle: "撮影のご依頼",
    homeCtaText: "ポートレート撮影 60分 ¥10,000。",
    contactAreas: "東京・福岡を中心に。",
    contactFlow: "ご相談 → 日程と場所のすり合わせ → 撮影 → 1週間でデータ納品、という流れです。",
    contactIntro: "お気軽にご連絡ください。",
    contactNote: "2〜3日以内にお返事しています。",
    contactEnglishNote: "English inquiries welcome.",
    contactSubjectOptions: "Shooting,Press / Media,Collaboration,テンプレートについて,Other",
    contactSentMessage: "お送りいただきありがとうございます。",
    contactErrorMessage: "",
    formspreeUrl: "https://formspree.io/f/example",
    contactEmail: "hello@example.com",
  };
  const photos = [
    photo(10, { seriesIds: [2] }),
    photo(40, { seriesIds: [6], category: "portrait", width: 2000, height: 3000 }),
    photo(41, { seriesIds: [6], category: "portrait" }),
    photo(42, { category: "life" }),
  ];
  const series = [shelf(2, "kyoto", 0, { title: "京都" }), shelf(6, "sicf", 2, { title: "SICF" })];
  const works = [shelf(5, "rintaro", 1, { title: "Rintaro Otsuka", kind: "work", photoCount: 101, coverUrl: "/api/images/10.jpg" })];
  const plans = [
    { title: "ポートレート", price: "¥10,000", description: "", features: "撮影60分\nデータ20枚\n\n1週間で納品", note: "学生の方は半額です。" },
    { title: "", price: "", features: "名前の無い案" },
  ];
  const book = buildVolumeBook({ settings, series, works, photos, hero: [], exhibitions: [], plans });
  const ask = book.ask!;

  test("作例は Portrait と同じ写真（分類が人物の写真）。表紙は最初の1枚、代替文は写真の入っている作品の名前", () => {
    expect(ask.photos?.map((p) => p.id)).toEqual([40, 41]);
    expect(ask.cover?.id).toBe(40);
    expect(ask.count).toBe(2);
    expect(ask.cover?.alt).toContain("SICF");
    expect(ask.cover?.alt).not.toContain("撮影のご依頼");
  });

  test("管理画面で Portrait の写真を選んでいれば、その写真を選んだ順で", () => {
    const picked = buildVolumeBook({
      settings: { ...settings, developPortraitIds: "41,10" },
      series,
      works,
      photos,
      hero: [],
      exhibitions: [],
    });
    expect(picked.ask?.photos?.map((p) => p.id)).toEqual([41, 10]);
  });

  test("住所は /contact、題は設定の依頼の見出し。添え書きは料金の名前と値段", () => {
    expect(ask.kind).toBe("ask");
    expect(ask.path).toBe("/contact");
    expect(ask.title).toBe("撮影のご依頼");
    expect(ask.meta).toEqual(["ポートレート ¥10,000"]);
    expect(ask.plans).toEqual([
      { title: "ポートレート", price: "¥10,000", points: ["撮影60分", "データ20枚", "1週間で納品"], description: "", note: "学生の方は半額です。" },
    ]);
  });

  test("江口秋の版では、頭の文とよくある質問は撮影の相談の案内から。地域と流れは設定から", () => {
    expect(ask.text).toContain("プロフィール写真");
    expect(ask.faq).toHaveLength(3);
    expect(ask.areas).toBe("東京・福岡を中心に。");
    expect(ask.flow).toEqual(["ご相談", "日程と場所のすり合わせ", "撮影", "1週間でデータ納品"]);
    expect(ask.tokyo).toBe(true);
  });

  test("ほかの人のサイトでは、江口秋の案内を出さず、その人の文を使う", () => {
    const other = buildVolumeBook({
      settings: { ...settings, siteUrl: "https://someone.example" },
      series,
      works,
      photos,
      hero: [],
      exhibitions: [],
    }).ask!;
    expect(other.text).toBe("お気軽にご連絡ください。");
    expect(other.faq).toEqual([]);
    expect(other.tokyo).toBe(false);
  });

  test("依頼で撮った作品（仕事）を撮影の実例として並べる", () => {
    expect(ask.cases).toEqual([{ title: "Rintaro Otsuka", path: "/work/rintaro", count: 101 }]);
  });

  test("相談のフォーム：送り先は設定のまま、用件は撮影の相談だけを日本語で、送れなかったときの文は空なら控えの文", () => {
    expect(ask.form).toEqual({
      endpoint: "https://formspree.io/f/example",
      email: "hello@example.com",
      siteUrl: "https://akieguchi.com",
      subjects: ["撮影", "取材", "コラボレーション", "その他"],
      note: "2〜3日以内にお返事しています。",
      english: "English inquiries welcome.",
      sent: "お送りいただきありがとうございます。",
      error: "送信できませんでした。もう一度お試しください。",
    });
  });

  test("送り先が無ければフォームを出さない。送り先も依頼の文も無ければ章を作らない", () => {
    const noForm = buildVolumeBook({ settings: { ...settings, formspreeUrl: "" }, series, works, photos, hero: [], exhibitions: [] });
    expect(noForm.ask?.form).toBeNull();
    const none = buildVolumeBook({ settings: { siteName: "江口秋" }, series, works, photos, hero: [], exhibitions: [] });
    expect(none.ask).toBeNull();
  });

  test("奥付の依頼は一行だけ（地域と流れは依頼の頁へ移した）", () => {
    expect(book.profile.ask).toEqual(["ポートレート撮影 60分 ¥10,000。"]);
  });

  test("/contact は撮影のご依頼を開く。章が無いサイトと月々点検の相談は今までの形", () => {
    const at = volumeRoute("/contact", book.chapters, ask, "?work=rintaro");
    expect(at?.view === "work" ? at.chapter.path : null).toBe("/contact");
    expect(volumeRoute("/contact/", book.chapters, ask)?.view).toBe("work");
    expect(volumeRoute("/contact", book.chapters, null)).toBeNull();
    expect(volumeRoute("/contact", book.chapters, ask, "?inquiry=monthly-review")).toBeNull();
  });
});

describe("撮影のご依頼の部品", () => {
  test("流れは矢印で段に分け、最後の「という流れです」を外す", () => {
    expect(flowSteps("ご相談 → 撮影 → 納品、という流れです。")).toEqual(["ご相談", "撮影", "納品"]);
    expect(flowSteps("ご相談->撮影")).toEqual(["ご相談", "撮影"]);
    expect(flowSteps("ご相談のあと、撮影します。")).toEqual([]);
    expect(flowSteps("")).toEqual([]);
  });

  test("用件は撮影の相談だけ（制作と月々点検を外す）、英語の名前は日本語に", () => {
    expect(askSubjects("Shooting,Press / Media,Collaboration,テンプレートについて,Other")).toEqual([
      "撮影",
      "取材",
      "コラボレーション",
      "その他",
    ]);
    expect(askSubjects("撮影依頼,Portfolio Kit,月々点検について,撮影")).toEqual(["撮影"]);
    expect(askSubjects("")).toEqual(["撮影", "取材", "コラボレーション", "その他"]);
    expect(askSubjects("テンプレートについて")).toEqual(["撮影", "取材", "コラボレーション", "その他"]);
  });

  test("フォームの確かめは今までの Contact と同じ決まり", () => {
    const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });
    expect(inquiryErrors(form({ name: "秋", email: "a@b.jp", message: "相談です" }))).toEqual({});
    expect(inquiryErrors(form({ name: " ", email: "", message: "" }))).toEqual({
      name: "お名前を入力してください。",
      email: "メールアドレスを入力してください。",
      message: "ご相談の内容を入力してください。",
    });
    expect(inquiryErrors(form({ name: "秋", email: "a@b", message: "x" })).email).toBe("メールアドレスの形式をご確認ください。");
  });
});
