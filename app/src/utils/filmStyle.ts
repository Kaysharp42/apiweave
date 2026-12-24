import type { FilmStyle } from "../types/FilmStyle";

/**
 * How every video looks, whatever theme the app is in: a video is sent to
 * people who never open APIWeave, so two of them must not differ by who saved
 * them. The values are the dark theme's.
 */
export const FILM_STYLE: FilmStyle = {
  ground: "#08090a",
  panel: "#141618",
  raised: "#1b1e21",
  border: "rgba(214, 228, 240, 0.11)",
  text: "#eef0f2",
  secondary: "rgba(214, 228, 240, 0.75)",
  muted: "rgba(214, 228, 240, 0.54)",
  passed: "#5dde89",
  failed: "#ff6b6b",
  running: "#facc15",
  sans: '"DM Sans Variable", system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: '"JetBrains Mono", ui-monospace, Consolas, monospace',
};

/** Fonts the interface may not have used yet; without this the first frames are drawn in a fallback. */
export async function loadFilmFonts(): Promise<void> {
  const { sans, mono } = FILM_STYLE;
  // Missing in jsdom.
  const fonts = document.fonts as FontFaceSet | undefined;
  await Promise.allSettled([400, 500, 600].flatMap((weight) => [sans, mono].map((family) => fonts?.load(`${weight} 20px ${family}`))));
}
