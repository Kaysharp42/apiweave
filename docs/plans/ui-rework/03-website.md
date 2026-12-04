> Source: OpenMouse-Project/openmouse-landing-page main a28a8ea (2026-11-30).

# OpenMouse marketing website (openmouse.app): specification for a 1:1 APIWeave clone

Source: `ref/landing` (clone of `OpenMouse-Project/openmouse-landing-page`, AGPL-3.0-or-later). Paths below are relative to that folder. Line numbers refer to the files as read. Section 10 is the only part that is a suggestion. Everything else is extracted from code, and anything verified against the live site is marked.

Things I could not verify from the repo (flagged inline as UNVERIFIED): the Cloudflare Pages project settings (no `wrangler.toml`, no `.github/` workflow in the clone), exact production build command, Cloudflare dashboard toggles.

---

## 1. Tech stack, build, deploy

### 1.1 Stack (`package.json:14-24`, `vite.config.ts`, `tsconfig.json`)
| Concern | Choice |
|---|---|
| Language | TypeScript 5.8, `strict`, `noUnusedLocals/Parameters` (`tsconfig.json`). `tsc --noEmit` is part of `npm run build`. |
| UI | **Preact 10.29** aliased as React (`vite.config.ts:19-24`, `tsconfig.json` `jsxImportSource: preact/compat` + `paths`). Source imports `react` / `react-dom/client`. |
| Bundler | **Vite 6** (`vite ^6.3.5`), no framework, no router. |
| Icons | `lucide-preact ^1.59` (only `ArrowRight, Code2, Cpu, Download, Globe2, Check, ChevronDown, ChevronRight, Search, X` in the files I read) plus hand-inlined SVG paths. |
| Markdown | `marked ^16.4` with a custom `:::` container extension (`build/blog.ts`). Dev-only dependency; runs at build time. |
| SSR helper | `preact-render-to-string ^6.7` (build time, blog pages only). |
| Tests | `node --test` over `src/**/*.test.ts` and `test/**/*.test.ts`. |
| Styling | Plain CSS files, one per page plus `src/shared/site.css` and `site-chrome.css`. No Tailwind, no CSS-in-JS, no preprocessor. |
| Runtime deps | None other than Preact and lucide. `@openmouse/protocol` is a product dependency used only by the `/check` page. |
| Versions | `__APP_VERSION__` and `__BUILD_CHANNEL__` (`OPENMOUSE_BUILD_CHANNEL`, default `beta`) are `define`d (`vite.config.ts:26-29`); `__APP_VERSION__` feeds the service-worker cache name. |

### 1.2 Multi-page architecture, "no hand-written HTML"
- There is **no `index.html`** in the repo (and no `.html` anywhere). `build/pages.ts` holds a `PAGES` array (`PageSpec`: `file`, `path`, `entry`, `title`, `description`, `socialTitle/Description/Image/ImageAlt`, `type`, `jsonLd`, `prerender`, `data`, `sitemap`) (`build/pages.ts:3-18`, `30-159`).
- `build/site-vite-plugin.ts` (`name: "openmouse-site"`, `enforce: "pre"`) turns each `PageSpec` into a virtual Rollup HTML input (`config()` lines 51-57, `resolveId`/`load` 61-67) whose HTML comes from `renderShell()` (`build/pages.ts:184-228`). Each page is its own Vite entry, so Vite emits hashed JS/CSS and shared chunks (`register-sw`, `motion`, `ascii-field`, `createLucideIcon` seen on the live homepage).
- The plugin also emits `sitemap.xml` and `_redirects` (`generateBundle`, lines 97-100) and, on `closeBundle`, writes `dist/server/index.js`, a 5-line Worker `fetch(request, env){ return env.ASSETS.fetch(request) }` (lines 101-111). UNVERIFIED reason: it satisfies a Cloudflare Pages/Workers Assets deploy that expects a server entry.
- Dev server (`configureServer`, 68-96): serves clean URLs, applies `REDIRECTS`, SSR-renders blog pages on request, and full-reloads when `content/blog/*` changes.
- Clean URLs: `/supported`, not `/supported.html`. `pageUrl()` (`build/site.ts:45-48`). Cloudflare Pages serves `supported.html` at `/supported` natively.

### 1.3 Rendering strategy: client-rendered, except blog
- **Every non-blog page ships an empty `<div id="app"></div>`** and renders with `createRoot(...).render(...)` on the client. I confirmed this on the live homepage HTML (body is `<div id="app"></div>` only). So the homepage has **no pre-rendered text**; SEO relies on `<title>`, meta description, OG tags, and Googlebot's JS rendering.
- **Blog index and posts are pre-rendered** (`prerender: true`, `build/site.ts:21, 36`): `renderPage` calls `renderToString(h(mod.default, props))` into `#app` and embeds data as `<script type="application/json" id="page-data">` (`build/pages.ts:213-216`, `<` escaped to `<`). On the client `mountPage` still calls `createRoot().render` (not `hydrate`) (`src/shared/page-mount.tsx:10-17`), reading `.blog-prose` innerHTML back as `html` prop. So pre-rendered HTML is for crawlers/no-JS readers; the client re-renders it.
- Recommendation for APIWeave: pre-render **all** pages (the `prerender` flag already supports it) because the home page is the marketing page; OpenMouse's choice looks like an omission, not a design goal. Keep this documented as a deviation.

### 1.4 Shell HTML, SEO, structured data (`build/pages.ts:184-228`)
`<html lang="en" style="background:#08090b">` (prevents white flash). Head tags in order: charset, viewport, `theme-color #09090b`, `robots index, follow`, `<title>`, description, `favicon.ico` (32x32), `favicon-32.png`, `apple-touch-icon.png`, `manifest.webmanifest`, canonical `https://openmouse.app<path>`, `og:type` (`website` | `article`), `og:site_name`, `og:url`, `og:title` (`socialTitle ?? title`), `og:description` (`socialDescription ?? description`), `og:image` (default `/og-image.png`, absolute), optional `og:image:alt`, `twitter:card=summary_large_image`, `twitter:image`. Google Fonts preconnects + stylesheet link. Optional `<script type="application/ld+json">`.
- No `twitter:title/description`, no `og:locale`, no `hreflang`, no per-page default OG image (only blog posts override via `socialImage ?? hero ?? cover`, `build/site.ts:33-34`).
- JSON-LD: `WebApplication` (schema.org, `UtilitiesApplication`, `operatingSystem: Any`, `browserRequirements`, free `Offer` price 0 USD) on `/supported`, `/check`, `/tools/*` (`build/pages.ts:20-28, 49, 67-72, 91-96, 107-112`). Nothing for blog (no `Article`/`BlogPosting`), no `Organization`, `WebSite`, `SoftwareApplication` on home. APIWeave should use `SoftwareApplication` (desktop app) on `/` and `/download`, and `BlogPosting` on posts.
- `public/robots.txt`: `User-agent: *`, `Allow: /`, `Sitemap: https://openmouse.app/sitemap.xml`.
- Sitemap: generated from pages that have a `sitemap` field with `priority`, `changefreq` and (blog only) `lastmod` = post date (`renderSitemap`, 230-247). Priorities: home 1.0 weekly; supported 1.0 weekly; download 0.9 monthly; check 0.8; tools/blog index/faq/tools sub-pages 0.7; contact/donate 0.5; legal 0.3 yearly; posts 0.6 yearly.
- Redirects (`_redirects`, `REDIRECTS` `build/pages.ts:161-176`): legacy `/landing`, `/blog-<slug>` to `/blog/<slug>` (301); `/contribute` to `https://docs.openmouse.app` (301); `/install-linux.sh` and `/bridge/download/install-linux.sh` to raw GitHub script (302). Docs live on a separate subdomain.

### 1.5 Hosting, functions, security
- **Cloudflare Pages** (README line 3-5 says "separate Cloudflare Pages project"; privacy page says hosted on Cloudflare Pages, `privacy.tsx:64-66`). Product app is another Pages project at `control.openmouse.app`; docs at `docs.openmouse.app`; images at `img.openmouse.app` (a separate image origin, see Section 9).
- **Production font rewrite (live-verified)**: the served HTML has an inline `<style>` with `@font-face` for DM Sans and JetBrains Mono pointing to `/cf-fonts/v/...woff2`, and the `fonts.googleapis.com` links are gone. That is Cloudflare's "Font Optimization" rewriting Google Fonts into first-party files. It is not in source; for a clone off Cloudflare, self-host the fonts (Section 9).
- `functions/_middleware.js` (140 lines), **site-wide guard** for every non-asset request: needs KV binding `SECURITY_KV`, else it is a no-op (`if (!kv) return next()`).
  - Skips static subresources by `Sec-Fetch-Dest` (`script, style, image, font, audio, video, track, manifest, worker`) or file extension (`isStaticSubresource`, 51-62).
  - Checks `ban:<ip>` (permanent) -> 403; exploit regex on full URL (`%00`, `../`, `<script`, `__proto__`, `union select`, `eval(` ...) -> strike + 403; cross-origin non-GET -> strike + 403; POST body > 8 MiB -> 413; KV rate limit 240 GET/min and 30 POST/min per IP (`window:<ip>:<method>:<minute>`, TTL 90 s) -> strike + 429. `STRIKES_TO_BAN = 25` (strike TTL 7 days); at 25 it writes a permanent `ban:`. `RATE_LIMIT_MODE=waf` disables the KV counter when a WAF rule exists.
  - Privacy page discloses this (`privacy.tsx:74-84`).
- `functions/api/comments.js` (94 lines), **blog comments** at `/api/comments`: GET `?slug=` returns `{comments}`; POST `{slug,name,text,website}`. KV binding `COMMENTS_KV`, one key `comments:<slug>` holding a JSON array. Limits: name 60, text 2000, 2000 comments per post, slug `^[a-z0-9][a-z0-9-]{0,80}$`; origin check; honeypot field `website` (silently returns `{ok:true}`); anonymous default name `Anonymous`; no moderation queue. Missing KV: GET returns `[]`, POST 503.
- No analytics anywhere (`privacy.tsx:129-136`: "no cookies of our own, no advertising, no analytics"). GitHub API is called client-side for star count (cached in `sessionStorage` 15 min, `social-links.tsx:50-99`), download counts, and donate-page contributors.

### 1.6 PWA / offline (`build/pwa-vite-plugin.ts`, `src/platform/*`, `public/manifest.webmanifest`)
- Generated `sw.js` (emitted at `generateBundle` order `post`, reads the emitted HTML to precache the hashed `/assets/*` of every page). Cache name `openmouse-landing-<version>-<sha256[:8] of precache list>`; separate `openmouse-fonts` cache.
- Strategies: navigations `networkFirst` (falls back to cache, then `/`); fonts from `fonts.googleapis.com/gstatic` `staleWhileRevalidate`; other same-origin GETs `cacheFirst`. `BYPASS` = `/api/`, `/control-app`, `/protected-assets/`, `/control`, `/admin`. `skipWaiting` + `clients.claim`. Never stores redirected, `no-store`, or non-ok responses. Install uses `Promise.allSettled` so one 404 can't kill install.
- Registered only in production on `load` (`register-sw.ts`). `mountOfflineBanner()` adds a fixed pill: "You're offline. Anything that needs the network will not update." (`offline-banner.css`: bottom 1rem, centered, `#09090b` bg, 1px `rgb(255 255 255/.14)` border, radius 999px, fade+rise 160 ms; reduced motion = no transition; z-index 2147483000).
- Manifest: `standalone`, `background_color/theme_color #09090b`, icons 32, 180, 512 (any + maskable using the same file), categories `utilities, productivity`. Description still reads "Manage supported gaming mice..." (product-specific).
- Tests: `test/pwa-precache.test.ts` asserts unique page files/paths, none bypassed, every markdown post becomes a page.

