import assert from "node:assert/strict";
import { test } from "node:test";
import type { PublicCategory } from "@rad/types";
import { artworkCategoryById, categoryLabelFrom } from "./artwork";

const ceramics: PublicCategory = {
  id: "cat-ceramics",
  slug: "ceramics",
  name: { fa: "سفال و سرامیک", en: "Ceramics" },
  sortOrder: 0,
  children: [
    {
      id: "cat-mugs",
      slug: "mugs",
      name: { fa: "ماگ", en: "Mugs" },
      sortOrder: 0,
    },
  ],
};
const categories = [ceramics];

test("categoryLabelFrom resolves a root category's name", () => {
  assert.equal(categoryLabelFrom(categories, "ceramics", "en"), "Ceramics");
  assert.equal(
    categoryLabelFrom(categories, "ceramics", "fa"),
    "سفال و سرامیک",
  );
});

test("categoryLabelFrom resolves a subcategory's name", () => {
  assert.equal(categoryLabelFrom(categories, "mugs", "en"), "Mugs");
});

test("categoryLabelFrom falls back to the raw slug for a category the API does not know (legacy data)", () => {
  assert.equal(categoryLabelFrom(categories, "glassware", "en"), "glassware");
});

test("categoryLabelFrom returns an empty string for an absent slug", () => {
  assert.equal(categoryLabelFrom(categories, "", "en"), "");
});

test("artworkCategoryById returns undefined for a category with no configured preview/filter fields", () => {
  assert.equal(artworkCategoryById("glassware"), undefined);
});

test("artworkCategoryById returns the configured entry for a known category", () => {
  assert.equal(artworkCategoryById("ceramics")?.visual, "vessel");
});
