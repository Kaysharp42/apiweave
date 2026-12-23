# Phase 4 — pages and the long tail: design brief

> **Status:** design brief, not yet implemented. Written 2026-12-01 against
> `Kaysharp42/UI-rework` at `0f8d363e` (end of Phase 1b).
> **Inputs:** [`../ui-rework-plan.md`](../ui-rework-plan.md) §4–§6,
> [`02-app-shell-and-components.md`](02-app-shell-and-components.md) §3–§5,
> [`06-core-feature-impact.md`](06-core-feature-impact.md), `DESIGN.md`,
> `app/DESIGN_SYSTEM.md`.
> **Clean-room:** OpenMouse is AGPL-3.0. Everything below describes layouts in
> our own words and names only our own components. Implementers never copy
> OpenMouse code or copy text.

This brief takes each page and panel that Phase 4 covers, records how it looks
in the code today, and specifies the target: which cards, which rows, which
primitives, the empty, loading and error states, how destructive actions are
confirmed, the tests at risk, and the `dark:`/`rounded*` sweep. §9 splits the
work into slices that can run in parallel, and §10 lists what the owner still
has to decide.

Screenshots of the current state (light, dark and Catppuccin Mocha, 1280×800,
mocked IPC) were taken with a throwaway harness. They are not part of the repo.

### Owner decisions this brief follows (2026-12-01)

Decided before the brief:

- **Sidebar** stays a fixed 248px column (68px rail). No resize handle comes
  back (closes the "sidebar resize is lost" follow-up in `ui-rework-plan.md`).
- **The bottom footer strip goes.** `MainFooter` holds only the version/About
  button. That entry moves into the sidebar footer and a new **Settings ›
  About** page (slice K).
- **The status bar gains "Saving…" and "Save failed"**, display-only (slice S).
- **ASCII field** is kept as built. **Default theme** stays `system`. **No Help
  launcher.** **Phase 5** brings the materials onto the nodes, so node visuals
  are out of scope here.

Answers to §10 (the slices below already follow them):

- Settings: one centred 880px column of cards, no masonry.
- Environments and Secrets: one card per workspace with row lists, details
  card on the right, Secrets' Scope column dropped, other workspaces collapsed
  by default.
- Deleting an environment asks first (`ConfirmDialog`, as everywhere else).
- Run views: the history and timeline modals stay, restyled. Status labels are
  unified (Passed / Failed / Cancelled in neutral). The timeline shows node
  names, not ids. `FigureStrip` goes on the run timeline and the project's
  latest run only. Exports and delete move into an overflow menu.
  *Reversed 2026-12-03 (round (d)): the modals give way to a Runs tab in the
  right panel; see [`09-round-d.md`](09-round-d.md).*
- Right panel Settings tab: the search box goes and a single "Project"
  dropdown takes its place.
- Project page: Run project and the environment picker move into the title
  row.
- Destructive actions keep `ConfirmDialog` (no inline confirm). `StatusBadge`
  drops its live-region role. The theme picker stays a dropdown under Canvas.
  The update policy becomes a `Segmented` with the selected option's
  description. The sidebar settings list marks the current page.

### Work running beside this phase

- **Monaco theming has landed in the working tree**: `utils/monacoTheme.ts`
  (`MONACO_THEME`, a token-built theme re-applied on theme change), and the
  `isDarkMode` props are gone from the Monaco editors. Slice G2 builds on it
  and must not reintroduce `vs`/`vs-dark` or an `isDarkMode` prop.
- **Shell bug fixes are in flight**: `Sidebar`, `SidebarHeader`,
  `ContextMenu`, `useSidebarChrome`, `TutorialCompanion`, `AsciiField`,
  `MainLayout`, `CanvasChrome`, `base.css`, `index.css`, `app/DESIGN_SYSTEM.md`.
  §9 orders the slices that touch those files after that work is committed.

---

## 1. What every surface has in common today

Findings that recur across the inventory. Each one becomes a rule in §2.

1. **Settings are flat rows on the page ground.** Canvas, Background, MCP and
   Updates render their rows straight onto the page with no card, so in light
   the white-panel-on-grey model (`DESIGN.md` §2) never appears. Browser, Network
   and Git accounts use `Card`. Agents mixes the two. Each section also sets its
   own column width (`max-w-2xl/3xl/4xl` in `constants/appSettingsSections.ts`),
   so the column edge moves from page to page.
2. **`ToggleSetting` is already the switch row we need.** It has title,
   description and switch, with the title as `aria-label`
   (`molecules/ToggleSetting.tsx`). It is missing a whole-row hit target, row
   padding and dividers, and its name says "modal".
3. **`FormField` labels nothing.** `molecules/FormField.tsx` renders
   `<label htmlFor={id}>` and puts that `id` (and `aria-describedby`) on a
   wrapping `<div>`, not on the control. So no control inside a `FormField` is
   named by its label: 199 uses in 44 files. A field only has a name if it
   carries its own `aria-label`. The worst case is the node modal's Settings
   tab, which puts a `Toggle` inside `FormField`
   (`HTTPRequestConfigPanel.tsx:1018-1052` and siblings): *Follow redirects*,
   *SSL verify*, *Use cookie jar* and *Continue on failure* are switches with
   no accessible name at all. Slice 0 fixes `FormField` itself (§4.9).
   `SwitchRow` (§4.1) then takes over the booleans.
4. **Hand-rolled chrome where a primitive exists:**
   - `rounded-xs border border-border … bg-surface-overlay` boxes (28 on one
     line, more split across lines). They should be cards, wells or rows.
   - Two hand-rolled dropdowns with no keyboard support (no arrow keys, no
     Escape):
     - Project page "Assign Existing Workflow"
       (`WorkspaceProjectPage.tsx:325-345`) has no outside-click handling at
       all, so it only closes by clicking its trigger again.
     - Right panel "Add to Project" (`WorkflowSettingsPanel.tsx:270`) closes
       through a `fixed inset-0` click-catcher.
   - A div-soup spinner in `ScopedSecretList.tsx:216`.
   - A `<table>` for secrets.
   - Native `<select>` for the project-run environment and the browser channel.
   - Raw radio inputs for the update policy.
5. **The accent used as decoration** (One Voice rule):
   - selected environment row: accent border plus accent wash
   - highlighted run: accent ring
   - selected timeline row: `bg-primary/10`
   - current project in the right panel: accent wash, border and title
   - Variables panel boxes: `bg-(--aw-primary)/5`
   - node-modal title-bar icon tile: accent icon
   - collapsed response rail: accent hover wash
6. **Status hues used as decoration** (Status-Only Saturation rule):
   - `EnvironmentScopeBadge` draws *Workspace* as `success` green and *Default*
     as `warning` amber
   - `Badge variant="primary"` for *Active* and for the secret count
   - `intent="success"` on create buttons (New Environment, Add secret, Run
     project, Create workflow in project), which turns the primary green-filled
     in light instead of the accent
7. **Run status is labelled three ways.** `completed` is "Completed" in
   `HistoryModal` (its local `RUN_STATUS_BADGE`, keyed by
   `RunSummary["status"]`), "Passed" in `ProjectRunPanel` (its local
   `STATUS_BADGE`). `RunTimelinePanel` passes the raw status as the label
   ("completed", "failed") or no label at all, so the badge's default text
   shows ("Success", "Info"). `cancelled` is `skipped` in one map and `warning`
   in the other. Running is blue (`info`) instead of `running` amber in three
   places:
   - `timelineBadgeStatus` (`utils/runTimeline.ts:79-93`) maps running and
     pending to `info` and skipped to `idle`
   - the bar colour `rowColor` (`organisms/RunTimelinePanel.tsx:19-30`)
     paints running bars `status-info`
   - the shell's `StatusBar` `RUN_COLOR.running` is `text-status-info`
     (`layout/StatusBar.tsx`). Slice S fixes this one.
8. **Every `StatusBadge` is a live region.** It renders `role="status"` with an
   `aria-label` (`molecules/StatusBadge.tsx:94-95`). A run list of 20 rows is
   20 polite live regions, and `DESIGN_SYSTEM.md` says the status bar holds the
   only one. Tests that rely on the role: `molecules.test.tsx:727-751` and
   `ProjectRunPanel.test.tsx:120,172` (`li [role=status]`).
   `AgentSessionStatusBadge` copies the pattern on purpose (agents UI, not
   Phase 4). Leave it.
9. **Duplicate titles and empty headings:**
   - The version history page wraps its body in `<Panel title="Version history
     (git)">` under the identical `PageTitle`.
   - The right panel is a `Panel` with `title=""`, which renders an empty `<h3>`
     and a 48px header that holds only the collapse button.
10. **Banned material:** `NodeModalRequestBar` uses `bg-surface-raised/95
    backdrop-blur-sm`. `DESIGN.md` §4 says there is no backdrop blur anywhere.
11. **Dead code:** `node-modal/NodeModalHeader.tsx` and `NodeModalFooter.tsx` are
    exported from `node-modal/index.ts` and never imported. Only two tests
    read them: `components/NodeModal.test.ts:257-272` (source-text asserts on
    the dead files). Delete those two tests with the files.
12. **No confirmation before deleting an environment.**
    `WorkspaceEnvironmentsPage.handleDeleteEnv` deletes on the icon click.
    Secrets, runs, agents and git all confirm.
13. **Row actions are hover-only.** `ScopedEnvironmentList` hides the row actions
    with `opacity-0 group-hover:opacity-100`. A keyboard user tabs onto invisible
    buttons.
