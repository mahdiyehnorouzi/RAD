import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commissionBudgetLabel,
  commissionCategoryLabel,
  commissionFinishLabel,
  commissionSizeLabel,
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

test("structured budget, size and finish ids render as labels", () => {
  const brief = {
    concept: "ماگ",
    dimensions: "کوچیک",
    material: "",
    intendedUse: "",
    budget: "1-2",
    permission: "",
    category: "tableware",
    size: "small",
    finish: "matte",
  };
  assert.equal(commissionBudgetLabel(brief, "fa"), "۱ تا ۲ میلیون تومان");
  assert.equal(commissionSizeLabel(brief, "fa"), "کوچیک");
  assert.equal(commissionFinishLabel(brief, "fa"), "مات");
});

test("legacy free-text budget still displays as stored", () => {
  const brief = {
    concept: "کاسه",
    dimensions: "",
    material: "",
    intendedUse: "",
    budget: "۱۰ تا ۲۰ میلیون",
    permission: "",
    category: "ceramics",
  };
  assert.equal(commissionBudgetLabel(brief, "fa"), "۱۰ تا ۲۰ میلیون");
});
