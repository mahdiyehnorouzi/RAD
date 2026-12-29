import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { workshopRoute } from "./making-route";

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
