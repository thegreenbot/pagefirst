import { expect, test } from "./harness";

test("signed in, the app home shows the workspace dashboard", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("region", { name: "Dashboard widgets" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Customize dashboard" })).toBeVisible();
});
