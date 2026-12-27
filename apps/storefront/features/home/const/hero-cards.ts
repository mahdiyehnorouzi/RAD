import type { Locale } from "@rad/types";
import type { HeroCard } from "../type";

/** How long the photograph faces out before the card turns to its record. */
export const HERO_CARD_FRONT_MS = 3400;
/** How long the record stays readable before the next work takes the centre. */
export const HERO_CARD_BACK_MS = 4200;
export const HERO_CARD_SWIPE_PX = 36;

export const heroCardCopy = {
  fa: {
    region: "آثار نمونه. برای عوض‌کردن بکشید یا از کلیدهای جهت استفاده کنید.",
    turnOver: (title: string) => `پشت کارت ${title}`,
    turnBack: "برگشت به عکس",
    bringForward: (title: string) => `نمایش ${title}`,
    stamp: (digits: string) => `مُهر رَد ${digits}، تنها یک نسخه`,
  },
  en: {
    region: "Sample works. Swipe or use the arrow keys to change.",
    turnOver: (title: string) => `Turn over: ${title}`,
    turnBack: "Back to the photograph",
    bringForward: (title: string) => `Show ${title}`,
    stamp: (digits: string) => `RĀD seal ${digits}, one of one`,
  },
} as const;

export function heroCards(locale: Locale): HeroCard[] {
  const isFa = locale === "fa";

  return [
    {
      src: "/home/hero/work-01-wall-textile.webp",
      alt: isFa
        ? "بافته دیواری دست‌باف با نقش توپوگرافیک"
        : "Handwoven wall textile with a topographic composition",
      title: isFa ? "بافته توپوگرافیک" : "Topographic textile",
      note: isFa
        ? "ردِ کوه، میان تار و پود، آرام جا مانده است."
        : "A mountain’s trace, left quietly in the weave.",
      noteArt: isFa ? "/home/hero/notes/note-01-wall-textile.webp" : undefined,
      tone: "textile",
    },
    {
      src: "/home/hero/work-02-stone-lamp.webp",
      alt: isFa
        ? "چراغ سنگی دست‌تراش با پایه چوب گردو"
        : "Hand-carved alabaster lamp with a walnut base",
      title: isFa ? "چراغ سنگ و گردو" : "Alabaster & walnut lamp",
      note: isFa
        ? "نور، آهسته از دلِ سنگ رد می‌شود."
        : "Light passes slowly through the stone.",
      noteArt: isFa ? "/home/hero/notes/note-02-stone-lamp.webp" : undefined,
      tone: "stone",
    },
    {
      src: "/home/hero/work-03-brass-incense-holder.webp",
      alt: isFa
        ? "عودسوز مجسمه‌گون از برنج سیاه‌کاری‌شده"
        : "Sculptural incense holder in blackened brass",
      title: isFa ? "عودسوز برنجی هلال" : "Crescent brass incense holder",
      note: isFa
        ? "دود، شکلِ ناپیدای این اثر است."
        : "Smoke is this work’s unseen form.",
      noteArt: isFa
        ? "/home/hero/notes/note-03-brass-incense-holder.webp"
        : undefined,
      tone: "metal",
    },
    {
      src: "/home/hero/work-04-ceramic-mug.webp",
      alt: isFa
        ? "ماگ سفالی دست‌ساز با قطره‌های لعاب آبی که از لبه‌اش آویزان‌اند"
        : "Handmade ceramic mug with blue glaze drops hanging from its rim",
      title: isFa ? "ماگ قطره‌های آبی" : "Blue drop mug",
      note: isFa
        ? "قطره‌ها، پیش از افتادن در لعاب ماندند."
        : "The drops stayed in the glaze, just before they fell.",
      noteArt: isFa ? "/home/hero/notes/note-04-ceramic-mug.webp" : undefined,
      tone: "ceramic",
    },
    {
      src: "/home/hero/work-05-ceramic-teapot.webp",
      alt: isFa
        ? "قوری سفالی دوطبقه با ضربه‌های قلم‌موی سبز"
        : "Stacked ceramic teapot with green brushstrokes",
      title: isFa ? "قوری دوطبقه" : "Stacked teapot",
      note: isFa
        ? "دو بدنه، روی هم؛ برای یک چایِ آرام."
        : "Two bodies, stacked for one slow pot of tea.",
      noteArt: isFa
        ? "/home/hero/notes/note-05-ceramic-teapot.webp"
        : undefined,
      tone: "ceramic",
    },
    {
      src: "/home/hero/work-06-mushroom-lamp.webp",
      alt: isFa
        ? "چراغ قارچی سنگی با نور گرم روی میز کارگاه"
        : "Stone mushroom lamp glowing on a workshop table",
      title: isFa ? "چراغ قارچی سنگ" : "Stone mushroom lamp",
      note: isFa
        ? "نور از دلِ سنگ، مثل کلاهِ قارچ باز می‌شود."
        : "Light opens from the stone like a mushroom cap.",
      tone: "stone",
    },
    {
      src: "/home/hero/work-07-blue-bowl.webp",
      alt: isFa
        ? "کاسه سفالی آبی با لبه موج‌دار و نقش گل طلایی"
        : "Blue ceramic bowl with a scalloped rim and gold floral marks",
      title: isFa ? "کاسه آبی موج‌دار" : "Scalloped blue bowl",
      note: isFa
        ? "لبه موج برداشت؛ آبی هنوز خیس به نظر می‌رسد."
        : "The rim kept its wave, and the blue still looks wet.",
      tone: "ceramic",
    },
    {
      src: "/home/hero/work-08-olive-vessel.webp",
      alt: isFa
        ? "ظرف سفالی سبز زیتونی با دسته حلقه‌ای"
        : "Olive-green ceramic vessel with a looped handle",
      title: isFa ? "ظرف حلقه زیتونی" : "Olive loop vessel",
      note: isFa
        ? "حلقه، جای دست است؛ بدنه برای نگه داشتن ساخته شده."
        : "The loop is for the hand; the body is made to be held.",
      tone: "ceramic",
    },
    {
      src: "/home/hero/work-09-contour-jar.webp",
      alt: isFa
        ? "ظرف سفالی سبز با شیارهای موج‌دار افقی"
        : "Green ceramic jar with horizontal contour ridges",
      title: isFa ? "ظرف شیاردار سبز" : "Contour green jar",
      note: isFa
        ? "هر شیار، ردِ یک دور آرام روی چرخ است."
        : "Each ridge is the trace of one slow turn on the wheel.",
      tone: "ceramic",
    },
  ];
}
