import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHomePath, journeyNavLinksForPath } from "./journey-nav";

describe("journeyNavLinksForPath", () => {
  it("shows both links on the homepage, product pages, about, and collaboration", () => {
    assert.equal(journeyNavLinksForPath("/"), "both");
    assert.equal(journeyNavLinksForPath("/products/cobalt-fold-bowl"), "both");
    assert.equal(journeyNavLinksForPath("/about"), "both");
    assert.equal(journeyNavLinksForPath("/collaboration"), "both");
  });

  it("shows only custom commission on the ready-made listing", () => {
    assert.equal(journeyNavLinksForPath("/products"), "custom");
  });

  it("shows only ready-made artworks on the custom commission introduction", () => {
    assert.equal(journeyNavLinksForPath("/studio"), "ready");
  });

  it("hides both links through purchasing, account, and commission flows", () => {
    for (const path of [
      "/cart",
      "/checkout",
      "/checkout/order-1",
      "/account",
      "/account/making",
      "/orders",
      "/orders/abc",
      "/making",
      "/making/12",
      "/studio/start",
    ]) {
      assert.equal(journeyNavLinksForPath(path), "none", path);
    }
  });

  it("treats a trailing slash as the same route", () => {
    assert.equal(journeyNavLinksForPath("/products/"), "custom");
    assert.equal(isHomePath("/"), true);
    assert.equal(isHomePath("/about"), false);
  });
});
