import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyCatalogFilters,
  defaultCatalogFilters,
  hasRefinements,
  parseCatalogFilters,
} from "./filters";

test("a well-shaped category and subcategory pass through parsing unvalidated (existence is checked later, against live categories)", () => {
  const filters = parseCatalogFilters({
    category: "ceramics",
    subcategory: "mugs",
  });
  assert.equal(filters.category, "ceramics");
  assert.equal(filters.subcategory, "mugs");
});

test("a malformed category or subcategory falls back to all", () => {
  const filters = parseCatalogFilters({
    category: "<script>",
    subcategory: "سفال",
  });
  assert.equal(filters.category, "all");
  assert.equal(filters.subcategory, "all");
});

test("missing category/subcategory params default to all", () => {
  const filters = parseCatalogFilters({});
  assert.equal(filters.category, "all");
  assert.equal(filters.subcategory, "all");
});

test("applyCatalogFilters writes and clears the subcategory key the same way it does category", () => {
  const withSub = applyCatalogFilters(new URLSearchParams(), {
    ...defaultCatalogFilters,
    category: "ceramics",
    subcategory: "mugs",
  });
  assert.equal(withSub.get("subcategory"), "mugs");

  const cleared = applyCatalogFilters(
    new URLSearchParams(),
    defaultCatalogFilters,
  );
  assert.equal(cleared.get("subcategory"), null);
});

test("a subcategory alone counts as a refinement", () => {
  assert.equal(
    hasRefinements({ ...defaultCatalogFilters, subcategory: "mugs" }),
    true,
  );
  assert.equal(hasRefinements(defaultCatalogFilters), false);
});
