"use client";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight, ShoppingBag } from "lucide-react";
import type { Product } from "@rad/types";
import { useCart } from "@/features/cart";
import { useLocale } from "@/components/i18n";
import { useCategories } from "../categories-provider";
import { useCommerce } from "@/components/commerce";
import { useCatalogRefresh } from "@/hooks/use-catalog-refresh";
import { ApiError, isNetworkError } from "@/lib/api";
import {
  defaultCatalogFilters,
  type CatalogFilters,
} from "@/lib/catalog/filters";
import { catalogArtists, refineCatalog, shopFloor } from "@/lib/catalog/refine";
import { useProductStatus } from "@/hooks/use-product-status";
import { addToBagShowsPending } from "../add-to-bag-pending";
import { BagAddedSheet } from "./bag-added-sheet";
import { CatalogBar } from "./catalog-bar";
import { CatalogCategories } from "./catalog-categories";
import { CatalogFilterPanel } from "./catalog-filters";
import { CatalogHero } from "./catalog-hero";
import { CatalogQuery } from "./catalog-query";
import { CatalogResults } from "./catalog-results";
import { useCatalogFilters } from "./hooks";
import "./catalog.css";

const clearedPanel: Partial<CatalogFilters> = {
  status: "all",
  artist: "all",
  minPrice: null,
  maxPrice: null,
};

const clearedRefinements: Partial<CatalogFilters> = {
  ...clearedPanel,
  category: "all",
  subcategory: "all",
};

function panelRefinements(filters: CatalogFilters) {
  return [
    filters.status !== "all",
    filters.artist !== "all",
    filters.minPrice !== null || filters.maxPrice !== null,
  ].filter(Boolean).length;
}

export function Catalog({
  products,
  live,
  initialFilters = defaultCatalogFilters,
  intro,
}: {
  products: Product[];
  /** Whether the server render reached the API; false means `products` are fixtures. */
  live: boolean;
  initialFilters?: CatalogFilters;
  /** Page title block shown on the banner. */
  intro?: React.ReactNode;
}) {
  const { locale } = useLocale();
  const { categories } = useCategories();
  const refresh = useCatalogRefresh();
  const failed = !live;
  const { filters: state, update } = useCatalogFilters(initialFilters);
  const panelId = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const shopProducts = shopFloor(products);
  const visible = refineCatalog(shopProducts, state, locale, categories);
  const artists = catalogArtists(shopProducts);
  const activeFilters = panelRefinements(state);

  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <>
      <CatalogHero intro={intro} />
      <CatalogCategories
        products={shopProducts}
        active={state.category}
        activeSubcategory={state.subcategory}
        onSelect={(category) => update({ category, subcategory: "all" })}
        onSelectSubcategory={(subcategory) => update({ subcategory })}
      />
      <CatalogBar
        count={visible.length}
        filtersOpen={filtersOpen}
        activeFilters={activeFilters}
        panelId={panelId}
        onToggleFilters={() => setFiltersOpen((open) => !open)}
      />
      {state.query.trim() ? (
        <CatalogQuery
          query={state.query.trim()}
          onClear={() => update({ query: "" })}
        />
      ) : null}
      {filtersOpen ? (
        <CatalogFilterPanel
          id={panelId}
          filters={state}
          artists={artists}
          onChange={update}
          onClose={() => setFiltersOpen(false)}
        />
      ) : null}
      <CatalogResults
        visible={visible}
        shopCount={shopProducts.length}
        pending={false}
        failed={failed}
        retrying={retrying}
        filters={state}
        onRetry={() => void retry()}
        stockedCategories={[
          ...new Set(shopProducts.map((product) => product.category)),
        ]}
        onClearQuery={() => update({ query: "" })}
        onClearFilters={() => update(clearedRefinements)}
        onReset={() => update({ ...clearedRefinements, query: "" })}
        onPickCategory={(category) =>
          update({ ...clearedRefinements, query: "", category })
        }
      />
    </>
  );
}

