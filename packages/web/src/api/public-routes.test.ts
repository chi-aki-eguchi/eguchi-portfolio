import { describe, expect, test } from "bun:test";
import {
  canonicalPortfolioKitPath,
  canonicalSpaRedirectUrl,
  htmlStatusForSpaPath,
  isKnownSpaPath,
  isSeriesDetailPath,
  normalizeSpaPathname,
  photoDetailId,
  isPhotoDetailPath,
  shouldRedirectEmptyWorkShelf,
} from "./public-routes";

describe("public SPA route status", () => {
  test("keeps known app routes as normal 200 HTML responses", () => {
    for (const path of [
      "/",
      "/gallery",
      "/series",
      "/about",
      "/profile",
      "/contact",
      "/privacy",
      "/privacy/en",
      "/terms",
      "/terms/en",
      "/en/about",
      "/en/contact",
      "/portfolio-kit",
      "/portfolio-kit/consult",
      "/portfolio-kit/guide",
      "/portfolio-kit/en",
      "/portfolio-kit/start",
      "/start",
      "/start/en",
      "/admin",
      "/admin/login",
      "/admin/pdf",
      "/admin/demo",
    ]) {
      expect(isKnownSpaPath(path)).toBe(true);
      expect(htmlStatusForSpaPath(path)).toBe(200);
    }
  });

  test("maps legacy service URLs to Portfolio Kit and keeps canonical paths", () => {
    expect(canonicalPortfolioKitPath("/service")).toBe("/portfolio-kit");
    expect(canonicalPortfolioKitPath("/service/start/")).toBe(
      "/portfolio-kit/start",
    );
    expect(canonicalPortfolioKitPath("/service/en")).toBe(
      "/portfolio-kit/en",
    );
    expect(canonicalPortfolioKitPath("/service/start/en")).toBe("/start/en");
    expect(canonicalPortfolioKitPath("/portfolio-kit/start/en")).toBe(
      "/start/en",
    );
    expect(canonicalPortfolioKitPath("/portfolio-kit")).toBe(
      "/portfolio-kit",
    );
    expect(canonicalPortfolioKitPath("/profile")).toBe("/about");
  });

  test("redirects only a confirmed-empty Work shelf", () => {
    expect(shouldRedirectEmptyWorkShelf("/work", false)).toBe(true);
    expect(shouldRedirectEmptyWorkShelf("/work/", false)).toBe(true);
    expect(shouldRedirectEmptyWorkShelf("/work", true)).toBe(false);
    // Unknown means the availability query failed; do not hide real work during
    // a transient DB problem.
    expect(shouldRedirectEmptyWorkShelf("/work", null)).toBe(false);
    expect(shouldRedirectEmptyWorkShelf("/series", false)).toBe(false);
  });

  test("series detail routes depend on whether the slug resolves", () => {
    expect(isSeriesDetailPath("/series/ishigakiisland")).toBe(true);
    expect(htmlStatusForSpaPath("/series/ishigakiisland", { seriesFound: true })).toBe(200);
    expect(htmlStatusForSpaPath("/series/zzz-not-exist", { seriesFound: false })).toBe(404);
  });

  test("normalizes trailing slashes for shared public URLs", () => {
    expect(normalizeSpaPathname("/gallery/")).toBe("/gallery");
    expect(isKnownSpaPath("/gallery/")).toBe(true);
    expect(htmlStatusForSpaPath("/gallery/")).toBe(200);
    expect(isKnownSpaPath("/portfolio-kit/guide/")).toBe(true);
    expect(htmlStatusForSpaPath("/portfolio-kit/guide/")).toBe(200);
    expect(isSeriesDetailPath("/series/ishigakiisland/")).toBe(true);
    expect(
      htmlStatusForSpaPath("/series/ishigakiisland/", { seriesFound: true }),
    ).toBe(200);
  });

  test("canonical trailing-slash redirects keep the public https origin", () => {
    expect(
      canonicalSpaRedirectUrl(
        "http://akieguchi.com/gallery/?utm_source=x",
        "https://akieguchi.com",
        "/gallery/",
      ),
    ).toBe("https://akieguchi.com/gallery?utm_source=x");
  });

  test("unknown extensionless paths still serve the SPA shell, but with 404 status", () => {
    expect(isKnownSpaPath("/unknown-test-path")).toBe(false);
    expect(htmlStatusForSpaPath("/unknown-test-path")).toBe(404);
  });
});

