import { expect, test, type Route } from "@playwright/test";
import { E2E_TEST_PRODUCT_SLUGS, urls } from "../support/flows";

test("two concurrent buyers can never both reserve the same 1/1 item", async ({
  browser,
}) => {
  const { storefront } = urls();
  const productSlug = E2E_TEST_PRODUCT_SLUGS.concurrency;

  // Two fully independent guest sessions (separate cookie jars), like two
  // different people on two different phones.
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  // domcontentloaded, not the default "load": Next's dev server keeps
  // HMR's connection open as part of the page, so "load" never fires.
  await Promise.all([
    pageA.goto(`${storefront}/products/${productSlug}?lang=en`, {
      waitUntil: "domcontentloaded",
    }),
    pageB.goto(`${storefront}/products/${productSlug}?lang=en`, {
      waitUntil: "domcontentloaded",
    }),
  ]);

  // Wait for BOTH independent sessions to finish hydration and cart loading
  // before either can obtain the hold. A faster buyer must not reserve the
  // product while the slower buyer is still showing a disabled loading CTA.
  const buttonA = pageA.getByRole("button", { name: /add to bag/i });
  const buttonB = pageB.getByRole("button", { name: /add to bag/i });
  await Promise.all([
    expect(buttonA).toBeEnabled({ timeout: 30_000 }),
    expect(buttonB).toBeEnabled({ timeout: 30_000 }),
  ]);

  // Stage each real browser POST until both buyers reach the API boundary.
  // Never mock the response or bypass the UI: release the original requests
  // together so this always exercises backend reservation concurrency.
  const arrived = new Set<"A" | "B">();
  let releaseBoth: (proceed: boolean) => void = () => {};
  const bothReady = new Promise<boolean>((resolve) => {
    releaseBoth = resolve;
  });
  const waitForOtherBuyer = (buyer: "A" | "B") => async (route: Route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    arrived.add(buyer);
    if (arrived.size === 2) releaseBoth(true);
    if (await bothReady) await route.continue();
    else await route.abort();
  };
  await Promise.all([
    pageA.route("**/backend/cart/items", waitForOtherBuyer("A")),
    pageB.route("**/backend/cart/items", waitForOtherBuyer("B")),
  ]);

  const clickAddAndWait = async (
    page: typeof pageA,
    button: typeof buttonA,
  ) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes("/backend/cart/items") &&
          res.request().method() === "POST",
        { timeout: 30_000 },
      ),
      button.click(),
    ]);
    return response;
  };

  try {
    const [responseA, responseB] = await Promise.all([
      clickAddAndWait(pageA, buttonA),
      clickAddAndWait(pageB, buttonB),
    ]);
    // Exactly one request acquires the hold; the other is a real API conflict.
    expect(arrived.size).toBe(2);
    expect([responseA.status(), responseB.status()].sort()).toEqual([201, 409]);
  } finally {
    // Unblock a pending route if the other buyer failed to issue its POST.
    releaseBoth(false);
  }

  // Let the React state update from each POST's response settle before
  // reading button text/error copy.
  await Promise.all([
    pageA
      .getByRole("button", { name: "In your bag" })
      .or(
        pageA.getByText(
          /took this work|another collector|currently reserved|sold/i,
        ),
      )
      .first()
      .waitFor(),
    pageB
      .getByRole("button", { name: "In your bag" })
      .or(
        pageB.getByText(
          /took this work|another collector|currently reserved|sold/i,
        ),
      )
      .first()
      .waitFor(),
  ]);

  const inBagA = await pageA
    .getByRole("button", { name: "In your bag" })
    .count();
  const inBagB = await pageB
    .getByRole("button", { name: "In your bag" })
    .count();

  // Exactly one of the two browser sessions actually got the hold.
  expect(inBagA + inBagB).toBe(1);

  if (inBagB === 1) {
    await expect(
      pageA
        .getByText(/took this work|another collector|currently reserved|sold/i)
        .first(),
    ).toBeVisible();
  } else {
    await expect(
      pageB
        .getByText(/took this work|another collector|currently reserved|sold/i)
        .first(),
    ).toBeVisible();
  }

  // Server-side truth: the product is held (publicly shown as "sold" while
  // on hold — see AGENTS.md), never left simultaneously purchasable by both.
  // `heldBy` is internal and never exposed by the public catalog response,
  // so `holdExpiresAt` is the externally-visible proof of a real hold.
  const api = urls().api;
  const product = await (
    await pageA.request.get(`${api}/products/${productSlug}`)
  ).json();
  expect(product.status).toBe("sold");
  expect(product.reservedUntil).toBeTruthy();

  await contextA.close();
  await contextB.close();
});
