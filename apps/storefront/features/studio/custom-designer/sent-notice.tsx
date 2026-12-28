"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useLocale } from "@/components/i18n";
import { Button } from "@rad/ui";
import { orderMedia } from "../const";
import { StudioIcon, readingArrow } from "../studio-icon";
import { designerCopy } from "./const";
import styles from "./sent-notice.module.css";

export function SentNotice({
  commissionId,
  onAnother,
}: {
  commissionId: string;
  onAnother: () => void;
}) {
  const { locale, href } = useLocale();
  const c = designerCopy[locale];
  const heading = useRef<HTMLHeadingElement>(null);
  const icons = c.sentStepIcons ?? [];

  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <div className={styles.sentNotice} role="status">
      <div className={styles.sentLayout}>
        <figure className={styles.sentNoticePhoto} aria-hidden="true">
          <Image
            {...orderMedia.sentEnvelope}
            alt=""
            sizes="(min-width: 901px) 28rem, 100vw"
            priority
          />
        </figure>
        <div className={styles.sentNoticeContent}>
          <span className={styles.sentNoticeMark} aria-hidden="true">
            <StudioIcon name="check" size={28} />
          </span>
          <h3 ref={heading} tabIndex={-1}>
            {c.sentTitle}
          </h3>
          <p className={styles.sentNoticeLead}>{c.sentBody}</p>
          <p className={styles.sentStepsTitle}>
            {locale === "fa" ? "قدم‌های بعدی" : "What happens next"}
          </p>
          <ol className={styles.sentSteps}>
            {c.sentSteps.map((step, index) => (
              <li key={step} data-active={index === 0 ? "true" : undefined}>
                <span className={styles.sentStepIcon} aria-hidden="true">
                  <StudioIcon name={icons[index] ?? "sparkles"} size={18} />
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <div className={styles.sentNoticeActions}>
            <Link
              className={styles.sentFollow}
              href={href(`/making/${commissionId}`)}
            >
              <span>{c.sentFollow}</span>
              <StudioIcon name={readingArrow(locale, "forward")} size={20} />
            </Link>
            <Button
              type="button"
              variant="secondary"
              fullWidth
              className={styles.sentAnother}
              onClick={onAnother}
            >
              <StudioIcon name="plus" size={18} />
              <span>{c.sentAnother}</span>
            </Button>
            <Link className={styles.sentNoticeHome} href={href("/")}>
              <StudioIcon name="home" size={18} />
              <span>{c.sentHome}</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
