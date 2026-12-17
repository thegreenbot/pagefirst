import { expect, test, type Page } from "@playwright/test";
import { chipClick, expectChip, resetDevMock } from "./helpers";

/**
 * Editor features against `npm run dev:mock` (#269): implicit sign-in, seed
 * library, insert/edit/reorder/column resize/undo/redo/commit+reload/theme.
 */

test.beforeEach(async ({ page }) => {
  await resetDevMock(page);
});

async function openSeed(page: Page, fileId: string) {
  await page.goto(`/edit/${fileId}`);
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await expect(preview.locator("[data-pf-id]").first()).toBeVisible();
  return preview;
}

test("dev-mock signs in implicitly and lists the seed library", async ({ page }) => {
  // On one origin (local / preview) the library is `/library`; `/` is marketing (#301).
  await page.goto("/library");
  await expect(page.getByRole("status").filter({ hasText: "Local mock" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
  await expect(page.getByText("These are sample pages.")).toHaveCount(0);
  await expect(page.locator('a[href="/edit/default-about?site=1"]')).toBeVisible();
  await expect(page.locator('a[href="/edit/seed-columns-layout?site=1"]')).toBeVisible();
  await expect(page.getByRole("link", { name: "Dev panel" })).toBeVisible();
});

test("inline edit, commit, and reload keep the change", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  const heading = preview.getByRole("textbox", { name: "h1 text" });
  await expect(heading).toBeVisible();
  await expectChip(page, "Commit", false);

  const title = `Mock edit ${Date.now()}`;
  await heading.fill(title);
  await heading.blur();
  await expectChip(page, "Commit", true);
  await chipClick(page, "Commit");
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();
  await expect(heading).toHaveText(title);

  await page.reload();
  const after = page.frameLocator('iframe[title="Page preview"]').getByRole("textbox", { name: "h1 text" });
  await expect(after).toHaveText(title);
});

test("insert block, then undo and redo", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  await expectChip(page, "Commit", false);
  const columnsAtStart = await preview.locator(".columns").count();

  // Plus affordances are hover/focus targets; smoke tests open them with Enter.
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.press("Enter");
  await page.getByRole("menuitem", { name: "Columns" }).click();
  await expect(preview.locator(".columns")).toHaveCount(columnsAtStart + 1);
  await expectChip(page, "Commit", true);

  await chipClick(page, "Undo");
  await expect(preview.locator(".columns")).toHaveCount(columnsAtStart);
  await expectChip(page, "Commit", false);
  await chipClick(page, "Redo");
  await expect(preview.locator(".columns")).toHaveCount(columnsAtStart + 1);
  await expectChip(page, "Commit", true);
});

test("insert an image from the plus menu and render it", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  const imagesAtStart = await preview.locator("img").count();
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.press("Enter");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Image" }).click();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
  await expect(preview.locator("img")).toHaveCount(imagesAtStart + 1);
  await expectChip(page, "Commit", true);
});

test("seeded images load after a reset", async ({ page }) => {
  const preview = await openSeed(page, "seed-images");
  const images = preview.locator("img");
  await expect(images.first()).toBeVisible();
  await expect.poll(async () => images.evaluateAll((all) => all.every((img) => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
});

test("reorder a block with the grip and undo", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  await preview.locator("h1[data-pf-id]").first().click();
  const grip = page.getByRole("button", { name: /^Move Heading:/ });
  await expect(grip).toBeVisible();
  await grip.press("ArrowDown");
  await expect(page.getByText(/Moved Heading to position/)).toBeVisible();
  await chipClick(page, "Undo");
  await expectChip(page, "Commit", false);
});

test.describe("column resize (cols-* tokens)", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("preset and divider resize use layout tokens; undo restores", async ({ page }) => {
    const preview = await openSeed(page, "default-about");
    await preview.locator(".columns").click({ position: { x: 4, y: 4 } });
    await page.getByRole("button", { name: "Columns actions" }).click();
    await page.getByRole("menuitem", { name: /Column layout/ }).click();
    const sheet = page.getByRole("dialog", { name: "Column layout" });
    await sheet.getByRole("button", { name: "60/40" }).click();
    await expect(preview.locator(".columns.cols-60-40")).toHaveCount(1);
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(sheet).toBeHidden();

    const divider = page.getByRole("separator", { name: "Resize columns 1 and 2" });
    await expect(divider).toHaveAttribute("aria-valuenow", "60");
    const box = (await divider.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    const after = Number(await divider.getAttribute("aria-valuenow"));
    expect(after).toBeGreaterThan(60);
    await expect(preview.locator(`.columns.cols-${after}-${100 - after}`)).toHaveCount(1);

    await chipClick(page, "Undo");
    await expect(divider).toHaveAttribute("aria-valuenow", "60");
    await chipClick(page, "Undo");
    await expect(preview.locator(".columns.cols-60-40")).toHaveCount(0);
    await expectChip(page, "Commit", false);
  });
});

test("dev banner theme switch changes the active theme", async ({ page }) => {
  await openSeed(page, "default-about");
  const select = page.getByRole("combobox", { name: "Dev theme" });
  await expect(select).toBeVisible();
  await expect(select).toHaveValue("default");
  await select.selectOption("editorial");
  await expect(select).toHaveValue("editorial");
  // Preview stays mounted; the live theme poll/select updates the package.
  await expect(page.frameLocator('iframe[title="Page preview"]').locator("[data-pf-id]").first()).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test("reorder sheet moves a block", async ({ page }) => {
    const preview = await openSeed(page, "default-about");
    await preview.locator("h1[data-pf-id]").first().tap();
    await page.getByRole("button", { name: /^Heading actions$/ }).tap();
    await page.getByRole("menuitem", { name: /Reorder/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Reorder blocks" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Move Heading down" }).tap();
    await expect(page.getByText(/Moved Heading to position 2/)).toBeVisible();
    await sheet.getByRole("button", { name: "Done" }).tap();
    await expect(sheet).toBeHidden();
  });
});

test("the editor shares a keyboard-accessible app header on a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openSeed(page, "default-about");
  const nav = page.getByRole("navigation", { name: "App navigation" });
  await expect(page.getByRole("banner").filter({ has: nav })).toHaveCount(1);
  await expect(nav.getByRole("link", { name: "Sandbox" })).toHaveAttribute("href", "/sandbox");
  await expect(nav.getByRole("link", { name: "Login" })).toHaveCount(0);

  const account = nav.getByText("My Account", { exact: true });
  const organizations = nav.getByRole("link", { name: "Organizations" });
  await account.focus();
  await account.press("Enter");
  await expect(organizations).toBeVisible();
  await organizations.focus();
  await organizations.press("Escape");
  await expect(organizations).toBeHidden();
  await expect(account).toBeFocused();
});
