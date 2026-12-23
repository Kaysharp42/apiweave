# Renderer

React, TypeScript, Tailwind, daisyUI, Zustand and ReactFlow.

## State and saving

- `contexts/WorkflowContext.tsx` is the single source of truth for canvas state. Variables or settings that bypass it cause sync bugs.
- Changes autosave over IPC after a 700ms debounce. The **Save** button and `Ctrl+S` flush immediately. Those are the only save paths; do not add another.
- Do not key the agent|canvas `Allotment` split on sidebar state. The canvas would remount and lose unsaved edits.
- Both responsive branches of `MainLayout` are in the DOM at once. Choose the branch that mounts the agent panel in JS with `useMediaQuery`: CSS hiding leaves the second copy mounted, and it takes the terminal's port.

## Components

- Reuse the existing components instead of styling raw elements: `Button`, `IconButton`, `Panel`, `PanelTabs`, `FormField`, `Card`, `EmptyState`, `StatusBadge`. Their props are in `types/`, and `app/DESIGN_SYSTEM.md` has the inventory.
- Extract a visual pattern once it appears twice. Reusable components take their content, labels and colours as props.
- Layers go atoms → molecules → organisms → layout → pages. Atoms hold no business logic. ReactFlow nodes live in `components/nodes/`.
- Render conditionally instead of building incomplete placeholder objects for domain types such as `Environment`.
- Every source file is `.ts` or `.tsx`, tests included.

## Styling

- Use Tailwind classes with the design tokens (`bg-surface-raised`, `text-text-secondary`, `border-border`), never hex values. Tokens are the `--aw-*` properties in `styles/base.css`, mapped in the `@theme` block of `index.css`.
- Type sizes are `text-2xs`, `text-xs`, `text-body`, `text-heading`, `text-title` and `text-figure`. Tailwind's own `text-sm`, `text-lg` and so on are cleared, and lint rejects them.
- Focus: `focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)`.
- Transitions: `duration-chrome-fast|normal|slow ease-chrome`, or `--aw-transition-normal` for a raw `transition` property.
- The canvas has no accent. `.react-flow` swaps `--aw-primary` for the neutral `--aw-select`, so green there only ever means "passed". Never style canvas selection or focus with a status colour.

## Shell

- There is no top bar, so every top row is a window drag region. A new top-row strip needs `dragStyle`, `noDragStyle` on its controls, the `aw-top-row` class and an `aw-drag-row*` class, or it sits under the native window controls.
- Page routes use `PageColumn` with `PageTitle`. `PageRouteFrame` paints them over the canvas, which stays mounted. The decorative `AsciiField` never goes on the canvas.
- `StatusBar` is display-only. Never add a control to it.
- Toasts are positioned from `ToastOffsets` in `constants/CanvasChrome.ts`; canvas coverage comes from `stores/CanvasSurfaceStore`.
- **Browser for this workflow** opens from the canvas toolbar's **More actions** menu. The dialog (`components/organisms/WorkflowBrowserDialog.tsx`) edits the workflow's `browser.locale` and `browser.timezoneId` through `WorkflowContext.setBrowser`, so the normal auto-save writes them; an empty field clears it. A first recording adopts the desktop's values and says so in a toast; a run refuses unsupported values or a conflict between called workflows before its first step.
