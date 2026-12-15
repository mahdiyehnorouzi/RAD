import { expect, type Page } from "@playwright/test";

const TABS = {
  summary: /خلاصه|Summary/,
  journey: /مسیر اثر|Journey/,
  conversation: /گفتگو|Conversation/,
  agreement: /توافق و پرداخت|Agreement and payment/,
} as const;

/** Opens one customer commission tab. Inactive panels are not visible. */
export async function openCustomerTab(page: Page, tab: keyof typeof TABS) {
  const control = page.getByRole("tab", { name: TABS[tab] });
  await expect(control).toBeVisible({ timeout: 20_000 });
  if ((await control.getAttribute("aria-selected")) === "true") return;
  await control.click();
}