14. **`dark:` duplicates are pure noise.** In `index.css` `@theme`, every
    `-dark` colour resolves to the same variable as its light twin, for example
    `--color-text-secondary-dark` = `--color-text-secondary` = the tint at
    `--aw-a-secondary`. So `text-text-secondary dark:text-text-secondary-dark` is
    two classes for one colour. The same holds for `surface-dark-*`,
    `border-dark`, `text-*-dark` and `dark:text-(--aw-status-*)` next to
    `text-status-*`. It also holds for the accent: `--aw-primary-light`
    equals `--aw-primary` in all seven themes (`base.css`), so
    `dark:text-primary-light` (49 uses), `dark:bg-primary-light/10` and the
    like duplicate `text-primary` / `bg-primary/10`. Real differences are
    rare: an alpha step (`bg-primary/5 dark:bg-primary/10`) or a different
    utility altogether (`Backdrop`'s `dark:bg-surface-dark/80`).
15. **Title weight and tracking.** `PageTitle` and `TutorialLibrary` use
    `font-bold tracking-tight` (700, −0.025em). `DESIGN.md` §3 says titles are
    600 at −0.01em at most.
16. **Inconsistent case:** "New Environment", "Create Workflow in Project",
    "Assign Existing Workflow", "New Workflow in Project", "Create & Assign",
    "MCP Server" (section title). The rule is sentence case. These strings are
    pinned by tests: "MCP Server" in `e2e/settings-pages.spec.ts:22`,
    `e2e/accessibility.spec.ts:110`, `SettingsContent.test.tsx:65-69` and
    `AppSettingsPage.test.tsx:52`. "New Environment" is pinned by
    `organisms/__tests__/WorkspaceEnvironmentsPage.test.tsx:19-20`, which reads
    the page's source text.
17. **The JSON tree is only themed in dark.** `hooks/useJsonEditorDarkTheme.ts`
    returns a token palette when `isDarkMode` and `undefined` otherwise, so in
    light `json-edit-react` (`ResponseInspector`, `NodeOutputPanel`) shows the
    library's own palette. The dark palette also reads the dead `-dark` names
    and daisyUI's `--color-success`/`-info`. Fixed in slice G (§7.3).
18. **The project tile's tint is broken in its fallback.**
    `WorkspaceProjectPage.tsx:262-263` builds `"var(--aw-primary)" + "20"`, which
    is invalid CSS, so a project with no colour gets no tint at all.
19. **`ButtonSelect` cannot take an `id`, an `aria-label` or option icons.**
    `SelectOption` is `{ value, label }`, and the trigger is named by the
    `label` prop as "{label}: {selected}". Anything that swaps a native
    `Select` for `ButtonSelect` must name it with `label`, and must rewrite
    tests that use `selectOptions` or `getByLabelText(<exact name>)`.

---

## 2. Rules for every Phase 4 surface

Apply these to each file a slice touches.

- **Cards, not ground.** Page content sits in `Card`s (lit plate, 10px radius,
  16px gap between cards). One idea per card. The card title is a short noun
  phrase in sentence case, and an optional one-line `description` sits under it.
- **Rows inside cards.** A boolean setting is a `SwitchRow`. A labelled control
  (select, segmented, number) is a `SettingRow`. A list item is a `ListRow`.
  Rows inside a card run edge to edge, separated by hairlines (`Card flush` +
  `divide-y`).
- **Forms stay forms.** Free-text fields (proxy URL, agent command, environment
  variables) keep `FormField` + `Input` in a grid inside the card body. Don't
  force a text field into a row.
- **Picking one of a few:** use `Segmented` for 2–4 short options. Use
  `ButtonSelect` (option menu) for 5 or more, or for labels longer than about
  16 characters. Native `Select` stays only inside free-form forms where it
  already is (agent prompt mode, extractor forms). Name a `ButtonSelect` with
  its `label` prop and a `Segmented` with `ariaLabel`, both equal to the row
  title (§1.19).
- **Selected row:** `bg-surface-hover` + `aria-current="true"` (or
  `aria-selected` in a listbox) + ink text. The accent goes only on the leading
  icon, if there is one. Never an accent border or wash.
- **Badges:** neutral facts (scope, *Default*, *Active*, counts) are
  `Badge variant="secondary"`. Status hues only for real states (passed,
  failed, running, warning). `intent="success"` only for a button whose action
  is "mark passed" — none exist here, so every create button is the default
  intent.
- **One primary per view.** Create/Run actions are primary. Everything else is
  secondary or ghost.
- **Copy:** sentence case. Ellipsis on actions that open a dialog ("Sign in…").
  No em dashes added in new copy.
- **Radius:** chrome uses only `rounded-(--aw-radius-sm|md|lg|xl)` or
  `rounded-full` for dots and switches. Replace stock `rounded-xs`/`rounded-sm`
  by role: chips → `-sm`, controls and rows → `-md`, cards and menus → `-lg`,
  dialogs → `-xl` (`DESIGN.md` §5).
- **`dark:` sweep:** in every touched file:
  - delete `dark:X-dark` when `X` is present
  - delete `dark:text-(--aw-status-*)` / `dark:bg-(--aw-status-*)/N` /
    `dark:text-status-*` next to `text-status-*` / `bg-status-*/N`
  - delete `dark:*-primary-light*` and `dark:*-(--aw-primary)*` next to the
    same utility on `primary` (`--aw-primary-light` = `--aw-primary`, §1.14)
  - a `dark:X-dark` with **no** light twin (e.g. `dark:bg-surface-dark-raised`
    beside `bg-white`) is a bug: replace both with the token utility
    (`bg-surface-raised`)
  - keep only `dark:` classes that really differ in value. Fold the alpha
    pairs `bg-primary/5 dark:bg-primary/10`, which stop mattering once the
    accent wash is removed per §1.5.

  Never touch `.dark` itself or rename an `--aw-*` token (invariants 1, 12).
- **Wells for code and previews:** a read-only code block, URL preview or
  response body is a well (`bg-well shadow-inset rounded-(--aw-radius-md)`),
  not a bordered overlay box.
- **Loading** (§5.7 of 02): no skeletons on page routes.
  - First fetch: the cards render with their titles. The body shows
    `Spinner size="sm"` + one line of what is happening ("Checking your GitHub
    and GitLab sign-ins…"), with `aria-busy` on the card.
  - Refresh keeps the current rows on screen (the Agents panel already argues
    this, `AgentsSettingsPanel.tsx:277-285`).
  - Busy actions use `Button loading`.
- **Errors** (§5.8 of 02):
  - Action failures go to a toast (sonner, as today).
  - A load or validation failure that blocks a card is a `Notice tone="error"`
    at the top of that card (`role="alert"`).
  - A page-level failure is a `Notice` under `PageTitle`, dismissible.
  - "Only available in the desktop app" is `Notice tone="warning"` in the
    affected card, and the controls stay rendered and disabled. Never a blank
    card.
- **Empty states** say why the space is empty and what fills it:
  `EmptyState` inside the card body (`className="py-6"`) with at most one
  action.
- **Destructive actions:**
  - The trigger is `variant="ghost" intent="error"` (text button) or an
    `IconButton` with an explicit `aria-label`.
  - The confirmation is the existing `ConfirmDialog` with `intent="error"` for
    data loss and `intent="warning"` for reversible disconnects.
  - Confirm labels repeat the verb ("Delete", "Stop tracking").
  - We keep `ConfirmDialog` rather than OpenMouse's in-menu morph (owner-approved, §10.1 #6).
- **Focus:** row actions are visible on `:hover`, on `:focus-within` and when
  the row is selected. Escape inside menus and dialogs returns focus to the
  trigger (Headless UI already does this).
- **Keyboard:** no new `keydown` listeners. Menus, listboxes and dialogs come
  from Headless UI (`Menu`, `Listbox` through `ButtonSelect`, `Dialog` through
  `Modal`/`ConfirmDialog`). Any app shortcut goes through the shortcut
  registry (invariant 11).
- **Live regions:** none are added. `Notice tone="error"` is an alert. Every
  other status text is plain text unless §4.5 says `live`.
- **Behaviour stays put:** a slice changes looks, rows and copy only. Any
  change a user would notice beyond that (a control removed, a column
  dropped, an action moved into a menu, a new confirmation, a renamed label)
  must be one the owner approved (the decisions block at the top, §10). If a
  slice finds it needs one that is not listed, it stops and asks.

---

## 3. Primitives that already cover most of it

| Need | Use | Notes |
|---|---|---|
| Lit plate with a title | `molecules/Card` | Extend with `description` + `flush` (§4.4) |
| Docked side panel | `molecules/Panel docked` | Right panel only |
| Tabs | `molecules/PanelTabs` | Node modal, right panel |
| 2–4 options | `molecules/Segmented` | |
| Option menu | `ButtonSelect` | Owns the float list, keyboard, type-ahead |
| Switch | `atoms/Toggle` | Only through `SwitchRow` on settings surfaces |
| Text, number, textarea | `atoms/Input`, `TextArea` + `molecules/FormField` | |
| Chips | `atoms/Badge` | `secondary` for facts |
| Run/agent status | `molecules/StatusBadge` | After the §4.7 change |
| Empty | `molecules/EmptyState` | |
| Progress | `atoms/Spinner` | |
| Confirm | `molecules/ConfirmDialog` | |
| Page frame | `layout/PageColumn`, `layout/PageTitle` | `PageColumn` gets `size` (§4.8) |
| Code block + copy | `molecules/TutorialCodeBlock` | MCP config snippets |

## 4. New and changed primitives (keep the set this small)

All live in `app/src/components/molecules/` unless noted. Props types go one per
file under `src/types/`, exported from `types/index.ts`, and components are
exported from `molecules/index.ts`. Each gets a case in `molecules.test.tsx` and
a row in `DESIGN_SYSTEM.md`'s inventory.

### 4.1 `SettingRow` and `SwitchRow` (replace `ToggleSetting`)

Implement our own; do not port OpenMouse's `SwitchRow`/`setting-row`. We take
only the measurements.

`SettingRow`: a labelled control on one line.

```text
┌───────────────────────────────────────────────────────────── 16px ┐
│ [icon?]  Title (13/500 ink)                              [control]│  min-h 56, py-3, px-4
│          Description (12/400 secondary, max 64ch)                 │
└───────────────────────────────────────────────────────────────────┘
```

```ts
interface SettingRowProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly icon?: LucideIcon;            // 16px, text-secondary; rarely used
  readonly control: ReactNode;           // right-aligned, shrink-0
  /** Control under the text at full width (long selects, inputs). */
  readonly block?: boolean;
  readonly disabled?: boolean;           // the control shows disabled; the text keeps full contrast (owner, 2026-12-01)
}
```

- Layout: `flex items-start justify-between gap-4 px-4 py-3`. With `block`, the
  layout is `flex-col gap-2`.
- The title is a `<span>` (13/500 ink) and the description a `<p>` (12/400
  secondary). The **caller names the control with its own prop, set to the
  same string as `title`**: `ButtonSelect label={title}`,
  `Segmented ariaLabel={title}`, `Input aria-label={title}`. No `controlId`, no
  render prop: `ButtonSelect` and `Segmented` take no `id`, so a
  `<label htmlFor>` could not reach them anyway (§1.19).

`SwitchRow`: `SettingRow` whose control is `Toggle`, and **the whole row is the
hit target**.

```ts
interface SwitchRowProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;   // was onToggle(): the value is passed
  readonly disabled?: boolean;
  readonly icon?: LucideIcon;
  /** ToggleSetting's old look for dialog forms: no row padding, hover or row-click. */
  readonly bare?: boolean;
}
```

- The `Toggle` gets `aria-label={title}` and `aria-describedby={descriptionId}`.
  Existing tests query `getByRole("switch", { name: "Auto-save" })`, so keep the
  accessible name exactly equal to the title.
- Row click: `onClick` on the row container calls `onChange(!checked)` unless
  `event.target` is inside an `a, button, input, select, textarea, label`, or the
  row is disabled. The row gets `cursor-pointer` and hover `bg-surface-hover`
  only when enabled. The row itself is **not** focusable (the switch is), so
  there is no duplicate tab stop.
- `ToggleSetting.tsx` is deleted and its 8 importers are switched in the same
  commit (§9 slice 0): `CanvasSettingsPanel`, `BackgroundSettingsPanel`,
  `BrowserSettingsPanel`, `NetworkSettingsPanel`, `McpSetupPanel`,
  `VersionHistoryPanel`, `GitRepositoryField`, `CreateWorkspaceModal` (all in
  `components/organisms/`). `onToggle={() => set(!x)}` becomes
  `onChange={set}`. `ToggleSetting` declares its props inline. `SwitchRow`
  gets `types/SwitchRowProps.ts` like every other primitive.
- `SwitchRow` owns its row padding and hover, which only fit inside a
  `Card flush`. Slice 0 does **not** restyle the 8 panels, so it also adds
  `readonly bare?: boolean` to `SwitchRowProps`: no padding, no hover, no
  row-click, which is exactly today's `ToggleSetting` look. Slice 0 passes
  `bare` at all 8 sites. Slices A, B and D drop `bare` when they move the rows
  into `Card flush`. `GitRepositoryField` and `CreateWorkspaceModal` are
  dialog forms and keep `bare`.
- **Tile mode** (02 §3.2: sibling switch rows turning into 96px tiles) is *not*
  adopted. Our rows carry descriptions that a tile cannot hold.

### 4.2 `RowList` + `ListRow`

The list primitive for spec 02 §3.20.

```text
RowList  <ul class="divide-y divide-border">   (inside Card flush)
ListRow  ┌─────────────────────────────────────────────────────────────┐
         │ [leading]  Title (13/500)  [badges]        [trailing][acts] │  min-h 44, px-4 py-2.5
         │            meta (12 secondary, truncate | wrap)             │
         └─────────────────────────────────────────────────────────────┘
```

```ts
interface ListRowProps {
  readonly title: ReactNode;
  readonly meta?: ReactNode;
  readonly leading?: ReactNode;        // icon 16px, status glyph, avatar, index number
  readonly badges?: ReactNode;         // inline after the title
  readonly trailing?: ReactNode;       // always-visible value: duration, StatusBadge, count
  readonly actions?: ReactNode;        // IconButtons / small Buttons
  readonly selected?: boolean;
  /** Makes the row's main area a <button>; actions stay separate buttons. */
  readonly onSelect?: () => void;
  readonly metaWrap?: boolean;         // failures must not be truncated (AgentsSettingsPanel)
  readonly mono?: boolean;             // title in JetBrains Mono (secret names, paths)
}
```

- With `onSelect`, the title, meta and leading parts sit inside one
  `<button type="button">` (full height, `text-left`, focus ring
  `-outline-offset-2`). The `actions` are siblings, never nested in the button.
  This replaces the `div role="button" tabIndex={0}` rows
  (`ScopedEnvironmentList`) and the `onClick` div around a `Card`
  (`WorkspaceProjectPage` workflow rows), neither of which can be operated
  correctly from the keyboard.
- Selected: `bg-surface-hover`, `aria-current="true"` on the button, actions
  always visible. Hover: `bg-surface-hover` on the row.
- Actions: `opacity-0 group-hover:opacity-100 group-focus-within:opacity-100`,
  or always visible when selected or when the row has no `onSelect`. With
  `prefers-reduced-motion`, no fade.
- `RowList` is a `<ul>` with `role` left default, an optional `aria-label`, and
  an optional `empty?: ReactNode` rendered instead of the list when it has no
  children.

### 4.3 `KeyValueList`

The `.om-kv` idea (02 §3.15) in our own build. It replaces `DetailField` and
`DetailsPanel`.

```ts
interface KeyValueItem {
  readonly label: string;
  readonly value: ReactNode;
  readonly mono?: boolean;
  readonly breakAll?: boolean;
  readonly action?: ReactNode;          // e.g. a copy IconButton
}
interface KeyValueListProps {
  readonly items: readonly KeyValueItem[];
  readonly layout?: "inline" | "stacked";  // inline: key left, value right (default)
}
```

- Inline layout: a `<dl>` with rows `flex justify-between gap-4 px-4 py-2.5`,
  hairline separators, `dt` 12px secondary, `dd` 13px ink `tabular-nums`
  right-aligned. Stacked layout (narrow side cards): `dt` above `dd`.
- Values that are unknown render "–". Never an empty cell, never "No
  description": omit the row instead (02 appendix, "real data only").
- `DetailField`, `DetailsPanel` and `SecretDetailsCard`'s field list are deleted
  once their users move to this (slice Z).

### 4.4 `Card` gains `description` and `flush`

- `description?: ReactNode`: a 12px secondary meta line under the title
  (`DESIGN.md` §5 "optional meta line").
- `flush?: boolean`: the body loses its padding (`px-4 pt-2 pb-4` → `pb-1`) so
  rows can run edge to edge. A flush card that also needs prose puts it in a
  `px-4` block.
- There is **no `badges` prop**. A fact about the card ("Active", a count)
  goes in `description`.
- `footer?: ReactNode`: a hairline-topped strip (`border-t border-border px-4
  py-3`, `flex justify-end gap-2`) for card-level actions such as Save, Stop
  tracking or Add.
- The `h4` heading level is wrong under a page `h1` with no `h2`/`h3`. Add
  `headingLevel?: 2 | 3`, **default 2**. Cards inside a `Modal` (node modal,
  run timeline, any dialog) pass `3`, because the modal title is the `h2`.
  Slice 0 changes the default for all 26 files that render `Card`. No test
  pins a card's level (`grep -rn "level:" src --include=*.test.tsx` finds only
  `GitAccountsMenu`'s own `h2`).
- Keep `collapsible` (unmounts the body, `DESIGN.md` §5).

### 4.5 `Notice`

It replaces `ErrorBanner` and the stray `<p className="text-xs
text-status-warning">` and `<p role="alert" className="text-status-error">`
lines (about 25 call sites).

```ts
type NoticeTone = "error" | "warning" | "info";
interface NoticeProps {
  readonly tone: NoticeTone;
  readonly title?: string;
  readonly children: ReactNode;
  readonly onDismiss?: () => void;     // ghost IconButton X, tooltip "Dismiss"
  readonly action?: ReactNode;
  /** Announce a warning/info that appears after a user action. */
  readonly live?: boolean;
}
```

- Look: `rounded-(--aw-radius-md) bg-status-<tone>/10 px-3 py-2 text-body`, a
  16px glyph (`XCircle`/`AlertTriangle`/`Info`) in the tone, ink body text,
  title 13/600 in the tone. No border, no side stripe.
- Roles: `error` is always `role="alert"`. `warning` and `info` have **no
  role** by default, because the status bar is the only live region. Pass
  `live` (→ `role="status"`) only where the text appears in answer to
  something the user just did, and where a test already expects a status
  (e.g. `VersionHistoryPanel.test.tsx:979`, whose message today is a
  `<p role="status">` at `VersionHistoryPanel.tsx:512` /
  `RemoteBranchChooser.tsx:75`).

### 4.6 `FigureStrip` (owner approved: run timeline and project latest run only)

Run summaries as numbers (02 §3.22, "numbers first").

```ts
interface FigureItem { readonly label: string; readonly value: string; readonly unit?: string; readonly meta?: string; readonly tone?: "success" | "error" | "running" }
interface FigureStripProps { readonly items: readonly FigureItem[] }
```

A grid of 2–4 equal columns (2 under a 560px container query). Each figure has
a label (12px secondary) above the value (`text-figure` 30px/600 `tabular-nums`,
ink, or the tone colour only for a failure count above 0), the unit
(13px secondary) after it, and an optional meta line under it. Used by the run
timeline and the project's latest run.

### 4.7 `StatusBadge` loses `role="status"` and `RUN_STATUS` is shared

- Remove `role="status"` and the `aria-label` duplication. The visible text is
  the name. A badge is not a live region. Live announcement stays with the
  status bar.
- New `constants/runStatus.ts`: one map
  `RUN_STATUS_BADGE: Record<RunSummary["status"] | "skipped", { status: StatusBadgeProps["status"]; label: string }>`
  (`RunSummary` from `@shared/types/RunSummary`). **Not** the renderer's
  `types/RunStatus` (`pending|running|success|error|cancelled`), which is a
  different, older union. Project-run and project-item statuses
  (`@shared/types/ProjectRun`, `ProjectRunItem`) are subsets of these keys.
  Check that with a `satisfies` or a typed lookup, not a cast. It replaces
  `HistoryModal`'s `RUN_STATUS_BADGE` and `ProjectRunPanel`'s `STATUS_BADGE`
  (slices F and E delete their local maps).

| Value | Badge status | Label |
|---|---|---|
| `pending` | `idle` | Pending |
| `running` | `running` | Running |
| `completed` | `success` | Passed |
| `failed` | `error` | Failed |
| `cancelled` | `skipped` | Cancelled |
| `interrupted` | `warning` | Interrupted |
| `skipped` | `skipped` | Skipped |

  Node results in the timeline (`passed`, `failed`, `skipped`, `running`,
  `pending`) go through a second small map in the same file,
  `NODE_RESULT_BADGE`: passed → success "Passed", failed → error "Failed",
  skipped → skipped "Skipped", running → running "Running", pending → idle
  "Pending", anything else → idle with the raw value. `timelineBadgeStatus`
  in `utils/runTimeline.ts` is rewritten to read it, and its return type
  gains `"running" | "skipped"`.
- `cancelled` → `skipped` (neutral), owner-approved.
- Tests that rely on the role: `molecules.test.tsx:727-751` (rewrite to
  assert there is **no** `role="status"` and the text is visible) and
  `ProjectRunPanel.test.tsx:120,172` (`getByLabelText(…, { selector: "li
  [role=status]" })` → `within(list).getByText("Failed")`).

### 4.8 `PageColumn` gets `size`, `PageTitle` gets the doctrine weight

- `size?: "wide" | "narrow"`: wide = 1160px (default), narrow = **880px**,
  still centred. App settings and version history use narrow. Environments,
  Secrets, Project and Tutorials use wide.
- `PageTitle`: `font-semibold tracking-[-0.01em]` (no `font-bold
  tracking-tight`). Drop the redundant `dark:` classes. Add an optional `meta`
  slot under the subtitle, for "2 workflows" on the project page, so it stops
  floating in the ASCII field at the top right. `TutorialLibrary`'s own title
  copies the same `font-bold tracking-tight`. Slice I fixes it.

### 4.9 `FormField` names its control

The fix for §1.3, in slice 0, because every slice relies on it.

- New `components/atoms/fieldControlContext.ts`:
  `FieldControlContext = createContext<{ id: string; describedBy?: string } | null>(null)`
  and `useFieldControl()`.
- `FormField` wraps `children` in the provider with its `useId()` id and the
  hint/error id. It moves `id` and `aria-describedby` **off** the wrapping
  `<div>`.
- `Input`, `TextArea`, `Select` and `Toggle` read `useFieldControl()`. With no
  explicit `id`, they use the context id. They also set `aria-describedby`
  from it unless one was passed. An explicit `id` still wins.
- Only the first control under a `FormField` should take the id. A
  `FormField` that wraps two controls (search for them) gives the second an
  explicit `aria-label`, or is split.
- Tests: `molecules.test.tsx` adds "`getByLabelText(label)` returns the
  input / the switch". Then run the **whole** suite: names that appear can
  make a `getByRole(…, { name })` match twice. Fix such a test by scoping it
  with `within`, never by removing the name.
- This is not a visual change. It is listed in §10 so the owner knows that
  screen-reader names appear on about 200 fields.

### 4.10 `ActionMenu` (a button that opens a list of actions)

Three places need a menu of *actions*, not a value: the run-history ⋯ menu
(§8.1), the project's "Report" menu and its "Assign existing…" menu (§6.4).
`ButtonSelect` picks a value and shows it, so it is the wrong tool. Today
the only button-triggered Headless `Menu` is `CanvasToolbarOverflowMenu`,
which is welded to the toolbar. Build one molecule on the same pattern, so
three slices do not hand-roll three menus.

```ts
interface ActionMenuItem {
  readonly label: string;
  readonly icon?: LucideIcon;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly intent?: "error";          // destructive row: icon + label in status-error
  readonly separatorBefore?: boolean;
}
interface ActionMenuProps {
  /** Accessible name of the trigger and the list, e.g. "More actions for run abc123". */
  readonly label: string;
  /** Visible trigger text. Without it the trigger is a 30px ghost ⋯ icon button. */
  readonly text?: string;
  readonly icon?: LucideIcon;         // trigger icon; default MoreHorizontal
  readonly items: readonly ActionMenuItem[];
  readonly variant?: "secondary" | "ghost";   // only with `text`; default secondary
}
```

- Copy the structure of `organisms/CanvasToolbarOverflowMenu.tsx`:
  `<Menu>`, `<MenuButton as={Button} aria-label={label}>`, and
  `<MenuItems anchor="bottom end" aria-label={label} className="z-50
  min-w-[180px] overflow-hidden p-1 focus:outline-hidden
  rounded-(--aw-radius-lg) bg-surface-float shadow-float">`.
- Items are Headless `MenuItem` buttons, 32px tall, `rounded-(--aw-radius-md)`,
  `data-focus:bg-surface-hover`, 16px icon, 13px label. `separatorBefore`
  renders a `MenuSeparator className="my-1 h-px bg-border"`.
- Headless UI owns the keyboard and focus return. No listeners of its own.
- Tests (`molecules.test.tsx`): opens on click, items are `menuitem`s with
  their names, choosing one calls `onSelect`, a disabled item does not, and
  an `error` item carries the error class.

---

## 5. App settings (`/settings/:section`)

Shared frame (`pages/AppSettingsPage.tsx`):

- `PageColumn size="narrow"`. `PageTitle` (icon, title, subtitle) as today. Then
  the panel, which renders a `space-y-4` stack of cards.
- Remove the per-section `width` field from `AppSettingsSectionMeta`,
  `constants/appSettingsSections.ts` and the wrapper `<div className={width}>`.
- Suspense fallback: `Spinner size="sm"` centred in a 120px block (as today, but
  smaller).
- Section title "MCP Server" → "MCP server". Slice A updates the four places
  that pin it (§1.16): `e2e/settings-pages.spec.ts`,
  `e2e/accessibility.spec.ts`, `layout/sidebar/SettingsContent.test.tsx` and
  `pages/__tests__/AppSettingsPage.test.tsx`.
- A new last section, **About** (`about`, icon `Info`), comes with slice K
  (§5.9).
- A panel's intro paragraph, where one exists (Agents, Git accounts), is a
  `text-body text-text-secondary max-w-[64ch]` lead above the first card. Its
  page-level action (Refresh) goes on the first card's header, not beside the
  paragraph.

### 5.1 Canvas (`CanvasSettingsPanel`)

| Card | Rows |
|---|---|
| **Appearance** | `SettingRow` "Theme" (current description) → `ButtonSelect` `THEME_OPTIONS`, `w-56` |
| **Saving** | `SwitchRow` "Auto-save" ("Save changes automatically about 700 ms after you stop editing." keep verbatim: `CanvasSettingsPanel.test.tsx:38` and hazard 06 §2.7) |
| **Canvas** — *How the canvas responds to the mouse and trackpad.* | `SettingRow` "Left-drag on empty canvas" → `Segmented` [Pan · Box-select] (`ariaLabel` "Left-drag on empty canvas"); `SwitchRow` "Wheel zooms"; `SwitchRow` "Snap to grid"; `SettingRow` "Grid size" → `Input type=number` `w-24` (only while snap is on, as today); `SwitchRow` "Contextual canvas tips"; `SwitchRow` "Show minimap" |

- Risk: none to core features. The theme setter and prefs store are unchanged.
- Tests: `CanvasSettingsPanel.test.tsx` queries switch names, "Follow system" and
  the option names. They are unaffected if the names stay. Add a test that
  clicking the row text toggles the switch.
- Sweep: 6 `dark:`.

### 5.2 Background (`BackgroundSettingsPanel`)

- One card, **When the window closes**, with two `SwitchRow`s: "Keep running in
  the tray" and "Open at login" (descriptions verbatim, Linux note included).
- `settings === null`: the rows are disabled, plus `Notice tone="warning"`
  (no `live`) "These settings are only available in the desktop app." at the
  top of the card.
- Failure: toast (as today).
- Sweep: 0.

### 5.3 Browser (`BrowserSettingsPanel`)

- One card, **Browser steps**:
  1. `SettingRow` "Browser", described as "Runs use a fresh, empty profile…".
     The control is a `ButtonSelect` with options Automatic (…), Google Chrome,
     Microsoft Edge, Playwright Chromium, each suffixed "(not found)" as today,
     `w-64`.
  2. `Notice tone="warning"` for "chosen browser missing" or "none found", under
     the row inside the card.
  3. `SwitchRow` "Show the browser during runs".
- Load error: `Notice tone="error"` in place of the card.
- The `ButtonSelect` gets `label="Browser"` (its name becomes "Browser:
  Automatic…").
- Tests: `BrowserSettingsPanel.test.tsx` **must be rewritten** in three
  places. Today it relies on the native select, whose options are always in
  the DOM:
  - `:23-24` `getByRole("option", …)` with the list closed → click the
    trigger (`getByRole("button", { name: /^Browser:/ })`) first
  - `:31` `selectOptions(combobox, "msedge")` → open, then click the option
    "Microsoft Edge"
  - `:37` `selectOptions(combobox, "")` → open, then click the "Automatic…"
    option
- Sweep: 4.

### 5.4 Updates (`UpdateSettingsPanel`)

| Card | Content |
|---|---|
| **This version** | `KeyValueList`: Installed `v1.4.0`, Latest `v1.5.0` (row omitted when unknown), Last checked "10 minutes ago". Status line (`statusLine()`) as the card `description`. While downloading: a progress track `h-1.5 bg-well shadow-inset rounded-full` with an accent fill, `role="progressbar"` + `aria-valuenow`. Footer: the `ActionRow` buttons (one primary at most) + "Show update log" as `Button variant="ghost" size="sm"` (not an underlined raw `<button>`). Error → `Notice tone="error"` |
| **Update behaviour** | `SettingRow block` "When a new version exists" → `Segmented` [Automatic · Notify me · Manual only] (filtered by `supportsAutoInstall`); the description is the *selected* option's description; the verification note is a 12px secondary line under it |

- Replaces the raw radio fieldset and the `fallow-ignore` comment at the file's
  top. Keyboard: Segmented buttons are tab stops (not a radio group). That is
  acceptable for three options and matches the other pickers.
- Tests: `UpdateSettingsPanel.test.tsx` uses `getByText("Manual only")` + click
  and `getByText("Notify me")`. Both still pass. Restart and install are found
  by role and name, also unchanged.
- Sweep: 12 `dark:`, 1 `rounded`.

### 5.5 Network (`NetworkSettingsPanel`)

| Card | Content |
|---|---|
| **Proxy** | Unchanged field grid (`FormField` + `Input`, mono for URL/bypass) |
| **Certificate authorities** (rename from "Trusted certificate authorities") | `SwitchRow` "Trust the operating system's certificates"; `RowList` of CA files: `ListRow mono` path + `IconButton` remove (`aria-label "Remove <file>"` as today); `empty` → nothing; card footer `Button secondary` "Add CA certificate (PEM)…" |
| **Client certificates** | Description = the mTLS sentence; one bordered-free sub-block per certificate separated by `divide-y`, each a 2-column `FormField` grid + "Remove" ghost error button; footer "Add client certificate" |

- Page-level: `Notice tone="error"` for `problem`, then a right-aligned
  **primary Save**. This is a settings-form submit, not a workflow save path:
  network settings have always been explicit-save because main validates the
  files (hazard 06 §2.7 is about workflows). Keep it.
- Tests: `NetworkSettingsPanel.test.tsx` uses buttons "Add CA certificate" and
  "Save". Unchanged.
- Sweep: 6.

### 5.6 MCP server (`McpSetupPanel` + `AgentConnectionsPanel`)

| Card | Content |
|---|---|
| **Server** | `SwitchRow` "Enable local MCP server" (description verbatim). When running: `KeyValueList` row "Address" (mono `config.url`, copy `IconButton`), row "Token" (value "Set · stored in your user data folder" + action `Button secondary size=sm` "Regenerate token…" → existing `ConfirmDialog intent="warning"`). Unavailable → `Notice warning` (no `live`) |
| **Connect your agents** (from `AgentConnectionsPanel`) | `description` = the "Adds APIWeave to each agent's own user settings…" sentence; header actions: "Connect all" (secondary, when >1 pending) + refresh `IconButton` ("Check again"); `nodeProblem` → `Notice warning`; error → `Notice error`; `RowList`: `ListRow` title = client name, `badges` = state `Badge` (`connected` → success, `outdated` → warning, others → secondary), `meta` = mono `configPath` + detail, `actions` = Connect/Replace (secondary) or Disconnect (ghost) |
| **Manual setup** | Two `TutorialCodeBlock`s ("Launcher config", "Direct HTTP config") with their notes; `collapsible`, **expanded by default** (no visibility change) |
| **Agent runs** | `SwitchRow` "Skip secret approval for agent runs"; then a sub-heading row "Remembered approvals" (13/600) + description; `RowList` of approvals: title `workflowName`, badges `agent`, meta "Secrets: … · To: …", action ghost "Revoke"; `empty` → muted line "No remembered approvals." |

- Risk: none. MCP enable/disable/token handlers are untouched.
  `AgentConnectionsPanel` keeps its own data hooks. It renders the card *body*
  and header actions, and the card frame moves into `McpSetupPanel`.
- Tests: `McpSetupPanel.test.tsx` uses buttons "Replace", "Disconnect" and
  `/revoke/i`. Unchanged.
- Sweep: 15 + 9 `dark:`, 3 `rounded`.

### 5.7 Agents (`AgentsSettingsPanel`)

- Lead paragraph (no Refresh beside it).
- `CodeMapCard` stays its own card (sweep only, 2 `dark:`).
- Card **Agents**, header action ghost "Refresh":
  - First load: spinner row.
  - Empty: `EmptyState` "No agents configured" (as today).
  - Otherwise `RowList` of `ListRow`:

    | Part | Content |
    |---|---|
    | title | agent name |
    | `badges` | "Default" as a `secondary` Badge, replacing accent text |
    | `meta` | detail; `metaWrap` when `broken`, per the comment at `:524-536` |
    | `trailing` | `StatusBadge` |
    | `actions` | Install / Make default / Edit / Remove or Reset, as today |

  - Footer: `Button secondary` "Add custom agent" (disabled when unavailable).
- Add/edit form: its own card under it, **Add custom agent** or **Edit
  <name>**. It holds the same `FormField` grid (native `Select` for prompt mode
  stays, as it is a plain form field) and a footer with Cancel (ghost) and
  "Add agent"/"Save agent" (primary). Opening it scrolls it into view and
  focuses the first field.
- `ConfirmDialog` for remove/reset is unchanged.
- Tests: `AgentsSettingsPanel.test.tsx` (check it for structure queries, e.g.
  the `li` count).
- Sweep: 6 `dark:`, 1 `rounded`.

### 5.8 Git accounts (`GitAccountsSettingsPanel`)

- Lead paragraph. The first card carries the ghost "Refresh" header action.
- One card per CLI:
  - title `tool.cliName`, unchanged
  - `description` = the `GitCliState` sentence
  - header action "Sign in…" (secondary)
  - body = `RowList` of `GitAccountRow`, reworked: `GitAccountRow` stays the
    renderer, because `GitAccountsMenu` shares it, but it is placed inside a
    `ListRow`-compatible `li` with the meta "Used by …" / "No workspace uses
    this account."
  - `problem` → `Notice warning`
  - the glab note is a 12px secondary line at the top of the GitLab card body
  - empty → `EmptyState` compact "No GitHub account is signed in."
- `failure` → `Notice error` above the cards.
- Tests: `GitAccountsSettingsPanel.test.tsx`.
- Sweep: 5 + `GitAccountRow` 2 + `GitCliState` 2.

### 5.9 About (new section, slice K)

Owner decision: the version/About entry leaves the footer strip for the
sidebar footer and a Settings page. The dialog stays, because the command
palette ("About APIWeave", `CommandPalette.tsx:34-38`) and the sidebar entry
open it.

- Split `organisms/AboutDialog.tsx`. Move `AboutHeader`, `AboutBody` and the
  acknowledgements into a new `organisms/AboutContent.tsx`, which takes
  `{ info, loadError, copied, onCopy }`. `AboutDialog` renders it inside its
  `Modal` exactly as today (its tests must pass unchanged).
- New `organisms/AboutSettingsPanel.tsx`, lazy-registered in
  `AppSettingsPage`'s `APP_SETTING_PANELS` under `about`:
  - It calls `useAppInfo(true)` and holds its own `copied` state.
  - Card **APIWeave**: `AboutContent`. Footer: "Copy diagnostics"
    (secondary, **not** primary: a settings page has no primary here).
  - Loading: `Spinner sm` + "Reading version details…". Error: `Notice error`.
- `constants/appSettingsSections.ts`: add `about` **last** (`icon: Info`,
  title "About", subtitle "Version, platform and where your data lives"). The
  sidebar list renders object order, so last means last.
- Tests: a new `AboutSettingsPanel.test.tsx` (renders the version, copy
  diagnostics). `AppSettingsPage.test.tsx` gets an `about` row.
  `SettingsContent.test.tsx` gets the new link.

---

## 6. Workspace pages

### 6.1 Environments (`WorkspaceEnvironmentsPage` and its organisms)

Today: a 2/3 + 1/3 grid. Hairline `<details>` groups hold a hand-rolled row
list (accent-bordered selection, hover-only actions, raw "+ Add" link buttons,
green/amber scope badges). The right column has a `DetailsPanel` card and a
floating `EmptyState`. Create and edit replace the list with `EnvironmentForm`.

Target (`PageColumn` wide):

- `PageTitle`:
  - icon `Globe` (today it is `Settings`, which does not match the sidebar)
  - title "Environments", subtitle = workspace name
  - **actions**: primary "New environment" (`Plus`), moved off the list's own
    toolbar row
- `Notice error` (dismissible) under the title, replacing `ErrorBanner`.
- Grid `lg:grid-cols-[minmax(0,1fr)_320px] gap-4`. Left column:
  - **One `Card flush` per workspace**, not `<details>`. Title = workspace
    name. Description = "Active · editable here · 3 environments" for the
    active workspace, "Copy or move only · 1 environment" for the others
    (`Card` has no badge slot, §4.4). `collapsible` with `defaultExpanded` true
    for the active workspace and false for the others (owner-approved; today
    all are open). These cards replace `WorkspaceGroupSection`'s `<details>`.
    Rewrite `WorkspaceGroupSection` to render the `Card`, keeping its name
    and props.
  - Body `RowList` → `ListRow onSelect`:

    | Part | Content |
    |---|---|
    | title | name |
    | `badges` | "Default" (`secondary` Badge + `Star` 12px); the scope badge is dropped, since every row here is a workspace environment |
    | `meta` | description (omitted when empty) |
    | `actions` | Edit (`Pencil`, active workspace only), Duplicate, Move, Delete (active only) |
    | trailing chevron | removed (the row is the button) |

  - Empty, active workspace: `EmptyState` "No environments yet" with the action
    "New environment" (secondary, since the primary is in the title).
- Right column, sticky at `top-6`: `Card` titled with the env name containing a
  `KeyValueList layout="stacked"`:
  - Workspace
  - Description (omitted when empty)
  - Variables: count + the first 5 keys as mono chips
  - Base environment, if set

  Nothing selected: `Card` with `EmptyState` "Select an environment" (inside a
  card, not floating). Under 1024px the details card goes below the list.
- **Delete confirmation (new):** `ConfirmDialog intent="error"` "Delete
  <name>?" / "Workflows that select it fall back to no environment. This cannot
  be undone." / "Delete". Owner-approved behaviour addition. Hold the target
  in page state (`deleteTarget`), as `ScopedSecretList` does. Move today's
  `handleDeleteEnv` body (`WorkspaceEnvironmentsPage.tsx:215-235`) into the
  confirm handler unchanged, including the "Cannot delete the default
  workspace environment" guard. Add a page test: clicking Delete opens the
  dialog, Cancel does not call `apiweave.environments.delete`, and confirming
  does.
- **Create/edit (`EnvironmentForm`, 523 lines, 24 `dark:`, 6 `rounded`)**: keep
  the inline swap (no modal). The form becomes:
  - Card **Details**: Name, Description, Base environment (`ButtonSelect`),
    Swagger URL
  - Card **Variables**: the existing key/value editor, restyled in place:
    the rows lose their bordered overlay boxes and take the
    `molecules/KeyValueEditor` look (well inputs, ghost remove `IconButton`).
    Do **not** import or edit `KeyValueEditor`, which slice G owns.
  - The workspace-scoping checkbox list, only where `showAllowedWorkspaces`
    (never on this page) → sweep only.
  - Card footer: Cancel (ghost) + Create/Save (primary, `loading`).
- Risks: environment selection for runs reads `EnvironmentStore` and is
  untouched. Keep the active-workspace-first sort and the
  per-workspace fan-out (`refreshEnvironments` comment).
- Tests:
  - `pages/__tests__/WorkspaceEnvironmentsPage.test.ts`
  - `organisms/__tests__/WorkspaceEnvironmentsPage.test.tsx`
  - `EnvironmentForm.test.tsx`
  - e2e `settings-pages.spec.ts` (heading level 1 "Environments": keep)
  - `accessibility.spec.ts` (axe on settings pages)

  `organisms/__tests__/WorkspaceEnvironmentsPage.test.tsx:19-20` reads the
  page source for "New Environment". Change it to "New environment".
  `IconButton`'s `tooltip` is its `aria-label` (`atoms/IconButton.tsx:79`), so
  give each row action a tooltip that names the row ("Delete staging"). Keep
  every existing `aria-label`/tooltip string a test queries.
- Sweep:

  | File | `dark:` | `rounded` |
  |---|---|---|
  | `ScopedEnvironmentList` | 11 | 1 |
  | `WorkspaceGroupSection` | 4 | 2 |
  | `EnvironmentForm` | 24 | 6 |
  | page | 1 | – |

  The scope badge is dropped (above), so delete `atoms/EnvironmentScopeBadge.tsx`,
  `types/EnvironmentScopeBadgeProps.ts`, and their `atoms/index.ts` /
  `types/index.ts` exports (`design-tokens.test.ts` checks that every atom
  file is exported, so file and export go together).

### 6.2 Secrets (`WorkspaceSecretsPage`, `WorkspaceSecretGroups`, `ScopedSecretList`, `SecretDetailsCard`, `SecretForm`)

Same frame as 6.1:

- `PageTitle` actions: primary "Add secret".
- One `Card flush` per workspace (same descriptions), body `RowList`:

  | Part | Content |
  |---|---|
  | title | `mono` secret name |
  | `meta` | "Updated Nov 30, 2026, 11:00" |
  | `actions` | Duplicate, Move, Delete (active only) |

  The `<table>` goes, and so does the Scope column (always "Workspace" here;
  `WorkspaceSecretGroups.tsx:51` passes `scopeType="workspace"`).
  Owner-approved. The Scope column was the only user of `components/ScopeBadge.tsx`
  (an accent `primary` badge), so delete it and `types/ScopeBadgeProps.ts`
  (+ its `types/index.ts` export) after a `grep -rn ScopeBadge src` confirms
  that. `meta` uses the existing `secret.updatedAt` through
  `utils/formatTimestamp`.
- The div spinner (`ScopedSecretList.tsx:216`) → `Spinner`.
- Error → `Notice`.
- `src/__tests__/task10-secret-write-only.test.ts:42-49` reads
  `components/SecretForm.tsx` and requires `fetchScopedPublicKey(`,
  `postScopedEncryptedSecret(` and `encryptSecretValue(`. A sweep must keep
  those calls in that file.
- `DuplicateItemDialog`, `MoveToWorkspaceDialog` and `MoveToWorkspaceFields`
  are sweep only. `MoveToWorkspaceDialog` is shared with the sidebar
  (`layout/sidebar/SidebarRowDialogs.tsx`), so no layout or copy change; run
  e2e `sidebar-row-actions`.
- Details card: `KeyValueList stacked` (Workspace, Key name mono, Status
  "Set · encrypted and write-only", Created, Updated, Key ID mono breakAll).
- Add secret stays a `Modal size="sm"` with `SecretForm` (the value input must
  not live on the page).
- Delete already has `ConfirmDialog` (keep).
- Tests: `ScopedSecretList.test.tsx` uses labels "Duplicate to another scope"
  and "Move to another workspace". Keep those `aria-label`s.
- Sweep: `ScopedSecretList` 11/0. Page and the rest are small.

### 6.3 Version history (`WorkspaceVersionHistoryPage`, `VersionHistoryPanel`)

Today: `max-w-2xl`, and an inner `Panel` repeating the page title. Inside it,
dividers separate the toggle, the sync card, the remote and Stop tracking.

Target (`PageColumn size="narrow"`; the inner `Panel` is removed):

| State | Cards |
|---|---|
| Unavailable | One card **Version history**: `Notice warning` (no `live`) "only available in the desktop app" |
| Loading | One card with `Spinner sm` + "Reading this workspace's git status…" |
| Untracked | Card **Track this workspace**: the explanatory sentence + footer primary "Track this workspace" |
| Tracked | Card **Sync**: `GitSyncStatusCard` (unchanged component, shared with `GitSyncControl`'s popover) + `SwitchRow` "Commit automatically" on top (or `GitAuthorForm` when `identity_missing`) · Card **Remote**: `KeyValueList` Remote (mono, breakAll, "Not connected" → omit and show the connect form), Branch (mono); actions in the footer: "Switch branch…" (ghost), "Disconnect" (ghost, error intent, confirm warning); connect form (`GitRemotePicker` + `RemoteBranchChooser` + primary "Connect to remote") in the body when not connected; account picker + sign-in buttons for https remotes · Card **Danger zone** → title "Stop tracking", description "Deletes this workspace's local git repository and every commit in it.", footer ghost-error "Stop tracking…" (existing confirm) |

- `PanelMessage` errors → `Notice error` above the cards. Notices → `Notice
  warning live`. They appear after an action, and
  `VersionHistoryPanel.test.tsx:979` expects `findByRole("status")`.
- The page keeps its `PageTitle` "Version history (git)". It is pinned by
  `e2e/git-sync-status.spec.ts:24` and `e2e/accessibility.spec.ts:108`. Only
  the inner duplicate `Panel` goes.
- Risks: git operations untouched. Four children are shared outside this
  page, so this slice changes only their `dark:` duplicates and `rounded*`,
  never their markup, props or copy:
  - `GitSyncStatusCard` (the sidebar `GitSyncControl` popover)
  - `GitRemotePicker` and `RemoteBranchChooser` (`OpenWorkspaceFromGitModal`)
  - `GitAuthorForm` (`MergeView`, `WorkspaceSyncStops`)

  The cards wrap them.
- Disconnect and Stop tracking already confirm
  (`VersionHistoryPanel.tsx:532-555`). Keep both dialogs as they are.
- Tests: `VersionHistoryPanel.test.tsx`,
  `organisms/__tests__/OpenWorkspaceFromGitModal.test.tsx`,
  `organisms/MergeView.test.tsx`, e2e `git-sync-status.spec.ts`,
  `git-sync-merge.spec.ts`.
- Sweep: `VersionHistoryPanel` 4, `GitSyncStatusCard` 5, `GitAuthorForm` 1.

### 6.4 Project (`WorkspaceProjectPage`, `ProjectRunPanel`)

Today:

- The breadcrumb row reads "Back / Personal / Personal / Shop API".
- The colour tile builds its tint by appending a hex alpha to a hex.
- "2 workflows" floats at the top right over the ASCII field.
- One big **Project runs** card holds a native select, the run, the latest
  run's items, and the history as full-width ghost buttons.
- Workflow rows are `onClick` divs around padded `Card`s (a double padding of
  32px).
- The empty state has a hand-rolled dropdown.

Target (`PageColumn` wide):

- **Drag row `head`:** Back (ghost, no-drag) then the crumbs "Projects ›
  <name>", plain text as today (none of today's crumbs is a link). Drop the
  org and workspace crumbs, since the sidebar already shows the workspace.
- **`PageTitle`:**
  - icon tile `h-10 w-10 rounded-(--aw-radius-md)` with
    `background: color-mix(in srgb, <color> 14%, transparent)`, no border. The
    project colour is user data, so a style value is allowed. The fallback is
    `var(--aw-primary)` inside the same `color-mix`, which also fixes the
    invalid `"var(--aw-primary)" + "20"` (§1.18).
  - title, subtitle = description
  - `meta` "2 workflows"
  - actions (owner-approved move): primary **Run project** (`Play`, disabled
    while running), and an environment `ButtonSelect` beside it with
    `label="Environment"` and "No environment" first. Its accessible name
    becomes "Environment: <selected>". `ProjectRunPanel.test.tsx:93,148,180`
    find it by `getByLabelText("Environment for the project run")` and drive
    it with `selectOptions`. Rewrite them to click
    `getByRole("button", { name: /^Environment:/ })` and then the option.
- **Card "Latest run"** (when any run exists):
  - header: `StatusBadge` + "Nov 30, 2026, 11:00 · Local" as description
  - header actions: Cancel (secondary error, while running), and an
    `ActionMenu text="Report" icon={Download}` (items "JUnit XML", "HTML
    report") when finished. Today these are two inline buttons
    (`ProjectRunPanel.tsx:228-248`). Owner-approved under "exports into an
    overflow menu".
  - `FigureStrip` (owner-approved): Workflows *n*, Passed *n*, Failed *n*,
    Duration
  - body `RowList`, one `ListRow` per item: leading index `tabular-nums`,
    title workflow name, trailing duration + `StatusBadge`, action ghost "Open
    run"
- **Card "Run history"** (when more than one run): `RowList` of `ListRow
  onSelect` with leading `StatusBadge`, title date · environment, trailing "1/2
  passed" `tabular-nums`, `selected` on the shown run. This replaces the
  full-width ghost buttons with `aria-current`.
- **Card "Workflows"**, header actions: secondary "New workflow…" (opens the
  existing `PromptDialog`) and `ActionMenu text="Assign existing…"
  variant="ghost"` whose items are the unassigned workflows (each calls the
  existing `handleAssignWorkflow`). Only shown when there are any:
  - body `RowList` → `ListRow onSelect` (navigate) with leading `FileText`,
    title name, meta description, trailing "2 nodes"
  - empty → `EmptyState` "No workflows in this project" with action "Create
    workflow" (primary allowed because Run project is disabled with no
    workflows; otherwise secondary)
  - the hand-rolled dropdown and its `showAssignDropdown` state are deleted.
    The empty state offers the same `ActionMenu` beside "Create workflow".
- Copy: "Create workflow in project" → "New workflow"; the PromptDialog title
  becomes "New workflow in <project>" and the submit "Create and assign" →
  "Create".
- Risks:
  - `onOpenRun` → `CanvasStore.openWorkflowHistory` + navigate is unchanged.
    It is how a project run opens on the canvas (canvas stays mounted,
    invariant 2: navigation only).
  - `onProjectRunChanged` subscription unchanged.
  - The `noDragStyle` on Back must stay (invariant 9).
- Tests: `ProjectRunPanel.test.tsx` (its `[role=status]` queries were already
  switched in slice 0; the environment queries change as above; the "Run
  project" and "Cancel" names stay), `sidebar-row-actions.spec.ts`. The page
  has no unit test. Add `pages/__tests__/WorkspaceProjectPage.test.tsx`
  covering: Run project is in the title row, "Assign existing…" lists only
  unassigned workflows, and choosing one assigns it.
- Sweep: page 24 `dark:` / 3 `rounded`, panel 7/1.
- `ProjectRunPanel` is split, and the split is decided, not optional:
  - New hook `hooks/useProjectRun.ts` holds what the panel holds today: the
    environment choice, start, cancel, the runs list and the
    `onProjectRunChanged` subscription, and the missing-run-inputs handling
    (`MissingRunInputsStore`, `refusedRunInputs`). Move the code; do not
    rewrite it.
  - The page calls the hook and renders the title-row controls.
  - `organisms/ProjectRunPanel.tsx` is renamed `ProjectRunCards.tsx` (and its
    props type and test with it). It takes the hook's result as props and
    renders the Latest run and Run history cards.

### 6.5 Tutorials (`TutorialPage`, `TutorialLibrary`, `TutorialLessonView`)

Today: `PageColumn fill`. A ~250px library column wraps its own title ("Learn
the workflow, one feature at a time." over three lines; open follow-up "library
column is narrow"). The "Start here" block is a lit card. The lesson pane
centres an `EmptyState`.

Target:

- Library column **320px** fixed at ≥1024px, lesson column
  `max-w-[72ch]` (reading measure). The title block uses `PageTitle` styles
  (600 weight, not bold). "Back to workspace" moves to the drag row `head`
  (ghost, no-drag) at every width, instead of competing with the title.
- Library list rows: keep the custom lesson row (state glyph + title + meta) but
  adopt `ListRow` spacing and selection (`bg-surface-hover`, `aria-current`).
  The chapter headings keep 12/600 secondary, never uppercase.
- "Start here" card: keep. The primary "Start lesson" is the one primary on the
  page.
- "Pick a lesson" empty state sits inside the lesson column at the top, not
  vertically centred.
- Sweep, per file (`dark:` / `rounded`):

  | File | `dark:` / `rounded` |
  |---|---|
  | `TutorialLibrary` | 19/1 (also fix its `font-bold tracking-tight` title, §4.8) |
  | `TutorialLessonView` | 16/1 |
  | `TutorialStepList` | 7/0 |
  | `TutorialCodeBlock` | 6/1 |
  | `TutorialPage` | 3/0 |

  `TutorialCodeBlock` is swept here only. MCP, `CodeMapCard` and
  `HttpScriptsEditor` reuse it unchanged. Its `role="status"` "Copied" cue
  stays.
- The "Back to workspace" button in the drag row carries `noDragStyle`
  (invariant 9).
- Risks: tutorial routing (`TutorialHashRouter`), practice/companion and
  progress storage are untouched. `TutorialCompanion.tsx` belongs to the
  shell bug-fix work. Do not edit it.
- Tests: `TutorialPage.test.tsx` (381 lines, heading focus via refs: keep
  `headingRef`/`libraryHeadingRef` on the `h1`s), `TutorialHashRouter.test.tsx`,
  e2e `tutorial.spec.ts`.

---

## 7. Node modal and inspector panels

The node modal is chrome (`DESIGN.md` §7, the exception stops at the modal). It
keeps its structure:

- full-screen `Modal`
- title bar with Previous/Next
- request bar
- `PanelTabs`
- `Allotment` config|response split (min 360/340)
- Cancel/Save footer

Hazard 06 #15 says **no masonry and no layout change in the inspector**.
Phase 4 changes materials and rows only.

### 7.1 Shell (`NodeModalShell`, `NodeModalTitleBar`)

- **Request bar:** remove `bg-surface-raised/95 backdrop-blur-sm` → opaque
  `bg-surface-raised`. It stays sticky.
- **Title bar:**
  - icon tile: `rounded-(--aw-radius-md) bg-well text-text-secondary` (was
    accent icon on an overlay with a border)
  - the name `Input` reads as a heading at rest: no well until hover or focus.
    The current override classes fight the field look; give `Input` a
    `variant="bare"` (well appears on `:hover`/`:focus-visible`) rather than
    piling overrides
  - the type `Badge` stays `secondary`
- **Response pane header:** DM Sans 12/600 (not mono), no
  `bg-surface-overlay` band, hairline bottom only.
- **Collapsed response rail:** hover `bg-surface-hover text-text-primary` (no
  accent wash). The vertical label in DM Sans.
- Footer unchanged (Cancel ghost, Save primary). This Save applies the draft to
  the workflow, which then autosaves. It is not a new save path.
- Delete `NodeModalHeader.tsx`, `NodeModalFooter.tsx` and their `index.ts`
  exports (dead). Delete the two tests in `components/NodeModal.test.ts`
  ("uses focus-visible outlines…" and "uses cursor-pointer…", `:257-272`)
  that read those files. The rest of that file reads other sources
  (`NodeModalShell`, `HttpRequestOutputPanel`, `Badge`). Keep every pattern
  it asserts, e.g. `key={nodeId}` in `NodeModalShell`.

### 7.2 Config panels (one rule set for all node types)

- Each tab body is a `space-y-4` stack of `Card`s (already true for most) with
  `headingLevel={3}`.
- **Every boolean is a `SwitchRow` in a `Card flush`.** No `FormField` +
  `Toggle`. This fixes the unnamed switches (§1.3). Example: HTTP Settings →
  Card **Request settings**:
  - `SettingRow` Timeout → `Input type=number w-24` + "s" unit
  - `SwitchRow` Follow redirects
  - `SwitchRow` SSL verify
  - `SwitchRow` Use cookie jar (desc)
  - `SwitchRow` Continue on failure (desc)
  - `SettingRow block` Expected status → `Input mono`

  Retry card: `SwitchRow` "Retry this request", then the field grid while on.
- Previews, code, URL and "Full URL preview" boxes → wells
  (`bg-well shadow-inset rounded-(--aw-radius-md) p-3 font-mono text-xs`).
- Dashed placeholder boxes ("No request body", "No form-data rows") →
  `EmptyState className="py-6"` inside the card.
- Inline error strips (`rounded-xs border border-status-error/30
  bg-status-error/10`) → `Notice tone="error"`.
- Selects of 2–4 options with short labels → `Segmented` (body type when ≤4,
  backoff, merge strategy, wait mode). Longer ones stay `ButtonSelect`.
  `BrowserConfigPanel.test.tsx` drives a native select with `selectOptions`.
  If that select changes, rewrite the test to click the segment or option.
- Variable/accent chips (`bg-primary/10 text-primary`, `HTTPRequestConfigPanel.tsx:370`)
  → `Badge secondary mono`. The accent is not a highlighter.
- **Monaco (slice G2):** the editor theme is done (`utils/monacoTheme.ts`,
  `MONACO_THEME`, applied in `config/monaco.ts`), and the editors lost their
  `isDarkMode` props. G2 restyles only the chrome *around* each editor: the
  well, the header row and the sweep. It does not touch
  `theme=`/`beforeMount`/`lazyMonaco.ts`/`config/monaco.ts`/`monacoTheme.ts`,
  and it must not bring back `vs`/`vs-dark` or an `isDarkMode` prop. Run
  `utils/monacoTheme.test.ts` with it.
- Per-file sweep counts:

  | File | `dark:` / `rounded` |
  |---|---|
  | `HTTPRequestConfigPanel` | 35/10 |
  | `MergeConfigPanel` | 16/3 |
  | `NodeOutputPanel` | 13/2 |
  | `BrowserOutputPanel` | 12/1 |
  | `HttpRequestOutputPanel` | 9/1 |
  | `DelayConfigPanel` | 8/2 |
  | `NodeModalShell` | 15/0 |
  | `NodeModalTitleBar` | 7/1 |
  | `ScriptOutcomes` | 7/2 |
  | `WorkflowCallConfigPanel` | 6/2 |
  | `GrpcConfigPanel` | 5/3 |
  | `WebsocketConfigPanel` | 5/2 |
  | `HttpScriptsEditor` | 4/1 |
  | `GraphqlBodyEditor` | 3/1 |
  | `ValueViolations` | 3/1 |
  | `JsonrpcBodyEditor` | 2/1 |
  | `SoapBodyEditor` | 2/1 |
  | `NodeModal.tsx` | 4/1 |
  | the auth field files | 1 each |

### 7.3 Output panels (`NodeOutputPanel`, `HttpRequestOutputPanel`, `BrowserOutputPanel`)

- Summary strip (status code `Badge` by class, time, size, retries) stays a
  wrapping row of badges. Status code badge: 2xx success, 4xx warning, 5xx
  error (as `statusVariant`). Time and size become `Badge secondary` with
  `tabular-nums` (not `outline`).
- Body areas (JSON tree, raw `<pre>`) are wells, not bordered raised boxes inside
  a raised card. Drop the `Card` around a full-height well (one container, not
  two).
- "Execute this node to view data" → `EmptyState` (icon 32px, not 64px).
- `BrowserOutputPanel`'s `DetailField` → `KeyValueList`.
- **JSON tree theme in every theme (bug, §1.17).** Replace
  `hooks/useJsonEditorDarkTheme.ts` with a constant,
  `constants/jsonEditorTheme.ts` → `JSON_EDITOR_THEME`. The `var()`s resolve
  per theme, so no hook and no `isDarkMode` are needed. Its two users,
  `molecules/ResponseInspector.tsx:628` and
  `node-modal/NodeOutputPanel.tsx:62`, pass it unconditionally. Drop their
  `useDarkMode()` calls if nothing else in the file reads them. Colours
  mirror the Monaco JSON roles (`utils/monacoTheme.ts`), so the tree and the
  editor agree:

  | json-edit-react style | value |
  |---|---|
  | `container` | `backgroundColor: "transparent"` (it sits in a well), `color: var(--aw-text-primary)` |
  | `property` | `var(--aw-method-post)` (Monaco `string.key.json`) |
  | `string` | `var(--aw-status-success)` |
  | `number` | `var(--aw-method-put)` |
  | `boolean`, `null` | `var(--aw-method-patch)` (Monaco `keyword.json`) |
  | `bracket` | `rgb(var(--aw-tint-rgb) / var(--aw-a-secondary))` (= `--color-text-secondary`) |
  | `itemCount` | `--color-text-muted` |
  | `iconCollection` | `--color-text-secondary` (no accent) |
  | `input` | `backgroundColor: var(--aw-well)`, `color: var(--aw-text-primary)`, no border |
  | `inputHighlight` | `var(--color-surface-hover)` |
  | `error` | `var(--aw-status-error)` |

  Add `constants/jsonEditorTheme.test.ts`: every value is a `var(--aw-*)`
  (or a `--color-*` alias) and none names a `-dark` token or daisyUI's
  `--color-success/info/warning/error`. This slice owns `ResponseInspector`
  for this one change. Check its contrast in light, dark and Catppuccin Mocha
  in the e2e screenshots.

### 7.4 Right panel (`WorkspaceCanvasPane`, `WorkflowSettingsPanel`, `VariablesPanel`, `DynamicFunctionsHelper`)

- **Header:** remove the empty-title `Panel` header. One `--aw-top-row`-free
  48px row holds `PanelTabs` (left) and the collapse `IconButton` (right),
  `border-b`. The body is a `min-h-0 flex-1` slot (Side Panels rule: one scroll
  region). The `Panel docked` component stays the frame. In slice 0, `Panel`
  gains `header?: ReactNode`, which replaces the whole title row when given,
  and `title` becomes optional. This pane is the only `docked` user, so it is
  the only consumer today. `VariablesPanel` does not render `Panel`.
- **Settings tab (`WorkflowSettingsPanel`):** owner-approved.
  - drop the search box and its `searchTerm`/`matchesSearch` state (it
    filters a single section)
  - one block "Project": `SettingRow block` "Project" → `ButtonSelect
    label="Project"` with "No project" (value `""`) + one option per project
    (names only: `SelectOption` has no icon slot, §1.19). Choosing a project
    calls the existing assign handler. Choosing "No project" calls the
    existing remove handler. This replaces the accent-washed current project
    box, the Remove button and the hand-rolled dropdown with its `inset-0`
    catcher. Do not reuse `molecules/ProjectAssignmentSelect` (a native
    `Select` for dialogs).
  - empty (no projects) → `EmptyState` without a dashed border
  - sweep: 22 `dark:`, 5 `rounded`
- **Variables and Functions:** sweep (19 + 34 `dark:`). The accent-washed
  "new variable" box becomes a well. Variable name chips that are
  `text-status-success bg-status-success/10` become `Badge secondary mono`
  (a variable is not a pass). The raw search `<input>` in
  `DynamicFunctionsHelper.tsx:246` → `SearchInput`.
- Risks:
  - **`WorkspaceCanvasPane` is shell**: keep the `Allotment`, `preferredSize
    320`/`minSize 280`, the `WorkflowProvider key={tab.id}` and the lazy bodies
    byte for byte. Only the header markup changes.
  - Variables still go through `WorkflowContext` (invariant).
- Tests: `layout/__tests__/Workspace.test.tsx` (collapse button `tooltip`
  "Collapse panel"), `components/__tests__/VariablesPanel.test.tsx`,
  `layout/__tests__/DesktopSplit.test.tsx` (must pass untouched), e2e
  `node-modal.spec.ts` (768px regression). `WorkflowSettingsPanel` has no
  unit test. Add `components/__tests__/WorkflowSettingsPanel.test.tsx`:
  choosing a project assigns, and "No project" removes.

---

## 8. Run views

Owner decision 7 keeps runs on the canvas (no Runs page). The surfaces are the
canvas **Run history** modal, the **Run timeline** modal, the project's run
cards (§6.4) and `LoadRunDialog`.

> Round (d) replaces both modals with a Runs tab in the right panel (§10.1 #5
> reversed, 2026-12-03). §8.1–8.2 describe the Phase 4 state; the target is in
> [`09-round-d.md`](09-round-d.md) §4–§5.4.

### 8.1 Run history (`HistoryModal`)

- `Modal` (size `md`), title "Run history", description line "N runs, newest
  first" under it, not a floating `<p>`.
- Header extra: "Clear history" as ghost-error (confirm as today).
- `RowList` of `ListRow onSelect` (select = open the run on the canvas, closes
  the modal):

  | Part | Content |
  |---|---|
  | leading | `StatusBadge` (shared `RUN_STATUS_BADGE`: "Passed", not "Completed") |
  | title | relative time ("1 hour ago", `title` attribute = absolute) |
  | `meta` | `Timer` duration · `Zap` trigger · `CornerDownRight` "Rerun of abc123" · `FileSpreadsheet` "Iteration 2/5"; failed: "1 node failed" in `text-status-error`, not warning |
  | `actions` | "View timeline" `IconButton`, "Rerun failed branches" `IconButton` (failed only), then `ActionMenu label="More actions for run <runId>"` (§4.10): "Export JUnit XML", "Export HTML report", then "Delete run…" (`intent: "error"`, `separatorBefore`), which opens the existing `ConfirmDialog`. Owner-approved. This collapses five icon buttons into three |
  | linked run | `selected` + `Badge secondary` "Linked run", scrolled into view (as today); no accent ring (`HistoryModal.tsx:237` today) |

- Sweep: 13 `dark:`, 0 `rounded`.
- "Load more" footer: secondary, full width, `loading`.
- Loading: `Spinner` + "Loading history…" (keep). Error: `Notice error` under
  the description.
- Delete the local `RUN_STATUS_BADGE` (`HistoryModal.tsx:29-40`) and import
  the shared one (§4.7).
- Tests (`components/HistoryModal.test.tsx`). Open menus with
  `@testing-library/user-event`: Headless UI menus are not reliably opened
  by a bare `fireEvent.click`.
  - `:60` "Export JUnit XML report for run run-newer" and `:64` "Export HTML
    report for run run-from-call" (buttons) → click the button "More actions
    for run run-newer" (resp. `run-from-call`), then
    `getByRole("menuitem", { name: "Export JUnit XML" })` (resp. "Export HTML
    report").
  - `:131` "Delete run run-newer" → open its menu, click the menuitem
    "Delete run…", then the dialog's "Delete" (`:133`, unchanged).
  - `:94,123,136` `findByText("Completed")` → "Passed" (owner-approved
    label).
  - `:86` "Rerun the failed branches of run …" stays a button.

### 8.2 Run timeline (`RunTimelinePanel`)

- `Modal size="xl"`, title "Run timeline". Header extra: `StatusBadge` (shared
  labels, capitalised).
- **`FigureStrip`** (owner-approved), replacing today's header count
  badges:
  - Duration `457 ms`
  - Nodes `2`
  - Failed `1` (error tone when >0)
  - Secrets `1`
- Card **Secrets used** (only when any): description "Values are never shown."
  Chips `Badge` success/error + scope stay (status-meaningful: resolved vs
  missing).
- Card **Waterfall** (`flush`):
  - axis row (`start` … total, 11px mono secondary)
  - one `<button>` row per node: **node label** (owner-approved), with the
    `nodeId` in the `title` attribute and as mono meta when the label is
    missing. `useWorkflow()` does **not** hold nodes, because nodes are
    ReactFlow state inside `WorkflowCanvas`, and the run data carries only
    `nodeId`. So:
    - `types/RunTimelineProps.ts` gains
      `readonly nodeLabels?: Readonly<Record<string, string>>`.
    - `WorkflowCanvas.tsx`, at its single `<RunTimelinePanel` call (≈ line
      2494), passes `nodeLabels={timelineNodeLabels}`, where
      `timelineNodeLabels` is a `useMemo` over `nodes` mapping `node.id` to
      `node.data.label` (skip empty labels). This is the only
      `WorkflowCanvas.tsx` change in slice F. It touches no state, save or
      run code. Slice S also edits `WorkflowCanvas.tsx`, so F and S do not
      run at the same time (§9).
  - track `h-3 bg-well shadow-inset rounded-(--aw-radius-sm)`, bar
    `rounded-(--aw-radius-sm)` in `status-success/70`, `status-error/70`,
    `status-running/70` (running) or `text-muted/40` (skipped)
  - duration `tabular-nums`, `StatusBadge xs`
  - selected row `bg-surface-hover` + `aria-pressed`
- Selected node: Card titled with the node label:
  - `KeyValueList` Duration / Started / Finished (mono times) / Status code
  - error → `Notice tone="error"` with a mono body
  - "Secrets referenced" sub-block → `SecretResolutionIndicator` (unchanged)
- Loading, error and empty: as today, inside the modal body.
- Risk: the label map is read-only and derived, so it cannot change a run or
  a save. Fall back to `nodeId` when a node was deleted since the run.
- Bars: rewrite `rowColor` (`RunTimelinePanel.tsx:19-30`) so running is
  `bg-status-running/70` and the default (unknown) is `bg-text-muted/40`.
  Never `status-info`.
- Tests: there is no `RunTimelinePanel` unit test. Add
  `organisms/__tests__/RunTimelinePanel.test.tsx` covering: labels shown
  with an id fallback, running uses the running badge/bar, and the header
  status reads "Passed" for `completed`.
- Sweep: 22 `dark:`, 6 `rounded`.

### 8.3 `LoadRunDialog`

Sweep only: 7 `dark:`, 2 `rounded`. Its fields stay `FormField` + `Input`
(it has no select or radio today, so there is nothing to turn into a
`Segmented`). Test: `organisms/__tests__/LoadRunDialog.test.tsx`.

---

## 9. Implementation order: slices

### 9.1 How every slice runs

Each slice is one agent working in the shared branch worktree
(`/home/ahmed/orca/workspaces/apiweave/ui-rew`), with this brief as its only
context. Agents do **not** commit, stash or push: the orchestrator commits
each slice by its file list after an independent review. Because other
slices are editing other files at the same time, run your own tests while
working and the full suite at the end; if a failure is in a file outside
your row, report it instead of fixing it. Before writing code, the agent reads, in order: §2 (rules), the §4
primitives it uses, its own section (named in its row below), and
`docs/plans/ui-rework-plan.md` §5 (invariants).

Every slice must leave the app green, from `app/`:

```bash
npm test
npm run typecheck
npm run lint
npm run build:app
npx playwright test e2e/accessibility.spec.ts e2e/node-canvas-visual.spec.ts
```

It also runs:

- its own tests while working: `npx vitest run <paths from its row>`
- the e2e specs in its row: `npx playwright test e2e/<spec>.ts`
- at the end: `graphify update .` from the repo root

The orchestrator makes one commit per slice, conventional style
(`feat(ui): …` / `refactor(ui): …` / `fix(ui): …`). Never stage
`docs/.scratch/`.

At the end, each slice greps its own files and reports the counts in its
report:

```bash
grep -c "dark:" <each file it touched>        # only value-changing dark: may remain (§2)
grep -nE "rounded(-xs|-sm|-md|-lg|-xl|-2xl)?([^a-z(-]|$)" <files>   # must print nothing
grep -n "backdrop-blur\|role=\"status\"" <files>                     # nothing new
```

A slice edits **only** the files in its row. If it needs another one, it
stops and asks. Files that several slices touch are listed in §9.4, with
the order that keeps them conflict-free.

### 9.2 Order

```text
wait: the shell bug-fix work and the Monaco theming work are committed
  │
Slice 0  (primitives; one agent; nothing else runs)
  │
Wave 1, in parallel:  A  B  C  D  E  G  G2  H  I  S
  │                   (S touches WorkflowCanvas.tsx, so F waits for S)
Wave 2, in parallel:  F (after S)   K (after A)
  │
Wave 3:  J (after A and K)
  │
Z (last, alone)
```

Why slice 0 waits for both concurrent agents: it edits `types/index.ts`
(the Monaco work added two exports) and `app/DESIGN_SYSTEM.md` (the shell
work edits it). Slice K edits `MainLayout.tsx`, `CanvasChrome.ts`, `base.css`
and `index.css`, all of which the shell work is changing now. Slice J edits
the sidebar. Slice G2 edits the five Monaco-bearing node-modal files the
Monaco work just changed. Once slice 0 has started, both concurrent agents
must already be committed.

### 9.3 Slice 0: primitives (serial, first; one agent)

Section to read: §4 (all of it).

New files (paths under `app/src/`):

- `components/molecules/SettingRow.tsx`, `SwitchRow.tsx`, `RowList.tsx`,
  `ListRow.tsx`, `KeyValueList.tsx`, `Notice.tsx`, `FigureStrip.tsx`,
  `ActionMenu.tsx`
- `components/atoms/fieldControlContext.ts` (§4.9)
- `constants/runStatus.ts` (`RUN_STATUS_BADGE`, `NODE_RESULT_BADGE`, §4.7)
- types, one per file, each exported from `types/index.ts`:
  - `SettingRowProps`, `SwitchRowProps` (with `bare`)
  - `ListRowProps`, `RowListProps`
  - `KeyValueItem`, `KeyValueListProps`
  - `NoticeTone`, `NoticeProps`
  - `FigureItem`, `FigureStripProps`
  - `ActionMenuItem`, `ActionMenuProps`
  - `PageColumnSize`, `FieldControl`

Changed:

- `components/molecules/Card.tsx` + `types/CardProps.ts`: `description`,
  `flush`, `footer`, `headingLevel` (default 2)
- `components/molecules/Panel.tsx` + `types/PanelProps.ts`: `header`, with
  `title` optional
- `components/molecules/StatusBadge.tsx`: no `role`, no `aria-label`
- `components/molecules/FormField.tsx`: the context provider; `id` and
  `aria-describedby` leave the `<div>`
- `components/atoms/Input.tsx`, `TextArea.tsx`, `Select.tsx`, `Toggle.tsx`:
  read the field context. `Input` also gains `variant?: "field" | "bare"`
  in `types/InputProps.ts`
- `components/layout/PageColumn.tsx` + `types/PageColumnProps.ts`: `size`
- `components/layout/PageTitle.tsx` + `types/PageTitleProps.ts`: `meta`,
  `font-semibold tracking-[-0.01em]`, `dark:` duplicates dropped
- `utils/runTimeline.ts`: `timelineBadgeStatus` reads `NODE_RESULT_BADGE`
- barrels: `components/molecules/index.ts` (every new molecule; drop
  `ToggleSetting`), `types/index.ts`

Delete `components/molecules/ToggleSetting.tsx`. Switch its 8 importers to
`<SwitchRow bare … onChange={set}>`, changing the import and the props only,
with no layout change: `components/organisms/{CanvasSettingsPanel,
BackgroundSettingsPanel,BrowserSettingsPanel,NetworkSettingsPanel,
McpSetupPanel,VersionHistoryPanel,GitRepositoryField,CreateWorkspaceModal}.tsx`.

Tests:

- `components/molecules/molecules.test.tsx`: a case per new molecule
  (SwitchRow: row click toggles, a click on a nested button does not, `bare`
  does not toggle on row click; ListRow: `onSelect` renders a button and the
  actions stay outside it; Notice: roles per §4.5; ActionMenu per §4.10;
  FormField: `getByLabelText` reaches the input and the switch). Rewrite the
  StatusBadge cases at `:727-751` (no `role="status"`).
- `components/atoms/atoms.test.tsx`: `Input variant="bare"`, and the context
  id (an explicit `id` wins).
- `components/layout/PageColumn.test.tsx`: `size="narrow"` caps the column
  at 880px.
- `components/organisms/__tests__/ProjectRunPanel.test.tsx:120,172`: the
  role queries → `within(list).getByText(...)`.
- `components/organisms/__tests__/CanvasSettingsPanel.test.tsx` and the
  other 7 importers' tests must pass unchanged.
- then the **full** `npm test` (the `FormField` change adds names
  everywhere, §4.9).

Docs: `app/DESIGN_SYSTEM.md` inventory rows (new molecules; Card, Panel,
FormField, StatusBadge changes; ToggleSetting removed); `DESIGN.md` §5 three
short bullets (settings rows, lists, notices).

### 9.4 Files more than one slice touches

| File | Slices | How it stays safe |
|---|---|---|
| `types/index.ts` | 0, C, E, K, S | one-line export edits only; rebase before commit |
| `components/molecules/index.ts` | 0, Z | serial |
| `app/DESIGN_SYSTEM.md`, `DESIGN.md` | 0, K, S, Z | each edits only its own rows/paragraph; rebase |
| `components/WorkflowCanvas.tsx` | S, F | serial (F after S); each makes one named change |
| `constants/appSettingsSections.ts`, `pages/AppSettingsPage.tsx` (+ test) | A, K | serial (K after A) |
| `layout/sidebar/SettingsContent.test.tsx` | A, K, J | serial (A → K → J) |
| `e2e/settings-pages.spec.ts`, `e2e/accessibility.spec.ts` | A, K | serial (K after A) |
| the 8 `ToggleSetting` importers | 0, then A/B/D | slice 0 lands first |
| `organisms/__tests__/ProjectRunPanel.test.tsx` | 0, E | slice 0 lands first |

Every other file belongs to exactly one slice.

### 9.5 Parallel slices

Paths are under `app/src/` unless they start with `e2e/`.

| Slice | Read | Files (exclusive) | Tests / e2e to run |
|---|---|---|---|
| **A** App settings I | §5 frame, §5.1–5.5 | `pages/AppSettingsPage.tsx`, `pages/__tests__/AppSettingsPage.test.tsx`, `constants/appSettingsSections.ts`, `types/AppSettingsSectionMeta.ts` (drop `width`), `components/organisms/{Canvas,Background,Browser,Update,Network}SettingsPanel.tsx` + their tests in `organisms/__tests__/`, `components/layout/sidebar/SettingsContent.test.tsx` (the "MCP server" rename only), `e2e/settings-pages.spec.ts`, `e2e/accessibility.spec.ts` (rename only) | those 7 unit tests; e2e `settings-pages`, `accessibility` |
| **B** App settings II | §5.6–5.8 | `components/organisms/{McpSetupPanel,AgentConnectionsPanel,AgentsSettingsPanel,CodeMapCard,GitAccountsSettingsPanel}.tsx`, `components/molecules/{GitAccountRow,GitCliState}.tsx` + tests | `organisms/McpSetupPanel.test.tsx`, `organisms/__tests__/{AgentsSettingsPanel,GitAccountsSettingsPanel}.test.tsx`, `layout/GitAccountsMenu.test.tsx` (shares `GitAccountRow`) |
| **C** Environments + Secrets | §6.1–6.2 | `pages/{WorkspaceEnvironmentsPage,WorkspaceSecretsPage}.tsx`, `components/organisms/{ScopedEnvironmentList,WorkspaceEnvironmentGroups,WorkspaceSecretGroups,WorkspaceGroupSection,SecretDetailsCard,EnvironmentForm,DuplicateItemDialog,MoveToWorkspaceDialog,MoveToWorkspaceFields}.tsx`, `components/{ScopedSecretList,SecretForm}.tsx`; delete `components/atoms/EnvironmentScopeBadge.tsx`, `components/ScopeBadge.tsx` and their props types/exports; their tests | `pages/__tests__/WorkspaceEnvironmentsPage.test.ts`, `organisms/__tests__/{WorkspaceEnvironmentsPage,EnvironmentForm}.test.tsx`, `components/__tests__/ScopedSecretList.test.tsx`, `src/__tests__/task10-secret-write-only.test.ts`; e2e `settings-pages`, `accessibility`, `sidebar-row-actions` |
| **D** Version history | §6.3 | `pages/WorkspaceVersionHistoryPage.tsx`, `components/organisms/VersionHistoryPanel.tsx`; `components/molecules/{MergeCompare,MergeValueControl}.tsx` (container only: the Monaco ground is computed over the raised panel, but these sit on the float in a Modal, so in dark themes the editor is a shade darker than the dialog's fields — give the editor container the field well over the float, e.g. a wrapper class that sets Monaco's `--vscode-editor-background` / `.monaco-editor-background` to the well-over-float colour; never edit `utils/monacoTheme.ts`); **sweep only**: `components/organisms/{GitAuthorForm,GitRemotePicker,RemoteBranchChooser,GitSyncStatusCard}.tsx` | `organisms/VersionHistoryPanel.test.tsx`, `organisms/__tests__/OpenWorkspaceFromGitModal.test.tsx`, `organisms/MergeView.test.tsx`, `layout/GitSyncControl.test.tsx`; e2e `git-sync-status`, `git-sync-merge` |
| **E** Project | §6.4 | `pages/WorkspaceProjectPage.tsx`, new `pages/__tests__/WorkspaceProjectPage.test.tsx`, new `hooks/useProjectRun.ts`, `components/organisms/ProjectRunPanel.tsx` → `ProjectRunCards.tsx`, `types/ProjectRunPanelProps.ts` → `ProjectRunCardsProps.ts`, its test (renamed) | the two tests; e2e `sidebar-row-actions` |
| **G** Node modal I | §7.1, §7.2 (non-Monaco files), §7.3, §10.4 | `components/node-modal/{NodeModalShell,NodeModalTitleBar,index}.ts(x)`; delete `node-modal/NodeModal{Header,Footer}.tsx`; `node-modal/{Assertion,Delay,Merge,WorkflowCall,Sse,Websocket,Grpc,Browser}ConfigPanel.tsx`; `node-modal/{NodeOutputPanel,HttpRequestOutputPanel,BrowserOutputPanel,ScriptOutcomes,ValueViolations,SnapshotReview,SecretNameField}.tsx`; `node-modal/*AuthFields.tsx`; `components/molecules/{AssertionRulesEditor,BrowserLocatorEditor,StreamFinishConditionsEditor}.tsx` (naming only, §10.4); `components/NodeModal.tsx`, `components/NodeModal.test.ts`; `components/molecules/{KeyValueEditor,ResponseInspector}.tsx`; delete `hooks/useJsonEditorDarkTheme.ts`; new `constants/jsonEditorTheme.ts` + test | `components/NodeModal*.test.*`, `node-modal/*.test.tsx`, `molecules/ResponseInspector*.test.*`, `constants/jsonEditorTheme.test.ts`; e2e `node-modal`, `accessibility` |
| **G2** Node modal II | §7.2 (Monaco bullet), §10.4 | `components/node-modal/{HTTPRequestConfigPanel,GraphqlBodyEditor,JsonrpcBodyEditor,SoapBodyEditor,HttpScriptsEditor}.tsx` + tests. Never `lazyMonaco.ts`, `config/monaco.ts`, `utils/monacoTheme.ts` | `node-modal/*.test.*`, `utils/monacoTheme.test.ts`; e2e `node-modal`, `template-autocomplete` |
| **H** Right panel | §7.4 | `components/layout/WorkspaceCanvasPane.tsx` (header markup only), `components/{WorkflowSettingsPanel,VariablesPanel,DynamicFunctionsHelper}.tsx`, new `components/__tests__/WorkflowSettingsPanel.test.tsx` | `layout/__tests__/{Workspace,DesktopSplit}.test.tsx`, `components/__tests__/VariablesPanel.test.tsx`; e2e `node-modal` |
| **I** Tutorials | §6.5 | `pages/TutorialPage.tsx`, `components/{TutorialLibrary,TutorialLessonView}.tsx`, `components/molecules/{TutorialCodeBlock,TutorialStepList}.tsx` | `pages/{TutorialPage,TutorialHashRouter}.test.tsx`, `components/TutorialCompanion*.test.tsx`; e2e `tutorial` |
| **S** Save status | §9.6 | `components/layout/StatusBar.tsx` + test, `stores/TabStore.ts` + test, `types/WorkspaceTab.ts`, new `types/TabSaveState.ts`, new `utils/trackSaveState.ts` + test, `components/WorkflowCanvas.tsx` (the `saveWorkflow` callback only); docs: `DESIGN.md` §5 status bar bullet, `app/DESIGN_SYSTEM.md` `StatusBar` row | `layout/StatusBar.test.tsx`, `stores/TabStore.test.ts`, `utils/trackSaveState.test.ts`, `hooks/useAutoSave.test.tsx`, `components/__tests__/WorkflowCanvas.invariants.test.ts`; e2e `canvas-undo`, `desktop-smoke` |
| **F** Run views (after S) | §8 | `components/HistoryModal.tsx` + test, `components/organisms/{RunTimelinePanel,LoadRunDialog}.tsx` + tests (new `organisms/__tests__/RunTimelinePanel.test.tsx`), `types/RunTimelineProps.ts`, `components/WorkflowCanvas.tsx` (the `<RunTimelinePanel` call + its `useMemo` only) | `components/HistoryModal.test.tsx`, `organisms/__tests__/{LoadRunDialog,RunTimelinePanel}.test.tsx`, `components/__tests__/WorkflowCanvas.invariants.test.ts` |
| **K** Footer → sidebar + About (after A) | §9.7, §5.9 | `components/layout/{MainLayout,SidebarFooter,index}.tsx`/`.ts`, `layout/SidebarFooter.test.tsx`; delete `layout/MainFooter.tsx` + `MainFooter.test.tsx`; `layout/__tests__/{DesktopSplit,MainLayout}.test.tsx` (drop the `MainFooter` mock only); `constants/CanvasChrome.ts` + test; `styles/base.css` and `index.css` (one dead token each); `styles/__tests__/dead-tokens.test.ts`; `components/organisms/AboutDialog.tsx`, new `organisms/AboutContent.tsx`, new `organisms/AboutSettingsPanel.tsx` + test; `constants/appSettingsSections.ts`, `pages/AppSettingsPage.tsx` + test, `layout/sidebar/SettingsContent.test.tsx`; docs: `DESIGN.md` toasts bullet, `app/DESIGN_SYSTEM.md` rows | `layout/*.test.tsx`, `layout/__tests__/*.test.tsx`, `constants/CanvasChrome.test.ts`, `styles/__tests__/*.test.*`, `organisms/__tests__/AboutDialog.test.tsx`, `organisms/__tests__/CommandPalette.test.tsx`; e2e `desktop-smoke`, `sidebar-overlay`, `accessibility` |
| **J** Sidebar settings list (after A, K) | below | `components/layout/sidebar/SettingsContent.tsx` + test | `layout/sidebar/SettingsContent.test.tsx`; e2e `settings-pages`, `sidebar-overlay` |
| **Z** Cleanup (last) | — | review leftovers first: `components/CollectionManager.tsx:~722` (project card) and `components/ImportToNodesPanel.tsx:~113` (drop zone) use `surface-overlay` as a hover step directly on a Modal (the float), where it is invisible in every dark-family theme → `surface-hover`, and add both files to `styles/__tests__/float-hover.test.tsx`; `utils/monacoTheme.test.ts`: assert every token the theme reads parses in all 7 themes (the parser only accepts hex and `rgb()`/`rgba()`); `config/monaco.ts`: dispose the theme observer on HMR (`import.meta.hot?.dispose`) and register the `xml` language SOAP uses (or switch SOAP to a registered language) if it is missing. Then delete `components/molecules/{DetailField,DetailsPanel,ErrorBanner}.tsx` (+ exports) once C, D and G removed every import; check no `SwitchRow bare` outside `GitRepositoryField`/`CreateWorkspaceModal`; `docs/plans/ui-rework-plan.md` §4 "What Phase 4 changed" + §6 ticks (footer, save states, sidebar resize decided, tutorial column, Monaco); the `DESIGN.md` migration banner | full suite |

Slice J: the current settings page's row gets `aria-current="page"` and the
lit-plate active look the global nav uses (`bg-surface-raised shadow-lit`,
ink text, accent icon; copy the classes from `layout/SidebarNav.tsx`'s
active item). Then sweep its 9 `dark:` and 1 `rounded`. Test: the current
section's link has `aria-current="page"` and the others do not.

Notes on the split:

- `TutorialCodeBlock` is edited only in I. B and G2 use it as is.
- `GitAccountRow` is edited only in B (`GitAccountsMenu` in `layout/` only
  renders it).
- `KeyValueEditor` is edited only in G. C copies its look and does not
  import it (§6.1). G2 only renders it.
- `DetailField` has four importers in three slices (C: the environments page
  and `SecretDetailsCard`; D: `VersionHistoryPanel`; G: `BrowserOutputPanel`).
  Each slice switches its own files to `KeyValueList`, and Z deletes the
  file. Until Z, `DetailField` stays untouched.
- `Workspace.tsx`, `WorkflowCanvas.tsx` beyond the two named changes,
  `base.css`/`index.css` beyond K's two dead tokens, and `MainLayout.tsx`
  beyond K are off limits (invariants 1–13). A slice that thinks it needs
  more stops and asks.

### 9.6 Slice S: "Saving…" and "Save failed" (display-only)

Owner decision. The status bar stays display-only (invariant 7). Nothing
here adds a save path or changes when a save happens. It only *reports*
the save that `useAutoSave`, the Save button and Ctrl+S already run, all of
which go through `WorkflowCanvas`'s `saveWorkflow` (`WorkflowCanvas.tsx`
≈1603).

1. `types/TabSaveState.ts`: `export type TabSaveState = "saving" | "failed";`.
   `types/WorkspaceTab.ts` gains `saveState?: TabSaveState`. `TabStore` is
   not persisted, so the field never outlives a session.
2. `stores/TabStore.ts`: `setSaveState(id: string, state: TabSaveState | null)`.
   It uses `patchOne` like `markDirty` and is a no-op when the value is
   already the same. `null` deletes the field.
3. `utils/trackSaveState.ts`:
   ```ts
   export async function trackSaveState(id: string | undefined, run: () => Promise<boolean>): Promise<boolean>
   ```
   Without an `id` it just returns `run()`. Otherwise it sets `"saving"`,
   then on `true` clears the field, on `false` sets `"failed"`, and on a
   throw sets `"failed"` and rethrows. `false` is a refused save: a
   conflict, a validation error, or the destructive-autosave guard. The
   canvas still holds the edits, so "Save failed" is true.
4. `WorkflowCanvas.tsx`, in `saveWorkflow` only:
   `saveQueueRef.current.then(() => sendSave(silent, overwrite))` →
   `saveQueueRef.current.then(() => trackSaveState(workflowId, () => sendSave(silent, overwrite)))`.
   Use the same id `markDirty`/`markClean` get there. Nothing else in the
   file changes.
5. `layout/StatusBar.tsx`, save segment, in order of precedence:

   | State | Dot | Text |
   |---|---|---|
   | `saveState === "failed"` | `bg-status-error` | "Save failed" |
   | `saveState === "saving"` | `bg-text-muted animate-pulse motion-reduce:animate-none` | "Saving…" |
   | `isDirty` | `bg-status-warning` (as today) | "Unsaved changes" |
   | otherwise | `bg-status-success` (as today) | "Saved" |

   The save segment stays **outside** the `role="status"` span (as today).
   Failures are already announced by their toast.
   Also fix `RUN_COLOR.running` → `text-status-running` (§1.7): running is
   amber, never blue.
6. Tests: `utils/trackSaveState.test.ts` (the four outcomes);
   `StatusBar.test.tsx` (each row of the table, precedence failed > saving
   > dirty, the save text is not inside the live region, running uses
   `text-status-running`); `TabStore.test.ts` (`setSaveState` sets, clears,
   and does not re-render on the same value). `useAutoSave.test.tsx` and
   `WorkflowCanvas.invariants.test.ts` must pass unchanged.
7. Docs: `DESIGN.md` §5 "Floating status bar" lists the four save texts.
   `app/DESIGN_SYSTEM.md` updates the `StatusBar` row.

### 9.7 Slice K: remove the footer strip, version/About into the sidebar

Owner decision. Do it in this order and run the tests after each step:

1. **Sidebar footer entry** (`layout/SidebarFooter.tsx`). The version comes
   from `import.meta.env.VITE_APP_VERSION ?? "0.0.0"` as in `MainFooter`, and
   the action is `openAbout` from `stores/AboutStore`.
   - Expanded: in the first row, between `ThemeMenu` and the `ml-auto`
     accounts menu, add `Button variant="ghost" size="xs"` with
     `className="font-mono text-2xs"`, visible text `v{version}` and
     `aria-label={`v${version}, About APIWeave`}`. Keep that name: speech
     input targets the visible text, and `MainFooter.test.tsx` asserts it.
   - Rail (`collapsed`): an `IconButton` with an `Info` icon, `size="md"`,
     `variant="secondary"` and `tooltip={`About APIWeave (v${version})`}`,
     after the Tutorials button.
   - Move `MainFooter.test.tsx`'s assertions into `SidebarFooter.test.tsx`
     (both states).
2. **Settings › About** (§5.9).
3. **Remove the strip.** In `layout/MainLayout.tsx`, delete the
   `<HorizontalDivider />` and the `<footer><MainFooter /></footer>` that
   follow the content area (≈ lines 215-219), their imports, and fix the
   `AboutDialog` comment. `AboutDialog` stays mounted there. Delete
   `MainFooter.tsx`, `MainFooter.test.tsx` and the export in
   `layout/index.ts`. Remove the `vi.mock("../MainFooter", …)` lines in
   `layout/__tests__/DesktopSplit.test.tsx:48` and `MainLayout.test.tsx:49`.
4. **Geometry.** In `constants/CanvasChrome.ts`, delete `ShellFooterHeight`
   and set `ToastOffsets.bottom = StatusBarClearance` (86 → 54: the status
   bar now sits 16px above the window floor). Update `CanvasChrome.test.ts`.
   Delete the dead tokens `--aw-footer-height` (`styles/base.css`) and
   `--height-footer` (`index.css`), and add both to the list in
   `styles/__tests__/dead-tokens.test.ts`. Deleting an unread token is not a
   rename (invariant 1). Keep the `:root` / `.dark` block layout the guard
   tests parse (invariant 13). `grep -rn "h-footer\|ShellFooterHeight\|footer-height" src`
   must print nothing.
5. Docs: `DESIGN.md` §5 Toasts "86px from the window floor" → 54px;
   `app/DESIGN_SYSTEM.md`: delete the `MainFooter` rows and the
   `--aw-footer-height` row, update `MainLayout`, `SidebarFooter`,
   `ToastOffsets`.

Check in the e2e screenshots that no route's bottom edge or the canvas
minimap now sits flush against the window. The main column gains 32px.

---

## 10. Owner questions

### 10.1 Answered (2026-12-01)

| # | Question | Answer |
|---|---|---|
| 1 | Settings layout | Single centred 880px column of cards, no masonry |
| 2 | Environments/Secrets | One card per workspace, row lists, details card on the right; Secrets' Scope column dropped; other workspaces collapsed by default |
| 3 | Confirm environment delete | Yes, `ConfirmDialog` |
| 4 | Figures | `FigureStrip` on the run timeline and the project's latest run only |
| 5 | Run views | Keep the modals restyled; labels Passed / Failed / Cancelled (neutral); node names instead of ids; exports and delete in an overflow menu. **Reversed 2026-12-03 (round (d), owner decision 3):** both modals are removed for a Runs tab in the right panel; the labels, node names and overflow menu carry over. See [`09-round-d.md`](09-round-d.md) |
| 6 | Destructive confirmation | `ConfirmDialog`, no inline morph |
| 7 | `StatusBadge` live region | Drop the role |
| 8 | Theme picker | Stays a dropdown under Canvas; no gallery, no Appearance section in Phase 4. **Superseded 2026-12-03 (round (d), owner decision 1):** Settings › Appearance with a theme gallery; Canvas loses the picker. See [`09-round-d.md`](09-round-d.md) |
| 9 | Update policy | `Segmented` with the selected option's description |
| 10 | Right panel Settings tab | Replace the search box with a single "Project" dropdown |
| 11 | Project page | Run project and the environment picker move into the title row |
| 12 | Sidebar settings list | Marks the current page (slice J) |
| — | Sidebar width | Fixed 248px, no resize |
| — | Footer strip | Removed; version/About to the sidebar footer and Settings › About |
| — | Save states | "Saving…" / "Save failed", display-only |

### 10.2 Answered later the same day

| # | Question | Answer |
|---|---|---|
| 1 | `FormField` fix (§4.9) | Yes, in slice 0 |
| 2 | Version entry | Mono "v1.x.y" ghost button in the expanded footer, `Info` icon in the rail, and Settings › About |
| 3 | "Save failed" for refused saves | Yes: conflicts, validation errors and the destructive-autosave guard all show it |
| 4 | Status bar "running" colour | Amber (`status-running`) |
| 5 | Small visible changes (sentence case; Globe icon; crumbs; "Run history" card only with >1 run; Tutorials back button in the drag row; agent form scroll/focus; "Report" menu; light JSON tree colours) | Accept all |

### 10.4 Slice 0 review leftovers (assigned)

- **Disabled rows** (owner, 2026-12-01): a disabled `SettingRow`/`SwitchRow`
  never dims its text; only the control shows disabled. Dimmed text failed
  axe contrast (2.5:1) while the MCP page loads. Done in slice 0b.
- **`FormField error`** sets `aria-invalid` on the control that took the
  field's id, and the error edge (`FIELD_ERROR_CLASS`) must be visible.
  Done in slice 0b.
- **Non-native controls inside a `FormField`** (ButtonSelect, Segmented,
  OptionSelect, Monaco, custom pickers) get no name from the field label,
  because only `Input`/`TextArea`/`Select`/`Toggle` take its id. Each one
  passes its own name, set to the field's label text (`label=`,
  `ariaLabel=`, `aria-label=`; Monaco through its `ariaLabel` option).
  G owns: `node-modal/{Assertion,Browser,Delay,Grpc,Merge,Sse,Websocket}ConfigPanel.tsx`,
  `node-modal/{Jwt,OAuth2}AuthFields.tsx`,
  `molecules/{AssertionRulesEditor,BrowserLocatorEditor,StreamFinishConditionsEditor}.tsx`.
  G2 owns: `node-modal/{HTTPRequestConfigPanel,GraphqlBodyEditor,JsonrpcBodyEditor,SoapBodyEditor,HttpScriptsEditor}.tsx`.
  Add a test per slice that the named controls are reachable by
  `getByRole(…, { name })`.
- **Form-data rows** (`HTTPRequestConfigPanel.tsx` ~1209, G2): each row's
  key and value inputs get `aria-label` "Field name N" / "Field value N",
  its toggle "Include row N", and its remove button "Remove row N".
- **§4.7 `satisfies`**: E and F, when they delete their local status maps,
  check that the statuses they render are keys of `RUN_STATUS_BADGE` /
  `NODE_RESULT_BADGE` with a `satisfies` or typed lookup.

### 10.5 Wave 1 review leftovers (slice Y, after F, H, K; before J and Z)

Owner answers (2026-12-01):

- Tutorials: a lesson keeps only "All lessons"; the "Tutorials" breadcrumb
  link in `TutorialLessonView.tsx` goes (both led to the library).
- A heading that receives focus only from code (`tabIndex={-1}` page
  titles) shows no focus outline; buttons, fields and links keep theirs.
- "Save failed" also clears when the canvas is reloaded from the server
  (Load latest), not only on the next successful save (slice S, done).

Bugs and polish found by the Wave 1 reviews:

1. `ButtonSelect` trigger (`bg-btn`) is translucent: the ASCII field shows
   through it on pages in dark and Catppuccin (project title row).
2. `PageColumn fill` keeps `pb-16` outside its scroll areas, so fill pages
   (Tutorials, Project) end 64px above the window floor with a hard cut.
   The clearance for the status bar belongs inside the scroller.
3. `TutorialStepList` step circles (well colour) almost vanish on the page
   ground in dark and Catppuccin.
4. `styles/node-motion.css:89`: `.aw-edge-fill`'s `stroke-dashoffset`
   transition has no `prefers-reduced-motion` guard (makes the
   `node-canvas-visual` reduced-motion test flaky).
5. `molecules/TemplateAutocomplete.tsx:171` puts `role="combobox"` on a
   password input / textarea (axe `aria-allowed-role`: bearer, basic, JWT
   auth fields, raw body).
6. `atoms/IconSwitch` (form-data text/file switch): old look (`rounded-xs`,
   border, accent wash, `dark:`), and every row is announced by its value
   only; name it "Value type, row N".
7. `HTTPRequestConfigPanel.tsx` ~560: response-schema remove button's name
   "Stop checking the status 200 schema" lacks the visible "Remove"
   (WCAG 2.5.3) → "Remove status 200 schema".
8. `FileUploadSection` (binary body) still draws a dashed box → `EmptyState`.
9. Monaco shows a small accent mark at each editor's top-right (overview
   ruler / theme): find the colour key; the fix goes in
   `utils/monacoTheme.ts` (allowed in Y).
10. `BrowserSettingsPanel`: the Browser
    `ButtonSelect` is `w-64`, so "Automatic (checking which browsers are
    installed…)" truncates.
11. A late failure from a previous project's run start still toasts / opens
    the missing-inputs dialog on the new project's page (`useProjectRun`).

12. Light theme: `Badge`/`StatusBadge` success ink on `bg-status-success/10`
    fails axe contrast ("Ready", "Connected" on the MCP and Agents pages).
13. A disabled `Input` (e.g. the agent form's Key while editing a
    built-in) shows its text far too faint.
14. `layout/GitAccountsMenu.tsx`: `dark:` duplicates and `rounded-xs`
    (lines ~45–198) still there; Headless UI focus sentinels trip axe
    `aria-hidden-focus` in the popover.
15. First-load spinners in `McpSetupPanel`, `AgentConnectionsPanel`,
    `AgentsSettingsPanel`, `GitAccountsSettingsPanel` put `aria-busy` on
    the spinner line instead of the card (§2).

16. `ButtonSelect` has no `disabled` prop, so a disabled SettingRow with a
    ButtonSelect control looks enabled and still opens. Add `disabled`
    (Headless UI `Listbox disabled`), styled like the other controls.
17. `Toggle` has no visual error state (FormField error on a Toggle gives
    `aria-invalid` and the message, but no edge).
18. `TextArea`'s own `error` text has no id / `aria-describedby`; `Input`
    with its own `error` drops the FormField hint from `aria-describedby`.

19. Owner (2026-12-01): the JSON tree matches the code editor's type —
    `--font-mono` at the editor size, plain `null` (no bold small caps),
    regular-weight brackets (`constants/jsonEditorTheme.ts`, json-edit-react
    `container`/`null`/`bracket` styles). Colours unchanged.
20. Owner (2026-12-01): `NodeModalShell` drops the tab band for node types
    with no tabs (Call workflow, …); nodes with tabs unchanged.
21. `Input variant="bare"` (node name in the modal title) shows a full
    focus ring when the modal opens and focuses it; give the bare variant
    the quiet focus the spec describes (well on focus, no ring on
    programmatic focus — match item "heading focus" above).
22. Delay's "≈ 1 second" chip wraps under its input; the assertion count
    badge reads "1 rules" (pluralise).
23. `ResponseInspector` HTML preview iframe has no edge on the raised
    card → put it in a well.

24. Owner (2026-12-01): the right panel's tabs are text-only (no icons;
    `px-2`, the header's `px-4 gap-3` → `px-3 gap-2`) so Variables,
    Functions and Settings fit from the 280px minimum. Applies to the
    right panel's `PanelTabs` use only; update the DESIGN.md "accent icon
    on the active tab" rule for this panel. Check at 280 and 320px.
25. Right panel Settings: no feedback while a project assignment runs (the
    re-entrancy guard drops a second choice silently; HEAD had a spinner);
    a stale `currentCollectionId` shows "Select"; long project names in
    `ButtonSelect` options truncate without a title.

26. Owner (2026-12-01): Settings › About's card keeps the title
    "APIWeave"; `AboutContent` gets an option to hide its logo+name header,
    which `AboutSettingsPanel` uses (the dialog keeps the header).

27. `SecretResolutionIndicator`: `.opacity-80 .lowercase` scope text fails
    contrast in dark (Y2). `StatusBadge`/`Badge` xs success/error/running
    fail axe in light, error also in dark (Y1, with item 12).
28. The HTTP output's status-code badge is always info-blue, even for a
    500: colour it by status class (2xx success, 3xx neutral, 4xx warning,
    5xx error) (Y2: `HttpRequestOutputPanel.tsx`/`ResponseInspector.tsx`).
29. `ListRow`: with the keyboard, focus moves into the portaled
    `ActionMenu`, so the faded actions may hide their own open trigger —
    keep actions visible while a menu inside them is open (Y1:
    `molecules/ListRow.tsx`).
30. `HistoryModal`: "More actions for run <uuid>" → the first 8 characters
    of the id, as "Rerun of …" does (Y2).

**Split** (disjoint files, run in parallel after K; J runs alongside):

- **Y1 — primitives and the right panel:** items 1, 2, 5, 12, 13, 16, 17,
  18, 21, 24, 25, 26 and the heading-focus answer. Files:
  `molecules/ButtonSelect.tsx` (+ `types/ButtonSelectProps.ts`),
  `layout/PageColumn.tsx`, `molecules/TemplateAutocomplete.tsx`,
  `atoms/{Badge,Input,Toggle,TextArea,fieldClasses}.ts(x)`,
  `molecules/StatusBadge.tsx`, `molecules/PanelTabs.tsx` (only if the
  right panel needs a prop), `layout/WorkspaceCanvasPane.tsx` (tab strip
  only), `components/WorkflowSettingsPanel.tsx`,
  `organisms/{AboutContent,AboutSettingsPanel}.tsx` (+ props type),
  `styles/base.css` (one rule for code-focused headings), `DESIGN.md` /
  `app/DESIGN_SYSTEM.md` rows for these, and their tests.
- **Y2 — surfaces:** items 3, 4, 6, 7, 8, 9, 10, 11, 14, 15, 19, 20, 22,
  23 and the tutorials answer. Files: `molecules/TutorialStepList.tsx`,
  `components/TutorialLessonView.tsx`, `styles/node-motion.css`,
  `atoms/IconSwitch.tsx` (+ props type),
  `node-modal/{HTTPRequestConfigPanel,NodeModalShell,DelayConfigPanel,AssertionConfigPanel}.tsx`,
  `FileUploadSection` (wherever it lives), `utils/monacoTheme.ts` (+ test),
  `organisms/BrowserSettingsPanel.tsx`, `hooks/useProjectRun.ts`,
  `layout/GitAccountsMenu.tsx`,
  `organisms/{McpSetupPanel,AgentConnectionsPanel,AgentsSettingsPanel,GitAccountsSettingsPanel}.tsx`,
  `constants/jsonEditorTheme.ts` (+ test), `molecules/ResponseInspector.tsx`,
  and their tests.

Copy for Z: `constants/runStatus.ts` comment names `ProjectRunPanel`;
"New Workflow in Project" / "Create & Assign" in `layout/Sidebar.tsx` and
`CollectionManager.tsx`; "MCP Server" in `constants/tutorials/{app,agents}.ts`;
"Swagger Doc URL" in `EnvironmentForm.tsx`; "Store Response As Variables" in `nodes/HTTPRequestNode.tsx:603`; `timelineBadgeStatus` in `utils/runTimeline.ts` has no production callers (delete with its test); `config/monaco.ts`: after `installMonacoTheme(monaco)` add `monaco.editor.onDidCreateEditor((e) => e.updateOptions({ hideCursorInOverviewRuler: true }))` (removes the cursor block drawn at every editor's top-right, diff sides included), then return the caret in `utils/monacoTheme.ts` to `--aw-primary` and revert its two test lines; `constants/jsonEditorTheme.ts` hardcodes `fontSize: "14px"` — take the editor font size from the same source Monaco uses so macOS (12px default) matches; `layout/GitAccountsMenu.tsx` trigger shows initials ("OW") but its name omits them (axe `label-content-name-mismatch`, WCAG 2.5.3) — start the name with the visible text; `PageColumn fill` pads every nested `.overflow-y-auto` (`[&_.overflow-y-auto]:pb-16`, overriding scrollers' own padding): replace it with an explicit opt-in the page scrollers carry (e.g. an `aw-page-scroll` class or a small `PageScroll` component) and use it in `pages/TutorialPage.tsx`; `focus:outline-hidden` beside `focus-visible:outline-2` kills the keyboard ring (Tailwind v4 sets `--tw-outline-style: none`) in `molecules/PromptDialog.tsx:~84`, `organisms/NodePaletteSection.tsx:~77`, and `nodes/NoteNode.tsx:~58` (there `outline-hidden` is unconditional) — grep the app for the pattern and fix every instance; `ButtonSelect` dims to 50% while `loading`, greying its own spinner — dim only when `disabled`; check Ctrl+B opens the sidebar overlay on a Settings page below 1024px (a review harness saw it fail there while the toggle button worked; the e2e only covers the workflows screen) and fix it if real; `hooks/useDarkMode.ts` is
unused (delete).

### 10.3 Still open

6. **Revisit later, not Phase 4:** an "Appearance" settings section (theme
   out of Canvas, which renames a route), a theme gallery, a docked run
   inspector, and whether the right panel's Settings tab should exist once
   workflow-level settings have a home.
   **Answered 2026-12-03 (round (d)):** a new Settings › Appearance page with a
   theme gallery (no route renamed); a Runs tab in the right panel replaces
   both run modals, which **reverses §10.1 #5**; the Settings tab is removed
   and "Move to project…" joins the canvas ⋯ menu. Brief:
   [`09-round-d.md`](09-round-d.md).

---

## 11. Checklist (copy into `ui-rework-plan.md` §6 Phase 4 when starting)

- [x] Wait: shell bug fixes (`2642cf21`) and Monaco theming (`adbdfede`) committed
- [ ] Slice 0: primitives (`SettingRow`, `SwitchRow`, `RowList`/`ListRow`,
      `KeyValueList`, `Notice`, `FigureStrip`, `ActionMenu`), `FormField`
      labels its control, `ToggleSetting` → `SwitchRow`, `StatusBadge` role,
      shared run status, `Card`/`Panel`/`PageColumn`/`PageTitle`/`Input`
- [ ] A: Canvas, Background, Browser, Updates, Network settings; "MCP server"
- [ ] B: MCP, Agents, Git accounts settings
- [ ] C: Environments + Secrets (delete confirm; Scope column and scope badges gone)
- [ ] D: Version history
- [ ] E: Project page + run cards (`useProjectRun`)
- [ ] G: Node modal shell, non-Monaco panels, output panels, JSON tree theme
- [ ] G2: Monaco-bearing node-modal panels (on the landed Monaco theme)
- [ ] H: Right panel
- [ ] I: Tutorials (closes the "narrow library column" follow-up)
- [ ] S: Status bar "Saving…" / "Save failed"; running is amber
- [ ] F: Run history + timeline (node names) + load run (after S)
- [ ] K: Footer strip removed; version/About in the sidebar footer and Settings › About (after A)
- [ ] J: Sidebar settings active state (after A and K)
- [ ] Z: Delete `DetailField`/`DetailsPanel`/`ErrorBanner`; docs
