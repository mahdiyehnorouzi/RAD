import assert from "node:assert/strict";
import test from "node:test";
import { parseCommissionTransferDate } from "./commission-payment-date";

test("date-only transfer evidence keeps its selected calendar day in local timezones", () => {
  assert.equal(
    parseCommissionTransferDate("2026-12-07")?.toISOString(),
    "2026-12-07T12:00:00.000Z",
  );
  assert.equal(parseCommissionTransferDate("2026-02-30"), null);
});

test("timestamp transfer evidence preserves the submitted instant", () => {
  assert.equal(
    parseCommissionTransferDate("2026-12-07T09:30:00.000Z")?.toISOString(),
    "2026-12-07T09:30:00.000Z",
  );
  assert.equal(parseCommissionTransferDate(undefined), null);
});
