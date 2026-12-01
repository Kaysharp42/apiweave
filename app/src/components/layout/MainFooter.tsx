import { openAbout } from "../../stores/AboutStore";

/**
 * The shell's footer strip. It keeps the version, which is the way into About;
 * the run and save state moved to the floating status bar over the main
 * column, where it belongs to the tab rather than to the whole window.
 */
export function MainFooter() {
  const appVersion = import.meta.env.VITE_APP_VERSION ?? "0.0.0";

  return (
    <footer className="flex h-footer min-h-0 items-center border-t border-border bg-surface-raised px-4 font-mono text-xs text-text-secondary transition-colors dark:border-border-dark dark:bg-surface-dark-raised dark:text-text-secondary-dark">
      {/* The version is the way into About: it is the one piece of
          self-description the bar already carries. The name leads with the
          visible text so speech input can target what is on screen. */}
      <button
        type="button"
        onClick={openAbout}
        aria-label={`v${appVersion}, About APIWeave`}
        className="cursor-pointer rounded-xs border border-border bg-surface-overlay px-2 py-0.5 text-2xs text-text-secondary transition-colors hover:border-(--aw-primary) hover:text-text-primary focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-2 dark:border-border-dark dark:bg-surface-dark-overlay dark:text-text-secondary-dark dark:hover:border-(--aw-primary) dark:hover:text-text-primary-dark"
      >
        v{appVersion}
      </button>
    </footer>
  );
}
