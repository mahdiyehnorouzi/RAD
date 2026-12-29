import type { ProductCategory } from "@rad/types";
import type { LocaleCopy } from "@/types/locale";

type Option = { id: string; label: LocaleCopy };

type FormOption = Option & { category: ProductCategory; image: string };

type VisualOption = Option & { image: string };

/**
 * The six categories the Studio page and this designer both offer — the
 * real RAD OBJECT category photos supplied for this card set (see
 * `public/studio/category-*.webp`), the same files `ORDER_CATEGORIES`
 * (the Studio page's own category cards) uses.
 */
export const FORM_OPTIONS: FormOption[] = [
  {
    id: "chocolate",
    label: { fa: "شکلات‌خوری", en: "Chocolate dish" },
    category: "ceramics",
    image: "/studio/category-chocolate.webp",
  },
  {
    id: "mug",
    label: { fa: "ماگ", en: "Mug" },
    category: "tableware",
    image: "/studio/category-mug.webp",
  },
  {
    id: "vessel",
    label: { fa: "ظرف", en: "Vessel" },
    category: "tableware",
    image: "/studio/category-vessel.webp",
  },
  {
    id: "vase",
    label: { fa: "گلدون", en: "Vase" },
    category: "ceramics",
    image: "/studio/category-vase.webp",
  },
  {
    id: "light",
    label: { fa: "آباژور", en: "Lamp" },
    category: "ceramics",
    image: "/studio/category-light.webp",
  },
  {
    id: "sculpture",
    label: { fa: "مجسمه", en: "Sculpture" },
    category: "sculpture",
    image: "/studio/category-sculpture.webp",
  },
];

/** Ids from earlier versions of this designer, so saved drafts still land somewhere. */
export const LEGACY_FORM_IDS: Record<string, string> = {
  container: "mug",
  serving: "vessel",
  accessory: "vessel",
  open: "sculpture",
  object: "sculpture",
  unsure: "sculpture",
};

/** Resolve `/studio/start?form=` to a current FORM_OPTIONS id, or "" if unknown. */
export function resolveFormParam(value: string | null | undefined) {
  if (!value) return "";
  const mapped = LEGACY_FORM_IDS[value] ?? value;
  return FORM_OPTIONS.some((option) => option.id === mapped) ? mapped : "";
}

export const USE_OPTIONS: Option[] = [
  { id: "tabletop", label: { fa: "رومیزی", en: "Tabletop" } },
  { id: "everyday", label: { fa: "کاربردی", en: "Everyday use" } },
  { id: "decor", label: { fa: "تزئینی", en: "Decorative" } },
  { id: "gift", label: { fa: "هدیه", en: "Gift" } },
];

/**
 * Relative size only — small / medium / large are not fixed centimetre
 * measurements across artwork categories.
 */
export const SIZE_OPTIONS: Option[] = [
  { id: "small", label: { fa: "کوچیک", en: "Small" } },
  { id: "medium", label: { fa: "متوسط", en: "Medium" } },
  { id: "large", label: { fa: "بزرگ", en: "Large" } },
  {
    id: "custom",
    label: { fa: "ابعاد مشخصی دارم", en: "I have specific dimensions" },
  },
  { id: "unknown", label: { fa: "هنوز نمی‌دونم", en: "I don’t know yet" } },
];

export const DEFAULT_SIZE = "";

export const FINISH_OPTIONS: VisualOption[] = [
  {
    id: "matte",
    label: { fa: "مات", en: "Matte" },
    image: "/studio/finish-matte.webp",
  },
  {
    id: "gloss",
    label: { fa: "براق", en: "Glossy" },
    image: "/studio/finish-glossy.webp",
  },
  {
    id: "natural",
    label: { fa: "طبیعی", en: "Natural" },
    image: "/studio/finish-natural.webp",
  },
];

export const PATTERN_OPTIONS: VisualOption[] = [
  {
    id: "plain",
    label: { fa: "ساده", en: "Plain" },
    image: "/studio/texture-plain.webp",
  },
  {
    id: "speckled",
    label: { fa: "خال‌دار", en: "Speckled" },
    image: "/studio/texture-speckled.webp",
  },
  {
    id: "textured",
    label: { fa: "بافت‌دار", en: "Textured" },
    image: "/studio/texture-textured.webp",
  },
];

const SURFACE_CATEGORIES = new Set<ProductCategory>([
  "ceramics",
  "tableware",
  "sculpture",
]);

/** Ceramic glaze and clay-surface options apply to the current studio categories. */
export function surfacePreferencesApply(formId: string) {
  if (!formId) return true;
  const category = FORM_OPTIONS.find((option) => option.id === formId)?.category;
  return Boolean(category && SURFACE_CATEGORIES.has(category));
}

export const BUDGET_OPTIONS: Array<Option & { minToman: number }> = [
  {
    id: "1-2",
    minToman: 1_000_000,
    label: { fa: "۱ تا ۲ میلیون تومان", en: "1–2 million toman" },
  },
  {
    id: "2-5",
    minToman: 2_000_000,
    label: { fa: "۲ تا ۵ میلیون تومان", en: "2–5 million toman" },
  },
  {
    id: "5-10",
    minToman: 5_000_000,
    label: { fa: "۵ تا ۱۰ میلیون تومان", en: "5–10 million toman" },
  },
  {
    id: "over-10",
    minToman: 10_000_000,
    label: { fa: "بیشتر از ۱۰ میلیون تومان", en: "More than 10 million toman" },
  },
  {
    id: "consult",
    minToman: 1_000_000,
    label: {
      fa: "بعد از مشورت تصمیم می‌گیرم",
      en: "I’ll decide after we talk",
    },
  },
];

export const MIN_BUDGET_TOMAN = 1_000_000;

/** Older visible budget ids, mapped onto the current ranges. */
export const LEGACY_BUDGET_IDS: Record<string, string> = {
  "under-3": "2-5",
  "3-5": "2-5",
  "5-8": "5-10",
  "8-12": "over-10",
  more: "over-10",
};

export const DATED_TIMELINE = "date";

export const TIMELINE_OPTIONS: Option[] = [
  { id: "relaxed", label: { fa: "عجله‌ای ندارم", en: "I’m not in a hurry" } },
  { id: "weeks", label: { fa: "حدود ۲ تا ۳ هفته", en: "In about 2–3 weeks" } },
  { id: "month", label: { fa: "حدود یک ماه", en: "In about a month" } },
  {
    id: DATED_TIMELINE,
    label: { fa: "تاریخ مشخصی دارم", en: "I have a specific date" },
  },
];

export function optionLabel(
  options: Option[],
  id: string,
  locale: "fa" | "en",
) {
  return options.find((option) => option.id === id)?.label[locale] ?? "";
}

export function budgetLabel(value: string, locale: "fa" | "en") {
  const current = optionLabel(BUDGET_OPTIONS, value, locale);
  if (current) return current;
  const migrated = LEGACY_BUDGET_IDS[value];
  if (migrated) return optionLabel(BUDGET_OPTIONS, migrated, locale);
  return value;
}

export function formatDesignerDimensions(
  size: string,
  customDimensions: string,
  locale: "fa" | "en",
) {
  if (size === "custom") return customDimensions.trim();
  if (!size) return customDimensions.trim();
  return optionLabel(SIZE_OPTIONS, size, locale);
}
