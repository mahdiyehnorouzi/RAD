import assert from "node:assert/strict";
import { test } from "node:test";
import { isArtistNotice, shouldSkipDuplicateNotice } from "./index.ts";

test("artist notices are maker and studio messages, not the customer's own actions", () => {
  assert.equal(isArtistNotice("commission_message"), true);
  assert.equal(isArtistNotice("order_confirmed"), true);
  assert.equal(isArtistNotice("order_rejected"), true);
  assert.equal(isArtistNotice("favorite"), false);
  assert.equal(isArtistNotice("cart"), false);
  assert.equal(isArtistNotice("welcome"), false);
  assert.equal(isArtistNotice("order"), false);
});

test("unread studio events collapse, and each artist message is kept", () => {
  assert.equal(shouldSkipDuplicateNotice("commission_quote", true), true);
  assert.equal(shouldSkipDuplicateNotice("commission_quote", false), false);
  assert.equal(shouldSkipDuplicateNotice("commission_message", true), false);
  assert.equal(shouldSkipDuplicateNotice("favorite", true), false);
});

test("commission financial updates are visible and deduplicated while unread", () => {
  for (const kind of [
    "commission_deposit_verified",
    "commission_receipt_submitted",
    "commission_receipt_approved",
    "commission_receipt_rejected",
    "commission_payment_reconciliation",
    "commission_settlement_requested",
    "commission_settlement_verified",
    "commission_refund_updated",
  ]) {
    assert.equal(isArtistNotice(kind), true);
    assert.equal(shouldSkipDuplicateNotice(kind, true), true);
  }
});
