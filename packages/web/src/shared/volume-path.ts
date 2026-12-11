/**
 * 新しい形「一冊の写真集」（shared/volume.ts）で描く住所。
 *
 * 下書きの入口（web/components/volume/VolumeGate.tsx）は公開サイトの最初の読み込みに入るので、
 * 本の中身を組む計算（shared/volume.ts）とは分けて、ここには住所の判断だけを置く。
 */
export const VOLUME_CHAPTER_PATH = /^\/(series|work|exhibition)\/([^/]+)$/;

/** 末尾の「/」を落とした住所（「/info/」→「/info」）。 */
export function tidyVolumePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/**
 * 新しい形で描く住所か（中身が届く前に決める）。ほかの住所は、下書きのあいだも今までの形で描く。
 * `/contact` は撮影のご依頼の章（2026-12-11 夜）。本に章が無いサイトでは、中身が届いてから今までの形に戻す。
 */
export function isVolumePath(pathname: string): boolean {
  const path = tidyVolumePath(pathname);
  return path === "/" || path === "/info" || path === "/film" || path === "/contact" || VOLUME_CHAPTER_PATH.test(path);
}
