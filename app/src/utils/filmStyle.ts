import type { FilmStyle } from "../types/FilmStyle";

/** Fonts the interface may not have used yet; without this the first frames are drawn in a fallback. */
export async function loadFilmFonts(): Promise<void> {
  const { sans, mono } = readFilmStyle();
  // Missing in jsdom.
  const fonts = document.fonts as FontFaceSet | undefined;
  await Promise.allSettled([400, 500, 600].flatMap((weight) => [sans, mono].map((family) => fonts?.load(`${weight} 20px ${family}`))));
}

/** The active theme's tokens, resolved for a canvas. */
export function readFilmStyle(): FilmStyle {
  const root = getComputedStyle(document.documentElement);
  const token = (name: string): string => root.getPropertyValue(name).trim();
  return {
    ground: token("--aw-surface-sunken"),
    panel: token("--aw-surface-raised"),
    raised: token("--aw-surface-overlay"),
    border: token("--aw-border"),
    text: token("--aw-text-primary"),
    secondary: token("--aw-text-secondary"),
    muted: token("--aw-node-text-muted"),
    passed: token("--aw-status-success"),
    failed: token("--aw-status-error"),
    running: token("--aw-status-running"),
    sans: getComputedStyle(document.body).fontFamily,
    mono: token("--font-mono") || "monospace",
  };
}
