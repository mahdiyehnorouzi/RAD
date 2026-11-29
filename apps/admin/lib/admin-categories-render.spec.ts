import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdminCategory } from "@rad/types";
import { AdminCategories } from "../features/categories/admin-categories";

const noop = async () => {};

const mugs: AdminCategory = {
  id: "cat-mugs",
  slug: "mugs",
  parentId: "cat-ceramics",
  name: { fa: "ماگ", en: "Mugs" },
  active: true,
  sortOrder: 0,
  productCount: 1,
  children: [],
};

const bowls: AdminCategory = {
  id: "cat-bowls",
  slug: "bowls",
  parentId: "cat-ceramics",
  name: { fa: "کاسه", en: "Bowls" },
  active: false,
  sortOrder: 1,
  productCount: 0,
  children: [],
};

const ceramics: AdminCategory = {
  id: "cat-ceramics",
  slug: "ceramics",
  parentId: null,
  name: { fa: "سفال و سرامیک", en: "Ceramics" },
  active: true,
  sortOrder: 0,
  productCount: 2,
  children: [mugs, bowls],
};

const painting: AdminCategory = {
  id: "cat-painting",
  slug: "painting",
  parentId: null,
  name: { fa: "نقاشی", en: "Painting" },
  active: true,
  sortOrder: 1,
  productCount: 0,
  children: [],
};

function markup(categories: AdminCategory[], canWrite = true) {
  return renderToStaticMarkup(
    createElement(AdminCategories, {
      categories,
      loading: false,
      loadError: false,
      onRetry: () => {},
      canWrite,
      onSave: noop,
      onToggleActive: async () => {},
      onDelete: noop,
    }),
  );
}

test("a parent category renders both its children, nested under it", () => {
  const html = markup([ceramics, painting]);
  const ceramicsIndex = html.indexOf("سفال و سرامیک");
  const mugsIndex = html.indexOf("ماگ");
  const bowlsIndex = html.indexOf("کاسه");
  const paintingIndex = html.indexOf("نقاشی");
  assert.ok(ceramicsIndex >= 0 && mugsIndex > ceramicsIndex);
  assert.ok(bowlsIndex > mugsIndex);
  assert.ok(paintingIndex > bowlsIndex);
});

test("a parent with no children shows an explicit empty state, not a children list", () => {
  const html = markup([painting]);
  assert.doesNotMatch(html, /<ol class="category-children">/);
  assert.match(html, /این دسته زیردسته‌ای ندارد/);
});

test("a parent is an expandable, keyboard-operable accordion with its own chevron", () => {
  const html = markup([ceramics]);
  assert.match(html, /<details class="category-parent" open="">/);
  assert.match(html, /<summary class="category-parent-summary">/);
  assert.match(html, /accordion-chevron/);
});

test("a parent shows its child count", () => {
  const html = markup([ceramics]);
  assert.match(html, />۲ زیردسته</);
});

test("action buttons are not nested inside the summary, so they cannot toggle it", () => {
  const html = markup([ceramics]);
  const summaryEnd = html.indexOf("</summary>");
  const actionsStart = html.indexOf("category-actions");
  assert.ok(summaryEnd > 0 && actionsStart > summaryEnd);
});

test("product counts and active status render for both levels", () => {
  const html = markup([ceramics]);
  assert.match(html, />۱ اثر</);
  assert.match(html, />۲ اثر</);
  assert.match(html, />غیرفعال</);
  assert.match(html, />فعال</);
});

test("write access keeps add-subcategory, edit, toggle and delete actions available", () => {
  const html = markup([ceramics]);
  assert.match(html, /زیردسته/);
  assert.match(html, /ویرایش/);
  assert.match(html, /غیرفعال کردن/);
  assert.match(html, /حذف/);
});

test("read-only access hides write actions", () => {
  const html = markup([ceramics], false);
  assert.doesNotMatch(html, /category-actions/);
  assert.doesNotMatch(html, />ویرایش</);
});

test("no categories renders the empty state", () => {
  const html = markup([]);
  assert.match(html, /هنوز دسته‌ای ثبت نشده است/);
});
