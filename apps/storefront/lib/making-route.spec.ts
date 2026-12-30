import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { workshopRoute, commissionPollingRoute } from "./making-route";

describe("workshopRoute", () => {
  test("matches workshop paths only", () => {
    assert.equal(workshopRoute("/workshop"), true);
    assert.equal(workshopRoute("/workshop/RAD-M-1"), true);
    assert.equal(workshopRoute("/fa/workshop"), true);
    assert.equal(workshopRoute("/account/making"), false);
    assert.equal(workshopRoute("/making/RAD-M-1"), false);
    assert.equal(workshopRoute("/studio/start"), false);
  });
});

test("commission polling is restricted to commission list/detail and workshop", () => {
  for (const path of [
    "/making",
    "/making/RAD-M-1",
    "/account/making",
    "/en/workshop/RAD-M-1",
    "/fa/account/making",
  ])
    assert.equal(commissionPollingRoute(path), true, path);
  for (const path of [
    "/account",
    "/orders/123",
    "/favorites",
    "/studio/start",
    "/account/making-other",
    "/products",
  ])
    assert.equal(commissionPollingRoute(path), false, path);
});
