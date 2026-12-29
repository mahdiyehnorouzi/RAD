"use client";

import { useState, type ReactNode } from "react";
import { Check, Pencil } from "lucide-react";
import { useLocale } from "@/components/i18n";
import { Radio, TextField } from "@rad/ui";
import type { Designer } from "./hooks";
import { validFutureDate } from "./hooks/use-designer";
import {
  BUDGET_OPTIONS,
  DESIGNER_COLORS,
  FINISH_OPTIONS,
  FORM_OPTIONS,
  PATTERN_OPTIONS,
  SIZE_OPTIONS,
  TIMELINE_OPTIONS,
  budgetLabel,
  colorLabel,
  designerCopy,
  formatDesignerDimensions,
  optionLabel,
  surfacePreferencesApply,
} from "./const";
import type { ChoicesSectionId as SectionId } from "./type/choices-section";
import { sectionOrder } from "./type/choices-section";
import styles from "./choices-phase.module.css";

export function ChoicesPhase({
  designer: d,
  hasReference,
  onDone,
  editingFromReview,
  reachedIndex,
  openId,
  onReachedIndexChange,
  onOpenIdChange,
  registerSection,
  scrollToSection,
}: {
  designer: Designer;
  hasReference: boolean;
  onDone: () => void;
  /** True while the visitor arrived here via an "Edit" action from Review:
   * confirming any section returns straight back to Review instead of
   * advancing to the next section, since every section is already answered. */
  editingFromReview: boolean;
  /** Owned by the parent orchestrator so a visitor's exact position in
   * Choices survives navigating away to Idea or Review and back — nothing
   * here is local state that would reset on remount. */
  reachedIndex: number;
  openId: SectionId;
  onReachedIndexChange: (index: number) => void;
  onOpenIdChange: (id: SectionId) => void;
  /** From the parent's `useScrollToSection()` — shared so the scroll math
   * can measure the orchestrator's own sticky header/stepper, which this
   * component doesn't render. */
  registerSection: (id: string) => (el: HTMLElement | null) => void;
  scrollToSection: (id: string) => void;
}) {
  const { locale } = useLocale();
  const fa = locale === "fa";
  const txt = (faText: string, en: string) => (fa ? faText : en);
  const c = designerCopy[locale];
  const order = sectionOrder(hasReference, d.form);
  // Defensive: if the order changed shape (a reference photo was added or
  // removed back in Idea) and the previously open section no longer exists,
  // fall back to the nearest valid one instead of rendering nothing.
  const safeOpenId = order.includes(openId)
    ? openId
    : order[Math.min(reachedIndex, order.length - 1)];
  const [customColorOpen, setCustomColorOpen] = useState(false);
  const customColor = customColorOpen || Boolean(d.colorNote);

  const validDate = d.timeline !== "date" || validFutureDate(d.needBy);

  function advance(fromId: SectionId) {
    // Ignore a second event from the same selection once this section has
    // already collapsed, so a double-tap cannot skip the next question.
    if (fromId !== openId && fromId !== safeOpenId) return;
    if (editingFromReview) {
      onDone();
      return;
    }
    const idx = order.indexOf(fromId);
    if (idx !== reachedIndex) {
      // Editing an earlier, already-answered section: collapse back in place.
      // Later answers stay as they are; only the open section changes.
      onOpenIdChange(order[reachedIndex]);
      return;
    }
    if (idx === order.length - 1) {
      onDone();
      return;
    }
    const nextIdx = idx + 1;
    onReachedIndexChange(nextIdx);
    onOpenIdChange(order[nextIdx]);
    scrollToSection(order[nextIdx]);
  }

  function chooseAndAdvance(fromId: SectionId, persist: () => void) {
    persist();
    advance(fromId);
  }

  function chooseForm(id: string) {
    d.setForm(id);
    if (!surfacePreferencesApply(id)) {
      d.setFinish("");
      d.setPattern("");
    }
  }

  const titles: Record<SectionId, string> = {
    category: txt("چی بسازیم؟", "What should we make?"),
    size: txt("چه اندازه‌ای مد نظرته؟", "What size do you have in mind?"),
    color: txt("چه رنگی توی ذهنت هست؟", "Which colors are you thinking of?"),
    finish: txt("سطحش چطوری باشه؟", "How should the surface feel?"),
    pattern: txt("طرح و بافتش چطور باشه؟", "What pattern or texture?"),
    similarity: txt(
      "چقدر شبیه عکسی باشه که فرستادی؟",
      "How close to your reference?",
    ),
    budget: txt("حدود بودجه‌ت چقدره؟", "What’s your approximate budget?"),
    timeline: txt("تا کی بهش نیاز داری؟", "When do you need it?"),
  };

  const summaries: Record<SectionId, string> = {
    category: optionLabel(FORM_OPTIONS, d.form, locale),
    size: formatDesignerDimensions(d.size, d.customDimensions, locale),
    color: [...d.colors.map((v) => colorLabel(v, locale)), d.colorNote]
      .filter(Boolean)
      .join("، "),
    finish: optionLabel(FINISH_OPTIONS, d.finish, locale),
    pattern: optionLabel(PATTERN_OPTIONS, d.pattern, locale),
    similarity: "",
    budget: budgetLabel(d.budget, locale),
    timeline: d.needBy || optionLabel(TIMELINE_OPTIONS, d.timeline, locale),
  };

  const rows = (
    name: string,
    options: Array<{ id: string; label: { fa: string; en: string } }>,
    value: string,
    choose: (id: string) => void,
  ) => (
    <div className={styles.rows}>
      {options.map((o) => (
        <Radio
          key={o.id}
          className={styles.radioRow}
          name={name}
          checked={value === o.id}
          onChange={() => choose(o.id)}
          label={o.label[locale]}
        />
      ))}
    </div>
  );

  const continueButton = (disabled: boolean, id: SectionId) => (
    <button
      type="button"
      className={styles.continueBtn}
      disabled={disabled}
      onClick={() => advance(id)}
    >
      {txt("ادامه", "Continue")}
    </button>
  );

  const delegateButton = (id: SectionId, clear: () => void) => (
    <button
      type="button"
      className={styles.specificBtn}
      onClick={() => {
        clear();
        advance(id);
      }}
    >
      {c.artistPreference}
    </button>
  );

  const visualCards = (
    name: string,
    options: typeof FINISH_OPTIONS,
    value: string,
    choose: (id: string) => void,
  ) => (
    <div className={styles.visualGrid}>
      {options.map((o) => (
        <Radio
          key={o.id}
          className={styles.visualCard}
          name={name}
          checked={value === o.id}
          onChange={() => choose(o.id)}
          label={
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.visualImg} src={o.image} alt="" />
              <b>{o.label[locale]}</b>
            </>
          }
        />
      ))}
    </div>
  );

  const content: Record<SectionId, ReactNode> = {
    category: (
      <>
        <div className={styles.categoryGrid}>
          {FORM_OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              className={styles.categoryCard}
              aria-pressed={d.form === o.id}
              onClick={() => {
                chooseForm(o.id);
                advance("category");
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className={styles.categoryImg} src={o.image} alt="" />
              <span className={styles.categoryScrim} aria-hidden="true" />
              <span className={styles.categoryLabel}>{o.label[locale]}</span>
              {d.form === o.id && (
                <Check className={styles.categorySelected} aria-hidden="true" />
              )}
            </button>
          ))}
        </div>
        {d.form ? continueButton(false, "category") : null}
      </>
    ),
    size: (
      <>
        {rows("choices-size", SIZE_OPTIONS, d.size, (id) => {
          d.chooseSize(id);
          // Custom size still needs the dimensions field before this
          // section is complete, so it keeps the explicit Continue button.
          if (id !== "custom") advance("size");
        })}
        {d.size === "custom" && (
          <TextField
            className={styles.textInput}
            aria-label={txt("ابعاد مشخص", "Specific dimensions")}
            placeholder={txt(
              "مثلاً ۲۰ در ۱۵ سانتی‌متر",
              "e.g. 20 by 15 cm",
            )}
            value={d.customDimensions}
            onChange={(e) => d.setCustomDimensions(e.target.value)}
          />
        )}
        {continueButton(false, "size")}
      </>
    ),
    color: (
      <>
        <div className={styles.colorGrid}>
          {DESIGNER_COLORS.map((o) => (
            <button
              key={o.id}
              type="button"
              aria-pressed={d.colors.includes(o.value)}
              disabled={!d.colors.includes(o.value) && d.colors.length >= 3}
              onClick={() => d.toggleColor(o.value)}
            >
              <span className={styles.swatch} style={{ background: o.value }}>
                {d.colors.includes(o.value) && <Check aria-hidden="true" />}
              </span>
              <small>{o.label[locale]}</small>
            </button>
          ))}
        </div>
        <button
          type="button"
          className={styles.specificBtn}
          aria-expanded={customColor}
          onClick={() => setCustomColorOpen((v) => !v)}
        >
          <Pencil aria-hidden="true" />
          {txt("من رنگ خاصی مد نظرم هست", "I have a specific color in mind")}
        </button>
        {customColor && (
          <TextField
            className={styles.textInput}
            aria-label={txt("رنگ دلخواه", "Custom color")}
            value={d.colorNote}
            onChange={(e) => d.setColorNote(e.target.value)}
          />
        )}
        {delegateButton("color", () => {
          d.colors.forEach((value) => d.toggleColor(value));
          d.setColorNote("");
        })}
        {continueButton(false, "color")}
      </>
    ),
    finish: (
      <>
        {visualCards("choices-finish", FINISH_OPTIONS, d.finish, (id) => {
          chooseAndAdvance("finish", () => d.setFinish(id));
        })}
        {delegateButton("finish", () => d.setFinish(""))}
        {continueButton(false, "finish")}
      </>
    ),
    pattern: (
      <>
        {visualCards("choices-pattern", PATTERN_OPTIONS, d.pattern, (id) => {
          chooseAndAdvance("pattern", () => d.setPattern(id));
        })}
        {delegateButton("pattern", () => d.setPattern(""))}
        {continueButton(false, "pattern")}
      </>
    ),
    similarity: (
      <>
        <div className={styles.referenceExamples}>
          {[0, 1, 2].map((i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={i}
              src={d.uploads[i] ?? d.uploads[0] ?? d.sketch}
              alt={txt("مرجع شما", "Your reference")}
            />
          ))}
        </div>
        <input
          className={styles.range}
          aria-label={titles.similarity}
          type="range"
          min="0"
          max="100"
          step="50"
          value={d.freedom}
          onChange={(e) => d.setFreedom(Number(e.target.value))}
        />
        <div className={styles.rangeLabels}>
          <span>{txt("کاملاً شبیه", "Very close")}</span>
          <span>{txt("با کمی تغییر", "Some changes")}</span>
          <span>{txt("فقط الهام بگیریم", "Just inspiration")}</span>
        </div>
        <p className={styles.callout}>
          {txt(
            "ما فرم کلی و حس طرح رو در نظر می‌گیریم و با توجه به امکان ساخت، پیشنهاد می‌دیم.",
            "We consider the shape and feel, then suggest what can be made by hand.",
          )}
        </p>
        {continueButton(false, "similarity")}
      </>
    ),
    budget: (
      <>
        {rows("choices-budget", BUDGET_OPTIONS, d.budget, (id) => {
          chooseAndAdvance("budget", () => d.setBudget(id));
        })}
        {continueButton(false, "budget")}
      </>
    ),
    timeline: (
      <>
        {rows("choices-time", TIMELINE_OPTIONS, d.timeline, (id) => {
          d.chooseTimeline(id);
          // Every option except "a specific date" is a complete answer on
          // its own; "date" still needs the date field below before this
          // can advance, so it keeps the explicit Continue button.
          if (id !== "date") advance("timeline");
        })}
        {d.timeline === "date" && (
          <label className={styles.dateRow}>
            {txt("چه تاریخی؟", "Which date?")}
            <input
              type="date"
              value={d.needBy}
              onChange={(e) => d.setNeedBy(e.target.value)}
              min={new Date().toISOString().slice(0, 10)}
            />
          </label>
        )}
        {continueButton(!d.timeline || !validDate, "timeline")}
      </>
    ),
  };

  const hints: Partial<Record<SectionId, string>> = {
    category: txt(
      "یه دسته‌بندی اولیه رو انتخاب کن.",
      "Choose a starting category.",
    ),
    color: txt(
      "اختیاریه؛ می‌تونی تا سه رنگ انتخاب کنی.",
      "Optional — choose up to three colors.",
    ),
    finish: txt("اختیاریه.", "Optional."),
    pattern: txt("اختیاریه.", "Optional."),
    size: txt(
      "کوچیک، متوسط و بزرگ اندازه‌ی نسبی‌ان، نه سانتی‌متر ثابت.",
      "Small, medium and large are relative, not fixed measurements.",
    ),
    budget: txt(
      "این فقط ترجیح توئه، نه قیمت نهایی. حداقل شروع از ۱ میلیون تومان است.",
      "This is a preference, not a final quote. The starting range begins at 1,000,000 toman.",
    ),
  };

  return (
    <div className={styles.choices}>
      <h1 className={styles.pageTitle}>{txt("انتخاب‌ها", "Choices")}</h1>
      <p className={styles.pageHint}>
        {txt(
          "هر بخش اختیاریه، جز دسته‌بندی و زمان. هر وقت خواستی می‌تونی برگردی و تغییرش بدی.",
          "Each section is optional except category and timing — you can always come back and change it.",
        )}
      </p>
      {order.map((id, index) => {
        const isOpen = safeOpenId === id;
        const isReached = index <= reachedIndex;
        if (!isReached) return null;
        const answered = index < reachedIndex;
        return (
          <section
            key={id}
            ref={registerSection(id)}
            className={styles.section}
            data-open={isOpen}
            aria-labelledby={`choices-heading-${id}`}
          >
            {answered && !isOpen ? (
              <button
                type="button"
                className={styles.summaryRow}
                onClick={() => onOpenIdChange(id)}
                aria-label={`${c.summaryEdit} ${titles[id]}`}
                title={`${c.summaryEdit} ${titles[id]}`}
              >
                <span className={styles.summaryIndex}>{index + 1}</span>
                <span className={styles.summaryText}>
                  <b id={`choices-heading-${id}`}>{titles[id]}</b>
                  <small>{summaries[id] || "—"}</small>
                </span>
                <Pencil className={styles.summaryEdit} aria-hidden="true" />
              </button>
            ) : (
              <>
                <header className={styles.sectionHead}>
                  <span className={styles.sectionIndex}>{index + 1}</span>
                  <div>
                    <h2 id={`choices-heading-${id}`}>{titles[id]}</h2>
                    {hints[id] && <p>{hints[id]}</p>}
                  </div>
                </header>
                <div className={styles.sectionBody}>{content[id]}</div>
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
