import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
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
import { readRuntimeState } from "../support/state";
import { openCustomerTab } from "../support/customer-tab";
import {
  acceptCommissionTerms,
  skipOptionalCommissionChoices,
} from "../support/flows";
import { gotoReady, reloadReady } from "../support/goto-ready";
import {
  expectNoNotification,
  expectNotification,
  notificationTemplates,
} from "../support/commission-notifications";

const widths = [375, 390, 768, 1024, 1280, 1440];
async function tinyPng(color: { r: number; g: number; b: number }) {
  const image = await sharp({
    create: { width: 1, height: 1, channels: 3, background: color },
  })
    .png()
    .toBuffer();
  return `data:image/png;base64,${image.toString("base64")}`;
}

type TestRole =
  | "customer"
  | "other-customer"
  | "assigned-artist"
  | "unassigned-artist"
  | "manager"
  | "editor"
  | "viewer"
  | "finance"
  | "member-owner";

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
  "member-owner": { id: "e2e-member-owner", role: "admin", adminRole: "owner" },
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
      sameSite: "Lax",
    })),
  );
  return { context, page: await context.newPage(), state };
}

async function shot(
  page: Page,
  testInfo: TestInfo,
  label: string,
  width: number,
  direction: "rtl" | "ltr" = "rtl",
) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(150);
  const dir = testInfo.outputPath("commission-screenshots");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${label}-${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(`${label}-${width}px`, {
    path: file,
    contentType: "image/png",
  });
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    direction: document.documentElement.dir,
    overflowing: Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .map((element) => ({
        selector: `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.trim().replaceAll(/\s+/g, ".")}` : ""}`,
        left: Math.round(element.getBoundingClientRect().left),
        right: Math.round(element.getBoundingClientRect().right),
        width: Math.round(element.getBoundingClientRect().width),
      }))
      .filter(
        (element) =>
          element.left < -2 ||
          element.right > document.documentElement.clientWidth + 2,
      )
      .sort(
        (a, b) =>
          Math.max(Math.abs(b.left), Math.abs(b.right - 375)) -
          Math.max(Math.abs(a.left), Math.abs(a.right - 375)),
      )
      .slice(0, 6),
    roots: ["html", "body", "header", "nav.route-trail", "main", "footer"].map(
      (selector) => {
        const element = document.querySelector<HTMLElement>(selector);
        if (!element) return { selector, missing: true };
        const rect = element.getBoundingClientRect();
        return {
          selector,
          width: Math.round(rect.width),
          right: Math.round(rect.right),
          scrollWidth: element.scrollWidth,
          minWidth: getComputedStyle(element).minWidth,
        };
      },
    ),
  }));
  expect(metrics.direction).toBe(direction);
  expect(
    metrics.document,
    JSON.stringify({ overflowing: metrics.overflowing, roots: metrics.roots }),
  ).toBeLessThanOrEqual(metrics.viewport + 1);
}

async function createOrderByApi(
  context: Awaited<ReturnType<typeof openAs>>["context"],
  apiUrl: string,
  concept: string,
) {
  const response = await context.request.post(`${apiUrl}/commissions`, {
    data: {
      operationId: crypto.randomUUID(),
      customerName: "E2E Customer",
      title: { fa: concept, en: concept },
      brief: {
        concept,
        dimensions: "یک اندازه آزمایشی",
        material: "سفال",
        intendedUse: "آزمایش محلی",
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
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<{
    id: string;
    lifecycle: {
      revision: number;
      assignedArtistId: string | null;
      blocked: boolean;
    };
  }>;
}

async function prepareReceiptQuote(databaseUrl: string, id: string) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const row = await client.query<{
      lifecycle: Record<string, unknown>;
      payload: Record<string, unknown>;
    }>('SELECT lifecycle, payload FROM "Commission" WHERE id = $1', [id]);
    const current = row.rows[0];
    if (!current) throw new Error(`E2E commission ${id} is missing`);
    const lifecycle = {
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
    };
    const payload = {
      ...current.payload,
      stage: "approval_deposit",
      nextActor: "customer",
      approvedSnapshot: {
        approvedAt: Date.now(),
        brief: current.payload.brief ?? {},
        quote: {
          specification: {
            fa: "سفارش آزمایشی تکمیل‌شده",
            en: "Complete test commission specification",
          },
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
    };
    await client.query("BEGIN");
    await client.query("SET LOCAL rad.commission_lifecycle_writer = 'v2'");
    await client.query(
      'UPDATE "Commission" SET lifecycle = $2::jsonb, payload = $3::jsonb WHERE id = $1',
      [id, JSON.stringify(lifecycle), JSON.stringify(payload)],
    );
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
}

async function prepareSettlementReady(databaseUrl: string, id: string) {
  await prepareReceiptQuote(databaseUrl, id);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const row = await client.query<{ lifecycle: Record<string, unknown> }>(
      'SELECT lifecycle FROM "Commission" WHERE id = $1',
      [id],
    );
    const lifecycle = {
      ...row.rows[0]?.lifecycle,
      phase: "balance",
      depositStatus: "verified",
      balanceStatus: "pending",
      revision: 2,
      // This helper stands in for a commission accepted before the production
      // contract. New registrations are "required" and cannot use this path.
      productionContract: "legacy",
    };
    await client.query("BEGIN");
    await client.query("SET LOCAL rad.commission_lifecycle_writer = 'v2'");
    await client.query(
      `UPDATE "Commission" SET lifecycle = $2::jsonb, payload = jsonb_set(payload, '{stage}', '"reveal"') WHERE id = $1`,
      [id, JSON.stringify(lifecycle)],
    );
    await client.query(
      `INSERT INTO "CommissionFinancialEvent"
        ("commissionId", "eventType", "kind", "amountToman", "idempotencyKey", "providerReference", "actorKey", "details")
       VALUES ($1, 'payment_verified', 'deposit', 4000, $2, $3, 'user:e2e-customer', '{}'::jsonb)`,
      [id, `e2e-settlement-deposit:${id}`, `e2e-settlement-ref:${id}`],
    );
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
}

async function seedVerifiedDeposit(databaseUrl: string, id: string) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query(
      `INSERT INTO "CommissionFinancialEvent"
        ("commissionId", "eventType", "kind", "amountToman", "idempotencyKey", "providerReference", "actorKey", "details")
       VALUES ($1, 'payment_verified', 'deposit', 4000, $2, $3, 'user:e2e-finance', '{}'::jsonb)`,
      [id, `e2e-late-deposit:${id}`, `e2e-late-ref:${id}`],
    );
  } finally {
    await client.end();
  }
}

async function seedUncertainGatewayAttempt(
  databaseUrl: string,
  commissionId: string,
) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const attemptId = randomUUID();
    await client.query(
      `INSERT INTO "CommissionPaymentAttempt"
        ("id", "commissionId", "customerKey", "operationId", "requestHash", "kind", "method", "amountToman", "quoteRevision", "status", "authority", "providerReference", "providerEvidence", "failureCode")
       VALUES ($1,$2,'user:e2e-customer',$3,'e2e-uncertain','deposit','zarinpal',4000,1,'verification_pending',$4,NULL,$5::jsonb,'provider_verification_uncertain')`,
      [
        attemptId,
        commissionId,
        randomUUID(),
        `AUTH-${attemptId}`,
        JSON.stringify({ verificationUncertain: true }),
      ],
    );
    return attemptId;
  } finally {
    await client.end();
  }
}

async function submitReceipt(
  context: Awaited<ReturnType<typeof openAs>>["context"],
  apiUrl: string,
  id: string,
  operationId: string,
) {
  const color = {
    r: Number.parseInt(operationId.replaceAll("-", "").slice(0, 2), 16),
    g: Number.parseInt(operationId.replaceAll("-", "").slice(2, 4), 16),
    b: Number.parseInt(operationId.replaceAll("-", "").slice(4, 6), 16),
  };
  return context.request.post(`${apiUrl}/commissions/${id}/payment-evidence`, {
    data: {
      operationId,
      expectedRevision: 1,
      kind: "deposit",
      receiptImage: await tinyPng(color),
    },
  });
}

async function openAdminCommission(page: Page, adminUrl: string, id: string) {
  // A second visit to the identical hash does not reload the document, so the
  // admin keeps the commission it loaded before later negotiation writes.
  await page.goto(
    `${adminUrl}/commissions?opened=${Date.now()}#commissions/${encodeURIComponent(id)}`,
    {
      waitUntil: "domcontentloaded",
    },
  );
  await expect(
    page.getByRole("heading", { name: "سفارش اختصاصی" }).last(),
  ).toBeVisible();
  await expect(page.locator(".commission-detail")).toBeVisible();
}

test.describe("@commission targeted Storefront and Admin browser QA", () => {
  test("customer registration, ownership, assignment, artist access, and persistent messages", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer", 390);
    const errors: string[] = [];
    customer.page.on("pageerror", (error) => errors.push(error.message));
    const sessionReady = customer.page.waitForResponse(
      (response) =>
        response.url().includes("/backend/session") && response.ok(),
    );
    // Exercise the public localized URL. `/fa/...` is the internal rewrite
    // target; navigating to it directly bypasses the locale proxy behavior
    // used by links in the real storefront.
    await customer.page.goto(`${state.storefrontUrl}/studio/start?lang=fa`, {
      waitUntil: "domcontentloaded",
    });
    const session = await sessionReady;
    expect((await session.json()).user.id).toBe("e2e-customer");
    const idea = customer.page.getByPlaceholder("ایده‌ات رو بنویس…");
    await expect(idea).toBeVisible();
    await idea.fill("ماگ آزمایشی برای سفارش اختصاصی");
    await expect(idea).toHaveValue("ماگ آزمایشی برای سفارش اختصاصی");
    await customer.page
      .getByRole("button", { name: "بریم برای انتخاب‌ها" })
      .click();
    await customer.page
      .getByRole("button", { name: "ماگ" })
      .click({ force: true });
    await expect(
      customer.page.getByRole("heading", { name: "چه رنگی توی ذهنت هست؟" }),
    ).toBeVisible();
    // A custom-only colour instruction must survive actual submission.
    const colorNote = "سبز خزه‌ای با ته‌رنگ خاکستری";
    await customer.page
      .getByRole("button", { name: "من رنگ خاصی مد نظرم هست" })
      .click();
    await customer.page.getByLabel("رنگ دلخواه").fill(colorNote);
    await skipOptionalCommissionChoices(customer.page);
    await customer.page
      .locator('input[name="choices-time"]')
      .first()
      .click({ force: true });
    await acceptCommissionTerms(customer.page);
    await customer.page
      .getByRole("button", { name: "ثبت درخواست ساخت" })
      .click();
    const followLink = customer.page
      .getByRole("status")
      .getByRole("link", { name: "پیگیری سفارش" });
    await expect(followLink).toBeVisible();
    const followHref = await followLink.getAttribute("href");
    const commissionId = followHref?.match(/\/making\/([^/?#]+)/)?.[1];
    expect(commissionId).toBeTruthy();
    await followLink.click();
    await expect(customer.page).toHaveURL(/\/making\//);

    const persisted = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(persisted.status()).toBe(200);
    expect((await persisted.json()).brief.colors).toEqual([colorNote]);
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      customer.page.getByText("ماگ آزمایشی برای سفارش اختصاصی").first(),
    ).toBeVisible();
    await expect(
      customer.page.getByText(colorNote, { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    for (const width of widths)
      await shot(customer.page, testInfo, "customer-commission-detail", width);

    const other = await openAs(browser, "other-customer");
    const stolen = await other.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(stolen.status()).toBe(404);
    await other.page.goto(
      `${state.storefrontUrl}/making/${commissionId}?lang=fa`,
      {
        waitUntil: "domcontentloaded",
      },
    );
    await expect(
      other.page.getByRole("heading", {
        name: "این سفارش اینجا نیست",
        exact: true,
      }),
    ).toBeVisible();
    await expect(other.page.getByTestId("commission-status")).toHaveCount(0);
    await expect(
      other.page.getByText("ماگ آزمایشی برای سفارش اختصاصی", { exact: true }),
    ).toHaveCount(0);

    const manager = await openAs(browser, "manager", 1440);
    await manager.page.goto(`${state.adminUrl}/commissions`, {
      waitUntil: "domcontentloaded",
    });
    await manager.page.getByLabel("جست‌وجوی سفارش اختصاصی").fill(commissionId!);
    const commissionCard = manager.page
      .locator(".commission-card")
      .filter({ hasText: commissionId! });
    await expect(commissionCard).toBeVisible();
    await manager.page.setViewportSize({ width: 390, height: 900 });
    await expect(commissionCard).toBeVisible();
    await manager.page.setViewportSize({ width: 1440, height: 900 });
    await expect(commissionCard).toBeVisible();
    await openAdminCommission(manager.page, state.adminUrl, commissionId!);
    // New requests open on the decision tab; select the submitted brief.
    await manager.page.getByRole("tab", { name: "خلاصه", exact: true }).click();
    await expect(
      manager.page
        .locator(".commission-facts")
        .getByText(colorNote, { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await manager.page.getByRole("tab", { name: "مسئول سفارش" }).click();
    await expect(manager.page.getByText("تعیین‌نشده")).toBeVisible();
    await manager.page
      .locator("#commission-artist")
      .selectOption("e2e-assigned-artist");
    await manager.page
      .getByLabel("دلیل تخصیص یا واگذاری مجدد")
      .fill("تخصص متناسب با سفارش");
    await manager.page
      .getByRole("button", { name: "تخصیص هنرمند", exact: true })
      .click();
    await expect(
      manager.page
        .getByRole("status")
        .filter({ hasText: "مسئول سفارش با موفقیت" }),
    ).toBeVisible();
    await expect(
      manager.page.getByText("مسئول سفارش با موفقیت به‌روز شد."),
    ).toBeVisible();
    await expect(
      manager.page.locator(
        '.commission-operations[aria-label="تخصیص هنرمند"] strong',
      ),
    ).toHaveText("Assigned E2E Artist");
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-assignment", width);

    // Begin the server-owned review phase before the artist authors the
    // immutable agreement revisions in the Storefront workshop UI.
    const assignedDetail = await manager.context.request.get(
      `${state.apiUrl}/admin/commissions/${commissionId}`,
    );
    expect(assignedDetail.status()).toBe(200);
    const assignedState = await assignedDetail.json();
    const started = await manager.context.request.post(
      `${state.apiUrl}/admin/commissions/${commissionId}/commands`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: assignedState.lifecycle.revision,
          type: "start_review",
        },
      },
    );
    expect(started.status(), await started.text()).toBe(201);

    const assigned = await openAs(browser, "assigned-artist");
    const workshop = await assigned.context.request.get(
      `${state.apiUrl}/commissions/workshop`,
    );
    expect(
      (await workshop.json()).some(
        (item: { id: string }) => item.id === commissionId,
      ),
    ).toBe(true);
    expect(
      (
        await assigned.context.request.get(
          `${state.apiUrl}/commissions/workshop/${commissionId}`,
        )
      ).status(),
    ).toBe(200);
    expect(
      (
        await manager.context.request.get(
          `${state.apiUrl}/commissions/workshop/${commissionId}`,
        )
      ).status(),
    ).toBe(200);
    await assigned.page.goto(
      `${state.storefrontUrl}/workshop/${commissionId}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await expect(
      assigned.page.getByRole("heading", {
        name: "ماگ آزمایشی برای سفارش اختصاصی",
      }),
    ).toBeVisible({ timeout: 30_000 });
    await assigned.page.reload({ waitUntil: "domcontentloaded" });
    await assigned.page
      .locator('.negotiation-form textarea[name="specification"]')
      .first()
      .fill(
        JSON.stringify(
          {
            category: "ماگ",
            concept: "ماگ آزمایشی برای سفارش اختصاصی",
            dimensions: "ارتفاع ۱۰ سانتی‌متر",
            material: "سفال",
            colors: ["کرم"],
            finish: "مات",
            intendedUse: "نوشیدن چای",
            quantity: 1,
            specialRequirements: "دسته راحت",
            limitations: "بدون طلاکاری",
          },
          null,
          2,
        ),
      );
    await assigned.page
      .getByRole("button", { name: "ارسال برای بررسی مشتری" })
      .click();
    await expect(
      assigned.page
        .getByRole("status")
        .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
    ).toBeVisible();
    for (const width of widths)
      await shot(
        assigned.page,
        testInfo,
        "artist-specification-submitted",
        width,
      );

    await expect(async () => {
      await customer.page.reload({ waitUntil: "domcontentloaded" });
      await openCustomerTab(customer.page, "agreement");
      await expect(customer.page.getByText(/مشخصات نسخه 1/)).toBeVisible();
    }).toPass({ timeout: 30_000 });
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

    await assigned.page.reload({ waitUntil: "domcontentloaded" });
    await assigned.page
      .locator('.negotiation-form textarea[name="specification"]')
      .first()
      .fill(
        JSON.stringify({
          category: "ماگ",
          concept: "ماگ آزمایشی برای سفارش اختصاصی",
          dimensions: "ارتفاع ۱۰ سانتی‌متر، دسته بزرگ‌تر",
          material: "سفال",
          colors: ["کرم"],
          finish: "مات",
          intendedUse: "نوشیدن چای",
          quantity: 1,
          specialRequirements: "دسته راحت",
          limitations: "بدون طلاکاری",
        }),
      );
    await assigned.page
      .getByRole("button", { name: "ارسال برای بررسی مشتری" })
      .click();
    await expect(assigned.page.getByText(/مشخصات نسخه 2/)).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(customer.page.getByText(/مشخصات نسخه 2/)).toBeVisible();
    await customer.page.getByRole("button", { name: "پذیرش مشخصات" }).click();
    await expect(
      customer.page
        .getByRole("status")
        .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
    ).toBeVisible();
    for (const width of widths)
      await shot(
        customer.page,
        testInfo,
        "customer-specification-review",
        width,
      );

    await assigned.page.reload({ waitUntil: "domcontentloaded" });
    const quoteForm = assigned.page.locator(".negotiation-form").last();
    await quoteForm.locator('[name="artworkAmount"]').fill("2000000");
    await quoteForm.locator('[name="depositAmount"]').fill("1000000");
    await quoteForm.locator('[name="shippingAmount"]').fill("100000");
    await quoteForm.locator('[name="productionDays"]').fill("30");
    await quoteForm.locator('[name="deliveryWindow"]').fill("چهار هفته");
    await quoteForm
      .locator('[name="validUntil"]')
      .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
    await quoteForm.getByRole("button", { name: "ارسال پیشنهاد" }).click();
    await expect(assigned.page.getByText(/پیشنهاد نسخه 1/)).toBeVisible();
    for (const width of widths)
      await shot(assigned.page, testInfo, "artist-quote-submitted", width);

    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(customer.page.getByText(/پیشنهاد نسخه 1/)).toBeVisible();
    for (const width of widths)
      await shot(customer.page, testInfo, "customer-quote-review", width);
    const otherQuoteDecision = await other.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/negotiation`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: (
            await (
              await customer.context.request.get(
                `${state.apiUrl}/commissions/${commissionId}`,
              )
            ).json()
          ).lifecycle.revision,
          command: { type: "decide_quote", revision: 1, decision: "accept" },
        },
      },
    );
    expect(otherQuoteDecision.status()).toBe(404);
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

    await assigned.page.reload({ waitUntil: "domcontentloaded" });
    const revisedQuoteForm = assigned.page.locator(".negotiation-form").last();
    await revisedQuoteForm.locator('[name="artworkAmount"]').fill("2200000");
    await revisedQuoteForm.locator('[name="depositAmount"]').fill("1100000");
    await revisedQuoteForm.locator('[name="shippingAmount"]').fill("100000");
    await revisedQuoteForm.locator('[name="productionDays"]').fill("35");
    await revisedQuoteForm.locator('[name="deliveryWindow"]').fill("پنج هفته");
    await revisedQuoteForm
      .locator('[name="validUntil"]')
      .fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
    await revisedQuoteForm
      .getByRole("button", { name: "ارسال پیشنهاد" })
      .click();
    await expect(assigned.page.getByText(/پیشنهاد نسخه 2/)).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(customer.page.getByText(/پیشنهاد نسخه 2/)).toBeVisible();
    await customer.page.getByRole("button", { name: "پذیرش توافق" }).click();
    await expect(
      customer.page
        .getByRole("status")
        .filter({ hasText: "تغییر با موفقیت ثبت شد" }),
    ).toBeVisible();
    const acceptedAgreementResponse = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(acceptedAgreementResponse.status()).toBe(200);
    const acceptedAgreement = await acceptedAgreementResponse.json();
    expect(acceptedAgreement.lifecycle.phase).toBe("deposit");
    expect(acceptedAgreement.lifecycle.acceptedQuoteRevision).toBe(2);
    expect(acceptedAgreement.quotes[0].status).toBe("superseded");
    expect(acceptedAgreement.quotes[1].status).toBe("accepted");
    expect(acceptedAgreement.quotes[1].balanceAmount).toBe(1_200_000);
    expect(acceptedAgreement.approvedSnapshot).toBeTruthy();
    expect(acceptedAgreement.payments).toEqual([]);
    for (const width of widths)
      await shot(customer.page, testInfo, "customer-accepted-agreement", width);

    await openAdminCommission(manager.page, state.adminUrl, commissionId!);
    await expect(
      manager.page.getByRole("tab", { name: "مشخصات و پیشنهاد" }),
    ).toBeVisible();
    await manager.page.getByRole("tab", { name: "مشخصات و پیشنهاد" }).click();
    await expect(manager.page.getByText(/پیشنهاد نسخه 1/)).toBeVisible();
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-negotiation-history", width);
    const artistMessage = await assigned.context.request.post(
      `${state.apiUrl}/commissions/workshop/${commissionId}/messages`,
      {
        data: {
          operationId: crypto.randomUUID(),
          body: {
            fa: "پیام هنرمند از کارگاه آزمایشی",
            en: "Artist message from isolated workshop QA",
          },
        },
      },
    );
    expect(artistMessage.status()).toBe(201);
    for (const width of widths)
      await shot(assigned.page, testInfo, "storefront-artist-workshop", width);
    const unassigned = await openAs(browser, "unassigned-artist");
    expect(
      (
        await unassigned.context.request.get(
          `${state.apiUrl}/commissions/workshop/${commissionId}`,
        )
      ).status(),
    ).toBe(404);
    const noAccess = await unassigned.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(noAccess.status()).toBe(404);
    const workshopRows = await unassigned.context.request.get(
      `${state.apiUrl}/commissions/workshop`,
    );
    expect(
      (await workshopRows.json()).some(
        (item: { id: string }) => item.id === commissionId,
      ),
    ).toBe(false);

    await manager.page.getByRole("tab", { name: "پیام‌ها" }).click();
    await manager.page
      .locator("#studio-message")
      .fill("پیام مدیر از مرورگر آزمایشی");
    await manager.page.getByRole("button", { name: "ارسال پیام" }).click();
    await expect(
      manager.page.getByText("پیام مدیر از مرورگر آزمایشی"),
    ).toBeVisible();
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-commission-messages", width);
    await manager.page.reload({ waitUntil: "domcontentloaded" });
    await manager.page.getByRole("tab", { name: "پیام‌ها" }).click();
    await expect(
      manager.page.getByText("پیام مدیر از مرورگر آزمایشی"),
    ).toBeVisible();

    const privateNote = `QA داخلی ${randomUUID()}`;
    const beforeNote = await notificationTemplates(
      state.databaseUrl,
      commissionId!,
      "commission.message.customer",
    );
    await manager.page.getByRole("tab", { name: "یادداشت‌های داخلی" }).click();
    await expect(
      manager.page.getByText("پیام مدیر از مرورگر آزمایشی"),
    ).toHaveCount(0);
    await manager.page.locator("#studio-private-note").fill(privateNote);
    await manager.page
      .getByRole("button", { name: "ثبت یادداشت داخلی" })
      .click();
    await expect(
      manager.page.getByText(privateNote, { exact: true }),
    ).toBeVisible();
    await manager.page.reload({ waitUntil: "domcontentloaded" });
    await manager.page.getByRole("tab", { name: "پیام‌ها" }).click();
    await expect(
      manager.page.getByText(privateNote, { exact: true }),
    ).toHaveCount(0);
    await manager.page.getByRole("tab", { name: "یادداشت‌های داخلی" }).click();
    await expect(
      manager.page.getByText(privateNote, { exact: true }),
    ).toHaveCount(1);
    const artistDetail = await assigned.context.request.get(
      `${state.apiUrl}/commissions/workshop/${commissionId}`,
    );
    expect(artistDetail.status()).toBe(200);
    expect(await artistDetail.text()).not.toContain(privateNote);
    const customerDetail = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(customerDetail.status()).toBe(200);
    expect(await customerDetail.text()).not.toContain(privateNote);
    const afterNote = await notificationTemplates(
      state.databaseUrl,
      commissionId!,
      "commission.message.customer",
    );
    expect(afterNote.map((row) => row.dedupKey).sort()).toEqual(
      beforeNote.map((row) => row.dedupKey).sort(),
    );

    await expect
      .poll(async () => {
        const response = await customer.context.request.get(
          `${state.apiUrl}/commissions/${commissionId}`,
        );
        if (!response.ok()) return "";
        return JSON.stringify(await response.json());
      })
      .toContain("پیام هنرمند از کارگاه آزمایشی");
    const detailAfterReload = customer.page.waitForResponse(
      (response) =>
        response.url().includes(`/commissions/${commissionId}`) &&
        response.request().method() === "GET" &&
        response.ok(),
    );
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    expect(await (await detailAfterReload).text()).toContain(
      "پیام هنرمند از کارگاه آزمایشی",
    );
    await openCustomerTab(customer.page, "conversation");
    const conversation = customer.page.getByRole("tabpanel", { name: "گفتگو" });
    await expect(
      conversation.getByText("پیام هنرمند از کارگاه آزمایشی"),
    ).toBeVisible();
    await expect(
      conversation.getByText("پیام مدیر از مرورگر آزمایشی"),
    ).toBeVisible();
    await expect(
      conversation.getByText(privateNote, { exact: true }),
    ).toHaveCount(0);
    const customerComposer = customer.page.locator("#stage-message");
    await customerComposer.fill("پاسخ مشتری از مرورگر آزمایشی");
    await customer.page
      .getByRole("button", { name: "چسباندن به این مرحله" })
      .click();
    await expect(
      conversation.getByText("پاسخ مشتری از مرورگر آزمایشی"),
    ).toBeVisible();

    // Private commission media is uploaded through a persisted API intent,
    // signature-verified by the API, linked to the public conversation row,
    // and served only through an actor-authorized stream endpoint.
    const referencePng = await sharp({
      create: {
        width: 3,
        height: 2,
        channels: 3,
        background: { r: 178, g: 130, b: 99 },
      },
    })
      .png()
      .toBuffer();
    await customer.page
      .locator(".making-compose-media input[type=file]")
      .setInputFiles({
        name: "customer-reference.png",
        mimeType: "image/png",
        buffer: referencePng,
      });
    await expect(
      customer.page.getByText("customer-reference.png · 1 KB"),
    ).toBeVisible();
    await customer.page
      .getByRole("button", { name: "چسباندن به این مرحله" })
      .click();
    const attachedImage = customer.page.locator(
      ".making-message-attachments [role=img]",
    );
    await expect(attachedImage).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "conversation");
    await expect(attachedImage).toBeVisible();
    const linkedMediaResponse = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(linkedMediaResponse.status()).toBe(200);
    const linkedMediaCommission = await linkedMediaResponse.json();
    expect(
      linkedMediaCommission.messages.some(
        (message: { attachments?: unknown[] }) => message.attachments?.length,
      ),
      JSON.stringify(linkedMediaCommission.messages),
    ).toBe(true);
    await customer.context.grantPermissions(["microphone"], {
      origin: state.storefrontUrl,
    });
    await customer.page.getByRole("button", { name: "ضبط پیام صوتی" }).click();
    await expect(customer.page.getByRole("timer")).toBeVisible();
    await customer.page.waitForTimeout(1_200);
    await customer.page.getByRole("button", { name: "پایان ضبط" }).click();
    await expect(
      customer.page.locator(".making-compose-media audio"),
    ).toBeVisible();
    await customer.page
      .getByRole("button", { name: "چسباندن به این مرحله" })
      .click();
    await expect(
      customer.page.locator(".making-message-attachments audio"),
    ).toBeVisible();
    for (const width of widths)
      await shot(customer.page, testInfo, "customer-message-media", width);
    const withAttachment = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}`,
    );
    expect(withAttachment.status()).toBe(200);
    const persistedCommission = await withAttachment.json();
    const attachmentMessage = persistedCommission.messages.find(
      (message: { attachments?: unknown[] }) => message.attachments?.length,
    );
    const attachment = attachmentMessage.attachments[0] as {
      id: string;
      downloadPath: string;
    };
    expect(attachment.downloadPath).toContain(
      `/commissions/${commissionId}/attachments/${attachment.id}`,
    );
    const customerDownload = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}/attachments/${attachment.id}`,
    );
    expect(customerDownload.status()).toBe(200);
    expect(customerDownload.headers()["content-type"]).toContain("image/png");
    expect((await customerDownload.body()).length).toBeGreaterThan(24);
    expect(
      persistedCommission.messages
        .flatMap(
          (message: { attachments?: Array<{ mediaKind: string }> }) =>
            message.attachments ?? [],
        )
        .some((file: { mediaKind: string }) => file.mediaKind === "audio"),
    ).toBe(true);
    const assignedDownload = await assigned.context.request.get(
      `${state.apiUrl}/commissions/${commissionId}/attachments/${attachment.id}`,
    );
    expect(assignedDownload.status()).toBe(200);
    for (const role of [other, unassigned]) {
      const forbidden = await role.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/attachments/${attachment.id}`,
      );
      expect(forbidden.status()).toBe(403);
    }
    const finance = await openAs(browser, "finance");
    const editor = await openAs(browser, "editor");
    const viewer = await openAs(browser, "viewer");
    for (const [role, expectedStatus] of [
      [manager, 200],
      [finance, 200],
      [editor, 403],
      [viewer, 403],
    ] as const) {
      const access = await role.context.request.get(
        `${state.apiUrl}/commissions/${commissionId}/attachments/${attachment.id}`,
      );
      expect(access.status()).toBe(expectedStatus);
    }
    const forgedVerify = await other.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/attachments/verify`,
      { data: { attachmentId: "00000000-0000-4000-8000-000000000001" } },
    );
    expect([403, 404]).toContain(forgedVerify.status());
    const forgedSign = await other.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/attachments/sign`,
      {
        data: {
          fileName: "forged.png",
          mimeType: "image/png",
          sizeBytes: referencePng.length,
        },
      },
    );
    expect(forgedSign.status()).toBe(403);
    const financeSign = await finance.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/attachments/sign`,
      {
        data: {
          fileName: "finance.png",
          mimeType: "image/png",
          sizeBytes: referencePng.length,
        },
      },
    );
    expect(financeSign.status()).toBe(403);
    const replayLink = await customer.context.request.post(
      `${state.apiUrl}/commissions/${commissionId}/messages/${attachmentMessage.id}/attachments`,
      {
        data: {
          messageId: attachmentMessage.id,
          attachmentIds: [attachment.id],
        },
      },
    );
    expect(replayLink.status()).toBe(201);
    const crossCommission = await customer.context.request.get(
      `${state.apiUrl}/commissions/not-this-order/attachments/${attachment.id}`,
    );
    expect(crossCommission.status()).toBe(404);
    await manager.page.reload({ waitUntil: "domcontentloaded" });
    await openAdminCommission(manager.page, state.adminUrl, commissionId!);
    await manager.page.getByRole("tab", { name: "پیام‌ها" }).click();
    await expect(
      manager.page.getByText("customer-reference.png"),
    ).toBeVisible();
    await openAdminCommission(finance.page, state.adminUrl, commissionId!);
    await finance.page.getByRole("tab", { name: "پیام‌ها" }).click();
    await expect(
      finance.page.locator(".commission-message-media input[type=file]"),
    ).toBeDisabled();
    await manager.page
      .locator(".commission-message-media input[type=file]")
      .setInputFiles({
        name: "staff-reference.png",
        mimeType: "image/png",
        buffer: referencePng,
      });
    await expect(
      manager.page.getByText("staff-reference.png · 1 KB"),
    ).toBeVisible();
    await manager.page.getByRole("button", { name: "ارسال پیام" }).click();
    await expect(
      manager.page.getByText("staff-reference.png · 1 KB"),
    ).toBeVisible();
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-message-attachment", width);
    expect(errors).toEqual([]);
    await Promise.all([
      finance.context.close(),
      editor.context.close(),
      viewer.context.close(),
    ]);
    const detailStillVisible = customer.page.waitForResponse(
      (response) =>
        response.url().includes(`/commissions/${commissionId}`) &&
        response.request().method() === "GET" &&
        response.ok(),
    );
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    const reloadedDetail = await (await detailStillVisible).text();
    expect(reloadedDetail).toContain("پیام هنرمند از کارگاه آزمایشی");
    expect(reloadedDetail).toContain("پاسخ مشتری از مرورگر آزمایشی");
    await openCustomerTab(customer.page, "conversation");
    const thread = customer.page.getByRole("tabpanel", { name: "گفتگو" });
    await expect(
      thread.getByText("پیام هنرمند از کارگاه آزمایشی"),
    ).toBeVisible();
    await expect(
      thread.getByText("پاسخ مشتری از مرورگر آزمایشی"),
    ).toBeVisible();
    expect(errors).toEqual([]);

    await Promise.all([
      customer.context.close(),
      other.context.close(),
      manager.context.close(),
      assigned.context.close(),
      unassigned.context.close(),
    ]);
  });

  test("artist management UI configures capacity and specialties; real registrations round robin and safely fall back", async ({
    browser,
  }, testInfo) => {
    const state = readRuntimeState();
    const manager = await openAs(browser, "manager");
    await manager.page.goto(`${state.adminUrl}/users`, {
      waitUntil: "domcontentloaded",
    });
    await manager.page.getByRole("button", { name: "هنرمندان" }).click();
    await expect(
      manager.page.getByRole("heading", { name: "هنرمندان" }),
    ).toBeVisible();
    await expect(
      manager.page.getByText(/سفارش‌های فعال/).first(),
    ).toBeVisible();
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-artist-management", width);

    const artistCard = manager.page.locator(".artist-management-card").filter({
      has: manager.page.getByRole("heading", {
        name: "Assigned E2E Artist",
        exact: true,
      }),
    });
    await artistCard
      .getByRole("button", { name: "ویرایش تخصص و ظرفیت" })
      .click();
    await artistCard.getByLabel("ظرفیت هم‌زمان").fill("4");
    await artistCard.getByLabel("پذیرش سفارش فعال باشد").check();
    await artistCard.getByLabel("امکان تخصیص خودکار").check();
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-artist-edit", width);
    await artistCard.getByRole("button", { name: "ذخیره تنظیمات" }).click();
    await expect(
      manager.page
        .getByRole("status")
        .filter({ hasText: "تنظیمات Assigned E2E Artist ذخیره شد" }),
    ).toBeVisible();

    const artistRows = await manager.context.request.get(
      `${state.apiUrl}/admin/artists`,
    );
    expect(artistRows.status()).toBe(200);
    const artists = (await artistRows.json()) as Array<{
      id: string;
      categoryIds?: string[];
      specialties: Array<{ id: string }>;
      capacity: number;
      available: boolean;
      autoAssignEnabled: boolean;
    }>;
    for (const id of ["e2e-assigned-artist", "e2e-unassigned-artist"]) {
      const current = artists.find((artist) => artist.id === id)!;
      const updated = await manager.context.request.patch(
        `${state.apiUrl}/admin/artists/${id}`,
        {
          data: {
            categoryIds: current.specialties.map((item) => item.id),
            available: true,
            unavailableUntil: null,
            capacity: 4,
            autoAssignEnabled: true,
          },
        },
      );
      expect(updated.status()).toBe(200);
    }
    const customer = await openAs(browser, "customer");
    const first = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "Round Robin order one",
    );
    const second = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "Round Robin order two",
    );
    expect(first.lifecycle.assignedArtistId).toBe("e2e-assigned-artist");
    expect(second.lifecycle.assignedArtistId).toBe("e2e-unassigned-artist");
    for (const order of [first, second]) {
      const persisted = await customer.context.request.get(
        `${state.apiUrl}/commissions/${order.id}`,
      );
      expect(persisted.status()).toBe(200);
      expect((await persisted.json()).lifecycle.assignedArtistId).toBe(
        order.lifecycle.assignedArtistId,
      );
    }

    for (const id of ["e2e-assigned-artist", "e2e-unassigned-artist"]) {
      const current = (
        (await (
          await manager.context.request.get(`${state.apiUrl}/admin/artists`)
        ).json()) as typeof artists
      ).find((artist) => artist.id === id)!;
      const disabled = await manager.context.request.patch(
        `${state.apiUrl}/admin/artists/${id}`,
        {
          data: {
            categoryIds: current.specialties.map((item) => item.id),
            available: true,
            unavailableUntil: null,
            capacity: current.capacity,
            autoAssignEnabled: false,
          },
        },
      );
      expect(disabled.status()).toBe(200);
    }
    const fallback = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "Unassigned fallback order",
    );
    expect(fallback.lifecycle.assignedArtistId).toBe(null);
    expect(fallback.lifecycle.blocked).toBe(true);
    await openAdminCommission(manager.page, state.adminUrl, fallback.id);
    await expect(
      manager.page.getByText("در صف تخصیص هنرمند").last(),
    ).toBeVisible();
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-unassigned-fallback", width);

    const editor = await openAs(browser, "editor");
    await editor.page.goto(`${state.adminUrl}/users`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      editor.page.getByRole("button", { name: "هنرمندان" }),
    ).toHaveCount(0);
    expect(
      (
        await editor.context.request.get(`${state.apiUrl}/admin/artists`)
      ).status(),
    ).toBe(403);
    const blockedUpdate = await editor.context.request.patch(
      `${state.apiUrl}/admin/artists/e2e-assigned-artist`,
      {
        data: {
          categoryIds: [],
          available: true,
          unavailableUntil: null,
          capacity: 99,
          autoAssignEnabled: true,
        },
      },
    );
    expect(blockedUpdate.status()).toBe(403);
    await shot(
      editor.page,
      testInfo,
      "admin-editor-artist-management-hidden",
      375,
    );
    await Promise.all([
      manager.context.close(),
      customer.context.close(),
      editor.context.close(),
    ]);
  });

  test("legacy assignment preserves reconciliation holds and unauthorized roles cannot assign", async ({
    browser,
  }, testInfo) => {
    const state = readRuntimeState();
    const id = `E2E-LEGACY-${Date.now()}`;
    const client = new Client({ connectionString: state.databaseUrl });
    await client.connect();
    try {
      await client.query(
        `SELECT set_config('rad.commission_lifecycle_writer','v2',false)`,
      );
      await client.query(
        'INSERT INTO "Commission" (id, "ownerKey", payload, lifecycle) VALUES ($1, $2, $3::jsonb, NULL)',
        [
          id,
          "user:e2e-customer",
          JSON.stringify({
            id,
            title: { fa: "سفارش قدیمی آزمایشی", en: "Legacy E2E order" },
            customerName: "E2E Customer",
            artistName: "در انتظار تخصیص",
            brief: {
              concept: "سفارش قدیمی آزمایشی",
              dimensions: "",
              material: "سفال",
              intendedUse: "",
              budget: "",
              permission: "",
              category: "ظروف",
            },
            stage: "complete",
            nextActor: "none",
            estimatedCompletion: Date.now(),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            kilnLocked: false,
            messages: [],
            changeRequests: [],
            updates: [],
            payments: [{ status: "paid", amount: 5000 }],
            audit: [],
            internalNotes: [],
          }),
        ],
      );
    } finally {
      await client.end();
    }
    const manager = await openAs(browser, "manager");
    await openAdminCommission(manager.page, state.adminUrl, id);
    await manager.page.getByRole("tab", { name: "مسئول سفارش" }).click();
    await manager.page
      .locator("#commission-artist")
      .selectOption("e2e-assigned-artist");
    await manager.page
      .getByLabel("دلیل تخصیص یا واگذاری مجدد")
      .fill("رسیدگی سفارش قدیمی");
    const assignmentRequestPromise = manager.page.waitForRequest(
      (request) =>
        request.url().includes(`/admin/commissions/${id}/commands`) &&
        request.method() === "POST",
    );
    await manager.page
      .getByRole("button", { name: "تخصیص هنرمند", exact: true })
      .click();
    const assignmentRequest = await assignmentRequestPromise;
    expect(assignmentRequest.postData()).toContain("e2e-assigned-artist");
    const assignmentResponse = await assignmentRequest.response();
    expect(await assignmentResponse?.text()).toContain("e2e-assigned-artist");
    await expect(
      manager.page.getByText("این سفارش برای تطبیق داده‌های قدیمی"),
    ).toBeVisible();
    const saved = await manager.context.request.get(
      `${state.apiUrl}/admin/commissions/${id}`,
    );
    expect(saved.status()).toBe(200);
    const savedBody = await saved.text();
    const commission = JSON.parse(savedBody) as {
      lifecycle: {
        assignedArtistId: string | null;
        blocked: boolean;
        reconciliation: string[];
        revision: number;
      };
      payload: { payments: Array<{ status: string }> };
    };
    expect(
      commission.lifecycle.assignedArtistId,
      `admin detail response: ${savedBody}`,
    ).toBe("e2e-assigned-artist");
    expect(commission.lifecycle.blocked).toBe(true);
    expect(commission.lifecycle.reconciliation).toContain(
      "legacy_payments_require_reconciliation",
    );
    expect(commission.payload.payments[0].status).toBe("paid");
    for (const width of widths)
      await shot(manager.page, testInfo, "admin-legacy-assignment-hold", width);

    for (const role of ["editor", "viewer", "finance"] as const) {
      const actor = await openAs(browser, role);
      const action = await actor.context.request.post(
        `${state.apiUrl}/admin/commissions/${id}/commands`,
        {
          data: {
            operationId: crypto.randomUUID(),
            expectedRevision: commission.lifecycle.revision,
            type: "assign",
            data: {
              artistId: "e2e-unassigned-artist",
              reason: { fa: "تست دسترسی", en: "Authorization check" },
            },
          },
        },
      );
      expect([401, 403]).toContain(action.status());
      const artists = await actor.context.request.get(
        `${state.apiUrl}/admin/commission-artists`,
      );
      expect(artists.status()).toBe(403);
      if (role !== "finance") {
        await actor.page.goto(`${state.adminUrl}/commissions`, {
          waitUntil: "domcontentloaded",
        });
        await expect(
          actor.page.getByRole("link", { name: "سفارش اختصاصی" }),
        ).toHaveCount(0);
        await shot(
          actor.page,
          testInfo,
          `admin-${role}-commission-hidden`,
          375,
        );
      }
      await actor.context.close();
    }
    await manager.context.close();
  });

  test("finance receipt approval/rejection UI and direct API authorization and replay checks", async ({
    browser,
  }, testInfo) => {
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer");
    const approved = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "رسید قابل تأیید E2E",
    );
    const rejected = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "رسید قابل رد E2E",
    );
    const reconciliation = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "پرداخت نامطمئن قابل تطبیق E2E",
    );
    await prepareReceiptQuote(state.databaseUrl, approved.id);
    await prepareReceiptQuote(state.databaseUrl, rejected.id);
    await prepareReceiptQuote(state.databaseUrl, reconciliation.id);
    const uncertainAttemptId = await seedUncertainGatewayAttempt(
      state.databaseUrl,
      reconciliation.id,
    );

    const forged = await customer.context.request.post(
      `${state.apiUrl}/commissions/${approved.id}/payment-evidence`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 1,
          kind: "deposit",
          amountToman: 1,
          receiptImage: await tinyPng({ r: 130, g: 90, b: 60 }),
        },
      },
    );
    expect(forged.status()).toBe(400);
    const receiptA = await submitReceipt(
      customer.context,
      state.apiUrl,
      approved.id,
      crypto.randomUUID(),
    );
    const receiptB = await submitReceipt(
      customer.context,
      state.apiUrl,
      rejected.id,
      crypto.randomUUID(),
    );
    expect(receiptA.status()).toBe(201);
    expect(receiptB.status(), await receiptB.text()).toBe(201);
    await expectNoNotification(
      state.databaseUrl,
      approved.id,
      "commission.receipt.submitted.customer",
    );
    await expectNotification(
      state.databaseUrl,
      approved.id,
      "commission.receipt.submitted",
      "finance",
    );
    await expectNoNotification(
      state.databaseUrl,
      approved.id,
      "commission.deposit.verified",
    );
    const evidenceA = await receiptA.json();
    const evidenceB = await receiptB.json();

    const manager = await openAs(browser, "manager");
    for (const id of [approved.id, rejected.id]) {
      const list = await manager.context.request.get(
        `${state.apiUrl}/admin/commissions/${id}/payment-evidence`,
      );
      expect(list.status()).toBe(403);
    }
    const managerQueue = await manager.context.request.get(
      `${state.apiUrl}/commissions/finance/receipts?status=pending_review&kind=deposit&commissionId=${approved.id}`,
    );
    expect(managerQueue.status()).toBe(403);
    const managerResolve = await manager.context.request.post(
      `${state.apiUrl}/commissions/finance/attempts/${uncertainAttemptId}/resolve`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 1,
          decision: "confirm_payment",
          providerReference: "UNAUTHORIZED-REF",
          reason: "Manager cannot reconcile this transaction.",
        },
      },
    );
    expect(managerResolve.status()).toBe(403);
    const managerReview = await manager.context.request.post(
      `${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence/${evidenceA.id}/review`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 2,
          decision: "approve",
        },
      },
    );
    expect(managerReview.status()).toBe(403);
    const customerReview = await customer.context.request.get(
      `${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence`,
    );
    expect([401, 403]).toContain(customerReview.status());

    const finance = await openAs(browser, "finance");
    const financeQueue = await finance.context.request.get(
      `${state.apiUrl}/commissions/finance/receipts?status=pending_review&kind=deposit&commissionId=${approved.id}`,
    );
    expect(financeQueue.status()).toBe(200);
    expect(
      (await financeQueue.json()).map((item: { id: string }) => item.id),
    ).toContain(evidenceA.id);
    const reconciliationQueue = await finance.context.request.get(
      `${state.apiUrl}/commissions/finance/reconciliation`,
    );
    expect(reconciliationQueue.status()).toBe(200);
    expect(
      (await reconciliationQueue.json()).attempts.map(
        (item: { id: string }) => item.id,
      ),
    ).toContain(uncertainAttemptId);
    const financeAssign = await finance.context.request.post(
      `${state.apiUrl}/admin/commissions/${approved.id}/commands`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 2,
          type: "assign",
          data: {
            artistId: "e2e-assigned-artist",
            reason: { fa: "تست دسترسی مالی", en: "Finance access test" },
          },
        },
      },
    );
    expect(financeAssign.status()).toBe(403);
    const crossCommission = await finance.context.request.post(
      `${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence/${evidenceB.id}/review`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 2,
          decision: "approve",
        },
      },
    );
    expect(crossCommission.status()).toBe(404);
    const stale = await finance.context.request.post(
      `${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence/${evidenceA.id}/review`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 0,
          decision: "approve",
        },
      },
    );
    expect(stale.status()).toBe(409);

    await openAdminCommission(finance.page, state.adminUrl, approved.id);
    await expect(
      finance.page.getByRole("heading", { name: "صف رسیدهای پرداخت" }),
    ).toBeVisible();
    await expect(
      finance.page
        .getByRole("region", { name: "صف رسیدهای پرداخت" })
        .getByText(approved.id, { exact: true }),
    ).toBeVisible();
    const reconciliationCard = finance.page
      .getByRole("region", { name: "صف تطبیق مالی" })
      .locator("article")
      .filter({ hasText: reconciliation.id });
    await expect(reconciliationCard).toBeVisible();
    await reconciliationCard
      .getByLabel("شناسه مرجع درگاه")
      .fill("E2E-FINANCE-REF-204");
    await reconciliationCard
      .getByLabel("توضیح تطبیق")
      .fill("Verified against isolated gateway records.");
    finance.page.once("dialog", (dialog) => dialog.accept());
    await reconciliationCard
      .getByRole("button", { name: "تأیید تراکنش دریافت‌شده" })
      .click();
    await expect(reconciliationCard).toHaveCount(0);
    const reconciliationDb = new Client({
      connectionString: state.databaseUrl,
    });
    await reconciliationDb.connect();
    try {
      const attempt = await reconciliationDb.query<{
        status: string;
        providerEvidence: { reconciliation?: Array<{ actorKey?: string }> };
      }>(
        'SELECT status, "providerEvidence" FROM "CommissionPaymentAttempt" WHERE id=$1',
        [uncertainAttemptId],
      );
      expect(attempt.rows[0]?.status).toBe("verified");
      expect(
        attempt.rows[0]?.providerEvidence.reconciliation?.[0]?.actorKey,
      ).toBe("user:e2e-finance");
      const events = await reconciliationDb.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM "CommissionFinancialEvent" WHERE "attemptId"=$1',
        [uncertainAttemptId],
      );
      expect(events.rows[0]?.count).toBe("1");
    } finally {
      await reconciliationDb.end();
    }
    await expect(
      finance.page.getByRole("tab", { name: "مسئول سفارش" }),
    ).toHaveCount(0);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    const receiptReview = finance.page.getByRole("region", {
      name: "بررسی رسید پرداخت",
    });
    await expect(receiptReview.getByText("در انتظار بررسی")).toBeVisible();
    await expect(receiptReview.getByText("۴٬۰۰۰ تومان")).toBeVisible();
    for (const width of widths)
      await shot(finance.page, testInfo, "admin-finance-receipt-review", width);

    for (const width of widths) {
      await finance.page.setViewportSize({ width, height: 900 });
      await finance.page.getByRole("button", { name: "تأیید رسید" }).click();
      await expect(
        finance.page.getByRole("dialog", { name: "تأیید رسید؟" }),
      ).toBeVisible();
      await shot(
        finance.page,
        testInfo,
        "admin-finance-approval-confirmation",
        width,
      );
      await finance.page.getByRole("button", { name: "انصراف" }).click();
    }
    await finance.page.getByRole("button", { name: "تأیید رسید" }).click();
    await finance.page.getByRole("button", { name: "تأیید پرداخت" }).click();
    await expect(finance.page.getByText("رسید تأیید شد.")).toBeVisible();
    await expect(
      receiptReview.getByText("تأییدشده", { exact: true }),
    ).toBeVisible();
    const verifiedRows = await customer.context.request
      .get(`${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence`)
      .catch(() => null);
    expect(verifiedRows?.status()).toBe(403);
    const approvedCommission = await finance.context.request.get(
      `${state.apiUrl}/admin/commissions/${approved.id}`,
    );
    const approvedBody = await approvedCommission.json();
    expect(approvedBody.lifecycle.depositStatus).toBe("verified");
    await expectNotification(
      state.databaseUrl,
      approved.id,
      "commission.receipt.approved",
      "customer",
    );
    if (approvedBody.lifecycle.assignedArtistId) {
      await expectNotification(
        state.databaseUrl,
        approved.id,
        "commission.deposit.verified.artist",
        "artist",
      );
    }
    for (const width of widths)
      await shot(
        finance.page,
        testInfo,
        "admin-finance-approved-receipt",
        width,
      );

    await openAdminCommission(finance.page, state.adminUrl, rejected.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    await expect(
      finance.page.getByRole("button", { name: "رد رسید" }),
    ).toBeDisabled();
    await finance.page
      .locator(`#receipt-reason-${evidenceB.id}`)
      .fill("تصویر رسید خوانا نیست.");
    for (const width of widths) {
      await finance.page.setViewportSize({ width, height: 900 });
      await finance.page.getByRole("button", { name: "رد رسید" }).click();
      await expect(
        finance.page.getByRole("dialog", { name: "رد رسید؟" }),
      ).toBeVisible();
      await shot(
        finance.page,
        testInfo,
        "admin-finance-rejection-confirmation",
        width,
      );
      await finance.page.getByRole("button", { name: "انصراف" }).click();
    }
    await finance.page.getByRole("button", { name: "رد رسید" }).click();
    await finance.page.getByRole("button", { name: "ثبت رد رسید" }).click();
    await expect(
      finance.page.getByText("رسید با ثبت دلیل رد شد."),
    ).toBeVisible();
    await expect(
      receiptReview.getByText("ردشده", { exact: true }),
    ).toBeVisible();
    await expect(
      finance.page.getByText("دلیل رد: تصویر رسید خوانا نیست."),
    ).toBeVisible();
    const rejectedRows = await finance.context.request.get(
      `${state.apiUrl}/admin/commissions/${rejected.id}/payment-evidence`,
    );
    const rejectedEvidence = (await rejectedRows.json())[0];
    expect(rejectedEvidence.status).toBe("rejected");
    expect(rejectedEvidence.rejectionReason.fa).toBe("تصویر رسید خوانا نیست.");
    expect(rejectedEvidence.audit.at(-1).action).toBe("receipt_rejected");
    expect(rejectedEvidence.reviewedBy).toBe("user:e2e-finance");
    await expectNotification(
      state.databaseUrl,
      rejected.id,
      "commission.receipt.rejected",
      "customer",
    );
    await expectNoNotification(
      state.databaseUrl,
      rejected.id,
      "commission.deposit.verified",
    );
    for (const width of widths)
      await shot(
        finance.page,
        testInfo,
        "admin-finance-rejected-receipt",
        width,
      );

    const duplicateReview = await finance.context.request.post(
      `${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence/${evidenceA.id}/review`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: 2,
          decision: "approve",
        },
      },
    );
    expect(duplicateReview.status()).toBe(409);

    for (const role of ["editor", "viewer"] as const) {
      const staff = await openAs(browser, role);
      const read = await staff.context.request.get(
        `${state.apiUrl}/admin/commissions/${approved.id}`,
      );
      expect(read.status()).toBe(403);
      const review = await staff.context.request.post(
        `${state.apiUrl}/admin/commissions/${approved.id}/payment-evidence/${evidenceA.id}/review`,
        {
          data: {
            operationId: crypto.randomUUID(),
            expectedRevision: 2,
            decision: "approve",
          },
        },
      );
      expect(review.status()).toBe(403);
      await staff.page.goto(`${state.adminUrl}/commissions`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        staff.page.getByRole("link", { name: "سفارش اختصاصی" }),
      ).toHaveCount(0);
      await shot(
        staff.page,
        testInfo,
        `admin-${role}-protected-commission-controls`,
        375,
      );
      await staff.context.close();
    }
    await Promise.all([
      customer.context.close(),
      manager.context.close(),
      finance.context.close(),
    ]);
  });

  test("commission online deposit is verified by the isolated gateway, persists once, and renders responsively", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer", 375);
    const commission = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "پرداخت آنلاین سفارش آزمایشی",
    );
    await prepareReceiptQuote(state.databaseUrl, commission.id);
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    const panel = customer.page.locator(".commission-payment-panel");
    await expect(panel).toBeVisible({ timeout: 30_000 });
    for (const width of widths)
      await shot(
        customer.page,
        testInfo,
        "customer-commission-deposit-payment",
        width,
      );

    await customer.page.getByRole("button", { name: "پرداخت امن" }).click();
    await customer.page.waitForURL(
      new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    await expect(customer.page.locator("#mock-pay")).toBeVisible();
    await customer.page.locator("#mock-pay").click();
    await expect(customer.page).toHaveURL(
      new RegExp(`/making/${commission.id}.*payment=verified`),
    );
    await expect(
      customer.page.getByText("پرداخت پس از تأیید سرور ثبت شد."),
    ).toBeVisible();

    const summaryResponse = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    expect(summaryResponse.status()).toBe(200);
    const summary = await summaryResponse.json();
    expect(summary.financial.verifiedDepositToman).toBe(4000);
    expect(summary.financial.productionAllowed).toBe(true);
    const noticeResponse = await customer.context.request.get(
      `${state.apiUrl}/notices`,
    );
    expect(noticeResponse.status()).toBe(200);
    const notices = await noticeResponse.json();
    expect(
      notices.notices.some(
        (notice: { kind: string; productSlug?: string }) =>
          notice.kind === "commission_deposit_verified" &&
          notice.productSlug === commission.id,
      ),
    ).toBe(true);
    expect(
      summary.events.filter(
        (item: { eventType: string }) => item.eventType === "payment_verified",
      ),
    ).toHaveLength(0);

    const client = new Client({ connectionString: state.databaseUrl });
    await client.connect();
    try {
      const attempt = await client.query<{ id: string; authority: string }>(
        'SELECT id, "authority" FROM "CommissionPaymentAttempt" WHERE "commissionId" = $1 AND "kind" = \'deposit\'',
        [commission.id],
      );
      expect(attempt.rows).toHaveLength(1);
      const duplicate = await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}/payments/callback?attempt=${attempt.rows[0].id}&Authority=${attempt.rows[0].authority}&Status=OK`,
        { maxRedirects: 0 },
      );
      expect(duplicate.status()).toBe(303);
      const count = await client.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM "CommissionFinancialEvent" WHERE "attemptId" = $1 AND "eventType" = \'payment_verified\'',
        [attempt.rows[0].id],
      );
      expect(count.rows[0].count).toBe(1);
    } finally {
      await client.end();
    }
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    const refreshedBreakdown = customer.page.locator(
      ".commission-payment-breakdown",
    );
    await expect(refreshedBreakdown).toBeVisible();
    await expect(refreshedBreakdown).toContainText("۴٬۰۰۰");
    await customer.context.close();
  });

  test("customer submits private card-transfer receipt, sees rejection, resubmits, and receives verified credit", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer", 375);
    const commission = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "رسید کارت به کارت آزمایشی",
    );
    await prepareReceiptQuote(state.databaseUrl, commission.id);
    await gotoReady(
      customer.page,
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
    );
    await openCustomerTab(customer.page, "agreement");
    const panel = customer.page.locator(".commission-payment-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByText("مانده قابل پرداخت")).toBeVisible();
    for (const width of widths)
      await shot(customer.page, testInfo, "customer-payment-methods", width);

    const cardOnly = process.env.RAD_E2E_COMMISSION_ONLINE === "false";
    if (cardOnly) {
      await expect(
        panel.getByRole("radio", { name: "پرداخت آنلاین با درگاه" }),
      ).toHaveCount(0);
      const summary = await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}/payments`,
      );
      expect((await summary.json()).onlinePaymentEnabled).toBe(false);
      const current = await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}`,
      );
      const rejected = await customer.context.request.post(
        `${state.apiUrl}/commissions/${commission.id}/payments/start`,
        {
          data: {
            operationId: crypto.randomUUID(),
            expectedRevision: (await current.json()).lifecycle.revision,
            kind: "deposit",
            method: "zarinpal",
          },
        },
      );
      expect(rejected.status()).toBe(503);
    }
    const chooseTransfer = async () => {
      if (!cardOnly)
        await panel
          .getByRole("radio", { name: "کارت به کارت و ارسال رسید" })
          .check();
      await panel.getByRole("button", { name: "نمایش اطلاعات کارت" }).click();
      await expect(panel.getByText("6037-9912-3456-7890")).toBeVisible();
      await expect(panel.getByText("RAD QA Account")).toBeVisible();
      await expect(
        panel
          .locator(".commission-payment-instructions")
          .getByText("۴٬۰۰۰ تومان"),
      ).toBeVisible();
      for (const width of widths)
        await shot(
          customer.page,
          testInfo,
          "customer-card-transfer-instructions",
          width,
        );
    };
    const submitReceipt = async (suffix: string) => {
      const png = await sharp({
        create: {
          width: 3,
          height: 2,
          channels: 3,
          background: {
            r: suffix === "ONE" ? 178 : 130,
            g: 130,
            b: suffix === "ONE" ? 99 : 178,
          },
        },
      })
        .png()
        .toBuffer();
      await panel.getByLabel("مبلغ انتقال‌یافته (تومان)").fill("4000");
      await panel.getByLabel("شناسه پیگیری بانکی").fill(`E2E-CARD-${suffix}`);
      await panel.getByLabel("تاریخ انتقال").fill("2026-12-07");
      await panel.getByLabel("تصویر یا PDF رسید").setInputFiles({
        name: `qa-receipt-${suffix}.png`,
        mimeType: "image/png",
        buffer: png,
      });
      await expect(
        panel.getByRole("img", { name: "پیش‌نمایش رسید" }),
      ).toBeVisible();
      for (const width of widths)
        await shot(
          customer.page,
          testInfo,
          `customer-receipt-${suffix}`,
          width,
        );
      await panel
        .getByRole("button", { name: "ارسال برای بررسی مالی" })
        .click();
      await expect(
        panel.getByText("رسید ارسال شد؛ تا تأیید مالی، پرداخت قطعی نیست."),
      ).toBeVisible();
      await expect(panel.getByText("در انتظار بررسی").first()).toBeVisible();
      const summaryResponse = await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}/payments`,
      );
      expect(summaryResponse.status()).toBe(200);
      const summary = await summaryResponse.json();
      expect(summary.financial.verifiedDepositToman).toBe(0);
      expect(summary.financial.productionAllowed).toBe(false);
      expect(summary.receipts[0].status).toBe("pending_review");
      return summary.receipts[0].id as string;
    };

    await chooseTransfer();
    if (cardOnly) {
      await customer.page.reload({ waitUntil: "domcontentloaded" });
      await openCustomerTab(customer.page, "agreement");
      await chooseTransfer();
      const summary = await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}/payments`,
      );
      expect((await summary.json()).attempts).toHaveLength(1);
    }
    const firstEvidenceId = await submitReceipt("ONE");
    const finance = await openAs(browser, "finance", 390);
    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    const reviewRegion = finance.page.getByRole("region", {
      name: "بررسی رسید پرداخت",
    });
    await expect(
      reviewRegion.getByText("شناسه پیگیری: e2ecardone"),
    ).toBeVisible();
    await expect(
      reviewRegion.getByRole("link", { name: /مشاهده تصویر رسید/ }),
    ).toBeVisible();
    await expect(
      reviewRegion.getByText(/تاریخ انتقال: ۱۶ آذر ۱۴۰۵/),
    ).toBeVisible();
    await reviewRegion
      .locator(`#receipt-reason-${firstEvidenceId}`)
      .fill("رسید آزمایشی نیاز به تصویر خواناتر دارد.");
    await reviewRegion.getByRole("button", { name: "رد رسید" }).click();
    await finance.page.getByRole("button", { name: "ثبت رد رسید" }).click();
    await expect(
      finance.page.getByText("رسید با ثبت دلیل رد شد."),
    ).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      panel.getByText("رسید آزمایشی نیاز به تصویر خواناتر دارد."),
    ).toBeVisible();
    await expect(
      panel.getByText("ردشده", { exact: true }).first(),
    ).toBeVisible();

    await chooseTransfer();
    const secondEvidenceId = await submitReceipt("TWO");
    await finance.page.reload({ waitUntil: "domcontentloaded" });
    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    await expect(
      reviewRegion.getByText("ردشده", { exact: true }),
    ).toBeVisible();
    await expect(
      reviewRegion.getByText("شناسه پیگیری: e2ecardtwo"),
    ).toBeVisible();
    await finance.page.getByRole("button", { name: "تأیید رسید" }).click();
    await finance.page.getByRole("button", { name: "تأیید پرداخت" }).click();
    await expect(finance.page.getByText("رسید تأیید شد.")).toBeVisible();

    const verified = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    expect(verified.status()).toBe(200);
    const verifiedSummary = await verified.json();
    expect(verifiedSummary.financial.verifiedDepositToman).toBe(4000);
    expect(verifiedSummary.financial.productionAllowed).toBe(true);
    expect(
      verifiedSummary.receipts.map((receipt: { id: string }) => receipt.id),
    ).toEqual([secondEvidenceId, firstEvidenceId]);
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      panel.getByText("پرداخت تأییدشده", { exact: true }).first(),
    ).toBeVisible();
    for (const width of widths)
      await shot(
        customer.page,
        testInfo,
        "customer-verified-card-transfer",
        width,
      );
    await Promise.all([customer.context.close(), finance.context.close()]);
  });

  test("artwork-ready settlement pays the ledger balance and unlocks shipping eligibility", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer", 390);
    const finance = await openAs(browser, "finance", 1280);
    const commission = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "تسویه نهایی آزمایشی",
    );
    await prepareSettlementReady(state.databaseUrl, commission.id);
    const before = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    expect(before.status()).toBe(200);
    const beforeSummary = await before.json();
    expect(beforeSummary.financial.outstandingToman).toBe(6000);
    expect(beforeSummary.financial.verifiedDepositToman).toBe(4000);
    expect(beforeSummary.financial.productionAllowed).toBe(true);
    expect(beforeSummary.financial.shippingAllowed).toBe(false);
    expect(beforeSummary.settlementRequested).toBe(false);

    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    const panel = customer.page.locator(".commission-payment-panel");
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(
      panel.getByRole("heading", { name: "تسویه نهایی" }),
    ).toBeVisible();
    await expect(panel.getByText("۶٬۰۰۰")).toBeVisible();
    for (const width of widths)
      await shot(customer.page, testInfo, "customer-final-settlement", width);
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=en`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    await expect(
      panel.getByRole("heading", { name: "Final settlement" }),
    ).toBeVisible();
    await expect(panel.getByText("Remaining balance")).toBeVisible();
    await shot(
      customer.page,
      testInfo,
      "customer-final-settlement-en",
      1280,
      "ltr",
    );
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");

    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    const review = finance.page.getByRole("region", {
      name: "بررسی رسید پرداخت",
    });
    await expect(review.getByText("در انتظار تسویه")).toBeVisible();
    await expect(review.getByText("بیعانه تأیید شده")).toBeVisible();
    for (const width of widths)
      await shot(finance.page, testInfo, "admin-settlement-outstanding", width);

    const blockedShip = await finance.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    expect((await blockedShip.json()).financial.shippingAllowed).toBe(false);
    expect((await blockedShip.json()).financial.shipmentStatus).toBeUndefined();

    await panel.getByRole("button", { name: "درخواست تسویه" }).click();
    await expect(
      panel.getByText("درخواست تسویه ثبت شد؛ حالا روش پرداخت را انتخاب کنید."),
    ).toBeVisible();
    const loaded = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}`,
    );
    const revision = (await loaded.json()).lifecycle.revision as number;
    const duplicate = await customer.context.request.post(
      `${state.apiUrl}/commissions/${commission.id}/settlement/request`,
      {
        data: { operationId: crypto.randomUUID(), expectedRevision: revision },
      },
    );
    expect(duplicate.status()).toBe(409);
    await panel.getByRole("button", { name: "پرداخت امن" }).click();
    await customer.page.waitForURL(
      new RegExp(state.gatewayUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    await expect(customer.page.locator("#mock-pay")).toBeVisible();
    await customer.page.locator("#mock-pay").click();
    await expect(customer.page).toHaveURL(
      new RegExp(`/making/${commission.id}.*payment=verified`),
    );
    await expect(
      customer.page.getByText("پرداخت پس از تأیید سرور ثبت شد."),
    ).toBeVisible();
    const settled = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    const settledSummary = await settled.json();
    expect(settledSummary.financial.outstandingToman).toBe(0);
    expect(settledSummary.financial.verifiedBalanceToman).toBe(6000);
    expect(settledSummary.financial.shippingAllowed).toBe(true);
    expect(settledSummary.financial.requiresReconciliation).toBe(false);
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await expect(panel.getByText("۰ تومان").first()).toBeVisible();
    const current = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}`,
    );
    const secondPay = await customer.context.request.post(
      `${state.apiUrl}/commissions/${commission.id}/payments/start`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: (await current.json()).lifecycle.revision,
          kind: "balance",
          method: "zarinpal",
        },
      },
    );
    expect(secondPay.status()).toBeGreaterThanOrEqual(400);

    await finance.page.reload({ waitUntil: "domcontentloaded" });
    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    await expect(review.getByText("تسویه شده")).toBeVisible();
    for (const width of widths)
      await shot(finance.page, testInfo, "admin-settlement-eligible", width);
    await Promise.all([customer.context.close(), finance.context.close()]);
  });

  test("card-to-card final settlement can be rejected, resubmitted, and approved", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer", 375);
    const commission = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "تسویه کارت به کارت",
    );
    await prepareSettlementReady(state.databaseUrl, commission.id);
    await gotoReady(
      customer.page,
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
    );
    await openCustomerTab(customer.page, "agreement");
    const panel = customer.page.locator(".commission-payment-panel");
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await panel.getByRole("button", { name: "درخواست تسویه" }).click();
    const cardOnly = process.env.RAD_E2E_COMMISSION_ONLINE === "false";
    await expect(
      panel.getByText(
        cardOnly
          ? "درخواست تسویه ثبت شد؛ اطلاعات کارت را مشاهده کنید."
          : "درخواست تسویه ثبت شد؛ حالا روش پرداخت را انتخاب کنید.",
      ),
    ).toBeVisible();
    if (cardOnly) {
      await expect(
        panel.getByRole("radio", { name: "پرداخت آنلاین با درگاه" }),
      ).toHaveCount(0);
      const current = await customer.context.request.get(
        `${state.apiUrl}/commissions/${commission.id}`,
      );
      const rejected = await customer.context.request.post(
        `${state.apiUrl}/commissions/${commission.id}/payments/start`,
        {
          data: {
            operationId: crypto.randomUUID(),
            expectedRevision: (await current.json()).lifecycle.revision,
            kind: "balance",
            method: "zarinpal",
          },
        },
      );
      expect(rejected.status()).toBe(503);
    } else {
      await panel
        .getByRole("radio", { name: "کارت به کارت و ارسال رسید" })
        .check();
    }
    await panel.getByRole("button", { name: "نمایش اطلاعات کارت" }).click();
    await expect(panel.getByText("6037-9912-3456-7890")).toBeVisible();
    await expect(
      panel
        .locator(".commission-payment-instructions")
        .getByText("۶٬۰۰۰ تومان"),
    ).toBeVisible();
    const submit = async (suffix: string) => {
      const png = await sharp({
        create: {
          width: 3,
          height: 2,
          channels: 3,
          background: { r: suffix === "A" ? 20 : 200, g: 80, b: 140 },
        },
      })
        .png()
        .toBuffer();
      await expect(panel.getByLabel("مبلغ انتقال‌یافته (تومان)")).toBeVisible();
      await panel.getByLabel("مبلغ انتقال‌یافته (تومان)").fill("6000");
      await panel.getByLabel("شناسه پیگیری بانکی").fill(`E2E-SETTLE-${suffix}`);
      await panel.getByLabel("تاریخ انتقال").fill("2026-12-08");
      await panel.getByLabel("تصویر یا PDF رسید").setInputFiles({
        name: `settlement-${suffix}.png`,
        mimeType: "image/png",
        buffer: png,
      });
      await panel
        .getByRole("button", { name: "ارسال برای بررسی مالی" })
        .click();
      await expect(
        panel.getByText("رسید ارسال شد؛ تا تأیید مالی، پرداخت قطعی نیست."),
      ).toBeVisible();
    };
    await submit("A");
    const pending = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    const pendingSummary = await pending.json();
    expect(pendingSummary.financial.shippingAllowed).toBe(false);
    expect(pendingSummary.financial.verifiedBalanceToman).toBe(0);
    const evidenceId = pendingSummary.receipts[0].id as string;

    const finance = await openAs(browser, "finance", 390);
    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    const review = finance.page.getByRole("region", {
      name: "بررسی رسید پرداخت",
    });
    await review
      .locator(`#receipt-reason-${evidenceId}`)
      .fill("مبلغ رسید تسویه با مانده سفارش نمی‌خواند.");
    await review.getByRole("button", { name: "رد رسید" }).click();
    await finance.page.getByRole("button", { name: "ثبت رد رسید" }).click();
    await expect(
      finance.page.getByText("رسید با ثبت دلیل رد شد."),
    ).toBeVisible();
    await reloadReady(customer.page);
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(
      panel.getByText("مبلغ رسید تسویه با مانده سفارش نمی‌خواند."),
    ).toBeVisible({ timeout: 30_000 });

    if (!cardOnly)
      await panel
        .getByRole("radio", { name: "کارت به کارت و ارسال رسید" })
        .check();
    await panel.getByRole("button", { name: "نمایش اطلاعات کارت" }).click();
    await submit("B");
    await finance.page.reload({ waitUntil: "domcontentloaded" });
    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    await finance.page.getByRole("button", { name: "تأیید رسید" }).click();
    await finance.page.getByRole("button", { name: "تأیید پرداخت" }).click();
    await expect(finance.page.getByText("رسید تأیید شد.")).toBeVisible();
    await expect(review.getByText("تسویه شده")).toBeVisible();
    for (const width of widths)
      await shot(
        finance.page,
        testInfo,
        "admin-card-settlement-approved",
        width,
      );
    const verified = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    const verifiedSummary = await verified.json();
    expect(verifiedSummary.financial.outstandingToman).toBe(0);
    expect(verifiedSummary.financial.shippingAllowed).toBe(true);
    const replay = await finance.context.request.post(
      `${state.apiUrl}/admin/commissions/${commission.id}/payment-evidence/${verifiedSummary.receipts[0].id}/review`,
      {
        data: {
          operationId: crypto.randomUUID(),
          expectedRevision: verifiedSummary.lifecycle?.revision ?? 99,
          decision: "approve",
        },
      },
    );
    expect(replay.status()).toBeGreaterThanOrEqual(400);
    await reloadReady(customer.page);
    // DOMContentLoaded precedes hydration and the authenticated order fetch.
    // Wait for the actual payment panel; still require its verified UI state.
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText("پرداخت تأییدشده").first()).toBeVisible({
      timeout: 30_000,
    });
    await Promise.all([customer.context.close(), finance.context.close()]);
  });

  test("failed, late, and refunded commission payments stay on the ledger", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const state = readRuntimeState();
    const customer = await openAs(browser, "customer", 390);
    const commission = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "استثنای پرداخت آزمایشی",
    );
    await prepareReceiptQuote(state.databaseUrl, commission.id);
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    const panel = customer.page.locator(".commission-payment-panel");
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await panel.getByRole("button", { name: "پرداخت امن" }).click();
    await customer.page.locator("#mock-cancel").click();
    await expect(customer.page).toHaveURL(
      /payment=verification_pending|payment=failed|payment=canceled|payment=cancelled/,
    );
    await expect(
      panel.getByText(/پرداخت تأیید نشد|وضعیت پرداخت هنوز قطعی نیست/),
    ).toBeVisible();
    for (const width of widths)
      await shot(
        customer.page,
        testInfo,
        "customer-payment-not-confirmed",
        width,
      );

    const blockedRetry = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    const pendingAttempt = (await blockedRetry.json()).attempts.find(
      (attempt: { status: string }) =>
        attempt.status === "verification_pending",
    );
    expect(pendingAttempt?.id).toBeTruthy();
    const finance = await openAs(browser, "finance", 768);
    finance.page.on("dialog", (dialog) => dialog.accept());
    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    const held = finance.page
      .getByRole("region", { name: "صف تطبیق مالی" })
      .locator("article")
      .filter({ hasText: commission.id });
    await expect(held).toBeVisible();
    await held
      .getByLabel("توضیح تطبیق")
      .fill("درگاه لغو شد و وجهی دریافت نشده است.");
    await held.getByRole("button", { name: "ثبت عدم دریافت وجه" }).click();
    await expect(held).toHaveCount(0);
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    await panel.getByRole("button", { name: "پرداخت امن" }).click();
    await customer.page.locator("#mock-pay").click();
    await expect(customer.page).toHaveURL(
      new RegExp(`/making/${commission.id}.*payment=verified`),
    );
    const paid = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    const paidSummary = await paid.json();
    expect(paidSummary.financial.verifiedDepositToman).toBe(4000);
    const verifiedAttempt = paidSummary.attempts.find(
      (attempt: { status: string; id: string }) =>
        attempt.status === "verified",
    );
    const authority = await new Client({ connectionString: state.databaseUrl });
    await authority.connect();
    let providerAuthority = "";
    try {
      const row = await authority.query<{ authority: string }>(
        'SELECT authority FROM "CommissionPaymentAttempt" WHERE id = $1',
        [verifiedAttempt.id],
      );
      providerAuthority = row.rows[0]?.authority ?? "";
    } finally {
      await authority.end();
    }
    const callback = `${state.apiUrl}/commissions/${commission.id}/payments/callback?attempt=${verifiedAttempt.id}&Authority=${encodeURIComponent(providerAuthority)}&Status=OK`;
    const replay = await customer.context.request.get(callback, {
      maxRedirects: 0,
    });
    expect([302, 303]).toContain(replay.status());
    const once = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    expect((await once.json()).financial.verifiedDepositToman).toBe(4000);
    const depositNotices = await notificationTemplates(
      state.databaseUrl,
      commission.id,
      "commission.deposit.verified",
    );
    expect(
      depositNotices.filter((row) => row.recipientRole === "customer"),
    ).toHaveLength(1);

    const late = await createOrderByApi(
      customer.context,
      state.apiUrl,
      "پرداخت دیرهنگام آزمایشی",
    );
    await prepareReceiptQuote(state.databaseUrl, late.id);
    await customer.page.goto(
      `${state.storefrontUrl}/making/${late.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    await panel.getByRole("button", { name: "پرداخت امن" }).click();
    await expect(customer.page.locator("#mock-pay")).toBeVisible();
    await seedVerifiedDeposit(state.databaseUrl, late.id);
    await customer.page.locator("#mock-pay").click();
    await expect(customer.page).toHaveURL(/payment=requires_reconciliation/);
    await expect(
      customer.page.getByText(
        "وضعیت بانک و سامانه در حال تطبیق است. دوباره پرداخت نکنید.",
      ),
    ).toBeVisible();
    const lateSummary = await (
      await customer.context.request.get(
        `${state.apiUrl}/commissions/${late.id}/payments`,
      )
    ).json();
    expect(lateSummary.financial.requiresReconciliation).toBe(true);
    expect(lateSummary.financial.shippingAllowed).toBe(false);
    await expectNoNotification(
      state.databaseUrl,
      late.id,
      "commission.payment.reconciliation",
    );
    await expectNoNotification(
      state.databaseUrl,
      late.id,
      "commission.deposit.verified",
    );

    await openAdminCommission(finance.page, state.adminUrl, commission.id);
    await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
    const review = finance.page.getByRole("region", {
      name: "بررسی رسید پرداخت",
    });
    await expect(
      review.getByRole("heading", { name: "درخواست بازپرداخت دستی" }),
    ).toBeVisible();
    await review.getByLabel("تراکنش تأییدشده").selectOption({ index: 1 });
    await review.getByLabel("مبلغ به تومان").fill("1000");
    await review.getByLabel("دلیل").fill("بازپرداخت جزئی آزمایشی");
    await review.getByRole("button", { name: "ثبت درخواست بازپرداخت" }).click();
    await expect(
      finance.page.getByText(
        "درخواست بازپرداخت برای بررسی ثبت شد؛ وجهی هنوز بازگردانده نشده است.",
      ),
    ).toBeVisible();
    await expect(review.getByText("بازپرداخت pending")).toBeVisible();
    for (const width of widths)
      await shot(finance.page, testInfo, "admin-refund-pending", width);

    const excessive = await finance.context.request.post(
      `${state.apiUrl}/commissions/${commission.id}/refunds`,
      {
        data: {
          operationId: crypto.randomUUID(),
          paymentEventId: "00000000-0000-4000-8000-000000000099",
          amountToman: 999999,
          reason: "بیش از مبلغ تراکنش",
        },
      },
    );
    expect(excessive.status()).toBeGreaterThanOrEqual(400);
    const manager = await openAs(browser, "manager");
    const forbidden = await manager.context.request.post(
      `${state.apiUrl}/commissions/${commission.id}/refunds`,
      {
        data: {
          operationId: crypto.randomUUID(),
          paymentEventId: "00000000-0000-4000-8000-000000000099",
          amountToman: 100,
          reason: "بدون مجوز مالی",
        },
      },
    );
    expect(forbidden.status()).toBe(403);

    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    await expect(
      panel.getByText("درخواست بازپرداخت ثبت شده و هنوز انجام نشده"),
    ).toBeVisible();
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=en`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    await expect(
      panel.getByText("Refund requested and not yet completed"),
    ).toBeVisible();
    await shot(
      customer.page,
      testInfo,
      "customer-refund-pending-en",
      1280,
      "ltr",
    );

    await finance.page
      .getByLabel("مرجع بانکی تکمیل بازپرداخت")
      .fill("E2E-REFUND-1");
    await finance.page.getByLabel("مدرک خصوصی بازپرداخت").setInputFiles({
      name: "refund-evidence.png",
      mimeType: "image/png",
      buffer: await sharp({
        create: {
          width: 2,
          height: 2,
          channels: 3,
          background: { r: 10, g: 20, b: 30 },
        },
      })
        .png()
        .toBuffer(),
    });
    await finance.page.getByRole("button", { name: "ثبت تکمیل دستی" }).click();
    await expect(
      finance.page.getByText("بازپرداخت با مدرک و مرجع ثبت شد."),
    ).toBeVisible();
    await expect(review.getByText("بازپرداخت completed")).toBeVisible();
    await expect(
      review.getByText("رویداد مالی: refund_completed"),
    ).toBeVisible();
    const other = await openAs(browser, "other-customer");
    const privateEvidence = review.getByRole("link", {
      name: "مشاهده مدرک خصوصی بازپرداخت",
    });
    const evidenceHref = await privateEvidence.getAttribute("href");
    expect(evidenceHref).toBeTruthy();
    const leaked = await other.context.request.get(
      `${state.storefrontUrl}${evidenceHref}`,
    );
    expect(leaked.status()).toBeGreaterThanOrEqual(400);
    for (const width of widths)
      await shot(finance.page, testInfo, "admin-refund-completed", width);

    const after = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}/payments`,
    );
    const afterSummary = await after.json();
    expect(afterSummary.financial.refundedToman).toBe(1000);
    expect(afterSummary.financial.verifiedDepositToman).toBe(3000);
    expect(afterSummary.financial.productionAllowed).toBe(false);
    expect(afterSummary.refunds[0].status).toBe("completed");
    await expectNotification(
      state.databaseUrl,
      commission.id,
      "commission.refund.completed",
      "customer",
    );
    expect(afterSummary.refunds[0].completionEvidence).toBeUndefined();
    await customer.page.goto(
      `${state.storefrontUrl}/making/${commission.id}?lang=fa`,
      { waitUntil: "domcontentloaded" },
    );
    await openCustomerTab(customer.page, "agreement");
    await expect(panel.getByText("بازپرداخت با مدرک ثبت شد")).toBeVisible();
    await customer.page.reload({ waitUntil: "domcontentloaded" });
    await openCustomerTab(customer.page, "agreement");
    await expect(panel.getByText("بازپرداخت با مدرک ثبت شد")).toBeVisible();
    await Promise.all([
      customer.context.close(),
      finance.context.close(),
      manager.context.close(),
      other.context.close(),
    ]);
  });
  test("admin approves a request and sends a payable quote without a separate specification revision", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const customer = await openAs(browser, "customer", 390);
    const manager = await openAs(browser, "manager");
    const { apiUrl, adminUrl, storefrontUrl } = manager.state;
    const order = await createOrderByApi(
      customer.context,
      apiUrl,
      "آزمون درخواست قیمت از ادمین",
    );
    try {
      let revision = order.lifecycle.revision;
      if (!order.lifecycle.assignedArtistId) {
        const assignment = await manager.context.request.post(
          `${apiUrl}/admin/commissions/${order.id}/commands`,
          {
            data: {
              operationId: randomUUID(),
              expectedRevision: revision,
              type: "assign",
              data: {
                artistId: "e2e-assigned-artist",
                reason: { fa: "آزمایش", en: "Test assignment" },
              },
            },
          },
        );
        expect(assignment.status(), await assignment.text()).toBe(201);
        const row = await manager.context.request.get(
          `${apiUrl}/admin/commissions/${order.id}`,
        );
        revision = (await row.json()).lifecycle.revision;
      }
      const started = await manager.context.request.post(
        `${apiUrl}/admin/commissions/${order.id}/commands`,
        {
          data: {
            operationId: randomUUID(),
            expectedRevision: revision,
            type: "start_review",
          },
        },
      );
      expect(started.status(), await started.text()).toBe(201);
      await openAdminCommission(manager.page, adminUrl, order.id);
      await manager.page
        .getByRole("tab", { name: "تصمیم", exact: true })
        .click();
      await manager.page
        .getByRole("button", { name: "ثبت تصمیم و اطلاع به مشتری" })
        .click();
      await manager.page
        .getByRole("button", { name: "تأیید طرح", exact: true })
        .click();
      await expect(
        manager.page.getByRole("button", {
          name: "ثبت و ارسال پیشنهاد مالی",
          exact: true,
        }),
      ).toBeVisible();
      await manager.page
        .getByRole("button", { name: "ثبت و ارسال پیشنهاد مالی", exact: true })
        .click();
      await manager.page.locator("#quote-artwork").fill("7000000");
      await manager.page.locator("#quote-deposit").fill("3500000");
      await manager.page.locator("#quote-shipping").fill("0");
      await manager.page.locator("#quote-days").fill("30");
      await manager.page.locator("#quote-window").fill("چهار هفته");
      await manager.page
        .getByRole("button", { name: "ارسال پیشنهاد مالی به مشتری" })
        .click();
      await expect(
        manager.page.getByText("پیشنهاد مالی برای مشتری ارسال شد.", {
          exact: false,
        }),
      ).toBeVisible();
      const offered = await customer.context.request.get(
        `${apiUrl}/commissions/${order.id}`,
      );
      const body = await offered.json();
      expect(body.quotes.at(-1)).toMatchObject({
        artworkAmount: 70000000,
        depositAmount: 35000000,
        status: "pending",
      });
      expect(body.lifecycle.acceptedSpecificationRevision).toBeNull();

      await customer.page.goto(`${storefrontUrl}/making/${order.id}?lang=fa`, {
        waitUntil: "domcontentloaded",
      });
      await openCustomerTab(customer.page, "agreement");
      await expect(
        customer.page.getByText("۷٬۰۰۰٬۰۰۰ تومان", { exact: true }).first(),
      ).toBeVisible();
      await customer.page.getByRole("button", { name: "پذیرش توافق" }).click();
      await expect
        .poll(async () => {
          const response = await customer.context.request.get(
            `${apiUrl}/commissions/${order.id}`,
          );
          return (await response.json()).lifecycle.phase;
        })
        .toBe("deposit");
      await expect(
        customer.page
          .getByRole("button", { name: "پرداخت پیش‌پرداخت", exact: true })
          .first(),
      ).toBeVisible();
      const payment = await customer.context.request.get(
        `${apiUrl}/commissions/${order.id}/payments`,
      );
      expect((await payment.json()).financial.requiredDepositToman).toBe(
        3500000,
      );
    } finally {
      await manager.context.close();
      await customer.context.close();
    }
  });
});

test("owner edits and removes admin login phone independently from a storefront customer", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const state = readRuntimeState();
  const client = new Client({ connectionString: state.databaseUrl });
  await client.connect();
  const ownerId = identities["member-owner"].id;
  const memberId = `e2e-member-${randomUUID()}`;
  const customerId = `e2e-phone-customer-${randomUUID()}`;
  const testPhone = "09120008861";
  const updatedPhone = "09120008862";
  const memberName = "عضو آزمایشی مدیریت";
  const { context, page } = await openAs(browser, "member-owner", 375);
  try {
    await client.query(
      `INSERT INTO "User" (id, name, email, "passwordHash", role, "adminRole", status, "createdAt")
       VALUES ($1, 'مالک آزمایشی', $2, 'fixture-hash', 'admin', 'owner', 'active', now()),
              ($3, $4, $5, 'fixture-hash', 'admin', 'editor', 'active', now())`,
      [
        ownerId,
        `${ownerId}@example.test`,
        memberId,
        memberName,
        `${memberId}@example.test`,
      ],
    );
    await client.query(
      `INSERT INTO "User" (id, name, phone, "verifiedPhone", "passwordHash", role, status, "createdAt")
       VALUES ($1, 'مشتری آزمایشی', $2, $2, 'fixture-hash', 'customer', 'active', now())`,
      [customerId, testPhone],
    );
    await page.goto(`${state.adminUrl}/members`, {
      waitUntil: "domcontentloaded",
    });
    const row = page.locator(".member-row").filter({ hasText: memberName });
    await expect(row).toBeVisible({ timeout: 30_000 });
    const edit = async (value: string) => {
      await row.getByRole("button", { name: `ویرایش ${memberName}` }).click();
      const dialog = page.getByRole("dialog");
      await dialog
        .getByRole("textbox", { name: /شماره ورود ادمین/ })
        .fill(value);
      await dialog.getByRole("button", { name: "ذخیره تغییرات" }).click();
      await expect(dialog).toHaveCount(0, { timeout: 30_000 });
    };
    await edit(testPhone);
    await expect(row.getByText(testPhone)).toBeVisible();
    await shot(page, testInfo, "admin-member-phone", 375);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(row.getByText(testPhone)).toBeVisible({ timeout: 30_000 });
    await edit(updatedPhone);
    await expect(row.getByText(updatedPhone)).toBeVisible();
    await edit("");
    await expect(row.getByText("شماره ورود تعریف نشده")).toBeVisible();
    await edit(testPhone);
    await shot(page, testInfo, "admin-member-phone", 1280);
    await row.getByRole("button", { name: `حذف دسترسی ${memberName}` }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "حذف دسترسی" })
      .click();
    await expect(row).toHaveCount(0, { timeout: 30_000 });
    const result = await client.query(
      'SELECT id, role, "adminRole", phone, "verifiedPhone", "adminPhone" FROM "User" WHERE id IN ($1, $2) ORDER BY id',
      [memberId, customerId],
    );
    expect(result.rows.find((row) => row.id === customerId)).toMatchObject({
      role: "customer",
      adminRole: null,
      phone: testPhone,
      verifiedPhone: testPhone,
    });
    expect(result.rows.find((row) => row.id === memberId)).toMatchObject({
      role: "customer",
      adminRole: null,
      adminPhone: null,
    });
  } finally {
    await context.close();
    await client.query('DELETE FROM "User" WHERE id IN ($1, $2, $3)', [
      ownerId,
      memberId,
      customerId,
    ]);
    await client.end();
  }
});
