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

test("site workspace prepares a managed asset folder inside the bound Drive root", async ({ page }) => {
  await page.goto("/sites/site_dev_mock/pages");
  await expect(page.getByRole("heading", { name: "Asset folder" })).toBeVisible();
  await expect(page.getByText("Linked Sheets and future site assets live in a managed folder")).toBeVisible();
  await page.getByRole("button", { name: "Prepare asset folder" }).click();
  await expect(page.getByText(/Managed folder:/)).toBeVisible();
  await expect(page.getByText(/Pagefirst Assets/)).toBeVisible();
});

test("dev-mock signs in implicitly and lists the seed library", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("status").filter({ hasText: "Local mock" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("These are sample pages.")).toHaveCount(0);
  await expect(page.getByRole("article", { name: "Personal site" })).toBeVisible();
  await expect(page.getByRole("article", { name: "Studio" })).toBeVisible();
  await expect(page.getByRole("link", { name: "All pages in Personal site" })).toBeVisible();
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

test("drag a paragraph into a column cell and undo", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  const intro = preview.locator("p[data-pf-id]").first();
  await intro.click();
  const grip = page.getByRole("button", { name: /^Move Text:/ });
  await expect(grip).toBeVisible();
  const column = preview.locator(".columns > div").first();
  await expect(column).toBeVisible();
  const gripBox = (await grip.boundingBox())!;
  const cellBox = (await column.boundingBox())!;
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(cellBox.x + cellBox.width / 2, cellBox.y + cellBox.height / 2, { steps: 12 });
  await expect(page.getByText(/Drop into Column 1/)).toBeVisible();
  await page.mouse.up();
  await expect(column.locator("p[data-pf-id]")).toHaveCount(3);
  await expectChip(page, "Commit", true);
  await chipClick(page, "Undo");
  await expect(column.locator("p[data-pf-id]")).toHaveCount(2);
  void gripBox;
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
    await preview.locator(".columns p[data-pf-id]").first().hover();
    await page.getByTestId("hover-hint").getByRole("button", { name: "Select Columns" }).click();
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

test("hover hints let authors preview and select either a single atomic component or its wrapping organism", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  const innerParagraph = preview.locator(".columns p[data-pf-id]").first();
  const columns = preview.locator(".columns[data-pf-id]").first();
  await expect(innerParagraph).toBeVisible();

  // Hovering an inner atomic component outlines both the atom and its wrapping organism, and shows a dual hover hint.
  await innerParagraph.hover();
  const hoverHint = page.getByTestId("hover-hint");
  await expect(hoverHint).toBeVisible();
  await expect(hoverHint.getByRole("button", { name: "Select Columns" })).toBeVisible();
  await expect(hoverHint.getByRole("button", { name: "Select Text" })).toBeVisible();
  await expect(innerParagraph).toHaveAttribute("data-pf-hover", "");
  await expect(columns).toHaveAttribute("data-pf-hover-container", "");

  // Hovering the wrapping organism button in the hint previews the whole organism outline; clicking selects it.
  await hoverHint.getByRole("button", { name: "Select Columns" }).hover();
  await expect(columns).toHaveAttribute("data-pf-hover", "");
  await hoverHint.getByRole("button", { name: "Select Columns" }).click();
  await expect(columns).toHaveAttribute("data-pf-selected", "");
  await expect(page.getByRole("button", { name: "Columns actions" })).toBeVisible();
  await expect(page.getByTestId("selection-hint")).toContainText("Columns");

  // Clicking the inner atomic paragraph selects only that atom, keeping a breadcrumb to switch back to Columns.
  await innerParagraph.click();
  await expect(innerParagraph).toHaveAttribute("data-pf-selected", "");
  await expect(columns).toHaveAttribute("data-pf-ancestor", "");
  await expect(page.getByRole("button", { name: "Text actions" })).toBeVisible();
  const selectionHint = page.getByTestId("selection-hint");
  await expect(selectionHint).toBeVisible();
  await expect(selectionHint.getByRole("button", { name: "Select Columns" })).toBeVisible();

  // Switching back to the wrapping organism from the selection pill restores Columns selection.
  await selectionHint.getByRole("button", { name: "Select Columns" }).click();
  await expect(columns).toHaveAttribute("data-pf-selected", "");
  await expect(page.getByRole("button", { name: "Columns actions" })).toBeVisible();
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

  test("account menu stays inside the viewport on a phone", async ({ page }) => {
    await openSeed(page, "default-about");
    const nav = page.getByRole("navigation", { name: "App navigation" });
    const account = nav.getByText("My Account", { exact: true });
    await account.tap();
    const organizations = nav.getByRole("link", { name: "Organizations" });
    await expect(organizations).toBeVisible();
    const menuBox = await organizations.locator("..").boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(390);
    // The open menu must sit above the closed floating Editor chip so taps reach menu links.
    const linkBox = await organizations.boundingBox();
    expect(linkBox).not.toBeNull();
    const hitHref = await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y)?.closest("a");
      return target?.getAttribute("href") ?? null;
    }, { x: linkBox!.x + linkBox!.width / 2, y: linkBox!.y + linkBox!.height / 2 });
    expect(hitHref).toBe("/orgs");
  });

  test("tapping inside Columns selects the atomic text cleanly and lets the user switch to Columns", async ({ page }) => {
    const preview = await openSeed(page, "default-about");
    const innerParagraph = preview.locator(".columns p[data-pf-id]").first();
    const columns = preview.locator(".columns[data-pf-id]").first();
    await innerParagraph.tap();

    // Only the single atomic Text component is selected, with no stacked column cell plus clutter.
    await expect(innerParagraph).toHaveAttribute("data-pf-selected", "");
    await expect(columns).toHaveAttribute("data-pf-ancestor", "");
    await expect(page.getByRole("button", { name: "Text actions" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Add .* of Columns block$/ })).toHaveCount(0);

    // Tapping Columns in the selection hierarchy pill switches to the wrapping organism.
    await page.getByTestId("selection-hint").getByRole("button", { name: "Select Columns" }).tap();
    await expect(columns).toHaveAttribute("data-pf-selected", "");
    await expect(page.getByRole("button", { name: "Columns actions" })).toBeVisible();
  });
});

