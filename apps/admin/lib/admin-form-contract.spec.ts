import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Field } from "../components/admin-dialog";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "app/globals.css"), "utf8");

test("Field keeps the label, hint, and error on one control", () => {
  const html = renderToStaticMarkup(
    createElement(
      Field as unknown as (props: {
        label: string;
        hint?: string;
        error?: string;
      }) => ReturnType<typeof Field>,
      { label: "نام", hint: "نام نمایشی", error: "الزامی است" },
      createElement("input", { "aria-invalid": true, disabled: true }),
    ),
  );
  assert.match(html, /<label class="field">/);
  assert.match(html, /<span>نام<\/span>/);
  assert.match(html, /class="field-hint"/);
  assert.match(html, /class="field-error" role="alert"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /disabled/);
});

test("Admin form controls share focus, error, disabled, and type sizes", () => {
  assert.match(css, /input:focus-visible/);
  assert.match(css, /\.field \[aria-invalid="true"\]/);
  assert.match(css, /\.field :is\(input, select, textarea\):disabled/);
  assert.match(css, /\.field input,[\s\S]*?font-size: var\(--text-body\)/);
  assert.match(css, /\.field-error \{[^}]*font-size: var\(--text-helper\)/);
  assert.match(css, /\.field \{[^}]*font-size: var\(--text-label\)/);
  assert.match(css, /\.view-heading h2 \{[^}]*font-size: var\(--text-h2\)/);
  assert.match(css, /\.panel-heading h3 \{[^}]*font-size: var\(--text-h3\)/);
  assert.match(css, /\.eyebrow \{[^}]*font-size: var\(--text-caption\)/);
});
