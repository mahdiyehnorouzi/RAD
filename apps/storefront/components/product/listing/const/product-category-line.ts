import type { Locale, Product } from "@rad/types";

/** Customer-facing category line: `Category | Subcategory`, or category alone. */
export function productCategoryLine(
  product: Pick<Product, "category" | "subcategory">,
  labelOf: (slug: string | null | undefined, locale: Locale) => string,
  locale: Locale,
) {
  const category = labelOf(product.category, locale).trim();
  const subcategory = product.subcategory
    ? labelOf(product.subcategory, locale).trim()
    : "";
  if (category && subcategory && subcategory !== category) {
    return `${category} | ${subcategory}`;
  }
  return category || subcategory;
}
