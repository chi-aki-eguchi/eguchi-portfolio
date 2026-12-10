import { useEffect } from "react";
import "./admin-type.css";

/**
 * 管理画面の和文の書体（2026-12-10 三回目）。試作「一冊の写真集」と同じ Shippori Mincho を、公開サイトの
 * 書体の設定に関係なく読み込む。公開サイト用の読み込み（provider.tsx）は、オーナーが和文の書体を
 * 別の物にすると Shippori Mincho を読まなくなり、管理画面の字だけが端末の明朝に変わってしまうため。
 * 英字（Aki Admin Latin）は admin-type.css が同じオリジンのファイルから読む。数字は明朝の並び数字。
 * 管理画面の外枠（BookAdminShell）・言葉とページの画面の入口（AdminEntryBar）・ログイン画面が呼ぶ。
 */
const ADMIN_TYPE_ID = "admin-type-mincho";
const ADMIN_TYPE_HREF = "https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&display=swap";

export function useAdminType() {
  useEffect(() => {
    if (document.getElementById(ADMIN_TYPE_ID)) return;
    const link = document.createElement("link");
    link.id = ADMIN_TYPE_ID;
    link.rel = "stylesheet";
    link.crossOrigin = "anonymous";
    link.href = ADMIN_TYPE_HREF;
    document.head.appendChild(link);
  }, []);
}
