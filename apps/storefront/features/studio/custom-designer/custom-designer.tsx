"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { COMMISSION_POLICY_SLUGS, currentPolicyVersions } from "@rad/types";
import { useLocale } from "@/components/i18n";
import { useCommerce } from "@/components/commerce";
import { useMaking } from "@/hooks/use-making-workspace";
import { useOnline } from "@/hooks/use-online";
import { isNetworkError, isSessionExpired } from "@/lib/api";
import { OrderFlow } from "./order-flow";
import { SentNotice } from "./sent-notice";
import { useDesignerDraft, type Designer } from "./hooks";
import {
  BUDGET_OPTIONS,
  DATED_TIMELINE,
  FORM_OPTIONS,
  SIZE_OPTIONS,
  TIMELINE_OPTIONS,
  USE_OPTIONS,
  colorLabel,
  designerCopy,
  optionLabel,
} from "./const";
import styles from "./custom-designer.module.css";

type SubmitFailure = "session" | "network" | "failed" | null;

// The submission itself is already durable (persisted server-side) once
// submitDesign() resolves, but its confirmation screen — `sentId`, which
// decides whether <SentNotice> or the designer form renders — was only
// ever in-memory React state. A refresh right after a successful submit
// dropped the visitor straight back into a blank form with no sign
// anything was sent, and no way back to the "track your order" link
// except navigating to /account/making themselves. Same storage pattern
// as the draft autosave in hooks/use-designer-draft.ts.
const sentIdStorageKey = "rad-studio-sent-v1";
const registrationOperationStorageKey = "rad-studio-registration-op-v1";

