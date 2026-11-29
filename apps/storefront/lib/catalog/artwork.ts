import type {
  Locale,
  Product,
  ProductVisual,
  PublicCategory,
} from "@rad/types";
import { visualForCategory } from "@rad/types";
import type { ArtworkCategory } from "@/types/artwork";

const sizeField = {
  key: "size",
  label: { fa: "ابعاد", en: "Scale" },
  options: { fa: ["کوچک", "متوسط", "بزرگ"], en: ["Small", "Medium", "Large"] },
};
const budgetField = {
  key: "budget",
  label: { fa: "بازه بودجه", en: "Budget" },
  options: {
    fa: ["تا ۱۰ میلیون", "۱۰ تا ۲۰ میلیون", "بیش از ۲۰ میلیون"],
    en: [
      "Up to 10,000,000 toman",
      "10,000,000–20,000,000 toman",
      "20,000,000+ toman",
    ],
  },
};

/**
 * Visual presentation and filter-field configuration, keyed by category
 * slug — not a category registry. A category not listed here still works
 * (no extra filter fields, a generic preview). Not exported: every caller
 * goes through `artworkCategoryById`.
 */
const artworkCategories: ArtworkCategory[] = [
  {
    id: "ceramics",
    visual: "vessel",
    preview: { color: "#9f4030", accent: "#ead9bd" },
    fields: [
      {
        key: "item",
        label: { fa: "نوع اثر", en: "Object" },
        options: {
          fa: ["گلدان", "ظرف", "آبجکت"],
          en: ["Vase", "Tableware", "Object"],
        },
      },
      {
        key: "surface",
        label: { fa: "سطح", en: "Surface" },
        options: { fa: ["خام", "مات", "براق"], en: ["Raw", "Matte", "Glossy"] },
      },
      sizeField,
      budgetField,
    ],
  },
  {
    id: "painting",
    visual: "painting",
    preview: { color: "#31534a", accent: "#d87855" },
    fields: [
      {
        key: "medium",
        label: { fa: "تکنیک", en: "Medium" },
        options: {
          fa: ["رنگ‌روغن", "اکریلیک", "آبرنگ"],
          en: ["Oil", "Acrylic", "Watercolour"],
        },
      },
      {
        key: "format",
        label: { fa: "قاب", en: "Format" },
        options: {
          fa: ["عمودی", "افقی", "مربع"],
          en: ["Portrait", "Landscape", "Square"],
        },
      },
      sizeField,
      budgetField,
    ],
  },
  {
    id: "textile",
    visual: "textile",
    preview: { color: "#b86449", accent: "#e9d7b9" },
    fields: [
      {
        key: "item",
        label: { fa: "نوع اثر", en: "Piece" },
        options: {
          fa: ["دیوارکوب", "روسری", "رومیزی", "پارچه هنری"],
          en: ["Wall hanging", "Scarf", "Table textile", "Art cloth"],
        },
      },
      {
        key: "technique",
        label: { fa: "تکنیک", en: "Technique" },
        options: {
          fa: ["نقاشی روی پارچه", "چاپ دستی", "سوزن‌دوزی", "بافت"],
          en: ["Fabric painting", "Hand print", "Embroidery", "Weaving"],
        },
      },
      sizeField,
      budgetField,
    ],
  },
  {
    id: "woodwork",
    visual: "wood",
    preview: { color: "#76523b", accent: "#d3ad7f" },
    fields: [
      {
        key: "item",
        label: { fa: "نوع اثر", en: "Object" },
        options: {
          fa: ["ظرف چوبی", "مجسمه", "دیوارکوب", "جعبه"],
          en: ["Wooden vessel", "Sculpture", "Wall piece", "Box"],
        },
      },
      {
        key: "wood",
        label: { fa: "نوع چوب", en: "Wood" },
        options: {
          fa: ["گردو", "راش", "زیتون", "ترکیبی"],
          en: ["Walnut", "Beech", "Olive", "Mixed"],
        },
      },
      sizeField,
      budgetField,
    ],
  },
  {
    id: "sculpture",
    visual: "sculpture",
    preview: { color: "#4a5039", accent: "#d8c4a0" },
    fields: [
      {
        key: "material",
        label: { fa: "متریال", en: "Material" },
        options: {
          fa: ["فلز", "سنگ", "گچ", "ترکیب مواد"],
          en: ["Metal", "Stone", "Plaster", "Mixed media"],
        },
      },
      {
        key: "placement",
        label: { fa: "محل استفاده", en: "Placement" },
        options: {
          fa: ["رومیزی", "دیواری", "فضای باز"],
          en: ["Tabletop", "Wall", "Outdoor"],
        },
      },
      sizeField,
      budgetField,
    ],
  },
  {
    id: "jewelry",
    visual: "jewelry",
    preview: { color: "#b78945", accent: "#22483d" },
    fields: [
      {
        key: "item",
        label: { fa: "نوع زیور", en: "Piece" },
        options: {
          fa: ["گردنبند", "انگشتر", "گوشواره", "دستبند"],
          en: ["Necklace", "Ring", "Earrings", "Bracelet"],
        },
      },
      {
        key: "material",
        label: { fa: "متریال", en: "Material" },
        options: {
          fa: ["نقره", "برنج", "مس", "ترکیبی"],
          en: ["Silver", "Brass", "Copper", "Mixed"],
        },
      },
      {
        key: "style",
        label: { fa: "حس کلی", en: "Mood" },
        options: {
          fa: ["مینیمال", "پیکره‌وار", "هندسی"],
          en: ["Minimal", "Sculptural", "Geometric"],
        },
      },
      budgetField,
    ],
  },
  {
    id: "print",
    visual: "print",
    preview: { color: "#243e35", accent: "#b34b37" },
    fields: [
      {
        key: "technique",
        label: { fa: "تکنیک", en: "Technique" },
        options: {
          fa: ["لینوکات", "چاپ چوب", "سیلک", "تصویرسازی"],
          en: ["Linocut", "Woodcut", "Screen print", "Illustration"],
        },
      },
      {
        key: "edition",
        label: { fa: "نسخه", en: "Edition" },
        options: {
          fa: ["تک‌نسخه", "نسخه محدود"],
          en: ["Unique", "Limited edition"],
        },
      },
      sizeField,
      budgetField,
    ],
  },
];

/** A root or child category's name in `locale`, by slug; the slug itself when unknown (legacy data). */
export function categoryLabelFrom(
  categories: PublicCategory[],
  slug: string,
  locale: Locale,
) {
  if (!slug) return "";
  const root = categories.find((category) => category.slug === slug);
  if (root) return root.name[locale];
  const child = categories
    .flatMap((category) => category.children)
    .find((candidate) => candidate.slug === slug);
  return child ? child.name[locale] : slug;
}

export function artworkVisual(
  product: Pick<Product, "category" | "visual">,
): ProductVisual {
  return product.visual ?? visualForCategory(product.category);
}

/** This category's visual/filter configuration, or `undefined` when it has none (a category created in Admin with no entry above). */
export function artworkCategoryById(id: string) {
  return artworkCategories.find((item) => item.id === id);
}

/** Generic preview used for a category with no configured entry. */
export const defaultCategoryPreview = { color: "#73766d", accent: "#ddd2bb" };
