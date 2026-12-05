import { test, expect } from "@playwright/test";

/**
 * Optional browser smoke. Requires a running local stack:
 *   AI_MODE=mock npx wrangler d1 migrations apply inventory-advisory-review --local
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
    await page.getByRole("button", { name: "Load synthetic demos" }).click();
    await expect(page.getByText("DEMO-2026-002").first()).toBeVisible();
    await expect(page.getByText("DEMO-2026-003").first()).toBeVisible();
    await page.getByRole("button", { name: "Analyze" }).click();
    await expect(page.getByText("amer-scim-sync", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("snapshot inventory-v1")).toBeVisible();
    await expect(page.getByText("affected 2")).toBeVisible();
    await expect(page.getByText("potentially_affected").first()).toBeVisible();

    await page.locator("textarea").fill(
      "Why does the internal Slack worker still need attention?",
    );
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.locator(".bubble.assistant").first()).toContainText(
      "transitive",
    );

    await page.getByRole("button", { name: "Draft ticket" }).click();
    await expect(page.locator(".ticket pre")).toContainText(
      "Owner: identity-amer@example.com",
    );
    await expect(page.locator(".ticket pre")).toContainText(
      "inventory-v1/services/amer-scim-sync",
    );

    await page
      .getByRole("button", { name: "Load updated demo snapshot" })
      .click();
    await page.getByRole("button", { name: "Analyze" }).click();
    await expect(page.getByText("snapshot inventory-v2")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("affected 1")).toBeVisible();
    await expect(page.getByText("outside 2")).toBeVisible();

    await page.reload();
    await expect(page.getByText("DEMO-2026-001").first()).toBeVisible();
    await expect(page.locator(".bubble.assistant").first()).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles({
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    });
    await expect(page.getByText("Malformed JSON")).toBeVisible();

    await page.locator('input[type="file"]').setInputFiles({
      name: "big.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          snapshot_id: "too-big",
          as_of: "2026-12-04T12:00:00Z",
          note: "x".repeat(100 * 1024),
          services: [],
        }),
      ),
    });
    await expect(page.getByText(/exceeds \d+ byte limit/)).toBeVisible();
  });
});
