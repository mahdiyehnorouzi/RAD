import type { LocaleCopy } from "@/types/locale";

type OrderSample = {
  /** Real catalog slug — the card links to `/products/{slug}`, the work's real story page. */
  slug: string;
  title: LocaleCopy;
  /** Short teaser drawn from the work's own story, not invented copy. */
  teaser: LocaleCopy;
  alt: LocaleCopy;
  image: { src: string; width: number; height: number };
};

/**
 * Previous custom orders shown on the Studio landing page. These are real,
 * already-listed RAD OBJECT works (see `packages/artworks/src/catalog.ts`),
 * not illustrative stock photography — each links to its own real product
 * page rather than a generic "see more" destination.
 */
export const ORDER_SAMPLES: OrderSample[] = [
  {
    slug: "dachshund-sculpture",
    title: { fa: "گوش‌دراز", en: "Dachshund Sculpture" },
    teaser: {
      fa: "یه سگ با گوش‌های دراز که هیچ عجله‌ای برای شبیه بقیه شدن نداره.",
      en: "A tiny dachshund in no hurry to look like anyone else.",
    },
    alt: {
      fa: "مجسمه‌ی سفالی سگ باسِت با گوش‌های دراز، سفارش اختصاصی رَد",
      en: "A ceramic basset hound figure with long ears, a RAD custom order",
    },
    image: {
      src: "/catalog/photos/transparent/dachshund-sculpture.webp",
      width: 819,
      height: 1024,
    },
  },
  {
    slug: "capitano",
    title: { fa: "کاپیتانو", en: "Capitano" },
    teaser: {
      fa: "یه گربه‌ی سیاه که به‌جای مبل، روی یه فنجون قهوه جا خوش کرده.",
      en: "A black cat that chose a coffee cup over the sofa.",
    },
    alt: {
      fa: "ماگ سفالی کاپیتانو با طرح گربه‌ی سیاه، سفارش اختصاصی رَد",
      en: "A ceramic mug shaped like a black cat, a RAD custom order",
    },
    image: {
      src: "https://api.rad-object.com/storage/rad-public/rad/pending/c2fcd1ba4d15c66d7193ee5782e1d80a",
      width: 1200,
      height: 1200,
    },
  },
  {
    slug: "val-valak",
    title: { fa: "وال والَک", en: "Val Valak" },
    teaser: {
      fa: "یه وال کوچولو که دمش دسته‌ی ماگ شده، برای دلتنگی‌های دریا.",
      en: "A pocket-sized whale whose tail became the mug's handle.",
    },
    alt: {
      fa: "ماگ سفالی وال والَک با دسته‌ی دم‌شکل، سفارش اختصاصی رَد",
      en: "A ceramic whale-tail-handled mug, a RAD custom order",
    },
    image: {
      src: "https://api.rad-object.com/storage/rad-public/rad/pending/a8e5ede9e0760e18c82809add45c897a",
      width: 1200,
      height: 1200,
    },
  },
];
