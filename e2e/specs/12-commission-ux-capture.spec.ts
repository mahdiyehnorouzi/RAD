/**
 * Phase 7 design-discovery capture. Drives the disposable E2E stack and
 * writes full-page PNGs of the current commission UI. It does not change
 * product behavior. Overflow is recorded, not asserted, so a layout bug
 * still leaves the screenshot.
 */
import { createHmac, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import sharp from "sharp";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readRuntimeState, type E2eRuntimeState } from "../support/state";
import { openCustomerTab } from "../support/customer-tab";
import {
  acceptCommissionTerms,
  skipOptionalCommissionChoices,
} from "../support/flows";

const archive = path.resolve(
  process.cwd(),
  process.env.RAD_UX_CAPTURE_DIR ??
    "docs/engineering/commission-ux/screenshots",
);
const indexPath = process.env.RAD_UX_CAPTURE_DIR
  ? path.join(archive, "screenshot-manifest.jsonl")
  : path.join(
      process.cwd(),
      "docs/engineering/commission-ux/screenshot-manifest.jsonl",
    );
const pngPath = path.join(tmpdir(), "rad-phase7-capture.png");

type TestRole =
  | "customer"
  | "assigned-artist"
  | "unassigned-artist"
  | "manager"
  | "finance"
  | "viewer";

const identities: Record<
  TestRole,
  { id: string; role: string; adminRole?: string }
> = {
  customer: { id: "e2e-customer", role: "customer" },
  "assigned-artist": { id: "e2e-assigned-artist", role: "artist" },
  "unassigned-artist": { id: "e2e-unassigned-artist", role: "artist" },
  manager: { id: "e2e-manager", role: "admin", adminRole: "manager" },
  finance: { id: "e2e-finance", role: "admin", adminRole: "finance" },
  viewer: { id: "e2e-viewer", role: "admin", adminRole: "viewer" },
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

function retryNavigation(page: Page) {
  const goto = page.goto.bind(page);
  page.goto = (async (url: string, options?: Parameters<Page["goto"]>[1]) => {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await goto(url, options);
      } catch (error) {
        last = error;
        const message = String(error);
        if (!message.includes("ERR_ABORTED") && !message.includes("Timeout"))
          throw error;
      }
    }
    throw last;
  }) as Page["goto"];
}

async function openAs(browser: Browser, role: TestRole, viewport = 390) {
  const state = readRuntimeState();
  const context = await browser.newContext({
    viewport: { width: viewport, height: viewport < 700 ? 844 : 900 },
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
  const page = await context.newPage();
  retryNavigation(page);
  return { context, page, state };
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

function fileName(name: string, width: number) {
  if (width === 390) return `${name}-mobile-390.png`;
  if (width === 1440) return `${name}-desktop-1440.png`;
  return `${name}-width-${width}.png`;
}

async function save(
  page: Page,
  folder: "customer" | "admin" | "artist" | "design-system",
  name: string,
  widths: number[],
  lifecycle: string,
) {
  // Capture the active actor, not a background tab competing for rendering.
  await page.bringToFront();
  for (const width of widths) {
    await page.setViewportSize({
      width,
      height: width < 700 ? 844 : 900,
    });
    await page.waitForTimeout(200);
    const dir = path.join(archive, folder);
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, fileName(name, width));
    // Full-page PNG encoding is heavier than a normal UI action. Keep its
    // budget separate; still fail the test if a required image cannot be made.
    const started = Date.now();
    console.info(`[commission-capture] ${name} ${width}px started`);
    const capture = () =>
      page.screenshot({
        path: file,
        fullPage: true,
        animations: "disabled",
        timeout: 45_000,
      });
    try {
      await capture();
    } catch (error) {
      // A transient renderer timeout during a viewport change can interrupt
      // PNG capture even after fonts have loaded. Retry only that error once;
      // the required screenshot and all business-flow assertions must pass.
      if (!(error instanceof Error) || error.name !== "TimeoutError") {
        throw error;
      }
      console.warn(
        `[commission-capture] ${name} ${width}px timed out; retrying once`,
      );
      await page.bringToFront();
      await capture();
    }
    console.info(
      `[commission-capture] ${name} ${width}px saved in ${Date.now() - started}ms`,
    );
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      dir: document.documentElement.dir,
      title: document.title,
    }));
    appendFileSync(
      indexPath,
      `${JSON.stringify({
        file: path.relative(process.cwd(), file),
        lifecycle,
        url: page.url(),
        width,
        overflow: metrics.scrollWidth - metrics.innerWidth,
        dir: metrics.dir,
      })}\n`,
    );
  }
}

