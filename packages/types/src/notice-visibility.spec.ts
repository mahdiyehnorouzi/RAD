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
    "commission_production_started",
    "commission_production_progress",
    "commission_feedback_requested",
    "commission_delay_reported",
    "commission_change_proposed",
    "commission_change_decided",
    "commission_production_suspended",
    "commission_remake_requested",
    "commission_dispute_updated",
    "commission_artwork_ready",
    "commission_artwork_revealed",
    "commission_packaging_completed",
    "commission_dispatched",
    "commission_delivery_confirmed",
    "commission_damage_reported",
    "commission_completed",
  ]) {
    assert.equal(isArtistNotice(kind), true);
    assert.equal(shouldSkipDuplicateNotice(kind, true), true);
  }
});
