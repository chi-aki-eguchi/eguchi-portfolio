import { test, expect, type Page, type Route, type SmokeApi } from "./fixtures.ts";

/**
 * FILM（/film、shared/film.ts）。人工データの上で、設定と写真だけこの spec の中で差し替えて見る（保存はしない）。
 *
 * 1. 江口秋の版にだけ在る。ほかのサイト・ほかの版では「見つかりませんでした」
 * 2. 開くとコンタクトシートだけが出る（勝手に一枚を開かない）。フィルムの写真だけが、作品ごとに並ぶ
 * 3. パソコン：乗せたコマが大きく出て、外すと戻る。押すと決まり、赤丸がつく。矢印キーで送れる
 * 4. スマホ：コマを押すと一枚になる。「コンタクトシート」で戻ると、いま見ているコマに赤丸がある
 * 5. 地を白・黒で切り替えられる。帯（名前・目次）も同じ地になり、読み込み直しても残る
 */
const FIXTURE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsEtsAxsY2gi+hcEKLNXzWgQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQELgtzg3Fa6mxyjAAAAABJRU5ErkJggg==",
  "base64",
);
const SERIES_ID = 9_500_001;
const WORK_ID = 9_500_002;

const photo = (index: number, film: boolean, seriesId: number | null) => {
  const portrait = index % 2 === 1;
  return {
    id: 9_510_001 + index,
    filename: `film-fixture-${index}.png`,
    url: `/api/images/film-fixture/${index}.png`,
    thumbUrl: `/api/images/film-fixture/thumb-${index}.png`,
    mediumUrl: `/api/images/film-fixture/medium-${index}.png`,
    title: "",
    meta: "",
    description: "",
    category: "fixture-life",
    camera: film ? "FIXTURE 67" : "FIXTURE DIGITAL",
    lens: null,
    focalLength: null,
    fNumber: null,
    exposureTime: null,
    iso: null,
    filmType: film ? "フィルム" : "デジタル",
    shotAt: null,
    displaySize: "M",
    width: portrait ? 800 : 1000,
    height: portrait ? 1000 : 800,
    rotationDeg: 0,
    focalX: 50,
    focalY: 50,
    sortOrder: index,
    seriesId,
    seriesIds: seriesId === null ? [] : [seriesId],
    isPublished: true,
    fileHash: null,
    deletedAt: null,
    createdAt: null,
  };
};
// フィルムは10コマ：シリーズに5、仕事に3、どこにも入っていないのが2。デジタルの3枚は出ない。
const PHOTOS = [
  ...Array.from({ length: 5 }, (_, i) => photo(i, true, SERIES_ID)),
  photo(5, false, SERIES_ID),
  ...Array.from({ length: 3 }, (_, i) => photo(6 + i, true, WORK_ID)),
  photo(9, false, null),
  photo(10, true, null),
  photo(11, false, null),
  photo(12, true, null),
];
const FRAMES = 10;
const shelf = (id: number, title: string, kind: "series" | "work") => ({
  id,
  slug: `film-fixture-${kind}`,
  title,
  subtitle: "",
  statement: "",
  coverPhotoId: null,
  sortOrder: 1,
  isPublished: true,
  themeConfig: null,
  kind,
  coverUrl: "/api/images/film-fixture/0.png",
  coverRotationDeg: 0,
  coverFocalX: 50,
  coverFocalY: 50,
  photoCount: 5,
  shotAtFirst: null,
  shotAtLast: null,
});

async function install(page: Page, api: SmokeApi, patch: Record<string, string> = {}) {
  const base = (await (await api.get("/api/settings")).json()) as Record<string, string>;
  const json = (route: Route, value: unknown) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(value) });
  await page.route("**/api/images/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: FIXTURE_PNG }),
  );
  await page.route(
    (url) => url.pathname === "/api/settings",
    (route) =>
      json(route, {
        ...base,
        siteName: "検証用の写真家",
        siteUrl: "https://akieguchi.com",
        siteDesign: "develop",
        developTopStyle: "spread",
        exhibitionOnTop: "off",
        ...patch,
      }),
  );
  await page.route("**/api/photos**", (route) =>
    new URL(route.request().url()).pathname.endsWith("/availability")
      ? json(route, { total: PHOTOS.length, standalone: 4 })
      : json(route, { photos: PHOTOS }),
  );
  await page.route("**/api/series**", (route) =>
    json(
      route,
      new URL(route.request().url()).searchParams.get("kind") === "work"
        ? { series: [shelf(WORK_ID, "検証用の仕事", "work")] }
        : { series: [shelf(SERIES_ID, "検証用のシリーズ", "series")] },
    ),
  );
}

