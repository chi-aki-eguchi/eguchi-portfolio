import { developTopStyle, isDevelopDesignValue } from "./develop-structure";
import { isServiceOwnerSite } from "./service-visibility";

type Settings = {
  siteDesign?: string | null;
  developTopStyle?: string | null;
  siteUrl?: string | null;
};

// ページの枠、最初の写真の先読み、Film の公開条件を同じ判定にする。
export function isAkiEditionSite(settings: Settings | null | undefined, host?: string): boolean {
  return !!settings &&
    isDevelopDesignValue(settings.siteDesign) &&
    developTopStyle(settings.developTopStyle) === "spread" &&
    isServiceOwnerSite(settings.siteUrl ?? undefined, host);
}

// aki-landing.css の左右の余白は片側 clamp(20px, 5.2vw, 64px)。
// 広い画面では左にもう 7vw 空ける。HTML の先読みと picture は必ず同じ幅で選ぶ。
export const AKI_LEAD_SIZES =
  "(min-width: 900px) min(66rem, calc(93vw - clamp(40px, 10.4vw, 128px))), calc(100vw - clamp(40px, 10.4vw, 128px))";
