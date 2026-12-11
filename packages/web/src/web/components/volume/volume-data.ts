import type { QueryClient } from "@tanstack/react-query";
import { api, jsonOrThrow } from "../../lib/api";
import { loadPhotos } from "../../lib/early-photos";

/**
 * 「一冊の写真集」を組むのに要る中身（公開サイトと同じ API・同じキャッシュの鍵）。
 * pages/volume.tsx が読み、VolumeGate がログインの確かめと同時に先に頼む（2026-12-11 の見直し：
 * 本の部品が届いてから頼み始めていたので、表紙が出るまでに 0.4 秒ほど余計に待っていた）。
 */
export const volumeQueries = {
  settings: { queryKey: ["settings"], queryFn: async () => jsonOrThrow(await api.settings.$get()) },
  photos: { queryKey: ["photos"], queryFn: loadPhotos },
  series: { queryKey: ["series"], queryFn: async () => jsonOrThrow(await api.series.$get()) },
  works: {
    queryKey: ["works"],
    queryFn: async () => jsonOrThrow(await api.series.$get({ query: { kind: "work" } })),
  },
  hero: { queryKey: ["hero-photos"], queryFn: async () => jsonOrThrow(await api["hero-photos"].$get()) },
  // 撮影のご依頼の料金（今までの Contact と同じ鍵）。
  pricing: { queryKey: ["pricing"], queryFn: async () => jsonOrThrow(await api.pricing.$get()) },
};

/** まだ手元に無い中身を先に頼む（届いている・頼んでいる途中のものは頼み直さない）。 */
export function prefetchVolume(client: QueryClient): void {
  const q = volumeQueries;
  void client.prefetchQuery(q.settings);
  void client.prefetchQuery(q.photos);
  void client.prefetchQuery(q.series);
  void client.prefetchQuery(q.works);
  void client.prefetchQuery(q.hero);
  void client.prefetchQuery(q.pricing);
}