/** 開いて、シートが現れきるまで待つ。 */
async function openFilm(page: Page) {
  await page.goto("/film");
  await expect(page.locator(".fm")).toHaveClass(/fm--ready/, { timeout: 15_000 });
}
/** いま大きく出ている一枚の番号（「4 / 10」）。出ていなければ空。 */
const shownNumber = (page: Page) =>
  page.evaluate(() => {
    const top = [...document.querySelectorAll<HTMLElement>(".fm-slide")]
      .filter((el) => Number(getComputedStyle(el).opacity) > 0.5)
      .sort((a, b) => (Number(b.style.zIndex) || 0) - (Number(a.style.zIndex) || 0))[0];
    return top?.querySelector(".fm-cap")?.lastElementChild?.textContent ?? "";
  });
/** 赤丸が、そのコマの上にあるか。 */
const markedOn = (page: Page, index: number) =>
  page.evaluate((i) => {
    const mark = document.querySelector(".fm-mk");
    const tile = document.querySelectorAll(".fm-f")[i];
    if (!mark?.classList.contains("is-on") || !tile) return false;
    const m = mark.getBoundingClientRect();
    const t = tile.getBoundingClientRect();
    return (
      Math.abs(m.left + m.width / 2 - (t.left + t.width / 2)) < 3 &&
      Math.abs(m.top + m.height / 2 - (t.top + t.height / 2)) < 3
    );
  }, index);
const ground = (page: Page) =>
  page.evaluate(() => ({
    page: getComputedStyle(document.documentElement).backgroundColor,
    head: getComputedStyle(document.querySelector(".aki-head")!).backgroundColor,
  }));
const isDesk = (page: Page) => page.evaluate(() => document.querySelector(".fm")!.classList.contains("fm--desk"));

test("FILM › 江口秋の版にだけ在る。ほかのサイト・ほかの版では見つからない", async ({ page, api }) => {
  await install(page, api, { siteUrl: "https://someone-else.example" });
  await page.goto("/film");
  await expect(page.getByRole("heading", { name: "ページが見つかりませんでした" })).toBeVisible();
  await expect(page.locator(".fm")).toHaveCount(0);

  await page.unrouteAll({ behavior: "wait" });
  await install(page, api, { developTopStyle: "doors" });
  await page.goto("/film");
  await expect(page.getByRole("heading", { name: "ページが見つかりませんでした" })).toBeVisible();
});

