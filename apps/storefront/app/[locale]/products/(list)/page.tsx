import type { Metadata } from "next";
import { CatalogPage } from "@/components/catalog";
import { getCatalog } from "@/lib/catalog/get-catalog-works";
import { getCategories } from "@/lib/catalog/get-categories";
import { catalogMetadata } from "@/lib/catalog/catalog-metadata";
import { catalogHref, parseCatalogFilters } from "@/lib/catalog/filters";
import {
  refineCatalog,
  resolveCatalogFilters,
  shopFloor,
} from "@/lib/catalog/refine";
import { productListJsonLd, safeJsonLd } from "@/lib/seo";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function loadCatalogView(searchParams: Props["searchParams"]) {
  const [{ products, origin }, categories, params] = await Promise.all([
    getCatalog(),
    getCategories().catch(() => []),
    searchParams,
  ]);
  const filters = resolveCatalogFilters(
    parseCatalogFilters(params),
    products,
    categories,
  );
  return { products, live: origin === "api", filters, categories };
}

export async function generateMetadata({
  searchParams,
}: Props): Promise<Metadata> {
  const { products, filters, categories } = await loadCatalogView(searchParams);
  return catalogMetadata(filters, products, categories);
}

export default async function Products({ searchParams }: Props) {
  const { products, live, filters, categories } =
    await loadCatalogView(searchParams);
  const href = catalogHref(filters);
  const listed = refineCatalog(shopFloor(products), filters, "fa", categories);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: safeJsonLd(productListJsonLd(listed, href)),
        }}
      />
      <CatalogPage
        key={href}
        products={products}
        live={live}
        filters={filters}
      />
    </>
  );
}
