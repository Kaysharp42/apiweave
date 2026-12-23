# Brand assets

Three SVGs are the brand source of truth. Every raster in this folder and in
`app/public/` is generated from them — never edit a PNG, ICO or ICNS by hand.

| File | When to use it |
| --- | --- |
| `icon.svg` (master, 64×64 viewBox) | Every render at **32 px or larger**: the dark tile, the faint ring, the white "W" of four ringed nodes and the green final node. |
| `icon-small.svg` (optical small) | Every render **below 32 px** (16, 20, 24, and the 28 px title-bar mark). Heavier stroke, solid nodes. The master must never be used below 32 px — it turns to mush. |
| `icon-mono.svg` | Glyph only, in `currentColor`, for single-colour UI contexts (menus, code, print). No tile, no green. |

Apple's icon grid: the tile is drawn at **824×824 centred on a transparent
1024×1024 canvas**, and every ICNS frame is the same grid scaled down
proportionally — the margin must stay visible at every size, including 16 px.

## Generated files

| Output | Source | Sizes |
| --- | --- | --- |
| `icon.png` | master | 1024×1024 — Linux/AppImage icon and the Electron window icon (`esbuild.config.cjs` copies it to `dist/desktop/`) |
| `tray.png` / `tray@2x.png` | small | 16×16 / 32×32 — tray mark; Electron pairs the `@2x` file automatically by file name |
| `icon.ico` | small below 32, master from 32 up | 16, 20, 24 (small); 32, 40, 48, 64, 128 (32bpp DIB); 256 (PNG frame) |
| `icon.icns` | `icp4`/`icp5` (16, 32 @1×) small, everything else master | `icp4` 16, `icp5` 32, `ic11` 32 (16 pt @2×), `ic12` 64, `ic07` 128, `ic13` 256, `ic08` 256, `ic14` 512, `ic09` 512, `ic10` 1024 |
| `../public/apiweave.svg` / `apiweave-small.svg` | master / small | copies used by the renderer at 32 px and up / below 32 px |
| `../public/favicon.ico` | small at 16 and 24, master at 32 and 48 | PNG-compressed frames |
| `../public/apiweave.png` | master | 180×180 apple-touch-icon, drawn opaque on `#141618` because iOS masks its own corners |

## Regenerating

The generator lives outside the repo (it is throwaway tooling, not a build
dependency) and needs Node.js 20+ plus two npm packages: [`sharp`](https://sharp.pixelplumbing.com)
(SVG → PNG, via librsvg) and [`@playwright/test`](https://playwright.dev) for
the contact sheet's browser screenshot. `resvg`/`@resvg/resvg-js` works as a
drop-in SVG rasteriser, and `png2icons` or `to-ico` handle the containers if
you prefer ready-made ones.

1. **Rasterise.** Render each SVG at the exact pixel size with the SVG's
   `width`/`height` set to that size (for ICNS, wrap the 64-unit art in a
   `<g transform="translate(100 100) scale(12.875)">` inside a
   `viewBox="0 0 1024 1024"` canvas, which is the 824/1024 grid). Never
   downscale a large raster: rasterise the vector at the target size.
2. **`icon.ico`.** Write the ICO by hand: a 6-byte header, one 16-byte
   directory entry per frame (width/height byte `0` means 256, 32 bpp), then
   each frame's data. Frames up to 128 px are 32bpp bottom-up DIBs with a
   `BITMAPINFOHEADER` (`biHeight = 2 × height`) and an all-zero AND mask; 256
   is the PNG file itself.
3. **`icon.icns`.** Write the ICNS by hand: the `icns` magic, the total length,
   then a `TOC ` chunk and one chunk per frame (4-byte type + length + PNG
   data) using the types in the table above.
4. **`favicon.ico`** is the same ICO writer with PNG-compressed frames — every
   browser reads those.
5. **Check it.** Build a contact sheet of each frame at 1:1 and 4× (pixelated),
   plus the tray pair, favicon and touch icon on a checkerboard, and look at it:
   every frame 24 px and under must be the small mark and legible, every frame
   32 px and up the master, every ICNS frame must show its transparent margin.