### 1.7 i18n (`src/i18n/index.ts`)
- English table is a single `as const` object (~880 keys; most belong to the control app and are dead on the site: `set.*`, `adv.*`, `ctl.*`, `adm.*`). Locale types: `en pt es fr de zh ja ko ru ar tr` (`interface-preferences.ts:14`). Non-English tables load via dynamic `import("./locales/xx.ts")` so initial bundle is English only; `t()` falls back to English, `tp()` interpolates `{name}` placeholders.
- Picker = a native `<select class="page-locale-select">` in the nav (no URLs per language, no hreflang). Locale stored in `localStorage["openmouse-interface-settings-v1"]`; first-run `navigator.language` prefix match; `<html lang>` (`pt` -> `pt-BR`, `zh` -> `zh-Hans`) and `dir` (`ar` rtl) updated on change (`page-locale.tsx:41-49`). Arabic RTL tweaks exist in CSS (`[dir="rtl"]` flips arrows, chevrons, padding).
- Some nav/footer/download copy is hard-coded English ("Blog", "Desktop", whole download page, blog, legal). `AGENTS.md`: "Blog posts and the legal pages are English only."
- Clone guidance: if APIWeave stays English at launch, drop the locale machinery (saves ~11 files) but keep `t()` indirection for the nav/footer copy.

### 1.8 Performance posture (no formal budgets)
No budget config or Lighthouse CI in repo. Techniques in use: per-page entries and shared chunks; lazy locale chunks; `landing-data` dynamically imported on the home page (`home.tsx:17-31`); `loading="lazy"` on below-fold images; explicit `width/height` on images; fonts `display=swap`; `modulepreload` for chunks; canvas wordmark redrawn only on resize; ASCII glows are pure text (no images); animations paused when tab hidden (lineup) or off-screen (ascii line); `overflow-x: clip` on shells. Weaknesses to avoid: empty `#app` (no LCP element before JS), 340 KB hero screenshot PNG, 337 KB unused GIF.

### 1.9 Scripts (`package.json`)
`dev: vite`, `build: tsc --noEmit && vite build`, `test: node --test "src/**/*.test.ts" "test/**/*.test.ts"`, `check: build && test`, `preview: vite preview`.

---

## 2. Site map

| Route | Entry | Purpose | Prerendered |
|---|---|---|---|
| `/` | `src/pages/home/home.tsx` | Landing: hero, coverage marquee, product shot, helper-app band, final CTA, sponsors | no |
| `/supported` | `pages/supported/supported.tsx` | Searchable/filterable device catalog (mice/keyboards tabs, brand picker, status chips, collapsible brand tables) | no |
| `/download` | `pages/download/download.tsx` | Desktop app + Bridge downloads, OS detection, launch countdown, Linux curl installer, download counter | no |
| `/check` | `pages/check/check.tsx` | WebHID diagnostic: scan devices, verdict cards, copy-for-Discord | no |
| `/tools` | `pages/tools/tools.tsx` | Card index of browser tools | no |
| `/tools/mouse-rotation` | `tools/mouse-rotation.tsx` | Swipe-angle calibrator (fullscreen + pointer lock, canvas trail) | no |
| `/tools/polling-rate` | `tools/polling-rate.tsx` | Live polling-rate meter | no |
| `/faq` | `pages/faq/faq.tsx` | 8 Q&A cards + contribute panel | no |
| `/blog` | `pages/blog/blog-index.tsx` | Featured post + categorised grids | yes |
| `/blog/<slug>` | `pages/blog/blog-post.tsx` | Article, optional ToC rail, outro, comments | yes |
| `/donate` | `pages/donate/donate.tsx` | GitHub Sponsors amount picker + live contributor wall | no |
| `/contact` | `pages/contact/contact.tsx` | Two cards: GitHub issues, email | no |
| `/privacy`, `/terms` | `pages/legal/{privacy,terms}.tsx` | Legal copy (`LegalPage`/`LegalSection`) | no |
| `/api/comments` | `functions/api/comments.js` | GET/POST comments | n/a |
| `/sitemap.xml`, `/_redirects`, `/sw.js` | build output | | n/a |

Not routes but files: `/benchmarks/peripheral-apps-2026-10-16.json` (downloadable sample data cited by the benchmark post), `/manifest.webmanifest`.

---

## 3. Global chrome

Every page wraps content in `<div class="land-shell ...">` with `<SiteNav/>` first and `<SiteFooter/>` last (`AGENTS.md` rule: "Never build a page-specific header or footer").

### 3.1 Header (`src/shared/site-chrome.tsx:23-50`, `site-chrome.css:52-112`, `site.css:63-174`)
```
+--------------------------------------------------------------------------------------------+
| [mouse mark 22px] OpenMouse   Supported Devices  Tools  Blog  FAQ  Download[New]  Donate   |
|                                                         ........[GH icon+stars] [EN v] [Open the app] |
+--------------------------------------------------------------------------------------------+
  full-bleed bar, sticky top:0, z 20; inner row max 1160px
```
- `<header class="land-nav" dir="ltr">`, `position: sticky; top:0; z-index:20`. Background `rgb(8 9 10 / .78)`, bottom border `1px solid var(--line-1)`, `backdrop-filter: blur(16px) saturate(1.2)` (`site-chrome.css:52-57`; the older `rgba(9,9,11,.72)`/blur 14 in `site.css:63-71` is overridden by the higher-specificity `.land-shell .land-nav`). Full-bleed bar, inner `.land-nav-inner` is `max-width:1160px; margin:0 auto; padding: 12px 1.5rem; gap:10px; display:flex; align-items:center` (`site.css:73-80`, chrome `58`). Total height = 32px controls + 24px padding + 1px border = **57px**; `--nav-h` is read by the hero (`home.css:98`) with fallback 57px and never defined.
- Brand: `favicon-dark.svg` 22x22 (CSS width 18px, `chrome:60`) + text "OpenMouse" 15px/700, `letter-spacing:-0.01em`. Text hidden below 380px (`site.css:172-174`).
- Links (in order): `Supported Devices` (`land.supported`), `Tools` (`tools.nav`), `Blog` (hard-coded), `FAQ`, `Download` + pill `New` (`land.new`), `Donate`. Style: 13.5px/550, color `--text-2`, height 32px, padding 0 11px, radius 6px, hover bg `--surface-2` + color `--text-1`, 120 ms ease. Pill `.land-nav-new`: accent text on `--accent-soft`, 10.5px/700, padding 1px 6px, radius 999px.
- Right cluster `.land-nav-end` (margin-left auto, gap 8): GitHub icon link with star badge (`GitHubLink iconOnly`; hidden < 1080px), language `<select>`, primary CTA "Open the app" (`APP_URL = https://control.openmouse.app/`): accent bg, `--on-accent` text, 32px high, padding 0 14px, radius 6px, 13px/650, `--primary-shadow`, hover = `color-mix(in srgb, var(--accent) 88%, white)`.
- **No mobile menu / hamburger.** Below **1080px** the link row and GitHub icon are hidden (`site.css:114-120, chrome 82-84`); only brand, language select and CTA remain; the footer carries every link. At <= 520px gaps/padding shrink. This is intentional ("all of them are also in the footer", `site.css:114`). Note for APIWeave: with 6-7 links this is a UX gap on mobile; adding a menu would deviate from 1:1 (decision for the team).
- Focus ring: `outline: 2px solid rgb(var(--accent-rgb)/.7); offset 2px` (chrome) and `2px solid var(--accent), offset 3px, radius 6px` (site.css:51-58).
- Language select: transparent bg, no border, 12.5px/600, `--text-2`, custom chevron SVG (stroke `#7f858d`) at right 9px, hover bg `--surface-2`.

### 3.2 Footer (`site-chrome.tsx:52-124`, `site-chrome.css:114-185`)
```
------------------------------------------------------------------------------------------
[mark]  EXPLORE        PRODUCT              SUPPORT                COMMUNITY
        Home           Open the app         FAQ                    [ Discord  Join our Discord ]
        Supported ...  Download [Desktop]   Contact                (D) (X) (GH) (* 12k)
        Mouse Check    Donate               Report issue
        Tools          Contribute (docs)    Discussions
        Blog                                Privacy Policy
                                            Terms of Service

 ░▒▓ O p e n M o u s e ▓▒░     <- dithered canvas wordmark, full width, aspect 1112/196

(c) 2026 OpenMouse Project. All rights reserved. The open source, ...    AGPL-3.0  Terms  Privacy
------------------------------------------------------------------------------------------
```
- Container: `border-top: 1px solid var(--line-1)`, bg `--ink-0`, inner `max-width: var(--content-w)=1160px; padding: 48px 24px 28px`. Grid `72px repeat(4, minmax(0,1fr)); gap:24px`. <= 860px: 2 columns, gap 32/24, mark spans both.
- Column header `h3`: 11px/650, uppercase, `letter-spacing:.08em`, `--text-3` (note: AGENTS.md says "No uppercase micro labels", but the footer headers are uppercase; follow the code). Links 13.5px/500 `--text-2`, padding 4px 0, hover `--text-1`.
- Tag chip `.land-footer-tag` ("Desktop") accent text on `--accent-soft`, radius 3px, 10.5px/700.
- Discord button: `#5865f2` bg, white, 34px high, padding 0 13, radius 6, `--primary-shadow`, hover `filter: brightness(1.1)`.
- Social row: 30px square ghost icon buttons (Discord, X, GitHub) + live star counter (mono 12px, star icon in `--warn`), `margin-inline-start:-6px`.
- Wordmark: `DitherWordmark` canvas (Section 7.6), `margin: 32px 0 6px`, `pointer-events:none`.
- Bottom row: copyright "(c) {year} OpenMouse Project. All rights reserved." + tagline "The open source, cross-platform mouse configurator."; legal links `AGPL-3.0` (to LICENSE), Terms of Service, Privacy Policy, 12px `--text-3`.
- Dead CSS: `site.css:529-633` still defines an older footer (`.land-footer-grid`, `-brand`, `-tagline`, `.land-fwordmark`) overridden/unused; do not port.

### 3.3 Theme handling
- **Dark only.** There is no light mode and no theme toggle on the website. Tokens are scoped to `.land-shell`; `html, body { background:#08090b }` (`site.css:7-11`) and the HTML shell inlines `style="background:#08090b"`; `<meta theme-color #09090b>`. `color-scheme: dark` is set only on the donate shell (`donate.css:1-3`), so native form controls on other pages (e.g. `<select>` popups) rely on the `option { background: var(--solid-2) }` override.
- `interface-preferences.ts` lists 11 control-app themes (Emerald, Violet, Ice, Ember, Mono, Miku, Catppuccin..., NieR, Liquid Glass) and `colorMode`, but the site only reads `locale` from it. The landing page hard-codes the accent `#5dde89` (the control-app "Mono/Emerald"-like green). Treat the theme machinery as inherited dead code.
- Selection: `::selection { background: rgb(var(--accent-rgb)/.32) }`.

### 3.4 Language switcher
See 1.7: single `<select>` in nav; options labelled in native names (`English, Português, Español, Français, Deutsch, 中文, 日本語, 한국어, Русский, العربية, Türkçe` from `set.*` keys).

---

## 4. Design tokens (website)

All tokens live in one block, `.land-shell { ... }` (`src/shared/site-chrome.css:1-50`). `AGENTS.md:9-14`: "same tokens as the control app, DM Sans, JetBrains Mono for figures, one accent, lit translucent surfaces"; rule "No new hex in page CSS". The control panel's `DESIGN.md` is not in this repo, so I cannot diff against it. Evidence of the relationship: the screenshot (`public/screenshot-control.png`) shows the same near-black ground, green accent, DM Sans UI and mono numerals ("1,000 Hz" in JetBrains Mono).

