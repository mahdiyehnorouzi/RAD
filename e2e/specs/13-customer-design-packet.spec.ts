/**
 * Extra customer screens for the RAD-220 design packet.
 * Writes PNGs only. Does not change product behavior.
 */
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import sharp from "sharp";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { readRuntimeState, type E2eRuntimeState } from "../support/state";
import { openCustomerTab } from "../support/customer-tab";

const packet = path.resolve(
  process.cwd(),
  process.env.RAD_PACKET_DIR ??
    "docs/engineering/commission-ux/customer-design-review",
);
const pngPath = path.join(tmpdir(), "rad-customer-packet.png");

type Role =
  "customer" | "other-customer" | "assigned-artist" | "manager" | "finance";

const identities: Record<
  Role,
  { id: string; role: string; adminRole?: string }
> = {
  customer: { id: "e2e-customer", role: "customer" },
  "other-customer": { id: "e2e-other-customer", role: "customer" },
  "assigned-artist": { id: "e2e-assigned-artist", role: "artist" },
  manager: { id: "e2e-manager", role: "admin", adminRole: "manager" },
  finance: { id: "e2e-finance", role: "admin", adminRole: "finance" },
};

function b64url(value: string) {
  return Buffer.from(value).toString("base64url");
}

function sessionToken(role: Role) {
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

async function openAs(browser: Browser, role: Role) {
  const state = readRuntimeState();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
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
  await context.grantPermissions(["microphone"], {
    origin: state.storefrontUrl,
  });
  const page = await context.newPage();
  const goto = page.goto.bind(page);
  page.goto = (async (url: string, options?: Parameters<Page["goto"]>[1]) => {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await goto(url, options);
      } catch (error) {
        last = error;
        if (
          !String(error).includes("ERR_ABORTED") &&
          !String(error).includes("Timeout")
        ) {
          throw error;
        }
      }
    }
    throw last;
  }) as Page["goto"];
  return { context, page, state };
}

async function saveSplit(page: Page, name: string) {
  for (const [width, folder, suffix] of [
    [390, "mobile", "mobile-390"],
    [1440, "desktop", "desktop-1440"],
  ] as const) {
    await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
    await page.waitForTimeout(200);
    await page.screenshot({
      path: path.join(packet, folder, `${name}-${suffix}.png`),
      fullPage: true,
    });
  }
}

async function save(page: Page, folder: string, name: string) {
  const dir = path.join(packet, folder);
  mkdirSync(dir, { recursive: true });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
    await page.waitForTimeout(200);
    const suffix = width === 390 ? "mobile-390" : "desktop-1440";
    await page.screenshot({
      path: path.join(dir, `${name}-${suffix}.png`),
      fullPage: true,
    });
  }
}

