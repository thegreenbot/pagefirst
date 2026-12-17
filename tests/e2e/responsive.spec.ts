import { expect, test, type Page } from "@playwright/test";

// #343: the app's entry and editor layouts must hold on desktop and phone widths and stay keyboard-reachable.
const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Tabs through the page until a control with this accessible name is focused. */
async function tabTo(page: Page, name: RegExp, limit = 40) {
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press("Tab");
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? (el.getAttribute("aria-label") ?? el.textContent ?? "").trim() : "";
    });
    if (name.test(label)) return;
  }
  throw new Error(`Never focused a control matching ${name} by keyboard`);
}

for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.name} layout`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("library entry page fits and its primary link is keyboard-reachable", async ({ page }) => {
      await page.goto("/library");
      await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await tabTo(page, /sandbox/i);
    });

    test("sandbox editor fits and the app navigation is keyboard-reachable", async ({ page }) => {
      await page.goto("/sandbox");
      await expect(page.getByRole("heading", { name: "Sandbox" })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expect(page.getByRole("navigation", { name: "App navigation" })).toBeVisible();
      await tabTo(page, /Editor$/, 100);
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menu", { name: "Editor menu" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu", { name: "Editor menu" })).toBeHidden();
    });
  });
}
