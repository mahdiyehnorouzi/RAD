import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PassportEditor } from "../features/products/admin-passport-editor";
import type { AdminProduct } from "../lib/admin-data";

function product(overrides: Partial<AdminProduct> = {}): AdminProduct {
  return {
    id: "p1",
    slug: "moon-vase",
    name: "گلدان ماه",
    description: "توضیح",
    category: "سفال و سرامیک",
    categorySlug: "ceramics",
    subcategory: null,
    price: 1,
    status: "available",
    artist: "استودیو رَد",
    images: [],
    updatedAt: 0,
    ...overrides,
  };
}

function markup(item: AdminProduct) {
  return renderToStaticMarkup(
    createElement(PassportEditor, {
      draft: item,
      setDraft: () => {},
      locked: false,
    }),
  );
}

test("a product with no Passport yet renders every section with empty controls, not a crash", () => {
  const html = markup(product());
  assert.match(html, /گذرنامهٔ رَد/);
  assert.match(html, /ایده/);
  assert.match(html, /دست/);
  assert.match(html, /ماده/);
  assert.match(html, />رَد</);
});

test("a product with no uploaded images yet shows the no-photo prompt instead of a marks editor", () => {
  const html = markup(product({ images: [] }));
  assert.match(html, /ابتدا حداقل یک عکس/);
});

test("a product with images can place marks against the first one", () => {
  const html = markup(
    product({ images: [{ storage: "legacy_base64", src: "/a.webp" }] }),
  );
  assert.match(html, /passport-marks-stage/);
});

test("a product with images but no marks yet still shows the edit-mode toggle, so a first mark can be placed", () => {
  // Regression: the toggle used to be gated on `marks.length`, which made it
  // impossible to leave preview mode (where clicks on the stage are ignored)
  // for any product that doesn't already have a mark — i.e. every product
  // before its first mark is placed.
  const html = markup(
    product({ images: [{ storage: "legacy_base64", src: "/a.webp" }] }),
  );
  assert.match(html, /نمایش برای ویرایش/);
});

test("a fully populated Passport record round-trips into the form fields without crashing", () => {
  const html = markup(
    product({
      images: [{ storage: "legacy_base64", src: "/a.webp" }],
      care: { fa: "با آب سرد بشویید", en: "Wash in cold water" },
      passport: {
        dateCreated: { fa: "اردیبهشت ۱۴۰۵", en: "May 2026" },
        city: { fa: "تهران", en: "Tehran" },
        firstSketch: {
          src: "/a.webp",
          note: { fa: "طرح اول", en: "First sketch" },
        },
        construction: [
          { src: "/a.webp", note: { fa: "قدم اول", en: "Step one" } },
        ],
        unexpectedChanges: { fa: "یک ترک ماند", en: "A crack stayed" },
        transfers: [
          {
            from: { fa: "", en: "" },
            to: { fa: "", en: "" },
            when: { fa: "", en: "" },
          },
        ],
        marks: [
          {
            x: 10,
            y: 20,
            title: { fa: "نقطه", en: "Mark" },
            note: { fa: "", en: "" },
          },
        ],
        whereabouts: {
          current: { fa: "کارگاه", en: "Workshop" },
          trail: [
            { place: { fa: "تهران", en: "Tehran" }, note: { fa: "", en: "" } },
          ],
        },
        beforeRad: [
          {
            id: "idea",
            color: "#000",
            accent: "#fff",
            caption: { fa: "ایده", en: "Idea" },
          },
        ],
      },
    }),
  );
  assert.match(html, /یک ترک ماند/);
  assert.match(html, /کارگاه/);
  assert.match(html, /با آب سرد بشویید/);
});
