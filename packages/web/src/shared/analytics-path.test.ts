import { describe, expect, test } from "bun:test";
import {
  analyticsPagePath,
  analyticsRoutePath,
  isAnalyticsDynamicPath,
  isAnalyticsPublicPath,
} from "./analytics-path";

describe("analytics route path handling", () => {
  test("normalizes query and hash in route path", () => {
    expect(analyticsRoutePath("/portfolio-kit/guide?utm=blog#top")).toBe(
      "/portfolio-kit/guide",
    );
    expect(analyticsPagePath("/photo/123?view=full")).toBe("/photo/:id");
    // ひとコマ東京の番号札は、灯す権利そのもの。計測へ送らない。
    expect(analyticsPagePath("/f/ABC23456")).toBe("/f/:serial");
  });

  test("keeps dynamic SPA routes in dynamic mode", () => {
    expect(isAnalyticsDynamicPath("/series/winter"))
      .toBe(true);
    expect(isAnalyticsDynamicPath("/work/studio"))
      .toBe(true);
    expect(isAnalyticsDynamicPath("/portfolio-kit/guide"))
      .toBe(false);
  });

  test("ひとコマ東京：ラインナップは動く道として数え、QR の先は数えない", () => {
    expect(isAnalyticsDynamicPath("/roll/01")).toBe(true);
    expect(isAnalyticsPublicPath("/roll/01")).toBe(true);
    expect(isAnalyticsPublicPath("/roll/1")).toBe(false);
    expect(isAnalyticsDynamicPath("/f/ABC23456")).toBe(false);
    expect(isAnalyticsPublicPath("/f/ABC23456")).toBe(false);
  });

  test("recognizes public routes with guide for analytics", () => {
    expect(isAnalyticsPublicPath("/portfolio-kit/guide")).toBe(true);
    expect(isAnalyticsPublicPath("/portfolio-kit/consult")).toBe(true);
    expect(isAnalyticsPublicPath("/admin/demo")).toBe(false);
  });
});
