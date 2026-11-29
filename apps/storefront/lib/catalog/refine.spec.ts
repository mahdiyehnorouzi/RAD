import assert from "node:assert/strict";
import { test } from "node:test";
import type { Product, PublicCategory } from "@rad/types";
import { defaultCatalogFilters } from "./filters";
import { refineCatalog, resolveCatalogFilters } from "./refine";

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
const painting: PublicCategory = {
  id: "cat-painting",
  slug: "painting",
  name: { fa: "نقاشی", en: "Painting" },
  sortOrder: 1,
  children: [],
};
const categories = [ceramics, painting];

function product(overrides: Partial<Product> & { slug: string }): Product {
  return {
    name: overrides.slug,
    subtitle: "",
    price: "1000000",
    usdPrice: 10,
    color: "#000",
    accent: "#fff",
    shape: "tall",
    category: "ceramics",
    status: "available",
    story: "",
    details: [],
    en: { name: "", subtitle: "", story: "", details: [] },
    ...overrides,
  };
}

test("availability sort puts in-stock works before sold/gone ones, newest first within each group", () => {
  const soldOlder = product({
    slug: "sold-older",
    status: "sold",
    listedAt: 1,
  });
  const availableOlder = product({
    slug: "available-older",
    status: "available",
    listedAt: 2,
  });
  const availableNewer = product({
    slug: "available-newer",
    status: "available",
    listedAt: 3,
  });
  const soldNewer = product({
    slug: "sold-newer",
    status: "sold",
    listedAt: 4,
  });

  const result = refineCatalog(
    [soldOlder, availableOlder, availableNewer, soldNewer],
    { ...defaultCatalogFilters, sort: "availability" },
    "en",
  );

  assert.deepEqual(
    result.map((product) => product.slug),
    ["available-newer", "available-older", "sold-newer", "sold-older"],
  );
});

test("refineCatalog matches a product's subcategory, not just its parent category", () => {
  const mug = product({
    slug: "mug",
    category: "ceramics",
    subcategory: "mugs",
  });
  const bowl = product({
    slug: "bowl",
    category: "ceramics",
    subcategory: null,
  });

  const result = refineCatalog(
    [mug, bowl],
    { ...defaultCatalogFilters, category: "ceramics", subcategory: "mugs" },
    "en",
    categories,
  );

  assert.deepEqual(
    result.map((item) => item.slug),
    ["mug"],
  );
});

test("resolveCatalogFilters drops a category the live Category API does not know", () => {
  const resolved = resolveCatalogFilters(
    { ...defaultCatalogFilters, category: "glassware" },
    [],
    categories,
  );
  assert.equal(resolved.category, "all");
  assert.equal(resolved.subcategory, "all");
});

test("resolveCatalogFilters drops a subcategory that does not belong to the selected category", () => {
  const resolved = resolveCatalogFilters(
    { ...defaultCatalogFilters, category: "painting", subcategory: "mugs" },
    [],
    categories,
  );
  assert.equal(resolved.category, "painting");
  assert.equal(resolved.subcategory, "all");
});

test("resolveCatalogFilters keeps a subcategory that does belong to the selected category", () => {
  const resolved = resolveCatalogFilters(
    { ...defaultCatalogFilters, category: "ceramics", subcategory: "mugs" },
    [],
    categories,
  );
  assert.equal(resolved.category, "ceramics");
  assert.equal(resolved.subcategory, "mugs");
});

test("resolveCatalogFilters clears a stray subcategory when no category is selected", () => {
  const resolved = resolveCatalogFilters(
    { ...defaultCatalogFilters, category: "all", subcategory: "mugs" },
    [],
    categories,
  );
  assert.equal(resolved.subcategory, "all");
});
