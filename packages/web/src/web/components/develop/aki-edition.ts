import { createContext, useContext } from "react";
import { isAkiEditionSite } from "../../../shared/aki-edition";
import { siteDesignFrom } from "../../lib/book";
import type { DevelopPhoto } from "./DevelopHome";

export type AkiWork = { href: string; title: string; photo: DevelopPhoto | null };
export type AkiSettings = Record<string, string | undefined>;
export function usesAkiEdition(settings: AkiSettings | undefined, path: string, host?: string) {
  return (
    !!settings &&
    isAkiEditionSite({
      siteDesign: siteDesignFrom(settings.siteDesign),
      developTopStyle: settings.developTopStyle,
      siteUrl: settings.siteUrl,
    }, host) &&
    /^\/(?:|(?:works|gallery|portrait|life|info|film)|(?:photo|series|work|exhibition)(?:\/[^/]+)?)\/?$/.test(path)
  );
}

/** Keep the gallery position on the history entry it belongs to, before the body is locked. */
export function rememberAkiGallerySpot(photoId?: number) {
  if (window.location.pathname !== "/gallery") return;
  const path = window.location.pathname + window.location.search;
  window.history.replaceState(
    { ...window.history.state, akiSpot: { path, y: window.scrollY, id: photoId } },
    "",
  );
}

export const AkiEdition = createContext<{
  name: string;
  exhibitionOnTop: boolean;
  entries: AkiWork[];
  pending: boolean;
  failed: boolean;
  retry: () => void;
} | null>(null);
export const useAkiEdition = () => useContext(AkiEdition);
