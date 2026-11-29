import assert from "node:assert/strict";
import { test } from "node:test";
import { mergePassport } from "./merge-passport";

test("a patch field overwrites the matching stored field", () => {
  const current = { unexpectedChanges: { fa: "قدیمی", en: "old" } };
  const merged = mergePassport(current, {
    unexpectedChanges: { fa: "جدید", en: "new" },
  });
  assert.deepEqual(merged.unexpectedChanges, { fa: "جدید", en: "new" });
});

test("a field the patch does not mention keeps its stored value untouched", () => {
  const current = {
    unexpectedChanges: { fa: "ثابت", en: "stays" },
    construction: [{ src: "/a.webp", note: { fa: "", en: "" } }],
  };
  const merged = mergePassport(current, {
    unexpectedChanges: { fa: "تغییر کرد", en: "changed" },
  });
  assert.deepEqual(merged.construction, current.construction);
});

test("a property outside the known Passport DTO shape survives a save that never mentions it", () => {
  const current = { futureField: "seeded by hand, not yet in the DTO" };
  const merged = mergePassport(current, {
    unexpectedChanges: { fa: "x", en: "y" },
  });
  assert.equal(merged.futureField, "seeded by hand, not yet in the DTO");
});

test("null or non-object stored state is treated as empty, not thrown on", () => {
  assert.deepEqual(mergePassport(null, { care: "x" }), { care: "x" });
  assert.deepEqual(mergePassport(undefined, { care: "x" }), { care: "x" });
});
