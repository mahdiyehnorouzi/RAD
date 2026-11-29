"use client";

import { useEffect, useRef, useState } from "react";
import type { Product } from "@rad/types";
import { useLocale } from "@/components/i18n";
import { ProductMedia } from "@/components/product/listing";
import { ArtworkVisual } from "@/components/product/artwork-visual";
import { artworkCategoryById } from "@/lib/catalog/artwork";
import { useCategories } from "../categories-provider";
import { categoryChipLabels } from "../const";

/** The work that stands for a category: something still for sale, else anything shown. */
function representative(products: Product[], category?: string) {
  const pool = category
    ? products.filter((product) => product.category === category)
    : products;
  return pool.find((product) => product.status === "available") ?? pool[0];
}

/** The work that stands for a subcategory, the same way {@link representative} picks one for a category. */
function representativeSubcategory(products: Product[], subcategory: string) {
  const pool = products.filter(
    (product) => product.subcategory === subcategory,
  );
  return pool.find((product) => product.status === "available") ?? pool[0];
}

function ChipRail({
  ariaLabel,
  chips,
  active,
  onSelect,
}: {
  ariaLabel: string;
  chips: { id: string; label: string; work?: Product; preview?: boolean }[];
  active: string;
  onSelect: (id: string) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const node = railRef.current;
    if (!node) return undefined;
    const sync = () => setOverflowing(node.scrollWidth > node.clientWidth + 2);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div className={`plp-categories${overflowing ? " is-overflowing" : ""}`}>
      <div
        ref={railRef}
        className="plp-chip-rail"
        role="group"
        aria-label={ariaLabel}
      >
        {chips.map((chip) => {
          const selected = active === chip.id;
          const preview = chip.preview ? artworkCategoryById(chip.id) : null;
          return (
            <button
              type="button"
              key={chip.id}
              className={`plp-chip${selected ? " active" : ""}`}
              aria-pressed={selected}
              onClick={() => onSelect(chip.id)}
            >
              <span className="plp-chip-thumb" aria-hidden="true">
                {chip.work ? (
                  <ProductMedia
                    product={chip.work}
                    showStatusBadge={false}
                    sizes="45px"
                  />
                ) : preview ? (
                  <ArtworkVisual
                    visual={preview.visual}
                    color={preview.preview.color}
                    accent={preview.preview.accent}
                  />
                ) : null}
              </span>
              <span className="plp-chip-label">{chip.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CatalogCategories({
  products,
  active,
  activeSubcategory,
  onSelect,
  onSelectSubcategory,
}: {
  products: Product[];
  active: string;
  activeSubcategory: string;
  onSelect: (category: string) => void;
  onSelectSubcategory: (subcategory: string) => void;
}) {
  const { t, locale } = useLocale();
  const { categories, subcategoriesOf } = useCategories();
  const chips = [
    { id: "all", label: t("filterAll"), work: representative(products) },
    ...categories.map((category) => ({
      id: category.slug,
      label: (categoryChipLabels[category.slug] ?? category.name)[locale],
      work: representative(products, category.slug),
      preview: true,
    })),
  ];
  const subcategories = subcategoriesOf(active === "all" ? null : active);

  return (
    <>
      <ChipRail
        ariaLabel={t("filterCategoriesAria")}
        chips={chips}
        active={active}
        onSelect={onSelect}
      />
      {subcategories.length ? (
        <ChipRail
          ariaLabel={t("filterSubcategoriesAria")}
          chips={[
            { id: "all", label: t("filterAll") },
            ...subcategories.map((subcategory) => ({
              id: subcategory.slug,
              label: subcategory.name[locale],
              work: representativeSubcategory(products, subcategory.slug),
            })),
          ]}
          active={activeSubcategory}
          onSelect={onSelectSubcategory}
        />
      ) : null}
    </>
  );
}
