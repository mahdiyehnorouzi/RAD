import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { readRuntimeState } from "../support/state";

const viewports = [375, 390, 768, 1024, 1280, 1440];

test("storefront navigation renders and refreshes at mobile, tablet, and desktop widths", async ({
  page,
}, testInfo) => {
  // Six widths, three routes, and a reload plus full-page capture at each
  // stop. CI has already spent most of the default minute before checkout.
  test.setTimeout(180_000);
  const { storefrontUrl } = readRuntimeState();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  for (const width of viewports) {
    await page.setViewportSize({ width, height: 900 });
    const screenshotDir = testInfo.outputPath("screenshots");
    mkdirSync(screenshotDir, { recursive: true });
    for (const [label, route] of [
      ["home", ""],
      ["cart", "/cart?lang=en"],
      ["checkout", "/checkout?lang=en"],
    ]) {
      const response = await page.goto(`${storefrontUrl}${route}`, {
        waitUntil: "domcontentloaded",
      });
      expect(
        response?.ok(),
        `${label} HTTP response at ${width}px`,
      ).toBeTruthy();
      await expect(page.locator("body")).not.toBeEmpty();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).not.toBeEmpty();

      const screenshotPath = path.join(
        screenshotDir,
        `storefront-${label}-${width}.png`,
      );
      await page.screenshot({ path: screenshotPath, fullPage: true });
      await testInfo.attach(`${label}-${width}px`, {
        path: screenshotPath,
        contentType: "image/png",
      });
    }
  }

  expect(pageErrors).toEqual([]);
});
