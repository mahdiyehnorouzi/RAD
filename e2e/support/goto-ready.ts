import type { Page, Response } from "@playwright/test";

const NAV = { waitUntil: "domcontentloaded" } as const;
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);
const RETRYABLE_NETWORK_ERROR =
  /ECONNRESET|net::ERR_(?:CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE)/;

/**
 * Next's dev proxy sometimes resets a document GET, leaving the browser on
 * Internal Server Error. Retry only transient server/connection failures.
 * Do not retry expected application errors, mutations, or UI assertions.
 */
async function readyDocument(
  navigate: () => Promise<Response | null>,
  url: string,
): Promise<Response> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await navigate();
      if (response?.ok()) return response;
      const status = response?.status() ?? 0;
      if (!RETRYABLE_STATUS.has(status) || attempt === 2) {
        throw new Error(`Navigation to ${url} failed with HTTP ${status}`);
      }
    } catch (error) {
      if (attempt === 2 || !RETRYABLE_NETWORK_ERROR.test(String(error))) {
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Navigation to ${url} failed`);
}

export function gotoReady(page: Page, url: string): Promise<Response> {
  return readyDocument(() => page.goto(url, NAV), url);
}

/** Reload the same GET document, retaining the current query/hash. */
export function reloadReady(page: Page): Promise<Response> {
  return readyDocument(() => page.reload(NAV), page.url());
}
