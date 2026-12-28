import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commissionCategoryLabel,
  commissionSubcategoryLabel,
  customerIdeaText,
} from "./commission-summary";

test("customerIdeaText strips legacy metadata lines", () => {
  const concept = [
    "دسته‌اش شبیه دم نهنگ باشه",
    "فرم: گلدون",
    "اندازه: متوسط",
    "رنگ: ذغالی / صورتی",
  ].join("\n");
  assert.equal(customerIdeaText(concept, "fa"), "دسته‌اش شبیه دم نهنگ باشه");
});

test("commission category and subcategory stay distinct", () => {
  const brief = {
    concept: "مجسمه",
    dimensions: "",
    material: "",
    intendedUse: "",
    budget: "",
    permission: "",
    category: "sculpture",
    forms: ["sculpture"],
  };
  assert.equal(commissionCategoryLabel(brief, "fa"), "مجسمه");
  assert.equal(commissionSubcategoryLabel(brief, "fa"), "مجسمه");
  assert.equal(commissionCategoryLabel(brief, "en"), "Sculpture");
});