### 4.1 Colour
| Token | Value | line |
|---|---|---|
| `--ink-0` | `#08090a` (footer bg, screenshot wells) | 2 |
| `--ink-1` | `#0c0d0f` (page bg) | 3 |
| `--solid-1` | `#141618` | 4 |
| `--solid-2` | `#1b1e21` (popovers, select options) | 5 |
| `--tint-rgb` | `214 228 240` (cool white tint used for all translucent surfaces/lines) | 6 |
| `--text-1/2/3/4` | `#eef0f2` / `#aab0b7` / `#7f858d` / `#565b63` | 7-10 |
| `--accent` | `#5dde89` | 11 |
| `--accent-rgb` | `93 222 137` | 12 |
| `--on-accent` | `#07160e` | 13 |
| `--ok / --warn / --bad` | `#5dde89` / `#f2b84b` / `#ff6b6b` | 14-16 |
| `--surface-1..4` | `rgb(tint / .035 / .06 / .09 / .13)` | 17-20 |
| `--well` | `rgb(0 0 0 / .26)` (inset field bg) | 21 |
| `--glint` | `rgb(tint/.03)` | 22 |
| `--accent-soft` | `rgb(accent/.14)` | 23 |
| `--accent-line` | `rgb(accent/.45)` | 24 |
| `--line-1/2/3` | `rgb(tint/.07 / .11 / .18)` | 25-27 |
| Page glow (home) | `radial-gradient(1100px 620px at 78% -8%, accent/.085, transparent 64%)` over `--ink-1` (`home.css:5-6`); other pages `1000px 520px at 50% -10% accent/.075-.08` (`site.css:30-33`, `supported.css:12-14`) | |
| Discord brand | `#5865f2` (`chrome:150`) | |
| Status palette (supported page only) | supported `#5fd08a`, pr `#b79cff`, quickwin `#6fb2ff`, likely `#e3b453`, driver `#f09a5b`, unknown `#8d96a3`, bridge `#4fd6c6`, pending `#9aa4b2` (`supported.css:3-10`) | |
| Blog cover/shot gradients | `#10251c`, `#0b1320`, `rgba(56,120,170,.35)`, `rgba(105,210,141,.28)` (`blog.css:11-25`) | |
| Blog warn border | `#e8b267`; comment error `#e2686f`; blockquote rule `#263238` | |

**Inconsistency to resolve when cloning**: older rules still use the previous mint `#69D28D` / `rgba(105,210,141,…)` (`blog.css`, `faq.css:26,32,55`, `donate.css`, `page-locale-select` hover in `site.css:137`, `favicon-dark.svg` green bar `#69D28D`, `og-image.png`) while the new token is `#5dde89`. Use one token everywhere.

### 4.2 Surfaces & elevation (all in `site-chrome.css:28-38`)
- `--sheen: linear-gradient(180deg, rgb(255 255 255/.025), transparent 60%)`: a faint top highlight layered over surfaces.
- `--lit: inset 0 1px 0 rgb(255 255 255/.065), inset 0 0 0 1px rgb(tint/.045)`: the signature "lit" edge replacing borders. **Cards have no CSS border; they use `--lit`.**
- `--inset-shadow: inset 0 1px 2px rgb(0 0 0/.45), 0 1px 0 rgb(255 255 255/.035)` for wells/inputs.
- `--btn: linear-gradient(180deg, rgb(255 255 255/.05), rgb(255 255 255/.015)), var(--surface-2)`; `--btn-hover` (.075/.03 over `--surface-3`); `--btn-shadow: inset 0 1px 0 rgb(255 255 255/.07), 0 1px 2px rgb(0 0 0/.4)`.
- `--primary-shadow: inset 0 1px 0 rgb(255 255 255/.28), 0 1px 2px rgb(0 0 0/.45)`; primary CTA adds `0 12px 30px -14px rgb(accent/.9)` glow (`site.css:290`).
- `--shadow-float: 0 18px 44px -14px rgb(0 0 0/.7), 0 2px 6px rgb(0 0 0/.3)`; `--key`, `--key-shadow` (unused on site); `--stage-light: radial-gradient(62% 58% at 50% 46%, accent/.13, transparent 72%)` (unused on site).
- Product shot shadow: `var(--lit), 0 50px 120px -40px rgb(0 0 0/.95), 0 0 0 1px rgb(accent/.06)` (`home.css:183`).

### 4.3 Typography
- Fonts: `--font-sans: "DM Sans", system-ui, -apple-system, "Segoe UI", "Noto Sans", sans-serif`; `--font-mono: "JetBrains Mono", ui-monospace, "Cascadia Mono", monospace` (`chrome:43-44`). Loaded: DM Sans `opsz 9..40`, weights 400/500/600/700/800; JetBrains Mono 400/500/600 (`build/pages.ts:181-182`).
- Mono is used for **figures only**: stat counts, vote counts, polling Hz, `coverage` numbers, hex IDs, star counters, ASCII art, code.
- `-webkit-font-smoothing: antialiased`.

| Role | Size / weight / tracking / line-height | Where |
|---|---|---|
| Home H1 | `clamp(40px, min(6.4vw, 9svh), 84px)` / 750 / -0.045em / 0.96, `text-wrap: balance` | `home.css:101-107` |
| Final CTA H2 | `clamp(38px, 5.6vw, 72px)` / 750 / -0.045em / 0.98 | `home.css:261` |
| Page title (`.land-page-title`) | `clamp(36px, 5.4vw, 60px)` / 750 / -0.045em / 1.02 | `site.css:208-216` |
| Supported H1 | `clamp(34px, 4.6vw, 54px)`/750/-0.045em/1.02; check H1 `clamp(36px,5.4vw,56px)` | |
| Section H2 (`.lp-app h2, .lp-bridge h2`) | `clamp(26px, 3vw, 36px)` / 700 / -0.035em / 1.1; bridge band `clamp(22px,2.4vw,28px)` | `home.css:17-22, 206` |
| `.land-section-head h2` | `clamp(24px, 3vw, 32px)`/700/-0.035em/1.12 | `site.css:249` |
| Panel H2 | `clamp(26px, 3.4vw, 36px)`/700/-0.035em/1.1 | |
| Card H2/H3 | 16px/650/-0.015em/1.3; feature H3 15.5px/650; step H3 15px/650 | |
| Lead | 17px/1.6 `--text-2` (hero: `clamp(15px, 2svh, 18px)`, max 560px) | |
| Body | 15.5px/1.65 `--text-2`; card p 14px/1.6 | |
| Kicker | 13px/600 accent, sentence case | `site.css:232` |
| Buttons | lg 42px, 14px/600; md 34px, 13px/600; nav CTA 13px/650 | |
| Micro | badges 12px/600; chips 12.5px/550; table 13.5px; footer h3 11px/650 uppercase .08em | |
| Blog body | 0.98rem/1.7; blog H1 `clamp(1.8rem,5vw,2.4rem)`/700/1.15/-0.02em; blog H2 1.3rem/700 | `blog.css` |
| Legal H1 | `clamp(34px,5vw,52px)`/750 | `site.css:646` |

Copy rules (`AGENTS.md:13-18`): sentence case, no uppercase micro labels, **no em dashes in copy** (the site uses " - " hyphens), real data only (counts are computed from the dataset, never typed).

### 4.4 Spacing / layout
- Content widths: `--content-w: 1160px` (nav, footer, `.land-page`); home column `--col: 1112px` via `.lp-section { width: min(var(--col), calc(100% - 48px)); margin-inline:auto }` (`home.css:14`); hero copy max 820px; legal 760px; check/tools forms 860px; blog article 680px (layout 1080px); page head 760px.
- Page padding: `.land-page { padding: clamp(48px,7vw,80px) 24px clamp(56px,8vw,96px) }`; `.land-section { margin-top: clamp(48px,7vw,88px) }`; home sections `padding-block: 48px`, app 104/56, final 120/64, sponsors 96/24/72.
- Grid gaps: 12px cards (`.land-grid`, `repeat(auto-fit, minmax(248px, 1fr))`; `--two` minmax 320px).
- Mobile gutter: 24px -> 16px at <= 560px.

### 4.5 Radii
`--r-xs:3px` (badges, tags), `--r-sm:6px` (buttons, nav links, inputs), `--r-md:10px` (steps, notes, wells), `--r-lg:14px` (cards, panels, shots). Ad hoc: 9px (glyph tile, card icon), 7px (step number), 12px, 18px (FAQ cards), 999px (pills, chips, stars).

### 4.6 Motion tokens
`--ease: cubic-bezier(0.2, 0.7, 0.2, 1)`, `--t-fast:120ms`, `--t-base:180ms`, `--t-slow:260ms` (`chrome:45-48`).

### 4.7 Control-panel differences (what I can say)
Not diffable without the control repo. Observable from `screenshot-control.png`: sidebar 340px (at 2000px), cards with the same lit edge, green selected-row tint; `interface-preferences.ts` default theme `"Mono"`. The website therefore uses a single fixed palette whereas the control app is themeable (11 themes, light/dark/system, glass-intensity slider). Treat the website as "the control app in its default dark theme".

---

## 5. Home page, section by section

DOM order (`home.tsx:268-290`): `SiteNav` -> `<main>` { `.lp-fold` [ASCII hero-r, ASCII hero-l, Hero, Brands] -> TheApp -> Bridge -> SeeForYourself -> Sponsors } -> `SiteFooter`. Root: `<div class="land-shell land-shell--marketing lp">`. `useScrollReveal()` is active. `.lp` sets `--col:1112px`, `overflow-x: clip`, `main { display:grid }`, bg = `radial-gradient(1100px 620px at 78% -8%, accent/.085, transparent 64%), var(--ink-1)`, no-repeat.

### 5.0 Fold container (`.lp-fold`, `home.css:98`)
`position:relative; isolation:isolate; overflow-x:clip; display:flex; flex-direction:column; min-height: calc(100svh - var(--nav-h,57px))`. So hero + brands strip fill exactly one viewport below the sticky nav. At `max-height: 700px`: hero padding-top 18px, copy gap 10px, lineup min-height 110px, brands padding 14px.

### 5.1 Hero (`Hero`, `home.tsx:84-103`)
Purpose: state the promise, one primary action, one secondary, a requirements line, and a rotating product showcase.

```
+------------------------------------------------------------------------------+
|  ▒▒▓▓░ (ascii glow, left, faint)                  ░▒▓▓▓▒░ (ascii, top-right)   |
|                  (o) Free · Open source · No vendor software                   |
|                     One app for every mouse.                                   |
|        OpenMouse runs entirely in your browser over WebHID - DPI, ...          |
|              [ Open the app -> ]   [ Check your mouse ]                       |
|                (Chrome)(Edge) Works in Chrome, Edge and other Chromium browsers.|
|                                                                                |
|        __            ___            ____            ___            __          |
|       (mouse)      (mouse)       ( MOUSE )       (mouse)        (mouse)        |
|        -2            -1             0               +1            +2            |
|           (green radial glow under the centre item, soft floor sheen)          |
+------------------------------------------------------------------------------+
```
Copy (English, `i18n/index.ts`):
- Pill (`land.eyebrow`): "Free · Open source · No vendor software", with a 7px `--ok` dot ringed by `0 0 0 3px accent/.16`; pill = 28px high, radius 6, `--surface-1` + `--lit`, 12.5px/550 `--text-2`.
- H1 (`land.hero`): **"One app for every mouse."** (5 words, 24 chars).
- Lead (`land.lead`, 36 words): "OpenMouse runs entirely in your browser over WebHID - DPI, polling rate, buttons, and RGB, for dozens of gaming mice, with no accounts, no installs, and no telemetry sent anywhere."
- Primary CTA (`land.openApp`): "Open the app" + `ArrowRight` 16px stroke 2.2 (nudges +2px on hover). Secondary (`land.checkMouse`): "Check your mouse" -> `/supported`. Both `lp-btn is-lg` (42px).
- Requirements line (`lp.req`): Chrome + Edge glyphs (14px, `--text-2`) + "Works in Chrome, Edge and other Chromium browsers." 13px `--text-3`, `margin-top:-6px`.

Layout: `.lp-hero { flex:1; display:flex; column; align-items:center; padding-top: clamp(28px, 6svh, 72px) }`; `.lp-hero-copy` grid, centered, `width:min(820px, 100% - 48px)`, gap `clamp(12px, 2.2svh, 20px)`; copy wrapper has `data-reveal`.
Responsive: <= 560px copy width `100% - 32px`, lead 16px, CTA row full width with each button `flex:1`.

