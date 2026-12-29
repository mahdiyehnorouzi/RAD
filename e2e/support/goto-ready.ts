import type { Page, Response } from "@playwright/test";

const NAV = { waitUntil: "domcontentloaded" } as const;

/**
 * Next's dev proxy sometimes resets the first request to a making page and
 * leaves the browser on Internal Server Error. Retry until the document
 * response is successful.
 */
export async function gotoReady(page: Page, url: string): Promise<Response> {
  let lastError: unknown;
  let lastStatus = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await page.goto(url, NAV);
      lastStatus = response?.status() ?? 0;
      if (response?.ok()) return response;
    } catch (error) {
      lastError = error;
    }
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  if (lastError) throw lastError;
  throw new Error(`Navigation to ${url} failed with HTTP ${lastStatus}`);
}
