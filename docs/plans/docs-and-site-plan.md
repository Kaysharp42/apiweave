# Docs, README and website plan

> **Started:** 2026-12-13. **Repos:** `apiweave` (public), `apiweave-cloud` (private, `apps/web`), and the capture pipeline in `video/apiweave.app` + `promo/reel`.
> **Gap report:** [`docs-and-site/01-gap-report.md`](docs-and-site/01-gap-report.md).

The handoff document for rebuilding the GitHub README, the user docs and apiweave.app around what the app does today. It covers everything from adding the first node to recording a web page and having a coding agent do the whole job, shown with real captures.

## 1. Owner decisions (2026-12-13)

| # | Decision |
|---|---|
| 1 | **Order:** audit → docs + tutorials → media → README → website. Each phase is usable when it lands. |
| 2 | **Docs source of truth:** `apiweave/docs/`. The website renders it. Nothing is written twice. |
| 3 | **Docs version on the site:** the latest release tag, which is the same tag the Download button resolves. |
| 4 | **Docs engine:** `fumadocs-core` (page tree, static search index, TOC, prev/next) + `fumadocs-mdx` (content source), rendered by **our own** components in the new look. No Fumadocs UI. |
| 5 | **Docs layout:** carbonmod.gg-style. It has a left sidebar of grouped sections, an "On this page" outline, search, prev/next and "Edit on GitHub". |
| 6 | **Website look:** the full redesign that the UI rework plan already specifies (W1–W3 in [`ui-rework-plan.md`](ui-rework-plan.md)), so the site matches the reworked app. **Dark + light** toggle. |
| 7 | **Media:** re-record everything in the new UI with the existing pipeline (ShopFlow + Playwright `_electron`). That includes the 64 s trailer and the 2:22 narrated tour. |
| 8 | **Media hosting:** `apiweave.app/media/…` (Cloudflare Pages, in the private repo). The README and docs use absolute `https://apiweave.app/media/…` URLs. The site rewrites them to relative paths. Binaries never enter the public repo. |
| 9 | **README:** a visual feature tour. One section per feature, each with a short looping GIF/animated WebP, 3–5 "how to" steps and a link to the full doc. |
| 10 | **Delivery:** stacked PRs, **one per feature**. I open them; the owner merges. Nothing deploys before a merge. |
| 11 | **Who writes what:** code goes to `opencode-go/deepseek-v4.1-flash` subagents and CSS/UI to `claude-agent/sonnet` subagents. Every result is reviewed (diff read, gates run) before it is committed. |

## 2. Stacked PRs

No stacking tool is installed, so stacks use plain git + `gh`:

```bash
git switch -c <child> <parent>                     # branch off the PR below
gh pr create --base <parent> --head <child> …      # the PR diff shows only this feature
# after <parent> is squash-merged into main:
git rebase --onto origin/main <parent> <child> && git push --force-with-lease
gh pr edit <child> --base main
```

Each stack merges bottom-up. A PR's description names the PR below it.

### `apiweave` stacks

| Stack | PRs (bottom → top) |
|---|---|
| **D: docs + tutorials** | `docs/plan` (this file + gap report) → `docs/media-conventions` (template allows media) → one PR per feature area (see the gap report §5) |
| **M: media embeds** | one PR per feature area, adding the `apiweave.app/media` embeds to its doc pages. Merged only after the matching media is deployed on the site |
| **R: README** | `docs/readme-tour`, after stack M |

### `apiweave-cloud` stacks

Off a fresh branch from `origin/main` (the old checkout is on `feat/web-post-1.0` with untracked files; don't build on it).

| PR | Content |
|---|---|
| W1 | Doctrine + tokens: rewrite `apps/web/DESIGN.md`, `globals.css` tokens, DM Sans + JetBrains Mono, guard scripts |
| W2a | Chrome: sticky nav with a real mobile menu, 4-column footer, theme toggle |
| W2b | Home on the new section rhythm |
| D1 | Docs engine: release-tag sync of `apiweave/docs`, `fumadocs-mdx` source, link and media rewriting |
| D2 | Docs shell: sidebar, "On this page", search, prev/next, Edit on GitHub, mobile drawer |
| D3 | Docs content components: callouts, code blocks, `<Media>` (video/GIF with poster), tables |
| W3 | `/download`, `/tour`, guides, `/compare/postman-flows` in the new look |
| V1…Vn | Media per feature area (mp4 + poster + README GIF/WebP) |
| V-tour | Re-rendered trailer + narrated tour, text tracks, chapter thumbs |

## 3. Docs pipeline (website)

1. **Sync.** A build step resolves the latest release tag (`lib/release.ts` already does this for downloads). It downloads that tag's tarball from GitHub and extracts `docs/` into a git-ignored content folder. `docs/plans/**` and `docs/.scratch/**` are excluded.
2. **Rewrite.** Relative `.md` links become site routes (`../features/x.md#a` → `/docs/features/x#a`). Links outside `docs/` (`../CHANGELOG.md`, source files) become GitHub URLs at the same tag. `https://apiweave.app/media/…` becomes `/media/…`.
3. **Render.** `fumadocs-mdx` builds the page tree. The sidebar groups follow the order in `docs/**/meta.json`, which ships with the docs so the app repo controls navigation. Search is a static index built at export time.
4. **Edit on GitHub** links to `apiweave/docs/<path>` on `main`.

## 4. Media pipeline

- **Capture:** `video/apiweave.app/generator`, on a capture worktree of `apiweave` `main` running the reworked UI, dark theme. Light stills are taken only where the site shows them in light mode.
- **Per shot, three outputs:**
  - `video/<id>.mp4` (H.264, `+faststart`), used by the site and docs
  - `posters/<id>.webp`
  - `readme/<id>.webp` (animated, ≤ ~3 MB, 3–8 s loop), used in the README and docs
- **Catalogue:** `apps/web/public/media/README.md` lists every asset, its source take and every substitution. That rule exists today and stays.
- **Content rule:** ShopFlow demo data only. No real endpoint, account or secret value.
- **Prerequisites still open:**
  - `video/`, `promo/` and `shopflow-demo/` are not under version control.
  - The `apiweave-capture` worktree the harness launches no longer exists. It has to be recreated on `main` before any take.

## 5. Status

| Phase | State |
|---|---|
| 1 Audit | ✅ [gap report](docs-and-site/01-gap-report.md). Its §5 is the D-stack PR list |
| 2 Docs + tutorials | ☐ |
| 3 Media | ☐ |
| 4 README | ☐ |
| 5 Website (W1–W3 + D1–D3) | ☐ |
