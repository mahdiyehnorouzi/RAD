import type { MakingCommission } from "@/components/making/type";
import {
  FINISH_OPTIONS,
  FORM_OPTIONS,
  PATTERN_OPTIONS,
  SIZE_OPTIONS,
  budgetLabel,
} from "@/features/studio/custom-designer/const";

const META_PREFIXES_FA = ["فرم:", "کاربری:", "اندازه:", "رنگ:", "زمان:"];
const META_PREFIXES_EN = ["Form:", "Use:", "Size:", "Colours:", "Time:"];

/** Customer-authored description only — strips legacy concatenated metadata lines. */
export function customerIdeaText(concept: string, locale: "fa" | "en"): string {
  const prefixes = locale === "fa" ? META_PREFIXES_FA : META_PREFIXES_EN;
  const lines = concept
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const idea = lines.filter(
    (line) => !prefixes.some((prefix) => line.startsWith(prefix)),
  );
  const joined = idea.join("\n").trim();
  return joined || lines[0]?.trim() || "";
}

function commissionFormLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  const formId = brief.forms?.[0];
  if (!formId) return null;
  const option = FORM_OPTIONS.find((item) => item.id === formId);
  return option?.label[locale]?.trim() || null;
}

const CATEGORY_LABEL: Record<string, { fa: string; en: string }> = {
  ceramics: { fa: "سفال و سرامیک", en: "Ceramics" },
  painting: { fa: "نقاشی", en: "Painting" },
  textile: { fa: "بافت", en: "Textile" },
  woodwork: { fa: "چوب", en: "Woodwork" },
  sculpture: { fa: "مجسمه", en: "Sculpture" },
  jewelry: { fa: "زیورآلات", en: "Jewellery" },
  print: { fa: "چاپ دستی", en: "Hand print" },
  vases: { fa: "گلدان", en: "Vases" },
  tableware: { fa: "ظروف", en: "Tableware" },
};

export function commissionCategoryLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  const slug = brief.category?.trim();
  if (slug && CATEGORY_LABEL[slug]) return CATEGORY_LABEL[slug][locale];
  const formLabel = commissionFormLabel(brief, locale);
  if (formLabel) return formLabel;
  if (!slug) return null;
  const byForm = FORM_OPTIONS.find((item) => item.category === slug);
  if (byForm) return byForm.label[locale];
  return slug;
}

export function commissionSubcategoryLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  return commissionFormLabel(brief, locale);
}

export function commissionTimelineLabel(
  brief: MakingCommission["brief"],
  _locale: "fa" | "en",
): string | null {
  if (brief.timeline?.trim()) return brief.timeline.trim();
  return null;
}

export function commissionSizeLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  const dimensions = brief.dimensions?.trim();
  if (dimensions) return dimensions;
  const sizeId = brief.size;
  if (!sizeId) return null;
  return (
    SIZE_OPTIONS.find((item) => item.id === sizeId)?.label[locale] ?? sizeId
  );
}

export function commissionBudgetLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  const budget = brief.budget?.trim();
  if (!budget) return null;
  return budgetLabel(budget, locale);
}

export function commissionFinishLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  const finish = brief.finish?.trim();
  if (!finish) return null;
  return (
    FINISH_OPTIONS.find((item) => item.id === finish)?.label[locale] ?? finish
  );
}

export function commissionPatternLabel(
  brief: MakingCommission["brief"],
  locale: "fa" | "en",
): string | null {
  const pattern = brief.pattern?.trim();
  if (!pattern) return null;
  return (
    PATTERN_OPTIONS.find((item) => item.id === pattern)?.label[locale] ??
    pattern
  );
}

export function assignedArtistDisplay(commission: MakingCommission): {
  assigned: boolean;
  name: string | null;
} {
  const name = commission.artistName?.trim() ?? "";
  const usable = Boolean(name) && name !== "در انتظار تخصیص";
  if (commission.lifecycle) {
    if (!commission.lifecycle.assignedArtistId) {
      return { assigned: false, name: null };
    }
    return { assigned: true, name: usable ? name : null };
  }
  if (!usable) return { assigned: false, name: null };
  return { assigned: true, name };
}
