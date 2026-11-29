import type { Locale, Product, PublicCategory } from "@rad/types";
import { categoryLabelFrom } from "@/lib/catalog/artwork";
import { productCopy } from "@/lib/catalog/products";

/** One header-search result, already in the visitor's language. */
export type SearchHit = { slug: string; name: string; subtitle: string };

export function normalizeQuery(query: string, locale: Locale) {
  return query.trim().toLocaleLowerCase(locale);
}

/** `normalized` must come from {@link normalizeQuery}. Empty matches everything. */
export function productMatchesQuery(
  product: Product,
  normalized: string,
  locale: Locale,
  categories: PublicCategory[] = [],
) {
  if (!normalized) return true;
  const copy = productCopy(product, locale);
  const category = categoryLabelFrom(categories, product.category, locale);
  const subcategory = product.subcategory
    ? categoryLabelFrom(categories, product.subcategory, locale)
    : "";
  return `${copy.name} ${copy.subtitle} ${copy.story} ${category} ${subcategory}`
    .toLocaleLowerCase(locale)
    .includes(normalized);
}
