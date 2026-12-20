import { expect, test } from "@playwright/test";
import { chipClick } from "./helpers";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQcrf4DwACsQGZmbTi1QAAAABJRU5ErkJggg==", "base64");

test("sandbox edits, images, theme and reset stay in the browser", async ({ page }, info) => {
  const signedIn = info.config.metadata.sandboxSignedIn === true;
  const backendRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_vercel/insights/") || request.method() !== "GET") {
      backendRequests.push(`${request.method()} ${url.pathname}`);
    }
  });

  await page.goto("/sandbox");
  await expect(page.getByRole("heading", { name: "Sandbox" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in to save and publish" })).toHaveCount(signedIn ? 0 : 1);
  const appNav = page.getByRole("navigation", { name: "App navigation" });
  await expect(appNav.getByRole("link", { name: "Sandbox" })).toHaveAttribute("aria-current", "page");
  await expect(appNav.getByRole("link", { name: "Login" })).toHaveCount(signedIn ? 0 : 1);
  await expect(page.getByRole("link", { name: "Back to my pages" })).toHaveCount(signedIn ? 1 : 0);
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const title = preview.getByRole("textbox", { name: "h1 text" });
  await expect(title).toHaveText("About the studio");
  await title.fill("A temporary headline");
  await title.blur();

  await chipClick(page, "Insert block");
  await page.getByRole("menuitem", { name: "Image" }).click();
  const images = preview.getByRole("img", { name: "Studio" });
  await expect(images).toHaveCount(2);
  await expect(images.first()).toHaveJSProperty("naturalWidth", 640);
  await page.locator('input[type="file"]').setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PIXEL });
  const uploaded = preview.locator('img[data-pf-src^="/api/media/sandbox_"]');
  // Preview images are lazy, so an upload below the fold does not decode until it is in view.
  await uploaded.scrollIntoViewIfNeeded();
  await expect(uploaded).toHaveJSProperty("naturalWidth", 1);

  await chipClick(page, "Page settings");
  const inspector = page.getByRole("dialog", { name: "Inspector" });
  await inspector.getByRole("combobox", { name: "Theme", exact: true }).selectOption("@pagefirst/editorial");
  await expect(preview.locator(".masthead")).toBeVisible();
  await inspector.getByRole("button", { name: "Close" }).click();
  await expect(title).toHaveText("A temporary headline");

  for (const action of ["Commit", "Publish"]) {
    await chipClick(page, action);
    await expect(page.getByText(signedIn ? "Open your workspace to save and publish a page." : "Sign in to save and publish a page in your workspace.")).toBeVisible();
  }

  await page.getByRole("button", { name: "Reset sandbox" }).click();
  await expect(title).toHaveText("About the studio");
  await expect(images).toHaveCount(1);
  await expect(preview.locator(".masthead")).toHaveCount(0);
  expect(backendRequests).toEqual([]);
});

test("sandbox image crop updates preview, supports undo/redo/reset, and makes no backend requests", async ({ page }, info) => {
  const signedIn = info.config.metadata.sandboxSignedIn === true;
  const backendRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!/^https?:$/.test(url.protocol)) return;
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_vercel/insights/") || request.method() !== "GET") {
      backendRequests.push(`${request.method()} ${url.pathname}`);
    }
  });

  await page.goto("/sandbox");
  const preview = page.frameLocator('iframe[title="Page preview"]');
  const image = preview.getByRole("img", { name: "Studio" });
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveJSProperty("naturalWidth", 640);
  await expect(image).toHaveJSProperty("naturalHeight", 360);

  await image.click();
  const toolbar = page.getByRole("toolbar", { name: "Image" });
  const cropButton = toolbar.getByRole("button", { name: "Crop" });
  await expect(cropButton).toBeEnabled();
  await cropButton.click();

  const dialog = page.getByRole("dialog", { name: "Crop image" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Crops are temporary in the Sandbox and discarded on reload.")).toBeVisible();
  if (!signedIn) {
    await expect(dialog.getByRole("link", { name: /Sign in/i })).toBeVisible();
  }

  await dialog.getByRole("button", { name: "1:1" }).click();
  const cropFrame = dialog.getByRole("application", { name: "Crop selection" });
  await cropFrame.focus();
  await page.keyboard.press("ArrowRight");
  await dialog.getByRole("button", { name: "Apply crop" }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(async () => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeLessThan(640);
  const croppedDims = await image.evaluate((el: HTMLImageElement) => ({ w: el.naturalWidth, h: el.naturalHeight }));
  expect(croppedDims.w).toBe(croppedDims.h);
  expect(croppedDims.w).toBeGreaterThan(0);

  // Undo restores original 640x360 image
  await chipClick(page, "Undo");
  await expect(image).toHaveJSProperty("naturalWidth", 640);
  await expect(image).toHaveJSProperty("naturalHeight", 360);

  // Redo restores the square crop
  await chipClick(page, "Redo");
  await expect(image).toHaveJSProperty("naturalWidth", croppedDims.w);
  await expect(image).toHaveJSProperty("naturalHeight", croppedDims.h);

  // Close the Editor menu (Undo/Redo keep it open for repeated clicks) before clicking the canvas toolbar.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Editor menu" })).toBeHidden();

  // Reset crop restores original 640x360 image and is undoable
  await expect(toolbar.getByRole("button", { name: "Reset crop" })).toBeVisible();
  await toolbar.getByRole("button", { name: "Reset crop" }).click();
  await expect(image).toHaveJSProperty("naturalWidth", 640);
  await expect(image).toHaveJSProperty("naturalHeight", 360);

  await chipClick(page, "Undo");
  await expect(image).toHaveJSProperty("naturalWidth", croppedDims.w);
  await expect(image).toHaveJSProperty("naturalHeight", croppedDims.h);

  expect(backendRequests).toEqual([]);
});