/**
 * **公開ページの経路が、いくつもの一覧に散っている。**
 *
 * `/work` を足したとき、`app.tsx` には入れたのに次の2つを忘れた:
 *   - `api/public-routes.ts` の `SPA_STATIC_PATHS` … これが**HTTPの status**
 *   - `api/ogp.ts` の `KNOWN_ROUTES` … これが**題名と robots**
 *
 * 結果、本番で `/work` は**画面が出るのに HTTP 404**、共有カードは
 * 「Not Found」、検索エンジンには `noindex` になっていた（2026-08-31 実測）。
 * **開発サーバは何でも 200 を返すので、手元で開いても気づけない。**
 *
 * 先読み表には同じ趣旨の見張りが既にあって、そちらは正しく落ちた。
 * ここでも同じ形で見張る——**一覧が3つあるなら、3つとも突き合わせる。**
 */
import { readFileSync } from "node:fs";

describe("app.tsx と各一覧の突き合わせ", () => {
  const read = (rel: string) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");
  const app = read("../web/app.tsx");

  /** 別名や販売導線を除いた「素の公開ページ」。動的な :slug も除く。 */
  const publicPaths = [...app.matchAll(/<Route path="([^"]+)">/g)]
    .map((m) => m[1]!)
    .filter(
      (p) =>
        !p.startsWith("/admin") &&
        !p.includes(":") &&
        !p.startsWith("/service") &&
        !p.startsWith("/start") &&
        !p.startsWith("/portfolio-kit"),
    );

  test("**公開ページを app.tsx へ足したら、SPA の経路一覧にも足す**（忘れると HTTP 404）", () => {
    // 新しい構成にだけ在る扉（/portrait など）は、その構成のサイトで 200 になること。
    // オーナー本人の案内（/tokyo）は、本人のサイトで 200 になること。FILM（/film）は、江口秋の版で 200 になること。
    const missing = publicPaths.filter(
      (p) =>
        htmlStatusForSpaPath(p, { developStructure: true, exhibitionFound: true, ownerSite: true, filmPage: true }) !==
        200,
    );
    expect(missing).toEqual([]);
  });

  test("FILM は、江口秋の版にだけ在る（ほかのサイトでは 404）", () => {
    expect(htmlStatusForSpaPath("/film", { filmPage: true })).toBe(200);
    expect(htmlStatusForSpaPath("/film/", { filmPage: true })).toBe(200);
    expect(htmlStatusForSpaPath("/film", {})).toBe(404);
    // 本人のサイトでも、版（新しい構成・見開き）が違えば無い。
    expect(htmlStatusForSpaPath("/film", { ownerSite: true, developStructure: true })).toBe(404);
    expect(htmlStatusForSpaPath("/film/1", { filmPage: true })).toBe(404);
  });

  test("ひとコマ東京は、公開中のロールのページだけが在る", () => {
    for (const path of ["/roll/01", "/f/ABC23456", "/f/abc23456"]) {
      expect(htmlStatusForSpaPath(path, { oneframeFound: true })).toBe(200);
      expect(htmlStatusForSpaPath(path, {})).toBe(404);
    }
    expect(htmlStatusForSpaPath("/roll/1", { oneframeFound: true })).toBe(404);
    expect(htmlStatusForSpaPath("/f/ABC230", { oneframeFound: true })).toBe(404);
  });

  test("東京の撮影プランは、オーナー本人のサイトにだけ在る（3言語とも）", () => {
    for (const path of ["/tokyo", "/tokyo/en", "/tokyo/ja", "/tokyo/"]) {
      expect(htmlStatusForSpaPath(path, { ownerSite: true })).toBe(200);
      expect(htmlStatusForSpaPath(path, {})).toBe(404);
    }
    expect(htmlStatusForSpaPath("/tokyo/zh", { ownerSite: true })).toBe(404);
  });

  test("展示の欄は、公開中の展示があるときだけ在る（一覧も、1件のページも）", () => {
    expect(htmlStatusForSpaPath("/exhibition", { exhibitionFound: true })).toBe(200);
    expect(htmlStatusForSpaPath("/exhibition", {})).toBe(404);
    expect(htmlStatusForSpaPath("/exhibition/2026-nichigei", { exhibitionFound: true })).toBe(200);
    expect(htmlStatusForSpaPath("/exhibition/nope", { exhibitionFound: false })).toBe(404);
    expect(htmlStatusForSpaPath("/exhibition/a/b", { exhibitionFound: true })).toBe(404);
  });

  test("**同じく OGP の既知経路にも足す**（忘れると題名が Not Found・noindex）", () => {
    const ogp = read("./ogp.ts");
    // KNOWN_ROUTES の中身だけを見る（他の場所の経路文字列と混ざらないように）
    const block = ogp.slice(
      ogp.indexOf("const KNOWN_ROUTES = ["),
      ogp.indexOf("]", ogp.indexOf("const KNOWN_ROUTES = [")),
    );
    const missing = publicPaths.filter((p) => !block.includes(`"${p}"`));
    expect(missing).toEqual([]);
  });

  test("棚の1本ぶんは、シリーズも Work も同じ扱い", () => {
    expect(isSeriesDetailPath("/series/x")).toBe(true);
    expect(isSeriesDetailPath("/work/x")).toBe(true);
    expect(htmlStatusForSpaPath("/work/x", { seriesFound: true })).toBe(200);
    expect(htmlStatusForSpaPath("/work/x", { seriesFound: false })).toBe(404);
    expect(isSeriesDetailPath("/work")).toBe(false);
  });
});

