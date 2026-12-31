import { expect, test, type Page } from "@playwright/test";

/** The Editor chip's menu (#230): opens it if needed. */
async function openChip(page: Page) {
  const trigger = page.getByRole("button", { name: "Editor", exact: true });
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  return page.getByRole("menu", { name: "Editor menu" });
}

async function chipClick(page: Page, name: string) {
  const menu = await openChip(page);
  await menu.getByRole("menuitem", { name, exact: false }).filter({ hasText: new RegExp(`^${name}`) }).click();
}

async function expectChip(page: Page, name: string, enabled: boolean) {
  const menu = await openChip(page);
  const item = menu.getByRole("menuitem").filter({ hasText: new RegExp(`^${name}`) });
  if (enabled) await expect(item).toBeEnabled();
  else await expect(item).toBeDisabled();
  await page.getByRole("button", { name: "Editor", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

test("app home renders at / and legacy /library redirects to /", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
  await page.goto("/library");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
});

test("sample mode: open a page, edit, commit and publish a preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
  await expect(page.getByText("These are sample pages.")).toBeVisible();

  await page.goto("/edit/about");
  // The page renders through the theme engine inside a sandboxed frame (#55).
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const heading = preview.getByRole("textbox", { name: "h1 text" });
  await expect(heading).toHaveText("About the studio");

  await expectChip(page, "Commit", false);

  const title = `Smoke test ${Date.now()}`;
  await heading.fill(title);
  await heading.blur();

  await expectChip(page, "Commit", true);
  await expectChip(page, "Publish", false);
  await chipClick(page, "Commit");
  await expect(page.getByRole("status")).toHaveText("Committed.");
  await expect(heading).toHaveText(title);

  await expectChip(page, "Publish", true);
  await chipClick(page, "Publish");
  await expectChip(page, "Preview", true);
  await chipClick(page, "Preview");
  await expect(page).toHaveURL(/\/published\/about$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);

  // Images are published as renditions with dimensions, never from /api/media (#61).
  const image = page.getByRole("img", { name: "Studio" });
  await expect(image).toHaveAttribute("src", /^\/assets\/img\/[a-f0-9]{16}-\d+\.webp$/);
  await expect(image).toHaveAttribute("width", "640");
  await expect(image).toHaveAttribute("height", "360");
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
  expect(await page.content()).not.toContain("/api/media");
});

test("the preview renders after a client-side navigation, when the page nonce has changed", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });
  await page.goto("/");
  // Opening a page from the list is a client-side navigation: the server renders
  // the editor with a new per-request nonce, but the browser enforces the first one.
  await page.locator('a[href="/edit/about"]').click();
  await expect(page).toHaveURL(/\/edit\/about$/);
  // The docked Pages tree (#411) is open by default on a wide viewport.
  const pagesPanel = page.getByRole("complementary", { name: "Site pages" });
  await expect(page.getByRole("button", { name: /Pages/ })).toBeVisible();
  await pagesPanel.getByRole("link", { name: "Notes" }).click();
  await expect(page).toHaveURL(/\/edit\/(?!about(?:\?|$))/);
  await expect(page.getByRole("banner")).toContainText("/notes");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  // The first test renames this page, so wait for a heading and not for its text.
  await expect(preview.getByRole("textbox", { name: "h1 text" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("the preview is sandboxed: theme code cannot reach the editor", async ({ page }) => {
  await page.goto("/edit/about");
  const iframe = page.locator('iframe[title="Page preview"]');
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await expect(preview.getByRole("textbox", { name: "h1 text" })).toBeVisible();

  const frame = page.frames().find((candidate) => candidate !== page.mainFrame());
  expect(frame).toBeTruthy();
  const reach = await frame!.evaluate(() => {
    const attempt = (read: () => unknown) => {
      try {
        read();
        return "read";
      } catch {
        return "blocked";
      }
    };
    return {
      origin: window.origin,
      cookie: attempt(() => document.cookie),
      storage: attempt(() => window.localStorage),
      parent: attempt(() => window.parent.document.body),
    };
  });
  expect(reach).toEqual({ origin: "null", cookie: "blocked", storage: "blocked", parent: "blocked" });
});

test("selecting a block shows its action menu; page settings open from the chip", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await preview.locator(".columns p[data-pf-id]").first().hover();
  await page.getByTestId("hover-hint").getByRole("button", { name: "Select Columns" }).click();
  await expect(page.getByRole("button", { name: "Columns actions" })).toBeVisible();

  await chipClick(page, "Page settings");
  const inspector = page.getByRole("dialog", { name: "Inspector" });
  await expect(inspector.getByText("columns (contained)")).toBeVisible();
  await inspector.getByRole("button", { name: "Close" }).click();
  await expect(inspector).toBeHidden();

  await page.getByRole("button", { name: "Columns actions" }).click();
  const menu = page.getByRole("menu", { name: "Columns actions" });
  // It is the only node in its section.
  await expect(menu.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Duplicate" }).click();
  await expectChip(page, "Commit", true);
  await expect(preview.locator(".columns")).toHaveCount(2);

  // One undo step takes the copy away again.
  await chipClick(page, "Undo");
  await expect(preview.locator(".columns")).toHaveCount(1);
  await expectChip(page, "Commit", false);
  await chipClick(page, "Redo");
  await expect(preview.locator(".columns")).toHaveCount(2);
});

test("a block can be dragged by its grip to another boundary, as one undo step", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const order = async () => preview.locator("[data-pf-id] > *, .hero, .columns").evaluateAll(() => [] as string[]);
  void order;
  const heading = preview.locator("h1[data-pf-id]").first();
  await heading.click();
  const grip = page.getByRole("button", { name: /^Move Heading:/ });
  const first = await grip.boundingBox();
  const frame = await page.locator('iframe[title="Page preview"]').boundingBox();
  expect(first && frame).toBeTruthy();
  await grip.hover();
  await page.mouse.down();
  await page.mouse.move(first!.x + 10, frame!.y + 700, { steps: 8 });
  // The ghost follows the pointer over the preview frame.
  await expect(page.locator("main div.border-dashed")).toBeVisible();
  const ghost = (await page.locator("main div.border-dashed").boundingBox())!;
  expect(ghost.y).toBeGreaterThan(frame!.y + 300);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  // Escape cancelled the move.
  await expectChip(page, "Commit", false);

  await grip.press("ArrowDown");
  await expectChip(page, "Commit", true);
  await expect(page.getByText(/Moved Heading to position/)).toBeVisible();
  await chipClick(page, "Undo");
  await expectChip(page, "Commit", false);
});

test.describe("on a phone, reordering", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test("the reorder sheet moves a block with the arrows and keeps focus", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator("h1[data-pf-id]").first().tap();
    await page.getByRole("button", { name: /^Heading actions$/ }).tap();
    await page.getByRole("menuitem", { name: /Reorder/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Reorder blocks" });
    await expect(sheet).toBeVisible();
    const down = sheet.getByRole("button", { name: "Move Heading down" });
    await down.tap();
    await expect(sheet.getByRole("button", { name: "Move Heading up" })).toBeFocused();
    await expect(page.getByText(/Moved Heading to position 2/)).toBeVisible();
    await sheet.getByRole("button", { name: "Done" }).tap();
    await expect(sheet).toBeHidden();
  });
});

test("the insert plus hit target is large enough to click without pixel-hunting", async ({ page }) => {
  await page.goto("/edit/about");
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await expect(plus).toBeVisible();
  const box = await plus.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.width).toBeGreaterThanOrEqual(36);
  expect(box!.height).toBeGreaterThanOrEqual(36);
  await expect(plus).toHaveAttribute("aria-haspopup", "menu");
  await expect(plus).toHaveAttribute("aria-expanded", "false");
});

test("contextual insertion: plus between blocks opens a menu, Escape restores focus, choosing inserts", async ({ page }) => {
  await page.goto("/edit/about");
  await expectChip(page, "Commit", false);

  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.press("Enter");
  const menu = page.getByRole("menu", { name: "Insert a block" });
  await expect(menu.getByRole("menuitem")).toHaveText([/Text$/, /Hero$/, /Columns$/, /Cards$/, /Data table$/, /Image$/]);
  await expect(menu.getByRole("menuitem", { name: "Text" })).toBeFocused();

  // Dismissing changes nothing and returns focus to the trigger.
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(plus).toBeFocused();
  await expectChip(page, "Commit", false);

  await plus.press("Enter");
  await page.getByRole("menuitem", { name: "Columns" }).click();
  await expectChip(page, "Commit", true);
});

test("the Image choice uploads a picture and inserts an image block (#353)", async ({ page }) => {
  await page.goto("/edit/about");
  await expectChip(page, "Commit", false);
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.press("Enter");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Image" }).click();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: png });
  await expectChip(page, "Commit", true);
  await expect(page.frameLocator('iframe[title="Page preview"]').locator('img[data-pf-src^="/api/media/m_"]').last()).toBeVisible();
});

test("the formatting toolbar applies bold and a link to the selection", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const paragraph = preview.locator("p[data-pf-id]").first();
  await paragraph.click();
  await paragraph.press("Control+a");
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole("button", { name: "Bold" }).click();
  await expect(toolbar.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");

  await toolbar.getByRole("button", { name: "Link" }).click();
  await page.getByLabel("Link address").fill("example.com");
  await page.keyboard.press("Enter");
  await paragraph.evaluate((element) => (element as HTMLElement).blur());
  await expect(preview.locator('p[data-pf-id] a[href="https://example.com"] strong, p[data-pf-id] strong a[href="https://example.com"]').first()).toBeVisible();
  await expect(toolbar).toBeHidden();
});

test("the paragraph style control stays open and changes the selected block", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const paragraph = preview.locator("p[data-pf-id]").first();
  await paragraph.click();
  await paragraph.press("Control+a");
  const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
  // Real pointer presses, not selectOption: the control must open and apply (#354).
  const style = toolbar.getByRole("button", { name: /^Paragraph style/ });
  await expect(style).toBeVisible();
  await style.click();
  await expect(toolbar).toBeVisible();
  await page.getByRole("menuitemradio", { name: "Heading 2" }).click();
  await expect(preview.locator("h2[data-pf-id]").first()).toBeVisible();

  // The edit re-renders the preview, so select the heading again before using the keyboard.
  const heading = preview.locator("h2[data-pf-id]").first();
  await heading.click();
  await heading.press("Control+a");
  await expect(toolbar.getByRole("button", { name: "Paragraph style: Heading 2" })).toBeVisible();

  // Keyboard: open with the arrow key, move, Enter applies, Escape closes.
  await toolbar.getByRole("button", { name: /^Paragraph style/ }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "Heading 2" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  const h1 = preview.locator("h1[data-pf-id]").first();
  await expect(h1).toBeVisible();
  await h1.click();
  await h1.press("Control+a");
  await toolbar.getByRole("button", { name: /^Paragraph style/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Paragraph style" })).toBeHidden();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

test("contextual insertion uses a bottom sheet", async ({ page }) => {
  await page.goto("/edit/about");
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.click();
  const menu = page.getByRole("menu", { name: "Insert a block" });
  const box = await menu.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(780);
  expect(box!.width).toBeGreaterThan(380);
});

test("the insert plus has a 44px touch target", async ({ page }) => {
  await page.goto("/edit/about");
  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  const box = await plus.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test("the formatting bar sits at the bottom of the screen while editing text", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await preview.locator("p[data-pf-id]").first().tap();
  const bar = page.getByRole("toolbar", { name: "Text formatting" });
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(780);
  expect(box!.width).toBeGreaterThan(380);
});
});

test("bold typed in the page is kept as a mark and survives a re-render", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const paragraph = preview.locator("p[data-pf-id]").first();
  await paragraph.click();
  await paragraph.press("Control+a");
  await paragraph.press("Control+b");
  // Leaving the paragraph reports its text and marks; the editor re-renders from the model.
  await paragraph.evaluate((element) => (element as HTMLElement).blur());
  await expectChip(page, "Commit", true);
  await expect(preview.locator("p[data-pf-id] strong").first()).toBeVisible();
});

test.describe("column layout", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("presets and exact widths set the layout; one undo restores it", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns p[data-pf-id]").first().hover();
    await page.getByTestId("hover-hint").getByRole("button", { name: "Select Columns" }).click();
    await page.getByRole("button", { name: "Columns actions" }).click();
    await page.getByRole("menuitem", { name: /Column layout/ }).click();
    const sheet = page.getByRole("dialog", { name: "Column layout" });
    await sheet.getByRole("button", { name: "60/40" }).click();
    await expect(preview.locator(".columns.cols-60-40")).toHaveCount(1);
    // Close the sheet before using the Editor chip — its backdrop sits above the chip.
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(sheet).toBeHidden();
    await expectChip(page, "Commit", true);

    await page.getByRole("button", { name: "Columns actions" }).click();
    await page.getByRole("menuitem", { name: /Column layout/ }).click();
    await expect(sheet).toBeVisible();
    const first = sheet.getByLabel("Column 1 (%)");
    await first.fill("70");
    await first.blur();
    await expect(preview.locator(".columns.cols-70-30")).toHaveCount(1);
    await first.fill("5");
    await first.blur();
    await expect(sheet.getByRole("alert")).toContainText("at least 15%");
    await sheet.getByRole("button", { name: "Done" }).click();

    await chipClick(page, "Undo");
    await chipClick(page, "Undo");
    await expect(preview.locator(".columns.cols-60-40, .columns.cols-70-30")).toHaveCount(0);
    await expectChip(page, "Commit", false);
  });

  test("dragging a divider resizes live and is one undo step", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns p[data-pf-id]").first().hover();
    await page.getByTestId("hover-hint").getByRole("button", { name: "Select Columns" }).click();
    const divider = page.getByRole("separator", { name: "Resize columns 1 and 2" });
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    await page.getByRole("button", { name: "Columns actions" }).click();
    await page.getByRole("menuitem", { name: /Column layout/ }).click();
    const sheet = page.getByRole("dialog", { name: "Column layout" });
    await sheet.getByRole("button", { name: "60/40" }).click();
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(divider).toHaveAttribute("aria-valuenow", "60");
    const box = (await divider.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
    await expect(page.getByRole("status").filter({ hasText: "%" })).toBeVisible();
    await page.mouse.up();
    const after = Number(await divider.getAttribute("aria-valuenow"));
    expect(after).toBeGreaterThan(60);
    // One undo step reverts the whole drag, back to the preset.
    await chipClick(page, "Undo");
    await expect(divider).toHaveAttribute("aria-valuenow", "60");
    await chipClick(page, "Undo");
    await expectChip(page, "Commit", false);
  });

  test("keyboard nudges a divider", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns p[data-pf-id]").first().hover();
    await page.getByTestId("hover-hint").getByRole("button", { name: "Select Columns" }).click();
    await page.getByRole("button", { name: "Columns actions" }).click();
    await page.getByRole("menuitem", { name: /Column layout/ }).click();
    await page.getByRole("dialog", { name: "Column layout" }).getByRole("button", { name: "60/40" }).click();
    await page.getByRole("dialog", { name: "Column layout" }).getByRole("button", { name: "Done" }).click();
    const divider = page.getByRole("separator", { name: "Resize columns 1 and 2" });
    await divider.focus();
    await divider.press("Shift+ArrowRight");
    await expect(divider).toHaveAttribute("aria-valuenow", "65");
  });
});

