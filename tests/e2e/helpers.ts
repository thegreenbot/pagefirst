import { expect, type Page } from "@playwright/test";

/** The Editor chip's menu (#230): opens it if needed. */
export async function openChip(page: Page) {
  const trigger = page.getByRole("button", { name: "Editor", exact: true });
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  return page.getByRole("menu", { name: "Editor menu" });
}

export async function chipClick(page: Page, name: string) {
  const menu = await openChip(page);
  await menu
    .getByRole("menuitem", { name, exact: false })
    .filter({ hasText: new RegExp(`^${name}`) })
    .click();
}

export async function expectChip(page: Page, name: string, enabled: boolean) {
  const menu = await openChip(page);
  const item = menu.getByRole("menuitem").filter({ hasText: new RegExp(`^${name}`) });
  if (enabled) await expect(item).toBeEnabled();
  else await expect(item).toBeDisabled();
  await page.getByRole("button", { name: "Editor", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

/** Restores the seed library so tests do not share dirty Docs (#264). */
export async function resetDevMock(page: Page) {
  // Middleware CSRF (proxy.ts) requires same-origin; APIRequestContext omits Origin / Sec-Fetch-Site.
  const origin = `http://127.0.0.1:${process.env.PF_E2E_MOCK_PORT || 3850}`;
  const response = await page.request.post("/api/dev/reset?format=json", {
    headers: {
      Accept: "application/json",
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
    },
  });
  expect(response.ok()).toBeTruthy();
}
