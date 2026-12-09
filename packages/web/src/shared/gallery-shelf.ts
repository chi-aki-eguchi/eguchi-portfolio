/**
 * 江口秋の版の Gallery の棚（components/develop/AkiPhotos.tsx の AkiGallery）。
 *
 * - 「作品から」: 公開中の作品（シリーズ・仕事）に入っている写真。
 * - 「一枚ずつ」: どの作品にも入っていない写真。
 * - 非公開の作品にだけ入っている写真は、どちらにも出さない（2026-12-09）。作品のページが
 *   無いので「作品から」ではなく、単発でもない。以前は「作品から」に、行き先の無い写真として
 *   混ざっていた。
 *
 * FILM（/film）は別の決まりで、公開しているフィルムの写真をすべて出す（shared/film.ts）。
 * 非公開の作品にだけ入れたフィルムの写真は、FILM の「そのほか」にだけ出る。
 */
export type GalleryShelf = "works" | "singles";

export function galleryShelfOf(
  photo: { seriesId?: number | null; seriesIds?: readonly number[] | null },
  publicSeriesIds: ReadonlySet<number>,
): GalleryShelf | null {
  const ids = [photo.seriesId, ...(photo.seriesIds ?? [])].filter(
    (id): id is number => id != null,
  );
  if (ids.length === 0) return "singles";
  return ids.some((id) => publicSeriesIds.has(id)) ? "works" : null;
}
