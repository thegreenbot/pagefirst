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
