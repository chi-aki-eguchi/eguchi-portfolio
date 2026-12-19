import { test, expect, type Locator, type Page, type SmokeApi } from "./fixtures.ts";

// 通常のナビと江口秋の「目次」は別の部品。トップは既に写真一覧を持つので、
// Gallery だけは一覧をまだ読んでいない作品のページから確かめる。
async function ownerSite(page: Page, api: SmokeApi, slug = "prefetch-test") {
  const settings = await (await api.get("/api/settings")).json();
  const { photos } = await (await api.get("/api/photos")).json();
  const series = {
    id: 71, slug, title: "作品の先読み", photoCount: 1,
    kind: "series", coverPhotoId: photos[0].id, coverUrl: photos[0].url,
  };
  const photo = { ...photos[0], seriesId: series.id, seriesIds: [series.id] };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/settings", route => route.fulfill({ json: {
    ...settings, siteUrl: "https://akieguchi.com", siteDesign: "develop",
    developTopStyle: "spread", exhibitionOnTop: "off", noteEnabled: "off",
  } }));
  await page.route("**/api/photos", route => route.fulfill({ json: { photos: [photo] } }));
  await page.route(url => url.pathname === "/api/series", route => route.fulfill({
    json: { series: new URL(route.request().url()).searchParams.has("kind") ? [] : [series] },
  }));
  await page.route(url => url.pathname === "/api/series/" + encodeURIComponent(slug), route =>
    route.fulfill({ json: { series, photos: [photo] } }));
  const requests: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) requests.push(path);
  });
  return requests;
}

async function checkBeforeClick(
  page: Page, requests: string[], endpoint: string,
  link: Locator, action: () => Promise<void>, destination: Locator,
) {
  const before = page.url();
  const count = () => requests.filter(path => path === endpoint).length;
  await expect(link).toBeVisible();
  expect(count()).toBe(0);
  await action();
  await expect.poll(count, { message: endpoint + " を開く前に1回" }).toBe(1);
  expect(page.url()).toBe(before);
  await link.click();
  await expect(destination).toBeVisible();
  expect(count(), "移動先で取り直さない").toBe(1);
}

test("江口秋の先読み › 目次でGalleryに指を置いてから開く", async ({ page, api }) => {
  const requests = await ownerSite(page, api);
  await page.goto("/series/prefetch-test");
  await expect(page.locator(".aki-project h1")).toBeVisible();
  await page.getByRole("button", { name: "目次を開く" }).click();
  const link = page.locator('#aki-menu a[href="/gallery"]');
  await checkBeforeClick(page, requests, "/api/photos", link,
    () => link.dispatchEvent("touchstart"), page.locator(".aki-gallery [data-photo-tile]").first());
  expect(requests).not.toContain("/api/categories");
});

test("江口秋の先読み › 表紙にポインターを置いてから作品を開く", async ({ page, api }) => {
  const slug = "港-2026";
  const requests = await ownerSite(page, api, slug);
  await page.goto("/");
  const path = "/series/" + encodeURIComponent(slug);
  const cover = page.locator(`.aki-work__link[href="${path}"]`);
  await checkBeforeClick(page, requests, "/api" + path, cover,
    () => cover.hover(), page.locator(".aki-project h1"));
});

test("江口秋の先読み › 目次で撮影依頼にフォーカスしてから開く", async ({ page, api }) => {
  const requests = await ownerSite(page, api);
  await page.goto("/");
  await page.getByRole("button", { name: "目次を開く" }).click();
  const link = page.locator('#aki-menu a[href="/info#request"]');
  await checkBeforeClick(page, requests, "/api/pricing", link,
    () => link.focus(), page.locator(".dv-info[aria-busy=false]"));
  await expect(page).toHaveURL(/\/info#request$/);
  expect(requests).not.toContain("/api/note-posts");
});

test("江口秋の先読み › 表紙は表示する形式だけを読み、予備のJPEGを重ねて取らない", async ({ page, api }) => {
  await ownerSite(page, api);
  const covers: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/2026-stilllife/smoke.jpg")) covers.push(url.href);
  });
  await page.goto("/");
  const lead = page.locator(".aki-work__plate img").first();
  await expect(lead).toHaveAttribute("loading", "eager");
  const selected = await lead.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    return img.currentSrc;
  });
  expect(covers).toEqual([selected]);
  await expect(page.locator(".aki-walk img").first()).toHaveAttribute("loading", "lazy");
});
