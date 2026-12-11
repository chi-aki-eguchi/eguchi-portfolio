import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { api, jsonOrThrow } from "../lib/api";
import { loadPhotos } from "../lib/early-photos";
import { sortPhotosBySetting } from "../lib/photo-sort";
import { fetchSeriesDetail, seriesDetailQueryKey } from "../hooks/useSeriesDetail";
import { usePageTitle } from "../hooks/usePageTitle";
import { sendAnalyticsEvent } from "../lib/analytics";
import { exhibitionEntryPhotos, publicExhibitions } from "../../shared/exhibitions";
import {
  buildVolumeBook,
  volumePhoto,
  volumeRoute,
  type VolumeChapter,
  type VolumePhoto,
  type VolumeSourcePhoto,
} from "../../shared/volume";
import {
  startVolume,
  volumeLargeUrl,
  volumeLeadLongEdge,
  type VolumeController,
} from "../components/volume/volume-controller";
import "../components/volume/volume.css";

/** 中身が届くまでの紙。controller が始まると、同じ箱が本になる（.vo）。 */
const PAPER: CSSProperties = { position: "fixed", inset: 0, zIndex: 10, background: "#faf9f6" };

/**
 * 新しい形「一冊の写真集」の下書き（shared/volume.ts）。管理画面にログインしている人が `?design=volume` で
 * 開いたときだけ、VolumeGate がここを描く。中身は公開サイトと同じ API から組む。
 *
 * ここは中身を揃えて箱を渡すだけ。本の画面と動きは components/volume/volume-controller.ts。
 * 住所が変わったら route() で本の中を開き直す（表紙は開いたまま、作品・Film を重ねる）。
 * 知らない作品の住所なら、今までの形（children、「見つかりませんでした」）に任せる。
 */
export default function VolumePage({ path, children }: { path: string; children: ReactNode }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const settingsQ = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  const photosQ = useQuery({ queryKey: ["photos"], queryFn: loadPhotos });
  const seriesQ = useQuery({ queryKey: ["series"], queryFn: async () => jsonOrThrow(await api.series.$get()) });
  const worksQ = useQuery({
    queryKey: ["works"],
    queryFn: async () => jsonOrThrow(await api.series.$get({ query: { kind: "work" } })),
  });
  const heroQ = useQuery({
    queryKey: ["hero-photos"],
    queryFn: async () => jsonOrThrow(await api["hero-photos"].$get()),
  });
  // 撮影のご依頼の料金（今までの Contact と同じ鍵）。読めなくても本は開く（料金の段を出さないだけ）。
  const pricingQ = useQuery({
    queryKey: ["pricing"],
    queryFn: async () => jsonOrThrow(await api.pricing.$get()),
  });
  const search = useSearch();

  // 表紙の写真は、ほかの中身を待たずに読み始める（届いたら本の表紙と同じ住所で使われる）。
  const heroFirst = (heroQ.data?.heroPhotos?.[0] ?? null) as VolumeSourcePhoto | null;
  useEffect(() => {
    if (!heroFirst) return;
    const lead = volumePhoto(heroFirst);
    const im = new Image();
    im.decoding = "async";
    im.src = volumeLargeUrl(lead, volumeLeadLongEdge(lead));
  }, [heroFirst]);

  const settled =
    !!settingsQ.data &&
    !!photosQ.data &&
    !seriesQ.isPending &&
    !worksQ.isPending &&
    !heroQ.isPending &&
    !pricingQ.isPending;
  const failed =
    (settingsQ.isError && !settingsQ.data) ||
    (photosQ.isError && !photosQ.data) ||
    (seriesQ.isError && !seriesQ.data);

  const book = useMemo(() => {
    if (!settled || !settingsQ.data || !photosQ.data) return null;
    const settings = settingsQ.data as Record<string, unknown>;
    const photos = sortPhotosBySetting(photosQ.data.photos, "manual") as unknown as VolumeSourcePhoto[];
    const exhibitions = publicExhibitions(settingsQ.data, window.location.hostname).map((entry) => ({
      slug: entry.slug,
      title: entry.title,
      dates: entry.dates,
      text: entry.text,
      photos: exhibitionEntryPhotos(entry, photos) as VolumeSourcePhoto[],
    }));
    return buildVolumeBook({
      settings,
      series: seriesQ.data?.series ?? [],
      works: worksQ.data?.series ?? [],
      photos,
      hero: (heroQ.data?.heroPhotos ?? []) as VolumeSourcePhoto[],
      exhibitions,
      plans: pricingQ.data?.plans ?? [],
    });
  }, [settled, settingsQ.data, photosQ.data, seriesQ.data, worksQ.data, heroQ.data, pricingQ.data]);

  // 中身が同じなら、取り寄せ直しても始め直さない（読んでいる場所がそのまま残る）。
  const signature = useMemo(() => (book ? JSON.stringify(book) : ""), [book]);
  const route = book ? volumeRoute(path, book.chapters, book.ask, search ? `?${search}` : "") : null;
  // 知らない住所へ移ったら本を片付け（今までの形のページが動くように）、戻ったら開き直す。
  const routeKnown = !!route;
  usePageTitle(
    route?.view === "work"
      ? route.chapter.title
      : route?.view === "film"
        ? "Film"
        : route?.view === "home" && route.anchor === "info"
          ? "Info"
          : undefined,
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<VolumeController | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  const bookRef = useRef(book);
  bookRef.current = book;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const node = rootRef.current;
    const current = bookRef.current;
    if (!node || !current) return;
    const photographerName = current.name;
    const photosOf = async (chapter: VolumeChapter): Promise<VolumePhoto[]> => {
      if (chapter.photos) return chapter.photos;
      const detail = await queryClient.fetchQuery({
        queryKey: seriesDetailQueryKey(chapter.slug),
        queryFn: () => fetchSeriesDetail(chapter.slug),
        staleTime: 60_000,
      });
      if (!detail) throw new Error("not found");
      return detail.photos.map((photo) =>
        volumePhoto(photo as VolumeSourcePhoto, { photographerName, seriesName: chapter.title }),
      );
    };
    const controller = startVolume(
      node,
      current,
      {
        navigate: (to, options) =>
          navigateRef.current(to, { replace: !!options?.replace, state: options?.state ?? null }),
        photosOf,
        // 相談のフォーム：今までの Contact（web/pages/contact.tsx）と同じく、送り先へそのまま送る。
        sendInquiry: async (endpoint, body) => {
          const res = await fetch(endpoint, { method: "POST", headers: { Accept: "application/json" }, body });
          return res.ok;
        },
        track: (name) => {
          try {
            sendAnalyticsEvent(name, { language: "ja" });
          } catch {
            // 計測が止まっていても、相談は止めない。
          }
        },
      },
      pathRef.current,
    );
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [signature, queryClient, routeKnown]);

  useEffect(() => {
    controllerRef.current?.route(path);
  }, [path]);

  if (book && !route) return <>{children}</>;
  return (
    <div ref={rootRef} style={PAPER}>
      {failed && !book ? (
        <div style={{ padding: "30vh 24px 0", textAlign: "center", color: "#2a2a28", fontFamily: "serif" }} role="alert">
          <p>写真を読み込めませんでした。</p>
          <button
            type="button"
            style={{ marginTop: 12, borderBottom: "1px solid currentColor", background: "none" }}
            onClick={() => {
              void settingsQ.refetch();
              void photosQ.refetch();
              void seriesQ.refetch();
              void worksQ.refetch();
            }}
          >
            もう一度読み込む
          </button>
        </div>
      ) : null}
    </div>
  );
}