test("the editor shares a keyboard-accessible app header on a narrow viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openSeed(page, "default-about");
  const nav = page.getByRole("navigation", { name: "App navigation" });
  await expect(page.getByRole("banner").filter({ has: nav })).toHaveCount(1);
  // The slim site bar (#411) drops the Sandbox shortcut below 640 px to stay on one row.
  await expect(nav.getByRole("link", { name: "Login" })).toHaveCount(0);

  const account = nav.getByText("My Account", { exact: true });
  const organizations = nav.getByRole("link", { name: "Organizations" });
  await account.focus();
  await account.press("Enter");
  await expect(organizations).toBeVisible();
  const menuBox = await organizations.locator("..").boundingBox();
  expect(menuBox).not.toBeNull();
  expect(menuBox!.x).toBeGreaterThanOrEqual(0);
  expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(320);
  await organizations.focus();
  await organizations.press("Escape");
  await expect(organizations).toBeHidden();
  await expect(account).toBeFocused();

  await page.setViewportSize({ width: 800, height: 800 });
  await expect(nav.getByRole("link", { name: "Sandbox" })).toHaveAttribute("href", "/sandbox");
});

test("insert a data table, edit a cell, and keep it after commit", async ({ page }) => {
  const preview = await openSeed(page, "default-about");
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.press("Enter");
  await page.getByRole("menuitem", { name: "Data table" }).click();
  await expect(page.getByRole("region", { name: "Data table" })).toBeVisible();
  await expect(preview.locator("table caption")).toHaveText("Data table");
  const cell = page.getByRole("textbox", { name: "Row 2 column 1" });
  await cell.fill("Apples");
  await page.getByRole("button", { name: "Save table" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  await expectChip(page, "Commit", true);
  await chipClick(page, "Commit");
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();
  await page.reload();
  await expect(page.frameLocator('iframe[title="Page preview"]').locator("table")).toContainText("Apples");
});

test("page metadata edits persist to the Doc on commit and clearing persists across reload (#449)", async ({ page }) => {
  await openSeed(page, "seed-empty");
  await chipClick(page, "Page settings");
  const inspector = page.getByRole("dialog", { name: "Inspector" });
  const titleInput = inspector.getByLabel("title", { exact: true });
  const descInput = inspector.getByLabel("description", { exact: true });
  await expect(titleInput).toHaveValue("Empty page");
  await expect(descInput).toHaveValue("");

  await titleInput.fill("Updated Meta Title");
  await descInput.fill("Updated Meta Desc");
  await inspector.getByRole("button", { name: "Commit to Doc" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();

  await page.reload();
  await chipClick(page, "Page settings");
  const reloaded = page.getByRole("dialog", { name: "Inspector" });
  await expect(reloaded.getByLabel("title", { exact: true })).toHaveValue("Updated Meta Title");
  await expect(reloaded.getByLabel("description", { exact: true })).toHaveValue("Updated Meta Desc");

  await reloaded.getByLabel("description", { exact: true }).fill("");
  await reloaded.getByRole("button", { name: "Commit to Doc" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();

  await page.reload();
  await chipClick(page, "Page settings");
  const cleared = page.getByRole("dialog", { name: "Inspector" });
  await expect(cleared.getByLabel("title", { exact: true })).toHaveValue("Updated Meta Title");
  await expect(cleared.getByLabel("description", { exact: true })).toHaveValue("");
});

test("page slug edits persist, support /, warn on duplicates, and clear back to title (#450)", async ({ page }) => {
  await page.goto("/edit/seed-empty?siteId=site_dev_mock");
  await expect(page.frameLocator('iframe[title="Page preview"]').locator("[data-pf-id]").first()).toBeVisible();
  await chipClick(page, "Page settings");
  const inspector = page.getByRole("dialog", { name: "Inspector" });
  const slugInput = inspector.getByLabel("slug", { exact: true });
  await expect(slugInput).toHaveValue("");
  await expect(inspector.getByText(/Effective URL: \/empty-page/)).toBeVisible();

  await slugInput.fill("custom-slug");
  await expect(inspector.getByText(/Effective URL: \/custom-slug/)).toBeVisible();
  await inspector.getByRole("button", { name: "Commit to Doc" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();

  await page.reload();
  await chipClick(page, "Page settings");
  const reloaded = page.getByRole("dialog", { name: "Inspector" });
  await expect(reloaded.getByLabel("slug", { exact: true })).toHaveValue("custom-slug");
  await expect(reloaded.getByText(/Effective URL: \/custom-slug/)).toBeVisible();

  await reloaded.getByLabel("slug", { exact: true }).fill("/");
  await expect(reloaded.getByText(/Effective URL: \//)).toBeVisible();
  await reloaded.getByRole("button", { name: "Commit to Doc" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();
  await reloaded.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("complementary", { name: "Site pages" }).getByText(/\(home\)/)).toBeVisible();

  await chipClick(page, "Page settings");
  const collisionDialog = page.getByRole("dialog", { name: "Inspector" });
  await collisionDialog.getByLabel("slug", { exact: true }).fill("images");
  await expect(collisionDialog.getByRole("alert").filter({ hasText: "/images" })).toBeVisible();

  await collisionDialog.getByRole("button", { name: "Clear" }).click();
  await expect(collisionDialog.getByLabel("slug", { exact: true })).toHaveValue("");
  await expect(collisionDialog.getByText(/Effective URL: \/empty-page/)).toBeVisible();
  await collisionDialog.getByRole("button", { name: "Commit to Doc" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Committed." })).toBeVisible();

  await page.reload();
  await chipClick(page, "Page settings");
  const afterClear = page.getByRole("dialog", { name: "Inspector" });
  await expect(afterClear.getByLabel("slug", { exact: true })).toHaveValue("");
  await expect(afterClear.getByText(/Effective URL: \/empty-page/)).toBeVisible();
});
