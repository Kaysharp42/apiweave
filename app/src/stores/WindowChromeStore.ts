import { useEffect } from "react";
import { create } from "zustand";
import { isDesktopShell } from "../utils/isDesktopShell";

interface WindowChromeState {
  /**
   * True while the app shell is mounted and drawing the window chrome itself
   * (a drag region at the top of the sidebar and of the main column). TitleBar
   * renders nothing in that case, so the desktop app shows one chrome layer,
   * not the standalone title bar above the shell.
   */
  shellOwnsChrome: boolean;
  setShellOwnsChrome: (owns: boolean) => void;
  /**
   * How many dialog backdrops are on screen. A count, not a flag: a confirm
   * can open over a dialog, and closing it must not undim the one beneath.
   */
  backdrops: number;
  addBackdrop: () => void;
  removeBackdrop: () => void;
}

const useWindowChromeStore = create<WindowChromeState>()((set) => ({
  shellOwnsChrome: false,
  setShellOwnsChrome: (owns: boolean) => set({ shellOwnsChrome: owns }),
  backdrops: 0,
  addBackdrop: () => set((state) => ({ backdrops: state.backdrops + 1 })),
  removeBackdrop: () =>
    set((state) => ({ backdrops: Math.max(0, state.backdrops - 1) })),
}));

/**
 * Counts the calling backdrop as dimming the page while it is mounted. The
 * native window controls sit above the page, where no backdrop reaches, so
 * the app asks main to dim them too while any backdrop is up.
 */
export function useDimsWindow(): void {
  const addBackdrop = useWindowChromeStore((s) => s.addBackdrop);
  const removeBackdrop = useWindowChromeStore((s) => s.removeBackdrop);

  useEffect(() => {
    addBackdrop();
    return removeBackdrop;
  }, [addBackdrop, removeBackdrop]);
}

/**
 * Claims the window chrome for the mounted app shell.
 *
 * Also flips `chrome-merged` on <html>: `.desktop-shell` reserves the standalone
 * title bar's height from every h-screen page (see index.css), which would
 * leave a dead strip once TitleBar stops rendering. Routes without the shell —
 * login, setup, 404 — never call this, so they keep TitleBar and the
 * reservation.
 */
export function useOwnWindowChrome(): void {
  const setShellOwnsChrome = useWindowChromeStore((s) => s.setShellOwnsChrome);
  const isDesktop = isDesktopShell();

  useEffect(() => {
    if (!isDesktop) return;

    setShellOwnsChrome(true);
    document.documentElement.classList.add("chrome-merged");
    return () => {
      setShellOwnsChrome(false);
      document.documentElement.classList.remove("chrome-merged");
    };
  }, [isDesktop, setShellOwnsChrome]);
}

export default useWindowChromeStore;
