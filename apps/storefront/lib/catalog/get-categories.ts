import "server-only";
import { cache } from "react";
import type { PublicCategory } from "@rad/types";
import { fetchCategories } from "@/lib/api";
import { CATALOG_TAG } from "./catalog-tag";

const CATEGORIES_PROCESS_CACHE_MS = 30_000;

/**
 * Module-scope (one per worker process), matching `getCatalog` in
 * `get-catalog-works.ts`: shared by every page this worker renders for
 * `CATEGORIES_PROCESS_CACHE_MS`, so a `next build` static-generation worker
 * issues one `GET /categories` per window, not one per page.
 */
let processCategoriesCache: {
  value: Promise<PublicCategory[]>;
  expiresAt: number;
} | null = null;

function loadCategoriesForProcess(): Promise<PublicCategory[]> {
  const now = Date.now();
  if (processCategoriesCache && processCategoriesCache.expiresAt > now) {
    return processCategoriesCache.value;
  }
  const value = fetchCategories({
    next: { revalidate: 30, tags: [CATALOG_TAG] },
  });
  processCategoriesCache = {
    value,
    expiresAt: now + CATEGORIES_PROCESS_CACHE_MS,
  };
  // Don't cache a rejection: let the next caller retry instead of failing
  // every request for the rest of the window.
  value.catch(() => {
    if (processCategoriesCache?.value === value) processCategoriesCache = null;
  });
  return value;
}

/** Drops the in-process categories cache; call alongside `updateTag(CATALOG_TAG)`. */
export function resetProcessCategoriesCache() {
  processCategoriesCache = null;
}

/**
 * Active categories and their active subcategories, shared by every request
 * for 30 seconds and deduplicated within a render. The API is the only
 * source of category identity, labels, hierarchy, ordering and activation —
 * callers never merge this with a hardcoded list.
 */
export const getCategories = cache(loadCategoriesForProcess);
