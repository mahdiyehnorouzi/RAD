import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import sharp from "sharp";
import {
  expect,
  test,
  type Browser,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { readRuntimeState, type E2eRuntimeState } from "../support/state";
import { openCustomerTab } from "../support/customer-tab";
import {
  expectNoNotification,
  expectNotification,
} from "../support/commission-notifications";

const widths = [375, 390, 768, 1024, 1280, 1440];
const pngPath = path.join(tmpdir(), "rad-phase5-production.png");

type TestRole =
  | "customer"
  | "other-customer"
  | "assigned-artist"
  | "unassigned-artist"
  | "manager"
  | "editor"
  | "viewer"
  | "finance";

const identities: Record<
  TestRole,
  { id: string; role: string; adminRole?: string }
> = {
  customer: { id: "e2e-customer", role: "customer" },
  "other-customer": { id: "e2e-other-customer", role: "customer" },
  "assigned-artist": { id: "e2e-assigned-artist", role: "artist" },
  "unassigned-artist": { id: "e2e-unassigned-artist", role: "artist" },
  manager: { id: "e2e-manager", role: "admin", adminRole: "manager" },
  editor: { id: "e2e-editor", role: "admin", adminRole: "editor" },
  viewer: { id: "e2e-viewer", role: "admin", adminRole: "viewer" },
  finance: { id: "e2e-finance", role: "admin", adminRole: "finance" },
};

function b64url(value: string) {
  return Buffer.from(value).toString("base64url");
}

function sessionToken(role: TestRole) {
  const { id, role: accountRole, adminRole } = identities[role];
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = b64url(
    JSON.stringify({
      sub: id,
      role: accountRole,
      adminRole: adminRole ?? null,
      iat: now,
      exp: now + 60 * 60,
    }),
  );
  const body = `${header}.${payload}`;
  const signature = createHmac("sha256", readRuntimeState().jwtSecret)
    .update(body)
    .digest("base64url");
  return `${body}.${signature}`;
}

async function openAs(browser: Browser, role: TestRole, viewport = 1280) {
  const state = readRuntimeState();
  const context = await browser.newContext({
    viewport: { width: viewport, height: 900 },
    reducedMotion: "reduce",
  });
  await context.addCookies(
    [state.apiUrl, state.storefrontUrl, state.adminUrl].map((url) => ({
      name: "rad.auth",
      value: sessionToken(role),
      url,
      httpOnly: true,
      sameSite: "Lax" as const,
    })),
  );
  return { context, page: await context.newPage(), state };
}

async function shot(
  page: Page,
  testInfo: TestInfo,
  label: string,
  width: number,
) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(150);
  const dir = testInfo.outputPath("phase5-screenshots");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${label}-${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(`${label}-${width}px`, {
    path: file,
    contentType: "image/png",
  });
  const metrics = await page.evaluate(() => {
    const viewport = window.innerWidth;
    const describe = (element: Element) => {
      const testId = element.getAttribute("data-testid");
      const className = String((element as HTMLElement).className || "").slice(
        0,
        60,
      );
      return `${element.tagName}${testId ? `#${testId}` : ""}${className ? `.${className}` : ""}`;
    };
    const offenders: string[] = [];
    const nodes = Array.from(document.body.querySelectorAll("*"));
    for (const element of nodes) {
      const rect = element.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      if (rect.right > viewport + 1 || rect.left < -1) {
        offenders.push(
          `${describe(element)} ${Math.round(rect.left)}:${Math.round(rect.right)}`,
        );
      }
    }
    const nested = [
      "[data-testid='production-panel']",
      "[data-testid='admin-production-panel']",
      ".making-page",
      ".workshop-page",
      ".making-brief-images",
    ]
      .flatMap((selector) =>
        Array.from(document.querySelectorAll<HTMLElement>(selector)),
      )
      .map((element) => {
        const top = Array.from(element.querySelectorAll("*")).reduce<{
          name: string;
          offset: number;
        } | null>((best, child) => {
          const node = child as HTMLElement;
          if (!best || node.offsetWidth > best.offset) {
            return { name: describe(node), offset: node.offsetWidth };
          }
          return best;
        }, null);
        const widest = top ? `${top.name} offset ${top.offset}` : "";
        return {
          name: describe(element),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          widest,
        };
      });
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: viewport,
      offenders: offenders.slice(0, 6),
      nested,
    };
  });
  expect(
    metrics.scrollWidth,
    `${label} at ${width}px overflows by ${metrics.scrollWidth - metrics.innerWidth}px (${metrics.offenders.join(" | ")})`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
  for (const item of metrics.nested) {
    expect(
      item.scrollWidth,
      `${label} at ${width}px nested ${item.name} via ${item.widest}`,
    ).toBeLessThanOrEqual(item.clientWidth + 1);
  }
}

async function shots(page: Page, testInfo: TestInfo, label: string) {
  for (const width of widths) await shot(page, testInfo, label, width);
}

async function sql(databaseUrl: string, text: string, values: unknown[] = []) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await client.query(text, values);
  } finally {
    await client.end();
  }
}

async function ensureAddress(
  page: Page,
  state: E2eRuntimeState,
  line: string,
  recipient: string,
) {
  await expect(async () => {
    await page.goto(`${state.storefrontUrl}/account/addresses?lang=fa`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByRole("button", { name: "نشانی تازه" })).toBeVisible({
      timeout: 5_000,
    });
  }).toPass({ timeout: 40_000 });
  if (await page.getByText(line).count()) return;
  const add = page.getByRole("button", { name: "نشانی تازه" });
  await expect(add).toBeEnabled({ timeout: 30_000 });
  await add.click();
  await page.locator("#address-recipient").fill(recipient);
  await page.locator("#address-phone").fill("09120000000");
  await page.locator("#address-province").selectOption({ index: 1 });
  const city = page.locator("#address-city");
  await expect(city.locator("option")).not.toHaveCount(0);
  await expect
    .poll(async () => city.locator("option").count())
    .toBeGreaterThan(1);
  await city.selectOption({ index: 1 });
  await page.locator("#address-line").fill(line);
  await page.locator("#address-postal").fill("1234567890");
  await page.getByRole("button", { name: "ذخیره نشانی" }).click();
  await expect(page.getByText("نشانی ذخیره شد.")).toBeVisible();
}