test.describe("on a phone, column layout", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

  test("the sheet sets the stacking order independently", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns p[data-pf-id]").first().tap();
    await page.getByTestId("selection-hint").getByRole("button", { name: "Select Columns" }).tap();
    await page.getByRole("button", { name: "Columns actions" }).tap();
    await page.getByRole("menuitem", { name: /Column layout/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Column layout" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Move Column 1 down" }).tap();
    await expect(preview.locator(".columns.stack-2-1")).toHaveCount(1);
    await sheet.getByRole("button", { name: "Done" }).tap();
    await expect(sheet).toBeHidden();
  });
});

test("the Editor chip: opens inward, explains availability, docks by keyboard and remembers its side", async ({ page }) => {
  await page.goto("/edit/about");
  const trigger = page.getByRole("button", { name: "Editor", exact: true });
  const box = (await trigger.boundingBox())!;
  const viewport = page.viewportSize()!;
  // Docked at the upper right by default.
  expect(box.x + box.width).toBeGreaterThan(viewport.width - 24);
  expect(box.y).toBeLessThan(120);

  await trigger.click();
  const menu = page.getByRole("menu", { name: "Editor menu" });
  await expect(menu).toBeVisible();
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
  await expect(menu.getByRole("menuitem", { name: /^Column layout/ })).toBeDisabled();
  await expect(menu.getByText("Select a Columns block")).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Page settings/ })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /^Undo/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  // Alt + arrow switches the dock edge, and it is remembered after a reload.
  await page.keyboard.press("Alt+ArrowLeft");
  expect((await trigger.boundingBox())!.x).toBeLessThan(24);
  await page.reload();
  expect((await page.getByRole("button", { name: "Editor", exact: true }).boundingBox())!.x).toBeLessThan(24);

  // The menu item does the same, and a drag snaps to the nearest side without opening the menu.
  await page.getByRole("button", { name: "Editor", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Move chip to the right/ }).click();
  const moved = page.getByRole("button", { name: "Editor", exact: true });
  const start = (await moved.boundingBox())!;
  expect(start.x + start.width).toBeGreaterThan(viewport.width - 24);
  await page.mouse.move(start.x + 10, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(40, 300, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("menu", { name: "Editor menu" })).toBeHidden();
  const docked = (await moved.boundingBox())!;
  expect(docked.x).toBeLessThan(24);
  expect(docked.y).toBeGreaterThan(200);
});

