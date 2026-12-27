import assert from "node:assert/strict";
import test from "node:test";
import { selectCommissionDetail } from "./select-commission-detail";

const message = (id: string, createdAt: number) => ({ id, createdAt });

test("a detail response with the reveal replaces a stale list that has no reveal", () => {
  const cached = {
    updatedAt: 10,
    messages: [message("m1", 1)],
    lifecycle: { revision: 2, phase: "making" },
    reveals: [],
  };
  const remote = {
    updatedAt: 11,
    messages: [message("m1", 1)],
    lifecycle: { revision: 3, phase: "fulfillment" },
    reveals: [{ id: "reveal-1" }],
  };
  const selected = selectCommissionDetail(cached, remote);
  assert.deepEqual(selected?.reveals, [{ id: "reveal-1" }]);
  assert.equal(selected?.lifecycle.phase, "fulfillment");
  assert.equal(selected?.messages.length, 1);
});

test("an older detail response does not replace newer cached workflow state", () => {
  const cached = {
    updatedAt: 20,
    messages: [message("m1", 1)],
    lifecycle: { revision: 4, phase: "fulfillment" },
    reveals: [{ id: "reveal-1" }],
  };
  const remote = {
    updatedAt: 10,
    messages: [message("m1", 1), message("m2", 2)],
    lifecycle: { revision: 2, phase: "making" },
    reveals: [],
  };
  const selected = selectCommissionDetail(cached, remote);
  assert.equal(selected?.lifecycle.phase, "fulfillment");
  assert.deepEqual(selected?.reveals, [{ id: "reveal-1" }]);
  assert.deepEqual(
    selected?.messages.map((item) => item.id),
    ["m1", "m2"],
  );
});

test("equal timestamps keep both message ids and the higher lifecycle revision", () => {
  const cached = {
    updatedAt: 30,
    messages: [message("artist", 2)],
    lifecycle: { revision: 1 },
  };
  const remote = {
    updatedAt: 30,
    messages: [message("customer", 3)],
    lifecycle: { revision: 2 },
  };
  const selected = selectCommissionDetail(cached, remote);
  assert.equal(selected?.lifecycle.revision, 2);
  assert.deepEqual(
    selected?.messages.map((item) => item.id),
    ["artist", "customer"],
  );
});
