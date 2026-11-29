"use client";

import { createContext, useContext, useMemo } from "react";
import type { Locale, PublicCategory, PublicCategoryChild } from "@rad/types";
import { categoryLabelFrom } from "@/lib/catalog/artwork";

type CategoriesValue = {
  /** Active root categories, each with its active children, as the API returns them. */
  categories: PublicCategory[];
  /** A root or child category's name in `locale`, by slug; the slug itself when unknown (legacy data). */
  labelOf: (slug: string | null | undefined, locale: Locale) => string;
  /** The active subcategories under a root category's slug, or `[]` when it has none or is unknown. */
  subcategoriesOf: (
    parentSlug: string | null | undefined,
  ) => PublicCategoryChild[];
  /** The root category a subcategory slug belongs to, or `undefined` when unknown. */
  parentOf: (
    subcategorySlug: string | null | undefined,
  ) => PublicCategory | undefined;
};

const CategoriesContext = createContext<CategoriesValue | null>(null);

/** Category and subcategory identity, labels, hierarchy and ordering — sourced only from the API. */
export function CategoriesProvider({
  categories,
  children,
}: {
  categories: PublicCategory[];
  children: React.ReactNode;
}) {
  const value = useMemo<CategoriesValue>(() => {
    const parentOf = (subcategorySlug: string | null | undefined) =>
      subcategorySlug
        ? categories.find((category) =>
            category.children.some((child) => child.slug === subcategorySlug),
          )
        : undefined;

    const subcategoriesOf = (parentSlug: string | null | undefined) =>
      categories.find((category) => category.slug === parentSlug)?.children ??
      [];

    const labelOf = (slug: string | null | undefined, locale: Locale) =>
      categoryLabelFrom(categories, slug ?? "", locale);

    return { categories, labelOf, subcategoriesOf, parentOf };
  }, [categories]);

  return (
    <CategoriesContext.Provider value={value}>
      {children}
    </CategoriesContext.Provider>
  );
}

export function useCategories() {
  const value = useContext(CategoriesContext);
  if (!value)
    throw new Error("useCategories must be used inside CategoriesProvider");
  return value;
}
