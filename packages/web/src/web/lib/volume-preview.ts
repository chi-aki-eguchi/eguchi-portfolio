/**
 * 新しい形「一冊の写真集」（shared/volume.ts）の下書きを見る印（2026-12-11）。
 *
 * 住所に `?design=volume` を付けて開くと、そのタブの間だけ下書きを見る（ページを移っても続く）。
 * 描くのは、管理画面にログインしている人のときだけ（web/components/volume/VolumeGate.tsx）。
 * ほかの人が同じ住所を開いても、今までのサイトのまま。`?design=classic` など、ほかの値でやめる。
 * 下書きの間は検索に載せない印（noindex）を付ける。
 */
const KEY = "volume-preview";

export function resolveVolumePreview(
  search: string,
  stored: string | null,
): { on: boolean; write: "1" | "" | undefined } {
  const asked = new URLSearchParams(search).get("design");
  if (asked === "volume") return { on: true, write: "1" };
  if (asked !== null) return { on: false, write: "" };
  return { on: stored === "1", write: undefined };
}

let cached: boolean | undefined;

export function volumePreviewRequested(): boolean {
  if (cached !== undefined) return cached;
  if (typeof window === "undefined") return false;
  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(KEY);
  } catch {
    stored = null;
  }
  const { on, write } = resolveVolumePreview(window.location.search, stored);
  try {
    if (write === "") window.sessionStorage.removeItem(KEY);
    else if (write) window.sessionStorage.setItem(KEY, write);
  } catch {
    // 保存できない環境（プライベート表示など）では、この1ページだけ下書きになる。
  }
  if (on && !document.querySelector('meta[name="robots"][data-volume-preview]')) {
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex";
    meta.setAttribute("data-volume-preview", "");
    document.head.appendChild(meta);
  }
  cached = on;
  return on;
}

/** 下書きを見るのをやめる（今までのサイトに戻る）。 */
export function leaveVolumePreview(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // 何もしない
  }
  cached = false;
}

/** テスト用：覚えた状態を捨てる。 */
export function resetVolumePreviewForTest(): void {
  cached = undefined;
}
