import { test, expect, type Page, type SmokeApi } from "./fixtures.ts";
import { BOOK_DESIGN_ENABLED } from "./site-design.ts";
import { loginAsAdmin, openSitePart } from "./helpers";

/**
 * 写真中心の管理画面（siteDesign = "book"、2026-09-26 作り直し）。
 *
 * - 最初に開くのは「写真」。すべての写真が主役で、シリーズに入っていない写真を
 *   左の列から絞り込める
 * - 右の欄のチェックで、1枚をほかの所属はそのままに別のシリーズへも入れられる
 * - 写真を左のシリーズへドラッグすると、そのシリーズに入る
 * - ドラッグでサイトの並びを変えられる
 * - シリーズの画面の「写真の一覧から加える」で、写真の一覧から選んで入れられる
 *
 * 書き込みはこの spec の中で受け止め（送られた中身を確かめる）、DB には書かない。
 */

type Captured = { url: string; body: unknown };

async function openStudio(page: Page, api: SmokeApi) {
  const writes: Captured[] = [];
  const settings = (await (await api.get("/api/settings")).json()) as Record<string, unknown>;
  await page.route("**/api/settings**", (route) =>
    route.request().method() !== "GET"
      ? route.fallback()
      : route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ...settings, siteDesign: "book" }),
        }),
  );
  await page.route(/\/api\/admin\/(series\/\d+\/photos(\/reorder)?|photos\/reorder|photos\/batch)$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    writes.push({ url: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await loginAsAdmin(page);
  await page.goto("/admin");
  await expect(page.locator(".st-workspace")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".st-tile").first()).toBeVisible();
  return writes;
}

test.describe("写真中心の管理画面", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, "PC 幅の操作（ドラッグ）を確かめる");

  test("最初は「写真」。シリーズに入っていない写真を絞り込める", async ({ page, api }) => {
    await openStudio(page, api);
    await expect(page.getByRole("button", { name: "写真", exact: true })).toHaveAttribute("aria-current", "page");
    const loose = page.locator(".st-side__item", { hasText: "シリーズに入っていない" });
    const count = Number(await loose.locator(".st-side__count").textContent());
    await loose.click();
    await expect(page.locator(".st-toolbar__title h2")).toHaveText("シリーズに入っていない写真");
    await expect(page.locator(".st-tile")).toHaveCount(count);
    // 人工データ: 7001〜7009 のうちゴミ箱以外で、どのシリーズにも入っていない写真
    await expect(page.locator('.st-tile[data-photo-id="7101"]')).toHaveCount(0);
    await expect(page.locator('.st-tile[data-photo-id="7001"]')).toHaveCount(1);
  });

  test("右の欄のチェックで、ほかの所属はそのままに別のシリーズへも入れる", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    await page.locator('.st-tile[data-photo-id="7101"]').click();
    const checks = page.locator(".st-inspector .st-check", { hasText: "港の光" });
    await expect(checks.locator("input")).toBeChecked();
    await page.locator(".st-inspector .st-check", { hasText: "写真のない組" }).locator("input").click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({ url: "/api/admin/series/503/photos", body: { add: [7101] } });
    await expect(page.locator(".st-toast")).toContainText("に入れました");
  });

  test("写真を左のシリーズへドラッグすると、そのシリーズに入る", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    await page
      .locator('.st-tile[data-photo-id="7001"]')
      .dragTo(page.locator(".st-side__item", { hasText: "港の光" }));
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({ url: "/api/admin/series/501/photos", body: { add: [7001] } });
  });

  test("ドラッグでサイトの並びを変える", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    const tiles = page.locator(".st-tile");
    const ids = await tiles.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-photo-id"))));
    await tiles.nth(0).dragTo(tiles.nth(3), { targetPosition: { x: 4, y: 20 } });
    await expect.poll(() => writes.length).toBe(1);
    const body = writes[0]!.body as { ids: number[]; expectedIds: number[] };
    expect(writes[0]!.url).toBe("/api/admin/photos/reorder");
    // 先頭の写真が、4枚目の前（3番目）へ
    expect(body.ids.slice(0, 4)).toEqual([ids[1], ids[2], ids[0], ids[3]]);
    expect(body.expectedIds.slice(0, 4)).toEqual(ids.slice(0, 4));
  });

  test("シリーズの画面で、写真の一覧から選んで加える", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "港の光" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("港の光");
    // 加える入口は2つ（パソコンから取り込む／写真の一覧から加える、2026-09-30）。
    await page.getByRole("button", { name: "写真の一覧から加える" }).click();
    const dialog = page.locator("dialog.st-dialog[open]");
    await expect(dialog).toBeVisible();
    await dialog.locator('.st-tile[data-photo-id="7001"]').click();
    await dialog.locator('.st-tile[data-photo-id="7004"]').click();
    await dialog.getByRole("button", { name: "2枚を加える" }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]!.url).toBe("/api/admin/series/501/photos");
    expect((writes[0]!.body as { add: number[] }).add.sort()).toEqual([7001, 7004]);
  });

  // 2026-10-01: シリーズの画面で「パソコンから取り込む」に登録済みの写真を選ぶと、以前は
  // 「すでに登録されています」と出るだけで、そのシリーズには入らなかった。
  test("シリーズの画面から登録済みの写真を取り込むと、そのシリーズに入る", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    await page.route("**/api/admin/upload", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ duplicate: true, photoId: 7001 }) }),
    );
    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "写真のない組" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("写真のない組");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "パソコンから取り込む" }).click();
    await (await chooser).setFiles({ name: "already.jpg", mimeType: "image/jpeg", buffer: Buffer.from("already") });
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toEqual({ url: "/api/admin/series/503/photos", body: { add: [7001] } });
    await expect(page.locator(".st-toast")).toContainText("登録済みの1枚をこのシリーズに入れました");
  });

  // 2026-12-09: 以前は全部を送り終えてから、まとめてシリーズへ入れていた。枚数が多いとそのあいだ
  // 数分、写真が「どこにも入っていない公開の写真」として Gallery に出て、途中で止まると出たままになった。
  // いまは登録の要求に取り込み先を添え、サーバーが登録と同時にそのシリーズへ入れる。
  test("シリーズの画面から取り込む写真は、登録の要求に取り込み先のシリーズを添える", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    const newIds: Record<string, number> = { "a.jpg": 9101, "b.jpg": 9102 };
    const registered: { filename: string; seriesId?: unknown }[] = [];
    await page.route("**/api/admin/upload", (route) => {
      const name = decodeURIComponent(route.request().headers()["x-upload-filename"] ?? "");
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ url: `photos/${name}`, width: 3, height: 2, fileHash: `hash-${name}` }),
      });
    });
    await page.route("**/api/admin/photos", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const body = route.request().postDataJSON() as { filename: string; seriesId?: unknown };
      registered.push({ filename: body.filename, seriesId: body.seriesId });
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ photo: { id: newIds[body.filename] } }),
      });
    });
    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "写真のない組" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("写真のない組");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "パソコンから取り込む" }).click();
    await (await chooser).setFiles(
      Object.keys(newIds).map((name) => ({ name, mimeType: "image/jpeg", buffer: Buffer.from(name) })),
    );
    await expect(page.locator(".st-toast")).toContainText("2枚を加えました");
    expect(registered.map((r) => r.filename).sort()).toEqual(["a.jpg", "b.jpg"]);
    expect(registered.every((r) => r.seriesId === 503)).toBe(true);
    // 最後の1回は、登録済みだった写真のため（新しい写真はもう入っているので何も起きない）。
    expect(writes).toHaveLength(1);
    expect(writes[0]!.url).toBe("/api/admin/series/503/photos");
    expect((writes[0]!.body as { add: number[] }).add.sort()).toEqual([9101, 9102]);
  });

  test("シリーズへ入れる処理が済まなかったときは、そのことと直し方を知らせる", async ({ page, api }) => {
    await openStudio(page, api);
    await page.route("**/api/admin/upload", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ duplicate: true, photoId: 7001 }) }),
    );
    // このテストだけ、シリーズへ入れる書き込みを失敗させる（あとから足した経路が先に当たる）。
    await page.route(/\/api\/admin\/series\/\d+\/photos$/, (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "smoke" }) })
        : route.fallback(),
    );
    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "写真のない組" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("写真のない組");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "パソコンから取り込む" }).click();
    await (await chooser).setFiles({ name: "already.jpg", mimeType: "image/jpeg", buffer: Buffer.from("already") });
    await expect(page.locator(".st-toast")).toContainText("このシリーズへ入れる処理が最後まで済みませんでした");
  });

  // 2026-12-10: 窓を狭めると（1920px の画面で半分にした 960px など）、上の入口の字が「写／真」「シリー／ズ」と
  // 縦に折れ、「その他」が帯の外へ出ていた。シリーズの画面では、右の欄が横に開く幅（1200px）で
  // 道具が折り返さず、「大きさ」が左へ画面の外に出ていた。
  test("窓を狭めても、上の入口の字は折れず、シリーズの道具は切れない", async ({ page, api }) => {
    await openStudio(page, api);
    await page.setViewportSize({ width: 960, height: 900 });
    const bar = page.locator(".admin-book__bar");
    const lines = await bar.locator(".admin-book__tab:visible, .admin-book__menu:visible").evaluateAll((els) =>
      els.map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const tops = Array.from(range.getClientRects())
          .filter((r) => r.width > 0)
          .map((r) => Math.round(r.top / 6));
        return `${(el.textContent ?? "").trim()}:${new Set(tops).size}`;
      }),
    );
    expect(lines, "入口と「その他」の字の行数").toEqual(["写真:1", "シリーズ:1", "サイト:1", "言葉:1", "その他:1"]);
    const menu = (await bar.locator(".admin-book__menu").boundingBox())!;
    expect(menu.x + menu.width, "「その他」の右端").toBeLessThanOrEqual(960);

    await page.setViewportSize({ width: 1200, height: 800 });
    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "港の光" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("港の光");
    await page.locator(".st-workspace--series .st-tile").first().click();
    await expect(page.locator(".st-inspector")).toBeVisible();
    const main = (await page.locator(".st-main").boundingBox())!;
    const size = (await page.locator(".st-toolbar__actions .st-seg").boundingBox())!;
    expect(size.x, "「大きさ」の左端").toBeGreaterThanOrEqual(main.x);
  });

  test("サイト › シリーズの中の並びに、この構成で使わない設定を書く", async ({ page, api }) => {
    test.skip(!BOOK_DESIGN_ENABLED, "写真中心の骨格だけの一言（2026-09-30 に骨格を止めた）");
    await openStudio(page, api);
    await page.getByRole("navigation", { name: "管理画面の入口" }).getByRole("button", { name: "サイト" }).click();
    // サイトの画面（2026-09-29〜）: Gallery の「並び順」を開く。
    await openSitePart(page, "order", { page: "gallery" });
    const note = page.locator(".admin-book-unused");
    await expect(note).toBeVisible();
    await expect(note).toContainText("Gallery にはいつもすべての公開写真");
    await openSitePart(page, "theme", { mode: "look" });
    await expect(page.locator('[data-settings-section="theme"]')).toBeVisible();
    await expect(note).toHaveCount(0);
  });
});

