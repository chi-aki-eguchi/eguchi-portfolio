import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, jsonOrThrow } from "../lib/api";
import { CLIENT_SITE_FALLBACKS } from "../lib/site-fallbacks";
import { isServiceOwnerSite } from "../../shared/service-visibility";
import { composeEnglishPageTitle, composePageTitle, OWNER_SERVICE_TITLE } from "../../shared/site-title";

/**
 * Sets document.title on SPA navigation.
 * Subscribes to the settings query so the title refreshes once settings load
 * (not only on the next navigation).
 * Pass a page name like "Gallery" -> "Gallery | Name JA | Name EN | Subtitle"
 * Pass nothing → home title ("Name JA | Name EN Subtitle").
 */
export function usePageTitle(page?: string, english = false) {
  const { data: settings, isError } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });

  useEffect(() => {
    // Settings not loaded yet — leave the server-rendered <title> alone
    // rather than briefly overwriting it with an incomplete value. That
    // flash used to make GA record different titles for the same URL
    // depending on hydration timing.
    if (!settings && !isError) return;
    if (isServiceOwnerSite(settings?.siteUrl, undefined) && (page === "Portfolio Kit" || page === "Portfolio Kit — English")) {
      document.title = OWNER_SERVICE_TITLE[page === "Portfolio Kit" ? "ja" : "en"];
      return;
    }
    // 英語URLは英語だけの題（サーバの api/ogp.ts と同じ式）。頁の名前が無い英語の表紙
    // （「一冊の写真集」の `/en`）は英語の名前だけにし、日本語の名前と肩書きの題に落とさない。
    if (english) {
      document.title = composeEnglishPageTitle(page ?? "", settings?.siteNameEn || CLIENT_SITE_FALLBACKS.siteNameEn);
      return;
    }
    document.title = composePageTitle(page, {
      nameJa: settings?.siteName || CLIENT_SITE_FALLBACKS.siteName,
      nameEn: settings?.siteNameEn || CLIENT_SITE_FALLBACKS.siteNameEn,
      subtitle: settings?.heroSubtitle || CLIENT_SITE_FALLBACKS.heroSubtitle,
    });
  }, [english, isError, page, settings]);
}
