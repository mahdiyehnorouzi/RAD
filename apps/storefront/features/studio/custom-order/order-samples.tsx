"use client";

import Image from "next/image";
import Link from "next/link";
import { useLocale } from "@/components/i18n";
import { ORDER_SAMPLES, orderCopy } from "../const";
import { StudioIcon, readingArrow } from "../studio-icon";
import styles from "./order-samples.module.css";
import order from "./custom-order.module.css";

export function OrderSamples() {
  const { locale, href } = useLocale();
  const c = orderCopy[locale];

  return (
    <section
      id="samples"
      className={`${order.csSection} ${styles.csSamples}`}
      aria-labelledby="custom-order-samples"
    >
      <header className={`${order.csHead} ${styles.csSamplesHead}`}>
        <div>
          <h2 id="custom-order-samples">{c.samplesTitle}</h2>
          <p>{c.samplesLede}</p>
        </div>
        <Link href={href("/products")} className={styles.csSamplesAll}>
          {c.samplesViewAll}
        </Link>
      </header>

      <ul className={styles.csSamplesList}>
        {ORDER_SAMPLES.map((sample) => (
          <li key={sample.slug}>
            <Link
              href={href(`/products/${sample.slug}`)}
              className={styles.csSample}
            >
              <span className={styles.csSampleArt}>
                <Image
                  src={sample.image.src}
                  alt={sample.alt[locale]}
                  fill
                  sizes="(max-width: 700px) 42vw, 16rem"
                  unoptimized={sample.image.src.startsWith("http")}
                />
              </span>
              <span className={styles.csSampleText}>
                <span className={styles.csSampleTitle}>
                  {sample.title[locale]}
                </span>
                <span className={styles.csSampleTeaser}>
                  {sample.teaser[locale]}
                </span>
                <span className={styles.csSampleStory}>
                  {c.samplesStory}
                  <StudioIcon
                    name={readingArrow(locale, "forward")}
                    size={14}
                  />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
