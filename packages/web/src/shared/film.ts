/**
 * FILM のページ（/film、2026-12-09）。フィルムで撮った公開写真を、コンタクトシートと
 * 大きな一枚で見る。API・サーバー・画面が同じ決まりを読む。
 *
 * 試しに置いている段階（オーナー「これ1回本番に実装してみるか？」）。目次・サイトマップ・
 * 検索には出していない。出すと決まったら `FILM_LISTED` を true にし、目次（AkiFrame）と
 * サイトマップ（server.ts）へ足す。
 */
import { developTopStyle, isDevelopDesignValue } from "./develop-structure";
import { imageUrlWithParams, orientedDimensions } from "./image-url";
import { isServiceOwnerSite } from "./service-visibility";

export const FILM_PATH = "/film";
/** `<title>` の先頭と、ページの見出し。 */
export const FILM_TITLE = "Film";
/** 目次・サイトマップ・検索に出すか。試しのあいだは出さない。 */
export const FILM_LISTED: boolean = false;

export function isFilmPath(pathname: string): boolean {
  return pathname === FILM_PATH;
}

/**
 * FILM のページが在るサイトか。江口秋の版（新しい構成・見開きのトップ・本人のサイト）にだけ在る。
 * 画面の枠（AkiFrame）と同じ条件（components/develop/aki-edition.ts の usesAkiEdition）。
 * ほかのサイトでは「見つかりませんでした」（サーバーも 404）。
 */
export function filmPageAvailable(
  settings:
    | { siteDesign?: string | null; developTopStyle?: string | null; siteUrl?: string | null }
    | null
    | undefined,
  host?: string,
): boolean {
  return (
    !!settings &&
    isDevelopDesignValue(settings.siteDesign) &&
    developTopStyle(settings.developTopStyle) === "spread" &&
    isServiceOwnerSite(settings.siteUrl ?? undefined, host)
  );
}

export type FilmSourcePhoto = {
  id: number;
  filmType?: string | null;
  width?: number | null;
  height?: number | null;
  rotationDeg?: number | null;
  seriesId?: number | null;
  seriesIds?: readonly number[] | null;
};

/** 作品（シリーズ・仕事）。シートの区切りの名前になる。 */
export type FilmShelf = { id: number; title: string };

export type FilmFrame<T> = {
  photo: T;
  /** 横 ÷ 縦（回した写真は、回したあとの向き）。 */
  aspect: number;
  /** シートの区切りの名前。 */
  section: string;
};

/** どの作品にも入っていないコマの区切り。 */
export const FILM_OTHER_SECTION = "そのほか";
/** 大きさの分からない写真は、35mm の形として置く。 */
const FALLBACK_ASPECT = 1.5;

export function isFilmPhoto(photo: { filmType?: string | null }): boolean {
  return (photo.filmType ?? "").trim() === "フィルム";
}

/**
 * フィルムのコマを、シートに置く順に並べる。
 *
 * 作品ごとにまとめる。作品の順は渡された棚の順、作品の中は渡された写真の順のまま。
 * 2つ以上の作品に入っているコマは、棚の順で最初の作品に1回だけ出す。
 * どの作品にも入っていないコマは、最後に「そのほか」。非公開の作品にだけ入っているコマも
 * 「そのほか」に出る（Gallery には出ない — shared/gallery-shelf.ts。試しのあいだ、FILM にだけ
 * 出したい写真は、非公開の作品にまとめておける）。
 *
 * 日付では分けない。フィルムの `shotAt` は複写（スキャン）した時刻で、シャッターを
 * 切った日ではない（shared/photo-alt.ts）。年の見出しを付けると、撮った年に見える。
 */
export function filmFrames<T extends FilmSourcePhoto>(
  photos: readonly T[],
  shelves: readonly FilmShelf[],
): FilmFrame<T>[] {
  const order = new Map(shelves.map((shelf, index) => [shelf.id, index]));
  const groups: FilmFrame<T>[][] = shelves.map(() => []);
  const other: FilmFrame<T>[] = [];
  for (const photo of photos) {
    if (!isFilmPhoto(photo)) continue;
    const size = orientedDimensions(photo.width, photo.height, photo.rotationDeg);
    const aspect = size.width && size.height ? size.width / size.height : FALLBACK_ASPECT;
    let first = -1;
    for (const id of [photo.seriesId, ...(photo.seriesIds ?? [])]) {
      const index = id == null ? undefined : order.get(id);
      if (index !== undefined && (first < 0 || index < first)) first = index;
    }
    if (first < 0) other.push({ photo, aspect, section: FILM_OTHER_SECTION });
    else groups[first]!.push({ photo, aspect, section: shelves[first]!.title });
  }
  return [...groups.flat(), ...other];
}

/** 作り置きの大きい画像（長辺 1920px）を、描く大きさに合わせて頼むときの段。 */
const MEDIUM_STEPS = [960, 1280, 1600] as const;

/**
 * 大きな一枚に要る長辺の段。作り置きの大きさ（長辺 1920px）をそのまま使うなら null。
 * 段にするのは、縮めた結果をサーバーが控えておけるように（shared/thumb-fit.ts と同じ考え）。
 * スマホでは 1920px の半分ほどで足りる（実測 2026-12-09：1920px は約540KB）。
 */
export function fittedMediumEdge(
  cssLongEdge: number | null | undefined,
  devicePixelRatio: number | null | undefined,
): number | null {
  if (typeof cssLongEdge !== "number" || !Number.isFinite(cssLongEdge) || cssLongEdge <= 0) return null;
  const dpr = Math.min(Math.max(devicePixelRatio || 1, 1), 3);
  const needed = cssLongEdge * dpr;
  return MEDIUM_STEPS.find((edge) => edge >= needed) ?? null;
}

export type FilmImageSource = {
  /** 元の画像（回す前）。作り置きが無いときだけ使う。 */
  url: string;
  /** 作り置きの小さい画像（長辺 640px、向きは直してある）。 */
  thumbUrl?: string | null;
  /** 作り置きの大きい画像（長辺 1920px、向きは直してある）。 */
  mediumUrl?: string | null;
  rotationDeg?: number | null;
};

/** コマ用の小さい画像。`width` は shared/thumb-fit.ts の段（null なら作り置きのまま）。Gallery と同じ URL になる。 */
export function filmThumbUrl(source: FilmImageSource, width: number | null): string {
  if (source.thumbUrl) {
    return width ? imageUrlWithParams(source.thumbUrl, { w: width, q: 82, fmt: "webp" }) : source.thumbUrl;
  }
  return imageUrlWithParams(source.url, { w: width ?? 640, q: 82, fmt: "webp", rotationDeg: source.rotationDeg });
}

/**
 * 大きな一枚の画像。`edge` は fittedMediumEdge の段（null なら作り置きのまま）。
 * 縦の写真は高さで、横の写真は幅で頼む（作り置きは長辺が 1920px なので、短辺で頼むと縮まらない）。
 */
export function filmLargeUrl(source: FilmImageSource, edge: number | null, landscape: boolean): string {
  const size = (value: number) => (landscape ? { w: value } : { h: value });
  if (source.mediumUrl) {
    return edge ? imageUrlWithParams(source.mediumUrl, { ...size(edge), q: 84, fmt: "webp" }) : source.mediumUrl;
  }
  return imageUrlWithParams(source.url, { ...size(edge ?? 1920), q: 84, fmt: "webp", rotationDeg: source.rotationDeg });
}