#### Lineup carousel (`Lineup`, `home.tsx:35-82`, `home.css:113-149`)
- 8 product PNGs fetched from `https://img.openmouse.app/` (Razer Viper V3 Pro, Logitech G502 X PLUS, WLMouse Beast Max, Zaunkoenig M3K, Attack Shark R5 Ultra, Endgame Gear OP1 8K, Finalmouse ULX, Lamzu Maya X). `aria-hidden`, `alt=""`, `draggable=false`, `title=name`.
- Container `.lp-lineup`: `position:relative; flex:1; width:min(1180px,100%); min-height:170px; margin-top: clamp(8px,2svh,24px)`. `::before` (inset 0 -10%) paints two radial glows: `38% 50% at 50% 62%, accent/.2` and a floor sheen `50% 16% at 50% 92%, white/.05`.
- Items: `position:absolute; left:50%; bottom:2%; height:96%; max-height:min(400px, 30vw); aspect-ratio:1; object-fit:contain; filter: drop-shadow(0 30px 28px rgb(0 0 0/.6)) saturate(calc(var(--o)+.15)); transform: translateX(calc(-50% + var(--x))) scale(var(--s)); transform-origin: 50% 92%`.
- State machine: `front` index (0..7) advances every `TURN_MS = 2800` ms via `setInterval`, only if `document.hidden` is false, paused on `mouseenter`, disabled entirely under `prefers-reduced-motion` (it then sits on item 0). Each item's slot `d = wheelSlot(at, front)` = shortest signed circular distance (range -4..+3 for n=8). `data-slot` is `d` when `|d| <= 3` else `"off"`.
- Slot table (`--x` is % of the item's own width): 0: x 0, s 1, o 1, z 3 | ±1: x ∓84%, s .7, o .8, z 2 | ±2: x ∓148%, s .5, o .45, z 1 | ±3: x ∓196%, s .36, o 0, z 0 | off: s .3, o 0, **no transition** (so wrap-around items teleport invisibly).
- Transition: `transform 1100ms, opacity 1100ms, filter 1100ms`, all `cubic-bezier(0.65, 0, 0.35, 1)` (ease in-out, symmetrical).
- <= 560px: `max-height:50vw`; ±1 at ∓70%; ±2 opacity 0.

### 5.2 Brands strip (`Brands`, `home.tsx:105-137`)
Purpose: social proof of breadth, with numbers computed from the real dataset.
```
-----------------------------------------------------------------------------------
        Works with 190 mice from 24 brands.        (numbers = mono, underlined accent, link to /supported)
   ◄fade  Logitech   Razer   Lamzu   Attack Shark   WLMouse   Endgame Gear ... ►fade   (marquee, 70s linear)
-----------------------------------------------------------------------------------
```
- Data: `landing-data.ts` filters `status==="supported"` rows; `supportedModels` = count, `supportedBrands` = distinct brands sorted by model count desc then alpha. Loaded via dynamic import after first render; until then a placeholder `<div class="lp-brands is-loading" min-height:106px>`.
- Copy template (`lp.coverage`): "Works with {models} mice from {brands} brands." `splitCoverage()` turns the two numbers into `<a href="/supported">` links styled mono 1.12em, `text-decoration: underline 2px var(--accent-line)`, offset 5px.
- Box: `display:grid; gap:16px; padding-block: 26px 22px; border-block: 1px solid var(--line-1); background: rgb(0 0 0/.14)`. Coverage 17px/500, centered, `--text-2`.
- Marquee: two identical `<ul>` tracks side by side (second `aria-hidden`), `display:flex; gap:40px; padding:0 20px`, each `animation: lp-marquee 70s linear infinite` with `@keyframes lp-marquee { to { transform: translateX(-100%) } }` (seamless loop). Items 19px/700, tracking -0.03em, `--text-3`, hover `--text-1`. Edge mask `linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)`. Hover on the strip pauses. `[dir=rtl] .lp-marquee {direction:ltr}`. Reduced motion: animation off, tracks wrap and center (`row-gap:10px`), mask removed, duplicate track hidden.

### 5.3 "Built to replace the vendor apps" (`TheApp`, `home.tsx:139-177`, `home.css:172-193`)
```
+----------------------------------------------------------------------------------+
| Built to replace the        +-----------------------------------------------+---->
| vendor apps                 | o o o        control.openmouse.app            |  bleeds
|                             |-----------------------------------------------|  to the
| [globe] Runs in your        |  <screenshot-control.png 2160x1290>           |  viewport
|         browser             |                                               |  right
|   No installer, ...         |                                               |  edge
| [cpu]  Dozens of mice,      +-----------------------------------------------+---->
|        one app
|   One consistent interface...
| [code] Fully open source
|   Every driver is reverse-engineered ...
+----------------------------------------------------------------------------------+
```
- Grid `minmax(0, 380px) minmax(0, 1fr)`, gap 56px, `align-items:center`, `padding-block: 104px 56px`. <= 960px: single column, gap 36, padding-top 72, shot stops bleeding.
- Left (`data-reveal`): H2 (`lp.whyTitle`) "Built to replace the vendor apps"; three list rows (`.lp-why`, gap 22). Each: 32px glyph tile (radius 9, gradient `accent/.2 -> .08`, inset ring `accent/.22`, glow `0 4px 14px -6px accent/.55`, icon 16px stroke 1.9) + H3 15.5px/650 + p 14px `--text-2`.
  1. `Globe2`: "Runs in your browser": "No installer, no background service, no account. Plug in your mouse, open the page, and it's there over WebHID."
  2. `Cpu`: "Dozens of mice, one app": "One consistent interface across brands and models, instead of a different bloated app per manufacturer."
  3. `Code2`: "Fully open source": "Every driver is reverse-engineered in the open and reviewed on GitHub - nothing phones home, and you can read exactly what it does."
- Right: `<a class="lp-app-shot" href=APP_URL>`: fake window chrome bar (38px grid `1fr auto 1fr`; 3 dots 10px `--surface-4`, URL chip `control.openmouse.app` mono 11.5px on `--well`, radius 6) over the 2160x1290 screenshot (lazy). Radius 14, bg `--ink-0`, shadow in 4.2. `margin-inline-end: calc((100vw - min(var(--col), 100vw - 48px)) / -2 + 24px)` makes it **bleed to the right viewport edge** (24px short). Hover: `translateY(-3px)` over 260 ms var(--ease). A 1px accent gradient line sits along its bottom (`::after`, inset 0 12%). Alt text (`land.screenshotAlt`) describes the Performance tab.

### 5.4 Bridge band (`Bridge`, `home.tsx:179-201`)
```
+---------------------------------------------------------------------------------+
| (accent glow from left)                                                         |
| [panel img 150px]  [OPENMOUSE BRIDGE]  badge                  [ ⤓ See downloads ]|
|                    Need more than the browser?                                  |
|                    OpenMouse Bridge is a small, free helper for your computer... |
+---------------------------------------------------------------------------------+
```
- `section.lp-section.lp-bridge[data-reveal]`: grid `auto minmax(0,1fr) auto`, gap 32, `margin-block:48px`, padding `24px 32px 24px 24px`, radius 14, bg `radial-gradient(40% 140% at 0% 50%, accent/.08, transparent 70%), var(--sheen), var(--surface-1)` + `--lit`.
- Image `/bridge-panel.png` 320x306 shown at 150px, radius 10, `--shadow-float`. Badge (`land.bridgeKicker`) "OPENMOUSE BRIDGE" (stored uppercase in the string; `.lp-badge.is-accent` forces `text-transform:none` but the string itself is capitalised): 22px tall, radius 3, accent on `--accent-soft`.
- H2 (`land.bridgeTitle`): "Need more than the browser?" Body (`land.bridgeBody`): "OpenMouse Bridge is a small, free helper for your computer. It gets Razer mice working on Windows again, lets OpenMouse run in Firefox, and switches your settings automatically when a game launches." 15px `--text-2`, max 560px.
- CTA (`land.bridgeCta`): secondary button "See downloads" with `Download` icon -> `/download`.
- Responsive: <= 960px: 2 columns, button spans row (`justify-self:start`); <= 560px: 1 column, padding 22, gap 18, image 120px.

### 5.5 Final CTA "See it for yourself" (`SeeForYourself`, `home.tsx:255-266`, `home.css:260-263`)
```
                                See it for yourself
              Plug in your mouse, open the app and every setting it has is right there. No download, no account.
                                    [ Open the app -> ]
```
Centered grid, gap 16, `padding-block:120px 64px` (80 at <= 560). H2 `lp.finalTitle` "See it for yourself" (max-width 760, the large display size in 4.3). P `lp.finalBody`: "Plug in your mouse, open the app and every setting it has is right there. No download, no account." 17px, max 520. Primary large button `margin-top:12px`.

### 5.6 Sponsors (`Sponsors`, `home.tsx:203-253`, `home.css:209-258`)
```
        ░░▒▒▓▓███▓▓▒▒░░░░░▒▒▓▓▓▓▒░░  (ASCII wave divider, fades at ends, straddles top)
                       Our sponsors
     OpenMouse stays free and independent thanks to the people and companies backing it.
   +------------------+  +------------------+  +------------------+
   |   HYPERTUNE      |  |      HONE        |  |       EXM        |   logo tiles, lift on hover
   +------------------+  +------------------+  +------------------+
```
- Placed **after** the final CTA, just above the footer. `.lp-sponsors`: grid, gap 24, centered, `position:relative; isolation:isolate; margin-block:0; padding: 96px 24px 72px` (76 top at <= 560).
- Divider `AsciiWave seed=33 cols=300 rows=6` absolutely positioned `top:16px; left:50%; transform: translate(-50%,-50%)`, color `accent/.22`, edge mask 10%/90% (9px font and top 14px at <= 700).
- H2 (`lp.sponsorsTitle`) "Our sponsors" 19px/650; P (`lp.sponsorsBody`) 14px `--text-2`, `text-wrap:balance`, max 540.
- Tiles `.lp-sponsor-logo`: `width: clamp(240px, 30vw, 340px); min-height:128px; padding: 26px 24px; radius 14; sheen + surface-1 + lit`; hover `translateY(-3px)`, surface-2, extra shadow `0 22px 44px -22px rgb(0 0 0/.8)`. Each logo height from `--logo-h` (26, 52, 34px) with auto width and `max-width:100%`. Data array `SPONSORS` (name, href, logo path, w, h, logoHeight); list wraps, gap 14. aria-label "Visit {name}".

### 5.7 Footer (see 3.2).

### 5.8 Decorative ASCII glows (home-wide behaviour)
`.lp-ascii`: `position:absolute; z-index:-1; font: 500 11px/1.4 var(--font-mono); white-space:pre; color: accent/.38; pointer-events:none; user-select:none`, inside `.lp-fold` (an isolated stacking context).
- `.lp-ascii--hero-r`: `top:0; right:0`; field props `seed 7, cols 104, rows 40, origin [1.02, -0.04], reach .62`.
- `.lp-ascii--hero-l`: `top:22%; left:0; color accent/.26`; `seed 21, cols 64, rows 34, origin [-0.04, 0.5], reach .5`.
- <= 1000px: left glow hidden, right glow alpha .20; <= 700px: right glow 9px font, alpha .16.
Algorithm in Section 7.5.

### 5.9 Home scroll behaviour
Reveal-on-scroll only on the hero copy, app copy, app shot, bridge band, final CTA, sponsors (those carry `data-reveal`); see Section 8. No parallax, no scroll-snap, no sticky sections. The only sticky element is the nav.

---

## 6. Every other page

All use `site.css` plus their own CSS; all start with `<SiteNav/>` and end with `<SiteFooter/>`.

### 6.1 Download (`pages/download/*`)
```
                          Get OpenMouse                       (kicker)
                       Download OpenMouse                     (H1 .land-page-title)
   OpenMouse runs in your browser, no install needed. You can also get the desktop app, ...
                 [ Open the app ]  [ Install guide ]*         (*only after Bridge launch)
   ░ ASCII glow pinned to page top-right (seed 7, same as hero-r)
   ~~~~~~~~ glitching ASCII line (seed 33) ~~~~~~~~
   +--------------------------+  +----------------------------------------------+
   | [monitor icon]           |  | OpenMouse as a standalone app, no browser... |
   | Desktop app (kicker)     |  | • Windows, and macOS on Apple Silicon        |
   | OpenMouse Desktop (H2)   |  | [ ⊞ Download for Windows ]  (OS-detected)    |
   | [overview screenshot]    |  | Also for macOS · Release notes · Join Discord|
   +--------------------------+  | note: not code-signed yet ...                |
   ~~~~~~~~ glitching ASCII line (seed 47) ~~~~~~~~
   +--------------------------+  +----------------------------------------------+
   | [plug icon] Helper app   |  | Runs in your system tray ...                 |
   | OpenMouse Bridge         |  | (⤓ 12,345 downloads) pill, from GitHub API   |
   | [bridge panel]           |  | [Download for <OS>]                          |
   +--------------------------+  | Or install on Linux from a terminal:         |
                                 | [ curl -fsSL ... | bash        ][Copy]          |
                                 | Also for macOS · Linux · Install guide ·...  |
                                 | ▸ Installing Bridge  (<details>, 3 numbered steps + note) |
                                 +----------------------------------------------+
```
- Page frame `.land-page.dl-page` (1160 max). Hero `.dl-hero` padding-block 24/64 reusing `.land-page-head` (760 centered, gap 16). Buttons: `.land-cta` + `.land-cta-secondary` (42px, radius 6).
- Product rows `.dl-product`: grid `minmax(0,1fr) minmax(0,1.4fr)`, gap `clamp(32px,6vw,80px)`, padding 56/24, `align-items:center`; <= 700px single column, padding 32/16. Left = icon tile (34px, `--surface-2`, radius 6), kicker (`land-kicker`), H2 `clamp(26px,3vw,36px)`/600, framed screenshot `.dl-shot` (padding .9rem, radius 14, `--lit`, bg `radial-gradient(120% 90% at 50% 0%, accent/.09, transparent 70%), linear-gradient(180deg, surface-1, transparent 60%), var(--ink-1)`; image `min(100%, 400px)`, radius 10).
- Download buttons `.dl-btn.dl-btn-primary.dl-btn-lg`: padding 1rem 1.8rem, radius 12, 1.05rem/600, 20px OS glyph; **OS detection** (`shared/detect-os.ts`: `userAgentData.mobile` -> none; regex android/iphone/ipad/cros -> none; win/mac/linux) shows one primary button for the visitor's OS (`[windows]`, `[mac]`, `[linux]`) or all builds when unknown, with "Also for ..." links for the rest.
- Release/asset URLs are GitHub `releases/latest/download/<file>` (`download.tsx:17-26`): `OpenMouseDesktopSetup.exe`, `OpenMouse.dmg`, `OpenMouse-Bridge-windows-x64-setup.exe`, `OpenMouse-Bridge-macos-universal.dmg`, `OpenMouse-Bridge-linux-x86_64.AppImage`.
- **Launch gating**: `BRIDGE_LAUNCH = 2026-09-23T17:00:00Z`; until then the Bridge card shows a dashed disabled pill "Available Sep 23, 1:00 PM EDT" (formatted in visitor's locale) and hides the screenshot/Install guide; a timer flips it live (`useLaunched`). Not needed for APIWeave.
- **Download counter**: `fetch(api.github.com/repos/.../releases?per_page=100)`, sums `download_count` of `.exe/.dmg/.appimage/.zip` assets over non-prerelease releases; renders a pill (`.dl-count`, radius 999, `--lit`, mono 15px/600) "12,345 downloads".
- **Copy-to-clipboard command** (`LinuxInstallCommand`): `<code>` row on `--surface-2` with `--lit`, radius 10, ghost "Copy" button -> "Copied" for 2 s.
- `<details class="dl-install">`: summary 1.05rem/600 with a CSS chevron made from a rotated 8px bordered square (`rotate(45deg)` -> `-135deg`, 0.15 s); body contains `.land-steps` (numbered cards with mono counter squares, `counter-reset: land-step`) and a `.land-note`.
- `.land-note`: padding 14/16, radius 10, bg `accent/.06`, inset ring `accent/.18`, 14.5px.
- **ascii-line.tsx** (glitching divider): `RAMP = ".:-=+*#"` (7 levels), `GLITCH = "01/\\|<>_~^"`, `TICK_MS = 130`. Base line (cols=200): mulberry32(seed) -> three phases p1,p2,p3 ∈ [0,2π); per column `edge = sin(π·x/(cols-1))^0.7`, `pulse = 0.5 + 0.5·sin(0.085x+p1)·cos(0.029x+p2) + 0.18·sin(0.21x+p3)`, `level = max(0,pulse)·edge·0.9 + (rand-0.5)·0.12`, char = `RAMP[clamp(floor(level·7), 0, 6)]`. Glitch loop (new PRNG seeded `seed·7919+13`): each tick, decrement TTL of live glitches; with 70% probability spawn 1-3 new glitches at random column in `[4, cols-5)`: 35% a stray `GLITCH` char, else the neighbouring ramp level (±1 equally likely); TTL 2-4 ticks (260-520 ms). Text content is rewritten via `el.textContent` (no React re-render). Runs only while on screen (`IntersectionObserver` start/stop `setInterval`); not at all under reduced motion; `aria-hidden`.
- `.dl-divider`: `height:20px; margin-block:-10px; overflow:hidden; mask 25%/75%`; the `<pre class="dl-wave">` is centered with `translate(-50%,-50%)`, 11px mono, accent/.30 (9px at <= 700).
- `.dl-ascii`: page-anchored top-right glow `inset-block-start:56px; inset-inline-end:0; accent/.28` (.16 at <= 700px), parent `.dl-shell{position:relative; isolation:isolate; overflow-x:clip}`.

### 6.2 Supported (`pages/supported/*`)
```
 Device catalog                                         (kicker, accent)
 Supported Devices                                      (H1)
 Which gaming mice and keyboards work with OpenMouse - ...
 190 supported · 420 total tracked                      (mono numerals, first accent)
 [Mice 420] [Keyboards 12]                              (tab chips)
 +[🔍 Search by brand, model, or protocol…        ][All brands ▾]  37 devices [x]+  sticky
 [All 420][● Supported 190][● PR pending 6][● Quick Win 4]... (status chips, multi-select)
 ▸ What do the tags mean?                               (details legend, 2-col dl)
 +- ▾ Logitech  [31]                                     (2 requests) -----------------+
 | Model            Status          Notes                                 Votes       |
 | G502 (all ...)   ✓ Supported     Wired PIDs ...                        77          |
 +--------------------------------------------------------------------------------+
 ... (10 brand groups at a time)         [ Show more brands (14) ]
```
- Data: `MICE` (`src/data/supported-mice.ts`: `{brand, model, status, req, note, pids?}`; statuses `supported, pr, quickwin, likely, driver, unknown, bridge, pending`; order table at lines 39-48), merged with registry (`withRegistryMice`), keyboards separate; `mouseMatchesQuery` search over brand/model/protocol. Search term from `?q=`, tab from `?type=keyboards`, written back with `history.replaceState` (`switchKind`).
- Toolbar `.sp-toolbar`: `position:sticky; top:64px; z-index:5` (56 at <= 720), bg `rgb(14 15 18/.86)`, `--lit`, `backdrop-filter: blur(12px)`, padding 8, radius 10. Search well 40px high, `--well` + `--inset-shadow`, focus = inset 1px `--accent-line` + accent icon.
- **BrandPicker**: button trigger + popover (260px, `--solid-2`, `--lit` + `--shadow-float`, with search input and a scroll list of brands + counts, 320px max height); closes on outside `mousedown` / Escape; keyboard roles listbox/option.
- Status chips `.sp-chip`: 30px, radius 999, `--surface-1`+`--lit`, when on: bg `color-mix(--st 16%)`, inset ring `color-mix(--st 45%)`; dot 7px with glow `0 0 8px color-mix(--st 60%)`. Count in mono 11.5px.
- Groups: brand sections sorted by total requests desc then name; collapsed state persisted in `localStorage["openmouse.collapsedBrands"]`; chevron rotates -90deg (180 ms). Rows sorted by status order then votes. Table: header 12px `--text-3`, rows 13.5px, hairlines `--line-1`, row hover `rgb(255 255 255/.02)`; model col 30%, status col 150px, votes col 72px right-aligned mono (`is-hot` accent when >= 3). Badge `.sp-badge` 22px, radius 3, tint `color-mix(--st 14%)`, "supported" shows a Check icon.
- Pagination: 10 groups per "Show more brands (N)" (accent primary button).
- <= 720px: toolbar wraps (search full row, picker flex 1), status chips become a horizontal scroll row (no scrollbar), tables become 2-column stacked cards with the votes and "requests" hidden.
- JSON-LD `WebApplication`.

### 6.3 Check (`pages/check/*`)
Narrow form page (`.chk-main` 860px). Kicker "HID diagnostics" -> H1 "Mouse Check" -> paragraph -> panel with compatibility banner (dot ok/warn: "WebHID is available in this browser - device scanning is supported." / "WebHID is not available. Use Chrome or Edge on desktop to run the diagnostics.") and primary "Scan for mice" button (disabled opacity .5 if unsupported or busy; label "Scanning…", then "Scan again") + note "You'll see a browser prompt to select devices.". Results: heading "RESULTS - N DEVICES", a `DeviceCard` per device (name, `brand · VID_xxxx · PID_xxxx` mono, verdict badge(s): `WebHID full / Partial / Limited / Native only / Unknown` coloured accent/warn/bad; HID collections table in a `--well` inset panel with usage page label, `Usage 0x..`, report counts; Razer TX-ID probe rows ✓/✗; opened ok/err line; verdict note), then an accent-tinted share bar "Share these results with the OpenMouse team on Discord." + "Copy for Discord" secondary button (-> "Copied!" 2 s) producing a Markdown report (`buildDiscordSummary`). Scan logic in `check-scan.ts` (vendor-ID filter list, verdict heuristics, Razer safe probe, Endgame Gear probe skipped for safety). JSON-LD `WebApplication`. Product-specific, but the **pattern** (status banner + action + result cards + "copy for Discord") is reusable.

### 6.4 Tools (`pages/tools/*`)
- `/tools`: header with `.land-aurora` (soft radial) + H1 "Tools" + lead "Small tools for your mouse. Everything runs in your browser and nothing is uploaded."; 2-col `.land-grid--two` of link cards (`tools-card`: padding 28/24, icon tile 34px with Tabler SVG, H2, p max 40ch, footer link "Open tool →" accent, underline on hover).
- Tool page template (both tools): `.land-page-head` with kicker breadcrumb link "Tools", H1, lead; `.rot-layout` (width min 860px): optional numbered `.rot-steps`, a **pad** (`.rot-pad`: height `clamp(220px, 34vw, 320px)`, radius 14, `--sheen`+`--surface-1`+`--lit`, accent colour, cursor pointer, `user-select:none`; measuring state `box-shadow: --lit, 0 0 0 2px accent/.35; cursor:none`), a result card (`.rot-result`: `--well` + `--inset-shadow`, label 14px, value mono `clamp(32px,6vw,44px)`/600), a note, and a "How it is calculated" section (`border-top`, H2 20px/650, paragraphs max 68ch, `.rot-formula` mono code box).
- Rotation tool: click -> fullscreen + pointer lock (`unadjustedMovement`), canvas draws the cursor trail (stroke accent, 2·DPR px, max 600 points), counts swipes, Esc/right-click/Ctrl-click finishes, math in `rotation-math.ts` (θ = ½·atan2(2·Σdx·dy, Σdx² − Σdy²)), min swipes enforced with warn hint.
- Polling tool: `PollingMeter` in `polling-math.ts` (gaps > 100 ms ignored; current = last ≥50 ms window; peak over ≥250 ms windows; nearest standard rate within 15% from `[125,250,500,1000,2000,4000,8000]`), `pointerrawupdate` + coalesced events, three stat cards, Reset button, readout throttled to 100 ms.
- Both have JSON-LD.

### 6.5 FAQ (`pages/faq/*`)
Header (kicker "Free · Open source · No vendor software", H1 "Frequently asked questions") -> `dl.land-faq-list` grid `repeat(auto-fit, minmax(320px, 1fr))`, gap 1.1rem, 8 cards each `data-reveal` -> centered `.land-panel` CTA.
- Card `.land-faq-item`: padding 1.5rem 1.45rem 1.6rem, radius 18, `--lit`, gradient `rgba(255,255,255,.035) -> 0` over `--solid-1`; 1px top edge accent gradient (`::before`, opacity .45 -> 1 on hover); hover `translateY(-4px)`, big shadow `0 34px 64px -36px rgb(0 0 0/.9)` + faint mint ring, 0.4 s `--land-ease`. `dt` 1.02rem/600 preceded by a 6px accent dot with 3px halo; `dd` indented 0.62rem+6px, 0.93rem/1.68 `--land-dim`, links accent underlined.
- Q&A (English): "Is OpenMouse free?" / "Does OpenMouse send any of my data anywhere?" / "Which mice are supported?" (link to /supported) / "What browsers work with OpenMouse?" / "My mouse isn't listed - can I add support for it?" (link to docs) / "Do I need to install anything?" / "Is my configuration stored anywhere?" / "How can I support the project?" (GitHub link with stars, Discord, Donate).
- CTA panel `.land-panel.land-panel--center`: kicker "Contribute", H2 "Help add support for more mice", body, buttons "Open the app" + "Read the contribution guide". Panel bg `radial-gradient(60% 100% at 50% 0%, accent/.1, transparent 70%), sheen, surface-1`, padding `clamp(32px,5vw,56px) clamp(22px,4vw,48px)`.
- No accordion; all answers always visible.

### 6.6 Blog

**Index** (`blog-index.tsx`): H1 "Blog", lead "Incident reports, driver deep-dives, and everything else worth writing down." Then the newest post as `FeaturedPost` (`.blog-featured`: 2-col grid `1.05fr 1fr`, padding `clamp(1.4rem,4vw,2.6rem)`, radius 14, `--lit`, title `clamp(1.8rem,4.2vw,2.7rem)`/600, description, "Read post" accent button + date pill `Oct 17, 2026`, cover on the right; <= 820px cover moves first), then one section per category in the fixed order `Announcements, Guides, Incident reports` (empty hidden), each `land-section-head` H2 + `.land-grid.blog-post-grid` (`repeat(auto-fill, minmax(300px,1fr))`). Cards `.land-card.blog-post-card`: cover (16:9) + body (title H3, description, `<time>`), staggered reveal delays `--land-delay` 0 / 90 / 180 ms on children 1-3.
- **Cover art**: if `cover` set, screenshot on a "soft backdrop" (`.blog-cover-shot`: two radials mint/blue over `linear-gradient(160deg, #10251c, #0b1320 70%)`, image 46-52% width, radius 10, hairline ring + shadow); else generated art: radial mint blobs + 28px grid lines (`linear-gradient` 1px at `white/.035`) over `--solid-1`, centered large label (`coverLabel`, `clamp(2.6rem,7vw,4.6rem)`/800/-0.04em) and optional caption (mono-ish 0.72rem mint).
**Post** (`blog-post.tsx`): kicker (accent 0.72rem) -> H1 -> dek -> byline "author, [updated ]Sep 23, 2026" -> optional hero figure (`.blog-hero-shot`) -> `.blog-prose` (prerendered markdown HTML) -> optional outro (`BlogOutro`: closing line + Discord / X / GitHub links with live stars) -> comments. Article column 680px (`padding clamp(2rem,7vw,3.5rem) 1.5rem ...`).
- **ToC rail** (when front matter `toc: true` and >= 1 `##`): `.blog-layout` grid `190px minmax(0,680px)`, gap 3.5rem, max 1080; hidden <= 960px. `BlogToc` is sticky (`top:6rem`), "On this page" label, ordered list with left rule and 2px accent active marker. Active section computed on scroll/resize (rAF-throttled): last heading whose `getBoundingClientRect().top <= 140`. `html { scroll-behavior: smooth }` (off for reduced motion), `h2[id] { scroll-margin-top: 5.5rem }`.
- **Prose styling**: links accent underlined 1px offset 3px; inline `code` mono 0.85em on `--surface-2` + `--lit`, radius 5; `pre` scroll box (`--surface-2`, `--lit`, radius 10); tables wrapped in `.blog-table-wrap` with horizontal scroll, tabular numerals, hairline rows; blockquote 1px left rule; images full width radius 12.
- **Markdown blocks** (`:::name ... :::`, rendered in `build/blog.ts:107-233`, documented in `docs/blog.md`): `tldr` (accent left rule + title + bullets), `finding` (accent rule), `warn` (amber `#e8b267` rule), `glance` (2-col `dl` fact grid between hairlines; `{.status}` colours the value accent), `checks` (hairline-separated "ruled out" list: **bold statement** + muted explanation), `downloads` (platform buttons with Windows/Apple/Linux marks; first is primary; `soon` = dashed disabled with "Soon" tag), `note` (small print), `platforms` containing `windows|macos|linux` panels = **WAI-ARIA tabs** (`role=tablist/tab/tabpanel`, arrow/Home/End keys, auto-select visitor's OS via `detectOs`, selection synced across all blocks on the page; active tab = accent fill). Numbered lists render as `.blog-steps` with accent markers; headings get ids (`{#custom}` override); external links get `target=_blank rel=noreferrer`; unknown blocks throw at build.
- **Front matter** (required: title, description, date `YYYY-MM-DD`, author, category, kicker; optional: summary, dek, updated, toc, hero, heroAlt, cover, coverLabel, coverCaption, socialImage, socialImageAlt, outro). Parsed by a tiny custom parser (`build/blog.ts:16-29`), not a YAML library; invalid input fails the build with the filename. Posts sorted by date desc; slug = filename.
- **Comments** (`blog-comments.tsx`): H2 "Comments"; form (optional name <= 60, textarea <= 2000 "Say something…", off-screen honeypot input `website`, "Post comment" accent button -> "Posting…", inline error); list newest last with name, `Sep 23, 2026, 1:00 PM` timestamp (en-US), pre-wrapped text; states "Loading comments…" / "No comments yet. Be the first.". Surface: form `--surface-2` at 88% with 1px `--line-2` border, radius 12.
- Existing posts: "OpenMouse Bridge is here, and Razer mice work on Windows again" (Announcements, toc, cover+hero), "How much does mouse software use? Four Windows apps measured" (benchmark, 4 JPG charts, downloadable JSON), "Every Razer mouse stopped connecting on Windows this week" (Incident report, `updated: true`).

### 6.7 Donate (`pages/donate/*`)
Header kicker "Free · Open source · Community-built", H1 "Support this project", lead, primary "Donate on GitHub Sponsors" (href computed from the form) + secondary "No thanks, continue to the app" (to `/`). Two-card grid: profile card ("The OpenMouse Project", role "Maintainers & contributors", two paragraphs, "Thank you for reading!", "Donation is optional.") and form card: segmented control One-time/Monthly (`role=tablist`; track `rgba(0,0,0,.28)`, selected bg `rgba(105,210,141,.14)`), amount grid `$5 $10 $25 $50 $100` (5 cols, 3 on <= 640px; selected = mint border + 3px halo), custom amount input with `$` prefix, `land-note` summary ("You'll donate $10 once, via GitHub Sponsors."), full-width primary "Donate on GitHub Sponsors" with a lock icon. Link target `https://github.com/sponsors/OpenMouse-Project?frequency=recurring|one-time&amount=N` (undocumented query params; degrade to plain page). Below: "WITH LOVE FROM / Our Contributors" wall `repeat(auto-fill, minmax(158px, 1fr))` of cards (56px round avatar, login, "N contributions" mono); data loaded live from GitHub (org repos -> paginated commits + merged PRs, cached in `localStorage["openmouse-donate-contributors-v1"]`, refreshed every 15 min while visible, baked-in fallback list `DEFAULT_CONTRIBUTORS`); error box in `--bad` tones; "See everyone on GitHub ↗". `html{scroll-behavior:smooth}`.

### 6.8 Contact (`pages/contact/*`)
Kicker "Support", H1 "Contact us", lead "Found a bug, have a question, or want to work with us? Pick whichever fits." Two centered cards (`.contact-card`: padding 32/24, icon tile, H2, p max 36ch, link in accent): "Report a bug" -> "Open GitHub Issues →"; "Email us" -> `Contact@openmouse.app →`.

### 6.9 Legal (`pages/legal/*`)
`LegalPage` (kicker, H1, "Last updated: <date>" chip) + `LegalSection` (H2 + paragraphs/lists, hairline top borders). Container `.land-legal` max 760px. Intro box `.land-legal-intro` (sheen + surface-1 + lit). Bullets use accent markers; inline `code` mono. Privacy updated "September 24, 2026" with sections Scope, Data stored only on your device (lists `localStorage` keys), Data processed to run the Site (Cloudflare), Abuse protection and rate limiting (discloses 240/30 per-minute), Supported-devices requests, Blog comments, Third-party services (GitHub, Google Fonts), No advertising/cookies/analytics, How data is shared, Your choices and rights, Changes, Contact. Terms (September 19, 2026): open-source license (AGPL-3.0), as-is, availability, acceptable use, user content, donations, etc.

---

## 7. Reusable website components

| Component / class | Defined | Behaviour / styling |
|---|---|---|
| `SiteNav`, `SiteFooter` | `shared/site-chrome.tsx` | Section 3 |
| `GitHubLink` + `useGitHubStars` | `shared/social-links.tsx:101-120` | Icon (+ optional word) + star pill `.gh-stars` (mono .72rem, 1px `--line-2`, radius 999, hover -> accent). One unauthenticated GitHub API call per session, shared promise, sessionStorage 15 min TTL, formatted `1.2k` / `12k` (`formatCount`) |
| Social glyphs `DiscordIcon`, `TwitterIcon`, `GitHubIcon`, `StarIcon` | same | Inline SVG, `currentColor` |
| `PageLocaleToggle` / `usePageLocale` | `shared/page-locale.tsx` | Section 1.7 |
| `useScrollReveal` | `shared/motion.ts:10-57` | Section 8 |
| `usePointerAurora` | `shared/motion.ts:64-95` | Writes `--land-px/--land-py` on the header; **no CSS reads these vars**, so the effect is currently inert (the `.land-aurora::before` radial is fixed at `50% 42%`) |
| `AsciiField`, `AsciiWave` | `pages/home/ascii-field.tsx` | 7.5 |
| `AsciiLine` | `pages/download/ascii-line.tsx` | 6.1 |
| `DitherWordmark` | `shared/dither-wordmark.tsx` | 7.6 |
| Button family | `.land-cta` (primary), `.land-cta-secondary` (`site.css:271-302`), `.lp-btn` (+`.is-primary`, `.is-lg`, home.css:31-48), `.dl-btn*`, `.blog-download-btn` | All radius 6-12, 34-42px, `--btn`/`--btn-hover` or accent; arrow icon nudges +2px on hover |
| `.land-card` | `site.css:313-346` | flex column gap 10, padding 20, radius 14, `--sheen`+`--surface-1`, `--lit`, hover bg -> `--surface-2` (180 ms) |
| `.land-card-icon` | 348-366 | 34px tile radius 9, accent gradient, inset ring, glow, 18px stroked SVG (stroke 1.8, round caps) |
| `.land-panel` | 368-395 | Large centered CTA panel with top accent radial |
| `.land-steps/.land-step` | 397-440 | Numbered cards; counter chip 26px radius 7, `--accent-soft`, mono 12px |
| `.land-stats` | 442-463 | (defined, unused in files read) |
| `.land-note` | 465-479 | Accent-tinted callout |
| `.land-kicker` | 232 | 13px/600 accent eyebrow |
| `.land-page-head/-title/-lead/-actions` | 199-230 | Centered hero for inner pages |
| `.land-aurora` | 176-191 | `isolation:isolate`; `::before` `top:-160px; width:min(1400px,100vw); height:640px; radial 40% 50% at 50% 42% accent/.09` |
| `.lp-badge`, `.lp-pill`, `.lp-glyph`, `.lp-link`, `.lp-icon-btn` | `home.css:50-95` | badges 22px radius 3; pill 28px; glyph 32px (26 `is-sm`; `is-quiet` neutral); badge variants map statuses to warn tint |
| `.sp-chip`, `.sp-badge`, `.sp-count`, picker | `supported.css` | Section 6.2 |
| `OfflineBanner` | `platform/offline-banner.*` | Section 1.6 |
| Browser logos | `shared/browser-logos.tsx` | Chrome, Edge SVG paths, `currentColor` |
| OS icons | `shared/platform-icons.tsx`, `platform-marks.ts` | Windows/Apple/Linux glyphs for download buttons and blog |

### 7.5 ASCII field algorithm (`pages/home/ascii-field.tsx`), full detail
Purpose: decorative glow drawn in text, deterministic per seed (same props -> same picture, no layout shift, no randomness at runtime).
1. **PRNG**: mulberry32 variant: `a = seed>>>0; next: a = (a + 0x6d2b79f5)>>>0; t = a; t = imul(t ^ (t>>>15), t|1); t ^= t + imul(t ^ (t>>>7), t|61); return ((t ^ (t>>>14))>>>0) / 4294967296`.
2. **Constants**: `RAMP = " .:-=+*#%@"` (10 glyphs, index 0 = space), `CELL_ASPECT = 0.43` (monospace cell width/height; all distances measured in row units so the glow is round).
3. **Value-noise lattice**: `gridCols = 14`, `gridRows = max(2, round(14·rows / (cols·0.43)))`; lattice `(gridRows+2) x (gridCols+2)` filled with `rand()` (consumed first, so later per-cell jitter continues the same stream). `noise(x,y)`: `gx = x/cols·gridCols`, `gy = y/rows·gridRows`, integer cell + smoothstep `t²(3−2t)` bilinear blend of the four corners.
4. **Glow**: centre `(ox, oy) = (origin[0]·cols, origin[1]·rows)` (origin may lie outside 0..1, e.g. `[1.02, -0.04]` puts the centre just past the top-right corner); `radius = reach·cols·0.43`; per cell `d = hypot((x−ox)·0.43, (y−oy)·squash) / radius` (`squash` default 1; >1 flattens vertically); `glow = max(0, 1−d)^1.1`.
5. **Level**: `level = glow·(0.6 + 0.4·noise(x,y)) + (rand()−0.5)·0.06`; glyph index `min(9, floor(level·10·1.35))`; `index > 0 ? RAMP[index] : " "`. Each line right-trimmed (`replace(/\s+$/,"")`), lines joined with `\n`, memoised in a `Map` keyed by all params.
6. **Render**: `<pre aria-hidden class="lp-ascii ...">`; font 500 11px/1.4 JetBrains Mono (width per char ≈ 6.6px, row 15.4px), colour accent at .38 (.26 left glow, .16-.20 mobile). For hero-r (104x40) that is ~686x616px; the visible horizontal radius = `reach·cols` = 64 cols (~425px) and vertical = `reach·cols·0.43` = 27.7 rows (~427px), so the pool is circular.
7. **Wave variant** (`AsciiWave`, `drawWave`): three random phases; per column `edge = sin(π·x/(cols−1))^0.7`, `pulse = 0.5 + 0.5·sin(0.085x+p1)·cos(0.029x+p2) + 0.18·sin(0.21x+p3)`, `thick = 0.4 + max(0,pulse)·(mid+0.3)·edge` with `mid = (rows−1)/2`; per cell `level = exp(−dy²/(2·thick²))·(0.3+0.7·edge) + (rand()−0.5)·0.08`, glyph `RAMP[min(9, floor(level·10))]` (note: no 1.35 gain). Used as the sponsors divider: 300 cols x 6 rows, seed 33.
8. No animation: these are static. Only `AsciiLine` glitches.

### 7.6 Dither wordmark (`shared/dither-wordmark.tsx`)
Canvas (`display:block; width:100%; height:100%` inside `.land-footer-word` with `aspect-ratio: 1112/196`). On `ResizeObserver` and after `document.fonts.load('800 100px "DM Sans"')`:
1. `cell = width<700 ? 2 : width<1000 ? 3 : 4` CSS px; `ratio = min(2, devicePixelRatio)`.
2. `cols = ceil(width/cell)`, `rows = ceil(height/cell)`; draw "OpenMouse" in a scratch canvas of `cols x rows` using `800 <size>px "DM Sans"`, size solved so text width = 99% of `cols`, left-baseline at `rows−1` (min `ascent+1`).
3. Read alpha; for each cell `level = alpha/255 · fade`, `fade = 1 − (y/rows)^1.6 · 0.82` (letters dissolve toward the bottom); ordered dithering with a 4x4 Bayer matrix `[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5]` (`level > (bayer[(y&3)*4 + (x&3)] + .5)/16` -> draw a square of side `cell − 1.25` (or `cell − 0.6` when cell is 2)).
4. Ink colour = CSS var `--dither-ink` = `rgba(214,228,240,0.32)`.
Result: giant, pixelated, fading brand wordmark across the footer. No animation.

---

## 8. Motion catalog

| # | Element | Trigger | Property / keyframes | Duration / easing | Reduced motion |
|---|---|---|---|---|---|
| 1 | Reveal `[data-reveal]` | IntersectionObserver (`rootMargin: 0 0 -8% 0`, `threshold .06`), plus MutationObserver for late nodes | `@keyframes land-rise { from {opacity:0; translateY(16px)} to {opacity:1; transform:none} }`, `animation: land-rise .7s var(--ease) var(--land-delay,0ms) both`; `[data-reveal]{opacity:0}` until `.land-in` | 700 ms, `cubic-bezier(.2,.7,.2,1)`; `animationend` removes the `data-reveal` attribute so hover transforms aren't blocked by `fill-mode both` | `.land-in` added immediately, `animation:none`, opacity 1 |
| 2 | Lineup carousel | `setInterval` 2800 ms; paused on hover / hidden tab | transform, opacity, filter | 1100 ms `cubic-bezier(.65,0,.35,1)` | no rotation, no transition |
| 3 | Brand marquee | CSS infinite | `translateX(-100%)` of each track | 70 s linear; pause on hover | static wrapped list |
| 4 | Product shot hover | hover | `translateY(-3px)` | 260 ms `--ease` | transition none |
| 5 | Sponsor tile hover | hover | translateY(-3px), bg, shadow | 260/120/120 ms | (only `.lp-app-shot`, `.lp-lineup-item` covered; sponsor tile not) |
| 6 | Buttons | hover | bg change; arrow icon `translateX(2px)` (180 ms) | 120 ms / 180 ms `--ease` | `.land-cta/.land-cta-secondary/.land-card` transitions off |
| 7 | Nav links | hover | bg + color | 120 ms `--ease` | |
| 8 | Cards | hover | bg `surface-1 -> surface-2` | 180 ms | off |
| 9 | FAQ cards | hover | `translateY(-4px)`, border, shadow, top-edge opacity .45 -> 1 | 400 ms `--land-ease` | not covered |
| 10 | ASCII line glitch | 130 ms tick while on screen | text swap | ~2-4 ticks per glitch | not started |
| 11 | Sticky toolbar | n/a | backdrop blur 12 | | |
| 12 | Supported chevrons | click | rotate 90 / -90deg | 180 ms | `transition:none` |
| 13 | Download `<details>` chevron | toggle | rotate 45 -> -135deg | 150 ms | |
| 14 | Blog ToC active marker | scroll (rAF throttled) | color + border-color | 150 ms | |
| 15 | Smooth anchor scroll | click | `html{scroll-behavior:smooth}` (blog, donate) | UA | `auto` |
| 16 | Offline banner | `online/offline` events | opacity + translateY(.5rem) | 160 ms ease | off |
| 17 | Donate buttons | hover/select | border, bg, ring | 150 ms | off |
| 18 | Rotation tool | pointer | live canvas trail | per mouse event | n/a (interaction) |
| 19 | Pointer aurora (inert) | pointermove on `(pointer:fine)` | sets CSS vars | rAF | skipped |

Global reduced-motion handling is **per-feature** (media queries in `site.css:717-728`, `home.css:305-310`, etc., and JS `matchMedia` checks in `motion.ts`, `home.tsx:58`, `ascii-line.tsx:43`). There is no global `* { animation: none }` rule and no in-site toggle.

---

## 9. Asset inventory (`public/` and external)

| Asset | Size | Use | Origin / licence | Redistributable? |
|---|---|---|---|---|
| `favicon-dark.svg` | 0.5 KB | Brand mark in nav, footer, donate | OpenMouse project mark (white mouse, `#69D28D` wheel on `#09090B` rounded tile) | OpenMouse brand. **Do not reuse**; create APIWeave mark |
| `favicon.ico`, `favicon-32.png`, `apple-touch-icon.png`, `icon-512.png`, `logo.png` | 0.9-16 KB | Icons / PWA | same | same. `logo.png` is unreferenced |
| `og-image.png` | 27 KB (1200x630) | Default share image: white mouse glyph centered on `#08090b`, green wheel | OpenMouse brand | replace |
| `screenshot-control.png` | 341 KB (2160x1290 per attrs) | Home product shot (control app, Razer Viper V3 Pro, Performance tab) | Screenshot of the AGPL control app; contains a Razer product render | replace with APIWeave canvas screenshot |
| `desktop-overview.jpg` | 197 KB (1920x1080) | Download page | Screenshot with 3 vendor mice | replace |
| `bridge-panel.png` | 15 KB (320x306) | Bridge panel on home/download/blog | project UI | replace with APIWeave MCP/agent panel |
| `benchmark-*.jpg` (4) | 125-133 KB | Benchmark post charts / social image | project-generated | project content |
| `benchmarks/peripheral-apps-2026-10-16.json` | 8 KB | Downloadable data for the benchmark post | project data | project content |
| `miku-mascot.gif` | 338 KB | **Not referenced by any file** (grep) | Hatsune Miku character art (third-party IP, inherited from the control app's "Miku" theme) | **Do not redistribute**; delete |
| `sponsors/{hypertune,hone,exm}-logo.svg` | 1.6-2 KB | Sponsor tiles | Third-party trademarks, shipped with sponsors' consent presumably | not ours; use only your own sponsors |
| Product PNGs `https://img.openmouse.app/<model>.png` | not in repo | Lineup carousel (8 vendor products: Razer, Logitech, WLMouse, Zaunkoenig, Attack Shark, Endgame Gear, Finalmouse, Lamzu) | Manufacturer product photography/renders on a separate image CDN | **Flag**: third-party; do not hot-link or copy |
| Chrome / Edge glyph paths (`browser-logos.tsx`), Windows/Apple/Linux marks, Discord / X / GitHub glyphs | inline | Requirements line, downloads, socials | Brand marks (trademarks; paths look simple-icons-style) | Usable under each brand's guidelines for linking, check terms |
| Tabler "angle", "gauge" icons | inline | Tools cards | MIT (commented in `tools.tsx`) | yes (MIT) |
| `lucide-preact` | npm | UI icons | ISC | yes |
| DM Sans, JetBrains Mono | Google Fonts / Cloudflare `/cf-fonts/` | Type | SIL OFL 1.1 | yes; self-host woff2 (DM Sans variable `opsz 9..40`, wght 400-800; JetBrains Mono 400/500/600, latin + latin-ext at minimum) |
| Site source code | | | **AGPL-3.0-or-later** (`LICENSE`, `package.json:5`) | **Do not copy code verbatim into APIWeave** unless APIWeave accepts AGPL for the website. The design, structure and behaviour described here can be reimplemented from this spec. Check the APIWeave repo's own licence before reading/porting any snippet |

Dependencies not redistributable concerns: none besides the above.

---

## 10. Adaptation plan for APIWeave (SUGGESTIONS, not facts about the reference)

Product facts used (from the brief): local-first Electron desktop app, visual API testing on a canvas (HTTP, gRPC, WebSocket, SSE, browser steps, assertions, delays), MCP bridge for AI agents, `apiweave run` CLI for CI, git-backed workspaces, open source. **Verify every claim, protocol, install command and platform before publishing.**

### 10.1 Global decisions
- **Same tokens, new brand**: keep the full token block and chrome verbatim (colours, `--lit`, radii, DM Sans/JetBrains Mono). Choose APIWeave's accent deliberately: `--accent`/`--accent-rgb`/`--on-accent` are the only things to change; everything else derives. If APIWeave's app UI (see `DESIGN.md`) already has an accent, use that one so site and app match (the OpenMouse rule). Do not reuse the legacy `#69D28D`; use only the token.
- **Mono for figures**: use JetBrains Mono for numbers, status codes (`200`, `404`), latency (`182 ms`), CLI snippets.
- **No web app exists** (APIWeave is desktop-only). Replace "Open the app" (nav CTA + hero primary + final CTA) with **"Download"** (to `/download`, OS-detected label if you can: "Download for Windows"). Drop the `New` pill or use it for "MCP".
- **Nav**: Product (home anchor) / Docs (external) / Blog / Changelog / Download / Donate or Sponsor; keep the sticky blurred bar and the hide-links-below-1080px behaviour, but add a menu button on mobile (recommended deviation; OpenMouse lacks one).
- **Footer columns**: Explore (Home, Features, Download, Blog), Product (Download, Docs, CLI, MCP bridge, Changelog), Support (FAQ, Contact, Report issue, Discussions, Privacy, Terms), Community (GitHub primary button instead of Discord unless a Discord exists; icon row GitHub / X / Discord; star count). Dither wordmark: render "APIWeave" (9 chars, same count as "OpenMouse", so the `1112/196` aspect ratio and 99% fit still hold; verify with a visual check).
- **Dark-only**, `theme-color`, html background flash guard: copy as is.
- **Rendering**: pre-render every page (set `prerender: true` for all) so crawlers and LCP get real HTML; keep per-page JSON-LD, `SoftwareApplication` on `/` and `/download` (`operatingSystem: Windows, macOS, Linux` once true; `isAccessibleForFree`, `offers.price 0`), and add `BlogPosting`.
- **Hosting**: Cloudflare Pages works identically (`_redirects`, Functions). If not Cloudflare, replace `_middleware.js` and comments with equivalents, and self-host fonts. Skip the `dist/server/index.js` shim unless deploying to Workers Assets.
- **i18n**: ship English only; keep the `t()` wrapper so a locale can be added later. Drop `interface-preferences` theme code.
- **Offline PWA**: optional. A marketing site rarely needs it; keep only if you want docs offline. If kept, rename cache and bypass patterns.
- **Analytics**: OpenMouse has none and brands that as a feature; APIWeave (local-first) should mirror that and say it in the privacy page.

### 10.2 Page-by-page mapping

| OpenMouse | APIWeave equivalent (suggestion) |
|---|---|
| **Home / Hero** (pill, H1 "One app for every mouse.", lead, Open the app + Check your mouse, requirements line, rotating mouse lineup) | Pill: "Free · Open source · Local-first". H1 ~24-30 chars, e.g. "Test every API on one canvas." Lead: visual workflows for HTTP, gRPC, WebSocket, SSE and browser steps, local data, MCP for agents. CTAs: **Download** (primary) + **See how it works** / **Star on GitHub**. Requirements line: "Windows, macOS and Linux. Runs entirely on your machine." with OS glyphs instead of Chrome/Edge. **Lineup carousel -> node carousel**: 8 hand-made node cards (HTTP, gRPC, WebSocket, SSE, Browser step, Assertion, Delay, Variable) as SVG/PNG "pieces" in the same 7-slot wheel (+-84% / 148% / 196%, scales .7/.5/.36, 2800 ms, 1100 ms ease). Each node is real APIWeave UI, drawn by you, not third-party art. Alternative if you want fewer assets: one wide canvas screenshot. |
| **Brands strip** ("Works with 190 mice from 24 brands", marquee) | "Works with {N} protocols and formats" marquee computed from real data: protocols (HTTP, gRPC, WebSocket, SSE, browser) + import formats (OpenAPI, Postman, HAR, cURL, ... verify against the importer list) + assertion kinds (JSONPath, XPath, JSON Schema, snapshot). Numbers must come from a typed data file, not literals (OpenMouse's "real data only" rule). |
| **"Built to replace the vendor apps"** (3 features + window-framed screenshot bleeding right) | "Built for real API work": 3 features, e.g. **Local-first** (data in SQLite on your machine, git-backed workspaces, no account), **Visual workflows** (canvas, branching, variables, assertions), **Agent-ready** (MCP bridge: your agent builds and runs workflows). Window bar URL chip shows a workspace path or "APIWeave" instead of `control.openmouse.app`; screenshot = canvas with a passing run (status chips). Keep the 24px-short right bleed and hover lift. |
| **Bridge band** ("Need more than the browser?", panel image, See downloads) | **MCP bridge band**: kicker "MCP BRIDGE" (keep stored-case convention or use sentence case), H2 "Let your agents build and run workflows", body about the local MCP server and the stdio launcher, image = the "Connect your agents" panel from the app, CTA "See how to connect" -> blog post / docs. A second band for the **CLI** ("Run it in CI": `apiweave run` exit codes 0/1/2) could mirror this layout. |
| **Final CTA** "See it for yourself" | "Try it in a minute" + "Download APIWeave" primary. |
| **Sponsors** (ASCII wave, logo tiles) | Keep the component, but only render if you have sponsors; otherwise replace with "Open source: star on GitHub, X contributors" row. Do not copy OpenMouse's sponsors. |
| **/supported** (device catalog, brand tables, status chips, request votes) | **/supported -> "Protocols and formats"** (or **/compatibility**): groups = protocol families (HTTP, gRPC, WebSocket, SSE, Browser, Assertions, Auth/OAuth, Importers/Exporters, CLI reporters, MCP clients: Claude Code, Codex, OpenCode ...), rows = capability with status chips (Supported / Beta / Planned / Not planned) and notes; search over name/notes, "Show more groups", persisted collapse state, `?q=` deep link. Keep the sticky toolbar + chip filter UX. Votes column -> "Requests" linking to GitHub issues (optional). Data in one typed file; counts derived from it. |
| **/download** (Desktop + Bridge, OS-detected button, GitHub release URLs, download counter, `<details>` install guide, curl installer with copy button, ASCII line dividers, launch countdown) | **/download**: Row 1 "APIWeave Desktop" (Windows/macOS/Linux, OS-detected primary button, "Also for ...", release notes, signing note, SHA-256 checksums). Row 2 "APIWeave CLI" (`apiweave run` for CI; copy-able install/run command row with the Copy button; link to CI docs; GitHub Actions snippet). Row 3 "Connect your agents" (MCP): `<details>` steps + tabs per client (reuse the platform-tabs `role=tablist` component, tabs = Claude Code / Codex / OpenCode / ...). Keep the GitHub download counter (it's free social proof). Drop the launch-date gating. Keep ASCII line dividers (seeds 33/47) and the page-anchored ASCII glow. |
| **/check** (WebHID mouse diagnostics) | There is nothing to scan in a browser. Options: **(a) "Import check"**: drop an OpenAPI/Postman/HAR/cURL file; the page parses it locally and shows what APIWeave would import (counts of requests, auth schemes, unsupported features) in verdict cards (`Full / Partial / Not supported`), with "Copy report for GitHub issue". Reuses the banner + action + result-card + copy-report pattern. **(b) "Environment check"** that detects OS and prints the exact install and MCP-connect commands. Prefer (a) if the importer can run in a browser bundle; otherwise omit `/check` (do not ship an empty page). |
| **/tools** (Mouse rotation, Polling rate) | Browser-only utilities that fit APIWeave's users, all offline: **JSONPath / XPath tester** (paste JSON or XML, type a path, live result; mirrors the app's assertion rule syntax: `response.body.x`, `$.items[?@.id==3]`, `xpath:`), **JSON Schema validator** (draft 2020-12 vs. a sample), **Cron expression explainer** (if the app schedules runs; mirrors the `automation` features), **Regex tester** (the `matches` operator), **cURL <-> request converter**, **JWT decoder (local only)**, **Duration/latency percentile calculator**. Keep the tool template: kicker breadcrumb, H1, lead, pad/inputs card, result well with mono value, "How it is calculated" section, per-tool `WebApplication` JSON-LD. Index = 2-col card grid with icon tile + "Open tool →". |
| **/faq** (8 cards + contribute panel) | Same layout; Qs: Is APIWeave free? Does it send data anywhere? (no, local SQLite, secrets in OS keychain) / Which protocols? / Which AI agents can connect (MCP)? / Can I run it in CI? / Where are my workflows stored (git-backed workspaces)? / Windows/macOS/Linux? / How do I contribute? Keep always-open cards. |
| **/blog** (index with featured post + categories, posts with `:::` blocks, ToC rail, comments) | Keep wholesale: same Markdown pipeline (`build/blog.ts` ideas: front matter validated at build, `:::tldr/finding/warn/glance/checks/downloads/note/platforms`). Categories e.g. `Announcements / Guides / Release notes`. Use the `platforms` tabs for Windows/macOS/Linux install steps and a second tab set for MCP clients. Starter posts: "Introducing APIWeave", "Connect Claude Code to APIWeave over MCP", "Run workflows in CI with `apiweave run`". Comments: optional; if kept, port the Pages Function + KV + honeypot, or replace with GitHub Discussions links to avoid a moderation burden. |
| **/donate** (GitHub Sponsors amount picker + contributors wall) | Keep as is, pointing to APIWeave's GitHub Sponsors; contributors wall from the GitHub API with a baked-in fallback list. Optional if there are no sponsors yet. |
| **/contact** | Same two cards: "Report a bug" (GitHub Issues), "Email us". |
| **/privacy, /terms** | Rewrite for APIWeave: local-first data, no telemetry (confirm), update-check network calls, GitHub/Fonts calls from the site, hosting provider. Date chips as in the original. |
| **/api/comments, _middleware.js** | Optional. The abuse-guard middleware is generic (needs a KV namespace). Reuse the pattern only if you ship an API. |
| **Redirects, sitemap, robots, OG** | Same mechanism. Generate a per-page OG image (the original uses one image for everything except blog posts with a hero). Suggest 1200x630 with product canvas + wordmark. |

### 10.3 Asset to-do list for the clone
New logo/wordmark/favicon set (32, 180, 512, maskable, SVG), OG image, canvas screenshots (home 2160x1290-class, download 1920x1080-class), node illustrations for the carousel, MCP panel image, optional sponsor logos, self-hosted fonts. Do not carry over anything from Section 9 marked as third-party.

### 10.4 Implementation notes if rebuilding on the same stack
Vite + Preact + TS + plain CSS, a `PAGES` array driving HTML/sitemap/redirects, one entry per page, `useScrollReveal`, the `.land-*`/`.lp-*` class vocabulary, tokens in a single `.land-shell` block. Add `tsc --noEmit` and a build-time page-list test. Keep copy rules (sentence case, hyphen not em dash, no invented numbers).

### 10.5 Known OpenMouse defects not to replicate
Empty `#app` on the home page; inert `usePointerAurora`; two accent greens; dead older footer CSS; unused i18n keys (`lp.search*`, ~700 control-app keys); `.sp-empty` uses `lp-btn` without loading `home.css`; no mobile nav menu; reduced-motion not covering FAQ/sponsor hover; `miku-mascot.gif` and `logo.png` unused; manifest description still product-specific; `twitter:title/description` missing; no `Article` structured data.
