import type { Metadata } from "next";
import "../globals.css";
import "@/components/ui/button-link.css";
import "@/components/ui/section.css";
import "@/components/ui/skeleton.css";
import { brand } from "@/lib/brand";
import {
  DevDataBadge,
  Footer,
  GoogleAnalytics,
  Header,
  RouteScrollReset,
  RouteTrail,
} from "@/components/layout";
import { CartProvider } from "@/features/cart";
import { LocaleProvider } from "@/components/i18n";
import { CommerceProvider } from "@/components/commerce";
import { CatalogIndexProvider, CategoriesProvider } from "@/components/catalog";
import { getCatalogIndex } from "@/lib/catalog/get-catalog-works";
import { getCategories } from "@/lib/catalog/get-categories";
import { recover } from "@/lib/log";
import { ProductOverlayGate } from "@/features/product-detail/transition/product-overlay-gate";
import { AppNavigationTracker } from "@/features/navigation/app-navigation-tracker";
import {
  DEFAULT_LOCALE,
  LOCALES,
  isLocale,
  localeDirection,
} from "@/lib/locale";
import {
  absoluteUrl,
  defaultDescription,
  defaultOgImage,
  languageAlternates,
  safeJsonLd,
  siteName,
  siteUrl,
} from "@/lib/seo";

const googleVerification =
  process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION ||
  process.env.GOOGLE_SITE_VERIFICATION;

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: {
    default: brand.title.fa,
    template: "%s | رَد",
  },
  description: defaultDescription,
  applicationName: "رَد",
  authors: [{ name: "رَد" }],
  creator: "رَد",
  publisher: "رَد",
  category: "art",
  keywords: [
    "خرید آثار هنری",
    "آثار هنری یکتا",
    "هنرمندان مستقل",
    "سفال دست‌ساز",
    "سرامیک هنری",
    "نقاشی ایرانی",
    "سفارش اثر هنری",
    "گالری آنلاین هنر",
    "RAD studio",
    "unique artworks",
  ],
  alternates: {
    canonical: "/",
    languages: languageAlternates("/"),
  },
  openGraph: {
    type: "website",
    locale: "fa_IR",
    alternateLocale: ["en_US"],
    siteName,
    title: brand.title.fa,
    description: defaultDescription,
    url: "/",
    images: [{ url: defaultOgImage(), width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: brand.title.fa,
    description: defaultDescription,
    images: [defaultOgImage()],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  icons: {
    icon: [
      { url: "/rad-logo.png", type: "image/png" },
      { url: "/rad-icon.svg", type: "image/svg+xml" },
    ],
    apple: "/rad-logo.png",
    shortcut: "/rad-logo.png",
  },
  ...(googleVerification
    ? { verification: { google: googleVerification } }
    : {}),
};

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function RootLayout({
  children,
  params,
}: LayoutProps<"/[locale]">) {
  const { locale: segment } = await params;
  // The 404 page renders this layout without a `locale` param.
  const locale = isLocale(segment) ? segment : DEFAULT_LOCALE;
  // A transient catalog-API hiccup must degrade search/breadcrumbs, not take
  // down every page this root layout wraps (BUG-12: this previously left a
  // scanned QR's passport page, and any other page, rendering nothing).
  const catalogIndex = await getCatalogIndex().catch(
    recover("layout catalog index", []),
  );
  const categories = await getCategories().catch(
    recover("layout categories", []),
  );
  const gaMeasurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;
  const gaEnabled = Boolean(
    gaMeasurementId && /^G-[A-Z0-9]+$/i.test(gaMeasurementId),
  );

  return (
    <html lang={locale} dir={localeDirection(locale)} data-locale={locale}>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: safeJsonLd({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "Organization",
                  "@id": `${absoluteUrl()}#organization`,
                  name: "رَد",
                  alternateName: "RAD",
                  url: absoluteUrl(),
                  logo: {
                    "@type": "ImageObject",
                    url: absoluteUrl("/rad-logo.png"),
                  },
                  description: defaultDescription,
                  sameAs: [],
                },
                {
                  "@type": "WebSite",
                  "@id": `${absoluteUrl()}#website`,
                  url: absoluteUrl(),
                  name: siteName,
                  description: defaultDescription,
                  inLanguage: ["fa-IR", "en"],
                  publisher: { "@id": `${absoluteUrl()}#organization` },
                },
              ],
            }),
          }}
        />
        <LocaleProvider locale={locale}>
          <CatalogIndexProvider entries={catalogIndex}>
            <CategoriesProvider categories={categories}>
              <CommerceProvider>
                <CartProvider>
                  {gaEnabled && gaMeasurementId ? (
                    <GoogleAnalytics measurementId={gaMeasurementId} />
                  ) : null}
                  <RouteScrollReset />
                  <AppNavigationTracker />
                  {/* Rendered first (own in-flow banner when the catalog
                      fell back to demo data) so its `position: sticky` sits
                      at the true top of the page, ahead of everything else,
                      rather than wherever it happened to mount in the tree. */}
                  {process.env.NODE_ENV === "development" ? (
                    <DevDataBadge />
                  ) : null}
                  <Header />
                  {/* <PwaRegistrar /> */}
                  <RouteTrail />
                  <main>{children}</main>
                  <Footer />
                  {/* Mounted once, globally: the card -> PDP expandable-card
                      overlay. Inert until a ProductCardStage click opens it —
                      the route underneath stays mounted the whole time. The
                      gate defers the overlay's own chunk (motion + the full
                      ProductDetail tree) off every page's critical path —
                      see product-overlay-gate.tsx. */}
                  <ProductOverlayGate />
                </CartProvider>
              </CommerceProvider>
            </CategoriesProvider>
          </CatalogIndexProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