const both = [390, 1440];
const critical = [375, 390, 768, 1024, 1440];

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

const mixedColorNote = "آبی روشن‌تر در لبه‌ها";
const mixedColorPreset = "#3d6b9c";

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
  await save(
    page,
    "design-system",
    "storefront-studio-start",
    both,
    "registration-form",
  );
  await save(
    page,
    "customer",
    "customer-studio-start",
    both,
    "registration-form",
  );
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
  await save(
    page,
    "customer",
    "customer-studio-category",
    [390, 1440],
    "registration-form",
  );
  await expect(async () => {
    await page.getByRole("button", { name: "ماگ" }).click({ force: true });
    await expect(
      page.getByRole("heading", { name: "چه رنگی توی ذهنت هست؟" }),
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  // Preserve both a preset swatch and the customer's literal colour note.
  await page.getByRole("button", { name: "آبی لاجوردی", exact: true }).click();
  await page.getByRole("button", { name: "من رنگ خاصی مد نظرم هست" }).click();
  await page.getByLabel("رنگ دلخواه").fill(mixedColorNote);
  await skipOptionalCommissionChoices(page);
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
    await acceptCommissionTerms(page);
    await expect(submit).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await submit.click();
  const followLink = page
    .getByRole("status")
    .getByRole("link", { name: "پیگیری سفارش" });
  await expect(followLink).toBeVisible({ timeout: 30_000 });
  await save(
    page,
    "customer",
    "customer-registration-success",
    critical,
    "submitted",
  );
  const commissionId = (await followLink.getAttribute("href"))?.match(
    /\/making\/([^/?#]+)/,
  )?.[1];
  expect(commissionId).toBeTruthy();
  await followLink.click({ noWaitAfter: true });
  await expect(page).toHaveURL(/\/making\//, { timeout: 60_000 });
  return commissionId!;
}

const specFields = {
  category: "ماگ",
  concept: "ماگ آزمایشی برای بازبینی طراحی",
  dimensions: "ارتفاع ۱۰ سانتی‌متر",
  material: "سفال",
  colors: ["کرم"],
  finish: "مات",
  intendedUse: "نوشیدن چای",
  quantity: 1,
  specialRequirements: "دسته راحت",
  limitations: "بدون طلاکاری",
};

test.beforeAll(async () => {
  mkdirSync(path.dirname(indexPath), { recursive: true });
  writeFileSync(indexPath, "");
  writeFileSync(
    pngPath,
    await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 3,
        background: { r: 180, g: 90, b: 40 },
      },
    })
      .png()
      .toBuffer(),
  );
});

test("current commission journey screenshots", async ({ browser }) => {
  test.setTimeout(720_000);
  const state = readRuntimeState();
  await enableAutoAssign(state.databaseUrl);
  const customer = await openAs(browser, "customer", 390);
  const artist = await openAs(browser, "assigned-artist", 390);
  const manager = await openAs(browser, "manager", 1440);

  const commissionId = await registerCommission(
    customer.page,
    state,
    "ماگ دست‌ساز برای بازبینی تجربه سفارش اختصاصی",
  );
  const submittedBrief = await customer.context.request.get(
    `${state.apiUrl}/commissions/${commissionId}`,
  );
  expect(submittedBrief.status()).toBe(200);
  expect((await submittedBrief.json()).brief.colors).toEqual([
    mixedColorPreset,
    mixedColorNote,
  ]);
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    customer.page.getByText(mixedColorNote, { exact: true }),
  ).toBeVisible({ timeout: 30_000 });

  await save(
    customer.page,
    "customer",
    "customer-making-after-registration",
    critical,
    "submitted",
  );
  await customer.page.goto(`${state.storefrontUrl}/account/making?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await expect(customer.page.getByText(commissionId).first()).toBeVisible({
    timeout: 30_000,
  });
  await save(
    customer.page,
    "customer",
    "customer-making-list",
    critical,
    "submitted",
  );

  await customer.page.goto(
    `${state.storefrontUrl}/making/${commissionId}?lang=en`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(customer.page.locator("html")).toHaveAttribute("dir", "ltr");
  await save(
    customer.page,
    "customer",
    "customer-making-detail-ltr",
    [1440],
    "submitted",
  );
  await customer.page.goto(
    `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );

  await artist.page.goto(`${state.storefrontUrl}/workshop?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await expect(artist.page.getByText(commissionId).first()).toBeVisible({
    timeout: 30_000,
  });
  await save(artist.page, "artist", "artist-workshop", critical, "submitted");
  await artist.page.goto(
    `${state.storefrontUrl}/workshop/${commissionId}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await save(
    artist.page,
    "artist",
    "artist-commission-assigned",
    both,
    "submitted",
  );
  const unassigned = await openAs(browser, "unassigned-artist", 390);
  await unassigned.page.goto(
    `${state.storefrontUrl}/workshop/${commissionId}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await save(
    unassigned.page,
    "artist",
    "artist-commission-unassigned",
    both,
    "submitted-denied",
  );
  await unassigned.context.close();

  await manager.page.goto(`${state.adminUrl}/commissions`, {
    waitUntil: "domcontentloaded",
  });
  await expect(
    manager.page.getByRole("heading", { name: "سفارش اختصاصی" }).last(),
  ).toBeVisible();
  await save(
    manager.page,
    "admin",
    "admin-commission-list",
    critical,
    "submitted",
  );
  await save(
    manager.page,
    "design-system",
    "admin-commission-shell",
    [1440],
    "shell",
  );
  await manager.page.getByLabel("جست‌وجوی سفارش اختصاصی").fill(commissionId);
  await save(
    manager.page,
    "admin",
    "admin-commission-search",
    [390, 1440],
    "submitted",
  );
  await manager.page.getByLabel("صف عملیاتی سفارش اختصاصی").selectOption("all");
  await manager.page.goto(
    `${state.adminUrl}/commissions?opened=${Date.now()}#commissions/${encodeURIComponent(commissionId)}`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(manager.page.locator(".commission-detail")).toBeVisible();
  await manager.page.getByRole("tab", { name: "خلاصه", exact: true }).click();
  await expect(
    manager.page
      .locator(".commission-facts")
      .getByText(`${mixedColorPreset}، ${mixedColorNote}`, { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await save(
    manager.page,
    "admin",
    "admin-commission-summary",
    critical,
    "submitted",
  );
  const viewer = await openAs(browser, "viewer", 1440);
  await viewer.page.goto(manager.page.url(), { waitUntil: "domcontentloaded" });
  await save(
    viewer.page,
    "admin",
    "admin-commission-viewer",
    [1440],
    "submitted",
  );
  await viewer.context.close();

  await customer.page.goto(
    `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await openCustomerTab(customer.page, "conversation");
  const composer = customer.page
    .getByRole("tabpanel", { name: "گفتگو" })
    .locator("textarea")
    .last();
  await composer.fill("سلام، این ماگ برای استفاده روزانه است.");
  const fileInput = customer.page.locator('input[type="file"]').first();
  if (await fileInput.count()) await fileInput.setInputFiles(pngPath);
  await customer.page
    .getByRole("tabpanel", { name: "گفتگو" })
    .getByRole("button", { name: "چسباندن به این مرحله" })
    .click();
  await expect(
    customer.page
      .getByRole("tabpanel", { name: "گفتگو" })
      .getByText("سلام، این ماگ برای استفاده روزانه است."),
  ).toBeVisible();
  await save(
    customer.page,
    "customer",
    "customer-conversation",
    critical,
    "review",
  );

  const created = await customer.context.request.get(
    `${state.apiUrl}/commissions/${commissionId}`,
  );
  expect(created.status()).toBe(200);
  const started = await manager.context.request.post(
    `${state.apiUrl}/admin/commissions/${commissionId}/commands`,
    {
      data: {
        operationId: randomUUID(),
        expectedRevision: (await created.json()).lifecycle.revision,
        type: "start_review",
      },
    },
  );
  expect(started.status(), await started.text()).toBe(201);
  await artist.page.reload({ waitUntil: "domcontentloaded" });
  await artist.page
    .locator('.negotiation-form textarea[name="specification"]')
    .first()
    .fill(JSON.stringify(specFields));
  await artist.page
    .getByRole("button", { name: "ارسال برای بررسی مشتری" })
    .click();
  await expect(
    artist.page
      .getByRole("status")
      .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();
  await expect(async () => {
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(customer.page.getByText(/مشخصات نسخه 1/)).toBeVisible();
  }).toPass({ timeout: 30_000 });
  await save(
    customer.page,
    "customer",
    "customer-specification-review",
    both,
    "review",
  );
  const specificationDecision = customer.page
    .locator(".negotiation-actions")
    .first();
  await specificationDecision
    .locator('[name="reason"]')
    .fill("ابعاد دسته کمی بزرگ‌تر شود.");
  await specificationDecision
    .getByRole("button", { name: "درخواست اصلاح" })
    .click();
  await expect(
    customer.page
      .getByRole("status")
      .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();
  await save(
    customer.page,
    "customer",
    "customer-specification-revision",
    both,
    "review",
  );
  await artist.page.reload({ waitUntil: "domcontentloaded" });
  await artist.page
    .locator('.negotiation-form textarea[name="specification"]')
    .first()
    .fill(JSON.stringify({ ...specFields, finish: "نیمه‌مات" }));
  await artist.page
    .getByRole("button", { name: "ارسال برای بررسی مشتری" })
    .click();
  await expect(async () => {
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(
      customer.page.getByRole("button", { name: "پذیرش مشخصات" }),
    ).toBeVisible();
  }).toPass({ timeout: 30_000 });
  await openCustomerTab(customer.page, "agreement");
  await customer.page.getByRole("button", { name: "پذیرش مشخصات" }).click();
  await expect(
    customer.page
      .getByRole("status")
      .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();

  await artist.page.reload({ waitUntil: "domcontentloaded" });
  const quoteForm = artist.page.locator(".negotiation-form").last();
  await quoteForm.locator('[name="artworkAmount"]').fill("100000");
  await quoteForm.locator('[name="depositAmount"]').fill("40000");
  await quoteForm.locator('[name="shippingAmount"]').fill("0");
  await quoteForm.locator('[name="productionDays"]').fill("21");
  await quoteForm.locator('[name="deliveryWindow"]').fill("سه هفته");
  await quoteForm
    .locator('[name="validUntil"]')
    .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  await quoteForm.getByRole("button", { name: "ارسال پیشنهاد" }).click();
  await expect(artist.page.getByText(/پیشنهاد نسخه 1/)).toBeVisible();
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "agreement");
  await save(customer.page, "customer", "customer-quote-review", both, "quote");
  const quoteDecision = customer.page.locator(".negotiation-actions").last();
  await quoteDecision
    .locator('[name="reason"]')
    .fill("بازه تحویل به پنج هفته تغییر کند.");
  await quoteDecision
    .getByRole("button", { name: "درخواست پیشنهاد تازه" })
    .click();
  await expect(
    customer.page
      .getByRole("status")
      .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
  ).toBeVisible();
  await save(
    customer.page,
    "customer",
    "customer-quote-negotiation",
    both,
    "quote",
  );
  await artist.page.reload({ waitUntil: "domcontentloaded" });
  const quoteAgain = artist.page.locator(".negotiation-form").last();
  await quoteAgain.locator('[name="artworkAmount"]').fill("100000");
  await quoteAgain.locator('[name="depositAmount"]').fill("40000");
  await quoteAgain.locator('[name="shippingAmount"]').fill("0");
  await quoteAgain.locator('[name="productionDays"]').fill("21");
  await quoteAgain.locator('[name="deliveryWindow"]').fill("سه هفته");
  await quoteAgain
    .locator('[name="validUntil"]')
    .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
  await quoteAgain.getByRole("button", { name: "ارسال پیشنهاد" }).click();
  await expect(async () => {
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(
      customer.page.getByRole("button", { name: "پذیرش توافق" }),
    ).toBeVisible();
  }).toPass({ timeout: 30_000 });
  await save(
    customer.page,
    "customer",
    "customer-quote-acceptance",
    both,
    "quote",
  );
  await customer.page.getByRole("button", { name: "پذیرش توافق" }).click();
  await expect(customer.page.locator(".commission-payment-panel")).toBeVisible({
    timeout: 30_000,
  });
  await save(
    customer.page,
    "customer",
    "customer-awaiting-deposit",
    critical,
    "deposit",
  );

  await openCustomerTab(customer.page, "agreement");
  await customer.page.getByRole("button", { name: "پرداخت امن" }).click();
  await customer.page.waitForURL(
    new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await save(
    customer.page,
    "customer",
    "customer-online-payment",
    both,
    "deposit",
  );
  await customer.page.locator("#mock-pay").click();
  await expect(customer.page).toHaveURL(
    new RegExp(`/making/${commissionId}.*payment=verified`),
  );
  await save(
    customer.page,
    "customer",
    "customer-deposit-verified",
    both,
    "deposit",
  );

  await artist.page.reload({ waitUntil: "domcontentloaded" });
  await artist.page.getByTestId("production-start").click();
  await expect(artist.page.getByTestId("production-timeline")).toBeVisible();
  await save(
    artist.page,
    "artist",
    "artist-production-timeline",
    critical,
    "making",
  );
  const progress = artist.page.locator('[data-testid="progress-form"]');
  await progress.locator("textarea").fill("بدنه ماگ شکل گرفت.");
  await progress.locator('input[type="file"]').setInputFiles(pngPath);
  await save(artist.page, "artist", "artist-progress-upload", both, "making");
  await progress.locator('input[name="advance"]').check();
  await progress.getByRole("button", { name: "ثبت پیشرفت" }).click();
  await customer.page.goto(
    `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await openCustomerTab(customer.page, "journey");
  await expect(
    customer.page
      .getByTestId("production-panel")
      .getByText("بدنه ماگ شکل گرفت."),
  ).toBeVisible({
    timeout: 30_000,
  });
  await save(
    customer.page,
    "customer",
    "customer-making-production",
    critical,
    "making",
  );

  const delay = artist.page.locator('[data-testid="delay-form"]');
  await delay.locator('[name="reason"]').fill("خشک شدن طولانی‌تر شد");
  await delay.locator('[name="explanation"]').fill("تاریخ قبلی حفظ می‌شود.");
  await delay
    .locator('[name="date"]')
    .fill(new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10));
  await delay.getByRole("button", { name: "ثبت تأخیر" }).click();
  await expect(artist.page.getByText("خشک شدن طولانی‌تر شد")).toBeVisible();
  await save(artist.page, "artist", "artist-delay", both, "making");
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await save(
    customer.page,
    "customer",
    "customer-production-delay",
    both,
    "making",
  );

  const amendment = artist.page.locator('[data-testid="amendment-form"]');
  await amendment.locator('[name="summary"]').fill("لعاب میانه");
  await amendment.locator('[name="amount"]').fill("12000");
  await amendment.getByRole("button", { name: "پیشنهاد تغییر" }).click();
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "journey");
  await expect(customer.page.getByTestId("amendment-accept")).toBeVisible({
    timeout: 30_000,
  });
  await save(customer.page, "customer", "customer-amendment", both, "making");
  // Clicking initiates a command, not a completed amendment. Let the actual
  // browser POST finish before checking the persisted state through the API.
  const [amendmentAccepted] = await Promise.all([
    customer.page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/backend/commissions/${commissionId}/production` &&
        response.request().method() === "POST",
      { timeout: 45_000 },
    ),
    customer.page.getByTestId("amendment-accept").click(),
  ]);
  expect(amendmentAccepted.status(), await amendmentAccepted.text()).toBe(201);
  await expect
    .poll(async () => {
      const view = await artist.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/production`,
      );
      const body = await view.json();
      return (body.amendments ?? [])
        .map((item: { status: string }) => item.status)
        .join(",");
    })
    .toContain("accepted");
  await artist.page.reload({ waitUntil: "domcontentloaded" });
  await expect(artist.page.getByTestId("production-timeline")).toBeVisible({
    timeout: 30_000,
  });

  for (let guard = 0; guard < 12; guard += 1) {
    const upcoming = await artist.page
      .locator('[data-testid="production-stage"][data-state="upcoming"]')
      .count();
    if (upcoming === 0) break;
    const completed = await artist.page
      .locator('[data-testid="production-stage"][data-state="completed"]')
      .count();
    const form = artist.page.locator('[data-testid="progress-form"]');
    await form.locator("textarea").fill(`پیشرفت مرحله ${guard + 2}`);
    await form.locator('input[type="file"]').setInputFiles(pngPath);
    await form.locator('input[name="advance"]').check();
    await form.getByRole("button", { name: "ثبت پیشرفت" }).click();
    await expect(async () => {
      const error = artist.page.getByTestId("production-error");
      if (await error.isVisible()) {
        throw new Error(await error.innerText());
      }
      await expect(
        artist.page.locator(
          '[data-testid="production-stage"][data-state="completed"]',
        ),
      ).toHaveCount(completed + 1, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
  }
  const quality = artist.page.locator('[data-testid="quality-control"]');
  await expect(quality).toBeVisible({ timeout: 30_000 });
  await quality.locator("textarea").fill("کنترل کیفیت نهایی انجام شد.");
  await quality.locator('input[type="file"]').setInputFiles(pngPath);
  await quality.getByRole("button", { name: "ثبت کنترل کیفیت" }).click();
  await save(artist.page, "artist", "artist-quality", both, "making");
  const reveal = artist.page.locator('[data-testid="artwork-reveal-action"]');
  await expect(reveal).toBeVisible({ timeout: 45_000 });
  await reveal.locator("textarea").fill("اثر نهایی آماده است.");
  await reveal.locator('input[type="file"]').setInputFiles(pngPath);
  await reveal.getByRole("button", { name: "رونمایی اثر" }).click();
  await expect(artist.page.getByTestId("request-settlement")).toBeVisible({
    timeout: 30_000,
  });
  await save(artist.page, "artist", "artist-reveal", both, "balance");
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "journey");
  await save(
    customer.page,
    "customer",
    "customer-artwork-reveal",
    critical,
    "balance",
  );
  await artist.page.getByTestId("request-settlement").click();
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await save(
    customer.page,
    "customer",
    "customer-final-settlement",
    both,
    "balance",
  );
  await openCustomerTab(customer.page, "agreement");
  await customer.page.getByRole("button", { name: "پرداخت امن" }).click();
  await customer.page.waitForURL(
    new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await customer.page.locator("#mock-pay").click();
  await expect(customer.page).toHaveURL(/payment=verified/);

  await customer.page.goto(`${state.storefrontUrl}/account/addresses?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await customer.page.getByRole("button", { name: "نشانی تازه" }).click();
  await customer.page.locator("#address-recipient").fill("گیرنده آزمایش");
  await customer.page.locator("#address-phone").fill("09120000000");
  await customer.page.locator("#address-province").selectOption({ index: 1 });
  const city = customer.page.locator("#address-city");
  await expect
    .poll(async () => city.locator("option").count())
    .toBeGreaterThan(1);
  await city.selectOption({ index: 1 });
  await customer.page.locator("#address-line").fill("خیابان آزمایش ۱");
  await customer.page.locator("#address-postal").fill("1234567890");
  const addressSaved = customer.page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/backend/account/addresses" &&
      response.request().method() === "POST",
  );
  await customer.page.getByRole("button", { name: "ذخیره نشانی" }).click();
  const savedAddress = await addressSaved;
  expect(savedAddress.ok(), await savedAddress.text()).toBe(true);
  await customer.page.goto(
    `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await openCustomerTab(customer.page, "journey");
  await expect(
    customer.page.getByRole("button", { name: "تأیید نشانی" }),
  ).toBeEnabled({
    timeout: 30_000,
  });
  await customer.page.getByTestId("address-select").selectOption({
    label: await customer.page
      .getByTestId("address-select")
      .locator("option")
      .filter({ hasText: "خیابان آزمایش ۱" })
      .innerText(),
  });
  await save(
    customer.page,
    "customer",
    "customer-address-confirmation",
    both,
    "fulfillment",
  );
  await customer.page.getByRole("button", { name: "تأیید نشانی" }).click();
  await expect(customer.page.getByTestId("shipment-address")).toContainText(
    "خیابان آزمایش ۱",
  );

  await artist.page.reload({ waitUntil: "domcontentloaded" });
  await artist.page.getByTestId("packaging-complete").click();
  await expect(artist.page.getByTestId("dispatch-form")).toBeVisible();
  await save(artist.page, "artist", "artist-packaging", both, "fulfillment");
  const dispatch = artist.page.locator('[data-testid="dispatch-form"]');
  await dispatch.locator('[name="trackingNumber"]').fill("RAD1234");
  await dispatch.locator('[name="carrierName"]').fill("پست");
  await dispatch
    .locator('[name="trackingUrl"]')
    .fill("https://example.com/track/RAD1234");
  await dispatch.getByRole("button", { name: "ثبت ارسال" }).click();
  await expect(artist.page.getByTestId("shipment-tracking")).toContainText(
    "RAD1234",
  );
  await save(artist.page, "artist", "artist-shipment", both, "fulfillment");
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "journey");
  await save(
    customer.page,
    "customer",
    "customer-shipment-tracking",
    both,
    "fulfillment",
  );
  await customer.page.getByTestId("confirm-delivery").click();
  await expect(customer.page.getByTestId("damage-report")).toBeVisible({
    timeout: 30_000,
  });
  await save(
    customer.page,
    "customer",
    "customer-delivery-confirmation",
    both,
    "delivered",
  );
  const damage = customer.page.locator('[data-testid="damage-report"]');
  await damage.locator("textarea").fill("لبه کار در حمل آسیب دیده است.");
  await damage.locator('input[type="file"]').setInputFiles(pngPath);
  await damage.getByRole("button", { name: "گزارش آسیب" }).click();
  await expect(customer.page.getByTestId("production-cases")).toContainText(
    "لبه کار در حمل آسیب دیده است.",
  );
  await save(
    customer.page,
    "customer",
    "customer-damage-report",
    both,
    "delivered",
  );

  await customer.page.goto(
    `${state.storefrontUrl}/account/notifications?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await save(
    customer.page,
    "customer",
    "customer-notifications",
    critical,
    "notifications",
  );

  await manager.page.goto(
    `${state.adminUrl}/commissions?opened=${Date.now()}#commissions/${encodeURIComponent(commissionId)}`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(manager.page.locator(".commission-detail")).toBeVisible();
  for (const [tab, name] of [
    ["پیام‌ها", "admin-commission-messages"],
    ["مشخصات و پیشنهاد", "admin-commission-agreement"],
    ["تاریخچه مراحل", "admin-commission-history"],
    ["تولید و ارسال", "admin-commission-production"],
    ["اعلان‌ها", "admin-commission-notifications"],
  ] as const) {
    const control = manager.page.getByRole("tab", { name: tab });
    if (await control.count()) {
      await control.click();
      await save(manager.page, "admin", name, both, "delivered");
    }
  }
  await manager.page
    .getByLabel("صف عملیاتی سفارش اختصاصی")
    .selectOption("delivery_issue");
  await save(
    manager.page,
    "admin",
    "admin-commission-queue-delivery",
    [1440],
    "delivered",
  );

  await artist.page.goto(`${state.storefrontUrl}/workshop?lang=en`, {
    waitUntil: "domcontentloaded",
  });
  await save(artist.page, "artist", "artist-workshop-ltr", [1440], "delivered");

  await Promise.all(
    [customer, artist, manager].map((session) => session.context.close()),
  );
});

test("card-to-card receipt screenshots", async ({ browser }) => {
  test.setTimeout(180_000);
  const state = readRuntimeState();
  const customer = await openAs(browser, "customer", 390);
  const finance = await openAs(browser, "finance", 1440);
  const created = await customer.context.request.post(
    `${state.apiUrl}/commissions`,
    {
      data: {
        operationId: randomUUID(),
        customerName: "E2E Customer",
        title: { fa: "رسید کارت به کارت", en: "Card receipt" },
        brief: {
          concept: "رسید کارت به کارت",
          dimensions: "۱۰ سانتی‌متر",
          material: "سفال",
          intendedUse: "آزمایش",
          budget: "آزمایشی",
          permission: "پیشنهاد تغییر مجاز است",
          category: "ظروف",
        },
        acceptedPolicies: {
          custom: "2026-11-09",
          terms: "2026-11-09",
          privacy: "2026-09-27",
        },
      },
    },
  );
  expect(created.status(), await created.text()).toBe(201);
  const commission = await created.json();
  const client = new Client({ connectionString: state.databaseUrl });
  await client.connect();
  try {
    const row = await client.query<{
      lifecycle: Record<string, unknown>;
      payload: Record<string, unknown>;
    }>('SELECT lifecycle, payload FROM "Commission" WHERE id = $1', [
      commission.id,
    ]);
    const current = row.rows[0];
    await client.query("BEGIN");
    await client.query("SET LOCAL rad.commission_lifecycle_writer = 'v2'");
    await client.query(
      'UPDATE "Commission" SET lifecycle = $2::jsonb, payload = $3::jsonb WHERE id = $1',
      [
        commission.id,
        JSON.stringify({
          ...current.lifecycle,
          phase: "deposit",
          specificationRevision: 1,
          acceptedSpecificationRevision: 1,
          quoteRevision: 1,
          acceptedQuoteRevision: 1,
          depositStatus: "pending",
          balanceStatus: "pending",
          blocked: false,
          reconciliation: [],
          revision: 1,
        }),
        JSON.stringify({
          ...current.payload,
          stage: "approval_deposit",
          nextActor: "customer",
          approvedSnapshot: {
            approvedAt: Date.now(),
            brief: current.payload.brief ?? {},
            quote: {
              specification: { fa: "سفارش آزمایشی", en: "Test commission" },
              artistName: "هنرمند آزمایشی",
              priceToman: 10000,
              priceUsd: 1,
              depositToman: 4000,
              depositUsd: 0.4,
              completionWindow: { fa: "چهار هفته", en: "Four weeks" },
              includedRevisions: 1,
              cancellationRules: { fa: "طبق توافق", en: "As agreed" },
              createdAt: Date.now(),
              quoteRevision: 1,
            },
          },
        }),
      ],
    );
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
  await customer.page.goto(
    `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await openCustomerTab(customer.page, "agreement");
  const panel = customer.page.locator(".commission-payment-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("radio", { name: "کارت به کارت و ارسال رسید" }).check();
  await panel.getByRole("button", { name: "نمایش اطلاعات کارت" }).click();
  await expect(panel.getByText("6037-9912-3456-7890")).toBeVisible();
  await save(
    customer.page,
    "customer",
    "customer-card-to-card",
    critical,
    "deposit",
  );
  await panel.getByLabel("مبلغ انتقال‌یافته (تومان)").fill("4000");
  await panel
    .getByLabel("شناسه پیگیری بانکی")
    .fill(`E2E${randomUUID().replaceAll("-", "")}`);
  await panel.getByLabel("تاریخ انتقال").fill("2026-12-07");
  await panel.getByLabel("تصویر یا PDF رسید").setInputFiles({
    name: "unique-receipt.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 3,
        background: { r: 43, g: 127, b: 219 },
      },
    })
      .png()
      .toBuffer(),
  });
  await save(
    customer.page,
    "customer",
    "customer-receipt-upload",
    both,
    "deposit",
  );
  const receiptResponse = customer.page.waitForResponse(
    (response) =>
      response.url().endsWith("/payment-evidence") &&
      response.request().method() === "POST",
  );
  await panel.getByRole("button", { name: "ارسال برای بررسی مالی" }).click();
  const submittedReceipt = await receiptResponse;
  expect(submittedReceipt.status(), await submittedReceipt.text()).toBe(201);
  await expect(panel.getByText("در انتظار بررسی").first()).toBeVisible();
  await save(
    customer.page,
    "customer",
    "customer-receipt-under-review",
    both,
    "deposit",
  );

  await finance.page.goto(
    `${state.adminUrl}/commissions?opened=${Date.now()}#commissions/${encodeURIComponent(commission.id)}`,
    { waitUntil: "domcontentloaded" },
  );
  await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
  await save(finance.page, "admin", "admin-receipt-review", both, "deposit");
  const reviewRegion = finance.page.getByRole("region", {
    name: "بررسی رسید پرداخت",
  });
  const evidenceId = (
    await (
      await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}/payments`,
      )
    ).json()
  ).receipts[0].id as string;
  await reviewRegion
    .locator(`#receipt-reason-${evidenceId}`)
    .fill("رسید آزمایشی نیاز به تصویر خواناتر دارد.");
  await reviewRegion.getByRole("button", { name: "رد رسید" }).click();
  await finance.page.getByRole("button", { name: "ثبت رد رسید" }).click();
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await save(
    customer.page,
    "customer",
    "customer-receipt-rejected",
    both,
    "deposit",
  );
  await save(
    finance.page,
    "admin",
    "admin-receipt-rejected",
    [1440],
    "deposit",
  );

  await customer.context.close();
  await finance.context.close();
});
