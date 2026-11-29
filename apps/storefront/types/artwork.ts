import type { ProductCategory, ProductVisual } from "@rad/types";

export type ArtworkField = {
  key: string;
  label: { fa: string; en: string };
  options: { fa: string[]; en: string[] };
};

/**
 * Visual presentation and filter-field configuration for a category, keyed
 * by its stable slug/id. Category identity (whether it exists, its name,
 * hierarchy and active state) comes only from the live Category API —
 * never from this file. A category with no entry here still works; it
 * just has no extra filter fields and falls back to a generic preview.
 */
export type ArtworkCategory = {
  id: ProductCategory;
  visual: ProductVisual;
  preview: { color: string; accent: string };
  fields: ArtworkField[];
};
