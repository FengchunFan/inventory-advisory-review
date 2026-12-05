import { test, expect } from "@playwright/test";

/**
 * Optional browser smoke. Requires a running local stack:
 *   AI_MODE=mock npx wrangler d1 migrations apply saas-response-desk --local
 *   AI_MODE=mock npx wrangler dev
 *   npm run build:ui   # or vite proxy workflow
 *
 * Skips cleanly when the API is unreachable so CI without Cloudflare still passes Vitest.
 */

test.describe("mock-mode smoke", () => {
  test.beforeAll(async ({ request }) => {
    try {
      const res = await request.get("/api/health");
      if (!res.ok()) test.skip(true, "API not running");
    } catch {
      test.skip(true, "API not running");
    }
  });

  test("load demo → analyze → evidence → chat → ticket → v2 compare", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText("AI_MODE=mock")).toBeVisible();
    await page.getByRole("button", { name: "Load synthetic demo" }).click();
    await page.getByRole("button", { name: "Analyze" }).click();
    await expect(page.getByText("amer-scim-sync")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("potentially_affected").first()).toBeVisible();

    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator(".bubble.assistant").first()).toBeVisible();

    await page.getByRole("button", { name: "Draft ticket" }).click();
    await expect(page.getByText("Owner: identity-amer@example.com")).toBeVisible();

    await page
      .getByRole("button", { name: "Load updated demo snapshot" })
      .click();
    await page.getByRole("button", { name: "Analyze" }).click();
    await expect(page.getByText("inventory-v2").first()).toBeVisible({
      timeout: 15_000,
    });

    await page.reload();
    await expect(page.getByText("DEMO-2026-001").first()).toBeVisible();
  });
});
