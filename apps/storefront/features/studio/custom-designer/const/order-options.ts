import type { ProductCategory } from "@rad/types";
import type { LocaleCopy } from "@/types/locale";

type Option = { id: string; label: LocaleCopy };

type FormOption = Option & { category: ProductCategory; image: string };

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

export const USE_OPTIONS: Option[] = [
  { id: "tabletop", label: { fa: "رومیزی", en: "Tabletop" } },
  { id: "everyday", label: { fa: "کاربردی", en: "Everyday use" } },
  { id: "decor", label: { fa: "تزئینی", en: "Decorative" } },
  { id: "gift", label: { fa: "هدیه", en: "Gift" } },
];

/** Smallest first, so the size track grows along the reading direction. */
export const SIZE_OPTIONS: Array<Option & { hint: LocaleCopy; scale: number }> =
  [
    {
      id: "small",
      label: { fa: "کوچک", en: "Small" },
      hint: { fa: "۱۰ تا ۱۵ سانتی‌متر", en: "10–15 cm" },
      scale: 0.62,
    },
    {
      id: "medium",
      label: { fa: "متوسط", en: "Medium" },
      hint: { fa: "۱۵ تا ۲۵ سانتی‌متر", en: "15–25 cm" },
      scale: 0.8,
    },
    {
      id: "large",
      label: { fa: "بزرگ", en: "Large" },
      hint: { fa: "بیش از ۲۵ سانتی‌متر", en: "over 25 cm" },
      scale: 1,
    },
  ];

export const DEFAULT_SIZE = "medium";

export const BUDGET_OPTIONS: Option[] = [
  {
    id: "under-3",
    label: { fa: "۲ تا ۳ میلیون تومان", en: "2,000,000–3,000,000 toman" },
  },
  {
    id: "3-5",
    label: { fa: "۳ تا ۵ میلیون تومان", en: "3,000,000–5,000,000 toman" },
  },
  {
    id: "5-8",
    label: { fa: "۵ تا ۸ میلیون تومان", en: "5,000,000–8,000,000 toman" },
  },
  {
    id: "8-12",
    label: { fa: "۸ تا ۱۲ میلیون تومان", en: "8,000,000–12,000,000 toman" },
  },
  {
    id: "more",
    label: { fa: "بیشتر از ۱۲ میلیون تومان", en: "More than 12,000,000 toman" },
  },
];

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

/** Matches `freedomToPermission` bands so the words agree with what the maker receives. */
export function fidelityKey(freedom: number) {
  if (freedom <= 33) return "fidelityFaithful" as const;
  if (freedom <= 66) return "fidelityHand" as const;
  return "fidelityFree" as const;
}

export function optionLabel(
  options: Option[],
  id: string,
  locale: "fa" | "en",
) {
  return options.find((option) => option.id === id)?.label[locale] ?? "";
}
