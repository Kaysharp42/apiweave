import { isWebInterface } from "./isWebInterface";

export function isDesktopShell(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.__APIWEAVE_IPC__) &&
    !isWebInterface()
  );
}
