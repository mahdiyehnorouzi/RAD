import type { LocaleCopy } from "@/types/locale";

type OrderCategory = {
  id: "chocolate" | "mug" | "vessel" | "vase" | "light" | "sculpture";
  title: LocaleCopy;
  examples: LocaleCopy;
  image: { src: string; width: number; height: number };
  /** Category preselected in the order flow when this card is chosen — matches `FORM_OPTIONS` ids 1:1. */
  form: string;
};

/**
 * "What we make" — the six categories shown on the Studio landing page.
 * Images are the real RAD OBJECT category photos supplied for this card set
 * (see `public/studio/category-*.webp`) — the same files `FORM_OPTIONS`
 * (the designer's own category step) uses.
 */
export const ORDER_CATEGORIES: OrderCategory[] = [
  {
    id: "chocolate",
    title: { fa: "شکلات‌خوری", en: "Chocolate dish" },
    examples: {
      fa: "یه ظرف دردار برای شکلات و خوراکی‌های کوچیک",
      en: "A lidded dish for chocolate and small treats",
    },
    image: {
      src: "/studio/category-chocolate.webp",
      width: 1254,
      height: 1254,
    },
    form: "chocolate",
  },
  {
    id: "mug",
    title: { fa: "ماگ", en: "Mug" },
    examples: {
      fa: "برای چای، قهوه یا هرچی دوست داری",
      en: "Hand-painted mugs and cups",
    },
    image: {
      src: "/studio/category-mug.webp",
      width: 1254,
      height: 1254,
    },
    form: "mug",
  },
  {
    id: "vessel",
    title: { fa: "ظرف", en: "Vessel" },
    examples: {
      fa: "کاسه، بشقاب، سینی و چیزای دیگه",
      en: "Bowls, trays and dishes",
    },
    image: {
      src: "/studio/category-vessel.webp",
      width: 1254,
      height: 1254,
    },
    form: "vessel",
  },
  {
    id: "vase",
    title: { fa: "گلدون", en: "Vase" },
    examples: {
      fa: "برای شاخه‌های گل یا یه گوشه‌ی خالی خونه",
      en: "For flowers or an empty corner at home",
    },
    image: {
      src: "/studio/category-vase.webp",
      width: 1254,
      height: 1254,
    },
    form: "vase",
  },
  {
    id: "light",
    title: { fa: "آباژور", en: "Lamp" },
    examples: {
      fa: "چراغ رومیزی، چراغ‌خواب و هرچی که نور داره",
      en: "Table lamps, night lights and more",
    },
    image: {
      src: "/studio/category-light.webp",
      width: 1254,
      height: 1254,
    },
    form: "light",
  },
  {
    id: "sculpture",
    title: { fa: "مجسمه", en: "Sculpture" },
    examples: {
      fa: "حیوان، فیگور و صحنه‌های کوچک",
      en: "Animals, figures and small scenes",
    },
    image: {
      src: "/studio/category-sculpture.webp",
      width: 1254,
      height: 1254,
    },
    form: "sculpture",
  },
];
