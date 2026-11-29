import {
  isPurchasableStatus,
  type Locale,
  type Product,
  type PublicCategory,
  type Vendor,
} from "@rad/types";
import { priceToNumber } from "@/lib/money";
import type {
  CatalogFilters,
  CatalogSort,
  StatusFilter,
} from "@/lib/catalog/filters";
import { isShopStatus, isUpcomingStatus } from "@/lib/catalog/product-status";
import { normalizeQuery, productMatchesQuery } from "@/lib/catalog/search";

export type CatalogArtist = {
  key: string;
  name: { fa: string; en: string };
  count: number;
};

/**
 * URL key for an artist. Built from the English name so links read well and
 * stay the same whether the list came from the API or the offline registry.
 */
function artistKey(vendor: Pick<Vendor, "id" | "displayNameEn">) {
  const slug = vendor.displayNameEn
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || vendor.id.toLowerCase().slice(0, 64);
}

/** Artists with at least one work in `products`, in first-seen order. */
export function catalogArtists(products: Product[]): CatalogArtist[] {
  const byKey = new Map<string, CatalogArtist>();
  for (const product of products) {
    if (!product.vendor) continue;
    const key = artistKey(product.vendor);
    const current = byKey.get(key);
    if (current) current.count += 1;
    else {
      byKey.set(key, {
        key,
        name: {
          fa: product.vendor.displayName,
          en: product.vendor.displayNameEn,
        },
        count: 1,
      });
    }
  }
  return [...byKey.values()];
}

export function shopFloor(products: Product[]) {
  return products.filter((product) => isShopStatus(product.status));
}

/**
 * Drops an artist the collection does not know, and a category/subcategory
 * the live Category API does not know (or that isn't active, or whose
 * subcategory doesn't belong to the selected category) — so a stale or
 * tampered link shows every work instead of none, the same way an unknown
 * artist already does.
 */
export function resolveCatalogFilters(
  filters: CatalogFilters,
  products: Product[],
  categories: PublicCategory[] = [],
): CatalogFilters {
  let resolved = filters;
  if (resolved.artist !== "all") {
    const knownArtist = products.some(
      (product) =>
        product.vendor && artistKey(product.vendor) === resolved.artist,
    );
    if (!knownArtist) resolved = { ...resolved, artist: "all" };
  }
  if (resolved.category !== "all") {
    const category = categories.find((item) => item.slug === resolved.category);
    if (!category) {
      resolved = { ...resolved, category: "all", subcategory: "all" };
    } else if (
      resolved.subcategory !== "all" &&
      !category.children.some((child) => child.slug === resolved.subcategory)
    ) {
      resolved = { ...resolved, subcategory: "all" };
    }
  } else if (resolved.subcategory !== "all") {
    resolved = { ...resolved, subcategory: "all" };
  }
  return resolved;
}

function matchesStatus(product: Product, status: StatusFilter) {
  if (status === "all") return true;
  if (status === "upcoming") return isUpcomingStatus(product.status);
  return product.status === status;
}

function matchesPrice(product: Product, filters: CatalogFilters) {
  if (filters.minPrice === null && filters.maxPrice === null) return true;
  const amount = priceToNumber(product.price);
  if (!amount) return false;
  if (filters.minPrice !== null && amount < filters.minPrice) return false;
  if (filters.maxPrice !== null && amount > filters.maxPrice) return false;
  return true;
}

/** Newest-created first, breaking ties by RAD number (stable, not last-updated). */
export function newestFirst(a: Product, b: Product) {
  return (
    (b.listedAt ?? 0) - (a.listedAt ?? 0) ||
    (b.radNumber ?? 0) - (a.radNumber ?? 0)
  );
}

/** In-stock works first, then newest within each group. */
function availabilityFirst(a: Product, b: Product) {
  return (
    Number(isPurchasableStatus(b.status)) -
      Number(isPurchasableStatus(a.status)) || newestFirst(a, b)
  );
}

const comparators: Record<CatalogSort, (a: Product, b: Product) => number> = {
  newest: newestFirst,
  oldest: (a, b) => newestFirst(b, a),
  availability: availabilityFirst,
  "price-asc": (a, b) =>
    priceToNumber(a.price) - priceToNumber(b.price) || newestFirst(a, b),
  "price-desc": (a, b) =>
    priceToNumber(b.price) - priceToNumber(a.price) || newestFirst(a, b),
};

/** Filters and orders shop-floor works exactly as `/products` shows them. */
export function refineCatalog(
  products: Product[],
  filters: CatalogFilters,
  locale: Locale,
  categories: PublicCategory[] = [],
) {
  const query = normalizeQuery(filters.query, locale);
  return products
    .filter(
      (product) =>
        (filters.category === "all" || product.category === filters.category) &&
        (filters.subcategory === "all" ||
          product.subcategory === filters.subcategory) &&
        matchesStatus(product, filters.status) &&
        (filters.artist === "all" ||
          (product.vendor && artistKey(product.vendor) === filters.artist)) &&
        matchesPrice(product, filters) &&
        productMatchesQuery(product, query, locale, categories),
    )
    .sort(comparators[filters.sort]);
}
