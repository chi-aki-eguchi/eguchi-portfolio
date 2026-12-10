import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { adminApi, api, jsonOrThrow } from "../../lib/api";
import "./admin-book.css";
import { useAdminType } from "./admin-type";

/**
 * `?from=` で渡された戻り先を確かめる。同じサイトの /admin から始まる相対の道だけ受け取り、
 * 外のサイト（//example.com・https://…）や /admin 以外は無かったことにして既定へ戻す。
 */
export function safeAdminFrom(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f\s]/.test(raw)) return fallback;
  return /^\/admin(?:[/?#].*)?$/.test(raw) && !raw.startsWith("/admin//") ? raw : fallback;
}

/**
 * 管理画面の「ページの写真」（/admin/pages）と「言葉」（/admin/words）の入口。
 *
 * この2画面は管理画面の本体（BookAdminShell）の外にある別ページで、もとは「← 戻る」しか無かった。
 * 本体と同じ入口を同じ場所に出して、どこへでも1回で行けるようにする。作りと見た目は本体の帯と
 * 同じクラス（admin-book.css）を使うので、帯の中の並びも本体と同じ順にしてある。
 *
 * - スマホ（2026-11-12）：画面の下に 写真／シリーズ／サイト／言葉／メニュー。
 * - PC（2026-12-10）：上の帯に サイトの名前・写真／シリーズ／サイト／言葉・サイトを見る・その他。
 *   それまで PC には入口が無く、本体で「言葉」を押すと上の帯ごと消えていた
 *   （オーナー「この管理画面ばり使いにくい」）。
 *
 * 本体の 探す（⌘K）と 暗い表示 は、本体の状態（検索の窓・明暗の保存）に結ばれているので
 * ここには置かない。言葉の切り替え（JP / EN）も、この2画面が日本語だけなので出さない。
 */
export function AdminEntryBar({
  current,
  page,
}: {
  /** 入口のうち、今いる場所。「ページの写真」は「サイト」の中の一部なので site。 */
  current: "site" | "words";
  /** 「その他」の中で今いる場所に印を付ける画面。 */
  page?: "pages";
}) {
  useAdminType();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const toolsId = useId();
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      // 開くボタン（PC は「その他」、スマホは「メニュー」）を押したときは、ここで閉じない。
      // 閉じてしまうと、続くクリックでもう一度開いてしまう。
      if ((e.target as Element | null)?.closest?.("[data-book-menu-button]")) return;
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // 帯の左に出すサイトの名前（PC だけ見える）。本体の帯と同じ設定を読む。
  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow<Record<string, string>>(await api.settings.$get()),
  });
  const siteName = settings?.siteName?.trim() || settings?.siteNameEn?.trim() || "";

  const logout = async () => {
    setOpen(false);
    try {
      await adminApi.logout.$post();
    } catch {
      // 失敗しても、半分ログアウトした画面に残るよりログインへ送る（本体と同じ）。
    }
    window.location.assign("/admin/login");
  };

  const entries: { id: string; label: string; href: string }[] = [
    { id: "photos", label: "写真", href: "/admin#photos" },
    { id: "series", label: "シリーズ", href: "/admin#series" },
    { id: "site", label: "サイト", href: "/admin#site" },
    { id: "words", label: "言葉", href: "/admin/words" },
  ];
  return (
    <header className="admin-book__bar abar">
      <p className="admin-book__name">
        {siteName}
        <span className="admin-book__name-sub">{siteName ? "の管理" : "管理画面"}</span>
      </p>
      <nav className="admin-book__tabs" aria-label="管理画面の入口">
        {entries.map((e) => (
          <a
            key={e.id}
            className="admin-book__tab admin-book__tab--link"
            data-book-tab={e.id}
            href={e.href}
            aria-current={current === e.id ? "page" : undefined}
          >
            {e.label}
          </a>
        ))}
        {/* スマホだけ：道具の入れ物を下の入口の5つ目にする。PC では出さない。 */}
        <button
          type="button"
          className="admin-book__barmenu"
          data-book-menu-button
          aria-expanded={open}
          aria-controls={toolsId}
          onClick={() => setOpen((v) => !v)}
        >
          メニュー
        </button>
      </nav>
      <div className="admin-book__quick">
        <a className="admin-book__tool" href="/" target="_blank" rel="noopener">
          サイトを見る ↗
        </a>
      </div>
      <div className="admin-book__menu-wrap" ref={menuRef}>
        <button
          type="button"
          className="admin-book__menu"
          data-book-menu-button
          aria-expanded={open}
          aria-controls={toolsId}
          onClick={() => setOpen((v) => !v)}
        >
          その他
        </button>
        <div id={toolsId} className="admin-book__tools" data-open={open || undefined}>
          <a className="admin-book__tool admin-book__tool--narrow" href="/" target="_blank" rel="noopener" onClick={close}>
            サイトを見る ↗
          </a>
          {/* 本体と同じく、PC の「その他」の中だけ（スマホは「サイト」の各ページの中から行く）。 */}
          <a
            className="admin-book__tool admin-book__tool--wide"
            href="/admin/pages"
            aria-current={page === "pages" ? "page" : undefined}
            onClick={close}
          >
            ページの写真
          </a>
          <a className="admin-book__tool" href="/admin/pdf" target="_blank" rel="noopener" onClick={close}>
            PDF作品集
          </a>
          <button type="button" className="admin-book__tool admin-book__tool--quiet" onClick={() => void logout()}>
            ログアウト
          </button>
        </div>
      </div>
    </header>
  );
}