export function AddToBag({
  product,
  onConflict,
  icon,
  compact = false,
  busyLabel,
  pending: sharedPending,
  sharedBusyRef,
  onBusyChange,
  onSheetVisibleChange,
  hideSheet = false,
}: {
  product: Product;
  /** Called after the API refuses the add (taken or withdrawn) so the page can re-check. */
  onConflict?: () => void;
  icon?: React.ReactNode;
  compact?: boolean;
  /** Overrides the default "submitting" label shown while the add is in flight. */
  busyLabel?: string;
  /**
   * Opt-in: parent-owned pending flag so two `AddToBag` instances (e.g. PDP
   * inline + floating) stay disabled while either one's request is in flight.
   */
  pending?: boolean;
  /** Synchronous guard shared by alternate CTAs for the same add operation. */
  sharedBusyRef?: { current: boolean };
  /** Lets a caller (e.g. a bar that renders its own busy/added chrome) mirror the in-flight state. */
  onBusyChange?: (busy: boolean) => void;
  /** Mirrors whether the built-in `BagAddedSheet` is currently showing, so a
   * sibling surface (the floating buy bar) can suppress itself for as long
   * as the sheet is up instead of showing a second, competing CTA. */
  onSheetVisibleChange?: (visible: boolean) => void;
  /** Suppresses the built-in `BagAddedSheet` modal for callers rendering their own success state. */
  hideSheet?: boolean;
}) {
  const { add, reload, ready: cartReady } = useCart();
  const { locale, t, href } = useLocale();
  const Forward = locale === "fa" ? ChevronLeft : ChevronRight;
  const { addNotice } = useCommerce();
  const refresh = useCatalogRefresh();
  const [error, setError] = useState("");
  const [localPending, setLocalPending] = useState(false);
  const showingPending = addToBagShowsPending(sharedPending, localPending);
  const busyRef = useRef(false);
  const [addedSheet, setAddedSheet] = useState(false);
  const { inBag: added, purchasable, label } = useProductStatus(product);
  const unavailable = !added && !purchasable;
  const unavailableLabel = label && !purchasable ? label : t("soldOut");

  useEffect(() => {
    onBusyChange?.(showingPending);
  }, [showingPending, onBusyChange]);

  useEffect(() => {
    onSheetVisibleChange?.(addedSheet);
  }, [addedSheet, onSheetVisibleChange]);

  return (
    <div className={`add-to-bag${compact ? " add-to-bag--compact" : ""}`}>
      <button
        type="button"
        className={`${compact ? "plp-bag-button" : "button"} add${added ? " add--in-bag" : ""}`}
        onClick={async () => {
          if (
            busyRef.current ||
            sharedBusyRef?.current ||
            added ||
            showingPending
          )
            return;
          busyRef.current = true;
          if (sharedBusyRef) sharedBusyRef.current = true;
          try {
            setLocalPending(true);
            onBusyChange?.(true);
            setError("");
            // Stay busy/disabled until the API confirms the add — there's no
            // optimistic flip to lean on, so a second click here before the
            // request settles must not fire a second POST.
            const addedToBag = await add(product);
            if (addedToBag) {
              if (!hideSheet) setAddedSheet(true);
              void addNotice("cart", product.slug).catch(() => {});
            }
          } catch (err) {
            if (
              err instanceof ApiError &&
              (err.status === 409 || err.status === 404)
            ) {
              setError(
                err.status === 404
                  ? t("liveDeletedTitle")
                  : err.code === "reserved_for_you"
                    ? t("addBagOwnOrder")
                    : err.code === "sold"
                      ? t("soldOut")
                      : t("addBagTaken"),
              );
              onConflict?.();
              await reload();
              await refresh();
              return;
            }
            setError(
              isNetworkError(err) ? t("addBagNetwork") : t("addBagFailed"),
            );
          } finally {
            busyRef.current = false;
            if (sharedBusyRef) sharedBusyRef.current = false;
            setLocalPending(false);
            onBusyChange?.(false);
          }
        }}
        // Do not accept an add until the visitor-owned cart snapshot has
        // settled. `CartProvider.add()` deliberately rejects stale queued
        // writes when the cart owner changes during its initial load; leaving
        // this enabled made the first click silently do nothing on a cold page.
        disabled={!cartReady || added || unavailable || showingPending}
        aria-busy={!cartReady || showingPending}
        aria-live="polite"
      >
        {added ? <Check aria-hidden="true" /> : icon}
        <span className={compact ? "sr-only" : undefined}>
          {added
            ? t("inBag")
            : unavailable
              ? unavailableLabel
              : showingPending
                ? (busyLabel ?? t("submitting"))
                : t("addBag")}
        </span>
      </button>
      {addedSheet && (
        <BagAddedSheet product={product} onClose={() => setAddedSheet(false)} />
      )}
      {added && !compact && !hideSheet ? (
        <Link className="add-to-bag-next" href={href("/cart")}>
          <svg
            className="add-to-bag-next-thread"
            viewBox="0 0 96 56"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d="M58 -2c-6 10 8 16 2 26s-22 10-26 20 6 12 2 16" />
          </svg>
          {/* `.add-to-bag-next-arrow` is pinned via `position: absolute;
              inset-inline-end` (see catalog.css) — its own position in the
              flex flow doesn't matter. The bag icon and label below DO
              share the normal flex flow, so their DOM order is what decides
              which one reads physically left of the other in RTL: the icon
              last places it at the label's inline-end (left, in fa). */}
          <span>{t("goToBag")}</span>
          <ShoppingBag aria-hidden="true" />
          <Forward className="add-to-bag-next-arrow" aria-hidden="true" />
        </Link>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
