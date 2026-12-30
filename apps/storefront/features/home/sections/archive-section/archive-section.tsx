"use client";
import type { Product } from "@rad/types";
import { ProductCard, ProductGridSkeleton } from "@/components/product";
import { ButtonLink } from "@/components/ui/button-link";
import { useLocale } from "@/components/i18n";
import { useInView, useStickyPin } from "../../hooks";
import { ArchivePinbar } from "./archive-pinbar";
import styles from "./archive-section.module.css";

export function ArchiveSection({
  products,
  loading = false,
}: {
  products: Product[];
  loading?: boolean;
}) {
  const { t } = useLocale();
  const { ref: inViewRef, inView } = useInView<HTMLElement>({
    threshold: 0.05,
    rootMargin: "0px 0px -10% 0px",
  });
  const { containerRef, headingRef, pinned } = useStickyPin();

  const setSectionRef = (node: HTMLElement | null) => {
    inViewRef.current = node;
    containerRef.current = node;
  };

  return (
    <section
      id="home-ready-works"
      ref={setSectionRef}
      className={`section ${styles.archiveSection} ${styles.homeReveal}${inView ? ` ${styles.visible}` : ""}`}
    >
      <span
        className={`${styles.archiveThread} ${styles.top}`}
        data-thread-anchor
        aria-hidden="true"
      />
      <span
        className={`${styles.archiveThread} ${styles.bottom}`}
        data-thread-anchor
        aria-hidden="true"
      />
      <span className={`eyebrow ${styles.revealItem}`} data-reveal="eyebrow">
        {t("archiveEyebrow")}
      </span>
      <header className="section-heading" ref={headingRef}>
        <div className={styles.archiveHeadingPin}>
          <div className={styles.revealItem} data-reveal="cta">
            <h2 className={styles.revealItem} data-reveal="heading">
              {t("archiveTitle")}
            </h2>
            <ButtonLink href="/products" outline>
              {t("homeArchiveLink")}
            </ButtonLink>
          </div>
        </div>
      </header>
      {loading && products.length === 0 ? (
        <ProductGridSkeleton />
      ) : (
        <div className={styles.homeProducts}>
          {products.map((product, index) => (
            <ProductCard
              product={product}
              variant={index === 0 ? "featured" : "compact"}
              key={product.slug}
            />
          ))}
        </div>
      )}
      <ArchivePinbar shown={pinned} />
    </section>
  );
}
