import { expect, test } from "@playwright/test";
import {
  captureEvidence,
  installDesktopIpc,
  navigateDesktop,
} from "./fixtures/desktop";

/**
 * Every Settings row opens a page, not a dialog.
 *
 * The app-scoped rows used to open modals over whatever page was already
 * showing. Nothing in Settings renders a dialog now, which is what
 * the `role=dialog` assertion is here to keep true.
 */

/**
 * Rows are addressed by their description, not their title: the nav rail has
 * its own "Agents" button, and a title-only match hits that first.
 */
const ROWS = [
  ["Optional setup, in any order", "Getting started"],
  ["Launch a coding agent", "Agents"],
  ["Theme for the whole app", "Appearance"],
  ["Let agents drive your workflows", "MCP server"],
  ["Check for and install new versions", "Updates"],
] as const;

test.beforeEach(async ({ page }) => {
  await installDesktopIpc(page);
});

for (const [description, heading] of ROWS) {
  test(`Settings > ${heading} opens a page`, async ({ page }) => {
    await navigateDesktop(page, "/personal/personal/settings/environments");

    await page.getByRole("button", { name: new RegExp(description) }).click();

    await expect(
      page.getByRole("heading", { name: heading, level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await captureEvidence(
      page,
      `settings-${heading.toLowerCase().replace(/ /g, "-")}.png`,
    );
  });
}

/**
 * The gallery's promise is that a tile looks the same whatever the page theme
 * is: it carries the theme attributes itself, so its ground reads that theme's
 * `--aw-surface`, never the page's. The page runs in dark here, so the light
 * and Mocha tiles would otherwise resolve to dark's ground.
 */
const THEME_PREVIEW_GROUNDS = [
  ["Light", "rgb(242, 242, 239)"],
  ["Dark", "rgb(12, 13, 15)"],
  ["Catppuccin Mocha", "rgb(30, 30, 46)"],
] as const;

/** Each theme's `--aw-primary`, as Chromium serialises it in the ring shadow. */
const THEME_ACCENTS = [
  ["Light", "rgb(144, 62, 20)"],
  ["Dark", "rgb(93, 222, 137)"],
  ["OLED", "rgb(238, 238, 238)"],
  ["Mono", "rgb(241, 241, 243)"],
  ["Catppuccin Frappé", "rgb(223, 197, 240)"],
  ["Catppuccin Macchiato", "rgb(205, 172, 247)"],
  ["Catppuccin Mocha", "rgb(203, 166, 247)"],
] as const;

function contrastRatio(a: string, b: string): number {
  const luminance = (colour: string): number => {
    const [r = 0, g = 0, b = 0] = (colour.match(/[\d.]+/g) ?? [])
      .slice(0, 3)
      .map(Number)
      .map((value) => {
        const channel = value / 255;
        return channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [lighter, darker] = [luminance(a), luminance(b)].sort(
    (x, y) => y - x,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

test("the theme gallery paints each tile in its own theme", async ({ page }) => {
  await installDesktopIpc(page, {
    storage: { "apiweave:v1:themePreference": "dark" },
  });
  await navigateDesktop(page, "/personal/personal/settings/appearance");
  await expect(
    page.getByRole("heading", { level: 1, name: "Appearance" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("html")).toHaveClass(/dark/);

  const group = page.getByRole("radiogroup", { name: "Theme" });
  await expect(group.getByRole("radio")).toHaveCount(8);

  for (const [name, ground] of THEME_PREVIEW_GROUNDS) {
    const picture = group
      .getByRole("radio", { name })
      .locator("[data-theme-preview]")
      .first();
    await expect(picture).toHaveCSS("background-color", ground);
  }

  // The selected ring follows the page, never the tile: choose each theme and
  // read the ring's computed shadow back as that theme's own accent. A ring
  // drawn from the tile's palette would keep Mocha's mauve under Light. The
  // ring must also stay visible against the card it sits on (3:1, the UI floor).
  for (const [name, accent] of THEME_ACCENTS) {
    const tile = group.getByRole("radio", { name });
    await tile.click();
    await expect(tile).toHaveAttribute("aria-checked", "true");
    const ring = await tile.evaluate(
      (element) => getComputedStyle(element).boxShadow,
    );
    expect(ring, `the ${name} page's ring is not its accent`).toContain(accent);

    const cardGround = await tile.evaluate((element) => {
      let node = element.parentElement;
      while (node !== null) {
        const background = getComputedStyle(node).backgroundColor;
        if (background !== "rgba(0, 0, 0, 0)") return background;
        node = node.parentElement;
      }
      return "rgb(0, 0, 0)";
    });
    expect(
      contrastRatio(accent, cardGround),
      `the ${name} ring is under 3:1 on the card`,
    ).toBeGreaterThanOrEqual(3);
  }

  // Arrows move and select: Light is the radio before Dark, and choosing it
  // repaints the page (the choice applies immediately).
  const dark = group.getByRole("radio", { name: "Dark" });
  await dark.click();
  await dark.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(group.getByRole("radio", { name: "Light" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});
