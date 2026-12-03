import type { ThemeId } from "./ThemeId";
import type { ThemePreference } from "./ThemePreference";

/**
 * What main needs to paint the parts of the window the page cannot: the
 * background behind it, and the native minimize/maximize/close controls drawn
 * over its top-right corner.
 */
export type WindowChromeState = {
  /** The theme the renderer resolved, after `system` was answered by the OS. */
  readonly theme: ThemeId;
  /**
   * A dialog's backdrop is dimming the page. The native controls sit above
   * the page, out of the backdrop's reach, so main dims them to match.
   */
  readonly dimmed: boolean;
}

/**
 * What the renderer sends `window:applyChrome`: the state to paint now, plus
 * the preference it was resolved from.
 *
 * `theme` is already resolved, which is what the current window must paint. The
 * preference is what main remembers for the *next* launch: a `system` user who
 * shut the app under a dark OS must open light after flipping the OS while the
 * app was closed, and only the preference can tell `system` apart from an
 * explicit dark choice.
 */
export type WindowChromeRequest = WindowChromeState & {
  readonly preference: ThemePreference;
}
