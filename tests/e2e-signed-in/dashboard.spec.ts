import { expect, test } from "./harness";

// #343: the signed-in dashboard fits phone and desktop widths and its widgets reorder by keyboard and persist.
for (const viewport of [{ name: "desktop", width: 1280, height: 800 }, { name: "mobile", width: 390, height: 844 }]) {
  test.describe(`${viewport.name} dashboard`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("fits the screen, reorders widgets with the keyboard and restores the order", async ({ page }) => {
      await page.goto("/library");
      await expect(page.getByRole("region", { name: "Dashboard widgets" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

      const rows = page.getByRole("listitem").filter({ has: page.getByRole("checkbox") });
      const order = async () => (await rows.allInnerTexts()).map((text) => text.split("\n")[0].trim());

      await page.getByRole("button", { name: "Customize dashboard" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("group", { name: "Widget order and visibility" })).toBeVisible();
      const before = await order();
      expect(before.length).toBeGreaterThan(1);

      await page.getByRole("button", { name: /^Move .* down$/ }).first().focus();
      await page.keyboard.press("Enter");
      const moved = await order();
      expect(moved[0]).toBe(before[1]);
      expect(moved[1]).toBe(before[0]);

      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Dashboard changes saved.")).toBeVisible();

      await page.reload();
      await page.getByRole("button", { name: "Customize dashboard" }).click();
      expect(await order()).toEqual(moved);

      // Leave the saved layout as found for later tests.
      await page.getByRole("button", { name: "Reset to default" }).click();
      await expect(page.getByText("Default dashboard restored.")).toBeVisible();
    });
  });
}
