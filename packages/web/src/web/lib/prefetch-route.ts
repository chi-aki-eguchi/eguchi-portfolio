import type { QueryClient } from "@tanstack/react-query";
import { api, jsonOrThrow } from "./api";
import { fetchSeriesDetail, seriesDetailQueryKey } from "../hooks/useSeriesDetail";

type PrefetchOptions = { akiEdition?: boolean; noteEnabled?: boolean };

export function prefetchHandlers(qc: QueryClient, href: string, options?: PrefetchOptions) {
  const start = () => prefetchRoute(qc, href, options);
  return { onMouseEnter: start, onFocus: start, onTouchStart: start };
}

/**
 * **移動先の中身を、指が触れた時点で取りに行く。**
 *
 * 先読みは「最初に開いたページ」にしか無かった（`main.tsx`）。サイトの中を
 * 移動したときは、着いてから取りに行く。実測（2026-08-30 / TOP→Gallery）では
 * 移り変わりの 325ms のあと、**1秒以上「見出しだけ」の画面**が続いていた。
 * 移り終わった先が骨組みでは、どれだけ丁寧に移り変わっても安っぽく見える。
 *
 * ホバー・フォーカス・指が触れた瞬間に温めておくと、押して 250ms 経つころには
 * 届いていることが多い。**移り変わりの終わりが、骨組みではなく写真になる。**
 *
 * 取りこぼしても何も起きない（失敗は握りつぶす）。本番の取得は各ページの
 * `useQuery` が改めて面倒を見る。
 *
 * `jsonOrThrow` を必ず通す。**素の `.json()` にすると、APIが500を返したときに
 * `{error: "..."}` がそのままキャッシュに乗り**、ページはそれを正常なデータと
 * して読んで「写真がありません」と出す（`main.tsx` に同じ事故の記録がある）。
 */
export function prefetchRoute(qc: QueryClient, href: string, options: PrefetchOptions = {}): void {
  // /info#request や /info?work=…#request も同じページ。外部の URL は対象外。
  const path = href.split(/[?#]/, 1)[0]!;
  const warm = (
    queryKey: unknown[],
    request: () => Promise<Parameters<typeof jsonOrThrow>[0]>,
    staleTime?: number,
  ) => {
    void qc
      .prefetchQuery({
        queryKey,
        queryFn: async () => jsonOrThrow(await request()),
        ...(staleTime === undefined ? {} : { staleTime }),
      })
      .catch(() => {});
  };

  const photos = () => warm(["photos"], () => api.photos.$get());
  const series = () => warm(["series"], () => api.series.$get());
  const works = () =>
    warm(["works"], () => api.series.$get({ query: { kind: "work" } }));

  if (path === "/") {
    if (!options.akiEdition) warm(["hero-photos"], () => api["hero-photos"].$get());
    photos();
    series();
    return;
  }
  if (path === "/gallery") {
    photos();
    series();
    // 江口秋の Gallery は作品の一覧を使い、分類は使わない。
    if (options.akiEdition) works();
    else warm(["categories"], () => api.categories.$get(), 5 * 60_000);
    return;
  }
  if (path === "/portrait" || path === "/life" || path === "/works") {
    photos();
    return;
  }
  if (path === "/info") {
    warm(["pricing"], () => api.pricing.$get());
    if (options.noteEnabled)
      warm(["note-posts"], () => api["note-posts"].$get(), 10 * 60_000);
    return;
  }
  if (path === "/series") {
    series();
    return;
  }
  if (path === "/work") {
    works();
    return;
  }
  const detail = path.match(/^\/(series|work)\/([^/]+)$/);
  if (detail) {
    // seriesHref は日本語を符号化し、wouter は decodeURI した値をページに渡す。
    // 同じ作品を「港」と「%E6%B8%AF」の2つの鍵で取り直さない。
    let slug: string;
    try {
      slug = decodeURI(detail[2]!);
    } catch {
      return;
    }
    if (detail[1] === "work") works();
    else series();
    // 本文と同じ鍵・取得処理。失敗を空の作品として残さない。
    void qc.prefetchQuery({
      queryKey: seriesDetailQueryKey(slug),
      queryFn: () => fetchSeriesDetail(slug),
    });
    return;
  }
  if (path === "/profile" || path === "/about" || path === "/en/about") {
    warm(["note-posts"], () => api["note-posts"].$get(), 10 * 60_000);
    return;
  }
}
