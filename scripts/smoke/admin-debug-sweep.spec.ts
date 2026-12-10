import { test, expect } from "./fixtures.ts";
import { ADMIN_TABS, chooseSettingsSection, gotoAdminTab, loginAsAdmin } from "./helpers";

const OLD_DARK_COLORS = [
  "rgb(17, 17, 17)",
  "rgb(26, 26, 26)",
  "rgb(32, 32, 32)",
  "rgb(44, 44, 44)",
  "rgb(56, 56, 56)",
] as const;

function isLocalRequest(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

test.describe("admin — 全体デバッグスイープ", () => {
  test("全タブでconsole error・ローカル通信失敗・旧暗色パネルがない", async ({
    page,
  }) => {
    const runtimeProblems: string[] = [];
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (/fonts\.(googleapis|gstatic)\.com/.test(text)) return;
      runtimeProblems.push(`console: ${text}`);
    });
    page.on("pageerror", (error) => {
      runtimeProblems.push(`pageerror: ${error.message}`);
    });
    page.on("requestfailed", (request) => {
      if (!isLocalRequest(request.url())) return;
      // Tab changes cancel in-flight reads; WebKit uses a different spelling.
      if (["net::ERR_ABORTED", "cancelled", "canceled"].includes(request.failure()?.errorText ?? "")) return;
      runtimeProblems.push(
        `requestfailed: ${request.method()} ${request.url()} ${
          request.failure()?.errorText ?? ""
        }`,
      );
    });

    await loginAsAdmin(page);

    for (const tab of ADMIN_TABS) {
      await gotoAdminTab(page, tab);
      await expect(page.locator(".admin-atelier")).toBeVisible();

      const adminShell = await page.locator(".admin-atelier").evaluate((el) => {
        const root = getComputedStyle(document.documentElement);
        const style = getComputedStyle(el);
        return {
          siteBackground: root.getPropertyValue("--background").trim(),
          adminPaper: style.getPropertyValue("--admin-paper").trim(),
          sidebarFont: getComputedStyle(
            document.querySelector(".admin-book__tab") ?? el,
          ).fontFamily,
        };
      });
      // **色は公開サイトと同期する**（2026-08-17 オーナー判断。同日以前の
      // 「独立させる」方針は撤回された）。同期の中身は単体テスト
      // `admin-theme-contrast.test.ts` が見張る。ここが見るのは、実ブラウザで
      // 解決した結果が「オーナーが色を選んでいないときの既定」になっていること。
      // 本番の設定は themeBg / themeText とも空なので、明暗それぞれの既定が出る。
      // 正本は `admin.tsx` の `ATELIER_PAPER` で、`styles.css` 側は控え。
      expect(["#f7f5f1", "#121212"]).toContain(
        adminShell.adminPaper.toLowerCase(),
      );
      // 「公開サイトの書体でないこと」を否定形で書かない。オーナーが偶然
      // 同じ書体を選ぶと誤検知する。admin 自身の書体が出ていることを直接見る。
      // 2026-12-10 三回目から、上の帯は管理画面だけの本の書体（admin-book.css の
      // "Aki Admin Latin" と明朝）。公開サイトの "Aki Latin" とは別の名前にしてある。
      expect(adminShell.sidebarFont).toContain("Aki Admin Latin");

      const title = page.locator(".admin-page-header__title").first();
      if ((await title.count()) > 0) {
        const titleFont = await title.evaluate(
          (el) => getComputedStyle(el).fontFamily,
        );
        // 見出しも同じ本の書体（admin-book.css が管理画面の根で --admin-font-title を差し替える）。
        expect(titleFont).toContain("Aki Admin Latin");
      }

      if (tab === "settings") {
        await chooseSettingsSection(page, "theme");
        const themeBg = await page
          .locator('[data-admin-setting="themeBg-color"]')
          .evaluate((el) => (el as HTMLInputElement).value);
        const themeBgPlaceholder = await page
          .locator('[data-admin-setting="themeBg-text"]')
          .getAttribute("placeholder");
        expect(themeBg.toLowerCase()).toBe(
          adminShell.siteBackground.toLowerCase(),
        );
        expect(themeBgPlaceholder?.toLowerCase()).toBe(
          adminShell.siteBackground.toLowerCase(),
        );
      }

      const oldDarkOffenders = await page.evaluate(
        ({ tabName, oldColors }) => {
          const oldColorSet = new Set(oldColors);
          const isVisible = (el: Element): el is HTMLElement => {
            if (!(el instanceof HTMLElement)) return false;
            const rect = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return (
              rect.width > 0 &&
              rect.height > 0 &&
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              Number(style.opacity) > 0.01
            );
          };
          const describe = (el: HTMLElement) => {
            const cls = el.className
              ? String(el.className).replace(/\s+/g, ".").slice(0, 120)
              : "";
            const text = el.textContent
              ?.trim()
              .replace(/\s+/g, " ")
              .slice(0, 40);
            return `${tabName}: <${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}>${text ? ` "${text}"` : ""}`;
          };
          const adminInk = getComputedStyle(
            document.querySelector(".admin-atelier")!,
          ).color;
          const offenders: string[] = [];
          for (const el of Array.from(
            document.querySelectorAll(".admin-content *"),
          )) {
            if (!isVisible(el)) continue;
            if (el.closest("iframe")) continue;
            const style = getComputedStyle(el);
            const checks = [
              ["background", style.backgroundColor],
              [
                "border-top",
                style.borderTopStyle !== "none" &&
                Number.parseFloat(style.borderTopWidth) > 0
                  ? style.borderTopColor
                  : "",
              ],
              [
                "border-right",
                style.borderRightStyle !== "none" &&
                Number.parseFloat(style.borderRightWidth) > 0
                  ? style.borderRightColor
                  : "",
              ],
              [
                "border-bottom",
                style.borderBottomStyle !== "none" &&
                Number.parseFloat(style.borderBottomWidth) > 0
                  ? style.borderBottomColor
                  : "",
              ],
              [
                "border-left",
                style.borderLeftStyle !== "none" &&
                Number.parseFloat(style.borderLeftWidth) > 0
                  ? style.borderLeftColor
                  : "",
              ],
            ] as const;
            for (const [prop, value] of checks) {
              if (
                value === adminInk &&
                (el.tagName === "BUTTON" || el.closest("button,a"))
              ) {
                continue;
              }
              if (oldColorSet.has(value)) {
                offenders.push(`${prop} ${value} ${describe(el)}`);
                break;
              }
            }
            if (offenders.length >= 12) break;
          }
          return offenders;
        },
        { tabName: tab, oldColors: OLD_DARK_COLORS },
      );
      expect(oldDarkOffenders).toEqual([]);
    }

    expect(runtimeProblems).toEqual([]);
  });

  test("Libraryの仮想グリッドとサイトプレビューが安定した寸法・紙色を使う", async ({
    page,
  }, testInfo) => {
    await loginAsAdmin(page);
    await gotoAdminTab(page, "gallery");

    const grid = page.locator("[data-virtualized]").first();
    await expect(grid).toBeVisible();
    await page.waitForFunction(() => {
      const el = document.querySelector("[data-rendered-count]");
      return Number(el?.getAttribute("data-rendered-count") ?? "0") > 0;
    });

    const gridMetrics = await grid.evaluate((el) => {
      // セルは photo.id キーで絶対配置される（密度変更で <img> を作り直さない
      // ため）ので、行間の3pxはCSSの row-gap ではなく各セルの top/left に
      // 織り込まれている。同じ行(同じtop)で隣り合う2セルの実測 left の差から
      // 幅ぶんを引いて確認する。
      const cells = [...el.querySelectorAll<HTMLElement>(".admin-contact-cell")];
      const rows = new Map<number, HTMLElement[]>();
      for (const cell of cells) {
        const top = Math.round(cell.getBoundingClientRect().top);
        (rows.get(top) ?? rows.set(top, []).get(top)!).push(cell);
      }
      const firstRow = [...rows.values()][0] ?? [];
      let measuredGap: number | null = null;
      if (firstRow.length >= 2) {
        const [a, b] = firstRow;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const [left, right] = ra.left < rb.left ? [ra, rb] : [rb, ra];
        measuredGap = Math.round((right.left - left.right) * 10) / 10;
      }
      return {
        isVirtualized: el.getAttribute("data-virtualized") === "true",
        renderedCount: Number(el.getAttribute("data-rendered-count") ?? "0"),
        measuredGap,
      };
    });
    test.skip(
      !gridMetrics.isVirtualized,
      "実データ数が少なく、この環境ではLibrary仮想化が動いていない",
    );
    // Threshold tracks admin:thumbSize's default (larger thumbs → fewer
    // columns → smaller renderedCount) — margin below the real measured
    // value at 220px, not an exact pixel-perfect count.
    if (testInfo.project.name === "desktop")
      expect(gridMetrics.renderedCount).toBeGreaterThan(40);
    else expect(gridMetrics.renderedCount).toBeGreaterThanOrEqual(10);
    if (gridMetrics.measuredGap !== null)
      expect(gridMetrics.measuredGap).toBeCloseTo(3, 0);

    await page.getByRole("button", { name: "サイトで確認" }).click();
    const shell = page.locator("[data-admin-preview-shell]");
    const stage = page.locator("[data-admin-preview-stage]");
    await expect(shell).toBeVisible();
    await expect(stage).toBeVisible();

    const colors = await shell.evaluate((el) => {
      const shellStyle = getComputedStyle(el);
      const stageStyle = getComputedStyle(
        document.querySelector("[data-admin-preview-stage]")!,
      );
      return {
        shellBackground: shellStyle.backgroundColor,
        stageBackground: stageStyle.backgroundColor,
        paper: getComputedStyle(el).getPropertyValue("--admin-paper").trim(),
      };
    });
    expect(colors.shellBackground).not.toBe("rgb(17, 17, 17)");
    expect(colors.stageBackground).not.toBe("rgb(17, 17, 17)");
    expect(colors.paper).not.toBe("");
  });
});