function registrationOperationId() {
  try {
    const stored = window.localStorage.getItem(registrationOperationStorageKey);
    if (stored) return stored;
    const id = crypto.randomUUID();
    window.localStorage.setItem(registrationOperationStorageKey, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

function readSentId(): string {
  try {
    return window.localStorage.getItem(sentIdStorageKey) ?? "";
  } catch {
    return "";
  }
}

function writeSentId(id: string) {
  try {
    if (id) window.localStorage.setItem(sentIdStorageKey, id);
    else window.localStorage.removeItem(sentIdStorageKey);
  } catch {
    /* storage unavailable — the confirmation just won't survive a refresh */
  }
}

export function CustomDesigner({ designer }: { designer: Designer }) {
  const { t, locale, href } = useLocale();
  const c = designerCopy[locale];
  const router = useRouter();
  const { user } = useCommerce();
  const { submitDesign } = useMaking();
  const online = useOnline();
  const draftStore = useDesignerDraft(designer.draft, designer.restoreDraft);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [failure, setFailure] = useState<SubmitFailure>(null);
  const [sentId, setSentId] = useState("");
  const shell = useRef<HTMLDivElement>(null);
  const signInHref = href(
    `/account?returnTo=${encodeURIComponent("/studio/start")}`,
  );
  const { canSubmit } = designer;

  // Deferred to an effect, not a useState lazy initializer: the server
  // render always has no localStorage, so reading it during render would
  // mismatch the client's first paint when a confirmation is pending.
  useEffect(() => {
    const saved = readSentId();
    if (saved) setSentId(saved);
  }, []);

  function keepInView() {
    const top = shell.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) shell.current?.scrollIntoView({ block: "start" });
  }

  function buildBrief() {
    const separator = locale === "fa" ? "، " : ", ";
    const form = optionLabel(FORM_OPTIONS, designer.form, locale);
    const uses = designer.uses.map((id) =>
      optionLabel(USE_OPTIONS, id, locale),
    );
    const size = SIZE_OPTIONS.find((option) => option.id === designer.size);
    const sizeText = size ? `${size.label[locale]} (${size.hint[locale]})` : "";
    const exact = [
      [c.length, designer.length],
      [c.width, designer.width],
      [c.height, designer.height],
    ]
      .filter(([, value]) => value.trim())
      .map(([label, value]) => `${label} ${value.trim()} ${c.unit}`)
      .join(" × ");
    const dimensions = [sizeText, exact].filter(Boolean).join(" — ");
    const time =
      designer.timeline === DATED_TIMELINE && designer.needBy.trim()
        ? `${optionLabel(TIMELINE_OPTIONS, designer.timeline, locale)}: ${designer.needBy.trim()}`
        : optionLabel(TIMELINE_OPTIONS, designer.timeline, locale);
    const colors = [
      ...designer.colors.map((color) => {
        const name = colorLabel(color, locale);
        return name;
      }),
      designer.colorNote.trim(),
    ].filter(Boolean);
    const concept = [
      designer.prompt.trim(),
      form ? `${c.conceptForm}: ${form}` : "",
      uses.length ? `${c.conceptUse}: ${uses.join(separator)}` : "",
      dimensions ? `${c.conceptSize}: ${dimensions}` : "",
      colors.length ? `${c.conceptColors}: ${colors.join(" / ")}` : "",
      time ? `${c.conceptTime}: ${time}` : "",
      designer.hasVoice ? c.conceptVoice : "",
    ].filter(Boolean);
    const category =
      FORM_OPTIONS.find((option) => option.id === designer.form)?.category ??
      "ceramics";
    return {
      concept: concept.join("\n"),
      dimensions,
      material: "",
      intendedUse: [form, ...uses].filter(Boolean).join(separator),
      // No visible step sets budget or reference fidelity any more
      // (sectionOrder() in type/choices-section.ts) — sent empty rather
      // than the designer's unused, never-chosen defaults.
      budget: optionLabel(BUDGET_OPTIONS, designer.budget, locale),
      permission: "",
      category,
      image: designer.sketch || designer.uploads[0],
      images: [designer.sketch, ...designer.uploads].filter(Boolean),
      colors: designer.colors,
      freedom: designer.freedom,
      sketch: designer.sketch || undefined,
      hasVoice: designer.hasVoice,
      voice: designer.voice || undefined,
      forms: designer.form ? [designer.form] : [],
      size: size?.id,
      timeline: time,
    };
  }

  function submitCommission() {
    if (!canSubmit || submitting) return;
    if (!online) {
      setFailure("network");
      setSubmitError(t("designerOffline"));
      return;
    }
    if (!user) {
      setSubmitError(t("designerNeedAccount"));
      router.push(signInHref);
      return;
    }
    void (async () => {
      try {
        setSubmitting(true);
        setSubmitError("");
        setFailure(null);
        const titleText =
          designer.prompt.trim().slice(0, 42) || c.fallbackTitle;
        const commission = await submitDesign({
          operationId: registrationOperationId(),
          customerName: user.name,
          title: { fa: titleText, en: titleText },
          brief: buildBrief(),
          acceptedPolicies: currentPolicyVersions(COMMISSION_POLICY_SLUGS),
        });
        draftStore.clear();
        try {
          window.localStorage.removeItem(registrationOperationStorageKey);
        } catch {
          /* local storage can be unavailable */
        }
        setSentId(commission.id);
        writeSentId(commission.id);
        keepInView();
      } catch (err) {
        const kind: SubmitFailure = isSessionExpired(err)
          ? "session"
          : isNetworkError(err)
            ? "network"
            : "failed";
        setFailure(kind);
        setSubmitError(
          kind === "session"
            ? t("designerSessionExpired")
            : kind === "network"
              ? t("designerSubmitNetwork")
              : t("designerSubmitFailed"),
        );
      } finally {
        setSubmitting(false);
      }
    })();
  }

  function startAnother() {
    draftStore.reset();
    setSentId("");
    writeSentId("");
    setSubmitError("");
    setFailure(null);
  }

  if (sentId) {
    return (
      <div className={styles.cdShell} data-sent="" ref={shell}>
        <SentNotice commissionId={sentId} onAnother={startAnother} />
      </div>
    );
  }

  return (
    <OrderFlow
      designer={designer}
      onSubmit={submitCommission}
      onReset={draftStore.reset}
      submitting={submitting}
      offline={!online}
      error={submitError}
      notices={
        <>
          {!online && <p role="status">{t("designerOffline")}</p>}
          {draftStore.storageWarning && (
            <p role="alert">
              {locale === "fa"
                ? "پیش‌نویس ذخیره نشد؛ قبل از ترک صفحه پیوست‌ها را بررسی کنید."
                : "Draft could not be saved. Check attachments before leaving."}
            </p>
          )}
          {failure === "session" && (
            <Link href={signInHref}>{t("designerSignInAgain")}</Link>
          )}
        </>
      }
    />
  );
}
