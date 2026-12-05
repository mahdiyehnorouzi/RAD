import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { readRuntimeState } from "../support/state";

const viewports = [375, 390, 768, 1024, 1280, 1440];

test("storefront navigation renders and refreshes at mobile, tablet, and desktop widths", async ({
  page,
}, testInfo) => {
  const { storefrontUrl } = readRuntimeState();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  for (const width of viewports) {
    await page.setViewportSize({ width, height: 900 });
    const response = await page.goto(storefrontUrl);
    expect(response?.ok(), `homepage HTTP response at ${width}px`).toBeTruthy();
    await expect(page.locator("body")).not.toBeEmpty();
    await page.reload();
    await expect(page.locator("body")).not.toBeEmpty();

    const screenshotDir = testInfo.outputPath("screenshots");
    mkdirSync(screenshotDir, { recursive: true });
    const screenshotPath = path.join(screenshotDir, `storefront-${width}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
    await testInfo.attach(`storefront-${width}px`, {
      path: screenshotPath,
      contentType: "image/png",
    });
  }

  expect(pageErrors).toEqual([]);
});
