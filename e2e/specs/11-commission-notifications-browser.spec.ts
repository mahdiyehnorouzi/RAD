import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import {
  expect,
  test,
  type Browser,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { readRuntimeState } from "../support/state";

const widths = [375, 390, 768, 1024, 1280, 1440];

function token(
  id: string,
  role: string,
  adminRole: string | null,
  secret: string,
) {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({ sub: id, role, adminRole, iat: now, exp: now + 3600 }),
  ).toString("base64url");
  const body = `${header}.${payload}`;
  const signature = createHmac("sha256", secret)
    .update(body)
    .digest("base64url");
  return `${body}.${signature}`;
}

async function openAs(
  browser: Browser,
  id: string,
  role: string,
  adminRole: string | null,
  viewport = 1280,
) {
  const state = readRuntimeState();
  const context = await browser.newContext({
    viewport: { width: viewport, height: 900 },
    reducedMotion: "reduce",
  });
  await context.addCookies(
    [state.apiUrl, state.storefrontUrl, state.adminUrl].map((url) => ({
      name: "rad.auth",
      value: token(id, role, adminRole, state.jwtSecret),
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
  direction: "rtl" | "ltr",
) {
  await page.setViewportSize({ width, height: 900 });
  const dir = testInfo.outputPath("phase6-screenshots");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${label}-${direction}-${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(`${label}-${direction}-${width}px`, {
    path: file,
    contentType: "image/png",
  });
  const metrics = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
    direction: getComputedStyle(document.documentElement).direction,
  }));
  expect(metrics.direction).toBe(direction);
  expect(metrics.document).toBeLessThanOrEqual(metrics.viewport + 1);
}

test("commission notifications persist, aggregate, retry, and stay authorized", async ({
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const customer = await openAs(browser, "e2e-customer", "customer", null);
  const manager = await openAs(browser, "e2e-manager", "admin", "manager");
  const viewer = await openAs(browser, "e2e-viewer", "admin", "viewer");
  const state = customer.state;
  const db = new Client({ connectionString: state.databaseUrl });
  await db.connect();
  await db.query(`UPDATE "User" SET phone=$2 WHERE id=$1`, [
    "e2e-customer",
    "09121111111",
  ]);
  await db.query(`UPDATE "User" SET phone=$2 WHERE id=$1`, [
    "e2e-manager",
    "09122222222",
  ]);
  await db.query(`UPDATE "User" SET phone=$2 WHERE id=$1`, [
    "e2e-finance",
    "09123333333",
  ]);
  await db.query(`UPDATE "User" SET phone=$2 WHERE id=$1`, [
    "e2e-assigned-artist",
    "09124444444",
  ]);
  await db.query(
    `UPDATE "ArtistProfile" SET "autoAssignEnabled"=true, available=true, capacity=30 WHERE "artistId"='e2e-assigned-artist'`,
  );
  await db.query(
    `UPDATE "ArtistProfile" SET "autoAssignEnabled"=false WHERE "artistId"='e2e-unassigned-artist'`,
  );

  const operationId = randomUUID();
  const created = await customer.context.request.post(
    `${state.apiUrl}/commissions`,
    {
      data: {
        operationId,
        customerName: "E2E Customer",
        title: { fa: "اعلان آزمایشی", en: "Notification QA" },
        brief: {
          concept: "اعلان آزمایشی",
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
  const repeat = await customer.context.request.post(
    `${state.apiUrl}/commissions`,
    {
      data: {
        operationId,
        customerName: "E2E Customer",
        title: { fa: "اعلان آزمایشی", en: "Notification QA" },
        brief: commission.brief,
        acceptedPolicies: {
          custom: "2026-11-09",
          terms: "2026-11-09",
          privacy: "2026-09-27",
        },
      },
    },
  );
  expect([200, 201, 409]).toContain(repeat.status());

  const listed = await manager.context.request.get(
    `${state.apiUrl}/admin/commission-notifications?commissionId=${commission.id}`,
  );
  expect(listed.status()).toBe(200);
  const body = await listed.json();
  expect(
    body.items.some(
      (item: { templateKey: string }) =>
        item.templateKey === "commission.registered.customer",
    ),
  ).toBe(true);
  expect(
    (
      await viewer.context.request.get(
        `${state.apiUrl}/admin/commission-notifications`,
      )
    ).status(),
  ).toBe(403);

  for (const text of ["اول", "دوم", "سوم"]) {
    const message = await customer.context.request.post(
      `${state.apiUrl}/commissions/${commission.id}/messages`,
      {
        data: {
          operationId: randomUUID(),
          body: { fa: `پیام ${text}`, en: text },
        },
      },
    );
    expect(message.status(), await message.text()).toBeLessThan(400);
  }
  const aggregated = await db.query(
    `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "commissionId"=$1 AND "templateKey"='commission.message.artist'`,
    [commission.id],
  );
  expect(aggregated.rows[0].count).toBe(1);

  const note = await manager.context.request.post(
    `${state.apiUrl}/admin/commissions/${commission.id}/messages`,
    {
      data: {
        operationId: randomUUID(),
        internal: true,
        body: { fa: "یادداشت داخلی", en: "private" },
      },
    },
  );
  expect(note.status(), await note.text()).toBeLessThan(400);
  const customerSms = await db.query(
    `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "commissionId"=$1 AND "templateKey"='commission.message.customer'`,
    [commission.id],
  );
  expect(customerSms.rows[0].count).toBe(0);

  const testResult = await manager.context.request.post(
    `${state.apiUrl}/admin/commission-notifications/test-result`,
    {
      data: { outcome: "transient", category: "timeout" },
    },
  );
  expect(testResult.status(), await testResult.text()).toBeLessThan(400);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const pending = await db.query(
      `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "commissionId"=$1 AND status IN ('pending','processing')`,
      [commission.id],
    );
    if (pending.rows[0].count === 0) break;
    const processed = await manager.context.request.post(
      `${state.apiUrl}/admin/commission-notifications/process`,
    );
    expect(processed.status(), await processed.text()).toBeLessThan(400);
  }
  const retrying = await db.query(
    `SELECT status FROM "CommissionNotification" WHERE "commissionId"=$1 AND status='retry_scheduled'`,
    [commission.id],
  );
  expect(retrying.rowCount).toBeGreaterThan(0);
  const restored = await manager.context.request.post(
    `${state.apiUrl}/admin/commission-notifications/test-result`,
    {
      data: { outcome: "submitted", reference: "4242" },
    },
  );
  expect(restored.status(), await restored.text()).toBeLessThan(400);
  await db.query(
    `UPDATE "CommissionNotification" SET "nextAttemptAt"=now() WHERE "commissionId"=$1 AND status='retry_scheduled'`,
    [commission.id],
  );
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const waiting = await db.query(
      `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "commissionId"=$1 AND status='retry_scheduled' AND "nextAttemptAt"<=now()`,
      [commission.id],
    );
    if (waiting.rows[0].count === 0) break;
    const processed = await manager.context.request.post(
      `${state.apiUrl}/admin/commission-notifications/process`,
    );
    expect(processed.status(), await processed.text()).toBeLessThan(400);
  }
  const submitted = await db.query(
    `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "commissionId"=$1 AND "providerReference"='4242'`,
    [commission.id],
  );
  expect(submitted.rows[0].count).toBeGreaterThan(0);

  await db.query(
    `UPDATE "Commission" SET "createdAt"=now() - interval '25 hours' WHERE id=$1`,
    [commission.id],
  );
  const sla = await manager.context.request.post(
    `${state.apiUrl}/admin/commission-notifications/evaluate-sla`,
  );
  expect(sla.status(), await sla.text()).toBeLessThan(400);
  const again = await manager.context.request.post(
    `${state.apiUrl}/admin/commission-notifications/evaluate-sla`,
  );
  expect((await again.json()).created).toBe(0);

  await manager.page.goto(
    `${state.adminUrl}/commissions?opened=${Date.now()}#commissions/${commission.id}`,
  );
  await manager.page.getByRole("tab", { name: "اعلان‌ها" }).click();
  await expect(
    manager.page.getByTestId("commission-notifications"),
  ).toBeVisible();
  for (const width of widths)
    await shot(manager.page, testInfo, "admin-notifications", width, "rtl");

  const loggedOut = await browser.newContext({
    viewport: { width: 390, height: 900 },
  });
  const loggedOutPage = await loggedOut.newPage();
  await loggedOutPage.goto(
    `${state.storefrontUrl}/fa/making/${commission.id}`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(loggedOutPage.locator("form.auth-stack")).toBeVisible();
  await expect(loggedOutPage.locator("#login-phone")).toBeVisible();
  await loggedOutPage.goto(`${state.storefrontUrl}/fa/account/notifications`, {
    waitUntil: "domcontentloaded",
  });
  for (const width of widths)
    await shot(
      loggedOutPage,
      testInfo,
      "storefront-notifications-fa",
      width,
      "rtl",
    );
  await loggedOutPage.goto(`${state.storefrontUrl}/en/account/notifications`, {
    waitUntil: "domcontentloaded",
  });
  for (const width of widths)
    await shot(
      loggedOutPage,
      testInfo,
      "storefront-notifications-en",
      width,
      "ltr",
    );

  const other = await openAs(browser, "e2e-other-customer", "customer", null);
  const denied = await other.context.request.get(
    `${state.apiUrl}/commissions/${commission.id}`,
  );
  expect(denied.status()).toBe(404);
  const assignedArtistId = commission.lifecycle?.assignedArtistId as
    string | null | undefined;
  const strangerId =
    assignedArtistId === "e2e-unassigned-artist"
      ? "e2e-assigned-artist"
      : "e2e-unassigned-artist";
  const stranger = await openAs(browser, strangerId, "artist", null);
  const artistDenied = await stranger.context.request.get(
    `${state.apiUrl}/commissions/workshop/${commission.id}`,
  );
  expect([403, 404]).toContain(artistDenied.status());

  await loggedOutPage.goto(
    `${state.storefrontUrl}/fa/account/login?returnTo=${encodeURIComponent("https://evil.example")}`,
    { waitUntil: "domcontentloaded" },
  );
  expect(await loggedOutPage.locator('a[href*="evil.example"]').count()).toBe(
    0,
  );
  await loggedOutPage.goto(
    `${state.storefrontUrl}/en/making/${commission.id}`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(loggedOutPage.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(loggedOutPage.locator("form.auth-stack")).toBeVisible();
  await expect(loggedOutPage.locator("#login-phone")).toBeVisible();
  await loggedOut.addCookies([
    {
      name: "rad.auth",
      value: token("e2e-customer", "customer", null, state.jwtSecret),
      url: state.storefrontUrl,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await loggedOutPage.goto(
    `${state.storefrontUrl}/fa/making/${commission.id}`,
    { waitUntil: "domcontentloaded" },
  );
  await expect(
    loggedOutPage.getByRole("heading", { name: "اعلان آزمایشی" }),
  ).toBeVisible();

  const listedAgain = await manager.context.request.get(
    `${state.apiUrl}/admin/commission-notifications?commissionId=${commission.id}`,
  );
  const notificationId = (await listedAgain.json()).items[0]?.id as string;
  const viewerRetry = await viewer.context.request.post(
    `${state.apiUrl}/admin/commission-notifications/${notificationId}/retry`,
    { data: { reason: "تلاش غیرمجاز" } },
  );
  expect(viewerRetry.status()).toBe(403);

  if (assignedArtistId) {
    const current = await customer.context.request.get(
      `${state.apiUrl}/commissions/${commission.id}`,
    );
    const revision = (await current.json()).lifecycle.revision as number;
    const moved = await manager.context.request.post(
      `${state.apiUrl}/admin/commissions/${commission.id}/commands`,
      {
        data: {
          operationId: randomUUID(),
          expectedRevision: revision,
          type: "assign",
          data: {
            artistId: strangerId,
            reason: {
              fa: "انتقال آزمایشی اعلان",
              en: "notification reassignment",
            },
          },
        },
      },
    );
    expect(moved.status(), await moved.text()).toBeLessThan(400);
    const former = await openAs(browser, assignedArtistId, "artist", null);
    const formerDenied = await former.context.request.get(
      `${state.apiUrl}/commissions/workshop/${commission.id}`,
    );
    expect([403, 404]).toContain(formerDenied.status());
    const stale = await db.query(
      `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "commissionId"=$1 AND "recipientUserId"=$2 AND status IN ('pending','retry_scheduled') AND "templateKey" IN ('commission.assigned.artist','commission.reassigned.artist','commission.message.artist')`,
      [commission.id, assignedArtistId],
    );
    expect(stale.rows[0].count).toBe(0);
    await former.context.close();
  }

  await db.end();
  await customer.context.close();
  await manager.context.close();
  await viewer.context.close();
  await stranger.context.close();
  await other.context.close();
  await loggedOut.close();
});
