import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(join(root, "app/globals.css"), "utf8");
const products = readFileSync(
  join(root, "features/products/products-workspace.css"),
  "utf8",
);
const shell = readFileSync(join(root, "components/admin-shell.tsx"), "utf8");

test("active and inactive navigation rows share one fixed geometry", () => {
  const rule = css.match(/nav\.admin-nav > :is\(a, button\) \{[^}]*\}/)?.[0];
  assert.ok(rule);
  assert.match(rule ?? "", /height: 48px/);
  assert.match(rule ?? "", /line-height: 20px/);
  assert.match(rule ?? "", /padding: 0 14px/);
  const active = css.match(
    /nav\.admin-nav > :is\(a, button\)\.active \{[^}]*\}/,
  )?.[0];
  assert.match(active ?? "", /background: var\(--paper\)/);
  assert.doesNotMatch(active ?? "", /height|padding|font-size|line-height/);
});

test("product cards keep the category on one line and center the row menu on the thumbnail", () => {
  assert.match(products, /\.product-card-category,[\s\S]*?white-space: nowrap/);
  assert.match(
    products,
    /\.product-card-main > \.row-menu-anchor \{[^}]*height: 56px/,
  );
  assert.match(
    products,
    /\.product-card-top \{[^}]*justify-content: space-between/,
  );
  assert.match(
    products,
    /\.product-editor-identity \{[^}]*justify-content: space-between/,
  );
});

test("the notice panel closes from outside, Escape, and the mobile drawer", () => {
  assert.match(shell, /pointerdown/);
  assert.match(shell, /Escape/);
  assert.match(shell, /admin-notice-row/);
  assert.match(shell, /setNoticesOpen\(false\)/);
  assert.match(shell, /setMobileNav\(true\)/);
  assert.doesNotMatch(css, /admin-notice-panel > a \{/);
});

test("shell action buttons use the shared Button without changing notice links", () => {
  assert.doesNotMatch(shell, /<button[\s>]/);
  assert.match(shell, /className="topbar-bell"/);
  assert.match(shell, /aria-label="اعلان‌های استودیو"/);
  assert.match(shell, /aria-expanded=\{noticesOpen\}/);
  assert.match(shell, /aria-controls="admin-notices"/);
  assert.match(shell, /className="admin-notice-row"/);
  assert.match(shell, /<a[\s\S]*?className="admin-notice-row"/);
  assert.match(
    css,
    /button\.rad-button\.topbar-bell \{[^}]*border-radius: 50%/,
  );
  assert.match(
    css,
    /button\.rad-button\.stat-tile\[aria-pressed="true"\] \{[^}]*box-shadow: inset 0 0 0 1px var\(--mineral\)/,
  );
  assert.match(
    css,
    /button\.rad-button\.admin-notice-row \{[^}]*min-height: 48px/,
  );
});

test("password fields use the shared rounded field and a centered toggle", () => {
  assert.match(
    css,
    /\.password-field \{[^}]*border-radius: var\(--radius-md\)/,
  );
  assert.match(
    css,
    /\.password-field > button\.password-toggle \{[^}]*min-height: 44px/,
  );
  assert.match(css, /\.password-field input \{[^}]*font-size: 16px/);
});

test("custom-order tabs keep swipe scrolling without a second scrollbar", () => {
  assert.match(css, /\.commission-tabs \{[^}]*scrollbar-width: none/);
  assert.match(css, /\.commission-tabs::-webkit-scrollbar/);
});
