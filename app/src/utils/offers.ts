import { WEB_OFFERS_META, type HostFeature } from "@shared/constants/webInterface";

/**
 * Whether what serves this page has a feature. The desktop window and the
 * desktop app's browsers are told nothing and have everything. It decides what
 * the page shows, never what is allowed.
 */
export function offers(feature: HostFeature): boolean {
  if (typeof document === "undefined") return true;
  const list = document.querySelector(`meta[name="${WEB_OFFERS_META}"]`)?.getAttribute("content");
  return list === undefined || list === null || list.split(" ").includes(feature);
}