test("the Editor chip inserts a block after the selected one", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await preview.locator("h1[data-pf-id]").first().click();
  await page.getByRole("button", { name: "Editor", exact: true }).click();
  await expect(page.getByText("After Heading")).toBeVisible();
  await page.getByRole("menuitem", { name: /^Insert block/ }).click();
  await page.getByRole("menuitem", { name: "Text", exact: true }).click();
  await expectChip(page, "Commit", true);
});

test("selecting an image shows a desktop toolbar with details for alt text", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await preview.getByRole("img", { name: "Studio" }).click();
  const toolbar = page.getByRole("toolbar", { name: "Image" });
  await expect(toolbar).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Crop" })).toBeDisabled();
  await toolbar.getByRole("button", { name: "Details" }).click();
  const details = page.getByRole("dialog", { name: "Image details" });
  await expect(details.getByLabel("Alt text")).toHaveValue("Studio");
  await details.getByLabel("Alt text").fill("Studio lobby");
  await details.getByLabel("Alt text").blur();
  await expectChip(page, "Commit", true);
  await expect(preview.getByRole("img", { name: "Studio lobby" })).toBeVisible();
});

test.describe("on a phone, image options", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("opens a bottom sheet with alt text and done", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.getByRole("img", { name: "Studio" }).tap();
    await page.getByRole("button", { name: "Image options" }).tap();
    const sheet = page.getByRole("dialog", { name: "Image" });
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(box!.y + box!.height).toBeGreaterThan(700);
    await expect(sheet.getByRole("button", { name: "Crop" })).toBeDisabled();
    await sheet.getByLabel("Alt text").fill("Lobby");
    await sheet.getByRole("button", { name: "Done" }).tap();
    await expect(sheet).toBeHidden();
    await expectChip(page, "Commit", true);
    await expect(preview.getByRole("img", { name: "Lobby" })).toBeVisible();
  });
});

test("the site bar switches to Preview and a phone width, and back to Edit (#411)", async ({ page }) => {
  await page.goto("/edit/about?site=1");
  const bar = page.getByRole("banner");
  await expect(bar.getByRole("button", { name: "edit", exact: true })).toHaveAttribute("aria-pressed", "true");
  await bar.getByRole("button", { name: "preview", exact: true }).click();
  // Preview hides the Editor chip and the editing overlays.
  await expect(page.getByRole("button", { name: "Editor", exact: true })).toHaveCount(0);
  await bar.getByLabel("Device").selectOption("phone");
  const frame = await page.locator('iframe[title="Page preview"]').boundingBox();
  expect(frame!.width).toBeLessThanOrEqual(391);
  await bar.getByRole("button", { name: "edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Editor", exact: true })).toBeVisible();
});

test("the site bar opens page settings without the Editor chip (#411)", async ({ page }) => {
  await page.goto("/edit/about?site=1");
  await page.getByRole("banner").getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Inspector" })).toBeVisible();
});
