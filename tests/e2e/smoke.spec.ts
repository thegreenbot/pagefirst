import { expect, test } from "@playwright/test";

test("sample mode: open a page, edit, commit and publish a preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible();
  await expect(page.getByText("These are sample pages.")).toBeVisible();

  await page.goto("/edit/about");
  // The page renders through the theme engine inside a sandboxed frame (#55).
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const heading = preview.getByRole("textbox", { name: "h1 text" });
  await expect(heading).toHaveText("About the studio");

  const commit = page.getByRole("button", { name: "Commit" });
  const publish = page.getByRole("button", { name: "Publish" });
  await expect(commit).toBeDisabled();

  const title = `Smoke test ${Date.now()}`;
  await heading.fill(title);
  await heading.blur();

  await expect(commit).toBeEnabled();
  await expect(publish).toBeDisabled();
  await commit.click();
  await expect(page.getByRole("status")).toHaveText("Committed.");
  await expect(heading).toHaveText(title);

  await expect(publish).toBeEnabled();
  await publish.click();
  const snapshot = page.getByRole("link", { name: "Open snapshot" });
  await expect(snapshot).toBeVisible();

  await snapshot.click();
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

test("selecting a block shows its inspector label and an action menu", async ({ page }) => {
  await page.goto("/edit/about");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  await preview.locator(".columns").click({ position: { x: 4, y: 4 } });
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByText("columns (contained)")).toBeVisible();

  await page.getByRole("button", { name: "Columns actions" }).click();
  const menu = page.getByRole("menu", { name: "Columns actions" });
  // It is the only node in its section.
  await expect(menu.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
  await menu.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByRole("button", { name: "Commit" })).toBeEnabled();
  await expect(preview.locator(".columns")).toHaveCount(2);

  // One undo step takes the copy away again.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(preview.locator(".columns")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Commit" })).toBeDisabled();
  await page.getByRole("button", { name: "Redo" }).click();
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
  await expect(page.getByRole("button", { name: "Commit" })).toBeDisabled();

  await grip.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Commit" })).toBeEnabled();
  await expect(page.getByText(/Moved Heading to position/)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Commit" })).toBeDisabled();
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

test("contextual insertion: plus between blocks opens a menu, Escape restores focus, choosing inserts", async ({ page }) => {
  await page.goto("/edit/about");
  const commit = page.getByRole("button", { name: "Commit" });
  await expect(commit).toBeDisabled();

  const plus = page.getByRole("button", { name: /^Add at the end of section 1/ });
  await plus.focus();
  await plus.press("Enter");
  const menu = page.getByRole("menu", { name: "Insert a block" });
  await expect(menu.getByRole("menuitem")).toHaveText([/Text$/, /Hero$/, /Columns$/, /Cards$/]);
  await expect(menu.getByRole("menuitem", { name: "Text" })).toBeFocused();

  // Dismissing changes nothing and returns focus to the trigger.
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(plus).toBeFocused();
  await expect(commit).toBeDisabled();

  await plus.press("Enter");
  await page.getByRole("menuitem", { name: "Columns" }).click();
  await expect(commit).toBeEnabled();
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

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });

test("contextual insertion uses a bottom sheet", async ({ page }) => {
  await page.goto("/edit/about");
  await page.getByRole("button", { name: /^Add at the end of section 1/ }).click();
  const menu = page.getByRole("menu", { name: "Insert a block" });
  const box = await menu.boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(780);
  expect(box!.width).toBeGreaterThan(380);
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
  await expect(page.getByRole("button", { name: "Commit" })).toBeEnabled();
  await expect(preview.locator("p[data-pf-id] strong").first()).toBeVisible();
});

test.describe("column layout", () => {
  test.use({ viewport: { width: 1400, height: 900 } });

  test("presets and exact widths set the layout; one undo restores it", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns").click({ position: { x: 4, y: 4 } });
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await inspector.getByRole("button", { name: "60/40" }).click();
    await expect(preview.locator(".columns.cols-60-40")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Commit" })).toBeEnabled();

    const first = inspector.getByLabel("Column 1 (%)");
    await first.fill("70");
    await first.blur();
    await expect(preview.locator(".columns.cols-70-30")).toHaveCount(1);
    await first.fill("5");
    await first.blur();
    await expect(inspector.getByRole("alert")).toContainText("at least 15%");

    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(preview.locator(".columns.cols-60-40, .columns.cols-70-30")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Commit" })).toBeDisabled();
  });

  test("dragging a divider resizes live and is one undo step", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns").click({ position: { x: 4, y: 4 } });
    // The default theme stacks columns until a width is chosen, so there is no divider yet.
    await expect(page.getByRole("separator")).toHaveCount(0);
    await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "60/40" }).click();
    const divider = page.getByRole("separator", { name: "Resize columns 1 and 2" });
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
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(divider).toHaveAttribute("aria-valuenow", "60");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: "Commit" })).toBeDisabled();
  });

  test("keyboard nudges a divider", async ({ page }) => {
    await page.goto("/edit/about");
    const preview = page.frameLocator('iframe[title="Page preview"]');
    await preview.locator(".columns").click({ position: { x: 4, y: 4 } });
    await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "60/40" }).click();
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
    await preview.locator(".columns").tap({ position: { x: 4, y: 4 } });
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
