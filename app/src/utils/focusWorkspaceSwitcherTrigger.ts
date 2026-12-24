/** The attribute every button that opens the workspace switcher carries. */
export const WORKSPACE_SWITCHER_TRIGGER = "data-workspace-switcher";

/**
 * The switcher button on screen: the sidebar's, or the rail's while the
 * sidebar is collapsed (its body, and the button in it, are inert then).
 */
export function workspaceSwitcherTrigger(): HTMLElement | null {
  const triggers = document.querySelectorAll<HTMLElement>(
    `[${WORKSPACE_SWITCHER_TRIGGER}]`,
  );
  return [...triggers].find((el) => el.closest("[inert]") === null) ?? null;
}

let opener: HTMLElement | null = null;

/** Note where focus was as the switcher opens, to put it back there. */
export function rememberSwitcherOpener(): void {
  const active = document.activeElement;
  opener =
    active instanceof HTMLElement && active !== document.body ? active : null;
}

/**
 * Focus what opened the switcher, or its button when that is gone, once
 * whatever just closed has let go of focus.
 */
export function restoreSwitcherFocus(): void {
  const back = opener;
  window.setTimeout(() => {
    const usable = back?.isConnected === true && back.closest("[inert]") === null;
    (usable ? back : workspaceSwitcherTrigger())?.focus();
  }, 0);
}