async function enableAutoAssign(databaseUrl: string) {
  await sql(
    databaseUrl,
    `UPDATE "ArtistProfile" SET "autoAssignEnabled"=true, available=true, capacity=30 WHERE "artistId"='e2e-assigned-artist'`,
  );
  await sql(
    databaseUrl,
    `UPDATE "ArtistProfile" SET "autoAssignEnabled"=false WHERE "artistId"='e2e-unassigned-artist'`,
  );
}

async function registerCommission(
  page: Page,
  state: E2eRuntimeState,
  idea: string,
) {
  const sessionReady = page.waitForResponse(
    (response) => response.url().includes("/backend/session") && response.ok(),
  );
  await page.goto(`${state.storefrontUrl}/studio/start?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  expect((await (await sessionReady).json()).user.id).toBe("e2e-customer");
  const ideaField = page.getByPlaceholder("ایده‌ات رو بنویس…");
  await expect(ideaField).toBeVisible();
  const continueButton = page.getByRole("button", {
    name: "بریم برای انتخاب‌ها",
  });
  await expect(async () => {
    await ideaField.evaluate((element, value) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }, idea);
    await expect(continueButton).toBeEnabled({ timeout: 1_000 });
    await continueButton.click({ timeout: 3_000 });
    await expect(page.getByRole("button", { name: "ماگ" })).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
  await expect(async () => {
    await page.getByRole("button", { name: "ماگ" }).click({ force: true });
    await expect(
      page.getByRole("heading", { name: "چه رنگی مد نظرته؟" }),
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  await expect(async () => {
    const choice = page.locator('section[data-open="true"] button').first();
    if ((await choice.count()) > 0)
      await choice.click({ force: true, timeout: 2_000 });
    await page
      .getByRole("button", { name: "ادامه" })
      .click({ timeout: 3_000, noWaitAfter: true });
    await expect(
      page.locator('input[name="choices-time"]').first(),
    ).toBeAttached({
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
  await expect(async () => {
    const timeline = page.locator('input[name="choices-time"]').first();
    await expect(timeline).toBeAttached({ timeout: 3_000 });
    await timeline.evaluate(
      (element) => (element as HTMLInputElement).click(),
      undefined,
      { timeout: 3_000 },
    );
  }).toPass({ timeout: 20_000 });
  const submit = page.getByRole("button", { name: "ثبت درخواست ساخت" });
  await expect(async () => {
    await page.getByRole("checkbox").first().check({ force: true });
    await expect(submit).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await submit.click();
  const followLink = page
    .getByRole("status")
    .getByRole("link", { name: "پیگیری سفارش" });
  await expect(followLink).toBeVisible({ timeout: 30_000 });
  const commissionId = (await followLink.getAttribute("href"))?.match(
    /\/making\/([^/?#]+)/,
  )?.[1];
  expect(commissionId).toBeTruthy();
  await followLink.click({ noWaitAfter: true });
  await expect(page).toHaveURL(/\/making\//, { timeout: 60_000 });
  return commissionId!;
}

async function acceptAgreement(
  customer: Page,
  artist: Page,
  state: E2eRuntimeState,
  commissionId: string,
) {
  await artist.goto(`${state.storefrontUrl}/workshop/${commissionId}?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await artist
    .locator('.negotiation-form textarea[name="specification"]')
    .first()
    .fill(
      JSON.stringify({
        category: "ماگ",
        concept: "ماگ آزمایشی تولید",
        dimensions: "ارتفاع ۱۰ سانتی‌متر",
        material: "سفال",
        colors: ["کرم"],
        finish: "مات",
        intendedUse: "نوشیدن چای",
        quantity: 1,
        specialRequirements: "دسته راحت",
        limitations: "بدون طلاکاری",
      }),
    );
  await artist.getByRole("button", { name: "ارسال برای بررسی مشتری" }).click();
  await expect(
    artist.getByRole("status").filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();
  await expect(async () => {
    await customer.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer, "agreement");
    await expect(customer.getByText(/مشخصات نسخه 1/)).toBeVisible();
  }).toPass({ timeout: 30_000 });
  await customer.getByRole("button", { name: "پذیرش مشخصات" }).click();
  await expect(
    customer.getByRole("status").filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();

  await artist.reload({ waitUntil: "domcontentloaded" });
  const quoteForm = artist.locator(".negotiation-form").last();
  await quoteForm.locator('[name="artworkAmount"]').fill("100000");
  await quoteForm.locator('[name="depositAmount"]').fill("40000");
  await quoteForm.locator('[name="shippingAmount"]').fill("0");
  await quoteForm.locator('[name="productionDays"]').fill("21");
  await quoteForm.locator('[name="deliveryWindow"]').fill("سه هفته");
  await quoteForm
    .locator('[name="validUntil"]')
    .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  await quoteForm.getByRole("button", { name: "ارسال پیشنهاد" }).click();
  await expect(artist.getByText(/پیشنهاد نسخه 1/)).toBeVisible();
  await customer.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer, "agreement");
  await customer.getByRole("button", { name: "پذیرش توافق" }).click();
  await expect(
    customer.getByRole("status").filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();
}

async function payDeposit(
  customer: Page,
  state: E2eRuntimeState,
  commissionId: string,
) {
  await customer.goto(`${state.storefrontUrl}/making/${commissionId}?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await openCustomerTab(customer, "agreement");
  await expect(customer.locator(".commission-payment-panel")).toBeVisible({
    timeout: 30_000,
  });
  await customer.getByRole("button", { name: "پرداخت امن" }).click();
  await customer.waitForURL(
    new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await customer.locator("#mock-pay").click();
  await expect(customer).toHaveURL(
    new RegExp(`/making/${commissionId}.*payment=verified`),
  );
}

async function bootstrap(browser: Browser, idea: string) {
  const state = readRuntimeState();
  await enableAutoAssign(state.databaseUrl);
  const customer = await openAs(browser, "customer", 390);
  const commissionId = await registerCommission(customer.page, state, idea);
  const created = await customer.context.request.get(
    `${state.apiUrl}/commissions/${commissionId}`,
  );
  expect(created.status()).toBe(200);
  const body = await created.json();
  expect(body.lifecycle.assignedArtistId).toBe("e2e-assigned-artist");
  expect(body.lifecycle.productionContract).toBe("required");
  const manager = await openAs(browser, "manager");
  const started = await manager.context.request.post(
    `${state.apiUrl}/admin/commissions/${commissionId}/commands`,
    {
      data: {
        operationId: randomUUID(),
        expectedRevision: body.lifecycle.revision,
        type: "start_review",
      },
    },
  );
  expect(started.status(), await started.text()).toBe(201);
  const artist = await openAs(browser, "assigned-artist");
  await acceptAgreement(customer.page, artist.page, state, commissionId);
  const productionBeforePay = await artist.context.request.get(
    `${state.apiUrl}/commissions/${commissionId}/production`,
  );
  expect(productionBeforePay.status()).toBe(200);
  const beforePay = await artist.context.request.post(
    `${state.apiUrl}/commissions/${commissionId}/production`,
    {
      data: {
        operationId: randomUUID(),
        expectedRevision: (await productionBeforePay.json()).revision,
        type: "start_production",
      },
    },
  );
  expect(beforePay.status(), await beforePay.text()).toBe(409);
  await payDeposit(customer.page, state, commissionId);
  const summary = await customer.context.request.get(
    `${state.apiUrl}/commissions/${commissionId}/payments`,
  );
  expect((await summary.json()).financial.productionAllowed).toBe(true);
  return { state, customer, artist, manager, commissionId };
}

async function walkStages(page: Page) {
  await expect(page.getByTestId("production-stage").first()).toBeVisible({
    timeout: 30_000,
  });
  for (let guard = 0; guard < 12; guard += 1) {
    const upcoming = await page
      .locator('[data-testid="production-stage"][data-state="upcoming"]')
      .count();
    if (upcoming === 0) return;
    const completed = await page
      .locator('[data-testid="production-stage"][data-state="completed"]')
      .count();
    const form = page.locator('[data-testid="progress-form"]');
    await expect(form).toBeVisible();
    await form.locator("textarea").fill(`پیشرفت واقعی مرحله ${guard + 1}`);
    await form.locator('input[type="file"]').setInputFiles(pngPath);
    await form.locator('input[name="advance"]').check();
    await form.getByRole("button", { name: "ثبت پیشرفت" }).click();
    await expect(
      page.locator('[data-testid="production-stage"][data-state="completed"]'),
    ).toHaveCount(completed + 1, { timeout: 20_000 });
  }
  throw new Error("production stages did not finish");
}

test.beforeAll(async () => {
  writeFileSync(
    pngPath,
    await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: { r: 180, g: 90, b: 40 },
      },
    })
      .png()
      .toBuffer(),
  );
});

test.describe("@commission Phase 5 production browser", () => {
  test("scenario A and E: production through delivery, damage, and one capacity release", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const { state, customer, artist, manager, commissionId } = await bootstrap(
      browser,
      "ماگ آزمایشی برای تولید کامل",
    );
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.getByTestId("production-start").click();
    await expect(artist.page.getByTestId("production-timeline")).toBeVisible();
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.production.started",
    );
    await expect(
      artist.page.getByTestId("production-stage").first(),
    ).toHaveAttribute("data-state", "current");
    await shots(artist.page, testInfo, "production-timeline");
    // The locale screenshots exercise the canonical localized route directly.
    // The legacy, unprefixed route is already exercised by bootstrap above.
    const faWorkshop = `${state.storefrontUrl}/fa/workshop/${commissionId}`;
    const enWorkshop = `${state.storefrontUrl}/en/workshop/${commissionId}`;
    const enResponse = await artist.page.goto(enWorkshop, {
      waitUntil: "domcontentloaded",
    });
    expect(enResponse?.ok()).toBe(true);
    await expect(artist.page.locator("html")).toHaveAttribute("dir", "ltr");
    await shots(artist.page, testInfo, "production-timeline-ltr");
    const faResponse = await artist.page.goto(faWorkshop, {
      waitUntil: "domcontentloaded",
    });
    expect(faResponse?.ok()).toBe(true);
    await expect(artist.page.locator("html")).toHaveAttribute("dir", "rtl");

    const form = artist.page.locator('[data-testid="progress-form"]');
    await form.locator("textarea").fill("یادداشت داخلی کارگاه");
    await form.locator('input[name="visibility"]').check();
    await form.getByRole("button", { name: "ثبت پیشرفت" }).click();
    await expect(artist.page.getByText("یادداشت داخلی کارگاه")).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await expect(customer.page.getByText("یادداشت داخلی کارگاه")).toHaveCount(
      0,
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.production.progress",
    );
    await openCustomerTab(customer.page, "journey");
    const customerJourney = customer.page.getByTestId(
      "customer-journey-timeline",
    );
    await expect(customerJourney).toBeVisible();
    await expect(customerJourney.getByRole("listitem")).toHaveCount(8);
    await expect(
      customerJourney.locator('[aria-current="step"]'),
    ).toHaveAttribute("data-milestone", "production");
    await expect(customer.page.getByTestId("production-panel")).toBeVisible();

    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await walkStages(artist.page);
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.production.progress",
    );
    await shots(artist.page, testInfo, "production-stages");
    const quality = artist.page.locator('[data-testid="quality-control"]');
    await expect(quality).toBeVisible();
    await quality.locator("textarea").fill("اثر با توافق هم‌خوان است.");
    await quality.locator('input[type="file"]').setInputFiles(pngPath);
    await quality.getByRole("button", { name: "ثبت کنترل کیفیت" }).click();
    const reveal = artist.page.locator('[data-testid="artwork-reveal-action"]');
    await expect(reveal).toBeVisible({ timeout: 45_000 });
    await reveal.locator("textarea").fill("اثر نهایی آماده است.");
    await reveal.locator('input[type="file"]').setInputFiles(pngPath);
    await reveal.getByRole("button", { name: "رونمایی اثر" }).click();
    await expect(artist.page.getByTestId("artwork-reveal")).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("artwork-reveal")).toContainText(
      "اثر نهایی آماده است.",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.artwork.ready",
    );
    await openCustomerTab(customer.page, "journey");
    await shots(customer.page, testInfo, "artwork-reveal");

    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.getByTestId("request-settlement").click();
    await expect
      .poll(async () => {
        const payments = await customer.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/payments`,
        );
        return (await payments.json()).settlementRequested;
      })
      .toBe(true);
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.settlement.requested",
      "customer",
    );
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await shots(customer.page, testInfo, "final-settlement");
    await openCustomerTab(customer.page, "agreement");
    await customer.page.getByRole("button", { name: "پرداخت امن" }).click();
    await customer.page.waitForURL(
      new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    await customer.page.locator("#mock-pay").click();
    await expect(customer.page).toHaveURL(/payment=verified/);
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.settlement.verified",
      "customer",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.settlement.verified",
      "artist",
    );

    await ensureAddress(
      customer.page,
      state,
      "خیابان آزمایش ۱",
      "گیرنده آزمایش",
    );

    await customer.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "journey");
    await expect(
      customer.page.getByRole("button", { name: "تأیید نشانی" }),
    ).toBeEnabled({ timeout: 30_000 });
    await customer.page
      .getByTestId("address-select")
      .selectOption({ index: 0 });
    await openCustomerTab(customer.page, "journey");
    await customer.page.getByRole("button", { name: "تأیید نشانی" }).click();
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("shipment-address")).toContainText(
      "خیابان آزمایش ۱",
    );
    await shots(customer.page, testInfo, "address-confirmation");
    await sql(
      state.databaseUrl,
      `UPDATE "CustomerAddress" SET address='خیابان عوض‌شده' WHERE "userId"='e2e-customer'`,
    );
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("shipment-address")).toContainText(
      "خیابان آزمایش ۱",
    );
    await expect(
      customer.page.getByTestId("shipment-address"),
    ).not.toContainText("عوض‌شده");

    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.getByTestId("packaging-complete").click();
    await expect(artist.page.getByTestId("dispatch-form")).toBeVisible();
    await shots(artist.page, testInfo, "packaging");
    const dispatch = artist.page.locator('[data-testid="dispatch-form"]');
    await dispatch.locator('[name="trackingNumber"]').fill("12");
    await dispatch.locator('[name="carrierName"]').fill("پست");
    await dispatch.getByRole("button", { name: "ثبت ارسال" }).click();
    await expect(artist.page.getByTestId("production-error")).toBeVisible();
    await dispatch.locator('[name="trackingNumber"]').fill("RAD1234");
    await dispatch
      .locator('[name="trackingUrl"]')
      .fill("https://example.com/track/RAD1234");
    await dispatch.getByRole("button", { name: "ثبت ارسال" }).click();
    await expect(artist.page.getByTestId("shipment-tracking")).toContainText(
      "RAD1234",
    );
    await shots(artist.page, testInfo, "dispatch");
    const dispatched = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    const dispatchedBody = await dispatched.json();
    expect(dispatchedBody.lifecycle.phase).toBe("fulfillment");
    expect(dispatchedBody.lifecycle.shipmentStatus).toBe("dispatched");
    expect(dispatchedBody.lifecycle.phase).not.toBe("delivered");
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.dispatched",
      "customer",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.completed",
    );
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("shipment-tracking")).toContainText(
      "RAD1234",
    );
    await openCustomerTab(customer.page, "journey");
    await shots(customer.page, testInfo, "shipment-tracking");

    const receipt = await sql(
      state.databaseUrl,
      `SELECT "operationId", command FROM "CommissionCommandReceipt" WHERE "commissionId"=$1 AND command->>'type'='dispatch'`,
      [commissionId],
    );
    expect(receipt.rowCount).toBe(1);
    const stored = receipt.rows[0].command as {
      type: string;
      methodId: string;
      carrierName?: string;
      trackingNumber?: string;
      trackingUrl?: string;
    };
    const replay = await artist.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: receipt.rows[0].operationId,
          expectedRevision: 0,
          type: stored.type,
          data: {
            methodId: stored.methodId,
            carrierName: stored.carrierName,
            trackingNumber: stored.trackingNumber,
            trackingUrl: stored.trackingUrl,
          },
        },
      },
    );
    expect(replay.status(), await replay.text()).toBe(201);
    const revision = (
      await (
        await artist.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).json()
    ).revision;
    const secondDispatch = await artist.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: revision,
          type: "dispatch",
          data: {
            methodId: stored.methodId,
            carrierName: stored.carrierName,
            trackingNumber: stored.trackingNumber,
            trackingUrl: stored.trackingUrl,
          },
        },
      },
    );
    expect(secondDispatch.status()).toBe(409);

    const media = (await (
      await artist.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/production`,
      )
    ).json()) as { reveals?: Array<{ attachmentIds?: string[] }> };
    const attachmentId = media.reveals?.find(
      (item) => item.attachmentIds?.length,
    )?.attachmentIds?.[0];
    expect(attachmentId).toBeTruthy();
    const unassigned = await openAs(browser, "unassigned-artist");
    expect(
      (
        await unassigned.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(404);
    expect(
      (
        await unassigned.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production-attachments/${attachmentId}`,
        )
      ).status(),
    ).toBe(404);
    const unassignedWrite = await unassigned.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: revision,
          type: "dispatch",
          data: {
            methodId: stored.methodId,
            carrierName: stored.carrierName,
            trackingNumber: stored.trackingNumber,
            trackingUrl: stored.trackingUrl,
          },
        },
      },
    );
    expect(unassignedWrite.status()).toBe(403);
    await unassigned.page.goto(
      `${state.storefrontUrl}/workshop/${commissionId}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(unassigned.page.getByText("یادداشت داخلی کارگاه")).toHaveCount(
      0,
    );
    await expect(unassigned.page.getByTestId("dispatch-form")).toHaveCount(0);

    const commissionResponse = await manager.context.request.get(
      `${state.apiUrl}/admin/commissions/${commissionId}`,
    );
    expect(commissionResponse.status()).toBe(200);
    const commission = await commissionResponse.json();
    const reassigned = await manager.context.request.post(
      `${state.apiUrl}/admin/commissions/${commissionId}/commands`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: commission.lifecycle.revision,
          type: "assign",
          data: {
            artistId: "e2e-unassigned-artist",
            reason: { fa: "واگذاری آزمایشی", en: "Authorization check" },
          },
        },
      },
    );
    expect(reassigned.status(), await reassigned.text()).toBe(201);
    const reassignedBody = await reassigned.json();
    const nextRevision = Number(
      reassignedBody.lifecycle?.revision ?? reassignedBody.revision,
    );
    expect(Number.isFinite(nextRevision)).toBe(true);
    expect(
      (
        await artist.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(404);
    expect(
      (
        await artist.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production-attachments/${attachmentId}`,
        )
      ).status(),
    ).toBe(404);
    const formerWrite = await artist.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: nextRevision,
          type: "dispatch",
          data: {
            methodId: stored.methodId,
            carrierName: stored.carrierName,
            trackingNumber: stored.trackingNumber,
            trackingUrl: stored.trackingUrl,
          },
        },
      },
    );
    expect(formerWrite.status()).toBe(403);
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await expect(artist.page.getByText("یادداشت داخلی کارگاه")).toHaveCount(0);
    await expect(artist.page.getByTestId("dispatch-form")).toHaveCount(0);
    expect(
      (
        await unassigned.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(200);
    const stillOwner = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}/production`,
    );
    expect(stillOwner.status()).toBe(200);
    const ownerView = await stillOwner.json();
    expect(
      JSON.stringify(ownerView).includes("یادداشت داخلی کارگاه"),
    ).toBeFalsy();
    const restored = await manager.context.request.post(
      `${state.apiUrl}/admin/commissions/${commissionId}/commands`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: nextRevision,
          type: "assign",
          data: {
            artistId: "e2e-assigned-artist",
            reason: { fa: "بازگشت مسئول", en: "Restore assignee" },
          },
        },
      },
    );
    expect(restored.status(), await restored.text()).toBe(201);
    expect(
      (
        await unassigned.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(404);
    expect(
      (
        await artist.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(200);
    await customer.page.reload({ waitUntil: "domcontentloaded" });

    await openCustomerTab(customer.page, "journey");
    await customer.page.getByTestId("confirm-delivery").click();
    await expect
      .poll(async () => {
        const delivered = await customer.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}`,
        );
        return (await delivered.json()).lifecycle.shipmentStatus;
      })
      .toBe("delivered");
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.delivery.confirmed",
    );
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("damage-report")).toBeVisible();
    await shots(customer.page, testInfo, "delivery-confirmation");
    const damage = customer.page.locator('[data-testid="damage-report"]');
    await damage.locator("textarea").fill("لبه کار در حمل آسیب دیده است.");
    await damage.locator('input[type="file"]').setInputFiles(pngPath);
    await damage.getByRole("button", { name: "گزارش آسیب" }).click();
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("production-cases")).toContainText(
      "لبه کار در حمل آسیب دیده است.",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.damage.reported",
    );
    await openCustomerTab(customer.page, "journey");
    await shots(customer.page, testInfo, "damage-report");
    const blockedComplete = await manager.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: (
            await (
              await manager.context.request.get(
                `${state.apiUrl}/commissions/${commissionId}/production`,
              )
            ).json()
          ).revision,
          type: "complete_commission",
        },
      },
    );
    expect(blockedComplete.status()).toBe(409);

    await manager.page.goto(
      `${state.adminUrl}/commissions#commissions/${encodeURIComponent(commissionId)}`,
      { waitUntil: "domcontentloaded" },
    );
    await manager.page.getByRole("tab", { name: "تولید و ارسال" }).click();
    await expect(
      manager.page.getByTestId("admin-production-panel"),
    ).toBeVisible();
    await shots(manager.page, testInfo, "admin-production");
    await manager.page.locator("textarea").last().fill("آسیب بررسی شد.");
    await manager.page.getByTestId("resolve-case").click();
    await expect(manager.page.getByTestId("complete-commission")).toBeVisible();
    const activeBefore = await sql(
      state.databaseUrl,
      `SELECT count(*)::int AS count FROM "Commission" WHERE lifecycle->>'assignedArtistId'='e2e-assigned-artist' AND COALESCE(lifecycle->>'phase','') NOT IN ('delivered','declined','cancelled')`,
    );
    expect(Number(activeBefore.rows[0].count)).toBeGreaterThan(0);
    await manager.page.getByTestId("complete-commission").click();
    await expect(manager.page.getByText("completed")).toBeVisible();
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.completed",
      "customer",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.completed.artist",
    );
    const activeAfter = await sql(
      state.databaseUrl,
      `SELECT count(*)::int AS count FROM "Commission" WHERE id=$1 AND lifecycle->>'phase'='delivered'`,
      [commissionId],
    );
    expect(Number(activeAfter.rows[0].count)).toBe(1);
    const secondComplete = await manager.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: (
            await (
              await manager.context.request.get(
                `${state.apiUrl}/commissions/${commissionId}/production`,
              )
            ).json()
          ).revision,
          type: "complete_commission",
        },
      },
    );
    expect(secondComplete.status()).toBe(409);
    const stillDelivered = await sql(
      state.databaseUrl,
      `SELECT lifecycle->>'revision' AS revision FROM "Commission" WHERE id=$1`,
      [commissionId],
    );
    const revisionAfterReject = stillDelivered.rows[0].revision;
    const third = await manager.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: Number(revisionAfterReject),
          type: "complete_commission",
        },
      },
    );
    expect(third.status()).toBe(409);
    const unchanged = await sql(
      state.databaseUrl,
      `SELECT lifecycle->>'revision' AS revision FROM "Commission" WHERE id=$1`,
      [commissionId],
    );
    expect(unchanged.rows[0].revision).toBe(revisionAfterReject);

    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "journey");
    const feedback = customer.page.locator('[data-testid="feedback-form"]');
    await feedback.locator('[name="comment"]').fill("اثر همان توافق بود.");
    await feedback.getByRole("button", { name: "ثبت بازخورد" }).click();
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("customer-feedback")).toContainText(
      "اثر همان توافق بود.",
      { timeout: 30_000 },
    );
    // After navigation, the isolated Next server can take longer than the
    // normal action timeout to serve the first production request.
    const [revealResponse] = await Promise.all([
      customer.page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            `/backend/commissions/${commissionId}/production` &&
          response.request().method() === "GET",
        { timeout: 45_000 },
      ),
      customer.page.reload({ waitUntil: "domcontentloaded" }),
    ]);
    expect(revealResponse.ok(), await revealResponse.text()).toBe(true);
    const revealBody = (await revealResponse.json()) as {
      reveals?: unknown[];
    };
    expect(revealBody.reveals?.length ?? 0).toBeGreaterThan(0);
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("artwork-reveal")).toBeVisible();
    const completedJourney = customer.page.getByTestId(
      "customer-journey-timeline",
    );
    await expect(completedJourney).toBeVisible();
    await expect(completedJourney.getByRole("listitem")).toHaveCount(8);
    await expect(
      completedJourney.locator('[aria-current="step"]'),
    ).toHaveAttribute("data-milestone", "delivery");
    await shots(customer.page, testInfo, "completed-commission");
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=en`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(customer.page.locator("html")).toHaveAttribute("dir", "ltr");
    await shots(customer.page, testInfo, "completed-commission-ltr");

    const other = await openAs(browser, "other-customer");
    expect(
      (
        await other.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(404);
    await other.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
      {
        waitUntil: "domcontentloaded",
      },
    );
    await expect(other.page.getByTestId("shipment-address")).toHaveCount(0);

    const editor = await openAs(browser, "editor");
    expect(
      (
        await editor.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(404);
    const viewer = await openAs(browser, "viewer");
    expect(
      (
        await viewer.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).status(),
    ).toBe(404);
    const finance = await openAs(browser, "finance");
    const financeView = await finance.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}/production`,
    );
    expect(financeView.status()).toBe(200);
    expect(
      (
        await finance.context.request.post(
          `${state.apiUrl}/commissions/${commissionId}/production`,
          {
            data: {
              operationId: randomUUID(),
              expectedRevision: (await financeView.json()).revision,
              type: "complete_commission",
            },
          },
        )
      ).status(),
    ).toBe(403);

    await Promise.all(
      [customer, artist, manager, other, editor, viewer, finance].map(
        (session) => session.context.close(),
      ),
    );
  });

  test("scenario B: delay, rejected amendment, accepted revision, and immutable quote", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const { state, customer, artist, manager, commissionId } = await bootstrap(
      browser,
      "ماگ آزمایشی برای تغییر توافق",
    );
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.getByTestId("production-start").click();
    await expect(artist.page.getByTestId("production-timeline")).toBeVisible();
    const original = await artist.page.getByText("تاریخ").count();
    const delay = artist.page.locator('[data-testid="delay-form"]');
    await delay.locator('[name="reason"]').fill("خشک شدن طولانی‌تر شد");
    await delay.locator('[name="explanation"]').fill("تاریخ قبلی حفظ می‌شود.");
    const later = new Date(Date.now() + 40 * 86400000)
      .toISOString()
      .slice(0, 10);
    await delay.locator('[name="date"]').fill(later);
    await delay.getByRole("button", { name: "ثبت تأخیر" }).click();
    await expect(artist.page.getByText("خشک شدن طولانی‌تر شد")).toBeVisible();
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.delay.reported",
      "customer",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.delay.reported.manager",
    );
    await shots(artist.page, testInfo, "delay-report");
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "journey");
    await expect(
      customer.page
        .getByTestId("schedule-revision")
        .filter({ hasText: "تاریخ قبلی حفظ می‌شود." }),
    ).toBeVisible({ timeout: 30_000 });
    expect(original).toBeGreaterThanOrEqual(0);

    const amendment = artist.page.locator('[data-testid="amendment-form"]');
    await amendment.locator('[name="summary"]').fill("لعاب تیره‌تر");
    await amendment.locator('[name="amount"]').fill("12000");
    await amendment.getByRole("button", { name: "پیشنهاد تغییر" }).click();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("amendment-reject")).toBeEnabled();
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.amendment.requested",
      "customer",
    );
    await openCustomerTab(customer.page, "journey");
    await customer.page.getByTestId("amendment-reject").click();
    await expect(
      customer.page
        .getByTestId("amendment-record")
        .filter({ hasText: "rejected" }),
    ).toBeVisible({ timeout: 30_000 });
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page
      .locator('[data-testid="amendment-form"] [name="summary"]')
      .fill("لعاب میانه");
    await artist.page
      .locator('[data-testid="amendment-form"] [name="amount"]')
      .fill("11000");
    await artist.page
      .locator('[data-testid="amendment-form"]')
      .getByRole("button", { name: "پیشنهاد تغییر" })
      .click();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    const proposals = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}/production`,
    );
    const view = await proposals.json();
    const stale = view.amendments.find(
      (item: { status: string }) => item.status === "rejected",
    );
    const latest = view.amendments.find(
      (item: { status: string }) => item.status === "proposed",
    );
    const staleAccept = await customer.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: view.revision,
          type: "decide_amendment",
          data: { amendmentId: stale.id, decision: "accept" },
        },
      },
    );
    expect(staleAccept.status()).toBe(409);
    await openCustomerTab(customer.page, "journey");
    await customer.page.getByTestId("amendment-accept").click();
    await openCustomerTab(customer.page, "journey");
    await shots(customer.page, testInfo, "amendment-decision");
    const priced = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}/payments`,
    );
    const money = await priced.json();
    expect(money.financial.totalToman).toBe(10_000);
    expect(money.financial.outstandingToman).toBe(7_000);
    const snapshot = await sql(
      state.databaseUrl,
      `SELECT payload->'approvedSnapshot'->'quote'->>'priceToman' AS price FROM "Commission" WHERE id=$1`,
      [commissionId],
    );
    expect(snapshot.rows[0].price).toBe("10000");
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await expect(artist.page.getByTestId("progress-form")).toBeVisible();
    expect(latest.id).toBeTruthy();
    await Promise.all(
      [customer, artist, manager].map((session) => session.context.close()),
    );
  });

  test("scenario C: discrepancy blocks settlement until the manager remakes", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(360_000);
    const { state, customer, artist, manager, commissionId } = await bootstrap(
      browser,
      "ماگ آزمایشی برای مغایرت",
    );
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.getByTestId("production-start").click();
    await walkStages(artist.page);
    const beforeReveal = await (
      await artist.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/production`,
      )
    ).json();
    expect(
      (
        await artist.context.request.post(
          `${state.apiUrl}/commissions/${commissionId}/production`,
          {
            data: {
              operationId: randomUUID(),
              expectedRevision: beforeReveal.revision,
              type: "reveal_artwork",
              data: { description: "بدون تصویر", attachmentIds: [] },
            },
          },
        )
      ).status(),
    ).toBe(409);
    const quality = artist.page.locator('[data-testid="quality-control"]');
    await quality.locator("textarea").fill("کنترل کیفیت با عکس.");
    await quality.locator('input[type="file"]').setInputFiles(pngPath);
    await quality.getByRole("button", { name: "ثبت کنترل کیفیت" }).click();
    await expect(
      artist.page.locator('[data-testid="artwork-reveal-action"]'),
    ).toBeVisible({ timeout: 45_000 });
    const afterQuality = await (
      await artist.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/production`,
      )
    ).json();
    expect(
      (
        await artist.context.request.post(
          `${state.apiUrl}/commissions/${commissionId}/production`,
          {
            data: {
              operationId: randomUUID(),
              expectedRevision: afterQuality.revision,
              type: "reveal_artwork",
              data: { description: "بدون تصویر", attachmentIds: [] },
            },
          },
        )
      ).status(),
    ).toBe(400);
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    const reveal = artist.page.locator('[data-testid="artwork-reveal-action"]');
    await expect(reveal).toBeVisible();
    await reveal.locator("textarea").fill("رونمایی اول");
    await reveal.locator('input[type="file"]').setInputFiles(pngPath);
    await reveal.getByRole("button", { name: "رونمایی اثر" }).click();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "journey");
    const report = customer.page.locator('[data-testid="discrepancy-report"]');
    await report
      .locator("textarea")
      .fill("رنگ تیره‌تر از نمونه پذیرفته‌شده است.");
    await report.locator('input[type="file"]').setInputFiles(pngPath);
    await report.getByRole("button", { name: "گزارش مغایرت" }).click();
    await openCustomerTab(customer.page, "journey");
    await expect(customer.page.getByTestId("production-cases")).toContainText(
      "رنگ تیره‌تر از نمونه پذیرفته‌شده است.",
    );
    await shots(customer.page, testInfo, "dispute");
    const revision = (
      await (
        await artist.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}/production`,
        )
      ).json()
    ).revision;
    expect(
      (
        await artist.context.request.post(
          `${state.apiUrl}/commissions/${commissionId}/settlement/request`,
          {
            data: { operationId: randomUUID(), expectedRevision: revision },
          },
        )
      ).status(),
    ).toBe(409);
    const editor = await openAs(browser, "editor");
    const view = await (
      await manager.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/production`,
      )
    ).json();
    const openCase = view.cases.find(
      (item: { kind: string; status: string }) =>
        item.kind === "discrepancy" && item.status !== "resolved",
    );
    expect(
      (
        await editor.context.request.post(
          `${state.apiUrl}/commissions/${commissionId}/production`,
          {
            data: {
              operationId: randomUUID(),
              expectedRevision: view.revision,
              type: "manage_case",
              data: {
                caseId: openCase.id,
                action: "resolve",
                note: "مجاز نیست",
              },
            },
          },
        )
      ).status(),
    ).toBe(403);
    await manager.page.goto(
      `${state.adminUrl}/commissions#commissions/${encodeURIComponent(commissionId)}`,
      { waitUntil: "domcontentloaded" },
    );
    await manager.page.getByRole("tab", { name: "تولید و ارسال" }).click();
    await manager.page.locator("textarea").last().fill("ساخت دوباره مجاز است.");
    await manager.page.getByTestId("remake-case").click();
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await expect(artist.page.getByTestId("progress-form")).toBeVisible();
    await walkStages(artist.page);
    const again = artist.page.locator('[data-testid="quality-control"]');
    await again.locator("textarea").fill("کنترل کیفیت پس از ساخت دوباره.");
    await again.locator('input[type="file"]').setInputFiles(pngPath);
    await again.getByRole("button", { name: "ثبت کنترل کیفیت" }).click();
    const secondReveal = artist.page.locator(
      '[data-testid="artwork-reveal-action"]',
    );
    await secondReveal.locator("textarea").fill("اثر اصلاح‌شده");
    await secondReveal.locator('input[type="file"]').setInputFiles(pngPath);
    await secondReveal.getByRole("button", { name: "رونمایی اثر" }).click();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await expect(customer.page.getByText("اثر اصلاح‌شده")).toBeVisible();
    await expect(artist.page.getByTestId("request-settlement")).toBeVisible();
    await Promise.all(
      [customer, artist, manager, editor].map((session) =>
        session.context.close(),
      ),
    );
  });

  test("scenario D: studio handoff does not complete and reconciliation blocks dispatch", async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const { state, customer, artist, manager, commissionId } = await bootstrap(
      browser,
      "ماگ آزمایشی برای محافظ ارسال",
    );
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await artist.page.getByTestId("production-start").click();
    await walkStages(artist.page);
    const quality = artist.page.locator('[data-testid="quality-control"]');
    await quality.locator("textarea").fill("آماده تحویل در کارگاه.");
    await quality.locator('input[type="file"]').setInputFiles(pngPath);
    await quality.getByRole("button", { name: "ثبت کنترل کیفیت" }).click();
    const reveal = artist.page.locator('[data-testid="artwork-reveal-action"]');
    await expect(reveal).toBeVisible({ timeout: 45_000 });
    await reveal.locator("textarea").fill("تحویل در کارگاه");
    await reveal.locator('input[type="file"]').setInputFiles(pngPath);
    await reveal.getByRole("button", { name: "رونمایی اثر" }).click();
    const earlyPackage = await artist.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: (
            await (
              await artist.context.request.get(
                `${state.apiUrl}/commissions/${commissionId}/production`,
              )
            ).json()
          ).revision,
          type: "complete_packaging",
          data: { notes: "زود" },
        },
      },
    );
    expect(earlyPackage.status()).toBe(409);
    await artist.page.getByTestId("request-settlement").click();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await customer.page.getByRole("button", { name: "پرداخت امن" }).click();
    await customer.page.waitForURL(
      new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    await customer.page.locator("#mock-pay").click();
    await expect(customer.page).toHaveURL(/payment=verified/);
    await ensureAddress(customer.page, state, "کارگاه راد", "گیرنده کارگاه");
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
      {
        waitUntil: "domcontentloaded",
      },
    );
    await openCustomerTab(customer.page, "journey");
    await expect(
      customer.page.getByRole("button", { name: "تأیید نشانی" }),
    ).toBeEnabled({ timeout: 30_000 });
    await openCustomerTab(customer.page, "journey");
    await customer.page.getByRole("button", { name: "تأیید نشانی" }).click();
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await expect(artist.page.getByTestId("packaging-complete")).toBeVisible({
      timeout: 30_000,
    });
    await artist.page.getByTestId("packaging-complete").click();
    await expect(artist.page.getByTestId("dispatch-form")).toBeVisible({
      timeout: 30_000,
    });
    await customer.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: (
            await (
              await customer.context.request.get(
                `${state.apiUrl}/commissions/${commissionId}/production`,
              )
            ).json()
          ).revision,
          type: "open_case",
          data: {
            kind: "dispute",
            reason: "ارسال را نگه دارید",
            description: "قبل از ارسال باید اختلاف بسته شود.",
          },
        },
      },
    );
    const blockedDispatch = await artist.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: (
            await (
              await artist.context.request.get(
                `${state.apiUrl}/commissions/${commissionId}/production`,
              )
            ).json()
          ).revision,
          type: "dispatch",
          data: { methodId: "studio_handoff" },
        },
      },
    );
    expect(blockedDispatch.status()).toBe(409);
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    await expect(artist.page.getByTestId("dispatch-form")).toHaveCount(0);
    const caseView = await (
      await manager.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/production`,
      )
    ).json();
    const disputeCase = caseView.cases.find(
      (item: { kind: string; status: string }) =>
        item.kind === "dispute" && item.status !== "resolved",
    );
    await manager.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: caseView.revision,
          type: "manage_case",
          data: {
            caseId: disputeCase.id,
            action: "resolve",
            note: "ارسال مجاز است.",
          },
        },
      },
    );
    await artist.page.reload({ waitUntil: "domcontentloaded" });
    const handoff = artist.page.locator('[data-testid="dispatch-form"]');
    await expect(handoff).toBeVisible({ timeout: 30_000 });
    await handoff.locator('[name="methodId"]').selectOption("studio_handoff");
    await handoff.getByRole("button", { name: "ثبت ارسال" }).click();
    await expect
      .poll(async () => {
        const shipped = await customer.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}`,
        );
        return (await shipped.json()).lifecycle.shipmentStatus;
      })
      .toBe("dispatched");
    await expectNotification(
      state.databaseUrl,
      commissionId,
      "commission.handoff",
      "customer",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.dispatched",
    );
    await expectNoNotification(
      state.databaseUrl,
      commissionId,
      "commission.completed",
    );
    const shippedBody = await (
      await customer.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}`,
      )
    ).json();
    expect(shippedBody.lifecycle.phase).toBe("fulfillment");
    await Promise.all(
      [customer, artist, manager].map((session) => session.context.close()),
    );
  });
});
