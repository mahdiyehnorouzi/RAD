"use client";

import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale } from "@/components/i18n";
import { useJourneyNav } from "./hooks/use-journey-nav";
import styles from "./journey-nav.module.css";

export function JourneyNav({ placement }: { placement: "header" | "bar" }) {
  const { t, href, locale } = useLocale();
  const { visible, links } = useJourneyNav();
  const showReady = links === "both" || links === "ready";
  const showCustom = links === "both" || links === "custom";
  const onlyOne = showReady !== showCustom;
  const Arrow = locale === "fa" ? ChevronLeft : ChevronRight;

  if (!showReady && !showCustom) return null;
  if (placement === "bar" && !visible) return null;

  return (
    <nav
      className={`${styles.nav} ${placement === "header" ? styles.header : styles.bar}`}
      data-visible={visible || undefined}
      data-single={onlyOne || undefined}
      aria-label={t("navAria")}
      aria-hidden={!visible}
      inert={!visible}
    >
      {showReady ? (
        <Link href={href("/products")}>
          {t("navProducts")}
          {onlyOne ? <Arrow aria-hidden="true" /> : null}
        </Link>
      ) : null}
      {showReady && showCustom ? (
        <span className={styles.divider} aria-hidden="true" />
      ) : null}
      {showCustom ? (
        <Link href={href("/studio")}>
          {t("navStudio")}
          {onlyOne ? <Arrow aria-hidden="true" /> : null}
        </Link>
      ) : null}
    </nav>
  );
}