describe("seriesDetailRoute", () => {
  const { seriesDetailRoute } =
    require("./public-routes") as typeof import("./public-routes");

  test("棚と slug に割れる", () => {
    expect(seriesDetailRoute("/series/indigo")).toEqual({
      shelf: "series",
      slug: "indigo",
    });
    expect(seriesDetailRoute("/work/kyoto")).toEqual({
      shelf: "work",
      slug: "kyoto",
    });
  });

  test("末尾スラッシュを付けても同じに割れる", () => {
    expect(seriesDetailRoute("/work/kyoto/")).toEqual({
      shelf: "work",
      slug: "kyoto",
    });
  });

  test("詳細ページでない道は null", () => {
    expect(seriesDetailRoute("/work")).toBeNull();
    expect(seriesDetailRoute("/series")).toBeNull();
    expect(seriesDetailRoute("/gallery")).toBeNull();
    expect(seriesDetailRoute("/work/kyoto/extra")).toBeNull();
  });

  test("slug は復号前のまま返す（呼び出し側が decodeURIComponent する）", () => {
    expect(seriesDetailRoute("/series/%E4%BA%AC%E9%83%BD")?.slug).toBe(
      "%E4%BA%AC%E9%83%BD",
    );
  });
});

describe("canonicalHostRedirect", () => {
  const { canonicalHostRedirect } =
    require("./public-routes") as typeof import("./public-routes");

  test("www は基準URL（apex）へ寄せる。パスとクエリは保つ", () => {
    expect(
      canonicalHostRedirect(
        "https://www.akieguchi.com/series/indigoblue?x=1",
        "https://akieguchi.com",
      ),
    ).toBe("https://akieguchi.com/series/indigoblue?x=1");
  });

  test("基準URLが www なら、apex を www へ寄せる（向きは設定に従う）", () => {
    expect(
      canonicalHostRedirect("https://akieguchi.com/about", "https://www.akieguchi.com"),
    ).toBe("https://www.akieguchi.com/about");
  });

  test("既に基準のホストなら何もしない", () => {
    expect(
      canonicalHostRedirect("https://akieguchi.com/about", "https://akieguchi.com"),
    ).toBeNull();
  });

  test("基準URLが空なら何もしない（自分自身へのループを作らない）", () => {
    expect(canonicalHostRedirect("https://www.akieguchi.com/", "")).toBeNull();
    expect(canonicalHostRedirect("https://www.akieguchi.com/", undefined)).toBeNull();
  });

  test("**安全弁**: www の有無以外が違うホストへは飛ばさない", () => {
    // 打ち間違いや、別サイトの値が基準URLに入っていても、
    // 存在しないホストへ飛ばしてサイトを開けなくしない。
    expect(
      canonicalHostRedirect("https://akieguchi.com/", "https://example.com"),
    ).toBeNull();
    expect(
      canonicalHostRedirect("https://akieguchi.com/", "https://akieguchi.co"),
    ).toBeNull();
    expect(
      canonicalHostRedirect("https://akieguchi.com/", "https://www.other.com"),
    ).toBeNull();
  });

  test("壊れた基準URLでも例外にしない", () => {
    expect(canonicalHostRedirect("https://www.akieguchi.com/", "not a url")).toBeNull();
  });

  test("Railway の内部ホストなど、関係ないホストは素通しする", () => {
    expect(
      canonicalHostRedirect(
        "http://localhost:3000/healthz",
        "https://akieguchi.com",
      ),
    ).toBeNull();
  });
});