// 2026-10-01: スマホで「まとめて選ぶ」と、1枚押すたびに画面の7割を覆う欄が開き、
// 2枚目を押せなかった。選んでいる間は下の1行（N枚を選んでいます・操作する）にたたむ。
test.describe("写真中心の管理画面（スマホ）", () => {
  test.skip(({ viewport }) => (viewport?.width ?? 9999) > 760, "スマホ幅の欄のたたみ方を確かめる");

  test("まとめて選ぶ間は欄が下の1行にたたまれ、続けて写真を押せる", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    await page.getByRole("button", { name: "まとめて選ぶ" }).click();
    const tiles = page.locator(".st-tile");
    await tiles.nth(1).click();
    const inspector = page.locator(".st-inspector");
    await expect(inspector).toHaveAttribute("data-collapsed", "true");
    await expect(inspector.locator(".st-inspector__count")).toHaveText("1枚を選んでいます");
    // 欄に隠れずに、2枚目・3枚目を押せる
    await tiles.nth(2).click({ timeout: 5000 });
    await tiles.nth(3).click({ timeout: 5000 });
    await expect(inspector.locator(".st-inspector__count")).toHaveText("3枚を選んでいます");
    const box = await inspector.boundingBox();
    expect(box!.height, "たたんだ欄は1行ぶん").toBeLessThan(100);
    // 「操作する」で広げると、まとめての操作が出る
    await inspector.getByRole("button", { name: "操作する" }).click();
    await expect(inspector).not.toHaveAttribute("data-collapsed");
    await expect(inspector.getByRole("button", { name: "ゴミ箱へ" })).toBeVisible();
    expect(writes).toEqual([]);
  });

  // 2026-12-10: 道具の行を折り返さない形にしていたので、あとから入った探す欄が左へ画面の外に出て
  // 使えず（390px で左端が -99px、見えるのは 21px）、シリーズの画面では「大きさ」「まとめて選ぶ」が切れていた。
  // シリーズの画面は設定の欄が先に並び、写真は1画面半ほど下だった。
  test("探す欄と道具が画面の中に収まり、シリーズの画面は写真から始まる", async ({ page, api }) => {
    await openStudio(page, api);
    const { width, height } = page.viewportSize()!;
    const inside = async (selector: string, name: string) => {
      const box = (await page.locator(selector).boundingBox())!;
      expect(box.x, `${name}の左端`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name}の右端`).toBeLessThanOrEqual(width + 0.5);
      return box;
    };
    expect((await inside(".st-toolbar .st-search", "探す欄")).width, "探す欄の幅").toBeGreaterThan(200);
    await inside(".st-toolbar__actions .st-seg", "大きさ");
    await inside(".st-toolbar__actions .st-button:not(.st-button--primary)", "まとめて選ぶ");
    await inside(".st-toolbar__actions .st-button--primary", "写真を加える");

    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "港の光" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("港の光");
    await inside(".st-toolbar__actions .st-seg", "大きさ");
    await inside(".st-toolbar__actions .st-button", "まとめて選ぶ");
    await inside(".st-toolbar__add .st-button:not(.st-button--primary)", "パソコンから取り込む");
    await inside(".st-toolbar__add .st-button--primary", "写真の一覧から加える");
    // 副題・言葉・ページの見せ方はたたんであり、最初の写真が1画面めに見えている。
    await expect(page.getByRole("button", { name: /^言葉と設定/ })).toHaveAttribute("aria-expanded", "false");
    const first = (await page.locator(".st-workspace--series .st-tile").first().boundingBox())!;
    expect(first.y, "最初の写真の上端").toBeLessThan(height - 56);
  });
});

// 2026-10-02: 並べ替えはドラッグだけで、スマホでは「詳しい道具」の従来の一覧へ行くしかなく、
// PC でも遠くへ動かすには引きずったまま長くスクロールする必要があった。右の欄のボタンで動かす。
test.describe("右の欄の並びのボタン（ドラッグの代わり）", () => {
  test("先頭へで、サイトの並びを変える（スマホでも）", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    const tiles = page.locator(".st-tile");
    const ids = await tiles.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-photo-id"))));
    await tiles.nth(4).click();
    const inspector = page.locator(".st-inspector");
    // スマホの一覧は見えている所だけ描くので、全体の枚数は画面の数から取らない。
    await expect(inspector.locator(".st-order__pos")).toHaveText(/^5番目 \/ \d+枚$/);
    await inspector.locator(".st-order").getByRole("button", { name: "先頭へ", exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]!.url).toBe("/api/admin/photos/reorder");
    const body = writes[0]!.body as { ids: number[]; expectedIds: number[] };
    expect(body.ids.slice(0, 5)).toEqual([ids[4], ids[0], ids[1], ids[2], ids[3]]);
    expect(body.expectedIds.slice(0, 5)).toEqual(ids.slice(0, 5));
  });

  test("シリーズの画面では、1つ前へでシリーズの中の並びを変える", async ({ page, api }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1000, "シリーズの画面の開き方は PC 幅で確かめる");
    const writes = await openStudio(page, api);
    await page.getByRole("button", { name: "シリーズ", exact: true }).click();
    await page.locator(".st-side__item--series", { hasText: "港の光" }).click();
    await expect(page.locator(".st-title-input")).toHaveValue("港の光");
    const tiles = page.locator(".st-workspace--series .st-tile");
    const inSeries = await tiles.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-photo-id"))));
    await tiles.nth(1).click();
    const inspector = page.locator(".st-inspector");
    await expect(inspector.locator(".st-section__title", { hasText: "シリーズの中の並び" })).toBeVisible();
    await expect(inspector.locator(".st-order__pos")).toHaveText(`2番目 / ${inSeries.length}枚`);
    await inspector.locator(".st-order").getByRole("button", { name: "1つ前へ", exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]!.url).toBe("/api/admin/series/501/photos/reorder");
    const order = (writes[0]!.body as { ids: number[] }).ids;
    expect(order.indexOf(inSeries[1]!)).toBeLessThan(order.indexOf(inSeries[0]!));
  });
});

// 2026-10-02: 右の欄を開いたまま隣の写真へ移れなかった（閉じて押し直す。スマホでは欄が
// 画面の大半を覆う）。「‹ 前・次 ›」と、PC では ←→ で移る。
// 2026-10-05: 大きさ・幅・絞り込みが変わって写真が別の段へ移ると、タイルごと作り直されて
// いた（段ごとの入れ子の中でしか key が効かない）。作り直された画像は一度空になり、大きさを
// 変えたときは新しい大きさの画像が届くまで空のままだった。右の欄の写真は高さが決まって
// おらず、届いた瞬間に下の欄を押し下げていた。
test.describe("一覧の写真は作り直されず、右の欄は場所を先に取る", () => {
  test("大きさを変えても、写真は同じ要素のまま", async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "PC幅で確かめる");
    await openStudio(page, api);
    const tiles = page.locator(".st-tile");
    const count = await tiles.count();
    await tiles.evaluateAll((els) =>
      els.forEach((el) => {
        (el as HTMLElement).dataset.sameTile = "yes";
      }),
    );
    await page.getByRole("button", { name: "大", exact: true }).click();
    await expect
      .poll(() => tiles.first().evaluate((el) => el.getBoundingClientRect().height))
      .toBeGreaterThan(200);
    // 画面に残っている写真は、どれも作り直されていない（印が残っている）。
    const kept = await tiles.evaluateAll(
      (els) => els.filter((el) => (el as HTMLElement).dataset.sameTile === "yes").length,
    );
    expect(kept).toBe(Math.min(count, await tiles.count()));
    expect(kept).toBeGreaterThan(3);
  });

  test("右の欄が開いた同じ描画で、一覧は新しい幅に組み直されている", async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "右の欄が横に並ぶPC幅で確かめる");
    await openStudio(page, api);
    // 押した直後（次のコマを待たない）に、どのタイルも一覧の幅からはみ出していないこと。
    // 以前は幅の変化を次のコマで受け取っていたので、最初の1コマは右端が欄の下に切れていた。
    const overflow = await page.evaluate(() => {
      document.querySelector<HTMLElement>(".st-tile")!.click();
      const grid = document.querySelector<HTMLElement>(".st-grid")!;
      const right = Math.max(
        ...[...grid.querySelectorAll<HTMLElement>(".st-tile")].map(
          (el) => el.offsetLeft + el.offsetWidth,
        ),
      );
      return right - grid.clientWidth;
    });
    await expect(page.locator(".st-inspector .st-preview__img")).toBeVisible();
    expect(overflow, "右の欄を開いた最初の描画で、一覧が前の幅のまま").toBeLessThanOrEqual(1);
  });

  test("右の欄の写真は、届く前から高さを持つ", async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "PC幅で確かめる");
    await openStudio(page, api);
    // 大きい画像は届かせない。それでも枠の高さが取れていること。
    await page.route("**/*", (route) =>
      /medium|w=1200/.test(route.request().url()) ? new Promise(() => {}) : route.fallback(),
    );
    await page.locator(".st-tile").nth(1).click();
    const preview = page.locator(".st-preview__img");
    await expect(preview).toBeVisible();
    const box = await preview.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { height: el.getBoundingClientRect().height, underlay: cs.backgroundImage };
    });
    expect(box.height, "届く前の枠に高さが無い").toBeGreaterThan(80);
    expect(box.underlay, "下に敷く小さい画像が無い").toContain("url(");
  });
});

test.describe("右の欄の「前・次」", () => {
  test("開いたまま隣の写真へ移り、端では押せない", async ({ page, api }) => {
    const writes = await openStudio(page, api);
    const tiles = page.locator(".st-tile");
    const ids = await tiles.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-photo-id"))));
    await tiles.nth(0).click();
    const inspector = page.locator(".st-inspector");
    const prev = inspector.getByRole("button", { name: "前の写真" });
    const next = inspector.getByRole("button", { name: "次の写真" });
    await expect(prev).toBeDisabled();
    await next.click();
    await expect(page.locator(`.st-tile[data-photo-id="${ids[1]}"]`)).toHaveAttribute("data-selected", "true");
    await expect(page.locator(".st-tile[data-selected]")).toHaveCount(1);
    if ((page.viewportSize()?.width ?? 0) >= 1000) {
      await page.keyboard.press("ArrowRight");
      await expect(page.locator(`.st-tile[data-photo-id="${ids[2]}"]`)).toHaveAttribute("data-selected", "true");
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator(`.st-tile[data-photo-id="${ids[1]}"]`)).toHaveAttribute("data-selected", "true");
    }
    await prev.click();
    await expect(prev).toBeDisabled();
    expect(writes).toEqual([]);
  });
});
