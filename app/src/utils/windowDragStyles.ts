import type { CSSProperties } from "react";

// Electron drag regions are CSS, not an attribute; WebkitAppRegion isn't in the
// standard CSSProperties type, so the casts are expected. A drag region is a
// handle for the window, and every control inside one opts back out.
export const dragStyle = { WebkitAppRegion: "drag" } as CSSProperties;
export const noDragStyle = { WebkitAppRegion: "no-drag" } as CSSProperties;

