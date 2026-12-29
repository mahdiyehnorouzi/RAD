import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUDGET_OPTIONS,
  DESIGNER_COLORS,
  FINISH_OPTIONS,
  MIN_BUDGET_TOMAN,
  PATTERN_OPTIONS,
  resolveFormParam,
} from "./const";
import {
  migrateBudgetId,
  migrateSizeId,
  splitLegacyColorTokens,
} from "./const/preference-migrate";

test("resolveFormParam maps studio category cards onto designer forms", () => {
  assert.equal(resolveFormParam("mug"), "mug");
  assert.equal(resolveFormParam("chocolate"), "chocolate");
  assert.equal(resolveFormParam("vase"), "vase");
  assert.equal(resolveFormParam("container"), "mug");
  assert.equal(resolveFormParam("not-a-form"), "");
  assert.equal(resolveFormParam(null), "");
});

test("color picker no longer mixes finish or pattern tokens", () => {
  const ids: string[] = DESIGNER_COLORS.map((color) => color.id);
  assert.equal(ids.includes("matte"), false);
  assert.equal(ids.includes("gloss"), false);
  assert.equal(ids.includes("speckled"), false);
  assert.equal(ids.includes("textured"), false);
});

test("legacy mixed colors split into independent finish and pattern fields", () => {
  assert.deepEqual(
    splitLegacyColorTokens(["#d89e89", "matte", "speckled", "gloss"]),
    { colors: ["#d89e89"], finish: "matte", pattern: "speckled" },
  );
});

test("budget ranges start at 1,000,000 toman and keep structured ids", () => {
  assert.equal(MIN_BUDGET_TOMAN, 1_000_000);
  assert.ok(BUDGET_OPTIONS.every((option) => option.minToman >= 1_000_000));
  assert.deepEqual(
    BUDGET_OPTIONS.map((option) => option.id),
    ["1-2", "2-5", "5-10", "over-10", "consult"],
  );
  assert.equal(migrateBudgetId("under-3"), "2-5");
  assert.equal(migrateBudgetId("1-2"), "1-2");
});

test("legacy exact dimensions restore as a custom size", () => {
  assert.equal(migrateSizeId("", undefined, "20", "15", ""), "custom");
  assert.equal(migrateSizeId("medium", undefined, "", "", ""), "medium");
});

test("finish and pattern cards use the dedicated studio preference photos", () => {
  assert.deepEqual(
    FINISH_OPTIONS.map((option) => [option.id, option.image]),
    [
      ["matte", "/studio/finish-matte.webp"],
      ["gloss", "/studio/finish-glossy.webp"],
      ["natural", "/studio/finish-natural.webp"],
    ],
  );
  assert.deepEqual(
    PATTERN_OPTIONS.map((option) => [option.id, option.image]),
    [
      ["plain", "/studio/texture-plain.webp"],
      ["speckled", "/studio/texture-speckled.webp"],
      ["textured", "/studio/texture-textured.webp"],
    ],
  );
});
