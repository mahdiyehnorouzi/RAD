import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { commissionDetailFetchKey, readCommissionTab } from "./commission-tabs";

test("deep links select a known tab and ignore unknown values", () => {
  assert.equal(readCommissionTab("?lang=fa&tab=agreement"), "agreement");
  assert.equal(readCommissionTab("", "#journey"), "journey");
  assert.equal(readCommissionTab("", "#conversation"), "conversation");
  assert.equal(readCommissionTab("?tab=summary"), "summary");
  assert.equal(readCommissionTab("?tab=payments"), "summary");
  assert.equal(readCommissionTab(""), "summary");
});

test("the commission fetch key ignores the selected tab", () => {
  const key = commissionDetailFetchKey("c-1", "user-1");
  assert.equal(key, commissionDetailFetchKey("c-1", "user-1"));
  assert.equal(key.includes("agreement"), false);
});

test("the detail request effect does not depend on the selected tab", () => {
  const source = readFileSync(
    new URL("./commission-detail.tsx", import.meta.url),
    "utf8",
  );
  const effect = source.slice(
    source.indexOf("/* commission-fetch */"),
    source.indexOf("/* commission-fetch-end */"),
  );
  assert.match(effect, /\[demo, id, userId\]/);
  assert.equal(effect.includes("setTab"), false);
  assert.equal(effect.includes("tab"), false);
});
