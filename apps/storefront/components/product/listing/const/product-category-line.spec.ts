import assert from "node:assert/strict";
import { test } from "node:test";
import { productCategoryLine } from "./product-category-line";

const labels: Record<string, { fa: string; en: string }> = {
  ceramics: { fa: "ظروف سرامیکی", en: "Ceramics" },
  mugs: { fa: "فنجان", en: "Mugs" },
};

const labelOf = (slug: string | null | undefined, locale: "fa" | "en") =>
  slug ? (labels[slug]?.[locale] ?? slug) : "";

test("productCategoryLine joins category and subcategory", () => {
  assert.equal(
    productCategoryLine(
      { category: "ceramics", subcategory: "mugs" },
      labelOf,
      "fa",
    ),
    "ظروف سرامیکی | فنجان",
  );
});

test("productCategoryLine omits the separator when subcategory is missing", () => {
  assert.equal(
    productCategoryLine({ category: "ceramics" }, labelOf, "fa"),
    "ظروف سرامیکی",
  );
});