test("FILM › 開くとコンタクトシートだけ。フィルムの写真が作品ごとに並び、選ぶと一枚になる", async ({ page, api }) => {
  await install(page, api);
  await openFilm(page);
  await expect(page).toHaveTitle(/^Film \| /);
  await expect(page.getByRole("heading", { level: 1, name: "Film" })).toHaveCount(1);

  // フィルムの写真だけが、作品の順（シリーズ、仕事、そのほか）で並ぶ。
  const tiles = page.locator(".fm-f");
  await expect(tiles).toHaveCount(FRAMES);
  expect(
    await page.locator(".fm-sec").evaluateAll((secs) =>
      secs.map((sec) => [sec.querySelector("h2 span")?.textContent, sec.querySelectorAll(".fm-f").length]),
    ),
  ).toEqual([
    ["検証用のシリーズ", 5],
    ["検証用の仕事", 3],
    ["そのほか", 2],
  ]);
  await expect(tiles.first()).toHaveAccessibleName(/検証用のシリーズ.*（1 \/ 10）を見る/);
  expect(
    await tiles.evaluateAll((els) => els.filter((el) => !(el.querySelector("img") as HTMLImageElement).naturalWidth).length),
    "コマの画像が届いていない",
  ).toBe(0);

  // 勝手には開かない：一枚も出ていない。赤丸も無い。
  await expect(page.locator(".fm-slide")).toHaveCount(0);
  await expect(page.locator(".fm-mk")).not.toHaveClass(/is-on/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  if (await isDesk(page)) {
    // シートは一画面に収まる（縦に送らない）。
    expect(
      await page.locator('[data-fm="sheetIn"]').evaluate((el) => el.scrollHeight - el.clientHeight),
    ).toBeLessThanOrEqual(2);
    // 乗せたコマが大きく出る。まだ決まっていない（赤丸は無い）。
    await tiles.nth(3).hover();
    await expect.poll(() => shownNumber(page)).toBe("4 / 10");
    await expect(page.locator('.fm-slide[aria-hidden="false"] img').last()).toHaveAttribute("alt", /検証用のシリーズ/);
    await expect(page.locator(".fm-mk")).not.toHaveClass(/is-on/);
    // シートから外すと、題に戻る。
    await page.mouse.move(200, 400);
    await expect.poll(() => shownNumber(page)).toBe("");
    // 押すと決まる。赤丸がそのコマにつき、外しても残る。
    await tiles.nth(3).click();
    await expect.poll(() => markedOn(page, 3)).toBe(true);
    await page.mouse.move(200, 400);
    await page.waitForTimeout(500);
    expect(await shownNumber(page)).toBe("4 / 10");
    await expect(page.locator('[data-fm="say"]')).toHaveText(/4 \/ 10/);
    // 矢印キーで次のコマへ。作品をまたぐ。
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => shownNumber(page)).toBe("6 / 10");
    await expect.poll(() => markedOn(page, 5)).toBe(true);
    await expect(page.locator(".fm-slide .fm-cap").last()).toContainText("検証用の仕事");
  } else {
    // スマホ：下のフィルムと写真は、まだ触れない（シートが入口）。
    await expect(page.locator('[data-fm="sheet"]')).toHaveClass(/is-on/);
    await tiles.nth(3).click();
    await expect(page.locator('[data-fm="sheet"]')).not.toHaveClass(/is-on/);
    await expect.poll(() => shownNumber(page)).toBe("4 / 10");
    // 下のフィルムは、同じコマが真ん中に来ている。
    expect(
      await page.evaluate(() => {
        const strip = document.querySelector('[data-fm="strip"]')!;
        const step = document.querySelector(".fm-fr")!.getBoundingClientRect().width;
        return Math.round(strip.scrollLeft / step);
      }),
    ).toBe(3);
    // 「コンタクトシート」で戻ると、いま見ているコマに赤丸がある。
    await page.locator('[data-fm="openSheet"]').click();
    await expect(page.locator('[data-fm="sheet"]')).toHaveClass(/is-on/);
    await expect.poll(() => markedOn(page, 3)).toBe(true);
    // 「もどる」で同じ一枚へ。
    await page.locator('[data-fm="closeSheet"]').click();
    await expect(page.locator('[data-fm="sheet"]')).not.toHaveClass(/is-on/);
    expect(await shownNumber(page)).toBe("4 / 10");
  }
});

test("FILM › 地を白・黒で切り替えられる。帯も同じ地になり、読み込み直しても残る", async ({ page, api }) => {
  await install(page, api);
  await openFilm(page);
  expect(await ground(page)).toEqual({ page: "rgb(250, 249, 246)", head: "rgb(250, 249, 246)" });
  // いま見えているほうの切り替え（スマホはシートの下、パソコンは右の列の下）。
  const black = page.locator('.fm-sbar [data-ground="black"]');
  await black.click();
  await expect(black).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => ground(page)).toEqual({ page: "rgb(11, 11, 10)", head: "rgb(11, 11, 10)" });
  // 黒い地の上で、文字は明るい色になる。
  expect(await page.locator(".fm-sec h2").first().evaluate((el) => getComputedStyle(el).color)).toBe("rgb(233, 230, 223)");

  await page.reload();
  await expect(page.locator(".fm")).toHaveClass(/fm--ready/, { timeout: 15_000 });
  await expect(page.locator(".fm")).toHaveClass(/fm--dark/);
  // 選んだコマは覚えない（また、シートから）。
  await expect(page.locator(".fm-slide")).toHaveCount(0);

  await page.locator('.fm-sbar [data-ground="paper"]').click();
  await expect.poll(() => ground(page)).toEqual({ page: "rgb(250, 249, 246)", head: "rgb(250, 249, 246)" });
  // ほかのページへ行くと、いつもの地に戻る。
  await page.locator('.fm-sbar [data-ground="black"]').click();
  await expect.poll(() => ground(page)).toEqual({ page: "rgb(11, 11, 10)", head: "rgb(11, 11, 10)" });
  await page.goto("/gallery");
  await expect(page.locator(".fm")).toHaveCount(0);
  await expect.poll(async () => (await ground(page)).page).toBe("rgb(250, 249, 246)");
});
