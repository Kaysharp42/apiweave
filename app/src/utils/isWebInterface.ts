import { WEB_INTERFACE_HOST } from "@shared/constants/webInterface";

/** Whether this page is the web interface in the user's browser, not the desktop window. */
export function isWebInterface(): boolean {
  return (
    typeof window !== "undefined" &&
    window.location.hostname === WEB_INTERFACE_HOST
  );
}