// 写真1枚ぶんの着地ページ。存在判定とURL形式をここで固定する。
describe("photoDetailId", () => {
  test("/photo/:id を id に割る", () => {
    expect(photoDetailId("/photo/1607")).toBe(1607);
    expect(photoDetailId("/photo/1607/")).toBe(1607);
    expect(isPhotoDetailPath("/photo/1")).toBe(true);
  });

  test("写真ページでないものは null", () => {
    for (const p of ["/photo", "/photos/1", "/photo/abc", "/gallery", "/photo/1/2"]) {
      expect(photoDetailId(p)).toBeNull();
    }
  });

  // 数字に見える文字列を無制限に受けると、存在しない巨大な id で
  // DBを引きにいくページが無限に増える。
  test("0 と、桁が異常な id は受けない", () => {
    expect(photoDetailId("/photo/0")).toBeNull();
    expect(photoDetailId("/photo/01")).toBeNull();
    expect(photoDetailId("/photo/0000000000000")).toBeNull();
    expect(photoDetailId("/photo/-1")).toBeNull();
  });

  test("実在しない写真は 404 のまま（無いものを 200 で返さない）", () => {
    expect(htmlStatusForSpaPath("/photo/1607", { photoFound: true })).toBe(200);
    expect(htmlStatusForSpaPath("/photo/1607", { photoFound: false })).toBe(404);
    expect(htmlStatusForSpaPath("/photo/1607")).toBe(404);
  });

  test("既知パスとして数え、SPA の 404 に落とさない", () => {
    expect(isKnownSpaPath("/photo/1607")).toBe(true);
  });

  test("新しい構成にだけ在る住所は、今までの構成のサイトでは 404 のまま", () => {
    for (const path of ["/portrait", "/life", "/info", "/portrait/"]) {
      expect(htmlStatusForSpaPath(path)).toBe(404);
      expect(htmlStatusForSpaPath(path, { developStructure: false })).toBe(404);
      expect(htmlStatusForSpaPath(path, { developStructure: true })).toBe(200);
    }
    // 今までの住所は、どちらの構成でも変わらない。
    for (const path of ["/", "/gallery", "/series", "/about", "/contact", "/en/contact"]) {
      expect(htmlStatusForSpaPath(path, { developStructure: true })).toBe(200);
      expect(htmlStatusForSpaPath(path, { developStructure: false })).toBe(200);
    }
    expect(htmlStatusForSpaPath("/nope", { developStructure: true })).toBe(404);
  });
});