async function createOrder(
  context: Awaited<ReturnType<typeof openAs>>["context"],
  apiUrl: string,
  concept: string,
) {
  const response = await context.request.post(`${apiUrl}/commissions`, {
    data: {
      operationId: randomUUID(),
      customerName: "E2E Customer",
      title: { fa: concept, en: concept },
      brief: {
        concept,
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
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<{
    id: string;
    lifecycle: { revision: number };
  }>;
}

async function prepareDeposit(
  databaseUrl: string,
  id: string,
  artistId?: string,
) {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const row = await client.query<{
      lifecycle: Record<string, unknown>;
      payload: Record<string, unknown>;
    }>('SELECT lifecycle, payload FROM "Commission" WHERE id = $1', [id]);
    const current = row.rows[0];
    if (!current) throw new Error(`missing ${id}`);
    await client.query("BEGIN");
    await client.query("SET LOCAL rad.commission_lifecycle_writer = 'v2'");
    await client.query(
      'UPDATE "Commission" SET lifecycle = $2::jsonb, payload = $3::jsonb WHERE id = $1',
      [
        id,
        JSON.stringify({
          ...current.lifecycle,
          assignedArtistId:
            artistId ?? current.lifecycle.assignedArtistId ?? null,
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
}

test.beforeAll(async () => {
  mkdirSync(packet, { recursive: true });
  const { writeFileSync } = await import("node:fs");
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

test("customer packet missing states and identity references", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const state = readRuntimeState();
  const customer = await openAs(browser, "customer");
  const other = await openAs(browser, "other-customer");
  const artist = await openAs(browser, "assigned-artist");
  const finance = await openAs(browser, "finance");

  await customer.page.goto(`${state.storefrontUrl}/studio?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await expect(customer.page.locator("body")).toBeVisible();
  await save(customer.page, "design-system", "storefront-studio-landing");

  await customer.page.goto(`${state.storefrontUrl}/account?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await save(customer.page, "design-system", "storefront-account-shell");

  await other.page.route("**/backend/commissions", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    try {
      await route.continue();
    } catch {
      // The request can settle while the delay is still running.
    }
  });
  const making = other.page.goto(
    `${state.storefrontUrl}/account/making?lang=fa`,
    {
      waitUntil: "domcontentloaded",
    },
  );
  const sawSkeleton = await other.page
    .locator(".skeleton-screen")
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (sawSkeleton)
    await save(other.page, "missing-states", "customer-list-loading");
  await making;
  await other.page.unroute("**/backend/commissions");
  await other.page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    other.page.getByRole("heading", {
      name: "هنوز ساخت اثری را شروع نکرده‌اید.",
    }),
  ).toBeVisible({ timeout: 20_000 });
  await save(other.page, "missing-states", "customer-list-empty");
  await other.page.route("**/backend/commissions", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ message: "unavailable" }),
    }),
  );
  await other.page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    other.page.getByRole("button", { name: "تلاش دوباره" }),
  ).toBeVisible({ timeout: 20_000 });
  await save(other.page, "missing-states", "customer-list-error");
  await other.page.unroute("**/backend/commissions");

  const client = new Client({ connectionString: state.databaseUrl });
  await client.connect();
  await client.query(
    `UPDATE "ArtistProfile" SET "autoAssignEnabled"=false WHERE "artistId" IN ('e2e-assigned-artist','e2e-unassigned-artist')`,
  );
  await client.end();
  const waiting = await createOrder(
    customer.context,
    state.apiUrl,
    "سفارش در انتظار تخصیص هنرمند",
  );
  await customer.page.goto(
    `${state.storefrontUrl}/making/${waiting.id}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  await saveSplit(customer.page, "customer-waiting-for-assignment");

  await openCustomerTab(customer.page, "conversation");
  await customer.page.getByRole("button", { name: "ضبط پیام صوتی" }).click();
  await expect(customer.page.getByRole("timer")).toBeVisible();
  await customer.page.waitForTimeout(1200);
  await customer.page.getByRole("button", { name: "پایان ضبط" }).click();
  await openCustomerTab(customer.page, "conversation");
  await expect(
    customer.page.locator(".making-compose-media audio"),
  ).toBeVisible();
  await save(customer.page, "missing-states", "customer-voice-recording");
  await customer.page
    .getByRole("button", { name: "چسباندن به این مرحله" })
    .click();
  await expect(
    customer.page.locator(".making-message-attachments audio"),
  ).toBeVisible();
  await save(customer.page, "missing-states", "customer-voice-playback");

  const paid = await createOrder(
    customer.context,
    state.apiUrl,
    "بازپرداخت آزمایشی",
  );
  await prepareDeposit(state.databaseUrl, paid.id);
  await customer.page.route("**/payments", (route) => {
    if (route.request().method() !== "GET") return route.continue();
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        message: "دریافت وضعیت پرداخت ناموفق بود.",
        code: "payment_unavailable",
      }),
    });
  });
  await customer.page.goto(`${state.storefrontUrl}/making/${paid.id}?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await openCustomerTab(customer.page, "agreement");
  await expect(customer.page.locator(".commission-payment-error")).toBeVisible({
    timeout: 20_000,
  });
  await save(customer.page, "missing-states", "customer-payment-error");
  await customer.page.unroute("**/payments");
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "agreement");
  const panel = customer.page.locator(".commission-payment-panel");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("button", { name: "پرداخت امن" }).click();
  await customer.page.locator("#mock-pay").click();
  await expect(customer.page).toHaveURL(/payment=verified/);

  await finance.page.goto(
    `${state.adminUrl}/commissions?opened=${Date.now()}#commissions/${encodeURIComponent(paid.id)}`,
    { waitUntil: "domcontentloaded" },
  );
  await finance.page.getByRole("tab", { name: "بررسی رسید" }).click();
  const review = finance.page.getByRole("region", {
    name: "بررسی رسید پرداخت",
  });
  await review.getByLabel("تراکنش تأییدشده").selectOption({ index: 1 });
  await review.getByLabel("مبلغ به تومان").fill("1000");
  await review.getByLabel("دلیل").fill("بازپرداخت جزئی آزمایشی");
  finance.page.on("dialog", (dialog) => dialog.accept());
  await review.getByRole("button", { name: "ثبت درخواست بازپرداخت" }).click();
  await expect(
    finance.page.getByText(
      "درخواست بازپرداخت برای بررسی ثبت شد؛ وجهی هنوز بازگردانده نشده است.",
    ),
  ).toBeVisible();
  await customer.page.goto(`${state.storefrontUrl}/making/${paid.id}?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await openCustomerTab(customer.page, "agreement");
  await expect(
    panel.getByText("درخواست بازپرداخت ثبت شده و هنوز انجام نشده"),
  ).toBeVisible();
  await save(customer.page, "missing-states", "customer-refund-pending");

  await finance.page
    .getByLabel("مرجع بانکی تکمیل بازپرداخت")
    .fill("E2EREFUND1");
  await finance.page.getByLabel("مدرک خصوصی بازپرداخت").setInputFiles(pngPath);
  await finance.page.getByRole("button", { name: "ثبت تکمیل دستی" }).click();
  await expect(
    finance.page.getByText("بازپرداخت با مدرک و مرجع ثبت شد."),
  ).toBeVisible();
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "agreement");
  await expect(panel.getByText("بازپرداخت با مدرک ثبت شد")).toBeVisible();
  await save(customer.page, "missing-states", "customer-refund-completed");

  const late = await createOrder(
    customer.context,
    state.apiUrl,
    "تطبیق مالی آزمایشی",
  );
  await prepareDeposit(state.databaseUrl, late.id);
  await customer.page.goto(`${state.storefrontUrl}/making/${late.id}?lang=fa`, {
    waitUntil: "domcontentloaded",
  });
  await openCustomerTab(customer.page, "agreement");
  await panel.getByRole("button", { name: "پرداخت امن" }).click();
  await expect(customer.page.locator("#mock-pay")).toBeVisible();
  const seed = new Client({ connectionString: state.databaseUrl });
  await seed.connect();
  try {
    await seed.query(
      `INSERT INTO "CommissionFinancialEvent"
        ("commissionId", "eventType", "kind", "amountToman", "idempotencyKey", "providerReference", "actorKey", "details")
       VALUES ($1, 'payment_verified', 'deposit', 4000, $2, $3, 'user:e2e-finance', '{}'::jsonb)`,
      [late.id, `e2e-late-deposit:${late.id}`, `e2e-late-ref:${late.id}`],
    );
  } finally {
    await seed.end();
  }
  await customer.page.locator("#mock-pay").click();
  await expect(customer.page).toHaveURL(/payment=requires_reconciliation/);
  await openCustomerTab(customer.page, "agreement");
  await expect(
    customer.page.getByText(
      "وضعیت بانک و سامانه در حال تطبیق است. دوباره پرداخت نکنید.",
    ),
  ).toBeVisible();
  await save(customer.page, "missing-states", "customer-reconciliation");

  const dispute = await createOrder(
    customer.context,
    state.apiUrl,
    "مغایرت تولید آزمایشی",
  );
  await prepareDeposit(state.databaseUrl, dispute.id, "e2e-assigned-artist");
  await customer.page.goto(
    `${state.storefrontUrl}/making/${dispute.id}?lang=fa`,
    {
      waitUntil: "domcontentloaded",
    },
  );
  await openCustomerTab(customer.page, "agreement");
  await panel.getByRole("button", { name: "پرداخت امن" }).click();
  await customer.page.locator("#mock-pay").click();
  await expect(customer.page).toHaveURL(/payment=verified/);

  const started = await artist.context.request.get(
    `${state.apiUrl}/commissions/${dispute.id}/production`,
  );
  expect(started.status()).toBe(200);
  const startBody = await started.json();
  const start = await artist.context.request.post(
    `${state.apiUrl}/commissions/${dispute.id}/production`,
    {
      data: {
        operationId: randomUUID(),
        expectedRevision: startBody.revision,
        type: "start_production",
        data: {},
      },
    },
  );
  expect(start.status(), await start.text()).toBeLessThan(300);

  for (let guard = 0; guard < 12; guard += 1) {
    const viewResponse = await artist.context.request.get(
      `${state.apiUrl}/commissions/${dispute.id}/production`,
    );
    const view = await viewResponse.json();
    const stages = view.stages as Array<{ id: string; state: string }>;
    const current = stages.find((stage) => stage.state === "current");
    const upcoming = stages.filter((stage) => stage.state === "upcoming");
    if (!current || upcoming.length === 0) break;
    const progress = await artist.context.request.post(
      `${state.apiUrl}/commissions/${dispute.id}/production`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: view.revision,
          type: "record_progress",
          data: {
            stageId: current.id,
            description: `پیشرفت آزمایشی ${guard + 1}`,
            visibility: "customer",
            attachmentIds: [],
            advance: true,
          },
        },
      },
    );
    expect(progress.status(), await progress.text()).toBeLessThan(300);
  }

  await artist.page.goto(
    `${state.storefrontUrl}/workshop/${dispute.id}?lang=fa`,
    { waitUntil: "domcontentloaded" },
  );
  const quality = artist.page.locator('[data-testid="quality-control"]');
  await expect(quality).toBeVisible({ timeout: 30_000 });
  await quality.locator("textarea").fill("اثر با توافق هم‌خوان است.");
  await quality.locator('input[type="file"]').setInputFiles(pngPath);
  await quality.getByRole("button", { name: "ثبت کنترل کیفیت" }).click();
  const reveal = artist.page.locator('[data-testid="artwork-reveal-action"]');
  await expect(reveal).toBeVisible({ timeout: 45_000 });
  await reveal.locator("textarea").fill("رونمایی برای گزارش مغایرت");
  await reveal.locator('input[type="file"]').setInputFiles(pngPath);
  await reveal.getByRole("button", { name: "رونمایی اثر" }).click();
  await customer.page.reload({ waitUntil: "domcontentloaded" });
  await openCustomerTab(customer.page, "journey");
  const report = customer.page.locator('[data-testid="discrepancy-report"]');
  await expect(report).toBeVisible({ timeout: 30_000 });
  await report
    .locator("textarea")
    .fill("رنگ تیره‌تر از نمونه پذیرفته‌شده است.");
  await report.locator('input[type="file"]').setInputFiles(pngPath);
  await save(customer.page, "missing-states", "customer-dispute-before-submit");
  await report.getByRole("button", { name: "گزارش مغایرت" }).click();
  await expect(customer.page.getByTestId("production-cases")).toContainText(
    "رنگ تیره‌تر از نمونه پذیرفته‌شده است.",
  );
  await save(customer.page, "missing-states", "customer-dispute-blocking");

  await Promise.all(
    [customer, other, artist, finance].map((session) =>
      session.context.close(),
    ),
  );
});
