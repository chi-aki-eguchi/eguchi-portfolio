import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, jsonOrThrow } from "../lib/api";
import { loadPhotos } from "../lib/early-photos";
import { sortPhotosBySetting } from "../lib/photo-sort";
import { startFilm, type FilmViewFrame } from "../components/film/film-controller";
import { FILM_OTHER_SECTION, FILM_TITLE, filmFrames } from "../../shared/film";
import { photoAltText } from "../../shared/photo-alt";
import "../components/film/film.css";

/** 地の色（白・黒）の切り替え。押したときの動きは film-controller.ts が受ける。 */
function GroundSwitch() {
  return (
    <fieldset className="fm-pair fm-ground" aria-label="地の色">
      <button type="button" data-ground="paper" aria-pressed="true">
        白
      </button>
      <button type="button" data-ground="black" aria-pressed="false">
        黒
      </button>
    </fieldset>
  );
}

/**
 * FILM（/film、2026-12-09）。フィルムで撮った公開写真を、コンタクトシートと大きな一枚で見る。
 *
 * 開くとコンタクトシートだけが現れる。コマを選ぶと、それが大きな一枚になる。
 * スマホは下にフィルムが通り、送ると次のコマへ溶ける。パソコンは右にシートが残り、乗せたコマが一枚に出る。
 * 赤丸は、いま見ているコマの印。地は白・黒を切り替えられる。
 *
 * 並びは作品ごと（shared/film.ts の filmFrames）。フィルムの日付は複写した日なので、年では分けない。
 * ここは骨組みだけを描く。コマ・一枚・動きは components/film/film-controller.ts。
 */
export default function FilmPage() {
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
  // 作品の名前が届く前に始めると、届いたときに並びが替わる。そろってから始める（名前が読めなければ、区切りなしで出す）。
  const settled = !!photosQ.data && !seriesQ.isPending && !worksQ.isPending;
  const photographer = settingsQ.data?.siteName;

  const frames = useMemo<FilmViewFrame[]>(() => {
    if (!settled || !photosQ.data) return [];
    // 作品の順は Works の頁と同じ（シリーズ、そのあと仕事）。作品の中は、管理画面で並べた順。
    const shelves = [...(seriesQ.data?.series ?? []), ...(worksQ.data?.series ?? [])].map((shelf) => ({
      id: shelf.id,
      title: shelf.title,
    }));
    return filmFrames(sortPhotosBySetting(photosQ.data.photos, "manual"), shelves).map(
      ({ photo, aspect, section }) => ({
        id: photo.id,
        aspect,
        section,
        url: photo.url,
        thumbUrl: photo.thumbUrl,
        mediumUrl: photo.mediumUrl,
        rotationDeg: photo.rotationDeg,
        alt: photoAltText(photo, {
          photographerName: photographer,
          seriesName: section === FILM_OTHER_SECTION ? undefined : section,
        }),
        meta: (photo.camera ?? "").trim(),
      }),
    );
  }, [settled, photosQ.data, seriesQ.data, worksQ.data, photographer]);

  // 中身が同じなら、取り寄せ直しても始め直さない（選んだコマがそのまま残る）。
  const signature = useMemo(
    () =>
      frames
        .map((f) => [f.id, f.section, f.aspect.toFixed(4), f.url, f.thumbUrl, f.mediumUrl, f.alt, f.meta].join("\u001f"))
        .join("\u001e"),
    [frames],
  );
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rootRef.current || !signature) return;
    return startFilm(rootRef.current, framesRef.current);
  }, [signature]);

  const failed = photosQ.isError && !photosQ.data;
  if (failed || !settled || frames.length === 0) {
    return (
      <div className="fm">
        <h1 className="fm-sr">{FILM_TITLE}</h1>
        <p className="fm-title" aria-hidden="true">
          {FILM_TITLE}
        </p>
        {failed ? (
          <div className="fm-note" role="alert">
            <p>写真を読み込めませんでした。</p>
            <button type="button" onClick={() => void photosQ.refetch()} disabled={photosQ.isFetching}>
              もう一度読み込む
            </button>
          </div>
        ) : settled ? (
          <p className="fm-note">フィルムの写真は、まだありません。</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fm" ref={rootRef}>
      <h1 className="fm-sr">{FILM_TITLE}</h1>
      <p className="fm-title" aria-hidden="true">
        {FILM_TITLE}
      </p>
      <p className="fm-sr" aria-live="polite" data-fm="say" />
      <div className="fm-stage" data-fm="stage">
        <div className="fm-lead" aria-hidden="true">
          <p className="fm-lead-t">{FILM_TITLE}</p>
          <p className="fm-lead-s" data-fm="leadSub" />
          <p className="fm-lead-h">コマにマウスを乗せると、ここに大きく出ます。押すと決まります。</p>
        </div>
      </div>
      {/* 写真の上の、見えない送り面。指で払うためのもので、キーボードでは止まらない（送りは矢印キー）。 */}
      <div className="fm-pager" data-fm="pager" aria-hidden="true" tabIndex={-1} />
      <section className="fm-film" data-fm="film" aria-label="フィルム">
        {/* キーボードで止まるのは「いま見ているコマ」だけ（film-controller.ts の rove）。左右の矢印キーで送る。 */}
        <div className="fm-strip" data-fm="strip">
          <div className="fm-track" data-fm="track" />
        </div>
        <span className="fm-gate" aria-hidden="true" />
        <div className="fm-bar">
          <button type="button" data-fm="openSheet">
            <svg viewBox="0 0 13 9" aria-hidden="true">
              <rect width="3" height="3.5" />
              <rect x="5" width="3" height="3.5" />
              <rect x="10" width="3" height="3.5" />
              <rect y="5.5" width="3" height="3.5" />
              <rect x="5" y="5.5" width="3" height="3.5" />
              <rect x="10" y="5.5" width="3" height="3.5" />
            </svg>
            コンタクトシート
          </button>
          <GroundSwitch />
        </div>
      </section>
      <section className="fm-sheet" data-fm="sheet" aria-label="コンタクトシート">
        <div className="fm-sheet-in" data-fm="sheetIn">
          <div className="fm-sheet-body" data-fm="sheetBody" />
        </div>
        <div className="fm-sbar">
          <GroundSwitch />
          <button type="button" className="fm-close" data-fm="closeSheet" hidden>
            もどる
          </button>
        </div>
      </section>
      <img className="fm-fly" data-fm="fly" alt="" />
    </div>
  );
}
