import { expect, test } from "@playwright/test";
import { urls } from "../support/flows";

for (const locale of ["fa", "en"] as const) {
  test(`RAD-225: responsive header and footer (${locale})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { storefront } = urls();
    const language = locale === "en" ? "?lang=en" : "";
    const response = await page.goto(`${storefront}/help${language}`, {
      waitUntil: "domcontentloaded",
    });
    expect(response?.ok()).toBe(true);
    // LocaleProvider writes this preference after React mounts. Do not send
    // menu clicks against server HTML before the interactive header hydrates.
    await expect
      .poll(
        async () =>
          (await page.context().cookies()).some(
            (cookie) => cookie.name === "rad-locale" && cookie.value === locale,
          ),
        { timeout: 30_000 },
      )
      .toBe(true);
    const header = page.locator("header.header");
    const nav = header.locator("#rad-primary-navigation");
    const menu = header.locator("button.menu");
    const footer = page.locator("footer.footer");

    for (const width of [320, 375, 390, 430, 768, 900, 901, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const element of [header, footer]) {
        await expect
          .poll(() => element.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBeLessThanOrEqual(1);
      }
      if (width <= 900) {
        await expect(header.locator(".header-custom")).toHaveCount(0);
        await expect(header.locator(".header-search")).toHaveCount(0);
        await menu.click();
        await expect(nav).toBeVisible();
        await expect(nav.locator(".mobile-nav-links")).toBeVisible();
        await expect(menu).toHaveAttribute("aria-expanded", "true");
        await expect
          .poll(() => page.evaluate(() => document.body.style.overflow))
          .toBe("hidden");
        await page.keyboard.press("Escape");
        await expect(nav).toBeHidden();
        await expect(menu).toBeFocused();
        await expect
          .poll(() => page.evaluate(() => document.body.style.overflow))
          .not.toBe("hidden");
      } else {
        await expect(menu).toBeHidden();
        await expect(header.locator(".header-account")).toBeVisible();
        await expect(header.locator(".header-custom")).toHaveCount(0);
        await expect(nav.locator("input[name=q]")).toHaveCount(0);
      }
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const group = footer.locator(".footer-group").first();
    const toggle = group.locator(".footer-group-toggle");
    await expect(group.locator(".footer-group-links")).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(group.locator(".footer-group-links")).toBeVisible();
    await toggle.click();
    await expect(group.locator(".footer-group-links")).toBeHidden();
    await expect(
      footer.locator(".footer-group-contact .footer-group-links"),
    ).toBeVisible();
    await expect(footer.locator(".footer-tagline")).toHaveText(
      locale === "fa" ? "هر اثر، یک‌بار." : "One work. One time.",
    );
    await page.setViewportSize({ width: 1440, height: 844 });
    await expect(group.locator(".footer-group-links")).toBeVisible();

    const productsLink = footer.getByRole("link", {
      name: locale === "fa" ? "آثار آماده" : "Ready works",
    });
    await productsLink.click();
    await expect(page).toHaveURL(/\/products/, { timeout: 30_000 });
    if (locale === "en") await expect(page).toHaveURL(/lang=en/);
    await expect(header.locator(".header-account")).toBeVisible();
  });
}
